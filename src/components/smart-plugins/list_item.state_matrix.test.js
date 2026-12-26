import test from 'ava';
import * as catalog from '../../utils/smart_plugins_catalog.js';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as state from '../../utils/smart_plugins_state.js';

function load_plugin_list_item(params = {}) {
  const dir_name = path.dirname(fileURLToPath(import.meta.url));
  const file_path = path.join(dir_name, 'list.js');
  const full_source = fs.readFileSync(file_path, 'utf8');
  const class_start = full_source.indexOf('export class PluginListItem');
  if (class_start === -1) {
    throw new Error('PluginListItem class not found in list.js');
  }

  const source = full_source
    .slice(class_start)
    .replace('export class PluginListItem', 'class PluginListItem')
    .concat('\nmodule.exports = { PluginListItem };\n')
  ;

  const open_calls = params.open_calls || [];
  const context = vm.createContext({
    module: { exports: {} },
    exports: {},
    console,
    Date,
    Set,
    Map,
    String,
    Number,
    Boolean,
    Array,
    JSON,
    Math,
    convert_to_time_ago() {
      return 'ago';
    },
    convert_to_time_until() {
      return 'soon';
    },
    emit_store_event() {},
    get_smart_plugins_session() { return null; },
    run_action_entry: params.run_action_entry,
    ...catalog,
    ...state,
    PRO_PLUGINS_URL: 'https://smartconnections.app/pro-plugins/',
    window: {
      open(url, target) {
        open_calls.push({ url, target });
      },
      location: {
        reload() {},
      },
    },
  });

  const script = new vm.Script(source, { filename: file_path });
  script.runInContext(context);
  return {
    PluginListItem: context.module.exports.PluginListItem,
    open_calls,
  };
}

function create_env(params = {}) {
  const plugin_id = params.plugin_id || 'smart-connections';
  const installed_manifest = params.installed_manifest || null;
  const loaded_version = params.loaded_version || '';
  const loaded_env_version = params.loaded_env_version || '3.1.0';
  const enabled = params.enabled === true;
  const env_plugin_state = params.env_plugin_state || '';
  const emitted_events = params.emitted_events || [];
  const load_manifest_calls = params.load_manifest_calls || [];
  const save_config_calls = params.save_config_calls || [];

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
      vault: {
        configDir: '.obsidian',
        adapter: {},
        getName() {
          return 'Plugin Store Test Vault';
        },
      },
      plugins: {
        manifests,
        enabledPlugins: new Set(enabled ? [plugin_id] : []),
        plugins,
        requestSaveConfig() {
          save_config_calls.push(plugin_id);
        },
        async loadManifests() {
          load_manifest_calls.push(plugin_id);
          if (typeof params.load_manifests === 'function') {
            await params.load_manifests();
          }
        },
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
  const { PluginListItem } = load_plugin_list_item();
  const env = create_env(params.env || {});
  const plugins = create_group_plugins(params.plugins || {});
  return new PluginListItem(env, plugins, {
    root_sub_exp: params.root_sub_exp ?? null,
  });
}

test('PluginListItem state matrix', (t) => {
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
    t.is(
      item.get_track_state('core')?.control_state,
      test_case.expected_core_state,
      `${test_case.name} core state`
    );
    t.is(
      item.get_track_state('pro')?.control_state,
      test_case.expected_pro_state,
      `${test_case.name} pro state`
    );

    if (Object.hasOwn(test_case, 'expected_should_update')) {
      t.is(
        item.should_update,
        test_case.expected_should_update,
        `${test_case.name} should_update`
      );
    }
  }
});

