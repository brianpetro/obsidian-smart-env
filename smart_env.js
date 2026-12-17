import {
  Notice,
  Platform,
  TFile,
} from 'obsidian';
import { SmartEnv as BaseSmartEnv } from 'smart-environment';
import { merge_env_config } from 'smart-environment/utils/merge_env_config.js';
import { compare_versions } from 'smart-environment/utils/compare_versions.js';
import default_config from './default.config.js';
import {
  add_smart_icons,
  add_smart_chat_icon,
  add_smart_connections_icon,
  add_smart_lookup_icon,
} from './utils/add_icons.js';
import { SmartNotices } from 'smart-notices/smart_notices.js';
import {
  exchange_code_for_tokens,
  migrate_legacy_oauth_tokens,
} from './utils/sc_oauth.js';
import { is_current_plugin_env } from './src/utils/smart_plugins_state.js';
import { SmartSecrets } from './src/smart_secrets.js';
import { ObsidianSecretsAdapter } from './src/adapters/smart-secrets/obsidian.js';
import { register_completion_variable_adapter_replacements } from './utils/register_completion_variable_adapter_replacements.js';
import { remove_smart_plugins_plugin } from './migrations/remove_smart_plugins_plugin.js';
import { register_first_of_event_notifications } from './src/utils/onboarding_events.js';
import { render as render_status_bar_component } from './src/components/status_bar.js';
import { EnvStatusView } from './src/views/env_status_view.js';
import { SmartEnvSettingTab } from './src/views/smart_env_settings_tab.js';
import { deep_clone_config } from 'smart-environment/utils/deep_clone_config.js';
import { normalize_opts } from 'smart-environment/utils/normalize_opts.js';
import pkg from './package.json' with { type: 'json' };
import {
  build_menu as build_registered_menu,
  resolve_menu_actions as resolve_registered_menu_actions,
} from './src/utils/menu_actions.js';
import { register_native_menus } from './src/utils/register_native_menus.js';
import menu_styles from './src/utils/menu_actions.css';
void menu_styles; // The shared build collects this import into dist/styles.css; no runtime injection.

const MIN_COMPATIBLE_SMART_ENV_VERSION = '3.0.0';

export class SmartEnv extends BaseSmartEnv {
  static version = pkg.version;
  constructor(opts = {}) {
    super(opts);
    this.plugin_states = {};
  }
  /**
   * Override to prevent loading outdated plugins
   * ---
   * This also stinks, replace in v3 (2026-03-31)
   */
  get config() {
    const signature = this.compute_collections_version_signature();

    if (this._config && signature === this._collections_version_signature) {
      return this._config;
    }

    // cache miss or collections updated -> rebuild
    this._collections_version_signature = signature;
    this._config = {};
    const sorted_configs = Object.entries(this.smart_env_configs)
      .sort(([a_key], [b_key]) => {
        if (!this.primary_main_key) return 0;
        if (a_key === this.primary_main_key) return -1;
        if (b_key === this.primary_main_key) return 1;
        return 0;
      })
    ;

    for (const [key, rec] of sorted_configs) {
      if (!rec?.main) {
        console.warn(`SmartEnv: '${key}' unloaded, skipping`);
        delete this.smart_env_configs[key];
        continue;
      }
      if (!rec?.opts) {
        console.warn(`SmartEnv: '${key}' opts missing, skipping`);
        continue;
      }
      if (!is_supported_smart_env_version(rec.opts.version)) {
        // prevent including outdated config
        delete this.smart_env_configs[key]; // this should be handled by unload but here for redundancy during transition period
        continue; // skip loading this outdated plugin's config
      }
      merge_env_config(
        this._config,
        deep_clone_config(normalize_opts(rec.opts)),
      );
    }
    return this._config;
  }

