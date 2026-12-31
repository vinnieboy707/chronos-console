// PURPOSE: Timeline module or file in chronos-console.
'use strict';
// TIMELINE — the order of operations, written twice and proved once.
//
// A change-set has one correct order (read → unlock → edit → last-edit → seal → commit → push → close), and each phase
// is gated by a real moment in tooling/triggers.mjs. A day has one correct clock (the log review every half hour, the
// brief before the first scan, the weekly Monday, the board on the first). Timing is a property of the dependency, not
// of taste: a phase may only run when everything it needs has already produced its proof, and a job may only read an
// artifact whose producer ran before it.
//
// `audit` is the part that matters: it fails a phase that requires something later, a duplicate order, a moment that
// is not a trigger, a cron line that disagrees with its own sentence, and a daily job that reads a file written after
// it. Faults carry the fix; contradictions that predate this module are warnings, not faults, and are printed either
// way. Read-only: no network, no writes, and `now` is injected so the next-run arithmetic is testable.
const HALF_HOUR = 30 * 60 * 1000;
const _DAY = 24 * 60 * 60 * 1000;

// The moments as they exist in tooling/triggers.mjs. The test reads that file and refuses a name this list invents.
const MOMENTS = ['prompt', 'first-edit', 'last-edit', 'seal', 'commit', 'push', 'publish', 'deploy', 'merge', 'update'];

// One change-set, in the only order that works. `proves` is the artifact or output that shows the phase ran, so a
// skipped phase is visible rather than assumed. `blocks` says what skipping it would let through.
const PHASES = [
  {
    id: 'read', order: 1, moment: 'prompt', command: 'node tooling/triggers.mjs run prompt',
    requires: [], proves: 'the plan order printed, with ledger, plan, open work, vocabulary and docs all passing',
    blocks: 'starting work that outranks an open ledger item, and editing against drifted words',
  },
  {
    id: 'unlock', order: 2, moment: 'first-edit', command: 'node bin/chronos.cjs unlock',
    requires: ['read'], proves: 'a writable tree (sealed code is read-only until this runs)',
    blocks: 'editing a sealed file by accident, which the integrity check would report as drift',
  },
  {
    id: 'edit', order: 3, moment: 'first-edit', command: 'the edits themselves, one change-set',
    requires: ['unlock'], proves: 'the diff, which is the only thing a commit describes',
    blocks: 'a change-set that mixes two unrelated intents, which no gate can review',
  },
  {
    id: 'last-edit', order: 4, moment: 'last-edit', command: 'node tooling/triggers.mjs run last-edit',
    requires: ['edit'], proves: 'syntax, vocabulary and documentation checks passing on the final text',
    blocks: 'sealing a file that does not parse or a word that already drifted',
  },
  {
    id: 'seal', order: 5, moment: 'seal', command: 'node tooling/triggers.mjs run seal && node bin/chronos.cjs seal --yes',
    requires: ['last-edit'], proves: 'SEAL.json matching every code file, with the full suite passing inside the trigger',
    blocks: 'shipping code whose own tests fail, and an archive that installs to different hashes than it claims',
  },
  {
    id: 'commit', order: 6, moment: 'commit', command: 'node tooling/triggers.mjs run commit',
    requires: ['seal'], proves: 'the six commit checks passing: words, docs, ledger, audit, policy, tiers',
    blocks: 'a commit that is not the claim it makes',
  },
  {
    id: 'push', order: 7, moment: 'push', command: 'node tooling/triggers.mjs run push',
    requires: ['commit'], proves: 'gate-fresh passing on the exact commit, tree unchanged while it ran',
    blocks: 'an ungated push, and a gate that passed on a tree nobody pushed',
  },
  {
    id: 'close', order: 8, moment: 'prompt', command: 'node tooling/openwork.mjs done <id> --proof "<command output>"',
    requires: ['push'], proves: 'the ledger item closed with the output that closed it',
    blocks: 'an item that says done without evidence', landsIn: 'the next commit: the close is itself a change-set',
  },
];

