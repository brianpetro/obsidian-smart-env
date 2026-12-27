import test from 'node:test';
import assert from 'node:assert/strict';
import { with_smart_plugin_change } from './smart_plugins.js';
import * as smart_plugin_updates from './smart_plugin_updates.js';

const {
  build_update_available_message,
  check_for_smart_plugin_updates,
  collect_installed_smart_plugin_updates,
  commit_staged_plugin_updates,
} = smart_plugin_updates;

test('Core update module does not expose former Pro updater compatibility APIs', () => {
  assert.equal(Object.hasOwn(smart_plugin_updates, 'get_matching_installed_pro_server_item'), false);
  assert.equal(Object.hasOwn(smart_plugin_updates, 'should_auto_update_installed_plugin'), false);
  assert.equal(Object.hasOwn(smart_plugin_updates, 'update_installed_smart_plugins'), false);
  assert.equal(Object.hasOwn(smart_plugin_updates, 'update_all_installed_entitled_pro_plugins'), false);
});

test('collect_installed_smart_plugin_updates respects installed track and Pro entitlement', () => {
  const updates = collect_installed_smart_plugin_updates({
    installed_manifests: {
      'smart-connections': {
        id: 'smart-connections',
        name: 'Connections Pro',
        version: '2.0.0',
      },
      'smart-context': {
        id: 'smart-context',
        name: 'Smart Context',
        version: '1.0.0',
      },
      'smart-chat': {
        id: 'smart-chat',
        name: 'Chat Pro',
        version: '1.0.0',
      },
      'smart-file-nav': {
        id: 'smart-file-nav',
        name: 'File Nav',
        version: '1.0.0',
      },
      'paired-experimental': {
        id: 'paired-experimental',
        name: 'Paired Experimental',
        version: '1.0.0',
      },
    },
    catalog: [
      {
        item_type: 'core',
        plugin_id: 'smart-connections',
        item_name: 'Smart Connections',
        item_repo: 'example/connections-core',
        version: '4.0.0',
      },
      {
        item_type: 'pro',
        plugin_id: 'smart-connections',
        item_name: 'Connections Pro',
        repo: 'example/connections-pro',
        version: '2.1.0',
        entitled: true,
      },
      {
        item_type: 'core',
        plugin_id: 'smart-context',
        item_name: 'Smart Context',
        item_repo: 'example/context-core',
        version: '1.2.0',
      },
      {
        item_type: 'pro',
        plugin_id: 'smart-context',
        item_name: 'Context Pro',
        repo: 'example/context-pro',
        version: '3.0.0',
        entitled: true,
      },
      {
        item_type: 'pro',
        plugin_id: 'smart-chat',
        item_name: 'Chat Pro',
        repo: 'example/chat-pro',
        version: '1.1.0',
        entitled: false,
      },
      {
        item_type: 'pro',
        plugin_id: 'smart-file-nav',
        item_name: 'File Nav',
        repo: 'example/file-nav',
        version: '1.1.0',
        entitled: true,
      },
      {
        item_type: 'pro',
        plugin_id: 'paired-experimental',
        item_name: 'Paired Experimental Pro',
        repo: 'example/paired-experimental-pro',
        core_repo: 'example/paired-experimental-core',
        version: '2.0.0',
        entitled: true,
      },
    ],
  });

  assert.deepEqual(
    updates.map((update) => ({
      plugin_id: update.plugin_id,
      item_type: update.item_type,
      version: update.version,
    })),
    [
      {
        plugin_id: 'smart-connections',
        item_type: 'pro',
        version: '2.1.0',
      },
      {
        plugin_id: 'smart-file-nav',
        item_type: 'pro',
        version: '1.1.0',
      },
      {
        plugin_id: 'smart-context',
        item_type: 'core',
        version: '1.2.0',
      },
    ],
  );
});

