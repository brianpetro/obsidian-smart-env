import {
  MarkdownRenderer,
  Menu,
  ToggleComponent,
  setIcon,
} from 'obsidian';
import { normalize_release_version } from '../../utils/smart_plugins_state.js';
import { escape_html } from 'smart-utils/escape_html.js';

/**
 * @param {import('./list').PluginListItem} item
 */
export function build_html(item, params = {}, state = item.computed_state) {
  const { row, track_states } = state;
  const { item_type, control_state } = row;
  const name = item.get_track_name(item_type);
  const title_label = escape_html(name + (item_type === 'pro' ? ' Pro' : ' Core') + ' details');
  const icon_name = item.get_track_icon_name(item_type) || item.get_track_icon_name('core');
  const pro = item.pro_companion || item;
  const pro_state = item.pro_companion?.computed_state.row || track_states.pro;
  const editions = [
    build_edition_html(item, track_states.core),
    build_edition_html(pro, pro_state),
  ].join('');
  const subscription = pro.subscription_status_text;
  const icon = icon_name ? `<span class="smart-plugins-item-icon" data-icon-name="${escape_html(icon_name)}" aria-hidden="true"></span>` : '';
  const benefit = params.pro_benefit
    ? `<button type="button" class="smart-plugins-benefit" data-smart-plugins-pro-badge data-source="${escape_html(get_pro_badge_source(pro))}">${escape_html(params.pro_benefit)}<span data-icon-name="arrow-up-right" aria-hidden="true"></span></button>`
    : '';
  const html = `<div class="setting-item pro-plugins-list-item" data-item-type="${item_type}" data-item-state="${control_state}" data-row-control-state="${control_state}">
    <div class="setting-item-info">
      <div class="setting-item-name">
        <button type="button" class="smart-plugins-item-title" aria-expanded="false" aria-label="${title_label}">${icon}${escape_html(name)}</button>
        <span class="smart-plugins-editions">${editions}</span>
      </div>
      <div class="setting-item-description smart-plugins-item-description markdown-rendered"></div>
      ${subscription ? `<div class="smart-plugins-item-subscription-state">${escape_html(subscription)}</div>` : ''}
      ${benefit}
    </div>
    <div class="setting-item-control"></div>
    <div class="smart-plugins-details" hidden></div>
  </div>`;
  if (!item.has_group_ui) return html;
  return `<div class="setting-group smart-plugins-item-group smart-plugins-item-group-combined">
    <div class="setting-items">${html}</div>
  </div>`;
}

function build_edition_html(item, track) {
  if (!track) return '';
  const { item_type, is_installed_here, control_state, plugin } = track;
  const is_pro = item_type === 'pro';
  const included = control_state === 'included_in_pro';
  const locked = is_pro && !is_installed_here && !item.is_entitled;
  // A standalone Core release is not evidence of the build bundled with Pro.
  const version = normalize_release_version(is_installed_here ? item.installed_version : included ? '' : plugin?.version);
  const label = is_pro ? 'Pro' : 'Core';
  const version_text = version && version !== 'unknown' ? 'v' + version : '';
  const badge = `<span class="smart-plugin-track-badge smart-plugin-${item_type}-badge">${label}</span>`;
  const meta = version_text ? `<span class="smart-plugins-item-meta">${escape_html(version_text)}</span>` : '';
  if (locked) {
    const hint = escape_html([item.get_track_name(item_type), 'Pro', version_text, 'is locked. View Pro features.'].filter(Boolean).join(' '));
    return `<button type="button" class="smart-plugins-edition smart-plugins-locked" data-smart-plugins-pro-badge data-source="${escape_html(get_pro_badge_source(item))}" aria-label="${hint}" title="${hint}">${badge}${meta}<span data-icon-name="lock" aria-hidden="true"></span></button>`;
  }
  const marker = is_installed_here
    ? '<span class="smart-plugins-installed"><span data-icon-name="check" aria-hidden="true"></span>Installed</span>'
    : included ? '<span class="smart-plugins-included">Included</span>' : '';
  const running = is_installed_here && normalize_release_version(item.loaded_version);
  const pending = running && running !== 'unknown' && running !== version
    ? `<span class="smart-plugins-running">Running v${escape_html(running)}</span>` : '';
  const hint = included ? 'Included with Pro' : item.get_track_meta_text(item_type);
  return `<span class="smart-plugins-edition" title="${escape_html(hint)}">${badge}${meta}${marker}${pending}</span>`;
}

