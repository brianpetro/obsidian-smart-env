import test from 'node:test';
import assert from 'node:assert/strict';

import {
  build_suggest_scope_items,
  should_handle_arrow_left
} from './smart_fuzzy_suggest_utils.js';

test('build_suggest_scope_items filters missing handlers and uses display_name', () => {
  const updates = [];
  const modal = {
    inputEl: { focus() {} },
    env: {
      config: {
        actions: {
          add_sources: { display_name: 'Add sources' },
          missing_handler: { display_name: 'Missing' },
        },
      },
    },
    item_or_collection: {
      actions: {
        add_sources() {},
      },
    },
    update_suggestions(action_key) {
      updates.push(action_key);
    },
  };

  const result = build_suggest_scope_items(modal, {
    action_keys: ['add_sources', 'missing_handler'],
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].display, 'Add sources');
  result[0].select_action();
  assert.deepEqual(updates, ['add_sources']);
});

test('build_suggest_scope_items dedupes keys and falls back to key label', () => {
  const modal = {
    env: {
      config: {
        actions: {},
      },
    },
    item_or_collection: {
      actions: {
        alpha() {},
        beta() {},
      },
    },
    update_suggestions() {},
  };

  const result = build_suggest_scope_items(modal, {
    action_keys: ['alpha', 'alpha', 'beta'],
  });

  assert.deepEqual(
    result.map((item) => item.display),
    ['alpha', 'beta'],
  );
});

test('should_handle_arrow_left returns false when input has text and is focused', () => {
  const input_el = {};
  const modal = { inputEl: input_el };

  const result = should_handle_arrow_left(modal, {
    event_target: input_el,
    input_value: 'has text',
  });

  assert.equal(result, false);
});

test('should_handle_arrow_left returns true when input is empty', () => {
  const input_el = {};
  const modal = { inputEl: input_el };

  const result = should_handle_arrow_left(modal, {
    event_target: input_el,
    input_value: '',
  });

  assert.equal(result, true);
});

test('should_handle_arrow_left returns true when target is not input', () => {
  const input_el = {};
  const modal = { inputEl: input_el };

  const result = should_handle_arrow_left(modal, {
    event_target: {},
    input_value: 'value',
  });

  assert.equal(result, true);
});