  /**
   * Creates and initializes a SmartEnv instance tailored for Obsidian.
   * @deprecated 2026-03-31 This code is so stinky I cringe. It will be replaced in next major version. Continue using but expect replacement. Do not depend on returned SmartEnv instance.
   * @param {Object} plugin - The Obsidian plugin instance.
   * @param {Object} [env_config] - Required environment configuration object.
   * @returns {Promise<SmartEnv>} The initialized SmartEnv instance.
   */
  static create(plugin, env_config) {
    handle_outdated_plugins(this);
    if (!plugin) throw new Error("SmartEnv.create: 'plugin' parameter is required.");
    if (!env_config) throw new Error("SmartEnv.create: 'env_config' parameter is required.");
    env_config.version = this.version;
    add_smart_chat_icon();
    add_smart_connections_icon();
    add_smart_lookup_icon();
    add_smart_icons();

    const opts = merge_env_config(env_config, default_config);
    opts.env_path = ''; // scope handled by Obsidian FS methods
    const existing_env = this.global_env;

    if (existing_env && (existing_env.state === 'loaded' || is_global_env_locked(this.global_ref))) {
      handle_env_load_attempt_after_loaded(existing_env, plugin);
      this.create_env_getter(plugin);
      return existing_env;
    }

    if (existing_env && existing_env.state !== 'init') {
      const is_newer_env = compare_versions(this.version, existing_env.constructor?.version) > 0;
      if (is_newer_env) {
        console.warn(
          'SmartEnv: Superseding environment before load lock because a newer SmartEnv version is available',
          `${this.version} > ${existing_env.constructor?.version}`,
        );
      }
    }

    const create_promise = super.create(plugin, opts);
    // Register environment-owned views before Obsidian restores the workspace layout.
    this.global_env?.register_env_item_views?.();

    return create_promise.then((env) => {
      clearTimeout(env.load_timeout); // prevent base-level load in favor of using onLayoutReady for better timing with Obsidian's startup process
      env.load_timeout = null;
  
      if (!env._startup_load_registration) {
        env._startup_load_registration = true;
        plugin.app.workspace.onLayoutReady(async () => {
          if (env.state !== 'init') {
            console.warn(`Skipping SmartEnv (v${env.constructor.version}) load on layout ready; env.state: "${env.state}".`);
            return;
          }
          const continue_load = await env.before_load()
          if (continue_load === false) {
            console.warn('SmartEnv before_load returned false, skipping load.');
            return;
          }
          await env.load(); // calls after_load internally and sets state to 'loaded' at the end
        });
      }
      return env;
    });

  }


  async run_load() {
    if (!this.smart_secrets) {
      await SmartSecrets.create(this, {
        adapter: ObsidianSecretsAdapter,
      });
    }
    migrate_legacy_oauth_tokens(this);
    return super.run_load();
  }

  get_secret_by_id(secret_id) {
    if (!secret_id) return null;
    return this.smart_secrets.get_by_id(secret_id);
  }


  async before_load() {
    this.run_migrations();
    this.register_notification_dispatchers();
    this.register_env_item_views();
    this.register_env_settings_tab();
    // Keep environment commands available while loading is deferred or in progress.
    this.main?.register_command_actions?.();
  
    if (typeof this._onboarding_events_teardown !== 'function') {
      this._onboarding_events_teardown = register_first_of_event_notifications(this);
    }
  
    const { plugin, global_ref } = this;
    const app = plugin.app;
    const protocol_handlers = app.workspace.protocolHandlers || app.workspace.protocolHandler?.handlers;
    if (!protocol_handlers.has('smart-plugins/callback')) {
      // The active environment can change after obsidian://smart-plugins/callback is registered.
      plugin.registerObsidianProtocolHandler('smart-plugins/callback', async (params) => {
        const env = global_ref.smart_env;
        if (env?.obsidian_app === app) await env.handle_smart_plugins_oauth_callback(params);
      });
    }
    if(Platform.isDesktop) this.register_status_bar();
  
    if (Platform.isMobile && this.state !== 'loaded') {
      const frag = this.smart_view.create_doc_fragment(
        '<div><p>Smart Environment loading deferred on mobile.</p><button>Load Smart Environment</button></div>',
      );
      frag.querySelector('button').addEventListener('click', () => {
        this.start_mobile_env_load({ source: 'mobile_deferred_notice' });
      });
      new Notice(frag, 0);
      return false;
    }
  
    return true;
  }

  async after_load() {
    this.smart_sources?.register_source_watchers?.(this.smart_sources);
    this.register_workspace_source_events();
    if (!this._embedding_model_change_unsubscribe) {
      this._embedding_model_change_unsubscribe = this.events.on('model:changed', (event = {}) => {
        if (event.collection_key !== 'embedding_models') return;
        this.handle_embedding_model_change();
      });
    }

    if (this._config.collections.smart_completions?.completion_adapters?.SmartCompletionVariableAdapter) {
      register_completion_variable_adapter_replacements(this._config.collections.smart_completions.completion_adapters.SmartCompletionVariableAdapter);
    }

    this.register_configured_modals();
    this.refresh_status_bar();
    this.main?.register_command_actions?.();

    this.mains.forEach((main_key) => {
      const plugin_id = this.smart_env_configs[main_key]?.main?.manifest?.id || 'unknown-plugin';
      this.plugin_states[plugin_id] = 'loaded';
    });
  }

