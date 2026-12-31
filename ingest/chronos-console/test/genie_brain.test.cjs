// PURPOSE: Genie brain.test module or file in chronos-console.
'use strict';
// Genie's brain around the answer: the honeycomb (every cell with a route out), memory (hash-chained, recalled across
// turns), the money policy and models, the voice he speaks with, what he has learned from your own files, and the
// letter that carries all of it. Nothing here is allowed to invent a number or lose the thread.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const H = require('../lib/geniehistory.cjs');
const HV = require('../lib/hive.cjs');
const MP = require('../lib/moneypolicy.cjs');
const V = require('../lib/genievoice.cjs');
const K = require('../lib/knowledge.cjs');
const REC = require('../lib/recall.cjs');
const LS = require('../lib/livestate.cjs');
const E = require('../lib/genieemail.cjs');

const ROOT = path.join(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'genie-brain-'));
const NOW = Date.parse('2026-11-30T18:00:00.000Z');

test('memory: every turn is chained, read back, recalled and summarised; a tampered turn is refused', () => {
  const dir = tmp();
  assert.strictEqual(H.read(dir, 10).length, 0, 'a fresh device has no history');
  H.append(dir, { role: 'owner', text: 'how close are we to the first real profit?', at: NOW - 7200000 });
  H.append(dir, { role: 'genie', text: 'No receipt yet; the engine is shadow.', intent: 'money', via: 'engine facts', at: NOW - 7199000, q: 'how close are we to the first real profit?' });
  H.append(dir, { role: 'owner', text: 'and what about the cex basis?', at: NOW - 60000 });
  assert.strictEqual(H.read(dir, 10).length, 3);
  assert.deepStrictEqual(H.verify(dir), { ok: true, turns: 3, brokenAt: null });
  const s = H.summary(dir);
  assert.strictEqual(s.turns, 3);
  assert.match(s.lastQuestion, /cex basis/);
  const r = H.recall(dir, 'is there real profit yet?', { now: NOW });
  assert.match(r.line, /We last spoke/);
  assert.ok(r.related.some((x) => /profit/.test(x.youAsked)), 'the earlier question comes back');
  assert.match(H.digest(dir, { now: NOW }), /kept the thread/);
  // a modified turn breaks its own link: the journal says so instead of quietly returning it
  const file = H.FILE(dir);
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  const rec = JSON.parse(lines[2]); rec.text = 'a turn that was edited afterwards';
  lines[2] = JSON.stringify(rec);
  fs.writeFileSync(file, lines.join('\n') + '\n');
  assert.strictEqual(H.verify(dir).ok, false);
  assert.strictEqual(H.read(dir, 10).length, 2, 'the intact turns before the break are still returned');
});

test('hive: fifteen cells, honest unknowns, and every open cell has a route out', () => {
  const brief = {
    sections: [
      { id: 'engine', title: 'Engine', state: 'bad', line: 'not running · last scan 8 h ago' },
      { id: 'trading', title: 'Trading', state: 'unknown', line: 'no scan to read yet' },
      { id: 'cash', title: 'Cash', state: 'warn', line: 'no verified profit yet (no receipt from your contract)' },
      { id: 'risk', title: 'Risk', state: 'unknown', line: 'engine stopped: nothing is being sent' },
      { id: 'build', title: 'Build', state: 'ok', line: 'v2.9.54' },
    ],
  };
  const facts = { nodes: [{ ok: true }, { ok: false }], aiKeys: 0, memory: { turns: 0 }, knowledge: { sections: 900, ownSections: 3 }, portal: false };
  const s = HV.status({ brief, facts });
  assert.strictEqual(s.total, 15);
  assert.ok(s.open.length > 0);
  assert.strictEqual(HV.CELLS.filter((c) => c.id.startsWith('HEX-')).length, 15);
  assert.strictEqual(s.counts.bad, 1, 'only the stopped engine is a failure');
  assert.ok(s.counts.unmeasured >= 1);
  assert.strictEqual(s.attention.length, s.open.length - s.counts.unmeasured, 'unmeasured is counted apart from attention');
  assert.strictEqual(s.counts.ok + s.counts.warn + s.counts.bad + s.counts.unmeasured, 15);
  const r = HV.resolver({ brief, facts });
  assert.ok(r.routes.length > 0);
  assert.ok(r.routes.every((x) => x.do && x.why), 'no problem is reported without a route and a reason');
  assert.strictEqual(r.stuck.length, 0, 'nothing is left stuck');
  assert.ok(r.ask && r.ask.state !== 'unmeasured', 'the one ask is a real fault, never a measurement');
  const text = HV.render({ brief, facts }).join('\n');
  assert.match(text, /HEX-08-PICKLE-RICK/);
  assert.match(text, /needs you:/);
  assert.match(text, /read-only/);
  assert.match(text, /unmeasured — /);
  assert.match(text, /0 unmeasured|\d+ unmeasured/);
  assert.match(text.trimEnd().split('\n').pop(), /^One ask for you: /, 'the honeycomb ends on one clear ask');
});

