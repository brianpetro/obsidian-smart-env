import test from 'ava';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { SmartEnv as BaseSmartEnv } from 'smart-environment';
import { camel_case_to_snake_case } from 'smart-utils/camel_case_to_snake_case.js';
import { compare_versions, normalize_version_value } from 'smart-environment/utils/compare_versions.js';
import { merge_env_config } from 'smart-environment/utils/merge_env_config.js';
import { Collection } from 'smart-collections/collection.js';
import { build_plugin_config, is_supported_plugin, is_supported_smart_env_version } from './plugin_config.js';

// Use the host class without loading native UI dependencies, as in native_menus.integration.mjs.
const source = readFileSync(new URL('../../smart_env.js', import.meta.url), 'utf8')
  .replace(/^import[\s\S]*?;\r?\n/gm, '')
  .replace(/^export (default )?/gm, '');
const SmartEnv = runInNewContext(source + '\nSmartEnv', {
  BaseSmartEnv, build_plugin_config, camel_case_to_snake_case, is_supported_plugin,
  compare_versions, normalize_version_value, merge_env_config, is_supported_smart_env_version,
  pkg: { version: '3.0.0' }, menu_styles: '', setTimeout: callback => callback(), clearTimeout,
  app: { plugins: { enabledPlugins: new Set() } }, default_config: {},
  add_smart_chat_icon() {}, add_smart_connections_icon() {}, add_smart_lookup_icon() {}, add_smart_icons() {},
  register_native_menus(env) { env._native_menus_teardown = () => {}; },
});

class First {
  app = { workspace: { onLayoutReady: callback => { this.layout = callback; } } };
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
  env.unload_main(second);
  t.is(env.config.actions.ping.action(), 1);
});

test('the host owns aliases, handles late arrivals and ignores stale unloads', async t => {
  const Env = create_env();
  const first = new First();
  const opts = { version: '3.0.0' };
  Env.add_main(first, opts);
  const env = Env.global_env = new Env();
  t.is(first.env, env);
  t.is(env.first, undefined);
  await env.ready_to_load_collections();
  t.is(env.first, first);
  const second = new Second();
  Env.add_main(second, opts);
  t.is(env.second, second);
  const replacement = new First();
  Env.add_main(replacement, opts);
  const current = env.config;
  env.unload_main(first);
  t.is(env.first, replacement);
  t.is(env.config, current);
  env.unload_main(replacement);
  t.is(env.first, undefined);
  t.is(env.main, second);
  t.not(env.config, current);
});

test('compatible Pro wins in both orders while Actions and native ownership keep their own precedence', async t => {
  for (const pro_first of [true, false]) {
    class Core extends create_env() { static version = '3.9.0'; }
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

test('a replacement can win while loading, then locks only after its own work succeeds', async t => {
  class Core extends create_env() {
    static version = '3.1.0';
    async run_load() {}
    async after_load() {}
  }
  class Upgrade extends Core { static version = '3.2.0'; }
  class Later extends Core {
    static version = '3.3.0';
    constructor() { super(); t.fail('locked runtime was replaced'); }
  }
  const first = new First();
  const old = await Core.create(first, {});
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  old.run_load = () => gate;
  old.after_load = () => t.fail('retired instance ran after_load');
  const pending = old.load();
  await Promise.resolve();
  const current = await Upgrade.create(new Second(), {});
  release();
  await pending;
  t.is(old.state, 'superceded');
  t.false(Upgrade.is_locked);
  t.is(first.env, current);
  const loading = current.load();
  t.is(current.load(), loading);
  t.is(await loading, current);
  t.true(Upgrade.is_locked);
  t.false(Object.getOwnPropertyDescriptor(Core.global_ref, 'smart_env').configurable);
  const config = current.config;
  const late = new First();
  t.is(await Later.create(late, {}), current);
  t.is(late.env, current);
  t.is(current.main, first);
  t.is(current.config, config);
});

test('layout skips an abandoned owner and a new registration can start again', async t => {
  const Env = create_env();
  const plugin = new First();
  const env = await Env.create(plugin, {});
  env.load = () => t.fail('abandoned environment loaded');
  env.unload_main(plugin);
  await plugin.layout();
  const other = new Second();
  await Env.create(other, {});
  t.is(typeof other.layout, 'function');
});

test('losing the final plugin during a load cannot lock the next registration out', async t => {
  const Env = create_env();
  const plugin = new First();
  const env = await Env.create(plugin, {});
  env.run_load = async () => env.unload_main(plugin);
  await env.load();
  t.false(Env.is_locked);
  t.not(await Env.create(new Second(), {}), env);
});

test('a failed host load is unlocked and passive waiters observe the same error', async t => {
  const Env = create_env();
  const env = await Env.create(new First(), {});
  const failure = new Error('startup failed');
  env.run_load = async () => { throw failure; };
  const loading = env.load();
  const waiting = Env.wait_for();
  t.is(Env.wait_for({ loaded: true }), waiting);
  const results = await Promise.allSettled([loading, waiting]);
  for (const result of results) t.is(result.reason, failure);
  t.false(Env.is_locked);
  t.is(env._native_menus_teardown, undefined);
  t.deepEqual(Object.keys(env.plugin_states), []);
});