  async load(...args) {
    const result = await super.load(...args);
    // Only the winning environment can subscribe, after Core or Pro finishes loading.
    if (this.state === 'loaded' && this.global_ref.smart_env === this) {
      register_native_menus(this);
    }
    return result;
  }

  static async wait_for(opts) {
    const env = await super.wait_for(opts);
    // During a rolling update an older bundle can own the locked environment.
    // Its load() lacks the native registrar. The first updated waiter supplies it.
    if (env.state === 'loaded' && !env._native_menus_teardown) register_native_menus(env);
    return env;
  }

  handle_env_load_attempt_after_loaded() {
    handle_env_load_attempt_after_loaded(this);
  }

  handle_embedding_model_change() {
    const change_id = (this._embedding_model_change_id || 0) + 1;
    this._embedding_model_change_id = change_id;

    this.smart_sources?.mark_embed_queue_dirty?.();
    this.smart_blocks?.mark_embed_queue_dirty?.();

    const vec_index_runtime = this.smart_vec_index_runtime;
    vec_index_runtime?.unload?.();

    const previous_change = this._embedding_model_change_promise || Promise.resolve();
    const change_promise = previous_change.then(async () => {
      if (change_id !== this._embedding_model_change_id) return;

      await Promise.all([
        this.smart_sources?.embeddings?.load_vectors(),
        this.smart_blocks?.embeddings?.load_vectors(),
      ]);
      if (change_id !== this._embedding_model_change_id) return;

      this.smart_sources?.mark_embed_queue_dirty?.();
      this.smart_blocks?.mark_embed_queue_dirty?.();
      await this.smart_sources?.process_embed_queue?.();
      if (change_id !== this._embedding_model_change_id) return;

      await vec_index_runtime?.refresh_vec_index_state?.();
    }).catch((error) => {
      if (change_id !== this._embedding_model_change_id) return;
      console.warn('[smart_env] Failed to switch embedding model', error);
    });

    this._embedding_model_change_promise = change_promise;
    return change_promise;
  }

  unload() {
    console.warn('Unloading SmartEnv');
    this._native_menus_teardown?.();
    delete this._smart_plugins_oauth_state;
    this._embedding_model_change_unsubscribe?.();
    this._embedding_model_change_unsubscribe = null;
    this._embedding_model_change_id = (this._embedding_model_change_id || 0) + 1;
    if (typeof this._onboarding_events_teardown === 'function') {
      this._onboarding_events_teardown();
      this._onboarding_events_teardown = null;
    }
    this._workspace_source_events_registered = false;
    this.unload_embeddings();
    return super.unload?.();
  }

  async unload_embeddings() {
    const embeddings = [
      this.smart_sources?.embeddings,
      this.smart_blocks?.embeddings,
    ].filter(Boolean);

    const results = await Promise.allSettled(
      embeddings.map((embedding) => embedding.unload?.())
    );

    results.forEach((result) => {
      if (result.status === 'rejected') {
        console.warn('[smart_env] Failed to unload embeddings cleanly', result.reason);
      }
    });
  }

  /**
   * Register event dispatchers used by native notice buttons and event-first flows.
   *
   * @returns {void}
   */
  register_notification_dispatchers() {
    if (this._notification_dispatchers_registered) return;
    this._notification_dispatchers_registered = true;

    this.events.on('milestones_modal:open', () => {
      this.open_milestones_modal?.();
    });

    this.events.on('notifications_feed_modal:open', () => {
      this.open_notifications_feed_modal?.();
    });

    this.events.on('smart_plugins:browse', (event) => {
      this.browse_smart_plugins?.(event?.event_source);
    });

    this.events.on('smart_env:load_mobile_requested', () => {
      this.start_mobile_env_load({ source: 'native_notice_button' });
    });
  }

