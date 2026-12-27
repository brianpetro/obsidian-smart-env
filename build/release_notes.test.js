import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  build_combined_notes,
  format_release_notes_content,
  latest_release_file,
  parse_cli_options,
  parse_patches,
  semver_compare,
  write_plugin_release_notes,
} from './release_notes.js';

test('semver_compare orders versions descending', () => {
  assert.equal(semver_compare('1.2.0', '1.1.9') > 0, true);
  assert.equal(semver_compare('1.2.0', '1.2.0') === 0, true);
  assert.equal(semver_compare('0.9.0', '1.0.0') < 0, true);
});

test('latest_release_file returns newest file excluding current version', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-notes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, '1.0.0.md'), 'old');
  fs.writeFileSync(path.join(dir, '1.5.0.md'), 'current');
  fs.writeFileSync(path.join(dir, '2.0.0.md'), 'newest');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignore me');

  const result = latest_release_file(dir, '1.5.0');

  assert.equal(result, path.join(dir, '2.0.0.md'));
});

test('build_combined_notes merges prior notes and user description', () => {
  const combined = build_combined_notes('1.2.3', '## next patch\n- existing', 'New features');

  assert.equal(combined.includes('## patch `v1.2.3`'), true);
  assert.equal(combined.includes('existing'), true);
  assert.equal(combined.includes('New features'), true);
});

test('parse_cli_options surfaces draft flag', () => {
  assert.equal(parse_cli_options(['--draft']).draft, true);
  assert.equal(parse_cli_options([]).draft, false);
});

test('parse_cli_options surfaces replace-existing flag', () => {
  assert.equal(parse_cli_options(['--replace-existing']).replace_existing, true);
  assert.equal(parse_cli_options([]).replace_existing, false);
});

test('parse_patches reads patch sections from markdown', () => {
  const md = ['intro', '## patch `v1.1.0`', '- fix', '## patch `v1.0.0`', '- prev'].join('\n');
  const patches = parse_patches(md);

  assert.deepEqual(patches, [
    { version: '1.1.0', body: '- fix' },
    { version: '1.0.0', body: '- prev' },
  ]);
});

test('format_release_notes_content formats latest and previous patches', () => {
  const md = ['Intro', '## next patch', '- change', '## patch `v1.0.0`', '- initial'].join('\n');
  const formatted = format_release_notes_content(md, '1.1.0');

  assert.equal(formatted.includes('Patch v1.1.0'), true);
  assert.equal(formatted.includes('Previous patches'), true);
  assert.equal(formatted.includes('v1.0.0'), true);
});

test('write_plugin_release_notes writes formatted content without changing the source', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-write-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'notes.md');
  const output = path.join(dir, 'latest.md');
  const md = ['## next patch', '- change one'].join('\n');

  fs.writeFileSync(source, md);
  write_plugin_release_notes({ release_path: source, output_path: output, version: '1.2.0' });

  assert.equal(fs.readFileSync(source, 'utf8'), md);
  const content = fs.readFileSync(output, 'utf8');
  assert.equal(content.includes('Patch v1.2.0'), true);
});

test('formats release notes with nested callouts', () => {
  const raw = `## Features\n- Added stuff\n\n## patch \`v1.0.0\`\n- first\n\n## next patch\n- upcoming`;
  const result = format_release_notes_content(raw, '1.0.1');
  assert.equal(result.includes('> [!NOTE] Patch v1.0.1'), true);
  assert.equal(result.includes('> [!NOTE]- Previous patches'), true);
  assert.equal(result.includes('> > [!NOTE]- v1.0.0'), true);
});
