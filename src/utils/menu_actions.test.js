import test from 'node:test';
import assert from 'node:assert/strict';
import {
  build_menu,
  resolve_menu_actions,
} from './menu_actions.js';
import { register_command_actions } from './command_actions.js';

function without_run(actions = []) {
  return actions.map(({ run: _run, ...action }) => action);
}

function create_menu(document_ref, item_document = document_ref) {
  return {
    items: [],
    dom: document_ref ? { ownerDocument: document_ref } : undefined,
    addItem(callback) {
      const item = {
        dom: item_document ? { ownerDocument: item_document } : undefined,
        title: '',
        icon: '',
        disabled: false,
        setTitle(title) {
          this.title = title;
          return this;
        },
        setIcon(icon) {
          this.icon = icon;
          return this;
        },
        setDisabled(disabled) {
          this.disabled = Boolean(disabled);
          return this;
        },
        onClick(on_click) {
          this.on_click = on_click;
          return this;
        },
      };
      this.items.push(item);
      callback(item);
      return this;
    },
    addSeparator() {
      this.items.push({ separator: true });
      return this;
    },
  };
}

/** Minimal document boundary for title fragments; no HTML parsing or layout simulation. */
function create_menu_document() {
  const document_ref = {
    createDocumentFragment: () => node(11),
    createElement: (tag) => node(1, tag),
  };
  function node(node_type, tag) {
    let text = '';
    return {
      nodeType: node_type, tagName: tag?.toUpperCase(), ownerDocument: document_ref,
      childNodes: [], style: {},
      get textContent() { return text + this.childNodes.map((child) => child.textContent).join(''); },
      set textContent(value) { text = String(value); this.childNodes = []; },
      set innerHTML(_value) { throw new Error('Menu titles must use text, not HTML'); },
      append(...values) {
        for (const value of values) {
          if (typeof value === 'string') {
            const child = node(3); child.textContent = value; this.childNodes.push(child);
          } else if (value.nodeType === 11) {
            this.childNodes.push(...value.childNodes); value.childNodes = [];
          } else this.childNodes.push(value);
        }
      },
    };
  }
  return document_ref;
}

const menu_title_text = (item) => typeof item.title === 'string' ? item.title : item.title.textContent;

test('resolve_menu_actions returns visible action metadata in menu order', () => {
  const env = {
    config: {
      actions: {
        second_action: {
          action() {},
          menus: {
            'test:menu': {
              title() {
                return `Second ${this.params.suffix}`;
              },
              icon() {
                return this.scope.icon;
              },
              order: 20,
              disabled() {
                return this.params.disable_second === true;
              },
            },
          },
        },
        first_action: {
          action() {},
          menus: {
            'test:menu': {
              title: 'First',
              icon: 'copy',
              order: 10,
            },
          },
        },
        hidden_action: {
          action() {},
          menus: {
            'test:menu': {
              title: 'Hidden',
              when() {
                return false;
              },
            },
          },
        },
        separator_action: {
          action() {},
          menus: {
            'test:menu': {
              separator: true,
              order: 15,
            },
          },
        },
      },
    },
  };
  const scope = {
    env,
    icon: 'sparkles',
  };

  const actions = resolve_menu_actions(env, 'test:menu', scope, {
    suffix: 'action',
    disable_second: true,
  });

  assert.deepEqual(without_run(actions), [
    {
      action_key: 'first_action',
      title: 'First',
      icon: 'copy',
      disabled: false,
      order: 10,
      menu_only: false,
      event_source: 'menu:test:menu:first_action',
    },
    {
      action_key: 'second_action',
      title: 'Second action',
      icon: 'sparkles',
      disabled: true,
      order: 20,
      menu_only: false,
      event_source: 'menu:test:menu:second_action',
    },
  ]);
});

test('resolve_menu_actions does not execute custom menu builders', () => {
  let build_call_ct = 0;
  const env = {
    config: {
      actions: {
        submenu_action: {
          action() {},
          menus: {
            'test:menu': {
              title: 'Submenu',
              order: 10,
              build() {
                build_call_ct += 1;
              },
            },
          },
        },
      },
    },
  };
  const scope = { env };

  const actions = resolve_menu_actions(env, 'test:menu', scope);

  assert.equal(build_call_ct, 0);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].menu_only, true);

  build_menu(env, 'test:menu', create_menu(), scope);
  assert.equal(build_call_ct, 1);
});

test('resolved action run forwards only semantic params', async t => {
  let action_this = null;
  let action_params = null;
  const base_event = { type: 'contextmenu' };
  const explicit_click_event = { type: 'click' };
  const env = {
    config: {
      actions: {
        runnable_action: {
          action(params = {}) {
            action_this = this;
            action_params = params;
            return 'ran';
          },
          menus: {
            'test:menu': {
              title: 'Run action',
              params() {
                return {
                  from_spec: this.params.from_build,
                  menu_ctx: 'spec menu context',
                };
              },
            },
          },
        },
      },
    },
  };
  const scope = {
    env,
    marker: 'natural scope',
  };
  env.actions = { runnable_action: t.mock.fn() };

  const [action] = resolve_menu_actions(env, 'test:menu', scope, {
    from_build: 'build',
    event: base_event,
    click_event: base_event,
    click_args: ['base click arg'],
    menu_key: 'base menu key',
    action_key: 'base action key',
    event_source: 'base source',
  });
  const result = await action.run({
    from_run: 'run',
    click_event: explicit_click_event,
    menu_ctx: 'run menu context',
    event_source: 'test.direct',
  });

  assert.equal(env.actions.runnable_action.mock.callCount(), 0);
  assert.equal(result, 'ran');
  assert.equal(action_this, scope);
  assert.equal(action_params.from_build, 'build');
  assert.equal(action_params.from_spec, 'build');
  assert.equal(action_params.from_run, 'run');
  assert.equal(action_params.click_event, explicit_click_event);
  assert.equal(
    action_params.event_source,
    'menu:test:menu:runnable_action',
  );
  assert.equal(Object.hasOwn(action_params, 'event'), false);
  assert.equal(Object.hasOwn(action_params, 'click_args'), false);
  assert.equal(Object.hasOwn(action_params, 'menu_ctx'), false);
  assert.equal(Object.hasOwn(action_params, 'menu_key'), false);
  assert.equal(Object.hasOwn(action_params, 'action_key'), false);
});

