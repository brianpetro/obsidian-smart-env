import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import './_obsidian.mjs';

const { SmartEnv } = await import('../smart_env.js');
const { SmartEnvSettingTab } = await import('../src/views/smart_env_settings_tab.js');
const { post_process: render_settings_panel } = await import('../src/components/settings/smart_env.js');

class Element {
  children = [];
  appendChild(child) {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  createEl(tag, { text } = {}) { return this.appendChild(Object.assign(new Element(), { text })); }
  createDiv() { return this.createEl('div'); }
  setText(text) { this.text = text; }
  addEventListener(name, listener) { this[name] = listener; }
  empty() { this.children = []; }
  remove() { this.parent.children = this.parent.children.filter(child => child !== this); }
  all() { return [this, ...this.children.flatMap(child => child.all())]; }
}

function fixture(t) {
  const effects = [];
  class Host extends SmartEnv {
    static global_ref = {};
    get obsidian_app() { return { workspace: {} }; }
    get smart_view() { return { apply_style_sheet() {} }; }
    load_settings() { return { event_logs: { native_notice_info: true } }; }
    init_smart_secrets() {}
    after_load() {}
  }
  const env = Host.global_env = new Host();
  env.collections.notes = 'init';
  env.notes = { collection_key: 'notes', process_load_queue() { effects.push('notes'); } };
  env.event_logs = {
    collection_key: 'event_logs',
    settings_config: { native_notice_info: { type: 'toggle', name: 'Info' } },
    get settings() { return env.settings.event_logs; },
  };
  env.config.components = {
    settings_smart_env: {
      render(scope, opts) {
        const panel = new Element();
        panel.querySelector = () => panel.createDiv();
        return render_settings_panel(scope, panel, opts);
      },
    },
    settings_env_models: {
      render() {
        effects.push('models');
        return new Element();
      },
    },
  };
  const tab = new SmartEnvSettingTab(env.obsidian_app, { env });
  tab.containerEl = new Element();
  const find = text => tab.containerEl.all().find(el => el.text === text);
  t.after(() => clearTimeout(env.smart_settings?.save_timeout));
  return { env, tab, find, effects };
}

test('preferences are editable after init and stay in place when loading data', async t => {
  const { env, tab, find, effects } = fixture(t);
  const changes = [];
  env.events.on('settings:changed', event => changes.push(event.path_string));
  const history = Promise.withResolvers();
  env.collections.event_logs = 'init';
  env.event_logs.process_load_queue = () => history.promise;
  const opening = tab.display();
  await tick();
  assert.equal(find('Info'), undefined);
  history.resolve();
  await opening;
  assert.deepEqual(changes, []);
  const info = find('Info');
  info.change(false);
  assert.deepEqual(changes, ['event_logs.native_notice_info']);
  assert.equal(env.settings.event_logs.native_notice_info, false);
  assert.equal(env.state, 'init');
  assert.deepEqual(effects, []);
  await find('Load Smart Environment').click();
  await tick();
  assert.deepEqual(effects, ['notes', 'models']);
  assert.equal(find('Info'), info);
  assert.equal(find('Load Smart Environment'), undefined);
});

test('Retry settings recovers a failed init without loading vault data', async t => {
  const { env, tab, find, effects } = fixture(t);
  t.mock.method(console, 'error', () => {});
  t.mock.method(env, 'load_settings', () => { throw Error('offline'); }, { times: 1 });
  await tab.display();
  assert.equal(find('Info'), undefined);
  await find('Retry settings').click();
  assert.ok(find('Info'));
  assert.equal(env.state, 'init');
  assert.deepEqual(effects, []);
});

test('hiding settings during an external load prevents a late model editor', async t => {
  const { env, tab, effects } = fixture(t);
  const data = Promise.withResolvers();
  env.notes.process_load_queue = () => data.promise;
  await tab.display();
  const loading = env.load();
  await tick();
  tab.hide();
  data.resolve();
  await loading;
  await tick();
  assert.deepEqual(effects, []);
});

test('a failed data load replaces the open settings with restart guidance', async t => {
  const { env, tab, find } = fixture(t);
  t.mock.method(console, 'error', () => {});
  env.notes.process_load_queue = () => { throw Error('data unavailable'); };
  await tab.display();
  assert.ok(find('Info'));
  await assert.rejects(env.load(), /data unavailable/);
  await tick();
  assert.equal(find('Info'), undefined);
  assert.ok(tab.containerEl.all().some(el => /Restart Obsidian/.test(el.text)));
});

test('a deferred plugin offers restart without initializing the shared host', async t => {
  const { env, tab, find } = fixture(t);
  tab.plugin.manifest = { id: 'late' };
  env.plugin_states.late = 'deferred';
  const init = t.mock.method(env, 'init');
  await tab.display();
  assert.ok(find('Restart Obsidian'));
  assert.equal(init.mock.callCount(), 0);
});
