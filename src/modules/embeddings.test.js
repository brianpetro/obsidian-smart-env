import test from 'node:test';
import assert from 'node:assert/strict';
import { get_embedding_ref } from '../utils/embedding_item.js';
import { Embeddings } from './embeddings.js';

const default_dims = 3;
const default_vector = [1, 2, 3];

function create_embeddings(params = {}) {
  const dims = params.dims ?? default_dims;
  const model_results = Object.prototype.hasOwnProperty.call(params, 'model_results')
    ? params.model_results
    : [{ vec: default_vector }]
  ;
  const events = [];
  const env = {
    events: {
      emit(event_key, event = {}) {
        events.push({ event_key, event });
      },
    },
    embedding_models: {
      default: {
        data: {
          provider_key: 'test',
          model_key: 'test-embedding-model',
          dims,
          max_tokens: 512,
        },
      },
    },
  };
  const collection = {
    collection_key: 'smart_sources',
    data_dir: 'smart_sources',
    data_fs: {},
    env,
    embed_model_key: 'test-embedding-model',
    embed_model: {
      is_loaded: true,
      batch_size: 10,
      async embed_batch(inputs) {
        return typeof model_results === 'function'
          ? await model_results(inputs)
          : model_results
        ;
      },
    },
    emit_event(event_key, event = {}) {
      events.push({ event_key, event });
    },
    mark_embed_queue_dirty() {
      this.embed_queue_dirty = true;
    },
    async process_save_queue() {
      this.save_queue_processed = true;
    },
  };
  const embeddings = new Embeddings(collection);
  collection.embeddings = embeddings;
  embeddings.defer_vector_saves = true;

  const file = embeddings.active_file;
  set_vector_file(embeddings, file, params.vectors || [], dims);

  return {
    collection,
    embeddings,
    events,
    file,
  };
}

function create_item(collection, params = {}) {
  const read_hash = params.read_hash ?? 'current-hash';
  const embedding = {
    history: [],
  };
  if (params.ref) {
    const model_fingerprint = params.model_fingerprint || params.ref.model_fingerprint || params.ref.file;
    embedding.default = {
      [model_fingerprint]: { ...params.ref },
    };
  }

  return {
    key: params.key || 'Notes/Test.md',
    read_hash,
    data: { embedding },
    collection,
    collection_key: collection.collection_key,
    _queue_embed: true,
    _embed_input: null,
    async get_embed_input() {
      return params.embed_input ?? 'test input';
    },
    queue_save() {
      this.save_queued = true;
    },
  };
}

function set_vector_file(embeddings, file, values, dims = default_dims) {
  const vectors = values instanceof Float32Array
    ? values
    : new Float32Array(values)
  ;
  embeddings._vectors_by_file[file] = vectors;
  embeddings._dims_by_file[file] = dims;
  embeddings._vector_lengths_by_file[file] = vectors.length;
  embeddings._persisted_lengths_by_file[file] = vectors.length;
}

function create_memory_data_fs() {
  const directories = new Set();
  const files = new Map();

  return {
    files,
    adapter: {
      async remove(path) {
        files.delete(path);
      },
      async rename(old_path, new_path) {
        files.set(new_path, files.get(old_path));
        files.delete(old_path);
      },
    },
    async exists(path) {
      return directories.has(path) || files.has(path);
    },
    async mkdir(path) {
      directories.add(path);
    },
    async read_binary(path) {
      return files.get(path)?.slice(0);
    },
    async write_binary(path, buffer) {
      files.set(path, buffer.slice(0));
    },
  };
}

function create_ref(file, params = {}) {
  return {
    file,
    file_i: params.file_i ?? 0,
    read_hash: params.read_hash ?? 'current-hash',
    at: 1,
  };
}

function get_item_ref(item, model_fingerprint = '') {
  return get_embedding_ref(item, 'default', model_fingerprint);
}

function create_deferred() {
  let resolve;
  const promise = new Promise((promise_resolve) => {
    resolve = promise_resolve;
  });
  return { promise, resolve };
}

test('get_item_vector returns a matching current vector', () => {
  const { collection, embeddings, file } = create_embeddings({
    vectors: default_vector,
  });
  const item = create_item(collection, {
    ref: create_ref(file),
  });

  assert.deepEqual(
    Array.from(embeddings.get_item_vector(item)),
    default_vector,
  );
});

