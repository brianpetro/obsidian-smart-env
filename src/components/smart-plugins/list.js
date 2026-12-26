import { MarkdownRenderer, Menu, SearchComponent, requestUrl, setIcon } from 'obsidian';
import {
  fetch_server_plugin_list,
  reconcile_pending_installs,
} from '../../utils/smart_plugins.js';
import {
  normalize_positive_epoch_ms,
  normalize_release_version,
  compute_plugin_list_item_state,
  get_plugin_install_state,
  is_current_plugin_env,
  is_plugin_selection_current,
  plugin_disable_pending,
  plugin_is_active,
  plugin_is_running,
  plugin_recovery_required,
  plugin_reload_required,
  resolve_installed_type,
  should_block_pro_install,
  should_offer_plugin_update,
  should_signal_outdated_env_compatibility,
} from '../../utils/smart_plugins_state.js';
import {
  build_plugin_groups,
  find_matching_plugin_offer,
  read_smart_plugins_catalog,
  get_plugin_item_type,
  get_plugin_requested_version,
} from '../../utils/smart_plugins_catalog.js';
import styles from './style.css';
import { run_action_entry } from 'smart-environment/utils/action_entry.js';
import { convert_to_time_ago } from 'smart-utils/convert_to_time_ago.js';
import { convert_to_time_until } from 'smart-utils/convert_to_time_until.js';
import { get_smart_plugins_session, get_smart_plugins_token } from '../../../utils/sc_oauth.js';

const PRO_PLUGINS_URL = 'https://smartconnections.app/pro-plugins/';
const pro_benefits = new Map([
  ['smart-connections', 'Limit matches to one project folder with Pro'],
  ['smart-context', 'Include just one section with Pro'],
  ['smart-chatgpt', 'Keep conversations in your notes with Pro'],
]);

export function build_html(env, params = {}) {
  return `
    <div class="pro-plugins-container">
      <div class="setting-group smart-plugins-store">
        <div class="smart-plugins-login"></div>
        <div class="smart-plugins-tools">
          <button type="button" class="clickable-icon smart-plugins-search-button" aria-label="Search plugins" aria-expanded="false"></button>
          <button type="button" class="clickable-icon smart-plugins-filter-button" aria-label="Filter and manage plugins" aria-haspopup="menu"></button>
        </div>
        <div class="smart-plugins-toolbar" hidden>
          <div class="smart-plugins-search"></div>
          <button type="button" class="smart-plugins-reset" hidden></button>
          <span class="smart-plugins-count" role="status"></span>
        </div>
        <div class="smart-plugins-server-message callout" data-callout="note" style="display:none;">
          <div class="callout-title">
            <div class="callout-icon"></div>
            <div class="callout-title-inner">Store message</div>
          </div>
          <div class="callout-content markdown-rendered"></div>
        </div>
        <div class="smart-plugins-section">
          <div class="smart-plugins-official-list">Loading...</div>
        </div>
        <div class="smart-plugins-section smart-plugins-experimental-section" style="display:none;">
          <div class="smart-plugins-section-title">Experimental</div>
          <div class="smart-plugins-section-description">
            Available to Pro subscribers. These plugins may change quickly.
          </div>
          <div class="smart-plugins-experimental-list"></div>
        </div>
        <details class="smart-plugins-getting-started">
          <summary>Getting started email series</summary>
          <div class="smart-plugins-onboarding"></div>
        </details>
      </div>
    </div>
  `;
}

export async function render(env, params = {}) {
  this.apply_style_sheet(styles);
  const html = build_html.call(this, env, params);
  const frag = this.create_doc_fragment(html);
  const container = frag.firstElementChild;
  post_process.call(this, env, container, params).catch(error => {
    console.error('[smart-plugins:list] Store render failed:', error);
  });
  return container;
}

// One task-specific link per visit. A known subscriber may only need to sign in.
function get_benefit_item(items, result, context_id) {
  if (result.rejected || normalize_positive_epoch_ms(result.sub_exp)) return;
  if (items.some(item => item.is_entitled || item.item_sub_exp || item.pro_companion?.item_sub_exp || item.installed_type === 'pro')) return;
  return items.find(item => (!context_id || item.plugin_id === context_id)
    && pro_benefits.has(item.plugin_id) && item.installed_type === 'core'
    && item.is_loaded && !item.is_deferred && !item.pending_install && !item.should_update
    && (item.has_pro_plugin || item.pro_companion));
}

