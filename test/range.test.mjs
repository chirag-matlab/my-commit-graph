import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './helpers.mjs';

const { rangeBetween } = await loadPage('range.js');
const row = (sha, ...parents) => ({ sha, parents });
const names = (rows) => rows.map(({ sha }) => sha).join(' ');

test('a range follows the line of the two commits, and else takes what is in between', () => {
  const rows = [row('WIP', 'd'), row('d', 'c'), row('x', 'b'), row('c', 'b'), { ...row('s', 'b'), stash: 'stash@{0}' }, row('b', 'a'), row('a')];
  assert.equal(names(rangeBetween(rows, 1, 5)), 'd c b');
  assert.equal(names(rangeBetween(rows, 5, 1)), 'd c b');
  assert.equal(names(rangeBetween(rows, 2, 3)), 'x c');
  assert.equal(names(rangeBetween(rows, 3, 3)), 'c');
  assert.equal(names(rangeBetween(rows, 0, 3)), 'd x c');
});
