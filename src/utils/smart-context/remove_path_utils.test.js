import test from 'node:test';
import assert from 'node:assert/strict';
import {
  item_matches_remove_path,
  normalize_remove_path,
  normalize_remove_targets,
} from './remove_path_utils.js';

test('normalize_remove_path removes trailing slashes', () => {
  assert.equal(normalize_remove_path('notes/folder///'), 'notes/folder');
  assert.equal(normalize_remove_path('notes/a.md'), 'notes/a.md');
  assert.equal(normalize_remove_path(null), '');
});

test('item_matches_remove_path matches exact paths, folders, blocks, and line refs', () => {
  assert.equal(item_matches_remove_path('notes/a.md', 'notes/a.md'), true);
  assert.equal(item_matches_remove_path('notes/folder/a.md', 'notes/folder'), true);
  assert.equal(item_matches_remove_path('notes/a.md#Heading', 'notes/a.md'), true);
  assert.equal(item_matches_remove_path('notes/a.md{1}', 'notes/a.md'), true);

  assert.equal(item_matches_remove_path('notes/a.md2#Heading', 'notes/a.md'), false);
  assert.equal(item_matches_remove_path('notes/folderish/a.md', 'notes/folder'), false);
  assert.equal(item_matches_remove_path('', 'notes/a.md'), false);
  assert.equal(item_matches_remove_path('notes/a.md', ''), false);
});

test('normalize_remove_targets dedupes and compresses child targets under parent targets', () => {
  const targets = normalize_remove_targets([
    'notes/a.md#Heading',
    'notes/a.md',
    'notes/b.md',
    'notes/b.md#Heading',
  ]);

  assert.deepEqual(targets, [
    {
      path: 'notes/a.md',
      norm_key: 'notes/a.md',
      folder: false,
    },
    {
      path: 'notes/b.md',
      norm_key: 'notes/b.md',
      folder: false,
    },
  ]);
});

test('normalize_remove_targets supports object key/path inputs and shared folder flag', () => {
  const targets = normalize_remove_targets([
    { key: 'notes/folder/a.md' },
    { path: 'notes/folder/' },
  ], { folder: true });

  assert.deepEqual(targets, [
    {
      path: 'notes/folder/',
      norm_key: 'notes/folder',
      folder: true,
    },
  ]);
});

for (const folder_first of [false, true]) {
  test(`normalize_remove_targets preserves duplicate folder flags with folder first: ${folder_first}`, () => {
    const weak_target = { path: ' notes/branch/// ' };
    const folder_target = { key: 'notes/branch', folder: true };
    const items = folder_first ? [folder_target, weak_target] : [weak_target, folder_target];

    assert.deepEqual(normalize_remove_targets(items), [{
      path: folder_first ? 'notes/branch' : 'notes/branch///',
      norm_key: 'notes/branch',
      folder: true,
    }]);
    assert.deepEqual(weak_target, { path: ' notes/branch/// ' });
    assert.deepEqual(folder_target, { key: 'notes/branch', folder: true });
  });
}

test('normalize_remove_targets merges duplicate parents while compressing descendant targets', () => {
  const targets = [
    'notes/branch/a.md#Heading',
    'notes/branch/',
    { key: 'notes/branch', folder: true },
    'notes/branch/b.md{1}',
  ];
  for (const items of [targets, [...targets].reverse()]) {
    const normalized = normalize_remove_targets(items);
    assert.equal(normalized.length, 1);
    assert.equal(normalized[0].norm_key, 'notes/branch');
    assert.equal(normalized[0].folder, true);
  }
});

test('normalize_remove_targets keeps external identities and source boundaries distinct', () => {
  const targets = normalize_remove_targets([
    'notes/a.md#Heading',
    'notes/a.md{1}',
    'notes/a.md',
    'notes/a.md2',
    'external:notes/a.md#Heading',
    { key: 'external:notes/a.md' },
    'external:../notes/a.md',
  ]);

  assert.deepEqual(targets.map((target) => target.norm_key), [
    'notes/a.md',
    'notes/a.md2',
    'external:notes/a.md',
    'external:../notes/a.md',
  ]);
  assert.equal(item_matches_remove_path('notes/a.md', 'external:notes/a.md'), false);
  assert.equal(item_matches_remove_path('external:notes/a.md', 'notes/a.md'), false);
});
