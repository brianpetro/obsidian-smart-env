// Run with node --test test/env_readiness.integration.mjs from obsidian-smart-env.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { SmartSettings } from '../../jsbrains/smart-settings/smart_settings.js';
import { get_by_path } from '../../jsbrains/smart-utils/get_by_path.js';
import { set_by_path } from '../../jsbrains/smart-utils/set_by_path.js';
import * as levels from '../../jsbrains/smart-events/event_level_utils.js';
import { SmartEvents } from '../../jsbrains/smart-events/smart_events.js';
import * as action_entry from '../../jsbrains/smart-environment/utils/action_entry.js';
import { commands, env_browse_smart_plugins } from '../src/actions/env/browse_smart_plugins.js';
import { SmartSecrets } from '../src/smart_secrets.js';
import { ObsidianSecretsAdapter } from '../src/adapters/smart-secrets/obsidian.js';
import { setImmediate as tick } from 'node:timers/promises';

// Exercise the shared lifecycle and UI entry points without loading Obsidian.
function load_module(path, names, globals = {}) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8')
    .replace(/^import[\s\S]*?;\r?\n/gm, '')
    .replace(/^export (default )?/gm, '');
  return runInNewContext(source + '\n({' + names.join(', ') + '})', globals, { filename: path });
}

const { SmartEnv: BaseSmartEnv } = load_module('../../jsbrains/smart-environment/smart_env.js', ['SmartEnv'], { pkg: {}, SmartEvents, is_legacy_component_collection: () => false });
const legacy = new Map();
const { is_current_plugin_env } = load_module('../src/utils/smart_plugins_state.js', ['is_current_plugin_env']);
const oauth = load_module('../utils/sc_oauth.js', [
  'migrate_legacy_oauth_tokens', 'clear_smart_plugins_tokens', 'exchange_code_for_tokens',
], {
  localStorage: { getItem: key => legacy.get(key), removeItem: key => legacy.delete(key) },
  get_smart_server_url: () => 'https://example.invalid', enable_plugin() {},
  async requestUrl({ body }) {
    assert.equal(JSON.parse(body).code, 'test-code');
    return { status: 200, json: { access_token: 'test-access', refresh_token: 'test-refresh' } };
  },
});
const messages = [];
const { SmartEnv } = load_module('../smart_env.js', ['SmartEnv'], {
  BaseSmartEnv, pkg: {}, menu_styles: '', register_native_menus() {},
  SmartSecrets, ObsidianSecretsAdapter, is_current_plugin_env, ...oauth,
  Notice: class { constructor(message) { messages.push(message); } },
  document: { querySelector() { return null; } },
});
const store_setting = load_module('../src/utils/render_plugin_store_setting.js', ['render_plugin_store_setting'], {
  Setting: class {
    constructor(container) { this.container = container; }
    setName() { return this; }
    setDesc() { return this; }
    addButton(configure) {
      const button = this.container.createEl('button', {});
      configure({ setButtonText(text) { button.text = text; }, onClick(fn) { button.click = fn; } });
    }
  },
});
const Platform = {};
const settings = load_module('../src/utils/render_pre_env_load.js', [
  'render_pre_env_load', 'render_load_prompt', 'render_load_error',
], { Platform, ...store_setting });
const tabs = { ...settings, ...store_setting, PluginSettingTab: class {}, styles: '' };
const { SmartPluginSettingsTab } = load_module('../src/views/smart_plugin_settings_tab.js', ['SmartPluginSettingsTab'], tabs);
const { SmartEnvSettingTab } = load_module('../src/views/smart_env_settings_tab.js', ['SmartEnvSettingTab'], { SmartPluginSettingsTab });
const notices = load_module('../src/utils/event_logs_utils.js', ['get_native_notice_message', 'get_native_notice_timeout'], { ...levels });
const { get_env_activity_state, get_status_bar_state, should_poll_env_activity } = load_module(
  '../src/utils/status_bar_state.js', ['get_env_activity_state', 'get_status_bar_state', 'should_poll_env_activity'],
  { ...levels, ...notices },
);
const { register_status_bar_context_menu } = load_module('../src/utils/register_status_bar_context_menu.js', ['register_status_bar_context_menu']);

function create_env() {
  class Host extends SmartEnv {
    static global_ref = {};
    build_config() { return {}; }
    run_load() {
      this.events.emit('smart_env:loading');
      return this.load_collections();
    }
    async after_load() {}
  }
  const env = Host.global_env = new Host();
  env.close_registration();
  return env;
}

function settings_tab(Tab, env) {
  const children = [];
  const containerEl = {
    empty() { children.length = 0; },
    createEl(tag, { text }) {
      const child = { tag, text, addEventListener(key, handler) { this[key] = handler; } };
      children.push(child);
      return child;
    },
    createDiv({ cls }) {
      assert.equal(cls, 'smart-plugin-settings-pro-plugins', 'Rendered data settings before readiness');
      return { createEl: this.createEl };
    },
  };
  const tab = Object.assign(Object.create(Tab.prototype), { env, containerEl, children });
  if (Tab === SmartEnvSettingTab) {
    tab.prepare_layout = () => {
      tab.plugin_container = containerEl;
      tab.pro_plugins_container = containerEl;
    };
  }
  return tab;
}

