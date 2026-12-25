// Cross-plugin regression suite. Run from the supplied sibling repositories with
// node --test obsidian-smart-env/test/native_menus.integration.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as action_entry from '../../jsbrains/smart-environment/utils/action_entry.js';
import * as context from '../../smart-context-obsidian/src/actions/env/open_file_selection_in_context_builder.js';
import * as folder from '../../smart-context-obsidian/src/actions/env/open_folder_in_context_builder.js';
import * as selected from '../../smart-context-obsidian/src/utils/get_selected_context_item_keys.js';
import * as notes from '../../smart-context-obsidian/src/actions/env/copy_selected_notes_to_clipboard.js';
import * as lookup from '../../smart-lookup-obsidian/src/actions/lookup/open_view.js';
import * as templates_action from '../../smart-templates-obsidian/src/actions/template/open_context.js';

// Supply explicit host and view boundaries to the real plugin methods.
function load_module(path, names, globals) {
  const source = readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
    .replace(/^import[\s\S]*?;\r?\n/gm, '')
    .replace(/^export (default )?/gm, '');
  return runInNewContext(source + '\n({' + names.join(', ') + '})', globals, { filename: path });
}

class TFile {
  constructor(path) {
    this.path = path;
    this.extension = path.split('.').pop();
  }
}
class TFolder {
  path = 'Notes';
  children = [];
}

function create_menu(opaque = false) {
  const entries = [];
  return {
    entries,
    items: opaque ? undefined : entries,
    addItem(configure) {
      const item = { onClick(callback) { this.click = callback; } };
      configure(item);
      entries.push(item);
    },
    keys() { return entries.map(item => item._action_key).sort(); },
  };
}

const menu_actions = load_module('obsidian-smart-env/src/utils/menu_actions.js',
  ['build_native_menu', 'collect_native_menus'], { ...action_entry });
const context_key = 'env_open_file_selection_in_context_builder';
const connections_key = 'source_view_connections';
const lookup_key = 'lookup_open_view';

function create_fixture({ modern = true, pro = false, templates = false, deferred, register = true } = {}) {
  const listeners = {};
  const targets = [];
  const file = new TFile('Notes/B.md');
  const files = new Map([[file.path, file]]);
  const excluded = new Set();
  const workspace = {
    on(event, handle) {
      (listeners[event] ??= []).push(handle);
      return { event, handle };
    },
    offref({ event, handle }) {
      listeners[event] = listeners[event].filter(fn => fn !== handle);
    },
    getActiveFile: () => new TFile('A.md'),
  };
  const app = {
    workspace,
    vault: { getAbstractFileByPath: path => files.get(path) },
    metadataCache: {
      getFirstLinkpathDest(path, origin) {
        if (origin === 'Notes/From.md' && path === './B') return files.get('Notes/B.md');
        return files.get(path);
      },
    },
  };
  const connections = load_module('smart-connections-obsidian/src/actions/source/view_connections.js',
    ['source_view_connections', 'menus'], {
      ConnectionsItemView: {
        create_selection_params: () => ({}),
        get_view: () => ({ select_target(item) { targets.push(item); } }),
      },
    });
  const env = {
    config: { actions: {
      [context_key]: { action: context[context_key], menus: context.menus },
      [connections_key]: { action: connections[connections_key], menus: connections.menus },
      [lookup_key]: { action: lookup[lookup_key], menus: lookup.menus },
      env_open_folder_in_context_builder: { action: folder.env_open_folder_in_context_builder, menus: folder.menus },
      extra_copy: { menus: { 'obsidian:files-menu': true } },
      source_open: { menus: { 'source:menu': true } },
    } },
    connections_lists: {},
    smart_contexts: { actions: { smart_contexts_open_new(params) { targets.push(params.add_items); return {}; } } },
    smart_sources: { get: path => index.get(path), fs: { is_excluded: path => excluded.has(path) } },
  };
  env.lookup_lists = { env };
  const item = { env, key: file.path };
  const index = new Map([[file.path, item]]);
  env.obsidian_app = app;
  env.global_ref = { smart_env: env };
  env.smart_env_configs = {};
  env.plugin_states = {};
  env.state = 'loaded';
  const plugins = {};
  if (pro) add_selection_actions(env);
  if (templates) env.config.actions.template_open_context = {
    action: templates_action.template_open_context, menus: templates_action.menus,
  };
  for (const [id, keys] of Object.entries({
    'smart-context': Object.keys(env.config.actions).filter(key => key.startsWith('env_') || key === 'extra_copy'),
    'smart-lookup': [lookup_key],
    'smart-connections': [connections_key],
    'smart-templates': templates ? ['template_open_context'] : [],
  })) {
    const cleanups = [];
    const plugin = {
      env, app, manifest: { id },
      register(fn) { cleanups.push(fn); },
      unload() {
        delete env.smart_env_configs[id];
        for (const cleanup of cleanups.splice(0)) cleanup();
      },
    };
    if (id === 'smart-lookup') plugin.open_lookup_view = params => targets.push(params);
    if (id === 'smart-templates') plugin.open_template_context_modal = params => targets.push(params);
    plugins[id] = plugin;
    const actions = Object.fromEntries(keys.map(key => [key, env.config.actions[key]]));
    env.smart_env_configs[id] = { main: plugin, opts: { actions } };
    env.plugin_states[id] = id === deferred ? 'deferred' : 'loaded';
  }
  const { register_native_menus } = load_module('obsidian-smart-env/src/utils/register_native_menus.js',
    ['register_native_menus'], {
      ...menu_actions, TFile, TFolder, queueMicrotask,
      parseLinktext: text => ({ path: text.split('#')[0] }),
      requireApiVersion: version => modern && version === '1.16.1',
    });
  if (register) register_native_menus(env);
  function emit(event, ...args) {
    for (const handle of listeners[event] || []) handle(...args);
  }
  return { file, files, item, index, excluded, targets, emit, listeners, env, app, plugins, register_native_menus };
}

