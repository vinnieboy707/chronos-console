// PURPOSE: Uniswapx.test module or file in chronos-console.
'use strict';
// chronos uniswapx (lib/uniswapx.cjs): the V3 Dutch decay ported from UniswapX's own Foundry tests, cosigner and gas
// adjustment, exclusivity, the Trading API client (key refusal, header-only key, paging, schema, errors), pricing on
// our pools (unpriced left out, exclusive apart, every cost subtracted), the reactor's fill history and the verdict.
// Stand-ins: test/fixtures/uniswapx-orders.json (UNVERIFIED, from the documented schema), uniswapx-fills.json (10 real
// Fill logs), fakeTradingApi, fakeReactorEtherscan and fakeFillChain. Their real counterparts: chronos verify-real --only
// uniswapx-orders,uniswapx-fills (test/counterparts.json). Every expected net here is a calculation, never a fill.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers } = require('ethers');
const X = require('../lib/uniswapx.cjs');
const DC = require('../lib/daycap.cjs');

const ORDERS = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'uniswapx-orders.json'), 'utf8'));
const FILLS = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'uniswapx-fills.json'), 'utf8'));
const KEY = 'TESTKEY_uniswapx_0123456789abcdef';
const EKEY = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ01234567';
const E18 = 10n ** 18n;
const noSleep = () => Promise.resolve();
const capOf = (file, cap) => new DC.DayCap({ file, get: (k) => (k === 'CHRONOS_ETHERSCAN_DAY_CAP' ? cap : undefined), log: () => {}, note: () => {} });
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });
const curve = (blocks, amts) => ({ relativeBlocks: blocks.reduce((a, b, i) => a | (BigInt(b) << BigInt(16 * i)), 0n), relativeAmounts: amts.map(BigInt) });
const MAX = (1n << 256n) - 1n;
const out = (c, start, ds, block, min) => X.decay({ curve: c, startAmount: start, decayStartBlock: ds, block, min, max: MAX, kind: 'output' });
const inp = (c, start, ds, block, max) => X.decay({ curve: c, startAmount: start, decayStartBlock: ds, block, min: 0n, max, kind: 'input' });

// ---- decay: test vectors from UniswapX test/lib/NonLinearDutchDecayLib.t.sol (commit 4003bedf) ----
test('decay: no decay before or at decayStartBlock, and none on an empty curve', () => {
  assert.strictEqual(out(curve([], []), E18, 100n, 500n, E18), E18);
  assert.strictEqual(out(curve([1], [-E18]), E18, 200n, 200n, E18), E18, 'at decayStartBlock');
  assert.strictEqual(out(curve([1], [-E18]), E18, 200n, 80n, E18), E18, 'before it');
});
test('decay: linear single-point curve (testDutchDecay, testDutchDecayNegative, fully decayed)', () => {
  const up = curve([100], [-E18]);
  for (const [b, v] of [[150n, 15n], [180n, 18n], [110n, 11n], [190n, 19n], [200n, 20n], [250n, 20n]]) assert.strictEqual(out(up, E18, 100n, b, E18), (v * E18) / 10n, `block ${b}`);
  const down = curve([100], [E18]);
  for (const [b, v] of [[150n, 15n], [180n, 12n], [110n, 19n], [190n, 11n]]) assert.strictEqual(out(down, 2n * E18, 100n, b, E18), (v * E18) / 10n, `block ${b}`);
});
test('decay: multi-point curve (testMultiPointDutchDecay)', () => {
  const c = curve([100, 200, 300], [-E18, 0n, E18]);
  for (const [b, v] of [[50n, 10n], [150n, 15n], [200n, 20n], [210n, 19n], [290n, 11n], [300n, 10n], [350n, 5n], [400n, 0n], [500n, 0n]]) assert.strictEqual(out(c, E18, 100n, b, 0n), (v * E18) / 10n, `block ${b}`);
});
test('decay: rounding favours the swapper (input rounds down, output rounds up)', () => {
  const c = curve([10000], [1000n]);
  assert.deepStrictEqual([0n, 1n, 9n].map((b) => inp(c, 2000n, 0n, b, 3000n)), [2000n, 1999n, 1999n]);
  assert.deepStrictEqual([0n, 1n, 9n, 10n].map((b) => out(c, 2000n, 0n, b, 1000n)), [2000n, 2000n, 2000n, 1999n]);
  const u = curve([10000], [-1000n]);
  assert.deepStrictEqual([0n, 1n, 9n, 10n].map((b) => inp(u, 2000n, 0n, b, 3000n)), [2000n, 2000n, 2000n, 2001n]);
  assert.deepStrictEqual([0n, 1n, 9n, 10n, 11n].map((b) => out(u, 2000n, 0n, b, 1000n)), [2000n, 2001n, 2001n, 2001n, 2002n]);
});
test('decay: bounds, a 16-point limit and the uint16 cap on elapsed blocks', () => {
  assert.strictEqual(out(curve([100], [2n * E18]), E18, 0n, 1000n, E18 / 2n), E18 / 2n, 'output never below minAmount');
  assert.strictEqual(inp(curve([100], [-E18]), E18, 0n, 1000n, (3n * E18) / 2n), (3n * E18) / 2n, 'input never above maxAmount');
  assert.throws(() => out({ relativeBlocks: 0n, relativeAmounts: new Array(17).fill(0n) }, E18, 0n, 5n, 0n), /InvalidDecayCurve/);
  assert.strictEqual(out(curve([65535], [-E18]), E18, 0n, 10n ** 9n, 0n), 2n * E18, 'elapsed capped at 65535: the end of the curve');
  assert.throws(() => X.element(0n, 16), /IndexOutOfBounds/);
});

