// PURPOSE: Solana.test module or file in chronos-console.
'use strict';
// Solana, read-only: a profit that clears its fees, a loss that does not, and a fetch that fails. Every number the scan
// prints must come from the response it got, so the fake quote and the fake RPC below answer with amounts, and a call
// that fails must leave the row's numbers null and say why. No test here reaches the network.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../lib/solana.cjs');
const SP = require('../lib/solpolicy.cjs');

const SOL = S.TOKENS.SOL.mint;
const USDC = S.TOKENS.USDC.mint;

/**
 * A fake venue set and a fake RPC. `venues[dex] = { usd, feeBps }` is that venue's SOL price and its one-leg fee.
 * A SOL→USDC quote returns amount × usd × (1 − fee); the reverse returns amount ÷ usd × (1 − fee), so a round trip on
 * one venue loses exactly its two legs — the same shape the real API answers with.
 */
function stub(venues, { fail = null, rpcFails = false } = {}) {
  const calls = [];
  const f = async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push({ url, method, body: init.body || null });
    if (method === 'POST') {
      if (rpcFails) return { ok: false, status: 502, json: async () => ({}) };
      const body = JSON.parse(init.body);
      assert.strictEqual(body.method, 'getRecentPrioritizationFees', 'the scan asks the RPC one question: the priority fee');
      return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: [{ prioritizationFee: 0, slot: 1 }, { prioritizationFee: 12, slot: 2 }, { prioritizationFee: 0, slot: 3 }] }) };
    }
    const u = new URL(url);
    const dex = u.searchParams.get('dexes');
    const v = venues[dex];
    if (!v) throw new TypeError('fetch failed: no route for this venue');
    if (fail && fail(dex, u)) return { ok: false, status: 429, json: async () => ({ error: 'Too many requests' }) };
    const input = u.searchParams.get('inputMint');
    const amount = Number(u.searchParams.get('amount'));
    const fee = v.feeBps / 1e4;
    const out = input === SOL
      ? Math.round((amount / 1e9) * v.usd * (1 - fee) * 1e6)       // SOL → USDC
      : Math.round((amount / 1e6) / v.usd * (1 - fee) * 1e9);       // USDC → SOL
    return {
      ok: true, status: 200,
      json: async () => ({
        inputMint: input, inAmount: String(amount), outAmount: String(out),
        otherAmountThreshold: String(Math.floor(out * 0.995)), priceImpactPct: '0.0001',
        contextSlot: 480870000 + calls.length, swapMode: 'ExactIn',
        routePlan: [{ swapInfo: { label: dex, ammKey: 'amm' + dex } }], platformFee: null,
      }),
    };
  };
  return { f, calls };
}

const scanOpts = (f, over = {}) => ({ fetch: f, rpcUrl: 'https://rpc.test', quoteUrl: 'https://quote.test/quote', venues: ['Dear', 'Cheap'], pairs: ['USDC'], gapMs: 0, now: '2026-12-13T00:00:00.000Z', ...over });

test('a cross-venue route that clears its fees is ranked first and says profit', async () => {
  const { f } = stub({ Dear: { usd: 57.6, feeBps: 4 }, Cheap: { usd: 57.0, feeBps: 4 } });
  const rep = await S.scan(scanOpts(f));
  assert.strictEqual(rep.status, 'SCANNED');
  assert.strictEqual(rep.rows.length, 2, 'both directions are tested');
  const best = rep.rows[0];
  assert.match(best.route, /Dear → Cheap/, 'the dear venue is bought from and the cheap one sold to');
  assert.ok(best.netBps > 0, `net must be positive, got ${best.netBps}`);
  assert.strictEqual(best.verdict, 'profit');
  assert.ok(best.netUsd > 0.9 && best.netUsd < 1.1, `about 1% of $100, got ${best.netUsd}`);
  // the three lines reconcile: the price gap minus the fees is the net, and the fee line is both legs plus the network
  assert.ok(Math.abs(best.grossBps - best.feesBps - best.netBps) < 0.011, `${best.grossBps} - ${best.feesBps} = ${best.netBps}`);
  assert.ok(best.feesBps > 8 && best.feesBps < 9, `two 4 bps legs and the network fee, got ${best.feesBps}`);
  assert.strictEqual(rep.cleared, 1, 'the other direction does not clear');
  assert.strictEqual(rep.rows[1].verdict, 'loss');
  const text = S.lines(rep).join('\n');
  assert.match(text, /PROFIT/);
  assert.match(text, /1 cleared fees/);
  assert.match(text, /source: Jupiter quote quote\.test, Solana RPC rpc\.test/);
  assert.match(text, /Nothing was signed, nothing was sent, and no wallet was read/);
});

