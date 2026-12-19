'use strict';
// The chains this console knows, and what it can honestly say about each.
//
// Arbitrum One is the chain this install trades on: its contract is deployed, its venues are wired and every money path
// in the console is built for it. Base and Optimism are registered here with the addresses of the shared infrastructure
// (Aave V3, Balancer V2 vault, Uniswap V3, Morpho Blue, WETH) so the console can SEE them — but a chain is only
// tradeable once a ChronosFlashArb contract is deployed there, and none is. `deployed: false` is what every caller
// must check before quoting or sending; it is never inferred from "the RPC answered".
//
// Nothing here is taken on trust: `verify()` asks the chain itself for its id and for code at each address, so a wrong
// or dead address comes back as a failed check with the name of the contract, not as a working venue.
const { ethers } = require('ethers');
const PR = require('./providers.cjs');

// Keyless public endpoints per chain, measured from this repository's host on 2026-12-05 (the probe is recorded in
// POLICIES.md §27). Every entry says what it really answered, so a fallback is a known quantity and not a hope:
//   · logsBlocks — the widest eth_getLogs range that endpoint answered for an address-filtered query. A wider range is
//     REFUSED (dRPC: "ranges over 100 blocks are not supported on free plan"; PublicNode Arbitrum: "Archive requests
//     require a personal token"), so the reader chunks to it instead of discovering the limit as a mysterious failure.
//     0 means "not a log endpoint": it is used for head and eth_call only and the log reader moves past it.
//   · answers: false — measured as not answering at all from this host. It is still listed (the refusal is a fact worth
//     keeping) but it is never asked, so a scan does not pay a timeout for a known-dead endpoint.
//   · note — what it refused, in its own words, so `chronos nodes`/`verify-real` repeat the fact rather than a guess.
//   · needsKey — its keyless path now demands a key (Ankr, measured: -32000 "You must authenticate your request"); it
//     is kept so the refusal is named, and used only when the matching env url is set.
//   · caps (2.17.x free endpoints, read 2026-12-19) — what else the endpoint is for: ws (a keyless websocket url or
//     null), batch (largest JSON-RPC batch, null = not published), perSec / perDay (the published keyless rate, null =
//     none published: lib/apipace.cjs DEFAULT gap applies), source (where the numbers were read) and measured (the day
//     the endpoint was asked from a real host, or null: the sandbox that added it could not reach it, so verify-real
//     public-fallbacks on the owner's device is the proof). lib/endpoints.cjs routes each data type by these fields.
//   · Send-only endpoints (the Arbitrum and Base sequencers) are NOT here: they take eth_sendRawTransaction only, so a
//     read routed to one would be refused. lib/endpoints.cjs SEND_ONLY names them and keeps them out of every read.
// Blockscout is deliberately NOT here: it is an index, not a node (no eth_call), so it can carry lookups and the
// independent witness but never a chain read that needs eth_call. lib/blockscout.cjs owns that list.
const PUBLIC_RPCS = {
  42161: [
    { name: 'Arbitrum sequencer', url: 'https://arb1.arbitrum.io/rpc', logsBlocks: 10000, note: 'results capped at 10,000 logs per query ("logs matched by query exceeds limit of 10000")', ws: null, batch: null, perSec: null, perDay: null, measured: '2026-12-05', source: 'docs.arbitrum.io/build-decentralized-apps/reference/node-providers (read 2026-12-19): "do not support WebSocket", "No uptime, latency, or rate-limit guarantees"' },
    // PublicNode answered an address-filtered 100-block eth_getLogs on 2026-12-05, but the research module was then
    // answered HTTP 403 on eth_getLogs here: a log read is never routed to it again (0), head and eth_call still are.
    { name: 'PublicNode', url: 'https://arbitrum-one.publicnode.com', logsBlocks: 0, note: 'eth_getLogs refused: HTTP 403 to the research module (after a 100-block address-filtered range answered on 2026-12-05; wider ranges need a personal archive token, -32701 without an address), so it carries head and eth_call only', ws: null, batch: null, perSec: null, perDay: null, measured: '2026-12-05', source: 'lib/providers.cjs publicnode (no published rate)' },
    { name: 'dRPC', url: 'https://arbitrum.drpc.org', logsBlocks: 100, note: 'free plan: eth_getLogs ranges over 100 blocks are refused', ws: null, batch: 3, perSec: 25, perDay: null, measured: '2026-12-05', source: 'drpc.org/docs/howitworks/ratelimiting (free 25 RPS, batch 3, 2 s timeout)' },
    { name: 'LlamaRPC', url: 'https://arbitrum.llamarpc.com', logsBlocks: 0, answers: false, note: 'did not answer from the measuring host on 2026-12-05 (TLS connection closed), so it is listed and named but never asked: verify-real prints it on every run', ws: null, batch: null, perSec: null, perDay: null, measured: '2026-12-05', source: 'measured' },
    { name: 'Ankr', url: 'https://rpc.ankr.com/arbitrum', logsBlocks: 100, needsKey: true, keyEnv: ['ANKR_ARB_URL', 'ANKR_API_KEY'], note: 'keyless calls refused: -32000 "You must authenticate your request with an API key" (2026-12-05)', ws: null, batch: 10, perSec: 30, perDay: null, measured: '2026-12-05', source: 'ankr.com/docs/rpc-service/service-plans' },
  ],
  8453: [
    { name: 'Base (base.org)', url: 'https://mainnet.base.org', logsBlocks: 0, note: 'answers head and eth_call, but refuses eth_getLogs with -32011 "request limit reached" (measured 2026-12-05): the log reader uses the next endpoint, so a logs read never burns requests here; no debug, trace or txpool namespaces (docs.base.org)', ws: null, batch: null, perSec: null, perDay: null, measured: '2026-12-05', source: 'docs.base.org/base-chain/quickstart/connecting-to-base (read 2026-12-19): "free, rate limited, and best effort", read-request limit lowered 2026-10-08' },
    { name: 'PublicNode', url: 'https://base-rpc.publicnode.com', logsBlocks: 10000, note: 'a logs query must name an address (-32701); up to 10,000 blocks answered', ws: null, batch: null, perSec: null, perDay: null, measured: '2026-12-05', source: 'measured; no published rate' },
    { name: 'dRPC', url: 'https://base.drpc.org', logsBlocks: 100, note: 'dRPC free terms (all chains): eth_getLogs ranges over 100 blocks are refused, batches of 3', ws: null, batch: 3, perSec: 25, perDay: null, measured: null, source: 'drpc.org/docs/howitworks/ratelimiting (free 25 RPS, 50M CU per 30 days, batch 3)' },
  ],
  // Ethereum is a read-only chain here (chronos balances, explorer witnesses): READ_CHAINS.ethereum, never resolve().
  1: [
    { name: 'PublicNode', url: 'https://ethereum-rpc.publicnode.com', logsBlocks: 5000, note: 'no published cap; a 5,000-block WETH query answered in a third-party test (chainstack.com, 2026-12-02)', ws: 'wss://ethereum-rpc.publicnode.com', batch: null, perSec: null, perDay: null, measured: null, source: 'chainstack.com/learn/compare/free-ethereum-rpc (read 2026-12-19; tested 2026-12-02, re-checked 2026-12-16)' },
    { name: 'dRPC', url: 'https://eth.drpc.org', logsBlocks: 100, note: 'free plan: eth_getLogs ranges over 100 blocks refused; batches of 3', ws: null, batch: 3, perSec: 25, perDay: null, measured: null, source: 'drpc.org/docs/howitworks/ratelimiting; chainstack.com/learn/compare/free-ethereum-rpc' },
    { name: '1RPC', url: 'https://1rpc.io/eth', logsBlocks: 50, note: 'public tier 200 requests a day, 50-block logs, no websocket (WSS handshake refused with HTTP 400)', ws: null, batch: null, perSec: null, perDay: 200, measured: null, source: 'chainstack.com/learn/compare/free-ethereum-rpc (read 2026-12-19)' },
    { name: 'LlamaRPC', url: 'https://eth.llamarpc.com', logsBlocks: 0, answers: false, note: 'did not answer: HTTP 525 on every call (chainstack.com test, 2026-12-02), so it is named but never asked', ws: null, batch: null, perSec: null, perDay: null, measured: null, source: 'chainstack.com/learn/compare/free-ethereum-rpc' },
  ],
};