test('deferred plugins wait for activation and leave shared notices alone on unload', async () => {
  for (const name of ['Context', 'Lookup', 'Connections']) {
    const id = 'smart-' + name.toLowerCase();
    const class_name = 'Smart' + name + 'Plugin';
    const modules = load_module(id + '-obsidian/src/main.js', [class_name], {
      Obsidian: {}, SmartPlugin: class {},
    });
    const plugin = Object.assign(Object.create(modules[class_name].prototype), {
      manifest: { id },
      env: { plugin_states: { [id]: 'deferred' } },
      SmartEnv: { create() {}, wait_for() { assert.fail(id + ' initialized while deferred'); } },
      _smart_env_config: {},
      registerEvent() { assert.fail(id + ' registered a menu while deferred'); },
      notices: { unload() { assert.fail(id + ' dismissed shared notices'); } },
    });
    if (name === 'Connections') plugin.onload();
    else await plugin.initialize();
    plugin.onunload?.();
  }
});

test('Connections still schedules the update check for the installed edition', async () => {
  let scheduled;
  const { SmartConnectionsPlugin } = load_module('smart-connections-obsidian/src/main.js',
    ['SmartConnectionsPlugin'], {
      Obsidian: {}, SmartPlugin: class {},
      window: { setTimeout(callback) { scheduled = callback; } },
    });
  const plugin = Object.assign(Object.create(SmartConnectionsPlugin.prototype), {
    manifest: { version: 'test' },
    is_new_plugin_version: async () => false,
  });
  assert.equal(typeof plugin.check_for_update, 'function');
  let checked = false;
  plugin.check_for_update = () => { checked = true; };
  await plugin.check_for_updates();
  assert.equal(checked, false);
  await scheduled();
  assert.equal(checked, true);
});

test('file actions use B while A is active, with no source Open or bulk commands', async () => {
  for (const source of ['search', 'quick-switcher', 'bases-card', 'bases-board', 'properties',
    'file-explorer-context-menu', 'more-options', 'tab-header', 'link-context-menu']) {
    const { emit, file, item, targets } = create_fixture();
    const menu = create_menu();
    emit('file-menu', menu, file, source);
    assert.deepEqual(menu.keys(), [context_key, connections_key]);
    assert.equal(targets.length, 0);
    for (const entry of menu.entries) await entry.click();
    assert.deepEqual(targets[0], ['Notes/B.md']);
    assert.equal(targets[1], item);
  }
});

