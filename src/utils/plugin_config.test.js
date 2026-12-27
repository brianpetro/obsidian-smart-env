import test from 'node:test';
import assert from 'node:assert/strict';
import { Collection } from 'smart-collections/collection.js';
import { SmartEnv } from '../../smart_env.js';

class First {
  app = { workspace: { onLayoutReady: callback => { this.layout = callback; } } };
  cleanup = [];
  register(callback) { this.cleanup.push(callback); }
  unload() {
    for (const callback of this.cleanup.splice(0).reverse()) callback();
  }
}
class Second extends First {}

function create_env() {
  return class Env extends SmartEnv {
    static global_ref = {};
    async wait_for_obsidian_sync() {}
  };
}

test('the first build honors priority without changing registration order or retaining incompatible plugins', () => {
  const Env = create_env();
  class Legacy {}
  Env.add_main(new First(), { version: '3.0.0', actions: { ping: { action: () => 1 } } });
  Env.add_main(new Legacy(), { version: '2.9.9', actions: { removed: { action: () => 0 } } });
  Env.add_main(new Second(), { version: '3.0.0', actions: { ping: { action: () => 2 } } });
  const env = Env.global_env = new Env({ primary_main_key: 'second' });
  assert.equal(env.config.actions.ping.action(), 2);
  assert.equal(env.config.actions.removed, undefined);
  assert.equal(env.main, Env.smart_env_configs.first.main);
  assert.deepEqual([...env.mains], ['first', 'second']);
  assert.deepEqual([...Env.mains], ['first', 'second']);
});

test('explicit invalidation rechecks versions and warm reads skip version scans', () => {
  const Env = create_env();
  let reads = 0;
  let version = '1.0.0';
  class Older { static get version() { reads++; return version; } }
  class Newer { static version = '1.1.0'; }
  const source = { version: '3.0.0', collections: { MyNotes: Older } };
  Env.add_main(new First(), source);
  Env.add_main(new Second(), { version: '3.0.0', collections: { my_notes: Newer } });
  const env = Env.global_env = new Env();
  const initial = env.config;
  assert.equal(initial.collections.my_notes.class, Newer);
  version = '2.0.0';
  reads = 0;
  assert.equal(env.config, initial);
  assert.equal(reads, 0);
  env.invalidate_config();
  assert.equal(env.config.collections.my_notes.class, Older);
  assert.equal(initial.collections.my_notes.class, Newer);
  assert.equal(source.collections.MyNotes, Older);
});

test('action-only owners can fail, retry and unload without leaking partial entries or inherited metadata', () => {
  const Env = create_env();
  const commands = { search: { name: 'Search' } };
  Env.add_main(new First(), { version: '3.0.0', actions: { ping: { action: () => 1, commands } } });
  const env = Env.global_env = new Env();
  const initial = env.config;
  const second = new Second();
  const ping = { version: 2, action: () => 2 };
  let fail = true;
  Env.add_main(second, {
    version: '3.0.0',
    get actions() {
      if (fail) throw new Error('bad contributor');
      return { ping };
    },
  });
  assert.throws(() => env.config, { message: 'bad contributor' });
  fail = false;
  assert.equal(env.config.actions.ping.action(), 2);
  assert.deepEqual(env.config.actions.ping.commands, commands);
  assert.equal(ping.commands, undefined);
  assert.equal(initial.actions.ping.action(), 1);
  second.unload();
  assert.equal(env.config.actions.ping.action(), 1);
});

test('only the last registration for a key supplies an alias and stale cleanup is harmless', async () => {
  const Env = create_env();
  const first = new First();
  const second = new Second();
  const replacement = new First();
  const created = Env.create(first, {});
  Env.create(second, {});
  Env.create(replacement, {});
  first.unload();
  const env = await created;
  assert.equal(env.first, undefined);
  replacement.register_actions_onload = second.register_actions_onload = true;
  await env.ready_to_load_collections();
  assert.equal(env.first, replacement);
  assert.equal(env.second, second);
  const config = env.config;
  replacement.unload();
  assert.equal(env.first, undefined);
  assert.equal(env.main, second);
  assert.notEqual(env.config, config);
});

