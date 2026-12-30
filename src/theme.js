'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

// The editor does not share its code colors with pages, so they are read from the file of the chosen theme.
const SCOPES = {
  comment: 'comment.line', string: 'string.quoted', regexp: 'string.regexp', number: 'constant.numeric', constant: 'constant.language',
  declared: 'variable.other.constant', keyword: 'keyword.control', storage: 'storage.type', operator: 'keyword.operator', tag: 'entity.name.tag',
  call: 'entity.name.function', name: 'support.type.property-name', variable: 'variable.other',
};
// The numbers of vscode.ColorThemeKind.
const KINDS = {
  1: { ui: 'vs', setting: 'preferredLightColorTheme' }, 2: { ui: 'vs-dark', setting: 'preferredDarkColorTheme' },
  3: { ui: 'hc-black', setting: 'preferredHighContrastColorTheme' }, 4: { ui: 'hc-light', setting: 'preferredHighContrastLightColorTheme' },
};
const COLOR = /^#[\da-f]{3,8}$/i;

/** Theme files may have comments and commas before a closing bracket. */
function parse(text) {
  const plain = text.replace(/^\uFEFF/, '').replace(/("(?:[^"\\]|\\.)*")|\/\/.*|\/\*[^]*?\*\//g, '$1');
  return JSON.parse(plain.replace(/("(?:[^"\\]|\\.)*")|,(?=\s*[}\]])/g, '$1'));
}

/** The color rules of a theme, after those of the themes it builds on. */
async function rulesOf(file, seen = new Set()) {
  if (seen.has(file)) return [];
  seen.add(file);
  const theme = parse(await fs.readFile(file, 'utf8'));
  const base = theme.include ? await rulesOf(path.resolve(path.dirname(file), theme.include), seen) : [];
  return Array.isArray(theme.tokenColors) ? [...base, ...theme.tokenColors] : base;
}

/** The most exact rule wins, and of equal rules the last one. Rules for code inside other code are left out. */
function colorsFrom(rules) {
  const found = rules.flatMap(({ scope = [], settings }) => (COLOR.test(settings?.foreground ?? '')
    ? [scope].flat().flatMap((part) => part.split(',')).map((part) => [part.trim(), settings.foreground]) : []));
  if (!found.length) return null;
  return Object.fromEntries(Object.entries(SCOPES).map(([kind, wanted]) => {
    let best = ['', null];
    for (const rule of found) if (rule[0] && `${wanted}.`.startsWith(`${rule[0]}.`) && rule[0].length >= best[0].length) best = rule;
    return [kind, best[1]]; // null: the theme shows it as normal text
  }));
}

/** The code colors of the editor's theme, or null when they cannot be read. Our own colors are used then. */
async function codeColors(vscode) {
  const { ui, setting } = KINDS[vscode.window.activeColorTheme.kind];
  const config = vscode.workspace.getConfiguration();
  const themes = vscode.extensions.all.flatMap(({ extensionPath, packageJSON }) => (packageJSON.contributes?.themes ?? [])
    .map((theme) => ({ ...theme, file: path.join(extensionPath, theme.path) })));
  // The chosen theme is not the one on screen while the editor follows the light or dark mode of the computer.
  const theme = ['colorTheme', setting].map((key) => config.get(`workbench.${key}`))
    .map((name) => themes.find(({ id, label, uiTheme }) => (id === name || label === name) && uiTheme === ui)).find(Boolean);
  return theme ? rulesOf(theme.file).then(colorsFrom).catch(() => null) : null;
}

module.exports = { codeColors, colorsFrom, parse };