  /**
   * Register environment-owned item views once per environment instance.
   * A superseding SmartEnv replaces the view class without duplicating its event listener.
   * @returns {void}
   */
  register_env_item_views() {
    const plugin = this.main;
    if (!plugin?.registerView) return;

    if (!(this._registered_env_item_views instanceof Set)) {
      this._registered_env_item_views = new Set();
    }

    const plugin_key = plugin.manifest?.id || 'unknown-plugin';
    const view_classes = [EnvStatusView];

    view_classes.forEach((ViewClass) => {
      const registration_key = `${plugin_key}:${ViewClass.view_type}`;
      const helpers_registered = this._registered_env_item_views.has(registration_key);
      const view_registered = Boolean(plugin.app.viewRegistry?.viewByType?.[ViewClass.view_type]);
      if (helpers_registered && view_registered) return;

      try {
        const skip_helpers = helpers_registered || view_registered;
        ViewClass.register_item_view(plugin, {
          skip_command_registration: true,
          skip_event_registration: skip_helpers,
        });
        this._registered_env_item_views.add(registration_key);
      } catch (error) {
        console.error(`Failed to register item view "${ViewClass.view_type}"`, error);
      }
    });
  }

  /**
   * Open the mobile-friendly status view item view.
   *
   * @param {object} [params={}]
   * @returns {void}
   */
  open_env_status_view(params = {}) {
    this.register_env_item_views();
    EnvStatusView.open(this.obsidian_app.workspace, params);
  }

  get env_status_view_command_id() {
    return this.main?.manifest?.id + ':env-status-view';
  }


  /**
   * Centralized mobile load flow used by native notices, settings tabs, and views.
   * Opens the persistent progress surface first, then starts loading if needed.
   *
   * @param {object} [params={}]
   * @param {boolean} [params.open_progress_view=true]
   * @returns {Promise<SmartEnv>|SmartEnv}
   */
  async start_mobile_env_load(params = {}) {
    const {
      open_progress_view = true,
    } = params;

    if (open_progress_view) {
      this.open_env_status_view({ active: true });
    }

    if (this.state === 'loaded') {
      this.refresh_status_bar();
      return this;
    }

    if (this.state === 'loading' && this._load_promise) {
      return this._load_promise;
    }

    await this.load();
    return this;
  }

  /**
   * Register every modal declared in config that exposes a static register_modal helper.
   * @returns {void}
   */
  register_configured_modals() {
    const modal_entries = Object.entries(this._config?.modals || {});
    if (!this._registered_modal_keys) {
      this._registered_modal_keys = new Set();
    }

    for (const [modal_key, modal_config] of modal_entries) {
      const ModalClass = modal_config?.class;
      if (typeof ModalClass?.register_modal !== 'function') continue;
      if (this._registered_modal_keys.has(modal_key)) continue;

      try {
        ModalClass.register_modal(this.main);
        this._registered_modal_keys.add(modal_key);
      } catch (error) {
        console.error(`Failed to register modal "${modal_key}"`, error);
      }
    }
  }

  register_workspace_source_events() {
    if (this._workspace_source_events_registered) return;
    const plugin = this.main;
    if (!plugin?.registerEvent) return;

    this._workspace_source_events_registered = true;
    plugin.registerEvent(
      plugin.app.workspace.on('active-leaf-change', (leaf) => {
        this.smart_sources?.debounce_re_import_queue?.();
        const current_path = leaf.view?.file?.path;
        this.emit_source_opened(current_path, 'active-leaf-change');
      }),
    );
    plugin.registerEvent(
      plugin.app.workspace.on('file-open', (file) => {
        this.smart_sources?.debounce_re_import_queue?.();
        const current_path = file?.path;
        this.emit_source_opened(current_path, 'file-open');
      }),
    );
  }

  emit_source_opened(current_path, event_source = null) {
    if (this._current_opened_source === current_path) return; // prevent duplicate events
    const current_source = this.smart_sources.get(current_path);
    if (current_source) {
      this._current_opened_source = current_path;
      current_source.emit_event('sources:opened', { event_source });
    }
  }

  queue_source_re_import(source) {
    this.smart_sources?.queue_source_re_import?.(source);
  }

  debounce_re_import_queue() {
    this.smart_sources?.debounce_re_import_queue?.();
  }

  async run_re_import() {
    await this.smart_sources?.run_re_import?.();
  }

