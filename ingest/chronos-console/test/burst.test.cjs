// PURPOSE: Burst.test module or file in chronos-console.
'use strict';
// The simulation-only flash-loan burst: 100 flash-loan attempts (each simulated by eth_call) on one route, no signing
// and no gas. These tests prove
// the call shape carries only from/to/data, the attempt cap, the refusal of any signer or key option, hit/miss
// decoding with the Unprofitable shortfall, FAILED reads never counted as misses, the read-only preflight refusals,
// the best-route read from cloud_scans, the report text, and the whole CLI over a mock JSON-RPC server.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'chronos.cjs');
const B = require('../lib/burst.cjs');
const SH = require('../lib/shadow.cjs');
const { ethers } = require('ethers');

const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const UNI = '0xE592427A0AEce92De3Edee1F18E0157C05861564';
const PANCAKE = '0x1b81D678ffb9C0263b24A97847620C99d213eB14';
const CONTRACT = '0x31837899Aa8e17a5EF802A17e86149216545D076';
const FROM = '0xf98C2648D480DfBe80F79c97Ac2ce476C20B6362';
const AAVE_POOL = '0x794a61358D6845594F94dc1DB02A252b5b4814aD';
const VENUES = [
  { id: 'uniswap_v3', kind: 'v3', executable: true, router: UNI },
  { id: 'pancake_v3', kind: 'v3', executable: true, router: PANCAKE },
];
const NOW = 1767000000000;
const TEST_USDC_PRICE8 = 100000000n; // test fixture: the oracle's $1 USDC answer
const paramsFor = (minProfit = 100000n) => () => B.buildParams({ usdcPrice8: TEST_USDC_PRICE8, route: 'uniswap_v3>pancake_v3', venues: VENUES, sizeUsd: 200, minProfit, deadlineSeconds: 120, nowSec: Math.floor(NOW / 1000) });
const encodeProfit = (raw) => SH.IFACE2.encodeFunctionResult('execute', [BigInt(raw)]);
const revertErr = (name, args) => { const e = new Error('execution reverted'); e.revert = true; e.data = SH.IFACE2.encodeErrorResult(name, args); return e; };
const reportBase = (r) => ({ ...r, readAt: new Date(NOW).toISOString(), readAtPt: '12/27/2026, 10:00:00', route: 'uniswap_v3>pancake_v3', routeSource: 'test', contract: CONTRACT, from: FROM, sizeUsd: 200, amountRaw: '200000000', blockBefore: 537512044, blockAfter: 537512090, gasPriceGwei: 0.02, ethUsd: 1543.3, gasUsdIfSentPerAttempt: 0.0278, floorUsd: 0.1, minProfitRaw: '100000', settings: { MIN_NET_PROFIT_USD: 0.05, FLOOR_GAS_MULT: 1.5 } });

test('a burst of 100 flash-loan attempts makes exactly 100 eth_calls, counts hits and misses, and builds only from/to/data', async () => {
  let n = 0; const shapes = [];
  const call = async (tx) => {
    n++;
    shapes.push(Object.keys(tx).sort().join(','));
    assert.equal(tx.from, FROM);
    assert.equal(tx.to, CONTRACT);
    assert.match(tx.data, /^0x60d1adee/, 'the execute selector of ChronosFlashArbV2');
    if (n % 10 < 7) return encodeProfit(250000n + BigInt(n));
    throw revertErr('Unprofitable', [199900000n, 200100000n]);
  };
  const r = await B.runBurst({ assetPrice8: TEST_USDC_PRICE8, attempts: 100, from: FROM, contract: CONTRACT, call, gasUsd: 0.0278, gapMs: 0, now: () => NOW, sleep: async () => {}, paramsFor: paramsFor() });
  assert.equal(n, 100);
  assert.equal(r.attemptsRun, 100);
  assert.equal(r.attemptsRequested, 100);
  assert.equal(r.hits, 70);
  assert.equal(r.misses, 30);
  assert.equal(r.hitRate, 0.7);
  assert.equal(r.ok, true);
  assert.equal(r.complete, true);
  assert.equal(r.signed, false);
  assert.equal(r.sent, false);
  assert.equal(r.gasSpentUsd, 0);
  assert.deepEqual([...new Set(shapes)], ['data,from,to'], 'no gas, gasPrice, nonce, value or signature field exists in the call');
  assert.equal(r.readFailures.length, 0);
  assert.equal(r.missReasons.Unprofitable, 30);
  assert.equal(r.shortfallUsd.n, 30);
  assert.ok(Math.abs(r.shortfallUsd.min - 0.2) < 1e-12, 'required 200.1 minus end 199.9 = $0.20');
  assert.equal(r.shortfallUsd.median, 0.2);
  const expected = r.rows.filter((x) => x.result === 'hit').reduce((s, x) => s + x.profitUsd, 0);
  assert.ok(Math.abs(r.hitProfitUsd - expected) < 1e-12);
  assert.ok(Math.abs(r.hitNetAfterGasUsd - (r.hitProfitUsd - 70 * 0.0278)) < 1e-12);
  assert.equal(r.rows.length, 100);
});