test('clear_active_embedding_refs removes only current-file refs and history', () => {
  const { collection, embeddings, file } = create_embeddings({
    vectors: default_vector,
  });
  const other_model_fingerprint = 'mf_other';
  const other_ref = create_ref(other_model_fingerprint, {
    file_i: 4,
    read_hash: 'other-hash',
  });
  const item = create_item(collection, {
    ref: create_ref(file),
  });
  item.data.embedding.default[other_model_fingerprint] = other_ref;
  item.data.embedding.history = [
    {
      type: 'default',
      model_fingerprint: embeddings.model_fingerprint,
      ...create_ref(file),
    },
    {
      type: 'default',
      model_fingerprint: other_model_fingerprint,
      ...other_ref,
    },
  ];
  item.data.embedding.error = 'provider failed';
  item._embed_input = 'cached input';
  item._embedding_commit_pending = true;
  item.clear_staged_embed_content = () => {
    item.staged_content_cleared = true;
  };
  collection.items = { [item.key]: item };

  const result = embeddings.clear_active_embedding_refs();

  assert.deepEqual(result, {
    file,
    model_fingerprint: embeddings.model_fingerprint,
    cleared_refs: 1,
  });
  assert.equal(get_item_ref(item, embeddings.model_fingerprint), null);
  assert.deepEqual(get_item_ref(item, other_model_fingerprint), other_ref);
  assert.deepEqual(item.data.embedding.history, [{
    type: 'default',
    model_fingerprint: other_model_fingerprint,
    ...other_ref,
  }]);
  assert.equal(Object.prototype.hasOwnProperty.call(item.data.embedding, 'error'), false);
  assert.equal(item._embed_input, null);
  assert.equal(Object.prototype.hasOwnProperty.call(item, '_embedding_commit_pending'), false);
  assert.equal(item.staged_content_cleared, true);
  assert.equal(item.save_queued, true);
  assert.equal(collection.embed_queue_dirty, true);
});

test('remove_active_vector_file deletes the file and only its runtime state', async () => {
  const data_fs = create_memory_data_fs();
  const { collection, embeddings, file } = create_embeddings({
    vectors: default_vector,
  });
  collection.data_fs = data_fs;
  const path = embeddings.get_file_path(file);
  data_fs.files.set(path, new Float32Array(default_vector).buffer);
  embeddings._append_vectors_by_file[file] = new Map([
    [1, new Float32Array(default_vector)],
  ]);
  embeddings._dirty_files.add(file);
  embeddings._rewrite_files.add(file);

  const result = await embeddings.remove_active_vector_file();

  assert.deepEqual(result, { file, path, removed: true });
  assert.equal(data_fs.files.has(path), false);
  assert.equal(Object.prototype.hasOwnProperty.call(embeddings._vectors_by_file, file), false);
  assert.equal(Object.prototype.hasOwnProperty.call(embeddings._append_vectors_by_file, file), false);
  assert.equal(Object.prototype.hasOwnProperty.call(embeddings._dims_by_file, file), false);
  assert.equal(Object.prototype.hasOwnProperty.call(embeddings._vector_lengths_by_file, file), false);
  assert.equal(Object.prototype.hasOwnProperty.call(embeddings._persisted_lengths_by_file, file), false);
  assert.equal(embeddings._dirty_files.has(file), false);
  assert.equal(embeddings._rewrite_files.has(file), false);
});

test('semantic profile keeps or migrates the model fingerprint as configured', async () => {
  let received_inputs;
  const corrected_vector = [3, 2, 1];
  const { collection, embeddings, file: legacy_file } = create_embeddings({
    vectors: default_vector,
    model_results(inputs) {
      received_inputs = inputs;
      return [{ vec: corrected_vector }];
    },
  });
  const legacy_model_fingerprint = embeddings.model_fingerprint;

  collection.env.embedding_models.default.ProviderAdapterClass = {
    defaults: {
      models: {
        'test-embedding-model': {
          semantic_profile: {
            pooling: 'mean',
            normalize: true,
          },
        },
      },
    },
  };
  assert.equal(embeddings.model_fingerprint, legacy_model_fingerprint);

  const item = create_item(collection, {
    ref: create_ref(legacy_file),
  });
  collection.env.embedding_models.default.ProviderAdapterClass.defaults.models[
    'test-embedding-model'
  ].semantic_profile.embedding_space_id = 'test-embedding-model/retrieval-v1';
  const corrected_model_fingerprint = embeddings.model_fingerprint;
  set_vector_file(embeddings, corrected_model_fingerprint, []);

  assert.notEqual(corrected_model_fingerprint, legacy_model_fingerprint);
  assert.equal(embeddings.has_current_vector_ref(item), false);

  await embeddings.embed_batch([item]);

  assert.deepEqual(received_inputs, [{
    embed_input: 'test input',
    purpose: 'document',
  }]);
  assert.deepEqual(Array.from(embeddings.get_item_vector(item)), corrected_vector);
  assert.ok(get_item_ref(item, legacy_model_fingerprint));
  assert.ok(get_item_ref(item, corrected_model_fingerprint));
});

test('semantic migration keeps inline legacy vectors out of the corrected space', async () => {
  const data_fs = create_memory_data_fs();
  const { collection, embeddings } = create_embeddings();
  collection.data_fs = data_fs;
  collection.env.embedding_models.default.ProviderAdapterClass = {
    defaults: {
      models: {
        'test-embedding-model': {
          semantic_profile: {
            embedding_space_id: 'test-embedding-model/retrieval-v1',
          },
        },
      },
    },
  };
  const item = create_item(collection);
  item.data.embeddings = {
    'test-embedding-model': {
      vec: default_vector,
      last_embed: {
        hash: item.read_hash,
        at: 1,
      },
    },
  };
  collection.items = { [item.key]: item };

  const active_model_fingerprint = embeddings.model_fingerprint;
  const legacy_model_fingerprint = embeddings.legacy_model_fingerprint;
  await embeddings.migrate_legacy_item_vectors();
  const legacy_ref = get_item_ref(item, legacy_model_fingerprint);

  assert.equal(get_item_ref(item, active_model_fingerprint), null);
  assert.equal(legacy_ref.file, legacy_model_fingerprint);
  assert.deepEqual(
    Array.from(embeddings.get_vector(legacy_ref.file, legacy_ref.file_i)),
    default_vector,
  );
});

