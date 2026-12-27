import test from 'node:test';
import assert from 'node:assert/strict';
import { PluginListItem } from './list.js';
import { plugin_reload_required } from '../../utils/smart_plugins_state.js';

function create_env(params = {}) {
  const plugin_id = params.plugin_id || 'smart-connections';
  const installed_manifest = params.installed_manifest || null;
  const loaded_version = params.loaded_version || '';
  const loaded_env_version = params.loaded_env_version || '3.1.0';
  const enabled = params.enabled === true;
  const env_plugin_state = params.env_plugin_state || '';
  const emitted_events = params.emitted_events || [];

  const manifests = installed_manifest
    ? { [plugin_id]: installed_manifest }
    : {}
  ;
  const loaded_plugin = loaded_version
    ? {
      manifest: { version: loaded_version },
      SmartEnv: loaded_env_version ? { version: loaded_env_version } : {},
    }
    : loaded_env_version
      ? {
        SmartEnv: { version: loaded_env_version },
      }
      : null
  ;
  const plugins = loaded_plugin
    ? { [plugin_id]: loaded_plugin }
    : {}
  ;

  return {
    config: { actions: {} },
    _smart_plugins_catalog: { session: null, result: { catalog: [] } },
    plugin_states: env_plugin_state
      ? { [plugin_id]: env_plugin_state }
      : {},
    events: {
      emit(event_key, event = {}) {
        emitted_events.push({ event_key, event });
      },
    },
    obsidian_app: {
      plugins: {
        manifests,
        enabledPlugins: new Set(enabled ? [plugin_id] : []),
        plugins,
      },
    },
  };
}

function create_group_plugins(params = {}) {
  const plugin_id = params.plugin_id || 'smart-connections';
  return {
    core: {
      item_type: 'core',
      item_name: 'Smart Connections',
      item_desc: 'Core track',
      plugin_id,
      version: params.core_version || '1.0.0',
      icon_name: params.core_icon_name || 'smart-connections',
      last_updated: params.core_last_updated || Date.now(),
      main_url: params.core_main_url || 'https://core.example/plugin/',
      details_url: params.core_details_url || 'https://core.example/details/',
      docs_url: params.core_docs_url || 'https://core.example/docs/',
      info_url: params.core_info_url || 'https://core.example/learn/',
    },
    pro: {
      item_type: 'pro',
      item_name: 'Connections Pro',
      item_desc: 'Pro track',
      plugin_id,
      version: params.pro_version || '2.0.0',
      icon_name: params.pro_icon_name || 'smart-connections',
      last_updated: params.pro_last_updated || Date.now(),
      main_url: params.pro_main_url || 'https://pro.example/plugin/',
      details_url: params.pro_details_url || 'https://pro.example/details/',
      docs_url: params.pro_docs_url || 'https://pro.example/docs/',
      info_url: params.pro_info_url || 'https://pro.example/learn/',
      entitled: params.is_entitled === true,
    },
  };
}

function create_plugin_list_item(params = {}) {
  const env = create_env(params.env || {});
  const plugins = create_group_plugins(params.plugins || {});
  return new PluginListItem(env, plugins, {
    root_sub_exp: params.root_sub_exp ?? null,
  });
}

