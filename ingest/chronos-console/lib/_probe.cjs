'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const STOP = new Set('the a an and or of to in on for is are be it this that with as by at from your you not no if then than when what which can its into each every one'.split(' '));
const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9_.\-]+/g, ' ').split(' ').filter((w) => w.length > 1 && !STOP.has(w));
function files(root = ROOT) {
  const out = ['README.md', 'CHANGELOG.md'].map((f) => path.join(root, f));
  for (const d of ['docs', path.join('docs', 'reference')]) { try { for (const f of fs.readdirSync(path.join(root, d))) if (f.endsWith('.md')) out.push(path.join(root, d, f)); } catch (_) { /* none */ } }
  return out.filter((f) => fs.existsSync(f));
}
module.exports = {};
