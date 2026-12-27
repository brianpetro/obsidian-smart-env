import test from 'node:test';
import assert from 'node:assert/strict';
import { SmartContexts } from '../collections/smart_contexts.js';
import { create_context } from '../../test/_smart_context.mjs';

test('add_item allows block when parent source is not included', () => {
  const ctx = create_context();

  ctx.add_item('notes/a.md#Heading');

  assert.equal('notes/a.md#Heading' in ctx.data.context_items, true);
  assert.equal('notes/a.md' in ctx.data.context_items, false);
  assert.partialDeepStrictEqual(ctx.data.context_items['notes/a.md#Heading'], {
    key: 'notes/a.md#Heading',
    kind: 'block',
    source_path: 'notes/a.md',
    subpath: 'Heading',
  });
});

test('add_item preserves explicit folder kind and treats extensionless paths as sources', () => {
  const ctx = create_context();

  ctx.add_item('README');
  ctx.add_item({
    key: 'archive.md',
    folder: true,
  });

  assert.partialDeepStrictEqual(ctx.data.context_items.README, {
    key: 'README',
    kind: 'source',
    source_path: 'README',
  });
  assert.partialDeepStrictEqual(ctx.data.context_items['archive.md'], {
    key: 'archive.md',
    kind: 'folder',
    source_path: 'archive.md',
  });
});

test('add_item removes redundant block descendants when parent source is added', () => {
  const ctx = create_context({
    'notes/a.md#Heading': {},
    'notes/a.md#Heading#{1}': {},
    'notes/a.md2#Heading': {},
    'notes/b.md#Heading': {},
  });

  ctx.add_item('notes/a.md');

  assert.equal('notes/a.md' in ctx.data.context_items, true);
  assert.equal('notes/a.md#Heading' in ctx.data.context_items, false);
  assert.equal('notes/a.md#Heading#{1}' in ctx.data.context_items, false);
  assert.equal('notes/a.md2#Heading' in ctx.data.context_items, true);
  assert.equal('notes/b.md#Heading' in ctx.data.context_items, true);
});

test('add_item preserves hierarchical named-context identity', () => {
  const source_ctx = create_context({
    'Repo/+mono': {
      key: 'Repo/+mono',
      kind: 'named_context',
      named_context: true,
    },
  });

  source_ctx.add_item('Repo');

  assert.equal('Repo/+mono' in source_ctx.data.context_items, true);
  assert.equal('Repo' in source_ctx.data.context_items, true);

  const named_ctx = create_context({
    'Repo/a.md': {
      key: 'Repo/a.md',
      kind: 'source',
      source_path: 'Repo/a.md',
    },
  });

  named_ctx.add_item({
    key: 'Repo',
    kind: 'named_context',
    named_context: true,
  });

  assert.equal('Repo/a.md' in named_ctx.data.context_items, true);
  assert.equal('Repo' in named_ctx.data.context_items, true);
});

// THIS SCENARIO SHOULD NOT HAPPEN (IF SOURCE IS INCLUDED THEN ALL BLOCKS ARE INCLUDED)
// HAPPENS WHEN ADDING BLOCKS THEN SUBSEQUENTLY ADDING SOURCE ITEM
test('remove_by_path removes direct source and nested heading descendants', () => {
  const ctx = create_context({
    'notes/a.md': {},
    'notes/a.md#Heading': {},
    'notes/a.md#Heading{1}': {},
    'notes/b.md': {},
  });

  ctx.remove_by_path('notes/a.md');

  assert.equal('notes/a.md' in ctx.data.context_items, false);
  assert.equal('notes/a.md#Heading' in ctx.data.context_items, false);
  assert.equal('notes/a.md#Heading{1}' in ctx.data.context_items, false);
  assert.equal('notes/b.md' in ctx.data.context_items, true);
});

test('remove_by_path removes descendant blocks when parent source is not directly included', () => {
  const ctx = create_context({
    'notes/a.md#Heading': {},
    'notes/a.md#Heading{1}': {},
    'notes/b.md': {},
  });

  ctx.remove_by_path('notes/a.md');

  assert.equal('notes/a.md#Heading' in ctx.data.context_items, false);
  assert.equal('notes/a.md#Heading{1}' in ctx.data.context_items, false);
  assert.equal('notes/b.md' in ctx.data.context_items, true);
});

test('remove_by_path preserves hierarchical named-context identity', () => {
  const ctx = create_context({
    'Repo/+mono': {
      key: 'Repo/+mono',
      kind: 'named_context',
      named_context: true,
    },
    'Repo/a.md': {
      key: 'Repo/a.md',
      kind: 'source',
      source_path: 'Repo/a.md',
    },
  });

  const removed_keys = ctx.remove_by_path('Repo', { folder: true });

  assert.deepEqual(removed_keys, ['Repo/a.md']);
  assert.equal('Repo/+mono' in ctx.data.context_items, true);
  assert.equal('Repo/a.md' in ctx.data.context_items, false);
});

