import test from 'node:test';
import assert from 'node:assert/strict';

import {
  are_all_levels_active,
  create_all_levels_set,
  debug_levels_filter_key,
  get_entry_summary_action,
  get_entry_payload_text,
  get_canonical_entry_level,
  get_entry_level,
  get_filtered_entries,
  get_level_counts,
  get_next_active_levels,
  is_canonical_notification_entry,
  is_debug_entry,
  queue_live_update_entries,
  consume_live_update_entries,
} from './notifications_feed_utils.js';

test('get_entry_level is payload-first and keeps legacy fallback', () => {
  assert.equal(get_entry_level({
    event_key: 'notification:warning',
    event: { level: ' error ' },
  }), 'error');

  assert.equal(get_entry_level({
    event_key: 'notification:info',
    event: {},
  }), 'info');
});

test('get_entry_level supports display-only error fallback for feed rows', () => {
  assert.equal(get_entry_level({
    event_key: 'sync:error',
    event: {},
  }), 'error');

  assert.equal(get_entry_level({
    event_key: 'sync:warning',
    event: {},
  }), null);
});

test('canonical helpers ignore feed-only fallback rows', () => {
  const feed_only_entry = {
    event_key: 'sync:error',
    event: {},
  };
  const canonical_entry = {
    event_key: 'sync:error',
    event: { level: 'error' },
  };

  assert.equal(get_canonical_entry_level(feed_only_entry), null);
  assert.equal(is_canonical_notification_entry(feed_only_entry), false);

  assert.equal(get_canonical_entry_level(canonical_entry), 'error');
  assert.equal(is_canonical_notification_entry(canonical_entry), true);
});

test('all-level filter helpers support All plus explicit Debug token semantics', () => {
  const all_levels = create_all_levels_set();
  assert.equal(are_all_levels_active(all_levels), true);
  assert.equal(all_levels.has(debug_levels_filter_key), true);

  const warning_only = get_next_active_levels(all_levels, { level: 'warning' });
  assert.equal(are_all_levels_active(warning_only), false);
  assert.deepEqual([...warning_only], ['warning']);

  const warning_and_debug = get_next_active_levels(warning_only, { level: debug_levels_filter_key });
  assert.deepEqual([...warning_and_debug].sort(), [debug_levels_filter_key, 'warning']);

  const debug_only = get_next_active_levels(warning_and_debug, { level: 'warning' });
  assert.deepEqual([...debug_only], [debug_levels_filter_key]);

  const reset_to_all = get_next_active_levels(debug_only, { level: debug_levels_filter_key });
  assert.equal(are_all_levels_active(reset_to_all), true);

  const explicit_all = get_next_active_levels(debug_only, { select_all: true });
  assert.equal(are_all_levels_active(explicit_all), true);
});

test('debug filter isolates unlevelled events without affecting canonical rows', () => {
  const entries = [
    { event_key: 'sync:error', event: {} },
    { event_key: 'domain:event', event: {} },
    { event_key: 'notification:info', event: {} },
  ];

  assert.equal(is_debug_entry(entries[1]), true);
  assert.equal(is_debug_entry(entries[0]), false);

  assert.deepEqual(
    get_filtered_entries(entries, {
      active_levels: new Set([debug_levels_filter_key]),
    }),
    [entries[1]],
  );
});

test('get_filtered_entries keeps all events visible when All is active', () => {
  const entries = [
    { event_key: 'sync:error', event: {} },
    { event_key: 'domain:event', event: {} },
    { event_key: 'notification:info', event: {} },
  ];

  assert.deepEqual(get_filtered_entries(entries), entries);
});

test('get_filtered_entries and get_level_counts use derived levels plus debug counts', () => {
  const entries = [
    { event_key: 'sync:error', event: {} },
    { event_key: 'notification:info', event: {} },
    { event_key: 'domain:event', event: { level: 'attention' } },
    { event_key: 'domain:event', event: { level: 'unknown' } },
  ];

  assert.deepEqual(
    get_filtered_entries(entries, {
      active_levels: new Set(['error', 'attention', debug_levels_filter_key]),
    }).map((entry) => get_entry_level(entry)),
    ['error', 'attention', null],
  );

  assert.deepEqual(get_level_counts(entries), {
    milestone: 0,
    attention: 1,
    error: 1,
    warning: 0,
    info: 1,
    debug: 1,
  });
});

test('get_entry_payload_text safely renders circular runtime payloads', () => {
  class Window {}

  const runtime_window = new Window();
  runtime_window.window = runtime_window;

  class NoteThread {
    constructor() {
      this.env = { runtime_window };
    }
  }

  const circular_payload = { status: 'ready' };
  circular_payload.self = circular_payload;

  assert.equal(get_entry_payload_text({
    event: {
      note_thread: new NoteThread(),
      runtime_window,
      circular_payload,
      nested_payload: { runtime_window },
      processed_count: 2n,
    },
  }), [
    '  note_thread: [NoteThread]',
    '  runtime_window: [Window]',
    '  circular_payload: {"status":"ready","self":"[Circular]"}',
    '  nested_payload: {"runtime_window":"[Window]"}',
    '  processed_count: 2n',
  ].join('\n'));

  assert.equal(get_entry_payload_text({ event: runtime_window }), '  event: [Window]');
});