test('hive: every cell reads the console state it already has, so a healthy install is measured, not unknown', () => {
  const dir = tmp();
  const LS = require('../lib/livestate.cjs');
  LS.write(dir, {
    phase: 'running', heartbeat: Date.now(), interval: 20, lastScanAt: Date.now() - 5000,
    nodes: [{ key: 'ARB_RPC_URL', ok: true }], markets: 423, lastQuotes: { n: 400, fail: 0 },
    exec: { executorReady: false, why: 'no executor key yet' },
  });
  const get = (k) => ({ SUPABASE_URL: 'https://example.supabase.co', CHRONOS_PORTAL_PUBLISHABLE_KEY: 'sb_publishable_test', CHRONOS_PORTAL_URL: 'https://portal.example', OPENAI_API_KEY: 'sk-test' })[k];
  const brief = {
    version: '2.9.55', settings: { portal: true },
    sections: [
      { id: 'engine', title: 'Engine', state: 'ok', line: 'running · last scan 5 s ago' },
      { id: 'risk', title: 'Risk', state: 'warn', line: 'SHADOW · executor not ready: no executor key yet' },
      { id: 'cash', title: 'Cash', state: 'warn', line: 'no verified profit yet' },
      { id: 'build', title: 'Build', state: 'ok', line: 'v2.9.55' },
    ],
  };
  const facts = HV.collect({ dataDir: dir, get, brief });
  const s = HV.status({ brief, findings: [], facts });
  const cell = (id) => s.cells.find((c) => c.id === id);
  assert.strictEqual(cell('HEX-02-NODES').state, 'ok');
  assert.strictEqual(cell('HEX-03-MARKET').state, 'ok', 'the market count is in the signed state');
  assert.match(cell('HEX-03-MARKET').detail, /423 pool/);
  assert.strictEqual(cell('HEX-04-QUOTES').state, 'ok', 'the last quote round is in the signed state');
  assert.match(cell('HEX-04-QUOTES').detail, /400 quote/);
  assert.strictEqual(cell('HEX-05-EXECUTION').state, 'warn');
  assert.strictEqual(cell('HEX-09-BRAIN').state, 'ok');
  assert.strictEqual(cell('HEX-10-PORTAL').state, 'ok');
  assert.strictEqual(cell('HEX-14-MONEY-MODELS').state, 'ok');
  assert.strictEqual(s.counts.bad, 0);
  assert.strictEqual(s.counts.unmeasured, 0, 'nothing is unmeasured when the console holds the fact');
  const text = HV.render({ brief, findings: [], facts }).join('\n');
  assert.match(text, /0 failing/);
  assert.match(text, /0 unmeasured/);
  assert.match(text.trimEnd().split('\n').pop(), /^One ask for you: /);
});

test('money: every policy names its enforcement, every model its edge, and leads are measured or said to be unmeasured', () => {
  const a = MP.audit({ facts: { holdings: { stableUsd: 500, ethUsd: 400, gasReserveUsd: 50 }, aiKeys: 1 } });
  assert.ok(a.policies.length >= 12);
  assert.ok(a.policies.every((p) => p.rule && p.enforced));
  assert.ok(a.models.length >= 8);
  assert.ok(a.models.every((m) => m.formula && m.edge && m.do && m.need));
  assert.strictEqual(a.live, a.models.filter((m) => m.live).length);
  const idle = a.leads.find((l) => l.id === 'idle-stables');
  assert.strictEqual(idle.measured, true); assert.strictEqual(idle.valueUsd, 500);
  assert.ok(a.leads.find((l) => l.id === 'cex-basis').measured === false);
  assert.ok(a.leads.every((l) => l.do && l.need && l.why));
  const lines = MP.render({ facts: { aiKeys: 0 } }).join('\n');
  assert.match(lines, /Untapped right now/);
  assert.match(lines, /nothing: this model is live|needs you|need:/);
  assert.match(lines, /a dollar counts only when a receipt proves it/);
});

