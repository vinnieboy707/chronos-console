// PURPOSE: Multiwatch.test module or file in chronos-console.
'use strict';
// Multi-chain price watcher wiring (lib/multiwatch.cjs + lib/daemon.cjs): one BlockWatch per registered EVM chain
// (Arbitrum, Base, Optimism, Ethereum) over one shared RateBudget. Proves: the daemon requires and starts the
// watchers, feeds Arbitrum blocks to them, publishes their status and per-host budget (limit, remaining, reset time)
// into engine state and heartbeat detail; every chain has a watcher and a new block reads fresh Aave oracle prices at
// that exact block through Multicall3; every HTTP call leases from the shared budget; a 429 cools that host once
// with no retry of that pass; and an idle row in a shared live state file is rolled by autoRenew (default stays strict).
// Red proofs: CHRONOS_DAEMON_FILE=<old daemon> fails the wiring test; CHRONOS_RATEBUDGET_FILE=<old ratebudget> fails
// the autoRenew test. The multiwatch module is read from CHRONOS_MULTIWATCH_FILE when set.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { RateBudget } = require(process.env.CHRONOS_RATEBUDGET_FILE || '../lib/ratebudget.cjs');
const MW = require(process.env.CHRONOS_MULTIWATCH_FILE || '../lib/multiwatch.cjs');
const N = require('../lib/networks.cjs');
const DAEMON = path.resolve(process.env.CHRONOS_DAEMON_FILE || path.join(__dirname, '..', 'lib', 'daemon.cjs'));

const ADDR = (hex) => '0x' + hex.repeat(20);
const WETH = ADDR('11');
const USDC = ADDR('22');
const POOL = ADDR('aa');
const PROVIDER = ADDR('bb');
const ORACLE = ADDR('cc');
const PRICES = new Map([[WETH, 157400000000n], [USDC, 100000000n]]);
const NETWORKS = {};
for (const c of ['arbitrum', 'base', 'optimism', 'ethereum']) NETWORKS[c] = { name: c, id: 1, aavePool: POOL, weth: WETH, usdc: USDC };

function host(id, name, limit = 100, windowSeconds = 60) {
  return { id, host: name, calledFor: 'test', kind: 'rpc', limit, unit: 'calls per window', windowSeconds, limitStatus: 'OK', headroomPct: 20, budgetPerMinute: 60, callCost: 1, fallbacks: [] };
}
function config(hosts, defaults = {}) {
  return { defaults: { headroomPct: 20, limitErrorBackoffMs: 60000, downBackoffMs: 60000, minRateMultiplier: 0.125, maxRateMultiplier: 1, maxWaitMs: 0, ...defaults }, hosts, jobs: [] };
}

/** A fake JSON-RPC endpoint: Aave pool -> provider -> oracle -> WETH/USDC prices, plus Multicall3 aggregate3. */
function makeFakeFetch({ onCall = () => null } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, method: body.method, params: body.params });
    const custom = onCall({ url, body, calls });
    if (custom) return custom;
    const ok = (result) => ({ status: 200, ok: true, text: async () => JSON.stringify({ jsonrpc: '2.0', id: 1, result }) });
    if (body.method === 'eth_blockNumber') return ok('0x' + (1000).toString(16));
    if (body.method === 'eth_call') {
      const p = body.params[0];
      const to = String(p.to || '').toLowerCase();
      if (to === POOL.toLowerCase()) return ok(MW.PROVIDER_IFACE.encodeFunctionResult('ADDRESSES_PROVIDER', [PROVIDER]));
      if (to === PROVIDER.toLowerCase()) return ok(MW.PROVIDER_IFACE.encodeFunctionResult('getPriceOracle', [ORACLE]));
      if (to === ORACLE.toLowerCase()) {
        const [asset] = MW.ORACLE_IFACE.decodeFunctionData('getAssetPrice', p.data);
        return ok(MW.ORACLE_IFACE.encodeFunctionResult('getAssetPrice', [PRICES.get(String(asset).toLowerCase()) || 0n]));
      }
      if (to === MW.MULTICALL3.toLowerCase()) {
        const callsIn = MW.MULTICALL_IFACE.decodeFunctionData('aggregate3', p.data)[0];
        const out = callsIn.map((c) => {
          const [asset] = MW.ORACLE_IFACE.decodeFunctionData('getAssetPrice', c[2]);
          return [true, MW.ORACLE_IFACE.encodeFunctionResult('getAssetPrice', [PRICES.get(String(asset).toLowerCase()) || 0n])];
        });
        return ok(MW.MULTICALL_IFACE.encodeFunctionResult('aggregate3', [out]));
      }
    }
    return { status: 400, ok: false, text: async () => JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'unexpected call ' + body.method } }) };
  };
  return { calls, fetchImpl };
}

