import test from 'node:test';
import assert from 'node:assert/strict';
import { TFile } from 'obsidian';
import { SmartFs } from 'smart-file-system';
import { MarkdownSourceContentAdapter } from 'smart-sources/adapters/markdown_source.js';
import { SmartEnv } from '../../smart_env.js';
import { ObsidianFsAdapter } from '../adapters/smart-fs/obsidian.js';
import { SmartBlocks } from './smart_blocks.js';
import smart_sources, { SmartSources } from './smart_sources.js';

test('source discovery is deferred and both inventories reflect the final sync', async () => {
  let files = [new TFile('Removed.md')];
  let syncing = true;
  const vault = {
    adapter: { async exists() { return false; } },
    getAllLoadedFiles() {
      assert.equal(syncing, false, 'Vault scanned before sync finished');
      return files;
    },
    getFileByPath: () => null,
    on() {},
  };
  class Host extends SmartEnv {
    static global_ref = {};
    init_smart_secrets() {}
    load_settings() { return {}; }
  }
  const env = Host.global_env = new Host();
  const plugin = { app: { vault, workspace: { on() {} } }, register_actions_onload: true, registerEvent() {} };
  Host.add_main(plugin, {
    version: Host.version,
    modules: { smart_fs: { class: SmartFs, adapter: ObsidianFsAdapter } },
    collections: {
      smart_sources: {
        ...smart_sources,
        source_adapters: { md: MarkdownSourceContentAdapter },
        data_adapter: class { async process_load_queue() {} },
        prevent_import_on_load: true,
      },
    },
  });
  // The filtered source filesystem and the shared vault inventory have separate reads.
  const scan = env.fs.load_files.bind(env.fs);
  let scans = 0;
  env.fs.load_files = () => { scans++; return scan(); };
  await env.init();
  assert.equal(scans, 0);
  assert.equal(env.state, 'init');
  assert.deepEqual(env.smart_sources.keys, []);
  env.wait_for_obsidian_sync = async () => {
    files = [new TFile('Index.md')];
    syncing = false;
  };
  await env.load();
  assert.deepEqual(env.fs.file_paths, ['Index.md']);
  assert.deepEqual(env.smart_sources.keys, ['Index.md']);
  await env.smart_sources.init_fs();
  assert.equal(scans, 1);
});

test('deleted source tombstones enter the adapter write chain immediately', async () => {
  let append_started = false;
  let finish_append;
  const append_finished = new Promise((resolve) => {
    finish_append = resolve;
  });
  const collection = {
    collection_key: 'smart_sources',
    data_adapter: {
      append_sources(sources) {
        append_started = true;
        assert.equal(sources.length, 1);
        assert.equal(sources[0].deleted, true);
        assert.equal(sources[0].key, 'Notes/Deleted.md');
        return append_finished;
      },
    },
    get() {
      return null;
    },
  };

  SmartSources.prototype.queue_deleted_source_tombstone.call(collection, 'Notes/Deleted.md');

  assert.equal(append_started, true);
  finish_append();
  await collection._deleted_source_tombstone_promise;
});

for (const Collection of [SmartSources, SmartBlocks]) {
  test(`${Collection.name}.embed_queue excludes deselected blocks with stale queue flags`, () => {
    const parent = { key: 'Notes/Test.md#Parent', _queue_embed: true, should_embed: false };
    const child = { key: 'Notes/Test.md#Parent#{1}', _queue_embed: false, should_embed: true };
    const source = { key: 'Notes/Test.md', should_embed: false, blocks: [parent, child] };
    const vector_checks = [];
    const block_collection = {
      settings: { embed_blocks: true },
      items: { [parent.key]: parent, [child.key]: child },
      embeddings: {
        get_active_file_info() { return {}; },
        has_current_vector_ref(block) {
          vector_checks.push(block.key);
          return false;
        },
      },
    };
    const collection = Collection === SmartBlocks
      ? block_collection
      : {
        items: { [source.key]: source },
        embeddings: { get_active_file_info: () => ({}), has_current_vector_ref: () => false },
        block_collection,
      };
    const queue = Reflect.get(Collection.prototype, 'embed_queue', collection);

    assert.deepEqual(queue.map(item => item.key), [child.key]);
    assert.equal(parent._queue_embed, false);
    assert.deepEqual(vector_checks, [child.key]);
  });
}

