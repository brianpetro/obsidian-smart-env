import { requestUrl } from 'obsidian';
import { compare_versions } from 'smart-environment/utils/compare_versions.js';
import { get_smart_plugins_session, get_smart_plugins_token } from '../../../utils/sc_oauth.js';
import {
  build_plugin_file_record,
  enable_plugin,
  fetch_plugin_file,
  install_file_names,
  refresh_plugin_manifests,
  save_plugin_enabled,
  verify_plugin_files,
  with_smart_plugin_change,
} from '../../utils/smart_plugins.js';
import {
  assert_existing_plugin_file,
  commit_staged_plugin_updates,
} from '../../utils/smart_plugin_updates.js';
import {
  build_plugin_groups,
  find_matching_plugin_offer,
  get_core_release,
  get_plugin_repo,
  set_core_release_metadata,
} from '../../utils/smart_plugins_catalog.js';
import {
  normalize_release_version,
  plugin_is_running,
  get_plugin_install_state,
  is_current_plugin_env,
  is_plugin_selection_current,
  matches_plugin_release,
  plugin_reload_required,
} from '../../utils/smart_plugins_state.js';

export const action_scope = { type: 'env' };

/**
 * Resolve one selected release against the current Store catalog. The caller
 * selects an identity, never a source, folder, credential or activation policy.
 * @this {import('../../../smart_env.js').SmartEnv}
 * Only an untagged Core offer can opt in to discovery. Closing the Store can
 * cancel discovery until its tag is accepted. A pinned install runs to completion.
 * @param {{plugin_id:string, item_type:'core'|'pro', requested_version:string}
 *   | {plugin_id:string, item_type:'core', resolve_missing_tag:true, signal?:AbortSignal}} params
 */
