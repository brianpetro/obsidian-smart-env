import test from 'node:test';
import assert from 'node:assert/strict';
import {
  add_exclusion,
  ensure_smart_sources_settings,
  format_folder_exclusion,
  remove_exclusion,
} from './exclusions.js';

const comma_file_path = 'Cases/Lastname, Firstname/Doe v. X, 193 S.W.3d 727.md';

test('add_exclusion and remove_exclusion normalize legacy values to arrays', () => {
  assert.deepEqual(add_exclusion('alpha,beta', 'gamma'), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(add_exclusion([comma_file_path], comma_file_path), [comma_file_path]);
  assert.deepEqual(remove_exclusion([comma_file_path, 'other.md'], comma_file_path), ['other.md']);
});

test('ensure_smart_sources_settings initializes list keys without changing legacy CSV', () => {
  const env = {
    settings: {
      smart_sources: {
        folder_exclusions: 'Folder',
        file_exclusions: 'legacy.md',
        file_exclusions_list: [comma_file_path],
      },
    },
  };

  const settings = ensure_smart_sources_settings(env);

  assert.equal(settings.folder_exclusions, 'Folder');
  assert.equal(settings.file_exclusions, 'legacy.md');
  assert.deepEqual(settings.folder_exclusions_list, ['Folder']);
  assert.deepEqual(settings.file_exclusions_list, [comma_file_path]);
});

test('format_folder_exclusion adds one recursive suffix', () => {
  assert.equal(format_folder_exclusion('Folder'), 'Folder/**');
  assert.equal(format_folder_exclusion('Folder/'), 'Folder/**');
  assert.equal(format_folder_exclusion('Folder/**'), 'Folder/**');
  assert.equal(format_folder_exclusion('/'), '');
});