test('Canvas and native file callbacks compose once in either order, including opaque menus', () => {
  const { emit, file } = create_fixture();
  for (const opaque of [true, false]) {
    for (const first of ['file-menu', 'link-menu']) {
      const menu = create_menu(opaque);
      for (const event of [first, 'link-menu', 'file-menu']) {
        if (event === 'file-menu') emit(event, menu, file, 'link-context-menu');
        else emit(event, menu, '[[./B#Plan|Alias]]', 'Notes/From.md', {}, 'canvas');
        assert.deepEqual(menu.keys(), [context_key, connections_key]);
      }
    }
  }
});

test('only an unresolved internal note seeds Lookup, once and on click', async () => {
  const { emit, targets, files } = create_fixture();
  const menu = create_menu();
  for (const text of ['', '#Heading', '#^block', '^id', '[[|Empty]]', 'https://example.org', '../', '.md']) {
    emit('link-menu', menu, text, 'Notes/From.md');
  }
  emit('link-menu', menu, './B', '');
  emit('editor-menu', menu, { getSelection: () => '' });
  assert.deepEqual(menu.keys(), []);
  for (let i = 0; i < 2; i++) emit('link-menu', menu, '[[Projects/Atlas.md#Plan|Roadmap]]', 'Notes/From.md');
  emit('editor-menu', menu, { getSelection: () => 'selected' });
  assert.deepEqual(menu.keys(), [lookup_key]);
  assert.equal(targets.length, 0);
  await menu.entries[0].click();
  assert.equal(targets[0].query, 'Atlas');
  assert.deepEqual(Object.keys(targets[0]).sort(), ['event_source', 'query']);
  const next = create_menu();
  emit('link-menu', next, '東京.md', 'From.md');
  files.set('東京.md', new TFile('東京.md'));
  assert.equal(await next.entries[0].click(), false);
  assert.equal(targets.length, 1);
});

test('Sync history and breadcrumbs never acquire current-file actions', () => {
  const { emit, file } = create_fixture();
  const menu = create_menu();
  for (const source of ['sync-history', 'breadcrumb']) {
    emit('file-menu', menu, file, source);
    emit('link-menu', menu, 'Notes/B.md', 'From.md', source, {});
    emit('link-menu', menu, 'Missing', 'From.md', {}, source);
  }
  assert.deepEqual(menu.keys(), []);
  emit('file-menu', menu, new TFolder(), 'breadcrumb');
  assert.deepEqual(menu.keys(), ['env_open_folder_in_context_builder']);
  const multi = create_menu();
  emit('files-menu', multi, [file, new TFile('C.md')]);
  assert.deepEqual(multi.keys(), [context_key, 'extra_copy']);
});

test('unsupported and excluded files stay hidden, media and short notes retain supported actions', () => {
  const { emit, files, file, excluded, item } = create_fixture();
  const keys = target => {
    const menu = create_menu();
    files.set(target.path, target);
    emit('file-menu', menu, target, 'search');
    return menu.keys();
  };
  assert.deepEqual(keys(new TFile('unknown.bin')), []);
  assert.deepEqual(keys(new TFile('paper.pdf')), [context_key]);
  assert.deepEqual(keys(new TFile('picture.png')), [context_key]);
  item.should_embed = false;
  assert.deepEqual(keys(file), [context_key, connections_key]);
  item.is_media = true;
  assert.deepEqual(keys(file), [context_key]);
  excluded.add(file.path);
  assert.deepEqual(keys(file), []);
});

test('stale clicks cannot seed another file, create a note or change the selected source', async () => {
  for (const change of [
    f => { f.file.path = 'Moved.md'; },
    f => f.files.delete(f.file.path),
    f => f.files.set(f.file.path, new TFile(f.file.path)),
    f => f.index.set(f.file.path, { ...f.item }),
    f => f.excluded.add(f.file.path),
    f => { f.item.deleted = true; },
    f => { f.item.is_gone = true; },
  ]) {
    const f = create_fixture();
    const menu = create_menu();
    f.emit('file-menu', menu, f.file, 'search');
    assert.equal(menu.entries.length, 2);
    change(f);
    for (const entry of menu.entries) assert.equal(await entry.click(), false);
    assert.equal(f.targets.length, 0);
  }
});