function get_pro_badge_source(item) {
  const plugin_id = String(item?.plugin_id || '').trim();
  return plugin_id ? `plugin-store-${plugin_id}` : 'plugin-store-listing';
}

/**
 * @param {import('./list').PluginListItem} item
 */
export async function render(item, params = {}) {
  const state = item.computed_state;
  const html = build_html(item, params, state);
  const frag = this.create_doc_fragment(html);
  const container = frag.firstElementChild;
  post_process.call(this, item, container, params, state);
  return container;
}

/**
 * @param {import('./list').PluginListItem} item
 */
export function post_process(item, container, params = {}, state = item.computed_state) {
  const row = item.has_group_ui ? container.querySelector('.pro-plugins-list-item') : container;
  const { item_type } = state.row;
  for (const icon of row.querySelectorAll('[data-icon-name]')) {
    setIcon(icon, icon.getAttribute('data-icon-name'));
  }

  const title = row.querySelector('.smart-plugins-item-title');
  const details = row.querySelector('.smart-plugins-details');
  title.addEventListener('click', () => {
    details.hidden = !details.hidden;
    title.setAttribute('aria-expanded', String(!details.hidden));
    if (details.hidden || details.hasChildNodes()) return;
    const other_type = item_type === 'core' ? 'pro' : 'core';
    const other = item.pro_companion || item;
    for (const [entry, type] of [[item, item_type], [other, other_type]]) {
      if (!entry.get_track_plugin(type)) continue;
      const label = type === 'pro' ? 'Pro' : 'Core';
      const meta = type === 'core' && state.track_states.core?.control_state === 'included_in_pro'
        ? 'Included with Pro' : entry.get_track_meta_text(type);
      details.createDiv({ cls: 'smart-plugins-detail-meta', text: [label, meta].filter(Boolean).join(' · ') });
      if (type !== item_type) {
        render_description.call(this, entry, details.createDiv({ cls: 'markdown-rendered' }),
          entry.get_track_description(type), params);
      }
    }
  });

  const controls = row.querySelector('.setting-item-control');
  controls.appendChild(render_controls.call(this, item, { ...params, item_type }, state));

  // Only this row owns its description. Other rows need not wait for Markdown.
  const description = row.querySelector('.smart-plugins-item-description');
  render_description.call(this, item, description, item.get_track_description(item_type), params);
  return container;
}

async function render_description(item, container, markdown = '', params = {}) {
  if (!container) return;

  this.empty(container);
  const safe_markdown = String(markdown || '').trim();
  if (!safe_markdown) return;

  const app = params.app || item.app || item.env?.obsidian_app || window.app;
  const component = item.env?.main || item.env?.plugin || null;
  try {
    await MarkdownRenderer.render(app, safe_markdown, container, '', component);
  } catch (error) {
    container.textContent = safe_markdown;
    console.error('[smart-plugins:list] Could not format description:', error);
    return;
  }
  container.querySelectorAll('a').forEach((a) => {
    a.setAttribute('target', '_external');
    // if no utm_source param, add one for tracking
    try {
      const url = new URL(a.href);
      if (!url.searchParams.has('utm_source')) {
        url.searchParams.set('utm_source', 'plugin_list_description');
        a.href = url.toString();
      }
    } catch (e) {
      // ignore invalid URLs
    }
  });
}

