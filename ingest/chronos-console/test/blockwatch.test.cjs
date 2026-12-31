// PURPOSE: Blockwatch.test module or file in chronos-console.
'use strict';
// Block-triggered watcher (lib/blockwatch.cjs) and the one shared rate budget (lib/ratebudget.cjs). Proves a new block
// starts the fresh read in the same tick (no timer in front of it), the result is read at that exact block and handed
// to the next stage, a stale price is FAILED and never handed on, a duplicate block is ignored, heads during a read
// coalesce to the newest block, remaining quota per host is checked before sending and load spreads across hosts, and
// the first rate limit error backs that host off and halves its rate with no retry of the pass. The watcher module is
// read from CHRONOS_BLOCKWATCH_FILE when set: the red proof points it at a copy whose onBlock schedules the read on the
// poll timer instead of starting it, and this same file then fails.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { RateBudget, RateBudgetGuardError } = require(process.env.CHRONOS_RATEBUDGET_FILE || '../lib/ratebudget.cjs');
const BW = require(process.env.CHRONOS_BLOCKWATCH_FILE || '../lib/blockwatch.cjs');
const { BlockWatch, summarize } = BW;

function host(id, name, limit, windowSeconds, bpm, extra = {}) {
  return { id, host: name, calledFor: 'test', kind: 'rpc', limit, unit: 'calls per window', windowSeconds, limitStatus: 'OK', headroomPct: 20, budgetPerMinute: bpm, callCost: 1, fallbacks: [], ...extra };
}
function config(hosts, defaults = {}) {
  return { defaults: { headroomPct: 20, limitErrorBackoffMs: 60000, downBackoffMs: 60000, minRateMultiplier: 0.125, maxWaitMs: 0, ...defaults }, hosts, jobs: [] };
}

test('a new block starts the fresh read in the same tick, with no timer, and hands fresh prices on', async () => {
  let t = 1000; let timers = 0;
  const budget = new RateBudget({ config: config([host('a', 'a.example', 10, 60, 10), host('b', 'b.example', 10, 60, 10)]), now: () => t });
  const reads = []; const handed = [];
  const watch = new BlockWatch({
    hosts: [{ id: 'a', url: 'https://a.example' }, { id: 'b', url: 'https://b.example' }],
    budget, now: () => t,
    setTimer: (fn, ms) => { timers += 1; return setTimeout(fn, ms); }, clearTimer: clearTimeout,
    freshRead: ({ block, hostId, seenAt }) => { reads.push({ block, hostId, seenAt }); t += 12; return Promise.resolve({ block, prices: [{ asset: 'WETH', price8: '300000000000' }], readMs: 12 }); },
    onFresh: (res, meta) => { handed.push({ block: res.block, prices: res.prices, hostId: meta.hostId, ms: meta.ms, freshAt: meta.freshAt, seenAt: meta.seenAt }); },
  });
  const out = watch.onBlock(500, { at: t, transport: 'ws' });
  assert.deepStrictEqual(out, { accepted: true, duplicate: false, started: true });
  assert.strictEqual(reads.length, 1, 'freshRead was called in the same tick as onBlock, before any timer');
  assert.strictEqual(reads[0].block, 500);
  await watch.idle();
  assert.strictEqual(timers, 0, 'no timer was set or used for the block trigger');
  assert.strictEqual(handed.length, 1, 'the fresh result went to the next stage');
  assert.strictEqual(handed[0].block, 500);
  assert.strictEqual(handed[0].prices[0].asset, 'WETH');
  assert.strictEqual(handed[0].ms, 12, 'block → fresh price is 12 ms (seen at 1000, fresh at 1012)');
  assert.strictEqual(handed[0].freshAt - handed[0].seenAt, 12);
  assert.strictEqual(watch.status().latency.n, 1);
  assert.strictEqual(watch.status().latency.p50, 12);
  assert.strictEqual(watch.status().counts.handoffs, 1);
  const left = budget.remaining(reads[0].hostId).callsLeft;
  assert.ok(left !== null && left < 8, 'remaining quota on the chosen host went down before the read was sent');
});