// The day, as a clock. `every`/`weekday`/`dayOfMonth` + `at` are the schedule; `cron` is the line the device runs and
// must agree with the sentence beside it. `reads` names an artifact this job consumes, when one job produces it.
// `command` must name a command bin/chronos.cjs dispatches: test/timeline.test.cjs reads its `case` labels and refuses
// one it does not (the logwatch line once named a command that exists nowhere; the command is `watch-logs`).
const DAILY = [
  {
    id: 'logwatch', every: '30m', cron: '*/30 * * * *', command: 'chronos watch-logs',
    what: 'reads the narration, the incidents, the daemon ring and the portal heartbeat, and writes one finding — including "nothing to report"',
    why: 'silence must be evidence: a run that finds nothing still leaves a line saying it looked',
    produces: 'data/live/logwatch.json', reads: null, owner: false, tier: null,
  },
  {
    id: 'brief', at: '07:30', cron: '30 7 * * *', command: 'chronos report brief',
    what: 'the two-page operator brief: what the engine did, what needs you, the one move',
    why: 'before the first scan, so the day starts from a measured state rather than a memory of one',
    produces: 'org/reports/<date>-brief.pdf', reads: null, owner: true, tier: 'brief',
  },
  {
    id: 'weekly', weekday: 1, at: '08:00', cron: '0 8 * * 1', command: 'chronos report weekly',
    what: 'the engineering review: what changed, what it proved, what runs next',
    why: 'Monday, because the week is planned before it is spent',
    produces: 'org/reports/<date>-weekly.pdf', reads: null, owner: true, tier: 'weekly',
  },
  {
    id: 'board', dayOfMonth: 1, at: '08:00', cron: '0 8 1 * *', command: 'chronos report board',
    what: 'the CEO pack: goals, numbers, problems, decisions and the road to the first trade',
    why: 'the first, so the month is decided before the month decides',
    produces: 'org/reports/<date>-board.pdf', reads: null, owner: true, tier: 'board',
  },
  {
    id: 'status', weekday: 6, at: '09:15', cron: '15 9 * * 6', command: 'chronos report status',
    what: 'the full-disclosure report anyone can read',
    why: 'the tier is written on demand after each change; this line exists so the library is never silent for a week',
    produces: 'org/reports/<date>-status.pdf', reads: null, owner: true, tier: 'status',
  },
];

// Real work that has no clock yet. Named here rather than left out, because a job nobody schedules is a job that
// runs when someone remembers it — which is how a monitor becomes an ornament.
const UNSCHEDULED = [
  { id: 'monitor', command: 'chronos monitor --from <rows>', what: 'turns measured rows into findings and approval-gated adjustments', why: 'no cron line exists for it on this tree: it runs when typed, so its findings arrive late' },
];

const two = (n) => String(n).padStart(2, '0');

/** the crontab line the schedule implies, so a sentence and its cron cannot drift apart */
function cronFor(e) {
  if (e.every === '30m') return '*/30 * * * *';
  const [h, m] = String(e.at || '').split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  if ((e.weekday !== null && e.weekday !== undefined)) return `${m} ${h} * * ${e.weekday}`;
  if ((e.dayOfMonth !== null && e.dayOfMonth !== undefined)) return `${m} ${h} ${e.dayOfMonth} * *`;
  return `${m} ${h} * * *`;
}

/** the next time this entry runs, in UTC ms, from `now` — computed, never printed as a constant */
function nextRun(e, now = Date.now()) {
  if (e.every === '30m') return Math.ceil(now / HALF_HOUR) * HALF_HOUR;
  if (!e.at) return null;
  const [h, m] = String(e.at).split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  const d = new Date(now);
  const at = (dayOffset) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + dayOffset, h, m, 0, 0);
  if ((e.weekday !== null && e.weekday !== undefined)) {
    for (let i = 0; i <= 8; i++) {
      const t = at(i);
      if (new Date(t).getUTCDay() === e.weekday && t > now) return t;
    }
    return null;
  }
  if ((e.dayOfMonth !== null && e.dayOfMonth !== undefined)) {
    for (let i = 0; i <= 62; i++) {
      const t = at(i);
      if (new Date(t).getUTCDate() === e.dayOfMonth && t > now) return t;
    }
    return null;
  }
  const today = at(0);
  return today > now ? today : at(1);
}


