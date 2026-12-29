import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './helpers.mjs';

const { place, keepInSight } = await loadPage('place.js');

test('without headings, rows follow each other directly', () => {
  const rows = place(null, 10, 28, 28);
  assert.equal(rows.top(3), 84);
  assert.equal(rows.height, 280);
  assert.equal(rows.indexAt(84), 3);
  assert.equal(rows.indexAt(111), 3);
});

test('a heading moves the rows below it down', () => {
  const rows = place(['Today', null, 'Yesterday'], 3, 48, 28);
  assert.deepEqual([0, 1, 2].map(rows.top), [28, 76, 152]);
  assert.equal(rows.height, 200);
  assert.equal(rows.indexAt(130), 2, 'a point on a heading belongs to the row under it');
});

test('a point in a long list finds its commit', () => {
  const count = 200_000;
  const headings = Array.from({ length: count }, (_, i) => (i % 7 ? null : 'day'));
  for (const rows of [place(headings, count, 48, 28), place(null, count, 28, 28)]) {
    for (let i = 0; i < count; i += 997) assert.equal(rows.indexAt(rows.top(i)), i);
    assert.equal(rows.indexAt(-50), 0);
    assert.equal(rows.indexAt(rows.height + 50), count - 1);
  }
});

test('the graph scrolls sideways only when a commit is out of sight', () => {
  assert.equal(keepInSight(100, 0, 260, 46), 0, 'in sight');
  assert.equal(keepInSight(400, 0, 260, 46), 186, 'too far right');
  assert.equal(keepInSight(100, 186, 260, 46), 54, 'too far left');
  assert.equal(keepInSight(14, 186, 260, 46), 0, 'never before the start');
});