for (const Tab of [SmartEnvSettingTab, SmartPluginSettingsTab]) {
  test(Tab.name + ' handles a queue failure while waiting and on reopening', async () => {
    const env = create_env();
    const init = Promise.withResolvers();
    env.prepare_data_dir = () => init.promise;
    env.collections.notes = 'init';
    env.notes = { async process_load_queue() { throw new Error('Queue failed'); } };
    const tab = settings_tab(Tab, env);
    const waiting = tab.render();
    assert.equal(env._load_promise, null);
    assert.ok(tab.children.some(child => child.tag === 'button'));
    const failure = assert.rejects(env.load(), /Queue failed/);
    const loading = settings_tab(Tab, env);
    const pending = loading.render();
    await failure;
    init.resolve();
    await Promise.all([waiting, pending]);
    assert.equal(env.state, 'load_error');
    const reopened = settings_tab(Tab, env);
    await reopened.render();
    for (const current of [tab, loading, reopened]) {
      assert.equal(current.children.length, 1);
      assert.equal(current.children[0].tag, 'p');
      assert.match(current.children[0].text, /failed.*Restart Obsidian/i);
    }
  });
}

test('a background init failure leaves the settings Load button usable', async () => {
  const env = create_env();
  env.prepare_data_dir = async () => { throw new Error('Temporary read failure'); };
  await assert.rejects(env.init(), /Temporary read failure/);
  env.prepare_data_dir = async () => {};
  env.settings = {};
  env.smart_settings = { apply_defaults() {} };
  env.run_load = () => env.init();
  const tab = settings_tab(SmartPluginSettingsTab, env);
  let renders = 0;
  tab.prepare_layout = () => {
    assert.equal(env.state, 'loaded');
    renders++;
  };
  const waiting = tab.render();
  assert.equal(env._load_promise, null);
  await tab.children.find(child => child.tag === 'button').click();
  await waiting;
  assert.equal(renders, 1);
});

test('the fallback status view stops waiting for a renderer after a terminal failure', () => {
  let poll;
  const { EnvStatusView } = load_module('../src/views/env_status_view.js', ['EnvStatusView'], {
    SmartItemView: class {},
    setInterval(callback) { poll = callback; return 1; },
    clearInterval() { poll = null; },
  });
  const view = new EnvStatusView();
  view.env = { state: 'loading' };
  view.start_renderer_upgrade_polling();
  view.env.state = 'load_error';
  poll();
  assert.equal(poll, null);
});

test('load failure takes priority over partial source progress and notification previews', () => {
  const env = {
    state: 'load_error',
    event_logs: { session_events: [{ event_key: 'test:notice', event: { level: 'info', message: 'Preview' } }] },
    get smart_sources() { assert.fail('Read partially loaded sources'); },
  };
  const activity = get_env_activity_state(env);
  assert.equal(activity.kind, 'load_error');
  assert.match(activity.view_summary, /Restart Obsidian/);
  assert.equal(activity.view_actions.length, 0);
  assert.equal(should_poll_env_activity(env), false);
  const bar = get_status_bar_state(env);
  assert.match(bar.message, /failed/i);
  assert.match(bar.title, /Restart Obsidian/);
  assert.equal(bar.click_action, 'context_menu');
});

test('status menu keeps Browse available and requires history or full loading only where needed', async () => {
  const { env, opened } = modal_fixture();
  const { build_menu } = load_module('../src/utils/menu_actions.js', ['build_menu'], { ...action_entry });
  Object.defineProperty(env, 'main', { value: { app: env.obsidian_app, registerDomEvent() {} } });
  Object.defineProperty(env, 'smart_sources', { get() { assert.fail('Unexpected source access'); } });
  env.build_menu = (...args) => build_menu(env, ...args);
  env.config.actions = {};
  for (const name of ['open_status_view', 'inspect_active_note', 'show_stats', 'export_data',
    'open_milestones', 'open_notifications', 'browse_smart_plugins', 'open_pro_link']) {
    const key = 'env_' + name;
    const mod = load_module('../src/actions/env/' + name + '.js', [key, 'menus'], { Modal: class {} });
    env.config.actions[key] = { action: mod[key], menus: mod.menus };
  }
  let items;
  class Menu {
    items = [];
    addItem(configure) {
      const item = { onClick(fn) { this.click = fn; } };
      configure(item);
      this.items.push(item);
    }
    showAtPosition() { items = this.items; }
  }
  const open = register_status_bar_context_menu(env, {}, { Menu });
  const event = { preventDefault() {}, stopPropagation() {} };
  for (const is_pro of [false, true]) {
    env.is_pro = is_pro;
    for (const state of ['init', 'loading', 'loaded', 'load_error']) {
      env.state = state;
      for (const history of ['init', 'loaded']) {
        env.collections.event_logs = history;
        items = null;
        open(event);
        if (state === 'load_error') {
          assert.equal(items, null);
          assert.deepEqual(opened.splice(0), [['status']]);
          continue;
        }
        const expected = ['env_open_status_view'];
        if (state === 'loaded') expected.push('env_inspect_active_note', 'env_show_stats', 'env_export_data');
        if (history === 'loaded') expected.push('env_open_milestones', 'env_open_notifications');
        expected.push('env_browse_smart_plugins');
        if (!is_pro) expected.push('env_open_pro_link');
        assert.deepEqual(items.map(item => item._action_key), expected);
      }
    }
  }
  assert.equal(env.smart_secrets, undefined);
  env.state = 'init';
  open(event);
  const click = key => items.find(item => item._action_key === key).click();
  await click('env_open_milestones');
  await click('env_open_notifications');
  await click('env_browse_smart_plugins');
  await tick();
  assert.deepEqual(opened.map(([key]) => key), ['milestones', 'feed', 'store']);
  assert.equal(opened[2][1], 'menu:env:status_bar_menu:env_browse_smart_plugins');
  opened.length = 0;
  assert.equal(env._load_promise, null);
  env.state = 'load_error';
  assert.equal(await click('env_open_notifications'), false);
  assert.deepEqual(opened, []);
});

