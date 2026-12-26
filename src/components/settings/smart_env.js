import styles from './style.css';
import { render_settings_config } from '../../utils/render_settings_config.js';

export async function build_html(env, params = {}) {
  return `<div class="smart-env-settings-container">
    <div class="sources-container">
      <h1>Sources</h1>
    </div>
    <div class="models-container">
      <h1>Models</h1>
    </div>
    <div class="notifications-container">
      <h1>Notifications</h1>
    </div>
  </div>`;
}

/**
 * Render environment settings as a DocumentFragment
 */
export async function render(env, params = {}) {
  this.apply_style_sheet(styles);
  const html = await build_html.call(this, env, params);
  const frag = this.create_doc_fragment(html);
  const container = frag.firstElementChild;
  post_process.call(this, env, container, params).catch(console.error);
  return container;
}

/**
 * Sets up event listeners for toggling, fuzzy modals, etc.
 */
export async function post_process(env, container, opts = {}) {
  const models_container = container.querySelector('.models-container');
  const sources_container = container.querySelector('.sources-container');
  const notifications_container = container.querySelector('.notifications-container');

  // Independent sections can finish in any order. Reserve each source mount up front.
  const render_sources = (opts) => render_if_available('settings_env_sources', env, sources_container.createDiv(), opts).catch(console.error);
  const render_models = () => render_if_available('settings_env_models', env, models_container).catch(console.error);
  const loaded = env.state === 'loaded';
  render_sources({ loaded });

  // Reading the default model can create and save records. Wait before rendering the editor.
  if (loaded) render_models();
  else opts.render_after_load(models_container,
    'Load Smart Environment to manage models and exclusions or to reset data.',
    () => {
      render_sources({ loaded: true, actions_only: true });
      render_models();
    }
  );

  render_settings_config(
    env.event_logs.settings_config,
    env.event_logs,
    notifications_container,
    {
      default_group_name: 'Notifications',
    }
  );
  return container;
}

async function render_if_available(component_key, env, container, opts) {
  if (!env.config.components[component_key]) return;
  const el = await env.smart_components.render_component(component_key, env, opts);
  container.appendChild(el);
}
