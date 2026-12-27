import test from 'node:test';
import assert from 'node:assert/strict';
import { pre_process } from './pre_process.js';
import { collection_tool_action_schemas } from '../../utils/collection_tool_action_schemas.js';
import {
  action_scope,
  input_schema,
  lookup_list_get_results,
  output_schema,
  project_lookup_list_request,
  project_lookup_list_result,
  tool,
} from './get_results.js';
import { LookupLists } from '../../collections/lookup_lists.js';

function create_lookup_lists_fixture() {
  class TestLookupList {
    constructor(env, data) {
      this.env = env;
      this.data = data;
    }

    get key() {
      return this.data.key;
    }
  }

  const env = { smart_sources: {}, smart_blocks: {} };
  const lookup_lists = Object.create(LookupLists.prototype);
  lookup_lists.env = env;
  lookup_lists.items = {};
  lookup_lists._item_type = TestLookupList;
  env.lookup_lists = lookup_lists;
  Object.defineProperty(lookup_lists, 'results_collection_key', { value: 'smart_sources', configurable: true });

  return {
    env,
    lookup_lists,
  };
}

test('lookup_list_get_results uses query input and does not mutate caller params', async () => {
  const { env } = create_lookup_lists_fixture();
  const params = Object.freeze({ query: 'semantic lookup' });
  const expected_results = [{ item: { key: 'Notes/Result.md' }, score: 0.91 }];
  let received_params;
  const scope = {
    env,
    settings: {},
    async get_results(next_params) {
      received_params = next_params;
      return expected_results;
    },
  };
  assert.equal(await lookup_list_get_results.call(scope, params), expected_results);
  assert.notEqual(received_params, params);
  assert.deepEqual(received_params, {
    query: params.query,
    results_collection_key: 'smart_sources',
    limit: 20,
    embed_request: { embed_input: params.query, purpose: 'query' },
  });
});

for (const action_key of ['lookup_list_get_results_hyde', 'lookup_list_get_results_missing']) {
  test(`lookup ignores the obsolete strategy setting: ${action_key}`, async t => {
    const { env } = create_lookup_lists_fixture();
    const results = [];
    const scope = {
      env,
      settings: { get_results_action_key: action_key },
      actions: { [action_key]: t.mock.fn() },
      async get_results(params) {
        assert.deepEqual(params.embed_request, { embed_input: 'query', purpose: 'query' });
        return results;
      },
    };
    assert.equal(await lookup_list_get_results.call(scope, { query: 'query' }), results);
    assert.equal(scope.actions[action_key].mock.callCount(), 0);
  });
}

test('project_lookup_list_request creates a fresh unregistered scope', () => {
  const {
    env,
    lookup_lists,
  } = create_lookup_lists_fixture();

  const filter = {
    exclude_keys: ['Notes/Ignored.md'],
    key_starts_with: 'Notes/',
  };
  const first = project_lookup_list_request(
    {
      query: '  project alpha  ',
      limit: 8,
      results_collection_key: 'smart_blocks',
      filter,
      include_content: true,
    },
    { env },
  );
  const second = project_lookup_list_request(
    {
      query: 'project alpha',
    },
    { env },
  );

  assert.deepEqual(first.params, {
    query: 'project alpha',
    limit: 8,
    results_collection_key: 'smart_blocks',
    filter,
  });
  assert.equal(first.scope.data.query, 'project alpha');
  assert.notEqual(first.scope, second.scope);
  assert.deepEqual(lookup_lists.items, {});

  const registered = lookup_lists.new_item({
    query: 'project alpha',
  });
  const registered_items = { ...lookup_lists.items };
  const third = project_lookup_list_request(
    {
      query: 'project alpha',
    },
    { env },
  );

  assert.notEqual(third.scope, registered);
  assert.deepEqual(lookup_lists.items, registered_items);
});

test('project_lookup_list_result returns the stable public payload', async () => {
  const scope = {
    key: '2026-08-20+alpha',
    data: {
      query: 'project alpha',
    },
  };
  const raw_results = [
    {
      item: {
        key: 'Notes/Alpha.md',
        collection_key: 'smart_sources',
      },
      score: 0.9,
    },
  ];

  assert.deepEqual(
    await project_lookup_list_result(
      raw_results,
      {
        scope,
        params: {
          query: 'project alpha',
        },
      },
    ),
    {
      ok: true,
      key: '2026-08-20+alpha',
      query: 'project alpha',
      total: 1,
      results: [
        {
          key: 'Notes/Alpha.md',
          collection_key: 'smart_sources',
          score: 0.9,
        },
      ],
    },
  );
  assert.equal(raw_results[0].item.key, 'Notes/Alpha.md');
});

