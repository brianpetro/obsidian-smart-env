/* eslint-env node */
/* global __dirname */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTION_EXPORT_PROPS,
  COMPONENT_EXPORT_PROPS,
  ITEM_EXPORT_PROPS
} from 'smart-environment/loaders/index.js';
import { build_smart_env_config } from './build_env_config.js';

/** -------------------------------------------------------------------
 * helpers - snake_case, two-space indent, no extra deps
 * ------------------------------------------------------------------*/
const tmp_root = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-env-test-'));
const GENERATED_VERSION = '9.9.9';

function write_file(rel, contents = '') {
  const abs = path.join(tmp_root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, contents);
}

function read_generated_config() {
  const p = path.join(tmp_root, 'smart_env.config.js');
  return fs.readFileSync(p, 'utf-8');
}

/** -------------------------------------------------------------------
 * Setup fixture project
 * ------------------------------------------------------------------*/
test.before(() => {
  /* collections */
  write_file('src/collections/notes.js', 'export default class Notes {}');
  write_file('src/collections/alpha.js', 'export default class Alpha {}');
  write_file('src/collections/ZetaConnections.js', 'export default class ZetaConnections {}');

  /* items */
  write_file(
    'src/items/awesome_block.js',
    `export function AwesomeBlock(){}
export const version = '1.0.0';
export const debug_meta = { source: 'awesome_block' };`
  );
  write_file('src/items/awesome_block.test.js', 'export function AwesomeBlock(){}');
  write_file('src/items/betaBlock.js', 'export function BetaBlock(){}');
  write_file(
    'src/items/gamma_item.js',
    `export class GammaItem {
  static version = '3.2.1';
}`
  );

  /* components - root level */
  write_file(
    'src/components/env_settings.js',
    `export function render(){}
export const settings_config = { theme: 'dark' };
export const debug_meta = { source: 'env_settings' };
export const version = '1.0.0';`
  );

  /* components - one level */
  write_file('src/components/smart-sources/settings.js', 'export function render(){}');
  write_file(
    'src/components/ConnectionsListItem/V2Settings.js',
    'export function render(){}'
  );
  write_file(
    'src/components/connections-list-item/v3.js',
    'export function render(){}'
  );
  write_file(
    'src/components/versioned_render.js',
    `export function render(){}
render.version = '4.5.6';`
  );

  /* components - extra metadata (to prove COMPONENT_EXPORT_PROPS drives exposure) */
  write_file(
    'src/components/debug/dashboard.js',
    `export function render(){}
export const settings_config = { mode: 'debug' };
export const debug_label = 'Debug Dashboard';`
  );

  /* actions */
  write_file(
    'src/actions/publish.js',
    `export function publish(){ return 'action'; }
export const default_settings = { baz: 'qux' };
export const display_name = 'Publish Action';
export const display_description = 'Send a note to publish';
export const settings_config = { foo: 'bar' };
export const debug_flag = true;
export const version = '1.0.0';
`
  );
  write_file('src/actions/log.js', 'export function log(){}');
  write_file('src/actions/smart-sources/sync.js', 'export function sync(){}');
  write_file('src/actions/RankConnections.js', 'export function RankConnections(){}');
  write_file(
    'src/actions/connections-list/PreProcess.js',
    `export function PreProcess(){}
export const pre_process = () => 'prep';`
  );
  write_file(
    'src/actions/assigned_action.js',
    `export function assigned_action(){}
assigned_action.version = '7.8.9';`
  );
  write_file(
    'src/actions/launch.js',
    `export function launch(){}
export const tool = {
  name: 'smart_launch',
};
export const action_scope = {
  type: 'env',
};
export const input_schema = {
  type: 'object',
  properties: {},
};
export const output_schema = {
  type: 'string',
};
export const commands = {
  launch: {
    register_when() {
      return true;
    },
  },
};
export const scoped_hotkeys = {
  'inbox:review': [{ modifiers: ['Mod'], key: 'ArrowDown' }],
};
export const ribbon_icons = {
  launch: {
    icon_name: 'rocket',
    register_when() {
      return true;
    },
  },
};`
  );

  /* actions - extra metadata (to prove ACTION_EXPORT_PROPS drives exposure) */
  write_file(
    'src/actions/track.js',
    `export function track(){}
export const display_name = 'Track Action';
export const internal_flag = true;`
  );

  /* modules */
  write_file(
    'src/modules/activity_feed.js',
    `export default {
  key: 'activity_feed',
  init(){ return 'activity'; }
};`
  );
  write_file(
    'src/modules/ConfigGuide.js',
    `export default {
  key: 'config_guide',
  bootstrap(){ return 'config'; }
};`
  );
  write_file(
    'src/modules/zeta-monitor.js',
    `export default {
  key: 'zeta_monitor',
  init(){ return 'monitor'; }
};`
  );

});

