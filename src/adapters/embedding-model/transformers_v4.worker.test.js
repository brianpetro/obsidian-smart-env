import fs from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

let WorkerModel;

test.before(async () => {
  const worker_source = await fs.readFile(
    new URL('./transformers_v4.worker.js', import.meta.url),
    'utf8',
  );
  const context = vm.createContext({
    console: {
      error() {},
      log() {},
      warn() {},
    },
    navigator: {
      gpu: {
        async requestAdapter() {
          return {};
        },
      },
    },
    self: {
      addEventListener() {},
      postMessage() {},
    },
  });

  vm.runInContext(
    `${worker_source}\nglobalThis.__worker_model = TransformersWorkerModel;`,
    context,
  );
  WorkerModel = context.__worker_model;
});

function create_model(semantic_profile) {
  const model = new WorkerModel({
    model_key: 'test/model',
    max_tokens: 512,
    semantic_profile,
    use_gpu: false,
  });
  model.active_config_key = 'wasm_auto';
  model.tokenizer = async (input) => ({
    input_ids: {
      data: new Array(input.length).fill(0),
    },
  });
  return model;
}

test('one configured dtype and revision are used for WebGPU and WASM', async () => {
  const model = create_model();
  model.revision = 'test-revision';
  const pipeline_options = [];
  const tokenizer = model.tokenizer;
  model.get_transformers_module = async () => ({
    async pipeline(_task, _model_key, options) {
      pipeline_options.push(options);
      const pipeline = async () => [];
      pipeline.tokenizer = tokenizer;
      pipeline.dispose = async () => {};
      return pipeline;
    },
  });

  await model.load_pipeline('webgpu');
  await model.dispose_pipeline();
  await model.load_pipeline('wasm');

  assert.deepEqual(JSON.parse(JSON.stringify(pipeline_options)), [
    { device: 'webgpu', dtype: 'auto', revision: 'test-revision' },
    { device: 'wasm', dtype: 'auto', revision: 'test-revision' },
  ]);
});

test('WebGPU load failure falls back once to v4 WASM', async () => {
  const model = new WorkerModel({
    model_key: 'test/model',
    dtype: 'auto',
    use_gpu: true,
  });
  const attempts = [];
  model.load_pipeline = async (device) => {
    attempts.push({ device, dtype: model.dtype });
    if (device === 'webgpu') throw new Error('WebGPU failed');
    model.active_config_key = `${device}_${model.dtype}`;
  };

  await model.load();

  assert.deepEqual(attempts, [
    { device: 'webgpu', dtype: 'auto' },
    { device: 'wasm', dtype: 'auto' },
  ]);
  assert.equal(model.active_config_key, 'wasm_auto');
  assert.equal(model.use_gpu, false);
});

test('embed batch preserves cardinality when the backend batch size changes', async () => {
  const model = create_model();
  const processed_inputs = [];
  model.pipeline = async () => [];
  model.active_config_key = 'webgpu_auto';
  model.process_batch = async (batch) => {
    processed_inputs.push(Array.from(batch, (item) => item.embed_input));
    model.active_config_key = 'wasm_auto';
    return Array.from(batch, (item) => ({
      vec: new Float32Array([1, 2, 3]),
      tokens: Number(item.embed_input),
    }));
  };

  const inputs = Array.from({ length: 20 }, (_value, input_i) => ({
    embed_input: String(input_i + 1),
  }));
  const results = await model.embed_batch(inputs);

  assert.deepEqual(processed_inputs, [
    inputs.slice(0, 16).map((item) => item.embed_input),
    inputs.slice(16).map((item) => item.embed_input),
  ]);
  assert.deepEqual(
    Array.from(results, (result) => result.tokens),
    inputs.map((item) => Number(item.embed_input)),
  );
});

test('embed batch returns one positional result for empty inputs', async () => {
  const model = create_model();
  const processed_inputs = [];
  model.pipeline = async () => [];
  model.process_batch = async (batch) => {
    processed_inputs.push(...Array.from(batch, (item) => item.embed_input));
    return Array.from(batch, (item) => ({
      vec: new Float32Array([1, 2, 3]),
      tokens: item.embed_input.length,
    }));
  };

  const results = await model.embed_batch([
    { embed_input: 'first' },
    { embed_input: '' },
    { embed_input: 'third' },
  ]);

  assert.deepEqual(processed_inputs, ['first', 'third']);
  assert.equal(results.length, 3);
  assert.equal(results[0].tokens, 5);
  assert.deepEqual(Array.from(results[1].vec), []);
  assert.equal(results[1].tokens, 0);
  assert.equal(results[1].error, 'Embedding input is empty');
  assert.equal(results[2].tokens, 5);
});

test('embed batch rejects an internal result cardinality mismatch', async () => {
  const model = create_model();
  model.pipeline = async () => [];
  model.process_batch = async () => [];

  await assert.rejects(() => model.embed_batch([{ embed_input: 'first' }]), { message: 'Embedding batch returned 0 results for 1 inputs' });
});

