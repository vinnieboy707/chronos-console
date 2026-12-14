'use strict';
// Your .env on every device, encrypted on Google Drive: one file per device, an optional shared one, restore.
// Each device keeps its own copy at gdrive:<CHRONOS_DRIVE_BACKUP_FOLDER, default Chronos/devices>/<device>.env.enc, plus an optional common.env.enc with
// the settings every device shares. Nothing in plaintext ever goes to Drive: scrypt (the settings bundle's parameters,
// lib/keystore.cjs) + AES-256-GCM, the header authenticated with the data, so a changed byte, a wrong passphrase or a
// file renamed to another device's name is refused. The passphrase is asked once; this device then keeps the derived
// key in ~/.chronos/env-backup.key (folder 700, file 600) so the engine can back up by itself (watch()) when the .env
// changes. Restoring always asks the passphrase. Values are never printed or logged: only key names and counts.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const MAGIC = 'chronos-env-backup/1';
const DEFAULT_FOLDER = 'Chronos/devices';
const COMMON = 'common';
const SCRYPT = { N: 1 << 15, r: 8, p: 1 }; // the settings bundle's KDF (lib/keystore.cjs kdf())
// a private key never leaves this device, not even encrypted (the same rule as chronos keys export)
const NEVER_PLAIN = /PRIVATE_KEY|MNEMONIC|SEED/;
/**
 * Naturally per-device: kept only in each device's own file, never in common.env.enc. Everything else (node urls,
 * API keys, wallet and contract addresses, alert hooks) is shared.
 */
const PER_DEVICE = [
  // this device's role, mode and signer
  'CHRONOS_ROLE_FILE', 'CHRONOS_MODE', 'CHRONOS_OWNER_SIGNER', 'CHRONOS_EXECUTOR_ADDRESS', 'CHRONOS_AGENT_MAX_TX_ETH', 'CHRONOS_ENV_BACKUP',
  // trade sizes and the tune values (chronos tune small-trades)
  'SIZE_LADDER_USD', 'SCREEN_SIZE_USD', 'MIN_NET_PROFIT_USD', 'FLOOR_GAS_MULT',
  // device paths and local ports
  'ENV_FILE', 'CHRONOS_WORKSPACE', 'CHRONOS_DATA_DIR', 'CHRONOS_VENUES_FILE', 'CHRONOS_DEVICE_KEY', 'CHRONOS_DEVICE_NAME', 'CHRONOS_WS', 'CHRONOS_IMPORT_FROM', 'CHRONOS_TGZ', 'CHRONOS_SETTINGS', 'CHRONOS_QUARANTINE_DIR', 'CHRONOS_WALLET_BRIDGE_PORT',
  // this phone's speech engine
  'CHRONOS_VOICE_ENGINE', 'CHRONOS_VOICE_LANG', 'CHRONOS_VOICE_REGION', 'CHRONOS_VOICE_VARIANT', 'CHRONOS_VOICE', 'CHRONOS_VOICE_RATE', 'CHRONOS_VOICE_PITCH', 'CHRONOS_NARRATE_SCAN_SEC',
];
const perDevice = (k) => PER_DEVICE.includes(k) || /(_DIR|_FILE|_PATH)$/.test(k);

// ── where things are ────────────────────────────────────────────────────────────────────────────────────────────
const homeDir = (o = {}) => path.join(o.home || os.homedir(), '.chronos');
const keyFileOf = (o = {}) => path.join(homeDir(o), 'env-backup.key');
const stateFileOf = (o = {}) => path.join(homeDir(o), 'env-backup.state.json');
function ensureHome(o = {}) { const d = homeDir(o); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); fs.chmodSync(d, 0o700); return d; }
/** a name safe for a Drive file: letters, digits, . _ - (the device name is not a secret) */
function safeName(n) { const s = String(n || 'device').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64) || 'device'; return s.toLowerCase() === COMMON ? s + '-device' : s; }
function deviceName() { try { return safeName(require('./device.cjs').engineName()); } catch (_) { return safeName(os.hostname()); } }
const fileName = (name, prev = false) => `${name}.env.enc${prev ? '.prev' : ''}`;
function folderOf(get) { const f = String((get && get('CHRONOS_DRIVE_BACKUP_FOLDER')) || DEFAULT_FOLDER).trim().replace(/^\/+|\/+$/g, ''); return f || DEFAULT_FOLDER; }