test('native click events require explicit placement selection', async () => {
  const calls = [];
  const base_event = { type: 'contextmenu' };
  const env = {
    config: {
      actions: {
        plain_action: {
          action(params = {}) {
            calls.push({
              action_key: 'plain_action',
              params,
            });
            return true;
          },
          menus: {
            'test:menu': true,
          },
        },
        event_action: {
          action(params = {}) {
            calls.push({
              action_key: 'event_action',
              params,
            });
            return true;
          },
          menus: {
            'test:menu': {
              params(_menu_ctx, event) {
                assert.equal(this.params.event, base_event);
                return { event };
              },
            },
          },
        },
      },
    },
  };
  const menu = create_menu();
  const event = { type: 'click' };

  build_menu(env, 'test:menu', menu, { env }, {
    event: base_event,
  });
  await menu.items[0].on_click(event, 'ignored');
  await menu.items[1].on_click(event, 'ignored');

  assert.deepEqual(calls, [
    {
      action_key: 'event_action',
      params: {
        event,
        event_source: 'menu:test:menu:event_action',
      },
    },
    {
      action_key: 'plain_action',
      params: {
        event_source: 'menu:test:menu:plain_action',
      },
    },
  ]);
});

test('resolved disabled action fails closed without executing', async () => {
  let action_call_ct = 0;
  const env = {
    config: {
      actions: {
        disabled_action: {
          action() {
            action_call_ct += 1;
          },
          menus: {
            'test:menu': {
              disabled: true,
            },
          },
        },
      },
    },
  };
  const scope = { env };

  const [action] = resolve_menu_actions(env, 'test:menu', scope);
  const result = await action.run();

  assert.equal(result, false);
  assert.equal(action_call_ct, 0);
});

test('build_menu and resolve_menu_actions share presentation metadata', () => {
  const env = {
    config: {
      actions: {
        shared_action: {
          action() {},
          menus: {
            'test:menu': {
              title: 'Shared title',
              icon: 'shared-icon',
              order: 42,
              disabled: true,
            },
          },
        },
      },
    },
  };
  const menu = create_menu();
  const scope = { env };

  build_menu(env, 'test:menu', menu, scope);
  const [resolved] = resolve_menu_actions(env, 'test:menu', scope);
  const [built] = menu.items;

  assert.equal(built._action_key, resolved.action_key);
  assert.equal(built.title, resolved.title);
  assert.equal(built.icon, resolved.icon);
  assert.equal(built.disabled, resolved.disabled);
  assert.equal(built._order, resolved.order);
});

function create_command_menu() {
  const document_ref = create_menu_document();
  const labels = new Map();
  const lookups = [];
  const calls = [];
  const action = {
    action(params) { calls.push(params); },
    commands: {
      run: {
        name: 'Run', register_when: () => true,
        hotkeys: [{ modifiers: ['Mod'], key: 'P' }],
      },
    },
    menus: { 'test:menu': { title: 'Run', icon: 'play' } },
  };
  const env = { config: { actions: { run_action: action } } };
  const plugin = {
    env, manifest: { id: 'test-plugin' },
    app: { hotkeyManager: { printHotkeyForCommand(command_id) {
      lookups.push(command_id);
      return labels.get(command_id);
    } } },
    addCommand() {},
  };
  env.main = plugin;
  register_command_actions(plugin);
  const render = ({ menu_document = document_ref, item_document = menu_document } = {}) => {
    const menu = create_menu(menu_document, item_document);
    build_menu(env, 'test:menu', menu, { env });
    return menu.items[0];
  };
  return { env, plugin, action, labels, lookups, calls, render, document_ref };
}

test('command menus use the current native shortcut label without changing direct-action titles', async () => {
  const f = create_command_menu();
  f.labels.set('test-plugin:run', 'Ctrl+P');
  const item = f.render();
  assert.equal(item.title.nodeType, 11);
  assert.equal(menu_title_text(item), 'Run Ctrl+P');
  const container = item.title.childNodes[0];
  assert.equal(container.className, 'smart-menu-action-title');
  const shortcut = container.childNodes.at(-1);
  assert.equal(shortcut.tagName, 'SPAN');
  assert.equal(shortcut.className, 'smart-menu-action-hotkey');
  assert.deepEqual(shortcut.style, {});
  assert.deepEqual(f.lookups, ['test-plugin:run']);
  await item.on_click();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].event_source, 'menu:test:menu:run_action');
  assert.equal(resolve_menu_actions(f.env, 'test:menu', { env: f.env })[0].title, 'Run');

  // Reopening reads native settings again; cleared bindings must not revive exported defaults.
  f.labels.set('test-plugin:run', 'Alt+P');
  assert.equal(menu_title_text(f.render()), 'Run Alt+P');
  f.labels.set('test-plugin:run', '');
  assert.equal(f.render().title, 'Run');
});

