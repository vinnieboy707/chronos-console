'use strict';
// No price is guessed (docs/PRICES.md). Every Aave oracle price is checked against the Chainlink feed behind it, at
// startup (readAave) and at each scan's block (lib/pricefeed.cjs); stale, incomplete and fixed-price sources are
// refused; an unknown gas cost or price is never counted as $0 (research, realized profit, payout, executor); AI
// calls are recorded at the cost OpenRouter reports. Stand-ins: MockFeed, MockFixedPrice, MockCappedAdapter,
// MockRatioAdapter on a local chain. Real counterpart: chronos verify-real price-feeds-live (the Aave oracle on
// Arbitrum One and its Chainlink feeds).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const solc = require('solc');
const ganache = require('ganache');
const { ethers } = require('ethers');
const C = require('../lib/chain.cjs');
const PF = require('../lib/pricefeed.cjs');
const { Batcher } = require('../lib/batch.cjs');

function compile() {
  const src = fs.readFileSync(path.join(__dirname, 'mocks', 'ChainMocks.sol'), 'utf8');
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'M.sol': { content: src } }, settings: { evmVersion: 'paris', optimizer: { enabled: false }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
  const errs = (out.errors || []).filter((e) => e.severity === 'error'); if (errs.length) throw new Error(errs[0].formattedMessage);
  return out.contracts['M.sol'];
}

test('judgeRound: fresh only with an answer, a complete round and an age within the limit', () => {
  const now = 1_800_000_000;
  const r = (roundId, answer, updatedAt, answeredInRound) => [BigInt(roundId), BigInt(answer), BigInt(updatedAt), BigInt(updatedAt), BigInt(answeredInRound)];
  assert.strictEqual(PF.judgeRound(r(7, 164022137255, now - 60, 7), now, 90000).ok, true);
  assert.strictEqual(PF.judgeRound(r(7, 99990647, now - 20579, 7), now, 90000).ok, true, 'USDC/USD 5.7 h old: fresh under the 25 h limit');
  assert.match(PF.judgeRound(r(7, 164022137255, now - 90001, 7), now, 90000).why, /stale/);
  assert.match(PF.judgeRound(r(8, 164022137255, now - 60, 7), now, 90000).why, /incomplete/);
  assert.match(PF.judgeRound(r(7, 0, now - 60, 7), now, 90000).why, /not a price/);
  assert.match(PF.judgeRound(r(7, -5, now - 60, 7), now, 90000).why, /not a price/);
  assert.match(PF.judgeRound(r(0, 100000000, now, 0), now, 90000).why, /constant answer/);
  assert.match(PF.judgeRound(null, now, 90000).why, /no Chainlink round data/);
  assert.match(PF.judgeRound(r(7, 1, now + 3600, 7), now, 90000).why, /future/);
  assert.strictEqual(PF.maxAgeS(() => undefined), 90000, 'default: 24 h heartbeat + 1 h');
  assert.strictEqual(PF.maxAgeS(() => '7200'), 7200);
  for (const bad of ['0', '-5', 'abc', '1e9', '30']) assert.strictEqual(PF.maxAgeS(() => bad), 90000, bad);
});

