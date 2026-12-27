import test from 'node:test';
import assert from 'node:assert/strict';

import { dispatch_notice_action } from './notice_action_dispatch.js';

function create_env() {
  const emitted = [];
  const executed = [];
  return {
    emitted,
    executed,
    main: {
      app: {
        commands: {
          commands: {
            'known:command': {},
          },
          executeCommandById(command_id) {
            executed.push(command_id);
          },
        },
      },
    },
    events: {
      emit(event_key, payload) {
        emitted.push({ event_key, payload });
      },
    },
  };
}

test('dispatch_notice_action prefers explicit button event payloads', () => {
  const env = create_env();
  const source_event = {
    btn_text: 'Open named context',
    btn_callback: 'known:command',
    btn_event_key: 'context_selector:open',
    btn_event_payload: {
      collection_key: 'smart_contexts',
      item_key: 'Named context',
    },
  };

  const result = dispatch_notice_action(env, 'known:command', {
    event_source: 'notifications_feed',
    source_event_key: 'context:named_context_remove_blocked',
    source_event,
  });

  assert.equal(result, true);
  assert.deepEqual(env.executed, []);
  assert.deepEqual(env.emitted, [{
    event_key: 'context_selector:open',
    payload: {
      collection_key: 'smart_contexts',
      item_key: 'Named context',
      event_source: 'notifications_feed',
      source_event_key: 'context:named_context_remove_blocked',
      source_event,
    },
  }]);
});

test('dispatch_notice_action supports event/event_key aliases used by notification feed actions', () => {
  const env = create_env();
  const source_event = {
    btn_event_key: 'context_selector:open',
    btn_event_payload: {
      collection_key: 'smart_contexts',
      item_key: 'Alpha',
    },
  };

  const result = dispatch_notice_action(env, 'context_selector:open', {
    event_source: 'notifications_feed',
    event_key: 'context:named_context_remove_blocked',
    event: source_event,
  });

  assert.equal(result, true);
  assert.deepEqual(env.executed, []);
  assert.deepEqual(env.emitted, [{
    event_key: 'context_selector:open',
    payload: {
      collection_key: 'smart_contexts',
      item_key: 'Alpha',
      event_source: 'notifications_feed',
      source_event_key: 'context:named_context_remove_blocked',
      source_event,
    },
  }]);
});

test('dispatch_notice_action emits explicit button events even without callback keys', () => {
  const env = create_env();
  const source_event = {
    btn_event_key: 'context_selector:open',
    btn_event_payload: {
      collection_key: 'smart_contexts',
      item_key: 'Beta',
    },
  };

  const result = dispatch_notice_action(env, '', {
    event_source: 'default_notification',
    source_event_key: 'context:named_context_remove_blocked',
    source_event,
  });

  assert.equal(result, true);
  assert.deepEqual(env.executed, []);
  assert.deepEqual(env.emitted, [{
    event_key: 'context_selector:open',
    payload: {
      collection_key: 'smart_contexts',
      item_key: 'Beta',
      event_source: 'default_notification',
      source_event_key: 'context:named_context_remove_blocked',
      source_event,
    },
  }]);
});

test('dispatch_notice_action prefers matching Obsidian command ids', () => {
  const env = create_env();

  const result = dispatch_notice_action(env, 'known:command', {
    event_source: 'test_notice',
    source_event_key: 'domain:event',
    source_event: { ok: true },
  });

  assert.equal(result, true);
  assert.deepEqual(env.executed, ['known:command']);
  assert.deepEqual(env.emitted, []);
});

test('dispatch_notice_action falls back to env events when no command exists', () => {
  const env = create_env();

  const result = dispatch_notice_action(env, 'modal:open', {
    event_source: 'test_notice',
    source_event_key: 'domain:event',
    source_event: { ok: true },
  });

  assert.equal(result, true);
  assert.deepEqual(env.executed, []);
  assert.deepEqual(env.emitted, [{
    event_key: 'modal:open',
    payload: {
      event_source: 'test_notice',
      source_event_key: 'domain:event',
      source_event: { ok: true },
    },
  }]);
});

test('dispatch_notice_action fails closed for empty callback keys', () => {
  const env = create_env();

  assert.equal(dispatch_notice_action(env, '   '), false);
  assert.equal(dispatch_notice_action(env, null), false);
  assert.deepEqual(env.executed, []);
  assert.deepEqual(env.emitted, []);
});

