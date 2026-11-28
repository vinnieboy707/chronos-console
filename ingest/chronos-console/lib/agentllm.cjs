'use strict';
// AI diagnosis of a new engine problem through OpenRouter. Read-only by design.
const { redact } = require('./safety.cjs');
const SYSTEM = 'You diagnose errors in Chronos, a Node.js flash-loan arbitrage engine on Arbitrum One. Given one problem and recent log lines, answer ONLY with JSON: {"cause": string, "fix": string, "confidence": "low"|"medium"|"high"}.';
function createDiagnoser({ apiKey, model, logTail = () => [], fetchImpl = globalThis.fetch, endpoint = 'https://openrouter.ai/api/v1/chat/completions', chat = null }) {
  if (chat) {
    return async function diagnose(problem) {
      const user = `Problem id: ${problem.id}\nMessage: ${redact(problem.msg)}\nRecent log (redacted):\n${logTail().slice(-40).map(redact).join('\n')}`;
      const r = await chat({ system: SYSTEM, user, maxTokens: 400 });
      const d = require('./llm.cjs').jsonOf(r.text);
      if (!d || typeof d.cause !== 'string' || typeof d.fix !== 'string') throw new Error('answer missing cause or fix');
      return { cause: redact(d.cause).slice(0, 400), fix: redact(d.fix).slice(0, 600), confidence: ['low', 'medium', 'high'].includes(d.confidence) ? d.confidence : 'low', model: r.via };
    };
  }
  if (!apiKey || !model) return null;
  if (!/^[\w.\-]+\/[\w.\-:]+$/.test(model)) return null;
  return async function diagnose(problem) {
    const user = `Problem id: ${problem.id}\nMessage: ${redact(problem.msg)}\nRecent log (redacted):\n${logTail().slice(-40).map(redact).join('\n')}`;
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 30000);
    try {
      const r = await fetchImpl(endpoint, { method: 'POST', signal: ac.signal, headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model, temperature: 0, max_tokens: 400, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }] }) });
      if (!r.ok) throw new Error(`OpenRouter HTTP ${r.status}`);
      const j = await r.json();
      const text = String(j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content || '');
      const m = text.match(/\{[\s\S]*\}/); if (!m) throw new Error('no JSON in the answer');
      let d; try { d = JSON.parse(m[0]); } catch (e) { throw new Error('AI answer is not valid JSON: ' + String(e.message).slice(0, 120)); }
      if (typeof d.cause !== 'string' || typeof d.fix !== 'string') throw new Error('answer missing cause or fix');
      return { cause: redact(d.cause).slice(0, 400), fix: redact(d.fix).slice(0, 600), confidence: ['low', 'medium', 'high'].includes(d.confidence) ? d.confidence : 'low', model };
    } finally { clearTimeout(timer); }
  };
}
module.exports = { createDiagnoser, SYSTEM };
