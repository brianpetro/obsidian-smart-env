import test from 'ava';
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

function flush_promises() {
  return new Promise((resolve) => setImmediate(resolve));
}

test('registers only ribbon icons applicable to the exact plugin instance', (t) => {
  let register_plugin = null;
  const {
    plugin,
    registered_ribbons,
  } = create_plugin({
    target_action: {
      action() {},
      display_name: 'Target action',
      ribbon_icons: {
        target: {
          icon_name: 'target-icon',
          register_when({ plugin: received_plugin }) {
            register_plugin = received_plugin;
            return received_plugin.manifest.id === 'smart-context';
          },
        },
      },
    },
    other_action: {
      action() {},
      ribbon_icons: {
        target: {
          icon_name: null,
          register_when({ plugin: received_plugin }) {
            return received_plugin.manifest.id === 'other-plugin';
          },
        },
      },
    },
  });

  register_ribbon_actions(plugin);

  t.is(register_plugin, plugin);
  t.is(registered_ribbons.length, 1);
  t.is(registered_ribbons[0].icon_name, 'target-icon');
  t.is(registered_ribbons[0].description, 'Target action');
  t.is(typeof registered_ribbons[0].callback, 'function');
  t.is(plugin._ribbon_action_elements.get('target'), registered_ribbons[0].ribbon_el);
});

test('rejects applicable duplicate ribbon IDs before registration', (t) => {
  const {
    plugin,
    registered_ribbons,
  } = create_plugin({
    first_action: {
      action() {},
      ribbon_icons: {
        duplicate: {
          icon_name: 'first-icon',
          description: 'First',
          register_when() {
            return true;
          },
        },
      },
    },
    second_action: {
      action() {},
      ribbon_icons: {
        duplicate: {
          icon_name: 'second-icon',
          description: 'Second',
          register_when() {
            return true;
          },
        },
      },
    },
  });

  t.throws(
    () => register_ribbon_actions(plugin),
    {
      message: /Duplicate ribbon icon 'duplicate'/,
    },
  );
  t.is(registered_ribbons.length, 0);
});

test('ribbon callback resolves scope and invokes the configured action', async (t) => {
  let action_call_ct = 0;
  let action_this = null;
  let action_params = null;
  let runtime_plugin = null;
  const click_event = {
    button: 0,
  };
  const {
    env,
    plugin,
    registered_ribbons,
  } = create_plugin({
    open_source: {
      action(params) {
        action_call_ct += 1;
        action_this = this;
        action_params = params;
      },
      ribbon_icons: {
        open_source: {
          icon_name: 'open-icon',
          description: 'Open source',
          register_when() {
            return true;
          },
          params({ plugin: received_plugin, click_event: received_event }) {
            t.is(received_plugin, plugin);
            t.is(received_event, click_event);
            return {
              event_source: 'placement-value',
            };
          },
          get_scope({ params }) {
            t.is(params.event_source, 'placement-value');
            return env;
          },
          when({ plugin: received_plugin, scope }) {
            runtime_plugin = received_plugin;
            return scope === env;
          },
        },
      },
    },
  });

  register_ribbon_actions(plugin);
  const [ribbon] = registered_ribbons;

  t.true(ribbon.callback(click_event));
  await flush_promises();

  t.is(runtime_plugin, plugin);
  t.is(action_call_ct, 1);
  t.is(action_this, env);
  t.is(
    action_params.event_source,
    'ribbon:smart-context:open_source',
  );
});

test('ribbon resolves and validates a declared collection scope', async (t) => {
  let action_this = null;
  const fixture = create_plugin({
    scoped_action: {
      action() {
        action_this = this;
      },
      action_scope: {
        type: 'collection',
        collection_key: 'smart_sources',
      },
      ribbon_icons: {
        scoped_action: {
          icon_name: 'sparkles',
          register_when() {
            return true;
          },
        },
      },
    },
  });
  fixture.env.smart_sources = {
    env: fixture.env,
  };

  register_ribbon_actions(fixture.plugin);

  t.true(fixture.registered_ribbons[0].callback({}));
  await flush_promises();
  t.is(action_this, fixture.env.smart_sources);
});

test('ribbon rejects a custom scope incompatible with action_scope', (t) => {
  let action_call_ct = 0;
  const fixture = create_plugin({
    scoped_action: {
      action() {
        action_call_ct += 1;
      },
      action_scope: {
        type: 'env',
      },
      ribbon_icons: {
        scoped_action: {
          icon_name: 'sparkles',
          register_when() {
            return true;
          },
          get_scope({ env }) {
            return {
              env,
            };
          },
        },
      },
    },
  });

  register_ribbon_actions(fixture.plugin);

  t.false(fixture.registered_ribbons[0].callback({}));
  t.is(action_call_ct, 0);
});

