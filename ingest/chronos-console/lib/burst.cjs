// PURPOSE: Burst module or file in chronos-console.
'use strict';
// Simulation-only flash-loan burst: N flash-loan attempts (each simulated by eth_call) of execute(...) on one route.
// Nothing is signed or sent. Every flash-loan attempt is one eth_call with from = an operator address (the sender is
// the eth_call `from` field; no key exists here). A hit is a call the contract lets pass its own minProfit floor check; a miss is a decoded revert
// (Unprofitable(endBalance, required) gives the exact shortfall); a transport failure is a FAILED read, never a
// miss or a zero. The attempt cap is 100. The module refuses any signer, key, wallet or send option, and builds no
// transaction field but from, to and data: no gas, gasPrice, nonce or value is ever put in the call.
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const SH = require('./shadow.cjs');
const EN = require('./engine.cjs');
const LIVE = require('./live.cjs');
const CFG = require('./config.cjs');
const { redact } = require('./safety.cjs');

const MAX_ATTEMPTS = 100;
const CHAIN_ID = 42161;
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const WETH = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
const USDC_DECIMALS = 6;
const FEE = 500; // the 0.05% WETH/USDC tier on the three cloud venues
const DEFAULT_CONTRACT = '0x31837899Aa8e17a5EF802A17e86149216545D076'; // ChronosFlashArbV2 on Arbitrum One (MAINNET-STATE.md)
const OPERATOR = '0xf98C2648D480DfBe80F79c97Ac2ce476C20B6362'; // public operator on chain (MAINNET-STATE.md); an address, not a key
const AAVE_ORACLE = '0xb56c2F0B653B2e0b10C9b928C8580Ac5Df02C7C7';
const RPC_URLS = ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com', 'https://arbitrum-one.public.blastapi.io'];
const DEFAULTS = { MIN_NET_PROFIT_USD: 0.10, FLOOR_GAS_MULT: 1.5, GAS_UNITS_ASSUMED: 900000, DEADLINE_SECONDS: 3, SIZE_LADDER_USD: [200, 500, 1000, 2500, 5000, 10000, 25000] };
const FORBIDDEN_INPUTS = ['signer', 'privateKey', 'private_key', 'key', 'keys', 'mnemonic', 'seed', 'wallet', 'sendTransaction', 'signTransaction', 'broadcastTransaction'];
const AAVE_IFACE = new ethers.Interface(['function FLASHLOAN_PREMIUM_TOTAL() view returns (uint128)', 'function getAssetPrice(address) view returns (uint256)']);
const USAGE = [
  'usage: chronos burst [--attempts N] [--route from>to] [--size USD] [--from ADDRESS] [--out FILE] [--gap-ms N] [--json]',
  '',
  '  Simulation only: N flash-loan attempts (default 100, cap 100), each simulated by one eth_call of',
  '  ChronosFlashArbV2.execute() on the best route in the newest cloud_scans row (or --route). It prints the hit rate and',
  '  writes a JSON report. No key is read and no transaction is signed or sent; it spends no gas.',
].join('\n');

/** Refuse any signer, key, wallet or send option: the burst is read-only by construction. */
function forbidSigning(opts) {
  for (const k of FORBIDDEN_INPUTS) {
    if (opts && opts[k] !== undefined && opts[k] !== null && opts[k] !== false) throw new Error(`refusing: the burst is simulation-only and takes no ${k} (nothing was signed or sent)`);
  }
  return true;
}

/** "uniswap_v3>pancake_v3" -> { from, to, id }. Two different venues, nothing guessed. */
function parseRoute(text) {
  const parts = String(text === undefined || text === null ? '' : text).split('>').map((s) => s.trim()).filter(Boolean);
  if (parts.length !== 2) throw new Error(`route "${String(text)}" must be two venue ids joined by ">" (for example uniswap_v3>pancake_v3)`);
  if (parts[0] === parts[1]) throw new Error(`route "${parts[0]}>${parts[1]}" buys and sells on the same venue: a round trip needs two venues`);
  return { from: parts[0], to: parts[1], id: `${parts[0]}>${parts[1]}` };
}

function loadVenues(file = path.join(__dirname, '..', 'venues.json')) {
  const raw = require('./strict.cjs').mustReadJson(file, 'venues.json');
  const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.venues) ? raw.venues : null);
  if (!list || !list.length) throw new Error(`${file} holds no venues list`);
  return list;
}

