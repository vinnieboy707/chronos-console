#!/usr/bin/env node
// PURPOSE: Read-only on-chain check for docs/providers/INGESTED.md: asks each registered chain for its id and for code at every.
// Read-only on-chain check for docs/providers/INGESTED.md: asks each registered chain for its id and for code at every
// address the document names (the registry, the Aave provider, Morpho, Uniswap V4 and every venue factory, router and
// quoter). Sends nothing, signs nothing. Exits 1 when a chain answers with the wrong id or an address holds no code.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(process.argv[2] || './ingest/chronos-console');
const N = require(path.join(ROOT, 'lib/networks.cjs'));
const C = require(path.join(ROOT, 'lib/chain.cjs'));
const LIVE = require(path.join(ROOT, 'lib/live.cjs'));
const VENUES = JSON.parse(fs.readFileSync(path.join(ROOT, 'venues.json'), 'utf8')).venues;
const { ethers } = require(path.join(ROOT, 'node_modules/ethers'));

const envFile = LIVE.findEnvFile ? LIVE.findEnvFile() : null;
const env = envFile ? require(path.join(ROOT, 'lib/config.cjs')).parseEnvFile(envFile) : {};
const timeout = (p, ms, what) => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what} timed out`)), ms))]);

async function getCode(provider, address) {
  try {
    const code = await timeout(provider.getCode(address), 15000, 'eth_getCode');
    return { bytes: Math.max(0, (String(code).length - 2) / 2), ok: String(code) !== '0x' };
  } catch (e) {
    return { bytes: 0, ok: false, error: String(e.shortMessage || e.message).slice(0, 120) };
  }
}

const rows = [];
for (const [key, net] of Object.entries(N.NETWORKS)) {
  const provider = new ethers.JsonRpcProvider(net.publicRpc, net.id, { staticNetwork: ethers.Network.from(net.id) });
  let id;
  try { id = Number(BigInt(await timeout(provider.send('eth_chainId', []), 15000, 'eth_chainId'))); }
  catch (e) { rows.push({ chain: net.name, item: 'rpc', address: net.publicRpc, bytes: 0, ok: false, error: String(e.message).slice(0, 120) }); provider.destroy(); continue; }
  const items = N.CONTRACTS.filter((c) => net[c]).map((c) => [c, net[c]]);
  if (key === 'arbitrum') {
    items.push(['aaveProvider', C.AAVE_PROVIDER_ARB]);
    if (LIVE.MORPHO) items.push(['morpho (CHRONOS_MORPHO)', LIVE.MORPHO]);
    if (LIVE.UNI_V4) items.push(['uniV4 (CHRONOS_UNI_V4)', LIVE.UNI_V4]);
    for (const v of VENUES) for (const f of ['factory', 'router', 'quoter']) if (v[f]) items.push([`venue ${v.id}.${f}`, v[f]]);
    const deployed = String(env.CHRONOS_FLASH_ARB_ADDRESS || process.env.CHRONOS_FLASH_ARB_ADDRESS || '').trim();
    if (/^0x[0-9a-fA-F]{40}$/.test(deployed)) items.push(['deployed ChronosFlashArb', deployed]);
  }
  for (const [item, address] of items) rows.push({ chain: net.name, chainId: id, expectedChainId: net.id, item, address, ...(await getCode(provider, address)) });
  provider.destroy();
}

const badId = rows.filter((r) => r.expectedChainId && r.chainId !== r.expectedChainId);
for (const r of rows) console.log(`${r.ok ? 'ok  ' : 'FAIL'}  ${String(r.bytes).padStart(6)} bytes  ${r.chain.padEnd(13)} ${r.item.padEnd(34)} ${r.address}${r.error ? '  [' + r.error + ']' : ''}`);
const failed = rows.filter((r) => !r.ok);
const chains = [...new Set(rows.map((r) => r.chain))];
console.log('');
for (const c of chains) {
  const rs = rows.filter((r) => r.chain === c);
  console.log(`${c}: ${rs.filter((r) => r.ok).length} of ${rs.length} hold code`);
}
console.log(`${rows.length} addresses checked, ${rows.length - failed.length} hold code, ${failed.length} failed`);
if (badId.length) console.log(`chain id mismatch: ${badId.map((r) => `${r.chain} answered ${r.chainId}, expected ${r.expectedChainId}`).join('; ')}`);
process.exit(failed.length || badId.length ? 1 : 0);