test('switching embedding models reuses each model fingerprint vector', async () => {
  const second_vector = [3, 2, 1];
  let embed_call_count = 0;
  const { collection, embeddings, file: first_file } = create_embeddings({
    vectors: default_vector,
    model_results() {
      embed_call_count += 1;
      return [{ vec: second_vector }];
    },
  });
  const first_model_fingerprint = embeddings.model_fingerprint;
  const item = create_item(collection, {
    ref: create_ref(first_file),
  });

  collection.env.embedding_models.default.data.model_key = 'second-embedding-model';
  const second_model_fingerprint = embeddings.model_fingerprint;
  const second_file = embeddings.active_file;
  set_vector_file(embeddings, second_file, []);

  await embeddings.embed_batch([item]);

  assert.equal(embed_call_count, 1);
  assert.deepEqual(Array.from(embeddings.get_item_vector(item)), second_vector);
  assert.deepEqual(
    Object.keys(item.data.embedding.default).sort(),
    [first_model_fingerprint, second_model_fingerprint].sort(),
  );

  collection.env.embedding_models.default.data.model_key = 'test-embedding-model';
  const results = await embeddings.embed_batch([item]);

  assert.equal(results.length, 1);
  assert.equal(results[0].skipped, true);
  assert.equal(embed_call_count, 1);
  assert.deepEqual(Array.from(embeddings.get_item_vector(item)), default_vector);
  assert.equal(get_item_ref(item, first_model_fingerprint).file, first_file);
  assert.equal(get_item_ref(item, second_model_fingerprint).file, second_file);
});

test('switching embedding models survives vector cache reloads', async () => {
  const first_vector = [1, 2, 3];
  const second_vector = [3, 2, 1];
  let embed_call_count = 0;
  const { collection, embeddings } = create_embeddings({
    model_results() {
      embed_call_count += 1;
      const model_key = collection.env.embedding_models.default.data.model_key;
      return [{
        vec: model_key === 'second-embedding-model' ? second_vector : first_vector,
      }];
    },
  });
  const data_fs = create_memory_data_fs();
  collection.data_fs = data_fs;
  embeddings.clear_runtime_cache();
  const item = create_item(collection);

  await embeddings.embed_batch([item]);
  const first_model_fingerprint = embeddings.model_fingerprint;
  await embeddings.save_dirty_files();

  collection.env.embedding_models.default.data.model_key = 'second-embedding-model';
  embeddings.clear_runtime_cache();
  await embeddings.embed_batch([item]);
  const second_model_fingerprint = embeddings.model_fingerprint;
  await embeddings.save_dirty_files();

  collection.env.embedding_models.default.data.model_key = 'test-embedding-model';
  embeddings.clear_runtime_cache();
  const results = await embeddings.embed_batch([item]);

  assert.equal(embed_call_count, 2);
  assert.equal(results[0].skipped, true);
  assert.deepEqual(Array.from(embeddings.get_item_vector(item)), first_vector);
  assert.equal(data_fs.files.has(embeddings.get_file_path(first_model_fingerprint)), true);
  assert.equal(data_fs.files.has(embeddings.get_file_path(second_model_fingerprint)), true);
  assert.deepEqual(
    Object.keys(item.data.embedding.default).sort(),
    [first_model_fingerprint, second_model_fingerprint].sort(),
  );
});

test('legacy default and history refs migrate into the model fingerprint map', () => {
  const { collection, embeddings, file: first_file } = create_embeddings({
    vectors: default_vector,
  });
  const first_model_fingerprint = embeddings.model_fingerprint;

  collection.env.embedding_models.default.data.model_key = 'second-embedding-model';
  const second_file = embeddings.active_file;
  const second_ref = create_ref(second_file, { file_i: 2 });

  collection.env.embedding_models.default.data.model_key = 'test-embedding-model';
  const item = create_item(collection);
  item.data.embedding.default = second_ref;
  item.data.embedding.history = [{
    type: 'default',
    ...create_ref(first_file),
  }];

  assert.deepEqual(Array.from(embeddings.get_item_vector(item)), default_vector);
  assert.deepEqual(get_item_ref(item, first_model_fingerprint), create_ref(first_file));
  assert.deepEqual(get_item_ref(item, second_file), second_ref);
  assert.equal(item.data.embedding.default.file, undefined);
  assert.equal(item.save_queued, true);
});