// Filter the committed rows in place. Searching never refreshes the catalog,
// changes the selected release or creates additional installation controls.
function setup_filters(container, app, experimental_section) {
  const toolbar = container.querySelector('.smart-plugins-toolbar');
  if (!toolbar) return;
  const find = container.querySelector('.smart-plugins-search-button');
  const filter = container.querySelector('.smart-plugins-filter-button');
  const reset = toolbar.querySelector('.smart-plugins-reset');
  const count = toolbar.querySelector('.smart-plugins-count');
  const search = new SearchComponent(toolbar.querySelector('.smart-plugins-search'));
  search.setPlaceholder('Search plugins...');
  search.inputEl.setAttribute('aria-label', 'Search plugins');
  setIcon(find, 'search');
  setIcon(filter, 'list-filter');
  const scopes = [
    ['All plugins', () => true],
    ['Installed', item => item.is_installed],
    ['Enabled', item => item.is_installed && item.is_enabled],
    ['Disabled', item => item.is_installed && !item.is_enabled],
    ['Updates', item => !item.pending_disable && item.should_update],
    ['Needs reload', item => item.is_deferred || item.pending_disable || item.has_outdated_env_compatibility],
    ['Not installed', item => !item.is_installed],
    ['Core installed', item => item.installed_type === 'core'],
    ['Pro installed', item => item.installed_type === 'pro'],
  ];
  let rows = [];
  let scope = scopes[0];
  let compact = false;
  let searching = false;
  let query = [];
  const matches_query = text => query.every(word => text.includes(word));
  const apply = () => {
    query = search.inputEl.value.trim().toLowerCase().split(/\s+/).map(word => word.replace(/^v(?=\d+\.)/, ''));
    const filtered = scope !== scopes[0];
    const managing = searching || filtered || compact || !!search.inputEl.value;
    let matches = 0;
    let experimental = false;
    for (const { item, element, text } of rows) {
      element.hidden = !scope[1](item) || !matches_query(text);
      if (element.hidden) continue;
      matches++;
      if (item.is_experimental) experimental = true;
    }
    experimental_section.style.display = experimental ? '' : 'none';
    container.classList.toggle('is-compact', compact);
    container.classList.toggle('is-managing', managing);
    toolbar.hidden = !managing;
    reset.hidden = !filtered;
    reset.textContent = scope[0] + ' ×';
    reset.setAttribute('aria-label', 'Clear ' + scope[0] + ' filter');
    find.setAttribute('aria-expanded', String(managing));
    filter.classList.toggle('is-active', filtered || compact);
    count.textContent = matches ? matches + (matches === 1 ? ' plugin' : ' plugins') : 'No matching plugins';
  };
  const show_search = (open) => {
    searching = open;
    if (!open) search.setValue('');
    apply();
    if (open) search.inputEl.focus();
    else find.focus();
  };
  search.onChange(apply);
  search.inputEl.addEventListener('focus', () => { searching = true; });
  container.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const from_search = event.target === search.inputEl;
    if (from_search ? event.key !== 'ArrowDown' : !event.target?.classList?.contains('smart-plugins-item-title')) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const visible = rows.filter(row => !row.element.hidden);
    const index = from_search ? -1 : visible.findIndex(row => row.element.contains(event.target));
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? visible.length - 1
      : index + (event.key === 'ArrowDown' ? 1 : -1);
    event.preventDefault();
    if (next < 0) show_search(true);
    else visible[next]?.element.querySelector('.smart-plugins-item-title')?.focus();
  });
  search.inputEl.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    event.preventDefault();
    if (search.inputEl.value) {
      search.setValue('');
      apply();
    } else show_search(false);
  });
  find.addEventListener('click', () => show_search(!searching || compact || scope !== scopes[0]));
  reset.addEventListener('click', () => {
    scope = scopes[0];
    apply();
    (toolbar.hidden ? filter : search.inputEl).focus();
  });
  filter.addEventListener('click', event => {
    const menu = new Menu(app);
    menu.addItem(entry => entry.setTitle(compact ? 'Classic list' : 'Compact list')
      .setIcon(compact ? 'rows-2' : 'list').onClick(() => {
        compact = !compact;
        apply();
      }));
    menu.addSeparator();
    for (const option of scopes) {
      const total = rows.filter(({ item, text }) => matches_query(text) && option[1](item)).length;
      menu.addItem(entry => entry.setTitle(option[0] + ' (' + total + ')')
        .setChecked(scope === option).onClick(() => {
          scope = option;
          apply();
        }));
    }
    menu.showAtMouseEvent(event);
  });
  return entries => {
    rows = entries;
    apply();
  };
}