function legFor(venue, tokenOut, fee) {
  if (!venue || !venue.router) throw new Error(`venue ${venue && venue.id} has no router in venues.json: a router leg cannot be built`);
  if (venue.executable === false) throw new Error(`venue ${venue.id} is marked not executable in venues.json: refusing to build a leg`);
  const dex = venue.kind === 'v3' ? 0 : venue.kind === 'v2' ? 1 : null;
  if (dex === null) throw new Error(`venue ${venue.id} has kind ${venue.kind}: the burst builds V3/V2 router legs only`);
  return { v2dex: dex, target: venue.router, tokenOut, fee, minOut: '0' };
}

/** The ChronosFlashArbV2 execute(...) params for one route: USDC -> WETH -> USDC on two venues' routers. */
function buildParams({ route, venues, sizeUsd = 200, minProfit, deadlineSeconds = 3, nowSec = Math.floor(Date.now() / 1000), fee = FEE, usdcPrice8 }) {
  if (usdcPrice8 === undefined || usdcPrice8 === null) throw new Error('usdcPrice8 is required: read the USDC USD price from the Aave oracle (no hardcoded $1)');
  const usdcPrice = BigInt(usdcPrice8);
  if (!(usdcPrice > 0n)) throw new Error(`usdcPrice8 must be positive (got ${usdcPrice8})`);
  const r = typeof route === 'string' ? parseRoute(route) : route;
  const byId = new Map((venues || loadVenues()).map((v) => [v.id, v]));
  const a = byId.get(r.from), b = byId.get(r.to);
  if (!a) throw new Error(`venue ${r.from} is not in venues.json`);
  if (!b) throw new Error(`venue ${r.to} is not in venues.json`);
  const amount = EN.usdToAsset(Number(sizeUsd), usdcPrice, USDC_DECIMALS);
  if (!(amount > 0n)) throw new Error(`size ${sizeUsd} USD is not a positive USDC amount`);
  if (minProfit === undefined || minProfit === null) throw new Error('minProfit is required: the contract reverts ZeroMinProfit');
  if (!(BigInt(minProfit) > 0n)) throw new Error(`minProfit must be above zero (got ${minProfit}): the contract reverts ZeroMinProfit`);
  const d = Number(deadlineSeconds);
  if (!Number.isFinite(d) || d <= 0) throw new Error(`deadlineSeconds must be positive (got ${deadlineSeconds})`);
  const legs = [legFor(a, WETH, fee), legFor(b, USDC, fee)];
  return { v: 2, source: 0, asset: USDC, amount: amount.toString(), minProfit: String(minProfit), deadline: Number(nowSec) + Math.floor(d), legs };
}

/**
 * Read-only deployment checks before any attempt: right chain, contract code present, not paused, from is an
 * operator, amount within maxLoan, every router allowed. getCode(addr) and call(to, data) are injected readers.
 */
async function preflight({ chainId, getCode, call, contract, from, asset = USDC, amount, routers = [] }) {
  const problems = [];
  if (Number(chainId) !== CHAIN_ID) problems.push(`chain id ${chainId} is not Arbitrum One (${CHAIN_ID})`);
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(contract || ''))) problems.push(`contract address is not an address: ${contract}`);
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(from || '')) || String(from).toLowerCase() === ZERO_ADDRESS) problems.push(`from is not an operator address: ${from}`);
  if (problems.length) return { ok: false, problems };
  const code = await getCode(contract);
  if (!code || code === '0x') problems.push(`no contract code at ${contract}`);
  const enc = (fn, args) => SH.IFACE2.encodeFunctionData(fn, args);
  const dec = (fn, hex) => SH.IFACE2.decodeFunctionResult(fn, hex)[0];
  const paused = dec('paused', await call(contract, enc('paused', [])));
  if (paused) problems.push('contract is paused');
  const isOp = dec('operators', await call(contract, enc('operators', [from])));
  if (!isOp) problems.push(`from ${from} is not an operator (owner: setOperator(${from}, true))`);
  const cap = dec('maxLoan', await call(contract, enc('maxLoan', [asset])));
  if (BigInt(amount) > BigInt(cap)) problems.push(`amount ${amount} exceeds maxLoan ${cap} for ${asset}`);
  for (const r of routers) {
    const allowed = dec('allowedRouters', await call(contract, enc('allowedRouters', [r])));
    if (!allowed) problems.push(`router ${r} is not allowed (owner: setRouter(${r}, true))`);
  }
  return { ok: problems.length === 0, problems };
}

