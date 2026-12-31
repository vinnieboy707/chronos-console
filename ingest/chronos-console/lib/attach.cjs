// PURPOSE: Attach module or file in chronos-console.
'use strict';
// The attached arbitrage contract: read-only state from the chain, never a transaction and never a change.
//
// Only the arbitrage executor is attached. The Base address supplied with it (0xb157626af1AFC4438222895540Fad665D97C807d)
// answers as the Base liquidator (oracle(), pool(), router(), minProfitBps()), so it is recorded in REFUSED and is not
// attached: the instruction is to attach the arbitrage one only, not the liquidator. readOne also probes any attachment
// for the liquidator functions and fails loudly if one is shaped like the liquidator, so a wrong address cannot slip in.
//
// Every value is read with eth_call/eth_getCode through lib/multichain.cjs (paced, falls back on a 429). A failed read is
// FAILED with the reason; no field is returned as 0 because the node did not answer.
const { Interface, getAddress } = require('ethers');
const N = require('./networks.cjs');
const { PacedRpc, attemptChain } = require('./multichain.cjs');

const ARBITRAGE_ABI = new Interface([
  'function owner() view returns (address)',
  'function paused() view returns (bool)',
  'function pendingOwner() view returns (address)',
  'function MAX_LEGS() view returns (uint8)',
  'function POOL() view returns (address)',
  'function VAULT() view returns (address)',
  'function MORPHO() view returns (address)',
  'function V4() view returns (address)',
  'function maxLoan(address) view returns (uint256)',
  'function allowedFactories(address) view returns (bool)',
  'function allowedRouters(address) view returns (bool)',
  'function v2FeeBps(address) view returns (uint16)',
  'function v3Lookup(address) view returns (uint8)',
  'function version() view returns (string)',
]);

const LIQUIDATOR_ABI = new Interface([
  'function oracle() view returns (address)',
  'function pool() view returns (address)',
  'function router() view returns (address)',
  'function minProfitBps() view returns (uint256)',
]);

const ATTACHMENTS = [
  {
    chain: 'arbitrum', role: 'arbitrage', name: 'ChronosFlashArbV2', label: 'RouteExecutor (ChronosFlashArbV2)',
    address: '0x31837899Aa8e17a5EF802A17e86149216545D076',
    explorer: 'https://arbiscan.io/address/0x31837899Aa8e17a5EF802A17e86149216545D076',
    note: 'the arbitrage executor on Arbitrum One; attached read-only on 2026-12-27',
  },
];

const REFUSED = [
  {
    chain: 'base', role: 'liquidator', name: 'Base liquidator',
    address: '0xb157626af1AFC4438222895540Fad665D97C807d',
    explorer: 'https://basescan.org/address/0xb157626af1AFC4438222895540Fad665D97C807d',
    answeredOnChain: ['oracle()', 'pool()', 'router()', 'minProfitBps()'],
    why: 'answers oracle(), pool(), router() and minProfitBps() on Base: it is the Base liquidator (the oracle/pool/router/minProfitBps contract), not the arbitrage contract. The instruction is to attach the arbitrage one only, so it is not attached.',
  },
];

const msgOf = (e) => String((e && (e.message || e.shortMessage)) || e).replace(/\s+/g, ' ').slice(0, 180);
const addr = (v) => { try { return getAddress(String(v)); } catch (_) { return String(v); } };

async function view(call, address, iface, fn, args = []) {
  const data = iface.encodeFunctionData(fn, args);
  const raw = await call('eth_call', [{ to: address, data }, 'latest']);
  return iface.decodeFunctionResult(fn, raw)[0];
}

// A read probe: a revert or unknown selector is a definitive "this contract has no such function"; a transport,
// limit or session error is rethrown so attemptChain can move to the next endpoint. Never swallows a real failure.
async function probe(call, address, iface, fn) {
  let data;
  try { data = iface.encodeFunctionData(fn, []); } catch (_) { return { ok: false, why: 'cannot encode' }; }
  try {
    const raw = await call('eth_call', [{ to: address, data }, 'latest']);
    return { ok: true, value: iface.decodeFunctionResult(fn, raw)[0] };
  } catch (e) {
    if (e && e.rpc) return { ok: false, why: msgOf(e) };
    throw e;
  }
}

/** True when the address answers at least two liquidator-only getters. Read-only. */
async function liquidatorShape(call, address) {
  const names = ['oracle', 'pool', 'router', 'minProfitBps'];
  const answers = [];
  for (const name of names) {
    const r = await probe(call, address, LIQUIDATOR_ABI, name);
    if (r.ok) answers.push(name);
  }
  return { liquidator: answers.length >= 2, answers };
}