/** -------------------------------------------------------------------
 * build config once for all tests
 * ------------------------------------------------------------------*/
test.before(async () => {
  build_smart_env_config(tmp_root, [path.join(tmp_root, 'src')], GENERATED_VERSION);
});

/** -------------------------------------------------------------------
 * Tests
 * ------------------------------------------------------------------*/
test('should skip .test.js files', () => {
  const file = read_generated_config();
  assert.equal(file.includes('awesome_block.test.js'), false);
});

test('generated config exposes collection and item classes', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const { smart_env_config } = await import(pathToFileURL(mod_path).href);
  assert.equal(smart_env_config.collections.notes.name, 'Notes');
  assert.equal(smart_env_config.items.awesome_block.class.name, 'AwesomeBlock');
});

test('items config includes exported, class, and fallback versions', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { items } = cfg.smart_env_config;
  assert.equal(items.awesome_block.version, '1.0.0');
  assert.equal(items.beta_block.version, GENERATED_VERSION);
  assert.equal(items.gamma_item.version, '3.2.1');
});

test('items extras are limited to ITEM_EXPORT_PROPS', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { items } = cfg.smart_env_config;

  const awesome_block = items.awesome_block;
  const extra_keys = Object.keys(awesome_block).filter(k => k !== 'class');

  extra_keys.forEach(k => {
    assert.equal(
      ITEM_EXPORT_PROPS.includes(k), true,
      `awesome_block extra key ${k} should be listed in ITEM_EXPORT_PROPS`
    );
  });

  assert.equal(
    Object.prototype.hasOwnProperty.call(awesome_block, 'debug_meta'), false,
    'awesome_block.debug_meta should not be exposed because it is not whitelisted'
  );
});

test('component file names are converted to snake_case keys', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { components } = cfg.smart_env_config;
  assert.ok(components.connections_list_item_v2_settings);
  assert.ok(components.connections_list_item_v3);
});

test('components config exposes render function on render property', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { components } = cfg.smart_env_config;
  assert.equal(typeof components.env_settings.render, 'function');
  assert.equal(typeof components.smart_sources_settings.render, 'function');
});

test('components config includes settings_config when exported', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { components } = cfg.smart_env_config;
  assert.deepEqual(components.env_settings.settings_config, { theme: 'dark' });
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      components.smart_sources_settings,
      'settings_config'
    ), false
  );
});

test('components config includes exported, assigned, and fallback versions', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { components } = cfg.smart_env_config;
  assert.equal(components.env_settings.version, '1.0.0');
  assert.equal(components.smart_sources_settings.version, GENERATED_VERSION);
  assert.equal(components.versioned_render.version, '4.5.6');
});

test('components extras are limited to COMPONENT_EXPORT_PROPS', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { components } = cfg.smart_env_config;
  const env_settings = components.env_settings;

  const extra_keys = Object.keys(env_settings).filter(k => k !== 'render');
  extra_keys.forEach(k => {
    assert.equal(
      COMPONENT_EXPORT_PROPS.includes(k), true,
      `env_settings extra key ${k} should be listed in COMPONENT_EXPORT_PROPS`
    );
  });

  // debug_meta is exported from the file but should not appear on config
  assert.equal(
    Object.prototype.hasOwnProperty.call(env_settings, 'debug_meta'), false,
    'env_settings.debug_meta should not be exposed because it is not whitelisted'
  );
});

test('actions config stores action export on action property', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { actions } = cfg.smart_env_config;
  assert.equal(typeof actions.publish.action, 'function');
  assert.equal(typeof actions.log.action, 'function');
});

test('actions config includes settings_config when exported', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { publish } = cfg.smart_env_config.actions;
  assert.deepEqual(publish.settings_config, { foo: 'bar' });
});

test('actions config includes default_settings when exported', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { publish } = cfg.smart_env_config.actions;
  assert.deepEqual(publish.default_settings, { baz: 'qux' });
});

test('actions config includes display metadata when exported', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { publish, log } = cfg.smart_env_config.actions;
  assert.equal(publish.display_name, 'Publish Action');
  assert.equal(publish.display_description, 'Send a note to publish');
  assert.equal(Object.prototype.hasOwnProperty.call(log, 'display_name'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(log, 'display_description'), false);
});

test('actions config includes canonical tool metadata when exported', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { launch } = cfg.smart_env_config.actions;

  assert.deepEqual(launch.tool, {
    name: 'smart_launch',
  });
  assert.deepEqual(launch.action_scope, {
    type: 'env',
  });
  assert.deepEqual(launch.input_schema, {
    type: 'object',
    properties: {},
  });
  assert.deepEqual(launch.output_schema, {
    type: 'string',
  });
  assert.equal(Object.prototype.hasOwnProperty.call(launch, 'cli'), false);
});

