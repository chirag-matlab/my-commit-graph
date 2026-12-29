import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './helpers.mjs';

const { findOptions } = await loadPage('find.js');
const groups = [
  { options: [{ value: 'all', text: 'All branches' }] },
  { heading: 'Branches', options: ['main', 'fix/admin-orders', 'fix/portal', 'feat/orders-admin'].map((text) => ({ value: text, text })) },
  { heading: 'Tags', options: [{ value: 'v1', text: 'v1.0' }] },
];
const names = (found) => found.groups.map(({ heading, options }) => [heading, ...options.map(({ text }) => text)]);

test('typing finds branches by any part of the name, in any order, and hides empty groups', () => {
  assert.deepEqual(names(findOptions(groups, 'ADMIN fix')), [['Branches', 'fix/admin-orders']]);
  assert.deepEqual(names(findOptions(groups, 'orders')), [['Branches', 'fix/admin-orders', 'feat/orders-admin']]);
  assert.deepEqual(names(findOptions(groups, 'nothing')), []);
  assert.deepEqual(names(findOptions(groups, '  ')), names({ groups }));
});

test('a very long list shows its start and says how many are left', () => {
  const many = [{ heading: 'Branches', options: Array.from({ length: 1000 }, (_, i) => ({ value: `b${i}`, text: `b${i}` })) }];
  const found = findOptions(many, '', 300);
  assert.equal(found.groups[0].options.length, 300);
  assert.equal(found.hidden, 700);
  assert.equal(findOptions(many, 'b999', 300).hidden, 0);
});

test('the chosen branch is always in the list, also when it is far down', () => {
  const many = [{ heading: 'Branches', options: Array.from({ length: 1000 }, (_, i) => ({ value: `b${i}`, text: `b${i}` })) }];
  const found = findOptions(many, '', 300, 'b900');
  assert.equal(found.groups[0].options.at(-1).value, 'b900');
  assert.equal(found.hidden, 699);
  assert.equal(findOptions(many, 'b1', 5, 'b900').groups[0].options.some(({ value }) => value === 'b900'), false, 'a search shows only what matches');
});
