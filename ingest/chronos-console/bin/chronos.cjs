#!/usr/bin/env node
'use strict';
// chronos - one command for the whole console.
const path = require('path');
const ROOT = path.join(__dirname, '..');
const [cmd = 'console', ...rest] = process.argv.slice(2);
const run = (file, args = []) => { process.argv = [process.argv[0], path.join(ROOT, file), ...args]; require(path.join(ROOT, file)); };
const HELP = `
  CHRONOS 2.9.21 - flash-loan arbitrage engine for Arbitrum One (shadow test first; live only when your rules are met)

  First run (Termux):  chronos setup
  Every day:           chronos console        interactive TUI (engine, money route, health, docs)
  Hands-free:          chronos daemon         background engine (shadow first, live only if you allow)

  Engine:
  chronos scan [--plan]       one market scan (shadow; shows the routes it would take, sends nothing)  [ --plan: print the
                                  engine plan first (pools, quotes, budget) and exit; nothing is read from the chain ]
  chronos measure             rolling baseline: pass rate, quote counts, RPC usage per provider
  chronos tune small-trades | undo
  chronos autopilot           the builder: improves the engine toward profit inside the VP's safe ranges
  chronos v2probe [--plan]     pool-direct (V2/pool) probe: the prices your Balancer/Morpho/V4 flash loans would get
  chronos foresight           near-miss cycles (lost by <1%) and the fee that would flip each one
  chronos realized            realized vs quoted: every live winner re-checked against the chain at its block
  chronos liquidation         Aave liquidation surface (who could be liquidated, what discount it pays)

  Money and chain:
  chronos deploy [--plan] [--v2]
                              your contract on Arbitrum One, set up for the engine [ --plan: every send it WOULD make,
                                  withUSD costs at this block's fee; sends nothing ]  [ --v2: contract v2 ]
  chronos payout              sweep profits to your payout address (shows the exact transaction, sends only on YES)
  chronos balances            wallet balances (second source confirms; never from one node alone)
  chronos cost                what running costs per scan (RPC bills, Infura credits)
  chronos executor import | unlock | lock | status
                              your HSM executor key (import once, use locked; the phone never holds a live key)

  Releases (your devices only):
  chronos publish [F]         pack this console and offer it to your devices (approved ones fetch the verified file)
  chronos update              newest approved release for THIS device: verify, install, restart
  chronos release-check       every gate a version must pass before it can be packaged (nothing skipped)
                              [ --record-deployed: record what the server runs right now, then continue ]
  chronos device              this device's status and pairing code (portal Devices approves it)
  chronos enroll NAME         enroll a second device by name (shows its pairing code; approve it in the portal)

  Safety and truth:
  chronos doctor              .env present, keys valid, node reachable, contracts readable (read-only)
  chronos verify              every code file matches the sealed release (any change fails loudly)
  chronos seal                seal this copy (records every file); lock hardens, unlock re-opens for an update
  chronos keys                every secret, tested where the service allows; typed hidden, never shown or logged
  chronos keys inject         scan the workspace for keys already on your machine and import them (yunimport)
  chronos set KEY             set one key or setting (asks, tests, saves; restarts the engine unless NO_RESTART)
  chronos setup               guided first run: asks, tests and saves every key and setting (nothing leaves the phone)

  Watching:
  chronos alert               alert wiring (webhook, heartbeat, daily report, escalation)
  chronos watchdog            engine heartbeat: restarts a silent engine, pages you when it cannot
  chronos research            competitors, venues, routers: what changed, what it means for the engine
  chronos insights            the 24 h path to profit across your engines (closest routes, what stops them)
  chronos company             your VP: the departments, what each watches, what the VP may change
  chronos team                agents: who does what, who is busy, who is stuck
  chronos session [close]     your conversations with the builder, kept per session
  chronos milestones          every profit milestone and the next one
  chronos success             the success record: money in, milestones hit, the road so far
  chronos handoff             where the work stands (writes HANDOFF.md: resume anywhere with one read)
  chronos handoff-report      the agent's report of the last work session (what moved, what is next)
  chronos narrate             the story so far: what was built, what was learned, what is next
  chronos mirror              the console's own code, explained (what each file does, where money moves)
  chronos indicators          every signal the engine watches, with its current verdict
  chronos agents              every agent: what it does, when it runs, what it costs
  chronos assist              help with anything in the console (finds the command or doc for it)
  chronos sync                pull other machines' work into this one (laptop, cloud), or push this one's out
  chronos resolver            every problem the console fixes itself, and what you do when it cannot

  chronos test                full suite (everything must pass; nothing is skipped silently)
  chronos docs [--check]      rewrite the generated docs (settings, commands, schema); --check only reports drift
  chronos console [--say TEXT] the TUI once (default) or speak one command to it and exit
  chronos help                this help

  Sends happen only in: engine LIVE mode (your HSM key), chronos deploy, chronos payout.
  and chronos payout. Nothing else sends, quotes, or touches your money.
`;
// The console refuses to start when a raw owner key sits in Secrets (it works with a keystore, a hardware wallet,
// or a key you type for one command); the engine and its tests run with wallet keys scrubbed.
require(path.join(ROOT, 'lib', 'strict.cjs')).installGlobalGuards({ allowSpawn: process.argv[2] === 'test' ? undefined : undefined });
try {
  const bad = require(path.join(ROOT, 'lib', 'strict.cjs')).findRawKeys(process.env).filter((k) => /WALLET_PRIVATE_KEY|MNEMONIC|SEED_PHRASE|^SEED$/.test(k));
  if (bad.length) throw new Error(`refusing to run: raw signing key in Secrets: ${bad.join(', ')}. Remove it (Settings → Secrets) and use a keystore / hardware wallet, or type the key for one command only (never stored).`);
} catch (e) { if (['deploy', 'payout', 'executor', 'owner'].includes(cmd)) { console.log('refusing: raw signing key present (nothing was sent)'); process.exit(78); } else if (e.message && e.message.startsWith('refusing')) { console.log(e.message + ' (nothing was sent)'); process.exit(78); } }
(async () => {
  switch (cmd) {
    case 'console': case 'ui': case 'dash': return require(path.join(ROOT, 'tui', 'app.cjs')).main(rest.includes('--say') ? rest.slice(rest.indexOf('--say') + 1).join(' ') : null);
    case 'scan': return run('scan.cjs', rest);
    case 'measure': return run('measure.cjs', rest);
    case 'registry': return run('registry_audit.cjs', rest);
    case 'calibrate': return run('calibrate_gas.cjs', rest);
    case 'tune': return run('lib/tune.cjs', rest);
    case 'foresight': return run('lib/foresight.cjs', rest);
    case 'realized': return run('lib/realized.cjs', rest);
    case 'liquidations': case 'liquidation': return run('lib/liquidations.cjs', rest);
    case 'research': return run('lib/research.cjs', rest);
    case 'insights': return run('lib/insights.cjs', rest);
    case 'alert': case 'alerts': return run('lib/alerts.cjs', rest);
    case 'watchdog': return run('lib/watchdog.cjs', rest);
    case 'narrate': return run('lib/narrate.cjs', rest);
    case 'milestones': return run('lib/milestones.cjs', rest);
    case 'success': return run('lib/success.cjs', rest);
    case 'handoff': return run('lib/handoff.cjs', rest);
    case 'handoff-report': return run('lib/handoffreport.cjs', rest);
    case 'mirror': return run('lib/mirror.cjs', rest);
    case 'indicators': return run('lib/indicators.cjs', rest);
    case 'agents': return run('lib/agents.cjs', rest);
    case 'assist': return run('lib/assist.cjs', rest);
    case 'resolver': return run('lib/resolver.cjs', rest);
    case 'company': return run('lib/company.cjs', rest);
    case 'team': return run('lib/team.cjs', rest);
    case 'session': return run('lib/session.cjs', rest);
    case 'sync': return run('lib/sync.cjs', rest);
    case 'keys': return run('lib/keys.cjs', rest);
    case 'set': return run('lib/set.cjs', rest);
    case 'setup': return run('lib/setup.cjs', rest);
    case 'deploy': return run('lib/deploycmd.cjs', rest);
    case 'payout': return run('lib/payout.cjs', rest);
    case 'executor': return run('lib/executor.cjs', rest);
    case 'owner': return run('lib/executor.cjs', ['owner', ...rest]);
    case 'doctor': return run('lib/doctor.cjs', rest);
    case 'seal': return run('lib/seal.cjs', rest);
    case 'daemon': return run('lib/daemon.cjs', rest);
    case 'autopilot': return run('lib/autopilot.cjs', rest);
    case 'v2probe': return run('lib/v2probe.cjs', rest);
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
    case 'enroll': {
      const DV = require(path.join(ROOT, 'lib', 'device.cjs'));
      try { const s = await DV.enroll(rest[0]); console.log(`device ${rest[0]}: ${s.status} - pairing code ${s.code}`); } catch (e) { console.log('enroll error: ' + e.message); process.exit(1); }
      return;
    }
    case 'verify': {
      const I = require(path.join(ROOT, 'lib', 'integrity.cjs'));
      const v = I.verify(); console.log(v.ok ? `integrity OK: ${v.count} files` : 'integrity FAILED'); process.exit(v.ok ? 0 : 1);
      return;
    }
    case 'docs': {
      const D = require(path.join(ROOT, 'lib', 'docs.cjs'));
      if (rest.includes('--check')) { const p = D.check(); process.exit(p.length ? 1 : 0); }
      const ch = D.write(); console.log(ch.length ? 'updated ' + ch.join(', ') : 'already up to date'); process.exit(0);
    }
    case 'release-check': {
      const G = require(path.join(ROOT, 'lib', 'releasegate.cjs'));
      console.log('release gate: every check must pass before packaging');
      if (rest.includes('--record-deployed')) { const f = G.recordDeployed(); console.log(`recorded deployment state (${Object.keys(f.functions).length} functions)`); process.exit(0); }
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
