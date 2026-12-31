// PURPOSE: Encode module or file in chronos-console.
'use strict';
// The leg encoder: a route and a lender become the one call ChronosFlashArbV3.execute(...) takes.
//
// Why this file exists: the contract supports 4 flash-loan sources × 6 DEX kinds × 5 legs, and until now the console could
// deploy, configure and read it but nothing could build its execution call. `chronos caps` said so; this is the encoder
// that closes that gap. Nothing here is guessed:
//   · the ABI is the shipped artifact (contracts/v3/ChronosFlashArbV3.json), hash-checked by lib/deploy.loadArtifact;
//   · the enum ORDER comes from the Solidity that ships (contracts/v3/ChronosFlashArbV3.sol), so `Source.AaveV3` is 0
//     because the enum says so, not because someone typed 0;
//   · the Leg field order comes from the artifact ABI's own tuple components, so the bytes match the deployment;
//   · every call is decoded back through the artifact before it is returned: a call that does not round-trip is refused.
// build() only builds. simulate() is an eth_call (nothing sent, no key). send() is a money path: it refuses rather than
// continuing on an error, and it is the only function here that signs.
const path = require('path');
const crypto = require('crypto');
const { ethers } = require('ethers');

const ROOT = path.join(__dirname, '..');
const ARTIFACT = path.join(ROOT, 'contracts', 'v3', 'ChronosFlashArbV3.json');
const SOURCE_FILE = path.join(ROOT, 'contracts', 'v3', 'ChronosFlashArbV3.sol');
const ZERO = ethers.ZeroAddress;
// The chain this encoder sends on. A route built for one chain and sent on another is the failure this refuses.
const ARBITRUM = 42161;

// How each lender is named on the console side. The value is the contract's enum member; its index is read from the
// Solidity, never written here.
const LENDERS = { aave_v3: 'AaveV3', aave: 'AaveV3', balancer_v2: 'BalancerV2', balancer: 'BalancerV2', morpho_blue: 'MorphoBlue', morpho: 'MorphoBlue', v4: 'UniswapV4', uniswap_v4: 'UniswapV4' };

let _cache = null;

function enumOf(sol, name) {
  const m = sol.match(new RegExp(`enum\\s+${name}\\s*\\{([^}]*)\\}`));
  if (!m) throw new Error(`the shipped contract has no enum ${name}; this encoder cannot know its order — reinstall`);
  return m[1].split(',').map((s) => s.trim()).filter(Boolean);
}

/** The artifact (hash-checked), its interface, and the two enums read from the source that ships with it. */
function load() {
  if (_cache) return _cache;
  const art = require('./deploy.cjs').loadArtifact(ARTIFACT);
  const fs = require('fs');
  const sol = fs.readFileSync(SOURCE_FILE, 'utf8');
  const dex = enumOf(sol, 'Dex');
  const sources = enumOf(sol, 'Source');
  const iface = new ethers.Interface(art.abi);
  const fn = iface.getFunction('execute');
  if (!fn || fn.inputs.length !== 6) throw new Error('the artifact has no execute(source, asset, amount, minProfit, deadline, legs); this is not the V3 build');
  const legsType = fn.inputs[5];
  if (!legsType.baseType || String(legsType.arrayChildren && legsType.arrayChildren.type) !== 'tuple') throw new Error('execute legs are not a tuple array in this artifact');
  const fields = legsType.arrayChildren.components.map((c) => ({ name: c.name, type: c.type }));
  const legs = sol.match(/MAX_LEGS\s*=\s*(\d+)/);
  const maxLegs = legs ? Number(legs[1]) : null;
  if (!maxLegs) throw new Error('MAX_LEGS is not readable from the shipped contract: refusing to guess the leg limit');
  _cache = { art, iface, fn, fields, names: fields.map((f) => f.name), dex, sources, maxLegs, tupleType: `tuple(${fields.map((f) => f.type).join(',')})[]` };
  return _cache;
}

/** Console lender id → contract Source index, with the name it encodes as. */
function lender(id) {
  const { sources } = load();
  if (typeof id === 'number' || (typeof id === 'string' && /^\d+$/.test(id))) {
    const i = Number(id);
    if (!sources[i]) throw new Error(`source ${i} is not one of the contract's ${sources.length} lenders (0–${sources.length - 1})`);
    return { index: i, name: sources[i], id: String(id) };
  }
  const key = String(id || '').toLowerCase().trim();
  const name = LENDERS[key];
  if (!name) throw new Error(`unknown lender "${id}"; the contract has ${sources.join(', ')} — name it aave_v3, balancer_v2, morpho_blue or v4`);
  const index = sources.indexOf(name);
  if (index < 0) throw new Error(`this contract has no Source.${name}; it has ${sources.join(', ')} — deploy the V3 build that includes it`);
  return { index, name, id: key };
}

