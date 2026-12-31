// PURPOSE: Autoseal module or file in chronos-console.
'use strict';
// Staggered change-set publisher: seal → gate (cached when inputs are unchanged) → commit TRACKED changes only.
//
// Why not "on every memory tick": memory is an effect, not a request. The signals that mean work is waiting are a
// modified tracked file, a seal that no longer matches, and an idle window long enough that nothing is mid-edit. A
// single-flight lock makes two runs impossible, and every mode is opt-in (default dry-run), so nothing commits behind
// your back the first time you try it.
//
// It never adds untracked files: the console's own root holds archives, scratch dirs and probe output, and an
// auto `git add -A` would sweep them into history. It never pushes without a credential: a missing GITHUB_TOKEN is
// reported as the reason, not retried in a loop.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const LOCK = 'autoseal.lock';
const LOCK_STALE_MS = 10 * 60000;
const IDLE_DEFAULT_SEC = 60;

/** porcelain → tracked modifications (never `??`), untracked (reported, never committed), and conflicts. */
function parseStatus(text) {
  const tracked = []; const untracked = []; const conflicts = [];
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    const code = line.slice(0, 2); const file = line.slice(3).trim();
    if (code === '??') { untracked.push(file); continue; }
    if (/^(DD|AU|UD|UA|DU|AA|UU)$/.test(code)) { conflicts.push(file); continue; }
    tracked.push(file);
  }
  return { tracked, untracked, conflicts };
}

function acquire(dataDir, { now = Date.now(), pid = process.pid, staleMs = LOCK_STALE_MS } = {}) {
  const file = path.join(dataDir, LOCK);
  try {
    const held = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (held && Number(now) - Number(held.at || 0) < staleMs) return { ok: false, why: `another run is in flight since ${new Date(held.at).toISOString()}` };
  } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no lock, or a broken one: take it */ }
  try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ at: now, pid })); return { ok: true, file }; }
  catch (e) { return { ok: false, why: `cannot write the lock: ${e.message}` }; }
}

function release(file) { try { fs.unlinkSync(file); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* already gone */ } }

/** newest modification time among the tracked files git just named, so "idle" means "nobody is typing". */
function newestMtime(root, files) {
  let newest = 0;
  for (const f of files) { try { newest = Math.max(newest, fs.statSync(path.join(root, f)).mtimeMs); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* deleted in the same run */ } }
  return newest;
}

/**
 * mode: 'dry-run' (print the plan, touch nothing) · 'seal' (lock + seal) · 'commit' (lock + seal + gate + commit).
 * Returns { ok, why, did, tracked, untracked }.
 */
function once({ mode = 'dry-run', root, dataDir, now = Date.now(), log = () => {}, git = null, gate = null, idleSec = null } = {}) {
  const runGit = git || ((args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }));
  const status = runGit(['status', '--porcelain']);
  if (status.status !== 0) return { ok: false, why: `git status failed: ${(status.stderr || '').trim().slice(0, 120)}` };
  const { tracked, untracked, conflicts } = parseStatus(status.stdout);
  if (conflicts.length) return { ok: false, why: `merge conflict in ${conflicts.slice(0, 3).join(', ')}` };
  if (!tracked.length) { log('nothing to seal: no tracked file is modified'); return { ok: true, why: 'clean', did: 'nothing', tracked, untracked }; }

  const idle = Number(idleSec === null ? process.env.CHRONOS_AUTOSEAL_IDLE_SEC : idleSec);
  const idleMs = (Number.isFinite(idle) && idle >= 0 ? idle : IDLE_DEFAULT_SEC) * 1000;
  const quietFor = now - newestMtime(root, tracked);
  if (idleMs > 0 && quietFor < idleMs) {
    const why = `not idle yet: last edit ${Math.round(quietFor / 1000)} s ago (needs ${Math.round(idleMs / 1000)} s)`;
    log(why); return { ok: true, why, did: 'nothing', tracked, untracked };
  }

  if (mode === 'dry-run') {
    log(`would seal ${tracked.length} tracked file(s), run the gate, then commit — untracked (${untracked.length}) would stay out: ${untracked.slice(0, 3).join(', ')}${untracked.length > 3 ? ', …' : ''}`);
    return { ok: true, why: 'dry run', did: 'nothing', tracked, untracked };
  }

  const lock = acquire(dataDir, { now });
  if (!lock.ok) { log(lock.why); return { ok: false, why: lock.why, did: 'nothing', tracked, untracked }; }
  try {
    const seal = require('child_process').spawnSync(process.execPath, [path.join(root, 'bin', 'chronos.cjs'), 'seal', '--yes'], { cwd: root, encoding: 'utf8' });
    if (seal.status !== 0) return { ok: false, why: `seal refused: ${(seal.stdout + seal.stderr).trim().split('\n').slice(-1)[0]}` };
    log(`sealed (${tracked.length} tracked change(s))`);
    if (mode === 'seal') return { ok: true, why: 'sealed', did: 'seal', tracked, untracked };

    const G = gate || require('./releasegate.cjs');
    const r = G.check({ log: (l) => log('  ' + l) });
    if (!r.ok) return { ok: false, why: `gate failed (${r.results.filter((x) => !x.ok).length} check(s)); nothing committed`, did: 'seal', tracked, untracked };
    log(`gate green${r.cached ? ` (${r.cached} cached)` : ''}`);

    const msg = `chore(seal): ${new Date(now).toISOString()} · ${tracked.length} tracked file(s)\n\nSealed by chronos autoseal after a green gate. Untracked files are never included.\n`;
    const add = runGit(['add', '-u']);
    if (add.status !== 0) return { ok: false, why: `git add -u failed: ${(add.stderr || '').trim().slice(0, 120)}`, did: 'seal', tracked, untracked };
    const commit = runGit(['commit', '-m', msg]);
    if (commit.status !== 0) return { ok: false, why: `git commit failed: ${(commit.stdout + commit.stderr).trim().slice(0, 160)}`, did: 'seal', tracked, untracked };
    log(`committed: ${(commit.stdout || '').split('\n')[0]}`);

    if (String(process.env.CHRONOS_AUTOPUSH || 'off') !== 'on') { log('not pushed: CHRONOS_AUTOPUSH is off'); return { ok: true, why: 'committed', did: 'commit', tracked, untracked }; }
    if (!process.env.GITHUB_TOKEN) { log('not pushed: GITHUB_TOKEN is not set'); return { ok: true, why: 'committed, not pushed', did: 'commit', tracked, untracked }; }
    const push = runGit(['push', 'upstream', 'HEAD:main']);
    if (push.status !== 0) return { ok: false, why: `push failed: ${(push.stderr || '').trim().split('\n').slice(-1)[0]}`, did: 'commit', tracked, untracked };
    log('pushed to upstream main');
    return { ok: true, why: 'pushed', did: 'push', tracked, untracked };
  } finally { release(lock.file); }
}

module.exports = { once, parseStatus, acquire, release, LOCK, IDLE_DEFAULT_SEC };