test('embed_batch migrates a compatible legacy file ref without calling the provider', async () => {
  const legacy_file = 'legacy-default-vectors';
  let embed_call_count = 0;
  const { collection, embeddings, file: active_file } = create_embeddings({
    vectors: [],
    model_results() {
      embed_call_count += 1;
      return [{ vec: [9, 9, 9] }];
    },
  });
  const data_fs = create_memory_data_fs();
  collection.data_fs = data_fs;
  data_fs.files.set(
    embeddings.get_file_path(legacy_file),
    new Float32Array(default_vector).buffer,
  );
  embeddings.clear_runtime_cache();

  const item = create_item(collection);
  item.data.embedding.default = {
    model_fingerprint: embeddings.model_fingerprint,
    ...create_ref(legacy_file),
  };

  const results = await embeddings.embed_batch([item]);
  await embeddings.save_dirty_files();
  const migrated_ref = get_item_ref(item, embeddings.model_fingerprint);

  assert.equal(embed_call_count, 0);
  assert.equal(results[0].skipped, true);
  assert.equal(results[0].vector_changed, true);
  assert.deepEqual(Array.from(results[0].vec), default_vector);
  assert.equal(migrated_ref.file, active_file);
  assert.equal(migrated_ref.file_i, 0);
  assert.equal(migrated_ref.read_hash, item.read_hash);
  assert.deepEqual(Array.from(embeddings.get_item_vector(item)), default_vector);
  assert.deepEqual(Array.from(
    new Float32Array(data_fs.files.get(embeddings.get_file_path(active_file))),
  ), default_vector);
  assert.equal(item.data.embedding.history.some((history_ref) => {
    return history_ref.model_fingerprint === embeddings.model_fingerprint
      && history_ref.file === legacy_file
      && history_ref.file_i === 0
    ;
  }), true);
});

test('embed_batch does not relabel an unattributed legacy file ref', async () => {
  const legacy_file = 'unknown-model-vectors';
  let embed_call_count = 0;
  const { collection, embeddings, file: active_file } = create_embeddings({
    vectors: [],
    model_results() {
      embed_call_count += 1;
      return [{ vec: default_vector }];
    },
  });
  const item = create_item(collection);
  item.data.embedding.default = create_ref(legacy_file);
  set_vector_file(embeddings, legacy_file, [9, 9, 9]);

  await embeddings.embed_batch([item]);

  assert.equal(embed_call_count, 1);
  assert.equal(get_item_ref(item, embeddings.model_fingerprint).file, active_file);
  assert.equal(get_item_ref(item, legacy_file).file, legacy_file);
});

test('get_item_vector rejects a stale read_hash', () => {
  const { collection, embeddings, file } = create_embeddings({
    vectors: default_vector,
  });
  const item = create_item(collection, {
    ref: create_ref(file, { read_hash: 'stale-hash' }),
  });

  assert.equal(embeddings.get_item_vector(item), undefined);
});

test('get_item_vector rejects an empty read_hash', () => {
  const { collection, embeddings, file } = create_embeddings({
    vectors: default_vector,
  });
  const item = create_item(collection, {
    ref: create_ref(file, { read_hash: '' }),
  });

  assert.equal(embeddings.get_item_vector(item), undefined);
});

test('get_item_vector rejects an out-of-range file_i', () => {
  const { collection, embeddings, file } = create_embeddings({
    vectors: default_vector,
  });
  const item = create_item(collection, {
    ref: create_ref(file, { file_i: 1 }),
  });

  assert.equal(embeddings.get_item_vector(item), undefined);
});

test('has_current_vector_ref rejects a negative file_i', () => {
  const { collection, embeddings, file } = create_embeddings({
    vectors: default_vector,
  });
  const item = create_item(collection, {
    ref: create_ref(file, { file_i: -1 }),
  });

  assert.equal(embeddings.has_current_vector_ref(item), false);
  assert.equal(embeddings.get_item_vector(item), undefined);
});

test('load_vectors fails closed on unreadable or malformed existing files', async () => {
  const cases = [
    {
      read_result: { error: 'EIO' },
      message: /Failed to read vector file .*: EIO/,
    },
    {
      read_result: new Uint8Array([1, 2, 3]).buffer,
      message: /Invalid vector file .*byte length 3 is not divisible by 4/,
    },
  ];

  for (const test_case of cases) {
    const { collection, embeddings, file } = create_embeddings();
    const path = embeddings.get_file_path(file);
    collection.data_fs = {
      async exists(target_path) {
        return target_path === path;
      },
      async read_binary() {
        return test_case.read_result;
      },
    };
    embeddings._vectors_by_file = {};
    embeddings._dims_by_file = {};
    embeddings._vector_lengths_by_file = {};
    embeddings._persisted_lengths_by_file = {};

    await assert.rejects(
      () => embeddings.load_vectors(file),
      { message: test_case.message },
    );

    assert.equal(Object.prototype.hasOwnProperty.call(embeddings._vectors_by_file, file), false);
    assert.equal(Object.prototype.hasOwnProperty.call(embeddings._vector_lengths_by_file, file), false);
    assert.equal(Object.prototype.hasOwnProperty.call(embeddings._persisted_lengths_by_file, file), false);
  }
});