test('pending installed version prevents the same update from being offered again', () => {
  const updates = collect_installed_smart_plugin_updates({
    installed_manifests: {
      'smart-connections': {
        id: 'smart-connections',
        name: 'Connections Pro',
        version: '2.0.0',
      },
    },
    pending_plugin_installs: {
      'smart-connections': {
        item_type: 'pro',
        version: '2.1.0',
      },
    },
    catalog: [
      {
        item_type: 'pro',
        plugin_id: 'smart-connections',
        name: 'Connections Pro',
        repo: 'example/connections-pro',
        version: '2.1.0',
        entitled: true,
      },
    ],
  });

  assert.deepEqual(updates, []);
});

test('read-only update check emits one deduplicated Store-opening notification', async () => {
  const emitted_events = [];
  const env = create_env({ emitted_events });
  env.obsidian_app.plugins.manifests = {
    'smart-connections': {
      id: 'smart-connections',
      name: 'Smart Connections',
      version: '1.0.0',
    },
  };

  const params = {
    token: '',
    async fetch_server_plugin_list_fn() {
      return { list: [], status: 200 };
    },
    async hydrate_core_plugin_versions_fn(catalog) {
      const core_plugin = catalog.find((plugin) => {
        return plugin.plugin_id === 'smart-connections'
          && plugin.item_type === 'core'
        ;
      });
      core_plugin.version = '1.1.0';
      return catalog;
    },
  };

  const first_updates = await check_for_smart_plugin_updates(env, params);
  const second_updates = await check_for_smart_plugin_updates(env, params);

  assert.equal(first_updates.length, 1);
  assert.equal(second_updates.length, 1);
  const notice_events = emitted_events.filter(({ event_key }) => {
    return event_key === 'smart_plugins:updates_available';
  });
  assert.equal(notice_events.length, 1);
  assert.equal(notice_events[0].event.btn_text, 'Open Plugin Store');
  assert.equal(notice_events[0].event.btn_event_key, 'smart_plugins:browse');
  assert.equal(notice_events[0].event.message.includes('may cause compatibility issues'), true);
});

test('check_for_smart_plugin_updates fails closed for an invalid authenticated update request', async () => {
  const emitted_events = [];
  const env = create_env({ emitted_events });

  await assert.rejects(() => {
    return check_for_smart_plugin_updates(env, {
      token: 'expired-token',
      notify: false,
      require_authenticated: true,
      require_server_catalog: true,
      async fetch_server_plugin_list_fn() {
        return {
          list: [],
          status: 401,
          message: 'Unauthorized',
        };
      },
    });
  }, { code: 'smart_plugins_unauthorized' });
  assert.equal(emitted_events.some(({ event_key }) => {
    return event_key === 'pro_plugins:oauth_token_rejected';
  }), true);
});

test('a strict check cannot treat a server outage as a verified empty set', async () => {
  const env = create_env();
  const previous = [{ plugin_id: 'smart-context', item_type: 'pro' }];
  env.smart_plugin_updates = previous;
  await assert.rejects(check_for_smart_plugin_updates(env, {
    require_server_catalog: true,
    fetch_server_plugin_list_fn: () => ({ status: 503 }),
  }), { code: 'smart_plugins_catalog_unavailable' });
  assert.equal(env.smart_plugin_updates, previous);
});

test('the shared writer publishes each managed manifest after both payloads', async () => {
  const { params, operations } = create_commit();
  const verify = await commit_staged_plugin_updates(params);
  await verify();
  assert.deepEqual(operations, [
    'write:.obsidian/plugins/smart-lookup/main.js',
    'write:.obsidian/plugins/smart-lookup/styles.css',
    'write:.obsidian/plugins/smart-lookup/manifest.json',
    'write:.obsidian/plugins/smart-context/main.js',
    'write:.obsidian/plugins/smart-context/styles.css',
    'write:.obsidian/plugins/smart-context/manifest.json',
  ]);
  for (const { update } of params.staged_updates) {
    const path = '.obsidian/plugins/' + update.plugin_id + '/manifest.json';
    assert.equal(JSON.parse(params.adapter.files.get(path)).version, update.version);
  }
});

