import { SmartContext } from '../src/items/smart_context.js';

export function create_context(context_items = {}) {
  return Object.assign(Object.create(SmartContext.prototype), {
    data: { context_items: { ...context_items } },
    emit_event() {},
    queue_save() {},
  });
}
