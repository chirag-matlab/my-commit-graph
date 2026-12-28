import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './helpers.mjs';

const { dayHeadings } = await loadPage('days.js');
const inZone = (zone, run) => {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
};
const rowsAt = (...dates) => dates.map((date) => ({ time: date && new Date(date).getTime() / 1000 }));

test('commits are grouped by day, with one heading for each day', () => inZone('Asia/Kolkata', () => {
  const rows = rowsAt(null, '2026-12-28T10:00', '2026-12-27T23:59', '2026-12-26T08:00', '2026-12-22T08:00', '2026-12-21T08:00', '2026-12-21T07:00', '2026-12-12T08:00');
  assert.deepEqual(dayHeadings(rows, new Date('2026-12-28T12:00')),
    ['Today', null, 'Yesterday', 'Saturday', 'Tuesday', '21 December 2026', null, '12 December 2026']);
}));

test('a commit newer than the one above it does not repeat a heading', () => inZone('Asia/Kolkata', () => {
  const rows = rowsAt('2026-12-28T10:00', '2026-12-26T10:00', '2026-12-27T10:00', '2026-12-25T10:00');
  assert.deepEqual(dayHeadings(rows, new Date('2026-12-28T12:00')), ['Today', 'Saturday', null, 'Friday']);
}));

test('a commit from a computer with a wrong clock is under Today', () => inZone('Asia/Kolkata', () => {
  assert.deepEqual(dayHeadings(rowsAt('2027-03-01T10:00', '2026-12-28T10:00'), new Date('2026-12-28T12:00')), ['Today', null]);
}));

test('the day is the day where you are', () => {
  const rows = [{ time: Date.parse('2026-12-28T04:00Z') / 1000 }];
  const now = new Date('2026-12-28T06:00Z');
  assert.deepEqual(inZone('Asia/Kolkata', () => dayHeadings(rows, now)), ['Today']);
  assert.deepEqual(inZone('America/New_York', () => dayHeadings(rows, now)), ['Yesterday']);
});

test('after midnight, today becomes yesterday', () => inZone('Asia/Kolkata', () => {
  const rows = rowsAt('2026-12-28T23:50');
  assert.deepEqual(dayHeadings(rows, new Date('2026-12-28T23:59')), ['Today']);
  assert.deepEqual(dayHeadings(rows, new Date('2026-12-29T00:01')), ['Yesterday']);
}));

test('the day with a clock change is still one day', () => inZone('America/New_York', () => {
  const rows = rowsAt('2026-11-01T00:30', '2026-10-31T23:30');
  assert.deepEqual(dayHeadings(rows, new Date('2026-11-01T23:30')), ['Today', 'Yesterday']);
}));