for (const fault of ['mismatched manifest', 'missing script', 'duplicate file']) {
  test('preflight rejects a second target with a ' + fault + ' before the first write', async () => {
    const { params, operations, initial_files } = create_commit();
    const { files } = params.staged_updates[1];
    if (fault === 'mismatched manifest') {
      files[0].data = new TextEncoder().encode(JSON.stringify({ id: 'wrong-plugin', version: '3.1.0' }));
    } else if (fault === 'missing script') {
      files.splice(1, 1);
    } else {
      files.push(files[1]);
    }
    await assert.rejects(commit_staged_plugin_updates(params), { write_started: false });
    assert.deepEqual(operations, []);
    assert.deepEqual(Object.fromEntries(params.adapter.files), initial_files);
  });
}

test('a stale installed index cannot recreate either missing required file', async () => {
  for (const name of ['main.js', 'manifest.json']) {
    const { params, operations } = create_commit();
    params.adapter.files.delete('.obsidian/plugins/smart-context/' + name);
    const before = new Map(params.adapter.files);
    await assert.rejects(commit_staged_plugin_updates(params), { write_started: false });
    assert.deepEqual(operations, []);
    assert.deepEqual(params.adapter.files, before);
  }
});

test('a changed installed version on the last target aborts before publishing any release', async () => {
  const { params, operations } = create_commit();
  const path = '.obsidian/plugins/smart-context/manifest.json';
  const current = JSON.parse(params.adapter.files.get(path));
  current.version = '3.0.1';
  params.adapter.files.set(path, JSON.stringify(current));
  await assert.rejects(commit_staged_plugin_updates(params), { write_started: false });
  assert.deepEqual(operations, []);
  assert.deepEqual(JSON.parse(params.adapter.files.get(path)), current);
});

test('the selection guard can stop publication and restore an earlier target', async () => {
  const { params, operations, initial_files } = create_commit();
  await assert.rejects(commit_staged_plugin_updates({
    ...params,
    assert_current() {
      if (operations.includes('write:.obsidian/plugins/smart-lookup/manifest.json')) {
        throw new Error('Selection changed');
      }
    },
  }), {
    message: 'Selection changed',
    plugin_id: 'smart-context',
    rollback_succeeded: true,
  });
  assert.equal(operations.some(operation => operation.includes('smart-context')), false);
  assert.deepEqual(Object.fromEntries(params.adapter.files), initial_files);
});

test('a write failure restores earlier files and removes only newly written files', async () => {
  const { params } = create_commit(({ file_path }) => file_path === '.obsidian/plugins/smart-context/styles.css');
  params.adapter.files.delete('.obsidian/plugins/smart-lookup/styles.css');
  params.adapter.files.set('.obsidian/plugins/smart-lookup/data.json', 'settings');
  const before = new Map(params.adapter.files);
  await assert.rejects(commit_staged_plugin_updates(params), {
    write_started: true,
    plugin_id: 'smart-context',
    file_name: 'styles.css',
    rollback_succeeded: true,
  });
  assert.deepEqual(params.adapter.files, before);
});

test('a sync edit during manifest publication survives rollback and prevents success', async () => {
  const script = '.obsidian/plugins/smart-lookup/main.js';
  const { params, initial_files } = create_commit(({ file_path, text, files }) => {
    if (file_path === '.obsidian/plugins/smart-context/manifest.json' && text !== initial_files[file_path]) {
      files.set(script, 'external script');
    }
  });
  await assert.rejects(commit_staged_plugin_updates(params), { write_started: true, rollback_succeeded: false });
  assert.deepEqual(Object.fromEntries(params.adapter.files), { ...initial_files, [script]: 'external script' });
});

test('rollback failure locks later mutations and reports recovery required', async t => {
  const { params, initial_files } = create_commit(({ file_path, text }) => {
    if (file_path.endsWith('/styles.css')) return true;
    return file_path.endsWith('/main.js') && text === initial_files[file_path];
  });
  const env = create_env();
  await assert.rejects(with_smart_plugin_change(env, () => commit_staged_plugin_updates(params)), { rollback_succeeded: false });
  assert.equal(env.smart_plugins_recovery_required, true);
  const change = t.mock.fn();
  await assert.rejects(with_smart_plugin_change(env, change), { message: /Reload Obsidian/ });
  assert.equal(change.mock.callCount(), 0);
});

