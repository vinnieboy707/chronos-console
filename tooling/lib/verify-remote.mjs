#!/usr/bin/env node
// PURPOSE: VERIFY-REMOTE — a push is not finished when `git push` exits 0; it is finished when the remote proves it.
// VERIFY-REMOTE — a push is not finished when `git push` exits 0; it is finished when the remote proves it.
//
//   node tooling/lib/verify-remote.mjs            # every check
//   node tooling/lib/verify-remote.mjs --no-http  # offline: skip the live-page checks
//
// Checks, in order: the tree is clean, local HEAD equals upstream/main and fresh/main, the working branch is not
// ahead or behind, the seal verifies, the ledger has nothing stale, the release archive is present and its digest is
// printed, and the three published pages answer 200. Anything that cannot be checked is a FAILURE, not a skip: a
// push nobody could verify is not a push anybody can rely on.
//
// Exit 0 only when every check passes, and then the last line is `VERIFIED — …`. Any other outcome prints
// `NOT VERIFIED` and exits 1, so a caller cannot mistake a partial run for success.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONSOLE = path.join(REPO, 'ingest', 'chronos-console');
const REMOTES = ['upstream', 'fresh'];
const PAGES = [
  'https://vinnieboy707.github.io/chronos-docs/',
  'https://vinnieboy707.github.io/chronos-docs/walkthrough.html',
  'https://vinnieboy707.github.io/chronos-docs/report.html',
];
const NO_HTTP = process.argv.includes('--no-http');
// The token stays in the environment; the helper reads it there, so it never appears in the process arguments.
const HELPER = '!f() { echo username=x-access-token; echo "password=${GITHUB_TOKEN}"; }; f';

const rows = [];
function record(ok, label, detail) {
  rows.push({ ok, label, detail });
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` · ${detail}` : ''}`);
  return ok;
}

function git(args) {
  const r = spawnSync('git', args, { cwd: REPO, encoding: 'utf8', env: process.env });
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

function remoteMain(remote) {
  const url = git(['remote', 'get-url', remote]).out;
  if (!url) return { ok: false, detail: `no remote named ${remote}` };
  if (!process.env.GITHUB_TOKEN) return { ok: false, detail: 'GITHUB_TOKEN is not set, so the remote cannot be read' };
  const r = spawnSync('git', ['-c', `credential.helper=${HELPER}`, 'ls-remote', url, 'refs/heads/main'], {
    cwd: REPO, encoding: 'utf8', env: process.env,
  });
  const line = (r.stdout || '').trim();
  if (r.status !== 0 || !line) return { ok: false, detail: `could not read ${remote}/main` };
  return { ok: true, sha: line.split(/\s+/)[0], url };
}

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', env: process.env, maxBuffer: 8 * 1024 * 1024 });
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

console.log('verify-remote — proving the push, not assuming it');

const head = git(['rev-parse', 'HEAD']).out;
const short = head.slice(0, 8);
console.log(`  commit ${short}`);

// 1. Nothing uncommitted. A dirty tree means the pushed tree is not the tree you are looking at.
const dirty = git(['status', '--porcelain']).out;
record(!dirty, 'working tree clean', dirty ? `${dirty.split('\n').length} path(s) changed or untracked` : '');

// 2. Both remotes carry exactly this commit.
let remotesOk = true;
for (const remote of REMOTES) {
  const r = remoteMain(remote);
  if (!r.ok) { remotesOk = record(false, `${remote}/main`, r.detail) && remotesOk; continue; }
  remotesOk = record(r.sha === head, `${remote}/main == ${short}`, r.sha === head ? '' : `remote is ${r.sha.slice(0, 8)}`) && remotesOk;
}

// 3. Nothing left unpushed in either direction.
if (remotesOk) {
  const ahead = git(['rev-list', '--count', 'HEAD..upstream/main']).out;
  const behind = git(['rev-list', '--count', 'upstream/main..HEAD']).out;
  record(ahead === '0' && behind === '0', 'no divergence from upstream/main', `ahead ${behind}, behind ${ahead}`);
}

// 4. The seal still describes the code that shipped.
const seal = run(process.execPath, ['bin/chronos.cjs', 'verify'], CONSOLE);
record(seal.code === 0, 'seal verifies', (seal.out || seal.err).split('\n').filter(Boolean).pop() || 'no output');

// 5. The ledger is not stale: an open item with no progress note is work quietly rotting.
const ledger = run(process.execPath, [path.join(REPO, 'tooling', 'openwork.mjs'), 'check'], REPO);
record(ledger.code === 0, 'ledger has nothing stale', (ledger.out || ledger.err).split('\n').filter(Boolean).pop() || '');

// 6. The archive a device would install exists, and its digest is on the record.
try {
  const version = JSON.parse(fs.readFileSync(path.join(CONSOLE, 'package.json'), 'utf8')).version;
  const archive = `chronos-console-${version}.tgz`;
  const file = path.join(REPO, archive);
  if (!fs.existsSync(file)) {
    record(false, `archive ${archive}`, 'missing: a device has nothing to install');
  } else {
    const bytes = fs.readFileSync(file);
    const digest = crypto.createHash('sha256').update(bytes).digest('hex');
    record(true, `archive ${archive}`, `${bytes.length.toLocaleString('en-US')} bytes · sha256 ${digest.slice(0, 16)}…`);
  }
} catch (e) {
  record(false, 'archive', `could not read the console version: ${e.message}`);
}

// 7. The published pages answer. A site that 404s is not documentation.
if (NO_HTTP) {
  record(false, 'live pages', 'skipped by --no-http, so this run cannot claim VERIFIED');
} else {
  for (const url of PAGES) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'follow' });
      record(r.ok, url.replace('https://vinnieboy707.github.io/chronos-docs/', '/'), `HTTP ${r.status}`);
    } catch (e) {
      record(false, url, `unreachable: ${e.message}`);
    }
  }
}

const failed = rows.filter((r) => !r.ok);
if (failed.length) {
  console.log(`\nNOT VERIFIED — ${failed.length} of ${rows.length} checks failed. Do not report this push as done.`);
  for (const f of failed) console.log(`  ✗ ${f.label}${f.detail ? ` · ${f.detail}` : ''}`);
  process.exit(1);
}
console.log(`\nVERIFIED — ${short} on ${REMOTES.length} remotes, seal intact, ledger current, archive and pages answering (${rows.length} checks).`);
