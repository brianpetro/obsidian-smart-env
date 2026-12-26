import { Platform } from 'obsidian';
import { render_plugin_store_setting } from './render_plugin_store_setting.js';

export function load_settings_data(env) {
  if (Platform.isMobile && typeof env.start_mobile_env_load === 'function') {
    return env.start_mobile_env_load({ source: 'settings_tab' });
  }
  return env.load(true);
}

export function render_load_prompt(scope, container, message) {
  container.createEl('p', { text: message });
  const button = container.createEl('button', { text: 'Load Smart Environment' });
  button.addEventListener('click', async () => {
    button.disabled = true;
    button.textContent = 'Loading Smart Environment…';
    try {
      // A dormant Core can have been replaced since this button was rendered.
      await load_settings_data(scope.env);
    } catch (error) {
      button.textContent = 'Smart Environment failed to load.';
      console.error('Error loading SmartEnv:', error);
    }
  });
}

export function render_load_error(container) {
  container.empty();
  container.createEl('p', { text: 'Smart Environment failed to load. Restart Obsidian to try again.' });
}

/** Keep full-load tabs passive. Initialized tabs only join this wait once loading starts. */
export async function render_pre_env_load(scope, section) {
  const container = section || scope.containerEl;
  const env = scope.env;
  if (env?.state === 'loaded') return true;
  if (env?.state === 'init' || env?.state === 'loading') {
    if (env.state === 'loading') {
      container.createEl('p', { text: 'Smart Environment is loading…' });
      const status_btn = container.createEl('button', { text: 'Show loading status' });
      status_btn.addEventListener('click', () => scope.env.open_env_status_view());
    } else {
      render_load_prompt(scope, container, 'Load Smart Environment to access these settings.');
    }
    if (!section && env.init_smart_secrets) {
      render_plugin_store_setting(scope, container.createDiv({ cls: 'smart-plugin-settings-pro-plugins' }));
    }
    try {
      await env.constructor.wait_for({ loaded: true });
      if (scope.env?.state === 'loaded') return true;
    } catch (error) {
      console.error('Error waiting for Smart Environment settings:', error);
    }
  }

  if (!section) render_load_error(container);
  return false;
}
