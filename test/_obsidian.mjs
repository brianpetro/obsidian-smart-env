// Node 24. Keep desktop imports local to the test process. Never write into node_modules.
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const host = new URL('../smart_env.js', import.meta.url).href;
registerHooks({
  resolve(id, context, next) {
    if (id === 'obsidian') return { shortCircuit: true, url: import.meta.url };
    if (id.endsWith('.css') || (id === './default.config.js' && context.parentURL === host)) {
      return { shortCircuit: true, url: 'data:text/javascript,export default {}' };
    }
    // The integration suites can run directly from the two source trees.
    if (id.startsWith('smart-')) {
      const path = id.replace(/^smart-file-system\b/, 'smart-fs');
      return next(pathToFileURL(require.resolve('../../jsbrains/' + path)).href, context);
    }
    return next(id, context);
  },
});

export class Component {}
export class FuzzySuggestModal {}
export const Keymap = {};
export const MarkdownRenderer = {};
export const htmlToMarkdown = () => '';
export class Plugin {}
export class PluginSettingTab { name = ''; }
export class ItemView {
  constructor(leaf) {
    this.leaf = leaf;
    this.containerEl = leaf.containerEl;
  }
  register(callback) { this.leaf.register(callback); }
}
export class Modal {}
export class Notice {}
export class Menu {}
export class SearchComponent {}
export class SecretComponent {}
export class TFolder {}
export class TFile {
  constructor(path) { this.path = path; this.stat = { mtime: 1 }; }
}
export const Platform = {};
export const addIcon = () => {};
export const setIcon = () => {};
export const requireApiVersion = () => true;
export const parseLinktext = text => ({ path: text.split('#')[0] });
export const api = { requestUrl() { throw Error('Unexpected network request'); } };
export const requestUrl = (...args) => api.requestUrl(...args);

export class Setting {
  constructor(container) { this.settingEl = container.createDiv(); }
  setName(text) { this.settingEl.text = text; return this; }
  setDesc() { return this; }
  setClass() {}
  addComponent(fn) { fn(this.settingEl); }
  addButton(fn) { fn({ setButtonText() {}, onClick: cb => { this.settingEl.click = cb; } }); }
  addToggle(fn) { fn({ setValue() {}, onChange: cb => { this.settingEl.change = cb; } }); }
}