test('idle primary click, Enter and Space still open status directly', () => {
  const { env, opened } = modal_fixture();
  const { post_process } = load_module('../src/components/status_bar.js', ['post_process'], {
    get_env_activity_state, get_status_bar_state, should_poll_env_activity,
    register_status_bar_context_menu() {},
    MouseEvent: class { constructor() { assert.fail('Unexpected menu from primary action'); } },
  });
  Object.defineProperty(env, 'main', { value: { registerDomEvent() {} } });
  const container = { addEventListener(key, fn) { this[key] = fn; } };
  post_process.call({ attach_disposer() {} }, env, container);
  container.click({});
  for (const key of ['Enter', ' ']) container.keydown({ key, preventDefault() {} });
  assert.deepEqual(opened, [['status'], ['status'], ['status']]);
  assert.equal(env._load_promise, null);
});

function modal_fixture({ layout_ready = true } = {}) {
  const env = create_env();
  const opened = [];
  const modal = key => ({
    class: class {
      constructor(app, host, params) { this.params = params; }
      open() { opened.push([key, this.params]); }
    },
  });
  env.config.modals = {
    notifications_feed_modal: modal('feed'),
    milestones_modal: modal('milestones'),
    browse_plugins_modal: modal('store'),
  };
  const secrets = new Map();
  const app = {
    workspace: { layoutReady: true },
    vault: { getName: () => 'Demo', getAllLoadedFiles() { assert.fail('Unexpected vault scan'); } },
    secretStorage: {
      getSecret: key => secrets.get(key),
      setSecret: (key, value) => secrets.set(key, value),
      deleteSecret: key => secrets.delete(key),
    },
  };
  Object.defineProperty(env, 'obsidian_app', { value: app });
  env.open_env_status_view = () => opened.push(['status']);
  if (layout_ready) env.register_notification_dispatchers();
  return { env, opened, secrets };
}

test('notifications and milestones wait for history even when rendering is already available', async () => {
  const { env, opened } = modal_fixture();
  const history = Promise.withResolvers();
  assert.equal(typeof env.smart_components.render_component, 'function');
  assert.equal(env.collections.smart_components, undefined);
  env.open_notifications_feed_modal();
  env.events.emit('milestones_modal:open');
  env.event_logs = { process_load_queue: () => history.promise };
  env.collections.event_logs = 'init';
  const preparing = env.init_collections({});
  await Promise.resolve();
  env.events.emit('notifications_feed_modal:open');
  env.events.emit('milestones_modal:open');
  assert.deepEqual(opened.splice(0), Array(4).fill(['status']));
  history.resolve();
  await preparing;
  const params = { event_key: 'notes:created' };
  env.open_notifications_feed_modal(params);
  env.events.emit('milestones_modal:open');
  assert.deepEqual(opened, [['feed', params], ['milestones', undefined]]);
  assert.equal(env.state, 'init');
  assert.equal(env._load_promise, null);
});

test('Check for Updates restores OAuth without waiting for Sync or starting a data load', async () => {
  const { env, opened, secrets } = modal_fixture();
  const sync = Promise.withResolvers();
  env._init_promise = sync.promise;
  legacy.set('demo_smart_plugins_oauth_token', 'test-access');
  legacy.set('demo_smart_plugins_oauth_refresh', 'test-refresh');
  env.events.emit('smart_plugins:browse', { event_source: 'outdated_env_notice_button' });
  await tick();
  assert.deepEqual(opened, [['store', 'outdated_env_notice_button']]);
  assert.equal(secrets.get('smart-plugins-oauth-access'), 'test-access');
  assert.equal(secrets.get('smart-plugins-oauth-refresh'), 'test-refresh');
  assert.equal(legacy.size, 0);
  assert.equal(env._load_promise, null);
  assert.equal(env.state, 'init');
  sync.resolve();
});

