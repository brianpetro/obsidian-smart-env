import test from 'node:test';
import assert from 'node:assert/strict';
import { SmartContext } from 'smart-contexts/smart_context.js';
import { copy_to_clipboard } from './copy_to_clipboard.js';
import { context_copy_link_tree } from './copy_link_tree.js';

for (const [copy_type, action] of Object.entries({
  text: copy_to_clipboard,
  tree: context_copy_link_tree,
})) {
  test(`${copy_type} copy updates both usage fields only after successful copies`, async (t) => {
    const written = [];
    let reject_copy = false;
    t.mock.getter(globalThis, 'navigator', () => ({
      clipboard: {
        async writeText(text) {
          if (reject_copy) throw new Error('Clipboard denied');
          written.push(text);
        },
      },
    }));

    const items = [{ key: 'Note.md', data: {} }];
    let save_calls = 0;
    const ctx = {
      data: { name: 'Named context', usage_ct: 7, last_used_at: 42 },
      env: {},
      context_items: { filter: () => items },
      get_text: async () => 'Note content',
      emit_event() {},
      record_usage: SmartContext.prototype.record_usage,
      queue_save() { save_calls += 1; },
    };

    const before_copy = Date.now();
    assert.equal(await action.call(ctx), true);
    assert.equal(written.length, 1);
    assert.equal(ctx.data.last_used_at >= before_copy, true);
    assert.equal(ctx.data.usage_ct, 8);
    assert.equal(save_calls, 1);

    const copied_at = ctx.data.last_used_at;
    reject_copy = true;
    assert.equal(await action.call(ctx), false);
    assert.equal(ctx.data.last_used_at, copied_at);
    assert.equal(ctx.data.usage_ct, 8);
    assert.equal(save_calls, 1);

    items.length = 0;
    assert.equal(await action.call(ctx), false);
    assert.equal(ctx.data.last_used_at, copied_at);
    assert.equal(save_calls, 1);

    items.push({ key: 'Note.md', data: {} });
    reject_copy = false;
    delete ctx.data.name;
    delete ctx.data.last_used_at;
    assert.equal(await action.call(ctx), true);
    assert.equal(ctx.data.last_used_at >= before_copy, true);
    assert.equal(ctx.data.usage_ct, 9);
    assert.equal(save_calls, 2);
  });
}

for (const [files, chars, params, expected] of [
  [2, 120, {}, '2 file(s), 120 chars'],
  [1, 456, { max_depth: 3 }, '1 file(s), 456 chars, depth≤3'],
  [4, 120000, { max_depth: 2, exclusions: { headings: 2, blocks: 1 } },
    '4 file(s), ~120k chars, depth≤2, 3 section(s) excluded'],
]) {
  test(`context copy reports ${expected}`, async t => {
    t.mock.getter(globalThis, 'navigator', () => ({ clipboard: { async writeText() {} } }));
    const notices = [];
    const ctx = {
      context_items: { filter: () => Array(files) },
      get_text: async () => 'x'.repeat(chars),
      record_usage() {},
      emit_event(key, event) { notices.push([key, event.message]); },
    };
    assert.equal(await copy_to_clipboard.call(ctx, params), true);
    assert.deepEqual(notices, [['context:copied', `Copied to clipboard! (${expected})`]]);
  });
}
