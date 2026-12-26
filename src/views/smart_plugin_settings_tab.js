import { PluginSettingTab } from 'obsidian';
import styles from './settings.css';
import { render_load_error, render_load_prompt, render_pre_env_load } from '../utils/render_pre_env_load.js';
import { render_plugin_store_setting } from '../utils/render_plugin_store_setting.js';

/**
 * @class SmartPluginSettingsTab
 * @extends PluginSettingTab
 */
export class SmartPluginSettingsTab extends PluginSettingTab {
  constructor(app, plugin, icon='smart-connections') {
    super(app, plugin, icon);
    this.plugin = plugin;
    this.header_container = null;
    this.plugin_container = null;
    this.global_settings_container = null;
    this.plugin?.env?.create_env_getter?.(this);
    if (!this.icon && icon) this.icon = icon;
    this.name = this.name.replace('Smart ', ' ');
  }
  get smart_view() {
    return this.env?.smart_view;
  }

  async display() {
    await this.render();
  }

  async render() {
    this._render_request?.stop?.();
    const request = this._render_request = {};
    const { env } = this;
    const current = () => this._render_request === request && this.env === env;
    this.containerEl.empty();
    if (env?.plugin_states?.[this.plugin?.manifest?.id] === 'deferred') {
      this.containerEl.createDiv({ text: 'Restart Obsidian to load this plugin into the Smart Environment.' });
      const button = this.containerEl.createEl('button', { text: 'Restart Obsidian' });
      button.addEventListener('click', () => {
        window.location.reload();
      });
      return;
    }
    // Connect Pro, Templates and older hosts still require the full-load path.
    const early = this.constructor.settings_after_init && typeof env?.init === 'function';
    if (!early && env?.state !== 'loaded') {
      if (!(await render_pre_env_load(this)) || !current()) return;
      this.containerEl.empty();
    }
    if (env.state === 'load_error') return render_load_error(this.containerEl);
    this.prepare_layout();
    if (this.pro_plugins_container) render_plugin_store_setting(this, this.pro_plugins_container);
    if (early && env.state !== 'loaded') {
      const pending = this.plugin_container.createEl('div', { text: 'Preparing Smart Environment settings...' });
      try {
        await env.init();
      } catch (error) {
        if (!current()) return;
        if (env.state === 'load_error') return render_load_error(this.containerEl);
        console.error('Error preparing Smart Environment settings:', error);
        pending.setText('Smart Environment settings could not be prepared.');
        const retry = pending.createEl('button', { text: 'Retry settings' });
        retry.addEventListener('click', () => this.display());
        // Another control can retry initialization as part of a full load.
        return this.watch_load(pending, () => this.display());
      }
      if (!current()) return;
      if (env.state === 'load_error') return render_load_error(this.containerEl);
      pending.remove();
    }
    await this.render_header(this.header_container);
    if (!current()) return;
    await this.render_plugin_settings(this.plugin_container);
    if (current()) await this.render_global_settings(this.global_settings_container);
  }

  hide() {
    this._render_request?.stop?.();
    this._render_request = null;
    if (this.constructor.settings_after_init) this.plugin_container?.empty?.();
    super.hide?.();
  }

  render_after_load(container, message, render) {
    if (this.env.state === 'loaded') return render();
    const prompt = container.createDiv();
    if (this.env.state === 'init') render_load_prompt(this, prompt, message);
    this.watch_load(prompt, render);
  }

  /** Only visible prompts listen for a load. Never retain a dormant tab in wait_for(). */
  watch_load(prompt, render) {
    const { env, _render_request: request } = this;
    const loading = async () => {
      prompt.empty();
      const ready = await render_pre_env_load(this, prompt);
      if (this._render_request !== request || this.env !== env) return;
      if (!ready) return render_load_error(this.containerEl);
      prompt.remove();
      await render();
    };
    if (env.state === 'init') {
      request.stop = env.events.once('smart_env:loading', () => loading().catch(console.error));
    } else {
      loading().catch(console.error);
    }
  }

  prepare_layout() {
    this.smart_view.apply_style_sheet(styles);
    this.header_container = this.containerEl.createDiv({ cls: 'smart-plugin-settings-header' });
    this.plugin_container = this.containerEl.createDiv({ cls: 'smart-plugin-settings-main' });
    this.global_settings_container = this.containerEl.createDiv({ cls: 'smart-plugin-settings-env' });
    this.pro_plugins_container = this.containerEl.createDiv({ cls: 'smart-plugin-settings-pro-plugins' });
  }

  /**
   * @abstract
   */
  async render_header(container) {
  }

  /**
   * @abstract
   */
  async render_plugin_settings(container) { // eslint-disable-line no-unused-vars
    // To be implemented by subclasses.
  }

  async render_global_settings(container) {
    if (!container) return;
    container.empty?.();
    if (!this.env) return;
    const settings_item_div = container.createDiv({ cls: 'setting-item' });
    const info_div = settings_item_div.createDiv({ cls: 'setting-item-info' });
    info_div.createDiv({ cls: 'setting-item-name', text: 'Smart Environment' });
    info_div.createDiv({
      cls: 'setting-item-description',
      text: 'Manage global settings in the dedicated Smart Environment settings tab.',
    });
    const control_div = settings_item_div.createDiv({ cls: 'setting-item-control' });
    const button = control_div.createEl('button', { text: 'Open settings' });
    button.addEventListener('click', () => {
      this.app.setting.openTabById('smart-environment');
    });
  }

  async render_component(name, scope, params={}) {
    return await this.env.smart_components.render_component(name, scope, params);
  }

}