import {
  get_scope_env,
  is_action_scope_compatible,
  resolve_action_scope,
  run_action_entry,
} from 'smart-environment';

const submenu_hover_menus = new WeakSet();
const submenu_hover_delay_ms = 250;

/**
 * Build configured menu entries for a menu instance.
 *
 * One build call has one natural action scope. Secondary entities belong in
 * params. A physical menu that contains independent scopes composes multiple
 * build_menu calls before the menu is shown.
 *
 * @param {object} env
 * @param {string} menu_key
 * @param {object} menu
 * @param {object} scope
 * @param {object} [params={}]
 * @returns {object}
 */
export function build_menu(env, menu_key, menu, scope, params = {}) {
  if (!env || !menu || !menu_key) return menu;

  const menu_contexts = resolve_menu_contexts(
    env,
    menu_key,
    menu,
    scope,
    params,
  );

  menu_contexts.forEach((menu_ctx) => {
    build_menu_entry(menu_ctx);
  });

  if (menu_contexts.length) bind_submenu_hover(menu);

  return menu;
}

/**
 * Resolve visible actions for a logical menu without constructing or mutating
 * a native menu.
 *
 * Custom builders are returned as `menu_only` because their native submenu or
 * multi-item output cannot be represented as one direct action button.
 *
 * @param {object} env
 * @param {string} menu_key
 * @param {object} scope
 * @param {object} [params={}]
 * @returns {Array<{
 *   action_key:string,
 *   title:string,
 *   icon:string,
 *   disabled:boolean,
 *   order:number,
 *   menu_only:boolean,
 *   event_source:string,
 *   run:(run_params?:object)=>Promise<*>
 * }>}
 */
export function resolve_menu_actions(env, menu_key, scope, params = {}) {
  if (!env || !menu_key) return [];

  return resolve_menu_contexts(
    env,
    menu_key,
    null,
    scope,
    params,
  )
    .filter((menu_ctx) => !menu_ctx.menu_spec.separator)
    .map((menu_ctx) => {
      const disabled = get_disabled(menu_ctx);

      return {
        action_key: menu_ctx.action_key,
        title: get_title(menu_ctx),
        icon: get_icon(menu_ctx),
        disabled,
        order: get_menu_order(menu_ctx),
        menu_only: typeof menu_ctx.menu_spec.build === 'function',
        event_source: menu_ctx.event_source,
        async run(run_params = {}) {
          if (disabled) return false;
          return await menu_ctx.run(run_params);
        },
      };
    })
  ;
}

/**
 * Collect action entries that declare placement in the target menu.
 *
 * Placement discovery uses unbound action entries. Action getters are reserved
 * for callable resolution so building a menu does not enumerate or instantiate
 * every action on a scope proxy.
 *
 * @param {object} env
 * @param {string} menu_key
 * @returns {Array<object>}
 */
export function collect_menu_entries(env, menu_key) {
  const entries = new Map();

  Object.entries(env?.config?.actions || {}).forEach(([action_key, action_entry]) => {
    const menu_spec = get_menu_spec(action_entry, menu_key);
    if (!menu_spec) return;
    entries.set(action_key, {
      action_key,
      action_entry,
      menu_spec,
    });
  });

  return Array.from(entries.values());
}

/**
 * Index only native placements from the converged action config.
 * The contributing main supplies the plugin instance and owns cleanup. Never
 * bind every placement to the first plugin that happened to start SmartEnv.
 */