// ---- resolve: cosigner, gas adjustment, deadline, exclusivity ----
function order(over = {}) {
  const cd = { decayStartBlock: 100n, exclusiveFiller: ethers.ZeroAddress, exclusivityOverrideBps: 0n, inputAmount: 0n, outputAmounts: [0n], ...(over.cd || {}) };
  return { info: { reactor: X.REACTOR, swapper: '0x' + '55'.repeat(20), nonce: 1n, deadline: 2000n, additionalValidationContract: ethers.ZeroAddress }, cosigner: '0x' + '33'.repeat(20), startingBaseFee: over.startingBaseFee || 0n,
    baseInput: { token: X.WETH, startAmount: E18, curve: curve([], []), maxAmount: E18, adjustmentPerGweiBaseFee: 0n, ...(over.input || {}) },
    baseOutputs: [{ token: X.USDC, startAmount: 3000n * 10n ** 6n, curve: curve([100], [100n * 10n ** 6n]), recipient: '0x' + '55'.repeat(20), minAmount: 2900n * 10n ** 6n, adjustmentPerGweiBaseFee: 0n, ...(over.output || {}) }], cosignerData: cd };
}
test('resolve: cosigner overrides are applied and checked as the reactor does', () => {
  const r = X.resolve(order({ cd: { inputAmount: E18 / 2n, outputAmounts: [3050n * 10n ** 6n] } }), { block: 50n, baseFee: 0n });
  assert.strictEqual(r.input.amount, E18 / 2n); assert.strictEqual(r.outputs[0].amount, 3050n * 10n ** 6n);
  assert.throws(() => X.resolve(order({ cd: { inputAmount: 2n * E18 } }), { block: 50n, baseFee: 0n }), /InvalidCosignerInput/);
  assert.throws(() => X.resolve(order({ cd: { outputAmounts: [1n] } }), { block: 50n, baseFee: 0n }), /InvalidCosignerOutput/);
  assert.throws(() => X.resolve(order({ cd: { outputAmounts: [] } }), { block: 50n, baseFee: 0n }), /InvalidCosignerOutput/);
});
test('resolve: a base fee above startingBaseFee lowers outputs (never below minAmount) and raises the input (never above max)', () => {
  const o = order({ startingBaseFee: 10n ** 9n, output: { adjustmentPerGweiBaseFee: 10n ** 6n }, input: { maxAmount: 2n * E18, adjustmentPerGweiBaseFee: 10n ** 15n } });
  const r = X.resolve(o, { block: 50n, baseFee: 3n * 10n ** 9n }); // +2 gwei
  assert.strictEqual(r.outputs[0].amount, 2998n * 10n ** 6n); assert.strictEqual(r.input.amount, E18 + 2n * 10n ** 15n);
  assert.strictEqual(X.resolve(o, { block: 50n, baseFee: 10n ** 12n }).outputs[0].amount, 2900n * 10n ** 6n, 'clamped at minAmount');
});
test('resolve: an order past its deadline is not fillable', () => {
  assert.throws(() => X.resolve(order(), { block: 50n, baseFee: 0n, timestamp: 2001 }), /DeadlineReached/);
  assert.doesNotThrow(() => X.resolve(order(), { block: 50n, baseFee: 0n, timestamp: 2000 }));
});
test('exclusivity: strict until decayStartBlock, open after it, ours when we are the filler, override pays +bps rounded up', () => {
  const other = '0x' + '22'.repeat(20); const ex = (bps) => order({ cd: { exclusiveFiller: other, exclusivityOverrideBps: bps } });
  assert.strictEqual(X.resolve(ex(0n), { block: 100n, baseFee: 0n }).exclusivity.state, 'strict', 'at decayStartBlock still exclusive');
  assert.strictEqual(X.resolve(ex(0n), { block: 101n, baseFee: 0n }).exclusivity.state, 'ended');
  assert.strictEqual(X.resolve(ex(0n), { block: 100n, baseFee: 0n, filler: other }).exclusivity.state, 'ours');
  const r = X.resolve(order({ cd: { exclusiveFiller: other, exclusivityOverrideBps: 3n }, output: { startAmount: 1001n, minAmount: 1n, curve: curve([], []) } }), { block: 90n, baseFee: 0n });
  assert.strictEqual(r.exclusivity.state, 'override'); assert.strictEqual(r.outputs[0].amount, 1002n, '1001 × 1.0003 = 1001.3003 → 1002');
  assert.strictEqual(X.resolve(order(), { block: 50n, baseFee: 0n }).exclusivity.state, 'none');
});

