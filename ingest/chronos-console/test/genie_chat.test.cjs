// PURPOSE: Genie chat.test module or file in chronos-console.
'use strict';
// Genie's conversation and letter, held to what they may say: facts from the briefing, a made number only from a
// receipt, a command for every next step, and a fallback answer when no AI key can answer.
const test = require('node:test');
const assert = require('node:assert');
const G = require('../lib/genie.cjs');
const CH = require('../lib/geniechat.cjs');
const E = require('../lib/genieemail.cjs');
const { Brain } = require('../lib/llm.cjs');

const NOW = Date.parse('2026-11-30T17:00:00.000Z');
const engine = (over = {}) => ({
  alive: true, phase: 'running', paused: false, interval: 20, lastScanAt: NOW - 12000, block: 528859243,
  approved: 0, bestNetUsd: 0.31, blocker: 'profit floor', mode: 'SHADOW', safe: false,
  exec: { executorReady: true, address: '0x31837899Aa8e17a5EF802A17e86149216545D076', gasEth: 0.005, why: null },
  realized: { totalNetUsd: 0, totalGasUsd: 0, executions: [] }, update: null, ...over,
});
const brief = (over = {}) => G.brief({ now: NOW, version: '2.9.53', engine: engine(), cadence: { n: 40, medianMs: 20000, perHour: 180, long: 0, unexplained: 0 }, company: { authority: 'full', pending: null, decisions: [] }, settings: {}, ...over });
const reply = (status, body, headers = {}) => ({ ok: status === 200, status, headers: { get: (h) => headers[h.toLowerCase()] ?? null }, json: async () => body, text: async () => JSON.stringify(body) });
const env = (o) => (k) => o[k];

test('a status answer is built from the briefing and names a real command', () => {
  const b = brief();
  const r = CH.deterministic('where are we?', { brief: b, now: NOW });
  assert.strictEqual(r.intent, 'status');
  assert.match(r.text, /no verified profit yet/);
  assert.match(r.text, /running · last scan/);
  assert.match(r.text, /chronos (progress|measure|cadence)/);
  assert.ok(r.followups.length === 3 && r.followups.every((q) => /\?$/.test(q)));
  assert.doesNotMatch(r.text, /made \$/);
});

test('a money answer never invents a receipt', () => {
  const no = CH.deterministic('how much money have we made?', { brief: brief(), now: NOW });
  assert.strictEqual(no.intent, 'money');
  assert.match(no.text, /no verified receipt/i);
  assert.match(no.text, /nothing to pay out/i);
  assert.doesNotMatch(no.text, /made \$|earned \$|profit of \$/i, 'a quote from the market is not a made amount');
  const yes = CH.deterministic('how much money have we made?', { brief: brief({ engine: engine({ mode: 'LIVE', realized: { totalNetUsd: 12.5, executions: [{ txHash: '0x1' }] } }) }), now: NOW });
  assert.match(yes.text, /verified from 1 receipt/);
  assert.match(yes.text, /chronos payout --plan/);
});

test('a problem answer separates what the engine resolves from what only you can do', () => {
  const findings = [{ id: 'engine-down', title: 'Engine not running', detail: 'no engine state on this device', auto: 'the service manager restarts it', you: 'chronos phone' }];
  const r = CH.deterministic('what is wrong?', { brief: brief({ engine: engine({ alive: false }) }), findings, now: NOW });
  assert.strictEqual(r.intent, 'problem');
  assert.match(r.text, /Engine not running/);
  assert.match(r.text, /the engine already does/);
  assert.match(r.text, /only you can: chronos phone/);
  assert.match(r.text, /nothing above is fixed until the next check/);
  assert.doesNotMatch(r.text, /resolves \d+ of these/, 'never overclaims a fix');
});

test('the wording varies from turn to turn over the same facts', () => {
  const b = brief();
  const firsts = new Set([0, 1, 2, 3, 4].map((seq) => CH.deterministic('status', { brief: b, seq, now: NOW }).text.split('\n')[0]));
  assert.ok(firsts.size > 1, 'Genie is not a single canned sentence');
  const who = CH.deterministic('who are you?', { brief: b, now: NOW });
  assert.match(who.text, /I am Genie/);
  assert.match(who.text, /cannot sign/);
});

test('the brain answers when it can, and the facts answer when it cannot', async () => {
  const used = await CH.answer('status', { brief: brief(), brain: { brainReady: true, chat: async () => ({ text: 'From the model.', via: 'TEST_KEY (model-x)' }) } });
  assert.strictEqual(used.text, 'From the model.');
  assert.match(used.via, /TEST_KEY/);
  const fell = await CH.answer('status', { brief: brief(), brain: { brainReady: true, chat: async () => { throw new Error('every AI key failed: OPENROUTER_API_KEY: out of credits'); } } });
  assert.match(fell.via, /engine facts/);
  assert.match(fell.note, /AI key/);
  assert.match(fell.text, /no verified profit yet/);
});

