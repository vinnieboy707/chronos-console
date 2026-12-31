// PURPOSE: Livereport.test module or file in chronos-console.
'use strict';
// The live report's proof: one read-only shot returns heartbeat age, open positions, gas, mirror tag and gate status,
// names every source, fails loudly (null plus why, never zero) when a read breaks, never prints the Supabase key, and
// opens the live gate only when every live condition holds.
const test = require('node:test');
const assert = require('node:assert');
const L = require('../lib/livereport.cjs');

const NOW = Date.parse('2026-12-27T22:00:00Z');
const KEY = 'sb_secret_standin_value_1234567890';
const ADDR = '0xf98C2648D480DfBe80F79c97Ac2ce476C20B6362';

const envOf = (extra = {}) => (k) => ({
  SUPABASE_URL: 'https://project.test',
  SUPABASE_SERVICE_KEY: KEY,
  GAS_WALLET_ADDRESS: ADDR,
  GAS_CEILING_GWEI: '0.05',
  CHRONOS_MODE: 'auto',
  ...extra,
})[k];

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const heartbeatRow = (over = {}) => ({
  service: 'chronos-engine@supabase-cloud', ts: new Date(NOW - 42000).toISOString(), mode: 'SHADOW', version: '2.17.0',
  detail: { pass: 163, lastBlock: 537258794, sends: false, gasGwei: 0.020042, ethUsd: 1582.92, contract: { paused: false } },
  ...over,
});
const positionRow = {
  id: 1, chain: 'base', token_symbol: 'cbZEC', amount: null, cost_basis_usd: '45.000000000000',
  opened_at: null, verified: false, source_project: 'honeycomb', updated_at: '2026-12-12T13:38:26.275935+00:00',
};
const stubFetch = (routes = {}) => {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), headers: init.headers || {} });
    const u = String(url);
    for (const [part, answer] of Object.entries(routes)) if (u.includes(part)) return typeof answer === 'function' ? answer(calls) : answer;
    if (u.includes('/heartbeats?')) return reply(200, [heartbeatRow()]);
    if (u.includes('/chain_positions?')) return reply(200, [positionRow]);
    if (u.includes('/releases?')) return reply(200, [{ version: '2.9.78', created_at: '2026-12-02T01:31:09Z' }]);
    return reply(404, { message: 'unexpected ' + u });
  };
  fn.calls = calls;
  return fn;
};
const gasOk = async () => ({ chainId: 42161, gwei: 0.020042, walletEth: 0.005 });

