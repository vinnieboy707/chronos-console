// PURPOSE: Genie.test module or file in chronos-console.
'use strict';
// The genie: one read-only briefing over the signed engine state, the company state and the engine log, with the next
// real actions. These tests hold it to what it may claim: a made number only from a receipt, an action only when the
// fact behind it is present, and a link only when it is https.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const G = require('../lib/genie.cjs');
const LS = require('../lib/livestate.cjs');

const NOW = Date.parse('2026-11-30T16:00:00.000Z');
const engine = (over = {}) => ({
  alive: true, phase: 'running', paused: false, interval: 20, lastScanAt: NOW - 12000, block: 528859243,
  approved: 0, bestNetUsd: 0.31, blocker: 'profit floor', mode: 'SHADOW', safe: false,
  exec: { executorReady: true, address: '0x31837899Aa8e17a5EF802A17e86149216545D076', gasEth: 0.005, why: null },
  realized: { totalNetUsd: 0, totalGasUsd: 0, executions: [] }, update: null, ...over,
});
const facts = (over = {}) => ({ now: NOW, version: '2.9.52', engine: engine(), cadence: { n: 40, medianMs: 20000, perHour: 180, long: 0, unexplained: 0 }, company: { authority: 'full', pending: null, decisions: [{ at: NOW - 60000, what: 'MIN_NET_PROFIT_USD 0.05 → 0.35', outcome: 'kept' }] }, settings: {}, ...over });

test('with no profit it says so, in those words, and offers the measurement rather than a payout', () => {
  const b = G.brief(facts());
  assert.match(b.headline, /no verified profit yet/);
  assert.match(b.headline, /top blocker: profit floor/);
  assert.strictEqual(b.tone, 'warn');
  assert.strictEqual(b.sections.length, 6);
  assert.deepStrictEqual(b.sections.map((s) => s.id), ['engine', 'trading', 'cash', 'risk', 'build', 'company']);
  assert.ok(b.next.some((a) => a.run === 'chronos measure'));
  assert.ok(!b.next.some((a) => /payout/.test(a.run)), 'no payout before a verified receipt');
  assert.ok(!JSON.stringify(b).includes('made $'), 'never claims money without a receipt');
});

test('a stopped engine is the first action, not a number to admire', () => {
  const b = G.brief(facts({ engine: engine({ alive: false, lastScanAt: NOW - 42 * 60000 }) }));
  assert.strictEqual(b.tone, 'bad');
  assert.match(b.headline, /not running: no scan for 42 min/);
  assert.strictEqual(b.next[0].run, 'chronos phone');
  assert.strictEqual(b.sections.find((s) => s.id === 'engine').state, 'bad');
  assert.doesNotMatch(b.sections.find((s) => s.id === 'build').line, /engine running/, 'a dead engine is never described as running elsewhere in the same briefing');
  assert.match(b.next[0].why, /no signed engine process is alive/);
});

test('a verified receipt is the only thing that changes the headline, and it offers the payout plan', () => {
  const b = G.brief(facts({ engine: engine({ mode: 'LIVE', realized: { totalNetUsd: 12.5, executions: [{ txHash: '0x1' }, { txHash: '0x2' }] } }), settings: { portalUrl: 'https://portal.example.com/x' } }));
  assert.strictEqual(b.tone, 'ok');
  assert.match(b.headline, /Verified profit: \$12\.50 net from 2 receipt\(s\)/);
  const pay = b.next.find((a) => /payout/.test(a.run));
  assert.ok(pay, 'a verified profit offers the payout plan');
  assert.strictEqual(pay.opens, 'https://portal.example.com/x');
  assert.strictEqual(b.open, 'https://portal.example.com/x');
});

test('only an https portal is ever handed to the opener', () => {
  assert.strictEqual(G.portalOpen('https://portal.example.com'), 'https://portal.example.com');
  assert.strictEqual(G.portalOpen('http://portal.example.com'), null);
  assert.strictEqual(G.portalOpen('javascript:alert(1)'), null);
  assert.strictEqual(G.portalOpen('file:///etc/passwd'), null);
  const b = G.brief(facts({ settings: { portalUrl: 'http://insecure.example' } }));
  assert.strictEqual(b.open, null);
  assert.strictEqual(b.settings.portal, false);
  assert.ok(b.next.some((a) => /CHRONOS_PORTAL_URL/.test(a.run)));
});

