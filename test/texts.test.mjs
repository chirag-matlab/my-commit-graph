import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './helpers.mjs';

const { buttonTip } = await loadPage('texts.js');

test('Pull does not promise success when both sides have new commits', () => {
  assert.equal(buttonTip('pull', { waiting: 2, alsoWaiting: 0 }).note, 'Your files are updated.');
  assert.equal(buttonTip('pull', { waiting: 2, alsoWaiting: 3 }).note, 'Git refuses when both sides have new commits. Nothing is lost.');
});

test('Pull and Push say how many commits wait, and leave out a number that is not known', () => {
  assert.equal(buttonTip('pull', { waiting: 2 }).text, 'Brings the 2 waiting commits into your branch.');
  assert.equal(buttonTip('pull', { waiting: 1 }).text, 'Brings the 1 waiting commit into your branch.');
  assert.equal(buttonTip('push', { waiting: 1 }).text, 'Sends your 1 commit to the remote, so your team can see it.');
  assert.doesNotMatch(buttonTip('pull', {}).text + buttonTip('push', {}).text, /\d|undefined/);
});

test('Push does not promise success when the remote has commits you do not have', () => {
  assert.equal(buttonTip('push', { waiting: 1, alsoWaiting: 1 }).note, 'Git refuses until you have the new commits from the remote.');
  assert.equal(buttonTip('push', { waiting: 1, alsoWaiting: 0 }).note, 'You confirm first. Your files do not change.');
});
