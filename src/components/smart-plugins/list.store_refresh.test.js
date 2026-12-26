import test from 'ava';
import * as catalog from '../../utils/smart_plugins_catalog.js';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { merge_env_config } from 'smart-environment/utils/merge_env_config.js';
import { escape_html } from 'smart-utils/escape_html.js';
import * as state from '../../utils/smart_plugins_state.js';

function create_element() {
  const selectors = new Map();
  const listeners = new Map();
  return {
    children: [],
    style: {},
    attributes: {},
    textContent: '',
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    addEventListener(event_key, callback) {
      if (!listeners.has(event_key)) listeners.set(event_key, []);
      listeners.get(event_key).push(callback);
    },
    removeEventListener(event_key, callback) {
      const next_listeners = (listeners.get(event_key) || [])
        .filter((listener) => listener !== callback)
      ;
      listeners.set(event_key, next_listeners);
    },
    contains(element) {
      return Boolean(element);
    },
    get_event_listeners(event_key) {
      return listeners.get(event_key) || [];
    },
    querySelector(selector) {
      return selectors.get(selector) || null;
    },
    querySelectorAll() {
      return [];
    },
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    set_selector(selector, element) {
      selectors.set(selector, element);
      return element;
    },
  };
}

function create_store_container() {
  const container = create_element();
  const server_message = create_element();
  server_message.set_selector('.callout-icon', create_element());
  server_message.set_selector('.callout-title-inner', create_element());
  server_message.set_selector('.callout-content', create_element());

  container.set_selector('.smart-plugins-login', create_element());
  container.set_selector('.smart-plugins-onboarding', create_element());
  container.set_selector('.smart-plugins-official-list', create_element());
  container.set_selector('.smart-plugins-experimental-section', create_element());
  container.set_selector('.smart-plugins-experimental-list', create_element());
  container.set_selector('.smart-plugins-server-message', server_message);
  return container;
}

function load_component(params = {}) {
  const dir_name = path.dirname(fileURLToPath(import.meta.url));
  const file_path = path.join(dir_name, 'list.js');
  const full_source = fs.readFileSync(file_path, 'utf8');
  const source = full_source
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\s*/gm, '')
    .replace(/\bexport\s+(?=(?:async\s+)?function|class|const)/g, '')
    .concat('\nmodule.exports = { build_html, render, post_process, get_benefit_item, PluginListItem };\n')
  ;

  const context = vm.createContext({
    module: { exports: {} },
    exports: {},
    console,
    Date,
    Set,
    Map,
    String,
    Number,
    Boolean,
    Array,
    JSON,
    Math,
    URL,
    TextDecoder,
    TextEncoder,
    MarkdownRenderer: params.MarkdownRenderer || { async render() {} },
    reconcile_pending_installs: params.reconcile_pending_installs,
    convert_to_time_ago() {
      return 'ago';
    },
    convert_to_time_until() {
      return 'soon';
    },
    fetch_server_plugin_list: params.fetch_server_plugin_list,
    get_smart_plugins_session() {
      return params.token ? 'test-session' : null;
    },
    get_smart_plugins_token() {
      return params.token || '';
    },
    ...catalog,
    ...state,
    requestUrl: async () => ({
      json: {
        tag_name: '1.0.0',
      },
    }),
    setIcon() {},
    styles: '',
    window: {
      app: null,
      open(url, target) {
        params.open_calls?.push({ url, target });
      },
      location: {
        reload() {},
      },
    },
  });

  const script = new vm.Script(source, { filename: file_path });
  script.runInContext(context);
  return context.module.exports;
}

