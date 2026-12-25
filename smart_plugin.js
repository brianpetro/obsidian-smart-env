import {
  Notice,
  Plugin,
  requestUrl,
  Platform,
} from "obsidian";
import { SmartEnv } from "./smart_env.js";
import { SmartNotices } from 'smart-notices/smart_notices.js';
import {
  register_command_actions as register_configured_command_actions,
} from './src/utils/command_actions.js';
import {
  register_ribbon_actions as register_configured_ribbon_actions,
} from './src/utils/ribbon_actions.js';

/**
 * @template [TEnv=import('smart-types').SmartEnv]
 * @extends {Plugin}
 */
export class SmartPlugin extends Plugin {
  SmartEnv = SmartEnv;
  // Older hosts still read this flag to decide whether to defer loading.
  register_actions_onload = true;
  /** @type {TEnv} Set by `SmartEnv.create_env_getter`. */
  env;

  // A deferred or replaced instance can share the active plugin's manifest ID.
  get is_registered() {
    return Object.values(this.env?.smart_env_configs ?? {}).some(record => record?.main === this);
  }

  initialize_on_layout_ready() {
    if (!this.is_registered) return;
    // New contributions can add controls to a previously registered plugin.
    for (const { main } of Object.values(this.env.smart_env_configs)) {
      // When all supported plugins register onload, remove the check and keep the pass.
      if (!main?.register_actions_onload) continue;
      main.register_command_actions();
      main.register_ribbon_actions();
    }
    this.app.workspace.onLayoutReady(() => {
      if (!this.is_registered) return;
      this.initialize().catch(error => {
        if (this.is_registered) console.error(`Failed to initialize ${this.manifest.id}:`, error);
      });
    });
  }

  // Wait for admission to finish before starting a load from a native control.
  async ensure_loaded() {
    const { workspace } = this.app;
    if (workspace.layoutReady === false) {
      await new Promise(resolve => workspace.onLayoutReady(resolve));
    }
    if (!this.is_registered) return;
    const env = this.env;
    await env.load();
    if (this.is_registered && env === this.env && env.state === 'loaded') return env;
  }

  /**
   * override in subclass to provide commands.
   * use property key to override commands in further subclasses.
   */
  get commands() {
    return {};
  }
  register_commands() {
    Object.values(this.commands).forEach((cmd) => {
      this.addCommand(cmd);
    });
  }

  register_command_actions() {
    register_configured_command_actions(this);
  }

  register_ribbon_actions() {
    register_configured_ribbon_actions(this);
  }


  /**
   * override in subclass to provide ribbon icons.
   * use property key to override ribbon icons in further subclasses.
   */
  get ribbon_icons() {
    return {};
  }
  register_ribbon_icons() {
    const icons = Object.values(this.ribbon_icons);
    for(let i = 0; i < icons.length; i++) {
      const ri = icons[i];
      this.addRibbonIcon(ri.icon_name, ri.description, ri.callback);
    }
  }

  get item_views() {
    return {};
  }
  register_item_views(params = {}) {
    const views = Object.values(this.item_views);
    for(let i = 0; i < views.length; i++) {
      const ViewClass = views[i];
      if (typeof ViewClass.register_item_view === "function") {
        ViewClass.register_item_view(this, params);
      }
    }
  }


  /**
   * user version and first seen handling
   */
  async is_new_user() {
    const data = (await this.loadData()) || {};
    if (!data.installed_at) {
      data.installed_at = Date.now();
      await this.saveData(data);
      return true;
    }
    return false;
  }
  /**
   * Returns the last saved plugin version or an empty string.
   * @returns {Promise<string>}
   */
  async get_last_known_version() {
    const data = (await this.loadData()) || {};
    return data.last_version || '';
  }

  /**
   * Persists the provided plugin version as last shown.
   * @param {string} version
   * @returns {Promise<void>}
   */
  async set_last_known_version(version) {
    const data = (await this.loadData()) || {};
    data.last_version = version;
    await this.saveData(data);
  }

  /**
   * Determines if release notes should be shown for `current_version`.
   * @param {string} current_version
   * @returns {Promise<boolean>}
   */
  async is_new_plugin_version(current_version) {
    return (await this.get_last_known_version()) !== current_version;
  }
  async check_for_updates() {
    if (this.env?.plugin_states?.[this.manifest.id] === 'deferred') return;
    if (this.ReleaseNotesView && await this.is_new_plugin_version(this.manifest.version)) {
      console.log("opening release notes modal");
      try {
        this.ReleaseNotesView.open(this.app.workspace, this.manifest.version);
      } catch (e) {
        console.error('Failed to open ReleaseNotesView', e);
      }
      await this.set_last_known_version(this.manifest.version);
    }
  }

  /**
   * @deprecated use SmartEnv.notices instead
   * @returns {{unload: () => void}}
   */
  get notices() {
    if(this.env?.notices) return this.env.notices;
    if(!this._notices) this._notices = new SmartNotices(this.env, Notice);
    return this._notices;
  }
}