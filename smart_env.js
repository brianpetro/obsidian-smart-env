import {
  Notice,
  Platform,
  TFile,
} from 'obsidian';
import { SmartEnv as BaseSmartEnv } from 'smart-environment';
import { compare_versions } from 'smart-environment/utils/compare_versions.js';
import { merge_env_config } from 'smart-environment/utils/merge_env_config.js';
import { camel_case_to_snake_case } from 'smart-utils/camel_case_to_snake_case.js';
import { build_plugin_config, is_supported_plugin, is_supported_smart_env_version } from './src/utils/plugin_config.js';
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
import { register_first_of_event_notifications } from './src/utils/onboarding_events.js';
import { render as render_status_bar_component } from './src/components/status_bar.js';
import { EnvStatusView } from './src/views/env_status_view.js';
import { SmartEnvSettingTab } from './src/views/smart_env_settings_tab.js';
import pkg from './package.json' with { type: 'json' };
import {
  build_menu as build_registered_menu,
  resolve_menu_actions as resolve_registered_menu_actions,
} from './src/utils/menu_actions.js';
import { register_native_menus } from './src/utils/register_native_menus.js';
import menu_styles from './src/utils/menu_actions.css';
void menu_styles; // The shared build collects this import into dist/styles.css; no runtime injection.

export class SmartEnv extends BaseSmartEnv {
  static version = pkg.version;
  static global_ref = globalThis;
  global_ref = this.constructor.global_ref;

  constructor(opts = {}) {
    super();
    this.plugin_states = {};
    this.primary_main_key = opts.primary_main_key;
  }

  static get global_env() {
    return this.global_ref.smart_env;
  }
  static set global_env(env) {
    this.global_ref.smart_env = env;
  }
  static get is_locked() {
    const env = this.global_env;
    // Older implementations only seal the global reference after loading.
    return Boolean(env && (env.state !== 'init' || env._init_promise !== undefined))
      || Object.getOwnPropertyDescriptor(this.global_ref, 'smart_env')?.configurable === false;
  }

  // A scope can outlive the bundle that created it. Follow the shared host reference.
  static create_env_getter(scope) {
    Object.defineProperty(scope, 'env', { configurable: true, get: () => this.global_env });
  }
  create_env_getter(scope) {
    this.constructor.create_env_getter(scope);
  }

  // Separate plugin bundles share this registry across Core and Pro supersession.
  static get smart_env_configs() {
    return this.global_ref.smart_env_configs ??= {};
  }
  get smart_env_configs() {
    return this.constructor.smart_env_configs;
  }
  static get mains() {
    return Object.keys(this.smart_env_configs);
  }
  get mains() {
    return this.constructor.mains;
  }

  // Native ownership follows registration order, independent of merge priority.
  get main() {
    return Object.values(this.smart_env_configs).find(is_supported_plugin)?.main;
  }

  build_config() {
    return build_plugin_config(this.smart_env_configs, this.primary_main_key);
  }