// ── crypto ──────────────────────────────────────────────────────────────────────────────────────────────────────
function kdf(pass, salt, p = SCRYPT) { return crypto.scryptSync(pass, salt, 32, { N: p.N, r: p.r, p: p.p, maxmem: 128 * p.N * p.r * 2 + 1024 * 1024 }); }
const kcvOf = (key) => crypto.createHmac('sha256', key).update('chronos-env-backup key check').digest('hex').slice(0, 32);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const keysHash = (entries) => sha256(Object.keys(entries).sort().join('\n'));
/** HMAC of the settings with this device's key: tells "changed since the last backup" without keeping any value */
const macOf = (key, entries) => crypto.createHmac('sha256', key).update(Object.keys(entries).sort().map((k) => `${k}=${entries[k]}`).join('\n')).digest('hex');

/** { key, salt, kcv } from a passphrase (a new salt, or the salt of an existing backup) */
function deriveKey(pass, salt = crypto.randomBytes(16), p = SCRYPT) { const key = kdf(pass, salt, p); return { key, salt, kcv: kcvOf(key) }; }

/** entries {KEY: value} → backup text. The header (kind, device, time, key count, key-list hash, KDF) is authenticated. */
function seal(entries, k, { kind = 'device', device, madeOn = device, at = new Date().toISOString() } = {}) {
  const iv = crypto.randomBytes(12);
  const header = JSON.stringify({ v: 1, kind, device: kind === COMMON ? COMMON : device, madeOn, at, keys: Object.keys(entries).length, keysSha256: keysHash(entries), kdf: { name: 'scrypt', ...SCRYPT }, salt: k.salt.toString('base64'), iv: iv.toString('base64'), kcv: k.kcv });
  const c = crypto.createCipheriv('aes-256-gcm', k.key, iv); c.setAAD(Buffer.from(header, 'utf8'));
  const data = Buffer.concat([c.update(JSON.stringify({ entries }), 'utf8'), c.final()]);
  return JSON.stringify({ magic: MAGIC, header, tag: c.getAuthTag().toString('base64'), data: data.toString('base64') }) + '\n';
}
/** the readable header (no passphrase: it holds no value), or throws 'not a Chronos env backup' */
function headerOf(text) {
  let b; try { b = JSON.parse(text); } catch (_) { throw new Error('not a Chronos env backup (not JSON)'); }
  if (!b || b.magic !== MAGIC || typeof b.header !== 'string') throw new Error('not a Chronos env backup');
  const h = JSON.parse(b.header);
  if (!h.kdf || h.kdf.name !== 'scrypt' || h.kdf.r !== 8 || h.kdf.p !== 1 || !(h.kdf.N >= 1 << 14 && h.kdf.N <= 1 << 16)) throw new Error('not a Chronos env backup (unknown key derivation)');
  return { h, b };
}
/**
 * backup text → { header, entries }. With { pass } or { key }. Fails closed with code 'pass' (wrong passphrase or key)
 * or 'tampered' (the passphrase is right but the file changed after it was made: the GCM tag does not match).
 */
function open(text, { pass, key } = {}) {
  const { h, b } = headerOf(text);
  const k = key || kdf(pass, Buffer.from(h.salt, 'base64'), h.kdf);
  if (kcvOf(k) !== h.kcv) throw Object.assign(new Error('wrong passphrase'), { code: 'pass', header: h });
  const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(h.iv, 'base64'));
  d.setAAD(Buffer.from(b.header, 'utf8')); d.setAuthTag(Buffer.from(b.tag, 'base64'));
  let plain; try { plain = Buffer.concat([d.update(Buffer.from(b.data, 'base64')), d.final()]).toString('utf8'); } catch (_) { throw Object.assign(new Error('the file was changed after it was made'), { code: 'tampered', header: h }); }
  const body = JSON.parse(plain);
  if (keysHash(body.entries) !== h.keysSha256) throw Object.assign(new Error('the file was changed after it was made'), { code: 'tampered', header: h });
  return { header: h, entries: body.entries };
}

