import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './helpers.mjs';

const { reuser, setChildren } = await loadPage('reuse.js');

test('only rows that are new or changed are made again', () => {
  const reuse = reuser();
  let made = [];
  const rows = (...pairs) => pairs.map(([id, value]) => ({ id, from: [value], make: () => { made.push(id); return { id, value }; } }));
  const first = reuse(rows([1, 'a'], [2, 'b'], [3, 'c']));
  made = [];
  const second = reuse(rows([2, 'b'], [3, 'changed'], [4, 'd']));
  assert.deepEqual(made, [3, 4]);
  assert.equal(second[0], first[1]);
  made = [];
  reuse(rows([1, 'a']));
  assert.deepEqual(made, [1]); // a row that left the screen is not kept
});

test('children end up in order, and the ones that stay are not touched', () => {
  const moved = [];
  const parent = {
    childNodes: [],
    get firstChild() { return this.childNodes[0] ?? null; },
    insertBefore(node, at) {
      moved.push(node.name);
      this.childNodes = this.childNodes.filter((child) => child !== node);
      this.childNodes.splice(at ? this.childNodes.indexOf(at) : this.childNodes.length, 0, node);
    },
  };
  const node = (name) => ({
    name,
    get nextSibling() { return parent.childNodes[parent.childNodes.indexOf(this) + 1] ?? null; },
    remove() { parent.childNodes = parent.childNodes.filter((child) => child !== this); },
  });
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(node);
  setChildren(parent, [b, c]);
  moved.length = 0;
  setChildren(parent, [c, d]); // down
  setChildren(parent, [a, c]); // up
  assert.deepEqual([moved, parent.childNodes.map(({ name }) => name)], [['d', 'a'], ['a', 'c']]);
});