test('voice: a sex and an accent resolve to a voice, save to .env, and never claim one the device lacks', () => {
  const gb = V.resolve({ sex: 'female', accent: 'en-GB' });
  assert.deepStrictEqual([gb.lang, gb.voice, gb.sex], ['en-GB', 'Kate', 'female']);
  assert.strictEqual(V.resolve({ sex: 'nonsense', accent: 'xx-YY' }).accent, 'en-US', 'an unknown accent falls back to US English');
  assert.match(V.render(() => undefined).join('\n'), /chronos genie voice --sex/);
  const dir = tmp(); const env = path.join(dir, '.env');
  fs.writeFileSync(env, 'SUPABASE_URL=https://example.supabase.co\n');
  const r = V.save({ sex: 'male', accent: 'en-AU', envFile: env });
  assert.strictEqual(r.ok, true);
  const saved = fs.readFileSync(env, 'utf8');
  assert.match(saved, /^CHRONOS_GENIE_VOICE_SEX=male$/m);
  assert.match(saved, /^CHRONOS_GENIE_ACCENT=en-AU$/m);
  assert.match(saved, /^CHRONOS_VOICE_LANG=en-AU$/m);
  assert.match(saved, /^SUPABASE_URL=/m, 'the existing settings are kept');
  assert.strictEqual(V.save({ sex: 'female', envFile: null }).ok, false);
});

test('knowledge: GENIE.md and the money policy are searchable, and learn copies your files while refusing secrets', () => {
  const files = K.sections(ROOT).map((s) => s.file);
  assert.ok(files.includes('GENIE.md'), 'the root file is in the archive');
  assert.ok(files.includes('docs/MONEY-POLICY.md'), 'the money policy is in the archive');
  const src = path.join(tmp(), 'pickle-rick-notes.md');
  fs.writeFileSync(src, '# Pickle Rick\n\nWhen the obvious route is blocked, name the next one and the next.\n');
  const secret = path.join(path.dirname(src), '.env');
  fs.writeFileSync(secret, 'OPENAI_API_KEY=sk-should-never-be-indexed\n');
  const out = K.learn({ paths: [src, secret], home: path.dirname(src), dest: path.join(path.dirname(src), 'archive') });
  assert.strictEqual(out.copied.length, 1);
  assert.ok(out.skipped.some((x) => /secret/.test(x.why)));
  const learned = fs.readFileSync(out.copied[0], 'utf8');
  assert.match(learned, /the next one and the next/);
  assert.ok(!/sk-should/.test(learned), 'a key never reaches the archive');
  const a = K.archive(() => undefined, { refresh: true, workspace: path.dirname(src) });
  assert.ok(a.search('pickle rick blocked route', 3).length > 0);
  assert.ok(K.stats(a).sections > 100);
});

test('the letter carries the thread, the honeycomb count and a signature — still with no links and no invented money', () => {
  const brief = {
    version: '2.9.54', headline: 'The engine is stopped: nothing is being sent.',
    sections: [
      { id: 'engine', title: 'Engine', state: 'bad', line: 'not running' },
      { id: 'trading', title: 'Trading', state: 'unknown', line: 'no scan to read yet' },
      { id: 'cash', title: 'Cash', state: 'warn', line: 'no verified profit yet' },
      { id: 'build', title: 'Build', state: 'ok', line: 'v2.9.54' },
    ],
    next: [{ n: 1, title: 'Start the engine', run: 'chronos phone', why: 'no signed engine process is alive' }],
  };
  const memory = 'Since we last spoke (2.0 h ago), I have kept the thread: 6 exchange(s) on this device; you asked “where are we?”.';
  const L = E.build(brief, { now: new Date(NOW), host: 'phone', memory });
  assert.match(L.subject, /where we stand/);
  assert.match(L.html, /Hello — <strong>Genie<\/strong> here/);
  assert.match(L.html, /Cells green/); assert.match(L.html, /1\/4/);
  assert.match(L.html, /Unmeasured/);
  assert.strictEqual(L.meta.green, 1);
  assert.strictEqual(L.meta.failing, 1);
  assert.strictEqual(L.meta.degraded, 1);
  assert.strictEqual(L.meta.unmeasured, 1, 'an unread section is unmeasured, not failing');
  assert.match(L.text, /Trading \(unmeasured\)/);
  assert.match(L.html, /One ask:/);
  assert.match(L.text, /One ask: Start the engine/);
  assert.match(L.html, /Since we last spoke/);
  assert.match(L.html, /Chief of staff/);
  assert.ok(!/<a\s|href=/i.test(L.html), 'the letter has no links');
  assert.ok(!/<script/i.test(L.html));
  assert.match(L.text, /Since we last spoke/);
  assert.match(L.text, /Nothing was sent because of this email/);
  assert.doesNotMatch(L.text, /made \$|earned \$|profit of \$/i);
});