export function collect_native_menus(env) {
  const menus = new Map();
  const configs = Object.values(env.smart_env_configs || {});
  for (const [action_key, action_entry] of Object.entries(env.config.actions || {})) {
    for (const key of Object.keys(action_entry?.menus || {})) {
      if (!key.startsWith('obsidian:')) continue;
      const event = key.slice('obsidian:'.length);
      const menu_spec = get_menu_spec(action_entry, key);
      if (!event.endsWith('-menu') || !menu_spec) continue;

      const contributors = configs.filter(config => config?.opts?.actions?.[action_key]?.menus?.[key]);
      const owner = contributors.find(config => config.opts.actions[action_key].action === action_entry.action)
        || contributors[0];
      // A contributor may leave after registration closes but before the first load.
      if (!owner && env.main) continue;
      const plugin = owner?.main;
      if (!active_owner(env, plugin)) continue;
      if (!menus.has(event)) menus.set(event, []);
      menus.get(event).push({ action_key, action_entry, menu_spec, plugin });
    }
  }
  for (const [event, entries] of menus) {
    menus.set(event, new Set(entries.sort(compare_entries)));
  }
  return menus;
}

function active_owner(env, plugin) {
  if (!plugin) return true;
  const id = plugin.manifest.id;
  const active = plugin.app?.plugins?.plugins?.[id];
  return plugin._loaded !== false && (!active || active === plugin) && env.plugin_states?.[id] !== 'deferred';
}

const native_actions = new WeakMap();

/**
 * Native menus can combine actions on different scopes. As in commands,
 * params and get_scope are synchronous projections of the host context.
 * use_smart_source requests a validated source or known miss for a file.
 * Only projected params reach the action. Plugin-built menus retain their
 * explicit scope and click-time params.
 */
export function build_native_menu(env, menu_key, menu, entries, event) {
  if (!native_actions.has(menu)) native_actions.set(menu, new Set());
  const added = native_actions.get(menu);
  for (const entry of entries) {
    const { action_key, action_entry, menu_spec, plugin } = entry;
    if (added.has(action_key)) continue;
    if (Array.isArray(menu.items) && menu.items.some(item => item?._action_key === action_key)) continue;
    try {
      if (!active_owner(env, plugin)) continue;
      const native = menu_spec.use_smart_source ? event.get_source?.() : event;
      if (!native) continue;
      const context = { env, plugin, native, menu, menu_key, action_key, action_entry };
      const params = resolve_params(menu_spec.params, context);
      const scope = menu_spec.get_scope
        ? menu_spec.get_scope({ ...context, params })
        : resolve_action_scope(env, action_key, action_entry, params);
      if ((scope !== env || action_entry.action_scope)
        && !is_action_scope_compatible(env, action_entry.action_scope, scope)) continue;

      const menu_ctx = create_menu_ctx(env, menu_key, menu, scope, params, entry, native);
      if (!should_show(menu_ctx)) continue;
      menu_ctx.is_current = () => entries.has(entry) && active_owner(env, plugin)
        && (!native.is_current || (native.is_current() && should_show(menu_ctx)));
      build_menu_entry(menu_ctx);
      added.add(action_key);
      if (menu_spec.build) bind_submenu_hover(menu);
    } catch (error) {
      // One placement must not block other plugins sharing this listener.
      console.error(`Menu action unavailable: ${menu_key}:${action_key}`, error);
    }
  }
  return menu;
}

function resolve_menu_contexts(env, menu_key, menu, scope, params) {
  try {
    if (get_scope_env(scope) !== env) return [];
  } catch {
    return [];
  }

  return collect_menu_entries(env, menu_key)
    .sort(compare_entries)
    .filter(({ action_entry }) => {
      return is_action_scope_compatible(
        env,
        action_entry.action_scope,
        scope,
      );
    })
    .map((entry) => {
      const ctx = create_menu_ctx(env, menu_key, menu, scope, params, entry);
      // A menu can stay open across deactivation. Older hosts replace the Action itself.
      ctx.is_current = () => env.config.actions?.[entry.action_key]?.action === entry.action_entry.action
        && should_show(ctx);
      return ctx;
    })
    .filter(should_show)
  ;
}

/**
 * Keep an open submenu from blocking hover navigation to an adjacent item.
 *
 * Use the native selection and submenu lifecycle so positioning, keyboard
 * navigation, and dismissal remain owned by Obsidian. Capture only switches
 * away from an open child after a short hover delay; let native handling open
 * the first submenu. Returning to the open branch cancels a pending switch.
 *
 * @param {object} menu
 */
