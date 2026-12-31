// PURPOSE: Scancost module or file in chronos-console.
'use strict';
// What one scan really costs the scanning node (RPC requests = `posts`, logical calls, quotes), measured by the last
// scan and kept in data/live/scan-cost.json. `chronos nodes` prints it instead of a hardcoded guess: the old constant
// (236 requests a scan) was shown next to "one scan every 3161 s at most", which read as a measurement and was not.
// Nothing here is a secret: four counters and a timestamp.
const fs = require('fs');
const path = require('path');

const FILE = (dir) => path.join(dir, 'live', 'scan-cost.json');

function write(dir, m) {
  const out = { posts: Number(m && m.posts) || 0, calls: Number(m && m.calls) || 0, quotes: Number(m && m.quotes) || 0, at: new Date().toISOString() };
  try {
    fs.mkdirSync(path.dirname(FILE(dir)), { recursive: true });
    const tmp = FILE(dir) + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
    fs.renameSync(tmp, FILE(dir));
    return out;
  } catch (_) { return null; }
}

/** the last measured scan cost, or null when nothing was measured yet (never a guess) */
function read(dir) {
  try {
    const d = JSON.parse(fs.readFileSync(FILE(dir), 'utf8'));
    const posts = Number(d && d.posts);
    if (!Number.isFinite(posts) || posts <= 0) return null;
    return { posts, calls: Number(d.calls) || null, quotes: Number(d.quotes) || null, at: d.at || null };
  } catch (_) { return null; }
}

module.exports = { write, read, FILE };