// ---- the Trading API ----
function fakeTradingApi({ status = 200, pages = ORDERS.pages, body = null, seen = [] } = {}) {
  return (url, init) => {
    seen.push({ url, init });
    if (typeof status === 'function') { const s = status(seen.length); if (s !== 200) return Promise.resolve(reply(s, {})); }
    else if (status !== 200) return Promise.resolve(reply(status, {}));
    if (body) return Promise.resolve(reply(200, body));
    const cur = new URL(url).searchParams.get('cursor');
    const p = cur ? pages.find((x, i) => i && pages[i - 1].cursor === cur) : pages[0];
    return Promise.resolve(reply(200, JSON.parse(JSON.stringify(p))));
  };
}
test('the live part refuses without UNISWAP_API_KEY, says which chronos set fixes it, and calls nothing', async () => {
  const seen = [];
  await assert.rejects(X.fetchOpen({ key: '', fetchImpl: fakeTradingApi({ seen }) }), (e) => e instanceof X.Refusal && e.kind === 'key' && /chronos set UNISWAP_API_KEY/.test(e.fix));
  assert.strictEqual(seen.length, 0);
  const entry = require('../lib/catalog.cjs').SECRETS.find((x) => x.key === 'UNISWAP_API_KEY');
  assert.ok(entry && entry.secret === true, 'UNISWAP_API_KEY is in the settings catalog as a secret (chronos set takes it; its value is never shown)');
});
test('open orders: the key goes in x-api-key only, pages follow the cursor, other chains and malformed orders are dropped', async () => {
  const seen = [];
  const r = await X.fetchOpen({ key: KEY, fetchImpl: fakeTradingApi({ seen }), sleep: noSleep });
  assert.strictEqual(seen.length, 2, 'two pages');
  for (const s of seen) { assert.ok(!s.url.includes(KEY), 'key never in the url'); assert.strictEqual(s.init.headers['x-api-key'], KEY); assert.match(s.url, /^https:\/\/trade-api\.gateway\.uniswap\.org\/v1\/orders\?/); assert.match(s.url, /orderStatus=open/); assert.match(s.url, /orderType=Dutch_V3/); }
  assert.match(seen[1].url, /cursor=fixture-cursor-2/);
  assert.strictEqual(r.seen, 9); assert.strictEqual(r.otherChain, 1); assert.strictEqual(r.malformed.length, 1); assert.strictEqual(r.orders.length, 7);
});
test('open orders: a refused key, a repeated 429 and an undocumented answer each stop with their fix, never printing the key', async () => {
  await assert.rejects(X.fetchOpen({ key: KEY, fetchImpl: fakeTradingApi({ status: 401 }), sleep: noSleep }), (e) => e.kind === 'key' && /chronos set UNISWAP_API_KEY/.test(e.fix) && !e.message.includes(KEY));
  await assert.rejects(X.fetchOpen({ key: KEY, fetchImpl: fakeTradingApi({ status: 429 }), sleep: noSleep }), (e) => e.kind === 'rate');
  const once = await X.fetchOpen({ key: KEY, fetchImpl: fakeTradingApi({ status: (n) => (n === 1 ? 429 : 200) }), sleep: noSleep, pages: 1 });
  assert.strictEqual(once.requests, 2, 'one 429 is tried once more');
  await assert.rejects(X.fetchOpen({ key: KEY, fetchImpl: fakeTradingApi({ body: { data: [] } }), sleep: noSleep }), (e) => e.kind === 'schema');
  await assert.rejects(X.fetchOpen({ key: KEY, fetchImpl: () => Promise.reject(new Error('boom ' + KEY)), sleep: noSleep }), (e) => e.kind === 'network' && !e.message.includes(KEY));
});
test('an order is trusted only on the documented reactor and only when the API agrees with the signed order', () => {
  const all = ORDERS.pages.flatMap((p) => p.orders).filter((o) => o.encodedOrder);
  const wrong = all.find((o) => o.orderId.startsWith('0xb2'));
  assert.match(X.checkOrder(wrong).skip, /not the documented/);
  const lying = { ...all[0], input: { token: X.USDC } };
  assert.match(X.checkOrder(lying).skip, /differs from the signed order/);
  assert.ok(X.checkOrder(all[0]).order);
});

