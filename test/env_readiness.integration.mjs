// Run with node --test test/env_readiness.integration.mjs from obsidian-smart-env.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as levels from '../../jsbrains/smart-events/event_level_utils.js';

// Exercise the shared lifecycle and UI entry points without loading Obsidian.
function load_module(path, names, globals = {}) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8')
    .replace(/^import[\s\S]*?;\r?\n/gm, '')
    .replace(/^export (default )?/gm, '');
  return runInNewContext(source + '\n({' + names.join(', ') + '})', globals, { filename: path });
}

const { SmartEnv: BaseSmartEnv } = load_module('../../jsbrains/smart-environment/smart_env.js', ['SmartEnv'], { pkg: {} });
const { SmartEnv } = load_module('../smart_env.js', ['SmartEnv'], {
  BaseSmartEnv, pkg: {}, menu_styles: '', register_native_menus() {},
});
const settings = load_module('../src/utils/render_pre_env_load.js', ['render_pre_env_load'], { Platform: {} });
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
    createDiv() { assert.fail('Rendered settings before readiness'); },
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
