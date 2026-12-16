import { requestUrl } from 'obsidian';
import { is_current_plugin_env, matches_plugin_release, normalize_positive_epoch_ms, plugin_is_running, plugin_recovery_required } from './smart_plugins_state.js';

/**
 * If the user or test code sets window.SMART_SERVER_URL_OVERRIDE,
 * we use that as the base URL. Otherwise, default to production.
 * @returns {string}
 */
export function get_smart_server_url() {
  if (typeof window !== 'undefined' && window.SMART_SERVER_URL_OVERRIDE) {
    return window.SMART_SERVER_URL_OVERRIDE;
  }
  return 'https://connect.smartconnections.app';
}

export const install_file_names = ['manifest.json', 'main.js', 'styles.css'];

/**
 * Perform a Smart Plugins server request with optional Bearer auth.
 *
 * Uses `throw: false` so callers can preserve server messages on 401/403/500
 * instead of receiving opaque requestUrl exceptions.
 *
 * @param {object} [params={}]
 * @param {string} params.path
 * @param {string} [params.token]
 * @param {string} [params.method='POST']
 * @param {Record<string, string>} [params.headers]
 * @param {string} [params.body]
 * @param {string} [params.contentType]
 * @returns {Promise<any>}
 */
async function authenticated_smart_plugins_request(params = {}) {
  const request_path = String(params.path || '').trim();
  if (!request_path) {
    throw new Error('path required');
  }

  const token = String(params.token || '').trim();
  const headers = {
    ...(params.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const url = request_path.startsWith('http')
    ? request_path
    : `${get_smart_server_url()}${request_path}`
  ;

  return await requestUrl({
    url,
    method: params.method || 'POST',
    headers,
    body: params.body,
    contentType: params.contentType,
    throw: false,
  });
}

/**
 * Calls server /plugin_download to get an individual plugin file.
 *
 * @param {string} repo_name
 * @param {string} token
 * @param {object} [params]
 * @param {string} [params.file]
 * @param {string} [params.version]
 * @returns {Promise<any>}
 */
export async function fetch_plugin_file(repo_name, token, params = {}) {
  const file = String(params.file || '').trim();
  if (!file) {
    throw new Error('file required');
  }

  const body = {
    repo: repo_name,
    file,
  };
  const version = String(params.version || '').trim();
  if (version) {
    body.version = version;
  }

  const resp = await authenticated_smart_plugins_request({
    token,
    path: '/plugin_download',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (resp.status !== 200) {
    throw new Error(
      get_response_message(resp) ||
      `plugin_download error ${resp.status}`
    );
  }

  return resp;
}

/**
 * Read a response header value regardless of header container shape.
 *
 * @param {any} response
 * @param {string} header_name
 * @returns {string}
 */
function get_response_header_value(response, header_name) {
  const normalized_header_name = String(header_name || '').trim().toLowerCase();
  if (!normalized_header_name) return '';

  const headers = response?.headers;
  if (!headers) return '';

  if (typeof headers.get === 'function') {
    return String(
      headers.get(header_name) ||
      headers.get(normalized_header_name) ||
      ''
    ).trim();
  }

  if (Array.isArray(headers)) {
    const match = headers.find(([key]) => {
      return String(key || '').trim().toLowerCase() === normalized_header_name;
    });
    return String(match?.[1] || '').trim();
  }

  if (typeof headers === 'object') {
    const key = Object.keys(headers).find((candidate_key) => {
      return String(candidate_key || '').trim().toLowerCase() === normalized_header_name;
    });
    return String((key && headers[key]) || '').trim();
  }

  return '';
}

/**
 * Convert a plugin file response into text.
 *
 * @param {any} response
 * @param {string} file_name
 * @returns {string}
 */
function get_plugin_file_text(response, file_name) {
  if (typeof response?.text === 'string' && response.text.length) {
    return response.text;
  }

  if (response?.arrayBuffer instanceof ArrayBuffer) {
    return new TextDecoder('utf-8').decode(response.arrayBuffer);
  }

  if (file_name === 'manifest.json' && response?.json) {
    return JSON.stringify(response.json, null, 2);
  }

  return '';
}

/**
 * Build a plugin file write record from a server response.
 *
 * @param {string} file_name
 * @param {any} response
 * @param {string} [version] Requested Pro release tag, including its original prefix.
 * @returns {{fileName: string, data: Uint8Array, accessed_at: number}}
 */
export function build_plugin_file_record(file_name, response, version) {
  if (version) {
    const actual_file = get_response_header_value(response, 'x-plugin-file');
    const actual_version = get_response_header_value(response, 'x-plugin-version');
    // Older hosts may omit headers. Always verify the downloaded manifest too.
    if ((actual_file && actual_file !== file_name) || (actual_version && actual_version !== version)) {
      throw new Error('The downloaded release changed. Refresh Smart Plugins and try again.');
    }
    if (typeof response.text !== 'string' && !(response.arrayBuffer instanceof ArrayBuffer)) {
      throw new Error(`Missing downloaded data for ${file_name}.`);
    }
  }
  return {
    fileName: file_name,
    data: new TextEncoder().encode(get_plugin_file_text(response, file_name)),
    accessed_at: normalize_positive_epoch_ms(
      get_response_header_value(response, 'accessed_at')
    ) || Date.now(),
  };
}

// Store surfaces share the host manifest index. A second change must never
// infer an uninstalled plugin from another change's in-progress scan.
export async function with_smart_plugin_change(env, change) {
  const app = env.obsidian_app;
  if (!app?.plugins || !is_current_plugin_env(env, app)) {
    throw new Error('Reopen Smart Plugins in the current vault.');
  }
  const plugins = app.plugins;
  if (plugin_recovery_required(env)) {
    throw new Error('Reload Obsidian to verify installed plugins before making more changes.');
  }
  if (plugins._smart_plugin_change) throw new Error('Another plugin change is in progress.');
  // Capture the selection synchronously. Repaints wait for completion even on failure.
  const known = Object.keys(plugins.manifests);
  let finish;
  plugins._smart_plugin_change = new Promise(resolve => { finish = resolve; });
  try {
    return await change(app, known);
  } catch (error) {
    if (error.rollback_succeeded === false) {
      env.smart_plugins_recovery_required = true;
      error.message = `Recovery incomplete. Restore the files for ${error.plugin_id} before reloading Obsidian. ${error.message}`;
    }
    throw error;
  } finally {
    // Native install, activation and preference saves can damage the index even on failure.
    if (!env.smart_plugins_recovery_required && known.some(id => !plugins.manifests?.[id])) {
      try {
        await refresh_plugin_manifests(env, null, known, app);
      } catch {
        // The scan flags incomplete discovery. Keep the original failure for the caller.
      }
    }
    delete plugins._smart_plugin_change;
    finish();
  }
}

/** Read only the small manifest during a local repaint. Absence and a failed read are distinct. */
async function read_plugin_manifest(adapter, dir) {
  const path = dir + '/manifest.json';
  return await adapter.exists(path) ? JSON.parse(await adapter.read(path)) : null;
}

/** Pending files can legitimately differ from an older running manifest until reload. */
export async function reconcile_pending_installs(env, groups) {
  const { plugins, vault } = env.obsidian_app;
  let changed = false;
  for (const [plugin_id, pending] of Object.entries(env.pending_plugin_installs)) {
    const dir = vault.configDir + '/plugins/' + plugin_id;
    try {
      const disk = await read_plugin_manifest(vault.adapter, dir);
      if (plugins._smart_plugin_change || env.pending_plugin_installs[plugin_id] !== pending) return;
      const indexed = plugins.manifests?.[plugin_id];
      const has_core_track = groups.get(plugin_id)?.has_core_track;
      const removed = !disk && !indexed;
      const replaced = disk?.id === plugin_id && indexed?.id === plugin_id && disk.name === indexed.name
        && disk.version === indexed.version && (!indexed.dir || indexed.dir === dir)
        && !matches_plugin_release(disk, { plugin_id, ...pending, has_core_track });
      if (removed || replaced) {
        delete env.pending_plugin_installs[plugin_id];
        changed = true;
      }
    } catch {
      // An unreadable or half-written manifest is not evidence of removal.
    }
  }
  return changed;
}

/** Validate the local target even when the host still has a matching cached entry. */
export async function verify_plugin_files(app, release, require_script = true) {
  const { adapter, configDir } = app.vault;
  const root = configDir + '/plugins/';
  const dir = release.dir || root + release.plugin_id;
  const folder = dir.slice(root.length);
  if (!dir.startsWith(root) || !folder || folder === '.' || folder === '..' || /[\\/]/.test(folder)) {
    throw new Error('Check the installed plugin folder before continuing.');
  }
  const manifest = await read_plugin_manifest(adapter, dir);
  const script = dir + '/main.js';
  const matches = matches_plugin_release(manifest, release);
  if (matches && !require_script) return;
  if (matches && await adapter.exists(script)) {
    // Avoid reading a large native bundle in full when the adapter supplies its size.
    const stat = await adapter.stat?.(script);
    if (stat?.type !== 'folder' && (stat?.size != null ? stat.size > 0 : (await adapter.read(script))?.trim())) return;
  }
  throw new Error('Plugin files for ' + release.plugin_id + ' changed. Reload Obsidian to verify the installation.');
}

/** Before reinstall, require a complete scan. After a commit, report discovery failures as warnings. */
export async function refresh_plugin_manifests(env, release, known, app = env.obsidian_app) {
  if (!is_current_plugin_env(env, app)) throw new Error('Reopen Smart Plugins in the current vault.');
  const plugins = app.plugins;
  known ??= Object.keys(plugins.manifests || {});
  let scanned = false;
  try {
    scanned = await plugins.loadManifests() !== false;
  } catch (error) {
    console.warn('[smart-plugins] Manifest refresh failed', error);
  }
  const complete = plugins.manifests && known.every(id => plugins.manifests[id]);
  if (!release) {
    if (scanned && complete) return null;
    env.smart_plugins_recovery_required = 'discovery';
    throw new Error('Could not verify installed plugins. Reload Obsidian before reinstalling.');
  }
  if (!complete || !matches_plugin_release(plugins.manifests[release.plugin_id], release)) {
    env.smart_plugins_recovery_required = 'discovery';
  } else if (scanned) return null;
  return 'Changes saved. Reload Obsidian to verify installed plugins.';
}

/** Change the saved preference without unloading the running plugin. */
export async function save_plugin_enabled(app, plugin_id, enabled, previous = app.plugins.enabledPlugins.has(plugin_id)) {
  const plugins = app.plugins;
  if (previous === enabled && plugins.enabledPlugins.has(plugin_id) === enabled) return;
  const set_enabled = value => value
    ? plugins.enabledPlugins.add(plugin_id)
    : plugins.enabledPlugins.delete(plugin_id);
  set_enabled(enabled);
  try {
    if (await plugins.requestSaveConfig() === false || plugins.enabledPlugins.has(plugin_id) !== enabled) {
      throw new Error('Could not save the plugin preference.');
    }
  } catch (error) {
    set_enabled(previous);
    throw error;
  }
}

/** A host may start the runtime and change the preference independently. */
export async function enable_plugin(app, plugin_id, env, release, previous = app.plugins.enabledPlugins.has(plugin_id), known) {
  const plugins = app.plugins;
  if (env && !is_current_plugin_env(env, app)) throw new Error('Reopen Smart Plugins in the current vault.');
  const running = plugin_is_running(app, plugin_id);
  if (!running) {
    try {
      if (await plugins.enablePlugin(plugin_id) === false || (env && !is_current_plugin_env(env, app))) {
        throw new Error(`Obsidian could not enable ${plugin_id}.`);
      }
    } catch (error) {
      // Activation can mutate the set before reporting failure.
      if (previous) {
        plugins.enabledPlugins.add(plugin_id);
        if (env && !plugin_is_running(app, plugin_id)) env.plugin_states[plugin_id] = 'deferred';
      } else plugins.enabledPlugins.delete(plugin_id);
      throw error;
    }
  }
  await save_plugin_enabled(app, plugin_id, true, previous);
  if (running) return;
  // Obsidian clears the index before repopulating it. Never paint the gap.
  if (!env) return await plugins.loadManifests();
  const warning = await refresh_plugin_manifests(env, release, known, app);
  if (!plugin_is_running(app, plugin_id) && env.plugin_states?.[plugin_id] !== 'deferred') {
    env.plugin_states[plugin_id] = 'deferred';
    return warning || 'Reload Obsidian to activate ' + plugin_id + '.';
  }
  return warning;
}

/**
 * Safely read a JSON response body.
 *
 * @param {any} response
 * @returns {Record<string, any>}
 */
function get_response_json(response) {
  return response?.json && typeof response.json === 'object'
    ? response.json
    : {}
  ;
}

/**
 * Safely resolve a short response message.
 *
 * @param {any} response
 * @returns {string}
 */
function get_response_message(response) {
  return String(
    get_response_json(response)?.message ||
    get_response_json(response)?.error ||
    response?.text ||
    ''
  ).trim();
}

export async function fetch_server_plugin_list(token) {
  const resp = await authenticated_smart_plugins_request({
    token,
    path: '/plugin_list',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });

  if (resp.status !== 200) {
    return {
      list: [],
      sub_exp: null,
      status: resp.status,
      message: get_response_message(resp),
    };
  }

  const response_json = get_response_json(resp);
  return {
    ...response_json,
    status: resp.status,
    message: String(response_json?.message || '').trim(),
  };
}
