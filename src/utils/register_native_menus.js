import { parseLinktext, requireApiVersion, TFile, TFolder } from 'obsidian';
import { build_native_menu, collect_native_menus } from './menu_actions.js';

/**
 * One subscription per declared obsidian:<workspace event> on the loaded
 * environment. A plugin owns its placements, never another plugin's listener.
 */
export function register_native_menus(env) {
  if (env._native_menus_teardown) return env._native_menus_teardown;
  const { workspace, metadataCache: cache } = env.obsidian_app;
  const menus = collect_native_menus(env);
  const refs = new Map();
  const owners = new Set();
  const snapshots = new WeakMap();

  function remove(event) {
    menus.get(event).clear();
    workspace.offref(refs.get(event));
    refs.delete(event);
  }

  function teardown() {
    for (const event of refs.keys()) remove(event);
    delete env._native_menus_teardown;
  }

  try {
    for (const [event, entries] of menus) {
      if (event === 'link-menu' && (!requireApiVersion?.('1.16.1') || !cache?.getFirstLinkpathDest)) continue;
      // Newer workspace events may not be in the installed Obsidian typings.
      const events = /** @type {import('obsidian').Events} */ (workspace);
      refs.set(event, events.on(event, (menu, ...args) => {
        if (env.global_ref.smart_env !== env) return;
        const native = get_native_context(env, snapshots, menu, event, args);
        if (native) build_native_menu(env, 'obsidian:' + event, menu, entries, native);
      }));
      for (const { plugin } of entries) {
        if (plugin) owners.add(plugin);
      }
    }

    // One owner can unload while the rest of the environment stays active.
    for (const plugin of owners) {
      plugin.register(() => {
        for (const event of refs.keys()) {
          const entries = menus.get(event);
          for (const entry of entries) {
            if (entry.plugin === plugin) entries.delete(entry);
          }
          if (!entries.size) remove(event);
        }
      });
    }
  } catch (error) {
    teardown();
    throw error;
  }
  env._native_menus_teardown = teardown;
  return teardown;
}

/** File and link events may describe the same menu in either order. */
function get_native_context(env, snapshots, menu, event, args) {
  const [target, origin, ...context] = args;
  if (event === 'editor-menu') return { editor: target, editor_ctx: origin };
  if (event === 'files-menu') {
    if (!Array.isArray(target) || origin === 'sync-history' || origin === 'breadcrumb') return;
    return { files: target, source: origin };
  }
  if (event !== 'file-menu' && event !== 'link-menu') return { args };

  // link-menu supplies an originating note path, an optional leaf and a source.
  const source = event === 'file-menu' ? origin : context.find(value => typeof value === 'string');
  if (source === 'sync-history') return;
  if (event === 'file-menu' && target instanceof TFolder) return { folder: target, source };
  if (source === 'breadcrumb') return;

  let snapshot = snapshots.get(menu);
  if (!snapshot) {
    snapshot = {};
    snapshots.set(menu, snapshot);
    // Cache hits and misses for synchronous dispatch only, never for clicks.
    queueMicrotask(() => snapshots.delete(menu));
  }

  const { vault, metadataCache: cache } = env.obsidian_app;
  let file = target;
  const native = { source };
  if (event === 'link-menu') {
    if (typeof target !== 'string' || typeof origin !== 'string') return;
    if (snapshot.link?.text !== target || snapshot.link.origin !== origin) {
      const path = get_link_path(target);
      if (!path || (!origin && /^\.{1,2}\//.test(path))) return;
      snapshot.link = { text: target, origin, path, file: cache.getFirstLinkpathDest(path, origin) };
    }
    const { path } = snapshot.link;
    file = snapshot.link.file;
    native.link_path = path;
    native.source_path = origin;
    if (!file) {
      native.is_current = () => !cache.getFirstLinkpathDest(path, origin);
      return native;
    }
  }

  if (!(file instanceof TFile) || !file.path) return;
  const path = file.path;
  if (snapshot.file !== file || snapshot.path !== path) {
    snapshot.file = file;
    snapshot.path = path;
    snapshot.live = vault.getAbstractFileByPath(path) === file;
    snapshot.source = undefined;
  }
  if (!snapshot.live) return;
  native.file = file;
  native.is_current = () => file.path === path && vault.getAbstractFileByPath(path) === file;
  // File-only placements work independently of indexing. Share a single
  // source read, including misses, only for placements that request one.
  native.get_source = () => {
    const sources = env.smart_sources;
    if (snapshot.source === undefined || snapshot.sources !== sources) {
      snapshot.sources = sources;
      snapshot.source = read_source(sources, path);
    }
    const target = snapshot.source;
    if (!target) return null;
    return {
      ...native,
      source_item: target.item,
      is_current() {
        if (!native.is_current() || env.smart_sources !== sources) return false;
        const current = read_source(sources, path);
        return Boolean(current && (!target.item || current.item === target.item));
      },
    };
  };
  return native;
}

/** A known miss can still seed a supported path. A stale or excluded item cannot. */
function read_source(sources, path) {
  const item = sources?.get?.(path) ?? null;
  if (item && (item.key !== path || item.deleted || item.is_gone)) return null;
  // SmartSource.excluded already consults the filesystem.
  if (item?.excluded ?? sources?.fs?.is_excluded?.(path)) return null;
  return { item };
}

/** Drop wiki display text before passing the internal link to Obsidian. */
function get_link_path(link_text) {
  const text = link_text.trim().replace(/^!?\[\[(.*)\]\]$/, '$1');
  const target = text.split('|', 1)[0].trim();
  if (!target || /^(?:[a-z][a-z\d+.-]*:|\/\/|\^)/i.test(target) || /[\[\]\r\n]/.test(target)) return '';
  const path = parseLinktext(target).path.trim();
  if (/(?:^|\/)\.{0,2}$/.test(path)) return '';
  return path;
}
