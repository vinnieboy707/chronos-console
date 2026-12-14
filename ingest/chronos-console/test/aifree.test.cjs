'use strict';
// The AI brain's free-first routing, paid escalation, live pricing and daily cap (lib/llm.cjs). The providers here are
// a local stand-in (fakeAi: OpenRouter, Groq, Gemini and Anthropic answering as their docs say) so failures, rate
// limits and prices can be produced on demand. Real counterparts: chronos verify-real 'ai-openrouter-free', 'ai-groq',
// 'ai-gemini' (a real model list and a tiny free completion each) and 'ai-paid-price' (the live price of each paid model).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const LLM = require('../lib/llm.cjs');
const { Brain, AiLedger } = LLM;
const { Spend } = require('../lib/spend.cjs');
const C = require('../lib/catalog.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ai-'));
const KEYS = { GROQ_API_KEY: 'gsk_' + 'g'.repeat(40), GEMINI_API_KEY: 'AIza' + 'm'.repeat(35), OPENROUTER_API_KEY: 'sk-or-v1-' + 'o'.repeat(64), ANTHROPIC_API_KEY: 'sk-ant-' + 'a'.repeat(40) };
const env = (o) => (k) => o[k];
// live list prices (strings, as OpenRouter sends them): what the paid tests expect back, never a constant in the code
const OR_LIST = [
  { id: 'deepseek/deepseek-chat-v3:free', context_length: 163840, pricing: { prompt: '0', completion: '0', request: '0' }, supported_parameters: ['response_format'] },
  { id: 'acme/brand-new-model:free', context_length: 262144, pricing: { prompt: '0', completion: '0' } },
  { id: 'qwen/qwen3-coder:free', context_length: 4000, pricing: { prompt: '0', completion: '0' } },
  { id: 'tricky/charges:free', context_length: 100000, pricing: { prompt: '0.000001', completion: '0' } },
  { id: 'anthropic/claude-sonnet-5.5', context_length: 200000, pricing: { prompt: '0.000003', completion: '0.000015', request: '0' } },
];
const GROQ_LIST = [{ id: 'whisper-large-v3', active: true, context_window: 448 }, { id: 'llama-3.3-70b-versatile', active: true, context_window: 131072 }, { id: 'old-model', active: false, context_window: 131072 }];
const GEMINI_LIST = [{ name: 'models/gemini-9-flash', inputTokenLimit: 1048576, supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-9-pro', inputTokenLimit: 1048576, supportedGenerationMethods: ['generateContent'] }, { name: 'models/text-embedding-9', inputTokenLimit: 2048, supportedGenerationMethods: ['embedContent'] }];

/** the providers, answering like their docs: answer(provider, model, body) → { status, body, headers } */
function fakeAi({ answer = () => ({ text: '{"ok":1}' }), orList = OR_LIST } = {}) {
  const calls = [];
  const res = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (h) => headers[h.toLowerCase()] ?? null }, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) });
  const fetchImpl = (u, o = {}) => { return new Promise(($resolveAsync) => { $resolveAsync((() => {
    const h = o.headers || {};
    if (u === 'https://openrouter.ai/api/v1/models') return res(200, { data: orList });
    if (u === 'https://api.groq.com/openai/v1/models') return h.authorization === `Bearer ${KEYS.GROQ_API_KEY}` ? res(200, { object: 'list', data: GROQ_LIST }) : res(401, {});
    if (u.startsWith('https://generativelanguage.googleapis.com/v1beta/models')) return h['x-goog-api-key'] === KEYS.GEMINI_API_KEY ? res(200, { models: GEMINI_LIST }) : res(400, {});
    const provider = u.startsWith('https://api.groq.com/openai/v1/chat/completions') ? 'groq' : u === 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions' ? 'gemini'
      : u === 'https://openrouter.ai/api/v1/chat/completions' ? 'openrouter' : u === 'https://api.anthropic.com/v1/messages' ? 'anthropic' : null;
    if (!provider) return res(404, {});
    const body = JSON.parse(o.body); calls.push({ provider, model: body.model, body, key: h.authorization || h['x-api-key'] });
    const a = answer(provider, body.model, body) || {};
    if (a.status && a.status !== 200) return res(a.status, { error: { code: a.status } }, a.headers || {});
    if (provider === 'anthropic') return res(200, { content: [{ type: 'text', text: a.text }], usage: { input_tokens: a.in ?? 100, output_tokens: a.out ?? 20 } });
    return res(200, { id: 'gen-x', choices: [{ message: { content: a.text } }], usage: { prompt_tokens: a.in ?? 100, completion_tokens: a.out ?? 20, ...(a.cost !== undefined ? { cost: a.cost } : {}) } });
  })()); }); };
  return { fetchImpl, calls };
}

