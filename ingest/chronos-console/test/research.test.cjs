// PURPOSE: Research.test module or file in chronos-console.
'use strict';
// chronos research: the analysis of real flash-loan transactions, checked on a hand-built receipt whose numbers are
// known, and the live reader run against a local chain (no flash loans there: it must report none, not invent any).
const test = require('node:test');
const assert = require('node:assert');
const evm = require('./evm.cjs');
const { ethers } = require('ethers');
const R = require('../lib/research.cjs');

const A = (n) => '0x' + n.repeat(40).slice(0, 40);
const topic = (a) => ethers.zeroPadValue(a, 32);
const USDC = A('a'), WETH = A('b'), C = A('c'), EOA = A('e'), AAVE = A('f'), POOL1 = A('1'), POOL2 = A('2'), POOL3 = A('3');
const transfer = (token, from, to, amt) => ({ address: token, topics: [R.T.transfer, topic(from), topic(to)], data: ethers.toBeHex(amt, 32) });
const U6 = (n) => BigInt(Math.round(n * 1e6));
const swapV3 = (pool) => ({ address: pool, topics: [Object.keys(R.SWAPS)[0], topic(C), topic(C)], data: '0x' });

test('research: legs, venues (incl. ones you lack), gas and what was kept are read from the receipt', () => {
  const U = (n) => BigInt(Math.round(n * 1e6));
  const events = [{ source: 'aave_v3', tx: '0x01', block: 10, receiver: C, asset: USDC }];
  const logs = [
    transfer(USDC, AAVE, C, U(1000)), transfer(USDC, C, POOL1, U(1000)), transfer(WETH, POOL1, C, 5n * 10n ** 17n), swapV3(POOL1),
    transfer(WETH, C, POOL2, 5n * 10n ** 17n), transfer(USDC, POOL2, C, U(1010.5)), swapV3(POOL2), swapV3(POOL3),
    transfer(USDC, C, AAVE, U(1000.5)),
  ];
  const receipts = new Map([['0x01', { status: 1, gasUsed: 500000n, effectiveGasPrice: 10000000n, from: EOA, to: C, logs }]]);
  const factoryOf = new Map([[POOL1, A('9')], [POOL2, A('8')], [POOL3, A('7')]]);
  const venueOf = new Map([[A('9'), 'uniswap_v3'], [A('8'), 'pancake_v3']]);
  const price = (t) => (t === USDC ? { price8: 100000000n, decimals: 6 } : t === WETH ? { price8: 200000000000n, decimals: 18 } : null);
  const r = R.analyze({ events, receipts, factoryOf, venueOf, price, ethPrice8: 200000000000n });
  assert.strictEqual(r.transactions, 1); assert.strictEqual(r.succeeded, 1);
  assert.deepStrictEqual(r.legs, { 3: 1 });
  assert.ok(Math.abs(r.rows[0].keptUsd - 10) < 1e-9, 'borrowed 1000, repaid 1000.5, got 1010.5 back: kept $10');
  assert.ok(Math.abs(r.rows[0].gasUsd - 0.01) < 1e-9, '500k gas × 0.01 gwei × $2000');
  assert.strictEqual(r.profitableAfterGas, 1);
  assert.deepStrictEqual(r.venuesYouLack, [{ factory: A('7'), swaps: 1 }]);
  assert.strictEqual(r.topContracts[0].contract, C);
  // what every engine pools in your database (chain_trades): the row's sender, venues, borrowed token and gas price
  assert.deepStrictEqual([r.rows[0].sender, r.rows[0].venues, r.rows[0].assets, r.rows[0].gasPriceGwei], [EOA.toLowerCase(), ['uniswap_v3', 'pancake_v3', `unknown factory ${A('7')}`], [USDC], 0.01]);
  const row = require('../lib/sync.cjs').MAP.chainTrade({ ...r.rows[0], tx: '0x' + '1'.repeat(64) });
  assert.deepStrictEqual([row.lender, row.success, row.legs, row.gas_used, row.priced], ['aave_v3', true, 3, 500000, true]);
  assert.ok(Math.abs(row.net_usd - 9.99) < 1e-9, 'kept 10 − gas 0.01');
  assert.strictEqual(require('../lib/sync.cjs').MAP.chainTrade({ ...r.rows[0] }), null, 'a malformed hash is never sent');
  // no live ETH price: gas is unknown (null), never $0, and an unknown gas cost is never counted as profit
  const rn = R.analyze({ events, receipts, factoryOf, venueOf, price, ethPrice8: null });
  assert.strictEqual(rn.rows[0].gasUsd, null, 'no ETH price: gas unknown');
  assert.strictEqual(rn.profitableAfterGas, 0, 'unknown gas is not profit');
  assert.strictEqual(rn.gasUnpriced, 1);
  // a token Aave does not price is never valued: kept is reported as unknown, not guessed
  const r2 = R.analyze({ events, receipts, factoryOf, venueOf, price: (t) => (t === USDC ? { price8: 100000000n, decimals: 6 } : null), ethPrice8: 200000000000n });
  assert.ok(r2.rows[0].keptUsd !== null, 'only USDC changed hands net, so it is still fully priced');
  const logs3 = [...logs, transfer(A('d'), POOL2, C, 5n)];
  const r3 = R.analyze({ events, receipts: new Map([['0x01', { ...receipts.get('0x01'), logs: logs3 }]]), factoryOf, venueOf, price, ethPrice8: 200000000000n });
  assert.strictEqual(r3.rows[0].keptUsd, null);
});