test('older hosts retain normal editor and file menus without registering link-menu', () => {
  const { listeners, emit, file } = create_fixture({ modern: false });
  assert.equal(listeners['link-menu'], undefined);
  const menu = create_menu();
  emit('file-menu', menu, file, 'file-explorer-context-menu');
  emit('editor-menu', menu, { getSelection: () => 'selected' });
  assert.deepEqual(menu.keys(), [context_key, lookup_key, connections_key]);
});

test('native actions share a render lookup and recheck each click against the live vault', async () => {
  for (const first of ['file-menu', 'link-menu']) {
    const { emit, file, env, app, item } = create_fixture();
    const menu = create_menu();
    let reads = 0;
    let resolves = 0;
    let checks = 0;
    env.smart_sources.get = () => { reads++; return item; };
    app.metadataCache.getFirstLinkpathDest = () => { resolves++; return file; };
    app.vault.getAbstractFileByPath = () => { checks++; return file; };
    for (const event of [first, 'link-menu', 'file-menu']) {
      if (event === 'file-menu') emit(event, menu, file, 'link-context-menu');
      else emit(event, menu, './B', 'Notes/From.md', {}, 'canvas');
    }
    assert.deepEqual([reads, resolves, checks], [1, 1, 1]);
    assert.deepEqual(menu.keys(), [context_key, connections_key]);
    await menu.entries[0].click();
    assert.deepEqual([reads, checks], [2, 2]);
    await menu.entries[1].click();
    assert.deepEqual([reads, checks], [3, 3]);
    emit('file-menu', menu, file, 'search');
    assert.equal(reads, 3); // Already present, even after the render cache expires.
    assert.deepEqual(menu.keys(), [context_key, connections_key]);
  }
});

test('lookups are isolated by menu, origin and target, including unresolved links', async () => {
  const { app, emit, files, file } = create_fixture();
  const menu = create_menu();
  let resolves = 0;
  const resolve = app.metadataCache.getFirstLinkpathDest;
  app.metadataCache.getFirstLinkpathDest = (...args) => { resolves++; return resolve(...args); };
  emit('link-menu', menu, './B', 'Other/From.md');
  emit('link-menu', menu, './B', 'Other/From.md');
  assert.equal(resolves, 1);
  assert.deepEqual(menu.keys(), [lookup_key]);
  emit('link-menu', menu, './B', 'Notes/From.md');
  assert.equal(resolves, 2);
  assert.deepEqual(menu.keys(), [context_key, lookup_key, connections_key]);
  emit('link-menu', create_menu(), './B', 'Notes/From.md');
  emit('link-menu', menu, 'Missing', 'Notes/From.md');
  assert.equal(resolves, 4);
  files.set('./B', file);
  assert.equal(await menu.entries[0].click(), false);
  assert.equal(resolves, 5);
});

function add_selection_actions(env) {
  const pro = load_module('smart-context-obsidian-early/src/actions/env/copy_file_nav_link_tree.js',
    ['env_copy_file_nav_link_tree', 'menus'], {
      ...selected, context_to_md_tree: () => 'tree', copy_to_clipboard: async () => true,
    });
  delete env.config.actions.extra_copy;
  for (const [key, mod] of Object.entries({
    env_copy_file_nav_link_tree: pro,
    env_copy_selected_notes_to_clipboard: notes,
  })) env.config.actions[key] = { action: mod[key], menus: mod.menus };
}

test('Pro folder actions expand only on click and retain the empty-folder notice', async () => {
  const { env, emit } = create_fixture({ pro: true });
  let scans = 0;
  const notices = [];
  env.events = { emit: key => notices.push(key) };
  env.smart_sources.filter = () => { scans++; return []; };
  for (const source of ['breadcrumb', 'file-explorer-context-menu']) {
    emit('file-menu', create_menu(), new TFolder(), source);
  }
  const menu = create_menu();
  emit('file-menu', menu, new TFolder(), 'breadcrumb');
  assert.equal(scans, 0);
  assert.equal(await menu.entries.find(entry => entry._action_key === 'env_copy_file_nav_link_tree').click(), false);
  assert.equal(scans, 1);
  assert.deepEqual(notices, ['context:file_nav_selection_empty']);
});

