import test from 'node:test';
import assert from 'node:assert/strict';
import { build_path_tree } from './build_path_tree.js';

test('should create nested structure', () => {
  const items = [
    { path: 'foo/bar.md' },
    { path: 'foo/baz.md' }
  ];
  const tree = build_path_tree(items);
  assert.ok(tree.children.foo);
  assert.ok(tree.children.foo.children['bar.md']);
  assert.ok(tree.children.foo.children['baz.md']);
});

test('should omit redundant child paths', () => {
  const items = [
    { path: 'foo', kind: 'folder', folder: true },
    { path: 'foo/bar.md' }
  ];
  const tree = build_path_tree(items);
  assert.equal(tree.children.foo.selected, true);
  assert.deepEqual(Object.keys(tree.children.foo.children), []);
});

test('should nest final block refs under their prior heading label', () => {
  const items = [
    { path: 'foo/bar.md##baz#{1}' },
  ];
  const tree = build_path_tree(items);
  const top = tree.children['foo'];
  assert.ok(top);
  const next_1 = top.children['bar.md'];
  assert.ok(next_1);
  const next_2 = next_1.children['##baz'];
  assert.ok(next_2);
  const next_3 = next_2.children['#{1}'];
  assert.ok(next_3);
  assert.equal(next_3.path, 'foo/bar.md##baz#{1}');
  assert.deepEqual(Object.keys(next_3.children), []);
});


test('should not split by forward slash contained in block key', () => {
  const items = [
    { path: 'foo/bar.md##baz / foobar#{1}' },
  ];
  const tree = build_path_tree(items);
  const top = tree.children['foo'];
  assert.ok(top);
  const next_1 = top.children['bar.md'];
  assert.ok(next_1);
  const next_2 = next_1.children['##baz / foobar'];
  assert.ok(next_2);
  const next_3 = next_2.children['#{1}'];
  assert.ok(next_3);
  assert.deepEqual(Object.keys(next_3.children), []);
});

test('should nest single-hash line refs under the prior heading label', () => {
  const items = [
    { path: 'PKM/Advanced/Habitual Reflection.md#Habitual Reflection#{1}' },
    { path: 'PKM/Advanced/Habitual Reflection.md' },
  ];
  const tree = build_path_tree(items);
  const advanced = tree.children.PKM.children.Advanced;
  const source = advanced.children['Habitual Reflection.md'];

  assert.ok(source);
  assert.equal(source.selected, true);
  assert.ok(source.children['Habitual Reflection']);
  assert.equal(source.children['Habitual Reflection'].path, 'PKM/Advanced/Habitual Reflection.md#Habitual Reflection');
  assert.ok(source.children['Habitual Reflection'].children['#{1}']);
  assert.equal(source.children['Habitual Reflection'].children['#{1}'].path, 'PKM/Advanced/Habitual Reflection.md#Habitual Reflection#{1}');
  assert.ok(!advanced.children['Habitual Reflection.md#Habitual Reflection']);
});

test('should preserve parent headings while nesting leaf block refs', () => {
  const items = [
    { path: 'notes/a.md#Parent#Child#{1}' },
  ];
  const tree = build_path_tree(items);
  const notes = tree.children.notes;
  const source = notes.children['a.md'];

  assert.equal(notes.kind, 'folder');
  assert.equal(source.kind, 'source');
  assert.ok(source.children.Parent);
  assert.equal(source.children.Parent.kind, 'block');
  assert.ok(source.children.Parent.children.Child);
  assert.equal(source.children.Parent.children.Child.kind, 'block');
  assert.ok(source.children.Parent.children.Child.children['#{1}']);
  assert.equal(source.children.Parent.children.Child.children['#{1}'].kind, 'block');
  assert.equal(source.children.Parent.children.Child.children['#{1}'].path, 'notes/a.md#Parent#Child#{1}');
});

