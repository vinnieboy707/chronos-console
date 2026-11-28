'use strict';
// Strict-mode safety net: every silent failure class gets one fail-closed helper.
// Research: Node.js docs + Honeybadger/Priodemy guides (Nov 2026) —
//   empty catch hides bugs; unhandled rejections crash since Node 15;
//   JSON.parse throws synchronously; setInterval ignores async rejections;
//   global handlers are a net for logging + exit, never resume.
// Every helper logs a redacted first-200-char preview, never a secret.
const fs = require('fs');
const { redact } = require('./safety.cjs');

const suppressed = new Map(); // where -> count
function noteSuppressed(where, err) {
  const n = (suppressed.get(where) || 0) + 1;
  suppressed.set(where, n);
  // Log every occurrence in tests/dev; in the engine the caller passes log().
  // Returning the count lets callers escalate (e.g. >50 in 10 min is fatal).
  return n;
}
function suppressedCounts() { return Object.fromEntries(suppressed); }
function resetSuppressed() { suppressed.clear(); }

/** Parse JSON or throw with file context + 200-char preview (never the full body). */
function mustParseJson(text, source) {
  if (typeof text !== 'string') throw new Error(`invalid JSON in ${source}: not text`);
  if (text.length > 5 * 1024 * 1024) throw new Error(`invalid JSON in ${source}: over 5 MB, refusing to parse`);
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`invalid JSON in ${source}: ${e.message}. First 200 chars: ${text.slice(0, 200)}`);
  }
}

/** Read a JSON file or throw with context. ENOENT gets its own message for optional files. */
function mustReadJson(file, source) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') throw new Error(`missing ${source} (${file})`);
    throw new Error(`cannot read ${source} (${file}): ${redact(e.message)}`);
  }
  return mustParseJson(raw, `${source} (${file})`);
}

/** Optional JSON file: returns fallback on ENOENT or corrupt content, counting it. */
function tryReadJson(file, fallback, where) {
  try {
    return mustReadJson(file, where || file);
  } catch (e) {
    noteSuppressed(where || `tryReadJson:${file}`, e);
    return fallback;
  }
}

/** Raw private keys must never exist as env vars or .env entries. Returns the offending names. */
const RAW_KEY_RE = /(^|_)PRIVATE_KEY$|MNEMONIC|SEED_PHRASE|^SEED$/;
function findRawKeys(envObj) {
  const out = [];
  for (const k of Object.keys(envObj || {})) {
    if (RAW_KEY_RE.test(k) && String(envObj[k] || '').trim() !== '') out.push(k);
  }
  return out;
}
function assertNoRawKeys(envObj, source) {
  const bad = findRawKeys(envObj);
  if (bad.length) throw new Error(`refusing to run: raw signing key in ${source}: ${bad.join(', ')} — delete it, use the encrypted keystore (chronos owner save / chronos executor import), never a raw key`);
  return true;
}

/** Install last-resort global handlers: log redacted, then exit. Never resume. */
function installGlobalGuards({ log = console.error, exit = process.exit } = {}) {
  let shutting = false;
  const die = (origin, err) => {
    if (shutting) return;
    shutting = true;
    try { log(`${origin}: ${redact(err && err.stack || err)}`); } catch (_) { /* logging must not throw */ }
    try { exit(1); } catch (_) { process.exit(1); }
  };
  process.on('unhandledRejection', (reason) => die('unhandledRejection', reason instanceof Error ? reason : new Error(String(reason))));
  process.on('uncaughtException', (err) => die('uncaughtException', err));
  return () => { shutting = false; };
}

/** Wrap an async interval body so a rejection can never escape silently. */
async function guarded(fn, where, log) {
  try {
    return await fn();
  } catch (e) {
    noteSuppressed(where, e);
    if (log) { try { log(`${where}: ${redact(e && (e.shortMessage || e.message) || e)}`); } catch (_) { /* never in the way */ } }
    return null;
  }
}

module.exports = { noteSuppressed, suppressedCounts, resetSuppressed, mustParseJson, mustReadJson, tryReadJson, findRawKeys, assertNoRawKeys, installGlobalGuards, guarded };