test('free models are chosen live from each provider\'s list: zero price, context, preference; a new free model is used too', () => {
  const or = LLM.freeOpenRouter(OR_LIST).map((m) => m.id);
  assert.deepStrictEqual(or, ['deepseek/deepseek-chat-v3:free', 'acme/brand-new-model:free'], 'priced or short-context :free ids are not free; an unknown family still counts');
  assert.deepStrictEqual(LLM.freeOpenRouter([{ id: 'acme/only:free', context_length: 32000, pricing: { prompt: '0', completion: '0' } }]).map((m) => m.id), ['acme/only:free'], 'the live list is the source, not a fixed list');
  assert.deepStrictEqual(LLM.freeOpenRouter([{ id: 'x/no-price:free', context_length: 32000 }]), [], 'no listed price is not free');
  assert.deepStrictEqual(LLM.groqModels(GROQ_LIST).map((m) => m.id), ['llama-3.3-70b-versatile']);
  assert.deepStrictEqual(LLM.geminiModels(GEMINI_LIST).map((m) => m.id), ['gemini-9-flash']);
  assert.deepStrictEqual(LLM.livePrice(OR_LIST[4]), { prompt: 0.000003, completion: 0.000015, request: 0 });
  assert.strictEqual(LLM.livePrice({ pricing: { prompt: 'n/a', completion: '1' } }), null);
});

test('chat: free providers in turn (Groq, Gemini, OpenRouter free); a 429 rests for Retry-After and moves to the next free one, never to paid', async () => {
  let t = Date.parse('2026-12-06T10:00:00Z'); let groqLimited = true;
  const f = fakeAi({ answer: (p) => (p === 'groq' && groqLimited ? { status: 429, headers: { 'retry-after': '30' } } : { text: `{"from":"${p}"}` }) });
  const b = new Brain({ get: env({ ...KEYS, CHRONOS_AI_PAID_DAILY_USD: '50', CHRONOS_AI_MODE: 'paid' }), orModel: 'anthropic/claude-sonnet-5.5', fetchImpl: f.fetchImpl, now: () => t });
  const r1 = await b.chat({ system: 's', user: 'u' });
  assert.strictEqual(r1.provider, 'gemini'); assert.strictEqual(r1.paid, false); assert.strictEqual(r1.costUsd, 0);
  assert.deepStrictEqual(f.calls.map((c) => c.provider), ['groq', 'gemini']);
  t += 29000; f.calls.length = 0; await b.chat({ system: 's', user: 'u' });
  assert.deepStrictEqual(f.calls.map((c) => c.provider), ['gemini'], 'Groq rests for its Retry-After (30 s)');
  t += 2000; f.calls.length = 0; groqLimited = false; const r3 = await b.chat({ system: 's', user: 'u' });
  assert.strictEqual(r3.provider, 'groq', 'after Retry-After it is tried again');
  // every free one limited: chat fails with the fixes, and no paid endpoint is ever called, whatever the mode and cap
  const all = fakeAi({ answer: (p, m) => (/:free$|groq|gemini/.test(p + m) ? { status: 429 } : { text: '{"paid":1}' }) });
  const b2 = new Brain({ get: env({ ...KEYS, CHRONOS_AI_PAID_DAILY_USD: '50', CHRONOS_AI_MODE: 'paid' }), orModel: 'anthropic/claude-sonnet-5.5', fetchImpl: all.fetchImpl });
  for (const task of ['chat', 'summary']) await assert.rejects(b2.ask({ task, messages: [{ role: 'user', content: 'u' }] }), new RegExp(`task ${task} is free only.*rate limited`));
  assert.ok(all.calls.length > 0 && all.calls.every((c) => c.provider !== 'anthropic' && /:free$|llama|gemini/.test(c.model)), 'only free models were called');
  assert.ok(!JSON.stringify(b2.ledger.today()).includes('sk-or-v1') && !JSON.stringify(b2.status()).includes('gsk_'), 'keys never shown');
});

