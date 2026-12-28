# Core plugin type checks

Run this check against the same sibling source revisions when comparing results. The reference uses the December 26, 2026 no-dist snapshot with the two verified Connections checkout differences. The obsolete HTML empty-state helper is absent and the current Markdown helper supplies the message. The three application repositories retain their JavaScript, JSDoc, esbuild and AVA workflows. Phase 3A.1 changes the Connections display migration and Smart Context UI. Dependencies, release workflows, manifests and analyzer settings are unchanged.

## Reproduce the baseline

The JSDoc update applies to the native-selector Phase 3A.1 release. Merge the changed files under `~/Documents/`. Keep `jsbrains`, `obsidian-smart-env`, `smart-connections-obsidian`, `smart-context-obsidian` and `smart-lookup-obsidian` in the same parent folder. The update preserves the native release's `baseline.json` byte for byte. Its SHA-256 is `322f538f63c750baadc28db63186b54022692387f69c919f19248f5d6db266d5`.

If starting from Phase 2, use the full Phase 2 to JSDoc package. It includes the migration, tree changes and baseline from the native release. The first experimental Phase 3A.1 release also installed `context_dom.js` and `context_dom.test.js` in `smart-context-obsidian/src/utils/`. Remove those two obsolete files if left over from that release.

With the analyzer dependencies installed, run `npm test` from this directory. The expected total is 364 TypeScript diagnostics across 151 inputs. Review any differences before refreshing the baseline.

For a clean install use Node 24 and npm 11. The reference run used Node 24.24.0 and npm 11.21.3. These commands work in PowerShell as well as POSIX shells.

```sh
cd ~/Documents/obsidian-smart-env/scripts/core-analyzer
npm ci --ignore-scripts
npm test
```

Only this private development package needs installation. Use its lockfile. The checker uses a writable system temporary directory, copies the selected sources, links the sibling packages, builds declarations there and removes the copy on exit. Each plugin has its own process because the Obsidian lint plugin reads the manifest from the working directory. The host's default ESLint profile still serves existing consumers. The three selected plugins opt in through their own config files.

**Passing means that the inventory and findings match the reviewed baseline.** A new failure and a genuine improvement both require review. A baseline refresh fails if a declaration or consumer check fails. Missing inputs, a broken config, an ignored entry point, a failed declaration build or a fatal parser error stop the run. Those failures cannot be accepted by updating the snapshot.

| Command from this directory | Use |
|---|---|
| `npm test` | Compare the entire baseline. List missing, added and changed inputs and diagnostic count changes by rule. Exit nonzero on differences. |
| `npm run --silent report > core-findings.json` | Inspect the current findings, including file, line, column, source, severity and rule or compiler code. Capture a copy before editing for comparison. The report is local and includes source excerpts. |
| `npm run baseline` | Explicitly replace `baseline.json` after reviewing the before and after reports. Rerun `npm test` and commit the reviewed change with its cause. |

Do not automate the refresh in CI. A per-file entry is `[0]` for no findings or `[count, sha256]` for a sorted list of diagnostic severity, code, normalized message and trimmed source line. This catches same-count replacements with different evidence and tolerates line shifts. The shared checks record member and consumer results separately.

## Phase 3A.1 results with native selectors

| Plugin | Checked files before / after | TypeScript before / after | ESLint errors before / after | Warnings before / after |
|---|---:|---:|---:|---:|
| Connections | 67 / 67 | 160 / 142 | 47 / 47 | 2,544 / 2,521 |
| Context | 66 / 66 | 324 / 203 | 21 / 21 | 2,804 / 2,784 |
| Lookup | 18 / 18 | 19 / 19 | 9 / 9 | 18 / 18 |
| **Total** | **151 / 151** | **503 / 364** | **77 / 77** | **5,366 / 5,323** |

All 151 original inputs remain. The shared declaration check still covers 33 members with zero failures and zero consumer diagnostics. No new TypeScript findings or lint errors appeared.

