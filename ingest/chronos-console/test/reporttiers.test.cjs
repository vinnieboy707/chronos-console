// PURPOSE: Reporttiers.test module or file in chronos-console.
'use strict';
// The report library's proof: four tiers, each a real PDF built from the same measured facts; a due calculation that
// reads the state file rather than the clock; a schedule that names the command it schedules; and a delivery that says
// why it could not send instead of pretending it did.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const R = require('../lib/reporttiers.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-report-'));

test('the report stamp is Chenzo\'s local day (America/Los_Angeles), never the UTC date', async () => {
  const SR = require('../lib/statusreport.cjs');
  // 02:00 UTC on 26 December is 18:00 on 25 December in Los Angeles (PST, UTC-8)
  assert.equal(typeof SR.localDay, 'function', 'statusreport exports the local-day helper');
  assert.equal(SR.localDay(new Date('2026-12-26T02:00:00Z')), '2026-12-25');
  assert.equal((await SR.facts({})).stamp, SR.localDay(), 'the default stamp is the local day');
});

test('the library defines four tiers, each with a reader, a cadence and an expected length', () => {
  assert.deepEqual(R.TIERS.map((t) => t.id), ['brief', 'weekly', 'board', 'status']);
  for (const t of R.TIERS) {
    assert.ok(t.label && t.reader && t.cadence && t.expect, `${t.id} describes itself`);
    assert.equal(typeof t.sections, 'function');
  }
  assert.throws(() => R.tierOf('weeklyish'), /no such report tier/);
});

test('a brief renders as a real PDF with its own headings and a measured cover', async () => {
  const r = await R.render('brief', { dataDir: tmp() });
  const s = r.buffer.toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4'));
  assert.ok(r.pages >= 2, 'a cover and a page of content');
  assert.ok(r.sections >= 4);
  const text = [...s.matchAll(/\(((?:\\.|[^)])*)\) Tj/g)].map((m) => m[1]).join(' ');
  assert.match(text, /Daily operator brief/);
  assert.match(text, /Needs you/);
  assert.match(text, /The one move/);
  assert.ok(!/\[object Object\]/.test(text), 'a nested value is never printed as an object');
});

test('the board pack carries goals, problems, decisions and the closure that hands control back', async () => {
  const r = await R.render('board', { dataDir: tmp() });
  const text = [...r.buffer.toString('latin1').matchAll(/\(((?:\\.|[^)])*)\) Tj/g)].map((m) => m[1]).join(' ');
  for (const heading of ['Goals and progress', 'Problems, ranked', 'Decisions required', 'What I need from you']) {
    assert.match(text, new RegExp(heading), `the board pack has ${heading}`);
  }
  assert.match(text, /mark|met/i);
});

test('write puts the file where the library says, records it, and the same tier stops being due', async () => {
  const dir = tmp();
  const out = tmp();
  const before = R.due({ dataDir: dir });
  const brief = before.find((x) => x.id === 'brief');
  assert.equal(brief.due, true, 'never written means due');
  assert.equal(before.find((x) => x.id === 'status').due, false, 'the status report is on demand');
  const r = await R.write('brief', { dataDir: dir, outDir: out });
  assert.ok(fs.existsSync(r.file));
  assert.equal(r.bytes, fs.statSync(r.file).size);
  assert.equal(r.sha256, crypto.createHash('sha256').update(fs.readFileSync(r.file)).digest('hex'));
  const after = R.due({ dataDir: dir });
  assert.equal(after.find((x) => x.id === 'brief').due, false, 'written today means not due');
  assert.equal(after.find((x) => x.id === 'weekly').due, true, 'the other tiers are untouched');
});

test('a write leaves a record event, so the report is visible in the telemetry log', async () => {
  const dir = tmp();
  await R.write('brief', { dataDir: dir, outDir: tmp() });
  const { events } = require('../lib/telemetry.cjs').read({ dataDir: dir });
  const report = events.filter((e) => e.kind === 'report');
  assert.equal(report.length, 1);
  assert.equal(report[0].route, 'brief');
  assert.ok(report[0].calls >= 1, 'the page count is recorded');
});

test('the schedule names the command, the cadence and the console folder for every tier', () => {
  const lines = R.schedule({ consoleDir: '/opt/chronos' });
  assert.equal(lines.length, 4);
  for (const l of lines) {
    assert.match(l.cron, /^\d+ \d+ [\d*]+ [\d*]+ [\d*] /, `${l.id} has a five-field cron`);
    assert.match(l.cron, new RegExp(`report ${l.id}`));
    assert.match(l.cron, /cd \/opt\/chronos/);
  }
});

test('delivery says why it could not send when no channel exists', async () => {
  const dir = tmp();
  const r = await R.deliver('brief', path.join(dir, 'x.pdf'), { dataDir: dir, webhook: null });
  assert.equal(typeof r.sent, 'boolean');
  if (!r.sent) assert.match(r.why, /no channel is configured/);
});

test('delivery uses CHRONOS_ALERT_WEBHOOK_URL when CHRONOS_WEBHOOK_URL is empty (the same channel the engine uses)', async () => {
  const dir = tmp();
  const keep = { w: process.env.CHRONOS_WEBHOOK_URL, a: process.env.CHRONOS_ALERT_WEBHOOK_URL, f: globalThis.fetch };
  const seen = [];
  process.env.CHRONOS_WEBHOOK_URL = '';
  process.env.CHRONOS_ALERT_WEBHOOK_URL = 'https://alerts.example/hook';
  globalThis.fetch = async (url) => { seen.push(String(url)); return { ok: true, status: 200 }; };
  try {
    const r = await R.deliver('brief', path.join(dir, 'x.pdf'), { dataDir: dir });
    assert.strictEqual(r.sent, true, `delivery used the alert webhook: ${r.why || ''}`);
    assert.ok(r.via.includes('webhook'), 'the alert webhook channel reported it sent');
    assert.strictEqual(seen[0], 'https://alerts.example/hook', 'the alert webhook URL was the channel called');
  } finally {
    if (keep.w === undefined) delete process.env.CHRONOS_WEBHOOK_URL; else process.env.CHRONOS_WEBHOOK_URL = keep.w;
    if (keep.a === undefined) delete process.env.CHRONOS_ALERT_WEBHOOK_URL; else process.env.CHRONOS_ALERT_WEBHOOK_URL = keep.a;
    globalThis.fetch = keep.f;
  }
});

test('the library lists every tier with its state and how to schedule it', () => {
  const dir = tmp();
  const out = R.lines({ dataDir: dir }).join('\n');
  assert.match(out, /REPORT LIBRARY/);
  for (const t of R.TIERS) assert.ok(out.includes(t.id), `${t.id} is listed`);
  assert.match(out, /DUE/);
  assert.match(out, /chronos report schedule/);
});
