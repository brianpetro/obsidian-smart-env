import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { api } from './_obsidian.mjs';
import { commands, env_browse_smart_plugins } from '../src/actions/env/browse_smart_plugins.js';

const { SmartEnv } = await import('../smart_env.js');
const { SmartSecrets } = await import('../src/smart_secrets.js');
const { SmartPlugin } = await import('../smart_plugin.js');
const { clear_smart_plugins_tokens } = await import('../utils/sc_oauth.js');

function fixture() {
  const opened = [];
  const secrets = new Map();
  const legacy = new Map();
  globalThis.document = { querySelector: () => null };
  globalThis.localStorage = { getItem: key => legacy.get(key), removeItem: key => legacy.delete(key) };
  const app = {
    workspace: { layoutReady: true },
    vault: { getName: () => 'Demo', getAllLoadedFiles() { assert.fail('Unexpected vault scan'); } },
    secretStorage: {
      getSecret: key => secrets.get(key),
      setSecret: (key, value) => secrets.set(key, value),
      deleteSecret: key => secrets.delete(key),
    },
  };
  class Host extends SmartEnv {
    static global_ref = {};
    load_settings() { return {}; }
  }
  const env = Host.global_env = new Host();
  const plugin = Object.assign(new SmartPlugin(), { app, manifest: { id: 'smart-test' } });
  Host.add_main(plugin, {
    version: Host.version,
    actions: { env_browse_smart_plugins: { action: env_browse_smart_plugins, commands } },
    modals: { browse_plugins_modal: { class: class { open() { opened.push('store'); } } } },
  });
  return { env, plugin, opened, secrets, legacy };
}

test('Browse checks are passive and the command opens after layout while Sync is pending', async () => {
  const { env, plugin, opened, legacy, secrets } = fixture();
  legacy.set('demo_smart_plugins_oauth_token', 'restored');
  const sync = Promise.withResolvers();
  env.wait_for_obsidian_sync = () => sync.promise;
  const preparing = env.init();
  let layout;
  const { workspace } = plugin.app;
  workspace.layoutReady = false;
  workspace.onLayoutReady = fn => { layout = fn; };
  let command;
  plugin.addCommand = value => { command = value; };
  plugin.register_command_actions();
  assert.equal(command.checkCallback(true), true);
  assert.equal(layout, undefined);
  assert.equal(command.checkCallback(false), true);
  assert.deepEqual(opened, []);
  workspace.layoutReady = true;
  layout();
  env.register_notification_dispatchers();
  await tick();
  assert.deepEqual(opened, ['store']);
  assert.equal(secrets.get('smart-plugins-oauth-access'), 'restored');
  assert.equal(env.state, 'init');
  sync.resolve();
  await preparing;
});

test('Store sign-in ignores stale callbacks and exchanges each valid code once', async t => {
  const { env, secrets } = fixture();
  const exchange = t.mock.method(api, 'requestUrl', async () => ({
    status: 200, json: { access_token: 'access', refresh_token: 'refresh' },
  }));
  await env.browse_smart_plugins();
  env._smart_plugins_oauth_state = 'current';
  const callback = state => env.handle_smart_plugins_oauth_callback({ state, code: 'test-code' });
  await callback('stale');
  assert.equal(exchange.mock.callCount(), 0);
  await Promise.all([callback('current'), callback('current')]);
  assert.equal(exchange.mock.callCount(), 1);
  assert.equal(secrets.get('smart-plugins-oauth-access'), 'access');
  assert.equal(secrets.get('smart-plugins-oauth-refresh'), 'refresh');
  assert.equal(env.state, 'init');
});

test('concurrent Browse and full loading initialize credentials once', async t => {
  const { env, opened } = fixture();
  const create = SmartSecrets.create.bind(SmartSecrets);
  const slow_create = t.mock.method(SmartSecrets, 'create', async (...args) => {
    await tick(); // Keep both requests in flight before the credentials are installed.
    return create(...args);
  });
  await Promise.all([env.browse_smart_plugins(), env.load()]);
  assert.equal(slow_create.mock.callCount(), 1);
  assert.deepEqual(opened, ['store']);
  assert.equal(env.state, 'loaded');
});

test('a failed credential read can retry, and later loading cannot restore a logged-out token', async t => {
  const { env, opened, secrets, legacy } = fixture();
  t.mock.method(env.obsidian_app.secretStorage, 'getSecret', () => { throw Error('locked'); }, { times: 1 });
  await assert.rejects(env.browse_smart_plugins(), /locked/);
  assert.deepEqual(opened, []);
  legacy.set('demo_smart_plugins_oauth_token', 'access');
  await env.browse_smart_plugins();
  assert.deepEqual(opened, ['store']);
  assert.equal(secrets.get('smart-plugins-oauth-access'), 'access');
  clear_smart_plugins_tokens(env);
  legacy.set('demo_smart_plugins_oauth_token', 'stale');
  await env.load();
  assert.equal(secrets.has('smart-plugins-oauth-access'), false);
});
