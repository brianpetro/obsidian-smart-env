import { compare_versions } from 'smart-environment/utils/compare_versions.js';

const MIN_COMPATIBLE_SMART_ENV_VERSION = '3.0.0';

const pro_plugin_ids_without_pro_in_name = new Set(['smart-file-nav']);

/**
 * Infer whether an installed manifest is the Core or Pro track.
 *
 * @param {object} [params={}]
 * @param {string} [params.plugin_id]
 * @param {string} [params.manifest_name]
 * @returns {'core'|'pro'}
 */
export function infer_installed_plugin_type(params = {}) {
  const plugin_id = String(params.plugin_id || '').trim();
  if (pro_plugin_ids_without_pro_in_name.has(plugin_id)) {
    return 'pro';
  }

  const manifest_name = String(params.manifest_name || '');
  return manifest_name.includes('Pro')
    ? 'pro'
    : 'core'
  ;
}

// Pending files take precedence. Only paired tracks need manifest inference.
export function resolve_installed_type(params = {}) {
  const pending_item_type = String(params.pending_install?.item_type || '').trim();
  if (['core', 'pro'].includes(pending_item_type)) return pending_item_type;

  if (!params.manifest) return null;
  const plugin_group = params.plugin_group || {};
  const has_core_plugin = Boolean(plugin_group.core);
  const has_pro_plugin = Boolean(plugin_group.pro);
  const has_core_track = plugin_group.has_core_track === true || has_core_plugin;

  if (has_pro_plugin && !has_core_track) return 'pro';
  if (has_core_plugin && !has_pro_plugin) return 'core';
  if (!has_core_plugin && !has_pro_plugin) return null;

  return infer_installed_plugin_type({
    plugin_id: params.manifest?.id,
    manifest_name: params.manifest?.name,
  });
}

/**
 * Normalize an epoch-ms-like value.
 *
 * @param {any} value
 * @returns {number|null}
 */
export function normalize_positive_epoch_ms(value) {
  const numeric_value = Number(value);
  if (!Number.isFinite(numeric_value) || numeric_value <= 0) {
    return null;
  }
  return Math.round(numeric_value);
}

export function normalize_release_version(value) {
  return String(value || '').trim().replace(/^v/i, '');
}

/** Only paired editions have to distinguish Core and Pro by manifest name. */
export function matches_plugin_release(manifest, { plugin_id, version, item_type, has_core_track, dir }) {
  return Boolean(manifest && plugin_id) && manifest.id === plugin_id
    && (!dir || !manifest.dir || manifest.dir === dir)
    && normalize_release_version(manifest.version) === normalize_release_version(version)
    && (!has_core_track || infer_installed_plugin_type({ plugin_id, manifest_name: manifest.name }) === item_type);
}

export function plugin_recovery_required(env) {
  const { manifests, enabledPlugins } = env.obsidian_app.plugins;
  return Boolean(env.smart_plugins_recovery_required || !manifests || (enabledPlugins.size && !Object.keys(manifests).length));
}

/** A host call may resume after another environment has taken ownership. */
export function is_current_plugin_env(env, app) {
  return env.obsidian_app === app && env.state !== 'superceded'
    && (!env.global_ref?.smart_env || env.global_ref.smart_env === env);
}

/** Bind a Store control and its later commit to values, even if the host mutates a manifest in place. */
export function get_plugin_install_state(env, plugin_id, plugin_group) {
  const plugins = env.obsidian_app.plugins;
  const manifest = plugins.manifests?.[plugin_id];
  const pending = env.pending_plugin_installs?.[plugin_id];
  return {
    id: manifest?.id,
    dir: manifest?.dir,
    type: resolve_installed_type({ manifest, plugin_group }),
    version: normalize_release_version(manifest?.version),
    pending_type: pending?.item_type,
    pending_version: normalize_release_version(pending?.version),
    enabled: plugins.enabledPlugins.has(plugin_id),
  };
}

export function is_plugin_selection_current(env, plugin_id, group, selection, app = env.obsidian_app) {
  if (!app?.plugins?.manifests || !is_current_plugin_env(env, app)) return false;
  const now = get_plugin_install_state(env, plugin_id, group);
  return Object.keys(selection).every(key => selection[key] === now[key]);
}

/** An unloaded instance may remain in the host registry after uninstall. */
export function plugin_is_running(app, plugin_id) {
  const instance = app.plugins.plugins?.[plugin_id];
  return Boolean(instance && instance._loaded !== false);
}

