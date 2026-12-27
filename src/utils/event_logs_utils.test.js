import test from 'node:test';
import assert from 'node:assert/strict';

import {
  get_native_notice_message,
  get_native_notice_timeout,
  get_notification_setting_key,
  is_event_log_muted,
  milestone_notice_timeout_ms,
  notice_timeout_ms,
  should_show_native_notice,
} from './event_logs_utils.js';

test('get_notification_setting_key is normalized and fail-closed', () => {
  assert.equal(get_notification_setting_key(' Warning '), 'native_notice_warning');
  assert.equal(get_notification_setting_key('unknown'), null);
  assert.equal(get_notification_setting_key(null), null);
});

test('is_event_log_muted reads muted from item data', () => {
  assert.equal(is_event_log_muted({ data: { muted: true } }), true);
  assert.equal(is_event_log_muted({ data: { muted: false } }), false);
  assert.equal(is_event_log_muted({}), false);
});

test('should_show_native_notice respects level, settings, and mute state', () => {
  const instance = {
    settings: {
      native_notice_error: true,
      native_notice_warning: false,
    },
    constructor: {
      default_settings: {
        native_notice_error: false,
        native_notice_warning: true,
      },
    },
    get(event_key) {
      if (event_key === 'sync:error') return { data: { muted: false } };
      if (event_key === 'sync:warning') return { data: { muted: false } };
      if (event_key === 'sync:muted') return { data: { muted: true } };
      return null;
    },
  };

  assert.equal(should_show_native_notice(instance, {
    event_key: 'sync:error',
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
    event_key: 'sync:unknown',
    event: { level: 'unknown' },
  }), false);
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
