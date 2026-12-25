import { register_native_placements } from './native_placement.js';

export function register_command_actions(plugin) {
  register_native_placements(plugin, commands);
}

const commands = {
  field: 'commands',
  source: 'command',

  normalize(id, spec, display_name) {
    const context = spec.context ?? 'app';
    const name = spec.name || display_name;
    const direct_callback = spec.direct_callback ?? false;
    if (context !== 'app' && context !== 'editor') {
      throw new TypeError(`Invalid command context: ${id}`);
    }
    if (typeof direct_callback !== 'boolean' || (direct_callback && (context !== 'app' || spec.when))) {
      throw new TypeError(`Invalid command direct_callback: ${id}`);
    }
    if (spec.icon !== undefined && (typeof spec.icon !== 'string' || !spec.icon.trim())) {
      throw new TypeError(`Invalid command icon: ${id}`);
    }
    if (typeof name !== 'string' || !name.trim()) {
      throw new TypeError(`Invalid command name: ${id}`);
    }
    if (spec.hotkeys !== undefined && !Array.isArray(spec.hotkeys)) {
      throw new TypeError(`Invalid command hotkeys: ${id}`);
    }
    // The host keeps its original callback shape across configuration changes.
    const matches = current => (current.context ?? 'app') === context
      && (current.direct_callback ?? false) === direct_callback;
    const command = { id, name };
    if (spec.icon) command.icon = spec.icon;
    if (spec.hotkeys) command.hotkeys = spec.hotkeys;
    return { command, context, direct_callback, matches };
  },

  add(plugin, { command, context, direct_callback }, run) {
    const check = (checking, editor, editor_ctx) => run({
      checking: Boolean(checking), editor, editor_ctx,
    });
    if (context === 'editor') command.editorCheckCallback = check;
    else if (direct_callback) command.callback = () => check(false);
    else command.checkCallback = (checking) => check(checking);
    plugin.addCommand(command);
  },
};
