import { infer_installed_plugin_type, is_current_plugin_env, normalize_release_version } from './smart_plugins_state.js';

// Plain records only. Each remote read starts with fresh defaults so account
// metadata and release details cannot leak into another Store or vault.
export function default_smart_plugins_list() {
  return [
    {
      item_type: 'core',
      install_method: 'obsidian',
      item_name: 'Smart Connections',
      item_desc: 'See notes related to what you are working on right now.',
      item_repo: 'brianpetro/obsidian-smart-connections',
      plugin_id: 'smart-connections',
      icon_name: 'smart-connections',
      url: 'https://smartconnections.app/smart-connections/',
    },
    {
      item_type: 'pro',
      item_name: 'Connections Pro',
      plugin_id: 'smart-connections',
      icon_name: 'smart-connections',
      item_desc: 'Find the notes that matter with configurable semantic models, filters, scoring, and ranking, then continue the result set in Context or Graph.',
      url: 'https://smartconnections.app/smart-connections/',
    },
    {
      item_type: 'core',
      install_method: 'obsidian',
      item_name: 'Smart Context',
      item_desc: 'Assemble notes into AI-ready context with selectors, links, and templates.',
      item_repo: 'brianpetro/smart-context-obsidian',
      plugin_id: 'smart-context',
      icon_name: 'smart-context-builder',
      url: 'https://smartconnections.app/smart-context/',
    },
    {
      item_type: 'pro',
      item_name: 'Context Pro',
      plugin_id: 'smart-context',
      icon_name: 'smart-context-builder',
      item_desc: 'Choose exactly what AI should know by building reviewable context from notes, sections, Bases, media, and external sources, then copy or export it.',
      url: 'https://smartconnections.app/smart-context/',
    },
    {
      item_type: 'core',
      install_method: 'obsidian',
      item_name: 'Smart Chat',
      item_desc: 'Run chat workflows in Obsidian with Smart Environment context.',
      plugin_id: 'smart-chatgpt',
      icon_name: 'smart-chat',
      item_repo: 'brianpetro/smart-chatgpt-obsidian',
      url: 'https://smartconnections.app/smart-chat/',
    },
    {
      item_type: 'pro',
      item_name: 'Chat Pro',
      plugin_id: 'smart-chat',
      icon_name: 'smart-chat',
      item_desc: 'Keep AI conversations attached to the notes they belong to with universal codeblocks for supported provider threads and Smart Chat API Extension chats.',
      url: 'https://smartconnections.app/smart-chat/',
    },
    {
      item_type: 'core',
      item_name: 'Smart Lookup',
      item_desc: 'Run semantic search as a dedicated Smart Plugin.',
      item_repo: 'brianpetro/smart-lookup-obsidian',
      plugin_id: 'smart-lookup',
      icon_name: 'smart-lookup',
      url: 'https://smartconnections.app/smart-lookup/',
      install_method: 'github',
    },
    {
      item_type: 'core',
      install_method: 'obsidian',
      item_name: 'Smart Templates',
      item_repo: 'brianpetro/obsidian-smart-templates',
      plugin_id: 'smart-templates',
      icon_name: 'layout-template',
      item_desc: 'Create structured templates designed for Smart Plugins workflows.',
      url: 'https://smartconnections.app/smart-templates/',
    },
    {
      item_type: 'pro',
      item_name: 'Connect Pro',
      plugin_id: 'smart-connect-pro',
      icon_name: 'link',
      item_desc: 'Integrate with ChatGPT. Use a GPT that has access to Obsidian CLI.',
      url: 'https://smartconnections.app/connect-pro/',
    },
  ];
}

export function get_plugin_item_type(plugin = {}) {
  return String(plugin?.item_type || '').trim();
}

export function get_plugin_repo(plugin = {}) {
  return String(plugin?.item_repo || plugin?.repo || '').trim();
}

// Core hydration normalizes the display label. Pro already supplies the raw tag.
export function get_plugin_requested_version(plugin) {
  if (get_plugin_item_type(plugin) === 'core') {
    return String(plugin.requested_version ?? plugin.version ?? '').trim();
  }
  const version = String(plugin.version || '').trim();
  return version === 'unknown' ? '' : version;
}

// Return the live offer so a recovered tag is published only to the selected catalog entry.
// Compare the displayed version only when there is no raw tag to identify the release.
export function find_matching_plugin_offer(catalog, selected, requested_version = get_plugin_requested_version(selected)) {
  const plugin_id = String(selected.plugin_id || '').trim();
  const offer = catalog?.find(item => item.plugin_id === plugin_id && item.item_type === selected.item_type);
  if (!offer || get_plugin_repo(offer) !== get_plugin_repo(selected)
    || offer.install_method !== selected.install_method
    || get_plugin_requested_version(offer) !== requested_version) return null;
  if (!requested_version && normalize_release_version(offer.version) !== normalize_release_version(selected.version)) return null;
  return offer;
}

