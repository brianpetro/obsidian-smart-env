import { writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const expected = {
  CollectionItemData: 'key class_name',
  CollectionEnv: 'create_env_getter config opts settings collections events data_fs init_module smart_settings',
  JsonSchemaObject: 'type properties required description default',
  SmartActionModule: 'default description instruction input_schema output_schema settings_config openapi tool pre_processes post_processes',
  ConnectionsActions: 'connections_list_pre_process connections_list_refresh connections_list_toggle_expanded connections_list_send_to_context connections_list_copy_as_links connections_list_open_settings connections_list_open_help',
}
const samples = [
  "import type { CollectionItemData, CollectionEnv, JsonSchemaObject, SmartActionModule, ConnectionsActions } from 'jsbrains/smart-types'",
  "const ok_item: CollectionItemData = { key: 'a', extra: 1 }",
  'const ok_env: CollectionEnv = { create_env_getter(target) {} }',
  "const ok_schema: JsonSchemaObject = { type: ['number', 'null'], required: ['score'] }",
  'const ok_module: SmartActionModule = { tool: false }',
  'declare const actions: ConnectionsActions',
  "if (typeof actions.connections_list_refresh === 'function') actions.connections_list_refresh()",
  '// @ts-expect-error A key must be a string',
  'const bad_item: CollectionItemData = { key: 4 }',
  '// @ts-expect-error Even a bootstrap environment provides a getter',
  'const missing_getter: CollectionEnv = {}',
  '// @ts-expect-error Required schema names must be strings',
  'const bad_schema: JsonSchemaObject = { required: [3] }',
  '// @ts-expect-error An action handler is callable',
  'const bad_module: SmartActionModule = { default: 5 }',
  '// @ts-expect-error An optional named action must be narrowed',
  'actions.connections_list_refresh()',
  '// @ts-expect-error An arbitrary action key can be absent',
  "actions['missing_key']()",
  // Exercise the standalone package too. Keep extension keys open without losing known fields.
  "import type * as Shared from 'smart-types'",
  "const persisted: Shared.CollectionItemData = { ...ok_item, class_name: 'Note', metadata: true }",
  'const key: string | undefined = persisted.key',
  "const initial: Shared.CollectionEnv = { ...ok_env, plugin_state: {} }",
  "initial.events?.emit('notice', { level: 'attention', link: 'note' })",
  '// @ts-expect-error The bus can be absent during construction',
  "initial.events.emit('notice')",
  '// @ts-expect-error A persisted class name is a string',
  'const bad_class: Shared.CollectionItemData = { class_name: 42 }',
  '// @ts-expect-error Nested schemas must validate their own required names',
  'const bad_nested: Shared.JsonSchemaObject = { properties: { result: { required: [1] } } }',
  "const raw: Shared.SmartActionModule = { default: params => params.query, input_schema: { properties: { score: ok_schema } }, output_schema: null, tool: false, version: 1 }",
  '// @ts-expect-error Pre-processors must be callable',
  'const bad_hook: Shared.SmartActionModule = { pre_processes: { validate: false } }',
  "const bound: Shared.ConnectionsActions = { connections_list_refresh() {}, extra() {} }",
  "bound.connections_list_refresh?.()",
  '// @ts-expect-error An action entry is a bound function, not a registry record',
  'const unbound: Shared.ConnectionsActions = { connections_list_refresh: { action() {} } }',
]

// Exercise actual JavaScript exports without executing actions or loading Obsidian.
const action_samples = [
  '// @ts-check',
  "import * as connections from './smart-connections-obsidian/src/actions/connections-list/get_results.js'",
  "import * as lookup from './obsidian-smart-env/src/actions/lookup-list/get_results.js'",
  "import * as query from './smart-lookup-obsidian/src/actions/lookup-list/query.js'",
  "/** @typedef {Parameters<typeof connections.project_connections_list_request>[0]} ConnectionsRequest */",
  "/** @type {import('jsbrains/smart-types').SmartActionModule<ConnectionsRequest, object[]>} */",
  'const connections_module = connections',
  "/** @type {import('smart-types').SmartActionModule<{query?: string, include_content?: boolean}, object[]>} */",
  'const lookup_module = lookup',
  "/** @type {import('smart-types').SmartActionsOptions} */",
  'const registry = { default_actions: { connections, lookup, query } }',
  '// @ts-expect-error A Connections request needs a source key',
  'const missing_key = /** @satisfies {ConnectionsRequest} */ ({ limit: 5 })',
]

// These strict consumer examples live only in the isolated analysis directory.
export function check_contracts(root) {
  const message = d => ts.flattenDiagnosticMessageText(d.messageText, ' ')
  const index_file = join(root, 'jsbrains/smart-types/dist/index.d.ts')
  const consumer_file = join(root, 'consumer.ts')
  write(consumer_file, samples.join('\n'))
  const options = {
    strict: true, noEmit: true, types: [], skipLibCheck: false,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022,
  }
  const program = ts.createProgram([index_file, consumer_file], options)
  const checker = program.getTypeChecker()
  const barrel = checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(index_file)))
  const failures = []
  let checked = 0
  for (const [name, fields] of Object.entries(expected)) {
    const symbol = barrel.find(entry => entry.name === name)
    if (!symbol) throw Error('Missing export ' + name)
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    const shape = checker.getDeclaredTypeOfSymbol(target)
    for (const key of fields.split(' ')) {
      checked++
      const member = checker.getPropertyOfType(shape, key)
      if (!member) failures.push(name + '.' + key + ' missing')
      else if (Boolean(member.flags & ts.SymbolFlags.Optional) !== (key !== 'create_env_getter')) {
        failures.push(name + '.' + key + ' optionality mismatch')
      }
    }
  }
  const action_file = join(root, 'action-consumer.js')
  write(action_file, action_samples.join('\n'))
  const actions = ts.createProgram([action_file], { ...options, allowJs: true })
  // Check the declaration graph in full. The plugin runs own diagnostics inside imported JS.
  const diagnostics = [
    ...consumer_diagnostics(program, consumer_file, samples),
    ...consumer_diagnostics(actions, action_file, action_samples, true),
  ]
  return { barrel_names: barrel.length, checked, failures, diagnostics }

  function consumer_diagnostics(project, file, lines, consumer_only = false) {
    // TypeScript normalizes Windows paths. Match the compiler's source object instead of path strings.
    const consumer = project.getSourceFile(file)
    if (!consumer) throw Error('Missing strict consumer input')
    return ts.getPreEmitDiagnostics(project, consumer_only ? consumer : undefined).map(d => {
      const diagnostic = { code: d.code, message: message(d) }
      if (d.file === consumer && d.start != null) {
        const line = consumer.getLineAndCharacterOfPosition(d.start).line
        return { ...diagnostic, example: lines[line] }
      }
      return diagnostic
    })
  }
}