export async function post_process(env, container, params = {}) {
  const plugin = env.plugin || null;
  const app = env.obsidian_app;

  const login_container = container.querySelector('.smart-plugins-login');
  const onboarding_container = container.querySelector('.smart-plugins-onboarding');
  const official_list_el = container.querySelector('.smart-plugins-official-list');
  const experimental_section_el = container.querySelector('.smart-plugins-experimental-section');
  const experimental_list_el = container.querySelector('.smart-plugins-experimental-list');
  const filter_rows = setup_filters(container, app, experimental_section_el);
  let context_id = params.context_id === 'smart-environment' ? null : params.context_id;
  const server_message_el = container.querySelector('.smart-plugins-server-message');
  const server_message_icon_el = server_message_el?.querySelector('.callout-icon');
  const server_message_title_el = server_message_el?.querySelector('.callout-title-inner');
  const server_message_content_el = server_message_el?.querySelector('.callout-content');

  const handle_pro_badge_click = (event) => {
    const badge = event.target?.closest?.('[data-smart-plugins-pro-badge]');
    if (!badge || !container.contains(badge)) return;

    const source = badge.getAttribute('data-source');
    window.open(build_pro_plugins_url(source), '_external');
  };
  container.addEventListener('click', handle_pro_badge_click);

  const render_component = env.smart_components.render_component.bind(env.smart_components);
  const render_login = async (login_params, is_current) => {
    const login_el = await render_component('smart_plugins_login', env, {
      ...params,
      ...login_params,
    });
    if (!is_current()) return;
    this.empty(login_container);
    if (login_el) login_container.appendChild(login_el);
  };
  const render_onboarding = async (is_current) => {
    const onboarding_el = await render_component('smart_plugins_onboarding', env, params);
    if (!is_current()) return;
    this.empty(onboarding_container);
    if (onboarding_el) onboarding_container.appendChild(onboarding_el);
  };
  const render_server_message = async (message, warning, is_current) => {
    if (!is_current()) return;
    if (server_message_el?.style) server_message_el.style.display = message ? '' : 'none';
    server_message_el?.setAttribute?.('data-callout', warning ? 'warning' : 'note');
    if (server_message_title_el) server_message_title_el.textContent = warning ? 'Account message' : 'Store message';
    if (server_message_icon_el) setIcon(server_message_icon_el, warning ? 'alert-triangle' : 'info');
    if (!server_message_content_el) return;

    // Show account warnings immediately, even when Markdown is slow or unavailable.
    this.empty(server_message_content_el);
    if (!message) return;
    server_message_content_el.textContent = message;
    const staging = this.create_doc_fragment('<div></div>').firstElementChild;
    await MarkdownRenderer.render(app, message, staging, '', plugin);
    if (!is_current() || server_message_el.style.display === 'none') return;
    staging.querySelectorAll('a').forEach(link => link.setAttribute('target', '_external'));
    this.empty(server_message_content_el);
    server_message_content_el.appendChild(staging);
  };
  const render_plugin_items = async (plugin_items, current, benefit_item) => {
    const rows = [];
    for (const item of plugin_items) {
      const row = await render_component('smart_plugins_list_item', item, {
        ...params,
        app,
        env,
        sub_exp: item.root_sub_exp,
        pro_benefit: item === benefit_item ? pro_benefits.get(item.plugin_id) : '',
      });
      if (!current()) return [];
      if (!row) continue;
      let element = row;
      if (!item.has_group_ui) {
        const group_frag = this.create_doc_fragment('<div class="setting-group smart-plugins-item-group"><div class="setting-items"></div></div>');
        element = group_frag.firstElementChild;
        element.querySelector('.setting-items').appendChild(row);
      }
      const text = [item.plugin_id, item.formatted_name, item.installed_version, item.loaded_version, ...item.tags,
        ...[item.core_plugin, item.pro_plugin || item.pro_companion?.pro_plugin].filter(Boolean)
          .flatMap(plugin => [plugin.plugin_id, plugin.item_type, plugin.version, get_plugin_description(plugin)])]
        .join(' ').toLowerCase();
      rows.push({ item, element, text });
    }
    return rows;
  };

  let disposed = false;
  let generation = 0;
  let paint_id = 0;
  let last_session;
  let painted = false;

  // Rebuild rows from live local facts. A local repaint never waits on a
  // pending network refresh or supersedes the remote result.
  const repaint = async (result, is_current) => {
    const id = ++paint_id;
    const current = () => !disposed && id === paint_id;
    // Another surface can refresh while the host index is being rebuilt.
    const change = app.plugins._smart_plugin_change;
    if (change) await change;
    if (!current() || !is_current()) return;
    if (plugin_recovery_required(env)) {
      // A failed host scan is not evidence that every plugin was removed.
      filter_rows?.([]);
      this.empty(official_list_el);
      this.empty(experimental_list_el);
      experimental_section_el.style.display = 'none';
      const message = env.smart_plugins_recovery_required === true
        ? 'Check installed plugin files and restore any incomplete changes. Reload Obsidian before continuing.'
        : 'Could not verify installed plugins. Reload Obsidian before continuing.';
      official_list_el.appendChild(this.create_doc_fragment(`<div class="error" role="alert">${message}</div>`));
      return;
    }
    const groups = build_plugin_groups(result.catalog, app.plugins.manifests, env.pending_plugin_installs);
    if (env.pending_plugin_installs) {
      const changed = await reconcile_pending_installs(env, groups);
      if (!current() || !is_current()) return;
      if (changed || app.plugins._smart_plugin_change) return repaint(result, is_current);
    }
    const official_items = [];
    const experimental_items = [];
    for (const group of groups.values()) {
      const item = new PluginListItem(env, group, { root_sub_exp: result.sub_exp });
      const section = item.is_experimental ? experimental_items : official_items;
      section.push(item);
    }
    // Chat uses separate package IDs. Fold only a locked listing into Core.
    // Both installations and any entitled install action always keep their own IDs.
    for (const section of [official_items, experimental_items]) {
      const chat = section.find(item => item.plugin_id === 'smart-chatgpt' && item.installed_type === 'core');
      const pro = section.find(item => item.plugin_id === 'smart-chat' && item.has_pro_plugin);
      if (chat && !chat.has_pro_plugin && pro && !pro.has_core_plugin && !pro.is_installed && !pro.is_entitled) {
        chat.pro_companion = pro;
        section.splice(section.indexOf(pro), 1);
      }
    }
    const benefit_item = get_benefit_item([...official_items, ...experimental_items], result, context_id);
    const official = await render_plugin_items(official_items, current, benefit_item);
    if (!current()) return;
    const experimental = await render_plugin_items(experimental_items, current, benefit_item);
    if (!current() || !is_current()) return;

    // Discovery can change while rows render. Do not mount a control
    // whose installation facts disagree with the row it belongs to.
    const stale = item => !item.selection_current() || (item.pro_companion && !item.pro_companion.selection_current());
    if (official_items.some(stale) || experimental_items.some(stale)) return;

    // The modal itself or its content may scroll. Capture at commit so
    // scrolling during an install is respected when the rows are replaced.
    let scroller = container;
    while (scroller && !scroller.scrollTop) scroller = scroller.parentElement;
    const scroll_top = scroller?.scrollTop;
    this.empty(official_list_el);
    this.empty(experimental_list_el);
    for (const row of official) official_list_el.appendChild(row.element);
    for (const row of experimental) experimental_list_el.appendChild(row.element);
    experimental_section_el.style.display = experimental_items.length ? '' : 'none';
    if (benefit_item) context_id = benefit_item.plugin_id;
    filter_rows?.([...official, ...experimental]);
    if (scroller) scroller.scrollTop = scroll_top;
  };

  const render_smart_plugins = async (event = {}) => {
    if (disposed) return;
    const session = get_smart_plugins_session(env);
    const local_only = event.local_only === true;
    const render_id = local_only ? generation : ++generation;
    const is_current = () => !disposed && render_id === generation
      && session === get_smart_plugins_session(env)
      && is_current_plugin_env(env, app);

    // Each mount must clear its own old controls, even if a sibling already
    // started a read for the new account.
    const shared = env._smart_plugins_catalog;
    const available = shared?.session === session && shared.result;
    const reset = last_session !== session || (local_only && painted && !available);
    if (reset) {
      ++paint_id;
      last_session = session;
      painted = false;
      filter_rows?.([]);
      this.empty(official_list_el);
      this.empty(experimental_list_el);
      experimental_section_el.style.display = 'none';
      this.empty(login_container);
      if (server_message_el) server_message_el.style.display = 'none';
      if (server_message_content_el) this.empty(server_message_content_el);
    }

    try {
      if (local_only) {
        if (reset) {
          official_list_el.appendChild(this.create_doc_fragment('<button class="retry">Refresh Smart Plugins</button>'));
          official_list_el.querySelector('.retry')?.addEventListener('click', render_smart_plugins);
          await render_login({ auth_state: session ? 'checking' : 'signed_out', sub_exp: null }, is_current);
        } else if (painted) {
          await repaint(available, is_current);
        }
        return;
      }

      const [result] = await Promise.all([
        read_smart_plugins_catalog(env, {
          get_session: get_smart_plugins_session,
          get_token: get_smart_plugins_token,
          authenticated: Boolean(session),
          auth_event: build_store_event_payload(params, {
            event_source: 'smart_plugins_list', recommended_track: 'pro',
          }),
          fetch_list: (token = get_smart_plugins_token(env)) => fetch_server_plugin_list(token),
          request_url: requestUrl,
        }),
        !painted && render_login({ auth_state: session ? 'checking' : 'signed_out', sub_exp: null }, is_current),
      ]);
      if (!result || !is_current()) return;
      await render_login({
        auth_state: result.rejected ? 'invalid' : session ? 'signed_in' : 'signed_out',
        sub_exp: result.sub_exp,
      }, is_current);
      if (!is_current()) return;
      render_onboarding(is_current).catch(console.error);
      render_server_message(
        result.rejected ? build_invalid_credentials_message(result.message) : result.message,
        result.rejected,
        is_current,
      ).catch(console.error);
      if (!is_current()) return;
      painted = true;
      await repaint(result, is_current);
    } catch (err) {
      if (!is_current()) return;
      console.error('[smart-plugins:list] Failed to refresh Store:', err);
      ++paint_id;
      painted = false;
      filter_rows?.([]);
      this.empty(official_list_el);
      this.empty(experimental_list_el);
      experimental_section_el.style.display = 'none';
      if (server_message_el) server_message_el.style.display = 'none';
      official_list_el.appendChild(this.create_doc_fragment('<div class="error"><p>Failed to load plugin information.</p><button class="retry">Retry</button></div>'));
      const retry_button = official_list_el.querySelector('.retry');
      if (retry_button) retry_button.addEventListener('click', render_smart_plugins);
    }
  };

  const disposers = [];
  disposers.push(() => container.removeEventListener('click', handle_pro_badge_click));
  disposers.push(env.events.on('smart_plugins_oauth_completed', render_smart_plugins));
  disposers.push(env.events.on('pro_plugins:logged_out', render_smart_plugins));
  disposers.push(env.events.on('smart_plugins:store_refresh', render_smart_plugins));
  // DEPRECATED: retain as a read-only Store refresh alias during migration.
  disposers.push(env.events.on('pro_plugins:refresh', render_smart_plugins));
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    disposers.forEach(disposer => disposer?.());
    params.signal?.removeEventListener('abort', dispose);
  };
  if (params.signal?.aborted) {
    dispose();
    return container;
  }
  params.signal?.addEventListener('abort', dispose, { once: true });
  if (!params.signal) this.attach_disposer?.(container, dispose);

  emit_store_event(env, 'pro_plugins:viewed', params, {
    event_source: 'smart_plugins_list',
    recommended_track: 'pro',
  });
  await render_smart_plugins();
  return container;
}

