// PURPOSE: Cloudloop.test module or file in chronos-console.
'use strict';
// The cloud engine loop: the scheduled Supabase pass that keeps Chronos alive with every device off. These tests
// prove the pass fails closed (no heartbeat when a chain read fails), writes one heartbeat and one scan row and only
// positive-net opportunities when reads succeed, and that the migration schedules the minute tick and the loud
// watchdog. The live branch (heartbeat stale or schedule missing) is proven by tools/cloudloop-live.mjs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const ENGINE = path.join(ROOT, 'server', 'functions', 'cloud-engine', 'engine.mjs');
const MIGRATION = path.join(ROOT, 'server', 'migrations', '2026-12-27-cloud-engine.sql');
const INDEX = path.join(ROOT, 'server', 'functions', 'cloud-engine', 'index.ts');
const L = require('../lib/centerlive.cjs');
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const WETH = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
const pad = (a) => '0'.repeat(24) + a.slice(2).toLowerCase();
const word = (v) => BigInt(v).toString(16).padStart(64, '0');

async function load() { return import(pathToFileURL(ENGINE).href); }

// One fake network: Arbitrum JSON-RPC plus Supabase REST. `secondOut` selects the WETH->USDC amount per quoter so a
// test can make one route pay or every route lose.
function mockFetch(log, { failRpc = false, winner = true, firstOut = { uniswap: 124000000000000000n, pancake: 124100000000000000n, sushi: 124200000000000000n } } = {}) {
  const venueByQuoter = {
    '0x61ffe014ba17989e743c5f6cb21bf9697530b21e': 'uniswap',
    '0xb048bbc1ee6b733fffcfb9e9cef7375518e25997': 'pancake',
    '0x0524e833ccd057e4d7a296e3aaab9f7675964ce1': 'sushi',
  };
  return async function fake(url, opts = {}) {
    const u = String(url);
    const method = (opts.method || 'GET').toUpperCase();
    const body = opts.body ? JSON.parse(opts.body) : null;
    log.push({ url: u, method, body });
    if (/arb1\.arbitrum\.io|publicnode|blastapi/.test(u)) {
      if (failRpc) return new Response('rpc down', { status: 500 });
      const rows = body.map((call) => {
        const id = call.id;
        const answer = (result) => ({ jsonrpc: '2.0', id, result });
        if (call.method === 'eth_chainId') return answer('0xa4b1');
        if (call.method === 'eth_blockNumber') return answer('0x20056667');
        if (call.method === 'eth_gasPrice') return answer('0x1312d00');
        if (call.method === 'eth_call') {
          const to = String(call.params[0].to).toLowerCase();
          const data = String(call.params[0].data).toLowerCase();
          if (data === '0x8da5cb5b') return answer('0x' + pad('0xbdf5cc5f73e81e5be2d495f04bac1a864372407a'));
          if (data === '0x5c975abb') return answer('0x' + word(0));
          if (data === '0x074b2e43') return answer('0x' + word(5));
          if (data.startsWith('0xb3596f07')) return answer('0x' + word(160808000000));
          if (data.startsWith('0xc6a5026a')) {
            const tokenIn = '0x' + data.slice(34, 74);
            const venue = venueByQuoter[to];
            const amountIn = BigInt('0x' + data.slice(10 + 128, 10 + 192));
            // Only the uniswap_v3 -> sushi_v3 route pays: sushi's second leg returns 210 USDC when the WETH in came
            // from the uniswap first leg (0.124 WETH), and every other second leg returns a loss.
            const out = tokenIn === USDC.toLowerCase()
              ? firstOut[venue]
              : (winner && venue === 'sushi' && amountIn === firstOut.uniswap ? 210000000n : 199000000n);
            return answer('0x' + word(out) + word(0) + word(0) + word(0));
          }
        }
        return { jsonrpc: '2.0', id, error: { message: 'unexpected call ' + call.method } };
      });
      return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.startsWith('https://project.test/rest/v1/')) {
      if (u.includes('/heartbeats?') && method === 'GET') return new Response(JSON.stringify([{ detail: { pass: 41 } }]), { status: 200 });
      if (u.includes('/rpc/loop_event_write')) return new Response(JSON.stringify({ ok: true }), { status: 200 });
      return new Response('', { status: 201 });
    }
    return new Response('not found', { status: 404 });
  };
}

test('cloud pass encodes the real QuoterV2 call and decodes four words', async () => {
  const E = await load();
  const data = E.quoteData(USDC, WETH, E.SIZE_USDC_RAW, 500);
  assert.ok(data.startsWith('0xc6a5026a'));
  assert.strictEqual(data.length, 10 + 5 * 64);
  assert.strictEqual(data.slice(34, 74), USDC.slice(2).toLowerCase(), 'tokenIn is the first argument');
  assert.strictEqual(data.slice(98, 138), WETH.slice(2).toLowerCase(), 'tokenOut is the second argument');
  assert.strictEqual(E.decodeAmountOut('0x' + word(12345) + word(0) + word(0) + word(0)), 12345n);
  assert.throws(() => E.decodeAmountOut('0x1234'), /four words/, 'a short quote answer never reads as an amount');
});

