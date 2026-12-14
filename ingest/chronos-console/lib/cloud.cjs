'use strict';
// Chronos on a free cloud server (Oracle Cloud Always Free): `chronos cloud script` prints deploy/cloud/bootstrap.sh
// (the one script you paste into the new VM), `chronos cloud check` runs on that VM and reports, each with a written
// fix: the engine service comes back after a reboot, the role is primary, automatic updates are on, disk / RAM / swap,
// clock sync, your nodes and release service reachable from it, no inbound port open, a trade signer, the idle rule.
// Read-only: it changes nothing and never reads a secret's value (only whether the .env exists and its mode).
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'deploy', 'cloud', 'bootstrap.sh');
const UNIT = 'chronos-engine.service';
const GB = 1024 ** 3;

/** the marker bootstrap.sh leaves in the chronos user's home: this engine is a cloud server installed from releases */
const markerFile = (home = os.homedir()) => path.join(home, '.chronos', 'cloud-vm');
function isCloudVm({ home } = {}) { try { return fs.statSync(markerFile(home)).isFile(); } catch (_) { return false; } }

function script() { return fs.readFileSync(SCRIPT, 'utf8'); }

/** /proc/meminfo → { memTotal, swapTotal } in bytes */
function meminfo(text) {
  const kb = (k) => { const m = String(text || '').match(new RegExp('^' + k + ':\\s+(\\d+)\\s*kB', 'm')); return m ? Number(m[1]) * 1024 : null; };
  return { memTotal: kb('MemTotal'), swapTotal: kb('SwapTotal') };
}

/** TCP ports listening on a non-loopback address, from /proc/net/tcp and tcp6 (state 0A = LISTEN) */
function listeningPorts(tcp4 = '', tcp6 = '') {
  const out = new Set();
  for (const [text, v6] of [[tcp4, false], [tcp6, true]]) {
    for (const line of String(text).split('\n').slice(1)) {
      const f = line.trim().split(/\s+/); if (f.length < 4 || f[3].toUpperCase() !== '0A') continue;
      const [addr, portHex] = f[1].split(':'); const port = parseInt(portHex, 16);
      // the kernel writes each 32-bit word little-endian: 127.x.x.x ends in 7F; ::1 and ::ffff:127.x.x.x likewise
      const loop = v6 ? /^0{24}01000000$/i.test(addr) || /^0{16}FFFF0000[0-9A-F]{6}7F$/i.test(addr) : /^[0-9A-F]{6}7F$/i.test(addr);
      if (!loop) out.add(port);
    }
  }
  return [...out].sort((a, b) => a - b);
}

const pass = (id, name, detail) => ({ id, name, status: 'pass', detail, fix: '' });
const warn = (id, name, detail, fix) => ({ id, name, status: 'warn', detail, fix });
const fail = (id, name, detail, fix) => ({ id, name, status: 'fail', detail, fix });

const BRING_ENV = 'bring your .env over (docs/OPERATIONS.md → Run Chronos on a free cloud server, step 6): on the VM run chronos env restore --from <phone> (your encrypted Drive backup), or copy it with scp and install it with mode 600; then chronos service restart';

/**
 * Every check, from injected facts (tests pass their own; realDeps() reads this machine). Each → { id, name, status:
 * pass | warn | fail, detail, fix }. A fail is something that stops the VM from working as your always-on primary.
 */