function build_pro_plugins_url(source = '') {
  const safe_source = String(source || '').trim() || 'plugin-store-pro-badge';
  return `${PRO_PLUGINS_URL}?utm_source=${encodeURIComponent(safe_source)}`;
}

function get_source_surface(params = {}) {
  const source_surface = String(
    params.source_surface ||
    params.event_source ||
    'plugin_store'
  ).trim();
  return source_surface || 'plugin_store';
}

function build_store_event_payload(params = {}, extra = {}) {
  return {
    plugin_key: null,
    feature_key: null,
    source_surface: get_source_surface(params),
    recommended_track: null,
    ...extra,
  };
}

function emit_store_event(env, event_key, params = {}, extra = {}) {
  env?.events?.emit?.(event_key, build_store_event_payload(params, extra));
}

export class PluginListItem {
  constructor(env, plugins = {}, params = {}) {
    this.env = env;
    this.app = env.obsidian_app;
    this.plugin_group = plugins;
    // Keep the rendered offers independent of in-place catalog changes.
    this.core_plugin = plugins.core && { ...plugins.core };
    this.pro_plugin = plugins.pro && { ...plugins.pro };
    this.session = env._smart_plugins_catalog?.session;
    this.root_sub_exp = normalize_positive_epoch_ms(params.root_sub_exp);
    this.selection = get_plugin_install_state(env, this.plugin_id, plugins);
  }

  get plugin_id() {
    return String(
      this.core_plugin?.plugin_id ||
      this.pro_plugin?.plugin_id ||
      ''
    ).trim();
  }

  get has_core_plugin() {
    return Boolean(this.core_plugin);
  }

  get has_pro_plugin() {
    return Boolean(this.pro_plugin);
  }

  get has_group_ui() {
    return this.has_core_plugin && this.has_pro_plugin;
  }

  get display_item_type() {
    if (this.has_group_ui) return 'group';
    return get_plugin_item_type(this.primary_plugin) || 'pro';
  }

  get primary_plugin() {
    return this.core_plugin || this.pro_plugin || null;
  }

  get installed_manifest() {
    return this.app.plugins?.manifests?.[this.plugin_id] || null;
  }

  get pending_install() {
    return this.env?.pending_plugin_installs?.[this.plugin_id] || null;
  }

