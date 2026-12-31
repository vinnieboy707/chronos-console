// PURPOSE: Etherscan module or file in chronos-console.
'use strict';
// Etherscan API V2 on Arbitrum One (chainid 42161), with your ETHERSCAN_API_KEY: a second independent witness of the
// chain head and your contract, used when Blockscout does not answer (docs ingested 2026-11-26: base
// https://api.etherscan.io/v2/api, ?chainid=&module=&action=&apikey=; free tier covers Arbitrum, 3 calls/s).
const DC = require('./daycap.cjs');
const BASE = 'https://api.etherscan.io/v2/api';
const ATTRIBUTION_TEXT = 'Powered by Etherscan.io APIs';
const ATTRIBUTION_URL = 'https://etherscan.io';
const ATTRIBUTION_HTML = '<a href="https://etherscan.io" target="_blank" rel="noopener">Powered by Etherscan.io APIs</a>';
class Etherscan {
  // Etherscan API V2 ToS (https://etherscan.io/apiterms): free tier 3 calls/s, 100k/day cumulative; every request needs a key (server-side only, never in client code or public repos); visible attribution "Powered by Etherscan.io APIs" with link where data is displayed (private use exempt); free plan = personal/research use, commercial display needs a paid plan; no bulk redistribution as a standalone DB/API.
  // cap: the per-host daily call counter (lib/daycap.cjs); without one, the process-wide counter is used
  constructor(key, { fetchImpl = fetch, timeoutMs = 10000, chainId = 42161, pacer = null, cap = null } = {}) { this.key = key; this.fetch = fetchImpl; this.timeoutMs = timeoutMs; this.chainId = chainId; this._lastAt = 0; this.pacer = pacer; this.cap = cap; }
  async _pace(action = '') { if (this.pacer) return this.pacer.pace(BASE, action); const minGap = 350; const dt = Date.now() - this._lastAt; if (dt < minGap) await new Promise((r) => setTimeout(r, minGap - dt)); this._lastAt = Date.now(); }
  async proxy(action, params = {}) {
    // counted before the call; at the day cap this throws DayCapError and nothing is sent (no wait, no retry)
    (this.cap || DC.shared()).take(BASE);
    await this._pace(action);
    const q = new URLSearchParams({ chainid: String(this.chainId), module: 'proxy', action, ...params, apikey: this.key });
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), this.timeoutMs);
    try {
      const r = await this.fetch(BASE + '?' + q.toString(), { signal: ac.signal, headers: { accept: 'application/json', 'user-agent': 'chronos-console/2.9 (independent witness; cached)' } });
      if (r.status === 429) throw new Error('Etherscan 429 rate limit (free tier 3 calls/s): backing off');
      if (!r.ok) throw new Error(`Etherscan HTTP ${r.status}`);
      const j = await r.json();
      if (j && typeof j.result === 'string' && /^0x/.test(j.result)) return j.result;
      throw new Error('Etherscan: ' + String((j && (j.result || j.message)) || 'no result').slice(0, 80));
    } finally { clearTimeout(t); }
  }
  async head() { return Number(BigInt(await this.proxy('eth_blockNumber'))); }
  async isContract(a) { const code = await this.proxy('eth_getCode', { address: a, tag: 'latest' }); return code !== '0x' && code.length > 2; }
}
module.exports = { Etherscan, ATTRIBUTION_TEXT, ATTRIBUTION_URL, ATTRIBUTION_HTML };