  register_status_bar() {
    const add_status_bar_item = this.main?.addStatusBarItem?.bind(this.main);
    if (typeof add_status_bar_item !== 'function') return;

    const status_container = this.main?.app?.statusBar?.containerEl;
    const existing_status_item = status_container
      ?.querySelector?.('.smart-env-status-container')
      ?.closest?.('.status-bar-item')
    ;

    if (existing_status_item && this.status_elm !== existing_status_item) {
      existing_status_item.remove?.();
    }

    if (!this.status_elm || !this.status_elm.isConnected) {
      this.status_elm = add_status_bar_item();
    }

    this.refresh_status_bar();
  }

  refresh_status_bar() {
    if (!this.status_elm) return;
    render_status_bar_component.call(this.smart_view, this)
      .then((container) => {
        this.status_elm.empty?.();
        this.status_elm.appendChild(container);
      })
      .catch((error) => {
        console.error('Failed to render Smart Env status bar', error);
      })
    ;
  }

  /**
   * Build registered actions for a menu instance.
   *
   * @param {string} menu_key
   * @param {Object} menu
   * @param {Object} scope
   * @param {Object} [params={}]
   * @returns {Object}
   */
  build_menu(menu_key, menu, scope, params = {}) {
    return build_registered_menu(this, menu_key, menu, scope, params);
  }

  /**
   * Resolve visible registered actions without constructing a native menu.
   *
   * @param {string} menu_key
   * @param {Object} scope
   * @param {Object} [params={}]
   * @returns {Array<Object>}
   */
  resolve_menu_actions(menu_key, scope, params = {}) {
    return resolve_registered_menu_actions(this, menu_key, scope, params);
  }

  /**
   * @deprecated 2026-03-17 remove by next major release (keeping for backward compatibility during migration period)
   */
  get notices() {
    if (!this._notices) {
      this._notices = new SmartNotices(this, {
        adapter: Notice,
      });
    }
    return this._notices;
  }

  // Smart Plugins

  /**
   * Handles the OAuth callback from the Smart Plugins server.
   * @param {Object} params - The URL parameters from the OAuth callback.
   */
  async handle_smart_plugins_oauth_callback(params) {
    const { code, state } = params;
    const app = this.obsidian_app;
    if (!state || state !== this._smart_plugins_oauth_state || !is_current_plugin_env(this, app)) return;
    // Consume the link before awaiting the exchange. Logout or a new link cancels this attempt.
    const attempt = Symbol();
    this._smart_plugins_oauth_state = attempt;
    const current = () => this._smart_plugins_oauth_state === attempt && is_current_plugin_env(this, app);
    if (!code) {
      delete this._smart_plugins_oauth_state;
      this.events.emit('smart_plugins_oauth_failed', {
        level: 'error',
        message: 'No OAuth code provided in URL. Login failed.',
        event_source: 'handle_smart_plugins_oauth_callback',
      });
      return;
    }
    try {
      await exchange_code_for_tokens(code, this, current);
      if (current()) this.events.emit('smart_plugins_oauth_completed');
    } catch (err) {
      if (!current()) return;
      console.error('OAuth callback error', err);
      this.events.emit('smart_plugins_oauth_failed', {
        level: 'error',
        message: `OAuth callback error: ${err.message}`,
        details: err.stack || '',
        event_source: 'handle_smart_plugins_oauth_callback',
      });
    } finally {
      if (this._smart_plugins_oauth_state === attempt) delete this._smart_plugins_oauth_state;
    }
  }

  /**
   * Serializes the environment and, when in a browser, triggers a download.
   * @param {string} [filename='smart_env.json']
   * @returns {string} stringified JSON
   */
  export_json(filename = 'smart_env.json') {
    const json = JSON.stringify(this.to_json(), null, 2);
    if (typeof document !== 'undefined') {
      download_json(json, filename);
    }
    return json;
  }

  // WAIT FOR OBSIDIAN SYNC
  async ready_to_load_collections() {
    await new Promise((r) => setTimeout(r, 3000)); // wait 3 seconds for other processes to finish
    await this.wait_for_obsidian_sync();
  }

  async wait_for_obsidian_sync() {
    while (this.obsidian_is_syncing) {
      console.log('Smart Connections: Waiting for Obsidian Sync to finish');
      await new Promise((r) => setTimeout(r, 1000));
      if (!this.plugin) throw new Error('Plugin disabled while waiting for obsidian sync, reload required.'); // if plugin is disabled, stop waiting for sync
    }
  }

