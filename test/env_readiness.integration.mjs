// Run with node --test test/env_readiness.integration.mjs from obsidian-smart-env.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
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

const { SmartEnv: BaseSmartEnv } = load_module('../../jsbrains/smart-environment/smart_env.js', ['SmartEnv'], { pkg: {}, SmartEvents });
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
const settings = load_module('../src/utils/render_pre_env_load.js', ['render_pre_env_load'], { Platform: {}, ...store_setting });
const tabs = { ...settings, PluginSettingTab: class {}, render_plugin_store_setting() {} };
const { SmartEnvSettingTab } = load_module('../src/views/smart_env_settings_tab.js', ['SmartEnvSettingTab'], tabs);
const { SmartPluginSettingsTab } = load_module('../src/views/smart_plugin_settings_tab.js', ['SmartPluginSettingsTab'], tabs);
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
    run_load() { return this.load_collections(); }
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
  return Object.assign(Object.create(Tab.prototype), { env, containerEl, children });
}

for (const Tab of [SmartEnvSettingTab, SmartPluginSettingsTab]) {
  test(Tab.name + ' handles a queue failure while waiting and on reopening', async () => {
    const env = create_env();
    env.collections.notes = 'init';
    env.notes = { async process_load_queue() { throw new Error('Queue failed'); } };
    const tab = settings_tab(Tab, env);
    const waiting = tab.render();
    assert.equal(env._load_promise, null);
    assert.ok(tab.children.some(child => child.tag === 'button'));
    const failure = assert.rejects(env.load(), /Queue failed/);
    const loading = settings_tab(Tab, env);
    await Promise.all([failure, waiting, loading.render()]);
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

test('status menu exposes data actions only after successful loading', () => {
  const calls = [];
  const env = {
    main: { registerDomEvent() {} },
    open_env_status_view() { calls.push('status'); },
    build_menu(key) { calls.push(key); },
  };
  const open = register_status_bar_context_menu(env, {}, { Menu: class {} });
  for (const state of ['init', 'loading', 'load_error', 'loaded']) {
    env.state = state;
    open({ preventDefault() {}, stopPropagation() {} });
  }
  assert.deepEqual(calls, ['status', 'status', 'status', 'env:status_bar_menu']);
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