test('cloud pass writes one heartbeat, one scan row and only a positive-net opportunity', async () => {
  const E = await load();
  const log = [];
  const now = 1798300000000;
  const r = await E.runCloudPass({ fetchImpl: mockFetch(log), now, supabaseUrl: 'https://project.test', serviceKey: 'service-key', version: '2.17.0', rpcUrls: ['https://arb1.arbitrum.io/rpc'] });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.pass, 42, 'the pass number follows the previous heartbeat row');
  assert.strictEqual(r.block, 0x20056667);
  assert.strictEqual(r.scan.opportunities, 1, 'only the route that clears premium and gas is an opportunity');
  assert.ok(r.scan.best.netUsd > 0);
  const hb = log.find((c) => c.method === 'POST' && c.url.includes('/heartbeats?on_conflict=service'));
  assert.ok(hb, 'a heartbeat upsert was sent');
  assert.strictEqual(hb.body.length, 1);
  assert.strictEqual(hb.body[0].service, E.SERVICE);
  assert.strictEqual(hb.body[0].mode, 'SHADOW', 'the cloud pass sends nothing, so its mode is SHADOW');
  assert.strictEqual(hb.body[0].version, '2.17.0');
  assert.strictEqual(hb.body[0].detail.pass, 42);
  assert.strictEqual(hb.body[0].detail.sends, false);
  assert.strictEqual(hb.body[0].detail.scan.best.netUsd, r.scan.best.netUsd);
  const scan = log.find((c) => c.method === 'POST' && c.url.endsWith('/cloud_scans'));
  assert.ok(scan, 'a cloud_scans row was sent');
  assert.strictEqual(scan.body[0].opportunities, 1);
  assert.strictEqual(scan.body[0].routes.length, 6, 'all six ordered venue pairs were measured');
  const opp = log.find((c) => c.method === 'POST' && c.url.includes('/opportunities?'));
  assert.ok(opp, 'a positive-net opportunity was sent');
  assert.strictEqual(opp.body.length, 1);
  assert.strictEqual(opp.body[0].route_key, 'cloud:usdc-weth-500:uniswap_v3>sushi_v3:200');
  assert.strictEqual(opp.body[0].amount_raw, '200000000');
  assert.ok(Number(opp.body[0].net_usd) > 0);
  const loop = log.find((c) => c.method === 'POST' && c.url.includes('/rpc/loop_event_write'));
  assert.ok(loop, 'the project loop heartbeat event was sent');
  assert.strictEqual(loop.body.p_kind, 'heartbeat');
  assert.strictEqual(loop.body.p_mode, 'shadow');
  assert.strictEqual(r.loop.ok, true);
  assert.ok(!JSON.stringify(r).includes('service-key'), 'the service key is never in the answer');
});

test('cloud pass writes no heartbeat when the chain read fails and no opportunity when every route loses', async () => {
  const E = await load();
  const dead = [];
  const r0 = await E.runCloudPass({ fetchImpl: mockFetch(dead, { failRpc: true }), now: 1798300000000, supabaseUrl: 'https://project.test', serviceKey: 'k', rpcUrls: ['https://arb1.arbitrum.io/rpc'] });
  assert.strictEqual(r0.ok, false);
  assert.strictEqual(r0.status, 503);
  assert.match(r0.why, /chain or quote read failed/);
  assert.ok(!dead.some((c) => c.url.startsWith('https://project.test')), 'no database write was tried after a failed chain read');

  const log = [];
  const r1 = await E.runCloudPass({ fetchImpl: mockFetch(log, { winner: false }), now: 1798300000000, supabaseUrl: 'https://project.test', serviceKey: 'k', rpcUrls: ['https://arb1.arbitrum.io/rpc'] });
  assert.strictEqual(r1.ok, true, JSON.stringify(r1));
  assert.strictEqual(r1.scan.opportunities, 0);
  assert.ok(r1.scan.best.netUsd < 0, 'the best measured route still reports its real negative net');
  assert.ok(!log.some((c) => c.method === 'POST' && c.url.includes('/opportunities?')), 'a losing route is never written as an opportunity');
  assert.ok(log.some((c) => c.method === 'POST' && c.url.includes('/heartbeats?')), 'the heartbeat still records the real scan');
});