test('Store sign-in completes once before data loading and ignores stale callbacks', async () => {
  const { env, secrets } = modal_fixture();
  await env.browse_smart_plugins();
  let completed = 0;
  env.events.on('smart_plugins_oauth_completed', () => completed++);
  env._smart_plugins_oauth_state = 'current';
  const callback = state => env.handle_smart_plugins_oauth_callback({ state, code: 'test-code' });
  await callback('stale');
  assert.equal(secrets.size, 0);
  await Promise.all([callback('current'), callback('current')]);
  assert.equal(completed, 1);
  assert.equal(secrets.get('smart-plugins-oauth-access'), 'test-access');
  assert.equal(secrets.get('smart-plugins-oauth-refresh'), 'test-refresh');
  assert.equal(env.state, 'init');
  assert.equal(env._load_promise, null);
});

test('Browse and full loading share credential initialization and do not replay migration after logout', async t => {
  const { env, opened, secrets } = modal_fixture();
  const create = t.mock.method(SmartSecrets, 'create');
  const layout = Promise.withResolvers();
  env._startup_load_registration = layout.promise;
  env.run_load = SmartEnv.prototype.run_load;
  env.init = async () => {};
  env.ready_to_load_collections = async () => {};
  const browsing = env.browse_smart_plugins('direct');
  const first = env.init_smart_secrets();
  const loading = env.load();
  await tick();
  assert.equal(first, env.init_smart_secrets());
  assert.equal(create.mock.callCount(), 0);
  assert.deepEqual(opened, []);
  layout.resolve();
  await Promise.all([loading, browsing]);
  assert.equal(create.mock.callCount(), 1);
  assert.deepEqual(opened, [['store', 'direct']]);
  oauth.clear_smart_plugins_tokens(env);
  legacy.set('demo_smart_plugins_oauth_token', 'stale');
  try {
    await env.browse_smart_plugins();
    assert.equal(secrets.has('smart-plugins-oauth-access'), false);
  } finally {
    legacy.clear();
  }
});

test('credential failure keeps the Store closed and a later request retries', async () => {
  const { env, opened } = modal_fixture();
  const storage = env.obsidian_app.secretStorage;
  const read = storage.getSecret;
  storage.getSecret = () => { throw new Error('Read failed'); };
  env.events.emit('smart_plugins:browse');
  await tick();
  assert.deepEqual(opened, []);
  assert.match(messages.pop(), /could not open/);
  storage.getSecret = read;
  await env.browse_smart_plugins('retry');
  assert.deepEqual(opened, [['store', 'retry']]);
  assert.equal(env._load_promise, null);
});

test('a displaced host cannot open the Store after layout', async () => {
  const { env, opened } = modal_fixture();
  const pending = env.browse_smart_plugins();
  env.state = 'superceded';
  await pending;
  assert.deepEqual(opened, []);
  assert.equal(env.smart_secrets, undefined);
});

test('settings and status offer Browse before loading and keep Stats gated', async () => {
  const { env, opened } = modal_fixture();
  const init = Promise.withResolvers();
  env.prepare_data_dir = () => init.promise;
  const tab = settings_tab(SmartEnvSettingTab, env);
  tab.id = 'smart-environment';
  const waiting = tab.render();
  tab.children.find(child => child.text === 'Browse Smart Plugins').click();
  await tick();
  const { render_actions } = load_module('../src/components/env_status.js', ['render_actions'], { ...action_entry });
  env.config.actions = { env_browse_smart_plugins: { action: env_browse_smart_plugins } };
  const buttons = [];
  render_actions({
    replaceChildren() {}, appendChild(button) { buttons.push(button); },
    ownerDocument: { createElement() { return { addEventListener(key, fn) { this[key] = fn; } }; } },
  }, env, []);
  assert.deepEqual(buttons.map(button => button.textContent), ['Browse Smart Plugins']);
  buttons[0].click();
  await tick();
  assert.deepEqual(opened, [['store', 'smart-environment-settings'], ['store', 'env_status_component']]);
  assert.equal(env._load_promise, null);
  env.run_load = async () => { throw new Error('Queue failed'); };
  await assert.rejects(env.load(), /Queue failed/);
  init.resolve();
  await waiting;
});

test('failed loading keeps direct Store requests on the failure surface', async () => {
  const { env, opened } = modal_fixture();
  env.smart_secrets = {};
  env.after_load = async () => { throw new Error('Migration failed'); };
  await assert.rejects(env.load(), /Migration failed/);
  env.events.emit('smart_plugins:browse');
  assert.deepEqual(opened, [['status']]);
});

