import test from 'node:test';
import assert from 'node:assert/strict';
import { SmartSecrets } from '../../smart_secrets.js';
import { ObsidianSecretsAdapter } from './obsidian.js';

const console_method_names = [
  'debug',
  'error',
  'info',
  'log',
  'warn',
];

test('exact-ID secret operations do not write to the console', () => {
  const secret_id = 'OpenAI Work #1';
  const secret_value = 'secret-sentinel-value';
  const storage_calls = [];
  const secret_storage = {
    getSecret(received_id) {
      storage_calls.push({ type: 'get', secret_id: received_id });
      return secret_value;
    },
    setSecret(received_id, value) {
      storage_calls.push({ type: 'set', secret_id: received_id, value });
    },
    deleteSecret(received_id) {
      storage_calls.push({ type: 'delete', secret_id: received_id });
    },
  };
  const adapter = new ObsidianSecretsAdapter({
    env: {
      obsidian_app: {
        secretStorage: secret_storage,
      },
    },
  });
  const original_console_methods = {};
  const console_calls = [];

  console_method_names.forEach((method_name) => {
    original_console_methods[method_name] = console[method_name];
    console[method_name] = (...args) => {
      console_calls.push({ method_name, args });
    };
  });

  try {
    assert.equal(adapter.get_by_id(secret_id), secret_value);
    assert.equal(adapter.set_by_id(secret_id, secret_value), true);
    assert.equal(adapter.delete_by_id(secret_id), true);
  } finally {
    console_method_names.forEach((method_name) => {
      console[method_name] = original_console_methods[method_name];
    });
  }

  assert.deepEqual(
    storage_calls.map((call) => call.type),
    ['get', 'set', 'delete'],
  );
  assert.equal(storage_calls.every((call) => call.secret_id === secret_id), true);
  assert.equal(storage_calls[1].value, secret_value);
  assert.deepEqual(console_calls, []);
});

test('exact credential remains accessible after a cold start', async () => {
  const secret_id = 'openai-work';
  const secret_value = 'secret-sentinel-value';
  const stored_secrets = new Map();
  const secret_storage = {
    getSecret(received_id) {
      return stored_secrets.get(received_id) ?? null;
    },
    setSecret(received_id, value) {
      stored_secrets.set(received_id, value);
    },
    deleteSecret(received_id) {
      stored_secrets.delete(received_id);
    },
  };

  const write_env = {
    obsidian_app: {
      secretStorage: secret_storage,
    },
  };
  await SmartSecrets.create(write_env, { adapter: ObsidianSecretsAdapter });
  write_env.smart_secrets.set_by_id(secret_id, secret_value);

  const read_env = {
    obsidian_app: {
      secretStorage: secret_storage,
    },
  };
  await SmartSecrets.create(read_env, { adapter: ObsidianSecretsAdapter });

  assert.equal(read_env.smart_secrets.get_by_id(secret_id), secret_value);
});

test('exact credential IDs bypass all transformation', () => {
  const requested_ids = [];
  const credential_id = 'OpenAI Work #1';
  const adapter = new ObsidianSecretsAdapter({
    env: {
      obsidian_app: {
        secretStorage: {
          getSecret(secret_id) {
            requested_ids.push(secret_id);
            return 'secret-value';
          },
        },
      },
    },
  });

  assert.equal(adapter.get_by_id(credential_id), 'secret-value');
  assert.deepEqual(requested_ids, [credential_id]);
});

test('exact-ID operations fail closed without native storage', () => {
  const adapter = new ObsidianSecretsAdapter({ env: {} });

  assert.equal(adapter.get_by_id('openai-work'), null);
  assert.equal(adapter.set_by_id('openai-work', 'secret-value'), false);
  assert.equal(adapter.delete_by_id('openai-work'), false);
});
