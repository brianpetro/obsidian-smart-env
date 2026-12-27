import test from 'node:test';
import assert from 'node:assert/strict';
import { SmartSecrets } from './smart_secrets.js';
import { ObsidianSecretsAdapter } from './adapters/smart-secrets/obsidian.js';

test('create exposes only the explicit SmartSecrets service', async () => {
  const env = {};
  const smart_secrets = await SmartSecrets.create(env);

  assert.equal(env.smart_secrets, smart_secrets);
  assert.equal(Object.prototype.hasOwnProperty.call(env, 'secrets'), false);
  assert.equal(typeof smart_secrets.get, 'undefined');
  assert.equal(typeof smart_secrets.set, 'undefined');
  assert.equal(typeof smart_secrets.delete, 'undefined');
  assert.equal(typeof smart_secrets.secrets, 'undefined');
});

test('the default adapter stores, reads and deletes exact-ID values in memory', async () => {
  const smart_secrets = await SmartSecrets.create({});

  assert.equal(smart_secrets.set_by_id('openai-work', 'secret-value'), true);
  assert.equal(smart_secrets.get_by_id('openai-work'), 'secret-value');
  assert.equal(smart_secrets.delete_by_id('openai-work'), true);
  assert.equal(smart_secrets.get_by_id('openai-work'), null);
});

test('native storage preserves exact IDs across a cold start without logging credentials', async t => {
  const logged = [];
  for (const method of ['debug', 'error', 'info', 'log', 'warn']) {
    t.mock.method(console, method, () => logged.push(method));
  }
  const id = 'OpenAI Work #1';
  const value = 'secret-sentinel-value';
  const stored = new Map();
  const calls = [];
  const secret_storage = {
    setSecret(key, text) { calls.push(['set', key, text]); stored.set(key, text); },
    getSecret(key) { calls.push(['get', key]); return stored.get(key); },
    deleteSecret(key) { calls.push(['delete', key]); stored.delete(key); },
  };
  const create_service = () => SmartSecrets.create(
    { obsidian_app: { secretStorage: secret_storage } },
    { adapter: ObsidianSecretsAdapter },
  );

  const first = await create_service();
  assert.equal(first.set_by_id(id, value), true);
  const next = await create_service();
  assert.equal(next.get_by_id(id), value);
  assert.equal(next.delete_by_id(id), true);
  assert.equal(stored.has(id), false);
  assert.deepEqual(calls, [['set', id, value], ['get', id], ['delete', id]]);
  assert.deepEqual(logged, []);
});

test('exact-ID operations fail closed without native storage', async () => {
  const smart_secrets = await SmartSecrets.create({}, { adapter: ObsidianSecretsAdapter });

  assert.equal(smart_secrets.get_by_id('openai-work'), null);
  assert.equal(smart_secrets.set_by_id('openai-work', 'secret-value'), false);
  assert.equal(smart_secrets.delete_by_id('openai-work'), false);
});
