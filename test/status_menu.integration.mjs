import test from 'node:test';
import assert from 'node:assert/strict';
import './_obsidian.mjs';

const { SmartEnv } = await import('../smart_env.js');
const { merge_env_config } = await import('smart-environment/utils/merge_env_config.js');
const { env_open_pro_link, menus, version } = await import('../src/actions/env/open_pro_link.js');
const { register_status_bar_context_menu } = await import('../src/utils/register_status_bar_context_menu.js');

test('the status menu exposes Browse immediately, notices after history, and data actions after load', async () => {
  const opened = [];
  let source_reads = 0;
  const modal = name => ({ class: class { open() { opened.push(name); } } });
  class Host extends SmartEnv {
    static global_ref = {};
    open_env_status_view() { opened.push('status'); }
    get smart_sources() { source_reads++; }
  }
  const env = Host.global_env = new Host();
  const main = { app: {}, registerDomEvent() {} };
  const actions = {};
  for (const name of ['open_status_view', 'browse_smart_plugins', 'open_pro_link', 'open_notifications', 'open_milestones',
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

  env.is_pro = true;
  assert.deepEqual(show(), ['env_browse_smart_plugins', 'env_open_status_view']);
  env.is_pro = false;
  const idle = ['env_browse_smart_plugins', 'env_open_pro_link', 'env_open_status_view'];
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

  assert.equal(source_reads, 0, 'Menu read a partial source index');
  env.state = 'loaded';
  assert.deepEqual(show(), [...history, 'env_inspect_active_note', 'env_export_data', 'env_show_stats'].sort());
});

test('Status bar opens the Pro page without referral rewards for either account state', () => {
  const original_window = globalThis.window;
  const calls = [];
  globalThis.window = {
    open(url, target) { calls.push({ url, target }); },
  };
  try {
    for (const is_pro of [true, false]) {
      assert.equal(env_open_pro_link.call({ is_pro }), true);
    }
    assert.deepEqual(calls, [true, false].map(() => ({
      url: 'https://smartconnections.app/pro-plugins/?utm_source=status-bar',
      target: '_external',
    })));
    const menu = menus['env:status_bar_menu'];
    assert.equal(menu.title.call({ scope: { is_pro: false } }), 'Start 14-day Pro trial');
  } finally {
    if (original_window === undefined) delete globalThis.window;
    else globalThis.window = original_window;
  }
});

test('Cleaned status bar action wins over an older plugin in either load order', () => {
  const old_action = () => {};
  for (const old_first of [true, false]) {
    const old_config = {
      version: '3.1.3',
      actions: { env_open_pro_link: { action: old_action, version: '1.0.3' } },
    };
    const new_config = {
      version: '3.1.3',
      actions: { env_open_pro_link: { action: env_open_pro_link, menus, version } },
    };
    const merged = {};
    merge_env_config(merged, old_first ? old_config : new_config);
    merge_env_config(merged, old_first ? new_config : old_config);
    assert.equal(merged.actions.env_open_pro_link.action, env_open_pro_link);
    assert.equal(merged.actions.env_open_pro_link.menus, menus);
  }
});