test('WebGPU inference recovery transitions to WASM only once', async () => {
  const model = create_model();
  const batch_attempts = [];
  let wasm_loads = 0;
  let individual_attempts = 0;
  model.active_config_key = 'webgpu_auto';
  model.use_gpu = true;
  model.has_gpu = true;
  model.embed_prepared_batch = async () => {
    batch_attempts.push(model.active_config_key);
    throw new Error(
      model.active_config_key.includes('webgpu')
        ? 'GPU device lost'
        : 'WASM batch failed',
    );
  };
  model.load_wasm_pipeline = async () => {
    wasm_loads += 1;
    model.use_gpu = false;
    model.has_gpu = false;
    model.pipeline = async () => [];
    model.active_config_key = 'wasm_auto';
  };
  model.retry_items_individually = async (batch) => {
    individual_attempts += 1;
    return Array.from(batch, () => ({
      vec: new Float32Array([1, 2, 3]),
      tokens: 1,
    }));
  };

  const batch = [{ embed_input: 'first' }];
  await model.process_batch(batch);
  await model.process_batch(batch);

  assert.deepEqual(batch_attempts, ['webgpu_auto', 'wasm_auto', 'wasm_auto']);
  assert.equal(wasm_loads, 1);
  assert.equal(individual_attempts, 2);
});

test('WebGPU recovery attempts WASM once and propagates load failure', async () => {
  const model = create_model();
  let wasm_loads = 0;
  model.active_config_key = 'webgpu_auto';
  model.embed_prepared_batch = async () => {
    throw new Error('GPU device lost');
  };
  model.load_wasm_pipeline = async () => {
    wasm_loads += 1;
    model.use_gpu = false;
    model.has_gpu = false;
    throw new Error('WASM load failed');
  };

  await assert.rejects(() => model.process_batch([{ embed_input: 'first' }]), { message: 'WASM load failed' });
  assert.equal(wasm_loads, 1);
  assert.equal(model.use_gpu, false);
});

test('default profile preserves unprefixed mean-pooling behavior', async () => {
  const model = create_model();
  let received_inputs;
  let received_options;
  model.pipeline = async (inputs, options) => {
    received_inputs = inputs;
    received_options = options;
    return inputs.map(() => ({ data: [1, 2, 3] }));
  };

  await model.embed_prepared_batch([
    { embed_input: 'find this', purpose: 'query' },
    { embed_input: 'stored note', purpose: 'document' },
  ]);

  assert.deepEqual(Array.from(received_inputs), ['find this', 'stored note']);
  assert.deepEqual({ ...received_options }, {
    pooling: 'mean',
    normalize: true,
  });
});

test('Snowflake profile applies the query instruction and CLS pooling', async () => {
  const model = create_model({
    pooling: 'cls',
    normalize: true,
    query_prefix: 'Represent this sentence for searching relevant passages: ',
    document_prefix: '',
  });
  let received_inputs;
  let received_options;
  model.pipeline = async (inputs, options) => {
    received_inputs = inputs;
    received_options = options;
    return inputs.map(() => ({ data: [1, 2, 3] }));
  };

  await model.embed_prepared_batch([
    { embed_input: 'find this', purpose: 'query' },
    { embed_input: 'stored note', purpose: 'document' },
  ]);

  assert.deepEqual(Array.from(received_inputs), [
    'Represent this sentence for searching relevant passages: find this',
    'stored note',
  ]);
  assert.deepEqual({ ...received_options }, {
    pooling: 'cls',
    normalize: true,
  });
});

test('E5 profile applies query and passage prefixes during individual retry', async () => {
  const model = create_model({
    pooling: 'mean',
    normalize: true,
    query_prefix: 'query: ',
    document_prefix: 'passage: ',
  });
  const received_inputs = [];
  model.pipeline = async (input) => {
    received_inputs.push(input);
    return [{ data: [1, 2, 3] }];
  };

  await model.retry_items_individually([
    { embed_input: 'find this', purpose: 'query' },
    { embed_input: 'stored note', purpose: 'document' },
  ]);

  assert.deepEqual(received_inputs, [
    'query: find this',
    'passage: stored note',
  ]);
});

test('missing purpose uses document semantics before token counting', async () => {
  const model = create_model({ document_prefix: 'passage: ' });
  const counted_inputs = [];
  model.tokenizer = async (input) => {
    counted_inputs.push(input);
    return {
      input_ids: {
        data: new Array(input.length).fill(0),
      },
    };
  };

  const prepared = await model.prepare_input('stored note');

  assert.equal(prepared.text, 'passage: stored note');
  assert.deepEqual(counted_inputs, ['passage: stored note']);
});

test('unsupported purpose fails explicitly', async () => {
  const model = create_model();

  await assert.rejects(() => model.prepare_input('stored note', 'classification'), { message: 'Unsupported embedding purpose: classification' });
});