test('PluginListItem control copy covers every state with consistent runtime labels', (t) => {
  const entitled_item = create_plugin_list_item({
    plugins: { is_entitled: true },
  });
  const blocked_item = create_plugin_list_item({
    plugins: { is_entitled: false },
  });

  const text_for = (item, state, item_type = 'core') => {
    return item.get_control_specs_for_state(state, item_type)
      .map((control) => control.text)
    ;
  };

  t.deepEqual(text_for(entitled_item, 'loaded'), [
    'Active',
    'Open settings',
    'Enabled',
  ]);
  t.deepEqual(text_for(entitled_item, 'installed'), [
    'Enabled',
    'Enabled',
  ]);
  t.deepEqual(text_for(entitled_item, 'can_enable'), [
    'Installed',
    'Enable',
  ]);
  t.deepEqual(text_for(entitled_item, 'deferred'), [
    'Reload required to activate',
    'Enabled',
  ]);
  t.deepEqual(text_for(entitled_item, 'outdated_env'), [
    'Reload required for Smart Environment',
    'Enabled',
  ]);
  t.deepEqual(text_for(entitled_item, 'update_available'), [
    'Installed',
    'Update to v1.0.0',
    'Enabled',
  ]);
  t.deepEqual(text_for(entitled_item, 'included_in_pro'), [
    'Included in Pro',
  ]);
  t.deepEqual(text_for(entitled_item, 'core_installed', 'pro'), [
    'Core installed',
    'Replace Core with Pro',
  ]);
  t.deepEqual(text_for(entitled_item, 'can_install_core_only'), [
    'Install Core',
  ]);
  t.deepEqual(text_for(entitled_item, 'can_install_pro', 'pro'), [
    'Install Pro',
  ]);
  t.deepEqual(text_for(blocked_item, 'cant_install', 'pro'), [
    'Requires Pro',
    'Install Pro',
  ]);
  t.deepEqual(text_for(entitled_item, 'can_install'), [
    'Install',
  ]);
});

test('PluginListItem uses toggles for install and enable controls', (t) => {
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

  t.deepEqual(
    JSON.parse(JSON.stringify(guest_item.get_track_control_specs('core'))),
    [
      { type: 'toggle', action: 'install', item_type: 'core', value: false, text: 'Install Core' },
    ]
  );
  t.deepEqual(
    JSON.parse(JSON.stringify(guest_item.get_track_control_specs('pro'))),
    [
      { type: 'status', text: 'Requires Pro' },
      { type: 'toggle', action: 'install', item_type: 'pro', value: false, text: 'Install Pro', disabled: true },
    ]
  );
  t.deepEqual(
    JSON.parse(JSON.stringify(loaded_item.get_track_control_specs('pro'))),
    [
      { type: 'status', text: 'Active' },
      { type: 'button', action: 'open_settings', text: 'Open settings', variant: 'secondary' },
      { type: 'toggle', item_type: 'pro', value: true, text: 'Enabled' },
    ]
  );
});

test('PluginListItem merges update and reload guidance into versioned action buttons', (t) => {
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

  t.deepEqual(
    JSON.parse(JSON.stringify(update_item.get_track_control_specs('core'))),
    [
      { type: 'status', text: 'Active' },
      { type: 'button', action: 'install', text: 'Update to v1.1.0', variant: 'primary' },
      { type: 'toggle', item_type: 'core', value: true, text: 'Enabled' },
    ]
  );
  t.deepEqual(
    JSON.parse(JSON.stringify(deferred_item.get_track_control_specs('pro'))),
    [
      { type: 'button', action: 'restart_obsidian', text: 'Reload required to activate v2.0.0', variant: 'primary' },
      { type: 'toggle', item_type: 'pro', value: true, text: 'Enabled' },
    ]
  );
});

test('PluginListItem shows current and available versions when they differ', (t) => {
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

  t.is(
    item.get_track_meta_text('core'),
    'Current v1.0.0 - Available v1.1.0 - Updated ago'
  );
  t.is(item.get_track_meta_text('pro'), 'v2.0.0 - Updated ago');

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

  t.is(
    newer_current_item.get_track_meta_text('core'),
    'Current v2.0.0 - Store v1.3.3 - Updated ago'
  );
});

test('PluginListItem hides last updated metadata after one month', (t) => {
  const one_day_ms = 24 * 60 * 60 * 1000;
  const item = create_plugin_list_item({
    plugins: {
      core_last_updated: Date.now() - (31 * one_day_ms),
      pro_last_updated: Date.now() - (29 * one_day_ms),
    },
  });

  t.is(item.get_track_meta_text('core'), 'v1.0.0');
  t.is(item.get_track_meta_text('pro'), 'v2.0.0 - Updated ago');
});

