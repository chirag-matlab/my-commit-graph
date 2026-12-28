'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isFeatureUpdate, headline } = require('../src/news');
const { version } = require('../package.json');

test('only an update with new features is announced', () => {
  assert.equal(isFeatureUpdate(undefined, '0.15.0'), false);
  assert.equal(isFeatureUpdate('0.15.0', '0.15.0'), false);
  assert.equal(isFeatureUpdate('0.15.0', '0.15.1'), false);
  assert.equal(isFeatureUpdate('0.16.0', '0.15.0'), false);
  assert.equal(isFeatureUpdate('0.9.1', '0.10.0'), true);
  assert.equal(isFeatureUpdate('0.15.3', '1.0.0'), true);
});

test('the headline is the first line of that version only', () => {
  const changelog = '# Changelog\n\n## 0.2.0\n\n- **New:** two\n- more\n\n## 0.1.0\n\n- one\n';
  assert.equal(headline(changelog, '0.2.0'), 'New: two');
  assert.equal(headline(changelog, '0.1.0'), 'one');
  assert.equal(headline(changelog, '0.3.0'), '');
});

test('the changelog describes the version that is being published', () => {
  const changelog = fs.readFileSync(path.join(__dirname, '../CHANGELOG.md'), 'utf8');
  assert.notEqual(headline(changelog, version), '');
});