test('explicit menu shortcut labels use the current context and take precedence over commands', () => {
  const f = create_command_menu();
  f.labels.set('test-plugin:run', 'Ctrl+P');
  f.action.menus['test:menu'].hotkey = 'Ctrl+Down';
  assert.equal(menu_title_text(f.render()), 'Run Ctrl+Down');
  f.action.menus['test:menu'].hotkey = function() {
    assert.equal(this.env, f.env);
    assert.equal(this.scope.env, f.env);
    assert.equal(this.action_key, 'run_action');
    return 'Ctrl+Shift+A';
  };
  assert.equal(menu_title_text(f.render()), 'Run Ctrl+Shift+A');
  assert.deepEqual(f.lookups, []);
});

test('an explicit empty menu shortcut suppresses command fallback without affecting execution', async () => {
  const f = create_command_menu();
  f.labels.set('test-plugin:run', 'Ctrl+P');
  f.action.menus['test:menu'].hotkey = () => '';
  const item = f.render();
  assert.equal(item.title, 'Run');
  assert.deepEqual(f.lookups, []);
  await item.on_click();
  assert.equal(f.calls.length, 1);
});

test('native hotkey formatting stays intact and does not enable a disabled menu action', async () => {
  const f = create_command_menu();
  f.labels.set('test-plugin:run', '\u2318\u21e7P');
  f.action.menus['test:menu'].disabled = true;
  const item = f.render();
  assert.equal(menu_title_text(item), 'Run \u2318\u21e7P');
  assert.equal(item.disabled, true);
  assert.equal(await item.on_click(), false);
  assert.equal(f.calls.length, 0);
});

test('menu hotkeys use the registered plugin owner in a shared environment', () => {
  const f = create_command_menu();
  const owner = f.plugin;
  f.env.main = { env: f.env, manifest: { id: 'another-plugin' }, app: owner.app };
  f.env.smart_env_configs = { first: { main: f.env.main }, second: { main: owner } };
  f.labels.set('test-plugin:run', 'Ctrl+P');
  f.labels.set('another-plugin:run', 'Wrong owner');
  assert.equal(menu_title_text(f.render()), 'Run Ctrl+P');
  assert.deepEqual(f.lookups, ['test-plugin:run']);
});

test('styled title uses the native item document and preserves literal title/hotkey text', () => {
  const f = create_command_menu();
  const item_document = create_menu_document();
  f.action.menus['test:menu'].title = '<b>Run</b>';
  f.labels.set('test-plugin:run', '<img src=x>');
  const item = f.render({ item_document });
  assert.equal(item.title.ownerDocument, item_document);
  assert.equal(item.title.childNodes.at(-1).ownerDocument, item_document);
  assert.equal(menu_title_text(item), '<b>Run</b> <img src=x>');
  assert.deepEqual(item.title.childNodes[0].childNodes.map(({ nodeType }) => nodeType), [3, 3, 1]);
});

test('styled title preserves an existing fragment and works without item-specific DOM', () => {
  const f = create_command_menu();
  const title = f.document_ref.createDocumentFragment();
  const label = f.document_ref.createElement('strong');
  label.textContent = 'Run';
  title.append(label);
  f.action.menus['test:menu'].title = title;
  f.labels.set('test-plugin:run', 'Ctrl+P');
  const item = f.render({ item_document: null });
  assert.equal(item.title.ownerDocument, f.document_ref);
  assert.equal(item.title.childNodes[0].childNodes[0], label);
  assert.equal(menu_title_text(item), 'Run Ctrl+P');
});

test('headless menus retain a readable title when no document is available', () => {
  const f = create_command_menu();
  f.labels.set('test-plugin:run', 'Ctrl+P');
  assert.equal(f.render({ menu_document: null }).title, 'Run (Ctrl+P)');
});

for (const missing of ['registration', 'matching action', 'commands export', 'same environment', 'native formatter']) {
  test(`menu labels stay plain without ${missing}`, () => {
    const f = create_command_menu();
    f.labels.set('test-plugin:run', 'Ctrl+P');
    if (missing === 'registration') f.plugin._registered_command_actions.clear();
    if (missing === 'matching action') f.plugin._registered_command_actions.set('run', 'different_action');
    if (missing === 'commands export') delete f.action.commands;
    if (missing === 'same environment') f.plugin.env = {};
    if (missing === 'native formatter') delete f.plugin.app.hotkeyManager.printHotkeyForCommand;
    assert.equal(f.render().title, 'Run');
    assert.deepEqual(f.lookups, []);
  });
}

test('an unavailable native hotkey formatter cannot break menu execution', async () => {
  const f = create_command_menu();
  f.plugin.app.hotkeyManager.printHotkeyForCommand = () => { throw new Error('Unavailable native formatter'); };
  const item = f.render();
  assert.equal(item.title, 'Run');
  await item.on_click();
  assert.equal(f.calls.length, 1);
});