test('Store refresh events rerender without refreshing manifests', async (t) => {
  const fetch_calls = [];
  let rows = 0;
  const load_manifest_calls = [];
  const open_calls = [];
  const handlers = new Map();
  const app = {
    plugins: {
      enabledPlugins: new Set(),
      manifests: {},
      plugins: {},
      async loadManifests() {
        load_manifest_calls.push(true);
      },
    },
    vault: {
      configDir: '.obsidian',
      adapter: {},
      getName() {
        return 'Plugin Store Test Vault';
      },
    },
  };
  const env = {
    plugin: { app },
    obsidian_app: app,
    plugin_states: {},
    events: {
      emit() {},
      on(event_key, callback) {
        handlers.set(event_key, callback);
        return () => handlers.delete(event_key);
      },
    },
    smart_components: {
      async render_component(component_key) {
        if (component_key === 'smart_plugins_list_item') {
          rows++;
          return null;
        }
        return create_element();
      },
    },
  };
  const smart_view = {
    attach_disposer() {},
    create_doc_fragment() {
      return {
        firstElementChild: create_element(),
      };
    },
    empty(element) {
      if (!element) return;
      element.children = [];
      element.textContent = '';
    },
  };
  const { post_process } = load_component({
    open_calls,
    fetch_server_plugin_list: async (token) => {
      fetch_calls.push(token);
      return {
        list: [],
        message: '',
        status: 200,
        sub_exp: null,
      };
    },
  });

  const store_container = create_store_container();
  await post_process.call(smart_view, env, store_container, {});

  t.is(fetch_calls.length, 1);
  t.true(rows > 0);
  const initial_rows = rows;
  t.is(load_manifest_calls.length, 0);
  t.truthy(handlers.get('smart_plugins:store_refresh'));
  t.truthy(handlers.get('pro_plugins:refresh'));

  await handlers.get('smart_plugins:store_refresh')();
  await handlers.get('pro_plugins:refresh')();

  t.is(fetch_calls.length, 3);
  t.is(rows, initial_rows * 3);
  t.is(load_manifest_calls.length, 0);

  const click_listeners = store_container.get_event_listeners('click');
  t.is(click_listeners.length, 1);

  const pro_badge = {
    closest(selector) {
      return selector === '[data-smart-plugins-pro-badge]' ? this : null;
    },
    getAttribute(attribute_name) {
      return attribute_name === 'data-source'
        ? 'plugin-store-smart-context'
        : ''
      ;
    },
  };
  click_listeners[0]({ target: pro_badge });

  t.deepEqual(open_calls, [{
    url: 'https://smartconnections.app/pro-plugins/?utm_source=plugin-store-smart-context',
    target: '_external',
  }]);
});


test('Store layout keeps account state full width without inherited heading styles', (t) => {
  const source = load_component().build_html();
  t.true(source.includes('<div class="pro-plugins-container">'));
  t.true(source.includes('<div class="setting-group smart-plugins-store">'));
  t.true(source.includes('<div class="smart-plugins-login"></div>'));
  t.true(source.includes('smart-plugins-search-button'));
  t.true(source.includes('smart-plugins-filter-button'));
  t.true(source.includes('smart-plugins-onboarding'));
  t.false(source.includes('smart-plugins-track-guide-item'));
  t.false(source.includes('Compare Smart Plugins'));
  t.false(source.includes('smart-plugins-marketing-section'));
  t.false(source.includes('pro-plugins-container setting-item-heading'));
  t.false(source.includes('<div class="setting-item setting-item-heading">'));
});