test('Pro wins across major versions in both orders while Actions and native ownership keep their own precedence', async () => {
  for (const pro_first of [true, false]) {
    class Core extends create_env() { static version = '5.0.0'; }
    class Pro extends Core {
      static version = '3.1.0';
      static is_pro = true;
      is_pro = true;
    }
    const first = new First();
    const second = new Second();
    const core = { actions: { ping: { version: 2, action: () => 'core' } } };
    const pro = { actions: { ping: { version: 1, action: () => 'pro' } } };
    const initial = await (pro_first ? Pro.create(first, pro) : Core.create(first, core));
    const notes = new Collection(initial, { collection_key: 'notes' });
    const snapshot = notes.actions;
    const current = await (pro_first ? Core.create(second, core) : Pro.create(second, pro));
    assert.equal(current instanceof Pro, true);
    assert.equal(current.main, first);
    assert.equal(first.env, current);
    assert.equal(notes.env, current);
    assert.equal(notes.actions.ping(), 'core');
    assert.equal(snapshot.ping(), pro_first ? 'pro' : 'core');
    assert.equal(initial === current, pro_first);
  }
});


test('an in-flight load rejects higher-version contributions without changing its configuration', async () => {
  const Env = create_env();
  const env = await Env.create(new First(), {});
  const config = env.config;
  let constructed = false;
  class Upgrade extends Env {
    static version = '3.2.0';
    constructor() { super(); constructed = true; }
  }
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  env.run_load = () => gate;
  env.after_load = async () => {};
  const pending = env.load();
  assert.equal(Env.is_locked, true);
  const other = new Second();
  assert.equal(await Upgrade.create(other, {}), env);
  assert.equal(constructed, false);
  assert.equal(other.env, env);
  assert.equal(env.config, config);
  assert.deepEqual([...env.mains], ['first']);
  release();
  assert.equal(await pending, env);
  assert.equal(Env.is_locked, true);
  assert.equal(Object.getOwnPropertyDescriptor(Env.global_ref, 'smart_env').configurable, false);
});

test('layout skips an abandoned owner and a new registration can start again', async t => {
  const Env = create_env();
  const plugin = new First();
  const env = await Env.create(plugin, {});
  env.load = t.mock.fn(async () => {});
  plugin.unload();
  await plugin.layout();
  assert.equal(env.load.mock.callCount(), 0);
  const other = new Second();
  await Env.create(other, {});
  assert.equal(typeof other.layout, 'function');
});

test('a failed load keeps admission closed and passive waiters observe the same error', async () => {
  const Env = create_env();
  const first = new First();
  const created = Env.create(first, {});
  const env = await created;
  const failure = new Error('startup failed');
  env.run_load = async () => { throw failure; };
  const loading = env.load();
  const waiting = Env.wait_for();
  assert.equal(Env.wait_for({ loaded: true }), waiting);
  const results = await Promise.allSettled([loading, waiting]);
  for (const result of results) assert.equal(result.reason, failure);
  assert.equal(Env.is_locked, true);
  assert.equal(env._native_menus_teardown, undefined);
  assert.deepEqual(Object.keys(env.plugin_states), []);
});


test('native setup failure after registration reaches readiness and direct demand', async t => {
  globalThis.app = { plugins: { enabledPlugins: new Set() } };
  t.after(() => { delete globalThis.app; });
  const failure = new Error('native setup failed');
  class Env extends create_env() {
    register_notification_dispatchers() {}
    register_env_settings_tab() { throw failure; }
  }
  const first = new First();
  const env = await Env.create(first, {});
  const waiting = Env.wait_for();
  first.layout();
  const results = await Promise.allSettled([waiting, env.load()]);
  for (const result of results) assert.equal(result.reason, failure);
  assert.equal(env.state, 'load_error');
  assert.equal(Env.is_locked, true);
});
