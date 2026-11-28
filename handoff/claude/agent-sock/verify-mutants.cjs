// applies each planted bug by hand, runs its test, restores the file and checks the hash (never edits test/mutate.cjs)
const fs = require('fs'), cp = require('child_process'), path = require('path'), crypto = require('crypto');
const root = process.argv[2]; const M = eval('[' + fs.readFileSync(path.join(__dirname, 'entries.js'), 'utf8') + ']');
const h = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
let killed = 0; const out = [];
for (const [f, a, b, name, tests] of M) {
  const file = path.join(root, f); const src = fs.readFileSync(file, 'utf8'); const before = h(file);
  const n = src.split(a).length - 1; if (n !== 1) { out.push(`ANCHOR x${n}: ${name}`); continue; }
  fs.writeFileSync(file, src.replace(a, b));
  let r; try { r = cp.spawnSync(process.execPath, ['--require', './test/isolate.cjs', '--test', '--test-timeout=120000', ...tests], { cwd: root, encoding: 'utf8', timeout: 300000 }); }
  finally { fs.writeFileSync(file, src); }
  const same = h(file) === before; const dead = r.status !== 0; if (dead) killed++;
  out.push(`${dead ? 'KILLED  ' : 'SURVIVED'} ${same ? 'hash ok' : 'HASH CHANGED'}  ${name}`);
}
out.push(`${killed}/${M.length} caught`); console.log(out.join('\n'));
