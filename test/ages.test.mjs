import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './helpers.mjs';

const page = await loadPage('dom.js');
const { ago, linesChanged } = page;
const secondsAt = (date) => new Date(date).getTime() / 1000;

test('an age in days counts calendar days, so it agrees with the day heading', () => {
  const now = new Date('2026-12-28T09:00').getTime();
  assert.equal(ago(secondsAt('2026-12-25T20:00'), now), '3 days ago');
  assert.equal(ago(secondsAt('2026-12-26T23:00'), now), '2 days ago');
  assert.equal(ago(secondsAt('2026-12-27T08:00'), now), 'yesterday');
  assert.equal(ago(secondsAt('2026-12-27T20:00'), now), '13 hours ago');
  assert.equal(ago(secondsAt('2026-12-14T08:00'), now), '2 weeks ago');
  assert.equal(ago(secondsAt('2026-12-28T08:59:50'), now), 'just now');
});

test('the size of a commit is said in plain words', () => {
  assert.equal(linesChanged({ files: 1, added: 1, deleted: 0 }), '1 file changed, 1 line added');
  assert.equal(linesChanged({ files: 4, added: 86, deleted: 12 }), '4 files changed, 86 lines added, 12 removed');
  assert.equal(linesChanged({ files: 1, added: 0, deleted: 1 }), '1 file changed, 1 line removed');
  assert.equal(linesChanged({ files: 2, added: 0, deleted: 0 }), '2 files changed');
});