test('a revert is a miss with its decoded contract error; a profit below minProfit is a miss, never a hit', async () => {
  let n = 0;
  const call = async () => {
    n++;
    if (n === 1) throw revertErr('Slippage', []);
    if (n === 2) throw revertErr('Unprofitable', [500000000n, 500150000n]);
    return encodeProfit(1000n); // below minProfit 100000: the contract should never allow this, the burst still refuses to call it a hit
  };
  const r = await B.runBurst({ assetPrice8: TEST_USDC_PRICE8, attempts: 3, from: FROM, contract: CONTRACT, call, gapMs: 0, now: () => NOW, sleep: async () => {}, paramsFor: paramsFor(100000n) });
  assert.equal(r.hits, 0);
  assert.equal(r.misses, 3);
  assert.equal(r.hitRate, 0);
  assert.equal(r.missReasons.Slippage, 1);
  assert.equal(r.missReasons.Unprofitable, 1);
  assert.equal(r.missReasons['profit 1000 below minProfit 100000'], 1);
  assert.ok(Math.abs(r.shortfallUsd.min - 0.15) < 1e-12);
});

test('a transport failure climbs the ladder (1 s, 3 s), then stops as a FAILED read; it is never a miss or a zero', async () => {
  const sleeps = []; let calls = 0;
  const call = async () => { calls++; throw new Error('HTTP 503 from RPC'); };
  const r = await B.runBurst({ assetPrice8: TEST_USDC_PRICE8, attempts: 10, from: FROM, contract: CONTRACT, call, sleep: async (ms) => { sleeps.push(ms); }, now: () => NOW, paramsFor: paramsFor() });
  assert.equal(calls, 3, 'one call plus two retries');
  assert.deepEqual(sleeps, [1000, 3000]);
  assert.equal(r.attemptsRun, 0);
  assert.equal(r.complete, false);
  assert.equal(r.ok, false);
  assert.equal(r.hits, 0);
  assert.equal(r.misses, 0);
  assert.equal(r.hitRate, null);
  assert.equal(r.readFailures.length, 1);
  assert.equal(r.readFailures[0].attempt, 1);
  assert.match(r.readFailures[0].error, /HTTP 503/);
  const text = B.formatReport(reportBase(r));
  assert.match(text, /FAILED read/);
  assert.match(text, /flash-loan attempts 0 of 10 \(each simulated by eth_call\)/);
  assert.match(text, /read failures: attempt 1: HTTP 503/);
});

test('a read that recovers on the first retry completes and is not counted as a miss', async () => {
  const sleeps = []; let calls = 0;
  const call = async () => {
    calls++;
    if (calls === 1) throw new Error('ETIMEDOUT');
    return encodeProfit(300000n);
  };
  const r = await B.runBurst({ assetPrice8: TEST_USDC_PRICE8, attempts: 2, from: FROM, contract: CONTRACT, call, sleep: async (ms) => { sleeps.push(ms); }, now: () => NOW, paramsFor: paramsFor() });
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [1000]);
  assert.equal(r.hits, 2);
  assert.equal(r.misses, 0);
  assert.equal(r.ok, true);
  assert.equal(r.complete, true);
  assert.equal(r.readFailures.length, 0);
});