test('get_entry_payload_text contains property serialization failures', () => {
  const broken_payload = {};
  Object.defineProperty(broken_payload, 'value', {
    enumerable: true,
    get() {
      throw new Error('unreadable');
    },
  });

  assert.equal(get_entry_payload_text({
    event: { broken_payload },
  }), '  broken_payload: [Unserializable Object]');
});


test('get_entry_payload_text limits nested payload depth', () => {
  const deep_payload = {
    level_1: {
      level_2: {
        level_3: 'not rendered',
      },
    },
  };

  assert.equal(get_entry_payload_text({
    event: { deep_payload },
  }, {
    max_depth: 2,
    max_output_length: 500,
  }), [
    '  deep_payload: {"level_1":{"level_2":"[MaxDepth]"}}',
    '  ...: [Truncated]',
  ].join('\n'));
});

test('get_entry_payload_text caps output while bounding property traversal', () => {
  const wide_payload = {};
  let payload_reads = 0;
  let later_reads = 0;

  for (let index = 0; index < 1000; index += 1) {
    Object.defineProperty(wide_payload, `field_${index}`, {
      enumerable: true,
      get() {
        payload_reads += 1;
        return 'x'.repeat(40);
      },
    });
  }

  const event = { wide_payload };
  Object.defineProperty(event, 'later_payload', {
    enumerable: true,
    get() {
      later_reads += 1;
      return 'should not be read';
    },
  });

  const max_output_length = 180;
  const payload_text = get_entry_payload_text({ event }, {
    max_output_length,
  });

  assert.equal(payload_text.length <= max_output_length, true);
  assert.equal(payload_text.includes('[Truncated]'), true);
  assert.equal(payload_reads < 10, true);
  assert.equal(later_reads, 0);
  assert.equal(payload_text.includes('field_999'), false);
});

test('get_entry_payload_text truncates a single oversized string within the entry cap', () => {
  const max_output_length = 120;
  const payload_text = get_entry_payload_text({
    event: {
      details_payload: 'x'.repeat(10000),
    },
  }, {
    max_output_length,
  });

  assert.equal(payload_text.length <= max_output_length, true);
  assert.equal(payload_text.includes('[Truncated]'), true);
  assert.equal(payload_text.startsWith('  details_payload: '), true);
});

test('get_entry_summary_action returns only valid CTA payloads', () => {
  assert.deepEqual(get_entry_summary_action({
    event: { btn_text: 'View milestones', btn_callback: 'milestones_modal:open' },
  }), {
    btn_text: 'View milestones',
    btn_callback: 'milestones_modal:open',
  });

  assert.equal(get_entry_summary_action({
    event: { btn_text: 'View milestones', btn_callback: '' },
  }), null);

  assert.equal(get_entry_summary_action({
    event: { btn_text: '', btn_callback: 'milestones_modal:open' },
  }), null);
});


test('queue_live_update_entries stores only unseen entries in oldest-first order', () => {
  const existing_entries = [
    { event_key: 'old:1', event: { at: 1 } },
    { event_key: 'old:2', event: { at: 2 } },
  ];
  const next_entries = [
    ...existing_entries,
    { event_key: 'new:1', event: { at: 3 } },
    { event_key: 'new:2', event: { at: 4 } },
  ];

  const queued_entries = queue_live_update_entries([], next_entries, {
    existing_entries,
  });

  assert.deepEqual(queued_entries.map((entry) => entry.event_key), ['new:1', 'new:2']);
});

test('queue_live_update_entries skips duplicates and consumes queue in newest-first view order', () => {
  const pending_entries = [
    { event_key: 'new:1', event: { at: 3 } },
  ];
  const existing_entries = [
    { event_key: 'old:1', event: { at: 1 } },
  ];
  const next_entries = [
    ...existing_entries,
    { event_key: 'new:1', event: { at: 3 } },
    { event_key: 'new:2', event: { at: 4 } },
  ];

  const queued_entries = queue_live_update_entries(pending_entries, next_entries, {
    existing_entries,
  });

  assert.deepEqual(queued_entries.map((entry) => entry.event_key), ['new:1', 'new:2']);

  const consumed_entries = consume_live_update_entries(queued_entries);
  assert.deepEqual(consumed_entries.map((entry) => entry.event_key), ['new:2', 'new:1']);
  assert.deepEqual(queued_entries.map((entry) => entry.event_key), ['new:1', 'new:2']);
});