// Registration identifies the running owner before publish_loaded() sets plugin states.
export function plugin_is_active(env, plugin_id) {
  const app = env.obsidian_app;
  const state = env.plugin_states?.[plugin_id];
  if (state === 'deferred' || !plugin_is_running(app, plugin_id)) return false;
  const records = env.smart_env_configs;
  if (!records) return state === 'loaded'; // Older hosts without a registration map.
  const instance = app.plugins.plugins[plugin_id];
  return Object.values(records).some(record => record?.main === instance);
}

// A pending disable is the difference between the running owner and the saved choice.
export function plugin_disable_pending(env, plugin_id) {
  const app = env.obsidian_app;
  return !app.plugins.enabledPlugins.has(plugin_id) && (plugin_is_active(env, plugin_id)
    || (Boolean(env.pending_plugin_installs?.[plugin_id]) && plugin_is_running(app, plugin_id)));
}

export function plugin_reload_required(env, plugin_id, installed_version) {
  const app = env.obsidian_app;
  const running = plugin_is_running(app, plugin_id) && app.plugins.plugins[plugin_id].manifest?.version;
  return Boolean(env.smart_plugins_recovery_required || plugin_disable_pending(env, plugin_id)
    || env.pending_plugin_installs?.[plugin_id] || env.plugin_states?.[plugin_id] === 'deferred'
    || (running && installed_version && normalize_release_version(running) !== normalize_release_version(installed_version)));
}

/**
 * Return true when a Pro install/update action should be blocked by entitlement.
 *
 * @param {object} [params={}]
 * @param {string|null} [params.item_type]
 * @param {boolean} [params.is_entitled]
 * @returns {boolean}
 */
export function should_block_pro_install(params = {}) {
  return String(params.item_type || '').trim() === 'pro'
    && params.is_entitled !== true
  ;
}

/**
 * Determine whether a Plugin Store row should show `Update`.
 *
 * Rules:
 * - row type must match installed type
 * - Pro rows must be currently entitled
 * - compare server vs installed version only
 *
 * @param {object} [params={}]
 * @param {string|null} [params.item_type]
 * @param {string|null} [params.installed_type]
 * @param {boolean} [params.is_entitled]
 * @param {string|null} [params.server_version]
 * @param {string|null} [params.installed_version]
 * @returns {boolean}
 */
export function should_offer_plugin_update(params = {}) {
  const item_type = String(params.item_type || '').trim();
  const installed_type = String(params.installed_type || '').trim();

  if (!item_type || item_type !== installed_type) {
    return false;
  }

  if (should_block_pro_install({
    item_type,
    is_entitled: params.is_entitled,
  })) {
    return false;
  }

  const server_version = String(params.server_version || '').trim();
  const installed_version = String(params.installed_version || '').trim();
  if (!server_version || !installed_version) {
    return false;
  }

  return compare_versions(server_version, installed_version) > 0;
}

/**
 * Determine whether an installed row should surface an outdated Smart Environment
 * compatibility signal separate from true update availability.
 *
 * Rules:
 * - row type must match installed type
 * - Pro rows must still be entitled
 * - only applies when enabled, not loaded, and not already deferred
 * - only applies when the currently loaded SmartEnv is outdated (< 3.0.0)
 *
 * @param {object} [params={}]
 * @param {string|null} [params.item_type]
 * @param {string|null} [params.installed_type]
 * @param {boolean} [params.is_entitled]
 * @param {boolean} [params.is_enabled]
 * @param {boolean} [params.is_loaded]
 * @param {boolean} [params.is_deferred]
 * @param {string|null} [params.loaded_env_version]
 * @returns {boolean}
 */
export function should_signal_outdated_env_compatibility(params = {}) {
  const item_type = String(params.item_type || '').trim();
  const installed_type = String(params.installed_type || '').trim();

  if (!item_type || item_type !== installed_type) {
    return false;
  }

  if (should_block_pro_install({
    item_type,
    is_entitled: params.is_entitled,
  })) {
    return false;
  }

  if (params.is_enabled !== true) {
    return false;
  }

  if (params.is_loaded === true || params.is_deferred === true) {
    return false;
  }

  return has_outdated_smart_env_version(params.loaded_env_version);
}



