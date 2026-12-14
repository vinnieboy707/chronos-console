'use strict';
// The key agent (2.9.11): signs trades on this phone with your executor key, so the engine can trade 24/7 without a
// cloud key. How it keeps the key safe:
//   · the key is stored only in the standard encrypted keystore (data/keystore/executor.json, lib/keystore.cjs). You
//     type its passphrase once, at `chronos executor unlock`; the agent opens the keystore in memory and the
//     passphrase is dropped. Nothing is written in plaintext, nothing is sent anywhere.
//   · the agent is its own small process, apart from the engine. An engine restart (watchdog, PM2, an update) does
//     not lock it; a phone restart does (the engine then holds trading and tells you: chronos executor unlock).
//   · it answers only on a socket file in a private folder, ~/.chronos/agent (folder 700, socket 600: only your
//     Termux user can reach it). Not in data/keystore: a unix socket path must fit in 107 bytes (103 on macOS), and a
//     deep workspace made `listen EINVAL` (see sockPlan). It signs only what a trade needs: chain 42161, to YOUR contract (fixed when you unlock), no ETH attached,
//     the contract's execute() and nothing else, at most 0.05 ETH of worst-case gas each, at most 30 a minute. A
//     transfer, an approval, a message signature or a call to any other address is refused, even from the engine.
//   · every signature is logged (data/keystore/agent.log: time, hash; no key material).
// The engine talks to it through AgentSigner (an ethers signer, used exactly like the KMS signer).
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { ethers } = require('ethers');

const CHAIN_ID = 42161n;
// Arbitrum's own per-transaction gas limit (its gas limit also carries the L1 data cost, which spikes with L1 fees, so a
// lower number could refuse a profitable trade). The fee cap below is what bounds the money.
const DEFAULT_MAX_GAS = 32_000_000n;
// gas limit × max fee, the most one signature could ever cost (Arbitrum charges the base fee, so the real cost is far
// lower; the executor's own ETH balance is the hard bound). Set CHRONOS_AGENT_MAX_TX_ETH to change it.
const DEFAULT_MAX_TX_WEI = ethers.parseEther('0.05');
const MAX_PER_MIN = 30;
const LOCKED = 'executor key is locked (the key agent is not running on this phone): run chronos executor unlock';

const logOf = (dataDir) => path.join(dataDir, 'keystore', 'agent.log');

// ── where the socket lives ────────────────────────────────────────────────────────────────────────────────────────
// A unix socket path is at most 107 bytes on Linux and Android (108 with the closing NUL), 103 on macOS. The old place,
// <data>/keystore/agent.sock, is 109 bytes in a Termux workspace like
// /data/data/com.termux/files/home/workspaces/chronos-master-workspace/chronos-console/data, and listen() then fails
// with EINVAL. So the socket is named after the data folder (a hash: one agent per Chronos install) and kept in a short
// private folder, the first of these that fits:
//   1. ~/.chronos/agent                 (Termux: /data/data/com.termux/files/home/.chronos/agent/a-…sock, 67 bytes)
//   2. <os.tmpdir()>/chronos-agent-<uid>
//   3. $PREFIX/tmp/chronos-agent-<uid>  (Termux empties $PREFIX/tmp whenever the app restarts: the agent is locked by
//                                        then anyway, but the folder is made again at the next unlock)
// If none fits: refuse, with the fix (point TMPDIR at a short folder you own). Never a raw EINVAL.
const SOCK_MAX = process.platform === 'darwin' ? 103 : 107;
const OLD_SOCK = (dataDir) => path.join(dataDir, 'keystore', 'agent.sock');
const uid = () => (typeof process.getuid === 'function' ? process.getuid() : null);
const realOr = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };

/** → { sock, dir, bytes, max, why }: why is null when a folder fits, else the plain cause and the fix (sock null) */
function sockPlan(dataDir, o = {}) {
  const home = o.home !== undefined ? o.home : os.homedir();
  const tmp = o.tmp !== undefined ? o.tmp : os.tmpdir();
  const prefix = o.prefix !== undefined ? o.prefix : process.env.PREFIX;
  const max = o.max || SOCK_MAX;
  const name = 'a-' + crypto.createHash('sha256').update(realOr(dataDir)).digest('hex').slice(0, 12) + '.sock';
  const u = uid(); const own = 'chronos-agent-' + (u === null ? 'me' : u);
  const dirs = [];
  if (home) dirs.push(path.join(home, '.chronos', 'agent'));
  if (tmp) dirs.push(path.join(tmp, own));
  if (prefix) dirs.push(path.join(prefix, 'tmp', own));
  let bytes = 0;
  for (const dir of [...new Set(dirs)]) {
    const sock = path.join(dir, name); bytes = Buffer.byteLength(sock);
    if (bytes <= max) return { sock, dir, bytes, max, why: null };
  }
  return { sock: null, dir: null, bytes, max, why: `the key agent cannot run here: its socket path would be ${bytes} bytes and this system allows at most ${max} (your home folder${tmp ? ' and temporary folder' : ''} are too deep). Fix: point TMPDIR at a short folder you own, e.g. mkdir -p ~/t && chmod 700 ~/t && export TMPDIR=~/t, then chronos executor unlock again` };
}

/** the socket path (kept for older callers); throws the plain cause when no folder fits */
function sockOf(dataDir) { const p = sockPlan(dataDir); if (p.why) throw new Error(p.why); return p.sock; }

/** is this folder safe for the socket? → null, or why not. create: make it (and a missing parent) 700 first */
function checkDir(dir, { create = false } = {}) {
  const parent = path.dirname(dir);
  if (create) {
    const missing = []; let p = dir;
    while (!fs.existsSync(p) && path.dirname(p) !== p) { missing.unshift(p); p = path.dirname(p); }
    // chmod after mkdir: mkdir's mode is cut by the umask (umask 222 would leave 500, unusable or wrong)
    for (const m of missing) { try { fs.mkdirSync(m, { mode: 0o700 }); fs.chmodSync(m, 0o700); } catch (e) { if (e.code !== 'EEXIST') return `cannot make the key agent folder ${m} (${e.code || e.message}). Fix: make it yourself: mkdir -p ${dir} && chmod 700 ${dir}`; } }
  }
  let ps; try { ps = fs.statSync(parent); } catch (e) { return `the folder above the key agent folder, ${parent}, cannot be read (${e.code}). Fix: mkdir -p ${dir} && chmod 700 ${dir}`; }
  if ((ps.mode & 0o022) && !(ps.mode & 0o1000)) return `${parent} can be written by other users (mode ${(ps.mode & 0o7777).toString(8)}), so someone else could swap the key agent folder. Fix: chmod go-w ${parent}`;
  let st; try { st = fs.lstatSync(dir); } catch (e) { return e.code === 'ENOENT' ? 'ENOENT' : `the key agent folder ${dir} cannot be read (${e.code})`; }
  if (st.isSymbolicLink()) return `the key agent folder ${dir} is a symbolic link, refused (it could point anywhere). Fix: move it aside (mv ${dir} ${dir}.moved), then chronos executor unlock`;
  if (!st.isDirectory()) return `${dir} is a file, not a folder; the key agent needs a private folder there. Fix: move it aside (mv ${dir} ${dir}.moved), then chronos executor unlock`;
  const u = uid();
  if (u !== null && st.uid !== u) return `the key agent folder ${dir} belongs to another user (uid ${st.uid}, you are ${u}), refused. Fix: move it aside or point TMPDIR at a folder you own`;
  if (st.mode & 0o077) return `the key agent folder ${dir} can be opened by other users (mode ${(st.mode & 0o777).toString(8)}), refused. Fix: chmod 700 ${dir}`;
  return null;
}

/** can the agent run here? makes the folder (700) if needed. → null, or the plain cause and fix. Before any passphrase. */
function preflight(dataDir) {
  const p = sockPlan(dataDir); if (p.why) return p.why;
  return checkDir(p.dir, { create: true });
}