test('set_item_vector null clears a source ref without changing vector bytes', () => {
  const { collection, embeddings, file } = create_embeddings({
    vectors: default_vector,
  });
  const item = create_item(collection, {
    ref: create_ref(file),
  });
  item._queue_embed = false;
  item._embed_input = 'cached input';
  const vectors = embeddings._vectors_by_file[file];

  embeddings.set_item_vector(item, null);

  assert.equal(item.data.embedding.default, undefined);
  assert.deepEqual(item.data.embedding.history, []);
  assert.equal(item.save_queued, true);
  assert.equal(collection.embed_queue_dirty, true);
  assert.equal(item._queue_embed, false);
  assert.equal(item._embed_input, null);
  assert.equal(embeddings._vectors_by_file[file], vectors);
  assert.deepEqual(Array.from(vectors), default_vector);
  assert.equal(embeddings._dirty_files.has(file), false);
});

test('set_item_vector null clears only the active model fingerprint ref', () => {
  const second_vector = [3, 2, 1];
  const { collection, embeddings, file: first_file } = create_embeddings({
    vectors: default_vector,
  });
  const first_model_fingerprint = embeddings.model_fingerprint;
  const item = create_item(collection, {
    ref: create_ref(first_file),
  });

  collection.env.embedding_models.default.data.model_key = 'second-embedding-model';
  const second_model_fingerprint = embeddings.model_fingerprint;
  const second_file = embeddings.active_file;
  set_vector_file(embeddings, second_file, []);
  embeddings.set_item_vector(item, second_vector);

  collection.env.embedding_models.default.data.model_key = 'test-embedding-model';
  embeddings.set_item_vector(item, null);

  assert.equal(get_item_ref(item, first_model_fingerprint), null);
  const second_ref = get_item_ref(item, second_model_fingerprint);
  assert.equal(second_ref.file, second_file);
  assert.equal(second_ref.file_i, 0);
  assert.equal(second_ref.read_hash, item.read_hash);
  assert.deepEqual(Object.keys(item.data.embedding.default), [second_model_fingerprint]);
  assert.deepEqual(Array.from(embeddings._vectors_by_file[first_file]), default_vector);
  assert.deepEqual(Array.from(embeddings._vectors_by_file[second_file]), second_vector);
});

test('set_item_vector null queues block persistence through its parent source', () => {
  const { collection, embeddings, file } = create_embeddings({
    vectors: default_vector,
  });
  const source_collection = {
    mark_embed_queue_dirty() {
      this.embed_queue_dirty = true;
    },
  };
  const source = {
    queue_save() {
      this.save_queued = true;
    },
  };
  const block = create_item(collection, {
    key: 'Notes/Test.md#Heading',
    ref: create_ref(file),
  });
  block.source_collection = source_collection;
  block.queue_save = () => source.queue_save();
  block._queue_embed = false;

  embeddings.set_item_vector(block, null);

  assert.equal(block.data.embedding.default, undefined);
  assert.equal(source.save_queued, true);
  assert.equal(collection.embed_queue_dirty, true);
  assert.equal(source_collection.embed_queue_dirty, true);
  assert.equal(block._queue_embed, false);
  assert.deepEqual(Array.from(embeddings._vectors_by_file[file]), default_vector);
  assert.equal(embeddings._dirty_files.has(file), false);
});

test('embed_batch validates all responses before updating embedding refs', async () => {
  const invalid_cases = [
    {
      name: 'invalid batch response',
      model_results: null,
      message: /invalid batch response/,
    },
    {
      name: 'missing result',
      model_results: [],
      message: /returned 0 results for 1 items/,
    },
    {
      name: 'provider error',
      model_results: [{ error: 'provider failed', vec: default_vector }],
      message: /provider failed/,
    },
    {
      name: 'missing vector',
      model_results: [{}],
      message: /is missing a vector/,
    },
    {
      name: 'wrong dimensions',
      model_results: [{ vec: [1, 2] }],
      message: /has 2 dimensions; expected 3/,
    },
    {
      name: 'non-finite values',
      model_results: [{ vec: [1, Number.NaN, 3] }],
      message: /contains non-finite values/,
    },
    {
      name: 'zero magnitude',
      model_results: [{ vec: [0, 0, 0] }],
      message: /has zero magnitude/,
    },
  ];

  for (const invalid_case of invalid_cases) {
    const { collection, embeddings, file } = create_embeddings({
      model_results: invalid_case.model_results,
    });
    const previous_ref = create_ref('mf_previous', {
      file_i: 4,
      read_hash: 'previous-hash',
    });
    const item = create_item(collection, {
      ref: previous_ref,
    });

    await assert.rejects(
      () => embeddings.embed_batch([item]),
      { message: invalid_case.message },
      invalid_case.name,
    );

    assert.deepEqual(
      get_item_ref(item, previous_ref.file),
      previous_ref,
      `${invalid_case.name}: previous ref remains unchanged`,
    );
    assert.equal(
      item._queue_embed, true,
      `${invalid_case.name}: item remains queued`,
    );
    assert.equal(
      embeddings._dirty_files.size,
      0,
      `${invalid_case.name}: no vector file is dirtied`,
    );
    assert.equal(
      embeddings.get_vector_value_count(file),
      0,
      `${invalid_case.name}: no row is appended`,
    );
  }
});

