import test from 'ava';
import { render } from './onboarding.js';

test('Subscribe opens onboarding externally and reports the signup action', async t => {
  const opened = [];
  const events = [];
  globalThis.window = { open: (...args) => opened.push(args) };
  t.teardown(() => { delete globalThis.window; });
  const button = {};
  const container = { createDiv: () => button };
  const view = { create_doc_fragment: () => ({ firstElementChild: container }) };
  const env = { events: { emit: (...args) => events.push(args) } };

  await render.call(view, env);
  button.click();
  t.deepEqual(opened, [['https://smartconnections.app/onboarding/start/?source=plugins_settings', '_external']]);
  t.deepEqual(events, [['onboarding:opened_signup', { event_source: 'smart_plugins_onboarding' }]]);
});
