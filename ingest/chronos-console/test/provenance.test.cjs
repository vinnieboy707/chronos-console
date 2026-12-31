// PURPOSE: Provenance.test module or file in chronos-console.
'use strict';
// The V2 artifact that ships and that `chronos deploy --v2` sends must be a clean build of the source in the same
// folder: solc 0.8.24, OpenZeppelin 5.4.0, optimizer 200 runs, viaIR, paris. Nothing else in the suite compiles V2 —
// every other test deploys the artifact's bytecode — so without this the bytecode and its source could drift apart
// silently. That is what happened once: the contract on Arbitrum One is a 2.9.30 build (13,436 bytes) and the artifact
// shipping today is 13,633, the difference being the pair-fee fix of 2026-11-30 that was compiled after the deploy.
// The live comparison (eth_getCode) is `chronos provenance --onchain`; this half needs no network.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const P = require('../lib/provenance.cjs');

test('the V2 artifact is exactly what its own source compiles to', () => {
  const art = JSON.parse(fs.readFileSync(P.ARTIFACT, 'utf8'));
  const file = path.join(path.dirname(P.ARTIFACT), 'ChronosFlashArbV2.sol');
  const src = fs.readFileSync(file, 'utf8');
  assert.strictEqual(crypto.createHash('sha256').update(src).digest('hex'), art.sourceSha256, 'the artifact names the source file on disk');
  assert.strictEqual(art.source, src, 'and carries those exact bytes inline, so the build is reproducible from the artifact alone');

  const built = P.compile(art);
  assert.match(built.compiler, /^0\.8\.24/, `pinned compiler, got ${built.compiler}`);
  assert.strictEqual(built.runtime, art.deployedBytecode, 'the runtime in the artifact is this compile, byte for byte');
  assert.strictEqual(built.created, art.bytecode, 'and so is the creation code');
  assert.strictEqual((built.runtime.length - 2) / 2, art.deployedSizeBytes, 'the recorded size is this compile');
  assert.ok(art.deployedSizeBytes < 24576, `deployed size ${art.deployedSizeBytes} is under the EIP-170 limit`);
});

test('the artifact settings are the ones the deploy and the docs name', () => {
  const art = JSON.parse(fs.readFileSync(P.ARTIFACT, 'utf8'));
  assert.deepStrictEqual(art.settings, { optimizer: { enabled: true, runs: 200 }, evmVersion: 'paris', viaIR: true });
  assert.strictEqual(art.openzeppelinContracts, require('@openzeppelin/contracts/package.json').version, 'the OpenZeppelin in node_modules is the one the artifact was built against');
  assert.strictEqual(art.audited, false);
});
