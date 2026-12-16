import { Setting } from 'obsidian';

export function build_html(env, params = {}) {
  return `<div class="smart-plugins-onboarding-component"></div>`;
}

export async function render(env, params = {}) {
  const html = build_html.call(this, env, params);
  const frag = this.create_doc_fragment(html);
  const container = frag.firstElementChild;
  post_process.call(this, env, container, params);
  return container;
}

export function post_process(env, container, params = {}) {
  const setting = new Setting(container)
    .setName('Get the 12-part getting started email series')
    .setDesc('Receive a practical onboarding sequence with focused Smart Plugins workflows.')
  ;

  setting.addButton((btn) => {
    btn.setButtonText('Subscribe');
    btn.onClick(() => {
      window.open('https://smartconnections.app/onboarding/start/?source=plugins_settings', '_external');
      env?.events?.emit?.('onboarding:opened_signup', {
        event_source: 'smart_plugins_onboarding',
      });
    });
  });

  return container;
}