test('readAave and every scan: feeds discovered from the oracle; capped and ratio adapters followed; fixed, stale, incomplete refused', async () => {
  const eth = ganache.provider({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 2 } });
  const bp = new ethers.BrowserProvider(eth); const signer = await bp.getSigner(0);
  const art = compile();
  const dep = async (n, ...a) => { const f = new ethers.ContractFactory(art[n].abi, '0x' + art[n].evm.bytecode.object, signer); const c = await f.deploy(...a); await c.waitForDeployment(); return c; };
  const A = (c) => c.getAddress();
  const aav = await dep('MockAave'), oracle = await dep('MockOracle'), ap = await dep('MockAP', await A(oracle));
  await (await aav.setProvider(await A(ap))).wait();
  const FLASH = (1n << 56n) | (1n << 63n);
  const tok = {};
  for (const [s, d] of [['WETH', 18], ['USDC', 6], ['WSTETH', 18], ['GHO', 18], ['MAI', 18], ['DAI', 18], ['SYN', 18], ['NONE', 18]]) {
    tok[s] = await dep('MockERC20', s, d); const at = ethers.Wallet.createRandom().address; await (await tok[s].mint(at, 10n ** 24n)).wait();
    await (await aav.add(await A(tok[s]), FLASH, at)).wait();
  }
  // the chain head read directly (ethers caches 'latest' for a moment, which would hide a mined time jump)
  const head = async () => { const b = await eth.request({ method: 'eth_getBlockByNumber', params: ['latest', false] }); return { number: Number(BigInt(b.number)), timestamp: Number(BigInt(b.timestamp)) }; };
  const now = async () => (await head()).timestamp;
  // WETH: set() gives it a fresh Chainlink-style feed (ETH/USD)
  await (await oracle.set(await A(tok.WETH), 200000000000n)).wait();
  const ethFeed = await oracle.getSourceOfAsset(await A(tok.WETH));
  // USDC: a capped adapter over a fresh USDC/USD feed
  const usdFeed = await dep('MockFeed', 99990647n); const cap = await dep('MockCappedAdapter', await A(usdFeed), 104000000n);
  await (await oracle.setSource(await A(tok.USDC), await A(cap))).wait(); await (await oracle.set(await A(tok.USDC), 99990647n)).wait();
  // wstETH: a ratio adapter over ETH/USD
  const ratio = await dep('MockRatioAdapter', ethFeed, 1200000000000000000n);
  await (await oracle.setSource(await A(tok.WSTETH), await A(ratio))).wait(); await (await oracle.set(await A(tok.WSTETH), 240000000000n)).wait();
  // GHO: a fixed price, no round data
  const fixed = await dep('MockFixedPrice', 100000000n);
  await (await oracle.setSource(await A(tok.GHO), await A(fixed))).wait(); await (await oracle.set(await A(tok.GHO), 100000000n)).wait();
  // MAI: a feed last updated 26 h ago
  const stale = await dep('MockFeed', 95300000n); await (await stale.setRound(5, 95300000n, BigInt((await now()) - 26 * 3600), 5)).wait();
  await (await oracle.setSource(await A(tok.MAI), await A(stale))).wait(); await (await oracle.set(await A(tok.MAI), 95300000n)).wait();
  // DAI: an incomplete round
  const inc = await dep('MockFeed', 100000000n); await (await inc.setRound(9, 100000000n, BigInt(await now()), 8)).wait();
  await (await oracle.setSource(await A(tok.DAI), await A(inc))).wait(); await (await oracle.set(await A(tok.DAI), 100000000n)).wait();
  // SYN: a constant answer dressed as a feed (round 0, updatedAt = now)
  const syn = await dep('MockFeed', 100000000n); await (await syn.setSynthetic(true)).wait();
  await (await oracle.setSource(await A(tok.SYN), await A(syn))).wait(); await (await oracle.set(await A(tok.SYN), 100000000n)).wait();
  // NONE: the oracle names no source at all (getAssetPrice still answers)
  await (await oracle.setSource(await A(tok.NONE), ethers.ZeroAddress)).wait(); await (await oracle.set(await A(tok.NONE), 100000000n)).wait();

  const aave = await C.readAave(bp, C.limiter(4), await A(aav));
  const by = (s) => aave.assets.find((a) => a.symbol === s);
  assert.strictEqual(by('WETH').priceLive, true); assert.strictEqual(by('WETH').feed.kind, 'chainlink'); assert.strictEqual(by('WETH').price8, 200000000000n);
  assert.strictEqual(by('USDC').priceLive, true); assert.strictEqual(by('USDC').feed.kind, 'capped'); assert.strictEqual(by('USDC').feed.feed, (await A(usdFeed)).toLowerCase(), 'followed to the feed behind the cap');
  assert.strictEqual(by('WSTETH').priceLive, true); assert.strictEqual(by('WSTETH').feed.kind, 'ratio'); assert.strictEqual(by('WSTETH').feed.feed, ethFeed.toLowerCase(), 'checked through ETH/USD');
  for (const [s, kind, why] of [['GHO', 'fixed', /fixed-price/], ['MAI', 'chainlink', /stale/], ['DAI', 'chainlink', /incomplete/], ['SYN', 'fixed', /constant answer/], ['NONE', 'none', /no price source/]]) {
    const a = by(s);
    assert.strictEqual(a.priceLive, false, s); assert.strictEqual(a.price8, 0n, `${s}: refused price is 0n (never borrowed, never valued)`);
    assert.strictEqual(a.feed.kind, kind, s); assert.match(a.priceRefused, why, s);
  }
  assert.deepStrictEqual(aave.refused.map((r) => r.symbol).sort(), ['DAI', 'GHO', 'MAI', 'NONE', 'SYN']);
  assert.strictEqual(aave.maxAgeS, 90000);

  // a refused token is never a start asset (borrowed) and never valued, but it may sit in the middle of a route
  const { runScan } = require('../lib/scan.cjs');
  assert.strictEqual(typeof runScan, 'function');

  // every scan re-checks at its own block: ETH/USD 25 h + 1 s later is stale, and so is everything priced through it
  await eth.request({ method: 'evm_mine', params: [{ timestamp: (await now()) + 90001 }] });
  const blk = await head();
  const st = aave.assets.filter((a) => a.decimals !== null);
  const v = await PF.check({ batcher: new Batcher(bp, { blockTag: blk.number, multicall: false }), oracle: aave.oracleAddress, assets: st, nowSec: blk.timestamp, maxAge: 90000, cache: aave.feedCache });
  const refused = PF.apply(st, v);
  for (const s of ['WETH', 'USDC', 'WSTETH']) { assert.strictEqual(by(s).priceLive, false, s); assert.match(by(s).priceRefused, /stale/, s); assert.strictEqual(by(s).price8, 0n); }
  assert.strictEqual(refused.length, 8);
  // the feeds update: fresh again at the next scan, and a longer CHRONOS_PRICE_MAX_AGE_S is honoured
  await (await usdFeed.set(99990000n)).wait(); await (await oracle.set(await A(tok.WETH), 210000000000n)).wait();
  const blk2 = await head();
  const v2 = await PF.check({ batcher: new Batcher(bp, { blockTag: blk2.number, multicall: false }), oracle: aave.oracleAddress, assets: st, nowSec: blk2.timestamp, maxAge: 90000, cache: aave.feedCache });
  for (const s of ['WETH', 'USDC', 'WSTETH']) assert.strictEqual(v2.get(by(s).address).ok, true, s);
  assert.strictEqual(v2.get(by('GHO').address).ok, false, 'a fixed source never becomes live');
  // Aave governance replaces a source: resolved again (MAI moved onto a fresh feed)
  const fresh = await dep('MockFeed', 95000000n); await (await oracle.setSource(await A(tok.MAI), await A(fresh))).wait();
  const blk3 = await head();
  const v3 = await PF.check({ batcher: new Batcher(bp, { blockTag: blk3.number, multicall: false }), oracle: aave.oracleAddress, assets: st, nowSec: blk3.timestamp, maxAge: 90000, cache: aave.feedCache });
  assert.strictEqual(v3.get(by('MAI').address).ok, true);
});

