'use strict';
// The genie's letter to you: one enterprise-formatted email (inline styles only, tables, no scripts, no images, no
// tracking) that introduces itself, says where Chronos is, how much is left and what the next command is. It is sent
// through the machinery that already exists: a signed report row in your Supabase project, whose trigger calls Resend
// with the key you stored in Vault. This module builds and files that row; it never sees or stores the Resend key.
const { redact } = require('./safety.cjs');
const H = require('./handoffreport.cjs');

const C = { ink: '#0f172a', sub: '#475569', faint: '#94a3b8', line: '#e2e8f0', bg: '#f1f5f9', card: '#ffffff', brand: '#0b1f3a', accent: '#2563eb', ok: '#15803d', okBg: '#dcfce7', warn: '#b45309', warnBg: '#fef3c7', bad: '#b91c1c', badBg: '#fee2e2' };
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pill = (text, tone) => `background:${tone === 'ok' ? C.okBg : tone === 'bad' ? C.badBg : C.warnBg};color:${tone === 'ok' ? C.ok : tone === 'bad' ? C.bad : C.warn};border-radius:999px;padding:3px 10px;font-size:12px;font-weight:600`;
const code = (s) => `<code style="font-family:${MONO};font-size:12px;background:${C.bg};border:1px solid ${C.line};border-radius:4px;padding:1px 5px;color:${C.ink}">${esc(s)}</code>`;

const dayOf = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const prettyDay = (d = new Date()) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', month: 'long', day: 'numeric', year: 'numeric' }).format(d);

/** the letter: { subject, html, text } from the same briefing the terminal shows */
function build(b, { now = new Date(), host = null } = {}) {
  const day = prettyDay(now);
  const subject = `Chronos · where we stand, ${day}`;
  const tone = (s) => (s === 'ok' ? 'ok' : s === 'bad' ? 'bad' : 'warn');
  const rows = (b.sections || []).map((s) => `<tr>
  <td style="padding:10px 0;border-bottom:1px solid ${C.line};font-size:13px;color:${C.sub};width:110px">${esc(s.title)}</td>
  <td style="padding:10px 0;border-bottom:1px solid ${C.line};width:96px"><span style="${pill(s.state, tone(s.state))}">${esc(s.state)}</span></td>
  <td style="padding:10px 0 10px 12px;border-bottom:1px solid ${C.line};font-size:14px;color:${C.ink};line-height:1.5">${esc(s.line)}${s.evidence ? `<div style="font-size:12px;color:${C.faint};margin-top:2px">${esc(s.evidence)}</div>` : ''}</td>
</tr>`).join('');
  const steps = (b.next || []).map((a) => `<tr>
  <td valign="top" style="padding:8px 10px 8px 0;font-size:14px;font-weight:700;color:${C.accent};width:22px">${a.n}</td>
  <td style="padding:8px 0;font-size:14px;color:${C.ink};line-height:1.55"><strong>${esc(a.title)}</strong><div style="margin-top:4px">${esc(a.run)}</div><div style="font-size:12px;color:${C.sub};margin-top:2px">${esc(a.why)}</div></td>
</tr>`).join('');
  const net = (b.sections || []).find((s) => s.id === 'cash') || { state: 'warn', line: 'not measured' };
  const text = [
    `Hello — Genie here.`, '',
    `I watch the engine, the company and the chain, and I write when there is something worth saying. This is the state on ${day}.`, '',
    b.headline, '',
    'Sections:',
    ...(b.sections || []).map((s) => `  ${s.title} (${s.state}): ${s.line}${s.evidence ? ` — ${s.evidence}` : ''}`), '',
    'Next:', ...(b.next || []).map((a) => `  ${a.n}. ${a.title} — ${a.run} — ${a.why}`), '',
    net.state === 'ok' ? 'A receipt is a fact; a quote is not. The payout plan shows the split before anything is sent.' : 'There is no verified receipt from your contract yet, so there is no made number to report. When there is one, this letter will say it plainly.', '',
    'Read-only: built from the signed engine state, the company state and the engine log. Nothing was sent because of this email.', '',
    '— Genie', `Chronos v${b.version}${host ? ` · ${host}` : ''}`,
  ].join('\n');
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.bg};font-family:${FONT}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg};border-collapse:collapse"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;border-collapse:collapse;background:${C.card};border:1px solid ${C.line};border-radius:14px;overflow:hidden">
<tr><td style="background:${C.brand};padding:26px 30px">
  <div style="font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#93c5fd;font-weight:700">APEX Sovereign · Chronos</div>
  <div style="font-size:22px;line-height:1.3;color:#ffffff;font-weight:700;margin-top:8px">Where we stand</div>
  <div style="font-size:12px;color:#cbd5e1;margin-top:6px">${esc(day)} · v${esc(b.version)}${host ? ` · ${esc(host)}` : ''}</div>