// Core does not mutate or promote named-context children. The UI disables these
// remove controls and directs users to open the source named context instead.
test('remove_by_path does not promote named context children in Core', () => {
  const ctx = create_context({
    'named_ctx': { named_context: true, context_items: {
      'notes/a.md': {},
      'notes/b.md': {},
    }},
    'other/c.md': {},
  });

  const removed_keys = ctx.remove_by_path('notes/a.md');

  assert.deepEqual(removed_keys, []);
  assert.equal('named_ctx' in ctx.data.context_items, true);
  assert.equal('notes/a.md' in ctx.data.context_items, false);
  assert.equal('notes/b.md' in ctx.data.context_items, false);
  assert.equal('other/c.md' in ctx.data.context_items, true);
});

test('missing item warnings debounce and their action removes the referenced item', async () => {
  const missing_key = 'external:../missing-file.md';
  const ctx = create_context({ [missing_key]: { key: missing_key }, 'Keep.md': {} });
  ctx.data.key = 'Note.md#codeblock';
  const warnings = [];
  ctx.emit_warning_event = (event_key, payload) => warnings.push({ event_key, payload });

  ctx.emit_missing_context_item_event(missing_key, new Error('first failure'), { debounce_ms: 5 });
  ctx.emit_missing_context_item_event(missing_key, new Error('second failure'), { debounce_ms: 5 });
  await new Promise(resolve => setTimeout(resolve, 25));

  assert.equal(warnings.length, 1);
  const { event_key, payload } = warnings[0];
  assert.equal(event_key, 'smart_context:missing_item');
  assert.equal(payload.missing_key, missing_key);
  assert.equal(payload.error, 'Error: second failure');
  assert.equal(payload.btn_event_key, 'smart_contexts:remove_missing_item');
  assert.deepEqual(payload.btn_event_payload, {
    collection_key: 'smart_contexts',
    item_key: ctx.key,
    missing_key,
  });

  const events = [];
  ctx.emit_event = key => events.push(key);
  const contexts = { get: key => key === ctx.key ? ctx : null };
  assert.equal(SmartContexts.prototype.remove_missing_item.call(contexts, payload.btn_event_payload), true);
  assert.deepEqual(Object.keys(ctx.data.context_items), ['Keep.md']);
  assert.ok(events.includes('context:missing_item_removed'));
});

test('add_item never persists legacy exclusion metadata', () => {
  const ctx = create_context();

  ctx.add_item({
    key: 'notes/a.md',
    exclude: true,
  });

  assert.equal('notes/a.md' in ctx.data.context_items, true);
  assert.equal(Object.prototype.hasOwnProperty.call(
    ctx.data.context_items['notes/a.md'],
    'exclude',
  ), false);
});

for (const folder_first of [false, true]) {
  test(`remove_by_paths preserves duplicate folder metadata with folder first: ${folder_first}`, () => {
    const ctx = create_context({
      'notes/branch/a.md': {},
      'notes/branch/a.md#Heading': {},
      'notes/branch/a.md{1}': {},
      'notes/branchish/b.md': {},
      'notes/branch/Named': { named_context: true },
      'external:notes/branch/a.md': {},
    });
    const events = [];
    let saves = 0;
    ctx.emit_event = (event, payload) => events.push({ event, payload });
    ctx.queue_save = () => { saves += 1; };
    const weak_target = { path: 'notes/branch/' };
    const folder_target = { path: 'notes/branch', folder: true };
    const targets = folder_first ? [folder_target, weak_target] : [weak_target, folder_target];

    const removed = ctx.remove_by_paths(targets);

    assert.deepEqual(removed, [
      'notes/branch/a.md', 'notes/branch/a.md#Heading', 'notes/branch/a.md{1}',
    ]);
    assert.deepEqual(Object.keys(ctx.data.context_items), [
      'notes/branchish/b.md', 'notes/branch/Named', 'external:notes/branch/a.md',
    ]);
    assert.equal(saves, 1);
    assert.equal(events.length, 1);
    assert.equal(events[0].payload.folder, true);
    assert.deepEqual(events[0].payload.removed_keys, [folder_first ? 'notes/branch' : 'notes/branch/']);
    assert.deepEqual(ctx.remove_by_paths(targets), []);
    assert.equal(saves, 1);
    assert.equal(events.length, 1);
  });
}