for (const [name, token, status, sub_exp] of [
  ['signed out', '', 200, null],
  ['active subscriber', 'active-token', 200, Date.now() + 86400000],
  ['expired subscriber', 'expired-token', 200, 1],
  ['invalid session', 'invalid-token', 401, null],
]) {
  test(`Store renders onboarding without referral components for ${name}`, async (t) => {
    const fetch_calls = [];
    const component_calls = [];
    const app = {
      plugins: { enabledPlugins: new Set(), manifests: {}, plugins: {} },
      vault: { configDir: '.obsidian', adapter: {}, getName() { return 'Test Vault'; } },
    };
    const env = {
      plugin: { app },
      obsidian_app: app,
      plugin_states: {},
      events: { emit() {}, on() { return () => {}; } },
      smart_components: {
        async render_component(component_key, scope, params) {
          component_calls.push({ component_key, params });
          t.true(['smart_plugins_login', 'smart_plugins_onboarding', 'smart_plugins_list_item'].includes(component_key));
          if (component_key === 'smart_plugins_list_item') return null;
          return create_element();
        },
      },
    };
    const { post_process } = load_component({
      token,
      fetch_server_plugin_list: async (request_token) => {
        fetch_calls.push(request_token);
        return {
          list: [],
          status: request_token ? status : 200,
          sub_exp,
          message: '',
        };
      },
    });
    const view = {
      create_doc_fragment() { return { firstElementChild: create_element() }; },
      attach_disposer() {},
      empty(element) {
        element.children = [];
        element.textContent = '';
      },
    };
    const container = create_store_container();
    await post_process.call(view, env, container);

    t.deepEqual(fetch_calls, status === 401 ? [token, ''] : [token]);
    const onboarding_calls = component_calls.filter((call) => call.component_key === 'smart_plugins_onboarding');
    t.is(onboarding_calls.length, 1);
    t.is(onboarding_calls[0].params.token, undefined);
    t.is(onboarding_calls[0].params.sub_exp, undefined);
    t.is(container.querySelector('.smart-plugins-onboarding').children.length, 1);
    const login_calls = component_calls.filter((call) => call.component_key === 'smart_plugins_login');
    t.is(login_calls.at(-1).params.auth_state, status === 401 ? 'invalid' : token ? 'signed_in' : 'signed_out');
  });
}