test('mixed selections scan once per click and respect file order and nested folder boundaries', async () => {
  const { env, emit, targets } = create_fixture({ pro: true });
  const menu = create_menu();
  const child = Object.assign(new TFolder(), { path: 'Notes/Sub' });
  const middle = new TFile('Selected.md');
  const refs = [child, middle, new TFolder(), child, middle];
  let scans = 0;
  const sources = [];
  env.smart_sources.filter = ({ key_starts_with_any }) => {
    scans++;
    return sources.filter(({ key }) => key_starts_with_any.some(prefix => key.startsWith(prefix)));
  };
  env.smart_contexts.new_context = (_, { add_items }) => {
    targets.push(add_items);
    return { emit_event() {}, record_usage() {} };
  };
  emit('files-menu', menu, refs);
  assert.equal(scans, 0);
  assert.deepEqual(menu.keys(), [context_key, 'env_copy_file_nav_link_tree'].sort());
  sources.push(...['Notes/B.md', 'NotesArchive/Sibling.md', 'Notes/Sub/C.md'].map(key => ({ key })));
  for (const entry of menu.entries) {
    await entry.click();
    assert.deepEqual(targets.at(-1), ['Notes/Sub/C.md', 'Selected.md', 'Notes/B.md']);
    assert.equal(scans, targets.length);
  }
});

test('large selections stop at two indexed notes and probe each unsupported path at most once', () => {
  const { env, emit } = create_fixture({ pro: true });
  const reads = [];
  env.smart_sources.get = key => { reads.push(key); return key.startsWith('skip') ? null : { key }; };
  const files = Array.from({ length: 500 }, (_, i) => new TFile(i + '.md'));
  emit('files-menu', create_menu(), files);
  assert.deepEqual(reads, ['0.md', '1.md']);
  reads.length = 0;
  const skipped = new TFile('skip.bin');
  const menu = create_menu();
  emit('files-menu', menu, [skipped, skipped, new TFile('skip2.bin')]);
  assert.deepEqual(reads, ['skip.bin', 'skip2.bin']);
  assert.deepEqual(menu.keys(), []);
});

test('unindexed Markdown and rejected targets also share one read without leaking between menus', async () => {
  const { env, emit, file, item, targets } = create_fixture();
  let reads = 0;
  let indexed = false;
  env.smart_sources.get = () => { reads++; return indexed ? item : null; };
  const open = () => {
    const menu = create_menu();
    emit('file-menu', menu, file, 'search');
    emit('link-menu', menu, './B', 'Notes/From.md');
    return menu;
  };
  const first = open();
  assert.deepEqual(first.keys(), [context_key]);
  assert.equal(reads, 1);
  await first.entries[0].click();
  assert.equal(reads, 2);
  assert.deepEqual(targets[0], [file.path]);
  indexed = true;
  item.deleted = true;
  assert.deepEqual(open().keys(), []);
  assert.equal(reads, 3);
  item.deleted = false;
  assert.deepEqual(open().keys(), [context_key, connections_key]);
  assert.equal(reads, 4);
});

// Exercise the actual shared load promise and host publication, without filesystem I/O.
function prepare_load(env, register_native_menus) {
  const { SmartEnv: BaseSmartEnv } = load_module('jsbrains/smart-environment/smart_env.js', ['SmartEnv'], { pkg: {} });
  const { SmartEnv } = load_module('obsidian-smart-env/smart_env.js', ['SmartEnv'], {
    pkg: {}, menu_styles: '', register_native_menus, BaseSmartEnv,
  });
  env.state = 'init';
  env.run_load = () => {};
  env.after_load = () => {};
  env.close_registration = SmartEnv.prototype.close_registration;
  env.events = { on() {} };
  env.publish_loaded = SmartEnv.prototype.publish_loaded;
  return SmartEnv;
}