test('PluginListItem state matrix', () => {
  const cases = [
    {
      name: 'guest grouped pair',
      plugins: { is_entitled: false },
      expected_core_state: 'can_install_core_only',
      expected_pro_state: 'cant_install',
    },
    {
      name: 'entitled grouped pair',
      plugins: { is_entitled: true },
      expected_core_state: 'included_in_pro',
      expected_pro_state: 'can_install_pro',
    },
    {
      name: 'core installed and loaded',
      env: {
        installed_manifest: { name: 'Smart Connections', version: '1.0.0' },
        enabled: true,
        loaded_version: '1.0.0',
        env_plugin_state: 'loaded',
      },
      plugins: { is_entitled: false, core_version: '1.0.0' },
      expected_core_state: 'loaded',
      expected_pro_state: 'core_installed',
    },
    {
      name: 'core update available',
      env: {
        installed_manifest: { name: 'Smart Connections', version: '1.0.0' },
        enabled: true,
        loaded_version: '1.0.0',
        env_plugin_state: 'loaded',
      },
      plugins: { is_entitled: false, core_version: '1.1.0' },
      expected_core_state: 'update_available',
      expected_pro_state: 'core_installed',
    },
    {
      name: 'pro installed and loaded',
      env: {
        installed_manifest: { name: 'Connections Pro', version: '2.0.0' },
        enabled: true,
        loaded_version: '2.0.0',
        env_plugin_state: 'loaded',
      },
      plugins: { is_entitled: true, pro_version: '2.0.0' },
      expected_core_state: 'included_in_pro',
      expected_pro_state: 'loaded',
    },
    {
      name: 'pro installed but disabled',
      env: {
        installed_manifest: { name: 'Connections Pro', version: '2.0.0' },
        enabled: false,
        loaded_version: '2.0.0',
      },
      plugins: { is_entitled: true, pro_version: '2.0.0' },
      expected_core_state: 'included_in_pro',
      expected_pro_state: 'can_enable',
    },
    {
      name: 'pro installed not entitled newer server does not offer update',
      env: {
        installed_manifest: { name: 'Connections Pro', version: '2.0.0' },
        enabled: true,
        loaded_version: '2.0.0',
        env_plugin_state: 'loaded',
      },
      plugins: { is_entitled: false, pro_version: '2.1.0' },
      expected_core_state: 'included_in_pro',
      expected_pro_state: 'loaded',
      expected_should_update: false,
    },
    {
      name: 'pro installed deferred after update',
      env: {
        installed_manifest: { name: 'Connections Pro', version: '2.0.0' },
        enabled: true,
        loaded_version: '1.9.0',
        env_plugin_state: 'deferred',
      },
      plugins: { is_entitled: true, pro_version: '2.0.0' },
      expected_core_state: 'included_in_pro',
      expected_pro_state: 'deferred',
    },
  ];

  for (const test_case of cases) {
    const item = create_plugin_list_item(test_case);
    assert.equal(
      item.get_track_state('core')?.control_state,
      test_case.expected_core_state,
      `${test_case.name} core state`
    );
    assert.equal(
      item.get_track_state('pro')?.control_state,
      test_case.expected_pro_state,
      `${test_case.name} pro state`
    );

    if (Object.hasOwn(test_case, 'expected_should_update')) {
      assert.equal(
        item.should_update,
        test_case.expected_should_update,
        `${test_case.name} should_update`
      );
    }
  }
});

test('PluginListItem uses toggles for install and enable controls', () => {
  const guest_item = create_plugin_list_item({
    plugins: { is_entitled: false },
  });
  const loaded_item = create_plugin_list_item({
    env: {
      installed_manifest: { name: 'Connections Pro', version: '2.0.0' },
      enabled: true,
      loaded_version: '2.0.0',
      env_plugin_state: 'loaded',
    },
    plugins: { is_entitled: true, pro_version: '2.0.0' },
  });

  assert.deepEqual(
    guest_item.get_track_control_specs('core'),
    [
      { type: 'toggle', action: 'install', item_type: 'core', value: false, text: 'Install Core' },
    ]
  );
  assert.deepEqual(
    guest_item.get_track_control_specs('pro'),
    [
      { type: 'status', text: 'Requires Pro' },
      { type: 'toggle', action: 'install', item_type: 'pro', value: false, text: 'Install Pro', disabled: true },
    ]
  );
  assert.deepEqual(
    loaded_item.get_track_control_specs('pro'),
    [
      { type: 'status', text: 'Active' },
      { type: 'button', action: 'open_settings', text: 'Open settings', variant: 'secondary' },
      { type: 'toggle', item_type: 'pro', value: true, text: 'Enabled' },
    ]
  );
});

