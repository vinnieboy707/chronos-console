'use strict';
// chronos env backup | restore: your .env encrypted on Google Drive (the commands; lib/envbackup.cjs does the work).
// One file per device plus an optional shared common.env.enc (lib/envbackup.cjs). Passphrases are typed hidden; only key names and counts are ever shown; restore
// writes nothing until you type YES, and keeps a backup of the file it replaces.
const fs = require('fs');
const path = require('path');
const EB = require('../lib/envbackup.cjs');

const USAGE = 'usage: chronos env backup [--common] [--new-passphrase] | chronos env backup --auto on|off | chronos env restore [--from DEVICE] [--list] [--prev] [--no-common]';

/** --from H8S8 matches a backup named H8S8 or localhost-H8S8 (case does not matter) */
function resolveName(from, names) {
  const f = String(from).toLowerCase();
  const exact = names.find((n) => n.toLowerCase() === f); if (exact) return exact;
  const tail = names.filter((n) => n.toLowerCase().endsWith('-' + f));
  return tail.length === 1 ? tail[0] : null;
}

/**
 * d: { sub: 'backup' | 'restore', args, envFile, home, device, P, log, drive (tests; else made from the setting),
 *      setEnv(key, value), tty } → exit code
 */
function run(d) {
  return new Promise((resolve) => { resolve(runNow(d)); }); // a throw below rejects, as before
}
function runNow(d) {
  const log = d.log; const args = d.args || []; const has = (f) => args.includes(f); const opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
  const env = d.envFile ? require('../lib/config.cjs').parseEnvFile(d.envFile) : {}; const get = (k) => env[k];
  const device = EB.safeName(d.device || EB.deviceName());
  const drive = d.drive || EB.createDrive({ folder: EB.folderOf(get) });
  if (d.sub === 'backup') return backup(d, { log, has, opt, get, device, drive });
  if (d.sub === 'restore') return restore(d, { log, has, opt, device, drive });
  log(USAGE); return 2;
}

