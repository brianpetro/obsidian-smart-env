/**
 * Open the registered plugin's release notes.
 *
 * @this {object}
 * @param {object} [params={}]
 * @param {object} [params.plugin]
 * @returns {boolean}
 */
export function plugin_open_release_notes(params = {}) {
  params.plugin?.ReleaseNotesView?.open(params.plugin?.app?.workspace);
}

export const commands = {
  'release-notes': {
    before_load: true,
    name: 'Open: Release Notes',
    icon: 'file-text',

    register_when({ plugin }) {
      const has_release_notes_view = !!plugin.ReleaseNotesView;
      return has_release_notes_view;
    },

    params({ plugin }) {
      return { plugin };
    },
  },
};