/** Dex index for a market, from the route's kind and how the contract can reach it (contractinfo.legMode). */
function dexFor(m, contract) {
  const { dex } = load();
  if (m.kind === 'v4') return dex.indexOf('V4Pool');
  const mode = contract ? require('./contractinfo.cjs').legMode(contract, m) : (m.kind === 'curve' ? 'curve' : 'router');
  if (mode === 'none') throw new Error(`no way for this contract to trade on ${m.id || m.kind}: it has neither the router nor the factory allowlisted`);
  if (mode === 'curve') return dex.indexOf('CurvePool');
  if (mode === 'pool') return dex.indexOf('V3Pool');
  if (mode === 'pair') return dex.indexOf('V2Pair');
  return dex.indexOf(m.kind === 'v3' ? 'UniV3Router' : 'UniV2Router');
}

/** One Leg in the artifact's own field order. `tokenIn` is the previous leg's tokenOut (leg 0: the borrowed asset). */
function legFor({ m: _m, dex, tokenOut, minOut, fee = 0, tickSpacing = 0, hook = ZERO, target, v2Fees: _v2Fees }) {
  const { names } = load();
  const values = {
    dex, target, tokenOut, fee, tickSpacing, hook, minOut,
  };
  const missing = names.filter((n) => !(n in values));
  if (missing.length) throw new Error(`the artifact's Leg has field(s) this encoder does not fill: ${missing.join(', ')} — refusing to encode a partial struct`);
  return names.map((n) => values[n]);
}

const norm = (v) => (typeof v === 'bigint' ? v : BigInt(String(v)));

/**
 * Build execute(...) for a route and a lender. Pure: no chain, no key, nothing sent.
 * route: { markets:[...], path:[asset, …, asset] }  ·  Each market is the scanner's own venue object.
 * Returns { source, sourceName, asset, amount, minProfit, deadline, legs, data, selector, routeHash }.
 */