test('returned data that cannot be decoded is a FAILED read, not a miss', async () => {
  const call = async () => '0x1234';
  const r = await B.runBurst({ assetPrice8: TEST_USDC_PRICE8, attempts: 5, from: FROM, contract: CONTRACT, call, gapMs: 0, now: () => NOW, sleep: async () => {}, paramsFor: paramsFor() });
  assert.equal(r.ok, false);
  assert.equal(r.misses, 0);
  assert.equal(r.hits, 0);
  assert.equal(r.attemptsRun, 0);
  assert.equal(r.readFailures.length, 1);
  assert.match(r.readFailures[0].error, /could not be decoded/);
});

test('the burst refuses any signer or key option and caps attempts at 100', async () => {
  const call = async () => encodeProfit(1n);
  const base = { call, paramsFor: paramsFor() };
  for (const k of ['signer', 'privateKey', 'private_key', 'key', 'mnemonic', 'seed', 'wallet', 'sendTransaction', 'signTransaction', 'broadcastTransaction']) {
    await assert.rejects(() => B.runBurst({ assetPrice8: TEST_USDC_PRICE8, ...base, [k]: 'x' }), new RegExp(`simulation-only and takes no ${k}`), k);
  }
  await assert.rejects(() => B.runBurst({ assetPrice8: TEST_USDC_PRICE8, ...base, signer: { address: 'x' }, attempts: 1 }), /simulation-only/);
  await assert.rejects(() => B.runBurst({ assetPrice8: TEST_USDC_PRICE8, ...base, attempts: 0 }), /1 to 100/);
  await assert.rejects(() => B.runBurst({ assetPrice8: TEST_USDC_PRICE8, ...base, attempts: 101 }), /1 to 100/);
  await assert.rejects(() => B.runBurst({ assetPrice8: TEST_USDC_PRICE8, ...base, attempts: 2.5 }), /1 to 100/);
  await assert.rejects(() => B.runBurst({ assetPrice8: TEST_USDC_PRICE8, ...base, attempts: '100' }), /1 to 100/);
  await assert.rejects(() => B.runBurst({ assetPrice8: TEST_USDC_PRICE8, paramsFor: paramsFor(), attempts: 1 }), /read-only call/);
  await assert.rejects(() => B.runBurst({ assetPrice8: TEST_USDC_PRICE8, call, attempts: 1 }), /paramsFor/);
});