// ---- pricing on our pools ----
// Test values only (not prices Chronos uses): the fake chain answers in place of the Aave oracle and the quoters.
function fakeFillChain({ quotes = {}, gasUsd = 0.05, feeController = false, priced = [X.WETH, X.USDC] } = {}) {
  const p = new Map(priced.map((t) => [t.toLowerCase(), t === X.WETH ? { price8: 3000n * 10n ** 8n, decimals: 18 } : { price8: 10n ** 8n, decimals: 6 }]));
  const calls = [];
  return { calls, ctx: ({ gasUnits }) => Promise.resolve({ block: 1001, headBlock: 1000, baseFee: 10n ** 7n, timestamp: 1797290000, filler: null, price: (t) => p.get(String(t).toLowerCase()) || null,
    bestOut: (a, b, amt) => { calls.push([a, b, amt]); const q = quotes[`${a}>${b}`]; return Promise.resolve(q === undefined ? null : { amountOut: q, route: ['uniswap_v3:500:0xtest'] }); },
    gasUsd, gasPriceGwei: 0.01, gasUnits, premiumBps: 5, feeController, venues: ['uniswap_v3'] }) };
}
const get = (m) => (k) => m[k];
const W = X.WETH.toLowerCase(), U = X.USDC.toLowerCase();
test('pricing: expected net per order after gas and the flash fee; exclusive apart; unpriced, expired and foreign orders left out', async () => {
  const fc = fakeFillChain({ quotes: { [`${W}>${U}`]: 3010n * 10n ** 6n, [`${U}>${W}`]: E18 - 10n ** 15n } });
  const r = await X.run({ get: get({ UNISWAP_API_KEY: KEY, GAS_UNITS_ASSUMED: '900000' }), fetchImpl: fakeTradingApi(), chain: fc.ctx, sleep: noSleep });
  const by = Object.fromEntries(r.live.rows.map((x) => [x.orderId.slice(0, 4), x]));
  const a1 = by['0xa1'];
  assert.strictEqual(a1.status, 'priced'); assert.strictEqual(a1.required, String(2957500000n), '2950 decayed + 7.5 fee output');
  assert.ok(Math.abs(a1.surplusUsd - 52.5) < 1e-6); assert.ok(Math.abs(a1.flashFeeUsd - 1.5) < 1e-6, '5 bps of $3,000');
  assert.ok(Math.abs(a1.netExpectedUsd - (52.5 - 0.05 - 1.5)) < 1e-6); assert.strictEqual(a1.positive, true);
  assert.strictEqual(by['0xa2'].status, 'exclusive'); assert.strictEqual(by['0xa2'].overrideBps, 0); assert.strictEqual(by['0xa2'].blocksLeft, 10);
  assert.strictEqual(by['0xa3'].status, 'exclusive'); assert.strictEqual(by['0xa3'].overrideBps, 25);
  assert.strictEqual(by['0xb1'].status, 'unpriced', 'a token without a checked price is never estimated'); assert.match(by['0xb1'].why, /input token/);
  assert.strictEqual(by['0xb2'].status, 'unsupported'); assert.strictEqual(by['0xb3'].status, 'expired');
  const b4 = by['0xb4']; assert.strictEqual(b4.status, 'priced'); assert.strictEqual(b4.native, true); assert.strictEqual(b4.positive, false, 'quote below what is owed');
  assert.ok(b4.surplusUsd < 0);
  assert.ok(!fc.calls.some(([a]) => a === '0x1111111111111111111111111111111111111111'), 'an unpriced order is never quoted');
  const s = r.live.summary;
  assert.deepStrictEqual([s.priced, s.positive, s.exclusive, s.unpriced, s.expired, s.sharePct], [2, 1, 2, 1, 1, 50]);
  assert.strictEqual(r.verdict.go, false); assert.match(r.verdict.line, /NO VERDICT YET: 2 fillable/);
});
test('pricing: a set protocol fee controller is charged its documented maximum (5 bps); no route is reported as such', async () => {
  const fc = fakeFillChain({ feeController: true, quotes: { [`${W}>${U}`]: 3010n * 10n ** 6n } });
  const r = await X.run({ get: get({ UNISWAP_API_KEY: KEY, GAS_UNITS_ASSUMED: '900000' }), fetchImpl: fakeTradingApi(), chain: fc.ctx, sleep: noSleep });
  const a1 = r.live.rows.find((x) => x.orderId.startsWith('0xa1'));
  assert.ok(Math.abs(a1.protocolFeeUsd - 1.5) < 1e-6, 'max(3000, 2957.5) × 5 bps'); assert.ok(Math.abs(a1.netExpectedUsd - (52.5 - 0.05 - 1.5 - 1.5)) < 1e-6);
  assert.strictEqual(r.live.rows.find((x) => x.orderId.startsWith('0xb4')).status, 'no route');
});
test('pricing: no gas price means unpriced, and no GAS_UNITS_ASSUMED refuses the live part with its fix', async () => {
  const r = await X.run({ get: get({ UNISWAP_API_KEY: KEY, GAS_UNITS_ASSUMED: '900000' }), fetchImpl: fakeTradingApi(), chain: fakeFillChain({ gasUsd: null, quotes: { [`${W}>${U}`]: 3010n * 10n ** 6n } }).ctx, sleep: noSleep });
  assert.strictEqual(r.live.summary.priced, 0); assert.ok(r.live.rows.filter((x) => x.status === 'unpriced').length >= 2);
  const n = await X.run({ get: get({ UNISWAP_API_KEY: KEY }), fetchImpl: fakeTradingApi(), chain: fakeFillChain().ctx, sleep: noSleep });
  assert.strictEqual(n.liveRefused.kind, 'setting'); assert.match(n.liveRefused.fix, /chronos set GAS_UNITS_ASSUMED/);
});