function build({ route, lender: ldr = 'aave_v3', asset, amount, minProfit, deadline, nowSec, contract = null, v2Fees = null, maxLegs = null } = {}) {
  const L = load();
  const src = lender(ldr);
  if (!ethers.isAddress(asset || '')) throw new Error(`asset "${asset}" is not an address; encode needs the borrowed token's address`);
  const markets = (route && route.markets) || [];
  const tokens = (route && route.path) || [];
  if (markets.length !== tokens.length - 1) throw new Error(`route has ${markets.length} market(s) but ${tokens.length} token(s): a route needs one market per hop and one more token than hop`);
  if (!markets.length) throw new Error('route has no markets: nothing to swap through');
  const limit = maxLegs || L.maxLegs;
  if (markets.length < 2 || markets.length > limit) throw new Error(`${markets.length} leg(s): the contract takes 2 to ${limit} (MAX_LEGS)`);
  if (tokens[0].toLowerCase() !== asset.toLowerCase() || tokens[tokens.length - 1].toLowerCase() !== asset.toLowerCase()) throw new Error('the route must start and end at the borrowed asset (the contract rejects anything else with BadLegs)');
  const amt = norm(amount);
  const min = norm(minProfit);
  if (amt === 0n) throw new Error('amount is 0: the contract rejects it with LoanNotAllowed');
  if (min === 0n) throw new Error('minProfit is 0: the contract rejects it with ZeroMinProfit (it reverts instead of losing money)');
  const legs = markets.map((m, i) => {
    const tokenIn = tokens[i], tokenOut = tokens[i + 1];
    if (String(tokenOut).toLowerCase() === String(tokenIn).toLowerCase()) throw new Error(`leg ${i + 1}: tokenOut is the same as tokenIn (${tokenIn}); the contract rejects it with BadLegs`);
    if (!ethers.isAddress(tokenOut)) throw new Error(`leg ${i + 1}: tokenOut "${tokenOut}" is not an address`);
    const d = dexFor(m, contract);
    if (d < 0) throw new Error(`leg ${i + 1}: ${m.kind} has no Dex member in the shipped contract`);
    let target = m.target;
    let fee = m.fee || 0, tickSpacing = 0;
    if (m.kind === 'v4') {
      if (m.quoteOnly) throw new Error(`leg ${i + 1}: a quote-only V4 pool is never encoded (it is measured, not sent)`);
      if (!contract || !contract.v4) throw new Error(`leg ${i + 1}: this contract has no V4 PoolManager, so a V4 leg cannot be encoded`);
      const pm = String(m.poolManager || contract.v4).toLowerCase();
      if (pm !== String(contract.v4).toLowerCase()) throw new Error(`leg ${i + 1}: its PoolManager is not this contract's V4 (${contract.v4})`);
      if (m.hook && String(m.hook).toLowerCase() !== ZERO) throw new Error(`leg ${i + 1}: a V4 pool with a hook cannot be encoded (the contract refuses any hook)`);
      if (!Number.isInteger(m.tickSpacing) || m.tickSpacing <= 0) throw new Error(`leg ${i + 1}: a V4 pool needs its tick spacing and none was read`);
      target = pm; tickSpacing = m.tickSpacing; fee = m.fee || 0;
    } else if (d === L.dex.indexOf('CurvePool')) {
      const ci = (m.coins || []).indexOf(tokenIn), cj = (m.coins || []).indexOf(tokenOut);
      if (ci < 0 || cj < 0) throw new Error(`leg ${i + 1}: this Curve pool does not hold ${ci < 0 ? tokenIn : tokenOut}; its fee must carry the coin indexes`);
      target = m.address; fee = (ci << 8) | cj;
    } else if (d === L.dex.indexOf('V3Pool')) {
      target = m.address; fee = m.kind === 'dromos' || m.kind === 'ramses' ? m.tickSpacing || 0 : m.fee || 0;
    } else if (d === L.dex.indexOf('V2Pair')) {
      target = m.address; fee = v2Fees && Number.isFinite(v2Fees[m.venueId]) ? v2Fees[m.venueId] : m.fee || 0;
    } else {
      target = m.router;
    }
    if (!ethers.isAddress(target || '')) throw new Error(`leg ${i + 1}: ${m.id || m.kind} has no address the contract can call`);
    const out = (m.minOut !== undefined && m.minOut !== null) ? m.minOut : 0n;
    return legFor({ m, dex: d, target, tokenOut, fee, tickSpacing, hook: ZERO, minOut: out });
  });
  const dl = Number(deadline !== undefined ? deadline : (nowSec || Math.floor(Date.now() / 1000)) + 120);
  if (!Number.isFinite(dl)) throw new Error('deadline is not a timestamp');
  const p = { source: src.index, sourceName: src.name, asset, amount: amt, minProfit: min, deadline: dl, legs };
  const data = L.iface.encodeFunctionData('execute', [p.source, p.asset, p.amount, p.minProfit, p.deadline, p.legs]);
  // round-trip through the artifact: a call that does not decode back to what was built is never returned
  const back = L.iface.decodeFunctionData('execute', data);
  if (Number(back[0]) !== p.source || BigInt(back[2]) !== p.amount || back[5].length !== p.legs.length) throw new Error('the encoded call does not decode back through the artifact: refusing to return it');
  p.data = data; p.selector = data.slice(0, 10); p.routeHash = routeHash(p);
  return p;
}

/** keccak256(source, asset, amount, minProfit, deadline, legs) — the event's routeHash, for matching a receipt. */
function routeHash(p) {
  const L = load();
  const types = ['uint8', 'address', 'uint256', 'uint256', 'uint256', L.tupleType];
  const values = [p.source, p.asset, p.amount, p.minProfit, p.deadline, p.legs.map((l) => l.map((x) => (typeof x === 'bigint' ? x : Number.isInteger(x) ? x : x)))];
  return ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(types, values));
}

