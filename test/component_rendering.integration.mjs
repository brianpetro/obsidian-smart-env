// Node 24. Set LEGACY_COMPONENTS_EXTERNAL to a pre-removal external/ tree for mixed-bundle cases.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

const root = new URL('../../', import.meta.url);
const legacy_path = process.env.LEGACY_COMPONENTS_EXTERNAL;
const legacy_root = legacy_path && pathToFileURL(resolve(legacy_path) + '/');
const read = url => readFileSync(url, 'utf8');

// Resolve each bundle's transitive imports against its own checkout, including the old collection.
const hooks = registerHooks({
  resolve(id, context, next) {
    if (id === 'obsidian') {
      const source = `
        export class TFile { constructor(path) { this.path = path; this.stat = { mtime: 1 }; } }
        export class TFolder {}
        export class Notice {}
        export const Platform = {};
      `;
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) };
    }
    if (!id.startsWith('smart-')) return next(id, context);
    const base = legacy_root && context.parentURL?.startsWith(legacy_root.href) ? legacy_root : root;
    const [name, ...path] = id.split('/');
    const dir = new URL('jsbrains/' + name + '/', base);
    const file = path.join('/') || JSON.parse(read(new URL('package.json', dir))).main;
    return { shortCircuit: true, url: new URL(file, dir).href };
  },
});
async function load_bundle(dir) {
  const load = path => import(new URL(path, dir));
  return {
    dir,
    SmartFs: (await load('jsbrains/smart-fs/smart_fs.js')).SmartFs,
    SmartView: (await load('jsbrains/smart-view/smart_view.js')).SmartView,
    adapter: (await load('obsidian-smart-env/src/adapters/smart-fs/obsidian.js')).ObsidianFsAdapter,
    sources: (await load('obsidian-smart-env/src/collections/smart_sources.js')).default,
    markdown: (await load('jsbrains/smart-sources/adapters/markdown_source.js')).MarkdownSourceContentAdapter,
    legacy_collection: dir === legacy_root && (await load('jsbrains/smart-components/smart_components.js')).default,
    globals: {
      BaseSmartEnv: (await load('jsbrains/smart-environment/smart_env.js')).SmartEnv,
      ...await load('jsbrains/smart-environment/utils/compare_versions.js'),
      ...await load('jsbrains/smart-utils/camel_case_to_snake_case.js'),
      ...await load('jsbrains/smart-environment/utils/merge_env_config.js'),
      ...await load('obsidian-smart-env/src/utils/plugin_config.js'),
    },
  };
}
const { TFile } = await import('obsidian');
const current = await load_bundle(root);
const legacy = legacy_root && await load_bundle(legacy_root);
hooks.deregister();

// Exercise the real host lifecycle without a desktop, credentials, model services or network.
function host(bundle, app, shared, pro = false) {
  const { dir, SmartFs, SmartView, adapter, legacy_collection } = bundle;
  function runtime(name, path, globals) {
    const source = read(new URL(name + '/' + path, dir))
      .replace(/^import[\s\S]*?;\r?\n/gm, '')
      .replace(/^export /gm, '');
    const pkg = JSON.parse(read(new URL(name + '/package.json', dir)));
    return runInNewContext(source + '\nSmartEnv', { ...globals, pkg, console }, { filename: name + '/' + path });
  }
  const BaseEnv = runtime('obsidian-smart-env', 'smart_env.js', {
    ...bundle.globals, app, window: { app }, Platform: { isDesktop: true }, menu_styles: '',
    default_config: {
      modules: { smart_fs: { class: SmartFs, adapter }, smart_view: { class: SmartView } },
      collections: legacy_collection ? { smart_components: legacy_collection } : {},
    },
    clearTimeout, setTimeout, register_first_of_event_notifications() {}, register_native_menus() {},
    add_smart_chat_icon() {}, add_smart_connections_icon() {}, add_smart_lookup_icon() {},
    add_smart_icons() {}, migrate_legacy_oauth_tokens() {},
  });
  BaseEnv.global_ref = shared;
  BaseEnv.prototype.register_status_bar = () => {};
  BaseEnv.prototype.register_env_settings_tab = () => {};
  BaseEnv.prototype.register_workspace_source_events = () => {};
  BaseEnv.prototype.refresh_status_bar = () => {};
  if (!pro) return BaseEnv;
  return runtime('obsidian-smart-env-pro', 'src/smart_env.js', {
    BaseEnv, Embeddings: class {}, SmartVecIndexRuntime: class {},
    async migrate_to_secrets_2026_06_26() {}, update_installed_smart_plugins() {},
  });
}

