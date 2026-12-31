import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { loadPage } from './helpers.mjs';

const { layout } = createRequire(import.meta.url)('../src/lanes.js');
const { linesOf, keepLanes } = await loadPage('lines.js');

const graph = (...commits) => layout(commits.map(([sha, ...parents]) => ({ sha, parents }))).map((row, i) => ({ ...row, sha: commits[i][0] }));
const at = (lines, sha, role) => lines.get(sha).pieces.filter((piece) => piece.role === role).map(({ line, lane }) => [line, lane]);

test('a line keeps its name when a new commit moves it to another lane', () => {
  const before = linesOf(graph(['m', 'base'], ['r', 'base'], ['base']));
  const after = linesOf(graph(['new', 'r'], ['m', 'base'], ['r', 'base'], ['base']));
  assert.deepEqual([at(before, 'm', 'down'), at(after, 'm', 'down')], [[['m 0', 0]], [['m 0', 1]]]);
  assert.deepEqual([at(before, 'r', 'up'), at(after, 'r', 'up')], [[], [['new 0', 0]]]);
  assert.deepEqual(at(after, 'm', 'pass'), [['new 0', 0]]);
});

test('a merge has one line for each parent', () => {
  const lines = linesOf(graph(['merge', 'a', 'b'], ['b', 'a'], ['a']));
  assert.deepEqual(at(lines, 'merge', 'down').map(([line]) => line), ['merge 0', 'merge 1']);
  assert.deepEqual(at(lines, 'b', 'up'), [['merge 1', 1]]);
});

test('a commit that got a new ID keeps the names of its lines', () => {
  const lines = linesOf(graph(['c2', 'a'], ['a']), (sha) => (sha === 'c2' ? 'c' : sha));
  assert.deepEqual([at(lines, 'c', 'down'), at(lines, 'a', 'up')], [[['c 0', 0]], [['c 0', 0]]]);
});

const lanes = (rows) => Object.fromEntries(rows.map(({ sha, lane }) => [sha, lane]));
/** Every line must go on in the lane where the row above left it. */
function assertJoined(rows, made = rows) {
  let open = new Set();
  const lanesBelow = ({ down, pass }) => new Set([...down, ...pass].map(([at]) => at));
  for (const [i, row] of rows.entries()) {
    const { sha, lane, up, pass } = row;
    const [ups, passes] = [up, pass].map((pieces) => pieces.map(([at]) => at));
    assert.deepEqual([...ups, ...passes].sort(), [...open].sort(), `lines into ${sha}`);
    assert.equal(new Set([...ups, ...passes]).size, ups.length + passes.length, `two lines in one lane above ${sha}`);
    assert.ok(!passes.includes(lane), `${sha} is on a line that only passes`);
    open = lanesBelow(row);
    assert.equal(open.size, lanesBelow(made[i]).size, `two lines in one lane below ${sha}`);
  }
}

test('a new commit on a branch does not push the other lines aside', () => {
  const before = graph(['c', 'base'], ['m', 'base'], ['r', 'base'], ['base']);
  const after = keepLanes(before, graph(['new', 'r'], ['c', 'base'], ['m', 'base'], ['r', 'base'], ['base']));
  assert.deepEqual(lanes(after), { new: 2, ...lanes(before) });
  assertJoined(after);
});

test('a line keeps its color number too, and a new line gets one of its own', () => {
  const before = graph(['c', 'base'], ['m', 'base'], ['base']);
  const after = keepLanes(before, graph(['new', 'base'], ['c', 'base'], ['m', 'base'], ['base']));
  const colorOf = (rows, sha) => rows.find((row) => row.sha === sha).color;
  assert.deepEqual(['c', 'm'].map((sha) => colorOf(after, sha)), ['c', 'm'].map((sha) => colorOf(before, sha)));
  assert.equal(new Set(['new', 'c', 'm'].map((sha) => colorOf(after, sha))).size, 3);
  assertJoined(after);
});

test('your own work goes straight up, and a deleted commit that waits on the remote steps aside', () => {
  const mark = (rows, own) => rows.map((row) => ({ ...row, own: own[row.sha] ?? false }));
  const before = mark(graph(['gone', 'head'], ['head', 'old'], ['old']), { gone: true, head: true, old: true });
  const after = keepLanes(before, mark(graph(['WIP', 'head'], ['gone', 'head'], ['head', 'old'], ['old']), { WIP: true, gone: 'waits', head: true, old: true }));
  assert.deepEqual(lanes(after), { WIP: 0, gone: 1, head: 0, old: 0 });
  assertJoined(after);
});

test('without anything known, the graph stays as it was made', () => {
  const rows = graph(['merge', 'a', 'b'], ['b', 'a'], ['a']);
  assert.deepEqual(lanes(keepLanes([], rows)), lanes(rows));
});

test('lines stay joined for many random histories, also after commits come and go', () => {
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let round = 0; round < 300; round++) {
    const size = 4 + random(24);
    const all = Array.from({ length: size }, (_, i) => [`c${i}`, ...new Set(Array.from({ length: i === size - 1 ? 0 : 1 + (random(4) === 0) }, () => `c${Math.min(size - 1, i + 1 + random(5))}`))]);
    const older = all.slice(random(3));
    const kept = keepLanes(graph(...older), graph(...all));
    assertJoined(kept, graph(...all));
    assertJoined(keepLanes(kept, graph(...older)), graph(...older));
  }
});