function bind_submenu_hover(menu) {
  if (!Array.isArray(menu?.items)) return;

  const submenu_items = menu.items.filter((item) => item?.submenu);
  if (!submenu_items.length) return;

  // Revisit children when multiple logical menus compose into one menu.
  submenu_items.forEach((item) => bind_submenu_hover(item.submenu));

  if (
    submenu_hover_menus.has(menu)
    || typeof menu.dom?.addEventListener !== 'function'
    || typeof menu.closeSubmenu !== 'function'
    || typeof menu.select !== 'function'
    || typeof menu.openSubmenu !== 'function'
  ) return;

  let owner_document;
  let owner_window = globalThis;
  const cancel_events = ['keydown', 'pointerdown', 'mousedown', 'click'];
  let hover_timeout = null;
  let pending_item = null;

  const cancel_hover = () => {
    if (hover_timeout !== null) owner_window.clearTimeout(hover_timeout);
    hover_timeout = null;
    pending_item = null;
    cancel_events.forEach((type) => {
      owner_document?.removeEventListener?.(type, cancel_hover, true);
    });
    owner_window.removeEventListener?.('blur', cancel_hover);
  };

  const on_menu_hover = (event) => {
    const item_dom = event.target?.closest?.('.menu-item');

    // A nested menu's events must not change an ancestor menu's selection.
    const item_index = menu.items.findIndex((item) => item?.dom === item_dom);
    const item = menu.items[item_index];
    if (
      !item_dom
      || !item
      || item.disabled
      || !menu.currentSubmenu
      || menu.currentSubmenu === item.submenu
    ) {
      cancel_hover();
      return;
    }

    // Pointer/mouse compatibility events and movement within a row share one delay.
    if (pending_item === item && owner_document === menu.dom.ownerDocument) return;
    cancel_hover();
    // The menu may be shown in a different window after it was built.
    owner_document = menu.dom.ownerDocument;
    owner_window = owner_document?.defaultView || globalThis;
    pending_item = item;
    const current_submenu = menu.currentSubmenu;
    hover_timeout = owner_window.setTimeout(() => {
      cancel_hover();
      const next_index = menu.items.indexOf(item);
      // Native dismissal or navigation must not be undone by a stale hover.
      if (
        menu.currentSubmenu !== current_submenu
        || menu.dom.ownerDocument !== owner_document
        || menu.dom.isConnected === false
        || current_submenu.dom?.isConnected === false
        || item.disabled
        || next_index < 0
      ) return;

      menu.closeSubmenu();
      menu.select(next_index);
      if (item.submenu) menu.openSubmenu(item);
    }, submenu_hover_delay_ms);

    // Observe explicit input only while a switch is pending; never consume it.
    cancel_events.forEach((type) => {
      owner_document?.addEventListener?.(type, cancel_hover, true);
    });
    owner_window.addEventListener?.('blur', cancel_hover);
  };

  menu.dom.addEventListener('pointerover', on_menu_hover, true);
  menu.dom.addEventListener('mouseover', on_menu_hover, true);
  // Submenus can be mounted separately, so leaving the parent also cancels.
  menu.dom.addEventListener('pointerleave', cancel_hover);
  menu.dom.addEventListener('mouseleave', cancel_hover);
  menu.onHide?.(cancel_hover);
  submenu_hover_menus.add(menu);
}

function build_menu_entry(menu_ctx) {
  const { menu_spec } = menu_ctx;

  if (menu_spec.separator) {
    add_separator(menu_ctx);
    return;
  }

  if (typeof menu_spec.build === 'function') {
    menu_spec.build.call(menu_ctx, menu_ctx);
    return;
  }

  add_item(menu_ctx);
}