  get obsidian_is_syncing() {
    const obsidian_sync_instance = this.plugin?.app?.internalPlugins?.plugins?.sync?.instance;
    if (!obsidian_sync_instance) return false; // if no obsidian sync instance, not syncing
    if (obsidian_sync_instance?.syncStatus.startsWith('Uploading')) return false; // if uploading, don't wait for obsidian sync
    if (obsidian_sync_instance?.syncStatus.startsWith('Fully synced')) return false; // if fully synced, don't wait for obsidian sync
    return obsidian_sync_instance?.syncing;
  }

  get obsidian_app() {
    return this.plugin?.app ?? window.app;
  }

  open_notifications_feed_modal(params = {}) {
    const NotificationsModalClass = this.config.modals.notifications_feed_modal.class;
    const modal = new NotificationsModalClass(this.obsidian_app, this, params);
    modal.open();
  }

  open_milestones_modal() {
    const MilestonesModalClass = this.config.modals.milestones_modal.class;
    const modal = new MilestonesModalClass(this.obsidian_app, this);
    modal.open();
  }

  browse_smart_plugins(event_source = '') {
    if (document.querySelector('.smart-env-pro-plugins-modal')) return;
    const BrowseSmartPluginsClass = this.config?.modals?.browse_plugins_modal?.class;
    if (typeof BrowseSmartPluginsClass !== 'function') return;
    const modal = new BrowseSmartPluginsClass(this.obsidian_app, this, event_source);
    modal.open();
  }

  run_migrations() {
    remove_smart_plugins_plugin({ app: this.plugin.app, plugin_ids: ['smart-plugins'] });
    remove_smart_plugins_plugin({ app: this.plugin.app, plugin_ids: ['smart-editor'] });
    remove_smart_plugins_plugin({ app: this.plugin.app, plugin_ids: ['smart-sources'] });
    remove_smart_plugins_plugin({ app: this.plugin.app, plugin_ids: ['smart-claude'] });
    remove_smart_plugins_plugin({ app: this.plugin.app, plugin_ids: ['smart-gemini'] });
    remove_smart_plugins_plugin({ app: this.plugin.app, plugin_ids: ['smart-deepseek'] });
    remove_smart_plugins_plugin({ app: this.plugin.app, plugin_ids: ['smart-perplexity'] });
    remove_smart_plugins_plugin({ app: this.plugin.app, plugin_ids: ['smart-grok'] });
    remove_smart_plugins_plugin({ app: this.plugin.app, plugin_ids: ['smart-aistudio'] });
  }

  // Detect Existing Smart Environment Settings Tab
  get env_settings_tab() {
    const app = this.plugin.app || window.app;
    return app.setting.pluginTabs.find(t => t.id === 'smart-environment');
  }
  register_env_settings_tab() {
    if (this.env_settings_tab) return;
    this.plugin.addSettingTab(new SmartEnvSettingTab(this.plugin.app, this.plugin));
  }
}

/**
 * Triggers a browser download for the provided JSON string.
 * @param {string} json
 * @param {string} filename
 */