test('cloud pass refuses missing settings instead of writing anything', async () => {
  const E = await load();
  const r = await E.runCloudPass({ fetchImpl: async () => { throw new Error('must not be called'); }, now: 1, supabaseUrl: 'https://project.test', serviceKey: '' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, 503);
  assert.match(r.why, /service key/);
});

test('the migration schedules the minute tick and the loud watchdog, and holds no secret', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8');
  assert.match(sql, /cron\.schedule\('chronos-cloud-engine', '\* \* \* \* \*', 'select public\.chronos_cloud_tick\(\)'\)/);
  assert.match(sql, /cron\.schedule\('chronos-cloud-watch', '\*\/5 \* \* \* \*', 'select public\.chronos_cloud_watch\(\)'\)/);
  assert.match(sql, /where s\.name = 'chronos_cloud_key'/, 'the key is read from Vault, never hardcoded');
  assert.match(sql, /x-chronos-cloud-key/, 'the tick sends the scheduler key header');
  assert.match(sql, /pg_cron job chronos-cloud-engine is missing/, 'the watchdog fails when the schedule is missing');
  assert.match(sql, /v_age > 300/, 'the watchdog fails when the heartbeat is older than 300 s');
  assert.match(sql, /https:\/\/ntfy\.sh/, 'the watchdog alerts on ntfy');
  assert.match(sql, /chenzo-keeper-7f3a91bd/);
  assert.match(sql, /insert into public\.reports .*'alert'/s, 'the watchdog writes a critical report row');
  assert.match(sql, /create table if not exists public\.cloud_scans/);
  assert.ok(!/eyJ[A-Za-z0-9_-]{8,}\./.test(sql), 'no JWT-shaped secret in the migration');
  assert.ok(!/decrypted_secret\s*:?=\s*'[0-9a-f]{32,}/.test(sql), 'no literal key in the migration');
});

test('the Edge Function door requires the scheduler key and the pass cannot send', () => {
  const idx = fs.readFileSync(INDEX, 'utf8');
  assert.match(idx, /x-chronos-cloud-key/);
  assert.match(idx, /CHRONOS_CLOUD_KEY/);
  assert.match(idx, /status 401|json\(401/, 'a missing or wrong key is refused with 401');
  assert.match(idx, /req\.method !== 'POST'/, 'GET and other methods are refused');
  const engine = fs.readFileSync(ENGINE, 'utf8');
  assert.ok(!/eth_sendRawTransaction|sendTransaction|privateKey|PRIVATE_KEY/.test(engine), 'the cloud pass has no send or signing path');
});

test('the center page reads the cloud heartbeat and never turns a missing or stale read into a pass', () => {
  const tmp = (files) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudloop-'));
    for (const [rel, body] of Object.entries(files)) {
      const f = path.join(root, rel);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body));
    }
    return root;
  };
  const nowSec = 1798300100;
  const fresh = { ok: true, service: 'chronos-engine@supabase-cloud', ts: new Date((nowSec - 20) * 1000).toISOString(), mode: 'SHADOW', pass: 7, lastBlock: 537000000, schedule: '* * * * *', opportunities: 1, best: { route: 'uniswap_v3>sushi_v3', grossUsd: 0.4, premiumUsd: 0.1, gasUsd: 0.0001, netUsd: 0.2999 }, issues: [] };
  const okDoc = L.snapshot({ root: tmp({ 'data/cloud_heartbeat.json': fresh, 'data/last_scan.json': { blockNumber: 1, nowSec, status: 'SCANNED' } }), env: {}, version: '2.17.0', nowSec });
  const c1 = okDoc.readiness.checks.find((c) => c.id === 'cloud');
  assert.strictEqual(c1.state, 'pass');
  assert.match(c1.detail, /pass 7 · block 537000000 · 20 s old · \* \* \* \* \*/);
  assert.strictEqual(okDoc.heartbeat.cloud.ok, true);
  assert.strictEqual(okDoc.heartbeat.cloud.scan.netUsd, 0.2999);

  const stale = { ...fresh, ts: new Date((nowSec - 400) * 1000).toISOString() };
  const badDoc = L.snapshot({ root: tmp({ 'data/cloud_heartbeat.json': stale }), env: {}, version: '2.17.0', nowSec });
  const c2 = badDoc.readiness.checks.find((c) => c.id === 'cloud');
  assert.strictEqual(c2.state, 'fail', 'a cloud heartbeat older than 300 s is a failure, not a pass');
  assert.strictEqual(badDoc.heartbeat.cloud.ok, false);

  const boot = { ...fresh, mode: 'BOOT' };
  const bootDoc = L.snapshot({ root: tmp({ 'data/cloud_heartbeat.json': boot }), env: {}, version: '2.17.0', nowSec });
  assert.strictEqual(bootDoc.readiness.checks.find((c) => c.id === 'cloud').state, 'fail', 'a BOOT row is never a live pass');

  const missingDoc = L.snapshot({ root: tmp({}), env: {}, version: '2.17.0', nowSec });
  assert.strictEqual(missingDoc.readiness.checks.find((c) => c.id === 'cloud').state, 'not run');
  assert.strictEqual(missingDoc.heartbeat.cloud, null);
});
