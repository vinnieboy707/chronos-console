// PURPOSE: Livereport module or file in chronos-console.
'use strict';
// THE LIVE REPORT — one read-only answer to "is it alive": heartbeat age (cloud engine row in public.heartbeats),
// open positions (public.chain_positions), gas (Arbitrum One gas price and gas-wallet ETH balance), the release mirror
// tag (newest public.releases version) and the live send gate. Every field names its source and read time. A failed
// read is FAILED (ok false, value null, why), never zero. No key is printed, nothing is signed and nothing is sent.

const fs = require('fs');
const path = require('path');
const B = require('./beat.cjs');
const EP = require('./execpolicy.cjs');

const CONSOLE = path.join(__dirname, '..');
const ENGINE_SERVICE = 'chronos-engine@supabase-cloud';
const FRESH_SEC = 300;
const DEFAULT_RPC = 'https://arb1.arbitrum.io/rpc';
const NO_KEY = 'no Supabase key is set: set SUPABASE_SECRET_KEY (an sb_secret_ key), or the legacy SUPABASE_SERVICE_KEY';
const SOURCE_HB = `public.heartbeats via Supabase REST (service ${ENGINE_SERVICE})`;
const SOURCE_POS = 'public.chain_positions via Supabase REST';
const SOURCE_MIRROR = 'public.releases via Supabase REST (release mirror)';
const SOURCE_GAS = 'Arbitrum One RPC eth_chainId/eth_gasPrice/eth_getBalance';
const SOURCE_GATE = 'live heartbeat + execution policy + gas ceiling';

const why = (e) => String((e && e.message) || e || 'unknown error').slice(0, 160);
const numOrNull = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const readPkgVersion = () => {
  try { return String(JSON.parse(fs.readFileSync(path.join(CONSOLE, 'package.json'), 'utf8')).version || ''); }
  catch (_) { return null; /* an unreadable package.json leaves the current version unknown */ }
};

async function restGet(pathname, { get, fetchImpl, timeoutMs = 8000 }) {
  const { key, name } = B.keyOf(get);
  if (!key) return { ok: false, rows: null, why: NO_KEY };
  const base = String(get('SUPABASE_URL') || B.DEFAULT_PROJECT).trim().replace(/\/+$/, '');
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetchImpl(`${base}/rest/v1/${pathname}`, {
      method: 'GET',
      headers: B.headersFor(key, { accept: 'application/json' }),
      signal: ac.signal,
    });
    if (!r.ok) return { ok: false, rows: null, why: r.status === 401 ? B.refused(name) : `HTTP ${r.status}` };
    const rows = await r.json();
    if (!Array.isArray(rows)) return { ok: false, rows: null, why: 'answer was not a JSON list' };
    return { ok: true, rows, why: null };
  } catch (e) {
    return { ok: false, rows: null, why: ac.signal.aborted ? `no answer within ${timeoutMs} ms` : why(e) };
  } finally {
    clearTimeout(timer);
  }
}

async function readHeartbeat({ get, fetchImpl, now }) {
  const readAt = new Date(now).toISOString();
  const base = {
    ok: false, service: ENGINE_SERVICE, ts: null, ageSec: null, ageMin: null, mode: null, version: null,
    pass: null, lastBlock: null, sends: null, contractPaused: null, gasGwei: null, ethUsd: null,
    fresh: false, live: false, why: null, source: SOURCE_HB, readAt,
  };
  const q = `heartbeats?service=eq.${encodeURIComponent(ENGINE_SERVICE)}&select=service,ts,mode,version,detail&order=ts.desc&limit=1`;
  const r = await restGet(q, { get, fetchImpl });
  if (!r.ok) return { ...base, why: r.why };
  if (!r.rows.length) return { ...base, why: `no heartbeat row for ${ENGINE_SERVICE}` };
  const raw = r.rows[0] || {};
  const at = Date.parse(raw.ts);
  if (!Number.isFinite(at)) return { ...base, why: `the heartbeat has no readable ts (${String(raw.ts)})` };
  const ageSec = Math.max(0, Math.round((now - at) / 1000));
  const detail = raw.detail && typeof raw.detail === 'object' ? raw.detail : {};
  const contract = detail.contract && typeof detail.contract === 'object' ? detail.contract : null;
  const fresh = ageSec <= FRESH_SEC;
  return {
    ...base, ok: true, service: raw.service || ENGINE_SERVICE, ts: raw.ts, ageSec, ageMin: +(ageSec / 60).toFixed(2),
    mode: raw.mode || null, version: raw.version || null, pass: numOrNull(detail.pass), lastBlock: numOrNull(detail.lastBlock),
    sends: typeof detail.sends === 'boolean' ? detail.sends : null,
    contractPaused: contract && typeof contract.paused === 'boolean' ? contract.paused : null,
    gasGwei: numOrNull(detail.gasGwei), ethUsd: numOrNull(detail.ethUsd),
    fresh, live: fresh && raw.mode !== 'BOOT', why: null,
  };
}

