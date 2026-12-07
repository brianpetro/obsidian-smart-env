import test from 'ava';
import { SmartContext } from 'smart-contexts/smart_context.js';
import { copy_to_clipboard } from './copy_to_clipboard.js';
import { context_copy_link_tree } from './copy_link_tree.js';

for (const [copy_type, action] of Object.entries({
  text: copy_to_clipboard,
  tree: context_copy_link_tree,
})) {
  test.serial(`${copy_type} copy updates both usage fields only after successful copies`, async (t) => {
    const written = [];
    let reject_copy = false;
    const globals = {
      navigator: { clipboard: { writeText: async (text) => {
        if (reject_copy) throw new Error('Clipboard denied');
        written.push(text);
      } } },
      window: undefined,
      document: undefined,
    };
    const originals = Object.fromEntries(Object.keys(globals).map((key) => [
      key, Object.getOwnPropertyDescriptor(globalThis, key),
    ]));
    t.teardown(() => {
      for (const [key, descriptor] of Object.entries(originals)) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    });
    for (const [key, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, key, { configurable: true, value });
    }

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
    t.true(await action.call(ctx));
    t.is(written.length, 1);
    t.true(ctx.data.last_used_at >= before_copy);
    t.is(ctx.data.usage_ct, 8);
    t.is(save_calls, 1);

    const copied_at = ctx.data.last_used_at;
    reject_copy = true;
    t.false(await action.call(ctx));
    t.is(ctx.data.last_used_at, copied_at);
    t.is(ctx.data.usage_ct, 8);
    t.is(save_calls, 1);

    items.length = 0;
    t.false(await action.call(ctx));
    t.is(ctx.data.last_used_at, copied_at);
    t.is(save_calls, 1);

    items.push({ key: 'Note.md', data: {} });
    reject_copy = false;
    delete ctx.data.name;
    delete ctx.data.last_used_at;
    t.true(await action.call(ctx));
    t.true(ctx.data.last_used_at >= before_copy);
    t.is(ctx.data.usage_ct, 9);
    t.is(save_calls, 2);
  });
}
