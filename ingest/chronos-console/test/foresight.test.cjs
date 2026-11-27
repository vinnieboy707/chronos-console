'use strict';
// Foresight enforcement: 10 steps, truth, ease, pre-resolve, fastest-safe.
const t = require('node:test');
const assert = require('node:assert');
const F = require('../lib/foresight.cjs');

t('plan10 always returns 10 ordered steps', () => {
  const s = F.plan10('deploy the contract');
  assert.equal(s.length, 10);
  assert.ok(s[0].startsWith('1 '));
  assert.ok(s[9].startsWith('10 '));
});

t('checkParams defaults hold without env', () => {
  const { params, problems } = F.checkParams(() => undefined);
  assert.equal(params.CHRONOS_FORESIGHT_STEPS, '10');
  assert.equal(params.CHRONOS_TRUTH_STRICT, 'on');
  assert.equal(problems.length, 0);
});

t('preflight never prints values and lists unknowns', () => {
  const r = F.preflight({ envFile: null, cfg: { problems: ['MIN_NET_PROFIT_USD missing'] }, integrity: null });
  assert.ok(Array.isArray(r.steps) && r.steps.length === 10);
  assert.ok(Array.isArray(r.unknowns));
  assert.ok(r.unknowns.join(' ').length > 0);
  assert.ok(!r.risks.join(' ').includes('sk-'));
});

t('sweep scans connections by name and never a value', () => {
  const s = F.sweep((k) => (k === 'ALCHEMY_API_KEY' ? 'secret-value-here' : undefined));
  const al = s.connections.find((c) => c.id === 'alchemy');
  assert.equal(al.state, 'set');
  assert.equal(s.connections.find((c) => c.id === 'etherscan').state, 'missing');
  assert.ok(!JSON.stringify(s).includes('secret-value-here'), 'a value leaked into the sweep');
  assert.ok(s.skills.length > 10 && s.specialists.length === 7);
});

t('delegate routes a prompt to a specialist with terminal + web', () => {
  const r = F.delegate('find the competitor gap on this venue');
  assert.equal(r[0].specialist, 'hunter');
  assert.ok(r[0].resources.includes('terminal') && r[0].resources.includes('web'));
  assert.ok(r[0].rules.some((x) => /never print or store a secret/.test(x)));
  assert.equal(F.delegate('something unrelated').length, 1);
});

t('a provider API key alone is a usable RPC; a junk key still fails closed', () => {
  const { loadConfig } = require('../lib/config.cjs');
  const base = { MIN_NET_PROFIT_USD: '0.5', MAX_SLIPPAGE_BPS: '50', GAS_CEILING_GWEI: '5', GAS_UNITS_ASSUMED: '900000', SCREEN_SIZE_USD: '100', SCAN_TOPK: '5', OPT_REFINE_ITERS: '3', MIN_PROFIT_CAPTURE_BPS: '5000', SLIPPAGE_PROBE_USD: '25', DEADLINE_SECONDS: '120', SIZE_LADDER_USD: '100,200' };
  const ok = loadConfig(null, { ...base, ALCHEMY_API_KEY: '0123456789abcdef0123456789abcdef' });
  assert.equal(ok.rpcEnvKey, 'ALCHEMY_API_KEY');
  assert.match(ok.rpcUrl, /^https:\/\/arb-mainnet\.g\.alchemy\.com\/v2\//);
  assert.equal(ok.problems.length, 0);
  const junk = loadConfig(null, { ...base, ALCHEMY_API_KEY: 'x' });
  assert.equal(junk.rpcUrl, null);
  assert.equal(junk.problems.length, 1);
  assert.equal(loadConfig(null, base).problems.length, 1);
});

t('policies include F1-F7 enforcement', () => {
  const P = require('../lib/policies.cjs');
  const cfg = require('../lib/config.cjs').loadConfig(null, {
    MIN_NET_PROFIT_USD: '0.5', MAX_SLIPPAGE_BPS: '50', GAS_CEILING_GWEI: '5',
    GAS_UNITS_ASSUMED: '900000', SCREEN_SIZE_USD: '100', SCAN_TOPK: '5',
    OPT_REFINE_ITERS: '3', MIN_PROFIT_CAPTURE_BPS: '5000', SLIPPAGE_PROBE_USD: '25',
    DEADLINE_SECONDS: '120', SIZE_LADDER_USD: '100,200',
  });
  const rows = P.evaluatePolicies({ envFile: null, cfg, record: null, lastRes: null, integrity: null, realized: null });
  for (const id of ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7']) assert.ok(rows.some((r) => r.id === id), 'missing ' + id);
});