test('the same gap under a fee that eats it is a loss, and the fee line carries the whole charge', async () => {
  const { f } = stub({ Dear: { usd: 57.0, feeBps: 60 }, Cheap: { usd: 56.7, feeBps: 60 } });
  const rep = await S.scan(scanOpts(f));
  assert.strictEqual(rep.status, 'SCANNED');
  const row = rep.rows.find((r) => r.route.includes('Dear → Cheap'));
  assert.ok(row.netBps < 0, `net must be negative, got ${row.netBps}`);
  assert.strictEqual(row.verdict, 'loss');
  assert.ok(row.feesBps > 119 && row.feesBps < 121, `both 60 bps legs are charged, got ${row.feesBps}`);
  assert.ok(row.grossBps > 0, 'the raw gap is positive: the loss is the fee, not the prices');
  assert.ok(Math.abs(row.grossBps - row.feesBps - row.netBps) < 0.011, 'gross − fees = net');
  assert.strictEqual(rep.cleared, 0);
  const text = S.lines(rep).join('\n');
  assert.match(text, /LOSS/);
  assert.match(text, /0 cleared fees/);
});

test('a failed call is a failed row with its reason, never a made-up number', async () => {
  const { f } = stub({ Dear: { usd: 57.6, feeBps: 4 }, Cheap: { usd: 57.0, feeBps: 4 } }, { fail: (dex, u) => dex === 'Cheap' && u.searchParams.get('inputMint') === USDC });
  const rep = await S.scan(scanOpts(f));
  assert.strictEqual(rep.status, 'SCANNED', 'one route still answered, so the run is not a failure');
  const bad = rep.rows.find((r) => r.status === 'FAILED');
  assert.ok(bad, 'the route whose sell call failed is kept as a failed row');
  assert.match(bad.route, /Dear → Cheap/);
  assert.match(bad.why, /429|Too many requests/);
  assert.strictEqual(bad.netBps, null);
  assert.strictEqual(bad.netUsd, null);
  assert.strictEqual(bad.grossBps, null);
  const text = S.lines(rep).join('\n');
  assert.match(text, /FAILED —/);
  assert.ok(rep.failures.length >= 1, 'the failure is listed with its route');
  // the fee probe for that venue failed too, so the other route keeps its net and leaves the fee line unknown
  const other = rep.rows.find((r) => r.route.includes('Cheap → Dear') && r.status === 'OK');
  assert.ok(other, 'the reverse route answered');
  assert.strictEqual(other.feesBps, null, 'a fee nobody measured is null, not zero');
  assert.strictEqual(other.grossBps, null);
  assert.ok(Number.isFinite(other.netBps), 'the chained quotes still give a real net');
});

test('when nothing answers, the run fails plainly and prints no numbers', async () => {
  const { f } = stub({}, { fail: () => true, rpcFails: true });
  const rep = await S.scan(scanOpts(f));
  assert.strictEqual(rep.status, 'FAILED');
  assert.strictEqual(rep.rows.length, 0);
  assert.ok(rep.why && /no venue priced SOL/.test(rep.why), rep.why);
  const text = S.lines(rep).join('\n');
  assert.match(text, /✗ FAILED: no venue priced SOL/);
  assert.match(text, /No number is printed/);
  assert.ok(!/PROFIT|LOSS/.test(text), 'no verdict is printed for a run that measured nothing');
  assert.strictEqual(rep.failures.length, 3, 'the priority-fee read and the two venue probes are each named');
});

