import test from 'node:test';
import assert from 'node:assert/strict';
import {
  register_ribbon_actions,
} from './ribbon_actions.js';

function create_plugin(actions, manifest_id = 'smart-context') {
  const registered_ribbons = [];
  const env = {
    config: {
      actions,
    },
  };

  class TestPlugin {
    app = {
      workspace: {},
    };

    env = env;

    manifest = {
      id: manifest_id,
    };

    addRibbonIcon(icon_name, description, callback) {
      const ribbon_el = {};
      registered_ribbons.push({
        icon_name,
        description,
        callback,
        ribbon_el,
      });
      return ribbon_el;
    }
  }

  return {
    env,
    plugin: new TestPlugin(),
    registered_ribbons,
  };
}

test('registers one applicable ribbon and retains its native element', () => {
  const { plugin, registered_ribbons } = create_plugin({
    target_action: {
      action() {},
      display_name: 'Target action',
      ribbon_icons: {
        target: { icon_name: 'target-icon', register_when: ctx => ctx.plugin === plugin },
      },
    },
    other_action: {
      action() {},
      ribbon_icons: {
        target: { icon_name: null, register_when: () => false },
      },
    },
  });

  register_ribbon_actions(plugin);
  register_ribbon_actions(plugin);

  assert.equal(registered_ribbons.length, 1);
  assert.equal(registered_ribbons[0].icon_name, 'target-icon');
  assert.equal(registered_ribbons[0].description, 'Target action');
  assert.equal(typeof registered_ribbons[0].callback, 'function');
  assert.equal(plugin._ribbon_action_elements.size, 1);
  assert.equal(plugin._ribbon_action_elements.get('target'), registered_ribbons[0].ribbon_el);
});

test('ribbon resolves runtime hooks on click and forwards the original event', () => {
  const hooks = {};
  const calls = [];
  const click_event = { button: 0 };
  const { env, plugin, registered_ribbons } = create_plugin({
    open_source: {
      action(params) { calls.push({ scope: this, params }); },
      ribbon_icons: {
        open_source: {
          icon_name: 'open-icon',
          description: 'Open source',
          register_when: () => true,
          params(ctx) {
            hooks.params = ctx;
            return { event_source: 'placement-value' };
          },
          get_scope({ params }) {
            hooks.scope_input = params.event_source;
            return env;
          },
          when(ctx) {
            hooks.when = ctx;
            return ctx.scope === env;
          },
        },
      },
    },
  });

  register_ribbon_actions(plugin);
  assert.deepEqual(hooks, {});
  assert.equal(registered_ribbons[0].callback(click_event), true);
  assert.equal(hooks.params.plugin, plugin);
  assert.equal(hooks.params.click_event, click_event);
  assert.equal(hooks.scope_input, 'placement-value');
  assert.equal(hooks.when.plugin, plugin);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].scope, env);
  assert.equal(calls[0].params.event_source, 'ribbon:smart-context:open_source');
});

test('a synchronous action failure is reported without changing ribbon availability', () => {
  const {
    plugin,
    registered_ribbons,
  } = create_plugin({
    failing_action: {
      action() {
        throw new Error('Expected ribbon failure.');
      },
      ribbon_icons: {
        failing_ribbon: {
          icon_name: 'alert-triangle',
          register_when() {
            return true;
          },
        },
      },
    },
  });
  const original_error = console.error;
  const errors = [];
  console.error = (...args) => errors.push(args);

  try {
    register_ribbon_actions(plugin);
    assert.equal(registered_ribbons[0].callback({}), true);
  } finally {
    console.error = original_error;
  }

  assert.equal(errors.length, 1);
  assert.match(errors[0][0], /Ribbon action failed: failing_ribbon/);
});