test('menu discovery validates each declared action scope', () => {
  const env = {
    config: {
      actions: {
        item_action: {
          action() {},
          action_scope: {
            type: 'item',
            collection_key: 'smart_sources',
            item_arg: 'source_key',
          },
          menus: {
            'test:menu': true,
          },
        },
        env_action: {
          action() {},
          action_scope: {
            type: 'env',
          },
          menus: {
            'test:menu': true,
          },
        },
      },
    },
  };
  env.smart_sources = {
    env,
  };
  const scope = {
    env,
    collection: env.smart_sources,
  };

  assert.deepEqual(
    resolve_menu_actions(env, 'test:menu', scope)
      .map(({ action_key }) => action_key),
    ['item_action'],
  );
});

test('menu discovery rejects a foreign natural scope', () => {
  const env = {
    config: {
      actions: {
        foreign_action: {
          action() {},
          menus: {
            'test:menu': true,
          },
        },
      },
    },
  };
  const foreign_scope = {
    env: {
      config: {
        actions: {},
      },
    },
  };
  const menu = create_menu();

  assert.deepEqual(
    resolve_menu_actions(env, 'test:menu', foreign_scope),
    [],
  );
  assert.equal(build_menu(env, 'test:menu', menu, foreign_scope), menu);
  assert.equal(menu.items.length, 0);
});

test('menu discovery rejects unsupported placement values', () => {
  const env = {
    config: {
      actions: {
        invalid_action: {
          action() {},
          menus: {
            'test:menu': 'invalid',
          },
        },
      },
    },
  };

  assert.throws(
    () => resolve_menu_actions(env, 'test:menu', { env }),
    {
      message: 'Invalid menu specification.',
    },
  );
});

/** Event targets and a per-window clock keep hover tests deterministic. */
function create_hover_event_target() {
  const listeners = [];
  return {
    listeners,
    addEventListener(type, callback, capture = false) {
      if (listeners.some((listener) => {
        return listener.type === type
          && listener.callback === callback
          && listener.capture === capture;
      })) return;
      listeners.push({ type, callback, capture });
    },
    removeEventListener(type, callback, capture = false) {
      const index = listeners.findIndex((listener) => {
        return listener.type === type
          && listener.callback === callback
          && listener.capture === capture;
      });
      if (index >= 0) listeners.splice(index, 1);
    },
    dispatch(type, target = this, params = {}) {
      const event = {
        type,
        target,
        defaultPrevented: false,
        propagation_stopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagation_stopped = true; },
        stopImmediatePropagation() { this.propagation_stopped = true; },
        ...params,
      };
      listeners.slice()
        .filter((listener) => listener.type === type)
        .forEach((listener) => listener.callback(event))
      ;
      return event;
    },
  };
}

