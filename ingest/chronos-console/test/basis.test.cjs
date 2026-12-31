// PURPOSE: Basis.test module or file in chronos-console.
'use strict';
// The cross-system basis: dYdX v4 funding and open interest against Arbitrum spot. Everything here is measured or
// refused; the module is read-only by construction (no send, no sign, no size), and a dYdX market without an
// Arbitrum counterpart is reported as unmapped instead of being priced against a guess.
const test = require('node:test');
const assert = require('node:assert');
const B = require('../lib/basis.cjs');

const WETH = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';

test('basis is (perp − spot)/spot in bps, and a missing side is null, never 0', () => {
  assert.strictEqual(B.basisBps(1010, 1000), 100);
  assert.strictEqual(B.basisBps(990, 1000), -100);
  assert.strictEqual(B.basisBps(1000.05, 1000), 0.5, 'sub-bp premiums keep two decimals');
  assert.strictEqual(B.basisBps(1000, 1000), 0);
  assert.strictEqual(B.basisBps(null, 1000), null);
  assert.strictEqual(B.basisBps(1000, 0), null, 'a zero spot would be a division by zero, not a basis');
  assert.strictEqual(B.basisBps('nonsense', 1000), null);
});

test('funding becomes bps per day at 3 periods', () => {
  assert.strictEqual(B.fundingBpsPerDay(0.0001), 3);
  assert.strictEqual(B.fundingBpsPerDay(-0.00005), -1.5);
  assert.strictEqual(B.fundingBpsPerDay(null), null);
  assert.strictEqual(B.fundingBpsPerDay(0.0001, 1), 1, 'the period count is a parameter, not a constant in the maths');
});

test('a row names the side and adds the two magnitudes into the dislocation', () => {
  const premium = B.row({ ticker: 'ETH-USD', perp: 1582.75, spot: 1579.0, fundingRate: 0.0002, openInterestUsd: 6_118, volume24hUsd: 57_828_398 });
  assert.strictEqual(premium.side, 'perp premium');
  assert.strictEqual(premium.fundingBpsPerDay, 6);
  assert.strictEqual(premium.dislocationBps, Math.round((Math.abs(premium.basisBps) + 6) * 100) / 100);
  const discount = B.row({ ticker: 'BTC-USD', perp: 51_878.54, spot: 52_400, fundingRate: -0.0001 });
  assert.strictEqual(discount.side, 'perp discount');
  const flat = B.row({ ticker: 'ARB-USD', perp: 0.5, spot: 0.5, fundingRate: 0 });
  assert.strictEqual(flat.side, 'flat');
  const noSpot = B.row({ ticker: 'LINK-USD', perp: 12, spot: null, fundingRate: 0.0001 });
  assert.strictEqual(noSpot.basisBps, null);
  assert.strictEqual(noSpot.side, null, 'no spot means no side, not a guessed one');
  assert.strictEqual(noSpot.dislocationBps, 3, 'carry alone is still a magnitude (0.01% × 3 periods = 3 bps)');
});

test('order is largest dislocation first and prior is a lookup, nothing more', () => {
  const rows = [
    B.row({ ticker: 'A', perp: 100, spot: 100, fundingRate: 0.00001 }),
    B.row({ ticker: 'B', perp: 103, spot: 100, fundingRate: 0.0002 }),
    B.row({ ticker: 'C', perp: 99.5, spot: 100, fundingRate: 0 }),
  ];
  assert.deepStrictEqual(B.order(rows).map((r) => r.ticker), ['B', 'C', 'A']);
  assert.strictEqual(B.prior(rows).get('B'), 306, '300 bps basis + 6 bps carry');
  assert.deepStrictEqual([...B.prior([B.row({ ticker: 'X', perp: 1, spot: null, fundingRate: null })])], [], 'a row with no measured magnitude is not a prior');
});

test('the table joins the two systems with an injected indexer and a stub chain, then reports what it could not price', async () => {
  const payload = { markets: {
    'ETH-USD': { oraclePrice: '1600', volume24H: '500', openInterest: '1000', nextFundingRate: '0.0002' },
    'ARB-USD': { oraclePrice: '0.4', volume24H: '100', openInterest: '200', nextFundingRate: '-0.0001' },
    'SOL-USD': { oraclePrice: '66', volume24H: '10', openInterest: '1', nextFundingRate: '0.00005' },
  } };
  const fetchStub = async (url) => { assert.ok(url.startsWith('https://indexer.dydx.trade/v4/'), 'the public indexer'); return { ok: true, status: 200, json: async () => payload }; };
  // the chain stub answers the same three calls lib/basis makes: pool → provider → oracle → price
  const provider = { call: async ({ to: _to, data }) => {
    const sel = data.slice(0, 10);
    const eth = require('ethers');
    if (sel === eth.id('ADDRESSES_PROVIDER()').slice(0, 10)) return eth.AbiCoder.defaultAbiCoder().encode(['address'], ['0x' + '11'.repeat(20)]);
    if (sel === eth.id('getPriceOracle()').slice(0, 10)) return eth.AbiCoder.defaultAbiCoder().encode(['address'], ['0x' + '22'.repeat(20)]);
    if (sel === eth.id('getAssetPrice(address)').slice(0, 10)) {
      const asset = eth.getAddress('0x' + data.slice(-40));
      const usd = asset.toLowerCase() === WETH.toLowerCase() ? 1580n : 0n;
      return eth.AbiCoder.defaultAbiCoder().encode(['uint256'], [usd * 10n ** 8n]); // Aave oracle prices are 8 decimals
    }
    throw new Error('unexpected call ' + sel);
  } };
  const t = await B.table({ fetch: fetchStub, provider });
  assert.strictEqual(t.oracle, '0x2222222222222222222222222222222222222222', 'the oracle came from the pool, not from a constant here');
  assert.deepStrictEqual(t.rows.map((r) => r.ticker), ['ETH-USD', 'ARB-USD'], 'SOL-USD has no Arbitrum mapping and is not invented');
  const ethRow = t.rows.find((r) => r.ticker === 'ETH-USD');
  assert.strictEqual(ethRow.spot, 1580);
  assert.strictEqual(ethRow.basisBps, 126.58);
  assert.match(t.spotErrors['ARB-USD'], /returned 0/);
  assert.ok(!('SOL-USD' in B.PAIRS), 'SOL has a dYdX market but no Arbitrum token in this repository, so it is not priced against a guess');
  const text = B.lines(t).join('\n');
  assert.match(text, /cannot size, approve or send/);
  assert.match(text, /basis = \(perp − spot\)/);
});

test('a refusing indexer is an error, not an empty table', async () => {
  await assert.rejects(() => B.table({ fetch: async () => ({ ok: false, status: 503 }) }), /503/);
});

test('the module has no way to send, sign, size or approve', () => {
  for (const k of ['send', 'sign', 'execute', 'approve', 'size']) assert.strictEqual(B[k], undefined, `${k} must not exist in a read-only prior`);
});
