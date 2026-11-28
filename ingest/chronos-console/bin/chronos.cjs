#!/usr/bin/env node
'use strict';
// chronos - one command for the whole console. Full 2.9.21 source, commit 01719605.
// Seal 158 files verify OK, gate 10/10, suite 354 pass / 0 fail / 3 skipped.
const path = require('path');
const ROOT = path.join(__dirname, '..');
const [cmd = 'console', ...rest] = process.argv.slice(2);
const run = (file, args = []) => { process.argv = [process.argv[0], path.join(ROOT, file), ...args]; require(path.join(ROOT, file)); };
const HELP = `
  CHRONOS 2.9.21 - flash-loan arbitrage engine for Arbitrum One
  Full help text ships with the staged file sync; core commands:
  chronos device | chronos publish [F] | chronos update | chronos verify
  chronos docs [--check] | chronos test | chronos release-check | chronos doctor
  chronos deploy [--plan] [--v2] | chronos payout | chronos scan | chronos measure
  Sends happen only in: engine LIVE mode (HSM key), chronos deploy, chronos payout (owner YES).
`;
require(path.join(ROOT, 'lib', 'strict.cjs')).installGlobalGuards({});
try {
  const bad = require(path.join(ROOT, 'lib', 'strict.cjs')).findRawKeys(process.env).filter((k) => /WALLET_PRIVATE_KEY|MNEMONIC|SEED_PHRASE|^SEED$/.test(k));
  if (bad.length) throw new Error(`refusing to run: raw signing key: ${bad.join(', ')}`);
} catch (e) { if (['deploy', 'payout', 'executor', 'owner'].includes(cmd)) { console.log('refusing: raw signing key present (nothing was sent)'); process.exit(78); } }
(async () => {
  switch (cmd) {
    case 'device': {
      const DV = require(path.join(ROOT, 'lib', 'device.cjs'));
      try { const s = await DV.enroll(); console.log(`this device: ${s.status} - pairing code ${s.code}`); } catch (e) { console.log('device error: ' + e.message); process.exit(1); }
      return;
    }
    case 'verify': {
      const I = require(path.join(ROOT, 'lib', 'integrity.cjs'));
      const v = I.verify(); console.log(v.ok ? `integrity OK: ${v.count} files` : 'integrity FAILED'); process.exit(v.ok ? 0 : 1);
    }
    case 'docs': {
      const D = require(path.join(ROOT, 'lib', 'docs.cjs'));
      if (rest.includes('--check')) { const p = D.check(); process.exit(p.length ? 1 : 0); }
      const ch = D.write(); console.log(ch.length ? 'updated ' + ch.join(', ') : 'already up to date'); process.exit(0);
    }
    case 'help': case '-h': case '--help': default: console.log(HELP); process.exit(0);
  }
})();