function build_controls_html(item, item_type, control_specs, link_items) {
  const track_name = item.get_track_name(item_type);
  const menu_label = escape_html(`Open ${track_name || 'plugin'} links`);
  const menu_button_html = link_items.length
    ? `<button class="smart-plugins-menu-button" aria-label="${menu_label}" title="${menu_label}"></button>`
    : ''
  ;

  return `<div class="smart-plugins-list-item-controls">${control_specs.map(build_control_html).join('')}${menu_button_html}</div>`;
}

function render_controls(item, params, state) {
  const { row: row_state, track_states } = state;
  const { item_type } = params;
  const link_items = item.get_track_link_items(item_type);
  const other_type = item_type === 'core' ? 'pro' : 'core';
  const other = item.pro_companion || item;
  if (other.get_track_plugin(other_type)) {
    for (const link of other.get_track_link_items(other_type)) {
      if (link_items.some(entry => entry.url === link.url)) continue;
      const label = other_type === 'pro' ? 'Pro' : 'Core';
      link_items.push({ ...link, title: label + ' · ' + link.title, item: other, item_type: other_type });
    }
  }
  const locked = item_type === 'pro' && !row_state.is_installed_here && !item.is_entitled;
  const specs = locked ? [] : [...row_state.control_specs];
  if (row_state.control_state === 'update_available' && item.is_loaded && !item.is_deferred) {
    specs.splice(-1, 0, { type: 'button', action: 'open_settings' });
  }
  // Only a shared-ID Pro offer can replace Core. Never reuse Core's toggle.
  if (item_type === 'core' && item.is_entitled && track_states.pro?.control_state === 'core_installed') {
    const pro_specs = track_states.pro.control_specs;
    const replace = pro_specs.find(spec => spec.action === 'install');
    if (replace) specs.unshift(replace);
    else specs.unshift(...pro_specs);
  }
  const html = build_controls_html(item, item_type, specs, link_items);
  const frag = this.create_doc_fragment(html);
  const container = frag.firstElementChild;
  post_process_controls.call(this, item, container, params, link_items, row_state?.control_state);
  return container;
}

