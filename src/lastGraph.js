'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

const fileOf = (context) => context.storageUri && path.join(context.storageUri.fsPath, 'last-graph.json');

/** The graph shown last in this window's folder, so that the page can start with it. null when there is none for this key. */
async function readLast(context, key) {
  try {
    const last = JSON.parse(await fs.readFile(fileOf(context), 'utf8'));
    return last.key === key ? last.data : null;
  } catch {
    return null; // there is no file yet, or it is damaged. The real graph is on its way
  }
}

async function keepLast(context, key, data) {
  const file = fileOf(context);
  if (!file) return; // a window without a folder
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(`${file}.new`, JSON.stringify({ key, data }));
  await fs.rename(`${file}.new`, file); // never half a file
}

module.exports = { readLast, keepLast };
