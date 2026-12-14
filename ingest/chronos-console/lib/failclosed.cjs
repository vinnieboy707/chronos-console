'use strict';
// Fail-closed JSON helpers (ported from Freebuff's lib/strict.cjs helpers, 2.9.21): a parse error names the file and
// shows a 200-char preview instead of a bare SyntaxError, a file over 5 MB is refused, and an optional read that falls
// back is counted (noteSuppressed) instead of vanishing. The strict-mode tree audit itself is not here (cell E).
const fs = require('fs');
const { redact } = require('./safety.cjs');

const suppressed = new Map(); // where -> count
/** Count a failure the caller chose to survive; returns the running count so a caller can escalate. */
function noteSuppressed(where, _err) { const n = (suppressed.get(where) || 0) + 1; suppressed.set(where, n); return n; }
function suppressedCounts() { return Object.fromEntries(suppressed); }
function resetSuppressed() { suppressed.clear(); }

/** Parse JSON or throw with its source and a 200-char preview (never the whole body). */
function mustParseJson(text, source) {
  if (typeof text !== 'string') throw new Error(`invalid JSON in ${source}: not text`);
  if (text.length > 5 * 1024 * 1024) throw new Error(`invalid JSON in ${source}: over 5 MB, refusing to parse`);
  try { return JSON.parse(text); } catch (e) {
    throw new Error(`invalid JSON in ${source}: ${e.message}. First 200 chars: ${redact(text.slice(0, 200))}. Fix: correct the file (or restore it from your backup), then run the command again`);
  }
}

/** Read a JSON file or throw with context; a missing file has its own message. */
function mustReadJson(file, source) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e && e.code === 'ENOENT') throw new Error(`missing ${source} (${file}). Fix: reinstall with chronos update, or restore the file`);
    throw new Error(`cannot read ${source} (${file}): ${redact(e.message)}`);
  }
  return mustParseJson(raw, `${source} (${file})`);
}

/** Optional JSON file: the fallback on a missing or corrupt file, counted. */
function tryReadJson(file, fallback, where) {
  try { return mustReadJson(file, where || file); } catch (e) { noteSuppressed(where || `tryReadJson:${file}`, e); return fallback; }
}

module.exports = { noteSuppressed, suppressedCounts, resetSuppressed, mustParseJson, mustReadJson, tryReadJson };