async function readPositions({ get, fetchImpl, now }) {
  const readAt = new Date(now).toISOString();
  const base = {
    ok: false, count: null, verifiedCount: null, unverifiedCount: null, rows: [],
    definition: 'every row in public.chain_positions is an open position (R7)', why: null, source: SOURCE_POS, readAt,
  };
  const q = 'chain_positions?select=id,chain,token_symbol,amount,cost_basis_usd,opened_at,verified,source_project,updated_at&order=id.asc';
  const r = await restGet(q, { get, fetchImpl });
  if (!r.ok) return { ...base, why: r.why };
  const rows = r.rows.map((x) => ({
    id: x.id === undefined ? null : x.id,
    chain: x.chain || null,
    token: x.token_symbol || null,
    amount: x.amount === undefined ? null : x.amount,
    costBasisUsd: numOrNull(x.cost_basis_usd),
    openedAt: x.opened_at || null,
    verified: x.verified === true,
    source: x.source_project || null,
    updatedAt: x.updated_at || null,
  }));
  if (!rows.length) {
    const second = await restGet('chain_positions?select=id&limit=1', { get, fetchImpl });
    if (!second.ok) return { ...base, why: `empty list not confirmed: ${second.why}` };
    if (second.rows.length) return { ...base, why: 'two reads disagreed: the first was empty and the second was not' };
  }
  return {
    ...base, ok: true, count: rows.length, verifiedCount: rows.filter((x) => x.verified).length,
    unverifiedCount: rows.filter((x) => !x.verified).length, rows, why: null,
  };
}

function cmpVersion(a, b) {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

async function readMirror({ get, fetchImpl, now, currentVersion }) {
  const readAt = new Date(now).toISOString();
  const current = currentVersion || readPkgVersion();
  const base = { ok: false, tag: null, version: null, currentVersion: current, behind: null, createdAt: null, why: null, source: SOURCE_MIRROR, readAt };
  const r = await restGet('releases?select=version,created_at&order=created_at.desc&limit=1', { get, fetchImpl });
  if (!r.ok) return { ...base, why: r.why };
  const raw = r.rows[0];
  if (!raw) return { ...base, why: 'no row in public.releases' };
  const version = String(raw.version || '').trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) return { ...base, why: `newest release has no readable version (${String(raw.version)})` };
  if (!/^\d+\.\d+\.\d+$/.test(String(current || ''))) return { ...base, version, why: `current version is unreadable (${String(current)})` };
  return {
    ...base, ok: true, tag: `v${version}`, version, currentVersion: current,
    behind: cmpVersion(version, current) < 0, createdAt: raw.created_at || null, why: null,
  };
}

