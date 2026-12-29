'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

/** A throwaway repository with fixed names and dates. */
function makeRepo(t) {
  const repo = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'commit-graph-')));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  let clock = 1_700_000_000;
  const g = (...args) => {
    clock += 60;
    const date = `${clock} +0000`;
    const env = {
      ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
    };
    return execFileSync('git', args, { cwd: repo, env, encoding: 'utf8', stdio: 'pipe' }).trim();
  };
  const write = (name, text) => fs.writeFileSync(path.join(repo, name), text);
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 'Ann Lee');
  g('config', 'user.email', 'ann@example.com');
  g('config', 'commit.gpgsign', 'false');
  g('config', 'core.autocrlf', 'false'); // Git for Windows turns it on
  return { repo, g, write };
}

module.exports = { makeRepo };