test('project_lookup_list_result includes item content when requested', async () => {
  let read_count = 0;
  const scope = {
    key: '2026-08-20+alpha',
    data: {
      query: 'project alpha',
    },
  };
  const raw_results = [
    {
      item: {
        key: 'Notes/Alpha.md#Summary',
        collection_key: 'smart_blocks',
        async read() {
          read_count += 1;
          return '## Summary\n\nLookup content.';
        },
      },
      score: 0.9,
    },
  ];

  const result = await project_lookup_list_result(
    raw_results,
    {
      scope,
      request: {
        include_content: true,
      },
      params: {
        query: 'project alpha',
      },
    },
  );

  assert.equal(read_count, 1);
  assert.deepEqual(result.results[0], {
    key: 'Notes/Alpha.md#Summary',
    collection_key: 'smart_blocks',
    score: 0.9,
    content: '## Summary\n\nLookup content.',
  });
});

test('lookup tool metadata targets LookupList and clears the direct schema', () => {
  const filter_schema = input_schema.properties.filter;

  assert.equal(filter_schema, collection_tool_action_schemas.filter);
  assert.equal(
    input_schema.properties.limit,
    collection_tool_action_schemas.limit,
  );
  assert.equal(
    input_schema.properties.results_collection_key,
    collection_tool_action_schemas.results_collection_key,
  );
  assert.equal(input_schema.properties.limit.type, 'integer');
  assert.equal(input_schema.properties.limit.minimum, 1);
  assert.deepEqual(input_schema.properties.results_collection_key.enum, [
    'smart_sources',
    'smart_blocks',
  ]);
  assert.equal(filter_schema.type, 'object');
  assert.equal(filter_schema.additionalProperties, false);
  assert.deepEqual(Object.keys(filter_schema.properties), [
    'exclude_key',
    'exclude_keys',
    'exclude_key_starts_with',
    'exclude_key_starts_with_any',
    'exclude_key_includes',
    'exclude_key_includes_any',
    'exclude_key_ends_with',
    'exclude_key_ends_with_any',
    'key_ends_with',
    'key_starts_with',
    'key_starts_with_any',
    'key_includes',
    'key_includes_any',
    'frontmatter',
  ]);
  assert.equal(filter_schema.properties.exclude_keys.items.type, 'string');
  assert.deepEqual(
    filter_schema.properties.frontmatter.properties.include
      .items.properties.value.type,
    ['string', 'null'],
  );
  assert.deepEqual(action_scope, {
    type: 'item',
    collection_key: 'lookup_lists',
    item_arg: 'key',
  });
  assert.equal(output_schema, null);
  assert.equal(tool.project_request, project_lookup_list_request);
  assert.equal(tool.project_result, project_lookup_list_result);
  assert.deepEqual(tool.input_schema.anyOf, [{ required: ['query'] }, { required: ['hypothetical_document'] }]);
  for (const key of ['embed_request', 'score_algo_key', 'score_settings']) {
    assert.equal(Object.hasOwn(input_schema.properties, key), false);
    assert.equal(Object.hasOwn(tool.input_schema.properties, key), false);
  }
  assert.equal(tool.input_schema.properties.limit, input_schema.properties.limit);
  assert.equal(
    tool.input_schema.properties.results_collection_key,
    input_schema.properties.results_collection_key,
  );
  assert.equal(tool.input_schema.properties.filter, filter_schema);
  assert.deepEqual(input_schema.properties.hypothetical_document.required, ['path', 'content']);
  assert.equal(input_schema.properties.hypothetical_document.additionalProperties, false);
  assert.equal(
    tool.input_schema.properties.hypothetical_document,
    input_schema.properties.hypothetical_document,
  );
  assert.equal(tool.input_schema.properties.include_content.type, 'boolean');
  assert.equal(
    tool.output_schema.properties.results.items.properties.content.type,
    'string',
  );
  assert.deepEqual(tool.output_schema.required, [
    'ok',
    'key',
    'total',
    'results',
  ]);
});