test('code: a free answer that fails its check escalates to paid only when the cap allows; the cost is the provider\'s report', async () => {
  const patch = '--- a/x.cjs\n+++ b/x.cjs\n@@ -1,1 +1,1 @@\n-a\n+b\n';
  const f = fakeAi({ answer: (p, m) => (/:free$|llama|gemini/.test(m) ? { text: 'Here is roughly what to change: make a into b.' } : { text: patch, cost: 0.0042 }) });
  const dir = tmp();
  const b = new Brain({ get: env({ OPENROUTER_API_KEY: KEYS.OPENROUTER_API_KEY, GROQ_API_KEY: KEYS.GROQ_API_KEY, CHRONOS_AI_PAID_DAILY_USD: '1' }), orModel: 'anthropic/claude-sonnet-5.5', fetchImpl: f.fetchImpl, dataDir: dir });
  const r = await b.ask({ task: 'code', messages: [{ role: 'user', content: 'fix x' }], maxTokens: 400, expect: 'patch' });
  assert.strictEqual(r.paid, true); assert.strictEqual(r.escalated, true); assert.strictEqual(r.text, patch);
  assert.strictEqual(r.costUsd, 0.0042); assert.strictEqual(r.costSource, 'reported');
  assert.deepStrictEqual(f.calls.map((c) => c.model), ['llama-3.3-70b-versatile', 'deepseek/deepseek-chat-v3:free', 'acme/brand-new-model:free', 'anthropic/claude-sonnet-5.5'], 'every free model first');
  assert.match(r.tried.join(), /invalid patch/);
  const led = JSON.parse(fs.readFileSync(path.join(dir, 'ai-usage.json'), 'utf8'));
  assert.strictEqual(led.paid.usd, 0.0042); assert.strictEqual(led.free.calls, 3); assert.strictEqual(led.escalations, 1);
  assert.strictEqual(fs.statSync(path.join(dir, 'ai-usage.json')).mode & 0o777, 0o600);
  // the same with the cap unset (default 0): refused before any paid request
  const f0 = fakeAi({ answer: (p, m) => (/:free$|llama|gemini/.test(m) ? { text: 'not a patch' } : { text: patch, cost: 0.0042 }) });
  const b0 = new Brain({ get: env({ OPENROUTER_API_KEY: KEYS.OPENROUTER_API_KEY, ANTHROPIC_API_KEY: KEYS.ANTHROPIC_API_KEY }), orModel: 'anthropic/claude-sonnet-5.5', fetchImpl: f0.fetchImpl });
  await assert.rejects(b0.ask({ task: 'contract-audit', messages: [{ role: 'user', content: 'review' }], expect: 'patch' }), /paid AI is off: CHRONOS_AI_PAID_DAILY_USD is 0/);
  assert.ok(f0.calls.every((c) => /:free$/.test(c.model)), 'no paid model was called with the cap at 0');
  assert.strictEqual(b0.ledger.today().paid.calls, 0);
  // free-only mode: never paid, whatever the cap
  const ff = fakeAi({ answer: (p, m) => (/:free$/.test(m) ? { text: '' } : { text: patch }) });
  const bf = new Brain({ get: env({ OPENROUTER_API_KEY: KEYS.OPENROUTER_API_KEY, CHRONOS_AI_PAID_DAILY_USD: '9', CHRONOS_AI_MODE: 'free-only' }), orModel: 'anthropic/claude-sonnet-5.5', fetchImpl: ff.fetchImpl });
  await assert.rejects(bf.ask({ task: 'code', messages: [{ role: 'user', content: 'x' }] }), /paid escalation is off.*empty answer/);
  assert.ok(ff.calls.every((c) => /:free$/.test(c.model)));
  // an unknown mode is read as free-only (fail closed)
  assert.strictEqual(new Brain({ get: env({ CHRONOS_AI_MODE: 'yolo' }) }).mode, 'free-only');
});