  /** Register synchronously so Obsidian can restore views before layout readiness. */
  static create(plugin, env_config) {
    if (!plugin) throw new Error("SmartEnv.create: 'plugin' parameter is required.");
    if (!env_config) throw new Error("SmartEnv.create: 'env_config' parameter is required.");
    const existing_env = this.global_env;

    if (existing_env && this.is_locked) {
      handle_env_load_attempt_after_loaded(existing_env, plugin);
      this.create_env_getter(plugin);
      return Promise.resolve(existing_env);
    }

    add_smart_chat_icon();
    add_smart_connections_icon();
    add_smart_lookup_icon();
    add_smart_icons();

    env_config.version = this.version;
    const opts = merge_env_config(env_config, default_config);
    // A legacy host can outlive its only provider before layout. Current hosts filter this key.
    (opts.collections ??= {}).smart_components ??= { class: LegacyComponentFallback };
    opts.env_path = ''; // scope handled by Obsidian FS methods
    let env = existing_env;
    if (!env || prefer_runtime(this, env)) {
      env = new this();
      if (existing_env) {
        clearTimeout(existing_env.load_timeout); // Older bundles still schedule a timer.
        existing_env.state = 'superceded';
        existing_env._native_menus_teardown?.();
      }
      this.global_env = env;
    }
    const key = this.add_main(plugin, opts);
    if (existing_env && env !== existing_env) env.primary_main_key = key;
    // Register environment-owned views before Obsidian restores the workspace layout.
    env.register_env_item_views?.();
    // An older winning bundle owns its layout callback.
    if (!env.on_layout_ready || env._startup_load_registration) return Promise.resolve(env);
    // Keep synchronous plugin setup first. Early init and load share the layout result.
    env._startup_load_registration = Promise.resolve().then(() => new Promise((resolve, reject) => {
      plugin.app.workspace.onLayoutReady(() => {
        try {
          env.on_layout_ready(); // Automatic load itself waits for layout.
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    }));
    env._startup_load_registration.catch(error => {
      if (env._load_promise) return;
      env.state = 'load_error';
      env._load_promise = env._startup_load_registration;
      env._resolve_load?.();
      console.error(error);
    });
    return Promise.resolve(env);
  }

  static add_main(plugin, opts) {
    const env = this.global_env;
    this.create_env_getter(plugin);
    if (this.is_locked) {
      handle_env_load_attempt_after_loaded(env, plugin);
      return;
    }
    const key = camel_case_to_snake_case(plugin.constructor.name);
    this.smart_env_configs[key] = { main: plugin, opts };
    invalidate_plugin_config(env);
    plugin.register?.(() => {
      // The host or the plugin may have been replaced since registration.
      if (this.smart_env_configs[key]?.main !== plugin) return;
      const host = this.global_env;
      const transfer_commands = host?.main === plugin && plugin._registered_command_actions?.size;
      delete this.smart_env_configs[key];
      if (host?.[key] === plugin) delete host[key];
      invalidate_plugin_config(host);
      if (host && !host.main && Object.getOwnPropertyDescriptor(this.global_ref, 'smart_env')?.configurable) {
        // Older hosts do not retire themselves in invalidate_config().
        host.state = 'superceded';
        delete this.global_ref.smart_env;
      }
      if (transfer_commands) host.main?.register_command_actions?.();
    });
    return key;
  }

  // During rollout, plugins that register controls after readiness still need
  // automatic desktop loading. All contributors must opt in before we can defer.
  // When all supported bundles register onload, remove this gate,
  // both command registration fallbacks and the three-second delay together.
  get defer_loading() {
    return Object.values(this.smart_env_configs).every(({ main }) => main.register_actions_onload);
  }

  // A dormant host may be replaced. Once initialization starts, even an older
  // bundle must see the shared registration lock before the first await.
  close_registration() {
    if (this.global_ref.smart_env !== this) return;
    if (Object.getOwnPropertyDescriptor(this.global_ref, 'smart_env')?.configurable !== false) {
      Object.defineProperty(this.global_ref, 'smart_env', {
        get: () => this,
        set: () => this.handle_env_load_attempt_after_loaded(),
        configurable: false,
      });
    }

    // A prior build may have failed after sealing the global. Capture before yielding on retry.
    void this.config;
  }

  // Older bundles emit a restart event even before EventLogs subscribes.
  get events() {
    const events = super.events;
    events.on('smart_env:restart_required', event => {
      if (!this.event_logs || this.event_logs.pending_events) show_restart_notice(event.message);
    });
    return events;
  }

  init() {
    this.close_registration();
    return super.init();
  }

  load() {
    this.close_registration();
    const loading = super.load();
    this._resolve_load?.();
    return loading;
  }

  invalidate_config() {
    if (!this.constructor.is_locked) super.invalidate_config();
    // Older bundles also call this hook when removing the last contributor.
    if ((this.state === 'init' || this.state === 'loading') && !this.main) this.state = 'superceded';
  }

  async prepare_data_dir() {
    await this._startup_load_registration;
    await this.wait_for_obsidian_sync();
  }

  async init_collections(config) {
    await super.init_collections(config);
    if (this.state !== 'loaded') await super.load_collections({ event_logs: this.collections.event_logs });
  }

  async run_load() {
    this.events.emit('smart_env:loading');
    // A failed background read leaves init() available for a fresh attempt.
    if (this._init_promise) await this._init_promise.catch(() => this.init());
    else if (this.obsidian_app.workspace.layoutReady === false) await this.init();
    await this.init_smart_secrets();
    return super.run_load();
  }

  // Store access and full loading share one OAuth migration, independent of vault data.
  init_smart_secrets() {
    return this._smart_secrets_promise ??= Promise.resolve(this._startup_load_registration).then(async () => {
      if (this.global_ref.smart_env !== this || this.state === 'superceded') return;
      if (!this.smart_secrets) await SmartSecrets.create(this, { adapter: ObsidianSecretsAdapter });
      migrate_legacy_oauth_tokens(this);
      return this.smart_secrets;
    }).catch(error => {
      this._smart_secrets_promise = null;
      throw error;
    });
  }

  get_secret_by_id(secret_id) {
    if (!secret_id) return null;
    return this.smart_secrets.get_by_id(secret_id);
  }

  on_layout_ready() {
    const { plugin, global_ref } = this;
    if (global_ref.smart_env !== this || !plugin) return;
    this.close_registration();
    handle_outdated_plugins();
    this.register_notification_dispatchers();
    this.register_env_item_views();
    this.register_env_settings_tab();
    if (!plugin.register_actions_onload) plugin.register_command_actions?.();

    if (typeof this._onboarding_events_teardown !== 'function') {
      this._onboarding_events_teardown = register_first_of_event_notifications(this);
    }
  
    const app = plugin.app;
    const protocol_handlers = app.workspace.protocolHandlers || app.workspace.protocolHandler?.handlers;
    if (!protocol_handlers.has('smart-plugins/callback')) {
      // The active environment can change after obsidian://smart-plugins/callback is registered.
      plugin.registerObsidianProtocolHandler('smart-plugins/callback', async (params) => {
        const env = global_ref.smart_env;
        if (env?.obsidian_app === app) await env.handle_smart_plugins_oauth_callback(params);
      });
    }
    if (Platform.isDesktop) this.register_status_bar();
  
    if (this.state !== 'init') return;
    // Plugins that register their controls after loading still need desktop startup.
    if (!Platform.isMobile && !this.defer_loading) {
      return this.load().catch(error => console.error('Error loading SmartEnv:', error));
    }

    // Registration never awaits settings or data. A failed queue remains in init for load().
    this.init().then(() => {
      // Wait for EventLogs to restore saved mutes before announcing deferred loading.
      if (!Platform.isMobile || this.state !== 'init' || global_ref.smart_env !== this) return;
      this.events.emit('smart_env:mobile_load_deferred', {
        level: 'info',
        message: 'Smart Environment loading deferred on mobile.',
        btn_text: 'Load Smart Environment',
        btn_callback: 'smart_env:load_mobile_requested',
        btn_event_key: 'smart_env:load_mobile_requested',
        timeout_ms: 0,
      });
    }).catch(error => console.error('Error preparing SmartEnv:', error));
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

    const variable_adapter = this.config.collections?.smart_completions?.completion_adapters?.SmartCompletionVariableAdapter;
    if (variable_adapter) register_completion_variable_adapter_replacements(variable_adapter);

    this.register_configured_modals();
    this.refresh_status_bar();
    if (!this.main?.register_actions_onload) this.main?.register_command_actions?.();
  }

  publish_loaded() {
    if (this.state !== 'loading' || this.global_ref.smart_env !== this) return;
    register_native_menus(this);
    super.publish_loaded();
    for (const { main } of Object.values(this.smart_env_configs)) {
      const id = main.manifest?.id || 'unknown-plugin';
      if (this.plugin_states[id] !== 'deferred') this.plugin_states[id] = 'loaded';
    }
  }

  /** Loaded waiters share a passive check. Named aliases can be ready earlier. */
  static wait_for({ main } = {}) {
    const env = this.global_env;
    if (main || !env) return wait_for_host(this, main);
    return env._ready_wait ??= wait_for_host(this);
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
      this.browse_smart_plugins(event?.event_source).catch(error => {
        console.error('Failed to open Smart Plugins:', error);
        new Notice('Smart Plugins could not open. Try again.');
      });
    });

    this.events.on('smart_env:load_mobile_requested', () => {
      this.start_mobile_env_load({ source: 'native_notice_button' })
        .catch(error => console.error('Error loading SmartEnv:', error));
    });
  }

  /**
   * Register the native view before layout. Bind its open event once the owner is known.
   * @param {{register_event?: boolean}} [opts] Let a new owner bind the event at layout.
   * @returns {void}
   */
  register_env_item_views({ register_event = false } = {}) {
    const plugin = this.main;
    if (!plugin?.registerView) return;

    const view_registered = plugin.app.viewRegistry?.viewByType?.[EnvStatusView.view_type];
    if (view_registered && this._env_status_owners?.has(plugin)) return;

    try {
      const { event_name, open_method_name } = EnvStatusView.register_item_view(plugin, {
        skip_command_registration: true,
        skip_event_registration: !register_event,
      });

      // An existing view already has a queued open handler, even across Core to Pro replacement.
      if (!view_registered && !this._env_status_owners && !register_event) {
        const { global_ref } = this;
        plugin.app.workspace.onLayoutReady(() => {
          const env = global_ref.smart_env;
          if (!env?.main || env._status_view_subscription) return;
          if (!env.main[open_method_name]) return env.register_env_item_views({ register_event: true });
          try {
            env._status_view_subscription = env.events.on(event_name, params => {
              if (env.main) env.open_env_status_view(params);
            });
          } catch (error) {
            console.error(error);
          }
        });
      }
      this._env_status_owners ??= new WeakSet();
      this._env_status_owners.add(plugin);
    } catch (error) {
      console.error(`Failed to register item view "${EnvStatusView.view_type}"`, error);
    }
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
  start_mobile_env_load(params = {}) {
    const {
      open_progress_view = true,
    } = params;

    if (open_progress_view) {
      this.open_env_status_view({ active: true });
    }

    if (this.state === 'loaded') this.refresh_status_bar();
    return this.load();
  }

  /**
   * Register every modal declared in config that exposes a static register_modal helper.
   * @returns {void}
   */
  register_configured_modals() {
    const modal_entries = Object.entries(this.config.modals || {});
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
    for (const [key, { main }] of Object.entries(this.smart_env_configs)) {
      this[key] = main;
    }
    if (!this.defer_loading) await new Promise((r) => setTimeout(r, 3000)); // wait 3 seconds for other processes to finish
    await this.wait_for_obsidian_sync();

    // A surviving older bundle may still rely on host inventory. Before the Obsidian
    // override, init_fs and init_items came from the same base prototype, even in Pro.
    let sources = this.smart_sources;
    while (sources && !Object.hasOwn(sources, 'init_fs')) sources = Object.getPrototypeOf(sources);
    if (sources && Object.hasOwn(sources, 'init_items')) await this.fs.load_files();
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
    // The renderer is available immediately, but saved notification history arrives during init().
    if (this.collections.event_logs !== 'loaded') return this.open_env_status_view();
    const NotificationsModalClass = this.config.modals.notifications_feed_modal.class;
    const modal = new NotificationsModalClass(this.obsidian_app, this, params);
    modal.open();
  }

  open_milestones_modal() {
    if (this.collections.event_logs !== 'loaded') return this.open_env_status_view();
    const MilestonesModalClass = this.config.modals.milestones_modal.class;
    const modal = new MilestonesModalClass(this.obsidian_app, this);
    modal.open();
  }

  async browse_smart_plugins(event_source = '') {
    if (this.state === 'load_error') return this.open_env_status_view();
    await this.init_smart_secrets();
    if (this.global_ref.smart_env !== this || this.state === 'superceded') return;
    if (this.state === 'load_error') return this.open_env_status_view();
    if (document.querySelector('.smart-env-pro-plugins-modal')) return;
    const BrowseSmartPluginsClass = this.config?.modals?.browse_plugins_modal?.class;
    if (typeof BrowseSmartPluginsClass !== 'function') return;
    const modal = new BrowseSmartPluginsClass(this.obsidian_app, this, event_source);
    modal.open();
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
  console.warn('SmartEnv registration deferred until restart');
  // The legacy global lock callback has no plugin identity and can only request a restart.
  const plugin_id = plugin_instance?.manifest?.id;
  if (plugin_instance) {
    if (!plugin_id || env.main === plugin_instance) return;
    // An ID's loaded state can outlive its owner after uninstall.
    if (Object.values(env.smart_env_configs || {}).some(rec => rec?.main === plugin_instance)) return;
    const registered = plugin_instance.app?.plugins?.plugins?.[plugin_id];
    if (registered && registered !== plugin_instance && registered._loaded !== false) return;
    env.plugin_states ??= {};
    env.plugin_states[plugin_id] = 'deferred';
  }
  show_restart_notice(`Restart Obsidian to load ${plugin_id || 'new plugins'} into the Smart Environment.`);
  if (!plugin_instance) return;
  // Give the arriving plugin time to register, then clean up only its temporary UI.
  setTimeout(() => {
    if (plugin_instance.app?.plugins?.plugins?.[plugin_id] !== plugin_instance) return;
    if (env.plugin_states?.[plugin_id] !== 'deferred' || plugin_instance._loaded === false) return;
    try {
      plugin_instance.unload();
    } catch (error) {
      console.warn(`Error unloading deferred plugin "${plugin_id}" during load attempt of new SmartEnv. This should resolve itself after restart.`, error);
    }
  }, 3000);
}

function show_restart_notice(message) {
  const notice_frag = document.createDocumentFragment();
  notice_frag.createEl('p', { text: message });
  notice_frag.createEl('button', { text: 'Restart Obsidian' }).addEventListener('click', (e) => {
    app.commands.executeCommandById('app:reload');
    e.target.textContent = 'Reloading...';
  });
  new Notice(notice_frag, 0);
}

function handle_outdated_plugins() {
  const smart_plugin_ids = Array.from(app.plugins.enabledPlugins).filter((id) => id.startsWith('smart-'));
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

// A displaced load can be blocked on sync. Re-read the active bundle until it
// publishes readiness, including when a legacy bundle performs the takeover.
async function wait_for_host(Env, main) {
  let env = Env.global_env;
  const initial = env;
  let loading;
  while (!env || !(main ? env[main] : env.state === 'loaded')) {
    // Restored views can still be listening to the original host. Older
    // bundles also lack the loading event. Share this check across views.
    if (!main && env?.state === 'loading' && loading !== env) {
      loading = env;
      if (env !== initial || !env.init) {
        // A retired view's progress listener must not fail the active host.
        try { initial?.events?.emit('smart_env:loading'); }
        catch (error) { console.error(error); }
      }
    }
    if (env?.state === 'superceded') return new Promise(() => {});
    if (env?.state === 'load_error') {
      await env._load_promise;
      throw new Error('SmartEnv failed to load.');
    }
    if (!main && env?.close_registration && Env.is_locked) {
      // Waiters on a replaced host also need to observe the start of loading.
      // Wake them together, then follow the real load promise, independent of UI events.
      if (env._load_promise) await env._load_promise;
      else await (env._load_start ??= new Promise(resolve => { env._resolve_load = resolve; }));
    } else {
      await new Promise(resolve => setTimeout(resolve, main ? 1000 : 100));
    }
    const next_env = Env.global_env;
    if (env && env !== next_env) {
      delete env._ready_wait;
      // Final unload abandons passive callers without resuming setup or reporting a load error.
      if (!next_env) return new Promise(() => {});
    }
    env = next_env;
  }
  if (env.state === 'loaded' && env.on_layout_ready && env._load_promise) return env._load_promise;
  // A legacy winner may lack the native menu registrar.
  if (env.state === 'loaded' && !env._native_menus_teardown) register_native_menus(env);
  return env;
}

// Core and Pro have independent package versions. Compare versions within a track.
function prefer_runtime(candidate, current) {
  if (Boolean(candidate.is_pro) !== Boolean(current.is_pro)) return Boolean(candidate.is_pro);
  return compare_versions(candidate.version, current.constructor.version) > 0;
}

// Leave this unversioned so a legacy host prefers its own versioned collection.
// Older hosts call init again after owner changes and mark queues loaded on completion.
class LegacyComponentFallback {
  static init(env) {
    env.smart_components = new this(env);
  }
  constructor(env) {
    this.render_component = BaseSmartEnv.prototype.render_component.bind(env);
  }
  init() {}
  process_load_queue() {}
}

function invalidate_plugin_config(env) {
  if (env?.invalidate_config) env.invalidate_config();
  else if (env) env._config = null; // Older bundles still read this cache.
}