| Owner | Affected file | TypeScript removed |
|---|---|---:|
| Connections migration | `migrations/migrate_connections_display_settings.js` | 18 |
| Context, under `src/components/smart-context/` | `builder_view_header.js` | 52 |
| Context | `list_item.js` | 38 |
| Context | `builder.js` | 20 |
| Context | `list.js` | 5 |
| Context | `builder_tree.js` | 5 |
| Context | `rules_list.js` | 1 |

Each migration row has three string keys followed by a boolean. Keeping those types separate prevents the boolean from being inferred as an index. The layout defaults, precedence and cleanup order are unchanged.

### JSDoc revision

The five Context components use native selectors and keep the original selector strings. A nullable JSDoc annotation tells the checker which control the component's own HTML renders. The 11 optional dashboard controls are constants again. Nested delete buttons can be undefined when their parent is absent. Event handlers, icon calls and required groups handle absence where it matters. No selector wrapper or shared HTML tag predicate remains.

The description editor and the New Context action still validate the first match and its namespace before binding. The first fails if the required textarea is invalid and the second skips an invalid optional button. The remaining controls trust the component's markup. Missing required groups still throw, with a group-level message. An unexpected tag on an otherwise present control is no longer universally rejected. Keep the JSDoc and `src/components/smart-context/markup.test.js` in sync when changing the templates. This is a test-time check for first-party markup, unsuitable for untrusted HTML.

In this revision all 5,764 recorded findings match the native-selector baseline by plugin, file, severity, rule or compiler code, normalized message and trimmed source line, including repetitions. The production inventory, dependency versions, shared contract results, and registered rules are unchanged. The local test run passed 103 Smart Context AVA tests with host stubs, 26 Connections migration tests and 28 independent behavior comparisons. This did not run the Obsidian desktop app.

Across the two plugins, 45 prior lint warning fingerprints disappeared and two appeared. One is the existing header replacement warning on a changed line in `builder.js`. One exposes the untyped settings argument in `smart-connections-obsidian/src/collections/connections_lists.js`. The net reduction of 43 comprises 24 unsafe member accesses, 11 calls, seven assignments and one argument. These warnings overlap the compiler findings and should be counted separately.

### Community review