test('checking Browse is passive and invocation opens the Store after layout without loading data', async () => {
  const placement = load_module('../src/utils/native_placement.js', ['register_native_placements'], { ...action_entry });
  const { register_command_actions } = load_module('../src/utils/command_actions.js', ['register_command_actions'], placement);
  const { SmartPlugin } = load_module('../smart_plugin.js', ['SmartPlugin'], { Plugin: class {}, SmartEnv });
  const { env, opened } = modal_fixture({ layout_ready: false });
  let command;
  let on_layout;
  env.obsidian_app.workspace = { layoutReady: false, onLayoutReady(fn) { on_layout = fn; } };
  const plugin = Object.assign(new SmartPlugin(), {
    env, app: { workspace: { layoutReady: true } }, manifest: { id: 'smart-test' },
    addCommand(value) { command = value; },
  });
  Object.defineProperty(env, 'main', { value: plugin });
  env.smart_env_configs.test = { main: plugin };
  env.config.actions = { env_browse_smart_plugins: { action: env_browse_smart_plugins, commands } };
  env.run_load = async () => assert.fail('Browse requested data');
  register_command_actions(plugin);
  assert.equal(command.checkCallback(true), true);
  assert.equal(env._load_promise, null);
  assert.equal(command.checkCallback(false), true);
  assert.deepEqual(opened, []);
  assert.equal(env.smart_secrets, undefined);
  env.obsidian_app.workspace.layoutReady = true;
  on_layout();
  env.register_notification_dispatchers();
  await tick();
  assert.equal(env._load_promise, null);
  assert.equal(env._init_promise, undefined);
  assert.deepEqual(opened, [['store', 'command:smart-test:browse-smart-plugins']]);
});

// Use the real tab, settings components, settings proxy and group renderer with a small Obsidian UI.
function environment_settings(is_pro = false) {
  const { env, opened } = modal_fixture();
  const history = Promise.withResolvers();
  const effects = [];
  env.settings = { event_logs: {} };
  env.smart_settings = { apply_defaults() {} };
  class Element {
    children = [];
    style = {};
    appendChild(el) { el.parent = this; this.children.push(el); return el; }
    createDiv() { return this.createEl('div'); }
    createEl(tag, props = {}) { return this.appendChild(Object.assign(new Element(), { tag }, props)); }
    empty() { this.children = []; }
    replaceChildren(...nodes) { this.empty(); nodes.forEach(node => this.appendChild(node)); }
    remove() { this.parent.children = this.parent.children.filter(node => node !== this); }
    addEventListener(key, fn) { this[key] = fn; }
    setText(text) { this.text = text; }
    addClass() {}
    setAttribute() {}
    setAttr() {}
    all() { return [this, ...this.children.flatMap(child => child.all())]; }
    querySelector(key) { return this.all().find(el => el.key === key); }
  }
  class Setting {
    constructor(parent) {
      this.settingEl = parent.createDiv();
      this.settingEl.createDiv().key = '.setting-item-name';
    }
    setName(name) { this.settingEl.name = name; }
    setClass() {}
    setDesc() {}
    addButton(configure) { configure({ setButtonText() {}, onClick: fn => { this.settingEl.click = fn; } }); }
    addText(configure) {
      const el = this.settingEl;
      configure({ inputEl: el, setValue(v) { el.value = v; }, onChange(fn) { el.change = fn; } });
    }
    addToggle(configure) { this.addText(configure); }
  }
  const groups = load_module('../src/utils/settings_config_utils.js', ['build_settings_group_map', 'resolve_group_settings_config']);
  const renderer = load_module('../src/utils/render_settings_config.js', ['render_settings_config'], {
    ...groups, Setting, get_by_path, set_by_path, setIcon() {}, document: { createElement: () => new Element() },
  });
  const core = load_module('../src/components/settings/env_sources.js', [
    'render', 'post_process',
  ], renderer);
  const sources = is_pro
    ? load_module('../../obsidian-smart-env-pro/src/components/settings/env_sources.js', ['render'], { render_sources: core.post_process })
    : core;
  const panel = load_module('../src/components/settings/smart_env.js', ['render'], { ...settings, ...renderer, styles: '' });
  env.config.components = {
    settings_smart_env: panel,
    settings_env_sources: sources,
    settings_env_models: { render() { effects.push('models:' + env.state); return new Element(); } },
  };
  env.is_pro = is_pro;
  Object.defineProperty(env, 'smart_view', { value: {
    create_doc_fragment(html) {
      const el = new Element();
      if (html.includes('smart-env-settings-container')) {
        for (const key of ['.models-container', '.sources-container', '.notifications-container']) el.createDiv().key = key;
      }
      return { firstElementChild: el };
    },
    empty(el) { el.empty(); }, apply_style_sheet() {}, attach_disposer() {},
  } });
  for (const key of ['fs', 'smart_sources', 'embedding_models', 'chat_completion_models', 'ranking_models']) {
    Object.defineProperty(env, key, { get() {
      if (key === 'chat_completion_models' && env.state === 'loaded') return { env };
      assert.fail('Unexpected settings access to ' + key);
    } });
  }
  env.prepare_data_dir = async () => {};
  env.collections.event_logs = 'init';
  env.event_logs = {
    env, process_load_queue: () => history.promise,
    get settings() { return env.settings.event_logs; },
    settings_config: { native_notice_info: { type: 'toggle', name: 'Info' } },
  };
  env.collections.notes = 'init';
  env.notes = { async process_load_queue() { effects.push('notes'); } };
  const tab = Object.assign(Object.create(SmartEnvSettingTab.prototype), {
    env, id: 'smart-environment', containerEl: new Element(),
  });
  const find = name => tab.containerEl.all().find(el => el.name === name || el.text === name);
  return { env, tab, find, history, effects, opened, Element, renderer };
}

