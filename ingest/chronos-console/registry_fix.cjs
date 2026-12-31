// PURPOSE: Registry fix module or file in chronos-console.
'use strict';
// chronos registry-fix: repair the entries `chronos audit` flags, using only addresses the chain supplied and the
// venue each pool's factory proves, after copying the file. Exits 0 only when the re-run audit is genuinely clean.
const fs = require('fs');
const path = require('path');
const { loadConfig } = require('./lib/config.cjs');
const C = require('./lib/chain.cjs');
const { fix, exitCode } = require('./lib/registryfix.cjs');

const stamp = () => new Date().toISOString();

(async () => {
  const cfg = await loadConfig();
  const file = path.join(__dirname, 'src', 'registry.ts');
  const venues = JSON.parse(fs.readFileSync(path.join(__dirname, 'venues.json'), 'utf8')).venues;
  const provider = await C.connect(cfg);
  const apply = process.argv.includes('--yes');
  const r = await fix({ provider, file, venues, apply });

  if (r.missing) {
    console.log(`[${stamp()}] no ${file} — the registry lives next to your .env`);
    process.exit(exitCode(r));
  }
  if (!apply) {
    if (r.clean) return console.log(`[${stamp()}] registry-fix: already clean, nothing to do`);
    console.log(`[${stamp()}] registry-fix (dry run): ${r.repaired} repairable, ${r.relabelled} relabel, ${r.remaining} need a human`);
    if (typeof r.text === 'string') console.log('--- corrected file ---\n' + r.text);
    return console.log('run:  chronos registry-fix --yes');
  }

  console.log(`[${stamp()}] backup written: ${path.basename(r.backup)}`);
  console.log(`[${stamp()}] repaired ${r.repaired} · relabelled ${r.relabelled} · remaining ${r.remaining}`);
  if (!r.clean) {
    for (const b of r.stuck || []) console.log(`  still broken: ${b.claim.exchange} ${b.claim.pair} — ${b.problems[0]}`);
    console.log(`[${stamp()}] FAIL: the registry is not clean`);
  } else {
    console.log(`[${stamp()}] ✓ registry clean: re-audited after writing`);
  }
  process.exit(exitCode(r));
})().catch((e) => { console.log('FAIL-CLOSED: ' + (e.shortMessage || e.message)); process.exit(2); });