test('the module has no way to sign, send, build a transaction or read a wallet', async () => {
  for (const k of ['sign', 'send', 'sendTransaction', 'keypair', 'wallet', 'importKey', 'connection']) assert.strictEqual(S[k], undefined, `${k} must not exist in a read-only scan`);
  const { f, calls } = stub({ Dear: { usd: 57.6, feeBps: 4 }, Cheap: { usd: 57.0, feeBps: 4 } });
  await S.scan(scanOpts(f));
  const posts = calls.filter((c) => c.method === 'POST');
  assert.strictEqual(posts.length, 1, 'one RPC call, one question');
  assert.match(posts[0].url, /^https:\/\/rpc\.test/, 'the RPC url comes from the caller, not from this module');
  for (const c of calls) {
    assert.match(c.url, /^(https:\/\/rpc\.test|https:\/\/quote\.test\/quote\?)/, 'only the two configured endpoints are called');
    assert.ok(!/private|secret|keypair|mnemonic/i.test(c.url + (c.body || '')), 'no key material is ever sent');
  }
  for (const c of calls.filter((x) => x.method === 'GET')) assert.ok(/[?&]amount=\d+/.test(c.url) && /[?&]inputMint=/.test(c.url), 'a quote is a read of two mints and an amount');
});

test('the report is written as JSON and as a short page a person can read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-sol-'));
  const rep = {
    status: 'SCANNED', at: '2026-12-13T00:00:00.000Z', readOnly: true, source: { quote: 'quote.test', rpc: 'rpc.test', venues: ['Dear', 'Cheap'], pairs: ['USDC'], slippageBps: 50, priorityFee: { microLamportsPerCu: 0, samples: 3, cuPerSwap: 200000 } },
    window: { from: '2026-12-13T00:00:00.000Z', to: '2026-12-13T00:00:02.000Z', tookMs: 2000, slots: [1, 9] },
    sizeUsd: 100, sizeSol: 1.75, solUsd: 57, networkFee: { lamports: 10000, usd: 0.0006, bps: 0.06, baseFeeLamports: 5000, priorityLamports: 0, priorityKnown: true, transactions: 2 },
    venueFees: [{ pair: 'USDC', venue: 'Dear', feeBps: 4, roundTripBps: 8, why: null, labels: ['Dear'] }],
    rows: [{ route: 'SOL→USDC→SOL  Dear → Cheap', pair: 'USDC', buyOn: 'Dear', sellOn: 'Cheap', status: 'OK', sizeUsd: 100, sizeSol: 1.75, grossBps: 104, feesBps: 8.06, netBps: 95.94, netUsd: 0.9594, verdict: 'profit', measuredBps: 96, outSol: 1.768, quotes: { buy: { out: 100, minOut: 99.5, impactPct: 0, labels: ['Dear'], amms: ['a'], slot: 1 }, sell: { out: 1768000000, minOut: 1759000000, impactPct: 0, labels: ['Cheap'], amms: ['b'], slot: 2 } } }],
    tested: 1, cleared: 1, failures: [],
  };
  const w = S.write(rep, dir);
  const json = JSON.parse(fs.readFileSync(w.json, 'utf8'));
  assert.strictEqual(json.rows[0].netBps, 95.94, 'the JSON holds the numbers, not a summary of them');
  const md = fs.readFileSync(w.md, 'utf8');
  assert.match(md, /Dear → Cheap/);
  assert.match(md, /95\.94/);
  assert.match(md, /Read-only/);
  assert.match(md, /quote\.test/);
});

