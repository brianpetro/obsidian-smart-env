import process from 'node:process'
import assert from 'node:assert/strict'
import { execFileSync as run } from 'node:child_process'
import { createHash as create_hash } from 'node:crypto'
import {
  cpSync as copy, mkdirSync as mkdir, mkdtempSync as make_temp,
  readFileSync as read, readdirSync as list, rmSync as remove,
  symlinkSync as link, writeFileSync as write,
} from 'node:fs'
import { createRequire as create_require } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { isDeepStrictEqual as equal } from 'node:util'
import { check_contracts } from './contracts.mjs'

const here = import.meta.dirname
const sources = resolve(here, '../../..')
const baseline = join(here, 'baseline.json')
const plugins = ['smart-connections-obsidian', 'smart-context-obsidian', 'smart-lookup-obsidian']
const read_json = file => JSON.parse(read(file, 'utf8'))
const tools = read_json(join(here, 'package.json')).devDependencies
const mode = process.argv[2]
assert([undefined, '--report', '--update'].includes(mode), 'Use npm test, npm run report or npm run baseline.')

// Use sibling sources, never stale dist files, installed plugin copies or a developer's ambient types.
function prepare(root) {
  const excluded = new Set(['node_modules', 'dist', 'coverage', '♻️', 'images', 'assets'])
  for (const repo of ['jsbrains', 'obsidian-smart-env', ...plugins]) {
    copy(join(sources, repo), join(root, repo), {
      recursive: true,
      filter: path => path !== here && !excluded.has(basename(path)) && !basename(path).startsWith('.'),
    })
  }
  const modules = join(root, 'node_modules')
  mkdir(modules)
  for (const name of Object.keys(tools)) {
    const actual = read_json(join(here, 'node_modules', name, 'package.json')).version
    assert.equal(actual, tools[name], 'Run npm ci --ignore-scripts to install the locked tools.')
    link(join(here, 'node_modules', name), join(modules, name), 'junction')
  }
  link(join(here, 'node_modules', '@codemirror'), join(modules, '@codemirror'), 'junction')
  for (const name of ['jsbrains', 'obsidian-smart-env']) {
    link(join(root, name), join(modules, name), 'junction')
  }
  const brains = join(root, 'jsbrains')
  for (const entry of list(brains, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('smart-')) continue
    link(join(brains, entry.name), join(modules, entry.name), 'junction')
  }
  link(join(brains, 'smart-fs'), join(modules, 'smart-file-system'), 'junction')
  run(process.execPath, [create_require(import.meta.url).resolve('typescript/bin/tsc'),
    '-p', 'jsbrains/smart-types/tsconfig.json'], { cwd: root, stdio: ['ignore', 2, 2] })
}

// Compare multisets per file. Moving a line should not change the baseline.
// A new error replacing another with the same diagnostic code should.
function summarize(files) {
  const result = { typescript: 0, errors: 0, warnings: 0, by_code: {}, files: {} }
  for (const [file, issues] of Object.entries(files)) {
    const keys = issues.map(({ code, severity, message, source }) => {
      result[severity]++
      result.by_code[code] = (result.by_code[code] || 0) + 1
      return JSON.stringify([severity, code, message, source])
    }).sort()
    result.files[file] = keys.length
      ? [keys.length, create_hash('sha256').update(keys.join('\n')).digest('hex')]
      : [0]
  }
  return result
}

function measure(root) {
  const contracts = check_contracts(root)
  const results = { tools, contracts, plugins: {} }
  for (const plugin of plugins) {
    // Obsidian's ESLint plugin reads the manifest from cwd at import time.
    const files = JSON.parse(run(process.execPath, [join(here, 'plugin.mjs')], {
      cwd: join(root, plugin), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    }))
    const { minAppVersion } = read_json(join(root, plugin, 'manifest.json'))
    results.plugins[plugin] = mode === '--report' ? files : { minAppVersion, ...summarize(files) }
  }
  return results
}

const root = make_temp(join(tmpdir(), 'smart-core-'))
try {
  prepare(root)
  const actual = measure(root)
  if (mode === '--report') {
    console.log(JSON.stringify(actual, null, 2))
  } else {
    const { contracts } = actual
    console.log('Shared declarations:', contracts.checked, 'members checked,', contracts.failures.length,
      'member failures,', contracts.diagnostics.length, 'consumer diagnostics')
    for (const [plugin, result] of Object.entries(actual.plugins)) {
      console.log(plugin, Object.keys(result.files).length, 'files,', result.typescript,
        'TS diagnostics,', result.errors, 'lint errors,', result.warnings, 'lint warnings')
    }
    if (mode === '--update') {
      assert.equal(contracts.failures.length + contracts.diagnostics.length, 0,
        'Shared contract checks failed. Inspect npm run --silent report before updating the plugin baseline.')
      write(baseline, JSON.stringify(actual, null, 2) + '\n')
      console.log('Baseline written. Review every change before committing.')
    } else {
      const expected = read_json(baseline)
      if (equal(actual, expected)) {
        console.log('Matches the recorded baseline. Outstanding diagnostics are listed above.')
      } else {
        // Report independent differences together, even when shared contracts also changed.
        process.exitCode = 1
        if (!equal(actual.tools, expected.tools)) console.error('Analyzer versions changed')
        if (!equal(actual.contracts, expected.contracts)) console.error('Shared declaration results changed')
        for (const plugin of new Set([...Object.keys(expected.plugins), ...plugins])) {
          const before = expected.plugins[plugin]
          const after = actual.plugins[plugin]
          if (equal(before, after)) continue
          if (!before || !after) {
            console.error(before ? 'Missing plugin:' : 'Added plugin:', plugin)
            continue
          }
          if (before.minAppVersion !== after.minAppVersion) console.error(plugin, 'minAppVersion changed')
          for (const file of new Set([...Object.keys(before.files), ...Object.keys(after.files)])) {
            const path = plugin + '/' + file
            if (!Object.hasOwn(after.files, file)) console.error('Missing:', path)
            else if (!Object.hasOwn(before.files, file)) console.error('Added:', path)
            else if (!equal(before.files[file], after.files[file])) console.error('Changed:', path)
          }
          for (const code of new Set([...Object.keys(before.by_code), ...Object.keys(after.by_code)])) {
            const previous = before.by_code[code] ?? 0
            const current = after.by_code[code] ?? 0
            if (previous !== current) console.error(plugin, code, previous, '->', current)
          }
        }
        console.error('Inspect npm run --silent report before refreshing the baseline.')
      }
    }
  }
} finally {
  remove(root, { recursive: true, force: true })
}
