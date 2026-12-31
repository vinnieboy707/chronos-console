// PURPOSE: Livepricegate helpers module or file in chronos-console.
'use strict';
// Helpers for test/livepricegate.test.cjs: ABI encoders for fixture responses, a fixture-backed call(), a stand-in node
// for lib/live.cjs snapshot() (Multicall3 included), and a small keccak256 (to verify the hardcoded function selectors).
// Every answer here is a stand-in; the real counterpart is test/livepricegate.real.test.cjs and chronos verify-real
// (live-price-gate), registered with the recorded fixture in test/counterparts.json.
const G = require(process.env.GATE_PATH || '../lib/livePriceGate.cjs');

const TWO256 = 1n << 256n;
const pad = (n) => { let x = BigInt(n); if (x < 0n) x += TWO256; return x.toString(16).padStart(64, '0'); };
const encRound = ({ roundId = 1n, answer, startedAt, updatedAt, answeredInRound = roundId }) => '0x' + [roundId, answer, startedAt, updatedAt, answeredInRound].map(pad).join('');
const encUint = (n) => '0x' + pad(n);
function encString(s) {
  const b = Buffer.from(s, 'utf8').toString('hex'); const words = Math.ceil(b.length / 64) || 1;
  return '0x' + pad(32) + pad(b.length / 2) + b.padEnd(words * 64, '0');
}
// observe() returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128s)
function encObserve(ticks, spl = ticks.map(() => 1n)) {
  const n = ticks.length; const offA = 64; const offB = offA + 32 * (n + 1);
  return '0x' + pad(offA) + pad(offB) + pad(n) + ticks.map(pad).join('') + pad(n) + spl.map(pad).join('');
}

/** fixture -> call(to, data). fixture: { feeds: {name: round}, descriptions?, decimals?, sequencer: round, observe: [c0, c1], fail?: Set('to|sel') } */
function fixtureCall(fx) {
  const by = {}; for (const [name, f] of Object.entries(G.FEEDS)) by[f.address.toLowerCase()] = name;
  const calls = [];
  const fn = async (to, data) => {
    const t = to.toLowerCase(); const sel = data.slice(0, 10); calls.push({ to: t, sel });
    if (fx.fail && (fx.fail.has(`${t}|${sel}`) || fx.fail.has(t))) throw new Error('execution reverted (fixture)');
    if (t === G.SEQUENCER.toLowerCase() && sel === G.SEL.latestRoundData) return encRound(fx.sequencer);
    if (t === G.TWAP_POOL.address.toLowerCase() && sel === G.SEL.observe) return encObserve(fx.observe.map(BigInt));
    const name = by[t];
    if (name) {
      if (sel === G.SEL.latestRoundData) return encRound(fx.feeds[name]);
      if (sel === G.SEL.decimals) return encUint((fx.decimals && fx.decimals[name]) ?? G.FEEDS[name].decimals);
      if (sel === G.SEL.description) return encString((fx.descriptions && fx.descriptions[name]) ?? G.FEEDS[name].description);
    }
    throw new Error(`fixture has no answer for ${t} ${sel}`);
  };
  fn.calls = calls; return fn;
}

/** the recorded mainnet fixture with BigInt fields */
function loadRecorded() {
  const raw = require('./fixtures/livepricegate-arbitrum-2026-11-27.json');
  const big = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, BigInt(v)]));
  return { nowSec: raw.nowSec, sequencer: big(raw.sequencer), feeds: { 'ETH/USD': big(raw.feeds['ETH/USD']), 'USDC/USD': big(raw.feeds['USDC/USD']) }, observe: raw.observe.ticks.map(BigInt), raw };
}

