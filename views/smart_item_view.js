import { ItemView, Platform } from "obsidian";
import { wait_for_env_to_load } from "../utils/wait_for_env_to_load.js";
import { render as render_status_bar_component } from "../src/components/status_bar.js";

/**
 * Adds Smart Environment functionality to Obsidian ItemView.
 * @extends ItemView
 */
export class SmartItemView extends ItemView {
  /**
   * Creates an instance of SmartItemView.
   * @param {any} leaf
   * @param {any} plugin
   */
  constructor(leaf, plugin) {
    super(leaf);
    this.app = plugin.app;
    this.plugin = plugin;

    const on_keydown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229
        || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const workspace = this.app.workspace;
      if (workspace.activeLeaf !== this.leaf || this.leaf.view !== this) return;
      const root = this.leaf.getRoot();
      if (!root || root !== workspace.rootSplit && root !== workspace.floatingSplit) return;
      const container = this.containerEl;
      const doc = container.ownerDocument;
      const target = event.target?.nodeType === 3 ? event.target.parentElement : event.target;
      if (!container.isConnected || !target || target.ownerDocument !== doc || doc.hasFocus?.() === false) return;
      if (target === doc.body) {
        if (doc.activeElement !== target) return;
      } else if (!container.contains(target)) return;
      for (let node = target; node; node = node.parentElement) {
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName)
          || node.isContentEditable || node.hasAttribute?.('contenteditable')
          || ['textbox', 'searchbox', 'combobox', 'dialog', 'alertdialog', 'menu', 'listbox'].includes(node.getAttribute?.('role'))) return;
        if (node === container) break;
      }
      // Keep unclaimed Escape out of Obsidian's window-level last-note fallback.
      // Same-document handlers (for example Graph) must still see an unprevented event.
      event.stopPropagation();
    };
    let owner_document;
    const bind_document = () => {
      owner_document?.removeEventListener('keydown', on_keydown);
      owner_document = this.containerEl.ownerDocument;
      owner_document.addEventListener('keydown', on_keydown);
    };
    bind_document();
    const off_migration = this.containerEl.onWindowMigrated(bind_document);
    this.register(() => {
      owner_document.removeEventListener('keydown', on_keydown);
      off_migration();
    });
  }

  /**
   * The unique view type. Must be implemented in subclasses.
   * @returns {string}
   */
  static get view_type() {
    throw new Error("view_type must be implemented in subclass");
  }

  /**
   * The display text for this view. Must be implemented in subclasses.
   * @returns {string}
   */
  static get display_text() {
    throw new Error("display_text must be implemented in subclass");
  }

  /**
   * The icon name for this view.
   * @returns {string}
   */
  static get icon_name() {
    return "smart-connections";
  }

  /**
   * Whether the view should wait for the environment to be loaded before rendering.
   * Override in subclasses that must stay visible during environment load.
   * @returns {boolean}
   */
  static get wait_for_env() {
    return true;
  }

  /**
   * Registers this ItemView subclass against a plugin instance and
   * installs ergonomic accessors, an open helper, and a derived `${method_name}:open` listener.
   *
   * Usage from a plugin class:
   *   SubClass.register_item_view(this);
   * Call during plugin.onload, after SmartEnv.create, so Obsidian can restore
   * persisted leaves before the environment loads.
   *
   * This will:
   * - call plugin.registerView(view_type, ...)
   * - add a command "Open: <display_text> view" when enabled
   * - define a getter on plugin: plugin[method_name] -> the view instance
   * - define a method on plugin: plugin["open_" + method_name]() -> opens the view
   * - listen for env events named `${method_name}:open` and open the view when emitted
   *
   * @param {import('obsidian').Plugin} plugin
   * @param {object} [params={}]
   * @param {boolean} [params.skip_command_registration=false]
   * @param {boolean} [params.skip_event_registration=false]
   * @returns {{method_name:string, open_method_name:string, event_name:string}}
   */
  static register_item_view(plugin, params = {}) {
    const View = /** @type {typeof SmartItemView} */ (this);
    const method_name = View.view_type.replace(/^smart-/, "").replace(/-/g, "_");
    const open_method_name = "open_" + method_name;
    const event_name = `${method_name}:open`;

    // check if already registered
    if (plugin.app.viewRegistry?.viewByType?.[View.view_type]) {
      plugin.app.viewRegistry.unregisterView(View.view_type);
      console.warn(`View type "${View.view_type}" was already registered. Overwriting with new registration.`);
    }

    // Register the view with Obsidian
    plugin.registerView(View.view_type, (leaf) => new View(leaf, plugin));

    // Add a matching command for opening this view
    if (!params.skip_command_registration) {
      plugin.addCommand({
        id: View.view_type,
        name: "Open: " + View.display_text + " view",
        callback: () => {
          plugin[open_method_name]();
        }
      });
    }

    // Derive ergonomic API on the plugin instance
    if (!Object.getOwnPropertyDescriptor(plugin, method_name)) {
      Object.defineProperty(plugin, method_name, {
        configurable: true,
        enumerable: false,
        get: () => View.get_view(plugin.app.workspace)
      });
    }

    // Always (re)bind the open method to the latest View.open behavior
    plugin[open_method_name] = (...args) => {
      if (!plugin.app.viewRegistry?.viewByType?.[View.view_type]) {
        console.warn(`View type "${View.view_type}" not registered when calling ${open_method_name}. Registering now. This should NOT happen frequently.`);
        plugin.registerView(View.view_type, (leaf) => new View(leaf, plugin));
      }
      View.open(plugin.app.workspace, ...args);
    };

    // Register `${method_name}:open` after all plugins have selected the final SmartEnv instance.
    if (!params.skip_event_registration) {
      const handler = (payload = {}) => {
        const active = typeof payload?.active === "boolean" ? payload.active : true;
        plugin[open_method_name]({ ...payload, active });
      };
      plugin.app.workspace.onLayoutReady(() => {
        const unsubscribe = plugin.env?.events?.on(event_name, handler);
        if (typeof unsubscribe === "function") plugin.register(unsubscribe);
      });
    }

    return { method_name, open_method_name, event_name };
  }

  /**
   * Retrieves the Leaf instance for this view type if it exists.
   * @param {import("obsidian").Workspace} workspace
   * @returns {import("obsidian").WorkspaceLeaf | undefined}
   */
  static get_leaf(workspace) {
    return workspace
      .getLeavesOfType(this.view_type)[0];
  }

  /**
   * Retrieves the view instance if it exists.
   * @param {import("obsidian").Workspace} workspace
   * @returns {SmartItemView | undefined}
   */
  static get_view(workspace) {
    const leaf = this.get_leaf(workspace);
    return leaf ? leaf.view : undefined;
  }

  /**
   * Opens the view. If `this.default_open_location` is "root" or "tab",
   * it opens (or reveals) in a root leaf; otherwise in a sidebar leaf.
   *
   * @param {import("obsidian").Workspace} workspace
   * @param {boolean|object} [params={}]
   */
  static open(workspace, params = {}) {
    const existing_leaf = this.get_leaf(workspace);
    const open_location = this.default_open_location;
    let leaf;

    if (open_location === "root" || open_location === "tab") {
      // If there's already a leaf with this view, just set it active.
      // Otherwise, create/open in the root area. "tab" preserves the active leaf.
      leaf = existing_leaf || workspace.getLeaf(open_location === "tab" ? "tab" : false);
    } else if (open_location === "left") {
      leaf = existing_leaf || workspace.getLeftLeaf(false);

      if (workspace.leftSplit?.collapsed) {
        workspace.leftSplit.toggle();
      }
    } else {
      // If there's already a leaf with this view, just set it active.
      // Otherwise, create/open in the right leaf.
      leaf = existing_leaf || workspace.getRightLeaf(false);

      // Reveal the right split if it's collapsed
      if (workspace.rightSplit?.collapsed) {
        workspace.rightSplit.toggle();
      }
    }

    void this.open_leaf(workspace, leaf, params);
  }

  /** Open a specific leaf, including a fresh tab selected by a subclass. */
  static async open_leaf(workspace, leaf, params = {}) {
    if (!leaf) return;
    if (typeof params === 'boolean') {
      params = { active: params };
    }

    const {
      active = true,
      state = null,
    } = params;
    const view_state = { type: this.view_type, active };
    if (state && typeof state === 'object') {
      view_state.state = state;
    }

    // Revealing can hydrate a deferred tab or stall after the view is already usable.
    const reveal = async () => {
      try {
        await workspace.revealLeaf?.(leaf);
      } catch (error) {
        console.warn(`Failed to reveal item view "${this.view_type}"`, error);
      }
    };
    // A reveal alone must not replace a selection awaiting the tab or the environment.
    const attached = () => workspace.getLeavesOfType(this.view_type).includes(leaf);
    const pending = leaf._smart_item_view_open;
    if ((pending || leaf.view?._pending_render_params) && attached()) {
      if (Object.keys(params).every(key => key === 'active')) {
        if (active && (!pending || pending.ready || pending.params.active === false)) void reveal();
        return;
      }
      // A new explicit target supersedes the last one, even if the new open fails.
      if (leaf.view?._pending_render_params && !leaf.view._smart_item_view_initialized) {
        leaf.view._pending_render_params = undefined;
      }
    }

    // setViewState can run onOpen before it resolves. Bundled views share the exact leaf.
    const request = { view_type: this.view_type, params };
    leaf._smart_item_view_open = request;
    const current = () => leaf._smart_item_view_open === request && attached();
    try {
      await leaf.setViewState(view_state);
      if (!current()) return;
      if (active) void reveal();
      if (this.open_delay_ms) await new Promise(resolve => setTimeout(resolve, this.open_delay_ms));
      if (!current()) return;
      if (!leaf.view?.render_view_when_ready) {
        // Inactive tabs can materialize much later, during initialize().
        request.ready = true;
        return;
      }
      delete leaf._smart_item_view_open;
      leaf.view.render_view_when_ready(params);
    } catch (error) {
      // Release a delayed initial render without the failed request.
      if (current() && leaf.view?._pending_render_params !== undefined) {
        delete leaf._smart_item_view_open;
        leaf.view.render_view_when_ready(leaf.view._pending_render_params);
      }
      console.error(`Failed to open item view "${this.view_type}"`, error);
    } finally {
      if (!request.ready && leaf._smart_item_view_open === request) delete leaf._smart_item_view_open;
    }
  }

  static is_open(workspace) { return this.get_leaf(workspace)?.view instanceof this; }
  // instance
  get is_opening() { return Boolean(this.leaf?._smart_item_view_open); }
  getViewType() { return this.constructor.view_type; }
  getDisplayText() { return this.constructor.display_text; }
  getIcon() { return this.constructor.icon_name; }
  async onOpen() {
    this.app.workspace.onLayoutReady(() => Promise.resolve(this.initialize()).catch(console.error));
  }
  async initialize() {
    if (this._loaded === false || this.leaf.view !== this) return;
    const request = this.leaf._smart_item_view_open;
    if (request && request.view_type !== this.constructor.view_type) {
      delete this.leaf._smart_item_view_open;
    } else if (request?.ready) {
      delete this.leaf._smart_item_view_open;
      this.render_view_when_ready(request.params);
    }
    await this.render_mobile_status_bar();

    if (this.constructor.wait_for_env !== false) {
      const ready = await wait_for_env_to_load(this, { wait_for_states: ['loaded'] });
      if (ready === false) return;
    }

    this.container?.empty?.();
    this.register_plugin_events();
    this.app.workspace.registerHoverLinkSource(this.constructor.view_type, { display: this.getDisplayText(), defaultMod: true });
    this._smart_item_view_initialized = true;
    // Wait for the latest open unless a caller selected a newer target directly on the view.
    if (this.is_opening && !this._pending_render_params) {
      this._pending_render_params = {};
      return;
    }
    const render_params = this._pending_render_params;
    this._pending_render_params = undefined;
    this.render_view(render_params);
  }

  async render_mobile_status_bar() {
    if (!Platform.isMobile) return;
    if (!this.env?.smart_view) return;

    const status_bar_container = this.containerEl.querySelector('.status-bar-mobile')
      ?? this.containerEl.createDiv({ cls: 'status-bar-mobile' })
    ;
    status_bar_container.empty?.();
    const status_bar_item = status_bar_container.createDiv({ cls: 'status-bar-item' });

    try {
      const status_bar = await render_status_bar_component.call(this.env.smart_view, this.env);
      if (status_bar) status_bar_item.appendChild(status_bar);
    } catch (error) {
      console.error('Failed to render mobile Smart Env status bar', error);
    }
  }
  render_view_when_ready(params = {}) {
    if (!this._smart_item_view_initialized) {
      this._pending_render_params = params;
      return;
    }
    this._pending_render_params = undefined;
    return this.render_view(params);
  }
  register_plugin_events() { /* OVERRIDE AS NEEDED */ }
  render_view(params = {}) { throw new Error("render_view must be implemented in subclass"); }
  get container() { return this.containerEl.children[1]; }
  get env() { return this.plugin.env; }
  async open_settings(){
    await this.app.setting.open();
    await this.app.setting.openTabById(this.plugin.manifest.id);
  }
}