for (const pro of [false, true]) {
  test((pro ? 'Pro' : 'Core') + ' settings allow edits after init and restore data controls only on full load', async t => {
    const { env, tab, find, history, effects, opened } = environment_settings(pro);
    const preferences = await SmartSettings.create(env, { load: async () => ({
      re_import_wait_time: 10, event_logs: { native_notice_info: true },
      smart_sources: { min_chars: 100 }, smart_blocks: { min_chars: 110, embed_blocks: false },
    }) });
    t.after(() => clearTimeout(preferences.save_timeout));
    env.plugin_states.extra = 'deferred';
    const showing = tab.render();
    await tick();
    assert.equal(find('Info'), undefined);
    const browse = find('Browse Smart Plugins');
    browse.click();
    await tick();
    assert.deepEqual(opened, [['store', 'smart-environment-settings']]);
    history.resolve();
    await showing;
    await tick();
    assert.equal(preferences.save_timeout, null);
    assert.ok(find('Restart Obsidian'));
    const info = find('Info');
    assert.equal(info.value, true);
    info.change(false);
    const delay = find('Re-import wait time');
    delay.change('15');
    assert.equal(env.settings.event_logs.native_notice_info, false);
    assert.equal(env.settings.re_import_wait_time, 15);
    assert.equal(Boolean(find('Embed blocks')), pro);
    if (pro) {
      find('Embed blocks').change(true);
      find('Minimum length to embed (Sources)').change('130');
      find('Minimum length to embed (Blocks)').change('140');
      assert.equal(env.settings.smart_blocks.embed_blocks, true);
      assert.equal(env.settings.smart_sources.min_chars, 130);
      assert.equal(env.settings.smart_blocks.min_chars, 140);
    }
    const actions = ['Manage excluded folders', 'View all exclusions', 'Reset data', 'Manage excluded files'];
    for (const key of actions) assert.equal(find(key), undefined);
    assert.equal(env._load_promise, null);
    assert.deepEqual(effects, []);
    if (pro) await env.load(); // Another control started loading.
    else await find('Load Smart Environment').click();
    await tick();
    assert.deepEqual(effects, ['notes', 'models:loaded']);
    for (const key of actions) assert.equal(Boolean(find(key)), pro || key !== 'Manage excluded files');
    assert.equal(find('Load Smart Environment'), undefined);
    assert.equal(find('Re-import wait time'), delay);
    assert.equal(find('Browse Smart Plugins'), browse);
    assert.equal(env.settings.re_import_wait_time, 15);
    assert.equal(find('Info'), info);
    assert.equal(env.settings.event_logs.native_notice_info, false);
  });
}

test('slow Sources cannot block notifications, Load or the model editor', async () => {
  const { env, tab, find, history, effects } = environment_settings(true);
  history.resolve();
  const slow = Promise.withResolvers();
  const calls = [];
  env.config.components.settings_env_sources = { render(scope, { actions_only }) {
    calls.push(actions_only ? 'actions' : 'preferences');
    return slow.promise;
  } };
  const showing = tab.display();
  await tick();
  assert.ok(find('Info'));
  assert.ok(find('Load Smart Environment'));
  assert.equal(env._load_promise, null);
  await env.load();
  await tick();
  assert.deepEqual(calls, ['preferences', 'actions']);
  assert.deepEqual(effects, ['notes', 'models:loaded']);
  slow.reject(Error('Sources unavailable'));
  await showing;
  await tick();
  assert.ok(find('Info'));
});

test('a rejected model renderer leaves loaded preferences and actions usable', async () => {
  const { env, tab, find, history } = environment_settings();
  history.resolve();
  await env.init();
  await env.load();
  env.config.components.settings_env_models = { async render() { throw Error('Models unavailable'); } };
  await tab.display();
  await tick();
  assert.ok(find('Reset data'));
  find('Re-import wait time').change('17');
  assert.equal(env.settings.re_import_wait_time, 17);
  assert.ok(find('Info'));
});

test('reopening Environment settings during a load upgrades only the visible tab', async () => {
  const { env, history, tab, effects, find } = environment_settings();
  history.resolve();
  await tab.render();
  tab.hide();
  const notes = Promise.withResolvers();
  env.notes.process_load_queue = () => notes.promise;
  const loading = env.load();
  await tab.render();
  await tick();
  assert.ok(find('Show loading status'));
  assert.ok(find('Info'));
  assert.equal(find('Reset data'), undefined);
  assert.deepEqual(effects, []);
  notes.resolve();
  await loading;
  await tick();
  assert.deepEqual(effects, ['models:loaded']);
  assert.ok(find('Reset data'));
});

test('a load failure replaces early settings with restart guidance', async () => {
  const { env, history, tab, effects, find } = environment_settings();
  history.resolve();
  await tab.render();
  await tick();
  assert.ok(find('Info'));
  env.notes.process_load_queue = async () => { throw Error('Data failed'); };
  await assert.rejects(env.load(), /Data failed/);
  await tick();
  assert.ok(tab.containerEl.all().some(el => /Restart Obsidian/.test(el.text)));
  assert.equal(find('Info'), undefined);
  assert.equal(find('Browse Smart Plugins'), undefined);
  assert.deepEqual(effects, []);
});

