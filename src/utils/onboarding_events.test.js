import test from 'node:test';
import assert from 'node:assert/strict';

import {
  is_valid_milestone_event,
  register_first_of_event_notifications,
} from './onboarding_events.js';

function create_env() {
  const handlers = new Map();
  const env = {
    emitted: [],
    events: {
      on(event_key, handler) {
        const list = handlers.get(event_key) || [];
        list.push(handler);
        handlers.set(event_key, list);
        return () => {
          const current = handlers.get(event_key) || [];
          handlers.set(event_key, current.filter((cb) => cb !== handler));
        };
      },
      emit(event_key, payload = {}) {
        env.emitted.push({ event_key, payload });
        const list = handlers.get(event_key) || [];
        list.forEach((handler) => handler(payload, event_key));
      },
    },
  };
  return env;
}

test('is_valid_milestone_event checks map membership', () => {
  const items = { 'events:ok': { milestone: 'OK' } };

  assert.equal(is_valid_milestone_event('events:ok', { items_by_event_key: items }), true);
  assert.equal(is_valid_milestone_event('events:nope', { items_by_event_key: items }), false);
  assert.equal(is_valid_milestone_event(null, { items_by_event_key: items }), false);
});

test('register_first_of_event_notifications emits milestone event immediately for valid first events', () => {
  const env = create_env();
  register_first_of_event_notifications(env);

  env.events.emit('event_log:first', {
    first_of_event_key: 'sources:import_completed',
  });

  const milestone_events = env.emitted.filter((event) => event.event_key === 'milestones:first_achieved');

  assert.equal(milestone_events.length, 1);
  assert.partialDeepStrictEqual(milestone_events[0].payload, {
    level: 'milestone',
    first_of_event_key: 'sources:import_completed',
    btn_callback: 'milestones_modal:open',
  });
});

test('register_first_of_event_notifications ignores duplicate first events for the same key', () => {
  const env = create_env();
  register_first_of_event_notifications(env);

  env.events.emit('event_log:first', {
    first_of_event_key: 'sources:import_completed',
  });
  env.events.emit('event_log:first', {
    first_of_event_key: 'sources:import_completed',
  });

  const milestone_events = env.emitted.filter((event) => event.event_key === 'milestones:first_achieved');
  assert.equal(milestone_events.length, 1);
});

test('register_first_of_event_notifications ignores non-checklist events', () => {
  const env = create_env();
  register_first_of_event_notifications(env);

  env.events.emit('event_log:first', {
    first_of_event_key: 'milestones:first_achieved',
  });

  const milestone_events = env.emitted.filter((event) => event.event_key === 'milestones:first_achieved');
  assert.equal(milestone_events.length, 0);
});

test('register_first_of_event_notifications returns a disposer', () => {
  const env = create_env();
  const dispose = register_first_of_event_notifications(env);

  dispose();
  env.events.emit('event_log:first', {
    first_of_event_key: 'sources:import_completed',
  });

  const milestone_events = env.emitted.filter((event) => event.event_key === 'milestones:first_achieved');
  assert.equal(milestone_events.length, 0);
});

test('Retired referral events no longer create milestone notices', () => {
  const env = create_env();
  register_first_of_event_notifications(env);

  for (const first_of_event_key of ['referrals:copied_link', 'referrals:opened_dashboard']) {
    env.events.emit('event_log:first', { first_of_event_key });
  }

  assert.equal(env.emitted.some((event) => event.event_key === 'milestones:first_achieved'), false);
});