test('PluginListItem merges update and reload guidance into versioned action buttons', () => {
  const update_item = create_plugin_list_item({
    env: {
      installed_manifest: { name: 'Smart Connections', version: '1.0.0' },
      enabled: true,
      loaded_version: '1.0.0',
      env_plugin_state: 'loaded',
    },
    plugins: { core_version: '1.1.0' },
  });
  const deferred_item = create_plugin_list_item({
    env: {
      installed_manifest: { name: 'Connections Pro', version: '2.0.0' },
      enabled: true,
      loaded_version: '1.9.0',
      env_plugin_state: 'deferred',
    },
    plugins: { is_entitled: true, pro_version: '2.0.0' },
  });

  assert.deepEqual(
    update_item.get_track_control_specs('core'),
    [
      { type: 'status', text: 'Active' },
      { type: 'button', action: 'install', text: 'Update to v1.1.0', variant: 'primary' },
      { type: 'toggle', item_type: 'core', value: true, text: 'Enabled' },
    ]
  );
  assert.deepEqual(
    deferred_item.get_track_control_specs('pro'),
    [
      { type: 'button', action: 'restart_obsidian', text: 'Reload required to activate v2.0.0', variant: 'primary' },
      { type: 'toggle', item_type: 'pro', value: true, text: 'Enabled' },
    ]
  );
});

test('PluginListItem shows current and available versions when they differ', () => {
  const item = create_plugin_list_item({
    env: {
      installed_manifest: { name: 'Smart Connections', version: '1.0.0' },
      enabled: true,
      loaded_version: '1.0.0',
      env_plugin_state: 'loaded',
    },
    plugins: {
      core_version: '1.1.0',
    },
  });

  assert.match(item.get_track_meta_text('core'), /^Current v1\.0\.0 - Available v1\.1\.0 - Updated .+$/);
  assert.match(item.get_track_meta_text('pro'), /^v2\.0\.0 - Updated .+$/);

  const newer_current_item = create_plugin_list_item({
    env: {
      installed_manifest: { name: 'Smart Connections', version: '2.0.0' },
      enabled: true,
      loaded_version: '2.0.0',
      env_plugin_state: 'loaded',
    },
    plugins: {
      core_version: '1.3.3',
    },
  });

  assert.match(newer_current_item.get_track_meta_text('core'), /^Current v2\.0\.0 - Store v1\.3\.3 - Updated .+$/);
});

test('PluginListItem hides last updated metadata after one month', () => {
  const one_day_ms = 24 * 60 * 60 * 1000;
  const item = create_plugin_list_item({
    plugins: {
      core_last_updated: Date.now() - (31 * one_day_ms),
      pro_last_updated: Date.now() - (29 * one_day_ms),
    },
  });

  assert.equal(item.get_track_meta_text('core'), 'v1.0.0');
  assert.match(item.get_track_meta_text('pro'), /^v2\.0\.0 - Updated .+$/);
});

test('PluginListItem exposes icon, release metadata, and listing links', () => {
  const item = create_plugin_list_item({
    env: {
      installed_manifest: { name: 'Smart Connections', version: '1.0.0' },
      enabled: true,
      loaded_version: '1.0.0',
      env_plugin_state: 'loaded',
    },
    plugins: {
      core_version: '1.0.0',
      core_main_url: 'https://core.example/plugin/',
      core_details_url: 'https://core.example/details/',
      core_docs_url: 'https://core.example/docs/',
      core_info_url: 'https://core.example/learn/',
    },
  });

  assert.equal(item.get_track_icon_name('core'), 'smart-connections');
  assert.match(item.get_track_meta_text('core'), /^v1\.0\.0 - Updated .+$/);
  assert.deepEqual(
    item.get_track_link_items('core'),
    [
      { title: 'Release notes', icon: 'file-text', url: 'https://core.example/plugin/releases/1-0/' },
      { title: 'Getting started', icon: 'rocket', url: 'https://core.example/plugin/getting-started/' },
      { title: 'Obsidian plugin listing', icon: 'obsidian', url: 'https://community.obsidian.md/plugins/smart-connections' },
      { title: 'Details', icon: 'info', url: 'https://core.example/details/' },
      { title: 'Documentation', icon: 'book-open', url: 'https://core.example/docs/' },
      { title: 'Learn more', icon: 'help-circle', url: 'https://core.example/learn/' },
    ]
  );
  const pro_links = item.get_track_link_items('pro');
  assert.equal(
    pro_links.some((link) => link.url.includes('community.obsidian.md/plugins/')), false
  );
  assert.equal(
    pro_links.some((link) => link.title === 'Plugin page'), true
  );
});

