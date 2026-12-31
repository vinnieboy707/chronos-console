// PURPOSE: Provenance module or file in chronos-console.
'use strict';
// Where the deployed ChronosFlashArbV2 came from: compile the shipped artifact's own source with the pinned compiler
// (solc 0.8.24) and the artifact's own settings, then compare three runtimes byte for byte — the artifact, that fresh
// compile, and eth_getCode on the address the engine points at.
//
//   node tools/v2provenance.cjs            the artifact against a fresh compile (no network)
//   node tools/v2provenance.cjs --onchain  the same, plus the deployed runtime
//
// Nothing here sends a transaction and no key is printed: the RPC URL is read from .env like every other read.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const solc = require('solc');

const ROOT = path.join(__dirname, '..');
const ARTIFACT = path.join(ROOT, 'contract', 'ChronosFlashArbV2.json');
const NODE_MODULES = path.join(ROOT, 'node_modules');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const runtimeOf = (hex) => (hex.startsWith('0x') ? hex.slice(2) : hex);

/** the last CBOR metadata blob: 2-byte length at the end, then that many bytes. Empty when the tail is not length-prefixed. */
function splitMetadata(hex) {
  const body = runtimeOf(hex);
  if (body.length < 4) return { code: body, metadata: '' };
  const len = parseInt(body.slice(-4), 16);
  const bytes = len * 2 + 4;
  if (!Number.isFinite(len) || bytes > body.length || len < 10) return { code: body, metadata: '' };
  return { code: body.slice(0, body.length - bytes), metadata: body.slice(body.length - bytes) };
}

/** compile the artifact's source at the artifact's settings, resolving the OpenZeppelin imports it names */
function compile(art) {
  if (!art || typeof art.source !== 'string') throw new Error(`${path.basename(ARTIFACT)} carries no source; reinstall`);
  const input = {
    language: 'Solidity',
    sources: { 'ChronosFlashArbV2.sol': { content: art.source } },
    settings: {
      optimizer: art.settings.optimizer,
      viaIR: art.settings.viaIR,
      evmVersion: art.settings.evmVersion,
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } },
    },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input), {
    import: (p) => {
      const f = path.join(NODE_MODULES, p);
      if (!fs.existsSync(f)) return { error: `not found in node_modules: ${p} (npm ci installs @openzeppelin/contracts)` };
      return { contents: fs.readFileSync(f, 'utf8') };
    },
  }));
  const errors = (out.errors || []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  const c = out.contracts['ChronosFlashArbV2.sol'].ChronosFlashArbV2;
  return {
    compiler: solc.version(),
    runtime: '0x' + c.evm.deployedBytecode.object,
    created: '0x' + c.evm.bytecode.object,
    abi: c.abi,
  };
}

/** first byte offset where two runtimes differ, or null when one is a prefix of the other */
function firstDifference(a, b) {
  const x = runtimeOf(a); const y = runtimeOf(b);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i += 2) if (x.slice(i, i + 2) !== y.slice(i, i + 2)) return i / 2;
  return x.length === y.length ? null : n / 2;
}

async function onchain(get) {
  const { ethers } = require('ethers');
  const url = get('ARB_RPC_URL') || (get('ALCHEMY_API_KEY') ? `https://arb-mainnet.g.alchemy.com/v2/${get('ALCHEMY_API_KEY')}` : null);
  if (!url) throw new Error('no ARB_RPC_URL or ALCHEMY_API_KEY in .env; reads on chain need one');
  const address = (get('CONTRACT_ADDRESS') || '0x31837899Aa8e17a5EF802A17e86149216545D076').trim();
  const p = new ethers.JsonRpcProvider(url, 42161, { staticNetwork: true });
  const code = await p.getCode(address);
  p.destroy();
  if (!code || code === '0x') throw new Error(`${address} has no code on Arbitrum One`);
  return { address, code };
}

/** the three-way answer, as data: sizes, hashes and where each pair parts */
function compare(art, built, deployed) {
  const rows = {
    artifact: { runtime: art.deployedBytecode, size: runtimeOf(art.deployedBytecode).length / 2 },
    compiled: { runtime: built.runtime, size: runtimeOf(built.runtime).length / 2 },
  };
  if (deployed) rows.deployed = { runtime: deployed.code, size: runtimeOf(deployed.code).length / 2 };
  for (const [_k, r] of Object.entries(rows)) r.sha256 = sha(r.runtime);
  const pairs = { 'artifact vs compiled': firstDifference(rows.artifact.runtime, rows.compiled.runtime) };
  if (deployed) {
    pairs['artifact vs deployed'] = firstDifference(rows.artifact.runtime, rows.deployed.runtime);
    pairs['compiled vs deployed'] = firstDifference(rows.compiled.runtime, rows.deployed.runtime);
  }
  const meta = {};
  for (const [k, r] of Object.entries(rows)) meta[k] = sha(splitMetadata(r.runtime).metadata);
  return { rows, pairs, meta, matches: {
    'artifact == compiled': rows.artifact.sha256 === rows.compiled.sha256,
    ...(deployed ? { 'artifact == deployed': rows.artifact.sha256 === rows.deployed.sha256, 'compiled == deployed': rows.compiled.sha256 === rows.deployed.sha256 } : {}),
  } };
}

function lines(r) {
  const out = [];
  out.push('  runtime            bytes    sha256');
  for (const [k, v] of Object.entries(r.rows)) out.push(`  ${k.padEnd(10)} ${String(v.size).padStart(8)}   ${v.sha256.slice(0, 16)}`);
  out.push('');
  for (const [k, v] of Object.entries(r.pairs)) out.push(`  ${k}: ${v === null ? 'identical' : `first difference at byte ${v}`}`);
  out.push(`  metadata sha256: ${Object.entries(r.meta).map(([k, v]) => `${k} ${v.slice(0, 12)}`).join(' · ')}`);
  return out;
}

async function main(argv = process.argv.slice(2)) {
  const art = JSON.parse(fs.readFileSync(ARTIFACT, 'utf8'));
  const built = compile(art);
  let deployed = null;
  if (argv.includes('--onchain')) {
    const live = require('./live.cjs');
    const f = live.findEnvFile();
    const cfg = f ? require('./config.cjs').parseEnvFile(f) : {};
    const get = (k) => process.env[k] !== undefined ? process.env[k] : cfg[k];
    deployed = await onchain(get);
  }
  const r = compare(art, built, deployed);
  console.log(`\n◆ ChronosFlashArbV2 provenance — ${built.compiler} · optimizer ${JSON.stringify(art.settings.optimizer)} · viaIR ${art.settings.viaIR} · ${art.settings.evmVersion}`);
  if (deployed) console.log(`  deployed at ${deployed.address}`);
  for (const l of lines(r)) console.log(l);
  console.log(`\n  ${r.matches['artifact == compiled'] ? '✓ the artifact is a clean build of its own source' : '✗ the artifact is not what its source compiles to'}`);
  if (deployed) {
    console.log(`  ${r.matches['compiled == deployed'] ? '✓ the deployed runtime is this build' : '✗ the deployed runtime is a different build: what the tests run is not what is on chain'}`);
  }
  console.log('');
  return r;
}

module.exports = { ARTIFACT, compile, compare, firstDifference, splitMetadata, lines, onchain, main };

if (require.main === module) {
  main().then((r) => {
    const ok = r.matches['artifact == compiled'] && (!('compiled == deployed' in r.matches) || r.matches['compiled == deployed']);
    process.exit(ok ? 0 : 1);
  }).catch((e) => { console.log('✗ ' + require('./safety.cjs').redact(e.message)); process.exit(1); });
}
