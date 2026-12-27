import test from 'node:test';
import assert from 'node:assert/strict';
import { render } from './onboarding.js';

test('Subscribe opens onboarding externally and reports the signup action', async t => {
  const opened = [];
  const events = [];
  globalThis.window = { open: (...args) => opened.push(args) };
  t.after(() => { delete globalThis.window; });
  const button = {};
  const container = { createDiv: () => button };
  const view = { create_doc_fragment: () => ({ firstElementChild: container }) };
  const env = { events: { emit: (...args) => events.push(args) } };

  await render.call(view, env);
  button.click();
  assert.deepEqual(opened, [['https://smartconnections.app/onboarding/start/?source=plugins_settings', '_external']]);
  assert.deepEqual(events, [['onboarding:opened_signup', { event_source: 'smart_plugins_onboarding' }]]);
});