test('buildParams builds the V2 execute call for a route and refuses bad routes and bad numbers', () => {
  const p = B.buildParams({ usdcPrice8: TEST_USDC_PRICE8, route: 'uniswap_v3>pancake_v3', venues: VENUES, sizeUsd: 200, minProfit: 100000n, deadlineSeconds: 120, nowSec: 1767000000 });
  assert.equal(p.v, 2);
  assert.equal(p.source, 0);
  assert.equal(p.asset.toLowerCase(), USDC.toLowerCase());
  assert.equal(p.amount, '200000000');
  assert.equal(p.minProfit, '100000');
  assert.equal(p.deadline, 1767000120);
  assert.equal(p.legs.length, 2);
  assert.deepEqual(p.legs[0], { v2dex: 0, target: UNI, tokenOut: B.WETH, fee: 500, minOut: '0' });
  assert.deepEqual(p.legs[1], { v2dex: 0, target: PANCAKE, tokenOut: USDC, fee: 500, minOut: '0' });
  const data = SH.encodeExecute(p);
  assert.match(data, /^0x60d1adee/);
  const back = SH.IFACE2.decodeFunctionData('execute', data);
  assert.equal(Number(back[0]), 0);
  assert.equal(String(back[1]).toLowerCase(), USDC.toLowerCase());
  assert.equal(back[2], 200000000n);
  assert.equal(back[3], 100000n);
  assert.equal(back[4], 1767000120n);
  assert.equal(back[5].length, 2);
  assert.throws(() => B.parseRoute('uniswap_v3>uniswap_v3'), /same venue/);
  assert.throws(() => B.parseRoute('uniswap_v3'), /two venue ids/);
  assert.throws(() => B.parseRoute(''), /two venue ids/);
  assert.throws(() => B.buildParams({ usdcPrice8: TEST_USDC_PRICE8, route: 'nope>pancake_v3', venues: VENUES, sizeUsd: 200, minProfit: 1n, deadlineSeconds: 3 }), /not in venues/);
  assert.throws(() => B.buildParams({ usdcPrice8: TEST_USDC_PRICE8, route: 'uniswap_v3>pancake_v3', venues: VENUES, sizeUsd: 200, minProfit: 0n, deadlineSeconds: 3 }), /above zero/);
  assert.throws(() => B.buildParams({ usdcPrice8: TEST_USDC_PRICE8, route: 'uniswap_v3>pancake_v3', venues: VENUES, sizeUsd: 0, minProfit: 1n, deadlineSeconds: 3 }), /positive USDC amount/);
  const curve = [{ id: 'a', kind: 'curve', executable: true, router: '0x' + '1'.repeat(40) }, VENUES[0]];
  assert.throws(() => B.buildParams({ usdcPrice8: TEST_USDC_PRICE8, route: 'a>uniswap_v3', venues: curve, sizeUsd: 200, minProfit: 1n, deadlineSeconds: 3 }), /V3\/V2 router legs only/);
});

function fakeReader({ chainId = 42161, code = '0x6001', paused = false, operator = true, cap = 30003600433n, allowed = true } = {}) {
  const iface = new ethers.Interface([
    'function paused() view returns (bool)',
    'function operators(address) view returns (bool)',
    'function maxLoan(address) view returns (uint256)',
    'function allowedRouters(address) view returns (bool)',
  ]);
  return {
    chainId,
    getCode: async () => code,
    call: async (_to, data) => {
      const sel = data.slice(0, 10);
      if (sel === iface.getFunction('paused').selector) return iface.encodeFunctionResult('paused', [paused]);
      if (sel === iface.getFunction('operators').selector) return iface.encodeFunctionResult('operators', [operator]);
      if (sel === iface.getFunction('maxLoan').selector) return iface.encodeFunctionResult('maxLoan', [cap]);
      if (sel === iface.getFunction('allowedRouters').selector) return iface.encodeFunctionResult('allowedRouters', [allowed]);
      throw new Error('unexpected read-only call ' + sel);
    },
  };
}

test('preflight refuses wrong chain, no code, paused, not operator, amount over maxLoan and a router not allowed', async () => {
  const good = await B.preflight({ ...fakeReader(), contract: CONTRACT, from: FROM, amount: 200000000n, routers: [UNI, PANCAKE] });
  assert.equal(good.ok, true);
  assert.deepEqual(good.problems, []);
  const cases = [
    [{ chainId: 1 }, /not Arbitrum One/],
    [{ code: '0x' }, /no contract code/],
    [{ paused: true }, /paused/],
    [{ operator: false }, /not an operator/],
    [{ cap: 1000n }, /exceeds maxLoan/],
    [{ allowed: false }, /not allowed/],
  ];
  for (const [patch, re] of cases) {
    const label = Object.entries(patch).map(([k, v]) => `${k}=${String(v)}`).join(',');
    const r = await B.preflight({ ...fakeReader(patch), contract: CONTRACT, from: FROM, amount: 200000000n, routers: [UNI, PANCAKE] });
    assert.equal(r.ok, false, label);
    assert.ok(r.problems.some((p) => re.test(p)), `${label}: ${r.problems.join('; ')}`);
  }
  const badFrom = await B.preflight({ ...fakeReader(), contract: CONTRACT, from: '0x0000000000000000000000000000000000000000', amount: 200000000n, routers: [] });
  assert.equal(badFrom.ok, false);
  assert.ok(badFrom.problems.some((p) => /not an operator address/.test(p)));
});