async function check(d) {
  const out = [];
  // 1. the service manager brings PM2 (and the engine) back after a reboot
  const en = d.systemctl(['is-enabled', UNIT]); const ac = d.systemctl(['is-active', UNIT]);
  if (en === null) out.push(fail('systemd', 'starts after a reboot', 'systemctl not available here (this check is for the cloud server)', 'run this on the VM set up by deploy/cloud/bootstrap.sh'));
  else if (en !== 'enabled') out.push(fail('systemd', 'starts after a reboot', `${UNIT} is ${en || 'not installed'}`, 'run the bootstrap again: sudo sh /usr/local/sbin/chronos-bootstrap (it installs and enables the unit; safe to run twice)'));
  else if (ac !== 'active') out.push(fail('systemd', 'starts after a reboot', `${UNIT} is enabled but ${ac || 'not active'}`, `sudo systemctl restart ${UNIT}; if it stays down: journalctl -u ${UNIT} -n 50`));
  else out.push(pass('systemd', 'starts after a reboot', `${UNIT} enabled and active (Restart=always)`));
  // 2. the engine itself, under PM2, saved in PM2's list (pm2 resurrect at boot brings back what was saved)
  const s = d.service();
  if (!s.pm2) out.push(fail('engine', 'engine running', 'PM2 not found', 'sudo npm install -g pm2, then run the bootstrap again'));
  else if (s.stopped) out.push(warn('engine', 'engine running', 'stopped on purpose (chronos service stop): it stays stopped after a reboot too', 'chronos service start'));
  else if (!s.installed) out.push(fail('engine', 'engine running', 'the engine is not in PM2', 'chronos service install (it also saves PM2\'s list for the next boot)'));
  else if (s.status !== 'online') out.push(fail('engine', 'engine running', `PM2 reports it ${s.status}${s.restarts ? ` · ${s.restarts} restarts` : ''}`, `chronos service logs shows why; with no .env yet: ${BRING_ENV}`));
  else out.push(pass('engine', 'engine running', `online under PM2${s.restarts ? ` · ${s.restarts} restarts` : ''}`));
  if (s.pm2 && s.installed && !d.dumpHasEngine()) out.push(fail('pm2-saved', 'in PM2\'s saved list', 'pm2 resurrect at boot would not bring it back', 'chronos service install (runs pm2 save)'));
  const hb = d.heartbeatAgeMs();
  if (hb === null) out.push(warn('heartbeat', 'engine heartbeat', 'no engine state yet', `wait a minute after it starts; if it never comes: chronos service logs (no .env yet? ${BRING_ENV})`));
  else if (hb > 5 * 60000) out.push(fail('heartbeat', 'engine heartbeat', `last heartbeat ${Math.round(hb / 60000)} min ago`, 'chronos service logs; your phones take over as primary after 10 silent minutes'));
  else out.push(pass('heartbeat', 'engine heartbeat', `${Math.round(hb / 1000)} s ago (your portal shows it under Devices / heartbeats)`));
  // 3. role primary, set on purpose (no file also reads primary, but the bootstrap writes it)
  if (!d.roleFileExists()) out.push(warn('role', 'role primary', 'no role set (reads as primary by default)', 'chronos role primary   (and on each phone: chronos role standby)'));
  else if (d.role() !== 'primary') out.push(fail('role', 'role primary', `this server is ${d.role()}`, 'chronos role primary   (and on each phone: chronos role standby)'));
  else out.push(pass('role', 'role primary', 'primary: your phones stand by and take over within 10 minutes if this server goes silent'));
  // 4. automatic updates: on, and this engine is allowed to install them (cloud marker, approved device key)
  const au = String(d.get('CHRONOS_AUTO_UPDATE') || 'on');
  if (au === 'off') out.push(fail('autoupdate', 'automatic updates', 'CHRONOS_AUTO_UPDATE=off: only notified', 'chronos set CHRONOS_AUTO_UPDATE on'));
  else if (!d.cloudVm()) out.push(fail('autoupdate', 'automatic updates', 'no cloud marker (~/.chronos/cloud-vm): this engine would only notify', 'run the bootstrap again: sudo sh /usr/local/sbin/chronos-bootstrap'));
  else if (!d.deviceKey()) out.push(fail('autoupdate', 'automatic updates', 'this server has no device key: it cannot ask your release service', 'chronos device, then approve its pairing code in your portal → Devices'));
  else out.push(pass('autoupdate', 'automatic updates', 'on: newer releases install by themselves within an hour (sha256-verified)'));
  // 5. the .env: present and private (values never read here)
  const ef = d.envFile();
  if (!ef.exists) out.push(fail('env', '.env', 'no .env yet: the engine has no nodes or keys', BRING_ENV));
  else if ((ef.mode & 0o077) !== 0) out.push(fail('env', '.env', `${ef.path} is mode ${(ef.mode & 0o777).toString(8)} (others can read it)`, `chmod 600 ${ef.path}`));
  else if (!ef.hasNode) out.push(fail('env', '.env', `${ef.path} has no node url (ARB_RPC_URL)`, BRING_ENV));
  else out.push(pass('env', '.env', `${ef.path} · mode 600`));
  // 6. disk, RAM, swap
  const free = d.diskFree();
  if (free === null) out.push(warn('disk', 'disk space', 'could not read free space', 'df -h'));
  else if (free < 0.5 * GB) out.push(fail('disk', 'disk space', `${(free / GB).toFixed(2)} GB free`, 'pm2 flush; sudo journalctl --vacuum-size=100M; sudo apt-get clean (or grow the boot volume in the Oracle console: Always Free includes 200 GB)'));
  else if (free < 2 * GB) out.push(warn('disk', 'disk space', `${(free / GB).toFixed(1)} GB free`, 'pm2 flush; sudo journalctl --vacuum-size=100M; sudo apt-get clean'));
  else out.push(pass('disk', 'disk space', `${(free / GB).toFixed(1)} GB free`));
  const m = d.memory();
  if (m.memTotal !== null && m.memTotal < 2 * GB && !(m.swapTotal > 0)) out.push(fail('memory', 'RAM and swap', `${(m.memTotal / GB).toFixed(1)} GB RAM and no swap: the engine can be killed for memory`, 'run the bootstrap again (it adds a 2 GB /swapfile when RAM is under 2 GB)'));
  else out.push(pass('memory', 'RAM and swap', `${m.memTotal === null ? '?' : (m.memTotal / GB).toFixed(1)} GB RAM · ${m.swapTotal ? (m.swapTotal / GB).toFixed(1) + ' GB swap' : 'no swap (not needed with 2 GB or more)'}`));
  // 7. clock: signatures to your portal carry a timestamp the server accepts within 60 s
  const ntp = d.timedatectl();
  if (ntp === null) out.push(warn('clock', 'clock synchronised', 'timedatectl not available', 'install chrony or systemd-timesyncd'));
  else if (ntp !== 'yes') out.push(fail('clock', 'clock synchronised', 'NTP not synchronised: your release service refuses signatures more than 60 s off', 'sudo timedatectl set-ntp true; then: timedatectl timesync-status'));
  else out.push(pass('clock', 'clock synchronised', 'NTP synchronised'));
  // 8. outbound: every configured node, and the release service (the server only makes outbound connections)
  const nodes = await d.probeNodes();
  if (!nodes.length) out.push(fail('nodes', 'nodes reachable', 'no node url in the .env', BRING_ENV));
  for (const n of nodes) out.push(n.ok ? pass('node:' + n.key, `node ${n.key}`, `${n.detail}${n.ms !== undefined ? ' · ' + n.ms + ' ms' : ''}`) : fail('node:' + n.key, `node ${n.key}`, n.detail, 'check the url and key in the .env (chronos set ' + n.key + '); the Oracle VCN default egress rule allows all outbound traffic: if you changed it, allow TCP 443 out'));
  let dv = null; try { dv = await d.deviceStatus(); } catch (e) { dv = { error: e }; }
  if (dv.error) out.push(fail('release', 'release service', dv.error.status === 403 ? 'this server is not enrolled' : 'not reachable: ' + String(dv.error.message || dv.error).slice(0, 80), dv.error.status === 403 ? 'chronos device, then approve the pairing code in your portal → Devices' : 'check outbound HTTPS (TCP 443) and DNS: curl -sI https://supabase.com'));
  else if (dv.status !== 'approved') out.push(fail('release', 'release service', `device ${dv.status} (pairing code ${dv.code})`, 'approve this pairing code in your portal → Devices'));
  else out.push(pass('release', 'release service', `approved · pairing code ${dv.code}`));
  // 9. no inbound port: Chronos only connects out (SSH stays for you)
  const open = d.listening().filter((p) => p !== 22);
  if (open.length) out.push(warn('inbound', 'no inbound ports', `listening on ${open.join(', ')} (all addresses)`, `Chronos needs none open: find the program with sudo ss -ltnp 'sport = :${open[0]}' and stop it; keep the Oracle security list at SSH (22) only`));
  else out.push(pass('inbound', 'no inbound ports', 'only SSH (22) listens on a public address; Chronos connects out only'));
  // 10. a trade signer: the primary is the only device that sends
  if (d.get('CHRONOS_EXECUTOR_KMS_KEY') || d.executorKeystore()) out.push(pass('signer', 'trade signer', d.get('CHRONOS_EXECUTOR_KMS_KEY') ? 'Cloud KMS key set' : 'executor keystore present (chronos executor unlock after each restart)'));
  else out.push(warn('signer', 'trade signer', 'none on this server: as primary it scans, but only the primary sends, so no trade is sent while it leads', 'you decide: import your executor key here yourself (chronos executor import, then chronos executor unlock), or keep the phone that holds it as primary (chronos role primary there, chronos role standby here)'));
  // 11. Oracle's idle rule (Always Free instances idle for 7 days may be reclaimed)
  const la = d.load(); const cores = d.cores();
  const busy = cores ? la / cores : null;
  if (busy !== null && busy < 0.2) out.push(warn('idle', 'Oracle idle rule', `load ${la.toFixed(2)} on ${cores} core(s) (${Math.round(busy * 100)}% busy over 15 min)`, 'Oracle may reclaim an Always Free instance whose CPU (95th percentile), network and, on A1, memory all stay under 20% for 7 days. Chronos scans all the time but may stay under 20% on 2 A1 cores: watch the instance metrics in the Oracle console; a smaller shape (1 OCPU) or E2.1.Micro raises the share; upgrading the account to Pay As You Go keeps Always Free resources at $0 (check Oracle\'s current terms)'));
  else out.push(pass('idle', 'Oracle idle rule', busy === null ? 'load unknown' : `load ${la.toFixed(2)} on ${cores} core(s) (${Math.round(busy * 100)}% over 15 min)`));
  return out;
}