test('Lookup preprocessing pins similarity and ignores stored/explicit algorithm settings', async () => {
  const scope = {
    settings: { score_algo_key: 'chat_rank', actions: { chat_rank: { weight: 3 } } },
    env: { smart_sources: { embed_model: { async embed() { return { vec: [1, 0] }; } } } },
  };
  const params = { query: 'project', score_algo_key: 'chat_rank', score_settings: { weight: 8 } };
  await pre_process.call(scope, params);
  assert.equal(params.score_algo_key, 'similarity');
  assert.deepEqual(params.score_settings, {});
});

test('project_lookup_list_request validates hypothetical_document against the effective result collection', () => {
  const { env, lookup_lists } = create_lookup_lists_fixture();
  env.smart_sources = {};
  env.smart_blocks = {};
  Object.defineProperty(lookup_lists, 'results_collection_key', {
    value: 'smart_sources',
    configurable: true,
  });

  const projected = project_lookup_list_request({
    query: '  project alpha  ',
    results_collection_key: 'smart_blocks',
    hypothetical_document: {
      path: ' Notes/Alpha.md#Summary ',
      content: '  ## Summary\nBody\n',
    },
  }, { env });

  assert.deepEqual(projected.params, {
    query: 'project alpha',
    results_collection_key: 'smart_blocks',
    hypothetical_document: {
      path: 'Notes/Alpha.md#Summary',
      content: '  ## Summary\nBody\n',
    },
  });
  assert.equal(Object.hasOwn(projected.scope.data, 'hypothetical_document'), false);

  delete env.smart_blocks;
  const fallback = project_lookup_list_request({
    query: 'project alpha',
    results_collection_key: 'smart_blocks',
    hypothetical_document: {
      path: ' Notes/Alpha.md ',
      content: 'Summary',
    },
  }, { env });
  assert.equal(fallback.params.results_collection_key, 'smart_sources');
  assert.equal(fallback.params.hypothetical_document.path, 'Notes/Alpha.md');

  assert.throws(() => project_lookup_list_request({
    query: 'project alpha',
    hypothetical_document: { path: 'Notes/Alpha.md', content: ' ' },
  }, { env }), Error);
});

test('Lookup preprocessing defaults to the original query embedding', async () => {
  const query = '  project decisions  ';
  const embed_requests = [];
  const embedding = { vec: [1, 0] };
  const scope = {
    env: {
      smart_sources: {
        embed_model: {
          async embed(request) {
            embed_requests.push(request);
            return embedding;
          },
        },
      },
    },
  };
  const params = { query };

  assert.equal(await pre_process.call(scope, params), params);
  assert.deepEqual(embed_requests, [{ embed_input: query, purpose: 'query' }]);
  assert.equal(params.query, query);
  assert.deepEqual(params.to_item, embedding);
  assert.notEqual(params.to_item, embedding);
  assert.equal(params.score_algo_key, 'similarity');
  assert.deepEqual(params.score_settings, {});
});

for (const purpose of ['query', 'document']) {
  test(`Lookup preprocessing honors a complete ${purpose} override without changing query identity`, async () => {
    const embed_request = Object.freeze({
      embed_input: 'Projects > Alpha:\n  A decision record.\n',
      purpose,
    });
    const scope = {
      env: {
        smart_sources: {
          embed_model: {
            async embed(request) {
              assert.equal(request, embed_request);
              return { vec: [0, 1] };
            },
          },
        },
      },
    };
    const params = { query: 'original query', embed_request };

    await pre_process.call(scope, params);
    assert.equal(params.query, 'original query');
    assert.equal(params.embed_request, embed_request);
    assert.deepEqual(params.to_item.vec, [0, 1]);
  });
}

test('Lookup preprocessing rejects incomplete or invalid embedding overrides before calling the model', async t => {
  const embed = t.mock.fn();
  const scope = { env: { smart_sources: { embed_model: { embed } } } };
  for (const embed_request of [
    null,
    {},
    { embed_input: 'document' },
    { purpose: 'document' },
    { embed_input: '', purpose: 'document' },
    { embed_input: ' \n ', purpose: 'document' },
    { embed_input: 123, purpose: 'document' },
    { embed_input: 'document', purpose: 'classification' },
  ]) {
    await assert.rejects(() => pre_process.call(scope, {
      query: 'original query',
      embed_request,
    }), { message: 'Invalid embed_request provided to lookup list.' });
  }
  assert.equal(embed.mock.callCount(), 0);
});

