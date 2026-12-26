import { Platform } from 'obsidian';
import { render_plugin_store_setting } from './render_plugin_store_setting.js';

/** Keep data-dependent settings passive while allowing access to the Store. */
export async function render_pre_env_load(scope) {
  const container = scope.containerEl;
  const env = scope.env;
  if (env?.state === 'loaded') return true;
  if (env?.state === 'init' || env?.state === 'loading') {
    if (env.state === 'loading') {
      container.createEl('p', { text: 'Smart Environment is loading…' });
      // button to open show env status view
      const status_btn = container.createEl('button', { text: 'Show loading status' });
      status_btn.addEventListener('click', () => {
        scope.env.open_env_status_view();
      });
    } else {
      container.createEl('p', { text: 'Smart Environment not yet initialized.' });
      const load_btn = container.createEl('button', { text: 'Load Smart Environment' });
      load_btn.addEventListener('click', async () => {
        load_btn.disabled = true;
        load_btn.textContent = 'Loading Smart Environment…';
        try {
          // A dormant Core can have been replaced since this button was rendered.
          const { env } = scope;
          if (Platform.isMobile && typeof env.start_mobile_env_load === 'function') {
            await env.start_mobile_env_load({ source: 'settings_tab' });
          } else {
            await env.load(true);
          }
        } catch (error) {
          load_btn.textContent = 'Smart Environment failed to load.';
          console.error('Error loading SmartEnv:', error);
        }
      });
    }
    if (env.init_smart_secrets) {
      render_plugin_store_setting(scope, container.createDiv({ cls: 'smart-plugin-settings-pro-plugins' }));
    }
    try {
      await env.constructor.wait_for({ loaded: true });
      if (scope.env?.state === 'loaded') return true;
    } catch (error) {
      console.error('Error waiting for Smart Environment settings:', error);
    }
  }

  // A failed full load is cached until restart. Background init failures remain retryable.
  container.empty();
  container.createEl('p', { text: 'Smart Environment failed to load. Restart Obsidian to try again.' });
  return false;
}