/**
 * audit({phases, daily, moments, now}) → {faults, warnings, phases, daily}
 * A fault is an ordering error with a fix. A warning is a contradiction already in the tree that this module did not
 * create and will not paper over. Both are named with the command or field that resolves them.
 */
function audit({ phases = PHASES, daily = DAILY, moments = MOMENTS, now = Date.now() } = {}) {
  const faults = [];
  const warnings = [];

  // ---- change-set: order, references, moments
  const byId = new Map();
  for (const p of phases) {
    if (byId.has(p.id)) faults.push({ kind: 'duplicate-phase', at: p.id, why: 'two phases share this id', fix: 'rename one: a phase is identified by its id everywhere else' });
    byId.set(p.id, p);
  }
  const orders = new Set();
  for (const p of phases) {
    if (orders.has(p.order)) faults.push({ kind: 'duplicate-order', at: `${p.id} (${p.order})`, why: 'two phases claim the same position in the change-set', fix: 'give each phase a distinct order; the sequence is the contract' });
    orders.add(p.order);
    if (!moments.includes(p.moment)) faults.push({ kind: 'unknown-moment', at: p.id, why: `the moment "${p.moment}" is not a trigger moment`, fix: `use one of ${moments.join(', ')}, or add the moment to tooling/triggers.mjs first` });
    if (!p.command) faults.push({ kind: 'no-command', at: p.id, why: 'the phase names no command, so nobody can run it', fix: 'name the exact command that performs the phase' });
    if (!p.proves) faults.push({ kind: 'no-proof', at: p.id, why: 'the phase leaves no artifact, so a skipped phase looks like a finished one', fix: 'name what it leaves behind' });
    for (const r of p.requires || []) {
      const q = byId.get(r);
      if (!q) { faults.push({ kind: 'unknown-phase', at: p.id, why: `it requires "${r}", which is not a phase`, fix: 'name a real phase, or remove the requirement' }); continue; }
      if (q.order >= p.order) faults.push({ kind: 'requires-forward', at: `${p.id} needs ${r}`, why: `"${r}" runs at order ${q.order}, at or after "${p.id}" at ${p.order}: the requirement can never be satisfied`, fix: `move "${p.id}" after "${r}", or drop the requirement` });
    }
  }
  const sorted = [...phases].sort((a, b) => a.order - b.order);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].order === sorted[i - 1].order) continue; // already named as duplicate-order
    if (sorted[i].order < sorted[i - 1].order) faults.push({ kind: 'order', at: sorted[i].id, why: 'the order numbers are not increasing', fix: 'renumber in the sequence the gates require' });
  }

  // ---- the day: cron sentence, duplicates, and a consumer that reads a later producer
  const ids = new Set();
  for (const d of daily) {
    if (ids.has(d.id)) faults.push({ kind: 'duplicate-id', at: d.id, why: 'two clock entries share this id', fix: 'rename one' });
    ids.add(d.id);
    if (!d.command) faults.push({ kind: 'no-command', at: d.id, why: 'the clock entry runs nothing', fix: 'name the command the cron line runs' });
    const implied = cronFor(d);
    if (implied && d.cron && implied !== d.cron) {
      faults.push({ kind: 'cron-drift', at: d.id, why: `the schedule says "${d.at || d.every}" but the cron line is "${d.cron}" (it implies "${implied}")`, fix: 'make the sentence and the cron line the same statement' });
    }
    if (!nextRun(d, now)) faults.push({ kind: 'uncomputable', at: d.id, why: 'the schedule has no next run', fix: 'give it an "at", a weekday, a day of month or an interval' });
  }
  for (const c of daily) {
    if (!c.reads) continue;
    const producer = daily.find((p) => p.produces && p.produces === c.reads);
    if (!producer) continue; // produced outside the clock: not this audit's claim
    // In the next cycle, the producer must run first. Comparing the two next runs is the check that survives "daily at
    // 07:30 reads daily at 08:00": without it, that pair silently reads yesterday's copy every morning.
    const cAt = nextRun(c, now);
    const pAt = nextRun(producer, now);
    if ((cAt !== null && cAt !== undefined) && (pAt !== null && pAt !== undefined) && pAt > cAt) {
      faults.push({ kind: 'daily-order', at: `${c.id} reads ${c.reads}`, why: `"${producer.id}" next runs at ${stamp(pAt)}, after "${c.id}" at ${stamp(cAt)}, so it reads the previous copy or nothing`, fix: `run "${c.id}" after "${producer.id}", or drop the read` });
    }
  }

  // ---- contradictions the tree already had (warnings, printed, never silently fixed here)
  let tiers = null;
  try { tiers = require('./reporttiers.cjs').TIERS || null; } catch (e) { tiers = null; }
  if (tiers) {
    for (const d of daily) {
      if (!d.tier) continue;
      const t = tiers.find((x) => x.id === d.tier);
      if (t && /on demand/i.test(String(t.cadence || '')) && d.cron) {
        // an on-demand tier may still carry a convenience copy on the clock; that is not a conflict, and the tier's own
        // wording says which is the rule and which is the safety net
        if (t.cadence !== 'on demand') warnings.push({ kind: 'cadence-conflict', at: d.id, why: `the tier says "${t.cadence}", but chronos report schedule prints "${d.cron}"`, fix: `either drop the ${d.id} cron line, or give the tier the cadence the line claims` });
      }
    }
  }

  return { faults, warnings, phases: sorted, daily: [...daily].sort((a, b) => (nextRun(a, now) || 0) - (nextRun(b, now) || 0)), now };
}