// ── this device's key ───────────────────────────────────────────────────────────────────────────────────────────
function saveKey(k, o = {}) {
  ensureHome(o); const f = keyFileOf(o);
  if (fs.existsSync(f)) fs.renameSync(f, f + '.replaced-' + Date.now()); // never delete a key file
  fs.writeFileSync(f, JSON.stringify({ v: 1, salt: k.salt.toString('base64'), key: k.key.toString('base64'), kcv: k.kcv, at: new Date().toISOString() }) + '\n', { mode: 0o600 });
  fs.chmodSync(f, 0o600); return f;
}
/** → { key, salt, kcv } or null (none yet). A key file other users can read is refused (fix: chmod 600). */
function loadKey(o = {}) {
  const f = keyFileOf(o); let st; try { st = fs.statSync(f); } catch (_) { return null; }
  if (st.mode & 0o077) throw Object.assign(new Error(`${f} can be read by other users: refused. Fix: chmod 600 ${f}`), { code: 'mode' });
  const j = JSON.parse(fs.readFileSync(f, 'utf8')); const key = Buffer.from(j.key, 'base64');
  if (key.length !== 32 || kcvOf(key) !== j.kcv) throw Object.assign(new Error(`${f} is damaged. Fix: chronos env backup --new-passphrase`), { code: 'damaged' });
  return { key, salt: Buffer.from(j.salt, 'base64'), kcv: j.kcv };
}
function readState(o = {}) { try { return JSON.parse(fs.readFileSync(stateFileOf(o), 'utf8')); } catch (_) { return {}; } }
function writeState(patch, o = {}) { ensureHome(o); const s = { ...readState(o), ...patch }; fs.writeFileSync(stateFileOf(o), JSON.stringify(s, null, 2), { mode: 0o600 }); fs.chmodSync(stateFileOf(o), 0o600); return s; }

// ── the .env ────────────────────────────────────────────────────────────────────────────────────────────────────
/** the settings that are backed up: every non-empty KEY=value except private keys ({ entries, left }) */
function readEntries(envFile) {
  const env = envFile ? require('./config.cjs').parseEnvFile(envFile) : {}; const entries = {}; const left = [];
  for (const [k, v] of Object.entries(env)) { if (v === '' || v === undefined) continue; if (NEVER_PLAIN.test(k)) { left.push(k); continue; } entries[k] = v; }
  return { entries, left };
}
const sharedOnly = (entries) => Object.fromEntries(Object.entries(entries).filter(([k]) => !perDevice(k)));

// ── Drive (rclone "gdrive:") ────────────────────────────────────────────────────────────────────────────────────
const T = { list: 60000, mkdir: 60000, copy: 60000, upload: 120000, download: 120000 };
function run(bin, args, timeout) { return new Promise((res) => { execFile(bin, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => res({ err, stdout: String(stdout || ''), stderr: String(stderr || '') })); }); }
/** rclone's failure in words with its fix (lib/drivepull.cjs explain(), worded for backups) */
function why(r, ms, doing) {
  if (r.err && (r.err.killed || r.err.signal === 'SIGTERM')) return `Drive did not answer within ${Math.round(ms / 1000)} s while ${doing}. Fix: check the connection, then run the command again (nothing on Drive was replaced)`;
  return require('./drivepull.cjs').explain(r, ms, null).why
    .replace(/; anything missed comes on the next update$/, ': try again in a minute (with auto-backup on, the engine retries by itself)')
    .replace(/; it tries again on the next update$/, ': try again when online (with auto-backup on, the engine retries by itself)')
    .replace(/\. Details: ~\/\.chronos\/logs\/rclone\.log$/, '');
}
/** drivepull's remoteReady() answer, worded for backups */
function linkWhy(r) {
  const w = String((r && r.why) || '');
  if (/not installed/.test(w)) return 'Drive not linked: rclone is not installed. Fix: pkg install rclone (phone) or install rclone (laptop), then rclone config (a remote named gdrive)';
  if (/listremotes failed/.test(w)) return 'Drive not linked: rclone listremotes failed. Fix: rclone config (a remote named gdrive), then try again';
  return 'Drive not linked: no rclone remote named gdrive. Fix: rclone config (a remote named gdrive)';
}
const notFound = (r) => /directory not found|not found|doesn't exist/i.test(`${r.stderr}\n${r.err ? r.err.message : ''}`);
/**
 * The Drive side. o: { remote ('gdrive:'), folder, runImpl (tests), timeouts }. Every call is bounded, uses drivepull's
 * COMMON flags, and returns { ok, why } in words.
 */
