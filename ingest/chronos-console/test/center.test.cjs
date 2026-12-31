// PURPOSE: Center.test module or file in chronos-console.
'use strict';
// The command center: four views over one snapshot, a server that can only read, and a payload that never carries a
// secret. The point of the last test is the handoff — the plan names the command and says the page cannot sign.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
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
  assert.strictEqual(p.command, 'chronos deploy');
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
  assert.strictEqual(doc.plan.command, 'chronos deploy');
  assert.strictEqual(doc.heartbeat.plan.open, 1);
  assert.ok(!json.includes('ab'.repeat(32)), 'the private key value is not in the payload');
  assert.ok(!/private[_-]?key/i.test(json), 'not even a private-key field name');
});

test('the plan line names the first task chronos plan names, not the ledger file order', () => {
  const here = path.join(__dirname, '..');
  const repo = path.join(here, '..', '..');
  const ledger = path.join(repo, 'OPEN-WORK.json');
  const planFile = path.join(repo, 'tooling', 'plan.mjs');
  if (!fs.existsSync(ledger) || !fs.existsSync(planFile)) {
    console.log(`skipped: ${ledger} or ${planFile} is not above this copy (an installed copy has neither)`);
    return;
  }
  const db = JSON.parse(fs.readFileSync(ledger, 'utf8'));
  const firstId = execFileSync(process.execPath, [planFile, 'next', '--ledger', ledger], { encoding: 'utf8' }).trim();
  const first = db.items.find((x) => x.id === firstId);
  assert.ok(first, `the plan names ${firstId}, and that item is in the ledger`);
  const doc = L.snapshot({ root: here, version: '9.9.9' });
  assert.strictEqual(doc.heartbeat.plan.next, first.next || first.title, 'the page names the same first task the CLI plan does');
});