const history = '.smart-env/smart_components/smart_components.ajson';
function fixture(t, pro = false) {
  const files = new Map([['.smart-env', ''], ['.smart-env/smart_env.json', '{}']]);
  const adapter = {
    async exists(path) { return files.has(path.replace(/\/$/, '')); },
    async mkdir(path) { files.set(path.replace(/\/$/, ''), ''); },
    async read(path) { return files.get(path); },
    async write(path, data) { files.set(path, data); },
    async append(path, data) { files.set(path, (files.get(path) || '') + data); },
  };
  const io = Object.keys(adapter).map(name => t.mock.method(adapter, name));
  const layout = [];
  const workspace = {
    protocolHandlers: new Set(['smart-plugins/callback']),
    layoutReady: false,
    onLayoutReady(callback) {
      if (this.layoutReady) callback();
      else layout.push(callback);
    },
  };
  const vault = { adapter, getAllLoadedFiles: () => [], getFileByPath: () => null };
  const app = { plugins: { enabledPlugins: new Set(), plugins: {} }, workspace, vault };
  const Env = host(current, app, {}, pro);
  function add(Runtime, plugin, id, config) {
    const cleanup = [];
    Object.assign(plugin, {
      app, SmartEnv: Runtime, register_actions_onload: true, manifest: { id, version: '1.0.0' },
      register(callback) { cleanup.push(callback); },
      unload() {
        this._loaded = false;
        for (const callback of cleanup.splice(0).reverse()) callback();
        delete app.plugins.plugins[id];
      },
    });
    app.plugins.plugins[id] = plugin;
    Runtime.create(plugin, config);
    return plugin;
  }
  function restore() {
    workspace.layoutReady = true;
    for (const callback of layout.splice(0)) callback();
    const env = Env.global_env;
    env.smart_secrets = {};
    t.after(() => {
      clearTimeout(env.smart_components?._debounce_queue_save);
      clearTimeout(env.smart_settings?.save_timeout);
    });
    return env;
  }
  function assert_no_component_io() {
    for (const method of io) {
      for (const call of method.mock.calls) assert.doesNotMatch(call.arguments[0], /\/smart_components(?:\/|$)/);
    }
  }
  return { app, files, Env, add, restore, assert_no_component_io };
}

class Connections {}
class Graph {}
class GraphView extends current.SmartView {}

function register_renderers(f, graph_first, GraphEnv = f.Env, collections = {}) {
  const graph = new Graph();
  const add_graph = () => f.add(GraphEnv, graph, 'smart-graph', {
    collections,
    components: {
      shared: { version: '1.0.0', render: () => 'graph' },
      graph_only: { render() { return this; } },
    },
    modules: { smart_view: { version: '2.0.0', class: GraphView } },
    actions: { graph_action: { action() {} } },
  });
  if (graph_first) add_graph();
  const connections = f.add(f.Env, new Connections(), 'smart-connections', {
    components: { shared: { version: '2.0.0', render: () => 'connections' } },
  });
  if (!graph_first) add_graph();
  return { graph, connections };
}

test('a renderer withdrawn before registration closes is absent on the next render', async t => {
  const f = fixture(t);
  const { connections } = register_renderers(f, true);
  const { render_component } = connections.env.smart_components;
  assert.equal(await render_component('shared', {}), 'connections');
  connections.unload();
  await f.restore().init();
  assert.equal(await render_component('shared', {}), 'graph');
});