export async function env_install_smart_plugin(params = {}) {
  const { plugin_id, item_type, signal } = params;
  const discover = Object.hasOwn(params, 'resolve_missing_tag');
  let requested_version = discover ? '' : params.requested_version;
  let version = typeof requested_version === 'string' && normalize_release_version(requested_version);
  const valid_release = discover
    ? item_type === 'core' && params.resolve_missing_tag === true && !Object.hasOwn(params, 'requested_version')
    : version;
  if (typeof plugin_id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/i.test(plugin_id)
    || !['core', 'pro'].includes(item_type) || !valid_release) {
    throw new Error('Select an available plugin release and try again.');
  }

  return await with_smart_plugin_change(this, async (app, known) => {
    const { plugins, vault } = app;
    const { adapter, configDir: config_dir } = vault;
    const { session, result } = this._smart_plugins_catalog || {};
    const group = build_plugin_groups(result?.catalog, plugins.manifests, this.pending_plugin_installs).get(plugin_id);
    const plugin = group?.[item_type];
    const repo = get_plugin_repo(plugin);
    const method = plugin?.install_method;
    const selected = { plugin_id, item_type, repo, install_method: method, version: plugin?.version };
    const is_pro = item_type === 'pro';
    const native = !is_pro && method === 'obsidian';
    const before = get_plugin_install_state(this, plugin_id, group);
    const installed_type = before.pending_type || before.type;
    const installed_version = before.pending_version || before.version;
    const folder = `${config_dir}/plugins/${plugin_id}`;
    const target = { plugin_id, dir: folder, installed_type, installed_version, has_core_track: group?.has_core_track };
    // After uninstall the preference or an unloaded instance can outlive the files.
    const needs_scan = !installed_type && Boolean(before.enabled || plugins.plugins[plugin_id]);
    const assert_current = () => {
      if (!requested_version) signal?.throwIfAborted();
      const current = this._smart_plugins_catalog;
      const offer = find_matching_plugin_offer(current?.result?.catalog, selected, requested_version);
      if (!offer || !repo || session !== get_smart_plugins_session(this) || current.session !== session
        || !is_plugin_selection_current(this, plugin_id, group, before, app)) {
        const error = new Error('Plugin selection changed. Reopen Smart Plugins and select the release again.');
        if (!requested_version) error.code = 'smart_plugins_stale_offer';
        throw error;
      }
      if (is_pro && (!session || current.result.rejected || offer.entitled !== true)) {
        throw new Error('An active Pro entitlement is required for this release.');
      }
      if (!installed_type && plugins.plugins[plugin_id] && (!needs_scan || plugin_is_running(app, plugin_id))) {
        throw new Error(`Obsidian still has ${plugin_id} registered. Check Community plugins for an active copy before reinstalling.`);
      }
      return offer;
    };
    let offer = assert_current();
    if (installed_type && (before.id !== plugin_id || (before.dir && before.dir !== folder))) {
      throw new Error(`Check the installed ID and folder for ${plugin_id} before updating.`);
    }
    if (!is_pro && !native && method !== 'github') throw new Error('Unknown install method.');
    if (installed_type && installed_type !== item_type && !is_pro) {
      throw new Error('This plugin already has Pro installed.');
    }

    let release;
    if (discover || needs_scan) {
      try {
        if (discover) {
          release = await get_core_release(offer, requestUrl);
          const tag = release?.tag_name;
          if (typeof tag !== 'string' || tag.trim() !== tag || !normalize_release_version(tag)) {
            throw new Error('Could not identify a Core release. Refresh Smart Plugins and try again.');
          }
          // A canceled click must not start a registration scan.
          if (needs_scan) assert_current();
        }
        // One scan covers stale registration and any IDs lost during discovery.
        // Never turn Install into Update if the scan rediscovers a copy.
        if (needs_scan || known.some(id => !plugins.manifests?.[id])) {
          await refresh_plugin_manifests(this, null, known, app);
        }
      } finally {
        // A late network failure also belongs to the original modal and account.
        offer = assert_current();
      }
    }
    if (discover) {
      set_core_release_metadata(offer, release);
      requested_version = offer.requested_version;
      version = offer.version;
      const displayed = normalize_release_version(selected.version);
      if (displayed && displayed !== version) {
        const error = new Error('The displayed release changed. Select it again.');
        error.code = 'smart_plugins_stale_offer';
        throw error;
      }
    }

    // Missing from the host index need not mean absent on disk. A settings-only folder is safe.
    const check_target = async () => {
      if (installed_type) {
        return await verify_plugin_files(app, { ...target, item_type: installed_type, version: installed_version });
      }
      for (const name of install_file_names) {
        if (await adapter.exists(folder + '/' + name)) assert_existing_plugin_file(target, name);
      }
    };
    if (!installed_type) await check_target();

    const update = { ...target, item_type, version };
    const outcome = (changed, warning = null) => ({
      plugin_id, item_type, requested_version, installed_version: version, changed,
      enabled: plugins.enabledPlugins.has(plugin_id),
      reload_required: plugin_reload_required(this, plugin_id, version),
      warning,
    });
    if (installed_type === item_type) {
      if (installed_version === version) {
        await check_target();
        assert_current();
        return outcome(false);
      }
      if (!installed_version || compare_versions(version, installed_version) <= 0) {
        throw new Error('Select a newer plugin release.');
      }
    }

    if (!is_pro && !discover) {
      release = await get_core_release(assert_current(), requestUrl);
      if (release?.tag_name !== requested_version) {
        throw new Error('The release changed. Reopen Smart Plugins before installing.');
      }
    }
    const indexed = () => matches_plugin_release(plugins.manifests?.[plugin_id], update);
    let native_error;
    let verify_commit;
    if (native) {
      await check_target();
      assert_current();
      try {
        const installed = await plugins.installPlugin(repo, requested_version, {
          id: plugin_id, name: plugin.item_name || plugin.name || plugin_id,
        });
        if (installed === false) throw new Error(`Obsidian could not install ${plugin_id}.`);
      } catch (error) {
        native_error = error;
      }
    } else {
      if (!is_pro) assert_current();
      const files = is_pro
        ? await download_pro_files(this, repo, requested_version, assert_current)
        : await download_github_assets(release);
      verify_commit = await commit_staged_plugin_updates({
        adapter, config_dir, staged_updates: [{ update, files }], assert_current,
      });
      // A disabled preference can still have a running instance until reload.
      if (installed_type && (before.enabled || before.pending_type || plugin_is_running(app, plugin_id))) {
        mark_plugin_update_deferred(this, update);
        return outcome(true);
      }
    }

    // Discovery can yield to Sync. Confirm the index and the selected files together.
    let warning;
    let invalid;
    try {
      const native_indexed = native && indexed();
      if (native_error && !native_indexed) throw native_error;
      if (!native_indexed || known.some(id => !plugins.manifests?.[id])) {
        warning = await refresh_plugin_manifests(this, update, known, app);
      }
      if (!native && warning) return outcome(true, warning);
      if (native) await verify_plugin_files(app, update);
      else await verify_commit();
      if (!indexed()) throw new Error(`Obsidian could not confirm the installed release for ${plugin_id}.`);
      if (native_error) warning ||= `Installed v${version}. Obsidian reported: ${native_error.message}`;
    } catch (error) {
      if (error !== native_error) this.smart_plugins_recovery_required = 'discovery';
      invalid = error;
    }

    // Updates and unverified installs preserve the original choice, even if the host flipped it.
    if (installed_type || invalid || warning) {
      if (native) {
        try {
          if (!is_current_plugin_env(this, app)) throw new Error('Reopen Smart Plugins in the current vault.');
          await save_plugin_enabled(app, plugin_id, before.enabled, before.enabled);
        } catch (error) {
          const message = 'Could not confirm the saved plugin preference. ' + error.message;
          if (invalid) invalid.message += ' ' + message;
          else warning = `Installed v${version}. ${message}`;
        }
      }
      if (invalid) throw invalid;
      return outcome(true, warning);
    }

    // The verified new install must also survive a failed activation.
    known.push(plugin_id);
    // Discovery can yield to a preference change or to an already starting runtime.
    if (!native && before.enabled && !plugins.enabledPlugins.has(plugin_id)) {
      return outcome(true, 'Installed v' + version + '. The plugin was disabled during installation.');
    }
    if (plugin_is_running(app, plugin_id) && !matches_plugin_release(plugins.plugins[plugin_id].manifest, update)) {
      mark_plugin_update_deferred(this, update);
      return outcome(true, 'Another copy is running. Reload Obsidian to activate v' + version + '.');
    }
    try {
      warning = await enable_plugin(app, plugin_id, this, update, before.enabled, known);
    } catch (error) {
      warning = `Installed v${version}. Activation needs attention: ${error.message}`;
    }
    return outcome(true, warning);
  });
}