function createDrive(o = {}) {
  const DP = require('./drivepull.cjs'); const remote = o.remote || 'gdrive:'; const folder = o.folder || DEFAULT_FOLDER; const t = { ...T, ...(o.timeouts || {}) };
  const base = `${remote}${folder}`; const at = (n) => `${base}/${n}`;
  let bin = null;
  const ready = async () => { if (o.runImpl) return { ok: true }; if (bin) return { ok: true }; const r = await DP.remoteReady(remote); if (r.ok) { bin = r.bin; return r; } return { ok: false, why: linkWhy(r) }; };
  const call = (args, ms) => (o.runImpl || run)(bin || 'rclone', [...args, ...DP.COMMON], ms);
  return {
    base, at,
    /** the backup files in the folder: [{ name, size, at }] · { missing: true } when the folder does not exist yet */
    async list() {
      const rd = await ready(); if (!rd.ok) return { ok: false, why: rd.why };
      const r = await call(['lsjson', base, '--files-only', '--max-depth', '1'], t.list);
      if (r.err) return notFound(r) ? { ok: true, missing: true, files: [] } : { ok: false, why: why(r, t.list, 'listing ' + base) };
      let j; try { j = JSON.parse(r.stdout || '[]'); } catch (_) { return { ok: false, why: 'rclone lsjson gave an answer that is not JSON. Fix: update rclone (pkg upgrade rclone)' }; }
      return { ok: true, files: j.map((x) => ({ name: x.Name, size: x.Size, at: x.ModTime })) };
    },
    async mkdir() { const rd = await ready(); if (!rd.ok) return { ok: false, why: rd.why }; const r = await call(['mkdir', base], t.mkdir); return r.err ? { ok: false, why: why(r, t.mkdir, 'creating ' + base) } : { ok: true }; },
    /** the current copy becomes <name>.prev (a copy on Drive itself, nothing downloaded) */
    async keepPrev(name) { const r = await call(['copyto', at(name), at(name + '.prev')], t.copy); return r.err ? { ok: false, why: why(r, t.copy, 'keeping the previous copy') } : { ok: true }; },
    async upload(local, name) { const r = await call(['copyto', local, at(name)], t.upload); return r.err ? { ok: false, why: why(r, t.upload, 'uploading ' + name) } : { ok: true }; },
    /** every backup (and .prev) in the folder into dir (700) → { ok, files: [path] } */
    async download(dir) {
      const rd = await ready(); if (!rd.ok) return { ok: false, why: rd.why };
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700);
      const r = await call(['copy', base, dir, '--max-depth', '1', '--max-size', '1M', ...DP.filters([], ['*.env.enc', '*.env.enc.prev'])], t.download);
      if (r.err) return notFound(r) ? { ok: true, missing: true, files: [] } : { ok: false, why: why(r, t.download, 'downloading from ' + base) };
      const files = fs.readdirSync(dir).filter((f) => /\.env\.enc(\.prev)?$/.test(f)).map((f) => path.join(dir, f));
      for (const f of files) { try { fs.chmodSync(f, 0o600); } catch (_) { /* best effort */ } }
      return { ok: true, files };
    },
  };
}
function tmpDir(o = {}) { ensureHome(o); const d = path.join(homeDir(o), `env-backup-tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`); fs.mkdirSync(d, { mode: 0o700 }); fs.chmodSync(d, 0o700); return d; }
// our own temporary ciphertext (never plaintext): removed once used
function cleanTmp(d) { if (d && path.basename(d).startsWith('env-backup-tmp-')) fs.rmSync(d, { recursive: true, force: true }); }