// ---- history: the reactor's Fill logs through Etherscan ----
function fakeReactorEtherscan({ logs = FILLS.logs, seen = [] } = {}) {
  return (url) => {
    const q = new URL(url).searchParams; seen.push(q);
    const j = (o) => Promise.resolve(reply(200, o));
    if (q.get('module') === 'proxy' && q.get('action') === 'eth_blockNumber') return j({ jsonrpc: '2.0', id: 1, result: '0x' + (533372300).toString(16) });
    if (q.get('module') === 'logs') {
      const f = Number(q.get('fromBlock')), t = Number(q.get('toBlock'));
      const r = logs.filter((l) => l.address === q.get('address').toLowerCase() && l.topics[0] === q.get('topic0') && Number(BigInt(l.blockNumber)) >= f && Number(BigInt(l.blockNumber)) <= t);
      return j(r.length ? { status: '1', message: 'OK', result: r } : { status: '0', message: 'No records found', result: [] });
    }
    return j({ status: '0', message: 'NOTOK', result: 'unexpected call' });
  };
}
test('history: fills, distinct fillers and the top fillers\' share from the reactor\'s Fill logs (10 real logs), every call on the shared day cap', async () => {
  const seen = []; const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ux-')), 'daycap.json');
  const h = await X.history({ key: EKEY, days: 1, fetchImpl: fakeReactorEtherscan({ seen }), gapMs: 0, cap: capOf(file) });
  assert.deepStrictEqual([h.fills, h.fillers, h.top[0].filler, h.top[0].count, h.top[0].sharePct, h.top3SharePct, h.hhi], [10, 3, '0x225a38bc71102999dd13478bfabd7c4d53f2dc17', 4, 40, 100, 3400]);
  assert.ok(seen.every((q) => q.get('chainid') === '42161'));
  assert.strictEqual(seen.find((q) => q.get('module') === 'logs').get('address').toLowerCase(), X.REACTOR.toLowerCase());
  const ledger = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.strictEqual(ledger.hosts['api.etherscan.io'].used, h.calls, 'every Etherscan call counted on the day cap handed in');
  assert.strictEqual(h.calls, seen.length);
  const none = []; const full = capOf(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ux-')), 'daycap.json'), '0');
  await assert.rejects(X.history({ key: EKEY, days: 1, fetchImpl: fakeReactorEtherscan({ seen: none }), gapMs: 0, cap: full }),
    (e) => e instanceof X.Refusal && e.kind === 'budget' && /CHRONOS_ETHERSCAN_DAY_CAP/.test(e.fix));
  assert.strictEqual(none.length, 0, 'at the day cap nothing is sent');
});
test('history: a log from another contract or event is not a fill, and a duplicate is counted once', () => {
  const l = FILLS.logs[0];
  const f = X.fillsOf([l, l, { ...l, logIndex: '0x62', address: '0x' + '99'.repeat(20) }, { ...l, logIndex: '0x63', topics: [ethers.id('Other()'), ...l.topics.slice(1)] }]);
  assert.strictEqual(f.length, 1);
});
test('history works with ETHERSCAN_API_KEY alone; with no key at all both parts refuse with their chronos set', async () => {
  const r = await X.run({ get: get({ ETHERSCAN_API_KEY: EKEY }), fetchImpl: fakeReactorEtherscan(), sleep: noSleep, gapMs: 0 });
  assert.strictEqual(r.live, null); assert.match(r.liveRefused.fix, /chronos set UNISWAP_API_KEY/); assert.strictEqual(r.history.fills, 10);
  const lines = []; const code = await require('../tui/uniswapx.cjs').main({ args: [], get: get({}), out: (s) => lines.push(s), fetchImpl: () => Promise.reject(new Error('no call expected')) });
  assert.strictEqual(code, 2); const txt = lines.join('\n');
  assert.match(txt, /chronos set UNISWAP_API_KEY/); assert.match(txt, /chronos set ETHERSCAN_API_KEY/);
});
test('history: an Etherscan refusal stops with Etherscan\'s fix, pointed at chronos uniswapx', async () => {
  const f = () => Promise.resolve(reply(200, { status: '0', message: 'NOTOK', result: 'Invalid API Key' }));
  await assert.rejects(X.history({ key: EKEY, days: 1, fetchImpl: f, gapMs: 0 }), (e) => e.kind === 'key' && /chronos set ETHERSCAN_API_KEY/.test(e.fix) && /chronos uniswapx/.test(e.fix));
  const t = () => Promise.resolve(reply(200, { status: '0', message: 'NOTOK', result: 'Too many invalid api key attempts, please try again later' }));
  await assert.rejects(X.history({ key: EKEY, days: 1, fetchImpl: t, gapMs: 0 }), (e) => e.kind === 'throttle' && /wait a minute/.test(e.fix), 'a 30 s throttle is not a bad key');
});

// ---- verdict ----
test('verdict: GO at ≥10% with a positive expected net and a median of ≥ $0.10; NO-GO below either; no verdict on too few orders', () => {
  const sum = (priced, positive, med) => ({ priced, positive, sharePct: Math.round((positive / priced) * 1000) / 10, medianWinNetExpectedUsd: med, unpriced: 0, exclusive: 0 });
  assert.strictEqual(X.verdict(sum(10, 1, 0.10)).go, true);
  assert.strictEqual(X.verdict(sum(20, 1, 5)).go, false, '5% positive');
  assert.strictEqual(X.verdict(sum(10, 5, 0.09)).go, false, 'median below $0.10');
  assert.match(X.verdict(sum(9, 9, 5)).line, /^NO VERDICT YET/);
  assert.match(X.verdict(null, { fills: 3, fillers: 2, days: 1, top3SharePct: 100 }).line, /history only.*3 fills by 2 fillers/);
});