const A = {
  arbitrum: {
    name: 'Arbitrum One', id: 42161, native: 'ETH', explorer: 'https://arbiscan.io',
    rpcEnv: ['ARB_RPC_URL', 'ARBITRUM_RPC_URL'], publicRpc: 'https://arb1.arbitrum.io/rpc', publicRpcs: PUBLIC_RPCS[42161],
    aavePool: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
    balancerVault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8',
    uniswapV3Factory: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
    uniswapV3Router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
    morphoBlue: '0x6c247b1F6182318877311737BaC0844bAa518F5e',
    weth: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
    deployed: true, deployEnv: 'CHRONOS_FLASH_ARB_ADDRESS',
  },
  base: {
    name: 'Base', id: 8453, native: 'ETH', explorer: 'https://basescan.org',
    rpcEnv: ['BASE_RPC_URL'], publicRpc: 'https://mainnet.base.org', publicRpcs: PUBLIC_RPCS[8453],
    aavePool: '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5',
    balancerVault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8',
    uniswapV3Factory: '0x33128a8fC17869897dcE68Ed026d694621f6FDfD',
    uniswapV3Router: '0x2626664c2603336E57B271c5C0b26F421741e481',
    morphoBlue: '0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb',
    weth: '0x4200000000000000000000000000000000000006',
    deployed: false, deployEnv: 'CHRONOS_FLASH_BASE_ADDRESS',
  },
  optimism: {
    name: 'OP Mainnet', id: 10, native: 'ETH', explorer: 'https://optimistic.etherscan.io',
    rpcEnv: ['OP_RPC_URL', 'OPTIMISM_RPC_URL'], publicRpc: 'https://mainnet.optimism.io',
    // no keyless fallbacks measured for OP Mainnet: none are claimed (an untested endpoint in a failover list is a
    // guess). `fallbackRpcs` then returns only what you set in OP_RPC_URL/OPTIMISM_RPC_URL.
    publicRpcs: [],
    aavePool: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
    balancerVault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8',
    uniswapV3Factory: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
    uniswapV3Router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
    // verified live on 2026-12-04: there is no Morpho Blue at the superchain address on OP Mainnet. Recorded as absent
    // rather than guessed at a "probable" address — an absent contract is a fact, a wrong address is a trap.
    morphoBlue: null,
    weth: '0x4200000000000000000000000000000000000006',
    deployed: false, deployEnv: 'CHRONOS_FLASH_OP_ADDRESS',
  },
};

