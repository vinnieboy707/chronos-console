// PURPOSE: Monitor.test module or file in chronos-console.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const M = require('../lib/monitor.cjs');

const now = Date.parse('2026-12-05T12:00:00.000Z');

test('losing sends produce one high finding, and a proposal only when the bound allows it', () => {
  const trades = Array.from({ length: 10 }, (_, i) => ({ success: i < 3 }));
  const f = M.findings({ trades, now });
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].severity, 'high');
  assert.match(f[0].message, /3 of the last 10/);
  if (M.FEE_KEY) assert.strictEqual(f[0].proposal.key, M.FEE_KEY);
  else assert.strictEqual(f[0].proposal, null, 'no policy key means a report, not an invented key');
});

test('a winning record produces no finding at all: silence is the pass', () => {
  assert.deepStrictEqual(M.findings({ trades: Array.from({ length: 10 }, () => ({ success: true })), now }), []);
});

test('a negative route and an unread alert are named with their own table', () => {
  const f = M.findings({
    routes: [{ route_key: 'X/Y 500', net_usd: -2.5, runs: 4 }, { route_key: 'ok', net_usd: 3, runs: 4 }],
    reports: [{ kind: 'alert', acknowledged: false, created_at: '2026-12-03T00:00:00.000Z', title: 'node down' }],
    now,
  });
  assert.deepStrictEqual(f.map((x) => x.table).sort(), ['reports', 'route_stats']);
  assert.ok(f.every((x) => x.proposal === null), 'neither is a setting change');
});

test('a stalled scanner is caught from the pool_moves rows', () => {
  const f = M.findings({ moves: [{ at: now - 45 * 60000 }], trades: [{ success: true }], now });
  assert.ok(f.some((x) => x.rule === 'scanner-stalled'));
});

test('rows carry the columns the table has, with the proposal flattened', () => {
  const r = M.rows([{ rule: 'r', table: 'chain_trades', severity: 'high', message: 'm', proposal: { key: 'K', value: '1', why: 'w' } }], 'now');
  assert.deepStrictEqual(Object.keys(r[0]).sort(), ['at', 'message', 'proposal_key', 'proposal_value', 'rule', 'severity', 'status', 'table_name']);
  assert.strictEqual(r[0].status, 'open');
});

test('only approved, in-bound rows are applied; everything else is rejected with the reason', () => {
  const seen = [];
  const out = M.applyApproved([
    { id: 1, status: 'open', proposal_key: 'K', proposal_value: '1' },
    { id: 2, status: 'approved' },
    { id: 3, status: 'approved', proposal_key: 'NOT_A_POLICY_KEY', proposal_value: '1' },
    { id: 4, status: 'approved', proposal_key: M.FEE_KEY, proposal_value: M.FEE_VALUE },
  ], { set: (k, v) => seen.push([k, v]) });
  // an open row is not rejected, it is simply not considered: only approved rows reach the check
  assert.deepStrictEqual(out.applied.map((a) => a.id), M.FEE_KEY && M.FEE_VALUE ? [4] : []);
  assert.deepStrictEqual(out.rejected.map((r) => r.id).sort(), [2, 3]);
  assert.ok(seen.every(([k]) => k === M.FEE_KEY));
});