function create_menu_ctx(env, menu_key, menu, scope, params, entry, native) {
  const menu_spec = entry.menu_spec;
  const menu_ctx = {
    env,
    menu_key,
    menu,
    scope,
    params,
    native,
    plugin: entry.plugin,
    action_key: entry.action_key,
    action_entry: entry.action_entry,
    menu_spec,
    owner: entry.action_entry?.owner || null,
    get items() {
      return Array.isArray(menu?.items) ? menu.items : [];
    },
    get event_source() {
      return `menu:${menu_key}:${entry.action_key}`;
    },
    resolve_action() {
      const scoped_action = scope.actions?.[entry.action_key];
      return typeof scoped_action === 'function'
        ? scoped_action
        : entry.action_entry?.action?.bind(scope)
      ;
    },
    async run(run_params = {}, event = null) {
      if (menu_ctx.is_current && !menu_ctx.is_current()) return false;
      const spec_params = native ? {} : resolve_params(
        menu_spec.params,
        menu_ctx,
        event,
      );
      const {
        event: _event,
        click_event: _click_event,
        click_args: _click_args,
        ...base_params
      } = params || {};
      const {
        menu_ctx: _menu_ctx,
        menu_key: _menu_key,
        action_key: _action_key,
        event_source: _event_source,
        ...action_params
      } = {
        ...base_params,
        ...spec_params,
        ...run_params,
      };

      try {
        return await run_action_entry(scope, entry.action_key, action_params, {
          event_source: menu_spec.event_source || menu_ctx.event_source,
        });
      } catch (error) {
        if (!menu_spec.on_error) throw error;
        menu_spec.on_error(error, menu_ctx);
        return false;
      }
    },
  };

  return menu_ctx;
}

function add_item(menu_ctx) {
  if (typeof menu_ctx.menu?.addItem !== 'function') return;

  const title = get_title(menu_ctx);
  const hotkey = get_hotkey(menu_ctx);
  const icon = get_icon(menu_ctx);
  const disabled = get_disabled(menu_ctx);
  const order = get_menu_order(menu_ctx);

  menu_ctx.menu.addItem((item) => {
    item._menu_key = menu_ctx.menu_key;
    item._action_key = menu_ctx.action_key;
    item._order = order;

    if (title) item.setTitle?.(build_menu_title(menu_ctx, item, title, hotkey));
    if (icon) item.setIcon?.(icon);
    item.setDisabled?.(disabled);
    item.onClick?.(async (event) => {
      if (disabled) return false;
      return await menu_ctx.run({}, event);
    });
  });
}

/** Keep the native shortcut readable without giving it the same visual weight as the action. */
function build_menu_title(menu_ctx, item, title, hotkey) {
  if (!hotkey) return title;
  const document_ref = item.dom?.ownerDocument || menu_ctx.menu.dom?.ownerDocument
    || globalThis.activeDocument || globalThis.document;
  if (typeof document_ref?.createDocumentFragment !== 'function' || typeof document_ref?.createElement !== 'function') {
    return `${title} (${hotkey})`;
  }
  const fragment = document_ref.createDocumentFragment();
  const container = document_ref.createElement('span');
  container.className = 'smart-menu-action-title';
  const shortcut = document_ref.createElement('span');
  shortcut.className = 'smart-menu-action-hotkey';
  shortcut.textContent = hotkey;
  // Append text/nodes directly: action names and key sequences must never become HTML.
  container.append(title, ' ', shortcut);
  fragment.append(container);
  return fragment;
}

/** Explicit local labels use the existing menu context; absent labels retain native formatting. */
function get_hotkey(menu_ctx) {
  if (typeof menu_ctx.menu_spec.hotkey === 'undefined') return get_command_hotkey(menu_ctx);
  const label = get_value(menu_ctx.menu_spec.hotkey, menu_ctx);
  return typeof label === 'string' ? label : '';
}

