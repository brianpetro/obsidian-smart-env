import test from 'node:test';
import assert from 'node:assert/strict';
import { ObsidianMarkdownSourceContentAdapter } from './obsidian_markdown.js';

const create_adapter = (cache = {
  frontmatter: { tags: ['front'] },
  tags: [{ tag: '#inline' }, { tag: '#front' }],
}) => {
  const metadata_cache = {
    getFileCache: () => cache,
  };
  const app = { metadataCache: metadata_cache };
  const env = { main: { app } };
  return new ObsidianMarkdownSourceContentAdapter({
    data: {},
    env,
    file: {},
    collection: { fs: {} },
  });
};

test('get_metadata uses metadataCache tags', async () => {
  const adapter = create_adapter();
  const metadata = await adapter.get_metadata();
  assert.deepEqual(metadata.tags.sort(), ['#front', '#inline']);
});

for (const [name, cache] of [
  ['no frontmatter or tags', {}],
  ['empty tag list', { tags: [] }],
  ['unavailable cache', null],
]) {
  test(`parse_content stores JSON metadata with ${name}`, async () => {
    const adapter = create_adapter(cache);
    adapter.data.metadata = { status: 'old', tags: ['#old'] };

    await adapter.parse_content('Plain note.');

    assert.deepEqual(adapter.data.metadata, {});
    assert.deepEqual(JSON.parse(JSON.stringify(adapter.data)), adapter.data);
  });
}

test('get_metadata retains frontmatter values without tags', async () => {
  const frontmatter = { status: 'active', archived: false, count: 0, owner: null };
  const adapter = create_adapter({ frontmatter });

  assert.equal(await adapter.get_metadata(), frontmatter);
  assert.deepEqual(frontmatter, { status: 'active', archived: false, count: 0, owner: null });
});

test('get_metadata retains inline tags without frontmatter', async () => {
  const adapter = create_adapter({ tags: [{ tag: '#inline' }, { tag: '#inline' }] });

  assert.deepEqual(await adapter.get_metadata(), { tags: ['#inline'] });
});
