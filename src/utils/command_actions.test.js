import test from 'node:test';
import assert from 'node:assert/strict';
import {
  register_command_actions,
} from './command_actions.js';

function create_plugin(actions, manifest_id = 'smart-context') {
  const registered_commands = [];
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

    addCommand(command) {
      registered_commands.push(command);
    }
  }

  return {
    env,
    plugin: new TestPlugin(),
    registered_commands,
  };
}

function flush_promises() {
  return new Promise((resolve) => setImmediate(resolve));
}

test('registers only commands applicable to the exact plugin instance', () => {
  let register_plugin = null;
  const {
    plugin,
    registered_commands,
  } = create_plugin({
    target_action: {
      action() {},
      display_name: 'Target action',
      commands: {
        shared_command: {
          icon: 'star',
          register_when({ plugin: received_plugin }) {
            register_plugin = received_plugin;
            return received_plugin.manifest.id === 'smart-context';
          },
        },
      },
    },
    other_action: {
      action() {},
      commands: {
        shared_command: {
          context: 'invalid-for-this-plugin',
          register_when({ plugin: received_plugin }) {
            return received_plugin.manifest.id === 'other-plugin';
          },
        },
      },
    },
  });

  register_command_actions(plugin);

  assert.equal(register_plugin, plugin);
  assert.equal(registered_commands.length, 1);
  assert.equal(registered_commands[0].id, 'shared_command');
  assert.equal(registered_commands[0].name, 'Target action');
  assert.equal(registered_commands[0].icon, 'star');
  assert.equal(typeof registered_commands[0].checkCallback, 'function');
});

test('rejects invalid icons before registering commands', () => {
  for (const icon of ['', '  ', 123]) {
    const spec = { register_when: () => true, icon };
    const { plugin, registered_commands } = create_plugin({ sample: { action() {}, commands: { toggle: spec } } });
    assert.throws(() => register_command_actions(plugin), { message: /Invalid command icon: toggle/ });
    assert.equal(registered_commands.length, 0);
  }
});

test('rejects applicable duplicate command IDs before registration', () => {
  const {
    plugin,
    registered_commands,
  } = create_plugin({
    first_action: {
      action() {},
      commands: {
        duplicate_command: {
          register_when() {
            return true;
          },
        },
      },
    },
    second_action: {
      action() {},
      commands: {
        duplicate_command: {
          register_when() {
            return true;
          },
        },
      },
    },
  });

  assert.throws(
    () => register_command_actions(plugin),
    {
      message: /Duplicate command 'duplicate_command'/,
    },
  );
  assert.equal(registered_commands.length, 0);
});

test('app command checks availability and invokes the configured action', async () => {
  let action_call_ct = 0;
  let action_this = null;
  let action_params = null;
  let runtime_plugin = null;
  const {
    env,
    plugin,
    registered_commands,
  } = create_plugin({
    refresh_source: {
      action(params) {
        action_call_ct += 1;
        action_this = this;
        action_params = params;
      },
      commands: {
        refresh_source: {
          register_when() {
            return true;
          },
          params({ plugin: received_plugin }) {
            return {
              plugin_id: received_plugin.manifest.id,
              event_source: 'placement-value',
            };
          },
          when({ plugin: received_plugin, scope, params }) {
            runtime_plugin = received_plugin;
            return scope === env && params.plugin_id === 'smart-context';
          },
        },
      },
    },
  });

  register_command_actions(plugin);
  const [command] = registered_commands;

  assert.equal(command.checkCallback(true), true);
  assert.equal(action_call_ct, 0);
  assert.equal(runtime_plugin, plugin);

  assert.equal(command.checkCallback(false), true);
  await flush_promises();

  assert.equal(action_call_ct, 1);
  assert.equal(action_this, env);
  assert.equal(action_params.plugin_id, 'smart-context');
  assert.equal(
    action_params.event_source,
    'command:smart-context:refresh_source',
  );
});

