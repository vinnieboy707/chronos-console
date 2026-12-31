// PURPOSE: Artifactsrc module or file in chronos-console.
'use strict';
// Is a compiled contract artifact a build of the source file it names? A contract source can change on a machine that
// has no compiler (the 3.3.0 source landed that way, 2026-12-18), and then the JSON next to it is an older build. The
// bytecode is still hash-bound to its own JSON (lib/deploy.loadArtifact), so it is not tampered with, but deploying it
// would send an older contract than the source on disk describes. `chronos deploy` refuses that here, by name.
//
// An artifact names its source by a repository path in `origin` (contracts/v3/ChronosFlashArbV3.json does). V1 and V2
// name theirs in prose and are covered by lib/deploy.loadArtifact's own `source` check, so they are not judged here.
// Reads files only. Sends nothing.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** → null when the artifact is a build of its source on disk (or names no source path), else { origin, onDisk, built } */
function sourceDrift(art, root = ROOT) {
  const origin = art && typeof art.origin === 'string' && /^[\w./-]+\.sol$/.test(art.origin) && !art.origin.split('/').includes('..') ? art.origin : null;
  if (!origin) return null;
  const file = path.join(root, origin);
  if (!fs.existsSync(file)) return { origin, onDisk: null, built: art.sourceSha256 || null };
  const onDisk = sha256(fs.readFileSync(file, 'utf8'));
  return onDisk === art.sourceSha256 ? null : { origin, onDisk, built: art.sourceSha256 || null };
}

/** throws (nothing was sent) when the artifact is not a build of the source it names; returns true otherwise */
function assertBuiltFromSource(art, root = ROOT) {
  const d = sourceDrift(art, root);
  if (d) {
    const build = path.posix.join(path.posix.dirname(d.origin), 'build.cjs');
    const seen = d.onDisk ? `the file hashes to ${d.onDisk.slice(0, 12)}…` : 'the file is missing';
    throw new Error(`${(art && art.contract) || 'this contract'} artifact is not a build of ${d.origin}: it was built from source sha256 ${String(d.built).slice(0, 12)}…, ${seen}. Rebuild it: node ${build} (needs npm ci). Nothing was sent.`);
  }
  return true;
}

module.exports = { sourceDrift, assertBuiltFromSource };
