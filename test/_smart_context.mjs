import { SmartContext } from '../src/items/smart_context.js';

export function create_context(context_items = {}) {
  return {
    data: { context_items: { ...context_items } },
    emit_event: () => {},
    queue_save: () => {},
    env: { smart_contexts: { get_named_context: () => null } },
    named_contexts: Object.entries(context_items)
      .filter(([name, item_data]) => item_data?.named_context)
      .map(([name, item_data]) => (create_context(item_data.context_items || {})))
      .filter(Boolean),
    context_items: Object.entries(context_items)
      .reduce((acc, [name, item_data]) => {
        if (!item_data.context_items) {
          acc.items[name] = item_data;
        }
        if(item_data?.context_items) {
          const nested_items = Object.entries(item_data.context_items).map(([nested_name, nested_item_data]) => ({key: nested_name, data: nested_item_data}));
          nested_items.forEach((nested_item) => {
            acc.items[nested_item.key] = nested_item;
          });
        }
        return acc;
      }, { items: {} }),
    remove_by_paths(paths, params = {}) {
      return SmartContext.prototype.remove_by_paths.call(this, paths, params);
    },
    remove_items(keys, params = {}) {
      const items = Array.isArray(keys) ? keys : [keys];
      items.forEach((key) => {
        delete this.data.context_items[key];
      });
    },
  };
}