export function build_plugin_groups(catalog = [], installed_manifests = {}, pending_installs = {}) {
  const plugin_groups = new Map();

  catalog.forEach((plugin) => {
    const plugin_id = String(plugin?.plugin_id || '').trim();
    const item_type = get_plugin_item_type(plugin);
    if (!plugin_id || !['core', 'pro'].includes(item_type)) return;

    if (!plugin_groups.has(plugin_id)) {
      plugin_groups.set(plugin_id, {
        core: null,
        pro: null,
        has_core_track: false,
      });
    }
    const plugin_group = plugin_groups.get(plugin_id);
    plugin_group[item_type] = plugin;
    if (item_type === 'core' || String(plugin?.core_repo || '').trim()) {
      plugin_group.has_core_track = true;
    }
  });

  // A missing server offer must not turn installed Pro (e.g. Lookup)
  // into a Core update. Keep its local controls without granting access.
  for (const [plugin_id, group] of plugin_groups) {
    if (!group.core || group.pro) continue;
    const manifest = installed_manifests?.[plugin_id];
    const pending = pending_installs?.[plugin_id];
    const installed_type = pending?.item_type || (manifest && infer_installed_plugin_type({
      plugin_id, manifest_name: manifest.name,
    }));
    if (installed_type === 'pro') {
      group.pro = {
        plugin_id, item_type: 'pro', item_name: group.core.item_name + ' Pro',
        version: pending?.version || manifest?.version, entitled: false,
      };
    }
  }
  return plugin_groups;
}

export function merge_smart_plugins_catalog(server_resp) {
  const smart_plugins_list = default_smart_plugins_list();

  const { list = [] } = server_resp || {};

  for (const server_item of list) {
    if (!server_item?.plugin_id) continue;
    const server_item_type = get_plugin_item_type(server_item) || 'pro';
    const local_item = smart_plugins_list.find((item) => {
      return item.plugin_id === server_item.plugin_id
        && get_plugin_item_type(item) === server_item_type
      ;
    });

    if (!local_item) {
      smart_plugins_list.push({
        ...server_item,
        item_type: server_item_type,
      });
      continue;
    }

    Object.assign(local_item, server_item, {
      item_type: server_item_type,
    });
  }

  return smart_plugins_list;
}

export async function get_core_release(plugin, request_url) {
  const repo = get_plugin_repo(plugin);
  const { json } = await request_url({
    url: `https://api.github.com/repos/${repo}/releases/latest`,
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
    contentType: 'application/json',
  });
  return json;
}

// Display labels can fall back to the release name. Only a tag is a request identity.
// Keep downloaded assets local to the operation that requested them.
export function set_core_release_metadata(item, release) {
  item.requested_version = typeof release?.tag_name === 'string' ? release.tag_name.trim() : '';
  const version = normalize_release_version(item.requested_version || release?.name || item.version);
  if (version) item.version = version;
  const last_updated = Date.parse(release?.published_at || release?.created_at || release?.updated_at || '');
  if (Number.isFinite(last_updated) && last_updated > 0) item.last_updated = last_updated;
}

/**
 * Hydrate the working catalog in place. An omitted filter means all Core
 * offers. An empty filter means none. The host supplies Obsidian requestUrl.
 */
export async function hydrate_core_plugin_versions(smart_plugins_list = [], params = {}) {
  const { plugin_ids, request_url } = params;
  const ids = plugin_ids ? new Set(plugin_ids) : null;
  for (const item of smart_plugins_list) {
    if (params.current && !params.current()) break;
    if (get_plugin_item_type(item) !== 'core') continue;

    if (ids && !ids.has(item.plugin_id)) continue;
    const repo = get_plugin_repo(item);
    if (!repo) continue;

    try {
      const release = await get_core_release(item, request_url);
      set_core_release_metadata(item, release);
    } catch (error) {
      console.warn(`[smart-plugins:list] Failed to hydrate latest core release for ${repo}`, error);
    }
  }
  return smart_plugins_list;
}

/**
 * Full Store reads share work for the same live account. An installed-only
 * check may join that read, but never replaces a complete Store catalog.
 * Explicit credentials and strict checks must always go back to the server.
 */