test('a duplicate or older block is ignored; heads during a read coalesce to the newest block', async () => {
  const budget = new RateBudget({ config: config([host('a', 'a.example', 100, 60, 100)]) });
  const reads = []; const handed = []; const resolvers = [];
  const watch = new BlockWatch({
    hosts: [{ id: 'a', url: 'https://a.example' }], budget, now: () => 2000,
    freshRead: ({ block }) => { reads.push(block); return new Promise((resolve) => resolvers.push(() => resolve({ block, prices: [{ asset: 'WETH', price8: '1' }] }))); },
    onFresh: (res) => { handed.push(res.block); },
  });
  assert.strictEqual(watch.onBlock(10).accepted, true);
  assert.strictEqual(watch.onBlock(10).duplicate, true, 'the same block twice is a duplicate');
  assert.strictEqual(watch.onBlock(9).duplicate, true, 'an older block is ignored');
  const c1 = watch.onBlock(11); const c2 = watch.onBlock(12);
  assert.strictEqual(c1.coalesced, true); assert.strictEqual(c2.coalesced, true);
  assert.deepStrictEqual(reads, [10], 'one read at a time; 11 and 12 wait');
  assert.strictEqual(watch.status().pending, 12, 'only the newest pending block is kept');
  resolvers.shift()(); await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(reads, [10, 12], 'the coalesced next read runs at once and uses the newest block');
  resolvers.shift()(); await watch.idle();
  assert.deepStrictEqual(handed, [10, 12]);
  assert.strictEqual(watch.status().counts.coalesced, 2);
  assert.strictEqual(watch.status().counts.duplicates, 2);
});

test('a price for another block, no prices, or a read error is FAILED and never handed on', async () => {
  const budget = new RateBudget({ config: config([host('a', 'a.example', 100, 60, 100), host('b', 'b.example', 100, 60, 100)]) });
  let mode = 'wrong';
  const handed = [];
  const watch = new BlockWatch({
    hosts: [{ id: 'a', url: 'https://a.example' }, { id: 'b', url: 'https://b.example' }], budget, now: () => 3000,
    freshRead: ({ block }) => {
      if (mode === 'wrong') return Promise.resolve({ block: block - 1, prices: [{ asset: 'WETH', price8: '1' }] });
      if (mode === 'empty') return Promise.resolve({ block, prices: [] });
      return Promise.reject(new Error('rpc failed'));
    },
    onFresh: (res) => { handed.push(res.block); },
  });
  watch.onBlock(100); await watch.idle();
  assert.strictEqual(handed.length, 0, 'a price read at block 99 for block 100 is stale and never used');
  assert.strictEqual(watch.status().counts.failed, 1);
  assert.match(watch.status().last.reason, /is not the new block 100/);
  mode = 'empty'; watch.onBlock(101); await watch.idle();
  assert.strictEqual(handed.length, 0, 'no prices is FAILED, not a handoff');
  assert.strictEqual(watch.status().counts.failed, 2);
  mode = 'error'; watch.onBlock(102); await watch.idle();
  assert.strictEqual(handed.length, 0, 'a failed read never hands on the last price');
  assert.strictEqual(watch.status().counts.failed, 3);
  assert.strictEqual(watch.status().latency.n, 0);
});