test('editor command passes callback state and invokes the scoped action', async () => {
  const editor = {
    id: 'editor',
  };
  const editor_ctx = {
    file: {
      path: 'Current.md',
    },
  };
  let fallback_call_ct = 0;
  let scoped_action_this = null;
  let scoped_action_params = null;
  let scope = null;
  const {
    env,
    plugin,
    registered_commands,
  } = create_plugin({
    refresh_current_note: {
      action() {
        fallback_call_ct += 1;
      },
      commands: {
        refresh_current_note: {
          context: 'editor',
          register_when() {
            return true;
          },
          params(command_ctx) {
            assert.equal(command_ctx.plugin, plugin);
            assert.equal(command_ctx.editor, editor);
            assert.equal(command_ctx.editor_ctx, editor_ctx);
            return {
              source_key: command_ctx.editor_ctx.file.path,
            };
          },
          get_scope(command_ctx) {
            assert.equal(command_ctx.plugin, plugin);
            assert.equal(command_ctx.params.source_key, 'Current.md');
            return scope;
          },
          when(command_ctx) {
            assert.equal(command_ctx.plugin, plugin);
            assert.equal(command_ctx.scope, scope);
            return true;
          },
        },
      },
    },
  });

  scope = {
    env,
  };
  scope.actions = {
    refresh_current_note: function refresh_current_note(params) {
      scoped_action_this = this;
      scoped_action_params = params;
    }.bind(scope),
  };

  register_command_actions(plugin);
  const [command] = registered_commands;

  assert.equal(typeof command.editorCheckCallback, 'function');
  assert.equal(command.editorCheckCallback(true, editor, editor_ctx), true);
  assert.equal(scoped_action_params, null);

  assert.equal(command.editorCheckCallback(false, editor, editor_ctx), true);
  await flush_promises();

  assert.equal(fallback_call_ct, 0);
  assert.equal(scoped_action_this, scope);
  assert.equal(scoped_action_params.source_key, 'Current.md');
  assert.equal(
    scoped_action_params.event_source,
    'command:smart-context:refresh_current_note',
  );
});

test('command resolves and validates a declared item scope', async () => {
  let action_this = null;
  const fixture = create_plugin({
    scoped_action: {
      action() {
        action_this = this;
      },
      action_scope: {
        type: 'item',
        collection_key: 'smart_sources',
        item_arg: 'source_key',
      },
      commands: {
        scoped_action: {
          register_when() {
            return true;
          },
          params: {
            source_key: 'Source.md',
          },
        },
      },
    },
  });
  const source = {
    env: fixture.env,
  };
  fixture.env.smart_sources = {
    env: fixture.env,
    get(key) {
      return key === 'Source.md'
        ? source
        : null
      ;
    },
  };
  source.collection = fixture.env.smart_sources;

  register_command_actions(fixture.plugin);

  assert.equal(fixture.registered_commands[0].checkCallback(false), true);
  await flush_promises();
  assert.equal(action_this, source);
});