test('only the winning environment subscribes to native menus during publication', async () => {
  const { env, listeners, register_native_menus } = create_fixture({ register: false, pro: true, templates: true });
  const SmartEnv = prepare_load(env, register_native_menus);
  env.unload_embeddings = () => {};
  const load = candidate => SmartEnv.prototype.load.call(candidate);
  const retired = Object.create(env);
  retired.run_load = () => { retired.state = 'superceded'; };
  await load(retired);
  await load(Object.create(env));
  assert.deepEqual(listeners, {});
  const workspace = env.obsidian_app.workspace;
  const subscribe = workspace.on;
  workspace.on = (...args) => {
    assert.equal(env.state, 'loading');
    return subscribe(...args);
  };
  const pending = load(env);
  assert.equal(load(env), pending);
  await pending;
  assert.equal(load(env), pending);
  assert.deepEqual(Object.keys(listeners).sort(), ['editor-menu', 'file-menu', 'files-menu', 'link-menu']);
  for (const handlers of Object.values(listeners)) assert.equal(handlers.length, 1);
  SmartEnv.prototype.unload.call(env);
  for (const handlers of Object.values(listeners)) assert.equal(handlers.length, 0);
});

test('unloading one owner preserves other actions and invalidates open menu callbacks', async () => {
  const { plugins, emit, file, listeners, targets, item } = create_fixture();
  const menu = create_menu();
  emit('file-menu', menu, file, 'search');
  plugins['smart-context'].unload();
  assert.equal(listeners['files-menu'].length, 0);
  assert.equal(listeners['file-menu'].length, 1);
  assert.equal(await menu.entries[0].click(), false);
  assert.equal(await menu.entries[1].click(), true);
  assert.deepEqual(targets, [item]);
  const next = create_menu();
  emit('file-menu', next, file, 'search');
  assert.deepEqual(next.keys(), [connections_key]);
  plugins['smart-connections'].unload();
  assert.equal(listeners['file-menu'].length, 0);
  assert.equal(listeners['link-menu'].length, 1);
  plugins['smart-lookup'].unload();
  for (const handlers of Object.values(listeners)) assert.equal(handlers.length, 0);
  assert.equal(await next.entries[0].click(), false);
});

test('deferred owners cannot contribute actions to another active listener', () => {
  const { emit, listeners, file } = create_fixture({ deferred: 'smart-lookup' });
  assert.equal(listeners['editor-menu'], undefined);
  const menu = create_menu();
  emit('link-menu', menu, 'Missing', file.path);
  assert.deepEqual(menu.keys(), []);
  emit('link-menu', menu, file.path, 'From.md');
  assert.deepEqual(menu.keys(), [context_key, connections_key]);
});

test('new native declarations compose with the scoped runner without another registrar', async () => {
  const { emit, listeners, env, register_native_menus } = create_fixture({ register: false });
  const calls = [];
  const scope = { env, actions: { inspect_property(params) { calls.push(params); } } };
  env.config.actions.inspect_property = {
    action() { assert.fail('bypassed the scoped action'); },
    menus: {
      'example:private': true,
      'obsidian:file-open': true,
      'obsidian:property-menu': {
        params({ native }) { return { names: native.args[0] }; },
        get_scope() { return scope; },
        when({ params }) { return params.names.length > 0; },
      },
    },
  };
  register_native_menus(env);
  assert.equal(listeners['property-menu'].length, 1);
  assert.equal(listeners.private, undefined);
  assert.equal(listeners['file-open'], undefined);
  const menu = create_menu();
  emit('property-menu', menu, [], 'properties');
  assert.deepEqual(menu.keys(), []);
  emit('property-menu', menu, ['status'], 'properties');
  assert.deepEqual(menu.keys(), ['inspect_property']);
  await menu.entries[0].click();
  assert.deepEqual(Object.keys(calls[0]).sort(), ['event_source', 'names']);
  assert.deepEqual(calls[0].names, ['status']);
  assert.equal(calls[0].event_source, 'menu:obsidian:property-menu:inspect_property');
});

test('Templates uses its own plugin, file eligibility, request arguments and failure event', async () => {
  const { env, emit, files, plugins, targets } = create_fixture({ templates: true });
  const key = 'template_open_context';
  function open(file) {
    const menu = create_menu();
    files.set(file.path, file);
    emit('file-menu', menu, file, 'search');
    return menu.entries.find(entry => entry._action_key === key);
  }
  for (const extension of ['md', 'txt']) {
    const file = new TFile('Chosen.' + extension);
    await open(file).click();
    assert.deepEqual(targets.at(-1), {
      source_key: file.path, ignore_selection: true, event_source: 'smart_templates.file_menu',
    });
  }
  assert.equal(open(new TFile('Image.png')), undefined);
  assert.equal(open(new TFolder()), undefined);
  plugins['smart-templates'].open_template_context_modal = async () => { throw new Error('failed'); };
  const errors = [];
  env.events = { emit: (name, details) => errors.push([name, details.details]) };
  assert.equal(await open(new TFile('Bad.md')).click(), false);
  assert.deepEqual(errors, [['templates:open_failed', 'failed']]);
});

