import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function event_target() {
  const listeners = new Map();
  return {
    addEventListener(name, callback, capture = false) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push({ callback, capture: !!capture });
    },
    removeEventListener(name, callback, capture = false) {
      listeners.set(name, (listeners.get(name) || []).filter((entry) => entry.callback !== callback || entry.capture !== !!capture));
    },
    emit(event, capture) {
      event.currentTarget = this;
      for (const entry of [...listeners.get(event.type) || []]) {
        if (event.immediate_stopped) break;
        if (entry.capture === capture) entry.callback(event);
      }
    },
    count(name) { return (listeners.get(name) || []).length; },
  };
}

function create_document() {
  const doc = {
    ...event_target(), focused: true, native_escapes: 0, window_keys: [],
    hasFocus() { return this.focused; },
    defaultView: event_target(),
    createElement(tag) {
      const attributes = new Map();
      const migrations = new Set();
      return {
        ...event_target(), nodeType: 1, tagName: tag.toUpperCase(), ownerDocument: doc,
        parentElement: null, children: [],
        get isConnected() { return this === doc.body || !!this.parentElement?.isConnected; },
        get isContentEditable() {
          if (attributes.has('contenteditable')) return attributes.get('contenteditable') !== 'false';
          return this.parentElement?.isContentEditable || false;
        },
        setAttribute(name, value) { attributes.set(name, String(value)); },
        getAttribute(name) { return attributes.get(name) ?? null; },
        hasAttribute(name) { return attributes.has(name); },
        append(...nodes) {
          for (const child of nodes) { child.parentElement = this; this.children.push(child); }
        },
        contains(target) {
          for (let node = target; node; node = node.parentElement) if (node === this) return true;
          return false;
        },
        focus() { this.ownerDocument.activeElement = this; },
        remove() {
          if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
          this.parentElement = null;
        },
        onWindowMigrated(callback) { migrations.add(callback); return () => migrations.delete(callback); },
        migrated() { for (const callback of [...migrations]) callback(); },
        migration_count() { return migrations.size; },
      };
    },
  };
  doc.body = doc.createElement('body'); doc.activeElement = doc.body;
  // Native last-note navigation runs at the window bubble boundary, after view/document handlers.
  doc.defaultView.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    doc.window_keys.push(event.key);
    if (event.key === 'Escape') doc.native_escapes++;
  });
  return doc;
}

function keydown(target, options = {}) {
  const event = {
    type: 'keydown', key: 'Escape', target, repeat: false, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagation_stopped = true; },
    stopImmediatePropagation() { this.propagation_stopped = true; this.immediate_stopped = true; },
    ...options,
  };
  const ancestors = [];
  for (let node = target; node; node = node.parentElement) ancestors.push(node);
  const doc = target.ownerDocument;
  if (ancestors.includes(doc.body)) ancestors.push(doc, doc.defaultView);
  for (const node of [...ancestors].reverse()) {
    node.emit?.(event, true);
    if (event.propagation_stopped) return event;
  }
  for (const node of ancestors) {
    node.emit?.(event, false);
    if (event.propagation_stopped) break;
  }
  return event;
}

// Execute the actual shared class; only the native ItemView and DOM boundaries are supplied.
function create_fixture(before_constructor) {
  const doc = create_document();
  const root = { doc }, left = {}, right = {}, floating = {};
  let branch = root;
  const cleanups = [];
  const container = doc.createElement('div'), content = doc.createElement('div');
  container.append(doc.createElement('div'), content); doc.body.append(container);
  const app = { workspace: { rootSplit: root, leftSplit: left, rightSplit: right, floatingSplit: floating } };
  const leaf = { getRoot: () => branch };
  app.workspace.activeLeaf = leaf;
  before_constructor?.(doc);
  const context = vm.createContext({
    console, Platform: { isMobile: false },
    ItemView: class {
      constructor(leaf) { this.leaf = leaf; this.containerEl = container; }
      register(callback) { cleanups.push(callback); }
    },
  });
  const file_url = new URL('./smart_item_view.js', import.meta.url);
  const source = readFileSync(file_url, 'utf8')
    .replace(/^import[\s\S]*?;\r?\n/gm, '')
    .replace(/^export /gm, '');
  vm.runInContext(source, context, { filename: file_url.pathname });
  const SmartItemView = vm.runInContext('SmartItemView', context);
  const view = new SmartItemView(leaf, { app, env: {} }); leaf.view = view;
  return {
    app, doc, root, left, right, leaf, view, container, content,
    set_branch(value) { branch = value; },
    migrate(next_doc) {
      container.remove();
      const move = (node) => { node.ownerDocument = next_doc; node.children.forEach(move); };
      move(container); next_doc.body.append(container);
      branch = next_doc === doc ? root : floating;
      container.migrated();
    },
    close() { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); container.remove(); },
  };
}