  get pending_disable() {
    return plugin_disable_pending(this.env, this.plugin_id);
  }

  get is_enabled() {
    return this.app.plugins.enabledPlugins.has(this.plugin_id);
  }

  get running_plugin() {
    return plugin_is_running(this.app, this.plugin_id) ? this.app.plugins.plugins[this.plugin_id] : null;
  }

  get installed_type() {
    return resolve_installed_type({
      manifest: this.installed_manifest,
      pending_install: this.pending_install,
      plugin_group: this.plugin_group,
    });
  }

  get loaded_version() {
    return this.running_plugin?.manifest?.version || null;
  }

  get loaded_env_version() {
    return this.running_plugin?.SmartEnv?.version || '';
  }

  get installed_version() {
    return normalize_release_version(this.pending_install?.version)
      || normalize_release_version(this.installed_manifest?.version)
      || null
    ;
  }

  get is_entitled() {
    return this.pro_plugin?.entitled === true;
  }

  get tags() {
    return [...new Set([
      ...get_plugin_tags(this.core_plugin),
      ...get_plugin_tags(this.pro_plugin),
    ])];
  }

  get is_experimental() {
    return this.tags.includes('experimental');
  }

  get item_sub_exp() {
    return normalize_positive_epoch_ms(this.pro_plugin?.sub_exp);
  }

  get should_show_item_subscription_state() {
    return this.has_pro_plugin
      && this.root_sub_exp === null
      && this.item_sub_exp !== null
    ;
  }

  get subscription_status_text() {
    if (!this.should_show_item_subscription_state) {
      return '';
    }

    if (this.item_sub_exp < Date.now()) {
      return `Subscription expired ${convert_to_time_ago(this.item_sub_exp)}.`;
    }

    return `Subscription active, renews ${convert_to_time_until(this.item_sub_exp)}.`;
  }

  get formatted_name() {
    if (this.has_group_ui) {
      return format_plugin_name(get_plugin_name(this.core_plugin))
        || format_plugin_name(get_plugin_name(this.pro_plugin))
        || this.plugin_id
      ;
    }

    return format_plugin_name(get_plugin_name(this.primary_plugin))
      || this.plugin_id
    ;
  }

  get label() {
    return get_plugin_label(this.primary_plugin) || this.plugin_id || 'plugin';
  }

  get formatted_description() {
    return get_plugin_description(this.primary_plugin);
  }

  get is_loaded() {
    return Boolean(this.installed_type && this.is_enabled && plugin_is_active(this.env, this.plugin_id));
  }

  get is_deferred() {
    return Boolean(this.installed_type && this.is_enabled
      && plugin_reload_required(this.env, this.plugin_id, this.installed_version));
  }

  get should_update() {
    const installed_type = this.installed_type;
    if (!installed_type) return false;

    const installed_plugin = this.get_track_plugin(installed_type);
    return should_offer_plugin_update({
      item_type: installed_type,
      installed_type,
      is_entitled: this.is_entitled,
      server_version: normalize_release_version(installed_plugin?.version),
      installed_version: this.installed_version,
    });
  }

  get has_outdated_env_compatibility() {
    const installed_type = this.installed_type;
    if (!installed_type) return false;

    return should_signal_outdated_env_compatibility({
      item_type: installed_type,
      installed_type,
      is_entitled: this.is_entitled,
      is_enabled: this.is_enabled,
      is_loaded: this.is_loaded,
      is_deferred: this.is_deferred,
      loaded_env_version: this.loaded_env_version,
    });
  }

  get is_installed() {
    return Boolean(this.installed_type);
  }

  get computed_state() {
    const { row, track_states } = compute_plugin_list_item_state({
      has_core_plugin: this.has_core_plugin,
      has_pro_plugin: this.has_pro_plugin,
      display_item_type: this.display_item_type,
      installed_type: this.installed_type,
      is_entitled: this.is_entitled,
      should_update: !this.pending_disable && this.should_update,
      has_outdated_env_compatibility: this.has_outdated_env_compatibility,
      is_deferred: this.is_deferred || this.pending_disable,
      is_loaded: this.is_loaded,
      is_enabled: this.is_enabled,
    });

    for (const track of Object.values(track_states)) {
      if (!track) continue;
      track.plugin = this.get_track_plugin(track.item_type);
      track.control_specs = this.get_control_specs_for_state(track.control_state, track.item_type);
    }

    // The selected row comes from track_states. Keep its controls independently mutable.
    return {
      row: row && { ...row, control_specs: row.control_specs.map(spec => ({ ...spec })) },
      track_states,
    };
  }

  get control_specs() {
    return this.computed_state.row?.control_specs || [];
  }

  get_track_state(item_type) {
    return this.computed_state.track_states?.[item_type] || null;
  }

