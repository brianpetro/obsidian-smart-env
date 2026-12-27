import test from 'node:test';
import assert from 'node:assert/strict';
import { build_file_tree_string } from 'smart-utils/file_tree.js';
import {
  template_presets,
  get_template_preset_options,
  get_context_templates,
  get_item_templates,
} from './template_presets.js';
import {
  merge_template as merge_context_template,
  default_settings as context_default_settings,
} from '../../actions/context/merge_template.js';
import {
  merge_template as merge_item_template,
  default_settings as item_default_settings,
} from '../../actions/context-item/merge_template.js';

const get_context = (settings = {}) => ({
  settings,
});

test('template preset options expose the expected presets plus custom', () => {
  const options = get_template_preset_options();
  const values = options.map((opt) => opt.value);

  assert.deepEqual(values, [
    'xml_structured',
    'markdown_headings',
    'json_structured',
    'custom',
  ]);
});

test('get_context_templates respects preset defaults without mutating saved text', () => {
  const settings = {
    template_preset: 'markdown_headings',
    template_before: 'custom-before',
    template_after: 'custom-after',
  };

  const templates = get_context_templates(settings, context_default_settings);

  assert.equal(templates.template_before, template_presets.markdown_headings.context_template_before);
  assert.equal(templates.template_after, template_presets.markdown_headings.context_template_after);
  assert.equal(settings.template_before, 'custom-before');
  assert.equal(settings.template_after, 'custom-after');
});

test('get_context_templates uses custom templates when preset is custom', () => {
  const settings = {
    template_preset: 'custom',
    template_before: 'my-before',
    template_after: 'my-after',
  };

  const templates = get_context_templates(settings, context_default_settings);

  assert.deepEqual(templates, {
    template_before: 'my-before',
    template_after: 'my-after',
  });
});

test('get_context_templates allows empty custom templates', () => {
  const settings = {
    template_preset: 'custom',
    template_before: '',
    template_after: '',
  };

  const templates = get_context_templates(settings, context_default_settings);

  assert.deepEqual(templates, { template_before: '', template_after: '' });
});

test('get_item_templates uses preset defaults and falls back to custom when requested', () => {
  const preset_templates = get_item_templates({ template_preset: 'xml_structured' }, item_default_settings);
  assert.equal(preset_templates.template_before, template_presets.xml_structured.item_template_before);
  assert.equal(preset_templates.template_after, template_presets.xml_structured.item_template_after);

  const custom_templates = get_item_templates({ template_preset: 'custom', template_before: 'x', template_after: 'y' }, item_default_settings);
  assert.deepEqual(custom_templates, { label: 'Custom (PRO)', template_before: 'x', template_after: 'y' });
});

test('context merge_template swaps in preset templates at runtime', async () => {
  const settings = { template_preset: 'markdown_headings' };
  const context_items = [
    { key: 'Area/Note.md' },
    { key: 'Inbox.md' },
  ];

  const merged = await merge_context_template.call(
    get_context(settings),
    'CONTENT',
    { context_items },
  );

  const tree = build_file_tree_string(context_items.map((c) => c.key));

  assert.equal(merged.startsWith(`${tree}\n`), true);
  assert.equal(merged.includes('CONTENT'), true);
  assert.equal(merged.trimEnd().endsWith('CONTENT'), true);
});


test('item merge_template uses Smart Context item settings when available', async () => {
  const merged = await merge_item_template.call({
    key: 'Area/Note.md',
    data: { d: 0 },
    env: {},
    mtime: null,
    item_ref: { file_type: 'md' },
    settings: {
      template_preset: 'custom',
      template_before: 'GLOBAL-BEFORE',
      template_after: 'GLOBAL-AFTER',
    },
    context_items: {
      effective_settings: {
        template_preset: 'custom',
        template_before: 'INSTANCE-BEFORE {{KEY}}',
        template_after: 'INSTANCE-AFTER',
      },
    },
  }, 'CONTENT');

  assert.equal(merged.includes('INSTANCE-BEFORE Area/Note.md'), true);
  assert.equal(merged.includes('CONTENT'), true);
  assert.equal(merged.includes('INSTANCE-AFTER'), true);
  assert.equal(merged.includes('GLOBAL-BEFORE'), false);
  assert.equal(merged.includes('GLOBAL-AFTER'), false);
});
