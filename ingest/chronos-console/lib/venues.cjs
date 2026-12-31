// PURPOSE: Venues module or file in chronos-console.
'use strict';
// One fail-closed loader for venues.json, the file the owner edits by hand.
// Audit 2026-11-29: seven call sites parsed it bare, so a single stray comma crashed the engine loop, the
// dashboard, deploy, research and watch-allow with a raw SyntaxError and no file name. Every read goes through
// here: source + 200-char preview on a parse error, shape checked before use, and two venues sharing one id is
// refused (they would silently merge into one row in the engine). Never a partial optimistic load.
const fs = require('fs');
const path = require('path');
const { mustParseJson } = require('./strict.cjs');

const DEFAULT_FILE = path.join(__dirname, '..', 'venues.json');
const fileOf = (file) => file || process.env.CHRONOS_VENUES_FILE || DEFAULT_FILE;

/** Read + validate venues.json → the whole document { venues: [...] }. Throws with the file, the reason, a preview. */
function loadDoc(file) {
  const f = fileOf(file);
  let raw;
  try {
    raw = fs.readFileSync(f, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') throw new Error(`venues: file not found (${f}) — restore it by unsealing from your copy, or point CHRONOS_VENUES_FILE at it`);
    throw new Error(`venues: cannot read ${f}: ${String(e && e.message).slice(0, 160)}`);
  }
  const doc = mustParseJson(raw, `venues (${f})`);
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !Array.isArray(doc.venues)) throw new Error(`venues (${f}): expected { "venues": [ … ] }`);
  const seen = new Set();
  doc.venues.forEach((v, i) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`venues (${f}): entry ${i} is not an object`);
    if (typeof v.id !== 'string' || !v.id.trim()) throw new Error(`venues (${f}): entry ${i} has no id`);
    if (seen.has(v.id)) throw new Error(`venues (${f}): duplicate venue id "${v.id}" — two entries with one id would merge in the engine`);
    seen.add(v.id);
  });
  return doc;
}

/** The venue list alone (the body every caller actually uses). */
function loadList(file) { return loadDoc(file).venues; }

module.exports = { fileOf, loadDoc, loadList, DEFAULT_FILE };
