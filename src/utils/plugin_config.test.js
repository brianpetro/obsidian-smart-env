import test from 'ava';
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

test('the first build honors priority without changing registration order or retaining incompatible plugins', t => {
  const Env = create_env();
  class Legacy {}
  Env.add_main(new First(), { version: '3.0.0', actions: { ping: { action: () => 1 } } });
  Env.add_main(new Legacy(), { version: '2.9.9', actions: { removed: { action: () => 0 } } });
  Env.add_main(new Second(), { version: '3.0.0', actions: { ping: { action: () => 2 } } });
  const env = Env.global_env = new Env({ primary_main_key: 'second' });
  t.is(env.config.actions.ping.action(), 2);
  t.is(env.config.actions.removed, undefined);
  t.is(env.main, Env.smart_env_configs.first.main);
  t.deepEqual([...env.mains], ['first', 'second']);
  t.deepEqual([...Env.mains], ['first', 'second']);
});

test('explicit invalidation rechecks versions and warm reads skip version scans', t => {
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
  t.is(initial.collections.my_notes.class, Newer);
  version = '2.0.0';
  reads = 0;
  t.is(env.config, initial);
  t.is(reads, 0);
  env.invalidate_config();
  t.is(env.config.collections.my_notes.class, Older);
  t.is(initial.collections.my_notes.class, Newer);
  t.is(source.collections.MyNotes, Older);
});

test('action-only owners can fail, retry and unload without leaking partial entries or inherited metadata', t => {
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
  t.throws(() => env.config, { message: 'bad contributor' });
  fail = false;
  t.is(env.config.actions.ping.action(), 2);
  t.deepEqual(env.config.actions.ping.commands, commands);
  t.is(ping.commands, undefined);
  t.is(initial.actions.ping.action(), 1);
  second.unload();
  t.is(env.config.actions.ping.action(), 1);
});

test('only the last registration for a key supplies an alias and stale cleanup is harmless', async t => {
  const Env = create_env();
  const first = new First();
  const second = new Second();
  const replacement = new First();
  const created = Env.create(first, {});
  Env.create(second, {});
  Env.create(replacement, {});
  first.unload();
  const env = await created;
  t.is(env.first, undefined);
  replacement.register_actions_onload = second.register_actions_onload = true;
  await env.ready_to_load_collections();
  t.is(env.first, replacement);
  t.is(env.second, second);
  const config = env.config;
  replacement.unload();
  t.is(env.first, undefined);
  t.is(env.main, second);
  t.not(env.config, config);
});

test('Pro wins across major versions in both orders while Actions and native ownership keep their own precedence', async t => {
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
    t.true(current instanceof Pro);
    t.is(current.main, first);
    t.is(first.env, current);
    t.is(notes.env, current);
    t.is(notes.actions.ping(), 'core');
    t.is(snapshot.ping(), pro_first ? 'pro' : 'core');
    t.is(initial === current, pro_first);
  }
});


test('an in-flight load rejects higher-version contributions without changing its configuration', async t => {
  const Env = create_env();
  const env = await Env.create(new First(), {});
  const config = env.config;
  class Upgrade extends Env {
    static version = '3.2.0';
    constructor() { super(); t.fail('locked host was replaced'); }
  }
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  env.run_load = () => gate;
  env.after_load = async () => {};
  const pending = env.load();
  t.true(Env.is_locked);
  const other = new Second();
  t.is(await Upgrade.create(other, {}), env);
  t.is(other.env, env);
  t.is(env.config, config);
  t.deepEqual([...env.mains], ['first']);
  release();
  t.is(await pending, env);
  t.true(Env.is_locked);
  t.false(Object.getOwnPropertyDescriptor(Env.global_ref, 'smart_env').configurable);
});

test('layout skips an abandoned owner and a new registration can start again', async t => {
  const Env = create_env();
  const plugin = new First();
  const env = await Env.create(plugin, {});
  env.load = () => t.fail('abandoned environment loaded');
  plugin.unload();
  await plugin.layout();
  const other = new Second();
  await Env.create(other, {});
  t.is(typeof other.layout, 'function');
});

test('a failed load keeps admission closed and passive waiters observe the same error', async t => {
  const Env = create_env();
  const first = new First();
  const created = Env.create(first, {});
  const env = await created;
  const failure = new Error('startup failed');
  env.run_load = async () => { throw failure; };
  const loading = env.load();
  const waiting = Env.wait_for();
  t.is(Env.wait_for({ loaded: true }), waiting);
  const results = await Promise.allSettled([loading, waiting]);
  for (const result of results) t.is(result.reason, failure);
  t.true(Env.is_locked);
  t.is(env._native_menus_teardown, undefined);
  t.deepEqual(Object.keys(env.plugin_states), []);
});


test('native setup failure after registration reaches readiness and direct demand', async t => {
  globalThis.app = { plugins: { enabledPlugins: new Set() } };
  t.teardown(() => { delete globalThis.app; });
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
  for (const result of results) t.is(result.reason, failure);
  t.is(env.state, 'load_error');
  t.true(Env.is_locked);
});
