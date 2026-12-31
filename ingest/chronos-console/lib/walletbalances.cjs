// PURPOSE: Walletbalances module or file in chronos-console.
'use strict';
// chronos balances: read-only. ETH and the main tokens held by your owner wallet, your executor, your contract (and
// PAYOUT_WALLET_ADDRESS / TAX_RESERVE_VAULT when set) on Arbitrum One, Base and Ethereum mainnet. Each address is
// marked as a plain wallet, an EIP-7702 smart account (code 0xef0100 + the delegate's address) or a contract.
// Nothing is signed or sent, and nothing is priced: amounts are token units, never dollars.
// Addresses come from your settings (CHRONOS_EXECUTOR_ADDRESS, CHRONOS_FLASH_ARB_ADDRESS, …) and your keystores; the
// owner is the owner keystore's address, else your contract's owner() on Arbitrum One. Nodes: ARB_RPC_URL (then
// ALCHEMY_RPC_URL, ARBITRUM_RPC_URL), BASE_RPC_URL, ETH_RPC_URL, each with a public fallback. Every request gives up
// after 45 s (lib/chain.cjs fixedProvider), and one network failing never stops the others.
const { ethers } = require('ethers');
const { redact } = require('./safety.cjs');

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const TIMEOUT_MS = 45000;
// token address and decimals per network (decimals are fixed by each token contract; no price is used anywhere)
const NETS = [
  { name: 'Arbitrum One', chainId: 42161, keys: ['ARB_RPC_URL', 'ALCHEMY_RPC_URL', 'ARBITRUM_RPC_URL'], fallback: 'https://arb1.arbitrum.io/rpc',
    tokens: { WETH: ['0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', 18], USDC: ['0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 6], 'USDC.e': ['0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8', 6], USDT0: ['0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', 6], DAI: ['0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', 18], ARB: ['0x912CE59144191C1204E64559FE8253a0e49E6548', 18], WBTC: ['0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', 8] } },
  { name: 'Base', chainId: 8453, keys: ['BASE_RPC_URL'], fallback: 'https://mainnet.base.org',
    tokens: { WETH: ['0x4200000000000000000000000000000000000006', 18], USDC: ['0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 6], USDbC: ['0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA', 6], DAI: ['0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', 18], cbETH: ['0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22', 18], cbBTC: ['0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', 8] } },
  { name: 'Ethereum', chainId: 1, keys: ['ETH_RPC_URL'], fallback: 'https://ethereum-rpc.publicnode.com',
    tokens: { WETH: ['0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', 18], USDC: ['0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 6], USDT: ['0xdAC17F958D2ee523a2206206994597C13D831ec7', 6], DAI: ['0x6B175474E89094C44Da98b954EedeAC495271d0F', 18] } },
];
const ERC20 = ['function balanceOf(address) view returns (uint256)'];

/** the node for a network: the first of its settings that is an https url, else the public fallback */
function nodeFor(net, get) {
  for (const k of net.keys) { const v = String(get(k) || '').trim(); if (/^https:\/\//.test(v)) return { url: v, from: k }; }
  return { url: net.fallback, from: 'public node' };
}

/** what an address is, from its code: wallet · smart account (EIP-7702: 0xef0100 + delegate) · contract */
function kindOf(code) {
  const c = String(code || '0x').toLowerCase();
  if (c === '0x') return { kind: 'wallet' };
  if (c.startsWith('0xef0100') && c.length === 2 + 6 + 40) return { kind: 'smart account', delegate: ethers.getAddress('0x' + c.slice(8, 48)) };
  return { kind: 'contract' };
}

/** the addresses to show: [{ name, address }] and the ones not set, each with its fix */
async function addresses({ get, dataDir, provider = null }) {
  const KS = require('./keystore.cjs');
  const out = [], missing = [];
  const add = (name, a, fix) => { if (a && ADDR.test(a)) out.push({ name, address: ethers.getAddress(a.toLowerCase()) }); else if (fix) missing.push({ name, fix }); };
  const contract = String(get('CHRONOS_FLASH_ARB_ADDRESS') || '').trim();
  let owner = KS.ownerAddress(dataDir);
  if (!owner && ADDR.test(contract) && provider) {
    try { owner = await new ethers.Contract(contract.toLowerCase(), ['function owner() view returns (address)'], provider).owner(); } catch (_) { owner = null; } // shown as not found, with its fix
  }
  add('owner', owner, 'no owner keystore here and your contract\'s owner() could not be read: chronos set CHRONOS_FLASH_ARB_ADDRESS 0x… (your contract), or import the owner key (chronos keys)');
  add('executor', String(get('CHRONOS_EXECUTOR_ADDRESS') || '').trim() || KS.executorAddress(dataDir), 'chronos set CHRONOS_EXECUTOR_ADDRESS 0x… (your executor)');
  add('contract', contract, 'chronos set CHRONOS_FLASH_ARB_ADDRESS 0x… (your deployed contract)');
  for (const k of ['PAYOUT_WALLET_ADDRESS', 'TAX_RESERVE_VAULT']) add(k, String(get(k) || '').trim(), null);
  return { list: out, missing };
}

/** one network: block, then per address its kind, ETH and every token it holds (zero balances left out) */
async function readNetwork(net, list, { get, providerFor }) {
  const node = nodeFor(net, get);
  const p = providerFor(node.url, net.chainId);
  try {
    const block = await p.getBlockNumber();
    const rows = [];
    for (const w of list) {
      try {
        const [code, wei] = await Promise.all([p.getCode(w.address), p.getBalance(w.address)]);
        const held = [`ETH ${ethers.formatEther(wei)}`];
        const toks = await Promise.all(Object.entries(net.tokens).map(async ([sym, [t, dec]]) => [sym, dec, await new ethers.Contract(t, ERC20, p).balanceOf(w.address)]));
        for (const [sym, dec, b] of toks) if (b > 0n) held.push(`${sym} ${ethers.formatUnits(b, dec)}`);
        rows.push({ ...w, ...kindOf(code), held });
      } catch (e) { rows.push({ ...w, error: redact(e.shortMessage || e.message || String(e)).slice(0, 160) }); }
    }
    return { name: net.name, chainId: net.chainId, node: node.from, block, rows };
  } catch (e) {
    return { name: net.name, chainId: net.chainId, node: node.from, error: redact(e.shortMessage || e.message || String(e)).slice(0, 160),
      fix: node.from === 'public node' ? `the public ${net.name} node did not answer: set your own (chronos set ${net.keys[0]} https://…)` : `check ${node.from} in your .env (chronos set ${node.from}), or try again` };
  } finally { try { p.destroy(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* already closed */ } }
}

/** everything: { addresses, missing, networks: [...] } */
async function balances({ get, dataDir, providerFor = (url, chainId) => require('./chain.cjs').fixedProvider(url, { chainId, timeoutMs: TIMEOUT_MS }) } = {}) {
  const arb = NETS[0]; const ap = providerFor(nodeFor(arb, get).url, arb.chainId);
  let a; try { a = await addresses({ get, dataDir, provider: ap }); } finally { try { ap.destroy(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* already closed */ } }
  const networks = [];
  for (const net of NETS) networks.push(await readNetwork(net, a.list, { get, providerFor })); // one at a time: a slow network never mixes its lines with another's
  return { addresses: a.list, missing: a.missing, networks };
}

function lines(r) {
  const out = ['◆ CHRONOS balances (read-only: nothing is signed or sent; token units, no prices)'];
  for (const m of r.missing) out.push(`  ${m.name}: not set · ${m.fix}`);
  if (!r.addresses.length) { out.push('  no address to show yet'); return out; }
  for (const n of r.networks) {
    if (n.error) { out.push('', `${n.name}: ✗ ${n.error}`, `  fix: ${n.fix}`); continue; }
    out.push('', `${n.name} · block ${n.block} · node: ${n.node}`);
    for (const w of n.rows) {
      if (w.error) { out.push(`  ${w.name.padEnd(22)} ${w.address}`, `     ✗ ${w.error} (this address only; try again)`); continue; }
      const tag = w.kind === 'wallet' ? '' : w.kind === 'smart account' ? ` (smart account, EIP-7702 → ${w.delegate})` : ' (contract)';
      out.push(`  ${w.name.padEnd(22)} ${w.address}${tag}`, `     ${w.held.join(' · ')}`);
    }
  }
  return out;
}

async function main({ get, dataDir, print = console.log, providerFor } = {}) {
  const r = await balances({ get, dataDir, ...(providerFor ? { providerFor } : {}) });
  for (const l of lines(r)) print(l);
  return r.addresses.length && r.networks.some((n) => !n.error) ? 0 : 1;
}

module.exports = { NETS, TIMEOUT_MS, nodeFor, kindOf, addresses, readNetwork, balances, lines, main };