test('actions config includes commands when exported', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { launch } = cfg.smart_env_config.actions;
  assert.equal(typeof launch.commands.launch.register_when, 'function');
});

test('actions config includes scoped hotkeys when exported', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  assert.deepEqual(cfg.smart_env_config.actions.launch.scoped_hotkeys, {
    'inbox:review': [{ modifiers: ['Mod'], key: 'ArrowDown' }],
  });
});

test('actions config includes ribbon icons when exported', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { launch } = cfg.smart_env_config.actions;
  assert.equal(launch.ribbon_icons.launch.icon_name, 'rocket');
  assert.equal(typeof launch.ribbon_icons.launch.register_when, 'function');
});

test('actions config includes exported, assigned, and fallback versions', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { actions } = cfg.smart_env_config;
  assert.equal(actions.publish.version, '1.0.0');
  assert.equal(actions.log.version, GENERATED_VERSION);
  assert.equal(actions.assigned_action.version, '7.8.9');
});

test('actions extras are limited to ACTION_EXPORT_PROPS', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { actions } = cfg.smart_env_config;

  const publish = actions.publish;
  const extra_keys = Object.keys(publish).filter(k => k !== 'action');

  extra_keys.forEach(k => {
    assert.equal(
      ACTION_EXPORT_PROPS.includes(k), true,
      `publish extra key ${k} should be listed in ACTION_EXPORT_PROPS`
    );
  });

  // debug_flag is exported from the action file but should not appear on config
  assert.equal(
    Object.prototype.hasOwnProperty.call(publish, 'debug_flag'), false,
    'publish.debug_flag should not be exposed because it is not whitelisted'
  );
});

test('actions nested folders are snake_cased in config', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { actions } = cfg.smart_env_config;
  assert.equal(typeof actions.smart_sources_sync.action, 'function');
});

test('action filenames are sanitized to snake_case keys', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { actions } = cfg.smart_env_config;
  assert.equal(typeof actions.rank_connections.action, 'function');
  assert.equal(typeof actions.connections_list_pre_process.action, 'function');
});

test('modules are collected and exposed on config', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { modules } = cfg.smart_env_config;
  assert.ok(modules.activity_feed);
  assert.equal(modules.activity_feed.key, 'activity_feed');
  assert.equal(typeof modules.activity_feed.init, 'function');
  assert.ok(modules.config_guide);
  assert.equal(modules.config_guide.key, 'config_guide');
  assert.equal(typeof modules.config_guide.bootstrap, 'function');
  assert.ok(modules.zeta_monitor);
  assert.equal(typeof modules.zeta_monitor.init, 'function');
});

test('generated config keys are sorted lexicographically', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const { smart_env_config } = await import(pathToFileURL(mod_path).href);
  for (const group of ['collections', 'items', 'modules', 'components', 'actions']) {
    const keys = Object.keys(smart_env_config[group]);
    assert.deepEqual(keys, [...keys].sort(), group);
  }
});

test('actions include pre_process export when provided', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { pre_process } = cfg.smart_env_config.actions.connections_list_pre_process;
  assert.equal(typeof pre_process, 'function');
  assert.equal(pre_process(), 'prep');
});
test('components only expose metadata exports defined by COMPONENT_EXPORT_PROPS', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { components } = cfg.smart_env_config;

  const debug_component = components.debug_dashboard;
  assert.ok(debug_component);

  /* render should always be present */
  assert.equal(typeof debug_component.render, 'function');

  /* settings_config is in COMPONENT_EXPORT_PROPS and is exported, so it appears */
  assert.deepEqual(debug_component.settings_config, { mode: 'debug' });

  /* debug_label is exported from the component file but NOT in COMPONENT_EXPORT_PROPS,
     so it must NOT appear on the config object */
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      debug_component,
      'debug_label'
    ), false
  );
});

test('actions only expose metadata exports defined by ACTION_EXPORT_PROPS', async () => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { actions } = cfg.smart_env_config;

  const track_action = actions.track;
  assert.ok(track_action);

  /* action should always be present */
  assert.equal(typeof track_action.action, 'function');

  /* display_name is in ACTION_EXPORT_PROPS and is exported, so it appears */
  assert.equal(track_action.display_name, 'Track Action');

  /* internal_flag is exported from the action file but NOT in ACTION_EXPORT_PROPS,
     so it must NOT appear on the config object */
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      track_action,
      'internal_flag'
    ), false
  );
});
test.after(() => {
  fs.rmSync(tmp_root, { recursive: true, force: true });
});

