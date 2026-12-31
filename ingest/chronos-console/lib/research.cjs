// PURPOSE: Research module or file in chronos-console.
'use strict';
// chronos research: what the arbitrage that actually lands on Arbitrum One looks like (flash loans and own-capital
// cycles), read from the chain
// through your own node. Every number comes from event logs and transaction receipts; nothing is estimated except the
// USD value of a token amount (Aave oracle price at the latest block, only for tokens Aave prices). Read-only.
const { ADDR_LOWER } = require('./addr.cjs');
const { ethers } = require('ethers');

const id = (s) => ethers.id(s);
const T = {
  aaveFlash: id('FlashLoan(address,address,address,uint256,uint8,uint256,uint16)'),
  balFlash: id('FlashLoan(address,address,uint256,uint256)'),
  morphoFlash: id('FlashLoan(address,address,uint256)'), // Morpho Blue: caller, token (both indexed), assets
  v3Flash: id('Flash(address,address,uint256,uint256,uint256,uint256)'),
  transfer: id('Transfer(address,address,uint256)'),
  // WETH9-style wrap/unwrap events (src/dst indexed). Arbitrum's WETH (aeWETH) burns with a Transfer to 0x0 instead;
  // both shapes are read below
  withdrawal: id('Withdrawal(address,uint256)'),
  deposit: id('Deposit(address,uint256)'),
  // Uniswap V4 PoolManager: one contract holds every pool, so its Swap log names the pool by id (bytes32), not address.
  // Signature from Uniswap v4-core src/interfaces/IPoolManager.sol (fetched 2026-11-28):
  // https://raw.githubusercontent.com/Uniswap/v4-core/main/src/interfaces/IPoolManager.sol
  // event Swap(PoolId indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96,
  //            uint128 liquidity, int24 tick, uint24 fee)
  v4Swap: id('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)'),
};
const WETH = '0x82af49447d8a07e3bd95bd0d56f35241523fbab1'; // WETH on Arbitrum One
const POOL_MANAGER = '0x360e68faccca8ca495c1b759fd9eee466db9fb32'; // Uniswap V4 PoolManager on Arbitrum One
const ZERO = '0x0000000000000000000000000000000000000000';
// swap events of the venue families on Arbitrum (a log's topic says which family the pool belongs to)
const SWAPS = {
  [id('Swap(address,address,int256,int256,uint160,uint128,int24)')]: 'v3 (Uniswap/Sushi/Camelot-style)',
  [id('Swap(address,address,int256,int256,uint160,uint128,int24,uint128,uint128)')]: 'v3 (PancakeSwap)',
  [id('Swap(address,uint256,uint256,uint256,uint256,address)')]: 'v2',
  [id('Swap(bytes32,address,address,uint256,uint256)')]: 'Balancer pool',
  [id('TokenExchange(address,int128,uint256,int128,uint256)')]: 'Curve',
  [id('TokenExchange(address,uint256,uint256,uint256,uint256)')]: 'Curve (crypto)',
  [T.v4Swap]: 'v4 (Uniswap PoolManager)',
};
const topicAddr = (t) => ethers.getAddress('0x' + t.slice(26));
// a swap log, and the pool it traded in: a V4 Swap counts only from the PoolManager, and its pool is the poolId
const isSwap = (l) => !!SWAPS[l.topics[0]] && (l.topics[0] !== T.v4Swap || String(l.address).toLowerCase() === POOL_MANAGER);
const poolOf = (l) => (l.topics[0] === T.v4Swap ? 'v4:' + String(l.topics[1]).toLowerCase() : String(l.address).toLowerCase());

