import { compare_versions } from 'smart-environment/utils/compare_versions.js';
import { deep_clone_config } from 'smart-environment/utils/deep_clone_config.js';
import { merge_env_config } from 'smart-environment/utils/merge_env_config.js';
import { normalize_opts } from 'smart-environment/utils/normalize_opts.js';

const MIN_COMPATIBLE_SMART_ENV_VERSION = '3.0.0';

export function is_supported_smart_env_version(version) {
  return compare_versions(version, MIN_COMPATIBLE_SMART_ENV_VERSION) >= 0;
}

/** Old bundles may leave incompatible registrations before the first config read. */
export function is_supported_plugin(record) {
  return Boolean(record?.main) && (!record.opts || is_supported_smart_env_version(record.opts.version));
}

/**
 * Merge compatible plugins in registration order, with the primary plugin first.
 * Ordering the keys locally keeps native ownership independent of merge priority.
 * The host keeps this snapshot after registration closes. Consumers that need an
 * active plugin must check its registration when using the selected implementation.
 * @param {Object} records
 * @param {string} [primary_main_key]
 * @returns {Object}
 */
export function build_plugin_config(records, primary_main_key) {
  const config = {};
  const keys = Object.keys(records);
  const primary = keys.indexOf(primary_main_key);
  if (primary > 0) {
    keys.splice(primary, 1);
    keys.unshift(primary_main_key);
  }
  for (const key of keys) {
    const record = records[key];
    if (!is_supported_plugin(record)) {
      delete records[key];
      continue;
    }
    if (!record.opts) {
      console.warn(`SmartEnv: '${key}' opts missing, skipping`);
      continue;
    }
    merge_env_config(config, normalize_opts(deep_clone_config(record.opts)));
  }
  return config;
}
