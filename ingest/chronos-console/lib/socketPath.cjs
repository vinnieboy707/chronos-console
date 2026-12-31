// PURPOSE: Socket path module or file in chronos-console.
'use strict';
// A short, owner-only Unix socket path for the key agent (the fix for "listen EINVAL" on agent.sock, first in 2.9.20).
//
// Why: a Unix socket address holds at most sizeof(sockaddr_un.sun_path) bytes: 108 on Linux and Android (107 usable
// plus the terminating NUL), 104 on macOS and the BSDs (103 usable). Node 24 and later (Termux ships the current
// Node) refuse a longer path with `listen EINVAL`; Node 22 silently truncates it, so the socket lands at another path
// and the chmod after listen misses it. A deep data folder (a Termux home several projects down) crosses the limit.
// Shared storage (/sdcard, /storage/...) is FUSE on Android and does not hold sockets either.
//
// What: resolveSocketPath(dataDir) keeps <dataDir>/keystore/agent.sock when it fits and is on a filesystem that holds
// sockets; otherwise it returns <tmp>/chronos-<uid>/ka-<hash of dataDir>.sock, where <tmp> is $TMPDIR (Termux sets
// it to $PREFIX/tmp, private to the Termux app) or os.tmpdir(). The result depends only on dataDir, the uid and
// TMPDIR, so the agent and the engine compute the same path without talking to each other.
// listenOwnerOnly(server, sockPath) makes the folder 0700 (refusing one that another user owns, or a symlink), removes a
// stale socket (never a live one, never a regular file), listens with umask 177 and checks the socket is 0600.
// Money path (AGENTS.md R1): every refusal names the check, the value expected and the value seen; nothing continues.
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

/** usable bytes of sun_path (without the NUL): 107 on Linux/Android, 103 on macOS and the BSDs */
function maxSocketPathBytes(platform = process.platform) {
  return /^(darwin|freebsd|openbsd|netbsd|aix|sunos)$/.test(platform) ? 103 : 107;
}

/** Android shared storage (FUSE/sdcardfs): sockets cannot be created there */
function onSharedStorage(p) {
  return /^\/(sdcard|storage|mnt\/sdcard|mnt\/media_rw)(\/|$)/.test(p);
}

/**
 * the real path of p, so the agent and the engine agree however the folder is spelled (symlink, relative). A folder
 * that does not exist yet (the agent makes it) is decided on the real path of its nearest existing parent plus the
 * rest, which is what the real path will be once it exists. Any other error is a refusal, never a guess.
 */
function realOrResolved(p) {
  const abs = path.resolve(p);
  const rest = [];
  let cur = abs;
  for (;;) {
    try { return path.join(fs.realpathSync.native(cur), ...rest); } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw Object.assign(new Error(`cannot read the real path of the data folder ${abs} for the key agent socket: ${e.code || e.message}`), { code: 'ESOCKDIR' });
      const up = path.dirname(cur);
      if (up === cur) return abs; // nothing on the way exists, not even the root: the spelled path is all there is
      rest.unshift(path.basename(cur)); cur = up;
    }
  }
}

function uidOf() { return typeof process.getuid === 'function' ? process.getuid() : 0; }

/**
 * → the socket path for this data folder.
 * opts (tests only): tmpdir, platform, maxBytes, uid.
 */
function resolveSocketPath(dataDir, opts = {}) {
  if (!dataDir) throw new Error('resolveSocketPath: no data folder');
  const platform = opts.platform || process.platform;
  const max = opts.maxBytes || maxSocketPathBytes(platform);
  const real = realOrResolved(dataDir);
  const original = path.join(real, 'keystore', 'agent.sock');
  const fits = Buffer.byteLength(original, 'utf8') <= max;
  if (fits && !onSharedStorage(real)) return original;
  const base = opts.tmpdir || process.env.TMPDIR || os.tmpdir();
  const uid = (opts.uid !== null && opts.uid !== undefined) ? opts.uid : uidOf();
  const hash = crypto.createHash('sha256').update(real).digest('hex').slice(0, 16);
  const short = path.join(path.resolve(base), `chronos-${uid}`, `ka-${hash}.sock`);
  if (Buffer.byteLength(short, 'utf8') > max) {
    const e = new Error(`the key agent socket path is too long (${Buffer.byteLength(original)} bytes; limit ${max}) and the temp folder ${base} is too deep for a short one (${Buffer.byteLength(short)} bytes): set TMPDIR to a short private folder`);
    e.code = 'ESOCKPATHLONG'; throw e;
  }
  return short;
}

