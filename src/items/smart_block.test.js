import test from 'node:test';
import assert from 'node:assert/strict';
import { SmartBlock } from './smart_block.js';

test('block membership is attached only through blocks_data writes', () => {
  const source = {
    key: 'Notes/Test.md',
    data: {
      blocks_data: {},
    },
    has_block(sub_key) {
      return Object.prototype.hasOwnProperty.call(this.data.blocks_data, sub_key);
    },
    queue_save() {
      this._queue_save = true;
    },
  };
  const block = Object.create(SmartBlock.prototype);
  block._pending_data = {
    key: 'Notes/Test.md#Heading',
    lines: [1, 3],
    payload: 'current',
    path: 'Notes/Test.md#Heading',
    class_name: 'SmartBlock',
  };
  Object.defineProperty(block, 'source', {
    value: source,
    configurable: true,
  });
  Object.defineProperty(block, 'collection', {
    value: {
      items: {
        'Notes/Test.md#Heading': block,
      },
      _defer_embed_saves: false,
    },
    configurable: true,
  });

  assert.equal(block.data, block._pending_data);
  assert.deepEqual(source.data.blocks_data, {});

  block.queue_save();

  assert.equal(Object.prototype.hasOwnProperty.call(source.data, 'blocks'), false);
  assert.equal(source.data.blocks_data['#Heading'], block.data);
  assert.equal(source.data.blocks_data['#Heading'].payload, 'current');
  assert.equal(Object.prototype.hasOwnProperty.call(source.data.blocks_data['#Heading'], 'path'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(source.data.blocks_data['#Heading'], 'class_name'), false);
  assert.equal(source._queue_save, true);

  block.deleted = true;
  block.queue_save();

  assert.equal(source.has_block('#Heading'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(block.collection.items, 'Notes/Test.md#Heading'), false);
});

test('pending parsed block data replaces stale source-owned metadata', () => {
  const stale_data = {
    key: 'Notes/Test.md#Heading',
    lines: [1, 2],
    size: 62,
    last_read: {
      hash: 'stale-hash',
      at: 1,
    },
    embedding: {
      vec: {
        stale_model: {
          file: 'stale-file',
          file_i: 3,
          read_hash: 'stale-hash',
        },
      },
    },
  };
  const current_data = {
    key: 'Notes/Test.md#Heading',
    lines: [1, 3],
    size: 24,
    last_read: {
      hash: 'current-hash',
      at: 2,
    },
  };
  const source = {
    key: 'Notes/Test.md',
    data: {
      blocks_data: {
        '#Heading': stale_data,
      },
    },
    has_block(sub_key) {
      return Object.prototype.hasOwnProperty.call(this.data.blocks_data, sub_key);
    },
    queue_save() {
      this._queue_save = true;
    },
  };
  const smart_blocks = {
    item_class_name: 'SmartBlock',
    items: {},
  };
  const env = {
    create_env_getter() {},
    smart_blocks,
    smart_sources: {
      get(key) {
        return key === source.key ? source : undefined;
      },
    },
  };

  const block = new SmartBlock(env, current_data);

  assert.equal(block.data.size, 24);
  assert.equal(block.data.last_read.hash, 'current-hash');
  assert.ok(block._pending_data);

  block.queue_save();

  const stored_data = source.data.blocks_data['#Heading'];
  assert.equal(stored_data, block.data);
  assert.deepEqual(stored_data.lines, [1, 3]);
  assert.equal(stored_data.size, 24);
  assert.equal(stored_data.last_read.hash, 'current-hash');
  assert.equal(Object.prototype.hasOwnProperty.call(stored_data, 'embedding'), false);
  assert.equal(block._pending_data, null);
  assert.equal(source.data.block_embedding_selection, null);
  assert.equal(source._queue_save, true);
});

test('get_should_embed uses the source-level persisted selection', () => {
  const calls = [];
  const source = {
    data: {
      block_embedding_selection: { version: 1 },
    },
    ensure_block_embedding_selection(params) {
      calls.push(params);
    },
  };
  const block = {
    source,
    data: {
      should_embed: true,
    },
    _should_embed_cache: null,
  };

  assert.equal(SmartBlock.prototype.get_should_embed.call(block, { min_chars: 200 }), true);
  assert.equal(source.data.block_embedding_selection, null);
  assert.equal(block._should_embed_cache, undefined);
  assert.deepEqual(calls, [{ min_chars: 200 }]);

  block.data.should_embed = false;
  assert.equal(SmartBlock.prototype.get_should_embed.call(block), false);
  assert.deepEqual(calls, [
    { min_chars: 200 },
    { min_chars: undefined },
  ]);
});