test('PluginListItem exposes icon, release metadata, and listing links', (t) => {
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

  t.is(item.get_track_icon_name('core'), 'smart-connections');
  t.is(item.get_track_meta_text('core'), 'v1.0.0 - Updated ago');
  t.deepEqual(
    JSON.parse(JSON.stringify(item.get_track_link_items('core'))),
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
  t.false(
    pro_links.some((link) => link.url.includes('community.obsidian.md/plugins/'))
  );
  t.true(
    pro_links.some((link) => link.title === 'Plugin page')
  );
});

// The configured acceptance harness exercises persistence, runtime identity,
// catalog checks and the providers. Keep the VM tests at the row boundary.
test('the installed toggle sends the explicit choice for the clicked track', async (t) => {
  const calls = [];
  const { PluginListItem } = load_plugin_list_item({
    run_action_entry: async (scope, key, args) => {
      t.is(scope, env);
      calls.push([key, args]);
      return { ...args, changed: true, reload_required: !args.enabled };
    },
  });
  const env = create_env({
    installed_manifest: { id: 'smart-connections', name: 'Smart Connections', version: '1.0.0' },
    enabled: true, env_plugin_state: 'loaded',
  });
  const item = new PluginListItem(env, create_group_plugins());
  t.true(await item.handle_track_action('core', 'disable'));
  t.true(await item.handle_track_action('core', 'enable'));
  t.deepEqual(JSON.parse(JSON.stringify(calls)), [false, true].map(enabled => [
    'env_set_smart_plugin_enabled', { plugin_id: 'smart-connections', item_type: 'core', enabled },
  ]));
});

test('Store reports the registered owner and a saved disable before full loading', (t) => {
  const item = create_plugin_list_item({ env: {
    installed_manifest: { id: 'smart-connections', name: 'Smart Connections', version: '1.0.0' },
    enabled: true, loaded_version: '1.0.0',
  } });
  const { env, plugin_id } = item;
  env.state = 'init';
  env.smart_env_configs = { smart_connections_plugin: { main: item.running_plugin } };
  const { enabledPlugins } = item.app.plugins;
  t.true(item.is_loaded);
  t.true(item.control_specs.some(spec => spec.action === 'open_settings'));

  enabledPlugins.delete(plugin_id);
  t.true(state.plugin_reload_required(env, plugin_id, item.installed_version));
  t.is(item.control_specs[0].text, 'Reload required to disable');
  t.false(item.is_loaded);

  enabledPlugins.add(plugin_id);
  t.false(state.plugin_reload_required(env, plugin_id, item.installed_version));
  t.true(item.is_loaded);
  t.deepEqual(env.plugin_states, {});
});

test('a deferred or replaced instance cannot inherit Store controls from an admitted owner', (t) => {
  const item = create_plugin_list_item({ env: {
    installed_manifest: { name: 'Smart Connections', version: '1.0.0' },
    enabled: true, loaded_version: '1.0.0', env_plugin_state: 'deferred',
  } });
  const { env, plugin_id } = item;
  env.smart_env_configs = { smart_connections_plugin: { main: item.running_plugin } };
  t.false(item.is_loaded);
  t.is(item.computed_state.row.control_state, 'deferred');

  env.plugin_states[plugin_id] = 'loaded';
  item.app.plugins.plugins[plugin_id] = { ...item.running_plugin };
  t.false(item.is_loaded);
  item.app.plugins.enabledPlugins.delete(plugin_id);
  t.false(item.pending_disable);
});

test('a pending disable keeps the reload affordance and shows the saved toggle off', (t) => {
  const env = create_env({
    installed_manifest: { id: 'smart-connections', name: 'Smart Connections', version: '1.0.0' },
    enabled: false, loaded_version: '1.0.0', env_plugin_state: 'loaded',
  });
  const { PluginListItem } = load_plugin_list_item();
  const item = new PluginListItem(env, create_group_plugins());
  t.is(item.get_track_state('core')?.control_state, 'deferred');
  t.deepEqual(JSON.parse(JSON.stringify(item.get_track_control_specs('core'))), [
    { type: 'button', action: 'restart_obsidian', text: 'Reload required to disable', variant: 'primary' },
    { type: 'toggle', item_type: 'core', value: false, text: 'Enabled' },
  ]);
});

test('a loaded ID cannot advertise settings for an unloaded or missing runtime', (t) => {
  const item = create_plugin_list_item({ env: {
    installed_manifest: { name: 'Smart Connections', version: '1.0.0' },
    enabled: true, loaded_version: '1.0.0', env_plugin_state: 'loaded',
  } });
  const runtimes = item.app.plugins.plugins;
  t.is(item.get_track_state('core').control_state, 'loaded');
  runtimes[item.plugin_id]._loaded = false;
  t.is(item.get_track_state('core').control_state, 'installed');
  delete runtimes[item.plugin_id];
  t.is(item.get_track_state('core').control_state, 'installed');
});

test('an in-place source, method or raw tag change requires a fresh selection', async (t) => {
  const emitted_events = [];
  const env = create_env({ emitted_events });
  const group = create_group_plugins({ is_entitled: true });
  env._smart_plugins_catalog.result.catalog.push(group.pro);
  const { PluginListItem } = load_plugin_list_item();
  const item = new PluginListItem(env, group);
  for (const [key, next] of [['repo', 'other/repo'], ['install_method', 'github'], ['version', 'v2.0.0']]) {
    const original = group.pro[key];
    group.pro[key] = next;
    await item.handle_track_action('pro', 'install');
    group.pro[key] = original;
  }
  t.deepEqual(emitted_events.map(({ event_key }) => event_key), Array(3).fill('smart_plugins:store_refresh'));
});

test('PluginListItem track details action uses clicked row URL', async (t) => {
  const open_calls = [];
  const { PluginListItem } = load_plugin_list_item({ open_calls });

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

  t.deepEqual(open_calls, [
    { url: 'https://core.example/plugin?utm_source=plugin-store', target: '_external' },
    { url: 'https://pro.example/plugin?utm_source=plugin-store', target: '_external' },
  ]);
});

test('the Pro row sends only its ID, track and exact tag and owns its callback', async (t) => {
  const emitted_events = [];
  const env = create_env({
    emitted_events, enabled: true,
    installed_manifest: { id: 'smart-connections', name: 'Smart Connections', version: '1.0.0' },
  });
  const calls = [];
  const { PluginListItem } = load_plugin_list_item({
    run_action_entry: async (scope, key, args) => {
      t.is(scope, env);
      calls.push([key, args]);
      return { changed: true, reload_required: true };
    },
  });
  const group = create_group_plugins({ is_entitled: true, pro_version: 'v2.0.0' });
  env._smart_plugins_catalog.result.catalog.push(group.pro);
  const item = new PluginListItem(env, group);
  await item.handle_track_action('pro', 'install', { on_installed: () => calls.push('callback') });
  t.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['env_install_smart_plugin', { plugin_id: 'smart-connections', item_type: 'pro', requested_version: 'v2.0.0' }],
    'callback',
  ]);
  const completed = emitted_events.find(({ event_key }) => event_key === 'pro_plugins:install_completed');
  t.is(completed.event.level, 'attention');
  t.is(completed.event.btn_callback, 'app:reload');
  t.true(completed.event.message.includes('Reload Obsidian'));
  t.true(emitted_events.some(({ event_key, event }) => event_key === 'smart_plugins:store_refresh' && event.local_only));
});

test('the row reports a missing action once without calling on_installed', async (t) => {
  const emitted_events = [];
  const env = create_env({ emitted_events });
  const { PluginListItem } = load_plugin_list_item({
    run_action_entry() { throw new Error('Action not found'); },
  });
  const group = create_group_plugins({ is_entitled: true });
  env._smart_plugins_catalog.result.catalog.push(group.pro);
  const item = new PluginListItem(env, group);
  await item.handle_track_action('pro', 'install', { on_installed: () => t.fail('unexpected callback') });
  t.deepEqual(emitted_events.map(({ event_key }) => event_key), [
    'pro_plugins:install_started', 'pro_plugins:install_failed',
  ]);
});
