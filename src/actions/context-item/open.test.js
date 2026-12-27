import test from 'node:test';
import assert from 'node:assert/strict';
import { menus } from './open.js';

test('Open item menu defers to the source menu for source-backed items', () => {
  const menu_spec = menus['context_item:action_menu'];

  assert.equal(menu_spec.when.call({ scope: { item_ref: null } }), true);
  assert.equal(menu_spec.when.call({
    scope: {
      item_ref: { key: 'Notes/Plan.md' },
    },
  }), false);
});
