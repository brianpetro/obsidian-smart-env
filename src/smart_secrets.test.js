import test from 'node:test';
import assert from 'node:assert/strict';
import { SmartSecrets } from './smart_secrets.js';
import { SecretsAdapter } from './adapters/smart-secrets/_adapter.js';

test('create exposes only the explicit SmartSecrets service', async () => {
  const env = {};
  const smart_secrets = await SmartSecrets.create(env, {
    adapter: SecretsAdapter,
  });

  assert.equal(env.smart_secrets, smart_secrets);
  assert.equal(Object.prototype.hasOwnProperty.call(env, 'secrets'), false);
  assert.equal(typeof smart_secrets.get, 'undefined');
  assert.equal(typeof smart_secrets.set, 'undefined');
  assert.equal(typeof smart_secrets.delete, 'undefined');
  assert.equal(typeof smart_secrets.secrets, 'undefined');
});

test('exact-ID values can be set, read, and deleted', async () => {
  const smart_secrets = await SmartSecrets.create({}, {
    adapter: SecretsAdapter,
  });

  assert.equal(smart_secrets.set_by_id('openai-work', 'secret-value'), true);
  assert.equal(smart_secrets.get_by_id('openai-work'), 'secret-value');
  assert.equal(smart_secrets.delete_by_id('openai-work'), true);
  assert.equal(smart_secrets.get_by_id('openai-work'), null);
});

test('exact credential IDs are delegated unchanged', async () => {
  class ExactIdAdapter extends SecretsAdapter {
    get_by_id(secret_id) {
      this.received_secret_id = secret_id;
      return 'secret-value';
    }
  }

  const smart_secrets = await SmartSecrets.create({}, {
    adapter: ExactIdAdapter,
  });

  assert.equal(smart_secrets.get_by_id('OpenAI Work #1'), 'secret-value');
  assert.equal(smart_secrets.adapter.received_secret_id, 'OpenAI Work #1');
});