/**
 * Resolve the control state for one plugin track inside a PluginListItem.
 *
 * This is the pure state engine behind `PluginListItem.computed_state`.
 * It intentionally excludes UI control specs so tests can cover the state
 * matrix without importing the UI module.
 *
 * @param {object} [params={}]
 * @param {'core'|'pro'} [params.item_type]
 * @param {boolean} [params.has_core_plugin]
 * @param {boolean} [params.has_pro_plugin]
 * @param {string|null} [params.installed_type]
 * @param {boolean} [params.is_entitled]
 * @param {boolean} [params.should_update]
 * @param {boolean} [params.has_outdated_env_compatibility]
 * @param {boolean} [params.is_deferred]
 * @param {boolean} [params.is_loaded]
 * @param {boolean} [params.is_enabled]
 * @returns {{item_type: 'core'|'pro', is_installed_here: boolean, control_state: string}|null}
 */
function compute_plugin_track_state(params = {}) {
  const item_type = String(params.item_type || '').trim();
  const has_core_plugin = params.has_core_plugin === true;
  const has_pro_plugin = params.has_pro_plugin === true;
  const has_group_ui = has_core_plugin && has_pro_plugin;
  const installed_type = String(params.installed_type || '').trim();

  if (item_type !== 'core' && item_type !== 'pro') {
    return null;
  }

  if ((item_type === 'core' && !has_core_plugin) || (item_type === 'pro' && !has_pro_plugin)) {
    return null;
  }

  let control_state = 'cant_install';

  if (installed_type === item_type) {
    if (params.should_update === true) {
      control_state = 'update_available';
    } else if (params.has_outdated_env_compatibility === true) {
      control_state = 'outdated_env';
    } else if (params.is_deferred === true) {
      control_state = 'deferred';
    } else if (params.is_loaded === true) {
      control_state = 'loaded';
    } else if (params.is_enabled !== true) {
      control_state = 'can_enable';
    } else {
      control_state = 'installed';
    }
  } else if (item_type === 'core') {
    if (has_group_ui && (installed_type === 'pro' || params.is_entitled === true)) {
      control_state = 'included_in_pro';
    } else if (has_group_ui) {
      control_state = 'can_install_core_only';
    } else {
      control_state = 'can_install';
    }
  } else if (item_type === 'pro') {
    if (installed_type === 'core') {
      control_state = 'core_installed';
    } else if (params.is_entitled === true) {
      control_state = 'can_install_pro';
    } else {
      control_state = 'cant_install';
    }
  }

  return {
    item_type,
    is_installed_here: installed_type === item_type,
    control_state,
  };
}

/**
 * Compute the resolved row + per-track states for a plugin store item.
 *
 * @param {object} [params={}]
 * @param {boolean} [params.has_core_plugin]
 * @param {boolean} [params.has_pro_plugin]
 * @param {string|null} [params.display_item_type]
 * @param {string|null} [params.installed_type]
 * @param {boolean} [params.is_entitled]
 * @param {boolean} [params.should_update]
 * @param {boolean} [params.has_outdated_env_compatibility]
 * @param {boolean} [params.is_deferred]
 * @param {boolean} [params.is_loaded]
 * @param {boolean} [params.is_enabled]
 * @returns {{
 *   row: {item_type: 'core'|'pro', is_installed_here: boolean, control_state: string}|null,
 *   track_states: {
 *     core: {item_type: 'core', is_installed_here: boolean, control_state: string}|null,
 *     pro: {item_type: 'pro', is_installed_here: boolean, control_state: string}|null,
 *   },
 * }}
 */
export function compute_plugin_list_item_state(params = {}) {
  const has_core_plugin = params.has_core_plugin === true;
  const has_pro_plugin = params.has_pro_plugin === true;
  const has_group_ui = has_core_plugin && has_pro_plugin;
  const installed_type = String(params.installed_type || '').trim();
  const display_item_type = String(params.display_item_type || '').trim()
    || (has_pro_plugin ? 'pro' : 'core')
  ;

  const track_states = {
    core: compute_plugin_track_state({ ...params, item_type: 'core' }),
    pro: compute_plugin_track_state({ ...params, item_type: 'pro' }),
  };

  let row = null;

  if (has_group_ui) {
    row = ['core', 'pro'].includes(installed_type)
      ? track_states[installed_type]
      : (params.is_entitled === true ? track_states.pro : track_states.core)
    ;
  } else {
    row = track_states[display_item_type] || null;
  }

  return {
    row,
    track_states,
  };
}

export function has_outdated_smart_env_version(version = '') {
  const normalized_version = String(version || '').trim();
  if (!normalized_version) return false; // not applicable if no version is loaded
  return compare_versions(
    normalized_version,
    MIN_COMPATIBLE_SMART_ENV_VERSION,
  ) < 0;
}
