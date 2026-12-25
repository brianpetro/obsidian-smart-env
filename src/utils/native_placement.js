import {
  is_action_scope_compatible,
  resolve_action_scope,
  run_action_entry,
} from 'smart-environment';

// Retire both register_actions_onload checks together when all supported plugins opt in.
// Keep the collection scope check even for placements marked before_load.
/** Before readiness, a native control can open a view or wait for its real scope. */
export function native_action_pending(plugin, entry, spec) {
  const state = plugin?.env?.state;
  return plugin?.register_actions_onload && state && state !== 'loaded'
    && !(spec.before_load && !entry.action_scope?.collection_key);
}

/** Check callbacks and menu construction never enter this path. */
export async function run_after_load(plugin, run) {
  const env = await plugin.ensure_loaded();
  if (env?.state !== 'loaded' || plugin.env !== env) return false;
  return run();
}

/**
 * Validate a whole batch before the plugin adds any commands or ribbons.
 * normalize() validates a descriptor and may supply matches(live_spec).
 * add() owns the native control and translates callbacks into run(args).
 * @param {object} plugin
 * @param {{field: string, source: string, noun?: string, normalize: Function, add: Function}} placement
 */
export function register_native_placements(plugin, placement) {
  const { env, app } = plugin;
  if (env?.plugin_states?.[plugin.manifest?.id] === 'deferred') return;
  const actions = env?.config?.actions;
  const { field, source, noun = source, normalize, add } = placement;
  const label = humanize(source);
  if (!is_object(actions)) {
    throw new Error(`${label} actions require converged env.config.actions.`);
  }

  const registry_key = `_registered_${source}_actions`;
  const registered = plugin[registry_key] ?? new Map();
  const pending = new Map();
  for (const [action_key, entry] of Object.entries(actions)) {
    const placements = entry?.[field];
    if (placements === undefined) continue;
    if (!is_object(placements)) {
      throw new TypeError(`Invalid ${field} export for action: ${action_key}`);
    }

    for (const [id, spec] of Object.entries(placements)) {
      if (!id.trim() || !is_object(spec)) throw new TypeError(`Invalid ${noun} spec: ${id}`);
      const identity = { plugin, action_key, [`${source}_id`]: id };
      if (!is_applicable(spec, { ...identity, env, app }, label, id)) continue;

      if (typeof entry.action !== 'function') throw new TypeError(`Action is not callable: ${action_key}`);
      validate_hooks(spec, source, id);
      const descriptor = normalize(id, spec, entry.display_name || humanize(action_key));
      const previous = pending.get(id)?.action_key ?? registered.get(id);
      if (previous !== undefined && previous !== action_key) {
        throw new Error(
          `Duplicate ${noun} '${id}' for actions '${previous}' and '${action_key}' in plugin '${plugin.manifest.id}'.`,
        );
      }

      if (registered.has(id)) continue;

      const run = create_callback(identity, { field, source, label, id, matches: descriptor.matches });
      pending.set(id, { action_key, descriptor, run });
    }
  }

  // Menu hotkeys read the command map. Commit each id only after its native add succeeds.
  plugin[registry_key] = registered;
  for (const [id, { action_key, descriptor, run }] of pending) {
    add(plugin, descriptor, run);
    registered.set(id, action_key);
  }
}

function is_applicable(spec, ctx, label, id) {
  if (typeof spec.register_when !== 'function') {
    throw new TypeError(`${label} register_when must be a function: ${id}`);
  }
  const applicable = spec.register_when(ctx);
  assert_synchronous(applicable, `${label} register_when must be synchronous: ${id}`);
  return applicable;
}

/**
 * Bind only the native identity. Startup can replace the environment,
 * placement hooks and exact scope before a check or click.
 */
function create_callback(identity, { field, source, label, id, matches }) {
  const { plugin, action_key } = identity;
  let revision = plugin.env.config_revision;
  let applicable = true;
  const event_source = `${source}:${plugin.manifest.id}:${id}`;
  const report_failure = error => console.error(`${label} action failed: ${id}`, error);

  return function run(args, captured) {
    if (plugin._loaded === false) return false;
    try {
      const { env, app } = plugin;
      const active = app?.plugins?.plugins?.[plugin.manifest.id];
      if (active && active !== plugin) return false;
      const entry = env?.config?.actions?.[action_key];
      const placements = entry?.[field];
      if (!is_object(placements) || !Object.hasOwn(placements, id)) return false;
      const spec = placements[id];
      if (!is_object(spec)) return false;
      if (matches && !matches(spec)) return false;
      // A new owner can change eligibility. Do not repeat registration hooks on warm checks.
      if (revision !== env.config_revision) {
        applicable = is_applicable(spec, { ...identity, env, app }, label, id);
        revision = env.config_revision;
      }
      if (!applicable) return false;
      validate_hooks(spec, source, id);

      const ctx = { ...identity, env, app, ...args };
      const params = captured ?? (typeof spec.params === 'function' ? spec.params(ctx) : spec.params ?? {});
      assert_synchronous(params, `${label} params must be synchronous: ${id}`);
      if (!is_object(params)) throw new TypeError(`${label} params must be an object: ${id}`);

      if (native_action_pending(plugin, entry, spec)) {
        if (env.state !== 'init' && env.state !== 'loading') return false;
        if (typeof plugin.ensure_loaded !== 'function') return false;
        if (args.checking) return true;
        // Recheck the live placement after the load, preserving the original input.
        void run_after_load(plugin, () => run(args, params)).catch(report_failure);
        return true;
      }

      const early = plugin.register_actions_onload && env.state && env.state !== 'loaded';
      const scope = early ? env : spec.get_scope
        ? spec.get_scope({ ...ctx, params })
        : resolve_action_scope(env, action_key, entry, params);
      assert_synchronous(scope, `${label} get_scope must be synchronous: ${id}`);
      if (!is_action_scope_compatible(env, entry.action_scope, scope)) return false;

      const available = spec.when ? spec.when({ ...ctx, params, scope }) : true;
      assert_synchronous(available, `${label} when must be synchronous: ${id}`);
      if (!available) return false;
      if (args.checking) return true;

      // Obsidian asks whether the placement is available, even if the action fails.
      try {
        const result = run_action_entry(scope, action_key, params, { event_source });
        if (typeof result?.catch === 'function') void result.catch(report_failure);
      } catch (error) {
        report_failure(error);
      }
      return true;
    } catch (error) {
      if (!args.checking) console.error(`${label} action unavailable: ${id}`, error);
      return false;
    }
  };
}

function validate_hooks(spec, source, id) {
  if (spec.before_load !== undefined && typeof spec.before_load !== 'boolean') {
    throw new TypeError(`Invalid ${source} before_load: ${id}`);
  }
  if (spec.params !== undefined && typeof spec.params !== 'function' && !is_object(spec.params)) {
    throw new TypeError(`Invalid ${source} params: ${id}`);
  }
  if (spec.get_scope !== undefined && typeof spec.get_scope !== 'function') {
    throw new TypeError(`Invalid ${source} get_scope: ${id}`);
  }
  if (spec.when !== undefined && typeof spec.when !== 'function') {
    throw new TypeError(`Invalid ${source} when: ${id}`);
  }
}

function assert_synchronous(value, message) {
  if (value && typeof value.then === 'function') {
    // Report the synchronous contract error once, even if the hook rejects.
    void Promise.resolve(value).catch(() => {});
    throw new TypeError(message);
  }
}

function humanize(key) {
  return key.split('_').filter(Boolean)
    .map(part => part.slice(0, 1).toUpperCase() + part.slice(1)).join(' ');
}

function is_object(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}