This baseline is a local comparison. Obsidian applies its own [scanner rules and severity levels](https://github.com/obsidianmd/eslint-plugin/blob/master/docs/configuration.md#community-plugin-scanner-configuration). Type-aware checks can use the JavaScript project's configuration and JSDoc when dependencies resolve. The newest review layer enables unsafe-operation warnings that older layers may skip. The 139 fewer TypeScript diagnostics do not imply 139 fewer hosted findings.

The [Core scanner plan](SCANNER-PLAN.md) orders the remaining work by review risk and lists the affected files. Start with Obsidian's **Review branch** preview and the three `no-unsanitized/property` sites in Connections. Those repairs are a separate change with a separately reviewed baseline.

## Phase 2 results

TypeScript used to emit just an open dictionary for five types. For example, the declaration allowed a numeric item key and failed to describe the function that installs the environment getter. Declaring named fields inside each dictionary keeps extension keys while making those errors visible to the compiler. No executable plugin code changed.

| Shared check | Windows reference | Phase 2 |
|---|---:|---:|
| Missing or incorrectly optional members | 33 of 33 | 0 of 33 |
| Invalid examples silently accepted | 6 | 0 |
| Callback parameters missing an inferred type | 1 | 0 |
| Public type and value names | 351 | 351 |

The compiler now accepts valid extensions, nullable scores, cleared output schemas and disabled tools. A dynamic action lookup can return `undefined`, so check that a handler exists before calling it. Strict examples exercise both package entry points. A separate JavaScript consumer checks the real Connections and Lookup action modules and their registration without executing a plugin.

| Core plugin | Files | TypeScript before / after | ESLint errors before / after | Warnings before / after |
|---|---:|---:|---:|---:|
| Connections | 67 | 166 / 160 | 47 / 47 | 2,551 / 2,544 |
| Context | 66 | 332 / 324 | 21 / 21 | 2,826 / 2,804 |
| Lookup | 18 | 19 / 19 | 9 / 9 | 18 / 18 |
| **Total** | **151** | **517 / 503** | **77 / 77** | **5,395 / 5,366** |

The same 145 handwritten JavaScript files, three generated registries and three declaration files were checked. Findings changed in seven Connections files and six Context files. All 29 removed warnings concerned unsafe calls (21), member access (5) or assignments (3). No lint rules changed.

By file, position and compiler code, 23 former TypeScript diagnostics disappeared and nine surfaced. Six flag possibly unavailable services or configuration. Three occur in `smart-context-obsidian/src/actions/context/open_copy_depth_selector.js`, where the shared modal constructor cannot describe the plugin's argument or `open()` method. The TS2339 count fell from 278 to 262. Counts from different tools can overlap.

Separate JSBrains checks went from 42 to 44 for Collections, 46 to 48 for Contexts and 52 to 55 for Entities. These projects include overlapping sources. Deduplicating by file, position and code gives **56 to 59** across all three. Named fields exposed assumptions about initialization, class versus configuration records and settings. The checks use the locked TypeScript compiler with each package's `tsconfig.checkjs.json`. They are outside the Core totals and `npm test`.

## Interpreting the analyzer

The local check uses the JSBrains compiler line (TypeScript 5.9.3), the host's ESLint 9.39.4 and Obsidian lint plugin 0.3.0, typescript-eslint 8.77.0, globals 17.15.1 and Obsidian 1.16.0 declarations. Each manifest currently specifies 1.8.7 as its minimum. Keep the host's older lint version pinned for this comparison and review upgrades as separate baseline changes. The shared profile selects Obsidian's promise rule when available and uses typescript-eslint's rule on 0.3.0.

The checker confirms project coverage, effective typed rules, host and API resolution, and that both `smart-types` and `jsbrains/smart-types` resolve to the same fresh declaration entry. It uses sibling JSBrains sources and the API's CodeMirror peers. The plugin manifests still use a pinned Git revision of JSBrains, and Connections declares different CodeMirror versions. Lookup's ambient declarations can still shadow the actual host exports even when a physical module resolves correctly.

Use this result for source comparisons. A standalone plugin install, release build, actual Obsidian community scan and runtime tests remain separate checks. No part of this tool submits or publishes a plugin.

## Type ownership decision

The package that enforces a rule owns it. Portable contracts belong in JSBrains. Host and plugin implementations can add guarantees when they actually establish them.

| Boundary | Owner and decision |
|---|---|
| Collection records and environment (2 + 9) | `jsbrains/smart-types/smart-collections.js` describes input records and startup. The getter is required. A persisted key, class name and later services are optional. Listeners receive the full event bus payload, including `attention`. |
| Schema and raw action exports (5 + 10) | `jsbrains/smart-types/smart-actions.js` describes recursive schemas and module exports. The loader owns configured action records. A mixed registry needs the specific tool's request and result types before calling its projectors. |
| Bound action names (7) | Connections owns the names in `smart-connections-obsidian/src/actions/connections-list/`. JSBrains binds and looks them up. Keep the existing `ConnectionsActions` export in `jsbrains/smart-types/smart-connections.js` for compatibility. No reverse dependency on a plugin. |
| Host integration | `obsidian-smart-env` owns lifecycle, shared views and the Lookup list implementation. Its lookup request projector now reuses the return type of its own normalizer. Use Obsidian's native App, Editor, Menu and Workspace types at this layer. |
| Plugin-specific behavior | Each plugin owns its UI state, commands and any stronger guarantees it can prove. Keep the Context modal signature with its implementation. Move shared names only after real consumers have migrated. |

### Follow-up order

Use [SCANNER-PLAN.md](SCANNER-PLAN.md) for the current sequence. Review evidence, severity, package ownership and behavior determine priority. Keep Smart Templates, Pro and embedding implementation changes outside this work.