test('post-discovery verification detects a changed file without overwriting it', async () => {
  const { params } = create_commit();
  const verify = await commit_staged_plugin_updates(params);
  const path = '.obsidian/plugins/smart-lookup/main.js';
  params.adapter.files.set(path, 'new script from sync');
  await assert.rejects(verify(), { plugin_id: 'smart-lookup', file_name: 'main.js' });
  assert.equal(params.adapter.files.get(path), 'new script from sync');
});

test('build_update_available_message warns about compatibility risk', () => {
  const message = build_update_available_message([
    { name: 'Connections Pro' },
    { name: 'Context Pro' },
  ]);

  assert.equal(message.includes('2 Smart Plugins have updates available'), true);
  assert.equal(message.includes('may cause compatibility issues'), true);
});

function create_env({ emitted_events = [] } = {}) {
  return {
    events: {
      emit(event_key, event = {}) {
        emitted_events.push({ event_key, event });
      },
    },
    obsidian_app: {
      plugins: {
        enabledPlugins: new Set(),
        manifests: {
          'smart-context': { id: 'smart-context', name: 'Context Pro', version: '3.0.0' },
        },
      },
    },
  };
}

function create_commit(fail_write) {
  const updates = [
    {
      plugin_id: 'smart-lookup', name: 'Smart Lookup', item_type: 'core',
      installed_type: 'core', installed_version: '1.0.0', version: '1.1.0',
    },
    {
      plugin_id: 'smart-context', name: 'Context Pro', item_type: 'pro',
      installed_type: 'pro', installed_version: '3.0.0', version: '3.1.0', has_core_track: true,
    },
  ];
  const operations = [];
  const initial_files = create_initial_plugin_files(updates);
  const adapter = create_fake_adapter(initial_files, { operations, fail_write });
  const staged_updates = updates.map(update => {
    const manifest = { id: update.plugin_id, name: update.name, version: update.version };
    const encoder = new TextEncoder();
    return {
      update,
      files: [
        { fileName: 'manifest.json', data: encoder.encode(JSON.stringify(manifest)) },
        { fileName: 'main.js', data: encoder.encode('new ' + update.plugin_id) },
        { fileName: 'styles.css', data: encoder.encode('') },
      ],
    };
  });
  return { params: { adapter, config_dir: '.obsidian', staged_updates }, operations, initial_files };
}

function create_initial_plugin_files(updates = []) {
  return Object.fromEntries(updates.flatMap((update) => {
    const base_folder = `.obsidian/plugins/${update.plugin_id}`;
    return [
      [`${base_folder}/main.js`, `old main ${update.plugin_id}`],
      [`${base_folder}/styles.css`, `old styles ${update.plugin_id}`],
      [`${base_folder}/manifest.json`, JSON.stringify({
        id: update.plugin_id,
        name: update.name,
        version: update.installed_version,
      })],
    ];
  }));
}

function create_fake_adapter(initial_files = {}, params = {}) {
  const files = new Map(Object.entries(initial_files));
  const folders = new Set();
  const operations = params.operations || [];

  for (const file_path of files.keys()) {
    folders.add(file_path.split('/').slice(0, -1).join('/'));
  }

  return {
    files,
    async exists(file_path) {
      return files.has(file_path) || folders.has(file_path);
    },
    async mkdir(folder_path) {
      folders.add(folder_path);
      operations.push(`mkdir:${folder_path}`);
    },
    async read(file_path) {
      if (!files.has(file_path)) throw new Error(`Missing file: ${file_path}`);
      return files.get(file_path);
    },
    async stat() {
      return { ctime: 1, mtime: 1 };
    },
    async write(file_path, text) {
      operations.push(`write:${file_path}`);
      if (params.fail_write?.({ file_path, text, files })) {
        throw new Error(`Write failed: ${file_path}`);
      }
      files.set(file_path, text);
      folders.add(file_path.split('/').slice(0, -1).join('/'));
    },
    async remove(file_path) {
      operations.push(`remove:${file_path}`);
      files.delete(file_path);
    },
  };
}