test('the burst source carries no signing or sending primitive', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'burst.cjs'), 'utf8');
  for (const bad of ['eth_sendRawTransaction', 'eth_sendTransaction', '.signTransaction(', '.sendTransaction(', '.broadcastTransaction(', 'new ethers.Wallet', 'JsonRpcSigner', 'signMessage(']) {
    assert.ok(!src.includes(bad), `lib/burst.cjs contains ${bad}`);
  }
  assert.ok(src.includes("const tx = { from: opts.from, to: opts.contract, data: SH.encodeExecute(params) };"), 'the only call object is from/to/data');
});

test('formatReport states the hit rate, reasons, shortfall, gas spent $0 and that nothing was signed or sent', async () => {
  let n = 0;
  const call = async () => { n++; return n <= 3 ? encodeProfit(400000n) : (() => { throw revertErr('Unprofitable', [199900000n, 200100000n]); })(); };
  const r = await B.runBurst({ assetPrice8: TEST_USDC_PRICE8, attempts: 10, from: FROM, contract: CONTRACT, call, gasUsd: 0.0278, gapMs: 0, now: () => NOW, sleep: async () => {}, paramsFor: paramsFor() });
  const text = B.formatReport(reportBase(r));
  assert.match(text, /flash-loan attempts 10 of 10 \(each simulated by eth_call\) · hits 3 · misses 7 · hit rate 30\.00% \(3\/10\)/);
  assert.match(text, /each flash-loan attempt is simulated by eth_call/);
  assert.match(text, /miss reasons: Unprofitable ×7/);
  assert.match(text, /shortfall to clear the floor \(Unprofitable\): n 7 · min \$0\.200000 · median \$0\.200000 · max \$0\.200000/);
  assert.match(text, /gas spent: \$0/);
  assert.match(text, /nothing was signed or sent/);
  assert.match(text, /3 hit\(s\) in 10 flash-loan attempt\(s\)/);
  const refused = B.formatReport({ ...reportBase(r), ok: false, preflight: { ok: false, problems: ['contract is paused'] } });
  assert.match(refused, /REFUSED before any attempt/);
  assert.match(refused, /✗ contract is paused/);
});

