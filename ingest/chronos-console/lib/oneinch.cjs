'use strict';
// 1inch as a slow-loop helper only: the routable-source diff against venues.json and the fee-on-transfer token list,
// fetched on their own timer. Nothing here is called from a scan, a quote, a leg or a send: the ingested assessment
// (docs/vendor/1inch/CHRONOS.md §1-2) puts 1inch REST at unknown latency and a quota under one call per Arbitrum
// block, so a per-block path would spend the plan and still be stale.
const fs = require('fs');
const path = require('path');

const CHAIN = 42161;
const BASE = 'https://api.1inch.com';
const STATE = path.join('live', 'oneinch.json');
const DEFAULT_EVERY_MIN = 720; // twice a day: a venue family does not appear and vanish between blocks
const MIN_EVERY_MIN = 60; // the floor: this helper is a slow loop, never a fast one
const CALL_GAP_MS = 400; // two calls per run, spaced; the plan's RPS is shared across every key

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// 1inch names a family with its chain in front (ARBITRUM_UNISWAP_V3) and spells some swaps in full
// (ARBITRUM_SUSHISWAP_V3), while venues.json says uniswap_v3 and sushi_v3. Canonicalise both sides once here.
const CHAIN_IN_FRONT = /^(arbitrumone|arbitrum|42161)/;
const SYNONYM = [[/sushiswap/g, 'sushi'], [/pancakeswap/g, 'pancake'], [/uniswapv/g, 'uniswapv']];
const canon = (x) => SYNONYM.reduce((s, [re, to]) => s.replace(re, to), norm(x).replace(CHAIN_IN_FRONT, ''));
const keyOf = (get) => { const v = get && get('ONEINCH_API_KEY'); return v && String(v).trim() ? String(v).trim() : null; };

async function getJson(fetchImpl, url, key) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetchImpl(url, { headers: { Authorization: `Bearer ${key}`, accept: 'application/json' }, signal: ctl.signal });
    const text = await r.text();
    if (r.status !== 200) return { status: r.status, why: `HTTP ${r.status}` };
    let json = null; try { json = JSON.parse(text); } catch (_) { return { status: 200, why: 'the answer was not JSON' }; }
    return { status: 200, json };
  } catch (e) {
    return { status: 0, why: e && e.name === 'AbortError' ? 'timed out' : String((e && e.message) || e).slice(0, 120) };
  } finally { clearTimeout(t); }
}

/**
 * Protocol families 1inch routes through, against the venues this console trades through.
 * Ids are compared with punctuation and case removed, so `UNISWAP_V3` matches venue `uniswap_v3`; a family with no
 * venue here is reported as missing, which is the whole point (it may be a venue worth resolving).
 */
function compare(sourceIds, venues) {
  const have = new Map();
  for (const v of venues || []) {
    if (!v) continue;
    if (v.id) have.set(canon(v.id), v.id);
    if (v.family) have.set(canon(v.family), v.id || v.family);
  }
  const matched = [], missing = [];
  for (const raw of [...new Set(sourceIds || [])]) {
    if (!raw) continue;
    const hit = have.get(canon(raw));
    if (hit) matched.push({ id: raw, venue: hit }); else missing.push(raw);
  }
  return { matched, missing: missing.sort() };
}

/** Tokens 1inch marks fee-on-transfer: a flash-loan leg through one repays less than it borrowed. */
function feeOnTransfer(tokens) {
  return Object.values(tokens || {})
    .filter((x) => x && x.isFoT === true)
    .map((x) => ({ address: String(x.address || '').toLowerCase(), symbol: x.symbol || '', name: x.name || '' }))
    .sort((a, b) => (a.symbol || a.address).localeCompare(b.symbol || b.address));
}

/** The last run, or null when there is none or it is unreadable (a helper never fails the engine for its cache). */
function state(dataDir) {
  try {
    const x = JSON.parse(fs.readFileSync(path.join(dataDir, STATE), 'utf8'));
    return x && typeof x === 'object' && x.at ? x : null;
  } catch (_) { return null; }
}

/** The fee-on-transfer blacklist from the last run (lowercase addresses); empty when there is no run yet. */
function blacklist(dataDir) {
  const x = state(dataDir);
  return new Set(((x && x.foTAddresses) || []).map((a) => String(a).toLowerCase()).filter((a) => /^0x[0-9a-f]{40}$/.test(a)));
}

/** Is this helper due? `everyMin` is clamped to the floor: no setting can turn it into a fast loop. */
function due(lastAt, everyMin, now = Date.now()) {
  const every = Math.max(MIN_EVERY_MIN, Number(everyMin) || DEFAULT_EVERY_MIN);
  const last = lastAt ? Date.parse(lastAt) : 0;
  return !last || !Number.isFinite(last) || now - last >= every * 60000;
}

/**
 * One slow pass: liquidity sources and the token list, then the diff and the blacklist into data/live/oneinch.json.
 * Returns status words only; `newFamilies` are the ones that were not missing on the previous run (that is the flag).
 */
async function run({ get, dataDir, venues, fetchImpl = globalThis.fetch, now = Date.now() }) {
  const key = keyOf(get);
  if (!key) return { status: 'no-key', detail: 'ONEINCH_API_KEY not set (chronos set ONEINCH_API_KEY)' };
  if (typeof fetchImpl !== 'function') return { status: 'unreachable', detail: 'no fetch in this runtime' };

  const s = await getJson(fetchImpl, `${BASE}/swap/v6.1/${CHAIN}/liquidity-sources`, key);
  if (s.status !== 200) return { status: s.status === 0 ? 'unreachable' : 'refused', detail: `liquidity-sources: ${s.why}` };
  await sleep(CALL_GAP_MS);
  const t = await getJson(fetchImpl, `${BASE}/swap/v6.1/${CHAIN}/tokens`, key);
  if (t.status !== 200) return { status: t.status === 0 ? 'unreachable' : 'refused', detail: `tokens: ${t.why}` };

  const sources = ((s.json && s.json.protocols) || []).map((p) => (p && p.id) || '').filter(Boolean);
  if (!sources.length) return { status: 'refused', detail: 'liquidity-sources answered with no protocols' };
  const tokens = (t.json && t.json.tokens) || {};
  const cmp = compare(sources, venues);
  const foT = feeOnTransfer(tokens);
  const prev = state(dataDir);
  const before = new Set((prev && prev.missing) || []);
  const newFamilies = cmp.missing.filter((id) => !before.has(id));

  const out = {
    at: new Date(now).toISOString(), chain: CHAIN,
    sources: sources.length, matched: cmp.matched.length, missing: cmp.missing, newFamilies,
    tokens: Object.keys(tokens).length, foT: foT.length, foTAddresses: foT.map((x) => x.address),
  };
  try {
    fs.mkdirSync(path.join(dataDir, 'live'), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dataDir, STATE), JSON.stringify(out, null, 2), { mode: 0o600 });
  } catch (e) { return { ...out, status: 'not-saved', detail: String((e && e.message) || e).slice(0, 120) }; }
  return { ...out, status: 'ok', file: path.join(dataDir, STATE) };
}

module.exports = { CHAIN, BASE, STATE, DEFAULT_EVERY_MIN, MIN_EVERY_MIN, compare, feeOnTransfer, state, blacklist, due, run, norm, canon };