// The policy is a separate answer from the measurement: a route can show a profit and still not be actionable.
// Each rule below is driven by the measurement named in its evidence, and the test names the rule that fires.
test('a profit under the slippage its own quotes allow is not actionable', () => {
  // 96 bps of net is inside the 100 bps band the two legs already agreed to lose at 50 bps a quote
  const j = SP.judge({ status: 'OK', netBps: 96, feesBps: 8, sizeUsd: 100, legImpactBps: 1 }, { rounds: 3 });
  assert.strictEqual(j.actionable, false);
  assert.ok(j.blocks.some((b) => b.rule === 'net-below-floor'), j.blocks.map((b) => b.rule).join(','));
  assert.match(j.blocks.find((b) => b.rule === 'net-below-floor').detail, /100 bps floor/);
});

test('the policy refuses a size the pools cannot absorb and a leg that moves the price', () => {
  // the 10,000 USD run: 254–291 bps of impact on one leg, and it lost 234–274 bps
  const big = SP.judge({ status: 'OK', netBps: 220, feesBps: 8, sizeUsd: 10000, legImpactBps: 254 }, { rounds: 3 });
  assert.strictEqual(big.actionable, false);
  const rules = big.blocks.map((b) => b.rule);
  assert.ok(rules.includes('size-above-measured-depth'), rules.join(','));
  assert.ok(rules.includes('impact-above-cap'), rules.join(','));
  // a net that clears the floor but is under 3× its fees is blocked as gas-heavy
  const thin = SP.judge({ status: 'OK', netBps: 120, feesBps: 60, sizeUsd: 1000, legImpactBps: 5 }, { rounds: 3 });
  assert.ok(thin.blocks.some((b) => b.rule === 'gas-share'), thin.blocks.map((b) => b.rule).join(','));
});

test('a route that clears the floor, 3× its fees and two rounds is actionable', () => {
  const j = SP.judge({ status: 'OK', netBps: 220, feesBps: 8, sizeUsd: 100, legImpactBps: 1 }, { rounds: 2 });
  assert.deepStrictEqual(j.blocks, []);
  assert.strictEqual(j.actionable, true);
  // the same route seen once is not: one quote per venue is not a simultaneous gap
  const once = SP.judge({ status: 'OK', netBps: 220, feesBps: 8, sizeUsd: 100, legImpactBps: 1 }, { rounds: 1 });
  assert.strictEqual(once.actionable, false);
  assert.strictEqual(once.blocks[0].rule, 'one-round-only');
});

test('a scan marks each row with the rule that blocked it, and prints no PROFIT for a blocked row', async () => {
  const { f } = stub({ Dear: { usd: 57.6, feeBps: 4 }, Cheap: { usd: 57.0, feeBps: 4 } });
  const rep = await S.scan(scanOpts(f));
  assert.strictEqual(rep.status, 'SCANNED');
  assert.strictEqual(rep.cleared, 1, 'the raw measurement still shows the route clearing its fees');
  assert.strictEqual(rep.actionable, 0, 'and the policy still refuses it');
  const best = rep.rows[0];
  assert.strictEqual(best.verdict, 'profit');
  assert.strictEqual(best.actionable, false);
  const rules = best.blocks.map((b) => b.rule);
  assert.ok(rules.includes('net-below-floor'), rules.join(','));
  assert.ok(rules.includes('one-round-only'), rules.join(','));
  assert.ok(Number.isFinite(best.legImpactBps), 'the impact of each leg is recorded, not inferred');
  const text = S.lines(rep).join('\n');
  assert.match(text, /\[blocked: net-below-floor\]/);
  assert.match(text, /0 actionable under policy/);
  assert.match(text, /policy: a measured route is actionable only when net/);
});