test('recall: every record verbatim with its provenance, and an honest gap instead of a guess', async () => {
  const dir = tmp(); const ws = tmp();
  const ADDR = '0x1111111111111111111111111111111111111111';
  const TX = '0x' + 'ab'.repeat(32);
  LS.write(dir, { phase: 'running', heartbeat: NOW, markets: [{ address: ADDR, venue: 'uniswap_v3', fee: 500 }], nodes: [{ key: 'ARB_RPC_URL', url: 'https://arb-one.example/abcdefghijklmnopqrstuvwxyz012345', ok: true }], lastQuotes: { n: 1598, fail: 0 } });
  H.append(dir, { role: 'owner', text: 'which pool is the deepest?', at: NOW - 60000 });
  H.append(dir, { role: 'genie', text: 'I read it from the market list.', at: NOW - 59000, q: 'which pool is the deepest?' });
  fs.writeFileSync(path.join(dir, 'verified_mainnet_actions.json'), JSON.stringify({ payoutWallet: '0x2222222222222222222222222222222222222222', actions: { flash_first: { txHash: TX, blockNumber: 123, summary: 'first flash loan' } } }));
  fs.writeFileSync(path.join(ws, 'venues.json'), JSON.stringify({ venues: [{ id: 'uniswap_v3', factory: '0x1F98431c8aD98523631AE4a59f267346ea31F984' }] }));
  const index = await REC.ingest({ dataDir: dir, workspace: ws, get: () => undefined, online: false, includeDocs: false, now: NOW });
  assert.ok(index.entries.length >= 8, 'state, journal, record and venues are all in memory');
  assert.strictEqual(index.coverage.find((c) => c.id === 'state').state, 'ingested');
  assert.strictEqual(index.coverage.find((c) => c.id === 'journal').state, 'ingested');
  assert.strictEqual(index.coverage.find((c) => c.id === 'etherscan').state, 'needs-key');
  assert.strictEqual(index.coverage.find((c) => c.id === 'blockscout').state, 'not-probed');
  assert.strictEqual(REC.verify(index).ok, true);
  // the pool address is there exactly, and the entry says which file it came from
  const pool = REC.search(index, ADDR, 2)[0];
  assert.ok(pool && pool.text.includes(ADDR), 'the address is remembered verbatim');
  assert.match(pool.ref, /state\.json/);
  // a transaction hash is a detail and survives; a node url (and its key) is scrubbed
  const tx = REC.search(index, TX, 2)[0];
  assert.ok(tx && tx.text.includes(TX), 'the transaction hash survives');
  assert.ok(!index.entries.some((e) => /abcdefghijklmnopqrstuvwxyz/.test(e.text)), 'no node url in memory');
  // a question a record answers gets a quote with its source; one nothing covers gets the gap
  const a = REC.answer(index, 'which pool is the deepest');
  assert.strictEqual(a.found, true);
  assert.match(a.hits[0].ref, /memory\.jsonl/);
  const gap = REC.answer(index, 'zanzibarian consul');
  assert.strictEqual(gap.found, false);
  assert.match(gap.why, /no record in memory/);
  assert.match(gap.measure, /genie recall/);
  // written, reloaded and sealed; an edit after the seal is refused, not smoothed over
  REC.write(dir, index);
  assert.strictEqual(REC.load(dir).seal, index.seal);
  const edited = JSON.parse(JSON.stringify(index)); edited.entries[0].text += ' (edited)';
  assert.strictEqual(REC.verify(edited).ok, false);
});