// Exercise the row through the configured action and its real scope.
test('the installed toggle sends the explicit choice for the clicked track', async () => {
  const calls = [];
  const env = create_env({
    installed_manifest: { id: 'smart-connections', name: 'Smart Connections', version: '1.0.0' },
    enabled: true, env_plugin_state: 'loaded',
  });
  env.config.actions.env_set_smart_plugin_enabled = {
    action(args) {
      assert.equal(this, env);
      calls.push(args);
      return { ...args, changed: true, reload_required: !args.enabled };
    },
  };
  const item = new PluginListItem(env, create_group_plugins());
  assert.equal(await item.handle_track_action('core', 'disable'), true);
  assert.equal(await item.handle_track_action('core', 'enable'), true);
  assert.deepEqual(calls, [false, true].map(enabled => ({
    plugin_id: 'smart-connections', item_type: 'core', enabled,
    event_source: 'browse_smart_plugins.list_item.' + (enabled ? 'enable' : 'disable'),
  })));
});

test('Store reports the registered owner and a saved disable before full loading', () => {
  const item = create_plugin_list_item({ env: {
    installed_manifest: { id: 'smart-connections', name: 'Smart Connections', version: '1.0.0' },
    enabled: true, loaded_version: '1.0.0',
  } });
  const { env, plugin_id } = item;
  env.state = 'init';
  env.smart_env_configs = { smart_connections_plugin: { main: item.running_plugin } };
  const { enabledPlugins } = item.app.plugins;
  assert.equal(item.is_loaded, true);
  assert.equal(item.control_specs.some(spec => spec.action === 'open_settings'), true);

  enabledPlugins.delete(plugin_id);
  assert.equal(plugin_reload_required(env, plugin_id, item.installed_version), true);
  assert.equal(item.control_specs[0].text, 'Reload required to disable');
  assert.equal(item.is_loaded, false);

  enabledPlugins.add(plugin_id);
  assert.equal(plugin_reload_required(env, plugin_id, item.installed_version), false);
  assert.equal(item.is_loaded, true);
  assert.deepEqual(env.plugin_states, {});
});

test('a deferred or replaced instance cannot inherit Store controls from an admitted owner', () => {
  const item = create_plugin_list_item({ env: {
    installed_manifest: { name: 'Smart Connections', version: '1.0.0' },
    enabled: true, loaded_version: '1.0.0', env_plugin_state: 'deferred',
  } });
  const { env, plugin_id } = item;
  env.smart_env_configs = { smart_connections_plugin: { main: item.running_plugin } };
  assert.equal(item.is_loaded, false);
  assert.equal(item.computed_state.row.control_state, 'deferred');

  env.plugin_states[plugin_id] = 'loaded';
  item.app.plugins.plugins[plugin_id] = { ...item.running_plugin };
  assert.equal(item.is_loaded, false);
  item.app.plugins.enabledPlugins.delete(plugin_id);
  assert.equal(item.pending_disable, false);
});

test('a pending disable keeps the reload affordance and shows the saved toggle off', () => {
  const env = create_env({
    installed_manifest: { id: 'smart-connections', name: 'Smart Connections', version: '1.0.0' },
    enabled: false, loaded_version: '1.0.0', env_plugin_state: 'loaded',
  });
  const item = new PluginListItem(env, create_group_plugins());
  assert.equal(item.get_track_state('core')?.control_state, 'deferred');
  assert.deepEqual(item.get_track_control_specs('core'), [
    { type: 'button', action: 'restart_obsidian', text: 'Reload required to disable', variant: 'primary' },
    { type: 'toggle', item_type: 'core', value: false, text: 'Enabled' },
  ]);
});

