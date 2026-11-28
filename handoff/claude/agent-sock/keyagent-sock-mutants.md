# Planted bugs for the key agent socket fix (cell C2, 2.9.19: `listen EINVAL … agent.sock` on Termux)

Seventeen entries in the shape of `const M=[...]` in `test/mutate.cjs` (`[file, anchor, replacement, what breaks, [tests]]`),
to paste in after the existing `lib/keyagent.cjs` entries. test/mutate.cjs was NOT edited.
On 2026-11-28, against cell C2's tree, every anchor occurred exactly once. Each entry was applied by hand, its test
was run and FAILED (the bug was caught), and the file was restored (sha256 matched before and after:
lib/keyagent.cjs a515f308…c31ba, tui/executorkey.cjs 94d73807…0310). Result: 17/17 killed. The nine existing
keyagent/executorkey/keystore entries still apply (`MUTANT_CHECK=1 node test/mutate.cjs` reports no missing pattern).
Note: "another user's folder is accepted" is only caught when the tests run as root (the test chowns a folder to uid
12345; as a normal user that assertion is skipped and the mutant survives).

```js
 ['lib/keyagent.cjs',"  const dirs = [];\n  if (home) dirs.push","  const dirs = [path.join(dataDir, 'keystore')];\n  if (home) dirs.push",'the key agent socket goes back to data/keystore (listen EINVAL on a deep Termux workspace)',['test/keyagent.test.cjs']],
 ['lib/keyagent.cjs',"    if (bytes <= max) return { sock, dir, bytes, max, why: null };","    return { sock, dir, bytes, max, why: null };",'a key agent socket path over the 107-byte limit is used anyway',['test/keyagent.test.cjs']],
 ['lib/keyagent.cjs',"  return { sock: null, dir: null, bytes, max, why: `the key agent cannot run here:","  return { sock: path.join(dataDir, 'keystore', 'agent.sock'), dir: path.join(dataDir, 'keystore'), bytes, max, why: null, _: `the key agent cannot run here:",'no short folder for the key agent socket: falls back to the long path instead of refusing',['test/keyagent.test.cjs']],
 ['lib/keyagent.cjs',"fs.mkdirSync(m, { mode: 0o700 }); fs.chmodSync(m, 0o700);","fs.mkdirSync(m, { mode: 0o700 });",'the key agent folder takes its mode from the umask (not exactly 700)',['test/keyagent.test.cjs']],
 ['lib/keyagent.cjs',"  if (st.isSymbolicLink()) return","  if (false) return",'a symbolic link is accepted as the key agent folder',['test/keyagent.test.cjs']],
 ['lib/keyagent.cjs',"  if (u !== null && st.uid !== u) return","  if (false) return",'another user\'s folder is accepted for the key agent socket',['test/keyagent.test.cjs']],
 ['lib/keyagent.cjs',"  if (st.mode & 0o077) return","  if (false) return",'a key agent folder open to other users is accepted',['test/keyagent.test.cjs']],
 ['lib/keyagent.cjs',"  if ((ps.mode & 0o022) && !(ps.mode & 0o1000)) return","  if (false) return",'a key agent folder under a folder anyone can write to is accepted',['test/keyagent.test.cjs']],
 ['lib/keyagent.cjs',"  if ((ps.mode & 0o022) && !(ps.mode & 0o1000)) return","  if ((ps.mode & 0o022)) return",'a sticky parent (like /tmp) is refused for the key agent folder',['test/keyagent.test.cjs']],
 ['lib/keyagent.cjs',"  if (unsafe) return Promise.reject(new Error('refusing to talk to the key agent: ' + unsafe));","",'the engine talks to the key agent through an unsafe folder',['test/keyagent.test.cjs']],
 ['lib/keyagent.cjs',"  if (!st.isSocket()) return `moved ${old} (not a socket) to ${quarantine(old)}`;","  if (!st.isSocket()) { fs.unlinkSync(old); return `moved ${old}`; }",'a file that is not a socket at the old agent path is deleted instead of quarantined',['test/keyagent.test.cjs']],
 ['lib/keyagent.cjs',"    const r = await rawCall(old, { op: 'stop' }, 3000).catch(() => null);","    const r = null;",'an old key agent still answering at data/keystore/agent.sock is left running',['test/keyagent.test.cjs']],
 ['lib/keyagent.cjs',"  if (e && e.code === 'EINVAL') return","  if (false) return",'a raw listen EINVAL is shown instead of the cause and fix',['test/keyagent.test.cjs']],
 ['lib/keyagent.cjs',"server.once('error', (e) => { process.umask(old); rej(new Error(listenWhy(e, sock))); });","server.once('error', (e) => { process.umask(old); rej(e); });",'the key agent\'s listen error reaches you untranslated',['test/keyagent.test.cjs']],
 ['lib/keyagent.cjs',"  if (fee <= 0n) return","  if (false) return",'the phone key agent reads a missing max fee as 0 and signs past the gas cap',['test/keyagent.test.cjs']],
 ['tui/executorkey.cjs',"  if (cant) { log('Still locked: ' + cant); return 1; }","",'unlock asks for the passphrase before checking the key agent socket folder',['test/keyagent.test.cjs']],
 ['tui/executorkey.cjs',"    const cant = st ? null : KA.blocked(dataDir);","    const cant = null;",'executor status says only "locked" when the agent cannot run, not why',['test/keyagent.test.cjs']],
```
