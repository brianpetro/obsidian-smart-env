/**
 * Open Smart Plugins browser.
 *
 * @this {import('../../../smart_env.js').SmartEnv}
 * @param {object} [params={}]
 * @param {string} [params.event_source]
 * @returns {boolean}
 */
export function env_browse_smart_plugins(params = {}) {
  // Let the selected host install its Browse handler during the layout callbacks.
  const open = () => (this.global_ref?.smart_env || this).events?.emit?.('smart_plugins:browse', {
    event_source: params.event_source,
  });
  const workspace = this.obsidian_app?.workspace;
  if (workspace?.layoutReady === false) workspace.onLayoutReady(() => queueMicrotask(open));
  else open();
  return true;
}

export const commands = {
  'browse-smart-plugins': {
    before_load: true,
    name: 'Browse Smart Plugins',
    icon: 'smart-plugins',

    register_when({ plugin, env }) {
      return plugin === env.main;
    },
  },
};

export const menus = {
  'env:status_bar_menu': {
    title: 'Browse Smart Plugins',
    icon: 'smart-plugins',
    order: 60,
  },
};