/** why the agent cannot run (status uses it); never creates anything. → null when nothing is in the way */
function blocked(dataDir) {
  const p = sockPlan(dataDir); if (p.why) return p.why;
  const w = checkDir(p.dir); return w === 'ENOENT' ? null : w;
}

/** a listen() error in plain words, with the fix (never the raw EINVAL) */
function listenWhy(e, sock) {
  const n = sock ? Buffer.byteLength(sock) : 0;
  if (e && e.code === 'EINVAL') return `the key agent could not open its socket ${sock}: the path is ${n} bytes, over this system's limit of ${SOCK_MAX}. Fix: point TMPDIR at a short folder you own (mkdir -p ~/t && chmod 700 ~/t && export TMPDIR=~/t), then chronos executor unlock`;
  if (e && e.code === 'EADDRINUSE') return `another program holds the key agent socket ${sock}. Fix: chronos executor lock, then chronos executor unlock (if it stays, see which program it is before removing anything)`;
  if (e && e.code === 'EACCES') return `the key agent may not create its socket in ${sock ? path.dirname(sock) : 'its folder'} (permission denied). Fix: chmod 700 ${sock ? path.dirname(sock) : 'that folder'} (it must be yours), or point TMPDIR at a folder you own`;
  return `the key agent could not open its socket${sock ? ' ' + sock : ''}: ${String((e && e.message) || e).slice(0, 160)}`;
}

/** moves a file aside into the quarantine folder (never deletes it) → its new path */
function quarantine(file) {
  const q = process.env.CHRONOS_QUARANTINE_DIR || path.resolve(__dirname, '..', '..', 'quarantine');
  fs.mkdirSync(q, { recursive: true, mode: 0o700 });
  const to = path.join(q, 'keystore-agent.sock.' + new Date().toISOString().replace(/[:.]/g, '-'));
  try { fs.renameSync(file, to); } catch (e) { if (e.code !== 'EXDEV') throw e; fs.cpSync(file, to, { recursive: true }); fs.rmSync(file, { recursive: true }); }
  return to;
}

/** the socket of 2.9.18 and older (data/keystore/agent.sock): a live agent there is asked to stop; a dead socket is
 *  removed (only when lstat says it is a socket); anything else is moved to quarantine. → what was done, or null */
async function retireOld(dataDir) {
  const old = OLD_SOCK(dataDir);
  let st; try { st = fs.lstatSync(old); } catch (_) { return null; }
  if (!st.isSocket()) return `moved ${old} (not a socket) to ${quarantine(old)}`;
  let said = 'removed the old key agent socket ' + old;
  if (Buffer.byteLength(old) <= SOCK_MAX) {
    const r = await rawCall(old, { op: 'stop' }, 3000).catch(() => null);
    if (r && r.stopped) { said = 'stopped the key agent still running at ' + old; for (let i = 0; i < 30 && fs.existsSync(old); i++) await new Promise((res) => { setTimeout(res, 100); }); }
  }
  try { if (fs.lstatSync(old).isSocket()) fs.unlinkSync(old); } catch (_) { /* gone already */ }
  return said;
}

/** the selectors the agent will sign: the execute() of contract v1 and v2, read from their ABIs */
function executeSelectors() {
  const SH = require('./shadow.cjs');
  return new Set([SH.IFACE.getFunction('execute').selector, SH.IFACE2.getFunction('execute').selector]);
}