test('Lookup preprocessing allows a query-free document but still requires an embed model', async () => {
  const embed_request = { embed_input: 'document', purpose: 'document' };
  const params = { embed_request };
  await pre_process.call({ env: { smart_sources: { embed_model: {
    async embed(request) { assert.equal(request, embed_request); return { vec: [0, 1] }; },
  } } } }, params);
  assert.equal(Object.hasOwn(params, 'query'), false);
  assert.deepEqual(params.to_item.vec, [0, 1]);
  await assert.rejects(() => pre_process.call({ env: { smart_sources: {} } }, {
    embed_request,
  }), { message: 'No embed model available in environment for lookup list.' });
  await assert.rejects(() => pre_process.call({ env: {} }, { query: ' ' }), {
    message: 'Invalid or empty query provided to lookup list.',
  });
});

test('Lookup preprocessing propagates embedding errors without a scoring target', async () => {
  const error = new Error('Embedding failed.');
  const scope = {
    env: {
      smart_sources: { embed_model: { async embed() { throw error; } } },
    },
  };
  const params = {
    query: 'original query',
    embed_request: { embed_input: 'document', purpose: 'document' },
  };

  await assert.rejects(() => pre_process.call(scope, params), err => err === error);
  assert.equal(Object.hasOwn(params, 'to_item'), false);
  assert.equal(params.query, 'original query');
});

for (const request of [
  {},
  { query: '' },
  { query: '  ', hypothetical_document: { path: 'Doc.md', content: 'Content' } },
  { query: 12 },
  { query: 'x', limit: 0 },
  { query: 'x', limit: 1.5 },
  { query: 'x', results_collection_key: 'chat_threads' },
  { hypothetical_document: null },
  { hypothetical_document: { path: 'Doc.md', content: ' ' } },
  { hypothetical_document: { path: 'Doc.md', content: 'Body', extra: true } },
]) {
  test(`Lookup rejects invalid supplied input: ${JSON.stringify(request)}`, () => {
    const { env } = create_lookup_lists_fixture();
    assert.throws(() => project_lookup_list_request(request, { env }), Error);
  });
}

test('Document-only projection creates distinct detached scopes without fabricating a query', async () => {
  const { env, lookup_lists } = create_lookup_lists_fixture();
  const hypothetical_document = { path: 'Notes/Alpha.md', content: 'Body' };
  const first = project_lookup_list_request({ hypothetical_document }, { env });
  const second = project_lookup_list_request({ hypothetical_document: { ...hypothetical_document, content: 'Other body' } }, { env });
  assert.notEqual(first.scope.key, second.scope.key);
  assert.equal(Object.hasOwn(first.params, 'query'), false);
  assert.equal(Object.hasOwn(first.scope.data, 'query'), false);
  assert.equal(Object.hasOwn(first.scope.data, 'hypothetical_document'), false);
  assert.deepEqual(lookup_lists.items, {});
  const result = await project_lookup_list_result([], { scope: first.scope, params: first.params });
  assert.deepEqual(result, { ok: true, key: first.scope.key, total: 0, results: [] });
  assert.equal(JSON.stringify(first.scope.data).includes('Body'), false);
});


test('Direct and projected Lookup requests drop presenter and retired scoring fields', async () => {
  const { env } = create_lookup_lists_fixture();
  const request = {
    query: '  intent  ', limit: 4, results_collection_key: 'smart_sources',
    filter: { key_starts_with: 'Notes/' },
    view: {}, app: {}, workspace: {}, container: {}, is_current: () => true,
    score_algo_key: 'chat_rank', score_settings: { weight: 9 }, include_content: true,
    embed_request: { embed_input: 'override', purpose: 'document' },
  };
  const projected = project_lookup_list_request(request, { env });
  assert.deepEqual(projected.params, {
    query: 'intent', limit: 4, results_collection_key: 'smart_sources', filter: request.filter,
  });
  const calls = [];
  const scope = { env, settings: {}, async get_results(params) { calls.push(params); return []; } };
  await lookup_list_get_results.call(scope, request);
  await lookup_list_get_results.call(scope, projected.params);
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[0], {
    ...projected.params, embed_request: { embed_input: 'intent', purpose: 'query' },
  });
});