export function read_smart_plugins_catalog(env, params) {
  const { get_session, plugin_ids } = params;
  const session = get_session(env);
  const app = env.obsidian_app;
  // A silent rotation keeps the same account but supersedes the old credential.
  const token = params.get_token?.(env);
  const current = () => get_session(env) === session && params.get_token?.(env) === token
    && is_current_plugin_env(env, app);
  if (params.require_authenticated || params.require_server_catalog || params.explicit_token) {
    return load_catalog(env, params, current);
  }

  // A Pro-only check must not supersede an in-flight check that also needs Core.
  const reads = plugin_ids ? (env._smart_plugin_checks ??= {}) : env;
  const key = plugin_ids ? JSON.stringify([params.include_core !== false, plugin_ids]) : '_smart_plugins_catalog';
  const previous = reads[key];
  if (previous?.pending && previous.session === session) return previous.pending;

  const full = env._smart_plugins_catalog;
  const pending = full?.session === session && full?.pending;
  const read = { session };
  // Keep the visible offers usable while an explicit refresh is in flight.
  if (!plugin_ids && previous?.session === session) read.result = previous.result;
  reads[key] = read;
  const active = () => reads[key] === read && current();
  // Browse surfaces the outage. A joined checker can still hydrate local Core
  // records without repeating the failed server request.
  const request = pending
    ? pending.catch(() => load_catalog(env, { ...params, fetch_list: () => null }, active))
    : load_catalog(env, params, active);
  read.pending = request.then(result => {
    if (!active()) return null;
    if (!plugin_ids) {
      if (read.restrict_offer) result.catalog = result.catalog.map(read.restrict_offer);
      read.result = result;
    }
    return result;
  }).catch(error => {
    delete read.result;
    throw error;
  }).finally(() => {
    delete read.restrict_offer;
    delete read.pending;
    if (!read.result && reads[key] === read) delete reads[key];
  });
  return read.pending;
}

async function load_catalog(env, params, current) {
  const { fetch_list, request_url, plugin_ids, hydrate = hydrate_core_plugin_versions } = params;
  const shared = env._smart_plugins_catalog;
  const prior_rejection = env._smart_plugins_invalid_session;
  let response;
  try {
    response = await fetch_list();
  } catch (error) {
    if (!current()) return null;
    if (!plugin_ids) throw error;
    // Preserve the read-only checker's local Core fallback on network errors.
    response = { status: 0, message: error.message };
  }
  if (!current()) return null;
  const rejected = response?.status === 401 && params.authenticated;
  const message = String(response?.message || '').trim();
  if (rejected) {
    const session = params.foreign_token ? null : params.get_session(env);
    const warn = !session || env._smart_plugins_invalid_session?.session !== session;
    if (session) {
      // Each rejection invalidates outstanding reads, even when the warning is already visible.
      env._smart_plugins_invalid_session = { session };
      // Withdraw the old offers before notifying listeners or waiting for guest data.
      const active = env._smart_plugins_catalog;
      if (active?.session === session && !active.result?.rejected) delete active.result;
    }
    if (warn) {
      env.events?.emit?.('pro_plugins:oauth_token_rejected', {
        level: 'warning',
        message: plugin_ids && message ? 'Session expired. ' + message : 'Session expired. Please log in again.',
        ...params.auth_event,
      });
    }
    if (params.require_authenticated) {
      const error = new Error('Smart Plugins session expired. Log in again before updating Pro plugins.');
      error.code = 'smart_plugins_unauthorized';
      error.server_message = message;
      throw error;
    }
    // Preserve the account warning and credentials while browsing as a guest.
    try {
      response = await fetch_list('');
    } catch {
      response = null;
    }
    if (!current()) return null;
  }
  if (response?.status !== 200) {
    if (params.require_server_catalog) {
      const error = new Error(message || 'Unable to verify Smart Plugin updates with the server.');
      error.code = 'smart_plugins_catalog_unavailable';
      throw error;
    }
    if (!plugin_ids && !rejected) throw new Error(`plugin_list error ${response?.status}: ${message}`);
    response = null;
  }

  const catalog = merge_smart_plugins_catalog(response);
  // Withdraw superseded releases before waiting on unrelated Core metadata.
  // A strict check can also overtake Browse. It may withdraw, never grant.
  const authenticated = response && params.authenticated && !params.foreign_token && !rejected;
  if (authenticated && Array.isArray(response.list) && shared && shared === env._smart_plugins_catalog
    && shared.session === params.get_session(env)) {
    // Keep paired tracks together on local repaint. Only Browse can publish the new tag.
    const restrict_offer = offer => {
      if (offer.item_type !== 'pro' || !offer.entitled) return offer;
      if (find_matching_plugin_offer(catalog, offer)?.entitled === true) return offer;
      const next = catalog.find(item => item.item_type === 'pro' && item.plugin_id === offer.plugin_id);
      return next?.entitled === true ? { ...offer, version: '' } : { ...offer, entitled: false };
    };
    if (shared.result) shared.result.catalog = shared.result.catalog.map(restrict_offer);
    if (plugin_ids && shared.pending) shared.restrict_offer = restrict_offer;
  }
  if (params.include_core !== false) await hydrate(catalog, { request_url, plugin_ids, current });
  if (!current()) return null;
  // Only a fresh authenticated read can clear a rejection. A concurrent 401
  // also withdraws offers still waiting for the list or Core release metadata.
  if (authenticated) {
    if (env._smart_plugins_invalid_session && env._smart_plugins_invalid_session !== prior_rejection) {
      if (params.require_authenticated) throw new Error('Smart Plugins session expired. Log in again.');
      // A joined checker can still use the public Core releases already fetched.
      return { catalog: catalog.filter(item => item.item_type === 'core'), rejected: true, message: '', sub_exp: null };
    }
    delete env._smart_plugins_invalid_session;
  }
  return { catalog, rejected, message, sub_exp: response?.sub_exp ?? null };
}