test('paid: no live price, no call; the worst case at the live price (prompt and maxTokens) must fit both caps; Anthropic cost is tokens × live price', async () => {
  const fail = (p, m) => (/:free$|llama|gemini/.test(m) ? { status: 503 } : { text: '{"verdict":"ok"}', in: 1000, out: 200 });
  // the paid models are missing from the live list: refused, never called (OpenRouter and Anthropic)
  const nolist = fakeAi({ answer: fail, orList: OR_LIST.filter((m) => !m.id.startsWith('anthropic/')) });
  const b = new Brain({ get: env({ OPENROUTER_API_KEY: KEYS.OPENROUTER_API_KEY, ANTHROPIC_API_KEY: KEYS.ANTHROPIC_API_KEY, CHRONOS_AI_PAID_DAILY_USD: '100' }), orModel: 'anthropic/claude-sonnet-5.5', fetchImpl: nolist.fetchImpl });
  await assert.rejects(b.ask({ task: 'code', messages: [{ role: 'user', content: 'x' }], json: true }), /OPENROUTER_API_KEY anthropic\/claude-sonnet-5\.5: no live price.*ANTHROPIC_API_KEY claude-sonnet-5-5: no live price/);
  assert.ok(nolist.calls.every((c) => /:free$/.test(c.model)), 'no paid call without a live price');
  assert.match(b.ledger.today().errors.map((e) => e.fix).join(), /could not be read live from OpenRouter/);
  // a cap smaller than the worst case: 2000 maxTokens × $0.000015 = $0.03 > $0.02
  const small = fakeAi({ answer: fail });
  const bs = new Brain({ get: env({ ANTHROPIC_API_KEY: KEYS.ANTHROPIC_API_KEY, OPENROUTER_API_KEY: KEYS.OPENROUTER_API_KEY, CHRONOS_AI_PAID_DAILY_USD: '0.02' }), orModel: 'anthropic/claude-sonnet-5.5', fetchImpl: small.fetchImpl });
  await assert.rejects(bs.ask({ task: 'code', messages: [{ role: 'user', content: 'x' }], maxTokens: 2000 }), /worst case > \$0\.02 cap/);
  assert.ok(small.calls.every((c) => /:free$/.test(c.model)));
  // Anthropic answers: cost = 1000 × 0.000003 + 200 × 0.000015 = $0.006 (the prices from the live list)
  const ok = fakeAi({ answer: fail });
  const spend = new Spend({ dataDir: tmp(), cap: 5 });
  const ba = new Brain({ get: env({ ANTHROPIC_API_KEY: KEYS.ANTHROPIC_API_KEY, GROQ_API_KEY: KEYS.GROQ_API_KEY, CHRONOS_AI_PAID_DAILY_USD: '1', CHRONOS_AI_MODE: 'paid' }), fetchImpl: ok.fetchImpl, spend });
  const r = await ba.ask({ task: 'contract-audit', system: 'audit', messages: [{ role: 'user', content: 'x' }], json: true });
  assert.strictEqual(ok.calls[0].provider, 'anthropic', 'paid mode: the paid model first for hard work');
  assert.strictEqual(ok.calls[0].body.system, 'audit');
  assert.strictEqual(r.costSource, 'tokens × live price'); assert.ok(Math.abs(r.costUsd - 0.006) < 1e-12);
  assert.ok(Math.abs(spend.today().byKind.ai - 0.006) < 1e-12, 'also counted in the daily spending cap');
  // the daily spending cap refuses a paid call even when the AI cap would allow it
  const tight = new Spend({ dataDir: tmp(), cap: 0.001 });
  const bt = new Brain({ get: env({ ANTHROPIC_API_KEY: KEYS.ANTHROPIC_API_KEY, CHRONOS_AI_PAID_DAILY_USD: '1' }), fetchImpl: fakeAi({ answer: fail }).fetchImpl, spend: tight });
  await assert.rejects(bt.ask({ task: 'code', messages: [{ role: 'user', content: 'x' }] }), /CHRONOS_DAILY_SPEND_CAP_USD/);
});

