import { Modal, getIcon } from 'obsidian';

export class BrowseSmartPlugins extends Modal {
  constructor(app, env, event_source = '') {
    super(app);
    this.env = env;
    this.context_id = /^(.+)-settings$/.exec(event_source)?.[1];
    const focus_search = () => {
      const input = this.contentEl.querySelector('.smart-plugins-search input');
      if (!input) return;
      if (this.contentEl.querySelector('.smart-plugins-toolbar').hidden) {
        this.titleEl.querySelector('.smart-plugins-search-button')?.click();
      }
      input.focus();
      input.select();
      return false;
    };
    this.scope.register(['Mod'], 'f', focus_search);
    this.scope.register([], '/', event => {
      if (!event.target?.closest?.('input, textarea, [contenteditable]')) return focus_search();
    });
  }

  async onOpen() {
    if (this.modalEl?.classList) {
      this.modalEl.classList.add('smart-env-pro-plugins-modal');
    }

    if (this.modalEl?.style) {
      this.modalEl.style.width = 'min(920px, 92vw)';
      this.modalEl.style.maxHeight = 'min(820px, 88vh)';
      this.modalEl.style.maxWidth = 'var(--setting-group-max-width)';
    }

    this.titleEl.setText('Smart Plugins');
    const icon = getIcon('smart-plugins');
    if (icon) {
      icon.classList.add('smart-plugins-title-icon');
      icon.setAttribute('aria-hidden', 'true');
      this.titleEl.prepend(icon);
    }
    this.contentEl.empty();

    this.store_abort?.abort();
    const controller = new AbortController();
    this.store_abort = controller;
    const plugin_store = await this.env.smart_components.render_component('smart_plugins_list', this.env, {
      event_source: 'browse_plugins_modal',
      context_id: this.context_id,
      close_store: () => this.close(),
      signal: controller.signal,
    });
    if (plugin_store && !controller.signal.aborted) {
      const tools = plugin_store.querySelector('.smart-plugins-tools');
      if (tools) this.titleEl.appendChild(tools);
      this.contentEl.appendChild(plugin_store);
    }
  }

  onClose() {
    this.store_abort?.abort();
    this.contentEl.empty();

    if (this.modalEl?.classList) {
      this.modalEl.classList.remove('smart-env-pro-plugins-modal');
    }

    if (this.modalEl?.style) {
      this.modalEl.style.width = '';
      this.modalEl.style.maxHeight = '';
      this.modalEl.style.maxWidth = '';
    }
  }
}