test('Equal Store records use the newer environment in either load order', (t) => {
  const { render } = load_component();
  const { version } = JSON.parse(fs.readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
  const old_render = () => {};
  for (const old_first of [true, false]) {
    const old_config = {
      version: '3.1.3',
      components: { smart_plugins_list: { render: old_render, version: '1.0.3' } },
    };
    const new_config = {
      version,
      components: { smart_plugins_list: { render, version: '1.0.3' } },
    };
    const merged = {};
    merge_env_config(merged, old_first ? old_config : new_config);
    merge_env_config(merged, old_first ? new_config : old_config);
    t.is(merged.components.smart_plugins_list.render, render);
  }
});

function load_row(MarkdownRenderer) {
  const source = fs.readFileSync(new URL('./list_item.js', import.meta.url), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\s*/gm, '')
    .replace(/\bexport\s+(?=(?:async\s+)?function)/g, '');
  return vm.runInNewContext(
    source + '\n;({ build_html, render_controls, render })', { escape_html, ...state, MarkdownRenderer, URL, console }
  );
}

test('Classic rows keep the installed build, the lock and the settings action on the correct track', (t) => {
  const { PluginListItem, get_benefit_item } = load_component();
  const { build_html, render_controls } = load_row();
  const view = { create_doc_fragment(html) {
    return { firstElementChild: { ...create_element(), html } };
  } };
  const id = 'smart-connections';
  const group = catalog.build_plugin_groups(catalog.default_smart_plugins_list()).get(id);
  group.core.version = '4.7.2';
  group.pro.version = '4.8.4';
  const item_for = (type, enabled, version, entitled = false) => {
    const name = type === 'pro' ? 'Connections Pro' : 'Smart Connections';
    const plugins = {
      manifests: type ? { [id]: { id, name, version } } : {},
      enabledPlugins: new Set(enabled ? [id] : []),
      plugins: enabled ? { [id]: { manifest: { version } } } : {},
    };
    const env = { obsidian_app: { plugins }, plugin_states: { [id]: 'loaded' } };
    return new PluginListItem(env, { ...group, pro: { ...group.pro, entitled } });
  };
  const controls = item => render_controls.call(view, item, { item_type: item.computed_state.row.item_type }, item.computed_state).html;
  const core = item_for('core', true, '4.7.2');
  const html = build_html(core, { pro_benefit: 'Filter by folder with Pro' });
  t.is((html.match(/pro-plugins-list-item/g) || []).length, 1);
  t.is((html.match(/smart-plugins-installed/g) || []).length, 1);
  t.true(html.indexOf('v4.7.2') < html.indexOf('smart-plugins-installed'));
  t.true(html.indexOf('smart-plugins-installed') < html.indexOf('v4.8.4'));
  t.true(html.includes('data-icon-name="lock"'));
  t.true(html.includes('Filter by folder with Pro'));
  t.true(controls(core).includes('data-action="open_settings"'));
  t.false(controls(core).includes('Open settings'));
  t.false(controls(core).includes('data-action="install"'));
  t.is(get_benefit_item([core], {}), core);
  t.falsy(get_benefit_item([core], {}, 'smart-context'));
  t.falsy(get_benefit_item([core], { rejected: true }));
  t.falsy(get_benefit_item([core], { sub_exp: Date.now() + 10000 }));

  const disabled = item_for('core', false, '4.7.2');
  const outdated = item_for('core', true, '4.7.1');
  const pro = item_for('pro', true, '4.8.4');
  const paid = item_for('core', true, '4.7.2', true);
  for (const item of [disabled, outdated, pro, paid]) t.falsy(get_benefit_item([item], {}));
  t.true(controls(disabled).includes('Disabled'));
  t.true(build_html(disabled).includes('smart-plugins-installed'));
  t.true(build_html(outdated).includes('v4.7.1'));
  t.true(controls(outdated).includes('Update to v4.7.2'));
  t.true(controls(paid).includes('data-item-type="pro" data-action="install"'));
  t.true(controls(paid).includes('Replace Core with Pro'));
  t.true(build_html(pro).includes('smart-plugins-included'));
  t.false(build_html(pro).includes('v4.7.2'));
  t.false(build_html(pro).includes('data-icon-name="lock"'));
  t.is((controls(pro).match(/data-control-type="toggle"/g) || []).length, 1);
});

function render_store({ markdown, fetch, reconcile, signal, onboarding, active }) {
  const handlers = new Map();
  const login = [];
  const app = { plugins: { enabledPlugins: new Set(), manifests: {}, plugins: {} } };
  if (active) {
    app.plugins.enabledPlugins.add(active.manifest.id);
    app.plugins.manifests[active.manifest.id] = active.manifest;
    app.plugins.plugins[active.manifest.id] = active;
  }
  const MarkdownRenderer = { render: (app, text, el) => markdown(text, el) };
  const { render } = load_row(MarkdownRenderer);
  const view = {
    empty(el) { el.children = []; el.textContent = ''; },
    create_doc_fragment(html) {
      const el = create_element();
      el.html = html;
      if (html.includes('smart-plugins-item-title')) {
        el.set_selector('.pro-plugins-list-item', el);
        for (const selector of ['.smart-plugins-item-title', '.smart-plugins-item-description', '.smart-plugins-details', '.setting-item-control']) {
          el.set_selector(selector, create_element());
        }
      } else if (html.includes('setting-items')) el.set_selector('.setting-items', create_element());
      return { firstElementChild: el };
    },
  };
  const env = {
    plugin: { app }, obsidian_app: app, plugin_states: {}, pending_plugin_installs: reconcile && {},
    smart_env_configs: active && { connections: { main: active } },
    events: { emit() {}, on(key, fn) { handlers.set(key, fn); return () => handlers.delete(key); } },
    smart_components: {
      async render_component(key, scope, params) {
        if (key === 'smart_plugins_list_item') return render.call(view, scope, params);
        if (key === 'smart_plugins_login') login.push(params.auth_state);
        if (key === 'smart_plugins_onboarding' && onboarding) return onboarding;
        return create_element();
      },
    },
  };
  const { post_process } = load_component({
    MarkdownRenderer, token: 'test-token', reconcile_pending_installs: reconcile,
    fetch_server_plugin_list: fetch || (async () => ({ list: [], status: 200 })),
  });
  const container = create_store_container();
  const ready = post_process.call(view, env, container, { signal });
  return {
    ready, login, rows: () => container.querySelector('.smart-plugins-official-list').children,
    refresh: () => handlers.get('smart_plugins:store_refresh')(),
    message: container.querySelector('.smart-plugins-server-message'),
  };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test('Store publishes controls and later rows while descriptions and onboarding are pending', async t => {
  const held = Promise.withResolvers();
  const onboarding = Promise.withResolvers();
  const install = Promise.withResolvers();
  const descriptions = [];
  const store = render_store({
    markdown(text, el) {
      descriptions.push({ text, el });
      if (descriptions.length === 1) return held.promise;
    },
    onboarding: onboarding.promise,
    reconcile: () => install.promise,
  });
  await tick();
  t.is(store.rows().length, 0);
  install.resolve(false);
  await tick();
  t.true(store.rows().length > 1);
  const first = store.rows()[0];
  t.is(first.querySelector('.smart-plugins-item-title').get_event_listeners('click').length, 1);
  t.true(first.querySelector('.setting-item-control').children[0].html.includes('data-action="install"'));
  t.true(descriptions.length > 1);
  held.reject(Error('Markdown unavailable'));
  onboarding.resolve(create_element());
  await store.ready;
  await tick();
  t.is(store.rows()[0], first);
  t.is(descriptions[0].el.textContent, descriptions[0].text);
});

test('a rejected account warning keeps its text, invalid login and guest catalog', async t => {
  const tokens = [];
  const store = render_store({
    async fetch(token) {
      tokens.push(token);
      return token ? { status: 401, message: 'Expired' } : { status: 200, list: [] };
    },
    async markdown(text) {
      if (text.includes('Expired')) throw Error('Markdown unavailable');
    },
  });
  await store.ready;
  t.deepEqual(tokens, ['test-token', '']);
  t.deepEqual(store.login, ['checking', 'invalid']);
  t.true(store.rows().length > 1);
  t.is(store.message.attributes['data-callout'], 'warning');
  t.true(store.message.querySelector('.callout-content').textContent.includes('Log out and log in again.'));
});

for (const change of ['refresh', 'close']) {
  test('late Store Markdown cannot commit after ' + change, async t => {
    const held = Promise.withResolvers();
    const controller = new AbortController();
    let request = 0;
    const store = render_store({
      signal: controller.signal,
      async fetch() { return { status: 200, message: ++request === 1 ? 'First message' : 'New message', list: [] }; },
      async markdown(text, el) {
        if (text === 'First message') await held.promise;
        el.textContent = text;
      },
    });
    await tick();
    t.true(store.rows().length > 1);
    const message = store.message.querySelector('.callout-content');
    if (change === 'refresh') await store.refresh();
    else controller.abort();
    const row = store.rows()[0];
    held.resolve();
    await store.ready;
    await tick();
    t.is(store.rows()[0], row);
    if (change === 'refresh') t.is(message.children[0].textContent, 'New message');
    else t.is(message.children.length, 0);
  });
}

test('registered plugins keep their settings action and description links while the index is deferred', async t => {
  const active = { manifest: { id: 'smart-connections', name: 'Smart Connections', version: '1.0.0' } };
  const link = Object.assign(create_element(), { href: 'https://example.org/help' });
  const held = Promise.withResolvers();
  let first;
  const store = render_store({
    active,
    async markdown(text, el) {
      if (first) return;
      first = el;
      await held.promise;
      el.querySelectorAll = selector => selector === 'a' ? [link] : [];
    },
  });
  await tick();
  const row = store.rows()[0];
  const html = row.querySelector('.setting-item-control').children[0].html;
  t.true(html.includes('data-action="open_settings"'));
  t.false(html.includes('data-action="restart_obsidian"'));
  held.resolve();
  await store.ready;
  await tick();
  t.is(store.rows()[0], row);
  t.is(link.attributes.target, '_external');
  t.is(new URL(link.href).searchParams.get('utm_source'), 'plugin_list_description');
});