  get_control_specs_for_state(control_state, item_type = this.installed_type) {
    if (item_type === 'pro' && this.is_entitled && ['can_install_pro', 'core_installed'].includes(control_state)
      && !get_plugin_requested_version(this.pro_plugin)) {
      return [{ type: 'status', text: 'Release unavailable' }];
    }
    const toggle_value = this.installed_type === item_type && this.is_enabled;
    const enabled_toggle = {
      type: 'toggle',
      item_type,
      value: toggle_value,
      text: 'Enabled',
    };

    if (control_state === 'core_installed' && !this.is_entitled) control_state = 'cant_install';
    switch (control_state) {
      case 'deferred': {
        const installed_version = this.installed_version;
        let reload_text = installed_version && installed_version !== 'unknown'
          ? `Reload required to activate v${installed_version}`
          : 'Reload required to activate'
        ;
        if (this.pending_disable) reload_text = 'Reload required to disable';
        return [
          { type: 'button', action: 'restart_obsidian', text: reload_text, variant: 'primary' },
          enabled_toggle,
        ];
      }
      case 'update_available': {
        const track_version = normalize_release_version(this.get_track_plugin(item_type)?.version);
        const installed_status_text = this.is_loaded
          ? 'Active'
          : this.is_enabled
            ? 'Enabled'
            : 'Installed'
        ;
        return [
          { type: 'status', text: installed_status_text },
          {
            type: 'button',
            action: 'install',
            text: track_version && track_version !== 'unknown'
              ? `Update to v${track_version}`
              : 'Update',
            variant: 'primary',
          },
          enabled_toggle,
        ];
      }
      case 'outdated_env':
        return [
          {
            type: 'button',
            action: 'restart_obsidian',
            text: 'Reload required for Smart Environment',
            variant: 'primary',
          },
          enabled_toggle,
        ];
      case 'loaded':
        return [
          { type: 'status', text: 'Active' },
          { type: 'button', action: 'open_settings', text: 'Open settings', variant: 'secondary' },
          enabled_toggle,
        ];
      case 'installed':
        return [
          { type: 'status', text: 'Enabled' },
          enabled_toggle,
        ];
      case 'can_enable':
        return [
          { type: 'status', text: 'Installed' },
          { type: 'toggle', item_type, value: false, text: 'Enable' },
        ];
      case 'included_in_pro':
        return [
          { type: 'status', text: 'Included in Pro' },
        ];
      case 'core_installed':
        return [
          { type: 'status', text: 'Core installed' },
          { type: 'toggle', action: 'install', item_type, value: false, text: 'Replace Core with Pro' },
        ];
      case 'can_install_core_only':
        return [
          { type: 'toggle', action: 'install', item_type, value: false, text: 'Install Core' },
        ];
      case 'can_install_pro':
        return [
          { type: 'toggle', action: 'install', item_type, value: false, text: 'Install Pro' },
        ];
      case 'cant_install':
        return [
          { type: 'status', text: 'Requires Pro' },
          { type: 'toggle', action: 'install', item_type, value: false, text: 'Install Pro', disabled: true },
        ];
      case 'can_install':
      default:
        return [
          { type: 'toggle', action: 'install', item_type, value: false, text: 'Install' },
        ];
    }
  }

  get_track_control_specs(item_type) {
    return this.get_track_state(item_type)?.control_specs || [];
  }

  get_busy_text_for_track(item_type, action, control_state = null) {
    switch (action) {
      case 'install':
        // Older renderers pass only the track and action.
        control_state ??= (this.has_group_ui ? this.get_track_state(item_type) : this.computed_state.row)?.control_state;
        return ['update_available', 'outdated_env'].includes(control_state)
          ? 'Updating…'
          : 'Installing…'
        ;
      case 'enable':
        return 'Enabling…';
      default:
        return '';
    }
  }

  get_track_plugin(item_type) {
    if (item_type === 'core') return this.core_plugin;
    if (item_type === 'pro') return this.pro_plugin;
    return null;
  }

  get_track_name(item_type) {
    return format_plugin_name(get_plugin_name(this.get_track_plugin(item_type)))
      || this.formatted_name
      || this.plugin_id
    ;
  }

  get_track_description(item_type) {
    return get_plugin_description(this.get_track_plugin(item_type));
  }

  get_track_icon_name(item_type) {
    return get_plugin_icon_name(this.get_track_plugin(item_type));
  }

  get_track_meta_text(item_type) {
    const plugin = this.get_track_plugin(item_type);
    const meta = [];
    const version = normalize_release_version(plugin?.version);
    const installed = this.installed_type === item_type ? this.installed_version : '';
    const running = installed && normalize_release_version(this.loaded_version);
    const pending = running && running !== installed;
    const last_updated = normalize_positive_epoch_ms(plugin?.last_updated);
    const one_month_ago = Date.now() - (30 * 24 * 60 * 60 * 1000);

    if (pending) meta.push(`Running v${running}`, `Installed v${installed}`);
    if (version && version !== 'unknown') {
      if (installed && version !== installed) {
        if (!pending) meta.push(`Current v${installed}`);
        meta.push(`${this.should_update ? 'Available' : 'Store'} v${version}`);
      } else if (!pending) {
        meta.push(`v${version}`);
      }
    }
    if (last_updated && last_updated >= one_month_ago) {
      meta.push(`Updated ${convert_to_time_ago(last_updated)}`);
    }

    return meta.join(' - ');
  }

  get_track_link_items(item_type) {
    const plugin = this.get_track_plugin(item_type) || this.primary_plugin;
    const links = [];
    const seen_urls = new Set();
    const add_link = (title, icon, url) => {
      const safe_url = String(url || '').trim();
      if (!safe_url || seen_urls.has(safe_url)) return;
      seen_urls.add(safe_url);
      links.push({ title, icon, url: safe_url });
    };
    const main_url = get_plugin_main_url(plugin);
    const plugin_id = String(plugin?.plugin_id || '').trim();
    const release_page_url = this.installed_type === item_type
      ? build_plugin_release_page_url(plugin, this.installed_version)
      : ''
    ;

    add_link('Release notes', 'file-text', release_page_url);
    add_link('Getting started', 'rocket', build_getting_started_url(main_url));
    if (item_type === 'core' && plugin_id) {
      add_link(
        'Obsidian plugin listing',
        'obsidian',
        `https://community.obsidian.md/plugins/${encodeURIComponent(plugin_id)}`,
      );
    }
    add_link('Details', 'info', plugin?.details_url);
    add_link('Documentation', 'book-open', plugin?.docs_url);
    add_link('Learn more', 'help-circle', plugin?.info_url);
    if (item_type !== 'core') {
      add_link('Plugin page', 'external-link', main_url);
    }

    return links;
  }

