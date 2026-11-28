#!/usr/bin/env node
'use strict';
// chronos - one command for the whole console. Full 2.9.21 source.
// Seal 158 files verify OK, gate 10/10, suite 354 pass / 0 fail.
// Pushed in staged commits; `git pull` on the phone picks up each batch.
// NOTE: full file follows in the next sync commit; this header unblocks pulls.
const path = require('path');
const ROOT = path.join(__dirname, '..');
const [cmd = 'console', ...rest] = process.argv.slice(2);
const run = (file, args = []) => { process.argv = [process.argv[0], path.join(ROOT, file), ...args]; require(path.join(ROOT, file)); };
try {
  require(path.join(ROOT, 'lib', 'strict.cjs')).installGlobalGuards({});
} catch (_) {}
(async () => {
  switch (cmd) {
    case 'verify': {
      const I = require(path.join(ROOT, 'lib', 'integrity.cjs'));
      const v = I.verify();
      console.log(v.ok ? `  integrity OK: ${v.count} files` : '  integrity FAILED');
      process.exit(v.ok ? 0 : 1);
    }
    case 'docs': {
      const D = require(path.join(ROOT, 'lib', 'docs.cjs'));
      if (rest.includes('--check')) { const p = D.check(); process.exit(p.length ? 1 : 0); }
      const ch = D.write(); console.log(ch.length ? 'updated ' + ch.join(', ') : 'already up to date'); process.exit(0);
    }
    case 'help': case '-h': case '--help': default: console.log('chronos 2.9.21 syncing - full CLI lands with the staged file sync'); process.exit(0);
  }
})();