test('one shared budget: remaining quota is checked before sending, load spreads across hosts, exhausted hosts refuse with no send', async () => {
  const cfg = config([host('a', 'a.example', 4, 60, 4), host('b', 'b.example', 4, 60, 4), host('dead', 'dead.example', null, 60, 0, { limitStatus: 'FAILED' })]);
  const budget = new RateBudget({ config: cfg, now: () => 5000 });
  // allowed calls per window with 20% headroom on limit 4 = floor(3.2) = 3
  assert.strictEqual(budget.remaining('a').callsLeft, 3);
  assert.strictEqual(budget.remaining('dead').available, false, 'a FAILED row with no limit is refused, never guessed');
  assert.strictEqual(budget.tryLease(['dead'], 'block-watch').ok, false);
  assert.strictEqual(budget.tryLease(['unlisted-host'], 'block-watch').ok, false);
  const order = []; const seenLeft = []; let calls = 0;
  const watch = new BlockWatch({
    hosts: [{ id: 'a', url: 'https://a.example' }, { id: 'b', url: 'https://b.example' }, { id: 'dead', url: 'https://dead.example' }],
    budget, now: () => 5000,
    freshRead: ({ block, hostId }) => { calls += 1; order.push(hostId); seenLeft.push(budget.remaining(hostId).callsLeft); return Promise.resolve({ block, prices: [{ asset: 'WETH', price8: '1' }] }); },
    onFresh: () => {},
  });
  for (let i = 0; i < 6; i += 1) { watch.onBlock(200 + i); await watch.idle(); }
  assert.strictEqual(calls, 6, 'two hosts x 3 calls with headroom = 6 calls sent');
  assert.deepStrictEqual([...new Set(order)].sort(), ['a', 'b'], 'both hosts were used: load spread across hosts');
  assert.ok(order.slice(0, 4).includes('a') && order.slice(0, 4).includes('b'), `first four calls spread: ${order.slice(0, 4).join(',')}`);
  assert.deepStrictEqual(seenLeft.slice(0, 2), [2, 2], 'remaining quota was decremented before the read ran');
  watch.onBlock(300); await watch.idle();
  assert.strictEqual(calls, 6, 'no host has quota left: the 7th read is refused and nothing is sent');
  assert.strictEqual(watch.status().counts.refused, 1);
  assert.match(watch.status().last.reason, /rate budget REFUSED/);
  assert.deepStrictEqual(budget.remaining('a').callsLeft, 0);
  assert.deepStrictEqual(budget.remaining('b').callsLeft, 0);
});

test('headroom is kept: a host stops at 20 percent unused, and quota cap is tracked before sending', () => {
  const calls = new RateBudget({ config: config([host('h', 'h.example', 10, 60, 100)]), now: () => 1000 });
  assert.strictEqual(calls.remaining('h').callsLeft, 8, 'limit 10 with 20% headroom = 8 calls');
  for (let i = 0; i < 8; i += 1) assert.strictEqual(calls.tryLease(['h']).ok, true, `call ${i + 1}`);
  assert.strictEqual(calls.tryLease(['h']).ok, false, 'the 9th call is refused before it is sent');
  const quotaHost = host('q', 'q.example', 1000000, 1, 60000, { unit: 'compute units per second', quota: { amount: 1000, unit: 'compute units per 30 days', windowSeconds: 2592000, costPerCall: 100 } });
  const quota = new RateBudget({ config: config([quotaHost]), now: () => 2000 });
  assert.strictEqual(quota.remaining('q').quotaLeft, 800, 'quota cap with 20% headroom = 800 units');
  for (let i = 0; i < 8; i += 1) assert.strictEqual(quota.tryLease(['q']).ok, true, `quota call ${i + 1}`);
  assert.strictEqual(quota.remaining('q').quotaLeft, 0, 'remaining quota is decremented before sending');
  const refused = quota.tryLease(['q']);
  assert.strictEqual(refused.ok, false);
  assert.match(refused.reason, /quota headroom cap reached/);
});

