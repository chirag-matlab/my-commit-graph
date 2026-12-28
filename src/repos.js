'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const git = require('./git');

const SCAN_DEPTH = 2; // a workspace folder, its folders, and their folders

async function scan(folder, depth) {
  const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []); // unreadable folders hold no repos for us
  const found = entries.some((entry) => entry.name === '.git') ? [folder] : [];
  if (!depth) return found;
  const inside = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules');
  const nested = await Promise.all(inside.map((entry) => scan(path.join(folder, entry.name), depth - 1)));
  return [...found, ...nested.flat()];
}

/** Every repository in, or around, the open folders. No file has to be opened first. */
async function findRepos(folders, known = []) {
  const [around, inside] = await Promise.all([
    Promise.all(folders.map((folder) => git.run(folder, ['rev-parse', '--show-toplevel']).then((out) => out.trim(), () => null))),
    Promise.all(folders.map((folder) => scan(folder, SCAN_DEPTH))),
  ]);
  const all = [...around.filter(Boolean), ...inside.flat(), ...known];
  const real = await Promise.all(all.map((root) => fs.realpath(root).catch(() => null)));
  return [...new Set(real.filter(Boolean))].sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
}

module.exports = { findRepos };
