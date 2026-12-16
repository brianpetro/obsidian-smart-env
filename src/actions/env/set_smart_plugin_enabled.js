import {
  enable_plugin,
  save_plugin_enabled,
  verify_plugin_files,
  with_smart_plugin_change,
} from '../../utils/smart_plugins.js';
import { build_plugin_groups, default_smart_plugins_list } from '../../utils/smart_plugins_catalog.js';
import { get_plugin_install_state, is_plugin_selection_current, plugin_reload_required } from '../../utils/smart_plugins_state.js';

export const action_scope = { type: 'env' };

/**
 * Apply an explicit choice to the installed track. No catalog request or download.
 * @this {import('../../../smart_env.js').SmartEnv}
 * @param {{plugin_id:string, item_type:'core'|'pro', enabled:boolean}} params
 */
export async function env_set_smart_plugin_enabled(params = {}) {
  const { plugin_id, item_type, enabled } = params;
  if (typeof enabled !== 'boolean' || !['core', 'pro'].includes(item_type)) {
    throw new Error('An installed track and a boolean enabled choice are required.');
  }
  return await with_smart_plugin_change(this, async (app, known) => {
    const { plugins, vault } = app;
    const catalog = this._smart_plugins_catalog?.result?.catalog || default_smart_plugins_list();
    const group = build_plugin_groups(catalog, plugins.manifests, this.pending_plugin_installs).get(plugin_id);
    const before = get_plugin_install_state(this, plugin_id, group);
    if (!group?.[item_type] || before.id !== plugin_id || (before.pending_type || before.type) !== item_type) {
      throw new Error('Installed plugin changed. Reopen Smart Plugins.');
    }
    const version = before.pending_version || before.version;
    const changed = before.enabled !== enabled;
    let warning;
    if (changed) {
      const folder = vault.configDir + '/plugins/' + plugin_id;
      const dir = before.dir || folder;
      const release = { plugin_id, item_type, version, dir, has_core_track: group.has_core_track };
      // Pending files belong to the managed folder. Disable needs their identity, not a working script.
      if (enabled || before.pending_type) {
        if (before.pending_type && dir !== folder) throw new Error('Pending plugin folder changed. Reopen Smart Plugins.');
        await verify_plugin_files(app, release, enabled);
        if (!is_plugin_selection_current(this, plugin_id, group, before, app)) {
          throw new Error('Installed plugin changed. Reopen Smart Plugins.');
        }
      }
      // Undo keeps pending files on disk and the current runtime intact until reload.
      if (!enabled || before.pending_type || this.plugin_states?.[plugin_id] === 'deferred') {
        await save_plugin_enabled(app, plugin_id, enabled);
      } else {
        warning = await enable_plugin(app, plugin_id, this, release, before.enabled, known);
      }
    }
    const reload_required = plugin_reload_required(this, plugin_id, version);
    return { plugin_id, item_type, enabled: plugins.enabledPlugins.has(plugin_id), changed, reload_required, ...(warning && { warning }) };
  });
}
