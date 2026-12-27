import test from 'node:test';
import assert from 'node:assert/strict';
import { get_editor_selection } from './get_editor_selection.js';

test('returns empty string when editor missing', () => {
  assert.equal(get_editor_selection(null), '');
  assert.equal(get_editor_selection({}), '');
});

test('returns selected text', () => {
  const editor = { getSelection: () => 'hello' };
  assert.equal(get_editor_selection(editor), 'hello');
});
