// PURPOSE: Capability.test module or file in chronos-console.
'use strict';
// Three checks that keep claims honest: the contract audit must read the shipping Solidity and admit what the console
// cannot do; the dYdX client must parse the public indexer with no credential and fail loudly; and --chain must be
// refused on every path that could send money.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const CAP = require('../lib/capability.cjs');
const DYDX = require('../lib/dydx.cjs');
const N = require('../lib/networks.cjs');

test('the audit reads the real contract and reports its scope', () => {
  const a = CAP.audit();
  assert.strictEqual(a.ok, true);
  assert.deepStrictEqual(a.contract.sources, ['AaveV3', 'BalancerV2', 'MorphoBlue', 'UniswapV4'], 'the four flash-loan sources in enum Source');
  assert.deepStrictEqual(a.contract.dexKinds, ['UniV3Router', 'UniV2Router', 'V3Pool', 'V2Pair', 'CurvePool', 'V4Pool', 'UniV3RouterLegacy', 'CurveCryptoPool']);
  assert.strictEqual(a.contract.maxLegs, 5, 'MAX_LEGS comes from the source, not from a comment');
  assert.strictEqual(a.console.venues, 12, 'twelve venues in venues.json');
  assert.ok(a.console.notExecutable.length > 0, 'quote-only venues are named, not hidden');
  assert.strictEqual(a.console.encoder, 'encode.cjs', 'the leg encoder is found by the audit, not assumed');
  assert.strictEqual(a.gaps.find((g) => g.id === 'no-encoder'), undefined, 'now that lib/encode.cjs builds execute(...), the gap must be gone');
  assert.ok(a.console.sources.every((s) => s.usedByConsole), 'every Source is reached by a console lender id');
});

test('the encoder gap still appears when the encoder is not there (the detector is not vacuously false)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'caps-'));
  fs.mkdirSync(path.join(tmp, 'contracts', 'v3'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'lib'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', 'contracts', 'v3', 'ChronosFlashArbV3.sol'), path.join(tmp, 'contracts', 'v3', 'ChronosFlashArbV3.sol'));
  const a = CAP.audit({ root: tmp });
  assert.strictEqual(a.ok, true);
  assert.strictEqual(a.console.encoder, null);
  const noEncoder = a.gaps.find((g) => g.id === 'no-encoder');
  assert.ok(noEncoder, 'with no execute(...) encoder the audit says so and why');
  assert.match(noEncoder.why, /cannot send a flash-loan call/);
});

test('every contract source is either wired to a console lender or listed as a gap', () => {
  const a = CAP.audit();
  assert.strictEqual(a.console.sources.length, a.contract.sources.length);
  for (const s of a.console.sources) {
    assert.ok(s.consoleId, `${s.source} maps to a console lender id`);
    const gap = a.gaps.find((g) => g.id === `source-unused:${s.source}`);
    assert.strictEqual(!!gap, !s.usedByConsole, `${s.source}: a gap exists exactly when the console does not use it`);
  }
});

test('an audit of a missing contract is a refusal with a reason, not an empty pass', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'caps-'));
  const a = CAP.audit({ root: tmp });
  assert.strictEqual(a.ok, false);
  assert.match(a.why, /missing/);
  assert.deepStrictEqual(CAP.lines(a), [a.why]);
});

test('dYdX markets parse, sort by volume and carry no credential', async () => {
  let seen = null;
  const payload = {
    markets: {
      'ETH-USD': { status: 'ACTIVE', oraclePrice: '3100.5', volume24H: '1200000', openInterest: '400000', nextFundingRate: '0.0000123', initialMarginFraction: '0.05', minOrderSize: '0.001' },
      'BTC-USD': { status: 'ACTIVE', oraclePrice: '96000', volume24H: '5400000', openInterest: '900000', nextFundingRate: '-0.0000041', initialMarginFraction: '0.05', minOrderSize: '0.0001' },
      'DEAD-USD': { status: 'FINAL_SETTLEMENT', oraclePrice: '', volume24H: '0' },
    },
  };
  const fake = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => payload }; };
  const out = await DYDX.markets({ fetch: fake, limit: 10 });
  assert.deepStrictEqual(out.map((m) => m.ticker), ['BTC-USD', 'ETH-USD'], 'largest volume first, a market with no price dropped');
  assert.strictEqual(out[0].price, 96000);
  assert.strictEqual(out[1].nextFundingRate, 0.0000123);
  assert.ok(seen.url.startsWith('https://indexer.dydx.trade/v4/'), 'the public indexer');
  assert.deepStrictEqual(Object.keys(seen.opts.headers), ['accept'], 'no key, no auth header');
  const one = await DYDX.market('eth-usd', { fetch: fake });
  assert.strictEqual(one.ticker, 'ETH-USD');
});

test('a refusing or empty indexer is an error, never an empty market list', async () => {
  await assert.rejects(() => DYDX.markets({ fetch: async () => ({ ok: false, status: 503 }) }), /503/);
  await assert.rejects(() => DYDX.markets({ fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }) }), /no markets/);
  await assert.rejects(() => DYDX.market('NOPE-USD', { fetch: async () => ({ ok: true, status: 200, json: async () => ({ markets: {} }) }) }), /no dYdX market/);
});

test('--chain works on read-only commands and is refused on anything that could send', () => {
  assert.deepStrictEqual(N.READ_ONLY.includes('chains') && N.READ_ONLY.includes('markets'), true);
  const base = N.guard({ command: 'chains', chain: 'base', env: {} });
  assert.strictEqual(base.ok, true);
  assert.strictEqual(base.net.id, 8453);
  assert.strictEqual(base.readOnly, true, 'Base is read-only until a contract is deployed there');
  for (const cmd of ['deploy', 'run', 'autopilot', 'scan', 'swap']) {
    const r = N.guard({ command: cmd, chain: 'optimism', env: {} });
    assert.strictEqual(r.ok, false, `${cmd} must not take --chain optimism`);
    assert.match(r.why, /sends or signs/);
    assert.match(r.fix, /only read-only commands/);
  }
  const arb = N.guard({ command: 'deploy', chain: 'arbitrum', env: {} });
  assert.strictEqual(arb.ok, true, 'Arbitrum stays allowed, and its own deploy gate still applies separately');
  assert.strictEqual(N.guard({ command: 'chains', chain: 'solana' }).ok, false);
  assert.strictEqual(N.guard({ command: 'chains' }).net.id, 42161, 'no flag means the chain this install trades on');
});
