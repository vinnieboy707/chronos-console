// PURPOSE: Multichain module or file in chronos-console.
'use strict';
// Multichain read and quote: every chain in lib/networks.cjs (Ethereum, Arbitrum One, Base, OP Mainnet) is read from
// its own registry entry and quoted through the Uniswap V3 QuoterV2 address that entry carries. Read-only: this file
// has no key, no wallet and no send path.
//
// Pacing and failure rules:
//   · every host is paced from lib/components.cjs GAPS (500 ms for every public chain endpoint, which is headroom under
//     their best-effort limits; the gap applies across calls, not just inside one chain read);
//   · the first HTTP 429 (or a JSON-RPC limit error) cools that host for Retry-After, or 1 s when no header is given,
//     and up to 60 s; the read moves to the next endpoint at once and later reads skip the cooled host;
//   · a failed read returns status FAILED with the reason and null values. It never returns 0 or an empty string as
//     if the chain had answered.
const { Interface } = require('ethers');
const N = require('./networks.cjs');
const { GAPS } = require('./components.cjs');

const QUOTE_ABI = [
  'function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) view returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)',
];
const QI = new Interface(QUOTE_ABI);
const QUOTE_FEE = 500; // 0.05% WETH/USDC pool, the deepest stable pair on each chain
const LIMIT_RE = /429|rate.?limit|too many requests|request.*exceeded|limit exceeded/i;

function hostOf(url) {
  try { return new URL(String(url)).hostname.toLowerCase(); }
  catch (_) { return 'DEFAULT'; }
}

function gapFor(url) {
  const h = hostOf(url);
  for (const [k, v] of Object.entries(GAPS)) {
    if (k === 'DEFAULT') continue;
    if (h === k || h.endsWith('.' + k)) return v;
  }
  return GAPS.DEFAULT;
}

const msgOf = (e) => String((e && (e.message || e.shortMessage)) || e).replace(/\s+/g, ' ').slice(0, 180);

class PacedRpc {
  constructor({ fetchImpl = globalThis.fetch, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), timeoutMs = 15000, get = () => undefined } = {}) {
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.sleep = sleep;
    this.timeoutMs = timeoutMs;
    this.get = get;
    this.nextAt = new Map();
    this.coolUntil = new Map();
    this.calls = 0;
    this.limits = 0;
  }
  gapMsFor(url) { return gapFor(url); }
  isCooling(url) { return (this.coolUntil.get(hostOf(url)) || 0) > this.now(); }
  coolingLabel(url) {
    const ms = Math.max(0, (this.coolUntil.get(hostOf(url)) || 0) - this.now());
    return `${Math.ceil(ms / 1000)} s`;
  }
  async call(url, method, params = []) {
    const host = hostOf(url);
    const wait = Math.max(this.nextAt.get(host) || 0, this.coolUntil.get(host) || 0) - this.now();
    if (wait > 0) await this.sleep(wait);
    this.nextAt.set(host, this.now() + this.gapMsFor(url));
    this.calls++;
    let res;
    try {
      res = await this.fetchImpl(url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: this.calls, method, params }),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(this.timeoutMs) : undefined,
      });
    } catch (e) {
      throw new Error(`no connection to ${host}: ${msgOf(e)}`);
    }
    const status = Number(res && res.status);
    if (status === 429) {
      this.limits++;
      let ra = null;
      try { ra = res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null; } catch (_) { ra = null; }
      const sec = Number(ra);
      const ms = Math.min(60000, Math.max(1000, Number.isFinite(sec) && sec > 0 ? sec * 1000 : 1000));
      this.coolUntil.set(host, this.now() + ms);
      throw Object.assign(new Error(`${host} rate-limited (HTTP 429); backed off ${Math.round(ms / 1000)} s`), { limit: true, status: 429 });
    }
    if (!(status >= 200 && status < 300)) throw new Error(`${host} HTTP ${status || 'error'}`);
    let body;
    try { body = await res.json(); }
    catch (_) { throw new Error(`${host} returned a non-JSON answer`); }
    if (body && body.error) {
      const m = String(body.error.message || JSON.stringify(body.error));
      if (LIMIT_RE.test(m)) {
        this.limits++;
        this.coolUntil.set(host, this.now() + 1000);
        throw Object.assign(new Error(`${host} rate limit: ${m.slice(0, 100)}`), { limit: true });
      }
      throw Object.assign(new Error(`${host}: ${m.slice(0, 140)}`), { rpc: true });
    }
    if (!body || !('result' in body)) throw new Error(`${host} answered without a result`);
    return body.result;
  }
}

const keyOf = (net) => Object.keys(N.NETWORKS).find((k) => N.NETWORKS[k] === net) || null;

/**
 * Try each endpoint of a chain in registry order, skipping a host that is cooling down after a 429. fn gets
 * { url, name, call } after the chain id has been proven. Returns { ok, value, endpoint } or { ok:false, why, tried }.
 */
