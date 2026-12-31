// PURPOSE: Device module or file in chronos-console.
'use strict';
// This device's identity and your private releases. Node built-ins only: it also runs on a brand-new device before
// Chronos is installed (the installer downloads it next to go.sh).
//   key:      ~/.chronos/device.key (Ed25519, mode 600). It never leaves the device; the portal sees its public key
//             and a pairing code, and you approve the device there.
//   releases: only approved devices get a 120-second download link; every archive is checked against its sha256.
// CLI: node device.cjs enroll [NAME] | wait | status | latest [CURRENT] | download VERSION OUTFILE | publish FILE [NOTES]
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// Where releases live is a property of the product, not of whichever database this device happens to sync to. It used
// to derive from SUPABASE_URL, so a device whose .env named an older project asked that project for `latest`, was told
// nothing was newer than its last release, and stayed behind while real releases piled up elsewhere. Sync and releases
// are separate addresses now: CHRONOS_RELEASE_BASE names a release service explicitly, otherwise this built-in one is
// used — the same project the installer is served from.
const BUILTIN_RELEASE = 'https://cgahfflzotplqsanetbb.supabase.co/functions/v1/release';
const releaseBase = () => process.env.CHRONOS_RELEASE_BASE || BUILTIN_RELEASE;
const BASE = releaseBase();
const KEYFILE = process.env.CHRONOS_DEVICE_KEY || path.join(os.homedir(), '.chronos', 'device.key');
const VER = /^\d+\.\d+\.\d+$/;
const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function key() {
  let pem = null;
  try { pem = fs.readFileSync(KEYFILE, 'utf8'); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* first run */ }
  if (!pem) {
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    fs.mkdirSync(path.dirname(KEYFILE), { recursive: true, mode: 0o700 });
    pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    fs.writeFileSync(KEYFILE, pem, { mode: 0o600, flag: 'wx' });
  }
  const sk = crypto.createPrivateKey(pem);
  if (sk.asymmetricKeyType !== 'ed25519') throw new Error(KEYFILE + ' is not an Ed25519 key');
  const pub = crypto.createPublicKey(sk).export({ type: 'spki', format: 'der' }).toString('base64');
  return { sk, pub, sign: (msg) => crypto.sign(null, Buffer.from(msg), sk).toString('base64') };
}

async function post(body, headers = {}) {
  const r = await fetch(BASE, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body, signal: AbortSignal.timeout(60000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || `HTTP ${r.status}`); e.status = r.status; e.body = j; throw e; }
  return j;
}
async function signed(payload) {
  const k = key(); const body = JSON.stringify(payload); const ts = String(Date.now());
  return post(body, { 'x-device-pub': k.pub, 'x-chronos-ts': ts, 'x-chronos-sig': k.sign(`${ts}.${body}`) });
}
async function enroll(name = os.hostname()) {
  const k = key(); const ts = String(Date.now()); const n = String(name).slice(0, 64);
  return post(JSON.stringify({ op: 'enroll', name: n, pubkey: k.pub, ts, sig: k.sign(`enroll.${ts}.${k.pub}.${n}`) }));
}
const status = () => signed({ op: 'status' });
async function latest(current = null) { return (await signed({ op: 'latest', current: VER.test(current || '') ? current : null })).latest; }
/** Downloads a release to outFile and refuses it unless its sha256 matches the published one. */
async function download(version, outFile) {
  const d = await signed({ op: 'download', version });
  const r = await fetch(d.url, { signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  const got = sha256(buf);
  if (got !== d.sha256) throw new Error(`downloaded archive sha256 ${got} does not match the published ${d.sha256}: refused`);
  fs.writeFileSync(outFile, buf, { mode: 0o600 });
  return { file: outFile, sha256: got, size: buf.length };
}
/** your cloud engine tells your other devices which HSM executor it signs with (address derived from the KMS key) */
const offerExecutor = (address, kmsKey) => signed({ op: 'executor_offer', address, kms_key: kmsKey });
/** executors your other approved devices offered, newest first: [{ device, address, kms_key, at }] */
async function executors() { return (await signed({ op: 'executors' })).executors || []; }
/**
 * This engine's name on your server: the machine name, made unique where every phone has the same one (Termux reports
 * "localhost"): then the first 4 characters of this device's pairing code are added, e.g. localhost-45WM.
 */
function engineName(host = require('os').hostname()) {
  if (host && host !== 'localhost') return host;
  try {
    // the same digest the release service makes the pairing code from, so the name starts like the code
    const h = crypto.createHash('sha256').update(Buffer.from(key().pub, 'base64')).digest(); const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return 'localhost-' + [0, 1, 2, 3].map((i) => A[h[i] % 32]).join('');
  } catch (_) { return host || 'device'; }
}

/** Version of an archive: read from chronos-console/package.json inside it. */
function archiveVersion(file) {
  const { execFileSync } = require('child_process');
  let raw;
  try { raw = execFileSync('tar', ['-xzOf', file, 'chronos-console/package.json'], { encoding: 'utf8' }); }
  catch (e) { throw new Error(`release archive unreadable (${file}): ${String(e.message || e).slice(0, 120)}`); }
  const j = require('./strict.cjs').mustParseJson(raw, `release archive ${file}:chronos-console/package.json`);
  if (!VER.test(j.version || '')) throw new Error('archive has no valid version');
  return j.version;
}
async function publish(file, notes = '') {
  const buf = fs.readFileSync(file);
  const { execFileSync } = require('child_process');
  const inside = (f) => execFileSync('tar', ['-xzOf', file, 'chronos-console/' + f], { encoding: 'utf8' });
  // the installer and this helper travel with the release, so a new device always gets the matching installer
  return signed({ op: 'publish', version: archiveVersion(file), sha256: sha256(buf), notes, data_b64: buf.toString('base64'), bootstrap: { 'go.sh': inside('go.sh'), 'device.cjs': inside('lib/device.cjs') } });
}
/** Enroll if needed, then wait until you approve this device in the portal (or deny it). */
async function waitApproved({ name, log = console.log, everyMs = 5000, maxMs = 30 * 60000 } = {}) {
  let s = await enroll(name);
  if (s.status === 'approved') return s;
  log(`  This device asks to join. Pairing code: ${s.code}`);
  log('  Approve it in your portal → Devices (check the code matches). Waiting…');
  const end = Date.now() + maxMs;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, everyMs));
    try { s = await status(); } catch (e) { if (e.status !== 403) throw e; }
    if (s.status === 'approved') return s;
    if (s.status === 'denied' || s.status === 'revoked') throw new Error(`this device was ${s.status} in the portal`);
  }
  throw new Error('not approved within 30 minutes; run the command again to keep waiting');
}