/** downloaded backups → [{ file, name, prev, header|null, bad }] (headers only: no passphrase, no values) */
function readHeaders(files) {
  return files.map((f) => {
    const base = path.basename(f); const prev = base.endsWith('.prev'); const name = base.replace(/\.env\.enc(\.prev)?$/, '');
    try { return { file: f, name, prev, header: headerOf(fs.readFileSync(f, 'utf8')).h }; } catch (e) { return { file: f, name, prev, header: null, bad: e.message }; }
  });
}

/**
 * Encrypt and upload one file: the device's own (kind 'device') or common.env.enc (kind 'common', shared keys only).
 * The folder is created on the first backup; the copy already there is kept as <name>.prev first.
 * o: { entries, k, device, kind, drive, home } → { ok, name, keys, why }
 */
async function upload(o) {
  const kind = o.kind || 'device'; const name = kind === COMMON ? COMMON : safeName(o.device);
  const entries = kind === COMMON ? sharedOnly(o.entries) : o.entries;
  const l = await o.drive.list(); if (!l.ok) return { ok: false, why: l.why };
  if (l.missing) { const m = await o.drive.mkdir(); if (!m.ok) return { ok: false, why: m.why }; }
  const there = (l.files || []).some((f) => f.name === fileName(name));
  if (there) { const p = await o.drive.keepPrev(fileName(name)); if (!p.ok) return { ok: false, why: p.why }; }
  const d = tmpDir(o); const local = path.join(d, fileName(name));
  try {
    fs.writeFileSync(local, seal(entries, o.k, { kind, device: safeName(o.device) }), { mode: 0o600 }); fs.chmodSync(local, 0o600);
    const u = await o.drive.upload(local, fileName(name)); if (!u.ok) return { ok: false, why: u.why };
  } finally { cleanTmp(d); }
  return { ok: true, name: fileName(name), keys: Object.keys(entries).length, prevKept: there };
}

/** one backup of this device's .env with its stored key (the engine's automatic backup and chronos env backup) */
async function backupNow({ envFile, home, drive, device = deviceName(), kind = 'device', k = null } = {}) {
  k = k || loadKey({ home }); if (!k) return { ok: false, why: 'this device has no backup key yet. Fix: chronos env backup (asks the passphrase once)' };
  const { entries, left } = readEntries(envFile);
  if (!Object.keys(entries).length) return { ok: false, why: `nothing to back up: ${envFile || 'no .env'} has no settings` };
  const r = await upload({ entries, k, device, kind, drive, home });
  if (r.ok) writeState(kind === COMMON ? { commonAt: new Date().toISOString(), commonKeys: r.keys } : { device, folder: drive.base, lastAt: new Date().toISOString(), lastMac: macOf(k.key, entries), lastKeys: r.keys, lastError: null }, { home });
  else if (kind !== COMMON) writeState({ lastError: r.why, lastErrorAt: new Date().toISOString() }, { home });
  return { ...r, left };
}

/** names only: what writing `merged` into the current settings would add and change, and what only this .env has */
function diff(current, merged) {
  const add = [], change = [], same = [];
  for (const [k, v] of Object.entries(merged)) (current[k] === undefined || current[k] === '' ? add : current[k] === v ? same : change).push(k);
  const onlyHere = Object.keys(current).filter((k) => merged[k] === undefined && current[k] !== '');
  return { add: add.sort(), change: change.sort(), same: same.length, onlyHere: onlyHere.sort() };
}
/** common first, then the device's own file: the device wins */
function merge(common, own) { return { ...(common || {}), ...(own || {}) }; }

