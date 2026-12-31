// PURPOSE: Foresight.test module or file in chronos-console.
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
  // hermetic: live RPC keys in this shell or in the workspace .env would satisfy loadConfig and break the no-key assertion
  const saved = {};
  for (const k of Object.keys(process.env)) if (/RPC|ALCHEMY|INFURA|SWIFTNODES|GETBLOCK|DRPC|ANKR|CHAINSTACK|WSS/i.test(k)) { saved[k] = process.env[k]; delete process.env[k]; }
  const fs = require('fs'); const envFile = require('../lib/live.cjs').findEnvFile(); const aside = envFile ? envFile + '.hermetic-aside' : null;
  if (aside && fs.existsSync(envFile)) fs.renameSync(envFile, aside);
  try {
  const base = { MIN_NET_PROFIT_USD: '0.5', MAX_SLIPPAGE_BPS: '50', GAS_CEILING_GWEI: '5', GAS_UNITS_ASSUMED: '900000', SCREEN_SIZE_USD: '100', SCAN_TOPK: '5', OPT_REFINE_ITERS: '3', MIN_PROFIT_CAPTURE_BPS: '5000', SLIPPAGE_PROBE_USD: '25', DEADLINE_SECONDS: '120', SIZE_LADDER_USD: '100,200' };
  const ok = loadConfig(null, { ...base, ALCHEMY_API_KEY: '0123456789abcdef0123456789abcdef' });
  assert.equal(ok.rpcEnvKey, 'ALCHEMY_API_KEY');
  assert.match(ok.rpcUrl, /^https:\/\/arb-mainnet\.g\.alchemy\.com\/v2\//);
  assert.equal(ok.problems.length, 0);
  const junk = loadConfig(null, { ...base, ALCHEMY_API_KEY: 'x' });
  assert.equal(junk.rpcUrl, null);
  assert.equal(junk.problems.length, 1);
  assert.equal(loadConfig(null, base).problems.length, 1);
  } finally { Object.assign(process.env, saved); if (aside && fs.existsSync(aside)) fs.renameSync(aside, envFile); }
});