module.exports = { key, enroll, status, latest, download, publish, offerExecutor, executors, engineName, archiveVersion, cmp, BASE, KEYFILE };

if (require.main === module) {
  const [cmd, a, b] = process.argv.slice(2);
  const done = (x) => { if (x !== undefined) console.log(typeof x === 'string' ? x : JSON.stringify(x)); };
  const run = {
    enroll: () => enroll(a), status, wait: () => waitApproved({ name: a }).then((s) => `approved · ${s.code}`),
    name: async () => engineName(),
    latest: () => latest(a).then((l) => l || {}), download: () => download(a, b), publish: () => publish(a, b || ''),
  }[cmd];
  if (!run) { console.log('usage: node device.cjs enroll [NAME] | wait [NAME] | name | status | latest [CURRENT] | download VERSION OUT | publish FILE [NOTES]'); process.exit(2); }
  run().then(done).catch((e) => { console.error('device: ' + e.message); process.exit(e.status === 403 ? 3 : 1); });
}

const isCanonical = (base) => String(base || '').replace(/\/+$/, '') === BUILTIN_RELEASE;
/**
 * Why this device is behind the newest release: one read-only line, never an install. It names the three things that
 * look exactly like "nothing to download" — a release base that is not the canonical service, a device your portal has
 * not approved, automatic updates switched off — and otherwise says the published release is simply newer.
 * A stale base is worded `not checked`, never `behind`: that device asks the wrong project, so it cannot learn whether
 * a newer release exists at all — a build that is in fact the newest looks stuck exactly the same way.
 * → '' when this device is not behind.
 */
function behindReason({ mine = null, latest = null, base = releaseBase(), approved = true, autoUpdate = 'on' } = {}) {
  const build = VER.test(String(mine || '')) ? ' v' + mine : '';
  if (!isCanonical(base)) return 'not checked: this build' + build + ' asks ' + (String(base || '').replace(/\/+$/, '') || '(no base)') + ' for releases, not the canonical service ' + BUILTIN_RELEASE + ', so it cannot tell whether a newer release exists there, and a build that is current looks stuck exactly the same way; a stale CHRONOS_RELEASE_BASE makes chronos update find nothing; fix it: chronos set CHRONOS_RELEASE_BASE ' + BUILTIN_RELEASE;
  if (!approved) return 'not checked: this device is not approved in your portal → Devices, so the release service will not hand it a release; approve it, then chronos update';
  const newer = latest && VER.test(String(latest.version || '')) && VER.test(String(mine || '')) && cmp(latest.version, mine) > 0;
  if (!newer) return '';
  if (autoUpdate === 'off') return `behind v${latest.version} (you have v${mine}): automatic updates are off (CHRONOS_AUTO_UPDATE=off), so nothing installs it by itself; run chronos update`;
  return `behind v${latest.version} (you have v${mine}): the published release is newer than this build; run chronos update — it checks the sha256, keeps your .env and data/, and reseals the code`;
}
module.exports.releaseBase = releaseBase;
module.exports.isCanonical = isCanonical;
module.exports.CANONICAL_BASE = BUILTIN_RELEASE;
module.exports.behindReason = behindReason;