/** writes the keys that differ (keeps every other line; a backup of the current file; mode 600) → { written, failed, backup } */
function applyRestore(envFile, merged, d) {
  const E = require('./envfile.cjs'); const doc = E.load(envFile); const written = [], failed = [];
  for (const k of [...d.add, ...d.change]) { try { E.set(doc, k, merged[k]); written.push(k); } catch (e) { failed.push(`${k} (${e.message})`); } }
  const s = E.save(doc); fs.chmodSync(envFile, 0o600);
  return { written, failed, backup: s.backup };
}

/** the doctor's line: is this device's .env backed up, and when (local only: no Drive call) */
function doctorLine({ envFile, home, get } = {}) {
  const st = readState({ home }); let k = null; let bad = null;
  try { k = loadKey({ home }); } catch (e) { bad = e.message; }
  if (bad) return `✗ ${bad}`;
  if (!st.lastAt) return `· not backed up yet: chronos env backup (encrypted to gdrive:${folderOf(get)}/${deviceName()}.env.enc)`;
  const auto = String((get && get('CHRONOS_ENV_BACKUP')) || 'off') === 'on';
  const now = k ? macOf(k.key, readEntries(envFile).entries) === st.lastMac : null;
  const when = new Date(st.lastAt).toLocaleString();
  return `${now === false ? '!' : '✓'} backed up ${when} (${st.lastKeys} keys) to ${st.folder}/${fileName(st.device)}${now === false ? ` · the .env changed since: ${auto ? 'auto-backup saves it within a minute' : 'chronos env backup'}` : ' · in sync'}${st.lastError && st.lastErrorAt > st.lastAt ? ` · last try failed: ${st.lastError}` : ''}${auto ? ' · auto on' : ' · auto off'}`;
}

/**
 * The engine's automatic backup: when CHRONOS_ENV_BACKUP=on (read from the .env each time) and this device has its key,
 * the .env is backed up encrypted within a minute of changing (chronos set, tune, autopilot, an edit). Changes in quick
 * succession are backed up once, settleMs after the last; one backup at a time; a failure is logged in words and tried
 * again later (1, 2, 4 … 30 min). Never throws into the engine.
 * o: { envFile, log, home, device, drive (tests), runImpl (tests), now, everyMs, settleMs } → { tick, stop, status }
 */
function watch(o = {}) {
  const log = o.log || (() => {}); const now = o.now || Date.now; const everyMs = o.everyMs || 15000; const settleMs = o.settleMs === undefined ? 20000 : o.settleMs;
  const s = { pendingMac: null, pendingSince: 0, busy: false, fails: 0, retryAt: 0, backups: 0, last: null, note: null };
  const say = (m) => { if (m !== s.note) { s.note = m; log(m); } };
  async function tick() {
    try {
      if (s.busy || !o.envFile) return;
      const env = require('./config.cjs').parseEnvFile(o.envFile); const get = (k) => env[k];
      if (String(get('CHRONOS_ENV_BACKUP') || 'off') !== 'on') { s.pendingMac = null; return; }
      let k; try { k = loadKey({ home: o.home }); } catch (e) { say('env backup: ' + e.message); return; }
      if (!k) { say('env backup: auto-backup is on, but this device has no backup key yet. Fix: chronos env backup (asks the passphrase once)'); return; }
      const mac = macOf(k.key, readEntries(o.envFile).entries);
      if (mac === readState({ home: o.home }).lastMac) { s.pendingMac = null; return; }
      if (mac !== s.pendingMac) { s.pendingMac = mac; s.pendingSince = now(); return; } // wait until it settles
      if (now() - s.pendingSince < settleMs || now() < s.retryAt) return;
      s.busy = true;
      const drive = o.drive || createDrive({ folder: folderOf(get), runImpl: o.runImpl });
      const r = await backupNow({ envFile: o.envFile, home: o.home, drive, device: o.device || deviceName(), k });
      s.last = { at: now(), ok: r.ok, why: r.why || null };
      if (r.ok) { s.fails = 0; s.retryAt = 0; s.backups++; s.note = null; log(`env backup: this device's .env saved encrypted to ${drive.base}/${r.name} (${r.keys} keys${r.prevKept ? '; the copy before kept as .prev' : ''})`); }
      else { s.fails++; const wait = Math.min(30, 2 ** (s.fails - 1)) * 60000; s.retryAt = now() + wait; log(`env backup: not saved: ${r.why}. Tries again in ${wait / 60000} min`); }
    } catch (e) { log('env backup: skipped this time: ' + require('./safety.cjs').redact(e.message).slice(0, 160)); }
    finally { s.busy = false; }
  }
  const timer = o.manual ? null : setInterval(() => { void tick(); }, everyMs); // tick() catches its own errors
  if (timer && timer.unref) timer.unref();
  if (!o.manual) setTimeout(() => { void tick(); }, 1000).unref?.();
  return { tick, stop: () => timer && clearInterval(timer), status: () => ({ backups: s.backups, last: s.last, pending: !!s.pendingMac, fails: s.fails }) };
}