test('your own check marks an answer insufficient: the next free model, then paid; JSON is checked; refusals do not pass', async () => {
  const f = fakeAi({ answer: (p, m) => (m === 'llama-3.3-70b-versatile' ? { text: "I'm sorry, I can't help with that." } : /:free$/.test(m) ? { text: '{"score":1}' } : { text: '{"score":9}', cost: 0.001 }) });
  const b = new Brain({ get: env({ GROQ_API_KEY: KEYS.GROQ_API_KEY, OPENROUTER_API_KEY: KEYS.OPENROUTER_API_KEY, CHRONOS_AI_PAID_DAILY_USD: '1' }), orModel: 'anthropic/claude-sonnet-5.5', fetchImpl: f.fetchImpl });
  const r = await b.ask({ task: 'code', messages: [{ role: 'user', content: 'x' }], json: true, check: (t) => (JSON.parse(t).score > 5 ? true : 'score too low') });
  assert.strictEqual(r.text, '{"score":9}'); assert.strictEqual(r.paid, true);
  assert.match(r.tried.join(' | '), /refused.*insufficient: score too low/);
  const c = await b.ask({ task: 'chat', messages: [{ role: 'user', content: 'x' }], json: true });
  assert.strictEqual(c.model, 'deepseek/deepseek-chat-v3:free', 'a refusal moves to the next free model');
  assert.deepStrictEqual(f.calls.find((x) => x.model === 'deepseek/deepseek-chat-v3:free').body.response_format, { type: 'json_object' }, 'JSON mode only where the live list says the model supports it');
  assert.strictEqual(LLM.verdict('no json here', { json: true }), 'invalid JSON');
  assert.strictEqual(LLM.verdict('  '), 'empty answer');
  assert.strictEqual(LLM.verdict('ok', { check: () => false }), 'insufficient (your check)');
  await assert.rejects(b.ask({ task: 'poetry', messages: [{ role: 'user', content: 'x' }] }), /unknown AI task/);
});

test('chronos ai: providers set and answering, today\'s free calls, paid spend vs cap, last errors with fixes; never a key', async () => {
  const f = fakeAi({ answer: (p) => (p === 'groq' ? { status: 401 } : { text: '{"a":1}' }) });
  const dir = tmp(); let t = Date.parse('2026-12-06T10:00:00Z');
  const b = new Brain({ get: env({ ...KEYS, GROQ_API_KEY: 'gsk_' + 'z'.repeat(40) }), orModel: 'anthropic/claude-sonnet-5.5', fetchImpl: f.fetchImpl, dataDir: dir, now: () => t });
  await b.chat({ system: 's', user: 'u' });
  const rep = await b.report(); const lines = LLM.reportLines(rep).join('\n');
  assert.match(lines, /AI mode free-first/); assert.match(lines, /✗ GROQ_API_KEY \(groq\)/); assert.match(lines, /fix: GROQ_API_KEY was refused: create a new key at console\.groq\.com\/keys/);
  assert.match(lines, /✓ GEMINI_API_KEY \(gemini\) free/); assert.match(lines, /✓ ANTHROPIC_API_KEY \(anthropic\) paid · live price read/);
  assert.match(lines, /1 free call\(s\) \(gemini 1\) · paid \$0\.0000 of \$0 cap/);
  assert.ok(!/gsk_|sk-or-v1|sk-ant-|AIza/.test(lines + JSON.stringify(rep)), 'no key in the report');
  // the ledger survives a restart the same UTC day and starts empty the next
  assert.strictEqual(new AiLedger({ dataDir: dir, now: () => t }).today().free.calls, 1);
  assert.strictEqual(new AiLedger({ dataDir: dir, now: () => t + 86400000 }).today().free.calls, 0);
  const none = await new Brain({ get: env({}) }).report(); assert.match(LLM.reportLines(none).join('\n'), /no AI key set: chronos set GROQ_API_KEY/);
});

test('settings: CHRONOS_AI_PAID_DAILY_USD and CHRONOS_AI_MODE formats; GROQ_API_KEY and GEMINI_API_KEY shapes', async () => {
  const s = (k) => C.SECRETS.find((x) => x.key === k);
  for (const v of ['0', '1', '2.50', '1000']) assert.ok((await s('CHRONOS_AI_PAID_DAILY_USD').test(v)).ok, v);
  for (const v of ['-1', 'abc', '1.234', '99999']) assert.ok(!(await s('CHRONOS_AI_PAID_DAILY_USD').test(v)).ok, v);
  for (const v of ['free-only', 'free-first', 'paid']) assert.ok((await s('CHRONOS_AI_MODE').test(v)).ok, v);
  for (const v of ['free', 'PAID', '']) assert.ok(!(await s('CHRONOS_AI_MODE').test(v)).ok, v);
  assert.match((await s('GROQ_API_KEY').test('sk-wrong')).msg, /gsk_/);
  assert.match((await s('GEMINI_API_KEY').test('short')).msg, /Gemini/);
  assert.strictEqual(s('GROQ_API_KEY').secret, true); assert.strictEqual(s('GEMINI_API_KEY').secret, true);
});
