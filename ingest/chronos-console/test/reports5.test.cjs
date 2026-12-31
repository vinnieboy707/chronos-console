// PURPOSE: Reports5.test module or file in chronos-console.
'use strict';
// Group "reports", fifth batch, the money readers: the price an oracle returns, the pool the chain names, whether the
// multicall contract exists, and the payout a settled trade left. Fixed input, exact figure, and null where the input
// has no value. No node, no key, no send.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers } = require('ethers');
const BASIS = require('../lib/basis.cjs');
const CHAIN = require('../lib/chain.cjs');
const BATCH = require('../lib/batch.cjs');
const J = require('../lib/journal.cjs');
const COMP = require('../lib/components.cjs');

const abi = (sig) => new ethers.Interface([sig]);
const POOL_IF = abi('function ADDRESSES_PROVIDER() view returns (address)');
const PROV_IF = abi('function getPriceOracle() view returns (address)');
const ORACLE_IF = abi('function getAssetPrice(address) view returns (uint256)');
const enc = (types, values) => ethers.AbiCoder.defaultAbiCoder().encode(types, values);
const _ADDR = (n) => '0x' + String(n).repeat(40).slice(0, 40);
const POOL = '0x794a61358D6845594F94dc1DB02A252b5b4814aD';
const PROV = '0xa97684ead0e402dC232d5A977953DF7ECBaB3CDb';
const ORACLE = '0xb56c2f0b653b2e0b10c9b35808d045ff9e15b9bc';
const WETH = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
const ARB = '0x912CE59144191C1204E64559FE8253a0e49E6548';
const LINK = '0xf97f4df75117a78c1A5a0DBb814Af92458539FB4';

/** A node that answers three fixed questions: who the provider is, who the oracle is, and one price per asset. */
function priceNode(prices) {
  return {
    call: async ({ to, data }) => {
      const sel = data.slice(0, 10);
      if (sel === POOL_IF.getFunction('ADDRESSES_PROVIDER').selector) { assert.strictEqual(to.toLowerCase(), POOL.toLowerCase()); return enc(['address'], [PROV]); }
      if (sel === PROV_IF.getFunction('getPriceOracle').selector) { assert.strictEqual(to.toLowerCase(), PROV.toLowerCase()); return enc(['address'], [ORACLE]); }
      if (sel === ORACLE_IF.getFunction('getAssetPrice').selector) {
        assert.strictEqual(to.toLowerCase(), ORACLE, 'the price is asked of the oracle the pool named');
        const [asset] = ORACLE_IF.decodeFunctionData('getAssetPrice', data);
        const key = asset.toLowerCase();
        if (!(key in prices)) throw new Error('not in the universe');
        return enc(['uint256'], [prices[key]]);
      }
      throw new Error('the reader asked a question this node does not answer: ' + sel);
    },
  };
}

test('basis.spot: the oracle price in 8 decimals is the USD figure, and a zero or unmapped asset is named, not priced at zero', async () => {
  const node = priceNode({ [WETH.toLowerCase()]: 300000000000n, [ARB.toLowerCase()]: 75000000n, [LINK.toLowerCase()]: 0n });
  const out = await BASIS.spot({ provider: node, pool: POOL, tickers: ['ETH-USD', 'ARB-USD', 'LINK-USD', 'DOGE-USD'] });
  assert.strictEqual(out.pool, POOL);
  assert.strictEqual(out.oracle, ethers.getAddress(ORACLE), 'the oracle is the one the pool names, not a written-down address');
  assert.deepStrictEqual(out.prices, { 'ETH-USD': 3000, 'ARB-USD': 0.75 }, '$3000 at 3000e8, $0.75 at 75000000');
  assert.ok(!('LINK-USD' in out.prices), 'a zero price is not a price');
  assert.match(out.errors['LINK-USD'], /^the oracle returned 0 for this asset/);
  assert.strictEqual(out.errors['DOGE-USD'], 'no Arbitrum token mapped for this ticker');
  const refused = await BASIS.spot({ provider: { call: async ({ data }) => { if (data.slice(0, 10) === POOL_IF.getFunction('ADDRESSES_PROVIDER').selector) return enc(['address'], [PROV]); if (data.slice(0, 10) === PROV_IF.getFunction('getPriceOracle').selector) return enc(['address'], [ORACLE]); throw new Error('rate limited (429)'); } }, pool: POOL, tickers: ['ETH-USD'] });
  assert.deepStrictEqual(refused.prices, {}, 'a refused oracle gives no price');
  assert.match(refused.errors['ETH-USD'], /the oracle refused: rate limited \(429\)/);
  await assert.rejects(() => BASIS.spot({}), /spot prices need a provider/);
});