async function attemptChain(net, rpc, fn) {
  const endpoints = N.fallbackRpcs(net, rpc.get);
  if (!endpoints.length) return { ok: false, why: `FAILED: no RPC endpoint configured for ${net.name} (${net.id})`, tried: [] };
  const tried = [];
  for (const ep of endpoints) {
    if (ep.answers === false) { tried.push(`${ep.name}: skipped (measured not answering)`); continue; }
    if (rpc.isCooling(ep.url)) { tried.push(`${ep.name}: cooling down after a 429 (${rpc.coolingLabel(ep.url)} left)`); continue; }
    try {
      const cid = Number(BigInt(await rpc.call(ep.url, 'eth_chainId', [])));
      if (cid !== net.id) { tried.push(`${ep.name}: answers as chain ${cid}, not ${net.name} (${net.id})`); continue; }
      const value = await fn({ url: ep.url, name: ep.name, call: (method, params) => rpc.call(ep.url, method, params) });
      return { ok: true, endpoint: ep, value, tried };
    } catch (e) { tried.push(`${ep.name}: ${msgOf(e)}`); }
  }
  return { ok: false, why: `FAILED: every RPC failed for ${net.name} (${net.id}): ${tried.join('; ')}`, tried };
}

async function quoteAt(net, call) {
  if (!net.uniswapV3QuoterV2 || !net.usdc || !net.weth) throw new Error(`${net.name} has no quote configuration (quoter, USDC, WETH)`);
  const amountIn = BigInt(net.quoteAmountIn || '10000000000000000');
  const data = QI.encodeFunctionData('quoteExactInputSingle', [{
    tokenIn: net.weth, tokenOut: net.usdc, amountIn, fee: QUOTE_FEE, sqrtPriceLimitX96: 0n,
  }]);
  const raw = await call('eth_call', [{ to: net.uniswapV3QuoterV2, data }, 'latest']);
  let amountOut;
  try { amountOut = QI.decodeFunctionResult('quoteExactInputSingle', raw)[0]; }
  catch (e) { throw new Error(`quote answer could not be decoded: ${msgOf(e)}`); }
  if (!(amountOut > 0n)) throw new Error('quote returned zero output');
  const block = Number(BigInt(await call('eth_blockNumber', [])));
  return {
    status: 'OK', ok: true, chainId: net.id, tokenIn: net.weth, tokenOut: net.usdc, amountIn: amountIn.toString(),
    amountOut: amountOut.toString(), fee: QUOTE_FEE, block,
  };
}

/** Read, verify and quote one chain from its registry entry. Never returns 0 for a failed read. */
async function readChain(key, opts = {}) {
  const net = typeof key === 'object' && key ? key : N.resolve(key);
  const k = net ? keyOf(net) : null;
  const at = new Date(opts.isoNow || Date.now()).toISOString();
  const base = { key: k || String(key), name: net ? net.name : String(key), chainId: net ? net.id : null, readAt: at };
  const fail = (why, extra = {}) => ({
    ...base, status: 'FAILED', ok: false, failed: [why], verify: { ok: false, checks: [] },
    quote: { status: 'FAILED', ok: false, why, amountOut: null, block: null }, block: null, rpc: null, ...extra,
  });
  if (!net) return fail(`unknown chain "${key}"`);
  const rpc = opts.rpc || new PacedRpc({ ...opts, get: opts.get });
  const res = await attemptChain(net, rpc, async ({ name, call }) => {
    const checks = [];
    for (const c of N.CONTRACTS) {
      if (net[c] === null) { checks.push({ what: c, ok: true, absent: true, detail: 'not deployed on this chain' }); continue; }
      let code;
      try { code = await call('eth_getCode', [net[c], 'latest']); }
      catch (e) { if (e && e.rpc) { checks.push({ what: c, ok: false, detail: `FAILED to read code at ${net[c]}: ${msgOf(e)}` }); continue; } throw e; }
      const size = Math.max(0, (String(code || '0x').length - 2) / 2);
      checks.push({ what: c, ok: size > 0, detail: size > 0 ? `${size} bytes at ${net[c]}` : `no code at ${net[c]}` });
    }
    const verify = { ok: checks.every((c) => c.ok), checks };
    let quote;
    try { quote = await quoteAt(net, call); }
    catch (e) {
      if (!(e && e.limit) && !/(no connection|HTTP \d|non-JSON)/i.test(msgOf(e)) && !(e && e.rpc)) throw e;
      quote = { status: 'FAILED', ok: false, why: msgOf(e), amountOut: null, block: null };
    }
    const failed = [];
    if (!verify.ok) for (const c of checks.filter((x) => !x.ok)) failed.push(`${c.what}: ${c.detail}`);
    if (!quote.ok) failed.push(`quote: ${quote.why}`);
    // a host-level quote failure (429/limit/network) is retried on the next endpoint; a chain-level failure is final
    if (!quote.ok && verify.ok && /rate.?limit|429|no connection|HTTP \d|non-JSON/i.test(quote.why)) {
      throw new Error(`quote failed on ${name}: ${quote.why}`);
    }
    const ok = verify.ok && quote.ok;
    return { status: ok ? 'OK' : 'FAILED', ok, failed, verify, quote, block: quote.block ?? null, rpc: name };
  });
  if (!res.ok) return fail(res.why, { tried: res.tried });
  return { ...base, ...res.value, tried: res.tried, readAt: at };
}

/** Read every registered chain (or the keys given). Overall ok only when every chain is OK. */
async function readAll(opts = {}) {
  const keys = Array.isArray(opts.chains) && opts.chains.length ? opts.chains : Object.keys(N.NETWORKS);
  const rpc = opts.rpc || new PacedRpc({ ...opts });
  const rows = [];
  for (const key of keys) rows.push(await readChain(key, { ...opts, rpc }));
  return { ok: rows.length > 0 && rows.every((r) => r.ok), chains: rows, readAt: new Date(opts.isoNow || Date.now()).toISOString() };
}

module.exports = {
  PacedRpc, attemptChain, readChain, readAll, quoteAt, hostOf, gapFor, QUOTE_ABI, QUOTE_FEE, QI,
};
