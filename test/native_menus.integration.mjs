// Run with node --test test/native_menus.integration.mjs from obsidian-smart-env.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TFile } from './_obsidian.mjs';

const { SmartEnv } = await import('../smart_env.js');

// Capture native callbacks without exposing Obsidian's internal menu items.
function create_menu() {
  const clicks = [];
  return {
    clicks,
    addItem(configure) {
      configure({ onClick(fn) { clicks.push(fn); } });
    },
  };
}

function create_fixture() {
  // Exercise the real load promise, publication and config merge without vault I/O.
  class Host extends SmartEnv {
    static global_ref = {};
    async run_load() {}
    async after_load() {}
  }
  const env = Host.global_env = new Host();
  const file = new TFile('Notes/B.md');
  const files = new Map([[file.path, file]]);
  const listeners = {};
  const app = {
    workspace: {
      on(event, handle) {
        assert.ok(!listeners[event], 'duplicate listener for ' + event);
        listeners[event] = handle;
        return event;
      },
      offref(event) { delete listeners[event]; },
      getActiveFile: () => new TFile('A.md'),
    },
    vault: { getAbstractFileByPath: path => files.get(path) },
    metadataCache: {
      getFirstLinkpathDest(path, origin) {
        if (origin === 'Notes/From.md' && path === './B') return files.get('Notes/B.md');
        return files.get(path);
      },
    },
  };
  function contribute(id, menus, action) {
    const cleanup = [];
    const main = { app, manifest: { id }, register(fn) { cleanup.push(fn); } };
    const actions = { [id]: { action, menus } };
    env.smart_env_configs[id] = { main, opts: { version: Host.version, actions } };
    return () => cleanup.forEach(fn => fn());
  }
  return { env, app, listeners, file, files, contribute };
}

test('file and link events share one target and invoke its scoped action once in either order', async t => {
  const { env, file, listeners, contribute } = create_fixture();
  const calls = [];
  const item = { env, key: file.path, actions: { inspect(params) { calls.push(params); } } };
  env.smart_sources = { get: path => path === item.key ? item : null };
  const reads = t.mock.method(env.smart_sources, 'get');
  const placement = {
    use_smart_source: true,
    get_scope: ({ native }) => native.source_item,
    params: ({ native }) => ({ path: native.file.path }),
  };
  contribute('inspect', { 'obsidian:file-menu': placement, 'obsidian:link-menu': placement },
    () => assert.fail('bypassed the scoped action'));
  // A second placement checking the same source should reuse the menu's lookup.
  const hidden = { ...placement, when: () => false };
  contribute('hidden', { 'obsidian:file-menu': hidden, 'obsidian:link-menu': hidden }, () => {});
  await env.load();
  for (const first of ['file-menu', 'link-menu']) {
    const menu = create_menu();
    const before = reads.mock.callCount();
    for (const event of [first, 'link-menu', 'file-menu']) {
      if (event === 'file-menu') listeners[event](menu, file, 'search');
      else listeners[event](menu, '[[./B#Plan|Alias]]', 'Notes/From.md', {}, 'canvas');
    }
    assert.equal(menu.clicks.length, 1);
    assert.deepEqual(calls, []);
    assert.equal(reads.mock.callCount(), before + 1);
    await menu.clicks[0]();
    assert.equal(reads.mock.callCount(), before + 2);
    assert.deepEqual(calls.splice(0), [{ path: file.path, event_source: 'menu:obsidian:' + first + ':inspect' }]);
  }
});

test('open menu clicks reject replaced files, replaced sources and newly excluded notes', async () => {
  for (const change of [
    ({ files, file }) => files.set(file.path, new TFile(file.path)),
    ({ env, file }) => { env.smart_sources.get = () => ({ key: file.path }); },
    ({ item }) => { item.excluded = true; },
  ]) {
    const { env, file, files, listeners, contribute } = create_fixture();
    const item = { key: file.path };
    env.smart_sources = { get: () => item };
    contribute('inspect', { 'obsidian:file-menu': { use_smart_source: true } }, () => assert.fail('stale click'));
    await env.load();
    const menu = create_menu();
    listeners['file-menu'](menu, file, 'search');
    change({ env, file, files, item });
    assert.equal(await menu.clicks[0](), false);
  }
});

test('unresolved link actions ignore external links and expire when the note appears', async () => {
  const { env, listeners, files, contribute } = create_fixture();
  contribute('create', { 'obsidian:link-menu': { when: ({ native }) => !native.file } },
    () => assert.fail('link already resolved'));
  await env.load();
  const menu = create_menu();
  for (const text of ['https://example.org', '#Heading', '[[./B]]']) {
    listeners['link-menu'](menu, text, 'Notes/From.md');
  }
  assert.equal(menu.clicks.length, 0);
  listeners['link-menu'](menu, 'Missing.md', 'Notes/From.md');
  files.set('Missing.md', new TFile('Missing.md'));
  assert.equal(await menu.clicks[0](), false);
});

test('owners share a listener at readiness and release only their own actions', async () => {
  const { env, listeners, file, contribute } = create_fixture();
  const menus = { 'obsidian:file-menu': true };
  const leave_first = contribute('first', { 'obsidian:file-menu': { order: -1 } }, () => assert.fail('owner unloaded'));
  const leave_second = contribute('second', menus, () => 'second');
  contribute('late', menus, () => assert.fail('deferred'));
  env.plugin_states.late = 'deferred';
  assert.deepEqual(listeners, {});
  await Promise.all([env.load(), env.load()]);
  const menu = create_menu();
  for (const source of ['sync-history', 'breadcrumb']) listeners['file-menu'](menu, file, source);
  assert.equal(menu.clicks.length, 0);
  listeners['file-menu'](menu, file, 'search');
  assert.equal(menu.clicks.length, 2);
  leave_first();
  assert.equal(await menu.clicks[0](), false);
  assert.equal(await menu.clicks[1](), 'second');
  const next = create_menu();
  listeners['file-menu'](next, file, 'search');
  assert.equal(next.clicks.length, 1);
  leave_second();
  assert.deepEqual(listeners, {});
  assert.equal(await next.clicks[0](), false);
});

test('failed registration rolls back listeners and rejects direct and passive callers', async () => {
  const { env, app, listeners, contribute } = create_fixture();
  contribute('inspect', { 'obsidian:file-menu': true, 'obsidian:link-menu': true }, () => {});
  const failure = new Error('second event failed');
  const subscribe = app.workspace.on;
  app.workspace.on = (...args) => {
    if (Object.keys(listeners).length) throw failure;
    return subscribe(...args);
  };
  const results = await Promise.allSettled([env.load(), env.constructor.wait_for()]);
  for (const result of results) assert.equal(result.reason, failure);
  assert.equal(env.state, 'load_error');
  assert.equal(env.constructor.is_locked, true);
  assert.deepEqual(listeners, {});
});