test('reindex_embeddings persists cleared refs before deleting files and re-imports every persistent source', async () => {
  const calls = [];
  const source_a = {
    key: 'Notes/A.md',
    deleted: false,
    source_adapter: {},
  };
  const source_b = {
    key: 'Notes/B.md',
    deleted: false,
    source_adapter: {},
  };
  const media_source = {
    key: 'Media/Image.png',
    deleted: false,
    source_adapter: { should_persist: false },
  };
  const collection = {
    items: {
      [source_a.key]: source_a,
      [source_b.key]: source_b,
      [media_source.key]: media_source,
    },
    env: {
      _embedding_model_change_promise: Promise.resolve().then(() => {
        calls.push('model_change:complete');
      }),
      smart_vec_index_runtime: {
        unload() {
          calls.push('vec_index:unload');
        },
        async refresh_vec_index_state() {
          calls.push('vec_index:refresh');
        },
        register_vec_index_sync_events() {
          calls.push('vec_index:register');
        },
      },
    },
    entities_vector_adapter: {
      is_embed_queue_paused() { return false; },
    },
    embeddings: {
      clear_active_embedding_refs() {
        calls.push('source_refs:clear');
        return { cleared_refs: 2 };
      },
      async remove_active_vector_file() {
        calls.push('source_file:remove');
        return { removed: true };
      },
    },
    block_collection: {
      embeddings: {
        clear_active_embedding_refs() {
          calls.push('block_refs:clear');
          return { cleared_refs: 4 };
        },
        async remove_active_vector_file() {
          calls.push('block_file:remove');
          return { removed: true };
        },
      },
      async process_save_queue() {
        calls.push('block_refs:save');
      },
    },
    get_import_progress_state() { return null; },
    async process_save_queue() {
      calls.push('source_refs:save');
    },
    queue_source_re_import(source, event_meta) {
      calls.push(`source:queue:${source.key}:${event_meta.event_source}`);
    },
    async run_re_import() {
      calls.push('sources:reimport');
    },
  };

  const result = await SmartSources.prototype.reindex_embeddings.call(collection);

  assert.deepEqual(calls, [
    'model_change:complete',
    'vec_index:unload',
    'source_refs:clear',
    'block_refs:clear',
    'block_refs:save',
    'source_refs:save',
    'source_file:remove',
    'block_file:remove',
    'source:queue:Notes/A.md:reindex_embeddings',
    'source:queue:Notes/B.md:reindex_embeddings',
    'sources:reimport',
    'vec_index:refresh',
  ]);
  assert.deepEqual(result, {
    sources_queued: 2,
    source_refs_cleared: 2,
    block_refs_cleared: 4,
    source_file_removed: true,
    block_file_removed: true,
  });
  assert.equal(collection._reindex_embeddings_promise, null);
});

test('reindex_embeddings refuses to reset files during active embedding', async () => {
  let refs_cleared = false;
  const collection = {
    env: {},
    embeddings: {
      clear_active_embedding_refs() {
        refs_cleared = true;
      },
    },
    entities_vector_adapter: {
      _process_embed_queue_promise: Promise.resolve(),
    },
    get_import_progress_state() { return null; },
  };

  await assert.rejects(
    () => SmartSources.prototype.reindex_embeddings.call(collection),
    {
      message: 'Cannot re-index embeddings while source import or embedding is active or paused.',
    },
  );

  assert.equal(refs_cleared, false);
  assert.equal(collection._reindex_embeddings_promise, null);
});