test('basis arithmetic: the basis and the carry are exact, and a missing side stays null instead of becoming 0', () => {
  const r = BASIS.row({ ticker: 'ETH-USD', perp: 3030, spot: 3000, fundingRate: 0.0001, openInterestUsd: 5e6, volume24hUsd: 1e7 });
  assert.strictEqual(r.basisBps, 100, '(3030 − 3000) / 3000 is 100 bps');
  assert.strictEqual(r.fundingBpsPerDay, 3, '0.0001 a period over 3 periods is 3 bps a day');
  assert.strictEqual(r.dislocationBps, 103);
  assert.strictEqual(r.side, 'perp premium');
  const flatRow = BASIS.row({ ticker: 'X', perp: 100, spot: 0 });
  assert.strictEqual(flatRow.basisBps, null, 'no spot is no basis');
  assert.strictEqual(flatRow.spot, null);
  assert.strictEqual(flatRow.side, null);
  assert.strictEqual(flatRow.dislocationBps, null);
  assert.strictEqual(BASIS.row({ ticker: 'Y', perp: 100, spot: 100, fundingRate: null }).fundingBpsPerDay, null);
  assert.strictEqual(BASIS.basisBps(0, 0), null);
});

test('chain.resolveAavePool: the pool the chain names is returned, and a bad or failing answer falls back to the known pool', async () => {
  const named = '0x' + 'b'.repeat(40);
  const answers = (value) => ({ call: async () => enc(['address'], [value]) });
  assert.strictEqual(await CHAIN.resolveAavePool(answers(named), PROV), ethers.getAddress(named), 'the pool comes back checksummed');
  assert.strictEqual(await CHAIN.resolveAavePool(answers(ethers.ZeroAddress), PROV), CHAIN.AAVE_POOL, 'the zero address is not a pool');
  assert.strictEqual(await CHAIN.resolveAavePool({ call: async () => { throw new Error('down'); } }, PROV), CHAIN.AAVE_POOL);
  assert.strictEqual(await CHAIN.resolveAavePool(answers(named)), ethers.getAddress(named), 'the default provider address is used when none is given');
});

test('batch.multicallAvailable: it reports what the chain holds at the address, and a failed read is not available', async () => {
  assert.strictEqual(await BATCH.multicallAvailable({ getCode: async () => '0x60806040' }), true);
  assert.strictEqual(await BATCH.multicallAvailable({ getCode: async () => '0x' }), false, 'no code at the address means no multicall');
  assert.strictEqual(await BATCH.multicallAvailable({ getCode: async () => { throw new Error('timeout'); } }), false);
});