test('embed_batch validates later responses before storing earlier vectors', async () => {
  const { collection, embeddings, file } = create_embeddings({
    model_results: [
      { vec: default_vector },
      { vec: [1, 2] },
    ],
  });
  const first_item = create_item(collection, { key: 'Notes/First.md' });
  const second_item = create_item(collection, { key: 'Notes/Second.md' });

  await assert.rejects(
    () => embeddings.embed_batch([first_item, second_item]),
    { message: /has 2 dimensions; expected 3/ },
  );

  assert.equal(first_item.data.embedding.default, undefined);
  assert.equal(second_item.data.embedding.default, undefined);
  assert.equal(embeddings._dirty_files.size, 0);
  assert.equal(embeddings.get_vector_value_count(file), 0);
});

test('embed_batch rejects an item without a read_hash', async () => {
  const { collection, embeddings } = create_embeddings();
  const item = create_item(collection, { read_hash: '' });

  await assert.rejects(
    () => embeddings.embed_batch([item]),
    { message: /Missing read_hash/ },
  );

  assert.equal(item.data.embedding.default, undefined);
  assert.equal(item._queue_embed, true);
  assert.equal(item.save_queued, true);
});

test('embed_batch stores a fully valid response', async () => {
  const { collection, embeddings } = create_embeddings();
  const item = create_item(collection);

  const results = await embeddings.embed_batch([item]);

  assert.equal(results.length, 1);
  assert.equal(get_item_ref(item, embeddings.model_fingerprint).read_hash, item.read_hash);
  assert.deepEqual(
    Array.from(embeddings.get_item_vector(item)),
    default_vector,
  );
});

test('embed_batch replaces an invalid current file_i with a new row', async () => {
  const replacement_vector = [3, 2, 1];
  const { collection, embeddings, file } = create_embeddings({
    vectors: default_vector,
    model_results: [{ vec: replacement_vector }],
  });
  const item = create_item(collection, {
    ref: create_ref(file, { file_i: 4 }),
  });

  await embeddings.embed_batch([item]);

  assert.equal(get_item_ref(item, embeddings.model_fingerprint).file_i, 1);
  assert.deepEqual(Array.from(embeddings.get_item_vector(item)), replacement_vector);
  assert.equal(item.data.embedding.history.length, 1);
  assert.equal(item.data.embedding.history[0].file_i, 4);
});

test('embed_batch throws when a validated vector cannot be stored', async () => {
  const { collection, embeddings } = create_embeddings();
  const item = create_item(collection);
  embeddings.set_item_vector = () => null;

  await assert.rejects(
    () => embeddings.embed_batch([item]),
    { message: /Failed to store embedding vector/ },
  );

  assert.equal(item.data.embedding.default, undefined);
  assert.equal(item._queue_embed, true);
  assert.equal(item.save_queued, true);
  assert.match(item.data.embedding.error, /Failed to store embedding vector/);
});

test('process_embed_queue does not mark invalid or missing responses successfully embedded', async () => {
  const invalid_cases = [
    {
      name: 'wrong dimensions',
      model_results: [{ vec: [1, 2] }],
      item_params: {},
    },
    {
      name: 'missing embedding input',
      model_results: [{ vec: default_vector }],
      item_params: { embed_input: '' },
    },
  ];

  for (const invalid_case of invalid_cases) {
    const { collection, embeddings, events } = create_embeddings({
      model_results: invalid_case.model_results,
    });
    const item = create_item(collection, invalid_case.item_params);
    let embed_hash_set_count = 0;

    Object.defineProperty(item, 'embed_hash', {
      configurable: true,
      get() {
        return get_item_ref(this, embeddings.model_fingerprint)?.read_hash;
      },
      set(read_hash) {
        embed_hash_set_count += 1;
        const embedding_ref = get_item_ref(this, embeddings.model_fingerprint);
        if (embedding_ref) embedding_ref.read_hash = read_hash;
      },
    });

    collection._test_embed_queue = [item];
    Object.defineProperty(collection, 'embed_queue', {
      configurable: true,
      get() {
        return this._test_embed_queue;
      },
    });

    await embeddings.entities_vector_adapter.process_embed_queue();

    assert.equal(
      embed_hash_set_count,
      0,
      `${invalid_case.name}: embed_hash setter is not called`,
    );
    assert.equal(
      item.data.embedding.default,
      undefined,
      `${invalid_case.name}: no embedding ref is created`,
    );
    assert.equal(
      item._queue_embed, true,
      `${invalid_case.name}: item remains queued`,
    );
    assert.equal(
      events.some(({ event_key }) => event_key === 'embedding:error'), true,
      `${invalid_case.name}: embedding error is emitted`,
    );
    assert.equal(
      events.some(({ event_key }) => event_key === 'items:embedded'),
      false,
      `${invalid_case.name}: embedded event is not emitted`,
    );
  }
});


