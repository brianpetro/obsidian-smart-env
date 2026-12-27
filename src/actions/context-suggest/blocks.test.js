import test from 'node:test';
import assert from 'node:assert/strict';
import { context_suggest_blocks } from './blocks.js';

function create_context() {
  const added_items = [];
  const ctx = {
    env: {
      smart_blocks: {
        items: {
          second: { key: 'notes/a.md#Second', lines: [10, 15] },
          first: { key: 'notes/a.md#First', lines: [1, 9] },
        },
      },
    },
    add_item: (key) => added_items.push(key),
  };
  return { ctx, added_items };
}

test('context_suggest_blocks keeps block ordering and single-item additions', () => {
  const { ctx, added_items } = create_context();
  const suggestions = context_suggest_blocks.call(ctx);

  assert.deepEqual(suggestions.map((suggestion) => suggestion.key), [
    'notes/a.md#First',
    'notes/a.md#Second',
  ]);
  suggestions[0].select_action();
  assert.deepEqual(added_items, ['notes/a.md#First']);
});

test('context_suggest_blocks back-navigation uses the canonical mode setter', async () => {
  const { ctx } = create_context();
  const calls = [];
  const notes = [{ key: 'notes/a.md' }];
  const modal = {
    set_active_source_mode(action_key) {
      calls.push(action_key);
      return Promise.resolve(notes);
    },
    update_suggestions() {
      calls.push('update_suggestions');
    },
  };

  const [suggestion] = context_suggest_blocks.call(ctx);
  assert.equal(await suggestion.arrow_left_action({ modal }), notes);
  assert.deepEqual(calls, ['context_suggest_sources']);
});

test('context_suggest_blocks back-navigation supports the legacy presenter', async () => {
  const { ctx } = create_context();
  const calls = [];
  const notes = [{ key: 'notes/a.md' }];
  const modal = {
    update_suggestions(action_key) {
      calls.push(action_key);
      return Promise.resolve(notes);
    },
  };

  const [suggestion] = context_suggest_blocks.call(ctx);
  assert.equal(await suggestion.arrow_left_action({ modal }), notes);
  assert.deepEqual(calls, ['context_suggest_sources']);
});
