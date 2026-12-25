import test from 'ava';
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

test('registers only commands applicable to the exact plugin instance', (t) => {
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

  t.is(register_plugin, plugin);
  t.is(registered_commands.length, 1);
  t.is(registered_commands[0].id, 'shared_command');
  t.is(registered_commands[0].name, 'Target action');
  t.is(typeof registered_commands[0].checkCallback, 'function');
});

test('direct app commands ignore host arguments and retain live placement checks', (t) => {
  let runs = 0;
  const spec = { register_when: () => true, direct_callback: true, icon: 'star' };
  const { plugin, registered_commands } = create_plugin({
    sample: { action() { runs++; }, commands: { toggle: spec } },
  });
  register_command_actions(plugin);
  const [command] = registered_commands;
  t.is(typeof command.callback, 'function');
  t.is(command.checkCallback, undefined);
  t.is(command.icon, 'star');
  t.is(runs, 0);
  command.callback({ type: 'click' });
  t.is(runs, 1);

  spec.direct_callback = false;
  command.callback();
  spec.direct_callback = true;
  plugin._loaded = false;
  command.callback();
  t.is(runs, 1);
});

test('editor and conditional commands cannot opt out of availability checks', (t) => {
  for (const extra of [{ context: 'editor' }, { when: () => true }]) {
    const spec = { register_when: () => true, direct_callback: true, ...extra };
    const { plugin } = create_plugin({ sample: { action() {}, commands: { toggle: spec } } });
    t.throws(() => register_command_actions(plugin), { instanceOf: TypeError });
  }
});

test('rejects applicable duplicate command IDs before registration', (t) => {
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

  t.throws(
    () => register_command_actions(plugin),
    {
      message: /Duplicate command 'duplicate_command'/,
    },
  );
  t.is(registered_commands.length, 0);
});

test('app command checks availability and invokes the configured action', async (t) => {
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

  t.true(command.checkCallback(true));
  t.is(action_call_ct, 0);
  t.is(runtime_plugin, plugin);

  t.true(command.checkCallback(false));
  await flush_promises();

  t.is(action_call_ct, 1);
  t.is(action_this, env);
  t.is(action_params.plugin_id, 'smart-context');
  t.is(
    action_params.event_source,
    'command:smart-context:refresh_source',
  );
});

test('editor command passes callback state and invokes the scoped action', async (t) => {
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
            t.is(command_ctx.plugin, plugin);
            t.is(command_ctx.editor, editor);
            t.is(command_ctx.editor_ctx, editor_ctx);
            return {
              source_key: command_ctx.editor_ctx.file.path,
            };
          },
          get_scope(command_ctx) {
            t.is(command_ctx.plugin, plugin);
            t.is(command_ctx.params.source_key, 'Current.md');
            return scope;
          },
          when(command_ctx) {
            t.is(command_ctx.plugin, plugin);
            t.is(command_ctx.scope, scope);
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

  t.is(typeof command.editorCheckCallback, 'function');
  t.true(command.editorCheckCallback(true, editor, editor_ctx));
  t.is(scoped_action_params, null);

  t.true(command.editorCheckCallback(false, editor, editor_ctx));
  await flush_promises();

  t.is(fallback_call_ct, 0);
  t.is(scoped_action_this, scope);
  t.is(scoped_action_params.source_key, 'Current.md');
  t.is(
    scoped_action_params.event_source,
    'command:smart-context:refresh_current_note',
  );
});

test('command resolves and validates a declared item scope', async (t) => {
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

  t.true(fixture.registered_commands[0].checkCallback(false));
  await flush_promises();
  t.is(action_this, source);
});

test('command rejects a custom scope incompatible with action_scope', (t) => {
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

  t.false(fixture.registered_commands[0].checkCallback(false));
  t.is(action_call_ct, 0);
});

test('repeated registration does not duplicate commands', (t) => {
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

  t.is(registered_commands.length, 1);
  t.is(
    plugin._registered_command_actions.get('stable_command'),
    'stable_action',
  );
});

test('a synchronous action failure is reported without changing command availability', (t) => {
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
    t.true(registered_commands[0].checkCallback(false));
  } finally {
    console.error = original_error;
  }

  t.is(errors.length, 1);
  t.regex(errors[0][0], /Command action failed: failing_command/);
});

