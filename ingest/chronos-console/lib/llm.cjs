'use strict';
// The VP's AI brain: free open models first, a paid model only for hard work and only inside the cap you set.
//
// Free (tried first, in this order; every key you set is used, each the fallback of the others):
//   GROQ_API_KEY                      Groq's free tier (OpenAI-compatible api.groq.com/openai/v1)
//   GEMINI_API_KEY                    Google Gemini's free tier (OpenAI-compatible generativelanguage.googleapis.com)
//   OPENROUTER_API_KEY, _2 … _5       OpenRouter's free models (ids ending in :free)
// The models are chosen live from each provider's own model list (OpenRouter: ':free' ids whose listed pricing is 0,
// by context length; Groq: active chat models; Gemini: flash models that generate content). PREFER is only a
// preference order among what the lists offer (DeepSeek, Qwen, GLM, Llama, Gemini …), never the only source.
// Paid (only for task 'code' and 'contract-audit', only when the free answers failed, and only inside the cap):
//   OPENROUTER_API_KEY…               the paid model (CHRONOS_AGENT_MODEL, or the newest Claude Sonnet: lib/agentmodel.cjs)
//   ANTHROPIC_API_KEY                 Claude directly (CHRONOS_ANTHROPIC_MODEL, default claude-sonnet-5-5)
//
// Task classes: 'chat' and 'summary' are free only, always. 'code' and 'contract-audit' go free first and escalate to
// paid only if no free answer passed the checks (empty, refused, invalid JSON, invalid patch, or your own check said
// it is insufficient) and the cap allows it. CHRONOS_AI_MODE: free-only (never paid) · free-first (default) · paid
// (code and contract-audit try the paid model first, still inside the cap). An unknown mode is read as free-only.
//
// Spending: CHRONOS_AI_PAID_DAILY_USD is the most paid AI may cost a UTC day (default 0: never pay). Before a paid call
// its worst case (prompt bytes × the live prompt price + maxTokens × the live completion price + the request price,
// all read from OpenRouter's live model list) must fit both that cap and CHRONOS_DAILY_SPEND_CAP_USD. No live price →
// the paid call is refused (fail closed). After it, what is recorded is OpenRouter's own report (usage.cost, else
// its generation endpoint), else the tokens used × the live price, else the worst case. Kept per day in
// data/ai-usage.json (mode 600) with today's free calls and the last errors, each with its fix: chronos ai.
//
// Rate limits: a 429 rests that key and model for Retry-After (else 60 s) and the call moves to the next free one; it
// never moves to paid unless the task class allows it and the cap permits. 402 rests a key 6 h, 401/403 24 h, a 5xx
// or timeout 2 min. Keys are secrets: never logged; each is named by its setting (OPENROUTER_API_KEY_2).
// Read-only by design: the brain only returns text; what it proposes is checked and applied elsewhere.
const fs = require('fs');
const path = require('path');
const { redact } = require('./safety.cjs');

const OR_KEYS = ['OPENROUTER_API_KEY', 'OPENROUTER_API_KEY_2', 'OPENROUTER_API_KEY_3', 'OPENROUTER_API_KEY_4', 'OPENROUTER_API_KEY_5'];
const ANTHROPIC_MODEL = 'claude-sonnet-5-5';
const TASKS = { chat: { paid: false }, summary: { paid: false }, code: { paid: true }, 'contract-audit': { paid: true } };
const MODES = ['free-only', 'free-first', 'paid'];
const BASE = { openrouter: 'https://openrouter.ai/api/v1', groq: 'https://api.groq.com/openai/v1', gemini: 'https://generativelanguage.googleapis.com/v1beta', anthropic: 'https://api.anthropic.com/v1' };
const PREFER = [/deepseek/i, /qwen/i, /glm|z-ai/i, /llama/i, /gemini|gemma/i, /kimi|moonshot/i, /gpt-oss/i, /mistral/i];
const MIN_CONTEXT = 8000, MODELS_PER_PROVIDER = 3, LIST_TTL_MS = 6 * 3600000;
const CONSOLE = { openrouter: 'openrouter.ai/keys', groq: 'console.groq.com/keys', gemini: 'aistudio.google.com/apikey', anthropic: 'console.anthropic.com/settings/keys' };
const utcDay = (t) => new Date(t).toISOString().slice(0, 10);