test('a provisional SmartView yields to the winning module and the locked view survives unload', async t => {
  const f = fixture(t);
  const connections = f.add(f.Env, new Connections(), 'smart-connections', {
    components: { receiver: { render() { return this; } } },
  });
  const render = connections.env.smart_components.render_component;
  assert.equal((await render('receiver', {})).constructor, current.SmartView);
  const graph = f.add(f.Env, new Graph(), 'smart-graph', {
    modules: { smart_view: { class: GraphView, version: '2.0.0' } },
  });
  const selected = await render('receiver', {});
  assert.ok(selected instanceof GraphView);
  await f.restore().init();
  graph.unload();
  assert.equal(await render('receiver', {}), selected);
});

test('retry captures the session config before a provider can leave during the layout wait', async t => {
  const f = fixture(t);
  const { graph, connections } = register_renderers(f, true);
  const env = connections.env;
  const build = env.build_config;
  env.build_config = () => { throw new Error('transient config failure'); };
  assert.throws(() => env.init(), /transient config failure/);
  assert.equal(f.Env.is_locked, true);
  env.build_config = build;
  const retry = env.init();
  graph.unload();
  await tick();
  f.restore();
  await retry;
  assert.ok(await env.render_component('graph_only', env) instanceof GraphView);
});

for (const graph_first of [true, false]) {
  test('locked definitions survive owner removal without component I/O, graph first=' + graph_first, async t => {
    const f = fixture(t);
    f.files.set(history, 'prior session');
    const record = {
      class: class SmartComponents {
        static init() { assert.fail('legacy collection initialized'); }
      },
      item_type: class SmartComponent {},
    };
    const { graph, connections } = register_renderers(f, graph_first, f.Env, { smart_components: record });
    await tick();
    const env = f.restore();
    const service = env.smart_components;
    const snapshot = env.config;
    assert.equal(env.smart_env_configs.graph.opts.collections.smart_components.class, record.class);
    assert.equal(snapshot.collections.smart_components, undefined);
    assert.equal(snapshot.items.smart_component, undefined);
    // The owner leaves before the first SmartView or settings read completes.
    graph.unload();
    await env.init();
    assert.equal(env.main, connections);
    assert.equal(env.smart_env_configs.graph, undefined);
    assert.equal(env.config, snapshot);
    assert.equal(typeof env.config.actions.graph_action.action, 'function');
    assert.ok(await service.render_component('graph_only', env) instanceof GraphView);
    await env.load();
    await env.init_collections({ collections: { smart_components: record } });
    await env.init_collections();
    await env.load_collections();
    assert.equal(env.smart_components, service);
    assert.equal(await service.render_component('graph_only', env), env.smart_view);
    assert.equal(await service.render_component('shared', env), 'connections');
    assert.equal(env.collections.smart_components, undefined);
    assert.equal(env.to_json().smart_components, undefined);
    env.save();
    await tick();
    f.assert_no_component_io();
    assert.equal(f.files.get(history), 'prior session');
  });
}

