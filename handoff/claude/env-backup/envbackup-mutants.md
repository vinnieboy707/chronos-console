# Planted bugs for the encrypted .env backups on Drive (cell M: lib/envbackup.cjs, tui/envbackup.cjs)

Sixteen entries in the shape of `const M=[...]` in `test/mutate.cjs` (`[file, anchor, replacement, what breaks, [tests]]`),
to paste in before the closing `];`. test/mutate.cjs was NOT edited.
On 2026-11-28, against a copy of cell M's tree, every anchor occurred exactly once. Each entry was applied, test/envbackup.test.cjs
was run and FAILED (the bug was caught), and the file was restored (sha256 matched before and after:
lib/envbackup.cjs and tui/envbackup.cjs). Result: 16/16 killed (log: wip/cellM-mutants.log).

```js
 ['lib/envbackup.cjs','fs.writeFileSync(local, seal(entries, o.k, { kind, device: safeName(o.device) }), { mode: 0o600 });','fs.writeFileSync(local, JSON.stringify(entries), { mode: 0o600 });','the .env goes to Drive in plaintext',['test/envbackup.test.cjs']],
 ['lib/envbackup.cjs','let plain; try { plain = Buffer.concat([d.update(Buffer.from(b.data, \'base64\')), d.final()]).toString(\'utf8\'); }','let plain; try { plain = d.update(Buffer.from(b.data, \'base64\')).toString(\'utf8\'); }','the GCM tag is never checked (a changed backup or header is accepted)',['test/envbackup.test.cjs']],
 ['lib/envbackup.cjs','  if (kcvOf(k) !== h.kcv) throw','  if (false) throw','a wrong passphrase is reported as a changed file (no passphrase check)',['test/envbackup.test.cjs']],
 ['lib/envbackup.cjs','if (NEVER_PLAIN.test(k)) { left.push(k); continue; }','if (false) { left.push(k); continue; }','private keys are included in the Drive backup',['test/envbackup.test.cjs']],
 ['lib/envbackup.cjs','const entries = kind === COMMON ? sharedOnly(o.entries) : o.entries;','const entries = o.entries;','per-device keys (sizes, mode, paths) go into common.env.enc',['test/envbackup.test.cjs']],
 ['lib/envbackup.cjs','function merge(common, own) { return { ...(common || {}), ...(own || {}) }; }','function merge(common, own) { return { ...(own || {}), ...(common || {}) }; }','restore merges in the wrong order (common wins over the device)',['test/envbackup.test.cjs']],
 ['lib/envbackup.cjs','  fs.writeFileSync(f, JSON.stringify({ v: 1, salt: k.salt.toString(\'base64\'), key: k.key.toString(\'base64\'), kcv: k.kcv, at: new Date().toISOString() }) + \'\\n\', { mode: 0o600 });\n  fs.chmodSync(f, 0o600); return f;','  fs.writeFileSync(f, JSON.stringify({ v: 1, salt: k.salt.toString(\'base64\'), key: k.key.toString(\'base64\'), kcv: k.kcv, at: new Date().toISOString() }) + \'\\n\', { mode: 0o644 });\n  fs.chmodSync(f, 0o644); return f;','the backup key file is saved 644 (readable by other users)',['test/envbackup.test.cjs']],
 ['lib/envbackup.cjs','fs.mkdirSync(d, { recursive: true, mode: 0o700 }); fs.chmodSync(d, 0o700); return d; }','fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; }','an existing ~/.chronos open to others is left as it is (key folder not 700)',['test/envbackup.test.cjs']],
 ['lib/envbackup.cjs','  if (there) { const p = await o.drive.keepPrev(fileName(name));','  if (false) { const p = await o.drive.keepPrev(fileName(name));','the previous Drive copy is overwritten without a .prev',['test/envbackup.test.cjs']],
 ['lib/envbackup.cjs','if (mac !== s.pendingMac) { s.pendingMac = mac; s.pendingSince = now(); return; }','if (mac !== s.pendingMac) { s.pendingMac = mac; s.pendingSince = now() - settleMs; }','automatic backup not debounced (one upload per change)',['test/envbackup.test.cjs']],
 ['lib/envbackup.cjs','s.retryAt = now() + wait;','s.retryAt = 0;','a failing Drive is retried on every tick (no backoff)',['test/envbackup.test.cjs']],
 ['lib/envbackup.cjs','const call = (args, ms) => (o.runImpl || run)(bin || \'rclone\', [...args, ...DP.COMMON], ms);','const call = (args, ms) => (o.runImpl || run)(bin || \'rclone\', [...args, ...DP.COMMON], 0);','rclone calls have no timeout',['test/envbackup.test.cjs']],
 ['lib/envbackup.cjs','  return require(\'./drivepull.cjs\').explain(r, ms, null).why\n','  return String(r.stderr) || require(\'./drivepull.cjs\').explain(r, ms, null).why\n','rclone failures shown raw instead of in words with their fix',['test/envbackup.test.cjs']],
 ['tui/envbackup.cjs','    for (const k of x.change) log(`  ~ ${k} (changed)${tag(k)}`);','    for (const k of x.change) log(`  ~ ${k}=${merged[k]} (changed)${tag(k)}`);','restore prints the values it would change',['test/envbackup.test.cjs']],
 ['tui/envbackup.cjs','    if (a !== \'YES\') {','    if (false) {','restore writes the .env without YES',['test/envbackup.test.cjs']],
 ['tui/envbackup.cjs','x.header.kind !== \'device\') || x.header.device !== want) {','x.header.kind !== \'device\')) {','a file made on another device is accepted under this device\'s name',['test/envbackup.test.cjs']],
```
