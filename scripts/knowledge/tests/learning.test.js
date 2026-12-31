const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs, applyLearning } = require('../add-learning');

test('captures into a selected canonical section, replaces explicitly, preserves adjacent guidance', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'parkpal-learning-'));
  try {
    fs.mkdirSync(path.join(root, 'docs'));
    const target = path.join(root, 'docs/development.md');
    fs.writeFileSync(target, '# Development\n\n## Tests\n\nExisting advice.\n\n## Setup\n\nKeep this.\n');
    const options = parseArgs(['--section', 'docs/development.md#Tests', '--title', 'Targets', '--lesson', 'Use disposable databases.']);
    applyLearning(options, root);
    const result = fs.readFileSync(target, 'utf8');
    assert(result.indexOf('Use disposable databases.') < result.indexOf('## Setup'));
    assert(result.includes('Keep this.'));
    assert.throws(() => applyLearning(options, root), /already exists/);
    applyLearning({ ...options, replace: true, lessons: ['Check the target before running.'] }, root);
    const updated = fs.readFileSync(target, 'utf8');
    assert(!updated.includes('Use disposable databases.'));
    assert.equal(updated.match(/### Targets/g).length, 1);
    assert(updated.includes('Keep this.'));
    assert.throws(() => applyLearning({ ...options, section: '../outside.md#Tests' }, root), /canonical/);
    assert.throws(() => applyLearning({ ...options, section: 'docs/development.md#Missing' }, root), /exist/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