t('probeConnections uses the catalog tests, so setup and probe agree (ok/refused/no-key/unverified/invalid)', async () => {
  const realFetch = global.fetch;
  const seen = [];
  // a Response-shaped stub: ethers' provider needs arrayBuffer/headers/ok, catalog tests need status/text
  const resp = (status, bodyObj) => {
    const s = typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj);
    return { status, statusText: status === 200 ? 'OK' : 'Error', ok: status >= 200 && status < 300,
      headers: { get: () => 'application/json' }, text: async () => s, arrayBuffer: async () => Buffer.from(s), json: async () => JSON.parse(s) };
  };
  global.fetch = async (url, opts = {}) => {
    seen.push(String(url));
    const _body = (() => { try { return JSON.parse(opts.body || '{}'); } catch (_) { return {}; } })();
    // NOTE: ethers v6 does not use global fetch in Node — it uses http/https directly — so the Alchemy path
    // (catalog testRpc via JsonRpcProvider) is intercepted below with FetchRequest.registerGetUrl instead.
    if (String(url).includes('api.etherscan.io')) return resp(200, { status: '1', message: 'OK', result: '0x1f7a6d99' });
    if (String(url).includes('openrouter.ai')) return resp(401, { error: 'Unauthorized' });
    if (String(url).includes('/auth/v1/health')) return resp(200, { version: 'x', name: 'GoTrue', description: 'ok' });
    if (String(url).includes('/rest/v1/reports')) return resp(200, []);
    return resp(200, {});
  };
  try {
    const { FetchRequest } = require('ethers');
    const seenEthers = [];
    FetchRequest.registerGetUrl(async (req) => {
      seenEthers.push(req.url);
      if (req.url.includes('arb-mainnet.g.alchemy.com')) {
        // ethers batches parallel sends into one HTTP request: answer every id in the batch
        let payloads = [];
        try { const j = JSON.parse(Buffer.from(req.body || []).toString()); payloads = Array.isArray(j) ? j : [j]; } catch (_) { payloads = [{ id: 1 }]; }
        const out = payloads.map((q) => ({ jsonrpc: '2.0', id: q.id ?? 1, result: '0xa4b1' }));
        return { statusCode: 200, statusMessage: 'OK', headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(payloads.length > 1 ? out : out[0])) };
      }
      return { statusCode: 500, statusMessage: 'not stubbed', headers: {}, body: null };
    });
    const A32 = 'a'.repeat(32), E34 = 'A'.repeat(34), OR = 'sk-or-v1-' + 'b'.repeat(64);
    const snap = await F.probeConnections({ get: (k) => ({ ALCHEMY_API_KEY: A32, ETHERSCAN_API_KEY: E34, OPENROUTER_API_KEY: OR, SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', SUPABASE_SERVICE_KEY: 's'.repeat(40) })[k] });
    assert.equal(snap.results.alchemy.status, 'ok', JSON.stringify(snap.results.alchemy));
    assert.ok(seenEthers.some((u) => u.includes('alchemy')), 'the catalog test never reached the Alchemy host');
    assert.equal(snap.results.etherscan.status, 'ok', JSON.stringify(snap.results.etherscan));
    assert.equal(snap.results.openrouter.status, 'refused');
    assert.equal(snap.results.anthropic.status, 'no-key');
    assert.equal(snap.results.supabase.status, 'ok', JSON.stringify(snap.results.supabase));
    assert.match(snap.results.supabase.detail, /reports table present/);
    assert.ok(seenEthers.some((u) => u.includes('alchemy')), 'the catalog test never requested the Alchemy host (ethers bypasses global fetch in Node)');
    const dump = JSON.stringify(snap);
    assert.ok(!dump.includes(A32) && !dump.includes(OR), 'a key leaked into the probe snapshot');
    // a format-level pass that never reaches the network is unverified, never ok
    const snap2 = await F.probeConnections({ ids: ['openrouter'], get: (k) => (k === 'OPENROUTER_API_KEY' ? 'sk-or-v1-TESTKEYxx' : undefined) });
    assert.equal(snap2.results.openrouter.status, 'unverified');
    // a malformed value is invalid, not refused
    const snap3 = await F.probeConnections({ ids: ['alchemy'], get: (k) => (k === 'ALCHEMY_API_KEY' ? 'x' : undefined) });
    assert.equal(snap3.results.alchemy.status, 'invalid');
  } finally { global.fetch = realFetch; }
});

t('sweep separates engine env keys from assistant tool connections', () => {
  const snap = { at: new Date().toISOString(), results: { github: { status: 'ok', detail: 'reachable', ms: 5 } } };
  const s = F.sweep((k) => (k === 'ALCHEMY_API_KEY' ? 'x'.repeat(32) : undefined), { probe: snap });
  assert.deepEqual(s.toolOnly, ['github', 'gmail', 'uniswap']);
  assert.ok(s.engineEnv.includes('alchemy') && s.engineEnv.includes('etherscan') && s.engineEnv.includes('supabase'));
  assert.ok(!s.engineEnv.includes('github'), 'a tool connection was counted as an engine key');
  assert.equal(s.connections.find((c) => c.id === 'github').probe, 'ok');
  assert.equal(s.connections.find((c) => c.id === 'alchemy').probe, 'not-run');
});

t('the probe cache round-trips and holds no value', () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-probe-'));
  const snap = { at: new Date().toISOString(), results: { alchemy: { status: 'ok', detail: 'key answers as Arbitrum One (42161)', ms: 12 } } };
  assert.equal(F.writeProbeCache(snap, dir), true);
  const back = F.readProbeCache(dir);
  assert.equal(back.results.alchemy.status, 'ok');
  assert.ok(!fs.readFileSync(path.join(dir, F.PROBE_CACHE), 'utf8').includes('a'.repeat(32)));
  fs.rmSync(dir, { recursive: true, force: true });
});

t('policies include F1-F7 enforcement', () => { // hermetic-exempt: full overrides, nothing about absence asserted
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
