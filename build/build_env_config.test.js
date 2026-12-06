/* eslint-env node */
/* global __dirname */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import test from 'ava';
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
test('banner comment exists', t => {
  const file = read_generated_config();
  t.true(file.startsWith('// AUTO-GENERATED by obsidian-smart-env/build/build_env_config.js'));
});

test('collections are gathered', t => {
  const file = read_generated_config();
  t.regex(file, /collections:[\s\S]*notes/);
});

test('items are imported with PascalCase vars', t => {
  const file = read_generated_config();
  t.regex(file, /import { AwesomeBlock(?:, version as AwesomeBlock_version)? } from/);
  t.regex(file, /items:[\s\S]*AwesomeBlock/);
});
test('should skip .test.js files', t => {
  const file = read_generated_config();
  t.false(file.includes('AwesomeBlock.test.js'));
});

test('items config includes exported, class, and fallback versions', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { items } = cfg.smart_env_config;
  t.is(items.awesome_block.version, '1.0.0');
  t.is(items.beta_block.version, GENERATED_VERSION);
  t.is(items.gamma_item.version, '3.2.1');
});

test('items extras are limited to ITEM_EXPORT_PROPS', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { items } = cfg.smart_env_config;

  const awesome_block = items.awesome_block;
  const extra_keys = Object.keys(awesome_block).filter(k => k !== 'class');

  extra_keys.forEach(k => {
    t.true(
      ITEM_EXPORT_PROPS.includes(k),
      `awesome_block extra key ${k} should be listed in ITEM_EXPORT_PROPS`
    );
  });

  t.false(
    Object.prototype.hasOwnProperty.call(awesome_block, 'debug_meta'),
    'awesome_block.debug_meta should not be exposed because it is not whitelisted'
  );
});

test('root-level component appears in config', t => {
  const file = read_generated_config();
  t.regex(file, /components:[\s\S]*env_settings:/);
});

test('nested component folder is flattened with snake_cased segments', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { components } = cfg.smart_env_config;
  t.truthy(components.smart_sources_settings);
});

test('component file names are converted to snake_case keys', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { components } = cfg.smart_env_config;
  t.truthy(components.connections_list_item_v2_settings);
  t.truthy(components.connections_list_item_v3);
});

test('generated module is importable', async t => {
  /* The dynamic import will execute the generated import stmts.
     Because fixture component/item files exist, it should resolve. */
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  t.truthy(cfg.smart_env_config);
  t.truthy(cfg.smart_env_config.components.env_settings);
  t.truthy(cfg.smart_env_config.items.awesome_block);
});

test('components config exposes render function on render property', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { components } = cfg.smart_env_config;
  t.is(typeof components.env_settings.render, 'function');
  t.is(typeof components.smart_sources_settings.render, 'function');
});

test('components config includes settings_config when exported', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { components } = cfg.smart_env_config;
  t.deepEqual(components.env_settings.settings_config, { theme: 'dark' });
  t.false(
    Object.prototype.hasOwnProperty.call(
      components.smart_sources_settings,
      'settings_config'
    )
  );
});

test('components config includes exported, assigned, and fallback versions', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { components } = cfg.smart_env_config;
  t.is(components.env_settings.version, '1.0.0');
  t.is(components.smart_sources_settings.version, GENERATED_VERSION);
  t.is(components.versioned_render.version, '4.5.6');
});

test('components extras are limited to COMPONENT_EXPORT_PROPS', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { components } = cfg.smart_env_config;
  const env_settings = components.env_settings;

  const extra_keys = Object.keys(env_settings).filter(k => k !== 'render');
  extra_keys.forEach(k => {
    t.true(
      COMPONENT_EXPORT_PROPS.includes(k),
      `env_settings extra key ${k} should be listed in COMPONENT_EXPORT_PROPS`
    );
  });

  // debug_meta is exported from the file but should not appear on config
  t.false(
    Object.prototype.hasOwnProperty.call(env_settings, 'debug_meta'),
    'env_settings.debug_meta should not be exposed because it is not whitelisted'
  );
});

test('actions config stores action export on action property', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { actions } = cfg.smart_env_config;
  t.is(typeof actions.publish.action, 'function');
  t.is(typeof actions.log.action, 'function');
});

test('actions config includes settings_config when exported', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { publish } = cfg.smart_env_config.actions;
  t.deepEqual(publish.settings_config, { foo: 'bar' });
});

test('actions config includes default_settings when exported', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { publish } = cfg.smart_env_config.actions;
  t.deepEqual(publish.default_settings, { baz: 'qux' });
});

test('actions config includes display metadata when exported', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { publish, log } = cfg.smart_env_config.actions;
  t.is(publish.display_name, 'Publish Action');
  t.is(publish.display_description, 'Send a note to publish');
  t.false(Object.prototype.hasOwnProperty.call(log, 'display_name'));
  t.false(Object.prototype.hasOwnProperty.call(log, 'display_description'));
});

test('actions config includes canonical tool metadata when exported', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { launch } = cfg.smart_env_config.actions;

  t.deepEqual(launch.tool, {
    name: 'smart_launch',
  });
  t.deepEqual(launch.action_scope, {
    type: 'env',
  });
  t.deepEqual(launch.input_schema, {
    type: 'object',
    properties: {},
  });
  t.deepEqual(launch.output_schema, {
    type: 'string',
  });
  t.false(Object.prototype.hasOwnProperty.call(launch, 'cli'));
});