  get_track_canonical_url(item_type) {
    const plugin = this.get_track_plugin(item_type) || this.primary_plugin;
    return get_plugin_canonical_url(plugin)
      || get_plugin_details_url(plugin)
      || PRO_PLUGINS_URL
    ;
  }

  get_track_details_url(item_type) {
    const plugin = this.get_track_plugin(item_type) || this.primary_plugin;
    const release_page_url = this.installed_type === item_type
      ? build_plugin_release_page_url(plugin, this.installed_version)
      : ''
    ;

    return release_page_url
      || get_plugin_details_url(plugin)
      || get_plugin_canonical_url(plugin)
      || ''
    ;
  }

  get_track_subscription_status_text(item_type) {
    if (item_type !== 'pro') return '';
    return this.subscription_status_text;
  }

  selection_current(plugin) {
    let current = is_plugin_selection_current(this.env, this.plugin_id, this.plugin_group, this.selection, this.app);
    // Only installation depends on the selected account and release.
    if (current && plugin) {
      const catalog = this.env._smart_plugins_catalog;
      const offer = find_matching_plugin_offer(catalog?.result?.catalog, plugin);
      current = Boolean(offer) && catalog.session === this.session && this.session === get_smart_plugins_session(this.env)
        && (plugin.item_type !== 'pro' || (offer.entitled === true) === (plugin.entitled === true));
    }
    if (!current) this.env.events.emit('smart_plugins:store_refresh', { local_only: true });
    return current;
  }

  async handle_track_action(item_type, action, params = {}) {
    if (params.signal?.aborted) return;
    switch (action) {
      case 'install': return await this.install(item_type, params);
      case 'enable': return await this.set_enabled(item_type, true);
      case 'disable': return await this.set_enabled(item_type, false);
      case 'restart_obsidian': return this.restart_obsidian();
      case 'open_settings': return this.open_settings(params);
      case 'learn_more': return this.open_track_plugin_url(item_type, params);
      case 'open_details': return this.open_track_details_url(item_type);
    }
  }

  async install(item_type, params) {
    const plugin = this.get_track_plugin(item_type);
    if (!plugin || !this.selection_current(plugin)) return;
    const plugin_label = get_plugin_label(plugin);
    if (should_block_pro_install({ item_type, is_entitled: this.is_entitled })) {
      emit_store_event(this.env, 'pro_plugins:install_blocked', params, {
        plugin_key: this.plugin_id,
        recommended_track: 'pro',
        level: 'warning',
        message: `${plugin_label} requires an active Pro entitlement.`,
        event_source: 'browse_smart_plugins.list_item.install',
      });
      return;
    }

    const was_installed = this.is_installed;
    const is_pro = item_type === 'pro';
    const prefix = is_pro ? 'pro_plugins' : 'smart_plugins';
    const event_source = 'browse_smart_plugins.list_item';
    const pro_event = {
      plugin_key: this.plugin_id, recommended_track: 'pro', event_source: 'browse_smart_plugins.list_item.install',
    };
    if (is_pro) emit_store_event(this.env, 'pro_plugin_install_clicked', params, pro_event);
    this.env.events.emit(`${prefix}:install_started`, {
      level: 'debug', message: `Installing "${plugin_label}" ...`, event_source,
    });

    const requested_version = get_plugin_requested_version(plugin);
    let result;
    try {
      // A synchronous install_started listener may have replaced the offered source.
      if (params.signal?.aborted || !this.selection_current(plugin)) return;
      result = await run_action_entry(this.env, 'env_install_smart_plugin', {
        plugin_id: this.plugin_id, item_type,
        ...(is_pro || requested_version ? { requested_version } : { resolve_missing_tag: true, signal: params.signal }),
      }, { event_source });
    } catch (error) {
      if (error.code !== 'smart_plugins_stale_offer' && error !== params.signal?.reason) {
        this.env.events.emit(`${prefix}:install_failed`, {
          level: 'error', message: `Install failed: ${error.message}`, event_source,
        });
      }
      if (this.env.smart_plugins_recovery_required) {
        this.env.events.emit('smart_plugins:store_refresh', { local_only: true, event_source });
      } else {
        this.selection_current(plugin);
      }
      return;
    }

    if (result.changed) {
      // Late activation already issues the SmartEnv restart notice.
      const notify_reload = was_installed && result.reload_required;
      if (!was_installed && plugin.install_method === 'obsidian' && result.enabled && !result.warning) {
        this.env.events.emit('pro_plugins:enabled', {
          level: 'debug', message: `${this.label} enabled.`, event_source,
        });
      }
      this.env.events.emit(`${prefix}:install_completed`, {
        level: result.warning ? 'warning' : notify_reload ? 'attention' : 'debug',
        message: result.warning || (result.reload_required
          ? `${plugin_label} installed. Reload Obsidian to finish the change.`
          : `${plugin_label} installed successfully.`),
        ...(notify_reload && { btn_text: 'Reload Obsidian', btn_callback: 'app:reload' }),
        event_source,
      });
      if (is_pro) emit_store_event(this.env, 'pro_plugin_installed', params, pro_event);
    }
    this.env.events.emit('smart_plugins:store_refresh', { local_only: true, event_source });
    if (result.changed && (is_pro || plugin.install_method === 'github') && typeof params.on_installed === 'function') {
      try {
        await params.on_installed();
      } catch (error) {
        console.warn('[smart-plugins:list] Post-install callback failed', error);
      }
    }
  }