/** a number from a provider's price string ("0.000003"), else null; never a default */
const rate = (v) => { if (v === undefined || v === null || v === '') return null; const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : null; };
/** the live per-token prices in an OpenRouter model entry → { prompt, completion, request } or null */
function livePrice(m) {
  const p = m && m.pricing; if (!p) return null;
  const prompt = rate(p.prompt), completion = rate(p.completion), request = p.request === undefined ? 0 : rate(p.request);
  return prompt === null || completion === null || request === null ? null : { prompt, completion, request };
}
const rankOf = (id) => { const i = PREFER.findIndex((re) => re.test(id)); return i < 0 ? PREFER.length : i; };
const rank = (xs) => xs.sort((a, b) => rankOf(a.id) - rankOf(b.id) || (b.ctx || 0) - (a.ctx || 0));

/** OpenRouter's free models in its live list: ':free' ids whose every listed price is 0, text out, by preference and context */
function freeOpenRouter(list) {
  const out = [];
  for (const m of list || []) {
    if (!m || typeof m.id !== 'string' || !/:free$/.test(m.id)) continue;
    const pr = livePrice(m); if (!pr || pr.prompt !== 0 || pr.completion !== 0 || pr.request !== 0) continue;
    const outs = m.architecture && m.architecture.output_modalities; if (Array.isArray(outs) && !outs.includes('text')) continue;
    const ctx = Number(m.context_length) || 0; if (ctx < MIN_CONTEXT) continue;
    out.push({ id: m.id, ctx, json: Array.isArray(m.supported_parameters) && m.supported_parameters.includes('response_format') });
  }
  return rank(out).slice(0, MODELS_PER_PROVIDER);
}
/** Groq's chat models in its live list (speech, guard and tts models left out) */
function groqModels(list) {
  return rank((list || []).filter((m) => m && typeof m.id === 'string' && m.active !== false && !/whisper|guard|tts|orpheus|playai|distil|prompt|compound/i.test(m.id) && (Number(m.context_window) || 0) >= MIN_CONTEXT)
    .map((m) => ({ id: m.id, ctx: Number(m.context_window) }))).slice(0, MODELS_PER_PROVIDER);
}
/** Gemini's flash models (the free tier) that generate text, from its live list */
function geminiModels(list) {
  return rank((list || []).filter((m) => m && typeof m.name === 'string' && /gemini/i.test(m.name) && /flash/i.test(m.name) && !/embedding|tts|image|live|audio|native|thinking-exp/i.test(m.name)
    && Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent') && (Number(m.inputTokenLimit) || 0) >= MIN_CONTEXT)
    .map((m) => ({ id: m.name.replace(/^models\//, ''), ctx: Number(m.inputTokenLimit) }))).slice(0, MODELS_PER_PROVIDER);
}

/** the JSON object inside a model's answer, or null */
function jsonOf(text) { const m = String(text || '').match(/\{[\s\S]*\}/); if (!m) return null; try { return JSON.parse(m[0]); } catch (_) { return null; } }
/** a unified diff: file headers and at least one hunk */
const isPatch = (t) => /^--- \S/m.test(t) && /^\+\+\+ \S/m.test(t) && /^@@ -\d+(,\d+)? \+\d+(,\d+)? @@/m.test(t);
const REFUSAL = /^\s*(I'?m sorry|I am sorry|I cannot|I can'?t|I am unable|I'?m unable|I won'?t|As an AI\b)/i;
/** why an answer is not good enough, or null when it passes */
function verdict(text, { json = false, expect = null, check = null } = {}) {
  const t = String(text || '');
  if (!t.trim()) return 'empty answer';
  if (REFUSAL.test(t) && t.length < 600) return 'refused';
  if (json && !jsonOf(t)) return 'invalid JSON';
  if (expect === 'patch' && !isPatch(t)) return 'invalid patch';
  if (check) { let r; try { r = check(t); } catch (e) { r = 'check failed: ' + e.message; } if (r === false) return 'insufficient (your check)'; if (typeof r === 'string' && r) return 'insufficient: ' + r.slice(0, 80); }
  return null;
}

/** what a failure means for you, in one line */
function fixFor(provider, keyName, why, status) {
  const where = CONSOLE[provider] || 'the provider';
  if (status === 401 || status === 403) return `${keyName} was refused: create a new key at ${where}, then chronos set ${keyName}`;
  if (status === 402) return `${keyName} is out of credits: add credits at ${where}, or rely on the free providers`;
  if (status === 429) return `${keyName} is rate limited (it rests, then is tried again): add another free key (GROQ_API_KEY, GEMINI_API_KEY or OPENROUTER_API_KEY_2) to spread the load`;
  if (/model list/.test(why)) return `the ${provider} model list did not answer: check this device's connection; chronos ai shows when it answers again`;
  if (/no free model/.test(why)) return `${provider} lists no free model right now: set another free provider (GROQ_API_KEY or GEMINI_API_KEY)`;
  if (/no live price/.test(why)) return 'the paid model\'s price could not be read live from OpenRouter, so no paid call is made: check the model (CHRONOS_AGENT_MODEL / CHRONOS_ANTHROPIC_MODEL) is listed at openrouter.ai/models';
  return `${provider} failed (${why}): it rests 2 min and is tried again; chronos ai shows its state`;
}

/** today's AI use, per UTC day, in data/ai-usage.json (mode 600); in memory only without a data folder */
class AiLedger {
  constructor({ dataDir = null, now = () => Date.now() } = {}) {
    this.file = dataDir ? path.join(dataDir, 'ai-usage.json') : null; this.now = now;
    try { this.st = this.file ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : null; } catch (_) { this.st = null; }
    this._roll();
  }
  _roll() { const d = utcDay(this.now()); if (!this.st || this.st.day !== d) this.st = { day: d, free: { calls: 0, byProvider: {} }, paid: { calls: 0, usd: 0, byProvider: {} }, refusedPaid: 0, escalations: 0, errors: [] }; }
  _save() { if (!this.file) return; try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.st), { mode: 0o600 }); fs.renameSync(this.file + '.tmp', this.file); } catch (_) { /* kept in memory */ } }
  freeCall(p) { this._roll(); this.st.free.calls++; this.st.free.byProvider[p] = (this.st.free.byProvider[p] || 0) + 1; this._save(); }
  paidCall(p, usd) { this._roll(); const v = Number.isFinite(usd) && usd > 0 ? usd : 0; this.st.paid.calls++; this.st.paid.usd += v; this.st.paid.byProvider[p] = (this.st.paid.byProvider[p] || 0) + v; this._save(); }
  paidToday() { this._roll(); return this.st.paid.usd; }
  refused() { this._roll(); this.st.refusedPaid++; this._save(); }
  escalated() { this._roll(); this.st.escalations++; this._save(); }
  error(provider, why, fix) { this._roll(); this.st.errors = [...this.st.errors, { at: new Date(this.now()).toISOString(), provider, why: redact(String(why)).slice(0, 160), fix }].slice(-10); this._save(); }
  today() { this._roll(); return JSON.parse(JSON.stringify(this.st)); }
}

class Brain {
  /** get: .env reader · orModel: the paid OpenRouter model (lib/agentmodel.cjs) · dataDir: where data/ai-usage.json lives */
  /** spend: the daily spending cap (lib/spend.cjs) · fetchImpl, now: tests · callUsd: no longer used (paid calls reserve at their live price) */
  constructor({ get, orModel = null, fetchImpl = globalThis.fetch, now = () => Date.now(), timeoutMs = 45000, spend = null, dataDir = null, ledger = null }) {
    this.fetch = fetchImpl; this.now = now; this.timeoutMs = timeoutMs; this.spend = spend; this.orModel = orModel;
    this.ledger = ledger || new AiLedger({ dataDir, now });
    const m = String(get('CHRONOS_AI_MODE') || 'free-first').trim();
    this.mode = MODES.includes(m) ? m : 'free-only'; this.modeWhy = MODES.includes(m) ? null : `CHRONOS_AI_MODE "${m.slice(0, 20)}" is not free-only, free-first or paid: read as free-only`;
    const cap = Number(get('CHRONOS_AI_PAID_DAILY_USD'));
    this.paidCap = Number.isFinite(cap) && cap > 0 ? cap : 0;
    this.anthropicModel = String(get('CHRONOS_ANTHROPIC_MODEL') || ANTHROPIC_MODEL);
    // removed in 2.10.1: a fixed amount per AI call; paid calls now reserve their worst case at the live price
    this.retired = get('CHRONOS_AI_CALL_USD') !== undefined && get('CHRONOS_AI_CALL_USD') !== '' ? 'CHRONOS_AI_CALL_USD is no longer used (paid AI is reserved at the live price): remove it from your .env' : null;
    const seen = new Set();
    this.slots = [
      { name: 'GROQ_API_KEY', kind: 'groq', key: get('GROQ_API_KEY') },
      { name: 'GEMINI_API_KEY', kind: 'gemini', key: get('GEMINI_API_KEY') },
      ...OR_KEYS.map((k) => ({ name: k, kind: 'openrouter', key: get(k) })),
      { name: 'ANTHROPIC_API_KEY', kind: 'anthropic', key: get('ANTHROPIC_API_KEY') },
    ].filter((s) => s.key && !seen.has(s.key) && seen.add(s.key)).map((s) => ({ ...s, restUntil: 0, calls: 0, fails: 0, why: null, costUsd: 0 }));
    this.lanes = new Map(); // key:model → { restUntil, why }
    this.lists = {}; // provider (+ key for keyed lists) → { at, data }
  }
  get ready() { return this.slots.length > 0; }

  /** a provider's live model list (cached 6 h); throws when it does not answer */
  async _list(kind, slot) {
    const id = kind === 'openrouter' ? 'openrouter' : `${kind}:${slot.name}`;
    const c = this.lists[id]; if (c && this.now() - c.at < LIST_TTL_MS) return c.data;
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), Math.min(this.timeoutMs, 15000));
    try {
      let r;
      if (kind === 'openrouter') r = await this.fetch(`${BASE.openrouter}/models`, { signal: ac.signal });
      else if (kind === 'groq') r = await this.fetch(`${BASE.groq}/models`, { signal: ac.signal, headers: { authorization: `Bearer ${slot.key}` } });
      else if (kind === 'gemini') r = await this.fetch(`${BASE.gemini}/models?pageSize=1000`, { signal: ac.signal, headers: { 'x-goog-api-key': slot.key } });
      if (!r || !r.ok) { const e = new Error(`${kind} model list HTTP ${r ? r.status : 'no answer'}`); e.status = r ? r.status : 0; throw e; }
      const j = await r.json(); const data = kind === 'gemini' ? (j && j.models) || [] : (j && j.data) || [];
      if (!Array.isArray(data)) throw new Error(`${kind} model list unreadable`);
      this.lists[id] = { at: this.now(), data }; return data;
    } catch (e) { if (!/model list/.test(e.message)) e.message = `${kind} model list: ${e.message}`; throw e; } finally { clearTimeout(timer); }
  }

  /** the free lanes in order: Groq, Gemini, then every OpenRouter key × its free models */
  async freeLanes(notes = []) {
    const out = [];
    for (const s of this.slots.filter((x) => x.kind !== 'anthropic')) {
      try {
        const list = await this._list(s.kind, s);
        const ms = s.kind === 'groq' ? groqModels(list) : s.kind === 'gemini' ? geminiModels(list) : freeOpenRouter(list);
        if (!ms.length) { notes.push(`${s.name}: no free model listed`); this.ledger.error(s.kind, 'no free model listed', fixFor(s.kind, s.name, 'no free model', 0)); continue; }
        for (const m of ms) out.push({ slot: s, kind: s.kind, model: m.id, jsonMode: !!m.json, paid: false });
      } catch (e) { notes.push(`${s.name}: ${redact(e.message).slice(0, 60)}`); this.ledger.error(s.kind, e.message, fixFor(s.kind, s.name, 'model list', e.status)); if (e.status === 401 || e.status === 403) this._rest(s, null, e); }
    }
    return out.sort((a, b) => ['groq', 'gemini', 'openrouter'].indexOf(a.kind) - ['groq', 'gemini', 'openrouter'].indexOf(b.kind));
  }

  /** the paid lanes, each with the price read live from OpenRouter's model list (null when it cannot be read) */
  async paidLanes(notes = []) {
    const out = []; let list = null;
    try { list = await this._list('openrouter'); } catch (e) { notes.push(redact(e.message).slice(0, 60)); }
    const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const s of this.slots) {
      if (s.kind === 'openrouter' && this.orModel) {
        const m = list && list.find((x) => x && x.id === this.orModel);
        out.push({ slot: s, kind: 'openrouter', model: this.orModel, paid: true, price: m ? livePrice(m) : null, jsonMode: !!(m && Array.isArray(m.supported_parameters) && m.supported_parameters.includes('response_format')) });
      }
      if (s.kind === 'anthropic') {
        const m = list && list.find((x) => x && typeof x.id === 'string' && x.id.startsWith('anthropic/') && norm(x.id.slice(10)) === norm(this.anthropicModel));
        out.push({ slot: s, kind: 'anthropic', model: this.anthropicModel, paid: true, price: m ? livePrice(m) : null });
      }
    }
    return out;
  }

  _laneKey(l) { return `${l.slot.name}|${l.model}`; }
  _resting(l) {
    const t = this.now(); if (l.slot.restUntil > t) return l.slot.why;
    const x = this.lanes.get(this._laneKey(l)); return x && x.restUntil > t ? x.why : null;
  }
  /** a failed call rests the model (429, 5xx) or the whole key (401/402/403) */
  _rest(s, lane, e) {
    const st = e.status || 0;
    const ms = st === 402 ? 6 * 3600000 : st === 401 || st === 403 ? 24 * 3600000 : st === 429 ? (e.retryAfterS ? e.retryAfterS * 1000 : 60000) : 120000;
    const why = st === 402 ? 'out of credits' : st === 401 || st === 403 ? 'key refused' : st === 429 ? 'rate limited' : redact(String(e.message)).slice(0, 40);
    if (st === 401 || st === 402 || st === 403 || !lane) { s.restUntil = this.now() + ms; s.why = why; } else this.lanes.set(this._laneKey(lane), { restUntil: this.now() + ms, why });
    return why;
  }

  /** may this paid call go? → { ok, worstUsd, why } (worst case at the live price, against both caps) */
  _reservePaid(l, messages, maxTokens) {
    if (this.mode === 'free-only') return { ok: false, why: 'CHRONOS_AI_MODE is free-only' };
    if (!l.price) return { ok: false, why: `no live price for ${l.model}: paid call refused (fail closed)` };
    const bytes = Buffer.byteLength(messages.map((m) => m.content).join('\n'), 'utf8');
    const worstUsd = bytes * l.price.prompt + maxTokens * l.price.completion + l.price.request;
    if (!(this.paidCap > 0)) return { ok: false, why: 'paid AI is off: CHRONOS_AI_PAID_DAILY_USD is 0' };
    const spent = this.ledger.paidToday();
    if (spent + worstUsd > this.paidCap + 1e-12) return { ok: false, why: `CHRONOS_AI_PAID_DAILY_USD: $${spent.toFixed(4)} spent today + $${worstUsd.toFixed(4)} worst case > $${this.paidCap} cap` };
    if (this.spend) { const a = this.spend.allow('ai', worstUsd); if (!a.ok) return { ok: false, why: a.why }; }
    return { ok: true, worstUsd };
  }

  /**
   * one answer → { text, via, provider, model, paid, task, costUsd, costSource, escalated, tried }
   * task: chat | summary | code | contract-audit (default chat) · messages: [{ role, content }] · system: optional
   * json: the answer must hold a JSON object · expect: 'patch' (a unified diff) · check(text) → true/undefined (good),
   * false or a reason (insufficient: the next free model, then paid when the task and the cap allow it)
   */
  async ask({ task = 'chat', messages = [], system = null, maxTokens = 800, json = false, expect = null, check = null } = {}) {
    if (!TASKS[task]) throw new Error(`unknown AI task "${task}": use chat, summary, code or contract-audit`);
    if (!this.slots.length) throw new Error('no AI key set: chronos set GROQ_API_KEY or GEMINI_API_KEY (free), or OPENROUTER_API_KEY (free models)');
    const msgs = [...(system ? [{ role: 'system', content: String(system) }] : []), ...messages.map((m) => ({ role: ['system', 'assistant'].includes(m.role) ? m.role : 'user', content: String(m.content ?? '') }))];
    if (!msgs.some((m) => m.role === 'user')) throw new Error('ask needs at least one user message');
    const paidOk = TASKS[task].paid && this.mode !== 'free-only';
    const notes = [], tried = [];
    const phases = paidOk && this.mode === 'paid' ? ['paid', 'free'] : paidOk ? ['free', 'paid'] : ['free'];
    for (const phase of phases) {
      const lanes = phase === 'free' ? await this.freeLanes(notes) : await this.paidLanes(notes);
      if (phase === 'paid' && phases[0] === 'free') this.ledger.escalated();
      for (const l of lanes) {
        const s = l.slot; const resting = this._resting(l);
        if (resting) { tried.push(`${s.name} ${l.model}: resting (${resting})`); continue; }
        let res = null;
        if (l.paid) { res = this._reservePaid(l, msgs, maxTokens); if (!res.ok) { tried.push(`${s.name} ${l.model}: ${res.why}`); this.ledger.refused(); if (/no live price/.test(res.why)) this.ledger.error(l.kind, res.why, fixFor(l.kind, s.name, 'no live price', null)); continue; } }
        let r;
        try { r = await this._call(l, { messages: msgs, maxTokens, json }); } catch (e) {
          s.fails++; const why = this._rest(s, l, e); tried.push(`${s.name} ${l.model}: ${why}`); this.ledger.error(l.kind, `${s.name} ${l.model}: ${why}`, fixFor(l.kind, s.name, why, e.status));
          if (l.paid && !e.status) await this._record(l, null, res.worstUsd); // no answer at all (timeout): it may still have been billed, so the worst case counts
          continue;
        }
        s.calls++; s.fails = 0; s.why = null;
        let costUsd = 0, costSource = 'free';
        if (l.paid) ({ costUsd, costSource } = await this._record(l, r, res.worstUsd));
        else { this.ledger.freeCall(l.kind); if (Number.isFinite(r.reportedUsd) && r.reportedUsd > 0) { this.ledger.paidCall(l.kind, r.reportedUsd); if (this.spend) this.spend.record('ai', r.reportedUsd); this.ledger.error(l.kind, `${l.model} charged $${r.reportedUsd} for a free model`, 'a free model was billed: it counts against your caps; tell the VP'); costUsd = r.reportedUsd; costSource = 'reported'; } }
        const bad = verdict(r.text, { json, expect, check });
        if (bad) { tried.push(`${s.name} ${l.model}: ${bad}`); continue; }
        return { text: r.text, via: `${s.name} (${l.model})`, provider: l.kind, model: l.model, paid: l.paid, task, costUsd, costSource, escalated: l.paid && phases[0] === 'free', tried, usage: r.usage && Number.isFinite(r.usage.in) && Number.isFinite(r.usage.out) ? { in: r.usage.in, out: r.usage.out } : null };
      }
    }
    const fix = paidOk ? '' : (TASKS[task].paid ? ' (paid escalation is off: CHRONOS_AI_MODE free-only)' : ` (task ${task} is free only)`);
    throw new Error(`no AI answer for task ${task}${fix}: ${[...notes, ...tried].join('; ') || 'no provider answered'} · chronos ai shows each provider and its fix`);
  }

  /** the old interface: one system + user prompt → the same answer as ask (task default chat, json default true) */
  chat({ system, user, maxTokens = 800, json = true, task = 'chat', expect = null, check = null }) { return new Promise(($resolveAsync) => { $resolveAsync((() => {
    return this.ask({ task, system, messages: [{ role: 'user', content: user }], maxTokens, json, expect, check });
  })()); }); }

  /** what a paid call cost: OpenRouter's report, else its generation endpoint, else tokens × live price, else the worst case */
  async _record(l, r, worstUsd) {
    let costUsd = null, costSource = null;
    if (r && l.kind === 'openrouter') { costUsd = await this._orCost(l.slot, r.raw); if (costUsd !== null) costSource = 'reported'; }
    if (costUsd === null && r && r.usage && Number.isFinite(r.usage.in) && Number.isFinite(r.usage.out)) { costUsd = r.usage.in * l.price.prompt + r.usage.out * l.price.completion + l.price.request; costSource = 'tokens × live price'; }
    if (costUsd === null) { costUsd = worstUsd; costSource = 'worst case at the live price (no usage reported)'; }
    this.ledger.paidCall(l.kind, costUsd); if (this.spend) this.spend.record('ai', costUsd); l.slot.costUsd += costUsd;
    return { costUsd, costSource };
  }

  async _call(l, { messages, maxTokens, json }) {
    const s = l.slot; const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), this.timeoutMs);
    try {
      let r;
      if (l.kind === 'anthropic') {
        const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
        r = await this.fetch(`${BASE.anthropic}/messages`, { method: 'POST', signal: ac.signal,
          headers: { 'x-api-key': s.key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
          body: JSON.stringify({ model: l.model, max_tokens: maxTokens, temperature: 0, ...(system ? { system } : {}), messages: messages.filter((m) => m.role !== 'system') }) });
      } else {
        const base = l.kind === 'gemini' ? `${BASE.gemini}/openai` : BASE[l.kind];
        r = await this.fetch(`${base}/chat/completions`, { method: 'POST', signal: ac.signal,
          headers: { authorization: `Bearer ${s.key}`, 'content-type': 'application/json' },
          body: JSON.stringify({ model: l.model, temperature: 0, max_tokens: maxTokens, ...(json && l.jsonMode ? { response_format: { type: 'json_object' } } : {}), ...(l.kind === 'openrouter' ? { usage: { include: true } } : {}), messages }) });
      }
      if (!r.ok) {
        const e = new Error(`${l.kind} HTTP ${r.status}`); e.status = r.status;
        const h = r.headers && r.headers.get ? r.headers.get('retry-after') : null;
        const ra = Number(h); if (ra > 0) e.retryAfterS = ra; else if (h && Number.isFinite(Date.parse(h))) e.retryAfterS = Math.max(1, Math.ceil((Date.parse(h) - this.now()) / 1000));
        throw e;
      }
      const j = await r.json();
      const text = l.kind === 'anthropic' ? ((j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('')) : String(j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content || '');
      const u = j && j.usage;
      const usage = u ? (l.kind === 'anthropic' ? { in: Number(u.input_tokens), out: Number(u.output_tokens) } : { in: Number(u.prompt_tokens), out: Number(u.completion_tokens) }) : null;
      const reportedUsd = u && u.cost !== undefined && u.cost !== null && Number.isFinite(Number(u.cost)) ? Number(u.cost) : null;
      return { text, usage, reportedUsd, raw: j };
    } finally { clearTimeout(timer); }
  }

  /** what OpenRouter charged for this answer (USD): usage.cost, else GET /api/v1/generation?id= ; null when unknown */
  async _orCost(s, j) {
    const c = j && j.usage ? Number(j.usage.cost) : NaN;
    if (j && j.usage && j.usage.cost !== undefined && j.usage.cost !== null && Number.isFinite(c)) return c;
    if (!j || typeof j.id !== 'string' || !/^[\w-]{1,128}$/.test(j.id)) return null;
    try {
      const r = await this.fetch(`${BASE.openrouter}/generation?id=${encodeURIComponent(j.id)}`, { headers: { authorization: `Bearer ${s.key}` }, signal: AbortSignal.timeout(this.timeoutMs) });
      if (!r || !r.ok) return null;
      const g = await r.json(); const t = g && g.data ? Number(g.data.total_cost) : NaN;
      return g && g.data && g.data.total_cost !== undefined && g.data.total_cost !== null && Number.isFinite(t) ? t : null;
    } catch (_) { return null; }
  }

  /** what chronos nodes / the System tab show: key names and state, never the keys */
  status() { const t = this.now(); return this.slots.map((s) => ({ key: s.name, provider: s.kind, tier: s.kind === 'anthropic' ? 'paid' : s.kind === 'openrouter' ? 'free + paid' : 'free', calls: s.calls, costUsd: +(s.costUsd || 0).toFixed(6), resting: s.restUntil > t ? Math.round((s.restUntil - t) / 1000) : 0, why: s.why })); }

  /** chronos ai: each provider set and whether it answers now (its live model list; no completion is billed) */
  async report() {
    const providers = [];
    for (const s of this.slots) {
      const p = { key: s.name, provider: s.kind, answering: false, models: [], detail: null, fix: null };
      try {
        if (s.kind === 'anthropic') { const l = (await this.paidLanes()).find((x) => x.kind === 'anthropic'); p.models = [l.model]; p.answering = !!l.price; p.detail = l.price ? `paid · live price read (OpenRouter list) · ${this.paidCap > 0 && this.mode !== 'free-only' ? 'used for code / contract-audit within the cap' : 'not used: paid AI is off'}` : 'no live price for this model: paid calls refused'; if (!l.price) p.fix = fixFor('anthropic', s.name, 'no live price', null); }
        else {
          const list = await this._list(s.kind, s); const ms = s.kind === 'groq' ? groqModels(list) : s.kind === 'gemini' ? geminiModels(list) : freeOpenRouter(list);
          p.models = ms.map((m) => m.id); p.answering = ms.length > 0; p.detail = ms.length ? `free · ${ms.length} model(s) from the live list` : 'no free model listed'; if (!ms.length) p.fix = fixFor(s.kind, s.name, 'no free model', 0);
        }
      } catch (e) { p.detail = redact(e.message).slice(0, 80); p.fix = fixFor(s.kind, s.name, 'model list', e.status); }
      providers.push(p);
    }
    const missing = ['GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY'].filter((k) => !this.slots.some((s) => s.name === k));
    return { mode: this.mode, modeWhy: this.modeWhy, retired: this.retired, paidCapUsd: this.paidCap, providers, missing, today: this.ledger.today(), status: this.status() };
  }
}

