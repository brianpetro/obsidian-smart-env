import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EventLogs,
  get_native_notice_component_key,
  get_notification_setting_key,
  is_event_log_muted,
  should_show_native_notice,
} from './event_logs.js';

test('native notices respect defaults and per-level overrides', () => {
  const logs = { constructor: EventLogs, settings: {} };
  const visible = level => should_show_native_notice(logs, { event_key: 'test:event', event: { level } });
  for (const level of ['info', 'warning', 'error', 'attention', 'milestone']) {
    const key = get_notification_setting_key(level);
    const enabled = EventLogs.default_settings[key];
    assert.equal(typeof enabled, 'boolean');
    assert.equal(visible(level), enabled);
    logs.settings[key] = !enabled;
    assert.equal(visible(level), !enabled);
  }
  assert.equal(visible('unknown'), false);
});

test('get_notification_setting_key maps supported levels and rejects unknown values', () => {
  assert.equal(get_notification_setting_key('warning'), 'native_notice_warning');
  assert.equal(get_notification_setting_key('milestone'), 'native_notice_milestone');
  assert.equal(get_notification_setting_key(' unknown '), null);
  assert.equal(get_notification_setting_key(null), null);
});

test('is_event_log_muted reads muted from item data', () => {
  assert.equal(is_event_log_muted({ data: { muted: true } }), true);
  assert.equal(is_event_log_muted({ data: { muted: false } }), false);
  assert.equal(is_event_log_muted({}), false);
});

test('should_show_native_notice applies payload-first level, setting, and mute gates', () => {
  const instance = {
    settings: {
      native_notice_error: true,
      native_notice_warning: false,
    },
    constructor: {
      default_settings: EventLogs.default_settings,
    },
    get(event_key) {
      if (event_key === 'sync:error') return { data: { muted: false } };
      if (event_key === 'sync:warning') return { data: { muted: false } };
      if (event_key === 'sync:muted') return { data: { muted: true } };
      return null;
    },
  };

  assert.equal(should_show_native_notice(instance, {
    event_key: 'notification:warning',
    event: { level: 'error' },
  }), true);

  assert.equal(should_show_native_notice(instance, {
    event_key: 'sync:warning',
    event: { level: 'warning' },
  }), false);

  assert.equal(should_show_native_notice(instance, {
    event_key: 'sync:muted',
    event: { level: 'error' },
  }), false);

  assert.equal(should_show_native_notice(instance, {
    event_key: 'sync:error',
    event: { level: 'unknown' },
  }), false);
});

test('get_native_notice_component_key uses type-specific and default component renderers only for canonical levels', () => {
  assert.equal(get_native_notice_component_key('milestones:first_achieved', {
    level: 'milestone',
  }), 'milestone_notification');

  assert.equal(get_native_notice_component_key('notification:milestone', {}), 'milestone_notification');
  assert.equal(get_native_notice_component_key('domain:event', { level: 'warning' }), 'default_notification');
  assert.equal(get_native_notice_component_key('domain:event', { level: 'info' }), 'default_notification');
  assert.equal(get_native_notice_component_key('domain:event', { level: 'unknown' }), null);
});

test('run_notice_callback preserves explicit button event payloads through dispatch', () => {
  const emitted = [];
  const source_event = {
    btn_event_key: 'context_selector:open',
    btn_event_payload: {
      collection_key: 'smart_contexts',
      item_key: 'Alpha',
    },
  };
  const instance = {
    env: {
      events: {
        emit(event_key, payload) {
          emitted.push({ event_key, payload });
        },
      },
    },
  };

  const result = EventLogs.prototype.run_notice_callback.call(instance, 'context_selector:open', {
    event_key: 'context:named_context_remove_blocked',
    event: source_event,
  });

  assert.equal(result, true);
  assert.deepEqual(emitted, [{
    event_key: 'context_selector:open',
    payload: {
      collection_key: 'smart_contexts',
      item_key: 'Alpha',
      event_source: 'native_notice_button',
      source_event_key: 'context:named_context_remove_blocked',
      source_event,
    },
  }]);
});

