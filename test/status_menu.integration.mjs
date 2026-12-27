import test from 'node:test';
import assert from 'node:assert/strict';
import './_obsidian.mjs';

const { SmartEnv } = await import('../smart_env.js');
const { register_status_bar_context_menu } = await import('../src/utils/register_status_bar_context_menu.js');

test('the status menu exposes Browse immediately, notices after history, and data actions after load', async () => {
  const opened = [];
  const modal = name => ({ class: class { open() { opened.push(name); } } });
  class Host extends SmartEnv {
    static global_ref = {};
    open_env_status_view() { opened.push('status'); }
    get smart_sources() { assert.fail('Menu read a partial source index'); }
  }
  const env = Host.global_env = new Host();
  const main = { app: {}, registerDomEvent() {} };
  const actions = {};
  for (const name of ['open_status_view', 'browse_smart_plugins', 'open_notifications', 'open_milestones',
    'inspect_active_note', 'show_stats', 'export_data']) {
    const mod = await import('../src/actions/env/' + name + '.js');
    const key = 'env_' + name;
    actions[key] = { action: mod[key], menus: mod.menus };
  }
  Host.add_main(main, { version: Host.version, actions, modals: {
    notifications_feed_modal: modal('feed'), milestones_modal: modal('milestones'),
  } });
  env.events.on('smart_plugins:browse', () => opened.push('store'));
  let entries;
  class Menu {
    items = [];
    addItem(configure) {
      const item = { onClick(fn) { this.click = fn; } };
      configure(item);
      this.items.push(item);
    }
    showAtPosition() { entries = Object.fromEntries(this.items.map(item => [item._action_key, item.click])); }
  }
  const open = register_status_bar_context_menu(env, {}, { Menu });
  function show() {
    entries = {};
    open({ preventDefault() {}, stopPropagation() {} });
    return Object.keys(entries).sort();
  }

  const idle = ['env_browse_smart_plugins', 'env_open_status_view'];
  assert.deepEqual(show(), idle);
  await entries.env_browse_smart_plugins();
  env.open_notifications_feed_modal();
  assert.deepEqual(opened, ['store', 'status']);
  assert.equal(env.state, 'init');

  env.collections.event_logs = 'loaded';
  const history = [...idle, 'env_open_notifications', 'env_open_milestones'].sort();
  assert.deepEqual(show(), history);
  await entries.env_open_notifications();
  await entries.env_open_milestones();
  assert.deepEqual(opened.splice(0), ['store', 'status', 'feed', 'milestones']);
  env.state = 'loading';
  assert.deepEqual(show(), history);
  const stale = entries.env_open_notifications;
  env.state = 'load_error';
  assert.equal(await stale(), false);
  assert.deepEqual(show(), []);
  assert.deepEqual(opened, ['status']);

  env.state = 'loaded';
  assert.deepEqual(show(), [...history, 'env_inspect_active_note', 'env_export_data', 'env_show_stats'].sort());
});