  async set_enabled(item_type, enabled) {
    if (!this.selection_current()) return false;
    const event_source = 'browse_smart_plugins.list_item.' + (enabled ? 'enable' : 'disable');
    const plugin_label = get_plugin_label(this.get_track_plugin(item_type));
    let result;
    try {
      result = await run_action_entry(this.env, 'env_set_smart_plugin_enabled', {
        plugin_id: this.plugin_id, item_type, enabled,
      }, { event_source });
    } catch (error) {
      this.env.events.emit(enabled ? 'pro_plugins:enable_failed' : 'smart_plugins:disable_failed', {
        level: 'error',
        message: `${enabled ? 'Enable' : 'Disable'} failed: ${error.message}`,
        event_source,
      });
      this.env.events.emit('smart_plugins:store_refresh', { local_only: true, event_source });
      return false;
    }
    if (result.changed) {
      this.env.events.emit(enabled ? 'pro_plugins:enabled' : 'smart_plugins:disable_completed', {
        level: result.warning ? 'warning' : enabled ? 'debug' : 'attention',
        message: result.warning || (enabled
          ? `${this.label} enabled.`
          : `${plugin_label} will be disabled after reloading Obsidian.`),
        ...(!enabled && { btn_text: 'Reload Obsidian', btn_callback: 'app:reload' }),
        event_source,
      });
    }
    this.env.events.emit('smart_plugins:store_refresh', { local_only: true, event_source });
    return result.enabled === enabled;
  }

  restart_obsidian() {
    if (typeof this.app?.commands?.executeCommandById === 'function') {
      this.app.commands.executeCommandById('app:reload');
      return;
    }
    window.location.reload();
  }

  async open_settings(params = {}) {
    const settings = this.app.setting;
    if (settings.containerEl?.isConnected || params.context_id) params.close_store?.();
    await settings.open();
    await settings.openTabById(this.plugin_id);
  }

  open_track_details_url(item_type) {
    const details_url = this.get_track_details_url(item_type) || PRO_PLUGINS_URL;
    window.open(with_utm_source(details_url, 'plugin-store'), '_external');
  }

  open_track_plugin_url(item_type, params = {}) {
    if (item_type === 'pro' && this.has_pro_plugin && !this.is_entitled) {
      emit_store_event(this.env, 'pro_trial_cta_clicked', params, {
        plugin_key: this.plugin_id,
        recommended_track: 'pro',
        event_source: 'browse_smart_plugins.list_item.learn_more',
      });
    }
    const url = this.get_track_canonical_url(item_type) || PRO_PLUGINS_URL;
    window.open(with_utm_source(url, 'plugin-store'), '_external');
  }

  open_track_link_url(item_type, url, params = {}) {
    if (item_type === 'pro' && this.has_pro_plugin && !this.is_entitled) {
      emit_store_event(this.env, 'pro_trial_cta_clicked', params, {
        plugin_key: this.plugin_id,
        recommended_track: 'pro',
        event_source: 'browse_smart_plugins.list_item.menu',
      });
    }
    window.open(with_utm_source(url, 'plugin-store-menu'), '_external');
  }
}

function get_plugin_name(plugin = {}) {
  return String(plugin?.item_name || plugin?.name || plugin?.plugin_id || '').trim();
}

function get_plugin_label(plugin = {}) {
  return String(
    plugin?.item_name ||
    plugin?.name ||
    plugin?.plugin_id ||
    plugin?.repo ||
    'plugin'
  ).trim();
}

function get_plugin_description(plugin = {}) {
  return String(plugin?.item_desc || plugin?.description || '').trim();
}

function get_plugin_icon_name(plugin = {}) {
  return String(plugin?.icon_name || '').trim();
}

function get_plugin_main_url(plugin = {}) {
  return String(plugin?.main_url || plugin?.url || '').trim();
}

function get_plugin_canonical_url(plugin = {}) {
  return String(
    plugin?.main_url ||
    plugin?.url ||
    plugin?.info_url ||
    plugin?.details_url ||
    plugin?.docs_url ||
    ''
  ).trim();
}

function get_plugin_details_url(plugin = {}) {
  return String(
    plugin?.details_url ||
    plugin?.docs_url ||
    plugin?.info_url ||
    plugin?.url ||
    ''
  ).trim();
}

function build_plugin_release_page_url(plugin = {}, version = '') {
  const main_url = get_plugin_main_url(plugin);
  const version_slug = get_release_page_slug(version);
  if (!main_url || !version_slug) return '';

  const base_url = main_url
    .split('#')[0]
    .split('?')[0]
    .replace(/\/+$/, '')
  ;
  if (!base_url) return '';

  return `${base_url}/releases/${version_slug}/`;
}

function get_release_page_slug(version = '') {
  const version_pcs = normalize_release_version(version).split('.');
  const major = String(version_pcs[0] || '').trim();
  const minor = String(version_pcs[1] || '').trim();
  if (!major || !minor) return '';
  return `${major}-${minor}`;
}

function build_getting_started_url(url = '') {
  const base_url = String(url || '')
    .split('#')[0]
    .split('?')[0]
    .replace(/\/+$/, '')
  ;
  return base_url ? `${base_url}/getting-started/` : '';
}

function get_plugin_tags(plugin = {}) {
  return Array.isArray(plugin?.tags)
    ? plugin.tags
      .map((tag) => String(tag || '').trim().toLowerCase())
      .filter(Boolean)
    : []
  ;
}

function format_plugin_name(name = '') {
  return String(name || '')
    .replace(/\bSmart\s+/g, '')
    .replace(/\bPro\b/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  ;
}

function with_utm_source(url, source) {
  if (!url) return PRO_PLUGINS_URL;
  return url.includes('?')
    ? `${url}&utm_source=${source}`
    : `${url}?utm_source=${source}`
  ;
}

function build_invalid_credentials_message(server_message = '') {
  const default_message = 'Invalid account credentials. Log out and log in again.';
  const safe_server_message = String(server_message || '').trim();

  if (!safe_server_message) {
    return default_message;
  }

  const normalized_safe_message = safe_server_message.toLowerCase();
  if (
    normalized_safe_message === 'unauthorized' ||
    normalized_safe_message === default_message.toLowerCase()
  ) {
    return default_message;
  }

  return `${default_message}\n\n${safe_server_message}`;
}
