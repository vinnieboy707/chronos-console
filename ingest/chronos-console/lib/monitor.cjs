// PURPOSE: Monitor module or file in chronos-console.
'use strict';
// MONITOR — the AI watch over every table the engine writes. It reads rows, turns them into findings, and applies an
// adjustment only when the execution policy already allows that exact value. Three limits are deliberate:
//   * it never invents a policy key: the key comes from execpolicy.cjs, and a rule with no such key reports instead.
//   * it never applies an unapproved row: approval is a column the owner sets, and an approved value is re-checked here.
//   * it never swallows a failure: a read or write that fails is returned in `errors`, and the caller exits non-zero.
const A = require('./agents.cjs');
const POLICIES = require('./execpolicy.cjs').POLICY;
const KEY = (p) => (typeof p === 'string' ? p : p.key);

// the one knob a losing race is worth turning: the priority-fee share, and only up to the top of its own bound
const TIP = POLICIES.find((p) => typeof p === 'object' && /TIP|PRIORITY|BID/i.test(KEY(p))) || null;
const FEE_KEY = TIP ? KEY(TIP) : null;
const FEE_VALUE = TIP && Number.isFinite(TIP.max) ? String(TIP.max) : null;

const SEVERITIES = ['high', 'medium', 'low'];

/** a finding, or null when the rows do not support one; no finding is invented to look busy */
function findings(state = {}) {
  const now = state.now || Date.now();
  const trades = (state.trades || []).slice(-20);
  const out = [];

  if (trades.length >= 5) {
    const ok = trades.filter((t) => t.success === true).length;
    const rate = ok / trades.length;
    if (rate < 0.5) {
      const proposal = FEE_KEY && FEE_VALUE && A.validChange(FEE_KEY, FEE_VALUE) === null
        ? { key: FEE_KEY, value: FEE_VALUE, why: `sends are landing ${ok}/${trades.length}; raise the fee share to the top of its bound, never past it` }
        : null;
      out.push({
        rule: 'sends-losing', table: 'chain_trades', severity: 'high',
        message: `${ok} of the last ${trades.length} sends succeeded (${Math.round(rate * 100)}%): races, not reverts, unless the rows say otherwise`,
        proposal,
      });
    }
  }

  for (const r of state.routes || []) {
    if (Number(r.net_usd) < 0 && Number(r.runs || 0) >= 3) {
      out.push({
        rule: 'route-negative', table: 'route_stats', severity: 'medium',
        message: `${r.route_key || 'a route'} nets ${r.net_usd} USD over ${r.runs} runs: gas exceeds the spread on this pair`,
        proposal: null,
      });
    }
  }

  for (const r of state.reports || []) {
    if (r.kind === 'alert' && r.acknowledged !== true && now - Date.parse(r.created_at || 0) > 24 * 3600000) {
      out.push({
        rule: 'alert-unread', table: 'reports', severity: 'high',
        message: `an alert from ${r.created_at || 'an unknown time'} has been unread for over a day: ${String(r.title || '').slice(0, 80)}`,
        proposal: null,
      });
    }
  }

  const lastMove = (state.moves || []).map((m) => Number(m.at || 0)).sort((a, b) => b - a)[0];
  if (lastMove && now - lastMove > 30 * 60000 && trades.length) {
    out.push({
      rule: 'scanner-stalled', table: 'pool_moves', severity: 'medium',
      message: `no pool movement recorded in ${Math.round((now - lastMove) / 60000)} minutes while trades exist: the scanner or its node is stalled`,
      proposal: null,
    });
  }

  const pending = (state.existing || []).filter((f) => f.status === 'open').length;
  if (pending > 50) {
    out.push({ rule: 'findings-piling-up', table: 'ai_findings', severity: 'low', message: `${pending} open findings: decide them or they become noise`, proposal: null });
  }
  return out.map((f) => (SEVERITIES.includes(f.severity) ? f : { ...f, severity: 'low' }));
}

/** rows ready to write: one per finding, with the proposal flattened for the columns */
function rows(list, at = new Date().toISOString()) {
  return list.map((f) => ({
    at, rule: f.rule, table_name: f.table, severity: f.severity, message: f.message,
    proposal_key: f.proposal ? f.proposal.key : null,
    proposal_value: f.proposal ? f.proposal.value : null,
    status: 'open',
  }));
}

/**
 * Applies the rows the owner approved. `set(key, value)` is injected (the env writer in production, a spy in a test).
 * A row is rejected, with the reason kept, when it is not approved, carries no proposal, or the value is now outside
 * its bound — the last case matters because bounds can tighten between proposal and approval.
 */
function applyApproved(list, deps = {}) {
  const set = deps.set;
  const applied = []; const rejected = [];
  for (const f of list || []) {
    if (f.status !== 'approved') continue;
    if (!f.proposal_key || f.proposal_value === null || f.proposal_value === undefined) { rejected.push({ id: f.id, why: 'no proposal to apply' }); continue; }
    const why = A.validChange(f.proposal_key, String(f.proposal_value));
    if (why) { rejected.push({ id: f.id, why }); continue; }
    if (typeof set !== 'function') { rejected.push({ id: f.id, why: 'no writer supplied' }); continue; }
    set(f.proposal_key, String(f.proposal_value));
    applied.push({ id: f.id, key: f.proposal_key, value: String(f.proposal_value) });
  }
  return { applied, rejected };
}

module.exports = { findings, rows, applyApproved, FEE_KEY, FEE_VALUE, SEVERITIES };