test('command rejects a custom scope incompatible with action_scope', () => {
  let action_call_ct = 0;
  const fixture = create_plugin({
    scoped_action: {
      action() {
        action_call_ct += 1;
      },
      action_scope: {
        type: 'env',
      },
      commands: {
        scoped_action: {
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

  register_command_actions(fixture.plugin);

  assert.equal(fixture.registered_commands[0].checkCallback(false), false);
  assert.equal(action_call_ct, 0);
});

test('repeated registration does not duplicate commands', () => {
  const {
    plugin,
    registered_commands,
  } = create_plugin({
    stable_action: {
      action() {},
      commands: {
        stable_command: {
          register_when() {
            return true;
          },
        },
      },
    },
  });

  register_command_actions(plugin);
  register_command_actions(plugin);

  assert.equal(registered_commands.length, 1);
  assert.equal(
    plugin._registered_command_actions.get('stable_command'),
    'stable_action',
  );
});

test('a synchronous action failure is reported without changing command availability', () => {
  const {
    plugin,
    registered_commands,
  } = create_plugin({
    failing_action: {
      action() {
        throw new Error('Expected command failure.');
      },
      commands: {
        failing_command: {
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
    register_command_actions(plugin);
    assert.equal(registered_commands[0].checkCallback(false), true);
  } finally {
    console.error = original_error;
  }

  assert.equal(errors.length, 1);
  assert.match(errors[0][0], /Command action failed: failing_command/);
});

for (const replace_env of [false, true]) {
  test(`command resolves current runtime metadata after ${replace_env ? 'environment replacement' : 'configuration convergence'}`, () => {
    const calls = [];
    const hotkeys = [{ modifiers: ['Mod'], key: 'K' }];
    const fixture = create_plugin({
      lookup: {
        action() { calls.push('previous action'); },
        commands: {
          search: {
            name: 'Search',
            hotkeys,
            context: 'editor',
            register_when() { return true; },
            when() { return false; },
          },
        },
      },
    });
    register_command_actions(fixture.plugin);
    const [command] = fixture.registered_commands;
    const current = replace_env ? { config: {} } : fixture.env;
    fixture.plugin.env = current;
    current.sources = { env: current };
    current.config.actions = {
      lookup: {
        action(params) { calls.push({ scope: this, params }); },
        action_scope: { type: 'collection', collection_key: 'sources' },
        commands: {
          search: {
            context: 'editor',
            register_when() { return true; },
            params({ editor }) { return { query: editor.getSelection() }; },
            get_scope({ env }) { return env.sources; },
            when({ params }) { return Boolean(params.query); },
          },
        },
      },
    };
    let selection = '';
    const editor = { getSelection: () => selection };
    assert.equal(command.editorCheckCallback(true, editor, {}), false);
    selection = 'selected text';
    assert.equal(command.editorCheckCallback(true, editor, {}), true);
    assert.equal(calls.length, 0);
    assert.equal(command.editorCheckCallback(false, editor, {}), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].scope, current.sources);
    assert.deepEqual(calls[0].params, { query: selection, event_source: 'command:smart-context:search' });
    assert.equal(command.name, 'Search');
    assert.deepEqual(command.hotkeys, hotkeys);
    assert.equal(fixture.registered_commands.length, 1);
  });
}

test('a removed command placement or action cannot be invoked through a retained callback', t => {
  const action = t.mock.fn();
  const fixture = create_plugin({
    optional: {
      action,
      commands: { open: { register_when() { return true; } } },
    },
  });
  register_command_actions(fixture.plugin);
  const [command] = fixture.registered_commands;
  assert.equal(command.checkCallback(true), true);
  delete fixture.env.config.actions.optional.commands.open;
  assert.equal(command.checkCallback(true), false);
  assert.equal(command.checkCallback(false), false);
  delete fixture.env.config.actions.optional;
  assert.equal(command.checkCallback(false), false);
  assert.equal(action.mock.callCount(), 0);
});

test('retained commands require an own placement on a loaded plugin with the original callback context', () => {
  let runs = 0;
  const spec = { register_when() { return true; } };
  const commands = { constructor: spec };
  const { plugin, registered_commands } = create_plugin({
    sample: { action() { runs++; }, commands },
  });
  register_command_actions(plugin);
  const [command] = registered_commands;
  assert.equal(command.checkCallback(true), true);

  plugin._loaded = false;
  assert.equal(command.checkCallback(false), false);
  plugin._loaded = true;
  spec.context = 'editor';
  assert.equal(command.checkCallback(true), false);
  assert.equal(command.checkCallback(false), false);
  delete commands.constructor;
  assert.equal(command.checkCallback(false), false);
  assert.equal(runs, 0);
});

test('invalid replacement hooks cannot become valid by retaining an earlier command', async t => {
  const action = t.mock.fn();
  const commands = { open: { register_when() { return true; } } };
  const { plugin, registered_commands } = create_plugin({
    sample: { action, commands },
  });
  register_command_actions(plugin);
  const [command] = registered_commands;
  for (const change of [{ when: false }, { get_scope: false }, { params: null }]) {
    commands.open = { register_when() { return true; }, ...change };
    assert.throws(() => register_command_actions(plugin), TypeError);
    assert.equal(command.checkCallback(true), false);
  }
  commands.open = { register_when() { return true; }, async when() { throw new Error('Invalid async hook'); } };
  assert.equal(command.checkCallback(true), false);
  await flush_promises();
  assert.equal(registered_commands.length, 1);
  assert.equal(action.mock.callCount(), 0);
});

test('a conflicting registration cannot add a partial batch', () => {
  const spec = { register_when() { return true; } };
  const { plugin, env, registered_commands } = create_plugin({
    first: { action() {}, commands: { existing: spec } },
  });
  register_command_actions(plugin);
  env.config.actions = {
    other: { action() {}, commands: { pending: spec, existing: spec } },
  };
  assert.throws(() => register_command_actions(plugin), { message: /existing/ });
  assert.equal(registered_commands.length, 1);
  assert.equal(plugin._registered_command_actions.has('pending'), false);
  assert.equal(plugin._registered_command_actions.get('existing'), 'first');
});

test('a failed native add leaves its id available for retry without duplicating earlier commands', () => {
  const spec = { register_when() { return true; } };
  const { plugin, registered_commands } = create_plugin({
    sample: { action() {}, commands: { first: spec, second: spec } },
  });
  const add_command = plugin.addCommand.bind(plugin);
  plugin.addCommand = (command) => {
    if (command.id === 'second') throw new Error('Host rejected second command');
    add_command(command);
  };
  assert.throws(() => register_command_actions(plugin), { message: /Host rejected/ });
  assert.deepEqual([...plugin._registered_command_actions], [['first', 'sample']]);

  plugin.addCommand = add_command;
  register_command_actions(plugin);
  assert.deepEqual(registered_commands.map(command => command.id), ['first', 'second']);
  assert.equal(plugin._registered_command_actions.get('second'), 'sample');
});

test('retained commands recheck ownership once per publication and reject a replaced plugin', () => {
  let registrations = 0;
  let runs = 0;
  const { env, plugin, registered_commands } = create_plugin({
    status: {
      action() { runs++; },
      commands: {
        status: {
          register_when({ env, plugin }) {
            registrations++;
            return env.main === plugin;
          },
        },
      },
    },
  });
  env.main = plugin;
  env.config_revision = Symbol();
  register_command_actions(plugin);
  const [command] = registered_commands;
  assert.equal(command.checkCallback(true), true);
  assert.equal(registrations, 1);
  env.main = {};
  env.config_revision = Symbol();
  assert.equal(command.checkCallback(true), false);
  assert.equal(command.checkCallback(false), false);
  assert.equal(registrations, 2);
  env.main = plugin;
  env.config_revision = Symbol();
  assert.equal(command.checkCallback(false), true);
  plugin.app.plugins = { plugins: { [plugin.manifest.id]: {} } };
  assert.equal(command.checkCallback(false), false);
  assert.equal(runs, 1);
});

test('cold invocation captures once, skips partial data and uses the final scoped override', async () => {
  const calls = [];
  let path = 'A.md';
  let captures = 0;
  let starts = 0;
  let finish;
  const ready = new Promise(resolve => { finish = resolve; });
  const { plugin, env, registered_commands } = create_plugin({
    copy: {
      action() { calls.push('base action'); },
      action_scope: { type: 'item', collection_key: 'sources', item_arg: 'path' },
      commands: { copy: {
        register_when: () => true,
        params() { captures++; return { path }; },
        when({ params }) { return Boolean(params.path); },
      } },
    },
  });
  plugin.register_actions_onload = true;
  env.state = 'loading';
  env.sources = { get() { calls.push('read during initialization'); } };
  plugin.ensure_loaded = () => { starts++; return ready; };
  register_command_actions(plugin);
  const command = registered_commands[0];
  assert.equal(command.checkCallback(true), true);
  assert.equal(starts, 0);
  assert.equal(command.checkCallback(false), true);
  assert.equal(starts, 1);
  path = 'B.md';
  env.sources = { get(key) {
    return { env, collection: env.sources, actions: { copy(params) { calls.push([key, params.path]); } } };
  } };
  env.state = 'loaded';
  finish(env);
  await flush_promises();
  assert.equal(captures, 2);
  assert.deepEqual(calls, [['A.md', 'A.md']]);
});

test('a cold command evaluates when once with the loaded scope', async () => {
  const seen = [];
  const { plugin, env, registered_commands } = create_plugin({
    read: {
      action() { seen.push(this); },
      action_scope: { type: 'collection', collection_key: 'sources' },
      commands: { read: {
        register_when: () => true,
        when({ scope }) { seen.push(scope); return scope.settings.enabled; },
      } },
    },
  });
  plugin.register_actions_onload = true;
  env.state = 'init';
  plugin.ensure_loaded = async () => {
    env.state = 'loaded';
    env.sources = { env, settings: { enabled: true } };
    return env;
  };
  register_command_actions(plugin);
  assert.equal(registered_commands[0].checkCallback(true), true);
  assert.deepEqual(seen, []);
  assert.equal(registered_commands[0].checkCallback(false), true);
  await flush_promises();
  assert.equal(seen.length, 2);
  assert.equal(seen[0], env.sources);
  assert.equal(seen[1], env.sources);
});

test('only the explicitly early placement skips loading for an undeclared scope', async () => {
  const calls = [];
  const spec = { register_when: () => true };
  const { plugin, env, registered_commands } = create_plugin({
    open: {
      action() { calls.push('open'); },
      commands: { open: { ...spec, before_load: true } },
    },
    read: {
      action() { calls.push('read'); },
      commands: { read: spec },
    },
  });
  plugin.register_actions_onload = true;
  env.state = 'init';
  let finish;
  plugin.ensure_loaded = () => {
    calls.push('load');
    return new Promise(resolve => { finish = resolve; });
  };
  register_command_actions(plugin);
  const [open, read] = registered_commands;
  assert.equal(read.checkCallback(true), true);
  assert.deepEqual(calls, []);
  assert.equal(open.checkCallback(false), true);
  assert.deepEqual(calls, ['open']);
  assert.equal(read.checkCallback(false), true);
  assert.deepEqual(calls, ['open', 'load']);
  env.state = 'loaded';
  finish(env);
  await flush_promises();
  assert.deepEqual(calls, ['open', 'load', 'read']);
});

test('separately registered commands preserve synchronous checks without loading', t => {
  let runs = 0;
  const { plugin, env, registered_commands } = create_plugin({
    existing: {
      action() { runs++; },
      commands: { existing: {
        register_when: () => true,
        when({ scope }) { return scope === env; },
      } },
    },
  });
  env.state = 'init';
  plugin.ensure_loaded = t.mock.fn();
  register_command_actions(plugin);
  assert.equal(registered_commands[0].checkCallback(true), true);
  assert.equal(registered_commands[0].checkCallback(false), true);
  assert.equal(runs, 1);
  assert.equal(plugin.ensure_loaded.mock.callCount(), 0);
});