test('the first rate limit error backs the host off, halves its rate, does not retry, and the next block moves to the next host', async () => {
  let t = 10000;
  const budget = new RateBudget({ config: config([host('a', 'a.example', 100, 60, 100), host('b', 'b.example', 100, 60, 100)], { limitErrorBackoffMs: 60000 }), now: () => t });
  const reads = []; const handed = [];
  let failA = true, failB = false;
  const watch = new BlockWatch({
    hosts: [{ id: 'a', url: 'https://a.example' }, { id: 'b', url: 'https://b.example' }], budget, now: () => t,
    freshRead: ({ block, hostId }) => {
      reads.push(hostId);
      if (hostId === 'a' && failA) { failA = false; const e = new Error('429 Too Many Requests'); e.status = 429; return Promise.reject(e); }
      if (hostId === 'b' && failB) { const e = new Error('rate limit exceeded'); e.status = 429; return Promise.reject(e); }
      return Promise.resolve({ block, prices: [{ asset: 'WETH', price8: '1' }] });
    },
    onFresh: (res, meta) => { handed.push({ block: res.block, hostId: meta.hostId }); },
  });
  // first block goes to the first listed host; the 429 host is forced by the read's own failure
  watch.onBlock(400); await watch.idle();
  const failedHost = reads[0];
  const okHost = failedHost === 'a' ? 'b' : 'a';
  assert.strictEqual(watch.status().counts.limitErrors, 1);
  assert.strictEqual(reads.length, 1, 'the rate-limited pass was not retried');
  assert.strictEqual(handed.length, 0, 'no stale price was handed on after the rate limit');
  const afterFail = budget.remaining(failedHost);
  assert.strictEqual(afterFail.available, false, 'the rate-limited host is cooling down');
  assert.strictEqual(afterFail.state, 'COOLDOWN');
  assert.ok(afterFail.blockedForMs > 0);
  assert.ok(budget.events.some((e) => e.kind === 'rate-limit' && /RATE LIMIT: host=/.test(e.message)));
  // t advances past the backoff: the rate was halved (100/min -> 50/min)
  t += 61000;
  assert.strictEqual(budget.remaining(failedHost).available, true, 'after the backoff the host returns');
  assert.strictEqual(budget.remaining(failedHost).rateMultiplier, 0.5, 'its rate was cut to half');
  // next block with the other host healthy goes to it and hands fresh prices on
  watch.onBlock(401); await watch.idle();
  assert.strictEqual(reads[1], okHost);
  assert.strictEqual(handed.length, 1);
  assert.strictEqual(handed[0].block, 401);
  // now the healthy host also hits a limit: the next pass is refused, nothing sent, no retry
  failB = true;
  const before = reads.length;
  if (okHost === 'b') { /* b is now the failing host */ }
  // make both hosts rate-limited on the next attempt by failing whichever host the budget picks
  budget.recordLimitError({ jobId: 'test', hostId: failedHost, host: failedHost + '.example', at: t, recorded: false }, 429);
  watch.onBlock(402); await watch.idle();
  assert.strictEqual(reads.length, before + 1, 'only one attempt was made when the last host hit the limit');
  assert.strictEqual(watch.status().counts.limitErrors, 2, 'the limit error was recorded once, not retried');
  assert.strictEqual(handed.length, 1, 'still no handoff from a failed pass');
  watch.onBlock(403); await watch.idle();
  assert.strictEqual(reads.length, before + 1, 'with all hosts cooling down no request is sent');
  assert.strictEqual(watch.status().counts.refused, 1);
});

test('the poll timer only reads while no socket is speaking, never on top of block ticks', async () => {
  let t = 1000; let heads = 0;
  const budget = new RateBudget({ config: config([host('a', 'a.example', 100, 60, 100)]), now: () => t });
  const reads = []; const handed = [];
  const watch = new BlockWatch({
    hosts: [{ id: 'a', url: 'https://a.example' }], budget, now: () => t, pollEveryMs: 60000, silentMs: 30000,
    freshRead: ({ block, transport }) => { reads.push({ block, transport }); return Promise.resolve({ block, prices: [{ asset: 'WETH', price8: '1' }] }); },
    onFresh: (res, meta) => { handed.push({ block: res.block, transport: meta.transport }); },
  });
  watch.onBlock(500, { at: 1000, transport: 'ws' }); await watch.idle();
  assert.strictEqual(reads.length, 1);
  const skipped = await watch.pollTick(async () => { heads += 1; return 505; });
  assert.strictEqual(skipped.skipped, true, 'socket spoke recently: the timer tick does nothing');
  assert.strictEqual(heads, 0, 'the timer does not even fetch a head while the socket speaks');
  assert.strictEqual(reads.length, 1);
  t = 32000; // past silentMs (30000) with no socket head: the fallback polls once
  const fell = await watch.pollTick(async () => { heads += 1; return 505; });
  assert.strictEqual(fell.ran, true);
  assert.strictEqual(heads, 1);
  assert.deepStrictEqual(reads[1], { block: 505, transport: 'poll' });
  assert.strictEqual(handed[1].transport, 'poll');
  assert.strictEqual(watch.status().counts.pollSkips, 1);
  assert.strictEqual(watch.status().counts.pollReads, 1);
  assert.strictEqual(watch.status().transports.ws, 1);
  assert.strictEqual(watch.status().transports.poll, 1);
  watch.setSocketUp(false);
  const noNew = await watch.pollTick(async () => 505);
  assert.strictEqual(noNew.skipped, true, 'a poll that returns the same block is a no-op');
  assert.strictEqual(reads.length, 2);
});