/** the signing policy; → null when the transaction may be signed, else why not */
function refuse(tx, { contract, selectors, maxGas = DEFAULT_MAX_GAS, maxTxWei = DEFAULT_MAX_TX_WEI }) {
  if (BigInt(tx.chainId || 0) !== CHAIN_ID) return `chain ${tx.chainId} is not Arbitrum One`;
  if (!tx.to || tx.to.toLowerCase() !== contract.toLowerCase()) return `only your contract ${contract} is signed for, not ${tx.to || 'a deployment'}`;
  if (BigInt(tx.value || 0) !== 0n) return 'a trade never carries ETH';
  if (tx.type !== 2) return 'only type-2 (EIP-1559) transactions are signed';
  const sel = String(tx.data || '0x').slice(0, 10).toLowerCase();
  if (!selectors.has(sel)) return `only the contract's execute() is signed (got ${sel})`;
  const gas = BigInt(tx.gasLimit || 0);
  // a missing fee is refused, never read as 0 (0 would pass the cap below for any gas). ethers reads an unset type-2
  // fee as 0, so 0 is refused too: no trade is ever mined at a max fee of 0 on Arbitrum.
  const feeIn = tx.maxFeePerGas !== null && tx.maxFeePerGas !== undefined ? tx.maxFeePerGas : tx.gasPrice;
  if (feeIn === null || feeIn === undefined || feeIn === '') return 'no max fee per gas: the per-trade gas cap cannot be checked';
  const fee = BigInt(feeIn);
  if (fee <= 0n) return 'no max fee per gas: the per-trade gas cap cannot be checked';
  if (gas <= 0n || gas > maxGas) return `gas limit ${gas} is outside 1…${maxGas}`;
  if (gas * fee > maxTxWei) return `worst-case gas ${ethers.formatEther(gas * fee)} ETH is over the ${ethers.formatEther(maxTxWei)} ETH cap per trade`;
  return null;
}

