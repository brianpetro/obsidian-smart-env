import { requestUrl } from 'obsidian';
import {
  fetch_server_plugin_list,
  install_file_names,
} from './smart_plugins.js';
import {
  build_plugin_groups,
  read_smart_plugins_catalog,
  get_plugin_repo,
  get_plugin_requested_version,
} from './smart_plugins_catalog.js';
import {
  normalize_release_version,
  matches_plugin_release,
  resolve_installed_type,
  should_offer_plugin_update,
} from './smart_plugins_state.js';
import { get_smart_plugins_session, get_smart_plugins_token } from '../../utils/sc_oauth.js';

const plugin_commit_file_names = ['main.js', 'styles.css', 'manifest.json'];

/**
 * Collect available updates from an installed manifest map and hydrated catalog.
 *
 * @param {object} [params={}]
 * @param {Record<string, object>} [params.installed_manifests={}]
 * @param {Array<object>} [params.catalog=[]]
 * @param {Record<string, object>} [params.pending_plugin_installs={}]
 * @returns {Array<{
 *   plugin_id: string,
 *   item_type: 'core'|'pro',
 *   name: string,
 *   repo: string,
 *   version: string,
 *   requested_version: string,
 *   installed_version: string,
 *   manifest: object,
 *   plugin: object,
 * }>}
 */
export function collect_installed_smart_plugin_updates(params = {}) {
  const installed_manifests = params.installed_manifests || {};
  const pending_plugin_installs = params.pending_plugin_installs || {};
  const catalog = Array.isArray(params.catalog) ? params.catalog : [];
  const plugin_groups = build_plugin_groups(catalog, installed_manifests, pending_plugin_installs);
  const updates = [];

  Object.values(installed_manifests).forEach((manifest) => {
    const plugin_id = String(manifest?.id || '').trim();
    if (!plugin_id) return;

    const plugin_group = plugin_groups.get(plugin_id);
    if (!plugin_group) return;

    const pending_install = pending_plugin_installs?.[plugin_id] || null;
    const installed_type = resolve_installed_type({
      manifest,
      pending_install,
      plugin_group,
    });
    if (!installed_type) return;

    const plugin = plugin_group[installed_type];
    if (!plugin) return;

    const installed_version = normalize_release_version(
      pending_install?.version || manifest?.version
    );
    const requested_version = get_plugin_requested_version(plugin);
    const version = normalize_release_version(plugin?.version);

    if (!should_offer_plugin_update({
      item_type: installed_type,
      installed_type,
      is_entitled: plugin.entitled,
      server_version: version,
      installed_version,
    })) {
      return;
    }

    const repo = get_plugin_repo(plugin);
    if (!repo) return;

    updates.push({
      plugin_id,
      item_type: installed_type,
      installed_type,
      has_core_track: plugin_group.has_core_track === true,
      name: get_plugin_label(plugin, manifest),
      repo,
      version,
      requested_version,
      installed_version,
      manifest,
      plugin,
    });
  });

  return updates.sort((left, right) => {
    return left.name.localeCompare(right.name)
      || left.plugin_id.localeCompare(right.plugin_id)
    ;
  });
}

/**
 * Check installed Smart Plugins for available Core and entitled Pro updates.
 *
 * This function never writes plugin files. Only a complete check for the active
 * account can replace the aggregate or announce it. Scoped checks return their subset.
 *
 * @param {import('../../smart_env.js').SmartEnv} env
 * @param {object} [params={}]
 * @param {boolean} [params.notify=true]
 * @param {boolean} [params.force_notice=false]
 * @param {boolean} [params.include_core=true]
 * @param {boolean} [params.include_pro=true]
 * @param {boolean} [params.persist_state=true]
 * @param {boolean} [params.require_authenticated=false]
 * @param {boolean} [params.require_server_catalog=false]
 * @param {string} [params.event_source='smart_plugin_updates.check']
 * @returns {Promise<Array<object>>}
 */
