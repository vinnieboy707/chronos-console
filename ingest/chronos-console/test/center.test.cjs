'use strict';
// The command center: four views over one snapshot, a server that can only read, and a payload that never carries a
// secret. The point of the last test is the handoff — the plan names the command and says the page cannot sign.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const C = require('../lib/center.cjs');
const CS = require('../lib/centerserver.cjs');
const L = require('../lib/centerlive.cjs');

function tmpRoot(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'center-'));
  for (const [rel, body] of Object.entries(files)) {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body));
  }
  return root;
}

test('readiness never turns a check that did not run into a pass', () => {
  const r = C.readiness({ checks: [{ id: 'a', label: 'A', state: 'pass' }, { id: 'b', label: 'B', state: 'not run', fix: 'chronos doctor' }, { id: 'c', label: 'C', state: 'made up' }] });
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.checks.map((c) => c.state), ['pass', 'not run', 'not run'], 'an unknown state reads as not run');
  assert.strictEqual(r.next, 'chronos doctor', 'the fix for the first check that is not green');
  assert.match(r.summary, /1 pass · 0 fail · 2 not run/);
  assert.strictEqual(C.readiness({ checks: [] }).ok, false, 'no checks is not green either');
  assert.strictEqual(C.readiness({ checks: [{ id: 'a', state: 'pass' }] }).ok, true);
});

test('the plan view is a handoff: it names the command and says the page cannot sign', () => {
  const p = C.planView({
    deploy: true, deployCost: { eth: 0.0002131, usd: 0.3353, gas: '5286451' },
    setup: [{ id: 'router:uniswap_v3', title: 'setRouter(0xE59…, true)', why: 'a router', gas: '58039' }],
    setupTotal: { eth: 0.0000905, usd: 0.1423, gas: '2261433', valueEth: 0 }, walletBalanceEth: 0.01,
  });
  assert.strictEqual(p.command, 'chronos deploy --v3');
  assert.match(p.authorise, /cannot sign/i);
  assert.ok(Math.abs(p.total.usd - 0.4776) < 1e-6, 'deploy + setup is one total');
  assert.strictEqual(p.affordable, true);
  assert.strictEqual(C.planView({ deploy: false, setupTotal: { eth: 0, usd: 0 } }).affordable, null, 'no plan, no affordability claim');
});

test('the receipt counts a step done only when a confirmed block is recorded', () => {
  const r = C.receipt({ records: [
    { step: 'cap:USDC', txHash: '0xaa', state: 'sent', at: 't1' },
    { step: 'cap:USDC', txHash: '0xaa', block: 12, gasUsed: '47832', status: 1, state: 'confirmed', at: 't2' },
    { step: 'router', txHash: '0xbb', state: 'sent' },
  ] });
  assert.strictEqual(r.total, 2);
  assert.strictEqual(r.confirmed, 1);
  assert.strictEqual(r.complete, false, 'a step that was sent but never confirmed is not done');
  assert.strictEqual(r.steps.find((s) => s.id === 'cap:USDC').block, 12);
  assert.strictEqual(r.steps.find((s) => s.id === 'router').state, 'sent');
});

test('the live snapshot reads the CLI files and never renders a secret', () => {
  const root = tmpRoot({
    'data/last_scan.json': { blockNumber: 530079787, nowSec: 1700000000, gasGwei: 0.04, status: 'SCANNED', routesEnumerated: 12, approved: 1, quotes: { unique: 40, failed: 4 }, candidates: [{ path: ['USDC', 'WETH', 'USDC'], legsCount: 2, amountUsd: 84, netUsd: 0.31, approved: true, breakEvenBps: 62 }] },
    'data/live/state.json': { body: JSON.stringify({ mode: 'DRY', paused: false, phase: 'scanning', uptimeSec: 600, balanceEth: 0.012 }), sig: 'x' },
    'data/deployments.jsonl': JSON.stringify({ step: 'deploy', txHash: '0xdead', block: 5, status: 1, state: 'confirmed' }) + '\n',
    'data/last_plan.json': { at: 'now', deploy: true, contract: null, deployCost: { eth: 0.0002, usd: 0.33, gas: '5286451' }, setup: [{ id: 'a', title: 'setRouter(x, true)', why: 'w', gas: '58039' }], setupTotal: { eth: 0.00009, usd: 0.14, gas: '58039', valueEth: 0 }, walletBalanceEth: 0.5 },
    'OPEN-WORK.json': { items: [{ id: 'a', state: 'open', estimateMin: 45, next: 'deploy' }, { id: 'b', state: 'closed', estimateMin: 10 }] },
  });
  const env = { CHRONOS_FLASH_ARB_ADDRESS: '0x31837899Aa8e17a5EF802A17e86149216545D076', GAS_WALLET_PRIVATE_KEY: '0x' + 'ab'.repeat(32) };
  const doc = L.snapshot({ root, env, version: '9.9.9', nowSec: 1700000100 });
  const json = JSON.stringify(doc);
  assert.strictEqual(doc.version, '9.9.9');
  assert.strictEqual(doc.heartbeat.engine.mode, 'DRY');
  assert.strictEqual(doc.heartbeat.best.netUsd, 0.31);
  assert.strictEqual(doc.receipt.complete, true);
  assert.strictEqual(doc.plan.command, 'chronos deploy --v3');
  assert.strictEqual(doc.heartbeat.plan.open, 1);
  assert.ok(!json.includes('ab'.repeat(32)), 'the private key value is not in the payload');
  assert.ok(!/private[_-]?key/i.test(json), 'not even a private-key field name');
});

test('the server answers GET only, serves the page, and 404s everything else', async () => {
  const dir = path.join(__dirname, '..', 'web', 'center');
  const server = CS.createCenterServer({ dir, snapshot: () => ({ app: 'chronos', ok: true }) });
  const info = await CS.listen(server, { port: 0 });
  const get = (p, method = 'GET') => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: info.port, path: p, method }, (res) => {
      let body = ''; res.on('data', (c) => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject); req.end();
  });
  try {
    const t = await get('/api/telemetry');
    assert.strictEqual(t.status, 200);
    assert.deepStrictEqual(JSON.parse(t.body), { app: 'chronos', ok: true });
    assert.match(t.headers['cache-control'], /no-store/);
    const page = await get('/');
    assert.strictEqual(page.status, 200);
    assert.match(page.body, /Chronos command center/);
    assert.strictEqual((await get('/app.js')).status, 200);
    assert.strictEqual((await get('/style.css')).status, 200);
    assert.strictEqual((await get('/../package.json')).status, 404, 'no path escape');
    const post = await get('/api/telemetry', 'POST');
    assert.strictEqual(post.status, 405, 'a page that could POST could send; it cannot');
    assert.match(post.headers.allow, /GET/);
    assert.strictEqual(info.host, '127.0.0.1', 'loopback only');
  } finally { await new Promise((r) => server.close(r)); }
});