test('research live reader: a chain with no flash loans reports none', async () => {
  const provider = new ethers.BrowserProvider(evm.provider({ logging: { quiet: true }, chain: { chainId: 42161 } }));
  const r = await R.run({ provider, aavePool: A('f'), balancerVault: A('b'), venues: [], assets: [], ethPrice8: 200000000000n, hours: 0.01 });
  assert.deepStrictEqual(r.flashLoans, {}); assert.strictEqual(r.transactions, 0); assert.strictEqual(r.profitableAfterGas, 0);
});

test('own-capital arbitrage (2.9.16): a cycle that ended with more and nothing less is kept; a plain two-pool trade is not', () => {
  const U = (n) => BigInt(Math.round(n * 1e6));
  // the bot's contract C spends its own 26.5 USDC through two pools and ends with 26.52: an arbitrage
  const arb = [transfer(USDC, C, POOL1, U(26.5)), transfer(WETH, POOL1, C, 10n ** 16n), swapV3(POOL1), transfer(WETH, C, POOL2, 10n ** 16n), transfer(USDC, POOL2, C, U(26.52)), swapV3(POOL2)];
  // a user swapping USDC → WETH through two pools: they end with less USDC and more WETH, which is a trade, not arbitrage
  const trade = [transfer(USDC, EOA, POOL1, U(100)), transfer(WETH, POOL1, POOL2, 10n ** 16n), swapV3(POOL1), transfer(WETH, POOL2, EOA, 2n * 10n ** 16n), swapV3(POOL2)];
  const events = [{ source: 'own capital', tx: '0xa1', block: 20, receiver: null }, { source: 'own capital', tx: '0xa2', block: 20, receiver: null }];
  const receipts = new Map([['0xa1', { status: 1, gasUsed: 400000n, effectiveGasPrice: 10000000n, from: EOA, to: C, logs: arb }], ['0xa2', { status: 1, gasUsed: 200000n, effectiveGasPrice: 10000000n, from: EOA, to: A('5'), logs: trade }]]);
  const price = (t) => (t === USDC ? { price8: 100000000n, decimals: 6 } : t === WETH ? { price8: 200000000000n, decimals: 18 } : null);
  const r = R.analyze({ events, receipts, factoryOf: new Map(), venueOf: new Map(), price, ethPrice8: 200000000000n });
  assert.strictEqual(r.transactions, 1, 'only the cycle is an arbitrage'); assert.strictEqual(r.rows[0].tx, '0xa1');
  assert.ok(Math.abs(r.rows[0].keptUsd - 0.02) < 1e-9); assert.strictEqual(r.rows[0].source, 'own capital'); assert.strictEqual(r.rows[0].receiver, C.toLowerCase());
  const row = require('../lib/sync.cjs').MAP.chainTrade({ ...r.rows[0], tx: '0x' + 'a'.repeat(64) });
  assert.strictEqual(row.lender, 'own capital', 'sent to chain_trades with its kind');
});

test('research no longer stops on a venue without a factory (Curve): the cause of the empty chain_trades table since 2.9.8', async () => {
  const provider = new ethers.BrowserProvider(evm.provider({ logging: { quiet: true }, chain: { chainId: 42161 } }));
  const venues = [{ id: 'uniswap_v3', factory: A('9') }, { id: 'curve_stable', kind: 'curve', pools: [{ address: A('6') }] }];
  const r = await R.run({ provider, aavePool: A('f'), balancerVault: A('b'), venues, assets: [], ethPrice8: 200000000000n, hours: 0.01, swapBlocks: 5 });
  assert.strictEqual(r.transactions, 0, 'it finishes (it threw before)');
});