test('repeated registration does not duplicate ribbon icons', (t) => {
  const {
    plugin,
    registered_ribbons,
  } = create_plugin({
    stable_action: {
      action() {},
      ribbon_icons: {
        stable: {
          icon_name: 'stable-icon',
          description: 'Stable',
          register_when() {
            return true;
          },
        },
      },
    },
  });

  register_ribbon_actions(plugin);
  register_ribbon_actions(plugin);

  t.is(registered_ribbons.length, 1);
  t.is(
    plugin._registered_ribbon_actions.get('stable'),
    'stable_action',
  );
  t.is(plugin._ribbon_action_elements.size, 1);
  t.is(plugin._ribbon_action_elements.get('stable'), registered_ribbons[0].ribbon_el);
});

test('a synchronous action failure is reported without changing ribbon availability', (t) => {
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
    t.true(registered_ribbons[0].callback({}));
  } finally {
    console.error = original_error;
  }

  t.is(errors.length, 1);
  t.regex(errors[0][0], /Ribbon action failed: failing_ribbon/);
});

test('registers configured placements before the required collection is available', (t) => {
  let action_call_ct = 0;
  const fixture = create_plugin({
    scoped_action: {
      action() { action_call_ct += 1; },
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
  t.is(fixture.registered_ribbons.length, 1);
  t.false(ribbon.callback({}));
  t.is(action_call_ct, 0);

  fixture.env.state = 'loading';
  fixture.env.smart_sources = { env: fixture.env };
  t.false(ribbon.callback({}));
  t.is(action_call_ct, 0);

  fixture.env.state = 'loaded';
  t.true(ribbon.callback({}));
  t.is(action_call_ct, 1);
  register_ribbon_actions(fixture.plugin);
  t.is(fixture.registered_ribbons.length, 1);
  t.is(fixture.plugin._ribbon_action_elements.get('scoped_action'), ribbon.ribbon_el);
});

test('registration does not resolve runtime parameters, scope, or availability', (t) => {
  const fixture = create_plugin({
    local_action: {
      action() {},
      ribbon_icons: {
        local: {
          icon_name: 'sparkles',
          register_when({ plugin }) { return plugin === fixture.plugin; },
          params() { t.fail('params must be resolved only on click'); },
          get_scope() { t.fail('scope must be resolved only on click'); },
          when() { t.fail('availability must be resolved only on click'); },
        },
      },
    },
  });

  register_ribbon_actions(fixture.plugin);

  t.is(fixture.registered_ribbons.length, 1);
});

for (const replace_env of [false, true]) {
  test(`ribbon resolves current runtime metadata after ${replace_env ? 'environment replacement' : 'configuration convergence'}`, (t) => {
    const fixture = create_plugin({
      current_action: {
        action() { t.fail('The old action must not run.'); },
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
    let action_call_ct = 0;
    let available = false;
    fixture.plugin.env = current_env;
    current_env.smart_sources = current_scope;
    current_env.config.actions = {
      current_action: {
        action(params) {
          action_call_ct += 1;
          t.is(this, current_scope);
          t.deepEqual(params, {
            current: true,
            event_source: 'ribbon:smart-context:current',
          });
        },
        action_scope: { type: 'collection', collection_key: 'smart_sources' },
        ribbon_icons: {
          current: {
            icon_name: 'updated-icon',
            description: 'Updated runtime description',
            register_when() { return true; },
            params({ plugin, env, click_event: received_event }) {
              t.is(plugin, fixture.plugin);
              t.is(env, current_env);
              t.is(received_event, click_event);
              return { current: true };
            },
            get_scope({ env, params }) {
              t.true(params.current);
              return env.smart_sources;
            },
            when({ scope }) {
              t.is(scope, current_scope);
              return available;
            },
          },
        },
      },
    };

    t.false(ribbon.callback(click_event));
    t.is(action_call_ct, 0);
    available = true;
    t.true(ribbon.callback(click_event));
    t.is(action_call_ct, 1);
    register_ribbon_actions(fixture.plugin);
    t.is(fixture.registered_ribbons.length, 1);
    t.is(fixture.registered_ribbons[0].description, 'Stable ribbon identity');
    t.is(fixture.registered_ribbons[0].icon_name, 'sparkles');
    t.is(fixture.plugin._ribbon_action_elements.get('current'), ribbon.ribbon_el);
  });
}

test('a missing runtime action or placement leaves the native ribbon intact', (t) => {
  const fixture = create_plugin({
    optional_action: {
      action() { t.fail('The unavailable action must not run.'); },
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
  t.false(ribbon.callback({}));
  delete fixture.env.config.actions.optional_action;
  t.false(ribbon.callback({}));
  t.is(fixture.registered_ribbons.length, 1);
  t.is(fixture.plugin._ribbon_action_elements.get('optional'), ribbon.ribbon_el);
});
