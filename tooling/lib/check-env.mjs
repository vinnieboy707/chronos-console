#!/usr/bin/env node
// PURPOSE: Check-env: which of Chronos's settings are actually set, by NAME only. Never prints a value.
// check-env: which of Chronos's settings are actually set, by NAME only. Never prints a value.
// usage: node tooling/lib/check-env.mjs [--json] [--dir ingest/chronos-console]
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const dirIdx = args.indexOf('--dir');
const ROOT = path.resolve(dirIdx >= 0 ? args[dirIdx + 1] : 'ingest/chronos-console');

// Tiers are ordered by what unblocks the most work for the least risk.
const TIERS = [
  {
    id: 'T1-read-only',
    title: 'Read-only chain access (safe: nothing is signed)',
    keys: [
      ['ARB_ONE_RPC', 'primary Arbitrum One HTTPS RPC (legacy ARB_RPC_URL accepted)'],
      ['ARB_RPC_URL_2', 'second provider (failover + independent balance check)'],
      ['ARB_ONE_WSS', 'block feed (newHeads / Fast Feed; legacy ARBITRUM_WSS_URL accepted)'],
      ['ETHERSCAN_API_KEY', 'competitor trades, receipts, Blockscout witness fallback'],
      ['SUPABASE_URL', 'portal database URL'],
      ['SUPABASE_SECRET_KEY', 'server-side write key; never in a frontend bundle (legacy SUPABASE_SERVICE_KEY accepted)'],
    ],
  },
  {
    id: 'T2-live-trading',
    title: 'Live trading (writes: owner YES required)',
    keys: [
      ['CHRONOS_FLASH_ARB_ADDRESS', 'set by chronos deploy after the contract verifies on-chain'],
      ['CHRONOS_EXECUTOR_ADDRESS', 'operator address on your contract'],
      ['CHRONOS_EXECUTOR_KMS_KEY', 'Cloud KMS key version; the key never leaves Google'],
      ['PAYOUT_WALLET_ADDRESS', 'checksummed 0x payout wallet'],
      ['TAX_RESERVE_VAULT', 'checksummed 0x tax vault (30% of realised profit)'],
    ],
  },
  {
    id: 'T3-advisory',
    title: 'Advisory + alerting',
    keys: [
      ['OPENROUTER_API_KEY', 'VP / autopilot / research reasoning'],
      ['CHRONOS_ALERT_WEBHOOK_URL', 'alerts out'],
      ['CHRONOS_ALERT_WEBHOOK_SECRET', 'alert signing secret'],
      ['CHRONOS_WEBHOOK_URL', 'phone-style alerts webhook'],
    ],
  },
  {
    id: 'T4-optional',
    title: 'Optional breadth (more venues, more data)',
    keys: [
      ['ONEINCH_API_KEY', 'routing/prices'],
      ['CHRONOS_UNI_V4', 'Uniswap V4 PoolManager override (default is verified)'],
      ['CHRONOS_MORPHO', 'Morpho Blue override (default is verified)'],
    ],
  },
];

function readEnvFile(p) {
  const out = new Map();
  if (!fs.existsSync(p)) return out;
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = /^\s*([A-Z][A-Z0-9_]{2,})\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim().replace(/^["']|["']$/g, '');
    if (!v || /^(your|xxx|changeme|<|\$\{)/i.test(v)) continue; // placeholder, not a value
    out.set(m[1], v);
  }
  return out;
}

// .env plus the process env win. A name is "set" if it is non-empty in either.
const file = readEnvFile(path.join(ROOT, '.env'));
const examplePath = path.join(ROOT, '.env.scanner.example');
const known = new Set();
if (fs.existsSync(examplePath)) {
  for (const m of fs.readFileSync(examplePath, 'utf8').matchAll(/^# ([A-Z][A-Z0-9_]{2,})=/gm)) known.add(m[1]);
}

const ENV_ALIASES = {
  ARB_ONE_RPC: ['ARB_ONE_RPC', 'ARBITRUM_RPC_URL'],
  ARB_ONE_WSS: ['ARB_ONE_WSS', 'ARB_WSS_URL'],
  SUPABASE_SECRET_KEY: ['SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'SERVICE_ROLE_KEY'],
  SUPABASE_PUBLISHABLE_KEY: ['SUPABASE_ANON_KEY'],
};
const has = (k) => {
  for (const name of [k, ...(ENV_ALIASES[k] || [])]) {
    const v = process.env[name] ?? file.get(name);
    if (typeof v === 'string' && v.length > 0 && !/^(off)$/i.test(v)) return 'set';
  }
  return 'missing';
};
// A provider API key alone is a usable RPC: lib/providers.cjs builds that provider's Arbitrum url from it.
const RPC_ALTERNATIVES = ['ALCHEMY_API_KEY', 'INFURA_API_KEY', 'SWIFTNODES_API_KEY', 'GETBLOCK_API_KEY'];
const _hasRpc = () => has('ARB_ONE_RPC') === 'set' || RPC_ALTERNATIVES.some((k) => has(k) === 'set');

const report = {
  root: ROOT,
  envFile: fs.existsSync(path.join(ROOT, '.env')) ? 'present' : 'absent',
  knownSettingNames: known.size,
  tiers: TIERS.map((t) => {
    const rows = t.keys.map(([key, why]) => ({ key, why, state: has(key) }));
    const set = rows.filter((r) => r.state === 'set').length;
    return { id: t.id, title: t.title, set, total: rows.length, rows };
  }),
};
report.rpc = { direct: has('ARB_ONE_RPC') === 'set', providerKey: RPC_ALTERNATIVES.filter((k) => has(k) === 'set') };
report.ready = {
  'read-only scan': report.tiers[0].set + (report.rpc.direct || report.rpc.providerKey.length ? 1 : 0) === report.tiers[0].total,
  'live trading': report.tiers[0].set === report.tiers[0].total && report.tiers[1].set === report.tiers[1].total,
};
report.missing = report.tiers.flatMap((t) => t.rows.filter((r) => r.state === 'missing').map((r) => r.key));

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`\nChronos env check — ${ROOT}`);
  console.log(`.env ${report.envFile === 'present' ? 'found' : 'NOT FOUND'} · ${report.knownSettingNames} setting names known · values are never printed\n`);
  for (const t of report.tiers) {
    console.log(`${t.id}  ${t.set}/${t.total}  ${t.title}`);
    for (const r of t.rows) console.log(`  ${r.state === 'set' ? '✓' : '·'} ${r.key.padEnd(32)} ${r.state === 'set' ? 'set' : 'missing — ' + r.why}`);
    console.log('');
  }
  console.log(`rpc: ${report.rpc.direct ? 'ARB_RPC_URL set' : report.rpc.providerKey.length ? 'derived from ' + report.rpc.providerKey.join(', ') : 'NONE: set ARB_RPC_URL or a provider key (ALCHEMY_API_KEY, INFURA_API_KEY, SWIFTNODES_API_KEY, GETBLOCK_API_KEY)'}`);
  console.log(`read-only scan ready: ${report.ready['read-only scan'] ? 'YES' : 'NO'}`);
  console.log(`live trading ready:   ${report.ready['live trading'] ? 'YES' : 'NO'}`);
  if (report.missing.length) console.log(`\nmissing: ${report.missing.join(', ')}`);
  console.log('\nSet them in Settings → Project settings → Secrets (this chat) and in .env on the phone. Never paste a value into chat.\n');
}
process.exitCode = report.missing.length ? 1 : 0;