test('the daemon starts the multi-chain price watchers on one shared rate budget and publishes their status', () => {
  const daemon = fs.readFileSync(DAEMON, 'utf8');
  assert.match(daemon, /require\('\.\/multiwatch\.cjs'\)/, 'the daemon requires lib/multiwatch.cjs');
  assert.match(daemon, /require\('\.\/ratebudget\.cjs'\)[\s\S]{0,200}new RB\.RateBudget\(\{ shared: true, autoRenew: true/, 'one shared RateBudget (shared state file, idle windows rolled)');
  assert.match(daemon, /MW\.createWatchers\(\{ budget: rateBudget/, 'watchers use that shared budget');
  assert.match(daemon, /blockWatch\.onBlock\('arbitrum', n\)/, 'Arbitrum blocks from the feeds go to the Arbitrum watcher');
  assert.match(daemon, /blockWatch\.setSocketUp\('arbitrum'/, 'Arbitrum socket state steers the poll fallback');
  assert.match(daemon, /S\.watch = blockWatch\.status\(\)/, 'state publishes per-chain watcher and per-host budget status');
  assert.match(daemon, /S\.watchSummary = blockWatch\.summary\(\)/, 'heartbeat detail publishes the watcher summary');
  assert.match(daemon, /watch: S\.watch \|\| null/, 'buildState writes watch');
  assert.match(daemon, /out\.priceWatchers = S\.watchSummary/, 'portalDetail includes the watcher summary');
});

test('every registered EVM chain has a watcher; a new block reads fresh Aave oracle prices at that exact block and every call is leased from the shared budget', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-multiwatch-'));
  const stateFile = path.join(dir, 'rate-budget-state.json');
  let t = 1_000_000;
  const cfg = config([host('arb', 'arb.example'), host('base', 'base.example'), host('op', 'op.example'), host('eth', 'eth.example')]);
  const budget = new RateBudget({ config: cfg, stateFile, autoRenew: true, now: () => t });
  const fake = makeFakeFetch();
  const handed = [];
  const hostsByChain = {
    arbitrum: [{ id: 'arb', url: 'https://arb.example' }], base: [{ id: 'base', url: 'https://base.example' }],
    optimism: [{ id: 'op', url: 'https://op.example' }], ethereum: [{ id: 'eth', url: 'https://eth.example' }],
  };
  const mw = await MW.createWatchers({ budget, networks: NETWORKS, chains: Object.keys(N.NETWORKS), hostsByChain, fetchImpl: fake.fetchImpl, now: () => t, onFresh: (chain, res, meta) => handed.push({ chain, res, meta }), log: () => {} });
  assert.deepStrictEqual(Object.keys(mw.watchers).sort(), ['arbitrum', 'base', 'ethereum', 'optimism'], 'all four registered EVM chains are watched');
  assert.deepStrictEqual(mw.errors, {}, 'no chain failed to discover its Aave oracle');
  assert.strictEqual(handed.length, 0);
  const before = budget.remaining('base').used;
  const out = mw.onBlock('base', 500, { at: t, transport: 'ws' });
  assert.deepStrictEqual(out, { accepted: true, duplicate: false, started: true }, 'the fresh read starts in the same tick as the new block');
  await mw.idle();
  assert.strictEqual(handed.length, 1, 'fresh prices were handed to the next stage');
  assert.strictEqual(handed[0].chain, 'base');
  assert.strictEqual(handed[0].res.block, 500);
  assert.deepStrictEqual(handed[0].res.prices, [{ asset: WETH, price8: '157400000000' }, { asset: USDC, price8: '100000000' }]);
  const read = fake.calls.filter((c) => c.method === 'eth_call' && String(c.params[0].to).toLowerCase() === MW.MULTICALL3.toLowerCase()).pop();
  assert.strictEqual(read.params[1], '0x1f4', 'the oracle call is pinned to the exact new block 500 (0x1f4)');
  assert.strictEqual(read.url, 'https://base.example', 'the read went to the host leased for this chain');
  assert.strictEqual(budget.remaining('base').used, before + 1, 'the fresh price read consumed one lease from the shared budget');
  assert.strictEqual(budget.remaining('arb').used, 4, 'setup for the Arbitrum watcher used the same shared budget (4 calls)');
  assert.strictEqual(budget.remaining('eth').used, 4, 'setup for the Ethereum watcher used the same shared budget (4 calls)');
  const st = mw.status();
  const hostStatus = st.budget.hosts.base;
  assert.strictEqual(hostStatus.limit, 100);
  assert.strictEqual(typeof hostStatus.remaining, 'number');
  assert.ok(hostStatus.lastResetAt > 0 && hostStatus.windowResetAt > hostStatus.lastResetAt, 'limit, remaining calls and reset time are exposed per host');
  assert.strictEqual(st.chains.base.fresh.block, 500);
  assert.strictEqual(mw.summary().chains.base.prices.length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a limit error cools that host once with no retry of the pass; the next block uses the other host', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-multiwatch-limit-'));
  const cfg = config([host('h1', 'limit.example'), host('h2', 'good.example')]);
  const budget = new RateBudget({ config: cfg, stateFile: path.join(dir, 'state.json'), autoRenew: true });
  let limitAttempts = 0;
  const fake = makeFakeFetch({
    onCall: ({ url, body }) => {
      if (url === 'https://limit.example' && body.method === 'eth_call' && String(body.params[0].to).toLowerCase() === MW.MULTICALL3.toLowerCase()) {
        limitAttempts += 1;
        return { status: 429, ok: false, text: async () => 'too many requests' };
      }
      return null;
    },
  });
  const mw = await MW.createWatchers({ budget, networks: NETWORKS, chains: ['base'], hostsByChain: { base: [{ id: 'h1', url: 'https://limit.example' }, { id: 'h2', url: 'https://good.example' }] }, fetchImpl: fake.fetchImpl, log: () => {} });
  assert.deepStrictEqual(mw.errors, {});
  mw.onBlock('base', 501, { at: Date.now(), transport: 'ws' });
  await mw.idle();
  assert.strictEqual(limitAttempts, 1, 'the rate-limited pass is not retried');
  const h1 = budget.remaining('h1');
  assert.strictEqual(h1.state, 'COOLDOWN', 'the limited host is cooling');
  assert.ok(h1.blockedForMs > 0);
  assert.strictEqual(h1.rateMultiplier, 0.5, 'the host rate was halved on the first limit error');
  assert.strictEqual(mw.status().chains.base.last.limit, true);
  mw.onBlock('base', 502, { at: Date.now(), transport: 'ws' });
  await mw.idle();
  assert.strictEqual(limitAttempts, 1, 'the cooled host is not asked again in the same pass');
  const fresh = mw.status().chains.base.fresh;
  assert.strictEqual(fresh.block, 502, 'the next block read fresh prices from the other host');
  assert.strictEqual(fresh.hostId, 'h2');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('autoRenew rolls an idle shared-state row beyond its window; the default budget still refuses stale state loudly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-multiwatch-renew-'));
  const stateFile = path.join(dir, 'state.json');
  const cfg = config([host('h', 'h.example', 10, 1)], { maxWaitMs: 0 });
  let t = 1000;
  const first = new RateBudget({ config: cfg, stateFile, now: () => t });
  assert.strictEqual(first.tryLease(['h'], 'job').ok, true);
  t += 5000;
  const strict = new RateBudget({ config: cfg, stateFile, now: () => t });
  assert.strictEqual(strict.remaining('h').guard, 'STALE_BUDGET', 'default budget keeps the stale-state guard');
  const refused = strict.tryLease(['h'], 'job');
  assert.strictEqual(refused.ok, false);
  assert.strictEqual(refused.guard, 'STALE_BUDGET');
  const auto = new RateBudget({ config: cfg, stateFile, autoRenew: true, now: () => t });
  const leased = auto.tryLease(['h'], 'job');
  assert.strictEqual(leased.ok, true, 'autoRenew rolls the expired idle window instead of refusing it');
  assert.strictEqual(auto.remaining('h').used, 1, 'the old window expired; only the new lease counts');
  fs.rmSync(dir, { recursive: true, force: true });
});
