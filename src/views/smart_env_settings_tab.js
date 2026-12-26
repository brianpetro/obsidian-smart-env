import { SmartPluginSettingsTab } from './smart_plugin_settings_tab.js';

export class SmartEnvSettingTab extends SmartPluginSettingsTab {
  static settings_after_init = true;

  constructor(app, plugin, icon='smart-connections') {
    super(app, plugin, icon);
    this.name = '  Smart Environment';
    this.id = 'smart-environment';
  }

  async render_header(container) {
    if (Object.values(this.env.plugin_states).some(state => state === 'deferred')) {
      container.createDiv({ text: 'Smart Plugins are waiting to be loaded. Restart Obsidian to finish loading the Smart Environment.' });
      const button = container.createEl('button', { text: 'Restart Obsidian' });
      button.addEventListener('click', () => window.location.reload());
    }
    container.createEl('p', { text: 'Manage all global Smart Environment settings from one tab. These settings apply to all Smart Plugins.' });
  }

  async render_plugin_settings(container) {
    const request = this._render_request;
    const panel = await this.render_component('settings_smart_env', this.env, {
      render_after_load: (...args) => {
        if (request === this._render_request) return this.render_after_load(...args);
      },
    });
    if (request === this._render_request && panel) container.appendChild(panel);
  }

  // This is already the global settings tab.
  async render_global_settings() {}
}
