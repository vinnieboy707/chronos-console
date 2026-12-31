// PURPOSE: Blockscout module or file in chronos-console.
'use strict';
// Blockscout: an index of Arbitrum One that Chronos does not run and your node providers do not feed, so it is the
// independent witness for everything the engine claims about the chain: the chain head, what a contract is and who
// created it, wallet balances, what the executor sent, and whether a trade's receipt really succeeded.
// Read-only, public data, no key (CHRONOS_BLOCKSCOUT_URL; default https://arbitrum.blockscout.com; "off" disables).
// Field names as the Arbitrum deployment answers them (checked 2026-11-25): addresses → coin_balance, is_contract,
// is_verified, creator_address_hash, creation_transaction_hash, creation_status; blocks → height; transactions →
// hash, status ("ok" | "error"), result, block_number (older deployments: block), from.hash, to.hash, fee.value.
const DC = require('./daycap.cjs');
const DEFAULT = 'https://arbitrum.blockscout.com';
// Blockscout docs (https://docs.blockscout.com/rate-limits + /devs/apis, ingested 2026-11-27 and again 2026-12-05):
//   · the multichain API is https://api.blockscout.com/{chain_id}/api/v2/... and EVERY request needs a key (free tier:
//     5 req/s, 100k credits/day, get one at dev.blockscout.com); without one it answers HTTP 402
//     ("Proceed with API key or make a X402 payment to continue"), measured 2026-12-05. Base (8453) needs a PAID plan.
//   · the per-instance hosts (arbitrum.blockscout.com, base.blockscout.com) still serve /api/v2 keyless, but Cloudflare
//     challenges non-browser clients with HTTP 403 "Just a moment..." — measured 2026-12-05 for curl AND Node fetch on
//     every path (stats, blocks, addresses), so it cannot be relied on unattended.
// Neither fact is guessed away: when Blockscout refuses, the reason is carried into the message and the next witness
// (Etherscan V2 with your key) answers. Blockscout is an INDEX, not a node (no eth_call): it can witness a chain head,
// a contract and a balance, never carry a chain read that needs eth_call.
const _MULTICHAIN = 'https://api.blockscout.com/42161';
const API = 'https://api.blockscout.com';
const CHAIN_HOSTS = { 42161: DEFAULT, 1: 'https://eth.blockscout.com', 8453: 'https://base.blockscout.com', 10: 'https://optimism.blockscout.com' };
const UA = { 'accept': 'application/json', 'user-agent': 'chronos-console/2.9 (read-only witness; contact via portal)' };

/**
 * The Blockscout base url from your settings, or null when switched off. An explicit CHRONOS_BLOCKSCOUT_URL always wins
 * (point it at a self-hosted instance or a proxy that is not challenged). Otherwise the chain's own instance is used; a
 * chain with no known instance falls back to the Arbitrum one only when it IS Arbitrum, else null (never a wrong chain).
 */
function baseUrl(get, chainId = 42161) {
  const v = String(get('CHRONOS_BLOCKSCOUT_URL') || '').trim();
  if (v === 'off') return null;
  if (/^https:\/\//.test(v)) return v.replace(/\/+$/, '');
  return CHAIN_HOSTS[chainId] || (chainId === 42161 ? DEFAULT : null);
}

/** every Blockscout base worth trying for a chain, best first: your own url/instance, then the keyed multichain API */
function endpoints(get, chainId = 42161) {
  const out = []; const base = baseUrl(get, chainId);
  if (base) out.push({ name: 'Blockscout instance', url: base, keyed: false });
  out.push({ name: 'Blockscout API (key required)', url: `${API}/${chainId}`, keyed: true });
  return out;
}

class Blockscout {
  // cap: the per-host daily call counter (lib/daycap.cjs); without one, the process-wide counter is used
  constructor(base, { fetchImpl = fetch, timeoutMs = 10000, pacer = null, cap = null } = {}) { this.base = base; this.fetch = fetchImpl; this.timeoutMs = timeoutMs; this.pacer = pacer; this.cap = cap; }
  async get(path, query = null) {
    const u = this.base + path + (query ? '?' + new URLSearchParams(query).toString() : '');
    // counted before the call; at the day cap this throws DayCapError and nothing is sent (a self-hosted base is not capped)
    (this.cap || DC.shared()).take(u);
    if (this.pacer) await this.pacer.pace(u, path); else await new Promise((r) => setTimeout(r, 220));
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), this.timeoutMs);
    try {
      const r = await this.fetch(u, { signal: ac.signal, headers: UA });
      if (r.status === 404) return null;
      if (r.status === 429) throw new Error('Blockscout HTTP 429 rate limit (free 5 req/s): backing off');
      if (r.status === 402) throw new Error('Blockscout HTTP 402: it now requires an API key (dev.blockscout.com; Base needs a paid plan). Set CHRONOS_BLOCKSCOUT_URL to an instance that answers, or use Etherscan as the witness');
      if (r.status === 403) {
        let body = ''; try { body = String(await r.text()).slice(0, 120); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no body */ }
        throw new Error(`Blockscout HTTP 403${/just a moment|cloudflare/i.test(body) ? ' (Cloudflare challenge: it refuses non-browser clients, so this host cannot read it)' : ''}`);
      }
      if (!r.ok) throw new Error(`Blockscout HTTP ${r.status}`);
      return await r.json();
    } finally { clearTimeout(t); }
  }
  /** newest block height Blockscout has indexed */
  async head() {
    const j = await this.get('/api/v2/blocks', { type: 'block' });
    const items = Array.isArray(j) ? j : (j && j.items) || [];
    const h = items.length ? Number(items[0].height) : NaN;
    if (!Number.isFinite(h)) throw new Error('Blockscout returned no blocks');
    return h;
  }
  /** → { isContract, isVerified, balanceWei, creator, creationTx, creationOk, balanceBlock } or null (never seen) */
  async address(a) {
    const j = await this.get(`/api/v2/addresses/${a}`); if (!j) return null;
    return {
      isContract: !!j.is_contract, isVerified: !!j.is_verified,
      balanceWei: /^\d+$/.test(String(j.coin_balance)) ? BigInt(j.coin_balance) : null,
      creator: j.creator_address_hash ? String(j.creator_address_hash).toLowerCase() : null,
      creationTx: j.creation_transaction_hash || j.creation_tx_hash || null,
      creationOk: j.creation_status ? j.creation_status === 'success' : null,
      balanceBlock: Number.isFinite(Number(j.block_number_balance_updated_at)) ? Number(j.block_number_balance_updated_at) : null,
    };
  }
  /** the latest transactions sent by an address (one page, newest first) */
  async sentBy(a) {
    const j = await this.get(`/api/v2/addresses/${a}/transactions`, { filter: 'from' });
    return ((j && j.items) || []).map(norm);
  }
  /** one transaction as Blockscout recorded it, or null when it does not know it */
  async tx(hash) { const j = await this.get(`/api/v2/transactions/${hash}`); return j ? norm(j) : null; }
}

function norm(x) {
  return {
    hash: String(x.hash || '').toLowerCase(), ok: x.status === 'ok', status: x.status || null, result: x.result || null,
    block: Number(x.block_number ?? x.block) || null,
    from: x.from && x.from.hash ? String(x.from.hash).toLowerCase() : null, to: x.to && x.to.hash ? String(x.to.hash).toLowerCase() : null,
    feeWei: x.fee && /^\d+$/.test(String(x.fee.value)) ? BigInt(x.fee.value) : null, method: x.method || null,
  };
}

module.exports = { Blockscout, baseUrl, endpoints, CHAIN_HOSTS, API, DEFAULT };