function post_process_controls(item, container, params, link_items, control_state) {
  const { item_type } = params;
  const menu_button = container.querySelector('.smart-plugins-menu-button');
  if (menu_button) {
    setIcon(menu_button, 'menu');
    menu_button.addEventListener('click', (event) => {
      const menu = new Menu(item.app);
      link_items.forEach((link_item) => {
        menu.addItem((menu_item) => {
          menu_item
            .setTitle(link_item.title)
            .setIcon(link_item.icon)
            .onClick(() => {
              const entry = link_item.item || item;
              entry.open_track_link_url(link_item.item_type || item_type, link_item.url, params);
            })
          ;
        });
      });
      menu.showAtMouseEvent(event);
    });
  }

  const toggle_controls = container.querySelectorAll('[data-control-type="toggle"]');
  for (const toggle_control of toggle_controls) {
    const toggle_host = toggle_control.querySelector('.smart-plugins-toggle-host');
    if (!toggle_host) continue;

    const toggle_item_type = toggle_control.getAttribute('data-item-type') || item_type;
    const action = toggle_control.getAttribute('data-action');
    const toggle_value = toggle_control.getAttribute('data-value') === 'true';
    const toggle_disabled = toggle_control.getAttribute('data-disabled') === 'true';
    const toggle_label = toggle_control.getAttribute('data-label') || 'Enable plugin';
    const toggle = new ToggleComponent(toggle_host)
      .setValue(toggle_value)
      .setDisabled(toggle_disabled)
    ;
    const name = item.get_track_name(toggle_item_type);
    const accessible_name = name + (toggle_item_type === 'pro' ? ' Pro' : ' Core');
    const input = toggle.toggleEl?.querySelector?.('input') || toggle.toggleEl;
    input?.setAttribute?.('aria-label', accessible_name);
    toggle.setTooltip?.(accessible_name);
    toggle.onChange(async (next_value) => {
      if (!next_value && action === 'install') return;
      const label = toggle_control.querySelector('.smart-plugins-toggle-label');
      const busy_text = next_value ? item.get_busy_text_for_track(toggle_item_type, action, control_state) : 'Disabling...';
      toggle.setDisabled(true);
      toggle_control.setAttribute('aria-busy', 'true');
      if (label) label.textContent = busy_text;
      try {
        // Another surface may be rebuilding the index. Never queue an old click.
        const change = item.app.plugins._smart_plugin_change;
        if (change) {
          toggle.setValue(toggle_value);
          if (label) label.textContent = 'Another change is in progress...';
          await change;
          return;
        }
        await item.handle_track_action(toggle_item_type, next_value ? action : 'disable', params);
      } finally {
        toggle_control.setAttribute('aria-busy', 'false');
        if (label) label.textContent = toggle_label;
        toggle.setValue(item.installed_type === toggle_item_type && item.is_enabled);
        toggle.setDisabled(toggle_disabled);
      }
    });
  }

  const buttons = container.querySelectorAll('button[data-action]');
  for (const button of buttons) {
    if (button.getAttribute('data-action') === 'open_settings') {
      const label = item.get_track_name(item_type) + (item_type === 'pro' ? ' Pro' : ' Core') + ' settings';
      button.setAttribute('aria-label', label);
      button.setAttribute('title', label);
      setIcon(button, 'settings');
    }
    button.addEventListener('click', async () => {
      const action = button.getAttribute('data-action');
      if (!action) return;

      const change = action === 'install' && item.app.plugins._smart_plugin_change;
      if (change) return run_busy_action(button, () => change, 'Another change is in progress...');
      const track = button.getAttribute('data-item-type') || item_type;
      const busy_text = item.get_busy_text_for_track(track, action, track === item_type ? control_state : null);
      const run = () => item.handle_track_action(track, action, params);
      if (busy_text) await run_busy_action(button, run, busy_text);
      else await run();
    });
  }
}

function build_control_html(control_spec) {
  const text = escape_html(control_spec.text || '');
  if (control_spec.type === 'status') {
    return `<span class="core-installed-text">${text === 'Installed' ? 'Disabled' : text}</span>`;
  }

  if (control_spec.action === 'open_settings') {
    return '<button type="button" class="clickable-icon smart-plugins-settings" data-action="open_settings"></button>';
  }
  if (control_spec.type === 'toggle' && control_spec.action === 'install') {
    return `<button type="button" data-item-type="${control_spec.item_type}" data-action="install"${control_spec.disabled ? ' disabled' : ''}>${text}</button>`;
  }
  if (control_spec.type === 'toggle') {
    return `<div class="smart-plugins-toggle-control" data-control-type="toggle" data-action="${control_spec.action || 'enable'}" data-item-type="${control_spec.item_type || ''}" data-value="${control_spec.value === true}" data-disabled="${control_spec.disabled === true}" data-label="${text || 'Enable plugin'}">
      <span class="smart-plugins-toggle-label">${text}</span>
      <span class="smart-plugins-toggle-host"></span>
    </div>`;
  }

  const class_name = control_spec.variant === 'primary' ? 'mod-cta' : '';
  const title = escape_html(control_spec.title || '');
  const title_attr = title ? ` title="${title}" aria-label="${title}"` : '';
  return `<button class="${class_name}" data-action="${control_spec.action}"${title_attr}>${text}</button>`;
}

async function run_busy_action(button, callback, busy_text) {
  if (!button || typeof callback !== 'function') return;

  const idle_text = button.textContent;
  button.disabled = true;
  if (busy_text) button.textContent = busy_text;

  try {
    await callback();
  } finally {
    button.disabled = false;
    button.textContent = idle_text;
  }
}
