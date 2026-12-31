// PURPOSE: Racetel module or file in chronos-console.
'use strict';
// Race telemetry: one JSON line per sent trade, written when it settles, to data/race.jsonl.
// Each line says how fast the engine went from seeing the swap to sending (detectToSendMs), where the trade landed
// (block, index in that block, blocks it took) and, on a revert only, up to 3 POSSIBLE rivals: transactions earlier in
// the same block that paid a higher priority fee. "Possible" is the honest word: the engine cannot prove which
// transaction took the route; a rival list is a lead to read, never a fact. A rival read that failed is null, not [].
// append() never throws: telemetry must never stop a trade from being settled.
const fs = require('fs');
const path = require('path');

const FILE = 'race.jsonl';
const fileOf = (dataDir) => path.join(dataDir, FILE);

/** Write one race line. Never throws; → true when written. */
function append(dataDir, rec) {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.appendFileSync(fileOf(dataDir), JSON.stringify({ at: new Date().toISOString(), ...rec }) + '\n', { mode: 0o600 });
    return true;
  } catch (_) { return false; } // the trade itself is in executions.jsonl and the journal; this line is extra
}

/** Every parsed line (optionally only those at or after sinceMs). A partial or broken line is skipped. */
function read(dataDir, sinceMs = 0) {
  let raw;
  try { raw = fs.readFileSync(fileOf(dataDir), 'utf8'); } catch (_) { return []; }
  const out = [];
  for (const l of raw.split('\n')) {
    if (!l.trim()) continue;
    let x; try { x = JSON.parse(l); } catch (_) { continue; }
    if (!x || typeof x !== 'object') continue;
    if (sinceMs) { const t = Date.parse(x.at); if (!Number.isFinite(t) || t < sinceMs) continue; }
    out.push(x);
  }
  return out;
}

function median(xs) {
  const v = xs.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/**
 * { n, landed, reverted, pending, medianDetectToSendMs, medianLandedIndex, medianBlocksToLand, lostTo }.
 * landed counts trades that succeeded; lostTo counts reverts with at least one possible rival (a lead, not proof).
 * Every median is null when there is no data for it.
 */
function summary(lines) {
  const L = Array.isArray(lines) ? lines : [];
  const inBlock = L.filter((x) => x.status === 'success' || x.status === 'reverted');
  return {
    n: L.length,
    landed: L.filter((x) => x.status === 'success').length,
    reverted: L.filter((x) => x.status === 'reverted').length,
    pending: L.filter((x) => x.status === 'pending').length,
    medianDetectToSendMs: median(L.map((x) => x.detectToSendMs)),
    medianLandedIndex: median(inBlock.map((x) => x.landedIndex)),
    medianBlocksToLand: median(inBlock.map((x) => x.blocksToLand)),
    lostTo: L.filter((x) => x.status === 'reverted' && Array.isArray(x.possibleRivals) && x.possibleRivals.length > 0).length,
  };
}

module.exports = { append, read, summary, median, FILE };
