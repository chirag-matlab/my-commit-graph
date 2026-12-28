'use strict';
const git = require('./git');

/** Who last changed a line (counted from 1). contents: the text in the editor when it is not saved yet. */
async function blameLine(repo, file, line, { contents, signal } = {}) {
  const unsaved = contents === undefined ? [] : ['--contents', '-'];
  const out = await git.run(repo, ['blame', '--porcelain', '-L', `${line},${line}`, ...unsaved, '--', file], { input: contents, signal });
  const [sha, originalLine] = out.split(' ', 2);
  const field = (name) => out.match(new RegExp(`^${name} (.*)$`, 'm'))?.[1];
  if (/^0+$/.test(sha)) return { isUncommitted: true };
  const previous = field('previous')?.split(' ')[0];
  return { sha, previous, line: Number(originalLine), author: field('author'), time: Number(field('author-time')), summary: field('summary'), path: field('filename') };
}

/** From a patch without context lines: the text this line had before, if any, and the text it got. */
function lineChange(patch, line) {
  const lines = patch.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const [, start, count = '1'] = lines[i].match(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/) ?? [];
    const offset = line - Number(start);
    if (start === undefined || offset < 0 || offset >= Number(count)) continue;
    const next = lines.findIndex((text, at) => at > i && text.startsWith('@@ '));
    const hunk = lines.slice(i + 1, next < 0 ? undefined : next);
    return [hunk.filter((text) => text.startsWith('-'))[offset], hunk.filter((text) => text.startsWith('+'))[offset]].filter(Boolean);
  }
  return [];
}

/** The full message, and what the commit did to this one line. */
async function explainLine(repo, { sha, path, line }) {
  const [message, patch] = await Promise.all([
    git.run(repo, ['show', '-s', '--format=%B', sha]),
    git.run(repo, ['show', '--format=', '--diff-merges=first-parent', '--no-ext-diff', '-U0', sha, '--', `:(top,literal)${path}`]),
  ]);
  return { message: message.trim(), change: lineChange(patch, line) };
}

module.exports = { blameLine, lineChange, explainLine };