/** the folder that holds the socket: ours, not a symlink, 0700 (created if missing). Throws when it cannot be. */
function ownerOnlyDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) throw Object.assign(new Error(`refusing ${dir} for the key agent socket: expected a plain folder, found ${st.isSymbolicLink() ? 'a symlink' : 'not a folder'}`), { code: 'ESOCKDIR' });
  if (st.uid !== uidOf()) throw Object.assign(new Error(`refusing ${dir} for the key agent socket: it belongs to another user (uid ${st.uid}, expected ${uidOf()})`), { code: 'ESOCKDIR' });
  fs.chmodSync(dir, 0o700);
  const m = fs.lstatSync(dir).mode & 0o777;
  if ((m & 0o077) !== 0) throw Object.assign(new Error(`refusing ${dir}: cannot make it private (expected 0700, it is 0${m.toString(8)})`), { code: 'ESOCKDIR' });
}

/** is something answering on this socket? */
function answering(sockPath, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const c = net.createConnection(sockPath); let done = false;
    const fin = (v) => { if (done) return; done = true; clearTimeout(t); c.destroy(); resolve(v); };
    const t = setTimeout(() => fin(true), timeoutMs); // it accepted the path but did not refuse: treat as live
    c.on('connect', () => fin(true));
    c.on('error', () => fin(false)); // refused or gone: nothing is answering, which is the answer this asks for
  });
}

/** remove a socket left by a process that is gone; refuses a live one and anything that is not our socket */
async function removeStale(sockPath) {
  let st; try { st = fs.lstatSync(sockPath); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  if (!st.isSocket()) throw Object.assign(new Error(`refusing to replace ${sockPath}: expected a socket, found another kind of file`), { code: 'EEXIST' });
  if (st.uid !== uidOf()) throw Object.assign(new Error(`refusing to replace ${sockPath}: it belongs to another user (uid ${st.uid}, expected ${uidOf()})`), { code: 'EEXIST' });
  if (await answering(sockPath)) throw Object.assign(new Error(`a key agent is already answering on ${sockPath}`), { code: 'EADDRINUSE' });
  fs.unlinkSync(sockPath);
}

/** listen on sockPath, owner only. → Promise resolved once listening with the socket 0600 in a 0700 folder */
async function listenOwnerOnly(server, sockPath) {
  ownerOnlyDir(path.dirname(sockPath));
  await removeStale(sockPath);
  await new Promise((resolve, reject) => {
    const old = process.umask(0o177); // the socket is born 0600: no window where it is wider
    const fail = (e) => { process.umask(old); server.removeListener('listening', ok); reject(e); };
    const ok = () => { process.umask(old); server.removeListener('error', fail); resolve(); };
    server.once('error', fail); server.once('listening', ok);
    server.listen(sockPath);
  });
  // The socket's mode is the whole protection for this signer: if it cannot be narrowed to 0600 the agent must not
  // come up. Refuse, close the listener and name the path rather than serve a key socket another account can read.
  let why = null;
  try {
    fs.chmodSync(sockPath, 0o600);
    const st = fs.lstatSync(sockPath);
    if (!st.isSocket()) why = 'expected a socket there, found another kind of file';
    else if ((st.mode & 0o077) !== 0) why = `expected mode 0600, it is 0${(st.mode & 0o777).toString(8)}`;
  } catch (e) { why = e.message; }
  if (why) {
    try { server.close(); } catch (e2) { require('./strict.cjs').noteSuppressed('socketPath:close', e2); }
    throw new Error(`cannot restrict the key agent socket to 0600 (${sockPath}): ${why}`);
  }
}

module.exports = { resolveSocketPath, listenOwnerOnly, maxSocketPathBytes, onSharedStorage, ownerOnlyDir, removeStale, realOrResolved };
