import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EventLogs,
  get_native_notice_component_key,
  get_notification_setting_key,
  is_event_log_muted,
  should_show_native_notice,
} from './event_logs.js';
import {
  get_native_notice_message,
  get_native_notice_timeout,
  milestone_notice_timeout_ms,
  notice_timeout_ms,
} from '../utils/event_logs_utils.js';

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
  assert.equal(get_notification_setting_key(' Warning '), 'native_notice_warning');
  assert.equal(get_notification_setting_key('milestone'), 'native_notice_milestone');
  assert.equal(get_notification_setting_key('unknown'), null);
  assert.equal(get_notification_setting_key(' unknown '), null);
  assert.equal(get_notification_setting_key(null), null);
});

test('is_event_log_muted reads muted from item data', () => {
  assert.equal(is_event_log_muted({ data: { muted: true } }), true);
  assert.equal(is_event_log_muted({ data: { muted: false } }), false);
  assert.equal(is_event_log_muted({}), false);
});

test('should_show_native_notice applies payload-first level, setting, and mute gates', () => {
  const logs = {
    settings: { native_notice_error: true, native_notice_warning: false },
    constructor: { default_settings: { native_notice_error: false, native_notice_warning: true } },
    get(key) {
      if (key.startsWith('sync:')) return { data: { muted: key === 'sync:muted' } };
      return null;
    },
  };
  const visible = (event_key, level) => should_show_native_notice(logs, { event_key, event: { level } });

  assert.equal(visible('notification:warning', 'error'), true);
  assert.equal(visible('sync:error', 'error'), true);
  assert.equal(visible('sync:warning', 'warning'), false);
  assert.equal(visible('sync:muted', 'error'), false);
  assert.equal(visible('sync:error', 'unknown'), false);
  assert.equal(visible('sync:unknown', 'unknown'), false);
});

test('get_native_notice_timeout respects overrides and level defaults', () => {
  assert.equal(get_native_notice_timeout('domain:event', { level: 'info' }), notice_timeout_ms);
  assert.equal(get_native_notice_timeout('milestones:first_achieved', { level: 'milestone' }), milestone_notice_timeout_ms);
  assert.equal(get_native_notice_timeout('domain:event', { level: 'warning', timeout_ms: 1500 }), 1500);
  assert.equal(get_native_notice_timeout('domain:event', { level: 'info', timeout: 0 }), 0);
  assert.equal(get_native_notice_timeout('domain:event', { level: 'warning', timeout: -1 }), notice_timeout_ms);
});

test('get_native_notice_message prefers message, then details, then milestone, then event key', () => {
  assert.equal(get_native_notice_message('sync:error', {
    message: 'Primary message',
    details: 'More details',
    milestone: 'Milestone fallback',
  }), 'Primary message');

  assert.equal(get_native_notice_message('sync:error', {
    details: 'More details',
    milestone: 'Milestone fallback',
  }), 'More details');

  assert.equal(get_native_notice_message('milestones:first_achieved', {
    milestone: 'Milestone fallback',
  }), 'Milestone fallback');

  assert.equal(get_native_notice_message('sync:error', {}), 'sync:error');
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
