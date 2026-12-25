import { render as render_env_status } from '../src/components/env_status.js';

/** Present passively until a button or another caller requests loading. */
export async function wait_for_env_to_load(scope, { wait_for_states = ['loaded'] } = {}) {
  const { env, plugin } = scope;
  if (wait_for_states.includes(env?.state)) return;
  const container = scope.container || scope.containerEl;
  const controller = new AbortController();
  const { signal } = controller;
  let showing;
  scope.register(() => controller.abort());

  const current = () => !signal.aborted && (!scope.leaf || scope.leaf.view === scope);
  const show_progress = async () => {
    const { env } = scope;
    if (!current() || showing === env || env?.state !== 'loading') return;
    showing = env;
    const status = await render_env_status.call(env.smart_view, env, { signal });
    if (current() && scope.env === env && env.state === 'loading') container.replaceChildren(status);
  };
  const on_loading = () => show_progress().catch(console.error);
  const stop = env?.events.on('smart_env:loading', on_loading);
  if (stop) signal.addEventListener('abort', stop, { once: true });
  if (env?.state === 'init') {
    container.empty();
    const button = container.createEl('button', { text: 'Load Smart Environment' });
    button.onclick = () => {
      plugin.ensure_loaded().catch(console.error);
      on_loading();
    };
  } else if (env?.state === 'loading') {
    on_loading();
  }

  try {
    // Share the plugin's passive wait, including with a host predating the loading event.
    await plugin.SmartEnv.wait_for({ loaded: true });
    return current();
  } catch (error) {
    if (current()) container.setText('Smart Environment failed to load.');
    throw error;
  } finally {
    controller.abort();
  }
}