test('failed settings initialization can retry without opening the index', async () => {
  const { env, history, tab, effects, find } = environment_settings();
  let attempts = 0;
  env.prepare_data_dir = async () => {
    if (++attempts === 1) throw Error('Settings unavailable');
  };
  const waiting = tab.render();
  await tick();
  assert.ok(find('Retry settings'));
  assert.equal(find('Load Smart Environment'), undefined);
  assert.ok(find('Browse Smart Plugins'));
  assert.equal(find('Info'), undefined);
  history.resolve();
  await find('Retry settings').click();
  await tick();
  assert.ok(find('Info'));
  assert.equal(attempts, 2);
  assert.equal(env._load_promise, null);
  assert.deepEqual(effects, []);
  await env.load();
  await waiting;
  await tick();
  assert.deepEqual(effects, ['notes', 'models:loaded']);
});

for (const outcome of ['loaded', 'load_error', 'hidden']) {
  test('Retry settings follows an external load only while visible: ' + outcome, async () => {
    const { env, history, tab, find, effects } = environment_settings();
    let attempts = 0;
    env.prepare_data_dir = async () => {
      if (++attempts === 1 || outcome === 'load_error') throw Error('Settings unavailable');
    };
    env.run_load = SmartEnv.prototype.run_load;
    env.init_smart_secrets = async () => {};
    env.ready_to_load_collections = async () => {};
    history.resolve();
    await tab.display();
    assert.ok(find('Retry settings'));
    assert.equal(env._load_promise, null);
    assert.equal(env._ready_wait, undefined);
    if (outcome === 'hidden') tab.hide();
    if (outcome === 'load_error') await assert.rejects(env.load(), /Settings unavailable/);
    else await env.load();
    await tick();
    assert.equal(attempts, 2);
    assert.equal(find('Retry settings'), undefined);
    assert.equal(Boolean(find('Info')), outcome === 'loaded');
    assert.equal(tab.containerEl.all().some(el => /Restart Obsidian/.test(el.text)), outcome === 'load_error');
    if (outcome === 'hidden') assert.deepEqual(effects, ['notes']);
  });
}

test('a full load failure during preparation cannot expose incomplete settings', async () => {
  const { env, tab, effects } = environment_settings();
  const sync = Promise.withResolvers();
  env.prepare_data_dir = () => sync.promise;
  env.run_load = async () => { throw Error('Startup failed'); };
  const showing = tab.render();
  await assert.rejects(env.load(), /Startup failed/);
  sync.resolve();
  await showing;
  assert.match(tab.containerEl.children[0].text, /Restart Obsidian/);
  assert.deepEqual(effects, []);
});

test('idle settings release each visit and upgrade in place on external demand', async () => {
  const { env, tab, history, effects, find } = environment_settings();
  history.resolve();
  const listeners = () => env.events.adapter.handlers['smart_env:loading']?.length || 0;
  const baseline = listeners();
  for (let i = 0; i < 3; i++) {
    await tab.display();
    assert.equal(listeners(), baseline + 1);
    tab.hide();
    assert.equal(listeners(), baseline);
  }
  assert.equal(env._ready_wait, undefined);
  await tab.display();
  const delay = find('Re-import wait time');
  const gate = Promise.withResolvers();
  env.notes.process_load_queue = () => gate.promise;
  const loading = env.load();
  await tick();
  assert.ok(find('Show loading status'));
  assert.equal(find('Load Smart Environment'), undefined);
  assert.equal(find('Reset data'), undefined);
  gate.resolve();
  await loading;
  await tick();
  assert.equal(find('Re-import wait time'), delay);
  assert.deepEqual(effects, ['models:loaded']);
  assert.equal(listeners(), baseline);
});

test('a hidden Environment tab cannot install a late data listener', async () => {
  const { env, tab, history, effects } = environment_settings();
  history.resolve();
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const sources = env.config.components.settings_env_sources;
  env.config.components.settings_env_sources = { async render(...args) {
    started.resolve();
    await finish.promise;
    return sources.render.call(this, ...args);
  } };
  const showing = tab.display();
  await started.promise;
  tab.hide();
  finish.resolve();
  await showing;
  await env.load();
  await tick();
  assert.deepEqual(effects, ['notes']);
});

