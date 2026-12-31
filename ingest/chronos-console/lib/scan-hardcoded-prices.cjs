#!/usr/bin/env node
// PURPOSE: Scan hardcoded prices module or file in chronos-console.
'use strict';
// Lists hardcoded USD price constants in a source tree, so no release or trade decision quietly runs on one.
//   node scan-hardcoded-prices.cjs <dir> [--json] [--fail-on=production|any|none]   (default --fail-on=production)
// Two kinds of hit:
//   named     a price-named identifier assigned a numeric literal (ethUsd, price8 or ETH_PRICE set to a number)
//   possible  a 1e8-scaled literal (2000_0000_0000n / 3000e8 style) on a line that talks about price/usd
// Each hit is classed "test" (under a test/ or fixtures/ folder, or a *.test.* file) or "production".
// Exit 1 when a hit of the --fail-on class exists. Read-only.
const fs = require('fs');
const path = require('path');

const SKIP_DIRS = new Set(['node_modules', 'vendor', '.git', 'data', 'dist', 'build', 'coverage', 'artifacts', 'cache']);
const EXT = new Set(['.cjs', '.js', '.mjs', '.ts', '.tsx', '.sol']);
const NUM = String.raw`(\d[\d_]*(?:\.\d+)?(?:e\d+)?n?)`;
const NAMED = new RegExp(String.raw`([A-Za-z_$][\w$]*)['"]?\s*(?::|=(?!=|>))\s*(?:BigInt\(\s*)?` + NUM + String.raw`(?![\w.])`, 'g');
// a token's USD price: ethUsd, ETH_PRICE, wethPriceUsd, assetPrice8, price8, usdPerEth (not premiumUsd, keptUsd, maxUsd ...)
const PRICE_NAME = /^(price|price8|priceusd|usdprice)$|(eth|weth|btc|wbtc|arb|usdc|usdt|dai|asset|token|native|base|quote)(usd|price8?|priceusd)$|usdper(eth|token|asset)|pereth/i;
const NOT_A_PRICE = /gas|wei/i; // a gas price is not a token price
// a 1e8-scaled literal (USD x 1e8): a BigInt with eight trailing zeros, or <n>e8. Not the bare unit 1e8, and not a literal used as a divisor
// or multiplier (x / 1e8, x * 100000000n), which is a unit conversion, not a price.
const SCALED = /(?<![\w.])(?<![/*]\s*)([1-9]\d{0,6}0{8}n|[2-9]\d{0,6}e8|[1-9]\d{1,6}e8)(?![\w.])/g;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(path.join(dir, e.name), out); }
    else if (e.isFile() && EXT.has(path.extname(e.name))) out.push(path.join(dir, e.name));
  }
  return out;
}
const isTest = (rel) => /(^|\/)(test|tests|__tests__|fixtures|mocks)\//.test(rel) || /\.test\.[cm]?[jt]s$/.test(rel);
function usdOf(name, lit) {
  const s = lit.replace(/_/g, '').replace(/n$/, ''); const v = Number(s);
  if (!Number.isFinite(v)) return null;
  return /8$/.test(name) || /e8$/.test(s) || (/n$/.test(lit) && v >= 1e6) ? v / 1e8 : v;
}

function scan(root) {
  const hits = [];
  for (const file of walk(root).sort()) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      const seen = new Set();
      for (const m of line.matchAll(NAMED)) {
        const [, name, lit] = m; const bare = name.replace(/[^A-Za-z]/g, '');
        if (!PRICE_NAME.test(bare) || NOT_A_PRICE.test(bare)) continue;
        const v = usdOf(name, lit); if (v === null || v <= 0) continue;
        seen.add(lit); hits.push({ file: rel, line: i + 1, kind: 'named', name, literal: lit, usd: v, class: isTest(rel) ? 'test' : 'production', text: line.trim().slice(0, 160) });
      }
      if (/price|usd|P8\b/i.test(line)) for (const m of line.matchAll(SCALED)) {
        if (seen.has(m[1])) continue;
        hits.push({ file: rel, line: i + 1, kind: 'possible', name: null, literal: m[1], usd: usdOf('x8', m[1]), class: isTest(rel) ? 'test' : 'production', text: line.trim().slice(0, 160) });
      }
    });
  }
  return hits;
}

if (require.main === module) {
  const args = process.argv.slice(2); const root = args.find((a) => !a.startsWith('--'));
  if (!root || !fs.existsSync(root)) { console.error('usage: scan-hardcoded-prices.cjs <dir> [--json] [--fail-on=production|any|none]'); process.exit(2); }
  const failOn = (args.find((a) => a.startsWith('--fail-on=')) || '--fail-on=production').split('=')[1];
  const hits = scan(path.resolve(root));
  if (args.includes('--json')) console.log(JSON.stringify(hits, null, 2));
  else {
    for (const cls of ['production', 'test']) {
      const h = hits.filter((x) => x.class === cls);
      console.log(`\n${cls.toUpperCase()} (${h.length})`);
      for (const x of h) console.log(`  ${x.file}:${x.line}  ${x.kind.padEnd(8)} ${(x.name || '-').padEnd(14)} ${x.literal.padEnd(15)} ≈ $${x.usd}`);
    }
    const files = new Set(hits.map((x) => x.file));
    console.log(`\n${hits.length} hardcoded price literal(s) in ${files.size} file(s): ${hits.filter((x) => x.class === 'production').length} production, ${hits.filter((x) => x.class === 'test').length} test`);
  }
  const fail = failOn === 'any' ? hits.length > 0 : failOn === 'production' ? hits.some((x) => x.class === 'production') : false;
  process.exit(fail ? 1 : 0);
}
module.exports = { scan, isTest, usdOf };