export async function check_for_smart_plugin_updates(env, params = {}) {
  const app = env?.obsidian_app;
  if (!app?.plugins?.manifests) return [];

  const event_source = params.event_source || 'smart_plugin_updates.check';
  const fetch_list = params.fetch_server_plugin_list_fn || fetch_server_plugin_list;
  const explicit_token = Object.prototype.hasOwnProperty.call(params, 'token');
  const active_token = get_smart_plugins_token(env);
  const token = explicit_token ? String(params.token || '').trim() : active_token;
  const foreign_token = token !== active_token;
  const result = await read_smart_plugins_catalog(env, {
    get_session: get_smart_plugins_session,
    get_token: get_smart_plugins_token,
    authenticated: Boolean(token),
    auth_event: { event_source },
    explicit_token,
    foreign_token,
    fetch_list: (value = token) => fetch_list(value),
    request_url: params.request_url || requestUrl,
    plugin_ids: Object.keys(app.plugins.manifests),
    include_core: params.include_core,
    hydrate: params.hydrate_core_plugin_versions_fn,
    require_authenticated: params.require_authenticated,
    require_server_catalog: params.require_server_catalog,
  });
  if (!result || app !== env.obsidian_app) return [];
  const { catalog } = result;

  const updates = collect_installed_smart_plugin_updates({
    installed_manifests: app.plugins.manifests,
    pending_plugin_installs: env?.pending_plugin_installs,
    catalog,
  });
  if (params.include_core === false || params.include_pro === false) {
    return updates.filter(update => update.item_type === 'pro' ? params.include_pro !== false : params.include_core !== false);
  }
  if (foreign_token) return updates;

  if (params.persist_state !== false) {
    env.smart_plugin_updates = updates;
    if (!updates.length) {
      env._smart_plugin_update_notice_signature = '';
    }
  }

  if (params.notify !== false && updates.length) {
    emit_update_available_notice(env, updates, {
      event_source,
      force_notice: params.force_notice === true,
    });
  }

  return updates;
}

/**
 * Validate and commit staged Smart Plugin files as one rollback-safe batch.
 *
 * Every staged plugin is validated before snapshots or writes begin. Files are
 * written with `manifest.json` last. Revert only identifiable staged content.
 * A divergent file belongs to another writer or requires manual recovery.
 * Existing managed files require installed_type and a matching installed_version.
 * Omitting prior ownership only permits a fresh installation.
 *
 * @param {object} params
 * @param {import('obsidian').DataAdapter} params.adapter
 * @param {string} params.config_dir
 * @param {Array<{update:object, files:Array<object>}>} params.staged_updates
 * @param {function} [params.assert_current] Recheck the selection after async preflight.
 * @returns {Promise<() => Promise<void>>} Repeat verification after asynchronous discovery.
 */