/** runs the agent in this process (the detached child of `chronos executor unlock`). → { close, address, ready } */
function serve({ dataDir, wallet, contract, maxGas, maxTxWei, log = () => {}, _net = net }) {
  if (!ethers.isAddress(contract || '')) throw new Error('no contract address: set CHRONOS_FLASH_ARB_ADDRESS first');
  const selectors = executeSelectors();
  const plan = sockPlan(dataDir); if (plan.why) throw new Error(plan.why);
  const sock = plan.sock;
  const unsafe = checkDir(plan.dir, { create: true }); if (unsafe) throw new Error(unsafe);
  // something already at our socket path: a socket left by an agent that is gone (the caller checked) is removed;
  // anything else is not ours to delete and goes to quarantine
  try { const st = fs.lstatSync(sock); if (st.isSocket()) fs.unlinkSync(sock); else quarantine(sock); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const recent = []; let signed = 0; const started = Date.now();
  const answer = async (req) => {
    if (req.op === 'address') return { address: wallet.address };
    if (req.op === 'status') return { address: wallet.address, contract: ethers.getAddress(contract), signed, upSec: Math.round((Date.now() - started) / 1000), maxTxEth: ethers.formatEther(maxTxWei || DEFAULT_MAX_TX_WEI) };
    if (req.op === 'stop') { setImmediate(() => close()); return { stopped: true }; }
    if (req.op !== 'sign') return { error: 'unknown request' };
    let tx; try { tx = ethers.Transaction.from(req.unsigned); } catch (_) { return { error: 'not an unsigned transaction' }; }
    if (tx.signature) return { error: 'already signed' };
    const why = refuse(tx, { contract, selectors, maxGas, maxTxWei });
    if (why) { log(`refused: ${why}`); return { error: 'refused by the key agent: ' + why }; }
    const now = Date.now(); while (recent.length && now - recent[0] > 60000) recent.shift();
    if (recent.length >= MAX_PER_MIN) return { error: `refused by the key agent: more than ${MAX_PER_MIN} signatures in a minute` };
    recent.push(now);
    const raw = await wallet.signTransaction(tx);
    signed++;
    try { fs.appendFileSync(logOf(dataDir), JSON.stringify({ at: new Date().toISOString(), hash: ethers.keccak256(raw), nonce: tx.nonce }) + '\n', { mode: 0o600 }); } catch (_) { /* the log never blocks a trade */ }
    return { raw };
  };
  const server = _net.createServer((c) => {
    let buf = '';
    c.setTimeout(10000, () => c.destroy());
    c.on('error', () => {});
    c.on('data', (d) => {
      buf += d; if (buf.length > 200000) { c.destroy(); return; }
      const i = buf.indexOf('\n'); if (i < 0) return;
      let req; try { req = JSON.parse(buf.slice(0, i)); } catch (_) { req = {}; }
      answer(req).then((r) => c.end(JSON.stringify(r) + '\n'), (e) => c.end(JSON.stringify({ error: String(e.message || e).slice(0, 200) }) + '\n'));
    });
  });
  const old = process.umask(0o177); // the socket is created 600
  const ready = new Promise((res, rej) => {
    server.once('error', (e) => { process.umask(old); rej(new Error(listenWhy(e, sock))); });
    try { server.listen(sock, () => { process.umask(old); try { fs.chmodSync(sock, 0o600); } catch (_) { /* the umask above already made it 600 */ } res(); }); } catch (e) { process.umask(old); rej(new Error(listenWhy(e, sock))); }
  });
  function close() { try { server.close(); } catch (_) { /* already closed */ } try { if (fs.lstatSync(sock).isSocket()) fs.unlinkSync(sock); } catch (_) { /* already gone */ } }
  return { ready, close, address: wallet.address, sock };
}

/** one request to the agent; throws LOCKED when it is not running, and refuses to go through an unsafe folder */
function call(dataDir, req, timeoutMs = 5000) {
  const plan = sockPlan(dataDir);
  if (plan.why) return Promise.reject(new Error(plan.why));
  const unsafe = checkDir(plan.dir);
  if (unsafe === 'ENOENT') return Promise.reject(new Error(LOCKED));
  if (unsafe) return Promise.reject(new Error('refusing to talk to the key agent: ' + unsafe));
  return rawCall(plan.sock, req, timeoutMs);
}

function rawCall(sock, req, timeoutMs) {
  return new Promise((resolve, reject) => {
    const c = net.createConnection(sock); let buf = ''; let done = false;
    const fin = (f, v) => { if (done) return; done = true; clearTimeout(t); c.destroy(); f(v); };
    const t = setTimeout(() => fin(reject, new Error('the key agent did not answer within ' + timeoutMs / 1000 + ' s')), timeoutMs);
    c.on('connect', () => c.write(JSON.stringify(req) + '\n'));
    c.on('data', (d) => { buf += d; const i = buf.indexOf('\n'); if (i < 0) return; let r; try { r = JSON.parse(buf.slice(0, i)); } catch (_) { fin(reject, new Error('the key agent sent an unreadable answer')); return; } if (r.error) fin(reject, new Error(r.error)); else fin(resolve, r); });
    c.on('error', (e) => fin(reject, ['ENOENT', 'ECONNREFUSED'].includes(e.code) ? new Error(LOCKED) : e));
    c.on('end', () => fin(reject, new Error('the key agent closed without answering')));
  });
}

/** is an agent answering here? → its status, or null */
async function status(dataDir) { try { return await call(dataDir, { op: 'status' }, 3000); } catch (_) { return null; } }

/** the engine's signer: everything goes through the agent; the key is never in the engine's memory */
class AgentSigner extends ethers.AbstractSigner {
  /** opts.call: tests only (an agent that lies, to prove the engine checks every signature it gets back) */
  constructor(dataDir, provider = null, opts = {}) { super(provider); this.dataDir = dataDir; this.opts = opts; this._call = opts.call || call; }
  connect(provider) { return new AgentSigner(this.dataDir, provider, this.opts); }
  // asked every time (a local socket, about a millisecond): a locked agent is noticed at once, never hidden by a cache
  async getAddress() { return ethers.getAddress((await this._call(this.dataDir, { op: 'address' })).address); }
  async signTransaction(txReq) {
    const from = await this.getAddress();
    const t = ethers.Transaction.from({ ...txReq, from: undefined });
    const { raw } = await this._call(this.dataDir, { op: 'sign', unsigned: t.unsignedSerialized });
    const s = ethers.Transaction.from(raw);
    if (!s.from || s.from.toLowerCase() !== from.toLowerCase()) throw new Error('the key agent signed as another account');
    if (s.unsignedHash !== t.unsignedHash) throw new Error('the key agent signed a different transaction than the one Chronos prepared');
    return raw;
  }
  signMessage() { return Promise.reject(new Error('the executor key signs trades only')); }
  signTypedData() { return Promise.reject(new Error('the executor key signs trades only')); }
}

/** start a detached agent: passphrase handed over a pipe (never argv or env). → { ok, address } or { ok:false, why } */
function start({ dataDir, contract, passphrase, maxTxEth = null, timeoutMs = 120000 }) {
  const { spawn } = require('child_process');
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [__filename, 'serve', dataDir, contract, String(maxTxEth || '')], { detached: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = ''; let done = false;
    const fin = (r) => { if (done) return; done = true; clearTimeout(t); try { child.stdout.destroy(); } catch (_) { /* already closed */ } child.unref(); resolve(r); };
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) { /* already gone */ } fin({ ok: false, why: 'the key agent did not start within ' + timeoutMs / 1000 + ' s' }); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; const i = out.indexOf('\n'); if (i < 0) return; const line = out.slice(0, i); if (line.startsWith('READY ')) fin({ ok: true, address: line.slice(6).trim(), pid: child.pid }); else fin({ ok: false, why: line.replace(/^ERR /, '') }); });
    child.on('exit', (code) => fin({ ok: false, why: `the key agent stopped (exit ${code})` }));
    child.stdin.on('error', () => {});
    child.stdin.end(passphrase + '\n');
  });
}

