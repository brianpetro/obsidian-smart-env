import test from 'node:test';
import assert from 'node:assert/strict';

import {
  get_env_activity_state,
  get_next_indicator_level,
  get_notification_event_count,
  get_notification_indicator_level,
  get_status_bar_state,
  should_poll_env_activity,
} from './status_bar_state.js';

test('notification helpers count unseen entries and retain milestone and info display states', () => {
  const event_logs = {
    session_events: [
      { unseen: true, event_key: 'milestones:first_achieved', event: { level: 'milestone' } },
      { unseen: true, event_key: 'domain:event', event: { level: 'info' } },
      { unseen: false, event_key: 'sync:warning', event: { level: 'warning' } },
    ],
  };

  assert.equal(get_notification_event_count(event_logs), 2);
  assert.equal(get_notification_indicator_level(event_logs), 'milestone');
  assert.equal(get_next_indicator_level('milestone', 'domain:event', { level: 'attention' }), 'attention');
  assert.equal(get_next_indicator_level('warning', 'domain:event', { level: 'info' }), 'warning');
});

test('a failed load stops polling and takes precedence over partial progress and notices', () => {
  let source_reads = 0;
  const env = {
    state: 'load_error',
    event_logs: { session_events: [{ event_key: 'test:notice', event: { level: 'info', message: 'Preview' } }] },
    get smart_sources() { source_reads++; },
  };
  assert.equal(get_env_activity_state(env).kind, 'load_error');
  assert.equal(should_poll_env_activity(env), false);
  assert.match(get_status_bar_state(env).title, /Restart Obsidian/);
  assert.equal(source_reads, 0);
});

test('shared activity state reports export progress before other environment work', () => {
  const env = {
    state: 'loaded',
    export_progress_state: {
      active: true,
      collection_key: 'smart_sources',
      progress: 25,
      total: 100,
      file_path: 'smart-env-export-test.json',
    },
    smart_sources: {
      get_import_progress_state() {
        return {
          active: true,
          stage: 'importing',
          progress: 10,
          total: 20,
        };
      },
      entities_vector_adapter: {
        get_progress_state() {
          return null;
        },
      },
      sources_re_import_queue: {},
    },
  };

  assert.partialDeepStrictEqual(get_env_activity_state(env), {
    kind: 'exporting',
    message: 'Exporting Smart Sources...',
    click_action: 'noop',
    progress_pct: 25,
    view_title: 'Exporting Smart Environment data',
  });
  assert.equal(get_status_bar_state(env).message, 'Exporting Smart Sources...');
  assert.equal(/\d+\/\d+/.test(get_status_bar_state(env).message), false);
  assert.equal(should_poll_env_activity(env), true);
});

test('shared activity state reports import progress for both surfaces', () => {
  const env = {
    state: 'loading',
    smart_sources: {
      get_import_progress_state() {
        return {
          active: true,
          stage: 'importing',
          progress: 25,
          total: 100,
        };
      },
      entities_vector_adapter: {
        get_progress_state() {
          return null;
        },
      },
      sources_re_import_queue: {
        a: {},
        b: {},
      },
    },
    constructor: { version: '2.2.12' },
  };

  assert.partialDeepStrictEqual(get_env_activity_state(env), {
    kind: 'importing',
    message: 'Importing 25/100',
    title: 'Smart Environment is importing sources.',
    click_action: 'noop',
    view_title: 'Importing sources',
    view_status: '25/100',
    progress_pct: 25,
  });
  assert.equal(should_poll_env_activity(env), true);
});

test('shared activity state reports embedding pause and resume states', () => {
  const env = {
    state: 'loaded',
    smart_sources: {
      get_import_progress_state() {
        return null;
      },
      entities_vector_adapter: {
        get_progress_state() {
          return {
            active: true,
            paused: true,
            progress: 10,
            total: 40,
            tokens_per_second: 80,
            model_name: 'TaylorAI/bge-micro-v2',
          };
        },
      },
      sources_re_import_queue: {},
    },
  };

  assert.partialDeepStrictEqual(get_env_activity_state(env), {
    kind: 'embed_paused',
    message: 'Embedding paused 10/40',
    title: 'Click to resume embedding.',
    click_action: 'resume_embed',
    indicator_level: 'attention',
    view_title: 'Embedding paused',
    view_status: '10/40',
  });
  assert.equal(should_poll_env_activity(env), true);
});

