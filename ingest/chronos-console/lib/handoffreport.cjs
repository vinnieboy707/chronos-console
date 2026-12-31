// PURPOSE: Handoffreport module or file in chronos-console.
'use strict';
// Files a handoff note in the Supabase reports table (kind 'handoff'). Read-only-safe: it reads one markdown file,
// refuses when the text looks like it holds a secret, and writes exactly one row. Env values are never printed.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { redact } = require('./safety.cjs');

// Anything matching one of these means the file may hold a secret: refuse instead of uploading it.
const SECRET_PATTERNS = [
  [/private[\s_-]*key/i, 'private key'],
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/, 'PEM private key block'],
  [/\b0x[0-9a-fA-F]{64}\b/, '0x hex secret (64 hex chars)'],
  [/\bsk-[A-Za-z0-9._-]{8,}/, 'sk- token'],
  [/\bfc-[A-Za-z0-9._-]{8,}/, 'fc- token'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'eyJ token'],
];
// A setting *name* is public: a handoff has to be able to say "delete the GAS_WALLET_PRIVATE_KEY Secret" without
// being read as a key. Only the uppercase identifier form is stripped; prose ("my PRIVATE KEY is here") and every
// form of real key material below are still refused.
const NAMED_KEY = /\bPRIVATE_KEY\b|\*_[A-Z0-9_]*PRIVATE_KEY\b|\b[A-Z0-9]+(?:_[A-Z0-9]+)*_PRIVATE_KEY\b/g;
function secretHit(text) {
  const prose = String(text).replace(NAMED_KEY, ' ');
  for (const [re, label] of SECRET_PATTERNS) if (re.test(prose)) return label;
  return null;
}

/** today in America/Los_Angeles as YYYY-MM-DD (the portal's day, like the watchdog trigger) */
function laDay(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const urlOk = (u) => /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(u || '') || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/.*)?$/.test(u || '');

function buildRow({ text, version, host, day }) {
  const first = String(text).split('\n')[0].trim().replace(/^#+\s*/, '').slice(0, 200) || 'handoff';
  return { day, kind: 'handoff', title: first.slice(0, 200), body: { text: String(text), version, host }, critical: false };
}

/** one PostgREST insert; throws redacted errors that never contain the URL or the key */
async function postReport({ url, key, row, fetchImpl = globalThis.fetch }) {
  if (!urlOk(url)) throw new Error('SUPABASE_URL is missing or not your Supabase project URL');
  if (!key || key.length < 30) throw new Error('SUPABASE_SERVICE_KEY is missing');
  const endpoint = String(url).replace(/\/+$/, '') + '/rest/v1/reports';
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 15000);
  try {
    const r = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify(row),
      signal: ac.signal,
    });
    if (!r.ok) {
      let detail = '';
      try { const j = await r.json(); detail = String(j.message || j.error || '').slice(0, 120); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no body */ }
      throw new Error(`Supabase refused the handoff row (HTTP ${r.status}${detail ? ': ' + redact(detail) : ''})`);
    }
  } catch (e) {
    if (/^Supabase refused/.test(e.message)) throw e;
    throw new Error('could not reach Supabase: ' + redact(e.message).slice(0, 120));
  } finally { clearTimeout(timer); }
}

/**
 * run({ file, get, fetchImpl, log, host, day, version }) → 0 on success, 1 on refusal/failure.
 * get: (key) → env value (process.env first, then the .env file). Nothing secret is logged.
 */
async function run({ file, get, fetchImpl, log = () => {}, host = os.hostname(), day = laDay(), version = require('../package.json').version }) {
  const target = path.resolve(process.cwd(), file || 'HANDOFF.md');
  let text;
  try { text = fs.readFileSync(target, 'utf8'); } catch (_) { log(`no handoff file at ${target}`); return 1; }
  if (!text.trim()) { log(`handoff file is empty: ${target}`); return 1; }
  const hit = secretHit(text);
  if (hit) { log(`refused: the handoff text looks like it contains a secret (${hit}); remove it and try again (nothing was sent)`); return 1; }
  const row = buildRow({ text, version, host, day });
  try {
    await postReport({ url: get('SUPABASE_URL'), key: get('SUPABASE_SECRET_KEY') || get('SUPABASE_SERVICE_KEY'), row, fetchImpl });
  } catch (e) { log('✗ ' + e.message + ' (nothing was sent)'); return 1; }
  log(`✓ handoff filed: "${row.title.slice(0, 80)}" for ${day} (reports kind handoff, nothing secret inside)`);
  return 0;
}

module.exports = { run, buildRow, postReport, secretHit, laDay };
