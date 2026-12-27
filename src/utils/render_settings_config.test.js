import test from 'node:test';
import assert from 'node:assert/strict';
import { SecretComponent, Setting } from 'obsidian';
import { resolve_group_settings_config } from './settings_config_utils.js';
import {
  create_settings_group_rerender,
  render_settings_config,
  render_settings_group,
} from './render_settings_config.js';

function create_test_element() {
  return {
    createDiv: create_test_element,
    setText() {},
    addClass() {},
  };
}

test('settings resolve named and default groups for objects and scoped functions', () => {
  const scope = { group_name: 'Scoped' };
  const config = owner => ({
    foo: { type: 'text', group: owner.group_name },
    bar: { type: 'number' },
  });
  for (const input of [config(scope), config]) {
    assert.deepEqual(resolve_group_settings_config(input, scope, 'Scoped', 'Settings'), {
      foo: { type: 'text', group: 'Scoped' },
    });
    assert.deepEqual(resolve_group_settings_config(input, scope, 'Settings', 'Settings'), {
      bar: { type: 'number' },
    });
  }
});

test('resolve all settings once and refresh only the live, changed group', () => {
  const original = Setting.prototype.addDropdown;
  const values = [];
  let change;
  Setting.prototype.addDropdown = function (callback) {
    callback({
      setValue(value) { values.push(value); },
      onChange(fn) { change = fn; },
    });
    return this;
  };

  try {
    const group = { ...create_test_element(), isConnected: true, replaceChildren() {} };
    const scope = {
      settings: {
        first: 'A',
        get second() { return 'B'; },
        // Simulate a settings:changed listener that already replaced the panel.
        set second(value) { group.isConnected = false; },
        other: 'C',
      },
    };
    let evaluations = 0;
    const config = () => {
      evaluations++;
      return {
        other: { type: 'dropdown', group: 'Other' },
        [scope.settings.first === 'A' ? 'first' : 'second']: { type: 'dropdown' },
      };
    };
    const groups = [create_test_element(), group];
    const container = { createDiv: () => groups.shift() };
    render_settings_config(config, scope, container, {
      default_group_name: 'Main',
      group_params: { Other: { order: 1 } },
    });
    assert.equal(evaluations, 1);
    assert.deepEqual(values, ['C', 'A']);

    change('updated');
    assert.equal(evaluations, 2);
    assert.deepEqual(values, ['C', 'A', 'B']);

    change('again');
    assert.equal(group.isConnected, false);
    assert.equal(evaluations, 2);
    assert.deepEqual(values, ['C', 'A', 'B']);
  } finally {
    Setting.prototype.addDropdown = original;
  }
});

test('rerender clears container and calls render_group', () => {
  const call_order = [];
  const scope = { settings: {} };
  const container = {
    replaceChildren() {
      call_order.push('cleared');
    },
  };
  const render_group = (...args) => {
    call_order.push(args);
    return { rendered: true };
  };
  const group_params = { heading_btn: null };

  const rerender = create_settings_group_rerender(scope, {
    container,
    group_name: 'Group',
    settings_config: {},
    group_params,
    render_group,
  });

  const result = rerender();

  assert.equal(call_order[0], 'cleared');
  assert.equal(call_order.length, 2);
  assert.deepEqual(call_order[1], ['Group', scope, {}, container, group_params]);
  assert.deepEqual(result, { rendered: true });
});

test('rerender returns null without container', () => {
  const rerender = create_settings_group_rerender({}, {
    container: null,
    group_name: 'Group',
    settings_config: {},
    group_params: {},
  });

  assert.equal(rerender(), null);
});

test('secret setting stores the selected credential ID without writing the keyring', () => {
  const original_set_value = SecretComponent.prototype.setValue;
  const original_on_change = SecretComponent.prototype.onChange;
  const keyring_writes = [];
  let secret_component;

  SecretComponent.prototype.setValue = function set_value(value) {
    secret_component = this;
    this.test_value = value;
    return this;
  };
  SecretComponent.prototype.onChange = function on_change(callback) {
    secret_component = this;
    this.test_on_change = callback;
    return this;
  };

  try {
    const scope = {
      env: {
        obsidian_app: {
          secretStorage: {
            setSecret(...args) {
              keyring_writes.push(args);
            },
          },
        },
      },
      settings: {
        api_key: 'openai-work',
      },
    };

    render_settings_group(
      'Model',
      scope,
      {
        api_key: {
          name: 'API key',
          type: 'secret',
        },
      },
      create_test_element(),
    );

    assert.ok(secret_component);
    assert.equal(secret_component.test_value, 'openai-work');

    secret_component.test_on_change('openai-personal');

    assert.equal(scope.settings.api_key, 'openai-personal');
    assert.deepEqual(keyring_writes, []);
  } finally {
    SecretComponent.prototype.setValue = original_set_value;
    SecretComponent.prototype.onChange = original_on_change;
  }
});

test('text setting debounce delays writes and coalesces changes', async () => {
  const original_add_text = Setting.prototype.addText;
  let text_component;

  Setting.prototype.addText = function add_text(callback) {
    text_component = {
      setValue(value) {
        this.test_value = value;
        return this;
      },
      onChange(on_change) {
        this.test_on_change = on_change;
        return this;
      },
    };
    callback(text_component);
    return this;
  };

  try {
    const scope = {
      settings: { query: '' },
    };

    render_settings_group(
      'Filters',
      scope,
      {
        query: {
          name: 'Query',
          type: 'text',
          debounce_ms: 10,
        },
      },
      create_test_element(),
    );

    text_component.test_on_change('a');
    text_component.test_on_change('ab');

    assert.equal(scope.settings.query, '');
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(scope.settings.query, 'ab');
  } finally {
    Setting.prototype.addText = original_add_text;
  }
});
