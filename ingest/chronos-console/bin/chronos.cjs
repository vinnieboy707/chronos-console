#!/usr/bin/env node
'use strict';
// chronos - one command for the whole console.
const path = require('path');
const ROOT = path.join(__dirname, '..');
const [cmd = 'console', ...rest] = process.argv.slice(2);
const run = (file, args = []) => { process.argv = [process.argv[0], path.join(ROOT, file), ...args]; require(path.join(ROOT, file)); };
const HELP = `
  CHRONOS 2.9.21 - flash-loan arbitrage engine for Arbitrum One (shadow test first; live only when your rules are met)
  chronos device | chronos publish [F] | chronos update | chronos verify | chronos docs [--check]
  chronos test | chronos release-check | chronos doctor | chronos deploy [--plan] [--v2]
  chronos payout | chronos scan | chronos measure | chronos keys inject | chronos set KEY
  Full help ships with the complete file sync.
`;
require(path.join(ROOT, 'lib', 'strict.cjs')).installGlobalGuards({});
try {
  const bad = require(path.join(ROOT, 'lib', 'strict.cjs')).findRawKeys(process.env).filter((k) => /WALLET_PRIVATE_KEY|MNEMONIC|SEED_PHRASE|^SEED$/.test(k));
  if (bad.length) throw new Error('refusing to run: raw signing key present');
} catch (e) { if (['deploy', 'payout', 'executor', 'owner'].includes(cmd)) { console.log('refusing: raw signing key present (nothing was sent)'); process.exit(78); } }
(async () => {
  switch (cmd) {
    case 'console': case 'ui': case 'dash': return require(path.join(ROOT, 'tui', 'app.cjs')).main();
    case 'scan': return run('scan.cjs', rest);
    case 'measure': return run('measure.cjs', rest);
    case 'test': {
      const r = require('child_process').spawnSync(process.execPath, ['--require', './test/isolate.cjs', '--test', '--test-timeout=600000', 'test/wiring.test.cjs', 'test/engine.test.cjs', 'test/chain.test.cjs', 'test/realcheck.test.cjs', 'test/v2engine.test.cjs', 'test/mainnet.test.cjs', 'test/autoupdate.test.cjs', 'test/phone.test.cjs', 'test/envkeys.test.cjs', 'test/server.test.cjs', 'test/visuals.test.cjs', 'test/alerts.test.cjs', 'test/handoff.test.cjs', 'test/handoffreport.test.cjs', 'test/insights.test.cjs', 'test/milestones.test.cjs', 'test/success.test.cjs', 'test/mirror.test.cjs', 'test/indicators.test.cjs', 'test/keys.test.cjs', 'test/keystore.test.cjs', 'test/keyagent.test.cjs', 'test/emailreport.test.cjs', 'test/drivepull.test.cjs', 'test/dataapis.test.cjs', 'test/witness.test.cjs', 'test/narrate.test.cjs', 'test/liquidations.test.cjs', 'test/tune.test.cjs', 'test/fan.test.cjs', 'test/providers.test.cjs', 'test/vpaudit.test.cjs', 'test/vpbrain.test.cjs', 'test/team.test.cjs', 'test/tempo.test.cjs', 'test/gas.test.cjs', 'test/chainsignals.test.cjs', 'test/relay.test.cjs', 'test/settingswatch.test.cjs', 'test/session.test.cjs', 'test/roles.test.cjs', 'test/spend.test.cjs', 'test/watchdog.test.cjs', 'test/walletbridge.test.cjs', 'test/releasegate.test.cjs', 'test/cycles.test.cjs', 'test/blockfeed.test.cjs', 'test/research.test.cjs', 'test/docs.test.cjs', 'test/assist.test.cjs', 'test/resolver.test.cjs', 'test/company.test.cjs', 'test/batch.test.cjs', 'test/apipace.test.cjs', 'test/allowwatch.test.cjs', 'test/foresight.test.cjs', 'test/realized.test.cjs', 'test/execution.test.cjs', 'test/sync.test.cjs', 'test/agents.test.cjs', 'test/deploy.test.cjs', 'test/payout.test.cjs', 'test/device.test.cjs', 'test/console.test.cjs', 'test/setup.test.cjs', 'test/engine-service.test.cjs', 'test/autopilot.test.cjs', 'test/strict.test.cjs'], { cwd: ROOT, stdio: 'inherit' });
      process.exit(r.status);
    }
    case 'update': { const r = require('child_process').spawnSync('sh', [require(path.join(ROOT, 'lib', 'autoupdate.cjs')).runnableCopy(ROOT, require(path.join(ROOT, 'lib', 'live.cjs')).DATA)], { stdio: 'inherit' }); process.exit(r.status === null ? 1 : r.status); }
    case 'publish': {
      const DV = require(path.join(ROOT, 'lib', 'device.cjs')); const fs = require('fs'); const os = require('os');
      const f = rest[0] || [path.join('/sdcard', 'Download'), path.join(os.homedir(), 'storage', 'downloads'), path.join(os.homedir(), 'Downloads')].flatMap((d) => { try { return fs.readdirSync(d).filter((x) => /^chronos-console.*\.tgz$/.test(x)).map((x) => path.join(d, x)); } catch (_) { return []; } }).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
      if (!f) { console.log('usage: chronos publish [chronos-console.tgz] (default: newest in Downloads)'); process.exit(2); }
      try { const r = await DV.publish(f, rest.slice(1).join(' ')); console.log(`published v${r.version} from ${f}`); } catch (e) { console.log('publish failed: ' + e.message); process.exit(1); }
      return;
    }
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
    case 'release-check': {
      const G = require(path.join(ROOT, 'lib', 'releasegate.cjs'));
      console.log('release gate: every check must pass before packaging');
      const r = G.check({ log: (l) => console.log('  ' + l) });
      console.log(r.ok ? 'release gate passed' : 'release gate FAILED');
      process.exit(r.ok ? 0 : 1);
    }
    case 'doctor': {
      const live = require(path.join(ROOT, 'lib', 'live.cjs'));
      console.log('doctor: .env at ' + (live.findEnvFile() || 'NOT FOUND'));
      return;
    }
    case 'help': case '-h': case '--help': default: console.log(HELP); process.exit(cmd === 'help' || cmd === '-h' || cmd === '--help' ? 0 : 2);
  }
})();