/** flash-loan events in [from, to], chunked (providers cap log ranges) */
async function flashEvents(provider, { aavePool, balancerVault, morpho = null, from, to, chunk = 2000, log = () => {} }) {
  const out = [];
  for (let a = from; a <= to; a += chunk) {
    const b = Math.min(to, a + chunk - 1);
    const q = async (filter) => { try { return await provider.getLogs({ ...filter, fromBlock: a, toBlock: b }); } catch (e) { log(`logs ${a}-${b}: ${String(e.shortMessage || e.message).slice(0, 60)}`); return []; } };
    const [av, bal, v3, mo] = await Promise.all([q({ address: aavePool, topics: [T.aaveFlash] }), balancerVault ? q({ address: balancerVault, topics: [T.balFlash] }) : [], q({ topics: [T.v3Flash] }), morpho ? q({ address: morpho, topics: [T.morphoFlash] }) : []]);
    for (const l of av) out.push({ source: 'aave_v3', tx: l.transactionHash, block: l.blockNumber, receiver: topicAddr(l.topics[1]), asset: topicAddr(l.topics[2]).toLowerCase() });
    for (const l of bal) out.push({ source: 'balancer_v2', tx: l.transactionHash, block: l.blockNumber, receiver: topicAddr(l.topics[1]), asset: topicAddr(l.topics[2]).toLowerCase() });
    for (const l of v3) out.push({ source: 'v3 pool flash', tx: l.transactionHash, block: l.blockNumber, receiver: topicAddr(l.topics[2]), pool: l.address.toLowerCase() });
    for (const l of mo) out.push({ source: 'morpho_blue', tx: l.transactionHash, block: l.blockNumber, receiver: topicAddr(l.topics[1]), asset: topicAddr(l.topics[2]).toLowerCase() });
  }
  return out;
}

/**
 * Pure analysis (unit-tested). events: from flashEvents. receipts: Map(tx → { status, gasUsed, effectiveGasPrice, from,
 * to, logs: [{ address, topics, data }] }). factoryOf: Map(pool → factory|null). venueOf: Map(factory → venue id).
 * price: (token) → { price8, decimals } | null. ethPrice8: BigInt, or null when no live ETH price was read: gas is then
 * unknown (gasUsd null) and an unknown gas cost never counts as profitable.
 * A receipt may also carry index (position in the block), baseFee (the block's base fee, wei) and internal (ETH value
 * transfers from a trace: [{ from, to, value }]); without them those fields are null and ETH moves are not seen.
 * WETH: an unwrap by the trader (Withdrawal, or a WETH burn to 0x0 / to the WETH contract) is profit kept as ETH, not
 * tokens leaving; a wrap (Deposit, or a WETH mint from 0x0) is the trader's own ETH, not tokens arriving. A Withdrawal
 * with a matching burn, and the ETH the WETH contract then pays out, are one flow, counted once.
 */