// A host can keep running with only the other bundle's definitions after pre-layout unload.
for (const [winner, bundle] of [[current, current], [current, legacy], [legacy, current]]) {
  if (!winner || !bundle) continue;
  const label = (winner === current ? 'current' : 'legacy') + ' host, ' + (bundle === current ? 'current' : 'legacy') + ' sources';
  test('source discovery sees the final vault after sync, ' + label, async t => {
    const f = fixture(t);
    const Host = winner === current ? f.Env : host(winner, f.app, f.Env.global_ref);
    const first = f.add(Host, new Graph(), 'smart-graph', {});
    const Runtime = host(bundle, f.app, f.Env.global_ref);
    const connections = f.add(Runtime, new Connections(), 'smart-connections', {
      collections: {
        smart_sources: {
          ...bundle.sources,
          source_adapters: { md: bundle.markdown },
          data_adapter: class { async process_load_queue() {} },
          prevent_import_on_load: true,
        },
      },
    });
    connections.registerEvent = () => {};
    f.app.vault.on = () => {};
    let files = [new TFile('Removed.md')];
    f.app.vault.getAllLoadedFiles = () => files;
    await tick();
    first.unload();
    const env = f.restore();
    assert.equal(env.constructor, Host);
    const scan = t.mock.method(env.fs, 'load_files');
    await env.init();
    assert.equal(scan.mock.callCount(), 0);
    env.wait_for_obsidian_sync = async () => { files = [new TFile('Index.md')]; };
    await env.load();
    assert.equal(env.smart_sources.constructor, bundle.sources.class);
    assert.deepEqual(env.smart_sources.keys, ['Index.md']);
    // Some older hosts also scan before sync. The current host must only scan once.
    if (winner === current) assert.equal(scan.mock.callCount(), 1);
  });
}

if (!legacy) {
  test.skip('set LEGACY_COMPONENTS_EXTERNAL to test mixed Core and Pro bundles', () => {});
} else {
  for (const graph_first of [true, false]) {
    for (const [old_pro, new_pro] of [[false, false], [false, true], [true, false], [true, true]]) {
      const label = 'legacy ' + (old_pro ? 'Pro' : 'Core') + ', current ' + (new_pro ? 'Pro' : 'Core') + ', legacy first=' + graph_first;
      function pair(t) {
        const f = fixture(t, new_pro);
        const Legacy = host(legacy, f.app, f.Env.global_ref, old_pro);
        const { graph, connections } = register_renderers(f, graph_first, Legacy);
        const order = current.globals.compare_versions(Legacy.version, f.Env.version);
        const legacy_wins = old_pro !== new_pro ? old_pro : (order === 0 ? graph_first : order > 0);
        assert.equal(connections.env.constructor, legacy_wins ? Legacy : f.Env);
        return { f, graph, connections, legacy_wins };
      }
      test(label, async t => {
        const { f, legacy_wins } = pair(t);
        await tick();
        const env = f.restore();
        await env.init();
        assert.equal(await env.smart_components.render_component('shared', {}), 'connections');
        assert.ok(await env.smart_components.render_component('graph_only', {}) instanceof GraphView);
        assert.equal(env.config.collections.smart_components?.class, legacy_wins ? legacy.legacy_collection.class : undefined);
        assert.equal(env.collections.smart_components, legacy_wins ? 'init' : undefined);
        assert.equal(Boolean(env.config.items.smart_component), legacy_wins);
        assert.equal(env.smart_env_configs.graph.opts.collections.smart_components.class, legacy.legacy_collection.class);
        await env.load();
        assert.equal(env.collections.smart_components, legacy_wins ? 'loaded' : undefined);
        assert.equal(await env.render_component('shared', {}), 'connections');
        if (!legacy_wins) f.assert_no_component_io();
      });
      for (const before_layout of [true, false]) {
        test(label + ', legacy leaves ' + (before_layout ? 'before' : 'after') + ' layout', async t => {
          const { f, graph, connections, legacy_wins } = pair(t);
          await tick();
          if (before_layout) graph.unload();
          const env = f.restore();
          await env.init();
          const renderer = env.smart_components;
          if (!before_layout) graph.unload();
          await env.load();
          assert.equal(env.main, connections);
          assert.equal(env.state, 'loaded');
          assert.equal(env.smart_components, renderer);
          assert.equal(env.collections.smart_components, legacy_wins ? 'loaded' : undefined);
          assert.equal(await renderer.render_component('shared', {}), 'connections');
          if (before_layout || !legacy_wins) {
            assert.equal(env.config.items.smart_component, undefined);
            env.save();
            await tick();
            f.assert_no_component_io();
          }
        });
      }
    }
  }
}