test('brain: OpenAI and Gemini join the rotation, and a refused key rests instead of blocking the answer', async () => {
  const seen = []; const t = 1e6;
  const fetchImpl = async (u, o) => {
    seen.push(u);
    if (u.includes('api.openai.com')) return reply(401, {});
    const body = JSON.parse(o.body);
    return reply(200, { choices: [{ message: { content: 'model:' + body.model } }] });
  };
  const b = new Brain({ get: env({ OPENAI_API_KEY: 'sk-openai', GEMINI_API_KEY: 'gemini-key' }), fetchImpl, now: () => t });
  assert.deepStrictEqual(b.slots.map((s) => s.name), ['OPENAI_API_KEY', 'GEMINI_API_KEY']);
  const r = await b.chat({ system: 's', user: 'u' });
  assert.match(r.via, /GEMINI_API_KEY \(gemini-2\.5-flash\)/);
  assert.ok(seen[1].includes('generativelanguage.googleapis.com'), 'Gemini is called through its OpenAI-compatible endpoint');
  assert.strictEqual(b.status()[0].why, 'key refused');
  assert.ok(!JSON.stringify(b.status()).includes('sk-openai'), 'a key is never shown');
});

test('the letter reads like a person and reports no money without a receipt', () => {
  const b = brief();
  const L = E.build(b, { now: new Date(NOW), host: 'phone' });
  assert.match(L.subject, /where we stand/);
  assert.match(L.html, /Hello — <strong>Genie<\/strong> here/);
  assert.match(L.html, /no verified receipt/);
  assert.match(L.html, /chronos genie ask/);
  assert.ok(!/<script/i.test(L.html), 'no scripts in the email');
  assert.ok(!/<a\s|href=/i.test(L.html), 'no link in the letter');
  assert.doesNotMatch(L.text, /made \$|earned \$|profit of \$/i, 'no invented dollar amount');
  assert.match(L.text, /Nothing was sent because of this email/);
});

test('the shared learning reaches Genie’s answer, with the cell that learned it and its source', async () => {
  const shared = [
    { cell: 'HEX-16-ERRORS', fact: 'the second provider returns 429 at the plan pace, not because the node is down', source: 'DRIVE-AUDIT.md' },
    { cell: 'HEX-20-DEEDS', fact: 'HeritageDeed needs a key and a county recorder source', source: 'GENIE.md' },
  ];
  const d = CH.deterministic('why is the node rate limited?', { brief: brief(), shared, now: NOW });
  assert.match(d.text, /From the shared store/);
  assert.match(d.text, /\[HEX-16-ERRORS\] the second provider returns 429/);
  assert.match(d.text, /source: DRIVE-AUDIT\.md/);
  assert.doesNotMatch(d.text, /HeritageDeed/, 'only the fact that bears on the question');
  // with no matching fact the answer says nothing extra
  assert.doesNotMatch(CH.deterministic('status', { brief: brief(), shared, now: NOW }).text, /From the shared store/);
  // the brain is given the same entries, so it can cite them
  let seen = '';
  await CH.answer('why is the node rate limited?', { brief: brief(), shared, brain: { brainReady: true, chat: async (o) => { seen = o.user; return { text: 'From the model.', via: 'TEST_KEY' }; } } });
  assert.match(seen, /shared learning/);
  assert.match(seen, /HEX-16-ERRORS/);
  // and a roster question is answered from the roster it was handed
  const ro = CH.deterministic('which agents are dormant?', { brief: brief(), roster: ['20 cells · 28 agents · agents: 28 ready'], now: NOW });
  assert.strictEqual(ro.intent, 'roster');
  assert.match(ro.text, /28 agents/);
  assert.match(ro.text, /Only Genie assigns/);
});

test('the letter is filed as one signed report row, so the existing Resend trigger emails it', async () => {
  const b = brief(); const L = E.build(b, { now: new Date(NOW) });
  const row = E.row(b, L, { now: new Date(NOW), host: 'phone' });
  assert.strictEqual(row.kind, 'daily-report');
  assert.strictEqual(row.body.subject, L.subject);
  assert.match(row.body.html, /Genie<\/strong> here/);
  const calls = [];
  const fetchImpl = async (u, o) => { calls.push({ u, o }); return { ok: true, status: 201, headers: { get: () => null }, json: async () => ({}) }; };
  const r = await E.send({ url: 'https://abcdefgh.supabase.co', key: 'k'.repeat(40), row, fetchImpl });
  assert.strictEqual(r.ok, true);
  assert.match(calls[0].u, /\/rest\/v1\/reports$/);
  assert.strictEqual(JSON.parse(calls[0].o.body).kind, 'daily-report');
  const bad = await E.send({ url: 'https://abcdefgh.supabase.co', key: null, row, fetchImpl });
  assert.strictEqual(bad.ok, false);
  assert.match(bad.why, /SUPABASE_SERVICE_KEY/);
});