test('journal.recordTrade: a sent trade carries the expectation and no result, a settled one carries realized, gas and the net', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-journal-'));
  const h = '0x' + '11'.repeat(32);
  const sent = J.recordTrade.sent(dir, { venue: 'uniswap v3', symbol: 'WETH→USDC', sizeUsd: 1000, expectedUsd: 12.5, txHash: h, block: 100 });
  assert.strictEqual(sent.phase, 'sent');
  assert.strictEqual(sent.expectedUsd, 12.5);
  assert.strictEqual(sent.realizedUsd, null, 'nothing is realized before the receipt');
  assert.strictEqual(sent.gasUsd, null, 'no gas figure before the receipt either');
  const settled = J.recordTrade.settled(dir, { venue: 'uniswap v3', symbol: 'WETH→USDC', sizeUsd: 1000, expectedUsd: 12.5, realizedUsd: 12.5, gasUsd: 0.75, status: 'success', txHash: h, block: 101 });
  assert.strictEqual(settled.realizedUsd, 12.5);
  const s = J.summary(dir);
  assert.strictEqual(s.trades, 1); assert.strictEqual(s.settled, 1);
  assert.strictEqual(s.realizedUsd, 12.5); assert.strictEqual(s.gasUsd, 0.75);
  assert.strictEqual(s.netUsd, 11.75, 'realized minus gas, to the cent');
  assert.strictEqual(s.expectedUsd, 12.5); assert.strictEqual(s.notionalUsd, 1000);
  assert.strictEqual(s.wins, 1); assert.strictEqual(s.losses, 0);
  // the same receipt written twice is one trade
  J.recordTrade.settled(dir, { venue: 'uniswap v3', sizeUsd: 1000, expectedUsd: 12.5, realizedUsd: 12.5, gasUsd: 0.75, status: 'success', txHash: h, block: 101 });
  const again = J.summary(dir);
  assert.strictEqual(again.settled, 1, 'a duplicate receipt does not double the payout');
  assert.strictEqual(again.netUsd, 11.75);
  // a loss is a loss, and the net is negative
  J.recordTrade.settled(dir, { venue: 'curve', sizeUsd: 500, expectedUsd: 1, realizedUsd: 0, gasUsd: 0.4, status: 'reverted', txHash: '0x' + '22'.repeat(32), block: 102 });
  const mixed = J.summary(dir);
  assert.strictEqual(mixed.netUsd, 11.35, '11.75 − 0.40 of gas');
  assert.strictEqual(mixed.losses, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('journal.cli: the summary prints the exact figures, and verify reports the chain it read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-jcli-'));
  J.recordTrade.settled(dir, { venue: 'uniswap v3', sizeUsd: 250, expectedUsd: 3, realizedUsd: 3, gasUsd: 0.2, status: 'success', txHash: '0x' + '33'.repeat(32), block: 7 });
  const out = [];
  const keep = console.log;
  console.log = (...a) => out.push(a.join(' '));
  try {
    assert.strictEqual(J.cli(dir, ['summary', '--json']), 0);
  } finally { console.log = keep; }
  const printed = JSON.parse(out.join('\n'));
  assert.strictEqual(printed.netUsd, 2.8);
  assert.strictEqual(printed.realizedUsd, 3);
  assert.strictEqual(printed.gasUsd, 0.2);
  assert.strictEqual(printed.settled, 1, 'one settled trade');
  assert.strictEqual(printed.trades, 0, 'no send was recorded, so nothing is counted as sent');
  assert.strictEqual(printed.byVenue['uniswap v3'].realizedUsd, 3);
  const out2 = []; console.log = (...a) => out2.push(a.join(' '));
  try { assert.strictEqual(J.cli(dir, ['verify']), 0); } finally { console.log = keep; }
  assert.match(out2.join('\n'), /^✓ journal chain intact — \d+ records, nothing altered$/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('components.callMarkdown: a service with no cache prints a dash, never 0 ms', () => {
  const md = COMP.callMarkdown().split('\n');
  assert.strictEqual(md[0], '| Component | Page (rows) | Batch | Range (blocks) | Cache | Gap | Timeout | Attempts |');
  assert.ok(md.length > 2, 'the table has rows');
  for (const line of md.slice(2)) {
    const cells = line.split('|').slice(1, -1).map((s) => s.trim());
    assert.strictEqual(cells.length, 8, 'every row has eight cells');
    assert.ok(!/^\d+ ms$/.test(cells[4]) || Number(cells[4].split(' ')[0]) > 0, 'a cache figure is a real figure');
    assert.match(cells[6], /^\d+ ms$/, 'the timeout is always printed as a number of milliseconds');
  }
});
