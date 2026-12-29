'use strict';
const path = require('node:path');
const git = require('./git');

const COMMIT_FORMAT = '%H%x1f%P%x1f%an%x1f%ar%x1f%D%x1f%s';
const records = (out, separator = '\n') => out.split(separator).filter(Boolean).map((line) => line.split('\x1f'));

/** selection: revision arguments from Git itself, such as a full ref name or a commit id. */
async function listCommits(repo, selection, limit) {
  const out = await git.run(repo, ['log', '-z', `--format=${COMMIT_FORMAT}`, '-n', String(limit + 1), ...selection, '--']);
  const commits = records(out, '\0').map(([sha, parents, author, age, refs, ...subject]) => ({
    sha, author, age, subject: subject.join('\x1f'), isMerge: parents.includes(' '),
    refs: refs.split(', ').filter((ref) => ref && !ref.endsWith('/HEAD') && ref !== 'HEAD').map((ref) => ref.replace('HEAD -> ', '')),
  }));
  return { commits: commits.slice(0, limit), hasMore: commits.length > limit };
}

/** What head has that base does not. Files are compared from the point where the two split, as in a pull request. */
async function compareRefs(repo, base, head) {
  const [counts, start, sha] = await Promise.all([
    git.run(repo, ['rev-list', '--left-right', '--count', `${base}...${head}`, '--']),
    git.run(repo, ['merge-base', base, head], { okCodes: [0, 1] }),
    git.run(repo, ['rev-parse', '--verify', `${head}^{commit}`]),
  ]);
  if (!start.trim()) throw new Error('These branches share no history.');
  const [behind, ahead] = counts.trim().split('\t').map(Number);
  return { ahead, behind, details: await git.compare(repo, start.trim(), sha.trim()) };
}

async function getStashList(repo) {
  const out = await git.run(repo, ['stash', 'list', '-z', '--format=%H%x1f%ar%x1f%gs']);
  return records(out, '\0').map(([sha, age, ...text]) => {
    const [, branch, message] = text.join('\x1f').match(/^(?:WIP on|On) (.+?): (.*)$/s) ?? [null, '', text.join('\x1f')];
    return { sha, age, branch, message };
  });
}

async function getTags(repo) {
  const format = '%(refname)%1f%(objectname)%1f%(*objectname)%1f%(creatordate:relative)%1f%(contents:subject)';
  const out = await git.run(repo, ['for-each-ref', '--sort=-creatordate', `--format=${format}`, 'refs/tags']);
  return records(out).map(([full, object, peeled, age, subject]) => ({
    full, name: full.slice('refs/tags/'.length), sha: peeled || object, age, subject,
  }));
}

/** The host and project of a remote address, without any name or password in it. */
function shortAddress(url) {
  const match = url.match(/^(?:\w+:\/\/)?(?:[^@/]+@)?([^:/]+)(?::\d+)?[:/](.+?)(?:\.git)?\/?$/);
  return match ? `${match[1]} · ${match[2]}` : url;
}

async function getRemotes(repo) {
  const out = await git.run(repo, ['config', '--get-regexp', '^remote\\..*\\.url$'], { okCodes: [0, 1] });
  return out.split('\n').filter(Boolean).map((line) => {
    const [, name, url] = line.match(/^remote\.(.+)\.url (.*)$/);
    return { name, address: shortAddress(url) };
  });
}

async function getWorktrees(repo) {
  const out = await git.run(repo, ['worktree', 'list', '--porcelain']);
  return Promise.all(out.trim().split('\n\n').map(async (block) => {
    const field = (name) => block.match(new RegExp(`^${name} (.*)$`, 'm'))?.[1];
    const folder = path.resolve(field('worktree')); // Git writes C:/ where Windows has C:\
    const status = await git.run(folder, ['status', '--porcelain', '-z']).catch(() => null); // null: the folder is gone
    return {
      folder, name: path.basename(folder), sha: field('HEAD'), branch: field('branch')?.replace('refs/heads/', ''),
      isOpen: folder === repo, isMissing: status === null, changes: status ? status.split('\0').filter(Boolean).length : 0,
    };
  }));
}

/** People with commits on the current branch, most commits first. */
async function getContributors(repo) {
  const [out, me] = await Promise.all([
    git.run(repo, ['log', '--format=%aE%x1f%aN%x1f%ar', 'HEAD', '--']),
    git.run(repo, ['config', 'user.email'], { okCodes: [0, 1] }),
  ]);
  const people = new Map();
  for (const [email, name, age] of records(out)) {
    const person = people.get(email) ?? { email, name, age, count: 0, isYou: email === me.trim() }; // newest commit comes first
    people.set(email, { ...person, count: person.count + 1 });
  }
  return [...people.values()].sort((a, b) => b.count - a.count);
}

module.exports = { listCommits, compareRefs, getStashList, getTags, getRemotes, getWorktrees, getContributors, shortAddress };