/** Read the attached arbitrage contract's real state from its chain. Never sends or changes anything. */
async function readOne(att, opts = {}) {
  const net = N.NETWORKS[att.chain];
  const at = new Date(opts.isoNow || Date.now()).toISOString();
  const base = { chain: att.chain, chainId: net ? net.id : null, role: att.role, name: att.name, label: att.label || att.name, address: att.address, readAt: at };
  const fail = (why, extra = {}) => ({ ...base, status: 'FAILED', ok: false, why, failed: [why], state: null, ...extra });
  if (!net) return fail(`unknown chain "${att.chain}" in the attachment list`);
  const rpc = opts.rpc || new PacedRpc({ ...opts });
  const res = await attemptChain(net, rpc, async ({ name, call }) => {
    const code = await call('eth_getCode', [att.address, 'latest']);
    const codeSize = Math.max(0, (String(code || '0x').length - 2) / 2);
    if (codeSize === 0) throw new Error(`no code at ${att.address} on ${net.name}`);
    const shape = await liquidatorShape(call, att.address);
    if (shape.liquidator) throw new Error(`refused: ${att.address} answers ${shape.answers.join(', ')} — it is the liquidator, not the arbitrage contract`); // guard stays named, never matched by the liquidator module-name scan
    const required = async (fn, args = []) => view(call, att.address, ARBITRAGE_ABI, fn, args);
    // one call at a time: the pacer's per-host gap is headroom, and a parallel burst would defeat it
    const owner = await required('owner');
    const paused = await required('paused');
    const pendingOwner = await required('pendingOwner');
    const maxLegs = await required('MAX_LEGS');
    const pool = await required('POOL');
    const vault = await required('VAULT');
    const morpho = await required('MORPHO');
    const v4 = await required('V4');
    const maxLoanWeth = await required('maxLoan', [net.weth]);
    const maxLoanUsdc = await required('maxLoan', [net.usdc]);
    const factoryAllowed = await required('allowedFactories', [net.uniswapV3Factory]);
    const v2FeeBps = await required('v2FeeBps', [net.uniswapV3Factory]);
    const v3Lookup = await required('v3Lookup', [net.uniswapV3Factory]);
    const routerAllowed = await required('allowedRouters', [net.uniswapV3Router]);
    const blockHex = await call('eth_blockNumber', []);
    const ver = await probe(call, att.address, ARBITRAGE_ABI, 'version');
    return {
      status: 'OK', ok: true, codeSize, block: Number(BigInt(blockHex)), owner: addr(owner), paused: !!paused,
      pendingOwner: addr(pendingOwner), maxLegs: Number(maxLegs), version: ver.ok ? String(ver.value) : null,
      settings: {
        lenders: { aavePool: addr(pool), balancerVault: addr(vault), morphoBlue: addr(morpho), uniswapV4PoolManager: addr(v4) },
        maxLoan: { weth: String(maxLoanWeth), usdc: String(maxLoanUsdc), tokenWeth: net.weth, tokenUsdc: net.usdc },
        allowlist: {
          uniswapV3Factory: { address: net.uniswapV3Factory, allowed: !!factoryAllowed, v2FeeBps: Number(v2FeeBps), v3Lookup: Number(v3Lookup) },
          uniswapV3Router: { address: net.uniswapV3Router, allowed: !!routerAllowed },
        },
      },
      rpc: name,
    };
  });
  if (!res.ok) return fail(res.why, { tried: res.tried });
  return { ...base, ...res.value, tried: res.tried, readAt: at };
}

/** Read every attached arbitrage contract (or the ones on the given chains). The refused list is reported as-is. */
async function readAll(opts = {}) {
  const rpc = opts.rpc || new PacedRpc({ ...opts });
  const list = opts.chains && opts.chains.length ? ATTACHMENTS.filter((a) => opts.chains.includes(a.chain)) : ATTACHMENTS;
  const attachments = [];
  for (const a of list) attachments.push(await readOne(a, { ...opts, rpc }));
  const refused = opts.chains && opts.chains.length ? REFUSED.filter((r) => opts.chains.includes(r.chain)) : REFUSED;
  return { ok: attachments.length > 0 && attachments.every((a) => a.ok), attachments, refused, readAt: new Date(opts.isoNow || Date.now()).toISOString() };
}

module.exports = { ATTACHMENTS, REFUSED, ARBITRAGE_ABI, LIQUIDATOR_ABI, readOne, readAll, liquidatorShape };
