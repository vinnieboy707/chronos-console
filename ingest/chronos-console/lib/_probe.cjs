'use strict';
const fs = require('fs');
const path = require('path');
function walkText(dir, depth = 4, out = []) {
  if (depth < 0 || out.length >= 1500) return out;
  let es = []; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of es) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { walkText(p, depth - 1, out); continue; }
    out.push(p);
  }
  return out;
}
module.exports = { walkText };