// --- keccak256 (Keccak-f[1600], original padding 0x01, as Ethereum uses) ---
const RC = ['0x1', '0x8082', '0x800000000000808a', '0x8000000080008000', '0x808b', '0x80000001', '0x8000000080008081', '0x8000000000008009', '0x8a', '0x88', '0x80008009', '0x8000000a', '0x8000808b', '0x800000000000008b', '0x8000000000008089', '0x8000000000008003', '0x8000000000008002', '0x8000000000000080', '0x800a', '0x800000008000000a', '0x8000000080008081', '0x8000000000008080', '0x80000001', '0x8000000080008008'].map(BigInt);
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
const M64 = (1n << 64n) - 1n;
const rotl = (x, n) => (n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & M64);
function keccakF(s) {
  for (let r = 0; r < 24; r++) {
    const C = [0, 1, 2, 3, 4].map((x) => s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20]);
    for (let x = 0; x < 5; x++) { const D = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1); for (let y = 0; y < 25; y += 5) s[x + y] ^= D; }
    const B = new Array(25);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(s[x + 5 * y], ROT[x + 5 * y]);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) s[x + 5 * y] = B[x + 5 * y] ^ (~B[((x + 1) % 5) + 5 * y] & M64 & B[((x + 2) % 5) + 5 * y]);
    s[0] ^= RC[r];
  }
}
function keccak256(str) {
  const rate = 136; const msg = Buffer.from(str, 'utf8');
  const len = Math.ceil((msg.length + 1) / rate) * rate; const p = Buffer.alloc(len); msg.copy(p); p[msg.length] ^= 0x01; p[len - 1] ^= 0x80;
  const s = new Array(25).fill(0n);
  for (let o = 0; o < len; o += rate) { for (let i = 0; i < rate / 8; i++) s[i] ^= p.readBigUInt64LE(o + i * 8); keccakF(s); }
  const out = Buffer.alloc(32); for (let i = 0; i < 4; i++) out.writeBigUInt64LE(s[i], i * 8);
  return '0x' + out.toString('hex');
}

/**
 * A stand-in node for live.snapshot(): getBlock, eth_gasPrice, eth_getCode and eth_call, where eth_call answers
 * Multicall3 aggregate3 (lib/batch.cjs) and single calls alike. The gate's reads are answered from the fixture
 * (fixtureCall), the Aave oracle's getAssetPrice from `prices` ({ lowercased asset: price8 }). Every request is logged
 * with its block tag, so a test can see how many requests a scan made and that each was pinned to the scan block.
 * o.code: what eth_getCode answers (a string, or an Error to throw). o.aave: { pool, provider } answers the pool's
 * ADDRESSES_PROVIDER() and the provider's getPriceOracle() (→ oracle), the path lib/realcheck.cjs resolves the oracle by.
 */
function standInNode(fx, { oracle, prices, code = '0x', blockNumber = 123456789, aave = null, failReads = {} } = {}) {
  const { ethers } = require('ethers');
  const MC = new ethers.Interface(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)']);
  const OR = new ethers.Interface(['function getAssetPrice(address) view returns (uint256)']);
  const MULTICALL3 = require('../lib/batch.cjs').MULTICALL3.toLowerCase();
  const gate = fixtureCall(fx);
  const log = { calls: [], codes: [], subcalls: 0 };
  const AV = new ethers.Interface(['function ADDRESSES_PROVIDER() view returns (address)', 'function getPriceOracle() view returns (address)']);
  const answer = async (to, data) => {
    if (aave && to.toLowerCase() === aave.pool.toLowerCase() && data === AV.getFunction('ADDRESSES_PROVIDER').selector) return AV.encodeFunctionResult('ADDRESSES_PROVIDER', [aave.provider]);
    if (aave && to.toLowerCase() === aave.provider.toLowerCase() && data === AV.getFunction('getPriceOracle').selector) return AV.encodeFunctionResult('getPriceOracle', [oracle]);
    if (to.toLowerCase() === String(oracle).toLowerCase()) {
      const asset = OR.decodeFunctionData('getAssetPrice', data)[0].toLowerCase();
      log.oracleReads = (log.oracleReads || 0) + 1;
      if (failReads[asset] > 0) { failReads[asset]--; throw new Error('stand-in: read failed'); } // an RPC hiccup on this read
      if (prices[asset] === undefined) throw new Error('no price');
      return OR.encodeFunctionResult('getAssetPrice', [prices[asset]]);
    }
    return gate(to, data);
  };
  const node = {
    log, gate,
    async getBlock() { return { number: blockNumber, timestamp: fx.nowSec }; },
    async send(method, params) {
      if (method === 'eth_gasPrice') return '0x5f5e100';
      if (method === 'eth_getCode') return node.getCode(params[0], Number(params[1]));
      throw new Error('stand-in node: ' + method);
    },
    async getCode(address, blockTag) { log.codes.push([address, blockTag]); if (code instanceof Error) throw code; return code; },
    async call({ to, data, blockTag }) {
      log.calls.push({ to: to.toLowerCase(), blockTag });
      if (to.toLowerCase() !== MULTICALL3) { log.subcalls++; return answer(to, data); }
      const items = MC.decodeFunctionData('aggregate3', data)[0];
      log.subcalls += items.length;
      const out = await Promise.all(items.map(async (it) => { try { return [true, await answer(it.target, it.callData)]; } catch (_) { return [false, '0x']; } }));
      return MC.encodeFunctionResult('aggregate3', [out]);
    },
  };
  return node;
}

module.exports = { G, pad, encRound, encUint, encString, encObserve, fixtureCall, loadRecorded, keccak256, standInNode };