test('unclaimed Escape stays in the active main view without preventing local behavior', () => {
  const f = create_fixture(), button = f.doc.createElement('button'); f.content.append(button);
  for (const target of [button, f.content, f.container, f.doc.body]) {
    target.focus();
    const event = keydown(target);
    assert.equal(event.propagation_stopped, true); assert.equal(event.defaultPrevented, false);
    assert.ok(!event.immediate_stopped);
    assert.equal(f.doc.native_escapes, 0); assert.equal(f.doc.activeElement, target);
    keydown(target, { repeat: true });
    assert.equal(f.doc.native_escapes, 0);
  }
  button.focus();
  keydown({ nodeType: 3, ownerDocument: f.doc, parentElement: button });
  assert.equal(f.doc.native_escapes, 0);
});

test('inputs, locked contenteditables and input roles retain native Escape', () => {
  const f = create_fixture();
  const inputs = ['input', 'textarea', 'select'].map((tag) => f.doc.createElement(tag));
  inputs[0].disabled = true;
  for (const attribute of [['contenteditable', 'true'], ['contenteditable', 'plaintext-only'], ['contenteditable', 'false'], ['role', 'textbox'], ['role', 'searchbox'], ['role', 'combobox']]) {
    const host = f.doc.createElement('div'); host.setAttribute(...attribute);
    const child = f.doc.createElement('span'); host.append(child); f.content.append(host); inputs.push(child);
  }
  for (const target of inputs) {
    if (!target.parentElement) f.content.append(target);
    target.focus();
    const before = f.doc.native_escapes;
    const event = keydown(target);
    assert.ok(!event.propagation_stopped); assert.equal(f.doc.native_escapes, before + 1);
  }
});

test('modified keys, composition and already handled Escape are left alone', () => {
  const f = create_fixture(); f.content.focus();
  for (const options of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { key: 'Enter' }, { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }]) {
    const event = keydown(f.content, options);
    assert.ok(!event.propagation_stopped);
  }
  assert.deepEqual(f.doc.window_keys, ['Escape', 'Escape', 'Escape', 'Escape', 'Enter', 'Escape', 'Escape']);
});

test('unrelated controls, inactive views and unfocused windows keep their native behavior', () => {
  const f = create_fixture(), other = f.doc.createElement('button'); f.doc.body.append(other);
  other.focus(); keydown(other); assert.equal(f.doc.native_escapes, 1);
  for (const change of [
    () => { f.app.workspace.activeLeaf = {}; },
    () => { f.leaf.view = {}; },
    () => { f.doc.focused = false; },
    () => { f.doc.activeElement = other; },
    () => { f.set_branch(undefined); delete f.app.workspace.rootSplit; },
  ]) {
    f.app.workspace.activeLeaf = f.leaf; f.leaf.view = f.view; f.doc.focused = true; f.doc.body.focus();
    change();
    const before = f.doc.native_escapes;
    keydown(f.doc.body); assert.equal(f.doc.native_escapes, before + 1);
  }
  const foreign = create_document(); keydown(foreign.body);
  assert.equal(foreign.native_escapes, 1);
});

