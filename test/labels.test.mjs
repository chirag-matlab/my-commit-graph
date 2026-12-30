import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './helpers.mjs';

const { labelsOf, copiesByCommit, countIn } = await loadPage('labels.js');

test('branches on hidden copies leave the row, but main and your branch stay, with yours first', () => {
  const refs = [
    { name: 'fix' }, { name: 'main', isCopy: true, isMain: true }, { name: 'three', isCopy: true, current: true },
    { name: 'two', isCopy: true }, { name: 'v1', kind: 'tag', isCopy: true },
  ];
  assert.deepEqual(labelsOf(refs).map((ref) => ref.name), ['three', 'main', 'fix']);
});

test('a row knows every other commit with the same work', () => {
  const found = copiesByCommit({ b1: 'b', b2: 'b', c1: 'c' }, { b1: 'release/2.4', c1: 'fix' });
  assert.deepEqual(found.get('b'), [{ sha: 'b1', name: 'release/2.4' }, { sha: 'b2', name: '' }]);
  assert.deepEqual(found.get('c'), [{ sha: 'c1', name: 'fix' }]);
  assert.equal(found.get('a'), undefined);
});

test('the number of commits to pull is read from what Git says', () => {
  assert.deepEqual(['ahead 1, behind 9', 'behind 2', 'ahead 3', 'gone', undefined].map((track) => countIn(track, 'behind')), [9, 2, 0, 0, 0]);
});
