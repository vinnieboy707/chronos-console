'use strict';
// This device's identity and your private releases. Node built-ins only.
// key: ~/.chronos/device.key (Ed25519, mode 600). Portal sees public key + pairing code.
// releases: only approved devices get a 120-second download link; sha256-checked.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const BASE = process.env.CHRONOS_RELEASE_BASE || 'https://qpjbikkfkpzywyzanrgv.supabase.co/functions/v1/release';
const KEYFILE = process.env.CHRONOS_DEVICE_KEY || path.join(os.homedir(), '.chronos', 'device.key');
const VER = /^\d+\.\d+\.\d+$/;
const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
function key() {
  let pem = null;
  try { pem = fs.readFileSync(KEYFILE, 'utf8'); } catch (_) {}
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
async function download(version, outFile) {
  const d = await signed({ op: 'download', version });
  const r = await fetch(d.url, { signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (sha256(buf) !== d.sha256) throw new Error('downloaded archive sha256 does not match the published one: refused');
  fs.writeFileSync(outFile, buf, { mode: 0o600 });
  return { file: outFile, sha256: sha256(buf), size: buf.length };
}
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
  return signed({ op: 'publish', version: archiveVersion(file), sha256: sha256(buf), notes, data_b64: buf.toString('base64'), bootstrap: { 'go.sh': inside('go.sh'), 'device.cjs': inside('lib/device.cjs') } });
}
async function waitApproved({ name, log = console.log, everyMs = 5000, maxMs = 30 * 60000 } = {}) {
  let s = await enroll(name);
  if (s.status === 'approved') return s;
  log(`  Pairing code: ${s.code} - approve in portal Devices. Waiting...`);
  const end = Date.now() + maxMs;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, everyMs));
    try { s = await status(); } catch (e) { if (e.status !== 403) throw e; }
    if (s.status === 'approved') return s;
    if (s.status === 'denied' || s.status === 'revoked') throw new Error(`device was ${s.status}`);
  }
  throw new Error('not approved within 30 minutes');
}
module.exports = { key, enroll, status, latest, download, publish, waitApproved, archiveVersion, cmp, BASE, KEYFILE };
