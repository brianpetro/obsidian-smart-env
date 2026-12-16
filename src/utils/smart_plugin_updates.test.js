import test from 'ava';
import { with_smart_plugin_change } from './smart_plugins.js';
import * as smart_plugin_updates from './smart_plugin_updates.js';

const {
  build_update_available_message,
  check_for_smart_plugin_updates,
  collect_installed_smart_plugin_updates,
  commit_staged_plugin_updates,
} = smart_plugin_updates;

test('Core update module does not expose former Pro updater compatibility APIs', (t) => {
  t.false(Object.hasOwn(smart_plugin_updates, 'get_matching_installed_pro_server_item'));
  t.false(Object.hasOwn(smart_plugin_updates, 'should_auto_update_installed_plugin'));
  t.false(Object.hasOwn(smart_plugin_updates, 'update_installed_smart_plugins'));
  t.false(Object.hasOwn(smart_plugin_updates, 'update_all_installed_entitled_pro_plugins'));
});

test('collect_installed_smart_plugin_updates respects installed track and Pro entitlement', (t) => {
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

  t.deepEqual(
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

test('pending installed version prevents the same update from being offered again', (t) => {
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

  t.deepEqual(updates, []);
});

test('read-only update check emits one deduplicated Store-opening notification', async (t) => {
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

  t.is(first_updates.length, 1);
  t.is(second_updates.length, 1);
  const notice_events = emitted_events.filter(({ event_key }) => {
    return event_key === 'smart_plugins:updates_available';
  });
  t.is(notice_events.length, 1);
  t.is(notice_events[0].event.btn_text, 'Open Plugin Store');
  t.is(notice_events[0].event.btn_event_key, 'smart_plugins:browse');
  t.true(notice_events[0].event.message.includes('may cause compatibility issues'));
});

test('check_for_smart_plugin_updates fails closed for an invalid authenticated update request', async (t) => {
  const emitted_events = [];
  const env = create_env({ emitted_events });

  const error = await t.throwsAsync(() => {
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
  });

  t.is(error.code, 'smart_plugins_unauthorized');
  t.true(emitted_events.some(({ event_key }) => {
    return event_key === 'pro_plugins:oauth_token_rejected';
  }));
});

test('a strict check cannot treat a server outage as a verified empty set', async (t) => {
  const env = create_env();
  const previous = [{ plugin_id: 'smart-context', item_type: 'pro' }];
  env.smart_plugin_updates = previous;
  const error = await t.throwsAsync(check_for_smart_plugin_updates(env, {
    require_server_catalog: true,
    fetch_server_plugin_list_fn: () => ({ status: 503 }),
  }));
  t.is(error.code, 'smart_plugins_catalog_unavailable');
  t.is(env.smart_plugin_updates, previous);
});

test('the shared writer publishes each managed manifest after both payloads', async (t) => {
  const { params, operations } = create_commit();
  const verify = await commit_staged_plugin_updates(params);
  await verify();
  t.deepEqual(operations, [
    'write:.obsidian/plugins/smart-lookup/main.js',
    'write:.obsidian/plugins/smart-lookup/styles.css',
    'write:.obsidian/plugins/smart-lookup/manifest.json',
    'write:.obsidian/plugins/smart-context/main.js',
    'write:.obsidian/plugins/smart-context/styles.css',
    'write:.obsidian/plugins/smart-context/manifest.json',
  ]);
  for (const { update } of params.staged_updates) {
    const path = '.obsidian/plugins/' + update.plugin_id + '/manifest.json';
    t.is(JSON.parse(params.adapter.files.get(path)).version, update.version);
  }
});

for (const fault of ['mismatched manifest', 'missing script', 'duplicate file']) {
  test('preflight rejects a second target with a ' + fault + ' before the first write', async (t) => {
    const { params, operations, initial_files } = create_commit();
    const { files } = params.staged_updates[1];
    if (fault === 'mismatched manifest') {
      files[0].data = new TextEncoder().encode(JSON.stringify({ id: 'wrong-plugin', version: '3.1.0' }));
    } else if (fault === 'missing script') {
      files.splice(1, 1);
    } else {
      files.push(files[1]);
    }
    const error = await t.throwsAsync(commit_staged_plugin_updates(params));
    t.false(error.write_started);
    t.deepEqual(operations, []);
    t.deepEqual(Object.fromEntries(params.adapter.files), initial_files);
  });
}

test('a stale installed index cannot recreate either missing required file', async (t) => {
  for (const name of ['main.js', 'manifest.json']) {
    const { params, operations } = create_commit();
    params.adapter.files.delete('.obsidian/plugins/smart-context/' + name);
    const before = new Map(params.adapter.files);
    const error = await t.throwsAsync(commit_staged_plugin_updates(params));
    t.false(error.write_started);
    t.deepEqual(operations, []);
    t.deepEqual(params.adapter.files, before);
  }
});

test('a changed installed version on the last target aborts before publishing any release', async (t) => {
  const { params, operations } = create_commit();
  const path = '.obsidian/plugins/smart-context/manifest.json';
  const current = JSON.parse(params.adapter.files.get(path));
  current.version = '3.0.1';
  params.adapter.files.set(path, JSON.stringify(current));
  const error = await t.throwsAsync(commit_staged_plugin_updates(params));
  t.false(error.write_started);
  t.deepEqual(operations, []);
  t.deepEqual(JSON.parse(params.adapter.files.get(path)), current);
});

test('the selection guard can stop publication and restore an earlier target', async (t) => {
  const { params, operations, initial_files } = create_commit();
  const error = await t.throwsAsync(commit_staged_plugin_updates({
    ...params,
    assert_current() {
      if (operations.includes('write:.obsidian/plugins/smart-lookup/manifest.json')) {
        throw new Error('Selection changed');
      }
    },
  }));
  t.is(error.message, 'Selection changed');
  t.is(error.plugin_id, 'smart-context');
  t.true(error.rollback_succeeded);
  t.false(operations.some(operation => operation.includes('smart-context')));
  t.deepEqual(Object.fromEntries(params.adapter.files), initial_files);
});

test('a write failure restores earlier files and removes only newly written files', async (t) => {
  const { params } = create_commit(({ file_path }) => file_path === '.obsidian/plugins/smart-context/styles.css');
  params.adapter.files.delete('.obsidian/plugins/smart-lookup/styles.css');
  params.adapter.files.set('.obsidian/plugins/smart-lookup/data.json', 'settings');
  const before = new Map(params.adapter.files);
  const error = await t.throwsAsync(commit_staged_plugin_updates(params));
  t.true(error.write_started);
  t.is(error.plugin_id, 'smart-context');
  t.is(error.file_name, 'styles.css');
  t.true(error.rollback_succeeded);
  t.deepEqual(params.adapter.files, before);
});

test('a sync edit during manifest publication survives rollback and prevents success', async (t) => {
  const script = '.obsidian/plugins/smart-lookup/main.js';
  const { params, initial_files } = create_commit(({ file_path, text, files }) => {
    if (file_path === '.obsidian/plugins/smart-context/manifest.json' && text !== initial_files[file_path]) {
      files.set(script, 'external script');
    }
  });
  const error = await t.throwsAsync(commit_staged_plugin_updates(params));
  t.true(error.write_started);
  t.false(error.rollback_succeeded);
  t.deepEqual(Object.fromEntries(params.adapter.files), { ...initial_files, [script]: 'external script' });
});

test('rollback failure locks later mutations and reports recovery required', async (t) => {
  const { params, initial_files } = create_commit(({ file_path, text }) => {
    if (file_path.endsWith('/styles.css')) return true;
    return file_path.endsWith('/main.js') && text === initial_files[file_path];
  });
  const env = create_env();
  const error = await t.throwsAsync(with_smart_plugin_change(env, () => commit_staged_plugin_updates(params)));
  t.false(error.rollback_succeeded);
  t.true(env.smart_plugins_recovery_required);
  const blocked = await t.throwsAsync(with_smart_plugin_change(env, () => t.fail('unverified change')));
  t.regex(blocked.message, /Reload Obsidian/);
});

test('post-discovery verification detects a changed file without overwriting it', async (t) => {
  const { params } = create_commit();
  const verify = await commit_staged_plugin_updates(params);
  const path = '.obsidian/plugins/smart-lookup/main.js';
  params.adapter.files.set(path, 'new script from sync');
  const error = await t.throwsAsync(verify());
  t.is(error.plugin_id, 'smart-lookup');
  t.is(error.file_name, 'main.js');
  t.is(params.adapter.files.get(path), 'new script from sync');
});

test('build_update_available_message warns about compatibility risk', (t) => {
  const message = build_update_available_message([
    { name: 'Connections Pro' },
    { name: 'Context Pro' },
  ]);

  t.true(message.includes('2 Smart Plugins have updates available'));
  t.true(message.includes('may cause compatibility issues'));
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