function download_json(json, filename) {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function handle_env_load_attempt_after_loaded(env, plugin_instance) {
  console.warn('Received attempt to load another SmartEnv after one has already loaded');
  // The legacy global lock callback has no plugin identity and can only request a restart.
  const plugin_id = plugin_instance?.manifest?.id;
  if (plugin_instance) {
    if (!plugin_id?.startsWith('smart-') || env.main === plugin_instance) return;
    // An ID's loaded state can outlive its owner after uninstall.
    if (Object.values(env.smart_env_configs || {}).some(rec => rec?.main === plugin_instance)) return;
    const registered = plugin_instance.app?.plugins?.plugins?.[plugin_id];
    if (registered && registered !== plugin_instance && registered._loaded !== false) return;
    env.plugin_states ??= {};
    env.plugin_states[plugin_id] = 'deferred';
  }
  const notice_message = `Smart Plugins waiting to load. Restart Obsidian to load ${plugin_id || 'new plugins'} into the Smart Environment.`;
  if(is_supported_smart_env_version(env.constructor.version)) {
    env.events.emit('smart_env:restart_required', {
      level: 'attention',
      message: notice_message,
      event_source: 'SmartEnv.create',
      btn_text: 'Restart Obsidian',
      btn_callback: 'app:reload',
      timeout: 10000, // 10 seconds
    });
  } else {
    // TEMP handle older versions that don't support events.emit for notices
    const notice_frag = document.createDocumentFragment();
    notice_frag.createEl('p', { text: notice_message });
    notice_frag.createEl('button', { text: 'Restart Obsidian' }).addEventListener('click', (e) => {
      app.commands.executeCommandById('app:reload');
      e.target.textContent = 'Reloading...';
    });
    new Notice(notice_frag, 0);
  }
  if (!plugin_instance) return;
  // Give the arriving plugin time to register, then clean up only its temporary UI.
  setTimeout(() => {
    if (!env.plugin || plugin_instance.app?.plugins?.plugins?.[plugin_id] !== plugin_instance) return;
    if (env.plugin_states?.[plugin_id] !== 'deferred' || plugin_instance._loaded === false) return;
    try {
      plugin_instance.unload();
    } catch (error) {
      console.warn(`Error unloading deferred plugin "${plugin_id}" during load attempt of new SmartEnv. This should resolve itself after restart.`, error);
    }
  }, 3000);
}

function handle_outdated_plugins(env_class) {
  const smart_plugin_ids = Array.from(app.plugins.enabledPlugins).filter((id) => id.startsWith('smart-'));
  const all_enabled_initialized = smart_plugin_ids.every((plugin_id) => {
    return app.plugins.plugins[plugin_id];
  });
  // After startup an enabled, deferred plugin can stay absent until reload.
  if (!all_enabled_initialized && env_class.global_env?.state !== 'loaded'
    && !is_global_env_locked(env_class.global_ref)) {
    setTimeout(() => {
      handle_outdated_plugins(env_class);
    }, 1);
    return;
  }
  const outdated_smart_plugins = smart_plugin_ids
    .reduce((acc, plugin_id) => {
      const plugin_instance = app.plugins.plugins[plugin_id];
      if (
        plugin_instance?.SmartEnv?.version
        && !is_supported_smart_env_version(plugin_instance.SmartEnv.version)
      ) {
        plugin_instance.onload = () => {
          console.warn('prevented onload of outdated plugin', plugin_id);
        }
        acc[plugin_id] = 'outdated';
      }
      return acc;
    }, {})
  ;
  if (Object.keys(outdated_smart_plugins).length === 0) return;
  console.warn('Outdated Smart Plugins detected:', Object.keys(outdated_smart_plugins));
  // TEMP handle older versions that don't support events.emit for notices
  const notice_frag = document.createDocumentFragment();
  notice_frag.createEl('p', { text: `Detected outdated plugins: ${Object.keys(outdated_smart_plugins).join(', ')} in Smart Environment.` });
  notice_frag.createEl('p', { text: `Please update ${Object.keys(outdated_smart_plugins).join(', ')} then restart Obsidian to load all Smart Plugins.` });
  notice_frag.createEl('button', { text: 'Check for Updates' }).addEventListener('click', () => {
    window.smart_env?.events.emit('smart_plugins:browse', {
      event_source: 'outdated_env_notice_button',
    });
  });
  new Notice(notice_frag, 0); // DEPRECATED: here because no notices shown on events.emit in earlier versions
  // unload deferred plugins to clean-up unloaded artifacts like settings tabs and ribbon icons
  Object.keys(outdated_smart_plugins).forEach((plugin_id) => {
    const plugin_instance = app.plugins.plugins[plugin_id];
    if (plugin_instance) {
      setTimeout(() => {
        try {
          if (app.plugins.plugins[plugin_id] !== plugin_instance || plugin_instance._loaded === false) return;
          console.log(`Unloading outdated plugin "${plugin_id}"`, plugin_instance);
          plugin_instance.unload();
        } catch (error) {
          console.warn(`Error unloading outdated plugin "${plugin_id}" during load attempt of new SmartEnv. This should resolve itself after restart.`, error);
        }
      }, 3000); // give it time to register and then unload to ensure proper cleanup of things like settings tabs and ribbon icons
    }else{
      console.warn(`Plugin "${plugin_id}" not found during unload attempt of outdated plugins. This should resolve itself after restart.`);
    }
  });
}

function is_global_env_locked(global_ref) {
  return Object.getOwnPropertyDescriptor(global_ref, 'smart_env')?.configurable === false;
}

function is_supported_smart_env_version(version) {
  return compare_versions(version, MIN_COMPATIBLE_SMART_ENV_VERSION) >= 0;
}

