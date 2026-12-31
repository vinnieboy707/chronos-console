// PURPOSE: Build module or file in chronos-console.
'use strict';
// DEV TOOL (needs the test tools: npm ci). Compiles contracts/liquidator/FlashLiquidatorV2.sol and writes
// contracts/liquidator/FlashLiquidatorV2.json (same layout as contracts/v3/ChronosFlashArbV3.json). It compiles only:
// no command in this console deploys or calls the liquidator, and this script signs nothing and sends nothing.
//   node contracts/liquidator/build.cjs          write FlashLiquidatorV2.json
//   node contracts/liquidator/build.cjs --check  exit 1 if the JSON is not a clean build of the source on disk
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const ROOT = path.join(__dirname, '..', '..');
const KEY = 'contracts/liquidator/FlashLiquidatorV2.sol';
const OUT = path.join(__dirname, 'FlashLiquidatorV2.json');
// the settings test/liquidatorv2.test.cjs compiles with (no viaIR: the contract fits without it)
const SETTINGS = { optimizer: { enabled: true, runs: 200 }, viaIR: false, evmVersion: 'paris', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } } };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function compile(source) {
  const solc = require(require.resolve('solc', { paths: [ROOT] }));
  if (!/^0\.8\.24\+/.test(solc.version())) throw new Error(`solc ${solc.version()} is not the pinned 0.8.24: npm ci`);
  const o = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { [KEY]: { content: source } }, settings: SETTINGS })));
  const errs = (o.errors || []).filter((e) => e.severity === 'error');
  if (errs.length) throw new Error(errs.map((e) => e.formattedMessage).join('\n'));
  const c = o.contracts[KEY].FlashLiquidatorV2;
  const bytecode = '0x' + c.evm.bytecode.object;
  return { contract: 'FlashLiquidatorV2', source, sourceSha256: sha(source), origin: KEY, compiler: solc.version(), settings: SETTINGS, audited: false,
    forkedFrom: 'vinnieboy707/aave-keeper-base @6102fd1 contracts/FlashLiquidator.sol (per cell C2, 2026-12-15; not re-checked here)',
    abi: c.abi, bytecode, bytecodeSha256: sha(bytecode), deployedSizeBytes: c.evm.deployedBytecode.object.length / 2, deployedBytecode: '0x' + c.evm.deployedBytecode.object };
}

module.exports = { compile, KEY, OUT, SETTINGS };
if (require.main === module) {
  const a = compile(fs.readFileSync(path.join(ROOT, KEY), 'utf8'));
  if (a.deployedSizeBytes >= 24576) { console.log(`✗ runtime ${a.deployedSizeBytes} B is over the EIP-170 limit (24,576): nothing written`); process.exit(1); }
  if (process.argv.includes('--check')) {
    let cur = null; try { cur = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (_) { cur = null; }
    const ok = !!cur && cur.bytecode === a.bytecode && cur.deployedBytecode === a.deployedBytecode && cur.sourceSha256 === a.sourceSha256;
    console.log(ok ? `✓ ${path.relative(ROOT, OUT)} is a clean build of ${KEY} (${a.deployedSizeBytes} B runtime)` : `✗ ${path.relative(ROOT, OUT)} is missing or not a build of ${KEY} on disk: run node contracts/liquidator/build.cjs`);
    process.exit(ok ? 0 : 1);
  }
  fs.writeFileSync(OUT, JSON.stringify(a, null, 2) + '\n');
  console.log(`wrote ${path.relative(ROOT, OUT)} · ${a.compiler} · runtime ${a.deployedSizeBytes} B · bytecode sha256 ${a.bytecodeSha256}`);
}