test('actions config includes commands when exported', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { launch } = cfg.smart_env_config.actions;
  t.is(typeof launch.commands.launch.register_when, 'function');
});

test('actions config includes scoped hotkeys when exported', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  t.deepEqual(cfg.smart_env_config.actions.launch.scoped_hotkeys, {
    'inbox:review': [{ modifiers: ['Mod'], key: 'ArrowDown' }],
  });
});

test('actions config includes ribbon icons when exported', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { launch } = cfg.smart_env_config.actions;
  t.is(launch.ribbon_icons.launch.icon_name, 'rocket');
  t.is(typeof launch.ribbon_icons.launch.register_when, 'function');
});

test('actions config includes exported, assigned, and fallback versions', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { actions } = cfg.smart_env_config;
  t.is(actions.publish.version, '1.0.0');
  t.is(actions.log.version, GENERATED_VERSION);
  t.is(actions.assigned_action.version, '7.8.9');
});

test('actions extras are limited to ACTION_EXPORT_PROPS', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { actions } = cfg.smart_env_config;

  const publish = actions.publish;
  const extra_keys = Object.keys(publish).filter(k => k !== 'action');

  extra_keys.forEach(k => {
    t.true(
      ACTION_EXPORT_PROPS.includes(k),
      `publish extra key ${k} should be listed in ACTION_EXPORT_PROPS`
    );
  });

  // debug_flag is exported from the action file but should not appear on config
  t.false(
    Object.prototype.hasOwnProperty.call(publish, 'debug_flag'),
    'publish.debug_flag should not be exposed because it is not whitelisted'
  );
});

test('actions nested folders are snake_cased in config', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { actions } = cfg.smart_env_config;
  t.is(typeof actions.smart_sources_sync.action, 'function');
});

test('action filenames are sanitized to snake_case keys', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { actions } = cfg.smart_env_config;
  t.is(typeof actions.rank_connections.action, 'function');
  t.is(typeof actions.connections_list_pre_process.action, 'function');
});

test('modules are collected and exposed on config', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { modules } = cfg.smart_env_config;
  t.truthy(modules.activity_feed);
  t.is(modules.activity_feed.key, 'activity_feed');
  t.is(typeof modules.activity_feed.init, 'function');
  t.truthy(modules.config_guide);
  t.is(modules.config_guide.key, 'config_guide');
  t.is(typeof modules.config_guide.bootstrap, 'function');
  t.truthy(modules.zeta_monitor);
  t.is(typeof modules.zeta_monitor.init, 'function');
});

test('collections keys are sorted lexicographically', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const keys = Object.keys(cfg.smart_env_config.collections);
  t.deepEqual(keys, [...keys].sort());
});

test('items config keys are sorted lexicographically', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const keys = Object.keys(cfg.smart_env_config.items);
  t.deepEqual(keys, [...keys].sort());
});

test('modules config keys are sorted lexicographically', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const keys = Object.keys(cfg.smart_env_config.modules);
  t.deepEqual(keys, [...keys].sort());
});

test('components keys are sorted lexicographically', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const keys = Object.keys(cfg.smart_env_config.components);
  t.deepEqual(keys, [...keys].sort());
});

test('actions config keys are sorted lexicographically', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const keys = Object.keys(cfg.smart_env_config.actions);
  t.deepEqual(keys, [...keys].sort());
});

test('actions include pre_process export when provided', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { pre_process } = cfg.smart_env_config.actions.connections_list_pre_process;
  t.is(typeof pre_process, 'function');
  t.is(pre_process(), 'prep');
});
test('components only expose metadata exports defined by COMPONENT_EXPORT_PROPS', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { components } = cfg.smart_env_config;

  const debug_component = components.debug_dashboard;
  t.truthy(debug_component);

  /* render should always be present */
  t.is(typeof debug_component.render, 'function');

  /* settings_config is in COMPONENT_EXPORT_PROPS and is exported, so it appears */
  t.deepEqual(debug_component.settings_config, { mode: 'debug' });

  /* debug_label is exported from the component file but NOT in COMPONENT_EXPORT_PROPS,
     so it must NOT appear on the config object */
  t.false(
    Object.prototype.hasOwnProperty.call(
      debug_component,
      'debug_label'
    )
  );
});

test('actions only expose metadata exports defined by ACTION_EXPORT_PROPS', async t => {
  const mod_path = path.join(tmp_root, 'smart_env.config.js');
  const cfg = await import(pathToFileURL(mod_path).href);
  const { actions } = cfg.smart_env_config;

  const track_action = actions.track;
  t.truthy(track_action);

  /* action should always be present */
  t.is(typeof track_action.action, 'function');

  /* display_name is in ACTION_EXPORT_PROPS and is exported, so it appears */
  t.is(track_action.display_name, 'Track Action');

  /* internal_flag is exported from the action file but NOT in ACTION_EXPORT_PROPS,
     so it must NOT appear on the config object */
  t.false(
    Object.prototype.hasOwnProperty.call(
      track_action,
      'internal_flag'
    )
  );
});
test.after.always(() => {
  fs.rmSync(tmp_root, { recursive: true, force: true });
});

