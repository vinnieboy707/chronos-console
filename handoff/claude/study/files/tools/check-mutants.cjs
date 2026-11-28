'use strict';
// applies each study mutant to <root>, runs test/study.test.cjs, reverts, checks md5. Usage: node check-mutants.cjs <root>
const fs = require('fs'), cp = require('child_process'), path = require('path'), crypto = require('crypto');
const root = process.argv[2];
const M = require('./study-mutants.json');
const md5 = (f) => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
let killed = 0;
for (const [file, from, to, why, tests] of M) {
  const f = path.join(root, file); const orig = fs.readFileSync(f, 'utf8'); const h0 = md5(f);
  const n = orig.split(from).length - 1;
  if (n !== 1) { console.log(`✗ NOT FOUND ONCE (${n}): ${why}`); continue; }
  fs.writeFileSync(f, orig.replace(from, () => to));
  const r = cp.spawnSync(process.execPath, ['--require', './test/isolate.cjs', '--test', '--test-timeout=120000', ...tests], { cwd: root, encoding: 'utf8', timeout: 300000 });
  fs.writeFileSync(f, orig);
  const same = md5(f) === h0;
  const dead = r.status !== 0;
  if (dead) killed++;
  console.log(`${dead ? 'KILLED' : 'SURVIVED'} · md5 ${same ? 'restored' : 'CHANGED'} · ${why}`);
}
console.log(`${killed}/${M.length} killed`);