test('the watch repeats the same scan and names every moment a route cleared its fees', async () => {
  const { f } = stub({ Dear: { usd: 58.3, feeBps: 4 }, Cheap: { usd: 57.0, feeBps: 4 } });
  const rep = await S.watch({ ...scanOpts(f), minutes: 0.02, maxRounds: 3, paceMs: 0 });
  assert.strictEqual(rep.status, 'WATCHED');
  assert.ok(rep.rounds >= 2, `at least two rounds, got ${rep.rounds}`);
  assert.strictEqual(rep.anyCleared, true, 'the 2% gap clears its fees in this stub');
  assert.ok(rep.moments >= 2, `every moment is kept, got ${rep.moments}`);
  const top = rep.perRoute[0];
  assert.match(top.route, /Dear → Cheap/);
  assert.strictEqual(top.repeated, true, 'the same route cleared in consecutive rounds');
  assert.strictEqual(top.actionable, true, `two rounds, net ${top.bestNetBps} bps, fees ${top.best.feesBps} bps`);
  assert.ok(top.moments.every((m) => m.at && m.round && Number.isFinite(m.netBps)), 'each moment carries its time, round and numbers');
  const text = S.watchLines(rep).join('\n');
  assert.match(text, /moments where a route cleared its fees/);
  assert.match(text, /PROFIT/);
  assert.match(text, /best over the watch/);
  assert.match(text, /Nothing was signed, nothing was sent/);
});

test('a watch stops before a round the time left cannot finish', async () => {
  // The last round's own duration is the estimate for the next one. A round that took 400 ms cannot start with
  // 320 ms of budget left: the watch ends with one round instead of running past its window.
  const { f, calls } = stub({ Dear: { usd: 57.6, feeBps: 4 }, Cheap: { usd: 57.0, feeBps: 4 } });
  let delayed = false;
  const slow = async (url, init) => {
    if (!delayed) { delayed = true; await new Promise((r) => setTimeout(r, 400)); }
    return f(url, init);
  };
  const started = () => calls.filter((c) => c.method === 'POST').length; // one priority-fee read opens every round
  const one = await S.watch({ ...scanOpts(slow), minutes: 0.012, maxRounds: 5, paceMs: 0 });
  assert.strictEqual(one.status, 'WATCHED');
  assert.strictEqual(one.rounds, 1, `a 400 ms round cannot fit in the 320 ms left, got ${one.rounds} rounds`);
  assert.strictEqual(one.roundsDetail.length, 1);
  assert.strictEqual(started(), 1, 'the round that could not fit was never started');
  assert.ok(one.window.tookMs < 720, `the watch ended inside its own budget, ${one.window.tookMs} ms`);
  assert.strictEqual(one.roundsDetail[0].tested, 2, 'the round that did run is still reported in full');
  // the same stub under a budget that fits two rounds does start the second: the stop is the budget, not the stub
  delayed = false;
  const two = await S.watch({ ...scanOpts(slow), minutes: 0.05, maxRounds: 2, paceMs: 0 });
  assert.strictEqual(two.rounds, 2, 'with 3,000 ms of budget the second round fits and runs');
  assert.strictEqual(started(), 3, 'one priority-fee read per round started, three rounds in total');
});

test('a watch writes its report and every round, and never invents a round that failed', async () => {
  const { f } = stub({}, { fail: () => true, rpcFails: true });
  const rep = await S.watch({ ...scanOpts(f), minutes: 0.01, maxRounds: 1, paceMs: 0 });
  assert.strictEqual(rep.status, 'FAILED');
  assert.strictEqual(rep.rounds, 1);
  assert.strictEqual(rep.scannedRounds, 0);
  assert.match(rep.why, /no round could be scanned/);
  assert.strictEqual(rep.anyCleared, false);
  assert.strictEqual(rep.moments, 0);
  const text = S.watchLines(rep).join('\n');
  assert.match(text, /✗ FAILED/);
  assert.match(text, /No number is printed/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-solwatch-'));
  const w = S.watchWrite(rep, dir);
  assert.ok(fs.existsSync(w.rounds));
  const line = JSON.parse(fs.readFileSync(w.rounds, 'utf8').trim().split('\n')[0]);
  assert.strictEqual(line.status, 'FAILED');
  assert.strictEqual(line.tested, 0);
});
