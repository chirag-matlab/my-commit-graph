'use strict';

const MAX_LINES = 5000; // more than this makes the page slow, and the editor's own diff is better for it
const MAX_LINE_LENGTH = 2000; // minified files

/**
 * Read Git's text diff of one file into lines: { kind, old, now, text }.
 * kind is '@' (start of a part), ' ', '+', '-' or '\' (a note from Git).
 */
function parseDiff(output) {
  const lines = [];
  let isBinary = false;
  let isCut = false;
  let old = 0;
  let now = 0;
  let oldLeft = 0; // the counts tell where a part ends, so a changed line such as "-- text" is never read as a header
  let nowLeft = 0;
  for (const line of output.split('\n')) {
    if (lines.length >= MAX_LINES) {
      isCut = true;
      break;
    }
    const kind = line[0];
    if (oldLeft > 0 || nowLeft > 0) {
      const text = line.slice(1, MAX_LINE_LENGTH + 1);
      if (kind === '\\') lines.push({ kind, text: text.trim() });
      else if (kind === '+') { lines.push({ kind, now: now++, text }); nowLeft--; }
      else if (kind === '-') { lines.push({ kind, old: old++, text }); oldLeft--; }
      else { lines.push({ kind: ' ', old: old++, now: now++, text }); oldLeft--; nowLeft--; }
      continue;
    }
    const part = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)/);
    if (part) {
      [old, oldLeft, now, nowLeft] = [part[1], part[2] ?? 1, part[3], part[4] ?? 1].map(Number);
      lines.push({ kind: '@', text: part[5].slice(0, MAX_LINE_LENGTH) });
    } else if (kind === '\\' && lines.length) lines.push({ kind, text: line.slice(1).trim() });
    else if (/^Binary files .* differ$/.test(line)) isBinary = true;
  }
  return { lines, isBinary, isCut };
}

module.exports = { parseDiff, MAX_LINES };
