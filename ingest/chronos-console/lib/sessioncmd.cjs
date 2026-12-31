// PURPOSE: Sessioncmd module or file in chronos-console.
'use strict';
// `chronos session`: the every-session hygiene pass. Fully read-only: nothing is sent, signed, spent or
// changed — it reports the four things every session needs true, and `chronos session close` adds the
// session-close checklist (HANDOFF entry, report filing) once the checks pass.
const { execFileSync } = require('child_process');

/** → { ok, lines }. ok is false while the seal is broken or any doc is stale. */
function run(args) {
  const lines = ['◆ CHRONOS session — hygiene every session starts (and closes) with; read-only, nothing sent'];
  let ok = true;
  try {
    const v = require('./integrity.cjs').verify();
    const bad = v.changed.length + v.missing.length + v.added.length;
    lines.push(bad || v.deps ? `  seal: BROKEN (${[...v.changed, ...v.missing, ...v.added].slice(0, 5).join(', ')}${bad > 5 ? ` +${bad - 5} more` : ''}${v.deps ? '; ' + v.deps : ''})` : `  seal: ok (${v.count} files, ${v.sealedAt || 'unsealed'})`);
    if (bad || v.deps) ok = false;
  } catch (e) { lines.push(`  seal: could not check (${String((e && e.message) || e).slice(0, 100)})`); ok = false; }
  try {
    const problems = require('./docs.cjs').check();
    lines.push(problems.length ? `  docs: STALE (${problems.length}): ${problems.slice(0, 3).join(' · ')}${problems.length > 3 ? ` (+${problems.length - 3} more)` : ''} — run chronos docs` : '  docs: current');
    if (problems.length) ok = false;
  } catch (e) { lines.push(`  docs: could not check (${String((e && e.message) || e).slice(0, 100)})`); ok = false; }
  try {
    const C = require('./catalog.cjs');
    const groups = {};
    for (const s of C.SECRETS) { if (!s.secret) continue; const v = process.env[s.key]; if (v !== undefined && v !== '') groups[s.group] = (groups[s.group] || 0) + 1; }
    const total = Object.values(groups).reduce((a, b) => a + b, 0);
    lines.push(`  env: ${total} secret names set in this shell${Object.keys(groups).length ? ` (${Object.entries(groups).map(([g, n]) => `${g} ${n}`).join(', ')})` : ''} — values never shown; missing ones: chronos keys inject`);
  } catch (e) { lines.push(`  env: could not check (${String((e && e.message) || e).slice(0, 100)})`); }
  try {
    const out = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8', timeout: 15000 });
    const n = out.split('\n').filter((l) => l.trim()).length;
    lines.push(n ? `  tree: ${n} uncommitted change(s) — commit the sealed change-set before new work` : '  tree: clean');
  } catch (_) { lines.push('  tree: unknown (no git here)'); }
  if ((args || [])[0] === 'close') {
    lines.push('', ok
      ? '  close: all green — append the session to HANDOFF.md, file it (chronos handoff), commit.'
      : '  close: blocked — fix the BROKEN/STALE lines above first (chronos docs, chronos seal), then close again.');
  } else {
    lines.push('  next: chronos session close at the end, after HANDOFF + commit.');
  }
  return { ok, lines };
}

module.exports = { run };
