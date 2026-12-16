import { Modal } from 'obsidian';

export class BrowseSmartPlugins extends Modal {
  constructor(app, env) {
    super(app);
    this.env = env;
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
    this.contentEl.empty();

    this.store_abort?.abort();
    const controller = new AbortController();
    this.store_abort = controller;
    const plugin_store = await this.env.smart_components.render_component('smart_plugins_list', this.env, {
      event_source: 'browse_plugins_modal',
      signal: controller.signal,
    });
    if (plugin_store && !controller.signal.aborted) {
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
    }
  }
}
