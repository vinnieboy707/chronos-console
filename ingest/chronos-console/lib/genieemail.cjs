// PURPOSE: Genieemail module or file in chronos-console.
'use strict';
// The genie's letter to you: one enterprise-formatted email (inline styles only, tables, no scripts, no images, no
// tracking, no links) that introduces itself, says where Chronos is, how much is left, what the session remembered and
// what happens next. It goes out through the machinery that already exists: a signed report row in your Supabase
// project, whose trigger calls Resend with the key in Vault. This module builds and files that row; it never sees or
// stores the Resend key.
const { redact } = require('./safety.cjs');
const H = require('./handoffreport.cjs');

const C = { ink: '#0f172a', sub: '#475569', faint: '#94a3b8', line: '#e2e8f0', bg: '#f1f5f9', card: '#ffffff', brand: '#0b1f3a', accent: '#2563eb', ok: '#15803d', okBg: '#dcfce7', warn: '#b45309', warnBg: '#fef3c7', bad: '#b91c1c', badBg: '#fee2e2', un: '#64748b', unBg: '#e2e8f0' };
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
const esc = (s) => String((s === null || s === undefined) ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pill = (text, tone) => `background:${tone === 'ok' ? C.okBg : tone === 'bad' ? C.badBg : tone === 'warn' ? C.warnBg : C.unBg};color:${tone === 'ok' ? C.ok : tone === 'bad' ? C.bad : tone === 'warn' ? C.warn : C.un};border-radius:999px;padding:3px 10px;font-size:12px;font-weight:600`;
const code = (s) => `<code style="font-family:${MONO};font-size:12px;background:${C.bg};border:1px solid ${C.line};border-radius:4px;padding:1px 5px;color:${C.ink}">${esc(s)}</code>`;

const dayOf = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const prettyDay = (d = new Date()) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', month: 'long', day: 'numeric', year: 'numeric' }).format(d);
const tone = (s) => (s === 'ok' ? 'ok' : s === 'bad' ? 'bad' : s === 'warn' ? 'warn' : 'un');
/** a section that was not read is 'unmeasured', never a failure: the wording follows the count */
const label = (s) => (String(s) === 'unknown' || String(s) === 'unmeasured' ? 'unmeasured' : String(s));

/** one KPI cell */
const kpi = (head, value, note) => `<td width="20%" valign="top" style="padding:4px">
  <div style="background:${C.bg};border:1px solid ${C.line};border-radius:9px;padding:10px 12px">
    <div style="font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:${C.sub};font-weight:700">${esc(head)}</div>
    <div style="font-size:18px;font-weight:700;color:${C.ink};margin-top:3px">${esc(value)}</div>
    ${note ? `<div style="font-size:11px;color:${C.faint};margin-top:1px">${esc(note)}</div>` : ''}
  </div></td>`;

/**
 * the letter: { subject, html, text } from the same briefing the terminal shows.
 * memory: the digest sentence from lib/geniehistory.cjs (null when there is no history).
 * signature: { name, role, line } (defaults to Genie).
 */
function build(b, { now = new Date(), host = null, memory = null, signature = null } = {}) {
  const day = prettyDay(now);
  const version = b.version || require('../package.json').version;
  const signatureText = signature || { name: 'Genie', role: 'Chief of staff · Chronos', line: 'Arbitrum One flash-loan arbitrage' };
  const subject = `Chronos · where we stand, ${day}`;
  const sections = b.sections || [];
  const green = sections.filter((s) => s.state === 'ok').length;
  const failing = sections.filter((s) => s.state === 'bad').length;
  const degraded = sections.filter((s) => s.state === 'warn').length;
  const unmeasured = sections.filter((s) => !['ok', 'bad', 'warn'].includes(s.state)).length;
  const nextCount = (b.next || []).length;
  const ask = (b.next || [])[0] || null;
  const turns = memory && memory.turns ? memory.turns : 0;
  const preheader = `${green} of ${sections.length} sections green · ${failing} failing · ${unmeasured} unmeasured · ${nextCount} step(s) next · no money claimed without a receipt`;

  const rows = sections.map((s) => `<tr>
  <td style="padding:9px 0;border-bottom:1px solid ${C.line};font-size:13px;color:${C.sub};width:104px;vertical-align:top">${esc(s.title)}</td>
  <td style="padding:9px 0;border-bottom:1px solid ${C.line};width:88px;vertical-align:top"><span style="${pill(label(s.state), tone(s.state))}">${esc(label(s.state))}</span></td>
  <td style="padding:9px 0 9px 12px;border-bottom:1px solid ${C.line};font-size:14px;color:${C.ink};line-height:1.5">${esc(s.line)}${s.evidence ? `<div style="font-size:12px;color:${C.faint};margin-top:2px">${esc(s.evidence)}</div>` : ''}</td>
</tr>`).join('');
  const steps = (b.next || []).map((a) => `<tr>
  <td valign="top" style="padding:7px 10px 7px 0;font-size:14px;font-weight:700;color:${C.accent};width:20px">${a.n}</td>
  <td style="padding:7px 0;font-size:14px;color:${C.ink};line-height:1.55"><strong>${esc(a.title)}</strong><div style="margin-top:3px">${code(a.run)}</div><div style="font-size:12px;color:${C.sub};margin-top:2px">${esc(a.why)}</div></td>
</tr>`).join('');
  const net = sections.find((s) => s.id === 'cash') || { state: 'warn', line: 'not measured' };

  const text = [
    'Hello — Genie here.', '',
    `I watch the engine, the company and the chain, and I write when there is something worth saying. This is the state on ${day}.`, '',
    ...(memory ? [`${memory}`, ''] : []),
    b.headline, '',
    'Sections:',
    ...sections.map((s) => `  ${s.title} (${label(s.state)}): ${s.line}${s.evidence ? ` — ${s.evidence}` : ''}`), '',
    'Next:', ...(b.next || []).map((a) => `  ${a.n}. ${a.title} — ${a.run} — ${a.why}`), '',
    ask ? `One ask: ${ask.title} — ${ask.run}` : 'One ask: nothing right now; the engine keeps scanning.', '',
    net.state === 'ok' ? 'A receipt is a fact; a quote is not. The payout plan shows the split before anything is sent.' : 'There is no verified receipt from your contract yet, so there is no made number to report. When there is one, this letter will say it plainly.', '',
    'Read-only: built from the signed engine state, the company state and the engine log. Nothing was sent because of this email.', '',
    `— ${signatureText.name}`, signatureText.role, `Chronos v${version}${host ? ` · ${host}` : ''}`,
  ].join('\n');

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.bg};font-family:${FONT}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;font-size:1px">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg};border-collapse:collapse"><tr><td align="center" style="padding:30px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;border-collapse:collapse;background:${C.card};border:1px solid ${C.line};border-radius:12px;overflow:hidden;box-shadow:0 1px 2px rgba(15,23,42,.04)">
<tr><td style="background:${C.brand};padding:26px 32px 22px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr>
    <td style="font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:#93c5fd;font-weight:700">Apex Sovereign · Chronos</td>
    <td align="right" style="font-size:11px;color:#cbd5e1">Ref. ${esc(String(day).replace(/[^A-Za-z0-9]/g, '').toUpperCase())}-${esc(String(version))}</td>
  </tr></table>
  <div style="font-size:23px;line-height:1.25;color:#ffffff;font-weight:700;margin-top:12px">Where we stand</div>
  <div style="font-size:12px;color:#cbd5e1;margin-top:6px">${esc(day)} · v${esc(version)}${host ? ` · ${esc(host)}` : ''}</div>
</td></tr>
<tr><td style="padding:24px 32px 2px">
  <p style="margin:0 0 14px;font-size:15px;line-height:1.65;color:${C.ink}">Hello — <strong>Genie</strong> here. I watch the engine, the company and the chain, and I write when there is something worth saying. This is the honest state, and the shortest path from here.</p>
  ${memory ? `<p style="margin:0 0 14px;font-size:13px;line-height:1.6;color:${C.sub};border-left:3px solid ${C.line};padding-left:12px">${esc(memory)}</p>` : ''}
  <p style="margin:0 0 16px;font-size:17px;line-height:1.55;color:${C.ink};font-weight:700;border-left:3px solid ${C.accent};padding-left:14px">${esc(b.headline)}</p>
</td></tr>
<tr><td style="padding:2px 32px 6px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr>
    ${kpi('Cells green', `${green}/${sections.length}`, 'the honeycomb')}
    ${kpi('Failing', String(failing), failing ? 'needs a fix' : 'nothing broken')}
    ${kpi('Unmeasured', String(unmeasured), unmeasured ? 'not a fault' : 'all read')}
    ${kpi('Next steps', String(nextCount), 'each with its command')}
    ${kpi('Conversation', String(turns), turns ? 'turns remembered' : 'no history yet')}
  </tr></table>
</td></tr>
<tr><td style="padding:12px 32px 6px">
  <div style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:${C.faint};font-weight:700;margin:4px 0 2px">The sections</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${rows}</table>
</td></tr>
<tr><td style="padding:18px 32px 4px">
  <div style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:${C.faint};font-weight:700;margin:0 0 4px">What happens next</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${steps || `<tr><td style="font-size:14px;color:${C.sub};padding:6px 0">Nothing is pending. The engine keeps scanning.</td></tr>`}</table>
</td></tr>
<tr><td style="padding:16px 32px 0">
  <div style="background:${C.bg};border:1px solid ${C.line};border-left:3px solid ${C.accent};border-radius:9px;padding:12px 15px;font-size:14px;line-height:1.6;color:${C.ink}">
    <strong>One ask:</strong> ${ask ? `${esc(ask.title)} — ${code(ask.run)}` : 'nothing right now; the engine keeps scanning.'}
  </div>
</td></tr>
<tr><td style="padding:10px 32px 22px">
  <div style="background:${C.bg};border:1px solid ${C.line};border-radius:9px;padding:13px 15px;font-size:13px;line-height:1.6;color:${C.sub}">
    <strong style="color:${C.ink}">On the money.</strong> ${net.state === 'ok' ? 'A receipt is a fact; a quote is not. The payout plan shows the split before anything is sent.' : 'There is no verified receipt from your contract yet, so there is no made number to report — and I will not dress a quote up as one. When there is a receipt, this letter says it plainly.'}
  </div>
  <p style="margin:16px 0 0;font-size:14px;line-height:1.6;color:${C.ink}">Reply to this letter, or ask me from the phone: ${code('chronos genie ask "…"')} — or keep talking with ${code('chronos genie chat')}.</p>
</td></tr>
<tr><td style="padding:0 32px 24px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border-top:1px solid ${C.line}"><tr>
    <td style="padding:16px 0 0;font-size:14px;color:${C.ink};line-height:1.5"><strong>${esc(signatureText.name)}</strong><div style="font-size:12px;color:${C.sub}">${esc(signatureText.role)}</div><div style="font-size:12px;color:${C.faint}">${esc(signatureText.line)}</div></td>
    <td align="right" valign="top" style="padding:16px 0 0;font-size:11px;color:${C.faint};line-height:1.5">Written from the signed state<br>on ${host ? esc(host) : 'this device'} · v${esc(version)}</td>
  </tr></table>
</td></tr>
<tr><td style="background:${C.bg};border-top:1px solid ${C.line};padding:15px 32px;font-size:11px;line-height:1.6;color:${C.faint};text-align:center">
  Read-only: built from the signed engine state, the company state and the engine log. Nothing was sent because of this email.<br>Commands run in Termux on your phone.
</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text, meta: { green, failing, degraded, unmeasured, sections: sections.length, next: nextCount, turns } };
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

module.exports = { build, row, send };
