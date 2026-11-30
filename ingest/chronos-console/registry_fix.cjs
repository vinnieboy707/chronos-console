'use strict';
// chronos registry-fix: repair the entries `chronos audit` flags, using only addresses the chain supplied, after
// copying the file. Exits 0 only when the re-run audit is genuinely clean.
const fs = require('fs');
const path = require('path');
const { loadConfig } = require('./lib/config.cjs');
const C = require('./lib/chain.cjs');
const { fix } = require('./lib/registryfix.cjs');

(async () => {
  const cfg = await loadConfig();
  const file = path.join(__dirname, 'src', 'registry.ts');
  if (!fs.existsSync(file)) { console.log(`no ${file} — the registry lives next to your .env`); process.exit(2); }
  const venues = JSON.parse(fs.readFileSync(path.join(__dirname, 'venues.json'), 'utf8')).venues;
  const provider = await C.connect(cfg);
  const apply = process.argv.includes('--yes');
  const r = await fix({ provider, file, venues, apply });

  if (!apply) {
    if (!r.repaired && !r.remaining) return console.log('registry-fix: already clean, nothing to do');
    console.log(`[${new Date().toISOString()}] registry-fix (dry run): ${r.repaired} repairable, ${r.remaining} need a human`);
    if (typeof r.text === 'string' && r.text !== 'registry: already clean') console.log('--- corrected file ---\n' + r.text);
    return console.log('run:  chronos registry-fix --yes');
  }
  console.log(`backup written: ${file}.bak-…`);
  console.log(`[${new Date().toISOString()}] repaired ${r.repaired} · remaining ${r.remaining}`);
  if (!r.clean) {
    for (const b of r.stuck || []) console.log(`  still broken: ${b.claim.exchange} ${b.claim.pair} — ${b.problems[0]}`);
    console.log('FAIL: the registry is not clean'); process.exit(1);
  }
  console.log('✓ registry clean: re-audited after writing');
})().catch((e) => { console.log('FAIL-CLOSED: ' + (e.shortMessage || e.message)); process.exit(2); });
