'use strict';

const numbers = (version) => version.split('.').map(Number);

/** Tell people about new features only: 0.14.x to 0.15.x, not a small fix, a downgrade or a first install. */
function isFeatureUpdate(before, now) {
  if (!before) return false;
  const [oldMajor, oldMinor] = numbers(before);
  const [major, minor] = numbers(now);
  return major > oldMajor || (major === oldMajor && minor > oldMinor);
}

/** The first line written for a version in the changelog, without its formatting. */
function headline(changelog, version) {
  const [, part = ''] = `\n${changelog}`.split(`\n## ${version}`);
  return part.split('\n## ')[0].match(/^- (.+)$/m)?.[1].replaceAll('**', '') ?? '';
}

module.exports = { isFeatureUpdate, headline };