// 2.9.19 cell J: the winner research missed. A real own-capital WBTC/WETH cycle on Arbitrum One (block 528,356,999,
// position 20), read once from Blockscout into test/fixtures/arb-0xd3248f.json. It kept 9,456,656,665,181 wei of WETH
// and unwrapped it to ETH (a WETH burn to 0x0) in the same transaction, which research used to count as tokens leaving.
const FX = require('./fixtures/arb-0xd3248f.json');
const fxReceipt = () => ({ ...FX.receipt, gasUsed: BigInt(FX.receipt.gasUsed), effectiveGasPrice: BigInt(FX.receipt.effectiveGasPrice), baseFee: BigInt(FX.baseFeePerGas) });
const fxPrice = (t) => (t === R.WETH ? { price8: 164441000000n, decimals: 18 } : t === '0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f' ? { price8: 5946700000000n, decimals: 8 } : null);
const pools = (logs) => new Set(logs.filter(R.isSwap).map(R.poolOf)).size;

test('own capital, real winner 0xd3248f: an unwrap of WETH is profit kept, and its block position and tip are recorded', () => {
  assert.strictEqual(FX.tx, '0xd3248f32286e6fff948db782542f76d9db1a9410716a92e637a6f6982eabb00f');
  assert.strictEqual(pools(FX.receipt.logs), 2, 'two pools: a swapCycles candidate');
  const events = [{ source: 'own capital', tx: FX.tx, block: FX.blockNumber, index: 20, receiver: null }];
  const r = R.analyze({ events, receipts: new Map([[FX.tx, fxReceipt()]]), factoryOf: new Map(), venueOf: new Map(), price: fxPrice, ethPrice8: 164441000000n });
  assert.strictEqual(r.transactions, 1, 'classified as arbitrage');
  const row = r.rows[0];
  assert.deepStrictEqual(row.keptRaw, { [R.WETH]: '9456656665181' }, 'about 9.4567e12 wei of WETH kept, and no WBTC change');
  assert.strictEqual(row.unwrappedWei, '9456656665181', 'the burn is recorded as an unwrap, once');
  assert.strictEqual(row.contract, '0x8a1ba3d5b7864621a6214627a85a3f252b2e6180');
  assert.ok(Math.abs(row.keptUsd - 9456656665181 * 1644.41 / 1e18) < 1e-9, 'about $0.0156');
  assert.deepStrictEqual([row.txIndex, row.tipGwei, row.baseFeeGwei, row.gas, row.legs], [20, 0.0024, 0.02, 299585, 2]);
  assert.deepStrictEqual([r.medianTxIndex, r.medianTipGwei], [20, 0.0024]);
  assert.deepStrictEqual([r.topContracts[0].medianTxIndex, r.topContracts[0].medianTipGwei], [20, 0.0024]);
  // without the block's base fee the tip is unknown, not zero; the position falls back to the swap log's
  const r2 = R.analyze({ events, receipts: new Map([[FX.tx, { ...fxReceipt(), baseFee: null, index: undefined }]]), factoryOf: new Map(), venueOf: new Map(), price: fxPrice, ethPrice8: 164441000000n });
  assert.deepStrictEqual([r2.rows[0].tipGwei, r2.rows[0].txIndex, r2.medianTipGwei], [null, 20, null]);
});

test('own capital: a WETH9 Withdrawal and its burn are one unwrap; the ETH payout from WETH is not counted again', () => {
  const C = FX.receipt.to;
  const withdrawal = { address: R.WETH, topics: [R.T.withdrawal, topic(C)], data: ethers.toBeHex(9456656665181n, 32) };
  const logs = [...FX.receipt.logs, withdrawal];
  // the trace's ETH: WETH pays the contract (the unwrap itself), the contract forwards to its sender (its own)
  const internal = [{ from: R.WETH, to: C, value: '9456656665181' }, { from: C, to: FX.receipt.from, value: '9456656665181' }];
  const events = [{ source: 'own capital', tx: FX.tx, block: FX.blockNumber, receiver: null }];
  const r = R.analyze({ events, receipts: new Map([[FX.tx, { ...fxReceipt(), logs, internal }]]), factoryOf: new Map(), venueOf: new Map(), price: fxPrice, ethPrice8: 164441000000n });
  assert.deepStrictEqual([r.transactions, r.rows[0].keptRaw[R.WETH], r.rows[0].unwrappedWei], [1, '9456656665181', '9456656665181']);
  // WETH9 style (a Withdrawal, no burn Transfer) keeps the same amount
  const w9 = logs.filter((l) => !(l.topics[0] === R.T.transfer && /^0x0{64}$/.test(l.topics[2])));
  const r9 = R.analyze({ events, receipts: new Map([[FX.tx, { ...fxReceipt(), logs: w9 }]]), factoryOf: new Map(), venueOf: new Map(), price: fxPrice, ethPrice8: 164441000000n });
  assert.deepStrictEqual([r9.transactions, r9.rows[0].keptRaw[R.WETH], r9.rows[0].unwrappedWei], [1, '9456656665181', '9456656665181']);
  // ETH that really left (paid to someone else) is a loss, so the trade is not an arbitrage
  const gone = R.analyze({ events, receipts: new Map([[FX.tx, { ...fxReceipt(), internal: [{ from: C, to: A('7'), value: '9456656665182' }] }]]), factoryOf: new Map(), venueOf: new Map(), price: fxPrice, ethPrice8: 164441000000n });
  assert.strictEqual(gone.transactions, 0);
});