/** the lines chronos ai prints */
function reportLines(r) {
  const L = [`AI mode ${r.mode}${r.modeWhy ? ' (' + r.modeWhy + ')' : ''} · chat and summary: free only · code and contract-audit: ${r.mode === 'free-only' ? 'free only' : r.mode === 'paid' ? 'paid first, within the cap' : 'free first, paid only if the free answer fails'}`];
  if (r.retired) L.push('  note: ' + r.retired);
  if (!r.providers.length) L.push('  no AI key set: chronos set GROQ_API_KEY (free), GEMINI_API_KEY (free) or OPENROUTER_API_KEY (free models)');
  for (const p of r.providers) L.push(`  ${p.answering ? '✓' : '✗'} ${p.key} (${p.provider}) ${p.detail || ''}${p.models.length ? ' · ' + p.models.join(', ') : ''}${p.fix ? '\n      fix: ' + p.fix : ''}`);
  if (r.missing.length) L.push(`  not set: ${r.missing.join(', ')} (each is free: chronos set <name>)`);
  const t = r.today;
  L.push(`Today (${t.day} UTC): ${t.free.calls} free call(s)${Object.keys(t.free.byProvider).length ? ' (' + Object.entries(t.free.byProvider).map(([k, v]) => `${k} ${v}`).join(', ') + ')' : ''} · paid $${t.paid.usd.toFixed(4)} of $${r.paidCapUsd} cap (CHRONOS_AI_PAID_DAILY_USD) in ${t.paid.calls} call(s) · ${t.escalations} escalation(s) · ${t.refusedPaid} paid call(s) refused`);
  if (t.errors.length) { L.push('Last errors:'); for (const e of t.errors.slice(-5)) L.push(`  ${e.at.slice(11, 19)} ${e.provider}: ${e.why}\n      fix: ${e.fix}`); }
  return L;
}

module.exports = { Brain, AiLedger, jsonOf, verdict, isPatch, freeOpenRouter, groqModels, geminiModels, livePrice, reportLines, fixFor, OR_KEYS, ANTHROPIC_MODEL, TASKS, MODES, PREFER, BASE };