async function defaultChainReader({ get, address }) {
  const url = String(get('ARB_RPC_URL') || get('ARBITRUM_RPC_URL') || get('ALCHEMY_RPC_URL') || DEFAULT_RPC).trim();
  const provider = require('./chain.cjs').fixedProvider(url, { chainId: 42161, timeoutMs: 15000, get });
  try {
    const cid = BigInt(await provider.send('eth_chainId', []));
    if (cid !== 42161n) throw new Error(`RPC reports chain ${cid}, not Arbitrum One (42161)`);
    const [gp, bal] = await Promise.all([provider.send('eth_gasPrice', []), provider.getBalance(address)]);
    const gwei = Number(BigInt(gp)) / 1e9;
    const walletEth = Number(require('ethers').formatUnits(bal, 18));
    if (!Number.isFinite(gwei) || !Number.isFinite(walletEth)) throw new Error('gas read returned a non-number');
    return { chainId: 42161, gwei, walletEth };
  } finally {
    try { provider.destroy(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* provider already closed */ }
  }
}

async function readGas({ get, now, chainReader }) {
  const readAt = new Date(now).toISOString();
  const ceiling = numOrNull(get('GAS_CEILING_GWEI'));
  const ceilingGwei = ceiling !== null && ceiling > 0 ? ceiling : null;
  const address = String(get('GAS_WALLET_ADDRESS') || '').trim();
  const base = {
    ok: false, gwei: null, ceilingGwei, waiting: null, walletAddress: null, walletEth: null,
    chainId: null, why: null, source: SOURCE_GAS, readAt,
  };
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return { ...base, why: 'GAS_WALLET_ADDRESS is not set to an address' };
  try {
    const r = await (chainReader || defaultChainReader)({ get, address });
    const gwei = numOrNull(r && r.gwei);
    const walletEth = numOrNull(r && r.walletEth);
    if (gwei === null || walletEth === null) return { ...base, walletAddress: address, why: 'gas read returned no number' };
    if (Number(r.chainId) !== 42161) return { ...base, walletAddress: address, why: `RPC reports chain ${r.chainId}, not Arbitrum One (42161)` };
    return {
      ...base, ok: true, gwei, walletAddress: address, walletEth, chainId: 42161,
      waiting: ceilingGwei !== null ? gwei > ceilingGwei : null, why: null,
    };
  } catch (e) {
    return { ...base, walletAddress: address, why: why(e) };
  }
}

function gateFor({ heartbeat, gas, get }) {
  const policy = EP.readExecPolicy(get);
  const reasons = [];
  if (!heartbeat.ok) reasons.push(`heartbeat unread: ${heartbeat.why || 'FAILED'}`);
  else {
    if (heartbeat.mode === 'SHADOW') reasons.push('engine mode is SHADOW: sends nothing');
    else if (heartbeat.mode === 'BOOT') reasons.push('engine mode is BOOT: a boot row is not a pass');
    else if (heartbeat.mode !== 'LIVE') reasons.push(`engine mode is ${heartbeat.mode || 'unknown'}, not LIVE`);
    if (heartbeat.sends === false) reasons.push('heartbeat reports sends: false');
    if (!heartbeat.fresh) reasons.push(`heartbeat is stale: ${heartbeat.ageSec} s old (limit ${FRESH_SEC} s)`);
    if (heartbeat.contractPaused === true) reasons.push('contract paused: true');
  }
  if (policy.policy.CHRONOS_MODE === 'shadow') reasons.push('CHRONOS_MODE=shadow');
  for (const p of policy.problems) reasons.push(`policy: ${p}`);
  if (!gas.ok) reasons.push(`gas read failed: ${gas.why || 'FAILED'}`);
  else {
    if (gas.waiting === true) reasons.push(`gas ${gas.gwei} gwei above ceiling ${gas.ceilingGwei}`);
    if (gas.walletEth !== null && gas.walletEth < policy.policy.EXEC_MIN_GAS_ETH) reasons.push(`gas wallet holds ${gas.walletEth} ETH; needs >= ${policy.policy.EXEC_MIN_GAS_ETH}`);
  }
  if (!String(get('CHRONOS_EXECUTOR_ADDRESS') || '').trim()) reasons.push('CHRONOS_EXECUTOR_ADDRESS is not set');
  const open = reasons.length === 0;
  const status = !heartbeat.ok ? 'FAILED' : open ? 'open' : 'closed';
  return {
    ok: heartbeat.ok, status, open, mode: heartbeat.mode || null, sends: heartbeat.sends,
    paused: heartbeat.contractPaused, reasons, engine: heartbeat.service, source: SOURCE_GATE,
  };
}

async function collect({ get = () => undefined, fetchImpl = globalThis.fetch, now = Date.now(), chainReader = null, currentVersion = null } = {}) {
  const at = new Date(now).toISOString();
  const pkgVersion = currentVersion || readPkgVersion();
  const shared = { get, fetchImpl, now };
  const [heartbeat, openPositions, gas, mirror] = await Promise.all([
    readHeartbeat(shared),
    readPositions(shared),
    readGas({ get, now, chainReader }),
    readMirror({ ...shared, currentVersion: pkgVersion }),
  ]);
  const gate = gateFor({ heartbeat, gas, get });
  const failures = [];
  if (!heartbeat.ok) failures.push(`heartbeat: ${heartbeat.why || 'FAILED'}`);
  else if (!heartbeat.live) failures.push(`heartbeat: ${heartbeat.mode === 'BOOT' ? 'mode BOOT is not a running engine' : `stale: ${heartbeat.ageSec} s old (limit ${FRESH_SEC} s)`}`);
  if (!openPositions.ok) failures.push(`openPositions: ${openPositions.why || 'FAILED'}`);
  if (!gas.ok) failures.push(`gas: ${gas.why || 'FAILED'}`);
  if (!mirror.ok) failures.push(`mirror: ${mirror.why || 'FAILED'}`);
  const alive = !!(heartbeat.ok && heartbeat.live);
  return {
    ok: alive && failures.length === 0,
    alive,
    at,
    version: pkgVersion,
    heartbeatAgeSec: heartbeat.ageSec,
    heartbeatAgeMin: heartbeat.ageMin,
    heartbeat,
    openPositions,
    gas,
    mirrorTag: mirror.tag,
    mirror,
    gateStatus: gate.status,
    gate,
    failures,
  };
}

function exitCode(r) { return r && r.ok === true ? 0 : 1; }

module.exports = { collect, exitCode, gateFor, cmpVersion, ENGINE_SERVICE, FRESH_SEC };