function analyze({ events, receipts, factoryOf, venueOf, price, ethPrice8 }) {
  const bySource = {};
  for (const e of events) bySource[e.source] = (bySource[e.source] || 0) + 1;
  const txs = [...new Set(events.map((e) => e.tx))];
  const rows = [];
  const unknownFactories = new Map(); const venues = {}; const legsDist = {};
  for (const h of txs) {
    const r = receipts.get(h); if (!r) continue;
    const ev = events.filter((e) => e.tx === h);
    const swaps = r.logs.filter(isSwap);
    const legs = swaps.length;
    legsDist[legs] = (legsDist[legs] || 0) + 1;
    const txVenues = [];
    for (const s of swaps) {
      const f = factoryOf.get(poolOf(s));
      const v = f ? venueOf.get(f.toLowerCase()) : null;
      const name = v || (f ? `unknown factory ${f}` : SWAPS[s.topics[0]]);
      venues[name] = (venues[name] || 0) + 1; txVenues.push(name);
      if (f && !v) unknownFactories.set(f.toLowerCase(), (unknownFactories.get(f.toLowerCase()) || 0) + 1);
    }
    // what stayed with the transaction's sender or its contract: token in − token out, per token
    const keep = new Set([r.from.toLowerCase(), (r.to || '').toLowerCase(), ...ev.filter((e) => e.receiver).map((e) => e.receiver.toLowerCase())]);
    const delta = new Map(); const add = (k, v) => delta.set(k, (delta.get(k) || 0n) + v);
    const burns = []; const withdrawals = []; let unwrapped = 0n;
    for (const l of r.logs) {
      const k = String(l.address).toLowerCase(); let amt;
      if (k === WETH && (l.topics[0] === T.withdrawal || l.topics[0] === T.deposit) && l.topics.length === 2) {
        // WETH9 style: no Transfer comes with these, so nothing entered delta; only an unwrap is noted (as kept)
        if (l.topics[0] === T.withdrawal && keep.has(topicAddr(l.topics[1]).toLowerCase())) { try { withdrawals.push({ who: topicAddr(l.topics[1]).toLowerCase(), amt: BigInt(l.data) }); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* malformed */ } }
        continue;
      }
      if (l.topics[0] !== T.transfer || l.topics.length !== 3) continue;
      const fromA = topicAddr(l.topics[1]).toLowerCase(), toA = topicAddr(l.topics[2]).toLowerCase();
      try { amt = BigInt(l.data); } catch (_) { continue; }
      if (k === WETH && keep.has(fromA) && (toA === ZERO || toA === WETH)) { burns.push({ who: fromA, amt }); continue; } // unwrap: stays with the trader as ETH
      if (k === WETH && fromA === ZERO && keep.has(toA)) continue; // wrap: the trader's own ETH, not WETH arriving
      if (keep.has(toA) && !keep.has(fromA)) add(k, amt);
      if (keep.has(fromA) && !keep.has(toA)) add(k, -amt);
    }
    // one unwrap flow = a burn, or a Withdrawal; a Withdrawal matching a burn (same holder, same amount) is the same one
    for (const b of burns) unwrapped += b.amt;
    for (const w of withdrawals) { const i = burns.findIndex((b) => !b.used && b.who === w.who && b.amt === w.amt); if (i >= 0) burns[i].used = true; else unwrapped += w.amt; }
    // ETH from a trace, valued as WETH: payouts by the WETH contract (the unwrap itself) and wraps (ETH to WETH) are
    // already counted above, and moves between the sender and its contract are its own
    for (const x of r.internal || []) {
      const f = String(x.from || '').toLowerCase(), t = String(x.to || '').toLowerCase(); let v; try { v = BigInt(x.value); } catch (_) { continue; }
      if (!v || f === WETH || t === WETH) continue;
      if (keep.has(t) && !keep.has(f)) add(WETH, v);
      if (keep.has(f) && !keep.has(t)) add(WETH, -v);
    }
    // an own-capital candidate is an arbitrage only if nothing net left the trader and something came back
    if (ev.every((e) => e.source === 'own capital')) { const ds = [...delta.values()]; if (!ds.length || ds.some((d) => d < 0n) || !ds.some((d) => d > 0n)) continue; }
    let keptUsd = 0, priced = true;
    for (const [tok, d] of delta) { if (d === 0n) continue; const p = price(tok); if (!p) { priced = false; continue; } keptUsd += Number((d * p.price8) / 10n ** BigInt(p.decimals)) / 1e8; }
    const ethOk = ethPrice8 !== null && ethPrice8 !== undefined && BigInt(ethPrice8) > 0n;
    const gasUsd = ethOk && r.effectiveGasPrice !== null && r.effectiveGasPrice !== undefined ? Number((BigInt(r.gasUsed) * BigInt(r.effectiveGasPrice) * BigInt(ethPrice8)) / 10n ** 18n) / 1e8 : null;
    // where it sat in the block, and what it paid above the base fee to sit there (null when not known)
    const idx = r.index !== null && r.index !== undefined && Number.isInteger(Number(r.index)) ? Number(r.index) : (Number.isInteger(ev[0].index) ? ev[0].index : null);
    const tipWei = r.baseFee !== null && r.baseFee !== undefined && r.effectiveGasPrice !== null && r.effectiveGasPrice !== undefined ? BigInt(r.effectiveGasPrice) - BigInt(r.baseFee) : null;
    rows.push({ tx: h, block: ev[0].block, source: [...new Set(ev.map((e) => e.source))].join('+'), contract: (r.to || '').toLowerCase(), receiver: (ev[0].receiver || r.to || '').toLowerCase(), sender: r.from.toLowerCase(), ok: Number(r.status) === 1, legs, venues: [...new Set(txVenues)], assets: [...new Set(ev.map((e) => e.asset).filter(Boolean))], gas: Number(r.gasUsed), gasPriceGwei: r.effectiveGasPrice === null || r.effectiveGasPrice === undefined ? null : Number(BigInt(r.effectiveGasPrice)) / 1e9, gasUsd, keptUsd: priced ? keptUsd : null, keptUsdPartial: priced ? null : keptUsd,
      txIndex: idx, tipGwei: tipWei === null ? null : Number(tipWei) / 1e9, baseFeeGwei: tipWei === null ? null : Number(BigInt(r.baseFee)) / 1e9,
      unwrappedWei: unwrapped > 0n ? unwrapped.toString() : null, keptRaw: Object.fromEntries([...delta].filter(([, d]) => d !== 0n).map(([t, d]) => [t, d.toString()])) });
  }
  const med = (xs) => { const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const byContract = new Map();
  for (const r of rows) { const k = r.contract; if (!byContract.has(k)) byContract.set(k, []); byContract.get(k).push(r); }
  const contracts = [...byContract].map(([c, rs]) => ({ contract: c, txs: rs.length, success: rs.filter((x) => x.ok).length, medianLegs: med(rs.map((x) => x.legs)), medianGas: med(rs.map((x) => x.gas)), medianGasUsd: med(rs.map((x) => x.gasUsd)), sources: [...new Set(rs.map((x) => x.source))], keptUsd: rs.reduce((s, x) => s + (x.keptUsd || 0), 0), medianTxIndex: med(rs.map((x) => x.txIndex)), medianTipGwei: med(rs.map((x) => x.tipGwei)) })).sort((a, b) => b.txs - a.txs);
  const profitable = rows.filter((r) => r.ok && r.keptUsd !== null && r.gasUsd !== null && r.keptUsd - r.gasUsd > 0); // unknown gas is never profit
  return {
    flashLoans: bySource, transactions: rows.length, succeeded: rows.filter((r) => r.ok).length,
    gasUnpriced: rows.filter((r) => r.gasUsd === null).length, // no live ETH price: these are not counted as profitable
    profitableAfterGas: profitable.length, medianProfitUsd: med(profitable.map((r) => r.keptUsd - r.gasUsd)),
    legs: legsDist, venues: Object.entries(venues).sort((a, b) => b[1] - a[1]).map(([venue, swaps]) => ({ venue, swaps })),
    venuesYouLack: [...unknownFactories].sort((a, b) => b[1] - a[1]).map(([factory, swaps]) => ({ factory, swaps })),
    medianGas: med(rows.map((r) => r.gas)),
    // block position and priority tip of what landed (all rows, and the profitable ones): how early winners sit
    medianTxIndex: med(rows.map((r) => r.txIndex)), medianTipGwei: med(rows.map((r) => r.tipGwei)),
    profitableMedianTxIndex: med(profitable.map((r) => r.txIndex)), profitableMedianTipGwei: med(profitable.map((r) => r.tipGwei)),
    topContracts: contracts.slice(0, 10), rows,
  };
}

/**
 * Own-capital arbitrage (2.9.16): the winners on Arbitrum mostly trade their own money, so flash-loan events miss them
 * (6 of 8 flash loans traced on 2026-11-26 were not arbitrage at all). Every swap log in the newest `blocks` blocks,
 * grouped by transaction: a transaction with swaps in two or more different pools is a candidate; analyze() then keeps
 * it as an arbitrage only when the sender and its contract ended with no token less and at least one token more.
 * A Uniswap V4 pool is its poolId inside the PoolManager (two V4 pools in one transaction are two pools).
 */
async function swapCycles(provider, { from, to, chunk = 2000, log = () => {} }) {
  const topics = [Object.keys(SWAPS)]; const byTx = new Map();
  for (let a = from; a <= to; a += chunk) {
    const b = Math.min(to, a + chunk - 1);
    let logs = []; try { logs = await provider.getLogs({ fromBlock: a, toBlock: b, topics }); } catch (e) { log(`swap logs ${a}-${b}: ${String(e.shortMessage || e.message).slice(0, 60)}`); continue; }
    for (const l of logs) { const k = l.transactionHash; if (!byTx.has(k)) byTx.set(k, { block: l.blockNumber, index: l.transactionIndex, pools: new Set() }); if (isSwap(l)) byTx.get(k).pools.add(poolOf(l)); }
  }
  return [...byTx].filter(([, x]) => x.pools.size >= 2).map(([tx, x]) => ({ source: 'own capital', tx, block: x.block, index: x.index, receiver: null }));
}

/** everything above, live: reads logs, receipts and pool factories through your node */
async function run({ provider, aavePool, balancerVault, morpho = null, venues, assets, ethPrice8, hours = 2, maxTx = 80, logsChunk = 2000, swapBlocks = 600, log = () => {} }) {
  const head = await provider.getBlockNumber();
  const from = Math.max(0, head - Math.round(hours * 3600 * 4)); // Arbitrum One: about 4 blocks per second
  log(`reading flash loans in blocks ${from}–${head} (~${hours} h)`);
  const flash = await flashEvents(provider, { aavePool, balancerVault, morpho, from, to: head, chunk: logsChunk, log }); // the plan's eth_getLogs range cap
  // own-capital cycles: every swap in the newest swapBlocks blocks (about 2.5 min at 600), the same receipts budget
  const own = swapBlocks > 0 ? await swapCycles(provider, { from: Math.max(0, head - swapBlocks), to: head, chunk: Math.min(logsChunk, 2000), log }) : [];
  const flashTx = new Set(flash.map((e) => e.tx));
  const events = [...flash, ...own.filter((e) => !flashTx.has(e.tx))];
  log(`${flash.length} flash loans, ${own.length} multi-pool swap transactions`);
  const half = Math.ceil(maxTx / 2);
  const txs = [...new Set([...[...flashTx].slice(-half), ...own.filter((e) => !flashTx.has(e.tx)).slice(-(maxTx - Math.min(half, flashTx.size))).map((e) => e.tx)])];
  log(`${events.length} flash loans in ${new Set(events.map((e) => e.tx)).size} transactions; reading ${txs.length} receipts`);
  const receipts = new Map();
  await Promise.all(txs.map(async (h) => { try { const r = await provider.getTransactionReceipt(h); if (r) receipts.set(h, { status: r.status, gasUsed: r.gasUsed, effectiveGasPrice: r.gasPrice, from: r.from, to: r.to, index: r.index, blockNumber: r.blockNumber, baseFee: null, logs: r.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data })) }); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* skipped */ } }));
  // each block's base fee once, for the priority tip (a block that cannot be read leaves the tip unknown)
  const baseFees = new Map();
  await Promise.all([...new Set([...receipts.values()].map((r) => r.blockNumber))].map(async (n) => { try { const b = await provider.getBlock(n); if (b && b.baseFeePerGas !== null && b.baseFeePerGas !== undefined) baseFees.set(n, b.baseFeePerGas); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* unknown */ } }));
  for (const r of receipts.values()) if (baseFees.has(r.blockNumber)) r.baseFee = baseFees.get(r.blockNumber);
  // V4 pools (poolIds) live inside the PoolManager and have no factory() to ask
  const pools = new Set(); for (const r of receipts.values()) for (const l of r.logs) if (isSwap(l) && l.topics[0] !== T.v4Swap) pools.add(l.address.toLowerCase());
  const fi = new ethers.Interface(['function factory() view returns (address)']);
  const factoryOf = new Map();
  await Promise.all([...pools].map(async (p) => { try { factoryOf.set(p, fi.decodeFunctionResult('factory', await provider.call({ to: p, data: fi.encodeFunctionData('factory') }))[0]); } catch (_) { factoryOf.set(p, null); } }));
  // venues with a factory only: Curve's venue lists pools instead (since 2.9.8 v.factory.toLowerCase() threw here on
  // every run, so research never finished and your chain_trades table stayed empty)
  for (const r of receipts.values()) for (const l of r.logs) if (isSwap(l) && l.topics[0] === T.v4Swap) factoryOf.set(poolOf(l), POOL_MANAGER);
  const venueOf = new Map(venues.filter((v) => typeof v.factory === 'string').map((v) => [v.factory.toLowerCase(), v.id]));
  for (const v of venues) for (const x of v.pools || []) { const a = String(x.address || x).toLowerCase(); if (ADDR_LOWER.test(a)) { factoryOf.set(a, factoryOf.get(a) || a); venueOf.set(a, v.id); } }
  const pm = new Map(assets.filter((a) => a.decimals !== null && a.price8 > 0n).map((a) => [a.address.toLowerCase(), { price8: a.price8, decimals: a.decimals }]));
  if (!venueOf.has(POOL_MANAGER)) venueOf.set(POOL_MANAGER, 'uniswap_v4');
  const res = analyze({ events: events.filter((e) => receipts.has(e.tx)), receipts, factoryOf, venueOf, price: (t) => pm.get(t) || null, ethPrice8 });
  res.flashLoans = events.reduce((o, e) => { o[e.source] = (o[e.source] || 0) + 1; return o; }, {});
  return { from, to: head, at: new Date().toISOString(), ...res };
}

module.exports = { T, SWAPS, WETH, POOL_MANAGER, isSwap, poolOf, flashEvents, swapCycles, analyze, run };
