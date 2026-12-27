import test from 'ava';

import {
  get_env_activity_state,
  get_next_indicator_level,
  get_notification_event_count,
  get_notification_indicator_level,
  get_status_bar_state,
  should_poll_env_activity,
} from './status_bar_state.js';

test('notification helpers count unseen entries and retain milestone and info display states', (t) => {
  const event_logs = {
    session_events: [
      { unseen: true, event_key: 'milestones:first_achieved', event: { level: 'milestone' } },
      { unseen: true, event_key: 'domain:event', event: { level: 'info' } },
      { unseen: false, event_key: 'sync:warning', event: { level: 'warning' } },
    ],
  };

  t.is(get_notification_event_count(event_logs), 2);
  t.is(get_notification_indicator_level(event_logs), 'milestone');
  t.is(get_next_indicator_level('milestone', 'domain:event', { level: 'attention' }), 'attention');
  t.is(get_next_indicator_level('warning', 'domain:event', { level: 'info' }), 'warning');
});

test('a failed load stops polling and takes precedence over partial progress and notices', t => {
  const env = {
    state: 'load_error',
    event_logs: { session_events: [{ event_key: 'test:notice', event: { level: 'info', message: 'Preview' } }] },
    get smart_sources() { t.fail('Read partially loaded sources'); },
  };
  t.is(get_env_activity_state(env).kind, 'load_error');
  t.false(should_poll_env_activity(env));
  t.regex(get_status_bar_state(env).title, /Restart Obsidian/);
});

test('shared activity state reports export progress before other environment work', (t) => {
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

  t.like(get_env_activity_state(env), {
    kind: 'exporting',
    message: 'Exporting Smart Sources...',
    click_action: 'noop',
    progress_pct: 25,
    view_title: 'Exporting Smart Environment data',
  });
  t.is(get_status_bar_state(env).message, 'Exporting Smart Sources...');
  t.false(/\d+\/\d+/.test(get_status_bar_state(env).message));
  t.true(should_poll_env_activity(env));
});

test('shared activity state reports import progress for both surfaces', (t) => {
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

  t.like(get_env_activity_state(env), {
    kind: 'importing',
    message: 'Importing 25/100',
    title: 'Smart Environment is importing sources.',
    click_action: 'noop',
    view_title: 'Importing sources',
    view_status: '25/100',
    progress_pct: 25,
  });
  t.true(should_poll_env_activity(env));
});

test('shared activity state reports embedding pause and resume states', (t) => {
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

  t.like(get_env_activity_state(env), {
    kind: 'embed_paused',
    message: 'Embedding paused 10/40',
    title: 'Click to resume embedding.',
    click_action: 'resume_embed',
    indicator_level: 'attention',
    view_title: 'Embedding paused',
    view_status: '10/40',
  });
  t.true(should_poll_env_activity(env));
});

test('status bar shows loading message before progress state exists', (t) => {
  const env = {
    state: 'loading',
    constructor: { version: '2.2.12' },
    event_logs: { session_events: [] },
  };

  t.deepEqual(get_status_bar_state(env), {
    message: 'Loading Smart Env…',
    title: 'Smart Environment is loading.',
    indicator_count: 0,
    indicator_level: null,
    embed_queue_count: 0,
    click_action: 'noop',
  });
});

test('status bar prefers active import progress over generic loading state', (t) => {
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

  t.deepEqual(get_status_bar_state(env), {
    message: 'Importing 25/100',
    title: 'Smart Environment is importing sources.',
    indicator_count: 0,
    indicator_level: null,
    embed_queue_count: 0,
    click_action: 'noop',
  });
});

test('status bar shows re-import progress and queued re-import work distinctly', (t) => {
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

  t.is(get_status_bar_state(reimporting_env).message, 'Re-importing 3/12');
  t.is(get_status_bar_state(reimporting_env).click_action, 'noop');
  t.is(get_status_bar_state(reimporting_env).indicator_level, null);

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

  t.is(get_status_bar_state(queued_env).message, 'Re-import (3)');
  t.is(get_status_bar_state(queued_env).click_action, 'run_reimport');
  t.is(get_status_bar_state(queued_env).indicator_level, 'attention');
});

test('status bar shows embedding pause and resume states', (t) => {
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

  t.deepEqual(get_status_bar_state(paused_env), {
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

  t.is(get_status_bar_state(active_env).indicator_level, 'milestone');
  t.is(get_status_bar_state(active_env).click_action, 'pause_embed');
});

test('ready state still surfaces unseen notification severity when idle', (t) => {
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

  t.like(get_status_bar_state(env), {
    message: 'Smart v2.2.12',
    title: '1 unseen notification',
    indicator_count: 1,
    indicator_level: 'warning',
    click_action: 'context_menu',
  });
  t.false(should_poll_env_activity(env));
});