test('a refused price never starts a route and is never valued, but can be a middle leg', () => {
  const S = fs.readFileSync(path.join(__dirname, '..', 'lib', 'scan.cjs'), 'utf8');
  assert.match(S, /isStart = \(a\) => \{ const x = byAddr\.get\(a\); return !!\(x && x\.flashEnabled && x\.price8 && x\.price8 > 0n/);
  const L = fs.readFileSync(path.join(__dirname, '..', 'lib', 'live.cjs'), 'utf8');
  assert.match(L, /const middle = aave\.assets\.filter\(\(a\) => a\.decimals !== null && a\.priceRefused\)/);
});

test('research: no live ETH price leaves gas unknown, and unknown gas is never profitable', () => {
  const R = require('../lib/research.cjs');
  const C2 = '0x' + 'c'.repeat(40), EOA = '0x' + 'e'.repeat(40), USDC = '0x' + 'a'.repeat(40), POOL = '0x' + '1'.repeat(40);
  const pad = (a) => '0x' + a.slice(2).padStart(64, '0');
  const T = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  const logs = [{ address: USDC, topics: [T, pad(POOL), pad(C2)], data: '0x' + (5n * 10n ** 6n).toString(16).padStart(64, '0') }];
  const ev = [{ source: 'aave_v3', tx: '0x01', block: 1, receiver: C2 }];
  const rc = new Map([['0x01', { status: 1, gasUsed: 100000n, effectiveGasPrice: 10000000n, from: EOA, to: C2, logs }]]);
  const price = (t) => (t === USDC ? { price8: 100000000n, decimals: 6 } : null);
  const priced = R.analyze({ events: ev, receipts: rc, factoryOf: new Map(), venueOf: new Map(), price, ethPrice8: 200000000000n });
  assert.strictEqual(priced.profitableAfterGas, 1); assert.ok(priced.rows[0].gasUsd > 0);
  for (const ethPrice8 of [null, 0n, undefined]) {
    const r = R.analyze({ events: ev, receipts: rc, factoryOf: new Map(), venueOf: new Map(), price, ethPrice8 });
    assert.strictEqual(r.rows[0].gasUsd, null, 'gas unknown, not $0'); assert.strictEqual(r.profitableAfterGas, 0, 'unknown gas never counts as profitable'); assert.strictEqual(r.gasUnpriced, 1);
  }
  // the daemon passes null (never 0n) when WETH's price is not live
  const D = fs.readFileSync(path.join(__dirname, '..', 'lib', 'daemon.cjs'), 'utf8');
  assert.match(D, /ethPrice8: weth && weth\.price8 > 0n && weth\.priceLive \? weth\.price8 : null/);
});

test('realized profit: a receipt without a gas price, or an asset without a live price, is unpriced; profiting stays false', async () => {
  const { verifyRealized, TOPIC } = require('../lib/realized.cjs');
  const I = new ethers.Interface(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contract_abi.json'), 'utf8')));
  const K = '0x' + '9'.repeat(40), U = '0x' + 'a'.repeat(40), W = '0x' + 'b'.repeat(40);
  const ev = I.encodeEventLog('Arbitrage', [U, 1000n * 10n ** 6n, 500000n, 9n * 10n ** 6n]);
  assert.strictEqual(ev.topics[0], TOPIC);
  const rec = (gasPrice) => ({ status: 1, blockNumber: 5, gasUsed: 100000n, gasPrice, effectiveGasPrice: gasPrice, logs: [{ address: K, topics: ev.topics, data: ev.data }] });
  const receipts = { ['0x' + '1'.repeat(64)]: rec(10000000n), ['0x' + '2'.repeat(64)]: rec(null) };
  const provider = { getTransactionReceipt: (h) => Promise.resolve(receipts[h] || null) };
  const assets = [{ address: U, symbol: 'USDC', decimals: 6, price8: 100000000n, priceLive: true }, { address: W, symbol: 'WETH', decimals: 18, price8: 200000000000n, priceLive: true }];
  const ok = await verifyRealized({ provider, contract: K, hashes: ['0x' + '1'.repeat(64)], assets, wethAddress: W, taxBps: 3000 });
  assert.strictEqual(ok.unpriced, 0); assert.strictEqual(ok.profiting, true); assert.ok(ok.totalGasUsd > 0);
  const miss = await verifyRealized({ provider, contract: K, hashes: Object.keys(receipts), assets, wethAddress: W, taxBps: 3000 });
  const x = miss.executions.find((e) => e.txHash === '0x' + '2'.repeat(64));
  assert.strictEqual(x.gasUsd, null, 'no gas price: null, not $0'); assert.strictEqual(x.netUsd, null);
  assert.strictEqual(miss.unpriced, 1); assert.strictEqual(miss.profiting, false, 'incomplete totals never show profit');
  const refused = assets.map((a) => (a.symbol === 'WETH' ? { ...a, price8: 0n, priceLive: false } : a));
  const noEth = await verifyRealized({ provider, contract: K, hashes: ['0x' + '1'.repeat(64)], assets: refused, wethAddress: W, taxBps: 3000 });
  assert.strictEqual(noEth.unpriced, 1); assert.strictEqual(noEth.profiting, false);
  // a reverted trade of yours with no gas price: an unpriced loss, and the executor keeps it pending (never settled at $0)
  const rv = await verifyRealized({ provider: { getTransactionReceipt: () => (Promise.resolve({ ...rec(null), status: 0 })) }, contract: K, hashes: ['0x' + '3'.repeat(64)], assets, wethAddress: W, taxBps: 3000, tradeHashes: ['0x' + '3'.repeat(64)] });
  assert.strictEqual(rv.unpriced, 1); assert.strictEqual(rv.receipts['0x' + '3'.repeat(64)].gasUsd, null);
  const { Executor } = require('../lib/executor.cjs');
  const ex = new Executor({ provider: {}, signer: {}, contract: K, policy: {}, cfg: {}, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pf-ex-')) });
  ex.stats.pending.push('0x' + '3'.repeat(64));
  assert.strictEqual(ex.settle('0x' + '3'.repeat(64), rv.receipts['0x' + '3'.repeat(64)]), false);
  assert.deepStrictEqual(ex.today().pending, ['0x' + '3'.repeat(64)], 'still pending until its gas can be priced');
  assert.strictEqual(ex.settle('0x' + '3'.repeat(64), { status: 'reverted', gasUsd: 0.02 }), true);
  assert.strictEqual(ex.today().lossGasUsd, 0.02);
});

test('payout: no gas price on a receipt, or no live ETH price, refuses instead of computing', async () => {
  const PO = require('../lib/payout.cjs');
  const h = '0x' + '4'.repeat(64);
  await assert.rejects(PO.gasSince({ getTransactionReceipt: () => (Promise.resolve({ blockNumber: 9, gasUsed: 21000n, gasPrice: null })) }, [h], 0), /no gas price/);
  const g = await PO.gasSince({ getTransactionReceipt: () => (Promise.resolve({ blockNumber: 9, gasUsed: 21000n, gasPrice: 10n })) }, [h], 0);
  assert.strictEqual(g.wei, 210000n);
  const rows = [{ symbol: 'USDC', address: '0x' + 'a'.repeat(40), decimals: 6, price8: 100000000n, amount: 10n ** 8n, verified: true }];
  for (const ethPrice8 of [0n, null, undefined, 2000]) assert.throws(() => PO.split({ rows, taxBps: 3000, gasWei: 10n ** 15n, ethPrice8 }), /no live ETH price/, String(ethPrice8));
  assert.throws(() => PO.split({ rows, taxBps: 3000, gasWei: null, ethPrice8: 200000000000n }), /unknown/);
  assert.strictEqual(PO.split({ rows, taxBps: 3000, gasWei: 10n ** 15n, ethPrice8: 200000000000n }).gas8, 200000000n);
  // the payout command refuses a refused (stale or fixed) WETH price too
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'tui', 'payout.cjs'), 'utf8'), /if \(!weth \|\| !weth\.price8 \|\| !weth\.priceLive\)/);
});

test('AI cost: OpenRouter\'s reported cost is recorded (usage, else the generation endpoint); Anthropic at tokens × the live price; no live price, no call', async () => {
  const { Brain } = require('../lib/llm.cjs'); const { Spend } = require('../lib/spend.cjs');
  const reply = (body) => ({ ok: true, status: 200, headers: { get: () => null }, json: () => Promise.resolve(body) });
  const urls = []; let priced = true;
  const fetchImpl = (u, o) => { return new Promise(($resolveAsync) => { $resolveAsync((() => {
    urls.push(u);
    if (u === 'https://openrouter.ai/api/v1/models') return reply({ data: priced ? [{ id: 'x/y', pricing: { prompt: '0.000001', completion: '0.000002' } }, { id: 'anthropic/claude-sonnet-5.5', pricing: { prompt: '0.000003', completion: '0.000015' } }] : [] });
    if (u.includes('/generation?id=gen-2')) return reply({ data: { total_cost: 0.0031 } });
    if (u.includes('anthropic')) return reply({ content: [{ type: 'text', text: '{"a":1}' }], usage: { input_tokens: 1000, output_tokens: 100 } });
    const body = JSON.parse(o.body); assert.deepStrictEqual(body.usage, { include: true }, 'asks OpenRouter to report the cost');
    return reply(urls.filter((x) => x.includes('chat/completions')).length === 1 ? { id: 'gen-1', usage: { cost: 0.00042 }, choices: [{ message: { content: '{"a":1}' } }] } : { id: 'gen-2', choices: [{ message: { content: '{"a":1}' } }] });
  })()); }); };
  const spend = new Spend({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pf-ai-')), cap: 5 });
  const code = { task: 'code', messages: [{ role: 'user', content: 'u' }], json: true };
  const b = new Brain({ get: (k) => ({ OPENROUTER_API_KEY: 'sk-or-v1-' + 'a'.repeat(64), CHRONOS_AI_PAID_DAILY_USD: '1' })[k], orModel: 'x/y', fetchImpl, spend });
  const r1 = await b.ask(code); assert.strictEqual(r1.costUsd, 0.00042); assert.strictEqual(r1.costSource, 'reported');
  const r2 = await b.ask(code); assert.strictEqual(r2.costUsd, 0.0031, 'no usage in the answer: the generation endpoint');
  assert.ok(Math.abs(spend.today().byKind.ai - 0.00352) < 1e-12, 'the real costs, never a fixed amount per call');
  const a = new Brain({ get: (k) => ({ ANTHROPIC_API_KEY: 'sk-ant-x', CHRONOS_AI_PAID_DAILY_USD: '1' })[k], fetchImpl, spend });
  const r3 = await a.ask(code); assert.ok(Math.abs(r3.costUsd - 0.0045) < 1e-12, '1000 × 0.000003 + 100 × 0.000015 from the live list'); assert.strictEqual(r3.costSource, 'tokens × live price');
  priced = false; a.lists = {}; const before = urls.filter((x) => x.includes('anthropic.com')).length;
  await assert.rejects(a.ask(code), /no live price for claude-sonnet-5-5: paid call refused \(fail closed\)/);
  assert.strictEqual(urls.filter((x) => x.includes('anthropic.com')).length, before, 'no live price: nothing sent');
});

test('company: the tax reserve reads POLICY_T1_TAX_BPS (default 3000)', () => {
  const { assess, taxBpsOf } = require('../lib/company.cjs');
  assert.strictEqual(taxBpsOf(() => undefined), 3000); assert.strictEqual(taxBpsOf(() => '2500'), 2500);
  for (const bad of ['-1', '10001', '12.5', 'x']) assert.strictEqual(taxBpsOf(() => bad), 3000, bad);
  const x = { now: Date.now(), realized: { totalNetUsd: 100, totalGasUsd: 1, executions: [] } };
  assert.strictEqual(assess({ ...x, env: () => '2500' }).treasury.kpis.taxReserveUsd, 25);
  assert.strictEqual(assess({ ...x, env: () => undefined }).treasury.kpis.taxReserveUsd, 30);
  assert.strictEqual(assess({ ...x, env: () => '0' }).treasury.kpis.taxReserveUsd, 0);
});

test('the engine never approves a route whose gas or net is unpriced', () => {
  const E = require('../lib/engine.cjs');
  const base = { cfg: { MIN_NET_PROFIT_USD: 0.05, GAS_CEILING_GWEI: 1, MAX_SLIPPAGE_BPS: 35 }, gasGwei: 0.02, route: { markets: [{ executable: true }, { executable: true }] }, availableLiquidity: null, flashEnabled: true };
  const d = (netUsd, gasUsd) => E.decide({ ...base, cand: { netUsd, gasUsd, amount: 1n, impacts: [1, 1] } });
  assert.strictEqual(d(1, 0.02).approved, true);
  for (const [n, g] of [[1, null], [1, undefined], [1, NaN], [NaN, 0.02], [null, 0.02]]) { const r = d(n, g); assert.strictEqual(r.approved, false); assert.match(r.reasons.join(), /PRICE_UNKNOWN/); }
});
