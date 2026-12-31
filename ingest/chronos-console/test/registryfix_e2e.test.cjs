// PURPOSE: Registryfix e2e.test module or file in chronos-console.
'use strict';
// The whole path, on a real file in a temp directory: audit → relabel → address pass → backup → write → re-audit.
// The audit is an independent oracle that reads the file on disk and judges it against what the chain would have
// said, so "clean" means the file actually changed, not that a stub was told to say so.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fix, exitCode } = require('../lib/registryfix.cjs');

const UNIV3 = '0x1F98431c8aD98523631AE4a59f267346ea31F984';
const VENUES = [{ id: 'uniswap_v3', factory: UNIV3 }];

const WRONGA = '0x1111111111111111111111111111111111111111';
const WRONGB = '0x2222222222222222222222222222222222222222';
const SRC = [
  `  { exchange: 'SushiSwapV3', pair: 'WETH/USDC', pool: '${WRONGA}', fee: 500 },`,
  `  { exchange: 'UniswapV3', pair: 'WBTC/WETH', pool: '${WRONGB}', fee: 3000 },`,
].join('\n');

// what the chain knows: the real pool for each pair, both owned by the UniV3 factory
const TRUTH = { [WRONGA]: { pool: '0xC6962004f452bE9203591991D15f6b388e09E8D0', venue: 'uniswap_v3' }, [WRONGB]: { pool: '0x149e36E72726e0BceA5c59d40df2c43F60f5A22D', venue: 'uniswap_v3' } };

function tmpRegistry() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'regfix-'));
  const file = path.join(dir, 'registry.ts');
  fs.writeFileSync(file, SRC);
  return file;
}

/** reads the file as it is now and reports an entry bad while it still disagrees with the chain */
function oracle(alwaysDirty = false) {
  return async (provider, file) => {
    const text = fs.readFileSync(file, 'utf8');
    return text.split('\n').filter((l) => l.trim()).map((line) => {
      const address = (line.match(/pool: '([^']+)'/) || [])[1];
      const exchange = (line.match(/exchange: '([^']+)'/) || [])[1];
      const truth = TRUTH[String(address).toLowerCase()] || Object.values(TRUTH).find((t) => t.pool.toLowerCase() === String(address).toLowerCase());
      const wrongPool = !truth || truth.pool.toLowerCase() !== String(address).toLowerCase();
      const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const wrongLabel = Boolean(truth) && norm(truth.venue) !== norm(exchange);
      const problems = alwaysDirty || wrongPool || wrongLabel ? ['mismatch'] : [];
      const claim = { address, exchange };
      return { claim, problems, onchain: { factory: UNIV3, kind: 'v3' }, suggest: { address: truth ? truth.pool : null } };
    });
  };
}

test('dry run repairs both classes in memory and writes nothing at all', async () => {
  const file = tmpRegistry();
  const before = fs.readFileSync(file, 'utf8');
  const r = await fix({ file, venues: VENUES, deps: { audit: oracle() } });
  assert.match(r.text, /0xC6962004f452bE9203591991D15f6b388e09E8D0/);
  assert.match(r.text, /exchange: 'uniswap_v3', pair: 'WETH\/USDC'/);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'the file is untouched');
  assert.deepStrictEqual(fs.readdirSync(path.dirname(file)).filter((f) => f.includes('.bak-')), [], 'no backup either');
});

test('--yes backs the file up, writes both repairs, and only reports clean after a re-audit agrees', async () => {
  const file = tmpRegistry();
  const r = await fix({ file, venues: VENUES, apply: true, deps: { audit: oracle() } });

  const backups = fs.readdirSync(path.dirname(file)).filter((f) => f.startsWith('registry.ts.bak-'));
  assert.strictEqual(backups.length, 1, 'exactly one backup');
  assert.strictEqual(fs.readFileSync(path.join(path.dirname(file), backups[0]), 'utf8'), SRC, 'the backup holds the original bytes');

  const now = fs.readFileSync(file, 'utf8');
  assert.match(now, /0xC6962004f452bE9203591991D15f6b388e09E8D0/);
  assert.match(now, /0x149e36E72726e0BceA5c59d40df2c43F60f5A22D/);
  assert.match(now, /exchange: 'uniswap_v3', pair: 'WETH\/USDC'/);
  // 'UniswapV3' already IS uniswap_v3 (sameVenue), so only its address moves and its label is left byte-identical
  assert.match(now, /exchange: 'UniswapV3', pair: 'WBTC\/WETH', pool: '0x149e36E72726e0BceA5c59d40df2c43F60f5A22D'/);
  assert.strictEqual(r.repaired, 2);
  assert.strictEqual(r.relabelled, 1);
  assert.strictEqual(r.remaining, 0);
  assert.strictEqual(r.clean, true);
  assert.strictEqual(exitCode(r), 0);
});

test('a re-audit that stays dirty refuses to report success, and the exit path says so', async () => {
  const file = tmpRegistry();
  const r = await fix({ file, venues: VENUES, apply: true, deps: { audit: oracle(true) } });
  assert.strictEqual(r.applied, true);
  assert.strictEqual(r.clean, false);
  assert.strictEqual(r.remaining, 2);
  assert.strictEqual(r.stuck.length, 2, 'the survivors are listed, not dropped');
  assert.strictEqual(exitCode(r), 1);
  assert.ok(fs.existsSync(r.backup), 'the backup still exists');
});

test('an already clean registry is not rewritten and exits 0', async () => {
  const file = tmpRegistry();
  fs.writeFileSync(file, [
    "  { exchange: 'uniswap_v3', pair: 'WETH/USDC', pool: '0xC6962004f452bE9203591991D15f6b388e09E8D0', fee: 500 },",
    "  { exchange: 'uniswap_v3', pair: 'WBTC/WETH', pool: '0x149e36E72726e0BceA5c59d40df2c43F60f5A22D', fee: 3000 },"
  ].join('\n'));
  const r = await fix({ file, venues: VENUES, apply: true, deps: { audit: oracle() } });
  assert.strictEqual(r.applied, false);
  assert.strictEqual(r.clean, true);
  assert.strictEqual(exitCode(r), 0);
});

test('a missing registry is code 2, never a silent pass', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'regfix-'));
  const r = await fix({ file: path.join(dir, 'registry.ts'), venues: VENUES, apply: true, deps: { audit: oracle() } });
  assert.strictEqual(r.missing, true);
  assert.strictEqual(exitCode(r), 2);
});