export async function commit_staged_plugin_updates(params = {}) {
  const adapter = params.adapter;
  const config_dir = String(params.config_dir || '').trim();
  if (!adapter || !config_dir || !Array.isArray(params.staged_updates) || !params.staged_updates.length) {
    throw new Error('Missing staged Smart Plugin update data.');
  }

  let staged_updates, snapshots;
  try {
    staged_updates = params.staged_updates.map(validate_staged_plugin_update);
    snapshots = await snapshot_plugin_files(adapter, config_dir, staged_updates);
  } catch (error) {
    error.write_started = false;
    throw error;
  }

  let attempted = 0;
  const verify = async (start = 0) => {
    for (const { file_path, staged_text, plugin_id, file_name } of snapshots.slice(start, attempted)) {
      try {
        if (await adapter.read(file_path) !== staged_text) throw new Error(`Could not verify ${file_path}.`);
      } catch (error) {
        throw Object.assign(error, { plugin_id, file_name });
      }
    }
  };
  try {
    for (const { update, files } of staged_updates) {
      const first = attempted;
      for (const file_name of plugin_commit_file_names) {
        const snapshot = snapshots[attempted];
        const { file_path } = snapshot;
        const file = files.get(file_name);
        try {
          // Verify both payloads before publishing the release to Obsidian.
          if (file_name === 'manifest.json') await verify(first);
          const current = await adapter.exists(file_path) ? await adapter.read(file_path) : null;
          if (current !== snapshot.text) throw new Error(`Plugin file changed before writing ${file_path}.`);
          params.assert_current?.();
          snapshot.staged_text = file.text;
          const options = build_file_write_options(file);
          attempted++;
          if (update.item_type === 'pro' && typeof adapter.writeBinary === 'function') {
            await adapter.writeBinary(file_path, file.data, options);
          } else {
            await adapter.write(file_path, snapshot.staged_text, options);
          }
        } catch (error) {
          error.plugin_id ??= update.plugin_id;
          error.file_name ??= file_name;
          throw error;
        }
      }
    }
    // A later write or sync can invalidate an earlier readback.
    await verify();
    return verify;
  } catch (error) {
    error.write_started = attempted > 0;
    if (!attempted) throw error;
    try {
      await restore_plugin_file_snapshots(adapter, snapshots.slice(0, attempted));
      error.rollback_succeeded = true;
    } catch (rollback_error) {
      error.rollback_succeeded = false;
      error.rollback_error = rollback_error;
    }
    throw error;
  }
}

function validate_staged_plugin_update(staged_update = {}) {
  const update = staged_update.update || {};
  const files = Array.isArray(staged_update.files) ? staged_update.files : [];
  const files_by_name = new Map();
  const decoder = new TextDecoder();
  // Decode every payload before any write. An empty stylesheet is valid, missing data is not.
  for (const file of files) {
    if (!file?.data || typeof file.data.byteLength !== 'number') {
      throw new Error(`Missing downloaded data for ${file?.fileName || 'plugin file'}.`);
    }
    files_by_name.set(file.fileName, { ...file, text: decoder.decode(file.data) });
  }

  for (const file_name of install_file_names) {
    if (!files_by_name.has(file_name)) {
      throw new Error(`Missing ${file_name} for "${update.plugin_id || 'plugin'}".`);
    }
  }

  if (files.length !== install_file_names.length) {
    throw new Error('Unexpected plugin files.');
  }
  if (!files_by_name.get('main.js').text.trim()) {
    throw new Error(`Downloaded main.js is empty for "${update.plugin_id || 'plugin'}".`);
  }

  let manifest;
  try {
    manifest = JSON.parse(files_by_name.get('manifest.json').text);
  } catch (error) {
    throw new Error(`Downloaded manifest.json is invalid for "${update.plugin_id || 'plugin'}".`);
  }

  if (!matches_plugin_release(manifest, update)) {
    throw new Error(`Downloaded manifest id, version or edition does not match ${update.plugin_id} v${update.version}.`);
  }
  return { update, files: files_by_name };
}

function build_file_write_options(file = {}) {
  const accessed_at = Number(file?.accessed_at);
  if (!Number.isFinite(accessed_at) || accessed_at <= 0) return undefined;
  return {
    ctime: accessed_at,
    mtime: accessed_at,
  };
}

/** A stale index cannot authorize replacing an unrecognized installation. */
export function assert_existing_plugin_file(update, file_name, text) {
  const { plugin_id, installed_type, installed_version } = update;
  if (!installed_type) throw new Error(`Found ${plugin_id}/${file_name} without a verified installation. Check the existing plugin folder before installing.`);
  if (file_name !== 'manifest.json') return;
  const expected = { ...update, item_type: installed_type, version: installed_version };
  if (!matches_plugin_release(JSON.parse(text), expected)) {
    throw new Error(`Plugin files for ${plugin_id} changed. Reload Obsidian before installing.`);
  }
}

