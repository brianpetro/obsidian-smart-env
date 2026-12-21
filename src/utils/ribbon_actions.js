import { register_native_placements } from './native_placement.js';

export function register_ribbon_actions(plugin) {
  // Retain native elements for plugin-owned presentation updates.
  plugin._ribbon_action_elements ||= new Map();
  register_native_placements(plugin, ribbons);
}

const ribbons = {
  field: 'ribbon_icons',
  source: 'ribbon',
  noun: 'ribbon icon',

  normalize(id, spec, display_name) {
    const { icon_name } = spec;
    const description = spec.description || display_name;
    if (typeof icon_name !== 'string' || !icon_name.trim()) {
      throw new TypeError(`Invalid ribbon icon name: ${id}`);
    }
    if (typeof description !== 'string' || !description.trim()) {
      throw new TypeError(`Invalid ribbon description: ${id}`);
    }
    return { id, icon_name, description };
  },

  add(plugin, { id, icon_name, description }, run) {
    const callback = click_event => run({ click_event });
    const element = plugin.addRibbonIcon(icon_name, description, callback);
    plugin._ribbon_action_elements.set(id, element);
  },
};