// Chains read but never traded or resolved by name (resolve() keeps refusing them): fallbackRpcs takes the object.
const READ_CHAINS = {
  ethereum: { name: 'Ethereum', id: 1, native: 'ETH', rpcEnv: ['ETH_RPC_URL'], publicRpcs: PUBLIC_RPCS[1], aavePool: '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2', deployed: false },
};

const ALIASES = { arb: 'arbitrum', 'arbitrum-one': 'arbitrum', op: 'optimism', 'op-mainnet': 'optimism', eth: null };

/**
 * The read chain for a chain, best first: every node you set (rpcEnv), then the measured keyless public endpoints in
 * the table's order. One entry per distinct url, each with the eth_getLogs width it accepts. An entry that needs a key
 * is added only when the env var it names is set — otherwise it is left out and the caller can say why.
 * → [{ name, url, logsBlocks, note? }]; empty when the chain has no node and no public endpoint.
 */
function fallbackRpcs(chain, get = () => undefined) {
  const net = chain && typeof chain === 'object' ? chain : resolve(chain);
  // get is a reader (config.get) or a plain env map: both are how callers hold settings in this console
  const read = typeof get === 'function' ? get : (k) => (get || {})[k];
  if (!net) return [];
  const out = []; const seen = new Set();
  const add = (e) => {
    const url = String(e.url || '').trim();
    if (!/^https:\/\//.test(url)) return;
    const key = url.replace(/\/+$/, '').toLowerCase();
    if (seen.has(key)) return; seen.add(key);
    const caps = {}; for (const k of ['ws', 'batch', 'perSec', 'perDay', 'measured', 'keyEnv']) if (e[k] !== undefined && e[k] !== null) caps[k] = e[k];
    out.push({ name: e.name, url, logsBlocks: Number.isFinite(e.logsBlocks) ? e.logsBlocks : 10000, ...(e.answers === false ? { answers: false } : {}), ...(e.note ? { note: e.note } : {}), ...caps });
  };
  // a node you set is asked at the width its own plan allows (SwiftNodes free and Chainstack's developer plan cap logs at
  // 100 blocks; Alchemy publishes no block cap, so the reader's 10,000 default stands): asking for 10,000 and eating the
  // refusal is the waste this number removes
  for (const envKey of net.rpcEnv) {
    const url = String(read(envKey) || '').trim();
    if (url) add({ name: envKey, url, logsBlocks: PR.logsMaxBlocks(url, read) || 10000 });
  }
  // a free-tier key you already set (ALCHEMY_API_KEY, INFURA_API_KEY) is a node on this chain too, at its documented
  // endpoint and its free plan's log width; the key's own plan budget (lib/providers.cjs, lib/cubudget.cjs) absorbs it
  for (const [envKey, f] of Object.entries(PR.FREE_KEY_RPC)) {
    const k = String(read(envKey) || '').trim(); const mk = f.urls[net.id];
    if (mk && /^[A-Za-z0-9_-]{8,128}$/.test(k)) add({ name: `${f.name} (${envKey})`, url: mk(k), logsBlocks: f.logsBlocks, perSec: f.perSec, keyEnv: [envKey], note: f.note });
  }
  for (const p of net.publicRpcs || []) {
    if (!p.needsKey) { add(p); continue; }
    const set = (p.keyEnv || []).map((k) => String(read(k) || '').trim()).find(Boolean);
    if (set) add({ ...p, url: /^https:\/\//.test(set) ? set : p.url, name: `${p.name} (your key)` });
  }
  return out;
}

/** Resolve a chain by key, alias or chain id. Unknown names return null — the caller refuses, never guesses. */
function resolve(chain) {
  if (chain === undefined || chain === null || chain === '') return A.arbitrum;
  const k = String(chain).toLowerCase().trim();
  if (k in A) return A[k];
  if (k in ALIASES) return ALIASES[k] ? A[ALIASES[k]] : null;
  const byId = Object.values(A).find((n) => String(n.id) === k);
  return byId || null;
}

const CONTRACTS = ['aavePool', 'balancerVault', 'uniswapV3Factory', 'uniswapV3Router', 'morphoBlue', 'weth'];

/** Every chain, as a table row: what it is, how to reach it, and whether this install can trade on it. */
function list(env = {}) {
  return Object.entries(A).map(([key, n]) => ({
    key, name: n.name, chainId: n.id, explorer: n.explorer,
    rpc: n.rpcEnv.map((e) => env[e]).find((v) => v && String(v).trim()) || n.publicRpc,
    rpcFromEnv: n.rpcEnv.some((e) => env[e] && String(env[e]).trim()),
    contract: n.deployed ? String(env[n.deployEnv] || '') || null : null,
    deployed: n.deployed, deployEnv: n.deployEnv,
  }));
}

/**
 * Ask the chain itself. Checks its id first (a wrong RPC is the most common mistake and would otherwise make every
 * address look dead), then code at each shared contract. Returns one entry per check, never a bare boolean.
 */
async function verify(provider, net) {
  const checks = [];
  let id = null;
  try { id = Number(BigInt(await provider.send('eth_chainId', []))); } catch (e) { checks.push({ what: 'rpc', ok: false, detail: `no answer: ${(e && e.message) || e}` }); }
  if (id !== null) checks.push({ what: 'chainId', ok: id === net.id, detail: id === net.id ? `${net.id} as expected` : `RPC reports ${id}, not ${net.id}` });
  if (id === net.id) {
    for (const c of CONTRACTS) {
      if (!net[c]) { checks.push({ what: c, ok: true, absent: true, detail: 'not deployed on this chain' }); continue; }
      let code = '0x';
      try { code = await provider.getCode(net[c]); } catch (_) { code = '0x'; }
      const size = Math.max(0, (String(code).length - 2) / 2);
      checks.push({ what: c, ok: size > 0, detail: size > 0 ? `${size} bytes at ${net[c]}` : `no code at ${net[c]}` });
    }
  }
  return { key: Object.keys(A).find((k) => A[k] === net), checks, ok: checks.length > 0 && checks.every((c) => c.ok) };
}

// The commands that only read. Everything else sends, signs or spends, and those stay on the chain this install
// deployed to — a registry entry is not permission to move money on another chain.
const READ_ONLY = ['chains', 'markets', 'caps', 'center', 'history', 'provenance'];

/**
 * `--chain` is allowed on the read-only paths and refused everywhere else. Returns the resolved network, or the reason
 * and the fix — never a silent fallback to Arbitrum, which would quote one chain and send on another.
 */
function guard({ command, chain, env = {} } = {}) {
  const net = resolve(chain);
  if (!net) return { ok: false, why: `unknown chain "${chain}"`, fix: 'chronos chains lists the ones this install knows' };
  if (net.id === A.arbitrum.id) return { ok: true, net, readOnly: false };
  if (!READ_ONLY.includes(command)) {
    return {
      ok: false, net,
      why: `${command} sends or signs, and ${net.name} (${net.id}) has no ChronosFlashArb deployed by this install`,
      fix: `only read-only commands take --chain: ${READ_ONLY.join(', ')}. Trading stays on Arbitrum One until the deploy there lands`,
    };
  }
  return { ok: true, net, readOnly: !tradeable(net, env).ok };
}

/** A chain can only be traded on when this install has a contract there. */
function tradeable(net, env = {}) {
  if (!net || !net.deployed) return { ok: false, why: `${net ? net.name : 'this chain'} has no ChronosFlashArb deployed by this install: deploy it there first`, fix: 'chronos deploy --plan' };
  const addr = String(env[net.deployEnv] || '').trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) return { ok: false, why: `${net.deployEnv} is not set, so there is no contract address on ${net.name}`, fix: `chronos set ${net.deployEnv}` };
  return { ok: true, address: addr };
}

module.exports = { NETWORKS: A, READ_CHAINS, ALIASES, CONTRACTS, READ_ONLY, PUBLIC_RPCS, resolve, list, verify, guard, tradeable, fallbackRpcs };
