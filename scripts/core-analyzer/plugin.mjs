import process from 'node:process'
import assert from 'node:assert/strict'
import { readFileSync as read, realpathSync as realpath, statSync as stat } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { ESLint } from 'eslint'
import ts from 'typescript'

const cwd = process.cwd()
const manifest = JSON.parse(read('manifest.json', 'utf8'))
assert.equal(manifest.id, basename(cwd).replace(/-obsidian$/, ''), 'Unexpected plugin manifest')
assert.match(manifest.minAppVersion, /^\d+\.\d+\.\d+$/, 'Missing or invalid minAppVersion')
const slash = value => value.replaceAll('\\', '/')
const local = path => slash(relative(cwd, path))
const describe = d => ts.flattenDiagnosticMessageText(d.messageText, ' ')
const config = ts.getParsedCommandLineOfConfigFile(join(cwd, 'tsconfig.json'), {}, {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic(d) { throw Error(describe(d)) },
})
assert.deepEqual(config.errors.map(describe), [])
assert(!config.options.noCheck && !config.options.skipLibCheck, 'Keep plugin declaration checks active')
for (const option of ['allowJs', 'checkJs', 'noEmit', 'strictNullChecks', 'strictBindCallApply']) {
  assert.equal(config.options[option], true, option + ' must be enabled')
}

// Discover production files independently so a bad include or ignore never looks like progress.
const files = ts.sys.readDirectory(cwd, ['.js', '.ts'],
  ['**/test/**', '**/tests/**', '**/test_support/**', '**/__tests__/**', '**/*.test.js', '**/*.spec.js'],
  ['src/**/*', 'migrations/**/*', 'index.js', 'smart_env.config.js']).map(local).sort()
const project_files = config.fileNames.map(local).filter(file => /\.[jt]s$/.test(file)).sort()
assert.deepEqual(project_files, files, 'Unexpected tsconfig coverage in ' + basename(cwd))
assert(files.includes('src/main.js') && files.includes('smart_env.config.js'), 'Missing production entry')
if (basename(cwd) === 'smart-lookup-obsidian') assert(files.includes('index.js'))

const entry = join(cwd, 'src/main.js')
for (const name of ['smart-types', 'jsbrains/smart-types', 'obsidian', 'obsidian-smart-env']) {
  const resolved = ts.resolveModuleName(name, entry, config.options, ts.sys).resolvedModule
  const expected = {
    obsidian: '../node_modules/obsidian/obsidian.d.ts',
    'obsidian-smart-env': '../obsidian-smart-env/index.js',
  }[name] || '../jsbrains/smart-types/dist/index.d.ts'
  assert(resolved, 'Unresolved package ' + name)
  assert.equal(realpath(resolved.resolvedFileName), realpath(expected), 'Wrong type target for ' + name)
}

const issues = Object.fromEntries(files.map(file => [file, []]))
const lines = new Map()
function record(file, line, column, severity, code, message) {
  if (!lines.has(file)) lines.set(file, read(file, 'utf8').split(/\r?\n/))
  const source = lines.get(file)[line - 1]?.trim() || ''
  const normalized = slash(message.replaceAll('\r\n', '\n')).replaceAll(slash(resolve(cwd, '..')) + '/', '')
    .replaceAll(slash(import.meta.dirname) + '/', '')
  issues[file].push({ line, column, severity, code, message: normalized, source })
}

const program = ts.createProgram(config.fileNames, config.options)
const api = realpath('../node_modules/obsidian/obsidian.d.ts')
assert(program.getSourceFiles().some(file => file.fileName.endsWith('obsidian.d.ts') &&
  realpath(file.fileName) === api), 'The program must load the Obsidian API')
// Wildcard declarations describe the loaders but cannot tell if an asset is missing.
for (const file of files) {
  const source = program.getSourceFile(resolve(file))
  assert(source, 'Missing TypeScript input ' + file)
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
    const path = statement.moduleSpecifier.text
    if (/^\..*\.(css|md)$/.test(path)) {
      assert(stat(resolve(dirname(file), path)).isFile(), 'Missing asset ' + path + ' in ' + file)
    }
  }
}
for (const d of ts.getPreEmitDiagnostics(program)) {
  if (!d.file) throw Error(describe(d))
  const file = local(d.file.fileName)
  if (!file.startsWith('../') && !Object.hasOwn(issues, file)) throw Error('Untracked plugin input ' + file)
  if (!Object.hasOwn(issues, file)) continue
  const pos = d.file.getLineAndCharacterOfPosition(d.start ?? 0)
  record(file, pos.line + 1, pos.character + 1, 'typescript', 'TS' + d.code, describe(d))
}

const eslint = new ESLint({ cwd })
assert(await eslint.isPathIgnored('main.js'), 'Generated bundle must be ignored')
for (const file of files) {
  const effective = await eslint.calculateConfigForFile(file)
  assert(effective, 'Missing ESLint coverage for ' + file)
  const parser = effective.languageOptions.parserOptions
  assert(parser.projectService && parser.tsconfigRootDir === cwd, 'Wrong parser project for ' + file)
  const rules = effective.rules
  const promise = rules['obsidianmd/no-misused-promises']?.[0]
    ? 'obsidianmd/no-misused-promises' : '@typescript-eslint/no-misused-promises'
  for (const rule of [promise, 'obsidianmd/no-unsupported-api', '@typescript-eslint/no-floating-promises',
    '@typescript-eslint/await-thenable', '@typescript-eslint/no-deprecated',
    ...['argument', 'assignment', 'call', 'member-access', 'return'].map(name => '@typescript-eslint/no-unsafe-' + name)]) {
    assert(rules[rule]?.[0], 'Inactive rule ' + rule + ' in ' + file)
  }
}
const results = await eslint.lintFiles(files)
assert.deepEqual(results.map(result => local(result.filePath)).sort(), files, 'Incomplete ESLint run')
for (const result of results) {
  const file = local(result.filePath)
  for (const item of result.messages) {
    if (item.fatal || !item.ruleId) throw Error(file + ' ' + item.message)
    record(file, item.line, item.column, item.severity === 2 ? 'errors' : 'warnings', item.ruleId, item.message)
  }
}
console.log(JSON.stringify(issues))