</td></tr>
<tr><td style="padding:26px 30px 6px">
  <p style="margin:0 0 14px;font-size:15px;line-height:1.65;color:${C.ink}">Hello — <strong>Genie</strong> here. I watch the engine, the company and the chain, and I write when there is something worth saying. This is the honest state, and the shortest path from here.</p>
  <p style="margin:0 0 18px;font-size:17px;line-height:1.55;color:${C.ink};font-weight:700;border-left:3px solid ${C.accent};padding-left:14px">${esc(b.headline)}</p>
</td></tr>
<tr><td style="padding:0 30px 8px">
  <div style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:${C.faint};font-weight:700;margin:8px 0 4px">The six sections</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${rows}</table>
</td></tr>
<tr><td style="padding:18px 30px 6px">
  <div style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:${C.faint};font-weight:700;margin:0 0 6px">What happens next</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${steps || `<tr><td style="font-size:14px;color:${C.sub}">Nothing is pending. The engine keeps scanning.</td></tr>`}</table>
</td></tr>
<tr><td style="padding:8px 30px 26px">
  <div style="background:${C.bg};border:1px solid ${C.line};border-radius:10px;padding:14px 16px;font-size:13px;line-height:1.6;color:${C.sub}">
    <strong style="color:${C.ink}">On the money.</strong> ${net.state === 'ok' ? 'A receipt is a fact; a quote is not. The payout plan shows the split before anything is sent.' : 'There is no verified receipt from your contract yet, so there is no made number to report — and I will not dress a quote up as one. When there is a receipt, this letter says it plainly.'}
  </div>
  <p style="margin:18px 0 0;font-size:14px;line-height:1.6;color:${C.ink}">Ask me anything from the phone: ${code('chronos genie ask "…"')} — or keep talking with ${code('chronos genie chat')}.</p>
</td></tr>
<tr><td style="background:${C.bg};border-top:1px solid ${C.line};padding:16px 30px;font-size:11px;line-height:1.6;color:${C.faint};text-align:center">
  Read-only: built from the signed engine state, the company state and the engine log. Nothing was sent because of this email.<br>Commands run in Termux on your phone.
</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text };
}

/** the report row whose insert makes Supabase email it (kind daily-report is always delivered) */
function row(b, letter, { now = new Date(), host = null } = {}) {
  return { day: dayOf(now), kind: 'daily-report', title: String(letter.subject).slice(0, 200), body: { subject: letter.subject, text: letter.text, html: letter.html, version: b.version, host }, critical: false };
}

/** file the row → { ok, why } ; the Resend key and recipient never leave Supabase Vault */
async function send({ url, key, row: r, fetchImpl = globalThis.fetch }) {
  try {
    await H.postReport({ url, key, row: r, fetchImpl });
    return { ok: true };
  } catch (e) {
    return { ok: false, why: redact(e.message || String(e)).slice(0, 240) };
  }
}

module.exports = { build, row, send, dayOf, prettyDay };