test('status bar shows loading message before progress state exists', () => {
  const env = {
    state: 'loading',
    constructor: { version: '2.2.12' },
    event_logs: { session_events: [] },
  };

  assert.deepEqual(get_status_bar_state(env), {
    message: 'Loading Smart Env…',
    title: 'Smart Environment is loading.',
    indicator_count: 0,
    indicator_level: null,
    embed_queue_count: 0,
    click_action: 'noop',
  });
});

test('status bar prefers active import progress over generic loading state', () => {
  const env = {
    state: 'loading',
    smart_sources: {
      get_import_progress_state() {
        return {
          active: true,
          stage: 'importing',
          progress: 25,
          total: 100,
        };
      },
      entities_vector_adapter: {
        get_progress_state() {
          return null;
        },
      },
      sources_re_import_queue: {},
    },
    event_logs: { session_events: [] },
    constructor: { version: '2.2.12' },
  };

  assert.deepEqual(get_status_bar_state(env), {
    message: 'Importing 25/100',
    title: 'Smart Environment is importing sources.',
    indicator_count: 0,
    indicator_level: null,
    embed_queue_count: 0,
    click_action: 'noop',
  });
});

test('status bar shows re-import progress and queued re-import work distinctly', () => {
  const reimporting_env = {
    state: 'loaded',
    smart_sources: {
      get_import_progress_state() {
        return {
          active: true,
          stage: 'reimporting',
          progress: 3,
          total: 12,
        };
      },
      entities_vector_adapter: {
        get_progress_state() {
          return null;
        },
      },
      sources_re_import_queue: {
        a: {},
        b: {},
      },
    },
    event_logs: { session_events: [] },
    constructor: { version: '2.2.12' },
  };

  assert.equal(get_status_bar_state(reimporting_env).message, 'Re-importing 3/12');
  assert.equal(get_status_bar_state(reimporting_env).click_action, 'noop');
  assert.equal(get_status_bar_state(reimporting_env).indicator_level, null);

  const queued_env = {
    state: 'loaded',
    smart_sources: {
      get_import_progress_state() {
        return null;
      },
      entities_vector_adapter: {
        get_progress_state() {
          return null;
        },
      },
      sources_re_import_queue: {
        a: {},
        b: {},
        c: {},
      },
    },
    event_logs: { session_events: [] },
    constructor: { version: '2.2.12' },
  };

  assert.equal(get_status_bar_state(queued_env).message, 'Re-import (3)');
  assert.equal(get_status_bar_state(queued_env).click_action, 'run_reimport');
  assert.equal(get_status_bar_state(queued_env).indicator_level, 'attention');
});

test('status bar shows embedding pause and resume states', () => {
  const paused_env = {
    state: 'loaded',
    smart_sources: {
      get_import_progress_state() {
        return null;
      },
      entities_vector_adapter: {
        get_progress_state() {
          return {
            active: true,
            paused: true,
            progress: 10,
            total: 40,
          };
        },
      },
      sources_re_import_queue: {},
    },
    event_logs: { session_events: [] },
    constructor: { version: '2.2.12' },
  };

  assert.deepEqual(get_status_bar_state(paused_env), {
    message: 'Embedding paused 10/40',
    title: 'Click to resume embedding.',
    indicator_count: 0,
    indicator_level: 'attention',
    embed_queue_count: 0,
    click_action: 'resume_embed',
  });

  const active_env = {
    ...paused_env,
    smart_sources: {
      ...paused_env.smart_sources,
      entities_vector_adapter: {
        get_progress_state() {
          return {
            active: true,
            paused: false,
            progress: 12,
            total: 40,
          };
        },
      },
    },
  };

  assert.equal(get_status_bar_state(active_env).indicator_level, 'milestone');
  assert.equal(get_status_bar_state(active_env).click_action, 'pause_embed');
});

test('ready state still surfaces unseen notification severity when idle', () => {
  const env = {
    state: 'loaded',
    event_logs: {
      session_events: [
        { unseen: true, at: 0, event_key: 'domain:event', event: { level: 'warning' } },
      ],
    },
    smart_sources: {
      get_import_progress_state() {
        return null;
      },
      entities_vector_adapter: {
        get_progress_state() {
          return null;
        },
      },
      sources_re_import_queue: {},
    },
    constructor: { version: '2.2.12' },
  };

  assert.partialDeepStrictEqual(get_status_bar_state(env), {
    message: 'Smart v2.2.12',
    title: '1 unseen notification',
    indicator_count: 1,
    indicator_level: 'warning',
    click_action: 'context_menu',
  });
  assert.equal(should_poll_env_activity(env), false);
});
