/**
 * Open the milestones modal.
 *
 * @this {import('../../../smart_env.js').SmartEnv}
 * @returns {boolean}
 */
export function env_open_milestones() {
  if (typeof this?.open_milestones_modal !== 'function') return false;
  this.open_milestones_modal();
  return true;
}

export const menus = {
  'env:status_bar_menu': {
    when() {
      return this.env.state !== 'load_error' && this.env.collections.event_logs === 'loaded';
    },
    title: 'Milestones',
    icon: 'flag',
    order: 40,
  },
};