test('registers configured placements before the required collection is available', () => {
  const scopes = [];
  const fixture = create_plugin({
    scoped_action: {
      action() { scopes.push(this); },
      action_scope: { type: 'collection', collection_key: 'smart_sources' },
      ribbon_icons: {
        scoped_action: {
          icon_name: 'sparkles',
          register_when() { return true; },
        },
      },
    },
  });
  fixture.plugin.register_actions_onload = true;
  register_ribbon_actions(fixture.plugin);
  const [ribbon] = fixture.registered_ribbons;
  assert.equal(fixture.registered_ribbons.length, 1);
  assert.equal(ribbon.callback({}), false);
  assert.equal(scopes.length, 0);

  fixture.env.state = 'loading';
  fixture.env.smart_sources = { env: fixture.env };
  assert.equal(ribbon.callback({}), false);
  assert.equal(scopes.length, 0);

  fixture.env.state = 'loaded';
  assert.equal(ribbon.callback({}), true);
  assert.equal(scopes.length, 1);
  assert.equal(scopes[0], fixture.env.smart_sources);
  register_ribbon_actions(fixture.plugin);
  assert.equal(fixture.registered_ribbons.length, 1);
  assert.equal(fixture.plugin._ribbon_action_elements.get('scoped_action'), ribbon.ribbon_el);
});

for (const replace_env of [false, true]) {
  test(`ribbon resolves current runtime metadata after ${replace_env ? 'environment replacement' : 'configuration convergence'}`, () => {
    const calls = [];
    const fixture = create_plugin({
      current_action: {
        action() { calls.push('old action'); },
        action_scope: { type: 'env' },
        ribbon_icons: {
          current: {
            icon_name: 'sparkles',
            description: 'Stable ribbon identity',
            register_when() { return true; },
            when() { return false; },
          },
        },
      },
    });
    register_ribbon_actions(fixture.plugin);
    const [ribbon] = fixture.registered_ribbons;
    const current_env = replace_env ? { config: {} } : fixture.env;
    const current_scope = { env: current_env };
    const click_event = { button: 0 };
    let available = false;
    fixture.plugin.env = current_env;
    current_env.smart_sources = current_scope;
    current_env.config.actions = {
      current_action: {
        action(params) { calls.push({ scope: this, params }); },
        action_scope: { type: 'collection', collection_key: 'smart_sources' },
        ribbon_icons: {
          current: {
            icon_name: 'updated-icon',
            description: 'Updated runtime description',
            register_when() { return true; },
            params({ plugin, env, click_event: received_event }) {
              return { current: plugin === fixture.plugin && env === current_env && received_event === click_event };
            },
            get_scope({ env, params }) {
              return params.current && env.smart_sources;
            },
            when({ scope }) {
              return available && scope === current_scope;
            },
          },
        },
      },
    };

    assert.equal(ribbon.callback(click_event), false);
    assert.equal(calls.length, 0);
    available = true;
    assert.equal(ribbon.callback(click_event), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].scope, current_scope);
    assert.deepEqual(calls[0].params, { current: true, event_source: 'ribbon:smart-context:current' });
    register_ribbon_actions(fixture.plugin);
    assert.equal(fixture.registered_ribbons.length, 1);
    assert.equal(fixture.registered_ribbons[0].description, 'Stable ribbon identity');
    assert.equal(fixture.registered_ribbons[0].icon_name, 'sparkles');
    assert.equal(fixture.plugin._ribbon_action_elements.get('current'), ribbon.ribbon_el);
  });
}

test('a missing runtime action or placement leaves the native ribbon intact', () => {
  let runs = 0;
  const fixture = create_plugin({
    optional_action: {
      action() { runs++; },
      ribbon_icons: {
        optional: {
          icon_name: 'sparkles',
          register_when() { return true; },
        },
      },
    },
  });
  register_ribbon_actions(fixture.plugin);
  const [ribbon] = fixture.registered_ribbons;

  fixture.env.config.actions.optional_action.ribbon_icons = {};
  assert.equal(ribbon.callback({}), false);
  delete fixture.env.config.actions.optional_action;
  assert.equal(ribbon.callback({}), false);
  assert.equal(runs, 0);
  assert.equal(fixture.registered_ribbons.length, 1);
  assert.equal(fixture.plugin._ribbon_action_elements.get('optional'), ribbon.ribbon_el);
});