/** Native formatting follows the current custom/default binding, including a cleared hotkey. */
function get_command_hotkey({ env, action_key, action_entry }) {
  const command_ids = Object.keys(action_entry?.commands || {});
  if (!command_ids.length) return '';
  const plugins = new Set([env.main,
    ...Object.values(env.smart_env_configs || {}).map((config) => config?.main),
  ]);
  for (const plugin of plugins) {
    if (!plugin?.manifest?.id || plugin.env !== env) continue;
    const registered = plugin._registered_command_actions;
    const hotkeys = plugin.app?.hotkeyManager;
    if (typeof registered?.get !== 'function' || typeof hotkeys?.printHotkeyForCommand !== 'function') continue;
    for (const command_id of command_ids) {
      if (registered.get(command_id) !== action_key) continue;
      try {
        // Obsidian owns modifier names, platform symbols and the displayed binding.
        // Its formatter is internal; unavailable presentation must not block the action.
        const label = hotkeys.printHotkeyForCommand(`${plugin.manifest.id}:${command_id}`);
        if (typeof label === 'string' && label.trim()) return label;
      } catch { /* Keep the menu usable if the host cannot format this command. */ }
    }
  }
  return '';
}

function add_separator(menu_ctx) {
  if (typeof menu_ctx.menu?.addSeparator !== 'function') return;

  menu_ctx.menu.addSeparator();
  const item = menu_ctx.items[menu_ctx.items.length - 1];
  if (!item) return;

  item._menu_key = menu_ctx.menu_key;
  item._action_key = menu_ctx.action_key;
  item._order = get_menu_order(menu_ctx);
}

function should_show(menu_ctx) {
  if (typeof menu_ctx.menu_spec.when === 'undefined') return true;
  return Boolean(get_value(menu_ctx.menu_spec.when, menu_ctx));
}

function get_disabled(menu_ctx) {
  if (typeof menu_ctx.menu_spec.disabled === 'undefined') return false;
  return Boolean(get_value(menu_ctx.menu_spec.disabled, menu_ctx));
}

function get_title(menu_ctx) {
  return get_value(menu_ctx.menu_spec.title, menu_ctx)
    || get_value(menu_ctx.menu_spec.display_name, menu_ctx)
    || menu_ctx.action_entry?.display_name
    || menu_ctx.action_entry?.title
    || humanize(menu_ctx.action_key)
  ;
}

function get_icon(menu_ctx) {
  return get_value(menu_ctx.menu_spec.icon, menu_ctx)
    || menu_ctx.action_entry?.icon
    || menu_ctx.action_entry?.display_icon
    || ''
  ;
}

function get_menu_order(menu_ctx) {
  return get_order(
    menu_ctx.menu_spec.order ?? menu_ctx.action_entry?.order,
  );
}

function get_menu_spec(action_entry, menu_key) {
  const menus = action_entry?.menus;
  if (!menus || !Object.prototype.hasOwnProperty.call(menus, menu_key)) {
    return null;
  }
  return normalize_menu_spec(menus[menu_key]);
}

function normalize_menu_spec(menu_spec) {
  if (
    menu_spec === false
    || menu_spec === null
    || typeof menu_spec === 'undefined'
  ) {
    return null;
  }
  if (menu_spec === true) return {};
  if (typeof menu_spec === 'function') return { build: menu_spec };
  if (is_object(menu_spec)) return menu_spec;
  throw new TypeError('Invalid menu specification.');
}

function get_value(value, menu_ctx) {
  return typeof value === 'function'
    ? value.call(menu_ctx, menu_ctx)
    : value
  ;
}

function resolve_params(value, menu_ctx, event = null) {
  const resolved = typeof value === 'function'
    ? value.call(menu_ctx, menu_ctx, event)
    : value
  ;
  return is_object(resolved) ? resolved : {};
}

function get_order(value) {
  const order = Number(value);
  return Number.isFinite(order) ? order : 0;
}

function compare_entries(left, right) {
  const order_delta = get_order(
    left.menu_spec.order ?? left.action_entry?.order,
  ) - get_order(
    right.menu_spec.order ?? right.action_entry?.order,
  );
  if (order_delta) return order_delta;
  return left.action_key.localeCompare(right.action_key);
}

function humanize(action_key = '') {
  return String(action_key)
    .split('_')
    .filter(Boolean)
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1))
    .join(' ')
  ;
}

function is_object(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}