test('an executor that cannot sign is named, and LIVE without it is red', () => {
  const shadow = G.brief(facts({ engine: engine({ exec: { executorReady: false, why: 'the executor keystore is not set up', address: null } }) }));
  assert.ok(shadow.next.some((a) => a.run === 'chronos mainnet' && /keystore/.test(a.why)));
  assert.strictEqual(shadow.sections.find((s) => s.id === 'risk').state, 'warn');
  const live = G.brief(facts({ engine: engine({ mode: 'LIVE', exec: { executorReady: false, why: 'key agent is locked' } }) }));
  assert.strictEqual(live.sections.find((s) => s.id === 'risk').state, 'bad');
  assert.match(live.headline, /no verified profit yet/, 'mode alone is not profit');
});

test('an available release is an action, and an unexplained long gap sends you to the cadence', () => {
  const b = G.brief(facts({ engine: engine({ update: { version: '2.9.53' } }), cadence: { n: 40, medianMs: 20000, perHour: 180, long: 2, unexplained: 1 } }));
  assert.ok(b.next.some((a) => a.run === 'chronos update' && /2\.9\.53/.test(a.title)));
  assert.ok(b.next.some((a) => a.run === 'chronos cadence' && /nothing logged/.test(a.why)));
  assert.match(b.sections.find((s) => s.id === 'build').line, /v2\.9\.53 available/);
});

test('collect reads the signed state and the company state, and ignores a tampered state file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-genie-'));
  try {
    fs.mkdirSync(path.join(dir, 'company'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'company', 'state.json'), JSON.stringify({ authority: 'limits', pending: { key: 'MIN_NET_PROFIT_USD', from: 0.05, value: 0.35 }, decisions: [{ what: 'x', outcome: 'kept' }] }));
    LS.write(dir, { pid: process.pid, phase: 'running', heartbeat: Date.now(), interval: 20, lastScanAt: NOW - 5000, paused: false, mode: { mode: 'SHADOW' }, res: { blockNumber: 1, approved: 2, candidates: [{ netUsd: 0.4 }], indicators: { blockedBy: [{ filter: 'gas gate' }] } }, exec: { executorReady: true, gasEth: 0.01 }, realized: { totalNetUsd: 0, executions: [] } });
    const x = G.collect({ dataDir: dir, now: NOW, version: '2.9.52' });
    assert.strictEqual(x.state, 'signed');
    assert.strictEqual(x.engine.alive, true);
    assert.strictEqual(x.engine.approved, 2);
    assert.strictEqual(x.engine.blocker, 'gas gate');
    assert.strictEqual(x.company.authority, 'limits');
    const b = G.brief(x);
    assert.strictEqual(b.sections.find((s) => s.id === 'company').state, 'warn', 'a pending change is being verified');
    // a hand-edited state file is not signed: it is never read as fact
    const raw = JSON.parse(fs.readFileSync(LS.fileFor(dir), 'utf8')); raw.body = raw.body.replace('"approved":2', '"approved":99');
    fs.writeFileSync(LS.fileFor(dir), JSON.stringify(raw));
    const t = G.collect({ dataDir: dir, now: NOW });
    assert.strictEqual(t.state, 'signature');
    assert.strictEqual(t.engine.alive, false);
    assert.match(G.brief(t).headline, /not running/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the plan it writes is real, readable and holds no link', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-genie-w-'));
  try {
    const b = G.brief(facts({ settings: { portalUrl: 'https://portal.example.com/secret?token=abc' } }));
    const files = G.write(dir, b);
    assert.deepStrictEqual(files.map((f) => path.basename(f)), ['brief.json', 'next.md']);
    const md = fs.readFileSync(files[1], 'utf8');
    assert.match(md, /## Next/);
    assert.match(md, /chronos measure/);
    assert.match(md, /Nothing was sent/);
    assert.ok(!md.includes('token=abc') && !md.includes('portal.example.com'), 'no URL is stored in the plan');
    const json = JSON.parse(fs.readFileSync(files[0], 'utf8'));
    assert.strictEqual(json.open, undefined);
    assert.strictEqual(json.settings.portal, true);
    assert.strictEqual(fs.statSync(files[1]).mode & 0o777, 0o600);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the command builds the briefing, not the raw facts (the bug this test exists for)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'bin', 'chronos.cjs'), 'utf8');
  assert.match(src, /case 'genie':[\s\S]*?const b = G\.brief\(G\.collect\(/);
});

test('the printed briefing names every section and every command it recommends', () => {
  const lines = G.render(G.brief(facts())).join('\n');
  for (const s of G.SECTIONS) assert.ok(lines.includes(s.title), `missing section ${s.title}`);
  for (const a of G.brief(facts()).next) assert.ok(lines.includes(a.run), `missing command ${a.run}`);
  assert.match(lines, /nothing was sent/);
});