test('latency summary keeps n, p50, p95, min, max, mean over the block to fresh price samples', () => {
  const s = summarize([{ ms: 10 }, { ms: 40 }, { ms: 20 }, { ms: 30 }, { ms: 50 }]);
  assert.deepStrictEqual(s, { n: 5, p50: 30, p95: 50, min: 10, max: 50, mean: 30 });
  assert.deepStrictEqual(summarize([]), { n: 0, p50: null, p95: null, min: null, max: null, mean: null });
});

test('shared budget state: one row per host with limit, window, used, remaining and lastResetAt, read and written by two writers', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-ratebudget-'));
  const stateFile = path.join(dir, 'rate-budget-state.json');
  let t = 1000000;
  const cfg = config([host('a', 'a.example', 10, 60, 60), host('b', 'b.example', 10, 60, 60)]);
  const keeper = new RateBudget({ config: cfg, now: () => t, stateFile, actor: 'keeper' });
  let disk = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.strictEqual(disk.schema, 'rate-budget-live/v1');
  assert.strictEqual(disk.hosts.length, 2, 'one row per host');
  for (const row of disk.hosts) {
    for (const col of ['limit', 'windowSeconds', 'used', 'remaining', 'lastResetAt', 'updatedAt']) assert.ok(Object.prototype.hasOwnProperty.call(row, col), `row ${row.id} has ${col}`);
    assert.strictEqual(row.limit, 10);
    assert.strictEqual(row.windowSeconds, 60);
    assert.strictEqual(row.used, 0);
    assert.strictEqual(row.remaining, 8);
    assert.strictEqual(row.lastResetAt, t);
    assert.strictEqual(row.updatedBy, 'keeper');
  }
  const leaseK = keeper.tryLease(['a'], 'job-keeper');
  assert.strictEqual(leaseK.ok, true);
  keeper.recordSuccess(leaseK.lease);
  disk = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  let rowA = disk.hosts.find((r) => r.id === 'a');
  assert.strictEqual(rowA.used, 1, 'used was written before the reply');
  assert.strictEqual(rowA.remaining, 7);
  assert.strictEqual(rowA.callsInWindow, 1, 'keeper snapshot column matches');
  assert.strictEqual(rowA.callsLeftWindow, 7);
  assert.strictEqual(rowA.updatedBy, 'keeper');
  t += 1000;
  const chronos = new RateBudget({ config: cfg, now: () => t, stateFile, actor: 'chronos' });
  const leaseC = chronos.tryLease(['a'], 'job-chronos');
  assert.strictEqual(leaseC.ok, true);
  assert.strictEqual(leaseC.lease.remainingAfter.used, 2, 'second writer sees the first writer usage');
  assert.strictEqual(leaseC.lease.remainingAfter.remaining, 6);
  chronos.recordSuccess(leaseC.lease);
  disk = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  rowA = disk.hosts.find((r) => r.id === 'a');
  assert.strictEqual(rowA.used, 2);
  assert.strictEqual(rowA.remaining, 6);
  assert.strictEqual(rowA.updatedBy, 'chronos');
  assert.strictEqual(disk.writer, 'chronos');
  assert.strictEqual(disk.hosts.length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a keeper rate-budget-live snapshot is read and written back in the same schema with the new row columns', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-ratebudget-'));
  const stateFile = path.join(dir, 'state.json');
  let t = 2000000;
  const cfg = config([host('a', 'a.example', 10, 60, 60)]);
  const keeperSnapshot = {
    schema: 'rate-budget-live/v1', generatedAtUtc: new Date(t).toISOString(), generatedAtPt: 'snapshot', activeHostId: null, activeHost: null, totalSafeCallsPerHour: 3600,
    hosts: [{ id: 'a', host: 'a.example', limit: 10, unit: 'calls per window', limitStatus: 'OK', budgetPerMinute: 60, headroomPct: 20, callsMade: 2, callsInWindow: 2, callsLeftWindow: 6, callsInMinute: 2, callsLeftMinute: 58, timeToResetSeconds: 60, minuteResetSeconds: 60, rateMultiplier: 1, state: 'OK' }],
  };
  fs.writeFileSync(stateFile, JSON.stringify(keeperSnapshot));
  t += 5000;
  const budget = new RateBudget({ config: cfg, now: () => t, stateFile, actor: 'chronos' });
  assert.strictEqual(budget.remaining('a').used, 2, 'keeper callsInWindow is read as used');
  assert.strictEqual(budget.remaining('a').remaining, 6);
  const lease = budget.tryLease(['a'], 'job');
  assert.strictEqual(lease.ok, true);
  assert.strictEqual(lease.lease.remainingAfter.used, 3);
  assert.strictEqual(lease.lease.remainingAfter.remaining, 5);
  budget.recordSuccess(lease.lease);
  const disk = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.strictEqual(disk.schema, 'rate-budget-live/v1');
  const row = disk.hosts[0];
  assert.strictEqual(row.used, 3);
  assert.strictEqual(row.remaining, 5);
  assert.strictEqual(row.windowSeconds, 60);
  assert.ok(row.lastResetAt > 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('guard fails loudly with no budget row or when the shared budget is stale beyond its window', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-ratebudget-'));
  const stateFile = path.join(dir, 'state.json');
  let t = 3000000;
  const cfg = config([host('a', 'a.example', 10, 60, 60), host('b', 'b.example', 10, 60, 60)]);
  const initial = new RateBudget({ config: cfg, now: () => t, stateFile, actor: 'chronos' });
  assert.doesNotThrow(() => initial.assertCanSend('a'));
  assert.throws(() => initial.assertCanSend('nowhere.example'), (e) => e instanceof RateBudgetGuardError && e.code === 'NO_BUDGET_ROW' && /GUARD: NO BUDGET ROW/.test(e.message));
  const unknown = initial.tryLease(['a', 'missing-host'], 'job');
  assert.strictEqual(unknown.ok, false);
  assert.strictEqual(unknown.guard, 'NO_BUDGET_ROW');
  assert.match(unknown.reason, /rate budget REFUSED: rate budget GUARD: NO BUDGET ROW/);
  assert.ok(initial.events.some((e) => e.kind === 'guard' && /NO BUDGET ROW/.test(e.message)));
  const partial = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  partial.hosts = partial.hosts.filter((r) => r.id === 'a');
  fs.writeFileSync(stateFile, JSON.stringify(partial));
  const partialBudget = new RateBudget({ config: cfg, now: () => t, stateFile, actor: 'chronos' });
  assert.strictEqual(partialBudget.remaining('b').guard, 'NO_BUDGET_ROW');
  const missingRow = partialBudget.tryLease(['b'], 'job');
  assert.strictEqual(missingRow.ok, false);
  assert.strictEqual(missingRow.guard, 'NO_BUDGET_ROW');
  assert.match(missingRow.reason, /GUARD: NO BUDGET ROW/);
  const staleAt = t + 61000;
  const stale = new RateBudget({ config: cfg, now: () => staleAt, stateFile, actor: 'chronos' });
  assert.strictEqual(stale.remaining('a').guard, 'STALE_BUDGET');
  const staleLease = stale.tryLease(['a'], 'job');
  assert.strictEqual(staleLease.ok, false);
  assert.strictEqual(staleLease.guard, 'STALE_BUDGET');
  assert.match(staleLease.reason, /GUARD: STALE BUDGET/);
  assert.ok(stale.events.some((e) => e.kind === 'guard' && /STALE BUDGET/.test(e.message)));
  assert.throws(() => stale.assertCanSend('a'), (e) => e instanceof RateBudgetGuardError && e.code === 'STALE_BUDGET');
  let slept = 0;
  const waited = await stale.waitForLease(['a'], 'job', { maxWaitMs: 60000, sleep: async (ms) => { slept += ms; } });
  assert.strictEqual(waited.ok, false);
  assert.strictEqual(waited.guard, 'STALE_BUDGET');
  assert.strictEqual(slept, 0, 'a stale guard never waits or sends');
  stale.renew(['a']);
  assert.strictEqual(stale.assertCanSend('a').available, true);
  const fresh = stale.tryLease(['a'], 'job');
  assert.strictEqual(fresh.ok, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('hostIdFor maps https, wss and ws URLs to the same host row (fails when only http(s) is parsed)', () => {
  const cfg = config([host('eth-drpc', 'eth.drpc.org', 10, 60, 60)]);
  const budget = new RateBudget({ config: cfg, now: () => 10 });
  assert.strictEqual(budget.hostIdFor('https://eth.drpc.org'), 'eth-drpc');
  assert.strictEqual(budget.hostIdFor('wss://eth.drpc.org'), 'eth-drpc', 'wss URL without a path maps to the same host row');
  assert.strictEqual(budget.hostIdFor('wss://eth.drpc.org/'), 'eth-drpc', 'wss URL with a path maps to the same host row');
  assert.strictEqual(budget.hostIdFor('ws://eth.drpc.org'), 'eth-drpc', 'ws URL maps to the same host row');
  assert.strictEqual(budget.hostIdFor('wss://ETH.DRPC.ORG/v1?key=x'), 'eth-drpc', 'scheme, case, path and query do not change the row');
  assert.strictEqual(budget.hostIdFor('eth.drpc.org'), 'eth-drpc', 'a bare host still maps to its row');
  assert.strictEqual(budget.remaining('wss://eth.drpc.org/').hostId, 'eth-drpc', 'remaining accepts a websocket URL');
  assert.doesNotThrow(() => budget.assertCanSend('wss://eth.drpc.org/'), 'assertCanSend accepts a websocket URL');
});

test('a request past the headroom is refused before it is sent (fails if headroom is ignored)', () => {
  const cfg = config([host('h', 'h.example', 10, 60, 100)]);
  const budget = new RateBudget({ config: cfg, now: () => 4000000 });
  let sent = 0;
  for (let i = 0; i < 10; i += 1) {
    const out = budget.tryLease(['h'], 'job');
    if (out.ok) sent += 1;
  }
  assert.strictEqual(sent, 8, 'limit 10 with 20% headroom sends 8 calls; a request past the headroom is never sent');
  assert.strictEqual(budget.remaining('h').used, 8);
  assert.strictEqual(budget.remaining('h').remaining, 0);
  assert.strictEqual(budget.tryLease(['h'], 'job').ok, false);
});

test('after a 429 the host cools, its rate is cut and the wait grows; skipping the backoff fails', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-ratebudget-'));
  const stateFile = path.join(dir, 'state.json');
  let t = 5000000;
  const cfg = config([host('a', 'a.example', 100, 300, 100), host('b', 'b.example', 100, 300, 100)], { limitErrorBackoffMs: 60000, maxBackoffMs: 3600000 });
  const budget = new RateBudget({ config: cfg, now: () => t, stateFile, actor: 'chronos' });
  const first = budget.tryLease(['a'], 'job-1');
  assert.strictEqual(first.ok, true);
  budget.recordLimitError(first.lease, 429, 'Too Many Requests');
  const cooled = budget.remaining('a');
  assert.strictEqual(cooled.available, false, 'no retry while the host is cooling');
  assert.strictEqual(cooled.state, 'COOLDOWN');
  assert.strictEqual(cooled.rateMultiplier, 0.5, 'rate was cut to half');
  assert.ok(cooled.blockedForMs > 0 && cooled.blockedForMs <= 60000, 'backoff wait is active');
  const moved = budget.tryLease(['a', 'b'], 'job-2');
  assert.strictEqual(moved.ok, true);
  assert.strictEqual(moved.lease.hostId, 'b', 'load moved to the next host during the backoff');
  budget.recordSuccess(moved.lease);
  const rowA = () => JSON.parse(fs.readFileSync(stateFile, 'utf8')).hosts.find((r) => r.id === 'a');
  assert.strictEqual(rowA().state, 'COOLDOWN');
  assert.strictEqual(rowA().rateMultiplier, 0.5);
  assert.strictEqual(rowA().backoffMs, 60000);
  assert.strictEqual(rowA().blockedUntil, t + 60000);
  t += 60001;
  const again = budget.tryLease(['a'], 'job-3');
  assert.strictEqual(again.ok, true, 'host returns after the first backoff');
  budget.recordLimitError(again.lease, 429, 'rate limit exceeded');
  const second = budget.remaining('a');
  assert.strictEqual(second.available, false);
  assert.strictEqual(second.rateMultiplier, 0.25, 'second limit error cuts the rate again');
  assert.ok(second.blockedForMs > 60000 && second.blockedForMs <= 120000, `second wait grows to 120000 ms, got ${second.blockedForMs}`);
  const disk = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.strictEqual(disk.hosts.find((r) => r.id === 'a').backoffMs, 120000);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('waitForLease waits for headroom inside maxWaitMs and sends only after the window frees', async () => {
  let t = 6000000;
  const cfg = config([host('w', 'w.example', 2, 1, 120)], { maxWaitMs: 1500 });
  const budget = new RateBudget({ config: cfg, now: () => t });
  const first = await budget.waitForLease(['w'], 'job', { sleep: async (ms) => { t += ms; } });
  assert.strictEqual(first.ok, true);
  const second = await budget.waitForLease(['w'], 'job', { sleep: async (ms) => { t += ms; } });
  assert.strictEqual(second.ok, true);
  assert.ok(second.waitedMs >= 1 && second.waitedMs <= 1000, `waited ${second.waitedMs} ms for the 1 s window`);
  assert.ok(budget.events.some((e) => e.kind === 'wait' && /RATE WAIT/.test(e.message)));
  assert.strictEqual(budget.remaining('w').used, 1, 'window rolled once and one call was used in it');
  const third = await budget.waitForLease(['w'], 'job', { maxWaitMs: 10, sleep: async () => { throw new Error('must not sleep'); } });
  assert.strictEqual(third.ok, false);
  assert.strictEqual(third.waitedMs, 0);
  assert.match(third.reason, /rate budget REFUSED/);
});

test('BlockWatch waits for headroom when the budget allows and reads after the wait, sending nothing while waiting', async () => {
  let t = 7000000;
  let sent = 0;
  const reads = [];
  const cfg = config([host('a', 'a.example', 2, 1, 120)], { maxWaitMs: 1500 });
  const budget = new RateBudget({ config: cfg, now: () => t });
  const watch = new BlockWatch({
    hosts: [{ id: 'a', url: 'https://a.example' }], budget, now: () => t,
    sleep: async (ms) => { t += ms; },
    freshRead: ({ block }) => { sent += 1; reads.push(block); return Promise.resolve({ block, prices: [{ asset: 'WETH', price8: '1' }] }); },
    onFresh: () => {},
  });
  watch.onBlock(1);
  await watch.idle();
  assert.strictEqual(sent, 1, 'limit 2 with 20% headroom allows one call per 1 s window');
  const second = watch.onBlock(2);
  assert.strictEqual(second.started, true);
  assert.strictEqual(sent, 1, 'nothing is sent while waiting for headroom');
  await watch.idle();
  assert.strictEqual(sent, 2, 'the read runs after the wait frees headroom');
  assert.strictEqual(reads[1], 2);
  assert.strictEqual(watch.status().counts.waits, 1);
  assert.strictEqual(watch.status().counts.refused, 0);
});

test('the watcher file can fall back to the poll timer only by mutation: this check catches it (source guard)', () => {
  // The real module starts the read inside onBlock (this._begin(...) called synchronously). The red proof copies this
  // file with that call wrapped in setTimer(..., pollEveryMs); the first test in this file then sees reads.length 0
  // in the same tick and exits 1. This guard keeps the statement the proof mutates present in the real file.
  const real = path.join(__dirname, '..', 'lib', 'blockwatch.cjs');
  const src = fs.readFileSync(process.env.CHRONOS_BLOCKWATCH_FILE || real, 'utf8');
  if (!process.env.CHRONOS_BLOCKWATCH_FILE) assert.match(src, /this\._begin\(block, at, transport\);\n    return \{ accepted: true, duplicate: false, started: true \};/, 'the block trigger calls _begin synchronously, not through a timer');
  assert.ok(!/setTimer\([^)]*_begin/.test(src), 'no timer schedules the block read');
});
