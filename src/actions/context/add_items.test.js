import test from 'node:test';
import assert from 'node:assert/strict';
import { context_add_items } from './add_items.js';

test('context_add_items returns false for missing or empty items', t => {
  const scope = { add_items: t.mock.fn() };

  assert.equal(context_add_items.call(scope), false);
  assert.equal(context_add_items.call(scope, { items: [] }), false);
  assert.equal(context_add_items.call(scope, { items: 'A.md' }), false);
  assert.equal(scope.add_items.mock.callCount(), 0);
});

test('context_add_items delegates one complete batch and preserves the result', () => {
  const items = [
    'A.md',
    { key: 'A.md#Heading' },
  ];
  const expected_result = { accepted: 2 };
  let received_items = null;
  const scope = {
    add_items(next_items) {
      received_items = next_items;
      return expected_result;
    },
  };

  const result = context_add_items.call(scope, { items });

  assert.equal(received_items, items);
  assert.equal(result, expected_result);
});