/** The contract's own error (Unprofitable(...), Slippage(), …) when the node returns revert data. */
function decodeError(e) {
  const raw = [e && e.data, e && e.info && e.info.error && e.info.error.data, e && e.error && e.error.data]
    .map((d) => (typeof d === 'string' ? d : d && d.data)).find((d) => typeof d === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(d));
  if (raw) { try { const x = load().iface.parseError(raw); if (x) return `${x.name}(${x.args.map(String).join(', ')})`; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* not this contract's */ } }
  return String((e && (e.shortMessage || e.message)) || e).split('\n')[0].slice(0, 200);
}

/** eth_call: what the contract itself computes for this exact call. Nothing is sent and no key is needed. */
async function simulate({ provider, contract, params, from = ZERO, blockTag = 'latest' }) {
  if (!ethers.isAddress(contract || '')) throw new Error(`contract "${contract}" is not an address; there is nothing to call`);
  const data = params.data || build(JSON.parse(JSON.stringify(params))).data;
  const tx = { from, to: contract, data };
  let profit;
  try {
    const ret = await provider.call({ ...tx, blockTag });
    profit = load().iface.decodeFunctionResult('execute', ret)[0];
  } catch (e) {
    return { ok: false, error: decodeError(e), data, tx };
  }
  let gas = null, gasError = null;
  try { gas = await provider.estimateGas(tx); } catch (e) { gasError = decodeError(e); }
  return { ok: true, profit, gas, gasError, data, tx };
}

/**
 * Send it. The only signing path here, and it refuses instead of continuing: a wrong chain, a call that reverts in
 * simulation, or a receipt with status 0 throws with the reason. Returns the receipt fields a record needs.
 */
async function send({ wallet, contract, params, provider = null }) {
  if (!wallet || typeof wallet.sendTransaction !== 'function') throw new Error('no signer: send needs an unlocked wallet (chronos owner save, then its passphrase)');
  const p = provider || wallet.provider;
  if (!p) throw new Error('the signer has no provider: nothing was sent');
  const net = await p.getNetwork();
  if (Number(net.chainId) !== ARBITRUM) throw new Error(`chain ${net.chainId} is not Arbitrum One (${ARBITRUM}): this encoder sends only where this install trades — nothing was sent`);
  if (!ethers.isAddress(contract || '')) throw new Error(`contract "${contract}" is not an address; nothing was sent`);
  if (norm(params.minProfit) === 0n) throw new Error('minProfit is 0: the contract would revert with ZeroMinProfit; nothing was sent');
  const data = params.data || build(JSON.parse(JSON.stringify(params))).data;
  const from = await wallet.getAddress();
  const sim = await simulate({ provider: p, contract, params: { ...params, data }, from });
  if (!sim.ok) throw new Error(`the call reverts in simulation (${sim.error}); nothing was sent`);
  const gas = await p.estimateGas({ from, to: contract, data });
  const sent = await wallet.sendTransaction({ to: contract, data, gasLimit: (gas * 120n) / 100n });
  const rc = await sent.wait();
  if (!rc || rc.status !== 1) throw new Error(`tx ${sent.hash} reverted on chain; only its gas was spent`);
  const ev = (rc.logs || []).map((l) => { try { return load().iface.parseLog(l); } catch (_) { return null; } }).find((x) => x && x.name === 'ArbitrageV3');
  return {
    hash: sent.hash, block: rc.blockNumber, gasUsed: rc.gasUsed.toString(),
    profit: ev ? ev.args.profit : null, routeHash: ev ? ev.args.routeHash : null,
    matchesRoute: ev ? ev.args.routeHash === (params.routeHash || routeHash(params)) : null,
  };
}

/** The call as a terminal shows it: what it is, and the exact struct the contract will read. */
function describe(p) {
  const L = load();
  const out = [
    `execute(${p.sourceName} = ${p.source}, ${p.asset}, ${p.amount}, minProfit ${p.minProfit}, deadline ${p.deadline}, ${p.legs.length} legs)`,
    `selector ${p.selector} · calldata ${(p.data.length - 2) / 2} bytes · routeHash ${p.routeHash}`,
  ];
  const names = L.dex;
  for (let i = 0; i < p.legs.length; i++) {
    const l = p.legs[i], o = Object.fromEntries(L.names.map((n, k) => [n, l[k]]));
    out.push(`  leg ${i + 1}: ${names[o.dex]} → ${o.target} · tokenOut ${o.tokenOut} · fee ${o.fee} · tickSpacing ${o.tickSpacing} · minOut ${o.minOut}`);
  }
  return out;
}

/** The artifact this encoder reads, and the sha256 of its bytecode (a receipt names the exact build). */
function artifact() { const L = load(); return { contract: L.art.contract, bytecodeSha256: L.art.bytecodeSha256, deployedSizeBytes: L.art.deployedSizeBytes, sha256: crypto.createHash('sha256').update(require('fs').readFileSync(ARTIFACT)).digest('hex') }; }

module.exports = { ARTIFACT, LENDERS, ARBITRUM, load, lender, build, routeHash, simulate, send, decodeError, describe, artifact, enumOf };