function create_hover_document() {
  const owner_document = create_hover_event_target();
  const owner_window = create_hover_event_target();
  const timers = new Map();
  let now = 0;
  let next_id = 0;

  Object.assign(owner_window, {
    setTimeout(callback, delay) {
      const id = next_id++;
      timers.set(id, { callback, at: now + delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    tick(duration) {
      const until = now + duration;
      while (timers.size) {
        const [id, timer] = Array.from(timers.entries())
          .sort((left, right) => left[1].at - right[1].at)[0];
        if (timer.at > until) break;
        now = timer.at;
        timers.delete(id);
        timer.callback();
      }
      now = until;
    },
  });
  Object.defineProperty(owner_window, 'pending_count', {
    get: () => timers.size,
  });
  owner_document.defaultView = owner_window;
  return owner_document;
}

/** Minimal native-menu surface for testing hover lifecycle calls, not rendering. */
function create_hover_menu(owner_document = create_hover_document()) {
  const menu = create_menu();
  const add_item = menu.addItem;
  const dom = create_hover_event_target();
  const listeners = dom.listeners;
  const hide_callbacks = [];
  dom.ownerDocument = owner_document;
  dom.isConnected = false;

  Object.assign(menu, {
    currentSubmenu: null,
    selected: -1,
    visible: false,
    calls: [],
    listeners,
    hide_callbacks,
    dom,
    onHide(callback) {
      hide_callbacks.push(callback);
    },
    hide() {
      this.closeSubmenu();
      this.visible = false;
      this.dom.isConnected = false;
      hide_callbacks.forEach((callback) => callback());
      return this;
    },
    addItem(callback) {
      return add_item.call(this, (item) => {
        item.dom = {
          closest(selector) {
            return selector === '.menu-item' ? this : null;
          },
        };
        item.setSubmenu = () => {
          item.submenu = create_hover_menu(owner_document);
          return item.submenu;
        };
        callback(item);
      });
    },
    closeSubmenu() {
      this.calls.push('close');
      if (this.currentSubmenu) {
        this.currentSubmenu.hide();
      }
      this.currentSubmenu = null;
    },
    select(index) {
      this.calls.push(['select', index]);
      this.selected = index;
    },
    openSubmenu(item) {
      this.calls.push(['open', item.title]);
      this.currentSubmenu = item.submenu;
      item.submenu.visible = true;
      item.submenu.dom.isConnected = true;
    },
  });

  return menu;
}

function create_hover_fixture() {
  const menu = create_hover_menu();
  const env = {
    config: {
      actions: {
        target_action: {
          action() {},
          menus: {
            'test:menu': {
              build() {
                this.menu.addItem((item) => {
                  item.setTitle('Change target');
                  const submenu = item.setSubmenu();
                  ['History', 'Blocks'].forEach((title) => {
                    submenu.addItem((child) => {
                      child.setTitle(title);
                      child.setSubmenu().addItem((leaf) => {
                        leaf.setTitle(`${title} target`);
                      });
                    });
                  });
                });
              },
            },
          },
        },
      },
    },
  };
  const scope = { env };
  build_menu(env, 'test:menu', menu, scope);
  const target_item = menu.items[0];
  const target_menu = target_item.submenu;
  const [history, blocks] = target_menu.items;

  const owner_document = menu.dom.ownerDocument;
  const clock = owner_document.defaultView;
  return { env, scope, menu, target_item, target_menu, history, blocks, owner_document, clock };
}

function dispatch_menu_hover(menu, target, type = 'mouseover') {
  return menu.dom.dispatch(type, target);
}

function set_open_submenu(menu, item) {
  menu.visible = true;
  menu.dom.isConnected = true;
  menu.selected = menu.items.indexOf(item);
  menu.currentSubmenu = item.submenu;
  item.submenu.visible = true;
  item.submenu.dom.isConnected = true;
}

test('adjacent submenus switch in both directions without reopening the parent', () => {
  const { menu, target_item, target_menu, history, blocks, clock } = create_hover_fixture();
  set_open_submenu(menu, target_item);
  set_open_submenu(target_menu, history);

  for (const [previous, next] of [[history, blocks], [blocks, history], [history, blocks]]) {
    target_menu.calls.length = 0;
    dispatch_menu_hover(target_menu, next.dom);
    clock.tick(249);
    assert.equal(target_menu.currentSubmenu, previous.submenu);
    assert.deepEqual(target_menu.calls, []);
    clock.tick(1);

    assert.equal(target_menu.currentSubmenu, next.submenu);
    assert.equal(previous.submenu.visible, false);
    assert.equal(next.submenu.visible, true);
    assert.equal(target_menu.selected, target_menu.items.indexOf(next));
    assert.deepEqual(target_menu.calls, [
      'close',
      ['select', target_menu.items.indexOf(next)],
      ['open', next.title],
    ]);
    assert.equal(menu.currentSubmenu, target_menu);
    assert.equal(target_menu.visible, true);
  }
});

test('pointerover followed by mouseover switches a submenu only once', () => {
  const { target_menu, history, blocks, clock } = create_hover_fixture();
  set_open_submenu(target_menu, history);
  const icon = { closest: () => blocks.dom };

  dispatch_menu_hover(target_menu, icon, 'pointerover');
  clock.tick(100);
  dispatch_menu_hover(target_menu, icon, 'mouseover');
  assert.equal(clock.pending_count, 1);
  clock.tick(149);
  assert.equal(target_menu.currentSubmenu, history.submenu);
  clock.tick(1);

  assert.equal(target_menu.currentSubmenu, blocks.submenu);
  assert.deepEqual(target_menu.calls, ['close', ['select', 1], ['open', 'Blocks']]);
  assert.equal(target_menu.listeners
    .filter((listener) => listener.type.endsWith('over'))
    .every((listener) => listener.capture === true), true);
  assert.equal(clock.pending_count, 0);
});

test('first-open timing and hovering the already-open item remain native', () => {
  const { target_menu, history, clock } = create_hover_fixture();

  dispatch_menu_hover(target_menu, history.dom);
  clock.tick(500);
  assert.deepEqual(target_menu.calls, []);
  assert.equal(target_menu.currentSubmenu, null);

  set_open_submenu(target_menu, history);
  dispatch_menu_hover(target_menu, history.dom);
  clock.tick(500);
  assert.deepEqual(target_menu.calls, []);
  assert.equal(target_menu.currentSubmenu, history.submenu);
});

test('nested hover events leave ancestor selections and child clicks intact', async () => {
  const { menu, target_item, target_menu, history, blocks, clock } = create_hover_fixture();
  set_open_submenu(menu, target_item);
  set_open_submenu(target_menu, history);

  // Capture reaches ancestors first, but only the row's own menu should switch.
  dispatch_menu_hover(menu, blocks.dom, 'pointerover');
  dispatch_menu_hover(target_menu, blocks.dom, 'pointerover');
  clock.tick(250);
  const leaf = blocks.submenu.items[0];
  dispatch_menu_hover(menu, leaf.dom);
  dispatch_menu_hover(target_menu, leaf.dom);
  dispatch_menu_hover(blocks.submenu, leaf.dom);

  let click_count = 0;
  leaf.onClick(() => { click_count += 1; });
  await leaf.on_click();

  assert.deepEqual(menu.calls, []);
  assert.equal(menu.currentSubmenu, target_menu);
  assert.equal(menu.selected, 0);
  assert.equal(target_menu.currentSubmenu, blocks.submenu);
  assert.equal(target_menu.selected, 1);
  assert.equal(click_count, 1);
});

test('disabled adjacent submenu items do not override native handling', () => {
  const { target_menu, history, blocks, clock } = create_hover_fixture();
  set_open_submenu(target_menu, history);
  blocks.setDisabled(true);

  dispatch_menu_hover(target_menu, blocks.dom, 'pointerover');
  dispatch_menu_hover(target_menu, blocks.dom);
  clock.tick(500);

  assert.deepEqual(target_menu.calls, []);
  assert.equal(target_menu.currentSubmenu, history.submenu);
  assert.equal(blocks.submenu.visible, false);
});

test('hovering an ordinary sibling closes the old child without opening a menu', () => {
  const { target_menu, history, clock } = create_hover_fixture();
  target_menu.addItem((item) => item.setTitle('Refresh'));
  set_open_submenu(target_menu, history);

  dispatch_menu_hover(target_menu, target_menu.items[2].dom);
  clock.tick(249);
  assert.equal(target_menu.currentSubmenu, history.submenu);
  clock.tick(1);

  assert.deepEqual(target_menu.calls, ['close', ['select', 2]]);
  assert.equal(target_menu.currentSubmenu, null);
  assert.equal(history.submenu.visible, false);
});

test('padding, separators, and unrelated rows do not close an open submenu', () => {
  const { target_menu, history, clock } = create_hover_fixture();
  target_menu.addSeparator();
  set_open_submenu(target_menu, history);

  for (const target of [null, {}, { closest: () => null }, { closest: () => ({}) }]) {
    dispatch_menu_hover(target_menu, target);
  }
  clock.tick(500);

  assert.deepEqual(target_menu.calls, []);
  assert.equal(target_menu.currentSubmenu, history.submenu);
});

test('composed builds bind new child menus without duplicating existing handlers', () => {
  const { env, scope, menu, target_menu } = create_hover_fixture();
  env.config.actions.more_action = {
    action() {},
    menus: {
      'test:more': {
        build() {
          this.menu.addItem((item) => {
            const submenu = item.setSubmenu();
            submenu.addItem((child) => child.setSubmenu());
          });
        },
      },
    },
  };

  build_menu(env, 'test:more', menu, scope);
  build_menu(env, 'test:more', menu, scope);

  assert.equal(menu.listeners.length, 4);
  assert.equal(target_menu.listeners.length, 4);
  assert.equal(menu.items[1].submenu.listeners.length, 4);
  assert.equal(menu.items[2].submenu.listeners.length, 4);
  assert.equal(target_menu.items[0].submenu.listeners.length, 0);
  assert.equal(menu.hide_callbacks.length, 1);
  assert.equal(target_menu.hide_callbacks.length, 1);
});

test('closing a branch closes its descendants and allows the branch to reopen', () => {
  const { menu, target_item, target_menu, history, blocks, clock } = create_hover_fixture();
  menu.addItem((item) => {
    item.setTitle('Other');
    item.setSubmenu().addItem((child) => child.setTitle('Other action'));
  });
  const other = menu.items[1];
  set_open_submenu(menu, target_item);
  set_open_submenu(target_menu, history);

  dispatch_menu_hover(menu, other.dom);
  clock.tick(250);
  assert.equal(target_menu.visible, false);
  assert.equal(history.submenu.visible, false);
  assert.equal(target_menu.currentSubmenu, null);

  dispatch_menu_hover(menu, target_item.dom);
  clock.tick(250);
  assert.equal(target_menu.visible, true);
  assert.equal(other.submenu.visible, false);
  // The first child still opens natively after re-entering its parent.
  set_open_submenu(target_menu, blocks);
  dispatch_menu_hover(target_menu, history.dom);
  clock.tick(250);
  assert.equal(target_menu.currentSubmenu, history.submenu);
  assert.equal(blocks.submenu.visible, false);
});

test('hosts without the required native menu capabilities are left untouched', () => {
  for (const capability of ['dom', 'closeSubmenu', 'select', 'openSubmenu']) {
    const { env, scope } = create_hover_fixture();
    const menu = create_hover_menu();
    delete menu[capability];

    assert.doesNotThrow(() => build_menu(env, 'test:menu', menu, scope));
    assert.equal(menu.listeners.length, 0);
    assert.equal(menu.items[0].submenu.listeners.length, 4);
  }
});

test('foreign scopes do not attach handlers to an existing menu', () => {
  const { env } = create_hover_fixture();
  const menu = create_hover_menu();
  menu.addItem((item) => item.setSubmenu());

  build_menu(env, 'test:menu', menu, { env: { config: { actions: {} } } });

  assert.equal(menu.listeners.length, 0);
  assert.equal(menu.items.length, 1);
});


test('a brief excursion over a sibling is cancelled by returning to the open row', () => {
  const { target_menu, history, blocks, clock, owner_document } = create_hover_fixture();
  set_open_submenu(target_menu, history);

  dispatch_menu_hover(target_menu, blocks.dom);
  clock.tick(100);
  dispatch_menu_hover(target_menu, history.dom);
  clock.tick(500);

  assert.equal(target_menu.currentSubmenu, history.submenu);
  assert.deepEqual(target_menu.calls, []);
  assert.equal(clock.pending_count, 0);
  assert.equal(owner_document.listeners.length, 0);
  assert.equal(clock.listeners.length, 0);
});

test('leaving the parent for a separately mounted submenu cancels a pending switch', () => {
  for (const type of ['pointerleave', 'mouseleave']) {
    const { target_menu, history, blocks, clock } = create_hover_fixture();
    set_open_submenu(target_menu, history);

    dispatch_menu_hover(target_menu, blocks.dom);
    clock.tick(100);
    dispatch_menu_hover(target_menu, target_menu.dom, type);
    dispatch_menu_hover(history.submenu, history.submenu.items[0].dom);
    clock.tick(500);

    assert.equal(target_menu.currentSubmenu, history.submenu);
    assert.deepEqual(target_menu.calls, []);
    assert.equal(clock.pending_count, 0);
  }
});

test('re-entering a nested child cancels an ancestor switch without changing selection', () => {
  const { target_menu, history, blocks, clock } = create_hover_fixture();
  set_open_submenu(target_menu, history);

  dispatch_menu_hover(target_menu, blocks.dom);
  clock.tick(100);
  dispatch_menu_hover(target_menu, history.submenu.items[0].dom);
  clock.tick(500);

  assert.equal(target_menu.currentSubmenu, history.submenu);
  assert.equal(target_menu.selected, 0);
  assert.deepEqual(target_menu.calls, []);
  assert.equal(clock.pending_count, 0);
});

test('moving across siblings gives only the latest row a fresh grace period', () => {
  const { target_menu, history, blocks, clock, owner_document } = create_hover_fixture();
  target_menu.addItem((item) => item.setTitle('Other').setSubmenu());
  const other = target_menu.items[2];
  set_open_submenu(target_menu, history);

  dispatch_menu_hover(target_menu, blocks.dom);
  clock.tick(100);
  dispatch_menu_hover(target_menu, other.dom);
  assert.equal(clock.pending_count, 1);
  assert.equal(owner_document.listeners.length, 4);
  clock.tick(249);
  assert.equal(target_menu.currentSubmenu, history.submenu);
  clock.tick(1);

  assert.equal(target_menu.currentSubmenu, other.submenu);
  assert.deepEqual(target_menu.calls, ['close', ['select', 2], ['open', 'Other']]);
  assert.equal(blocks.submenu.visible, false);
  assert.equal(owner_document.listeners.length, 0);
  assert.equal(clock.listeners.length, 0);
});

test('padding, separators, disabled rows, and unrelated rows cancel pending switches', () => {
  for (const kind of ['padding', 'separator', 'disabled', 'unrelated']) {
    const { target_menu, history, blocks, clock } = create_hover_fixture();
    target_menu.addItem((item) => item.setTitle('Disabled').setDisabled(true));
    target_menu.addSeparator();
    const targets = {
      padding: target_menu.dom,
      separator: { closest: () => null },
      disabled: target_menu.items[2].dom,
      unrelated: { closest: () => ({}) },
    };
    set_open_submenu(target_menu, history);

    dispatch_menu_hover(target_menu, blocks.dom);
    clock.tick(100);
    dispatch_menu_hover(target_menu, targets[kind]);
    clock.tick(500);

    assert.equal(target_menu.currentSubmenu, history.submenu);
    assert.deepEqual(target_menu.calls, []);
    assert.equal(clock.pending_count, 0);
  }
});

test('explicit input cancels pending hover without consuming native events', () => {
  for (const type of ['keydown', 'pointerdown', 'mousedown', 'click']) {
    const { target_menu, history, blocks, clock, owner_document } = create_hover_fixture();
    set_open_submenu(target_menu, history);
    const hover_event = dispatch_menu_hover(target_menu, blocks.dom);
    clock.tick(100);
    const event = owner_document.dispatch(type, blocks.dom, { key: 'Escape' });
    clock.tick(500);

    assert.equal(target_menu.currentSubmenu, history.submenu);
    assert.deepEqual(target_menu.calls, []);
    assert.equal(hover_event.defaultPrevented, false);
    assert.equal(hover_event.propagation_stopped, false);
    assert.equal(event.defaultPrevented, false);
    assert.equal(event.propagation_stopped, false);
    assert.equal(clock.pending_count, 0);
    assert.equal(owner_document.listeners.length, 0);
  }
});

test('a click still runs its action immediately during the grace period', async () => {
  const { target_menu, history, blocks, clock, owner_document } = create_hover_fixture();
  let click_count = 0;
  target_menu.addItem((item) => {
    item.setTitle('Refresh').onClick(() => { click_count += 1; });
  });
  const refresh = target_menu.items[2];
  set_open_submenu(target_menu, history);
  dispatch_menu_hover(target_menu, blocks.dom);

  owner_document.dispatch('click', refresh.dom);
  await refresh.on_click();
  assert.equal(click_count, 1);
  assert.equal(clock.pending_count, 0);
  clock.tick(500);
  assert.deepEqual(target_menu.calls, []);
});

test('dismissal clears hover state before the same branch is reopened', () => {
  const { target_menu, history, blocks, clock, owner_document } = create_hover_fixture();
  let hidden_count = 0;
  target_menu.onHide(() => { hidden_count += 1; });
  set_open_submenu(target_menu, history);
  dispatch_menu_hover(target_menu, blocks.dom);
  clock.tick(100);

  target_menu.hide();
  assert.equal(hidden_count, 1);
  assert.equal(clock.pending_count, 0);
  assert.equal(owner_document.listeners.length, 0);
  assert.equal(clock.listeners.length, 0);
  set_open_submenu(target_menu, history);
  target_menu.calls.length = 0;
  clock.tick(500);
  assert.equal(target_menu.currentSubmenu, history.submenu);
  assert.deepEqual(target_menu.calls, []);

  dispatch_menu_hover(target_menu, blocks.dom);
  clock.tick(250);
  assert.equal(target_menu.currentSubmenu, blocks.submenu);
});

test('closing an ancestor cancels pending work in its descendants', () => {
  const { menu, target_item, target_menu, history, blocks, clock, owner_document } = create_hover_fixture();
  set_open_submenu(menu, target_item);
  set_open_submenu(target_menu, history);
  dispatch_menu_hover(target_menu, blocks.dom);

  menu.hide();
  assert.equal(clock.pending_count, 0);
  assert.equal(owner_document.listeners.length, 0);
  target_menu.calls.length = 0;
  clock.tick(500);
  assert.equal(target_menu.visible, false);
  assert.equal(blocks.submenu.visible, false);
  assert.deepEqual(target_menu.calls, []);
});

test('native navigation wins over a stale pending hover', () => {
  const { target_menu, history, blocks, clock } = create_hover_fixture();
  target_menu.addItem((item) => item.setTitle('Native').setSubmenu());
  const native_item = target_menu.items[2];
  set_open_submenu(target_menu, history);
  dispatch_menu_hover(target_menu, blocks.dom);

  target_menu.closeSubmenu();
  set_open_submenu(target_menu, native_item);
  target_menu.calls.length = 0;
  clock.tick(250);

  assert.equal(target_menu.currentSubmenu, native_item.submenu);
  assert.deepEqual(target_menu.calls, []);
  assert.equal(clock.pending_count, 0);
});

test('detached menus cannot be changed by a delayed hover', () => {
  for (const detach_child of [false, true]) {
    const { target_menu, history, blocks, clock, owner_document } = create_hover_fixture();
    set_open_submenu(target_menu, history);
    dispatch_menu_hover(target_menu, blocks.dom);
    (detach_child ? history.submenu : target_menu).dom.isConnected = false;
    clock.tick(250);

    assert.deepEqual(target_menu.calls, []);
    assert.equal(clock.pending_count, 0);
    assert.equal(owner_document.listeners.length, 0);
  }
});

test('pending rows are revalidated after becoming disabled or being removed', () => {
  for (const remove of [false, true]) {
    const { target_menu, history, blocks, clock } = create_hover_fixture();
    set_open_submenu(target_menu, history);
    dispatch_menu_hover(target_menu, blocks.dom);
    if (remove) target_menu.items.splice(1, 1);
    else blocks.setDisabled(true);
    clock.tick(250);

    assert.equal(target_menu.currentSubmenu, history.submenu);
    assert.deepEqual(target_menu.calls, []);
    assert.equal(clock.pending_count, 0);
  }
});

test('a reordered pending row is selected using its current index', () => {
  const { target_menu, history, blocks, clock } = create_hover_fixture();
  set_open_submenu(target_menu, history);
  dispatch_menu_hover(target_menu, blocks.dom);
  target_menu.items.reverse();
  clock.tick(250);

  assert.equal(target_menu.currentSubmenu, blocks.submenu);
  assert.deepEqual(target_menu.calls, ['close', ['select', 0], ['open', 'Blocks']]);
});

test('window blur clears pending work and temporary listeners', () => {
  const { target_menu, history, blocks, clock, owner_document } = create_hover_fixture();
  set_open_submenu(target_menu, history);
  dispatch_menu_hover(target_menu, blocks.dom);
  clock.dispatch('blur');
  clock.tick(500);

  assert.equal(target_menu.currentSubmenu, history.submenu);
  assert.deepEqual(target_menu.calls, []);
  assert.equal(clock.pending_count, 0);
  assert.equal(owner_document.listeners.length, 0);
  assert.equal(clock.listeners.length, 0);
});

test('hover clocks and explicit input are isolated to the owning window', () => {
  const first = create_hover_fixture();
  const second = create_hover_fixture();
  for (const fixture of [first, second]) {
    set_open_submenu(fixture.target_menu, fixture.history);
    dispatch_menu_hover(fixture.target_menu, fixture.blocks.dom);
  }

  first.owner_document.dispatch('keydown', first.target_menu.dom);
  first.clock.tick(500);
  second.clock.tick(249);
  assert.equal(first.target_menu.currentSubmenu, first.history.submenu);
  assert.equal(second.target_menu.currentSubmenu, second.history.submenu);
  second.clock.tick(1);
  assert.equal(second.target_menu.currentSubmenu, second.blocks.submenu);
  assert.equal(first.clock.pending_count, 0);
  assert.equal(second.clock.pending_count, 0);
});

test('menus shown in a different document use that document for timers and input', () => {
  const { target_menu, history, blocks, clock, owner_document } = create_hover_fixture();
  const shown_document = create_hover_document();
  target_menu.dom.ownerDocument = shown_document;
  set_open_submenu(target_menu, history);
  dispatch_menu_hover(target_menu, blocks.dom);

  assert.equal(clock.pending_count, 0);
  assert.equal(owner_document.listeners.length, 0);
  assert.equal(shown_document.defaultView.pending_count, 1);
  shown_document.dispatch('keydown', target_menu.dom);
  shown_document.defaultView.tick(500);
  assert.equal(target_menu.currentSubmenu, history.submenu);
  assert.equal(shown_document.listeners.length, 0);
});

test('a document change invalidates an old timer and allows a fresh hover', () => {
  const { target_menu, history, blocks, clock, owner_document } = create_hover_fixture();
  const shown_document = create_hover_document();
  set_open_submenu(target_menu, history);
  dispatch_menu_hover(target_menu, blocks.dom);
  clock.tick(100);
  target_menu.dom.ownerDocument = shown_document;
  clock.tick(150);

  assert.equal(target_menu.currentSubmenu, history.submenu);
  assert.equal(owner_document.listeners.length, 0);
  dispatch_menu_hover(target_menu, blocks.dom);
  shown_document.defaultView.tick(250);
  assert.equal(target_menu.currentSubmenu, blocks.submenu);
});