// ── the agent process itself ──────────────────────────────────────────────────────────────────────────────────────
async function main(dataDir, contract, maxTxEth) {
  process.title = 'chronos-keyagent';
  process.on('SIGHUP', () => {}); // a closed terminal never locks it
  process.stdout.on('error', () => {});
  const say = (s) => { try { process.stdout.write(s + '\n'); } catch (_) { /* the caller closed the pipe */ } };
  let pass = '';
  for await (const chunk of process.stdin) { pass += chunk; if (pass.includes('\n')) break; }
  pass = pass.split('\n')[0];
  try {
    const cant = preflight(dataDir); if (cant) { say('ERR ' + cant); process.exit(1); }
    await retireOld(dataDir);
    if (await status(dataDir)) { say('ERR a key agent is already running here (chronos executor status)'); process.exit(1); }
    const KS = require('./keystore.cjs');
    let wallet; try { wallet = await KS.unlockKey(dataDir, 'executor', pass); } catch (_) { say('ERR that passphrase does not open the executor keystore'); process.exit(1); }
    pass = null;
    const cap = /^(0?\.\d+|\d+(\.\d+)?)$/.test(maxTxEth || '') ? ethers.parseEther(maxTxEth) : DEFAULT_MAX_TX_WEI;
    const a = serve({ dataDir, wallet, contract, maxTxWei: cap, log: () => {} });
    await a.ready;
    say('READY ' + wallet.address);
    process.stdout.end();
    const bye = () => { a.close(); process.exit(0); };
    process.on('SIGTERM', bye); process.on('SIGINT', bye);
  } catch (e) { say('ERR ' + String(e.message || e).slice(0, 200)); process.exit(1); }
}

// a failure outside main's own try (reading the passphrase from stdin) ends the agent with ERR, never an unhandled rejection
if (require.main === module && process.argv[2] === 'serve') main(process.argv[3], process.argv[4], process.argv[5]).catch((e) => { try { process.stdout.write('ERR ' + String((e && e.message) || e).slice(0, 200) + '\n'); } catch (_) { /* the caller closed the pipe */ } process.exit(1); });

module.exports = { serve, call, status, start, refuse, executeSelectors, AgentSigner, sockOf, sockPlan, checkDir, preflight, blocked, listenWhy, retireOld, SOCK_MAX, logOf, LOCKED, DEFAULT_MAX_TX_WEI, DEFAULT_MAX_GAS, MAX_PER_MIN };