test('own capital: an ordinary one-pool swap is not arbitrage, and a wrap (Deposit / WETH mint) is not tokens arriving', async () => {
  // a user wraps 1 ETH, then sells it in one pool for USDC: one pool, never a swapCycles candidate, and a trade
  const one = [transfer(USDC, POOL1, EOA, 2000n * 10n ** 6n), transfer(R.WETH, EOA, POOL1, 10n ** 18n), swapV3(POOL1)];
  assert.strictEqual(pools(one), 1);
  const provider = { getLogs: () => Promise.resolve(one.map((l) => ({ ...l, transactionHash: '0xb1', blockNumber: 7, transactionIndex: 3 }))) };
  assert.deepStrictEqual(await R.swapCycles(provider, { from: 7, to: 7 }), [], 'one pool: not a candidate');
  // the contract wraps 1 ETH of its own and cycles it through two pools, ending with 0.999 WETH: a loss, not a win
  for (const wrap of [transfer(R.WETH, '0x' + '0'.repeat(40), C, 10n ** 18n), { address: R.WETH, topics: [R.T.deposit, topic(C)], data: ethers.toBeHex(10n ** 18n, 32) }]) {
    const logs = [wrap, transfer(R.WETH, C, POOL1, 10n ** 18n), transfer(USDC, POOL1, C, U6(2000)), swapV3(POOL1), transfer(USDC, C, POOL2, U6(2000)), transfer(R.WETH, POOL2, C, 999n * 10n ** 15n), swapV3(POOL2)];
    const r = R.analyze({ events: [{ source: 'own capital', tx: '0xb2', block: 7, receiver: null }], receipts: new Map([['0xb2', { status: 1, gasUsed: 1n, effectiveGasPrice: 1n, from: EOA, to: C, logs }]]), factoryOf: new Map(), venueOf: new Map(), price: () => null, ethPrice8: 1n });
    assert.strictEqual(r.transactions, 0, 'the wrapped ETH was the trader\'s own: it ended 0.001 WETH down');
  }
});

test('Uniswap V4: a PoolManager Swap log is a swap, its pool is the poolId, and two V4 pools make a candidate', async () => {
  assert.strictEqual(R.T.v4Swap, '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f', 'Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)');
  const PM = ethers.getAddress(R.POOL_MANAGER);
  const v4 = (poolId) => ({ address: PM, topics: [R.T.v4Swap, poolId, topic(C)], data: '0x' });
  const idA = '0x' + 'aa'.repeat(32), idB = '0x' + 'bb'.repeat(32);
  assert.ok(R.isSwap(v4(idA)));
  assert.strictEqual(R.poolOf(v4(idA)), 'v4:' + idA);
  assert.ok(!R.isSwap({ ...v4(idA), address: A('4') }), 'the same event from another contract is not a V4 swap');
  const provider = { getLogs: ({ topics }) => { return new Promise(($resolveAsync) => { $resolveAsync((() => { assert.ok(topics[0].includes(R.T.v4Swap), 'swapCycles asks for V4 swaps'); return [v4(idA), v4(idB)].map((l) => ({ ...l, transactionHash: '0xc1', blockNumber: 9, transactionIndex: 4 })); })()); }); } };
  assert.deepStrictEqual(await R.swapCycles(provider, { from: 9, to: 9 }), [{ source: 'own capital', tx: '0xc1', block: 9, index: 4, receiver: null }]);
  // a V4 cycle (USDC → WETH in pool A, WETH → USDC in pool B), settled with the PoolManager, kept 0.02 USDC
  const logs = [transfer(USDC, C, PM, U6(26.5)), v4(idA), v4(idB), transfer(USDC, PM, C, U6(26.52))];
  const r = R.analyze({ events: [{ source: 'own capital', tx: '0xc1', block: 9, index: 4, receiver: null }], receipts: new Map([['0xc1', { status: 1, gasUsed: 1n, effectiveGasPrice: 1n, from: EOA, to: C, logs }]]), factoryOf: new Map([['v4:' + idA, R.POOL_MANAGER], ['v4:' + idB, R.POOL_MANAGER]]), venueOf: new Map([[R.POOL_MANAGER, 'uniswap_v4']]), price: (t) => (t === USDC ? { price8: 100000000n, decimals: 6 } : null), ethPrice8: 1n });
  assert.deepStrictEqual([r.transactions, r.rows[0].legs, r.rows[0].venues, r.rows[0].txIndex], [1, 2, ['uniswap_v4'], 4]);
  assert.ok(Math.abs(r.rows[0].keptUsd - 0.02) < 1e-9);
});