async function snapshot_plugin_files(adapter, config_dir, staged_updates) {
  const snapshots = [];

  for (const { update } of staged_updates) {
    const { plugin_id, installed_type } = update;
    const base_folder = `${config_dir}/plugins/${plugin_id}`;
    if (!installed_type && !await adapter.exists(base_folder)) await adapter.mkdir(base_folder);
    for (const file_name of plugin_commit_file_names) {
      const file_path = `${base_folder}/${file_name}`;
      const exists = await adapter.exists(file_path);
      const text = exists ? await adapter.read(file_path) : null;
      if (installed_type && file_name !== 'styles.css' && !text?.trim()) {
        throw new Error(`Missing installed file ${file_path}. Reload Obsidian before updating.`);
      }
      if (exists) assert_existing_plugin_file(update, file_name, text);
      snapshots.push({
        plugin_id,
        file_name,
        file_path,
        text,
        stat: exists && typeof adapter.stat === 'function'
          ? await adapter.stat(file_path)
          : null,
      });
    }
  }

  return snapshots;
}

async function restore_plugin_file_snapshots(adapter, snapshots = []) {
  let first_error = null;

  for (const snapshot of snapshots) {
    try {
      // An attempted write may have been refused or superseded by sync.
      const current = await adapter.exists(snapshot.file_path) ? await adapter.read(snapshot.file_path) : null;
      if (current === snapshot.text) continue;
      if (current !== snapshot.staged_text) throw new Error(`Preserved external change to ${snapshot.file_path}.`);
      if (snapshot.text !== null) {
        const write_options = snapshot.stat
          ? {
            ctime: snapshot.stat.ctime,
            mtime: snapshot.stat.mtime,
          }
          : undefined
        ;
        await adapter.write(snapshot.file_path, snapshot.text, write_options);
        if (await adapter.read(snapshot.file_path) !== snapshot.text) {
          throw new Error(`Could not restore ${snapshot.file_path}.`);
        }
        continue;
      }

      await adapter.remove(snapshot.file_path);
      if (await adapter.exists(snapshot.file_path)) throw new Error(`Could not remove ${snapshot.file_path}.`);
    } catch (error) {
      if (!first_error) first_error = error;
    }
  }

  if (first_error) throw first_error;
}

/**
 * Build the aggregate startup notice copy.
 *
 * @param {Array<object>} updates
 * @returns {string}
 */
export function build_update_available_message(updates = []) {
  const names = updates
    .map((update) => String(update?.name || update?.plugin_id || '').trim())
    .filter(Boolean)
  ;
  const update_count = names.length;
  if (update_count === 1) {
    return `${names[0]} has an update available. Running outdated plugin versions may cause compatibility issues.`;
  }

  return `${update_count} Smart Plugins have updates available: ${format_name_list(names)}. Running outdated plugin versions may cause compatibility issues.`;
}

function get_plugin_label(plugin = {}, manifest = {}) {
  return String(
    plugin?.item_name
    || plugin?.name
    || manifest?.name
    || plugin?.plugin_id
    || manifest?.id
    || 'plugin'
  ).trim();
}

function emit_update_available_notice(env, updates, params = {}) {
  const signature = updates
    .map((update) => `${update.plugin_id}:${update.item_type}:${update.installed_version}:${update.version}`)
    .sort()
    .join('|')
  ;
  if (
    params.force_notice !== true
    && signature
    && env?._smart_plugin_update_notice_signature === signature
  ) {
    return;
  }

  env._smart_plugin_update_notice_signature = signature;
  env?.events?.emit?.('smart_plugins:updates_available', {
    level: 'attention',
    message: build_update_available_message(updates),
    plugin_updates: updates.map((update) => ({
      plugin_id: update.plugin_id,
      item_type: update.item_type,
      installed_version: update.installed_version,
      version: update.version,
    })),
    btn_text: 'Open Plugin Store',
    btn_event_key: 'smart_plugins:browse',
    btn_event_payload: {
      event_source: 'smart_plugins_updates_notice',
    },
    event_source: params.event_source || 'smart_plugin_updates.check',
  });
}

function format_name_list(names = []) {
  if (names.length <= 1) return names[0] || 'Pro plugin';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`;
}