test('editor actions capture the selection once and exclude raw editor data', async () => {
  const { emit, targets } = create_fixture();
  const menu = create_menu();
  let reads = 0;
  emit('editor-menu', menu, { getSelection() { reads++; return '  selected text  '; } }, {});
  await menu.entries[0].click();
  assert.equal(reads, 1);
  assert.deepEqual(targets, [{ query: 'selected text', event_source: 'menu:obsidian:editor-menu:lookup_open_view' }]);
});

test('bulk copy does one fresh selection pass on click without repeating eligibility checks', async () => {
  const { env, emit } = create_fixture({ pro: true });
  const files = ['A.md', 'B.md', 'C.md'].map(path => new TFile(path));
  const reads = [];
  env.smart_sources.get = key => { reads.push(key); return { key }; };
  env.smart_contexts.new_context = () => ({ actions: { context_copy_to_clipboard() { return true; } } });
  const menu = create_menu();
  emit('files-menu', menu, files);
  assert.deepEqual(reads, ['A.md', 'B.md']);
  reads.length = 0;
  await menu.entries.find(entry => entry._action_key === 'env_copy_selected_notes_to_clipboard').click();
  assert.deepEqual(reads, ['A.md', 'B.md', 'C.md']);
});

test('source exclusion is evaluated once and only for placements that need the index', async () => {
  const { env, item, file, plugins, emit } = create_fixture({ templates: true });
  let checks = 0;
  env.smart_sources.fs.is_excluded = () => { checks++; return true; };
  Object.defineProperty(item, 'excluded', { get: () => env.smart_sources.fs.is_excluded(item.key) });
  const menu = create_menu();
  emit('file-menu', menu, file, 'search');
  emit('link-menu', menu, file.path, 'From.md');
  assert.deepEqual(menu.keys(), ['template_open_context']);
  assert.equal(checks, 1);
  await menu.entries[0].click();
  assert.equal(checks, 1);
  plugins['smart-context'].unload();
  plugins['smart-connections'].unload();
  env.smart_sources.get = () => assert.fail('file-only and unresolved-link actions need no source index');
  const next = create_menu();
  emit('link-menu', next, file.path, 'From.md');
  emit('file-menu', next, file, 'search');
  assert.deepEqual(next.keys(), ['template_open_context']);
});

test('disabled and replaced owners contribute no placements during startup', () => {
  const { plugins, env, app, listeners, register_native_menus, emit, file } = create_fixture({ register: false });
  plugins['smart-context']._loaded = false;
  app.plugins = { plugins: { 'smart-lookup': {} } };
  register_native_menus(env);
  assert.equal(listeners['files-menu'], undefined);
  assert.equal(listeners['editor-menu'], undefined);
  const menu = create_menu();
  emit('file-menu', menu, file, 'search');
  assert.deepEqual(menu.keys(), [connections_key]);
});

test('updated bundles share one registrar when an older bundle won startup', async () => {
  const { env, listeners, register_native_menus } = create_fixture({ register: false });
  const globals = {
    pkg: {}, menu_styles: '', register_native_menus,
    BaseSmartEnv: class {},
  };
  const load_bundle = () => load_module('obsidian-smart-env/smart_env.js', ['SmartEnv'], { ...globals }).SmartEnv;
  const first = load_bundle();
  const second = load_bundle();
  first.global_ref = second.global_ref = env.global_ref;
  env.other = {};
  env.state = 'loading';
  await first.wait_for({ main: 'other' });
  assert.deepEqual(listeners, {});
  env.state = 'loaded';
  const results = await Promise.all([first.wait_for({ loaded: true }), second.wait_for({ loaded: true })]);
  assert.ok(results.every(result => result === env));
  assert.equal(listeners['file-menu'].length, 1);
  assert.equal(listeners['link-menu'].length, 1);
});

