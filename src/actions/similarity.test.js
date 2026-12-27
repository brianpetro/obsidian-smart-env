import test from 'node:test';
import assert from 'node:assert/strict';
import {
  similarity,
  display_name,
  display_description,
  settings_config,
} from './similarity.js';
import { Embeddings } from '../modules/embeddings.js';
import { CollectionItem } from 'smart-collections/item.js';

const create_item = (vec) => ({ key: 'source', vec });

test('similarity retains its score metadata and settings contract', () => {
  assert.equal(similarity.action_type, 'score');
  assert.ok(display_name);
  assert.ok(display_description);
  assert.equal(settings_config.similarity_algo_description.type, 'html');
  assert.equal(settings_config.similarity_algo_description.value, display_description);
});

test('similarity delegates with the owning Embeddings receiver and original items', () => {
  let received = null;
  const embeddings = {
    cosine_similarity(from_item, to_item) {
      received = { receiver: this, from_item, to_item };
      return 0.75;
    },
  };
  const from_item = {
    collection: { embeddings },
    get vec() { throw new Error('the action must not materialize this vector'); },
  };
  const to_item = { get vec() { throw new Error('the action must not materialize this vector'); } };

  assert.deepEqual(similarity.call(from_item, { to_item }), { score: 0.75 });
  assert.deepEqual(received, { receiver: embeddings, from_item, to_item });
});

test('similarity supports direct calls on plain vector-bearing objects', () => {
  assert.deepEqual(similarity.call(create_item([2, 0]), { to_item: { vec: [3, 4] } }), { score: 0.6 });
});

test('similarity keeps a Core fallback for older modules without the new method', () => {
  const from_item = { ...create_item([1, 0]), collection: { embeddings: {} } };
  assert.deepEqual(similarity.call(from_item, { to_item: { vec: [-1, 0] } }), { score: -1 });
});

test('similarity preserves exact missing-vector result strings and source precedence', () => {
  assert.deepEqual(similarity.call(create_item(undefined), { to_item: {} }), {
    score: null,
    error: 'Missing this.vec for source',
  });
  for (const to_item of [undefined, null, {}, { vec: null }]) {
    assert.deepEqual(similarity.call(create_item([1, 0]), { to_item }), {
      score: null,
      error: 'Missing params.to_item.vec',
    });
  }
});

test('similarity translates codes from independently bundled Embeddings implementations', () => {
  for (const [code, message] of [
    ['MISSING_FROM_VECTOR', 'Missing this.vec for source'],
    ['MISSING_TO_VECTOR', 'Missing params.to_item.vec'],
  ]) {
    const embeddings = {
      cosine_similarity() {
        throw Object.assign(new Error('backend detail'), { code });
      },
    };
    const from_item = { key: 'source', collection: { embeddings } };
    assert.deepEqual(similarity.call(from_item, { to_item: {} }), { score: null, error: message });
  }
});

test('similarity uses Core Embeddings and preserves zero, empty and non-finite scores', () => {
  const collection = { collection_key: 'smart_sources', env: {} };
  collection.embeddings = new Embeddings(collection);
  for (const [from_vec, to_vec, expected] of [
    [[0, 0], [1, 0], 0],
    [[], [], 0],
    [[-1, 0], [1, 0], -1],
  ]) {
    assert.deepEqual(similarity.call({ collection, vec: from_vec }, { to_item: { vec: to_vec } }), { score: expected });
  }
  const result = similarity.call({ collection, vec: [NaN, 0] }, { to_item: { vec: [1, 0] } });
  assert.equal(Number.isNaN(result.score), true);
  assert.deepEqual(Object.keys(result), ['score']);
});

test('similarity does not swallow dimension, storage or unrelated backend errors', () => {
  assert.throws(() => similarity.call(create_item([1, 0]), { to_item: { vec: [1] } }), { message: 'Vectors must have the same length' });
  const failure = new Error('backend failure');
  const embeddings = { cosine_similarity() { throw failure; } };
  assert.throws(() => similarity.call({ collection: { embeddings } }, { to_item: {} }), err => err === failure);
  assert.throws(() => similarity.call({ get vec() { throw failure; } }, { to_item: {} }), err => err === failure);
});

test('CollectionItem.score retains dynamic dispatch and adds the original item', () => {
  const item = create_item([1, 0]);
  item.actions = { similarity: similarity.bind(item) };
  const result = CollectionItem.prototype.score.call(item, {
    score_algo_key: 'similarity',
    to_item: { vec: [0, 1] },
  });
  assert.deepEqual(result, { score: 0, item });
});
