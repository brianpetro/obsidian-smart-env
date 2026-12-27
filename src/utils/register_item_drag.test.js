import test from 'node:test';
import assert from 'node:assert/strict';
import { read_smart_drag_data } from './smart_drag_drop.js';
import { register_item_drag } from './register_item_drag.js';

function create_data_transfer() {
  const data = {};
  return {
    getData(type) {
      return data[type] || '';
    },
    setData(type, value) {
      data[type] = value;
    },
  };
}

test('register_item_drag preserves repeated native drag lifecycles and writes Smart identity', () => {
  let dragstart_handler = null;
  let dragend_handler = null;
  const native_calls = [];
  const emitted_events = [];
  const container = {
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    addEventListener(event_name, handler) {
      if (event_name === 'dragstart') dragstart_handler = handler;
      if (event_name === 'dragend') dragend_handler = handler;
    },
  };
  const drag_manager = {
    dragLink(event, link_text) {
      native_calls.push({ type: 'dragLink', event, link_text });
      return { link_text };
    },
    onDragStart(event, drag_data) {
      native_calls.push({ type: 'onDragStart', event, drag_data });
    },
    onDragEnd() {
      native_calls.push({ type: 'onDragEnd' });
    },
  };
  const item = {
    collection_key: 'smart_blocks',
    key: 'Folder/Note.md#Heading',
    env: {
      obsidian_app: {
        dragManager: drag_manager,
      },
    },
    emit_event(event_key) {
      emitted_events.push(event_key);
    },
  };

  register_item_drag(container, item, {
    drag_event_key: 'connections:drag_result',
  });

  assert.equal(container.attributes.draggable, 'true');
  assert.equal(typeof dragstart_handler, 'function');
  assert.equal(typeof dragend_handler, 'function');

  const event = {
    dataTransfer: create_data_transfer(),
  };
  dragstart_handler(event);

  assert.equal(native_calls[0].type, 'dragLink');
  assert.equal(native_calls[1].type, 'onDragStart');
  assert.deepEqual(read_smart_drag_data(event.dataTransfer)?.items, [
    {
      collection_key: 'smart_blocks',
      item_key: 'Folder/Note.md#Heading',
    },
  ]);
  assert.deepEqual(emitted_events, ['connections:drag_result']);

  dragend_handler();
  assert.equal(native_calls[2].type, 'onDragEnd');

  const second_event = {
    dataTransfer: create_data_transfer(),
  };
  dragstart_handler(second_event);
  dragend_handler();

  assert.deepEqual(read_smart_drag_data(second_event.dataTransfer)?.items, [
    {
      collection_key: 'smart_blocks',
      item_key: 'Folder/Note.md#Heading',
    },
  ]);
  assert.deepEqual(native_calls.map(({ type }) => type), [
    'dragLink',
    'onDragStart',
    'onDragEnd',
    'dragLink',
    'onDragStart',
    'onDragEnd',
  ]);
  assert.deepEqual(emitted_events, [
    'connections:drag_result',
    'connections:drag_result',
  ]);
});