test('process_embed_queue includes API response JSON in the embedding error event', async () => {
  const response_json = {
    error: {
      message: 'provider failed',
      type: 'invalid_request_error',
    },
  };
  const { collection, embeddings, events } = create_embeddings({
    model_results: [{
      error: { message: 'provider failed' },
      response_json,
    }],
  });
  collection.embed_queue = [
    create_item(collection, { key: 'Notes/First.md' }),
    create_item(collection, { key: 'Notes/Second.md' }),
  ];

  await embeddings.entities_vector_adapter.process_embed_queue();

  const error_event = events.find(({ event_key }) => event_key === 'embedding:error');
  assert.ok(error_event);
  assert.deepEqual(error_event.event.response_json, response_json);
});


test('embed adapter checkpoints vector files before item refs after 1000 stored embeddings', async () => {
  const { collection, embeddings } = create_embeddings();
  const adapter = embeddings.entities_vector_adapter;
  const calls = [];

  collection._defer_embed_saves = true;
  adapter._stored_since_checkpoint = 1000;
  embeddings.save_dirty_files = async () => {
    calls.push('vectors');
  };
  collection.process_save_queue = async () => {
    assert.equal(collection._defer_embed_saves, false);
    calls.push('refs');
  };

  await adapter.embed_batch([create_item(collection)]);

  assert.deepEqual(calls, ['vectors', 'refs']);
  assert.equal(collection._defer_embed_saves, true);
  assert.equal(adapter._stored_since_checkpoint, 1);
});

test('embed adapter preserves result order across embedding managers', async () => {
  const { embeddings } = create_embeddings();
  const adapter = embeddings.entities_vector_adapter;
  const source_embeddings = {
    async embed_batch(items) {
      return items.map((item) => ({ key: `source:${item.key}` }));
    },
  };
  const block_embeddings = {
    async embed_batch(items) {
      return items.map((item, item_i) => ({
        key: `block:${item.key}`,
        skipped: item_i === 1,
      }));
    },
  };
  const items = [
    { key: 'source-1', collection: { embeddings: source_embeddings } },
    { key: 'block-1', collection: { embeddings: block_embeddings } },
    { key: 'source-2', collection: { embeddings: source_embeddings } },
    { key: 'block-2', collection: { embeddings: block_embeddings } },
  ];

  const results = await adapter.embed_batch(items);

  assert.deepEqual(
    results.map((result) => result.key),
    ['source:source-1', 'block:block-1', 'source:source-2', 'block:block-2'],
  );
  assert.equal(adapter._stored_since_checkpoint, 3);
});

test('reserve_vector_capacity bounds headroom for large vector files', async () => {
  const dims = 1536;
  const current_value_count = dims * 100;
  const { embeddings, file } = create_embeddings({
    dims,
    vectors: new Float32Array(current_value_count),
  });

  const reserved_vectors = await embeddings.reserve_vector_capacity(1, file);

  assert.equal(reserved_vectors.length, current_value_count + (dims * 2));
  assert.equal(embeddings.get_vector_value_count(file), current_value_count);
});

test('ensure_vector_capacity retries without headroom after a RangeError', () => {
  const { embeddings, file } = create_embeddings({
    vectors: default_vector,
  });
  const NativeFloat32Array = globalThis.Float32Array;
  const allocation_lengths = [];

  globalThis.Float32Array = new Proxy(NativeFloat32Array, {
    construct(target, args) {
      allocation_lengths.push(args[0]);
      if (args[0] === 9) {
        throw new RangeError('Simulated array buffer allocation failure.');
      }
      return Reflect.construct(target, args);
    },
  });

  try {
    const reserved_vectors = embeddings.ensure_vector_capacity(
      file,
      default_dims,
      default_dims * 2,
    );

    assert.deepEqual(allocation_lengths, [9, 6]);
    assert.equal(reserved_vectors.length, 6);
    assert.deepEqual(Array.from(reserved_vectors.subarray(0, 3)), default_vector);
  } finally {
    globalThis.Float32Array = NativeFloat32Array;
  }
});

test('reserve_vector_capacity grows once and preserves active vectors', async () => {
  const { embeddings, file } = create_embeddings({
    vectors: default_vector,
  });

  const reserved_vectors = await embeddings.reserve_vector_capacity(5, file);

  assert.equal(reserved_vectors.length >= 18, true);
  assert.deepEqual(Array.from(reserved_vectors.subarray(0, 3)), default_vector);
  assert.equal(embeddings.get_vector_value_count(file), 3);

  for (let row_i = 0; row_i < 5; row_i += 1) {
    const file_i = embeddings.append_vector(file, default_dims);
    assert.equal(embeddings.set_vector(file, file_i, default_vector), true);
  }

  assert.equal(embeddings._vectors_by_file[file], reserved_vectors);
  assert.equal(embeddings.get_vector_value_count(file), 18);
});

