import test from 'node:test';
import assert from 'node:assert/strict';
import { create_context } from '../../test/_smart_context.mjs';
import { context_add_items } from './context/add_items.js';
import { menus as open_menus } from './context-item/open.js';
import { context_item_remove, menus as remove_menus } from './context-item/remove.js';

test('context_add_items ignores invalid input and delegates one complete batch', t => {
  const items = ['A.md', { key: 'A.md#Heading' }];
  const result = { accepted: 2 };
  const add_items = t.mock.fn(() => result);
  const scope = { add_items };

  assert.equal(context_add_items.call(scope), false);
  assert.equal(context_add_items.call(scope, { items: [] }), false);
  assert.equal(context_add_items.call(scope, { items: 'A.md' }), false);
  assert.equal(add_items.mock.callCount(), 0);
  assert.equal(context_add_items.call(scope, { items }), result);
  assert.equal(add_items.mock.callCount(), 1);
  assert.equal(add_items.mock.calls[0].arguments[0], items);
});

test('Open item menu defers to the source menu for source-backed items', () => {
  const menu = open_menus['context_item:action_menu'];
  assert.equal(menu.when.call({ scope: { item_ref: null } }), true);
  assert.equal(menu.when.call({ scope: { item_ref: { key: 'Notes/Plan.md' } } }), false);
});

test('standalone removal uses the originating collection instead of a changed environment owner', async () => {
  const owner = create_context({ 'notes/a.md#Heading': {}, 'notes/b.md': {} });
  const other = create_context({ 'notes/a.md': {} });
  const item = {
    key: 'notes/a.md',
    context_items: { smart_context: owner },
    collection: { smart_context: other },
  };

  assert.equal(await context_item_remove.call(item, { smart_context: other }), true);
  assert.deepEqual(Object.keys(owner.data.context_items), ['notes/b.md']);
  assert.equal('notes/a.md' in other.data.context_items, true);
  assert.equal(await context_item_remove.call(item), false);
});

for (const param_key of ['smart_context', 'ctx']) {
  test(`standalone removal uses explicit ${param_key} before the environment collection`, async () => {
    const owner = create_context({ 'notes/a.md#Heading': {} });
    const other = create_context({ 'notes/a.md': {} });
    const item = { key: 'notes/a.md', collection: { smart_context: other } };

    assert.equal(await context_item_remove.call(item, { [param_key]: owner }), true);
    assert.deepEqual(owner.data.context_items, {});
    assert.equal('notes/a.md' in other.data.context_items, true);
  });
}

test('standalone removal retains the collection fallback and reports unmatched paths as no-ops', async () => {
  const owner = create_context({ 'notes/a.md': {}, 'notes/a.md{1}': {} });
  const item = { key: 'notes/a.md', collection: { smart_context: owner } };

  assert.equal(await context_item_remove.call(item), true);
  assert.deepEqual(owner.data.context_items, {});
  assert.equal(await context_item_remove.call(item), false);
});

for (const { name, data = {}, params = {}, folder } of [
  { name: 'explicit folder target', params: { folder: true }, folder: true },
  { name: 'stored folder flag', data: { folder: true }, folder: true },
  { name: 'canonical folder kind', data: { kind: 'folder' }, folder: true },
  { name: 'legacy folder provenance', data: { folder: 'notes' }, folder: false },
  { name: 'canonical folder provenance', data: { from_folder: 'notes' }, folder: false },
]) {
  test(`standalone removal passes ${name} correctly`, async () => {
    const calls = [];
    const owner = {
      remove_by_path(key, options) {
        calls.push({ key, options });
        return [key];
      },
    };
    const item = { key: 'notes/branch', data, context_items: { smart_context: owner } };

    assert.equal(await context_item_remove.call(item, params), true);
    assert.deepEqual(calls, [{ key: item.key, options: { folder } }]);
  });
}

test('standalone removal does not fall back to direct deletion without semantic support', async t => {
  const remove_item = t.mock.fn();
  const item = { key: 'notes/a.md', collection: { smart_context: { remove_item } } };

  assert.equal(await context_item_remove.call(item), false);
  assert.equal(await context_item_remove.call({ key: item.key }), false);
  assert.equal(remove_item.mock.callCount(), 0);
});

test('disabled removal preserves the Builder handler and never mutates', async t => {
  const on_remove = t.mock.fn();
  const event = {};
  const item = { key: 'notes/a.md' };
  let disabled_called = false;

  assert.equal(await context_item_remove.call(item, {
    remove_disabled: true,
    click_event: event,
    on_remove,
    async on_remove_disabled(received_event, received_item) {
      assert.equal(received_event, event);
      assert.equal(received_item, item);
      disabled_called = true;
    },
  }), false);
  assert.equal(disabled_called, true);
  assert.equal(await context_item_remove.call(item, { remove_disabled: true }), false);
  assert.equal(remove_menus['context_item:action_menu'].disabled.call({ params: { remove_disabled: true } }), true);
  assert.equal(on_remove.mock.callCount(), 0);
});

test('Builder on_remove remains authoritative and awaited', async t => {
  const event = {};
  const remove_by_path = t.mock.fn();
  const item = { key: 'notes/a.md', context_items: { smart_context: { remove_by_path } } };
  let completed = false;

  assert.equal(await context_item_remove.call(item, {
    event,
    async on_remove(received_event, received_item) {
      assert.equal(received_event, event);
      assert.equal(received_item, item);
      await Promise.resolve();
      completed = true;
    },
  }), true);
  assert.equal(completed, true);
  assert.equal(remove_by_path.mock.callCount(), 0);
});

test('standalone removal awaits semantic results and propagates mutation errors', async () => {
  const owner = { async remove_by_path() { return []; } };
  const item = { key: 'notes/a.md', context_items: { smart_context: owner } };
  assert.equal(await context_item_remove.call(item), false);
  owner.remove_by_path = async () => ['notes/a.md'];
  assert.equal(await context_item_remove.call(item), true);
  const error = new Error('Mutation failed');
  owner.remove_by_path = async () => { throw error; };
  await assert.rejects(() => context_item_remove.call(item), err => err === error);
});