for (const [repo, name, control] of [
  ['smart-connections-obsidian', 'ScEarlySettingsTab', 'Connections'],
  ['smart-lookup-obsidian', 'SmartLookupSettingsTab', 'Results limit'],
  ['smart-context-obsidian', 'SmartContextSettingTab', 'Getting started guide'],
  ['smart-chat-obsidian-early', 'SmartChatSettingTab', 'Stream responses'],
  ['smart-graph-obsidian', 'SmartGraphSettingTab', 'Open Smart Graph'],
  ['smart-dedupe-obsidian', 'SmartDedupeSettingTab', 'Run full-vault scan'],
]) {
  test(name + ' opens after initialization without requesting data', async () => {
    const { env, tab, find, history, effects, Element, renderer } = environment_settings(true);
    const Tab = load_module('../../' + repo + '/src/views/settings_tab.js', [name], {
      SmartPluginSettingsTab, ...renderer, settings_tab_css: '',
    })[name];
    Object.setPrototypeOf(tab, Tab.prototype);
    tab.plugin = { manifest: { id: repo } };
    env.config.components.connections_settings_header = { render: () => new Element() };
    env.config.components.smart_context_settings_tab = { render: () => new Element() };
    env.config.components.settings_env_model_type = { render(models) {
      assert.equal(models.env.state, 'loaded');
      effects.push('chat model');
      return new Element();
    } };
    env.config.collections = { connections_lists: { settings_config: {} } };
    env.connections_lists = { env, settings: {} };
    env.lookup_lists = { env, settings: {}, settings_config: { results_limit: { type: 'number', name: 'Results limit' } } };
    env.chat_threads = { env, settings: {}, settings_config: { stream: { type: 'toggle', name: 'Stream responses' } } };
    env.note_threads = { env, settings: {}, settings_config: { iframe_height: { type: 'number', name: 'Height' } } };
    const showing = tab.display();
    await tick();
    assert.equal(find(control), undefined);
    assert.ok(find('Browse Smart Plugins'));
    history.resolve();
    await showing;
    assert.ok(find(control));
    assert.ok(find('Open settings'));
    assert.equal(env._load_promise, null);
    assert.equal(env._ready_wait, undefined);
    assert.deepEqual(effects, []);
    if (repo === 'smart-chat-obsidian-early') {
      find('Height').change('650');
      find(control).change(true);
      assert.equal(env.note_threads.settings.iframe_height, 650);
      assert.equal(env.chat_threads.settings.stream, true);
      assert.equal(env._load_promise, null);
      assert.equal(effects.length, 0);
      await find('Load Smart Environment').click();
      await tick();
      assert.deepEqual(effects, ['notes', 'chat model']);
      assert.equal(find('Load Smart Environment'), undefined);
    }
    tab.hide();
  });
}

for (const [repo, name, component] of [
  ['smart-chat-obsidian-early', 'SmartChatSettingTab', 'settings_env_model_type'],
  ['smart-context-obsidian', 'SmartContextSettingTab', 'smart_context_settings_tab'],
]) {
  test(name + ' keeps navigation available while a child renders', async () => {
    const { env, tab, find, history, renderer } = environment_settings();
    const Tab = load_module('../../' + repo + '/src/views/settings_tab.js', [name], {
      SmartPluginSettingsTab, ...renderer, settings_tab_css: '',
    })[name];
    Object.setPrototypeOf(tab, Tab.prototype);
    history.resolve();
    await env.init();
    await env.load();
    env.chat_threads = { env, settings_config: {} };
    const child = Promise.withResolvers();
    let started = false;
    env.config.components[component] = { render() { started = true; return child.promise; } };
    const showing = tab.display();
    await tick();
    assert.ok(started);
    assert.ok(find('Open settings'));
    child.reject(Error('Child unavailable'));
    await showing;
    await tick();
    assert.ok(find('Open settings'));
  });
}

test('deferred plugin sees restart before preparation, other full-load tabs remain passive', async () => {
  const { env, tab, find, effects } = environment_settings();
  tab.plugin = { manifest: { id: 'late' } };
  env.plugin_states.late = 'deferred';
  Object.setPrototypeOf(tab, SmartPluginSettingsTab.prototype);
  await tab.display();
  assert.ok(find('Restart Obsidian'));
  assert.equal(env._init_promise, undefined);
  assert.equal(env._load_promise, null);
  assert.deepEqual(effects, []);
  for (const [path, name] of [
    ['smart-templates-obsidian/src/views/settings_tab.js', 'SmartTemplatesSettingTab'],
    ['smart-connect-pro-obsidian/src/view/settings_tab.js', 'SmartConnectProSettingTab'],
  ]) {
    const Tab = load_module('../../' + path, [name], { SmartPluginSettingsTab })[name];
    assert.ok(!Tab.settings_after_init);
  }
});

test('startup can prepare settings before the full load reaches collection data', { timeout: 2000 }, async () => {
  const { tab, env, history, effects, find } = environment_settings();
  const proceed = Promise.withResolvers();
  env.run_load = async () => {
    env.events.emit('smart_env:loading');
    await proceed.promise;
    await env.init();
    await env.load_collections();
  };
  const loading = env.load();
  await tick();
  assert.equal(env._init_promise, undefined);
  history.resolve();
  await tab.display();
  assert.ok(find('Info'));
  assert.ok(find('Show loading status'));
  assert.deepEqual(effects, []);
  proceed.resolve();
  await loading;
  await tick();
  assert.deepEqual(effects, ['notes', 'models:loaded']);
});

test('mobile data demand opens status and shares the existing load', async t => {
  const { tab, env, history, effects, find, opened } = environment_settings();
  Platform.isMobile = true;
  t.after(() => { delete Platform.isMobile; });
  history.resolve();
  await tab.display();
  assert.equal(env._load_promise, null);
  await find('Load Smart Environment').click();
  await tick();
  assert.deepEqual(opened, [['status']]);
  assert.deepEqual(effects, ['notes', 'models:loaded']);
});