test('should keep selected parent blocks open for nested selections regardless of insertion order', () => {
  const item_orders = [
    [
      { path: 'notes/a.md#Parent' },
      { path: 'notes/a.md#Parent#{1}' },
    ],
    [
      { path: 'notes/a.md#Parent#{1}' },
      { path: 'notes/a.md#Parent' },
    ],
  ];

  item_orders.forEach((items) => {
    const tree = build_path_tree(items);
    const parent = tree.children.notes.children['a.md'].children.Parent;

    assert.equal(parent.selected, true);
    assert.equal(parent.is_file, true);
    assert.equal(Array.isArray(parent.children), false);
    assert.ok(parent.children['#{1}']);
    assert.equal(parent.children['#{1}'].path, 'notes/a.md#Parent#{1}');
  });
});

test('should render the root block separately from sibling sections in the same source', () => {
  const tree = build_path_tree([
    { path: 'notes/a.md#' },
    { path: 'notes/a.md#Heading' },
    { path: 'notes/a.md#Other' },
  ]);
  const source = tree.children.notes.children['a.md'];

  assert.equal(source.path, 'notes/a.md');
  assert.equal(source.selected, false);
  assert.equal(Array.isArray(source.children), false);
  assert.equal(source.children['#'].path, 'notes/a.md#');
  assert.equal(source.children.Heading.path, 'notes/a.md#Heading');
  assert.equal(source.children.Other.path, 'notes/a.md#Other');
});

test('should strip preceding word characters followed by colon (e.g., "external:../")', () => {
  const items = [
    { path: 'external:../foo/bar.md' },
    { path: 'baz/boo.md' }
  ];
  const tree = build_path_tree(items);
  // Both should appear under 'foo'
  assert.ok(tree.children.baz);
  assert.ok(tree.children.foo.children['bar.md']);
  // Should not have a top-level 'external:' node
  assert.ok(!tree.children['external:../foo']);
  assert.ok(!tree.children['external:../']);
});

test('should split block paths without splitting slashes/hashtags inside wikilinks', () => {
  const items = [
    { path: 'main/file.md#heading link [[some/path.md#subpath]]' }
  ];
  const tree = build_path_tree(items);
  const source = tree.children.main.children['file.md'];

  assert.ok(source);
  assert.ok(source.children['heading link [[some/path.md#subpath]]']);
  assert.equal(Object.keys(tree.children.main.children).length, 1);
});

test('should use explicit kind for extensionless sources and file-like folders', () => {
  const items = [
    {
      key: 'README',
      kind: 'source',
      source_path: 'README',
    },
    {
      key: 'archive.md',
      kind: 'folder',
      folder: true,
      source_path: 'archive.md',
    },
    {
      key: 'archive.md/note',
      kind: 'source',
      source_path: 'archive.md/note',
    },
  ];
  const tree = build_path_tree(items);

  assert.equal(tree.children.README.is_file, true);
  assert.equal(tree.children['archive.md'].is_file, false);
  assert.equal(tree.children['archive.md'].selected, true);
  assert.deepEqual(Object.keys(tree.children['archive.md'].children), []);
});

test('should render explicit source and subpath metadata', () => {
  const items = [
    {
      key: 'notes/a.md#Heading#{1}',
      kind: 'block',
      source_path: 'notes/a.md',
      subpath: 'Heading#{1}',
    },
  ];
  const tree = build_path_tree(items);
  const block = tree.children.notes.children['a.md'].children.Heading.children['#{1}'];

  assert.ok(block);
  assert.equal(block.path, 'notes/a.md#Heading#{1}');
});

test('should hide every leading external traversal segment while preserving item identity', () => {
  const items = [
    {
      key: 'external:../../repo/README',
      kind: 'source',
      source_path: '../../repo/README',
      is_external: true,
    },
  ];
  const tree = build_path_tree(items);
  const source = tree.children.repo.children.README;

  assert.ok(source);
  assert.equal(source.path, 'external:../../repo/README');
  assert.ok(!tree.children['..']);
});

test('should preserve object-prototype path segments', () => {
  const tree = build_path_tree([
    {
      key: '__proto__/constructor',
      kind: 'source',
      source_path: '__proto__/constructor',
    },
  ]);

  assert.ok(tree.children['__proto__']);
  assert.ok(tree.children['__proto__'].children.constructor);
  assert.equal(Object.getPrototypeOf(tree.children), null);
});
