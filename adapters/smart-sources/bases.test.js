import test from 'node:test';
import assert from 'node:assert/strict';
import { BasesSourceContentAdapter } from './bases.js';

const create_adapter = (params = {}) => {
  const item = {
    data: {
      outlinks: [{ target: 'Cached result' }],
    },
    env: { settings: { smart_sources: {} } },
    collection: { fs: {} },
    file: { stat: { mtime: 10, size: 20 } },
    vec: params.vec ?? null,
    _queue_embed: params.queue_embed ?? false,
    queue_save() { this.save_queued = true; },
  };

  return {
    adapter: new BasesSourceContentAdapter(item),
    item,
  };
};

test('stable Base adapter disables raw source embeddings', () => {
  const { adapter } = create_adapter();

  assert.equal(adapter.should_embed, false);
});

test('stable Base init clears existing raw source embeddings', async () => {
  const source = {
    file_type: 'base',
    vec: [1, 2, 3],
    _queue_embed: true,
  };
  const collection = {
    fs_items_initialized: Date.now(),
    items: { [source.file_type]: source },
  };

  await BasesSourceContentAdapter.init_items(collection);

  assert.equal(source.vec, null);
  assert.equal(source._queue_embed, false);
});

test('base import removes derived links and raw source embeddings without rendering views', async () => {
  const { adapter, item } = create_adapter({
    vec: [1, 2, 3],
    queue_embed: true,
  });

  await adapter.import();

  assert.deepEqual(item.data.outlinks, []);
  assert.equal('blocks' in item.data, false);
  assert.deepEqual(item.data.metadata, {});
  assert.equal(item.data.last_import.mtime, 10);
  assert.equal(item.data.last_import.size, 20);
  assert.equal(item.vec, null);
  assert.equal(item._queue_embed, false);
  assert.equal(item.save_queued, true);
});