/** the facts check() reads, from this machine */
function realDeps() {
  const { spawnSync } = require('child_process');
  const live = require('./live.cjs'); const SV = require('./service.cjs'); const LS = require('./livestate.cjs');
  const envFile = live.findEnvFile();
  const env = envFile ? require('./config.cjs').parseEnvFile(envFile) : {};
  const get = (k) => (process.env[k] !== undefined ? process.env[k] : env[k]);
  const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 15000 }); return r.error ? null : String(r.stdout || '').trim(); };
  const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return ''; } };
  return {
    get,
    systemctl: (args) => run('systemctl', args),
    service: () => SV.status(),
    dumpHasEngine: () => read(path.join(SV.pm2Home(), 'dump.pm2')).includes(SV.NAME),
    heartbeatAgeMs: () => { const s = LS.read(live.DATA); return s.ok && s.state.heartbeat ? Date.now() - s.state.heartbeat : null; },
    roleFileExists: () => fs.existsSync(require('./roles.cjs').FILE()),
    role: () => require('./roles.cjs').read(),
    cloudVm: () => isCloudVm(),
    deviceKey: () => fs.existsSync(require('./device.cjs').KEYFILE),
    envFile: () => { if (!envFile) return { exists: false, path: live.defaultEnvFile() }; const st = fs.statSync(envFile); return { exists: true, path: envFile, mode: st.mode, hasNode: !!(get('ARB_RPC_URL') || get('RPC_URL') || get('ARBITRUM_RPC_URL')) }; },
    diskFree: () => { try { const s = fs.statfsSync(os.homedir()); return s.bavail * s.bsize; } catch (_) { return null; } },
    memory: () => meminfo(read('/proc/meminfo')),
    timedatectl: () => run('timedatectl', ['show', '-p', 'NTPSynchronized', '--value']),
    probeNodes: () => require('./system.cjs').probeNodes(envFile),
    deviceStatus: () => require('./device.cjs').status(),
    listening: () => listeningPorts(read('/proc/net/tcp'), read('/proc/net/tcp6')),
    executorKeystore: () => fs.existsSync(path.join(live.DATA, 'keystore', 'executor.json')),
    load: () => os.loadavg()[2],
    cores: () => os.cpus().length,
  };
}

/** chronos cloud script | check → exit code */
async function main({ sub, log = console.log, deps } = {}) {
  if (sub === 'script') { process.stdout.write(script()); return 0; }
  if (sub === 'check') {
    log('\n◆ CHRONOS cloud check — this server as your always-on primary (read-only)\n');
    const r = await check(deps || realDeps());
    const mark = { pass: '✓', warn: '!', fail: '✗' };
    for (const c of r) log(`  ${mark[c.status]} ${c.name.padEnd(24)} ${c.detail}${c.fix ? `\n      fix: ${c.fix}` : ''}`);
    const n = (st) => r.filter((c) => c.status === st).length;
    log(`\n  ${n('pass')} pass · ${n('warn')} to look at · ${n('fail')} to fix\n`);
    return n('fail') ? 1 : 0;
  }
  log('usage: chronos cloud script   (prints the bootstrap for a new Oracle Always Free VM: paste it as its cloud-init script)\n       chronos cloud check    (on that VM: service, role, updates, disk/RAM/swap, clock, nodes, each with its fix)');
  return 2;
}

module.exports = { main, check, realDeps, script, isCloudVm, markerFile, meminfo, listeningPorts, SCRIPT, UNIT };
