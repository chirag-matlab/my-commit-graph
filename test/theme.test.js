'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { codeColors, colorsFrom, parse } = require('../src/theme');

test('the most exact rule of a theme wins, and then the last one', () => {
  const rule = (scope, foreground) => ({ scope, settings: { foreground } });
  const colors = colorsFrom([rule(['comment', 'string'], '#111111'), rule('constant.numeric, keyword', '#222222'), rule('constant', '#333333'), rule('source.js keyword', '#444444'), rule('comment', '#555555'), rule('com', '#666666'), rule('string', 'url(x)')]);
  assert.deepEqual([colors.comment, colors.string, colors.number, colors.constant, colors.keyword, colors.tag], ['#555555', '#111111', '#222222', '#333333', '#222222', null]);
  assert.equal(colorsFrom([]), null);
});

test('theme files may have comments and extra commas, also next to text that looks the same', () => {
  assert.deepEqual(parse('{ // one\n "a": "x // y, ]", /* two */ "b": [1, 2, ], }'), { a: 'x // y, ]', b: [1, 2] });
});

test('the theme on screen is read, with the one it builds on', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-graph-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const write = (name, theme) => fs.writeFileSync(path.join(folder, name), JSON.stringify(theme));
  write('base.json', { tokenColors: [{ scope: 'comment', settings: { foreground: '#111111' } }, { scope: 'string', settings: { foreground: '#222222' } }] });
  write('dark.json', { include: './base.json', tokenColors: [{ scope: 'string', settings: { foreground: '#333333' } }] });
  const editor = (kind, settings) => ({
    window: { activeColorTheme: { kind } }, workspace: { getConfiguration: () => ({ get: (key) => settings[key] }) },
    extensions: { all: [{ extensionPath: folder, packageJSON: {} }, { extensionPath: folder, packageJSON: { contributes: { themes: [{ label: 'Light', uiTheme: 'vs', path: './base.json' }, { id: 'Dark', label: '%dark%', uiTheme: 'vs-dark', path: './dark.json' }, { label: 'Gone', uiTheme: 'vs-dark', path: './gone.json' }] } } }] },
  });
  const pair = (colors) => colors && [colors.comment, colors.string];
  assert.deepEqual(pair(await codeColors(editor(2, { 'workbench.colorTheme': 'Dark' }))), ['#111111', '#333333']);
  assert.deepEqual(pair(await codeColors(editor(1, { 'workbench.colorTheme': 'Dark', 'workbench.preferredLightColorTheme': 'Light' }))), ['#111111', '#222222'], 'the editor follows the computer');
  assert.equal(await codeColors(editor(2, { 'workbench.colorTheme': 'Gone' })), null);
  assert.equal(await codeColors(editor(2, { 'workbench.colorTheme': 'Not installed' })), null);
});