/** verify-real: download this device's backup, open it with the stored key, compare with the live .env (names only) */
async function checkSync({ envFile, home, get, runImpl, device = deviceName() } = {}) {
  const st = readState({ home }); let k;
  try { k = loadKey({ home }); } catch (e) { return { status: 'fail', detail: e.message }; }
  if (!k && !st.lastAt) return { status: 'not run', detail: 'no backup made on this device yet: chronos env backup' };
  if (!k) return { status: 'not run', detail: 'this device has no backup key (it only restores): chronos env backup to make its own backup' };
  const drive = createDrive({ folder: folderOf(get), runImpl });
  const d = tmpDir({ home });
  try {
    const dl = await drive.download(d); if (!dl.ok) return { status: 'fail', detail: dl.why };
    const own = dl.files.find((f) => path.basename(f) === fileName(safeName(device)));
    if (!own) return st.lastAt ? { status: 'fail', detail: `${drive.base}/${fileName(safeName(device))} is not on Drive (backed up ${st.lastAt}). Fix: chronos env backup` } : { status: 'not run', detail: 'no backup made on this device yet: chronos env backup' };
    let b; try { b = open(fs.readFileSync(own, 'utf8'), { key: k.key }); } catch (e) {
      return { status: 'fail', detail: e.code === 'pass' ? 'this backup was made with another passphrase than the key on this device. Fix: chronos env backup (makes a new one with this device\'s key)' : e.code === 'tampered' ? 'the backup on Drive was changed after it was made (its check failed). Fix: chronos env backup' : e.message };
    }
    if (b.header.device !== safeName(device)) return { status: 'fail', detail: `the file is stored as ${safeName(device)} but was made on ${b.header.device}. Fix: chronos env backup` };
    const x = diff(readEntries(envFile).entries, b.entries); const gone = x.onlyHere;
    if (!x.add.length && !x.change.length && !gone.length) return { status: 'pass', detail: `in sync · ${Object.keys(b.entries).length} keys · backed up ${b.header.at} · ${drive.base}/${path.basename(own)}` };
    return { status: 'fail', detail: `differs from the live .env (names only): ${[...gone.map((n) => n + ' (new here)'), ...x.change.map((n) => n + ' (changed)'), ...x.add.map((n) => n + ' (no longer here)')].join(', ')}. Fix: chronos env backup` };
  } finally { cleanTmp(d); }
}

module.exports = { MAGIC, DEFAULT_FOLDER, PER_DEVICE, NEVER_PLAIN, SCRYPT, perDevice, sharedOnly, safeName, deviceName, fileName, folderOf, kdf, deriveKey, seal, open, headerOf, macOf, keysHash, saveKey, loadKey, keyFileOf, stateFileOf, readState, writeState, readEntries, createDrive, readHeaders, upload, backupNow, diff, merge, applyRestore, doctorLine, watch, checkSync, linkWhy, tmpDir, cleanTmp, why, T };