/** the clock as computed times, soonest first */
function schedule(daily = DAILY, { now = Date.now() } = {}) {
  return daily
    .map((d) => ({ id: d.id, command: d.command, cron: d.cron, next: nextRun(d, now), inMs: (nextRun(d, now) === null || nextRun(d, now) === undefined) ? null : nextRun(d, now) - now }))
    .filter((d) => (d.next !== null && d.next !== undefined))
    .sort((a, b) => a.next - b.next);
}

const stamp = (t) => { const d = new Date(t); return `${d.toISOString().slice(0, 10)} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}Z`; };

/** the whole thing as text: the change-set order, the day, and anything out of order */
function lines({ phases = PHASES, daily = DAILY, faults = [], warnings = [], now = Date.now() } = {}) {
  const out = ['TIMELINE — one change-set, one day, in the only order that works', ''];
  out.push('  change-set');
  for (const p of [...phases].sort((a, b) => a.order - b.order)) {
    out.push(`    ${String(p.order).padStart(2)}. ${p.id.padEnd(10)} [${p.moment}] ${p.command}`);
    out.push(`        proves: ${p.proves}`);
    if (p.requires && p.requires.length) out.push(`        after:  ${p.requires.join(', ')}`);
  }
  out.push('', '  the day (UTC)');
  for (const s of schedule(daily, { now })) {
    out.push(`    ${stamp(s.next)}  ${s.id.padEnd(9)} ${s.cron.padEnd(13)} ${s.command}`);
  }
  if (UNSCHEDULED.length) {
    out.push('', '  not on the clock yet');
    for (const u of UNSCHEDULED) out.push(`    ${u.id.padEnd(9)} ${u.command} — ${u.why}`);
  }
  out.push('', faults.length ? `  ${faults.length} ordering fault(s):` : '  ordering: none — every phase runs after what it needs, every job after what it reads');
  for (const f of faults) { out.push(`    ✗ ${f.kind} at ${f.at}`); out.push(`      ${f.why}`); out.push(`      fix: ${f.fix}`); }
  if (warnings.length) {
    out.push(`  ${warnings.length} warning(s) already in the tree:`);
    for (const w of warnings) { out.push(`    ! ${w.kind} at ${w.at}`); out.push(`      ${w.why}`); out.push(`      fix: ${w.fix}`); }
  }
  return out;
}

module.exports = { MOMENTS, PHASES, DAILY, UNSCHEDULED, cronFor, nextRun, audit, schedule, lines };