/** Keep the existing three GitHub assets and finish acquisition before writing. */
async function download_github_assets(release) {
  const assets = install_file_names.map(name => {
    const matches = release.assets?.filter(asset => asset.name === name);
    return matches?.length === 1 ? matches[0] : null;
  });
  if (assets.some(asset => !asset?.browser_download_url)) {
    throw new Error('Failed to find necessary assets in the latest GitHub release.');
  }
  return await Promise.all(assets.map(async asset => {
    const response = await requestUrl({ url: asset.browser_download_url, method: 'GET' });
    if (response.status !== 200 || typeof response.text !== 'string') {
      throw new Error(`Failed to download ${asset.name}.`);
    }
    return build_plugin_file_record(asset.name, response);
  }));
}

async function download_pro_files(env, repo, version, assert_current) {
  const files = [];
  for (const file of install_file_names) {
    assert_current();
    const response = await fetch_plugin_file(repo, get_smart_plugins_token(env), { file, version });
    files.push(build_plugin_file_record(file, response, version));
  }
  return files;
}

function mark_plugin_update_deferred(env, update) {
  // Pending files do not change which instance owns the running environment.
  env.pending_plugin_installs ??= {};
  env.pending_plugin_installs[update.plugin_id] = {
    item_type: update.item_type,
    version: update.version,
  };
}