const median = (nums) => {
  const a = nums.filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const reasonKey = (reason) => { const m = /^([A-Za-z_][\w]*)\(/.exec(String(reason)); return m ? m[1] : String(reason).slice(0, 60); };
const unprofitableShortfall = (reason) => {
  const m = /^Unprofitable\((\d+), (\d+)\)$/.exec(String(reason));
  if (!m) return null;
  const end = BigInt(m[1]), req = BigInt(m[2]);
  return req > end ? req - end : null;
};

/**
 * Run the burst. Every attempt is one call(tx) with tx = { from, to, data } only. A revert is a miss; a transport
 * error climbs the retry ladder (default waits 1 s then 3 s) and, still failing, is recorded as a FAILED read and
 * stops the burst: it is never counted as a miss or as a zero. Returns the summary and every row.
 */
async function runBurst(opts = {}) {
  forbidSigning(opts);
  const attempts = opts.attempts === undefined ? MAX_ATTEMPTS : opts.attempts;
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > MAX_ATTEMPTS) throw new Error(`attempts must be a whole number from 1 to ${MAX_ATTEMPTS} (got ${String(opts.attempts)}): this burst is capped at ${MAX_ATTEMPTS}`);
  if (typeof opts.call !== 'function') throw new Error('runBurst needs a read-only call(tx) function: no reader, no attempt');
  if (typeof opts.paramsFor !== 'function') throw new Error('runBurst needs paramsFor(attempt, nowMs): the execute(...) params for each attempt');
  const sleep = typeof opts.sleep === 'function' ? opts.sleep : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const gapMs = Number.isFinite(opts.gapMs) && opts.gapMs > 0 ? opts.gapMs : 0;
  const retryWaits = Array.isArray(opts.retryWaitsMs) ? opts.retryWaitsMs : [1000, 3000];
  if (opts.assetPrice8 === undefined || opts.assetPrice8 === null) throw new Error('runBurst needs assetPrice8: read the USDC USD price from the Aave oracle');
  const assetPrice8 = BigInt(opts.assetPrice8);
  if (!(assetPrice8 > 0n)) throw new Error(`assetPrice8 must be positive (got ${opts.assetPrice8})`);
  const decimals = opts.decimals === undefined ? USDC_DECIMALS : opts.decimals;
  const gasUsd = Number.isFinite(opts.gasUsd) ? opts.gasUsd : 0;
  const rows = [], readFailures = [], missReasons = {}, shortfalls = [];
  let hits = 0, misses = 0, aborted = false;

  for (let i = 1; i <= attempts; i++) {
    let outcome = null;
    let retry = 0;
    while (retry <= retryWaits.length) {
      const params = opts.paramsFor(i, now());
      const tx = { from: opts.from, to: opts.contract, data: SH.encodeExecute(params) };
      let raw;
      try {
        raw = await opts.call(tx);
      } catch (e) {
        if (e && e.revert) {
          outcome = { result: 'miss', reason: SH.decodeError(e) };
          break;
        }
        if (retry < retryWaits.length) { await sleep(retryWaits[retry]); retry++; continue; }
        outcome = { result: 'read-failed', error: redact(String((e && e.message) || e)) };
        break;
      }
      let profit;
      try {
        profit = SH.IFACE2.decodeFunctionResult('execute', raw)[0];
      } catch (e) {
        outcome = { result: 'read-failed', error: 'returned data could not be decoded: ' + redact(String((e && e.message) || e)) };
        break;
      }
      const profitUsd = EN.assetToUsd(profit, assetPrice8, decimals);
      if (profit >= BigInt(params.minProfit)) outcome = { result: 'hit', profitRaw: profit.toString(), profitUsd };
      else outcome = { result: 'miss', reason: `profit ${profit} below minProfit ${params.minProfit}`, profitRaw: profit.toString(), profitUsd };
      break;
    }
    if (outcome.result === 'read-failed') {
      readFailures.push({ attempt: i, error: outcome.error });
      aborted = true;
      break;
    }
    const row = { attempt: i, ...outcome };
    if (row.result === 'hit') hits++;
    else {
      misses++;
      const key = reasonKey(row.reason);
      missReasons[key] = (missReasons[key] || 0) + 1;
      const shortfallRaw = unprofitableShortfall(row.reason);
      if (shortfallRaw !== null) { row.shortfallRaw = shortfallRaw.toString(); shortfalls.push(shortfallRaw); }
    }
    rows.push(row);
    if (gapMs > 0 && i < attempts) await sleep(gapMs);
  }

  const attemptsRun = rows.length;
  const complete = !aborted && readFailures.length === 0 && attemptsRun === attempts;
  const shortfallsUsd = shortfalls.map((x) => EN.assetToUsd(x, assetPrice8, decimals));
  const hitRows = rows.filter((x) => x.result === 'hit');
  const hitProfitUsd = hitRows.reduce((s, x) => s + x.profitUsd, 0);
  return {
    ok: complete,
    mode: 'simulation-only',
    signed: false,
    sent: false,
    gasSpentUsd: 0,
    attemptsRequested: attempts,
    attemptsRun,
    hits,
    misses,
    hitRate: attemptsRun > 0 ? hits / attemptsRun : null,
    complete,
    readFailures,
    missReasons,
    shortfallUsd: shortfallsUsd.length ? { n: shortfallsUsd.length, min: Math.min(...shortfallsUsd), median: median(shortfallsUsd), max: Math.max(...shortfallsUsd) } : { n: 0, min: null, median: null, max: null },
    hitProfitUsd,
    hitProfitBestUsd: hitRows.length ? Math.max(...hitRows.map((x) => x.profitUsd)) : 0,
    hitNetAfterGasUsd: hitProfitUsd - hits * gasUsd,
    gasUsdHypotheticalPerAttempt: gasUsd,
    rows,
  };
}

/** A JSON-RPC reader over one or more endpoints. Never sends a transaction: only the methods asked for. */
function makeTransport({ urls = RPC_URLS, fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('no fetch implementation: cannot reach any RPC');
  const list = (Array.isArray(urls) ? urls : []).map((u) => String(u || '').trim()).filter((u) => /^https?:\/\//.test(u));
  if (!list.length) throw new Error('no RPC URL: set CHRONOS_BURST_RPC_URLS to a comma list of http(s) endpoints');
  let cursor = 0;
  async function request(method, params) {
    let last = null;
    for (let n = 0; n < list.length; n++) {
      const url = list[(cursor + n) % list.length];
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), timeoutMs);
      try {
        const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: ac.signal });
        const text = await r.text();
        let json = null;
        try { json = JSON.parse(text); } catch (e) { json = null; last = new Error(`non-JSON answer (HTTP ${r.status})`); continue; }
        if (!r.ok) { last = new Error(`HTTP ${r.status}`); if (r.status !== 429 && r.status < 500) break; continue; }
        if (!json || typeof json !== 'object') { last = new Error('RPC answer is not an object'); continue; }
        if (json.error) {
          const code = Number(json.error.code);
          const msg = String(json.error.message || 'RPC error');
          const err = new Error(msg);
          const d = json.error.data;
          err.data = typeof d === 'string' ? d : (d && typeof d.data === 'string' ? d.data : null);
          err.code = code;
          if (code === 3 || /revert/i.test(msg)) { err.revert = true; cursor = (cursor + n) % list.length; throw err; }
          last = err;
          continue;
        }
        if (typeof json.result !== 'string') { last = new Error('RPC answer has no result'); continue; }
        cursor = (cursor + n + 1) % list.length;
        return json.result;
      } catch (e) {
        if (e && e.revert) throw e;
        last = e;
      } finally {
        clearTimeout(timer);
      }
    }
    const err = new Error(`${list.length} RPC endpoint(s) failed; last: ${String((last && last.message) || last || 'no answer').slice(0, 160)}`);
    err.transport = true;
    throw err;
  }
  return { request, urls: list };
}

