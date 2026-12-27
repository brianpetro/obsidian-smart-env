import test from 'node:test';
import assert from 'node:assert/strict';
import * as sources from './sources.js';
import * as blocks from './blocks.js';
import * as contexts from './contexts.js';

test('Core suggest actions explicitly place their Builder source tabs', () => {
  const tabs = [sources, blocks, contexts];
  assert.deepEqual(tabs.map(tab => tab.menus['smart_context:suggest']), [
    { title: 'Notes', icon: 'file-text', order: 0 },
    { title: 'Sections', icon: 'heading', order: 20 },
    { title: 'Named contexts', icon: 'smart-named-contexts', order: 30 },
  ]);
  for (const tab of tabs) assert.ok(tab.display_description);
});

test('source suggestions default to notes and respect a custom media filter', () => {
  const items = {
    'note.md': { key: 'note.md', file_type: 'md' },
    'dashboard.base': { key: 'dashboard.base', file_type: 'base' },
    'map.canvas': { key: 'map.canvas', file_type: 'canvas' },
    'notes.txt': { key: 'notes.txt', file_type: 'txt' },
    'drawing.excalidraw.md': { key: 'drawing.excalidraw.md', file_type: 'excalidraw.md', is_media: true },
    'image.png': { key: 'image.png', file_type: 'png', is_media: true },
  };
  const ctx = { env: { smart_sources: { items } } };
  const keys = params => sources.context_suggest_sources.call(ctx, params).map(item => item.key);
  assert.deepEqual(keys(), ['note.md', 'dashboard.base', 'map.canvas']);
  assert.deepEqual(keys({ source_filter: source => source.is_media }), ['drawing.excalidraw.md', 'image.png']);
});

test('context_suggest_blocks keeps block ordering and single-item additions', () => {
  const added = [];
  const items = {
    second: { key: 'notes/a.md#Second', lines: [10, 15] },
    first: { key: 'notes/a.md#First', lines: [1, 9] },
  };
  const ctx = { env: { smart_blocks: { items } }, add_item: key => added.push(key) };
  const suggestions = blocks.context_suggest_blocks.call(ctx);
  assert.deepEqual(suggestions.map(item => item.key), ['notes/a.md#First', 'notes/a.md#Second']);
  suggestions[0].select_action();
  assert.deepEqual(added, ['notes/a.md#First']);
});

for (const presenter of ['set_active_source_mode', 'update_suggestions']) {
  test(`block suggestions navigate back through ${presenter}`, async () => {
    const notes = [{ key: 'notes/a.md' }];
    const items = { first: { key: 'notes/a.md#First' } };
    const ctx = { env: { smart_blocks: { items } } };
    const [suggestion] = blocks.context_suggest_blocks.call(ctx);
    const calls = [];
    const modal = { [presenter](key) { calls.push(key); return Promise.resolve(notes); } };
    if (presenter === 'set_active_source_mode') {
      modal.update_suggestions = () => calls.push('legacy fallback');
    }
    assert.equal(await suggestion.arrow_left_action({ modal }), notes);
    assert.deepEqual(calls, ['context_suggest_sources']);
  });
}
