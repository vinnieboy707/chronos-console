// PURPOSE: Releasebranch module or file in chronos-console.
'use strict';
// The default branch must not fall behind the version being released. The gate reads the version in the default
// branch's package.json and compares it with this tree's in CHANGELOG order: the release being prepared may be one
// ahead of the default branch, never more, so a version cannot ship while main still sits at an older one. An
// installed copy has no repository to read, and then this says "not checked" rather than guessing either way.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// The release in preparation is the one version allowed to be missing from the default branch.
const ALLOWED = 1;
// The refs that name a default branch, in the order this console's own repositories carry them.
const REFS = ['refs/remotes/upstream/main', 'refs/remotes/origin/main', 'refs/heads/main'];
const HEADING = /^## (\d+\.\d+\.\d+) — /gm;

/** the version headings of a CHANGELOG, newest first */
function versions(text) {
  return [...String(text || '').matchAll(HEADING)].map((m) => m[1]);
}

/**
 * What the two versions say about the default branch.
 * current: the default branch has this version · preparing: it has the one before it, the release being prepared ·
 * behind: it is further back than that · ahead: it is newer than this tree ·
 * unknown: one of the versions has no CHANGELOG entry, so nothing is claimed.
 */
function verdict({ version, mainVersion, order }) {
  const list = Array.isArray(order) ? order : [];
  if (!version || !mainVersion) return { state: 'unknown', why: 'no version to compare' };
  const i = list.indexOf(version), j = list.indexOf(mainVersion);
  if (i < 0) return { state: 'unknown', why: `this version ${version} has no CHANGELOG entry` };
  if (j < 0) return { state: 'unknown', why: `the default branch's version ${mainVersion} has no CHANGELOG entry` };
  const behind = j - i; // the list is newest first, so an older default branch sits at a higher index
  if (behind === 0) return { state: 'current', behind };
  if (behind < 0) return { state: 'ahead', behind };
  if (behind <= ALLOWED) return { state: 'preparing', behind };
  return { state: 'behind', behind };
}

/** one git read; null when git is absent, the folder is not a repository, or the command fails */
function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 15000 });
  return r.status === 0 ? String(r.stdout || '').trim() : null;
}

/** the repository this copy sits in and the ref that names its default branch, or why neither can be read */
function locate(root) {
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (!top) return { known: false, why: 'no git repository in this copy' };
  for (const ref of REFS) {
    const sha = git(top, ['rev-parse', '--verify', '--quiet', ref]);
    if (sha) return { known: true, top, ref, sha };
  }
  return { known: false, why: 'no main branch is recorded here (git fetch it first)' };
}

/** the gate's step: { ok, detail, fix } — never a failure when the answer cannot be established */
function check({ root = path.join(__dirname, '..'), version } = {}) {
  const at = locate(root);
  if (!at.known) return { ok: true, detail: `not checked: ${at.why}` };
  const rel = path.relative(at.top, root).split(path.sep).join('/');
  const file = (rel ? rel + '/' : '') + 'package.json';
  let mainVersion = null;
  try { mainVersion = JSON.parse(git(at.top, ['show', `${at.ref}:${file}`])).version; } catch (_) { mainVersion = null; }
  let order = [];
  try { order = versions(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')); } catch (_) { order = []; }
  const v = verdict({ version, mainVersion, order });
  const name = at.ref.replace(/^refs\/remotes\//, '').replace(/^refs\/heads\//, '');
  if (v.state === 'unknown') return { ok: true, detail: `not checked: ${v.why}` };
  if (v.state === 'current') return { ok: true, detail: `${name} is at v${mainVersion}` };
  if (v.state === 'ahead') return { ok: true, detail: `${name} is at v${mainVersion}, ahead of this v${version}: nothing to bring up` };
  if (v.state === 'preparing') return { ok: true, detail: `${name} is at v${mainVersion}; v${version} is the release being prepared` };
  return {
    ok: false,
    detail: `${name} is at v${mainVersion}, ${v.behind} releases behind v${version}`,
    fix: 'publish the newest shipped release to the default branch and tag it (docs/RELEASING.md step 9): '
      + 'git push upstream <release-commit>:main, then git tag v<version> and git push upstream v<version>',
  };
}

module.exports = { check, verdict, versions, locate, ALLOWED, REFS };