test('the plan line orders dependencies first, then the longest ready task', () => {
  const root = tmpRoot({ 'OPEN-WORK.json': { items: [
    { id: 'tiny', state: 'open', estimateMin: 5, next: 'tiny: first in the file', opened: '2026-01-02T00:00:00.000Z' },
    { id: 'big', state: 'open', estimateMin: 400, next: 'big: the deploy', opened: '2026-01-03T00:00:00.000Z', dependsOn: ['gate'] },
    { id: 'gate', state: 'open', estimateMin: 10, next: 'gate: what the deploy waits on', opened: '2026-01-01T00:00:00.000Z' },
  ] } });
  assert.strictEqual(L.snapshot({ root }).heartbeat.plan.next, 'gate: what the deploy waits on', 'a dependency is named before the longer task that waits on it');
  const cycle = tmpRoot({ 'OPEN-WORK.json': { items: [
    { id: 'a', state: 'open', estimateMin: 10, next: 'a', dependsOn: ['b'] },
    { id: 'b', state: 'open', estimateMin: 10, next: 'b', dependsOn: ['a'] },
  ] } });
  const p = L.snapshot({ root: cycle }).heartbeat.plan;
  assert.ok(!p.next, 'a cycle cannot be ordered, so the page names no first task');
  assert.strictEqual(p.open, 2);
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

test('the market view reads the scan and the frontier, and says no data when neither exists', () => {
  const m = C.market({
    scan: { nowSec: 1, marketsFound: 423, marketsUsable: 197, brokenPools: 43, routesEnumerated: 460, routesScreened: 175, routesDead: 253, routesQuoted: 460, routesUnquoted: 0, gasGwei: 0.02, premiumBps: 5, quotes: { unique: 2148, failed: 9, reused: 1216 } },
    frontier: { at: 't', minReserveUsd: 250000, summary: { outside: 15, priced: 6, reserveUsd: 39360876, widestBps: -29 }, rows: [{ name: 'sUSDai / USDC', address: '0xaa', reserveUsd: 7130011, priceUsd: 1.126, navUsd: 1.129, dislocationBps: -29, priceable: true }] },
  });
  assert.strictEqual(m.state, 'measured');
  assert.strictEqual(m.discovery.usable, 197);
  assert.strictEqual(m.discovery.quotes.failed, 9);
  assert.strictEqual(m.frontier.rows[0].dislocationBps, -29);
  const empty = C.market();
  assert.strictEqual(empty.state, 'no data');
  assert.strictEqual(empty.discovery, null, 'no scan, no discovery numbers');
  assert.deepStrictEqual(empty.frontier, null);
});

test('route detail keeps every leg and the allowlist call that is still pending', () => {
  const r = C.routeDetail({
    scan: { nowSec: 5, blockNumber: 528862023, approved: 0, optimised: 12, candidates: [{
      approved: false, path: ['USD₮0', 'USDC', 'USD₮0'], legsCount: 2, buyOn: 'curve_stable:0x7f9012', sellOn: 'camelot_v2:0x1C31fB',
      reasons: ['AWAITING_ALLOWLIST: camelot_v2'], costs: { amountUsd: 200, netUsd: -0.177, netBps: -8.85, feeBps: 34.99, gasBps: 1.479, loanBps: 0 },
      legs: [
        { market: 'curve_stable:0x7f9012', venue: 'curve_stable', kind: 'curve', from: 'USD₮0', to: 'USDC', fee: 0, impactBps: 1, executable: true, ready: true, pending: null },
        { venue: 'camelot_v2', from: 'USDC', to: 'USD₮0', fee: 0, impactBps: 7, executable: true, ready: false, pending: { call: 'setFactory(0x6ec…, true, 30 bps)', why: 'pair factory not allowlisted' } },
      ],
    }] },
  });
  assert.strictEqual(r.state, 'measured');
  assert.strictEqual(r.total, 1);
  assert.strictEqual(r.candidates[0].legs.length, 2);
  assert.strictEqual(r.candidates[0].legs[1].pending.call, 'setFactory(0x6ec…, true, 30 bps)');
  assert.strictEqual(r.candidates[0].netUsd, -0.177);
  assert.strictEqual(C.routeDetail().state, 'no data');
  assert.deepStrictEqual(C.routeDetail().candidates, []);
});

test('the money view is lib/moneypolicy, not a number invented for the page', () => {
  const MP = require('../lib/moneypolicy.cjs');
  const m = C.money();
  assert.strictEqual(m.total, MP.MODELS.length);
  assert.strictEqual(m.live, MP.MODELS.filter((x) => x.live).length);
  assert.strictEqual(m.policies.length, MP.POLICIES.length);
  assert.ok(m.policies.some((p) => p.id === 'no-leverage-outside-the-transaction'), 'a long policy id is a label the page names, not a secret to mask');
  assert.ok(m.leads.some((l) => l.id === 'cex-basis' && l.measured === false), 'an unmeasured lead stays unmeasured');
  assert.match(m.policies[0].enforced, /safety\.cjs/);
});

test('operations explains long gaps and never renders an unclassified reason', () => {
  const o = C.operations({
    cadence: { file: '/x/data/logs/engine.out', at: [1, 2, 3], stats: { n: 2, medianMs: 3000, maxMs: 90000, perHour: 1200 }, long: { minMs: 60000, unexplained: 0, long: [{ kinds: { 'rate-limit': 2, 'scan-error': 1 } }] } },
    audit: { at: 't', pass: 0, fail: 1, next: { title: 'fix real-checks' }, checks: [{ id: 'real-checks', status: 'fail', detail: '2 fail' }] },
    connections: { at: 't2', results: { github: { status: 'ok', detail: 'reachable' }, gemini: { status: 'no-key', detail: 'GEMINI_API_KEY not set' } } },
    engine: { mode: { mode: 'SHADOW' }, paused: false, phase: 'scanning', uptimeSec: 600, balanceEth: 0.01 },
  });
  assert.strictEqual(o.cadence.file, 'engine.out', 'the file is a basename, never a full path');
  assert.deepStrictEqual(o.cadence.long.reasons.map((x) => x.kind), ['plan-pace', 'rate-limit', 'scan-error', 'restart']);
  assert.strictEqual(o.cadence.long.reasons.find((x) => x.kind === 'rate-limit').count, 2);
  assert.strictEqual(o.audit.checks[0].status, 'fail');
  assert.strictEqual(o.connections.rows.length, 2);
  assert.strictEqual(o.engine.mode, 'SHADOW', 'the state file records mode as an object; the page shows its name');
  const empty = C.operations();
  assert.strictEqual(empty.cadence, null);
  assert.strictEqual(empty.audit, null);
  assert.deepStrictEqual(empty.connections, null);
});

test('research reads the measured window and the lessons in force', () => {
  const r = C.research({
    report: { at: 't', from: 528667137, to: 528753537, transactions: 52, succeeded: 52, profitableAfterGas: 14, medianProfitUsd: 0.0226, medianGas: 1255731, flashLoans: { aave_v3: 97 }, legs: { 2: 36, 1: 8 }, venues: [{ venue: 'v3', swaps: 117 }], venuesYouLack: ['curve_crypto'] },
    lessons: { lessons: [{ id: 'shape-first', claim: 'quote the 2 legs shape first', action: 'order by it', check: 'within ±10 points' }] },
  });
  assert.strictEqual(r.state, 'measured');
  assert.strictEqual(r.totals.profitable, 14);
  assert.deepStrictEqual(r.legs.map((x) => x.legs), [1, 2], 'legs are ordered, not object order');
  assert.deepStrictEqual(r.missing, ['curve_crypto']);
  assert.strictEqual(r.lessons[0].id, 'shape-first');
  assert.strictEqual(C.research().state, 'no data');
  assert.deepStrictEqual(C.research().legs, []);
});

test('audit log orders every entry newest first', () => {
  const a = C.auditLog({
    audit: { at: '2026-12-01T00:00:00.000Z', pass: 0, fail: 1, next: { title: 'fix real-checks' }, checks: [{ id: 'real-checks', status: 'fail', detail: '2 fail' }] },
    deployments: [{ step: 'deploy', state: 'confirmed', txHash: '0xaa', at: '2026-12-02T00:00:00.000Z' }],
    history: [{ t: Date.parse('2026-12-03T00:00:00.000Z'), block: 528862023, best: 0.1, quotes: 10, mac: 'abcdef0123456789' }],
  });
  assert.strictEqual(a.count, 4);
  assert.strictEqual(a.entries[0].kind, 'scan');
  assert.strictEqual(a.entries[0].at, '2026-12-03T00:00:00.000Z');
  assert.strictEqual(a.entries[1].kind, 'deploy');
  assert.strictEqual(a.entries[2].kind, 'audit');
  assert.match(a.entries[0].detail, /mac abcdef012345/);
  assert.strictEqual(C.auditLog().state, 'no data');
});

test('the live snapshot carries the six new views without a secret and without inventing data', () => {
  const root = tmpRoot({});
  const doc = L.snapshot({ root, env: { GAS_WALLET_PRIVATE_KEY: '0x' + 'ab'.repeat(32) }, version: '9.9.9', nowSec: 1700000100 });
  for (const k of ['market', 'route', 'operations', 'research', 'audit']) assert.strictEqual(doc[k].state, 'no data', `${k} says no data with no files`);
  assert.strictEqual(doc.route.candidates.length, 0);
  assert.strictEqual(doc.money.state, 'policy');
  assert.ok(!JSON.stringify(doc).includes('ab'.repeat(32)));
});

test('the ledger above the console is found, and a log with no scan is not a cadence', () => {
  const repo = tmpRoot({
    'OPEN-WORK.json': { items: [{ id: 'a', state: 'open', estimateMin: 45, next: 'deploy' }] },
    'ingest/chronos-console/data/logs/engine.out.log': '',
  });
  const doc = L.snapshot({ root: path.join(repo, 'ingest', 'chronos-console'), env: {}, nowSec: 1700000000 });
  assert.strictEqual(doc.heartbeat.plan.open, 1, 'the ledger two levels up is read, not skipped');
  assert.strictEqual(doc.operations.cadence, null, 'an empty engine log is a source that did not run, not 0 scans');
  assert.match(doc.readiness.checks.find((c) => c.id === 'integrity').detail, /^\d+ files$|^code differs from its seal$/, 'the seal detail names a file count, never a blank one');
});