test('process_embed_queue loads existing vectors before reserving new rows', async () => {
  const { collection, embeddings, file } = create_embeddings({
    vectors: default_vector,
  });
  const current_item = create_item(collection, {
    key: 'Notes/Current.md',
    ref: create_ref(file),
  });
  const new_item = create_item(collection, {
    key: 'Notes/New.md',
  });
  collection.embed_queue = [current_item, new_item];
  collection.data_fs = {
    async exists(path) {
      return path === embeddings.get_file_path(file);
    },
    async read_binary() {
      return new Float32Array(default_vector).buffer;
    },
  };
  embeddings._vectors_by_file = {};
  embeddings._dims_by_file = {};
  embeddings._vector_lengths_by_file = {};
  embeddings._persisted_lengths_by_file = {};

  let reserved_rows = 0;
  const reserve_vector_capacity = embeddings.reserve_vector_capacity.bind(embeddings);
  embeddings.reserve_vector_capacity = async (expected_new_rows, target_file) => {
    reserved_rows = expected_new_rows;
    return await reserve_vector_capacity(expected_new_rows, target_file);
  };

  const adapter = embeddings.entities_vector_adapter;
  adapter._is_processing_embed_queue = true;
  await adapter.process_embed_queue();

  assert.equal(reserved_rows, 1);
  assert.equal(embeddings.get_vector_value_count(file), default_vector.length);
  assert.equal(embeddings._vectors_by_file[file].length >= default_vector.length * 2, true);
});

test('process_embed_queue reruns when requested during an active run', async () => {
  const first_batch_started = create_deferred();
  const release_first_batch = create_deferred();
  let embed_call_count = 0;
  const { collection, embeddings } = create_embeddings({
    async model_results() {
      embed_call_count += 1;
      if (embed_call_count === 1) {
        first_batch_started.resolve();
        await release_first_batch.promise;
      }
      return [{ vec: default_vector }];
    },
  });
  collection.data_fs = create_memory_data_fs();
  const first_item = create_item(collection, {
    key: 'Notes/First.md',
    read_hash: 'first-hash',
  });
  const second_item = create_item(collection, {
    key: 'Notes/Second.md',
    read_hash: 'second-hash',
  });

  collection._test_embed_queue = [first_item];
  Object.defineProperty(collection, 'embed_queue', {
    configurable: true,
    get() {
      return this._test_embed_queue;
    },
  });

  const adapter = embeddings.entities_vector_adapter;
  const first_run = adapter.process_embed_queue();
  await first_batch_started.promise;

  collection._test_embed_queue = [second_item];
  const second_run = adapter.process_embed_queue();
  release_first_batch.resolve();

  await Promise.all([first_run, second_run]);

  assert.equal(embed_call_count, 2);
  assert.ok(get_item_ref(first_item, embeddings.model_fingerprint));
  assert.ok(get_item_ref(second_item, embeddings.model_fingerprint));
});

test('process_embed_queue restores all defer flags after a failed committed vector save', async () => {
  const { collection, embeddings, file } = create_embeddings({
    vectors: default_vector,
  });
  collection.embed_queue = [create_item(collection, {
    ref: create_ref(file),
  })];
  collection._defer_embed_saves = false;

  const block_embeddings = {
    defer_vector_saves: false,
    clear_save_timeout() {},
    async save_dirty_files() {},
  };
  const block_collection = {
    collection_key: 'smart_blocks',
    _defer_embed_saves: false,
    embeddings: block_embeddings,
    async process_save_queue() {},
  };
  collection.block_collection = block_collection;

  embeddings.save_dirty_files = async () => {
    assert.equal(collection._defer_embed_saves, true);
    assert.equal(block_collection._defer_embed_saves, true);
    assert.equal(embeddings.defer_vector_saves, true);
    assert.equal(block_embeddings.defer_vector_saves, true);
    throw new Error('vector save failed');
  };

  const adapter = embeddings.entities_vector_adapter;

  await assert.rejects(
    () => adapter.process_embed_queue(),
    { message: /vector save failed/ },
  );

  assert.equal(collection._defer_embed_saves, false);
  assert.equal(block_collection._defer_embed_saves, false);
  assert.equal(embeddings.defer_vector_saves, true);
  assert.equal(block_embeddings.defer_vector_saves, false);
});

test('V2 similarity resolves external file_i rows without a WASM index', async () => {
  const { collection, embeddings, file } = create_embeddings({
    dims: 2,
    vectors: [
      1, 0,
      0, 1,
    ],
  });
  const first = create_item(collection, {
    key: 'Notes/First.md',
    ref: create_ref(file, { file_i: 0 }),
  });
  const second = create_item(collection, {
    key: 'Notes/Second.md',
    ref: create_ref(file, { file_i: 1 }),
  });
  Object.defineProperty(first, 'vec', {
    get() {
      return embeddings.get_item_vector(this);
    },
  });
  Object.defineProperty(second, 'vec', {
    get() {
      return embeddings.get_item_vector(this);
    },
  });
  collection.filter = () => [first, second];

  const results = await embeddings.entities_vector_adapter.nearest(
    new Float32Array([1, 0]),
    { limit: 2 },
  );

  assert.deepEqual(results.map((result) => result.item.key), [first.key, second.key]);
  assert.deepEqual(Array.from(first.vec), [1, 0]);
  assert.equal(Object.prototype.hasOwnProperty.call(collection, 'vec_index'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(first, 'vec_i'), false);
});