test('report --json data: heartbeat age, open positions, gas, mirror tag and gate status in one shot', async () => {
  const fetchImpl = stubFetch();
  const r = await L.collect({ get: envOf(), fetchImpl, now: NOW, chainReader: gasOk, currentVersion: '2.17.0' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.alive, true);
  assert.strictEqual(r.heartbeatAgeSec, 42);
  assert.strictEqual(r.heartbeatAgeMin, 0.7);
  assert.strictEqual(r.heartbeat.pass, 163);
  assert.strictEqual(r.openPositions.count, 1);
  assert.strictEqual(r.openPositions.rows[0].token, 'cbZEC');
  assert.strictEqual(r.openPositions.rows[0].costBasisUsd, 45);
  assert.strictEqual(r.openPositions.verifiedCount, 0);
  assert.strictEqual(r.gas.ok, true);
  assert.strictEqual(r.gas.gwei, 0.020042);
  assert.strictEqual(r.gas.ceilingGwei, 0.05);
  assert.strictEqual(r.gas.walletEth, 0.005);
  assert.strictEqual(r.gas.waiting, false);
  assert.strictEqual(r.mirrorTag, 'v2.9.78');
  assert.strictEqual(r.mirror.behind, true);
  assert.strictEqual(r.gateStatus, 'closed');
  assert.strictEqual(r.gate.open, false);
  assert.ok(r.gate.reasons.some((x) => /SHADOW/.test(x)));
  assert.ok(r.gate.reasons.some((x) => /sends: false/.test(x)));
  assert.ok(r.gate.reasons.some((x) => /CHRONOS_EXECUTOR_ADDRESS/.test(x)));
  assert.deepStrictEqual(r.failures, []);
  assert.strictEqual(L.exitCode(r), 0);
  assert.ok(!JSON.stringify(r).includes(KEY), 'the Supabase key is never printed');
  assert.ok(fetchImpl.calls.some((c) => c.url.includes('heartbeats?service=eq.chronos-engine%40supabase-cloud')));
  assert.ok(fetchImpl.calls.every((c) => c.headers.apikey === KEY && c.headers.authorization === 'Bearer ' + KEY));
});

test('a stale cloud heartbeat is not alive and exits 1, with the exact age', async () => {
  const fetchImpl = stubFetch({ '/heartbeats?': reply(200, [heartbeatRow({ ts: new Date(NOW - 400000).toISOString() })]) });
  const r = await L.collect({ get: envOf(), fetchImpl, now: NOW, chainReader: gasOk, currentVersion: '2.17.0' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.alive, false);
  assert.strictEqual(r.heartbeatAgeSec, 400);
  assert.strictEqual(r.heartbeat.fresh, false);
  assert.ok(r.failures.some((x) => /stale: 400 s old/.test(x)));
  assert.strictEqual(L.exitCode(r), 1);
});

test('a fresh BOOT row is not a running engine', async () => {
  const fetchImpl = stubFetch({ '/heartbeats?': reply(200, [heartbeatRow({ mode: 'BOOT', ts: new Date(NOW - 5000).toISOString() })]) });
  const r = await L.collect({ get: envOf(), fetchImpl, now: NOW, chainReader: gasOk, currentVersion: '2.17.0' });
  assert.strictEqual(r.alive, false);
  assert.strictEqual(r.ok, false);
  assert.ok(r.failures.some((x) => /BOOT/.test(x)));
  assert.strictEqual(L.exitCode(r), 1);
});

test('a failed positions read is FAILED, count null not zero, and the other fields still report', async () => {
  const fetchImpl = stubFetch({ '/chain_positions?': reply(500, { message: 'down' }) });
  const r = await L.collect({ get: envOf(), fetchImpl, now: NOW, chainReader: gasOk, currentVersion: '2.17.0' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.alive, true, 'heartbeat is still read and fresh');
  assert.strictEqual(r.openPositions.ok, false);
  assert.strictEqual(r.openPositions.count, null);
  assert.strictEqual(r.openPositions.rows.length, 0);
  assert.ok(r.failures.some((x) => /^openPositions: HTTP 500/.test(x)));
  assert.strictEqual(L.exitCode(r), 1);
});

test('an empty positions answer is confirmed twice; a disagreement fails loudly', async () => {
  let n = 0;
  const agree = stubFetch({ '/chain_positions?': () => { n++; return reply(200, []); } });
  const empty = await L.collect({ get: envOf(), fetchImpl: agree, now: NOW, chainReader: gasOk, currentVersion: '2.17.0' });
  assert.strictEqual(empty.openPositions.ok, true);
  assert.strictEqual(empty.openPositions.count, 0);
  assert.strictEqual(n, 2, 'the empty answer was read a second time');
  let m = 0;
  const disagree = stubFetch({ '/chain_positions?': () => { m++; return reply(200, m === 1 ? [] : [{ id: 9 }]); } });
  const bad = await L.collect({ get: envOf(), fetchImpl: disagree, now: NOW, chainReader: gasOk, currentVersion: '2.17.0' });
  assert.strictEqual(bad.openPositions.ok, false);
  assert.strictEqual(bad.openPositions.count, null);
  assert.ok(bad.failures.some((x) => /two reads disagreed/.test(x)));
});

test('a failed mirror read is FAILED with no fallback tag', async () => {
  const fetchImpl = stubFetch({ '/releases?': reply(503, { message: 'unavailable' }) });
  const r = await L.collect({ get: envOf(), fetchImpl, now: NOW, chainReader: gasOk, currentVersion: '2.17.0' });
  assert.strictEqual(r.mirror.ok, false);
  assert.strictEqual(r.mirrorTag, null);
  assert.strictEqual(r.mirror.behind, null);
  assert.ok(r.failures.some((x) => /^mirror: HTTP 503/.test(x)));
  assert.strictEqual(L.exitCode(r), 1);
});

test('a failed gas chain read is FAILED with nulls, never zero', async () => {
  const failing = async () => { throw new Error('rpc unreachable'); };
  const r = await L.collect({ get: envOf(), fetchImpl: stubFetch(), now: NOW, chainReader: failing, currentVersion: '2.17.0' });
  assert.strictEqual(r.gas.ok, false);
  assert.strictEqual(r.gas.gwei, null);
  assert.strictEqual(r.gas.walletEth, null);
  assert.ok(r.failures.some((x) => /^gas: rpc unreachable/.test(x)));
  assert.strictEqual(L.exitCode(r), 1);
});

test('the gate opens only when every live condition holds and closes on a gas ceiling or low gas wallet', async () => {
  const liveRow = (extra = {}) => heartbeatRow({
    mode: 'LIVE', ts: new Date(NOW - 10000).toISOString(),
    detail: { pass: 9, lastBlock: 537258794, sends: true, gasGwei: 0.02, ethUsd: 1582, contract: { paused: false } }, ...extra,
  });
  const env = envOf({ CHRONOS_EXECUTOR_ADDRESS: '0x0000000000000000000000000000000000000001' });
  const open = await L.collect({ get: env, fetchImpl: stubFetch({ '/heartbeats?': reply(200, [liveRow()]) }), now: NOW, chainReader: gasOk, currentVersion: '2.17.0' });
  assert.strictEqual(open.gateStatus, 'open');
  assert.strictEqual(open.gate.open, true);
  assert.strictEqual(open.ok, true);
  const ceiling = await L.collect({ get: env, fetchImpl: stubFetch({ '/heartbeats?': reply(200, [liveRow()]) }), now: NOW, chainReader: async () => ({ chainId: 42161, gwei: 1.5, walletEth: 0.005 }), currentVersion: '2.17.0' });
  assert.strictEqual(ceiling.gateStatus, 'closed');
  assert.ok(ceiling.gate.reasons.some((x) => /above ceiling/.test(x)));
  const poor = await L.collect({ get: env, fetchImpl: stubFetch({ '/heartbeats?': reply(200, [liveRow()]) }), now: NOW, chainReader: async () => ({ chainId: 42161, gwei: 0.02, walletEth: 0.0001 }), currentVersion: '2.17.0' });
  assert.strictEqual(poor.gateStatus, 'closed');
  assert.ok(poor.gate.reasons.some((x) => /gas wallet holds/.test(x)));
});

test('a missing Supabase key makes every Supabase read FAILED loud and never throws', async () => {
  const r = await L.collect({ get: envOf({ SUPABASE_SERVICE_KEY: '' }), fetchImpl: stubFetch(), now: NOW, chainReader: gasOk, currentVersion: '2.17.0' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.alive, false);
  assert.strictEqual(r.heartbeatAgeSec, null);
  assert.strictEqual(r.openPositions.count, null);
  assert.strictEqual(r.mirrorTag, null);
  assert.strictEqual(r.gateStatus, 'FAILED');
  assert.ok(r.failures.some((x) => /SUPABASE_SECRET_KEY/.test(x)));
  assert.ok(!JSON.stringify(r).includes(KEY));
  assert.strictEqual(L.exitCode(r), 1);
});