test('native editor and menu handlers retain priority before the document fallback', () => {
  const f = create_fixture(), editor = f.doc.createElement('div');
  editor.setAttribute('contenteditable', 'plaintext-only'); f.content.append(editor); editor.focus();
  let cancellations = 0;
  const cancel_edit = (event) => {
    if (event.target !== editor) return;
    cancellations++; event.preventDefault(); event.stopPropagation(); f.content.focus();
  };
  f.doc.defaultView.addEventListener('keydown', cancel_edit, true);
  keydown(editor);
  assert.equal(cancellations, 1); assert.equal(f.doc.native_escapes, 0);
  keydown(f.content, { repeat: true }); keydown(f.content);
  assert.equal(cancellations, 1); assert.equal(f.doc.native_escapes, 0);
  f.doc.defaultView.removeEventListener('keydown', cancel_edit, true);
  let dismissed = 0;
  f.doc.defaultView.addEventListener('keydown', (event) => { dismissed++; event.preventDefault(); }, true);
  const event = keydown(f.content);
  assert.equal(dismissed, 1); assert.equal(event.defaultPrevented, true); assert.ok(!event.propagation_stopped);
  assert.equal(f.doc.native_escapes, 0);
});

test('dialog, menu and suggestion controls retain their existing dismissal route', () => {
  const f = create_fixture();
  for (const role of ['dialog', 'alertdialog', 'menu', 'listbox']) {
    const overlay = f.doc.createElement('div'); overlay.setAttribute('role', role);
    const button = f.doc.createElement('button'); overlay.append(button); f.content.append(overlay); button.focus();
    const before = f.doc.native_escapes;
    const event = keydown(button);
    assert.ok(!event.propagation_stopped); assert.equal(f.doc.native_escapes, before + 1);
    overlay.remove();
  }
});

test('document handlers still run before or after the shared fallback', () => {
  for (const before of [true, false]) {
    let local_escapes = 0;
    const local_handler = (event) => {
      if (event.defaultPrevented) return;
      local_escapes++; event.preventDefault();
    };
    const f = create_fixture(before ? (doc) => doc.addEventListener('keydown', local_handler) : undefined);
    if (!before) f.doc.addEventListener('keydown', local_handler);
    f.content.focus(); keydown(f.content);
    assert.equal(local_escapes, 1); assert.equal(f.doc.native_escapes, 0);
  }
});

test('live pane placement preserves sidebars and rebinds across popout migration', () => {
  const f = create_fixture(); f.content.focus();
  for (const sidebar of [f.left, f.right]) {
    f.set_branch(sidebar); keydown(f.content);
  }
  assert.equal(f.doc.native_escapes, 2);
  f.set_branch(f.root); keydown(f.content); assert.equal(f.doc.native_escapes, 2);
  const popout_doc = create_document();
  f.migrate(popout_doc); popout_doc.body.focus(); keydown(popout_doc.body);
  assert.equal(popout_doc.native_escapes, 0); assert.equal(f.doc.count('keydown'), 0);
  assert.equal(popout_doc.count('keydown'), 1);
  keydown(f.doc.body); assert.equal(f.doc.native_escapes, 3);
  f.migrate(f.doc); f.doc.body.focus(); keydown(f.doc.body);
  assert.equal(f.doc.native_escapes, 3); assert.equal(popout_doc.count('keydown'), 0);
  assert.equal(f.doc.count('keydown'), 1); assert.equal(f.container.migration_count(), 1);
});

test('disposal removes this view listener and migration hook without touching other handlers', () => {
  const f = create_fixture();
  let other_calls = 0;
  f.doc.addEventListener('keydown', () => { other_calls++; });
  f.content.focus(); keydown(f.content);
  assert.equal(f.doc.native_escapes, 0); assert.equal(other_calls, 1);
  f.close();
  assert.equal(f.doc.count('keydown'), 1); assert.equal(f.container.migration_count(), 0);
  keydown(f.doc.body);
  assert.equal(other_calls, 2); assert.equal(f.doc.native_escapes, 1);
});