const rpcCall = (transport, to, data) => transport.request('eth_call', [{ to, data }, 'latest']);
const rpcEthCallTx = (transport, tx) => transport.request('eth_call', [{ from: tx.from, to: tx.to, data: tx.data }, 'latest']);
const ptTime = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(ms));

/** The best route in the newest cloud_scans row (the cloud engine writes the routes sorted by netUsd). */
async function bestRouteFromCloud({ fetchImpl = globalThis.fetch, env = process.env, timeoutMs = 8000 } = {}) {
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) throw new Error('no Supabase URL/key for the newest cloud scan: pass --route <from>><to> (for example uniswap_v3>pancake_v3) or set SUPABASE_URL and SUPABASE_SECRET_KEY');
  const endpoint = `${url}/rest/v1/cloud_scans?select=ts,block,best_net_usd,opportunities,routes&order=ts.desc&limit=1`;
  const r = await fetchImpl(endpoint, { headers: { apikey: key, authorization: 'Bearer ' + key, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`cloud_scans read failed HTTP ${r.status}: pass --route <from>><to> or check SUPABASE_URL and SUPABASE_SECRET_KEY`);
  const rows = await r.json();
  if (!Array.isArray(rows) || !rows.length) throw new Error('cloud_scans has no row: pass --route <from>><to>');
  const row = rows[0];
  const routes = Array.isArray(row.routes) ? row.routes.filter((x) => x && typeof x.netUsd === 'number' && typeof x.route === 'string') : [];
  if (!routes.length) throw new Error(`cloud_scans row ${row.ts} has no priced routes: pass --route <from>><to>`);
  const best = routes.reduce((a, b) => (b.netUsd > a.netUsd ? b : a));
  return { route: best.route, netUsd: best.netUsd, ts: row.ts, block: row.block, opportunities: row.opportunities, bestNetUsd: row.best_net_usd };
}

/** The plain-text report for one burst (or for a preflight refusal). */
function formatReport(r) {
  const L = [];
  L.push(`simulation-only flash-loan burst · read ${r.readAtPt} PT (${r.readAt} UTC)`);
  if (r.preflight && r.preflight.ok === false) {
    L.push('  REFUSED before any attempt:');
    for (const p of r.preflight.problems) L.push(`  ✗ ${p}`);
    L.push('  nothing was signed or sent: no key was read and no flash-loan attempt was made.');
    return L.join('\n');
  }
  const s = r.settings || {};
  L.push('  mode: simulation only · each flash-loan attempt is simulated by eth_call · no transaction signed · no gas spent (gas spent: $0)');
  L.push(`  route: ${r.route} (${r.routeSource || 'given'}) · size $${r.sizeUsd} USDC (${r.amountRaw} raw)`);
  L.push(`  contract ${r.contract} · from ${r.from} (eth_call sender only, no key)`);
  L.push(`  chain ${CHAIN_ID} · block ${r.blockBefore}${r.blockAfter === null || r.blockAfter === undefined ? ' (block after: not read)' : ` → ${r.blockAfter}`} · gas ${Number(r.gasPriceGwei).toFixed(6)} gwei · ETH $${r.ethUsd}`);
  L.push(`  floor $${Number(r.floorUsd).toFixed(4)} (MIN_NET_PROFIT_USD ${s.MIN_NET_PROFIT_USD} · FLOOR_GAS_MULT ${s.FLOOR_GAS_MULT}) · minProfit ${r.minProfitRaw} raw · hypothetical gas per attempt $${Number(r.gasUsdIfSentPerAttempt).toFixed(4)}`);
  const rate = r.hitRate === null || r.hitRate === undefined ? 'n/a' : `${(r.hitRate * 100).toFixed(2)}%`;
  L.push(`  flash-loan attempts ${r.attemptsRun} of ${r.attemptsRequested} (each simulated by eth_call) · hits ${r.hits} · misses ${r.misses} · hit rate ${rate} (${r.hits}/${r.attemptsRun})`);
  const reasons = Object.entries(r.missReasons || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  L.push(`  miss reasons: ${reasons.length ? reasons.map(([k, n]) => `${k} ×${n}`).join(' · ') : 'none'}`);
  if (r.shortfallUsd && r.shortfallUsd.n > 0) L.push(`  shortfall to clear the floor (Unprofitable): n ${r.shortfallUsd.n} · min $${r.shortfallUsd.min.toFixed(6)} · median $${r.shortfallUsd.median.toFixed(6)} · max $${r.shortfallUsd.max.toFixed(6)}`);
  if (r.hits > 0) L.push(`  contract profit on hits (after flash fee, before gas): total $${Number(r.hitProfitUsd).toFixed(6)} · best $${Number(r.hitProfitBestUsd).toFixed(6)} · after hypothetical gas $${Number(r.hitNetAfterGasUsd).toFixed(6)}`);
  L.push(`  read failures: ${r.readFailures && r.readFailures.length ? r.readFailures.map((x) => `attempt ${x.attempt}: ${x.error}`).join(' · ') : 'none'}`);
  L.push(`  hypothetical gas if the misses had been sent: $${(r.misses * Number(r.gasUsdIfSentPerAttempt)).toFixed(4)} · spent by this burst: $0`);
  L.push(`  verdict: ${r.ok ? (r.hits > 0 ? `${r.hits} hit(s) in ${r.attemptsRun} flash-loan attempt(s)` : `0 hits in ${r.attemptsRun} flash-loan attempt(s): the route did not clear the floor`) : 'FAILED read: the burst did not complete; read failures are not counted as misses'}`);
  L.push('  nothing was signed or sent: no key was read and no transaction was built.');
  return L.join('\n');
}

/** Live burst: reads the best route, runs the read-only preflight, then the attempts over public RPC endpoints. */
async function runLive(opts = {}) {
  forbidSigning(opts);
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const envFile = opts.envFile === undefined ? LIVE.findEnvFile() : opts.envFile;
  const loaded = CFG.loadConfig(envFile || path.join(process.cwd(), '.env'));
  const envAll = { ...(envFile ? CFG.parseEnvFile(envFile) : {}), ...process.env };
  const cfg = {
    MIN_NET_PROFIT_USD: Number.isFinite(loaded.MIN_NET_PROFIT_USD) ? loaded.MIN_NET_PROFIT_USD : DEFAULTS.MIN_NET_PROFIT_USD,
    FLOOR_GAS_MULT: Number.isFinite(loaded.FLOOR_GAS_MULT) ? loaded.FLOOR_GAS_MULT : DEFAULTS.FLOOR_GAS_MULT,
    GAS_UNITS_ASSUMED: Number.isFinite(loaded.GAS_UNITS_ASSUMED) ? loaded.GAS_UNITS_ASSUMED : DEFAULTS.GAS_UNITS_ASSUMED,
    DEADLINE_SECONDS: Number.isFinite(loaded.DEADLINE_SECONDS) ? loaded.DEADLINE_SECONDS : DEFAULTS.DEADLINE_SECONDS,
    SIZE_LADDER_USD: Array.isArray(loaded.SIZE_LADDER_USD) && loaded.SIZE_LADDER_USD.length ? loaded.SIZE_LADDER_USD : DEFAULTS.SIZE_LADDER_USD,
  };
  const cfgSource = { MIN_NET_PROFIT_USD: envAll.MIN_NET_PROFIT_USD !== undefined ? 'env' : 'default', FLOOR_GAS_MULT: envAll.FLOOR_GAS_MULT !== undefined ? 'env' : 'default', GAS_UNITS_ASSUMED: envAll.GAS_UNITS_ASSUMED !== undefined ? 'env' : 'default', DEADLINE_SECONDS: envAll.DEADLINE_SECONDS !== undefined ? 'env' : 'default' };
  const sizeUsd = opts.sizeUsd === undefined || opts.sizeUsd === null ? cfg.SIZE_LADDER_USD[0] : Number(opts.sizeUsd);
  if (!Number.isFinite(sizeUsd) || sizeUsd <= 0) throw new Error(`--size must be a positive USD amount (got ${String(opts.sizeUsd)})`);
  const contract = String(opts.contract || envAll.CHRONOS_FLASH_ARB_ADDRESS || DEFAULT_CONTRACT).trim();
  const from = String(opts.from || envAll.GAS_WALLET_ADDRESS || OPERATOR).trim();
  const attempts = opts.attempts === undefined ? MAX_ATTEMPTS : opts.attempts;
  const burstUrlsRaw = process.env.CHRONOS_BURST_RPC_URLS || envAll.CHRONOS_BURST_RPC_URLS;
  const urls = opts.urls || (burstUrlsRaw ? String(burstUrlsRaw).split(',') : RPC_URLS);
  const venues = opts.venues || loadVenues(opts.venuesFile || LIVE.VENUES_FILE);
  const readAtMs = Date.now();
  const readAt = new Date(readAtMs).toISOString();

  let route, routeSource;
  if (opts.route) {
    route = parseRoute(opts.route);
    routeSource = 'command line';
  } else {
    const best = await bestRouteFromCloud({ fetchImpl, env: envAll });
    route = parseRoute(best.route);
    routeSource = `newest cloud_scans row ${best.ts} block ${best.block} (net $${Number(best.netUsd).toFixed(6)}, read-only scan)`;
  }
  const transport = makeTransport({ urls, fetchImpl, timeoutMs: opts.timeoutMs || 8000 });
  const baseRow = { readAt, readAtPt: ptTime(readAtMs), route: route.id, routeSource, contract, from, sizeUsd, attemptsRequested: attempts };
  const refuse = (preflight) => {
    const report = { ok: false, ...baseRow, mode: 'simulation-only', signed: false, sent: false, gasSpentUsd: 0, preflight };
    return { ok: false, exitCode: 1, report, text: formatReport(report) };
  };

  let chainId, blockBefore, gasPriceWei;
  const coupon = {};
  try {
    chainId = Number(BigInt(await transport.request('eth_chainId', [])));
    blockBefore = Number(BigInt(await transport.request('eth_blockNumber', [])));
    gasPriceWei = BigInt(await transport.request('eth_gasPrice', []));
    const code = await transport.request('eth_getCode', [contract, 'latest']);
    coupon.code = code;
    const usdcHex = await rpcCall(transport, AAVE_ORACLE, AAVE_IFACE.encodeFunctionData('getAssetPrice', [USDC]));
    coupon.usdcPrice8 = AAVE_IFACE.decodeFunctionResult('getAssetPrice', usdcHex)[0];
    coupon.usdcUsd = Number(coupon.usdcPrice8) / 1e8;
    if (!Number.isFinite(coupon.usdcUsd) || coupon.usdcUsd <= 0) throw new Error(`Aave USDC price is not positive: ${coupon.usdcUsd}`);
  } catch (e) {
    return refuse({ ok: false, problems: ['preflight read failed: ' + redact(String((e && e.message) || e))] });
  }

  const amountRaw = EN.usdToAsset(sizeUsd, coupon.usdcPrice8, USDC_DECIMALS);
  const paramsPreview = buildParams({ route, venues, sizeUsd, minProfit: 1n, deadlineSeconds: cfg.DEADLINE_SECONDS, usdcPrice8: coupon.usdcPrice8 });
  const routers = paramsPreview.legs.map((l) => l.target);
  let pf;
  try {
    const poolHex = await rpcCall(transport, contract, SH.IFACE2.encodeFunctionData('POOL', []));
    const pool = SH.IFACE2.decodeFunctionResult('POOL', poolHex)[0];
    const premiumHex = await rpcCall(transport, pool, AAVE_IFACE.encodeFunctionData('FLASHLOAN_PREMIUM_TOTAL', []));
    const premiumBps = Number(AAVE_IFACE.decodeFunctionResult('FLASHLOAN_PREMIUM_TOTAL', premiumHex)[0]);
    const ethUsdHex = await rpcCall(transport, AAVE_ORACLE, AAVE_IFACE.encodeFunctionData('getAssetPrice', [WETH]));
    const ethUsd = Number(AAVE_IFACE.decodeFunctionResult('getAssetPrice', ethUsdHex)[0]) / 1e8;
    if (!Number.isFinite(premiumBps) || premiumBps < 0 || premiumBps > 1000) throw new Error(`flash premium is not a sane bps value: ${premiumBps}`);
    if (!Number.isFinite(ethUsd) || ethUsd <= 0) throw new Error(`Aave ETH price is not positive: ${ethUsd}`);
    pf = await preflight({
      chainId,
      getCode: async () => coupon.code,
      call: (to, data) => rpcCall(transport, to, data),
      contract,
      from,
      asset: USDC,
      amount: amountRaw,
      routers,
    });
    if (!pf.ok) return refuse(pf);
    coupon.premiumBps = premiumBps; coupon.ethUsd = ethUsd; coupon.pool = pool;
  } catch (e) {
    return refuse({ ok: false, problems: ['preflight read failed: ' + redact(String((e && e.message) || e))] });
  }

  const gasUsd = EN.gasCostUsd({ gasPriceWei, gasUnits: cfg.GAS_UNITS_ASSUMED, ethUsd: coupon.ethUsd });
  const floorUsd = EN.floorUsd(cfg, gasUsd);
  let minProfitRaw = EN.usdToAsset(floorUsd, coupon.usdcPrice8, USDC_DECIMALS);
  if (minProfitRaw < 1n) minProfitRaw = 1n;
  const paramsBase = { route, venues, sizeUsd, minProfit: minProfitRaw, deadlineSeconds: cfg.DEADLINE_SECONDS, usdcPrice8: coupon.usdcPrice8 };
  let burst;
  try {
    burst = await runBurst({
      attempts,
      from,
      contract,
      assetPrice8: coupon.usdcPrice8,
      gasUsd,
      gapMs: opts.gapMs === undefined ? 150 : opts.gapMs,
      now: opts.now,
      sleep: opts.sleep,
      paramsFor: (i, nowMs) => buildParams({ ...paramsBase, nowSec: Math.floor(nowMs / 1000) }),
      call: (tx) => rpcEthCallTx(transport, tx),
    });
  } catch (e) {
    return refuse({ ok: false, problems: [redact(String((e && e.message) || e))] });
  }
  let blockAfter = null;
  try { blockAfter = Number(BigInt(await transport.request('eth_blockNumber', []))); } catch (e) { blockAfter = null; }

  const report = {
    ...burst,
    readAt,
    readAtPt: ptTime(readAtMs),
    route: route.id,
    routeSource,
    contract,
    from,
    sizeUsd,
    amountRaw: amountRaw.toString(),
    premiumBps: coupon.premiumBps,
    pool: coupon.pool,
    blockBefore,
    blockAfter,
    gasPriceWei: gasPriceWei.toString(),
    gasPriceGwei: Number(gasPriceWei) / 1e9,
    ethUsd: coupon.ethUsd,
    gasUsdIfSentPerAttempt: gasUsd,
    floorUsd,
    minProfitRaw: minProfitRaw.toString(),
    settings: { ...cfg, source: cfgSource },
    poolSource: `contract POOL() = ${coupon.pool}`,
    ethUsdSource: `Aave oracle ${AAVE_ORACLE} getAssetPrice(WETH)`,
  };
  const outFile = opts.outFile || path.join(LIVE.DATA, `burst-${readAt.replace(/[:.]/g, '-')}.json`);
  let file = null;
  try {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n');
    file = outFile;
  } catch (e) {
    report.reportWriteError = redact(String((e && e.message) || e));
  }
  return { ok: report.ok, exitCode: report.ok ? 0 : 1, report, file, text: formatReport(report) };
}

/** chronos burst: parse the flags, run one live burst, print the report or its JSON, return the exit code. */
async function cli(args = []) {
  if (args.includes('--help') || args.includes('-h')) { console.log(USAGE); return 0; }
  const flag = (name) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] !== undefined && !String(args[i + 1]).startsWith('--') ? args[i + 1] : null; };
  const attemptsArg = flag('--attempts');
  const attempts = attemptsArg === null ? MAX_ATTEMPTS : Number(attemptsArg);
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > MAX_ATTEMPTS) { console.log(`✗ attempts must be a whole number from 1 to ${MAX_ATTEMPTS} (got ${attemptsArg === null ? String(attempts) : attemptsArg}): this burst is capped at ${MAX_ATTEMPTS}; nothing was signed or sent`); return 2; }
  const sizeArg = flag('--size');
  const sizeUsd = sizeArg === null ? undefined : Number(sizeArg);
  if (sizeArg !== null && (!Number.isFinite(sizeUsd) || sizeUsd <= 0)) { console.log(`✗ --size must be a positive USD amount (got ${sizeArg}); nothing was signed or sent`); return 2; }
  const gapArg = flag('--gap-ms');
  const gapMs = gapArg === null ? 150 : Number(gapArg);
  if (!Number.isFinite(gapMs) || gapMs < 0 || gapMs > 5000) { console.log(`✗ --gap-ms must be 0 to 5000 (got ${gapArg}); nothing was signed or sent`); return 2; }
  let r;
  try {
    r = await runLive({ attempts, route: flag('--route'), sizeUsd, from: flag('--from'), contract: flag('--contract'), outFile: flag('--out'), gapMs });
  } catch (e) {
    console.log('✗ ' + redact(String((e && e.message) || e)) + ' (nothing was signed or sent)');
    return e && e.routeError ? 2 : 1;
  }
  if (args.includes('--json')) console.log(JSON.stringify(r.report, null, 2));
  else {
    console.log(r.text);
    if (r.file) console.log(`report written: ${r.file}`);
    if (r.report && r.report.reportWriteError) console.log(`✗ report file not written: ${r.report.reportWriteError}`);
  }
  return r.exitCode;
}

module.exports = { MAX_ATTEMPTS, CHAIN_ID, USDC, WETH, FEE, RPC_URLS, USAGE, forbidSigning, parseRoute, loadVenues, legFor, buildParams, preflight, runBurst, makeTransport, bestRouteFromCloud, formatReport, runLive, cli };