test('bestRouteFromCloud picks the highest netUsd route in the newest cloud_scans row, and refuses without settings', async () => {
  const urls = [];
  const fakeFetch = async (url, opts) => {
    urls.push({ url: String(url), opts });
    return new Response(JSON.stringify([{ ts: '2026-12-28T18:03:00.308+00:00', block: 537512044, best_net_usd: -0.352434, opportunities: 0, routes: [{ route: 'sushi_v3>pancake_v3', netUsd: -0.41 }, { route: 'uniswap_v3>pancake_v3', netUsd: -0.352434 }, { route: 'pancake_v3>uniswap_v3', netUsd: -0.355 }] }]), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const best = await B.bestRouteFromCloud({ fetchImpl: fakeFetch, env: { SUPABASE_URL: 'https://project.test', SUPABASE_SERVICE_KEY: 'sb_secret_x' } });
  assert.equal(best.route, 'uniswap_v3>pancake_v3');
  assert.equal(best.block, 537512044);
  assert.equal(best.ts, '2026-12-28T18:03:00.308+00:00');
  assert.match(urls[0].url, /^https:\/\/project\.test\/rest\/v1\/cloud_scans\?select=.*&order=ts\.desc&limit=1$/);
  assert.equal(urls[0].opts.headers.apikey, 'sb_secret_x');
  await assert.rejects(() => B.bestRouteFromCloud({ fetchImpl: fakeFetch, env: {} }), /pass --route/);
  const failFetch = async () => new Response('nope', { status: 500 });
  await assert.rejects(() => B.bestRouteFromCloud({ fetchImpl: failFetch, env: { SUPABASE_URL: 'https://project.test', SUPABASE_SERVICE_KEY: 'k' } }), /HTTP 500.*pass --route/);
  const emptyFetch = async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  await assert.rejects(() => B.bestRouteFromCloud({ fetchImpl: emptyFetch, env: { SUPABASE_URL: 'https://project.test', SUPABASE_SERVICE_KEY: 'k' } }), /no row.*pass --route/);
});

// One mock JSON-RPC node for the whole CLI: it answers every read-only call the burst makes and counts execute calls.
function startMockRpc(state) {
  const sel = {
    paused: SH.IFACE2.getFunction('paused').selector,
    operators: SH.IFACE2.getFunction('operators').selector,
    maxLoan: SH.IFACE2.getFunction('maxLoan').selector,
    allowedRouters: SH.IFACE2.getFunction('allowedRouters').selector,
    pool: SH.IFACE2.getFunction('POOL').selector,
    execute: SH.IFACE2.getFunction('execute').selector,
    premium: ethers.id('FLASHLOAN_PREMIUM_TOTAL()').slice(0, 10),
    price: ethers.id('getAssetPrice(address)').slice(0, 10),
  };
  const word = (v) => BigInt(v).toString(16).padStart(64, '0');
  const answer = (rpc, result) => ({ jsonrpc: '2.0', id: rpc.id, result });
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      let rpc = null;
      try { rpc = JSON.parse(body); } catch (e) { res.writeHead(400); res.end('bad json'); return; }
      state.methods.push(rpc.method);
      let out;
      if (rpc.method === 'eth_chainId') out = answer(rpc, '0xa4b1');
      else if (rpc.method === 'eth_blockNumber') { state.blocks++; out = answer(rpc, '0x' + (537512100 + state.blocks).toString(16)); }
      else if (rpc.method === 'eth_gasPrice') out = answer(rpc, '0x1312d00');
      else if (rpc.method === 'eth_getCode') out = answer(rpc, '0x60016000');
      else if (rpc.method === 'eth_call') {
        const data = String(rpc.params[0].data);
        const s = data.slice(0, 10);
        if (s === sel.paused) out = answer(rpc, SH.IFACE2.encodeFunctionResult('paused', [false]));
        else if (s === sel.operators) out = answer(rpc, SH.IFACE2.encodeFunctionResult('operators', [true]));
        else if (s === sel.maxLoan) out = answer(rpc, SH.IFACE2.encodeFunctionResult('maxLoan', [30003600433n]));
        else if (s === sel.allowedRouters) out = answer(rpc, SH.IFACE2.encodeFunctionResult('allowedRouters', [true]));
        else if (s === sel.pool) out = answer(rpc, SH.IFACE2.encodeFunctionResult('POOL', [AAVE_POOL]));
        else if (s === sel.premium) out = answer(rpc, '0x' + word(5));
        else if (s === sel.price) { const asset = '0x' + data.slice(-40).toLowerCase(); out = answer(rpc, '0x' + word(asset === USDC.toLowerCase() ? TEST_USDC_PRICE8 : 154330000000n)); }
        else if (s === sel.execute) {
          state.executeCalls++;
          if (state.executeCalls === 1) out = answer(rpc, encodeProfit(500000n));
          else out = { jsonrpc: '2.0', id: rpc.id, error: { code: 3, message: 'execution reverted', data: SH.IFACE2.encodeErrorResult('Unprofitable', [199900000n, 200100000n]) } };
        } else out = { jsonrpc: '2.0', id: rpc.id, error: { code: -32000, message: 'unexpected call ' + s } };
      } else out = { jsonrpc: '2.0', id: rpc.id, error: { code: -32601, message: 'method not allowed here: ' + rpc.method } };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

const ENV_TEXT = 'MIN_NET_PROFIT_USD=0.05\nMAX_SLIPPAGE_BPS=35\nGAS_CEILING_GWEI=0.05\nGAS_UNITS_ASSUMED=900000\nSCREEN_SIZE_USD=200\nSCAN_TOPK=10\nOPT_REFINE_ITERS=2\nMIN_PROFIT_CAPTURE_BPS=5000\nSLIPPAGE_PROBE_USD=10\nDEADLINE_SECONDS=120\nSIZE_LADDER_USD=200,500\nFLOOR_GAS_MULT=1.5\n';
const runCli = (args, env) => new Promise((resolve) => {
  const child = spawn(process.execPath, [BIN, 'burst', ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  child.on('close', (code) => resolve({ code, out, err }));
});

test('chronos burst runs the CLI end to end over a mock RPC: 3 eth_calls, 1 hit, 2 misses, report file, no send method', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-burst-'));
  const envFile = path.join(dir, '.env');
  fs.writeFileSync(envFile, ENV_TEXT);
  const state = { methods: [], executeCalls: 0, blocks: 0 };
  const { server, port } = await startMockRpc(state);
  try {
    const env = { ...process.env, ENV_FILE: envFile, CHRONOS_DATA_DIR: dir, CHRONOS_BURST_RPC_URLS: `http://127.0.0.1:${port}/rpc`, CHRONOS_FLASH_ARB_ADDRESS: CONTRACT, GAS_WALLET_ADDRESS: FROM, SUPABASE_URL: '', SUPABASE_SECRET_KEY: '', SUPABASE_SERVICE_KEY: '' };
    delete env.CHRONOS_MODE;
    const r = await runCli(['--attempts', '3', '--route', 'uniswap_v3>pancake_v3', '--size', '200', '--gap-ms', '0'], env);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /flash-loan attempts 3 of 3 \(each simulated by eth_call\) · hits 1 · misses 2 · hit rate 33\.33% \(1\/3\)/);
    assert.match(r.out, /mode: simulation only · each flash-loan attempt is simulated by eth_call · no transaction signed · no gas spent \(gas spent: \$0\)/);
    assert.match(r.out, /read failures: none/);
    assert.match(r.out, /nothing was signed or sent/);
    assert.match(r.out, /report written: /);
    assert.equal(state.executeCalls, 3, 'exactly three execute eth_calls, one per attempt');
    const sends = state.methods.filter((m) => /send/i.test(m));
    assert.deepEqual(sends, [], 'no send method was called');
    assert.ok(state.methods.every((m) => ['eth_chainId', 'eth_blockNumber', 'eth_gasPrice', 'eth_getCode', 'eth_call'].includes(m)), state.methods.join(','));
    const files = fs.readdirSync(dir).filter((f) => /^burst-.*\.json$/.test(f));
    assert.equal(files.length, 1);
    const report = JSON.parse(fs.readFileSync(path.join(dir, files[0]), 'utf8'));
    assert.equal(report.ok, true);
    assert.equal(report.mode, 'simulation-only');
    assert.equal(report.signed, false);
    assert.equal(report.sent, false);
    assert.equal(report.gasSpentUsd, 0);
    assert.equal(report.attemptsRequested, 3);
    assert.equal(report.attemptsRun, 3);
    assert.equal(report.hits, 1);
    assert.equal(report.misses, 2);
    assert.equal(report.rows.length, 3);
    assert.equal(report.route, 'uniswap_v3>pancake_v3');
    assert.equal(report.contract, CONTRACT);
    assert.equal(report.from, FROM);
    assert.equal(report.premiumBps, 5);
    assert.equal(report.ethUsd, 1543.3);
    assert.equal(report.minProfitRaw, '50000');
  } finally {
    server.close();
  }
});

test('chronos burst refuses attempts above 100 and prints usage on --help', () => {
  const r = spawnSync(process.execPath, [BIN, 'burst', '--attempts', '101'], { encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /capped at 100/);
  assert.match(r.stdout, /nothing was signed or sent/);
  const h = spawnSync(process.execPath, [BIN, 'burst', '--help'], { encoding: 'utf8', timeout: 20000 });
  assert.equal(h.status, 0, h.stdout + h.stderr);
  assert.match(h.stdout, /simulation only/i);
  assert.match(h.stdout, /flash-loan attempts/i);
  assert.match(h.stdout, /no key is read/i);
});