test('a broken placement cannot suppress another plugin on the same menu', () => {
  const { env, emit, file, register_native_menus } = create_fixture({ register: false });
  env.config.actions.broken = {
    menus: { 'obsidian:file-menu': { when() { throw new Error('unavailable'); } } },
  };
  register_native_menus(env);
  const menu = create_menu();
  emit('file-menu', menu, file, 'search');
  assert.deepEqual(menu.keys(), [context_key, connections_key]);
});

test('failed menu registration rolls back subscriptions, rejects both callers and keeps registration closed', async () => {
  const { env, listeners, register_native_menus } = create_fixture({ register: false });
  const SmartEnv = prepare_load(env, register_native_menus);
  const workspace = env.obsidian_app.workspace;
  const subscribe = workspace.on;
  const failure = new Error('second event failed');
  let count = 0;
  workspace.on = (...args) => {
    if (++count === 2) throw failure;
    return subscribe(...args);
  };
  SmartEnv.global_ref = env.global_ref;
  const demand = SmartEnv.prototype.load.call(env);
  const wait = SmartEnv.wait_for();
  for (const result of await Promise.allSettled([demand, wait])) assert.equal(result.reason, failure);
  assert.equal(env.state, 'load_error');
  assert.equal(Object.getOwnPropertyDescriptor(env.global_ref, 'smart_env').configurable, false);
  assert.equal(env._native_menus_teardown, undefined);
  assert.equal(count, 2);
  assert.ok(Object.values(listeners).every(handlers => !handlers.length));
});

test('all pre-layout contributors share one menu registration at readiness', async () => {
  const f = create_fixture({ register: false });
  const { app, env, listeners, register_native_menus, plugins } = f;
  app.plugins = { enabledPlugins: new Set() };
  let layout;
  app.workspace.onLayoutReady = callback => { layout = callback; };
  const { SmartEnv: BaseSmartEnv } = load_module('jsbrains/smart-environment/smart_env.js',
    ['SmartEnv'], { pkg: {} });
  const { SmartEnv: Host } = load_module('obsidian-smart-env/smart_env.js', ['SmartEnv'], {
    BaseSmartEnv, register_native_menus, pkg: { version: '3.1.6' }, app, default_config: {},
    menu_styles: '', clearTimeout, add_smart_chat_icon() {}, add_smart_connections_icon() {},
    add_smart_lookup_icon() {}, add_smart_icons() {}, compare_versions: () => 0,
    normalize_version_value: () => ({ parts: [3] }), is_supported_smart_env_version: () => true,
    camel_case_to_snake_case: key => key.toLowerCase(), is_supported_plugin: () => true,
    merge_env_config: config => config,
    build_plugin_config(records) {
      return { actions: Object.assign({}, ...Object.values(records).map(({ opts }) => opts.actions)) };
    },
  });
  Host.global_ref = {};
  class Pro extends Host { static is_pro = true; is_pro = true; }
  const connections = Object.assign(new class Connections {}, plugins['smart-connections']);
  const lookup = Object.assign(new class Lookup {}, plugins['smart-lookup']);
  Host.prototype.on_layout_ready = () => {};
  const first = Host.create(connections, env.smart_env_configs['smart-connections'].opts);
  Host.create(lookup, env.smart_env_configs['smart-lookup'].opts);
  const later = Object.assign(new class Context {}, plugins['smart-context']);
  const pending = Pro.create(later, env.smart_env_configs['smart-context'].opts);
  assert.deepEqual(listeners, {});
  const winner = await pending;
  layout();
  assert.equal((await first).state, 'superceded');
  assert.equal(winner.state, 'init');
  assert.equal(winner._load_promise, null);
  assert.equal(connections.env, winner);
  assert.deepEqual(listeners, {});
  Object.defineProperty(winner, 'events', { value: { on() {} } });
  winner.run_load = async () => {};
  winner.after_load = async () => {};
  await winner.load();
  assert.deepEqual(Object.keys(listeners).sort(), ['editor-menu', 'file-menu', 'files-menu', 'link-menu']);
  for (const handlers of Object.values(listeners)) assert.equal(handlers.length, 1);
});