test('a loaded ID cannot advertise settings for an unloaded or missing runtime', () => {
  const item = create_plugin_list_item({ env: {
    installed_manifest: { name: 'Smart Connections', version: '1.0.0' },
    enabled: true, loaded_version: '1.0.0', env_plugin_state: 'loaded',
  } });
  const runtimes = item.app.plugins.plugins;
  assert.equal(item.get_track_state('core').control_state, 'loaded');
  runtimes[item.plugin_id]._loaded = false;
  assert.equal(item.get_track_state('core').control_state, 'installed');
  delete runtimes[item.plugin_id];
  assert.equal(item.get_track_state('core').control_state, 'installed');
});

test('an in-place source, method or raw tag change requires a fresh selection', async () => {
  const emitted_events = [];
  const env = create_env({ emitted_events });
  const group = create_group_plugins({ is_entitled: true });
  env._smart_plugins_catalog.result.catalog.push(group.pro);
  const item = new PluginListItem(env, group);
  for (const [key, next] of [['repo', 'other/repo'], ['install_method', 'github'], ['version', 'v2.0.0']]) {
    const original = group.pro[key];
    group.pro[key] = next;
    await item.handle_track_action('pro', 'install');
    group.pro[key] = original;
  }
  assert.deepEqual(emitted_events.map(({ event_key }) => event_key), Array(3).fill('smart_plugins:store_refresh'));
});

test('PluginListItem track details action uses clicked row URL', async (t) => {
  const open_calls = [];
  const previous_window = globalThis.window;
  globalThis.window = { open(url, target) { open_calls.push({ url, target }); } };
  t.after(() => {
    if (previous_window === undefined) delete globalThis.window;
    else globalThis.window = previous_window;
  });

  const item = new PluginListItem(
    create_env(),
    create_group_plugins({
      core_details_url: 'https://core.example/plugin',
      pro_details_url: 'https://pro.example/plugin',
    }),
    {}
  );

  await item.handle_track_action('core', 'open_details');
  await item.handle_track_action('pro', 'open_details');

  assert.deepEqual(open_calls, [
    { url: 'https://core.example/plugin?utm_source=plugin-store', target: '_external' },
    { url: 'https://pro.example/plugin?utm_source=plugin-store', target: '_external' },
  ]);
});

test('the Pro row sends only its ID, track and exact tag and owns its callback', async () => {
  const emitted_events = [];
  const env = create_env({
    emitted_events, enabled: true,
    installed_manifest: { id: 'smart-connections', name: 'Smart Connections', version: '1.0.0' },
  });
  const calls = [];
  env.config.actions.env_install_smart_plugin = {
    action(args) {
      assert.equal(this, env);
      calls.push(args);
      return { changed: true, reload_required: true };
    },
  };
  const group = create_group_plugins({ is_entitled: true, pro_version: 'v2.0.0' });
  env._smart_plugins_catalog.result.catalog.push(group.pro);
  const item = new PluginListItem(env, group);
  await item.handle_track_action('pro', 'install', { on_installed: () => calls.push('callback') });
  assert.deepEqual(calls, [
    { plugin_id: 'smart-connections', item_type: 'pro', requested_version: 'v2.0.0', event_source: 'browse_smart_plugins.list_item' },
    'callback',
  ]);
  const completed = emitted_events.find(({ event_key }) => event_key === 'pro_plugins:install_completed');
  assert.equal(completed.event.level, 'attention');
  assert.equal(completed.event.btn_callback, 'app:reload');
  assert.equal(completed.event.message.includes('Reload Obsidian'), true);
  assert.equal(emitted_events.some(({ event_key, event }) => event_key === 'smart_plugins:store_refresh' && event.local_only), true);
});

test('the row reports a missing action once without calling on_installed', async () => {
  const emitted_events = [];
  const env = create_env({ emitted_events });
  const group = create_group_plugins({ is_entitled: true });
  env._smart_plugins_catalog.result.catalog.push(group.pro);
  const item = new PluginListItem(env, group);
  let installed = false;
  await item.handle_track_action('pro', 'install', { on_installed: () => { installed = true; } });
  assert.equal(installed, false);
  assert.deepEqual(emitted_events.map(({ event_key }) => event_key), [
    'pro_plugin_install_clicked', 'pro_plugins:install_started', 'pro_plugins:install_failed',
  ]);
});
