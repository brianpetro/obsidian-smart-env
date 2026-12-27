import assert from 'node:assert/strict';
import test from 'node:test';
import './_obsidian.mjs';

const { SmartEnv } = await import('../smart_env.js');
const { SmartView } = await import('smart-view');
const { SmartFs } = await import('smart-file-system');
const { ObsidianFsAdapter } = await import('../src/adapters/smart-fs/obsidian.js');

function fixture(t) {
  const io = [];
  const vault = {
    getFileByPath: () => null,
    adapter: {
      async exists(path) { io.push(path); return path !== '.gitignore'; },
      async read(path) { io.push(path); return '{}'; },
      async write(path) { io.push(path); },
    },
  };
  let restore;
  const workspace = {
    protocolHandlers: new Set(['smart-plugins/callback']),
    onLayoutReady(fn) { restore = fn; },
  };
  const app = globalThis.app = { vault, workspace, plugins: { enabledPlugins: new Set() } };
  t.after(() => { delete globalThis.app; });
  class Host extends SmartEnv {
    static global_ref = {};
    register_env_settings_tab() {}
    init_smart_secrets() {}
  }
  function add(plugin, config) {
    const cleanup = [];
    Object.assign(plugin, {
      app, manifest: { id: plugin.constructor.name }, register_actions_onload: true,
      register(fn) { cleanup.push(fn); },
      unload() { for (const fn of cleanup.reverse()) fn(); },
    });
    return Host.create(plugin, {
      ...config,
      modules: { smart_fs: { class: SmartFs, adapter: ObsidianFsAdapter }, smart_view: { class: SmartView }, ...config.modules },
    });
  }
  return { io, add, restore: () => restore() };
}

class First {}
class Provider {}
class CustomView extends SmartView {}

test('renderers follow registrations until layout and keep the selected view afterwards', async t => {
  const { add, restore } = fixture(t);
  const env = await add(new First(), { components: { receiver: { render() { return this; } } } });
  const render = env.smart_components.render_component;
  assert.equal((await render('receiver', {})).constructor, SmartView);
  const provider = new Provider();
  await add(provider, { modules: { smart_view: { class: CustomView, version: '2.0.0' } } });
  const selected = await render('receiver', {});
  assert.ok(selected instanceof CustomView);
  restore();
  await env.init();
  provider.unload();
  assert.equal(await render('receiver', {}), selected);
});

test('a legacy definition cannot turn rendering into collection storage', async t => {
  const { add, restore, io } = fixture(t);
  const first = new First();
  const env = await add(first, { components: { shared: { version: '2.0.0', render: () => 'first' } } });
  class LegacyComponents {
    static init() { assert.fail('legacy collection initialized'); }
  }
  await add(new Provider(), {
    collections: { smart_components: { class: LegacyComponents } },
    components: { shared: { version: '1.0.0', render: () => 'provider' } },
  });
  const render = env.smart_components.render_component;
  assert.equal(await render('shared', {}), 'first');
  first.unload();
  restore();
  await env.init();
  assert.equal(await render('shared', {}), 'provider');
  await env.load();
  assert.equal(await env.render_component('shared', {}), 'provider');
  assert.equal(env.to_json().smart_components, undefined);
  assert.ok(io.includes('.smart-env/smart_env.json'));
  assert.ok(io.every(path => !path.includes('smart_components')));
});