for (const replace_env of [false, true]) {
  test(`command resolves current runtime metadata after ${replace_env ? 'environment replacement' : 'configuration convergence'}`, (t) => {
    const hotkeys = [{ modifiers: ['Mod'], key: 'K' }];
    const fixture = create_plugin({
      lookup: {
        action() { t.fail('The previous implementation must not run.'); },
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
    const calls = [];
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
    t.false(command.editorCheckCallback(true, editor, {}));
    selection = 'selected text';
    t.true(command.editorCheckCallback(true, editor, {}));
    t.is(calls.length, 0);
    t.true(command.editorCheckCallback(false, editor, {}));
    t.is(calls.length, 1);
    t.is(calls[0].scope, current.sources);
    t.deepEqual(calls[0].params, { query: selection, event_source: 'command:smart-context:search' });
    t.is(command.name, 'Search');
    t.deepEqual(command.hotkeys, hotkeys);
    t.is(fixture.registered_commands.length, 1);
  });
}

test('a removed command placement or action cannot be invoked through a retained callback', (t) => {
  const fixture = create_plugin({
    optional: {
      action() { t.fail('Removed placement must not run.'); },
      commands: { open: { register_when() { return true; } } },
    },
  });
  register_command_actions(fixture.plugin);
  const [command] = fixture.registered_commands;
  t.true(command.checkCallback(true));
  delete fixture.env.config.actions.optional.commands.open;
  t.false(command.checkCallback(true));
  t.false(command.checkCallback(false));
  delete fixture.env.config.actions.optional;
  t.false(command.checkCallback(false));
});

test('retained commands require an own placement on a loaded plugin with the original callback context', (t) => {
  let runs = 0;
  const spec = { register_when() { return true; } };
  const commands = { constructor: spec };
  const { plugin, registered_commands } = create_plugin({
    sample: { action() { runs++; }, commands },
  });
  register_command_actions(plugin);
  const [command] = registered_commands;
  t.true(command.checkCallback(true));

  plugin._loaded = false;
  t.false(command.checkCallback(false));
  plugin._loaded = true;
  spec.context = 'editor';
  t.false(command.checkCallback(true));
  t.false(command.checkCallback(false));
  delete commands.constructor;
  t.false(command.checkCallback(false));
  t.is(runs, 0);
});

test('invalid replacement hooks cannot become valid by retaining an earlier command', async (t) => {
  const commands = { open: { register_when() { return true; } } };
  const { plugin, registered_commands } = create_plugin({
    sample: { action() { t.fail('Invalid placement ran.'); }, commands },
  });
  register_command_actions(plugin);
  const [command] = registered_commands;
  for (const change of [{ when: false }, { get_scope: false }, { params: null }]) {
    commands.open = { register_when() { return true; }, ...change };
    t.throws(() => register_command_actions(plugin), { instanceOf: TypeError });
    t.false(command.checkCallback(true));
  }
  commands.open = { register_when() { return true; }, async when() { throw new Error('Invalid async hook'); } };
  t.false(command.checkCallback(true));
  await flush_promises();
  t.is(registered_commands.length, 1);
});

test('a conflicting registration cannot add a partial batch', (t) => {
  const spec = { register_when() { return true; } };
  const { plugin, env, registered_commands } = create_plugin({
    first: { action() {}, commands: { existing: spec } },
  });
  register_command_actions(plugin);
  env.config.actions = {
    other: { action() {}, commands: { pending: spec, existing: spec } },
  };
  t.throws(() => register_command_actions(plugin), { message: /existing/ });
  t.is(registered_commands.length, 1);
  t.false(plugin._registered_command_actions.has('pending'));
  t.is(plugin._registered_command_actions.get('existing'), 'first');
});

test('a failed native add leaves its id available for retry without duplicating earlier commands', (t) => {
  const spec = { register_when() { return true; } };
  const { plugin, registered_commands } = create_plugin({
    sample: { action() {}, commands: { first: spec, second: spec } },
  });
  const add_command = plugin.addCommand.bind(plugin);
  plugin.addCommand = (command) => {
    if (command.id === 'second') throw new Error('Host rejected second command');
    add_command(command);
  };
  t.throws(() => register_command_actions(plugin), { message: /Host rejected/ });
  t.deepEqual([...plugin._registered_command_actions], [['first', 'sample']]);

  plugin.addCommand = add_command;
  register_command_actions(plugin);
  t.deepEqual(registered_commands.map(command => command.id), ['first', 'second']);
  t.is(plugin._registered_command_actions.get('second'), 'sample');
});

test('retained commands recheck ownership once per publication and reject a replaced plugin', t => {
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
  t.true(command.checkCallback(true));
  t.is(registrations, 1);
  env.main = {};
  env.config_revision = Symbol();
  t.false(command.checkCallback(true));
  t.false(command.checkCallback(false));
  t.is(registrations, 2);
  env.main = plugin;
  env.config_revision = Symbol();
  t.true(command.checkCallback(false));
  plugin.app.plugins = { plugins: { [plugin.manifest.id]: {} } };
  t.false(command.checkCallback(false));
  t.is(runs, 1);
});

test('cold invocation captures once, skips partial data and uses the final scoped override', async t => {
  const calls = [];
  let path = 'A.md';
  let captures = 0;
  let starts = 0;
  let finish;
  const ready = new Promise(resolve => { finish = resolve; });
  const { plugin, env, registered_commands } = create_plugin({
    copy: {
      action() { t.fail('base action'); },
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
  env.sources = { get() { t.fail('read during initialization'); } };
  plugin.ensure_loaded = () => { starts++; return ready; };
  register_command_actions(plugin);
  const command = registered_commands[0];
  t.true(command.checkCallback(true));
  t.is(starts, 0);
  t.true(command.checkCallback(false));
  t.is(starts, 1);
  path = 'B.md';
  env.sources = { get(key) {
    return { env, collection: env.sources, actions: { copy(params) { calls.push([key, params.path]); } } };
  } };
  env.state = 'loaded';
  finish(env);
  await flush_promises();
  t.is(captures, 2);
  t.deepEqual(calls, [['A.md', 'A.md']]);
});

test('a cold command evaluates when once with the loaded scope', async t => {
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
  t.true(registered_commands[0].checkCallback(true));
  t.deepEqual(seen, []);
  t.true(registered_commands[0].checkCallback(false));
  await flush_promises();
  t.is(seen.length, 2);
  t.is(seen[0], env.sources);
  t.is(seen[1], env.sources);
});

test('only the explicitly early placement skips loading for an undeclared scope', async t => {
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
  t.true(read.checkCallback(true));
  t.deepEqual(calls, []);
  t.true(open.checkCallback(false));
  t.deepEqual(calls, ['open']);
  t.true(read.checkCallback(false));
  t.deepEqual(calls, ['open', 'load']);
  env.state = 'loaded';
  finish(env);
  await flush_promises();
  t.deepEqual(calls, ['open', 'load', 'read']);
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
  plugin.ensure_loaded = () => t.fail('an unrelated plugin started loading');
  register_command_actions(plugin);
  t.true(registered_commands[0].checkCallback(true));
  t.true(registered_commands[0].checkCallback(false));
  t.is(runs, 1);
});