async function backup(d, { log, has, opt, get, device, drive }) {
  if (has('--auto')) {
    const v = opt('--auto'); if (!['on', 'off'].includes(v)) { log('usage: chronos env backup --auto on|off'); return 2; }
    d.setEnv('CHRONOS_ENV_BACKUP', v);
    let k = null; try { k = EB.loadKey({ home: d.home }); } catch (e) { log('✗ ' + e.message); return 1; }
    log(v === 'on' ? (k ? '✓ auto-backup on: the engine saves this device\'s .env encrypted within a minute of a change' : '✓ auto-backup on, but this device has no backup key yet: run chronos env backup once (asks the passphrase), then it runs by itself') : '✓ auto-backup off: back up with chronos env backup when you want');
    return 0;
  }
  const { entries } = EB.readEntries(d.envFile);
  if (!Object.keys(entries).length) { log(`Nothing to back up: ${d.envFile || 'no .env found'} has no settings. Fix: chronos setup`); return 1; }
  let k = null; try { k = has('--new-passphrase') ? null : EB.loadKey({ home: d.home }); } catch (e) { log('✗ ' + e.message); return 1; }
  if (!k) {
    if (!d.tty) { log('chronos env backup asks the passphrase at a hidden prompt the first time: run it in a terminal.'); return 2; }
    const KS = require('../lib/keystore.cjs');
    // an existing backup on Drive: this device uses the same passphrase (and salt), so one passphrase opens them all
    let other = null;
    if (!has('--new-passphrase')) {
      const tmp = EB.tmpDir({ home: d.home });
      try { const dl = await drive.download(tmp); if (!dl.ok) { log('✗ Drive: ' + dl.why); return 1; } other = EB.readHeaders(dl.files).find((x) => x.header && !x.prev) || null; }
      finally { EB.cleanTmp(tmp); }
    }
    const p1 = await d.P.secret(other ? `Passphrase for your env backups (the one you used on ${other.header.madeOn})` : `New passphrase for your env backups (at least ${KS.MIN_PASS} characters; a few words is best)`, 'hidden · asked once on this device');
    const p2 = p1 ? await d.P.secret('Same passphrase again', 'hidden') : null;
    if (!p1 || p1 !== p2) { log(p1 ? 'The two passphrases differ: nothing saved.' : 'Cancelled: nothing saved.'); return 1; }
    const bad = KS.passOk(p1); if (bad) { log('Not saved: ' + bad); return 1; }
    k = EB.deriveKey(p1, other ? Buffer.from(other.header.salt, 'base64') : undefined);
    if (other && k.kcv !== other.header.kcv) { log(`✗ This passphrase is not the one your backup of ${other.header.madeOn} uses: nothing saved. Fix: type that passphrase, or chronos env backup --new-passphrase to give this device its own (restoring it then needs that one)`); return 1; }
    const f = EB.saveKey(k, { home: d.home });
    log(`✓ key kept on this device in ${f} (600): later backups, and the engine's automatic ones, need no passphrase. Restoring on another device asks for it.`);
    if (!get('CHRONOS_ENV_BACKUP')) { d.setEnv('CHRONOS_ENV_BACKUP', 'on'); log('  auto-backup turned on (the engine saves a change within a minute): chronos env backup --auto off to stop'); }
  }
  const kind = has('--common') ? 'common' : 'device';
  log(`◆ encrypting ${kind === 'common' ? 'the settings your devices share (common.env.enc)' : `this device's .env (${device}.env.enc)`} and saving it to ${drive.base} …`);
  const r = await EB.backupNow({ envFile: d.envFile, home: d.home, drive, device, kind, k });
  if (!r.ok) { log('✗ not saved: ' + r.why); return 1; }
  log(`✓ ${r.keys} keys saved encrypted to ${drive.base}/${r.name}${r.prevKept ? ' (the copy before kept as ' + r.name + '.prev)' : ''} · values never leave this device in plaintext`);
  if (r.left.length) log(`  left out (private keys never leave this device): ${r.left.join(', ')}`);
  if (kind === 'common') log(`  per-device keys were left out of common.env.enc (${EB.PER_DEVICE.slice(0, 4).join(', ')}, sizes, paths …): each device's own file keeps them`);
  return 0;
}

async function restore(d, { log, has, opt, device, drive }) {
  const tmp = EB.tmpDir({ home: d.home });
  try {
    const dl = await drive.download(tmp);
    if (!dl.ok) { log('✗ Drive: ' + dl.why); return 1; }
    const all = EB.readHeaders(dl.files);
    if (!all.length) { log(`No env backups in ${drive.base} yet. Fix: on the device that has your .env, chronos env backup`); return 1; }
    const devices = all.filter((x) => !x.prev && x.name !== 'common').map((x) => x.name);
    if (has('--list')) {
      log(`◆ env backups in ${drive.base} (values are never shown)`);
      for (const x of all) log(x.header ? `  ${(x.name + (x.prev ? ' (previous copy)' : '')).padEnd(32)} ${x.header.kind === 'common' ? 'shared settings' : 'device'.padEnd(15)} ${new Date(x.header.at).toLocaleString()} · ${x.header.keys} keys · made on ${x.header.madeOn}${x.header.device !== x.name ? ' (stored under another name: refused on restore)' : ''}${x.name === device ? '  ← this device' : ''}` : `  ${x.name.padEnd(32)} not a Chronos env backup (${x.bad})`);
      return 0;
    }
    const prev = has('--prev');
    let name = device;
    if (has('--from')) { const f = opt('--from'); name = f ? resolveName(f, devices) : null; if (!name) { log(`✗ no backup named ${f || '(missing)'} in ${drive.base}. Backups there: ${devices.join(', ') || 'none'}. Fix: chronos env restore --list`); return 1; } }
    const own = all.find((x) => x.name === name && x.prev === prev) || null;
    const common = has('--no-common') ? null : all.find((x) => x.name === 'common' && x.prev === prev) || null;
    if (!own && !common) { log(`✗ no backup for this device (${device}) in ${drive.base}. Backups there: ${devices.join(', ') || 'none'}. Fix: chronos env restore --from <one of them>`); return 1; }
    if (!own) log(`  no backup of this device (${device}) yet: restoring the shared settings (common.env.enc) only. Another device's own: chronos env restore --from NAME`);
    // a file stored under one device's name but made on another (renamed or copied) is refused
    for (const x of [own, common].filter(Boolean)) {
      if (!x.header) { log(`✗ ${path.basename(x.file)} is not a Chronos env backup (${x.bad}): refused. Fix: chronos env backup on the device it belongs to`); return 1; }
      const want = x === common ? 'common' : name;
      if ((x === common ? x.header.kind !== 'common' : x.header.kind !== 'device') || x.header.device !== want) {
        log(x === common ? `✗ common.env.enc is not a shared-settings backup (made as ${x.header.device}): refused. Fix: chronos env backup --common on a device you trust`
          : has('--from') ? `✗ ${path.basename(x.file)} was made on ${x.header.device}, not ${name} (renamed or copied): refused. Fix: on ${x.header.device}, chronos env backup; then chronos env restore --from ${x.header.device}`
            : `✗ ${path.basename(x.file)} was made on another device (${x.header.device}), not this one (${device}): refused. Fix: chronos env restore --from ${x.header.device} if you want that device's settings`);
        return 1;
      }
    }
    if (!d.tty) { log('chronos env restore asks the passphrase at a hidden prompt: run it in a terminal.'); return 2; }
    const opened = {};
    for (let i = 0; i < 3; i++) {
      const pass = await d.P.secret(`Passphrase for your env backups${own && own.header.madeOn !== device ? ` (made on ${own.header.madeOn})` : ''}`, 'hidden');
      if (!pass) { log('Cancelled: nothing written.'); return 1; }
      let wrong = false;
      for (const x of [common, own].filter(Boolean)) {
        if (opened[x.name]) continue;
        try { opened[x.name] = EB.open(fs.readFileSync(x.file, 'utf8'), { pass }); } catch (e) {
          if (e.code === 'pass') { wrong = true; log(`✗ wrong passphrase for ${path.basename(x.file)} (made on ${x.header.madeOn}). Fix: type the one you chose at its first chronos env backup${x === common ? ', or skip the shared file: --no-common' : ''}`); break; }
          log(e.code === 'tampered' ? `✗ ${path.basename(x.file)} was changed after it was made (its check failed): refused, nothing written. Fix: chronos env restore${has('--from') ? ' --from ' + name : ''} --prev (the copy before the last backup), or on ${x.header.madeOn}: chronos env backup${x === common ? ' --common' : ''}` : '✗ ' + e.message);
          return 1;
        }
      }
      if (!wrong) break;
    }
    if ((own && !opened[own.name]) || (common && !opened[common.name])) { log('Nothing written.'); return 1; }
    const commonE = common ? opened[common.name].entries : null; const ownE = own ? opened[own.name].entries : null;
    const merged = EB.merge(commonE, ownE);
    const current = EB.readEntries(d.envFile).entries;
    const x = EB.diff(current, merged);
    const tag = (k) => (ownE && k in ownE ? (name !== device && EB.perDevice(k) ? ` (per-device on ${name})` : '') : ' (shared, from common.env.enc)');
    log(`\n◆ restoring ${[common && `common.env.enc (${common.header.at})`, own && `${path.basename(own.file)} (${own.header.at}, made on ${own.header.madeOn})`].filter(Boolean).join(' + ')} into ${d.envFile}`);
    log('  names only; values are never shown');
    for (const k of x.add) log(`  + ${k} (new here)${tag(k)}`);
    for (const k of x.change) log(`  ~ ${k} (changed)${tag(k)}`);
    log(`  ${x.same} already the same${x.onlyHere.length ? ` · ${x.onlyHere.length} only in this .env, kept: ${x.onlyHere.join(', ')}` : ''}`);
    if (!x.add.length && !x.change.length) { log('✓ nothing to change: this .env already matches the backup'); return 0; }
    const a = await d.P.input(`Type YES (capitals) to write these ${x.add.length + x.change.length} keys into ${d.envFile}`);
    if (a !== 'YES') { log(a && a.toLowerCase() === 'yes' ? 'Not written: type YES in capitals. Nothing changed.' : 'Not written: nothing changed.'); return 1; }
    const w = EB.applyRestore(d.envFile, merged, x);
    log(`✓ ${w.written.length} keys written to ${d.envFile} (mode 600)${w.backup ? ` · the file before kept as ${w.backup}` : ''}${w.failed.length ? ` · not written: ${w.failed.join(', ')}` : ''}`);
    log('  a running engine picks them up by itself within a minute (it checks the .env and restarts)');
    return w.failed.length ? 1 : 0;
  } finally { EB.cleanTmp(tmp); }
}

module.exports = { run, resolveName, USAGE };
