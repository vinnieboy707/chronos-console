// PURPOSE: 2/5: chronos honeycomb-export : Honeycomb cell JSON for engine status (for MCP server).
// 2/5: chronos honeycomb-export : Honeycomb cell JSON for engine status (for MCP server).
// Reads sealed repo metadata only (no secrets), outputs cells mapping.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.argv[2] || './ingest/chronos-console');
const OUT = process.env.OUT || './tooling/schema/honeycomb-cells.json';
const read = (p, fb='') => { try { return fs.readFileSync(path.join(ROOT,p),'utf8'); } catch { return fb; }; };

const pkg = JSON.parse(read('package.json','{}'));
const seal = JSON.parse(read('SEAL.json','{}'));
const dep = JSON.parse(read('server/DEPLOYED.json','{}'));
const schema = read('server/schema.sql','');
const tables = [...schema.matchAll(/create table public\.(\w+)/g)].map(m=>m[1]);
const fns = (()=>{ try { return fs.readdirSync(path.join(ROOT,'server/functions')).filter(f=>fs.existsSync(path.join(ROOT,'server/functions',f,'index.ts'))); } catch { return []; }; })();

const cells = [
  { id:'ALPHA', role:'ArbiBot scan/exec', maps_to:['lib/engine.cjs','lib/blockfeed.cjs','lib/fan.cjs','lib/chain.cjs'], tables:['opportunities','shadow_runs','executions','route_stats','chain_trades'], status:'mapped' },
  { id:'BETA', role:'Apex orchestrator', maps_to:['lib/agents.cjs','lib/autopilot.cjs','lib/watchdog.cjs','lib/remedy.cjs'], tables:['agent_events','approvals','reports'], status:'mapped' },
  { id:'GAMMA', role:'Portal/API + vault', maps_to:['server/functions/ingest/index.ts','server/functions/decisions/index.ts','server/functions/vault/index.ts'], tables, functions: fns, status:'mapped' },
  { id:'DELTA', role:'Compliance gate', maps_to:['tooling/lib/apex-compliance.mjs','lib/releasegate.cjs','lib/audit.cjs','registry_audit.cjs'], spec:'APEX I-X', status:'new in 1/5' },
  { id:'EPSILON', role:'Observability', maps_to:['tooling/lib/observability.mjs','lib/health.cjs','lib/history.cjs'], status:'new in 4/5' },
];
const doc = {
  at: new Date().toISOString(),
  version: pkg.version || 'unknown',
  sealedAt: seal.sealedAt || null,
  sealedFiles: seal.files ? Object.keys(seal.files).length : 0,
  deployed: { schema: !!dep.schema, functions: dep.functions ? Object.keys(dep.functions) : [] },
  tables, functions: fns,
  cells,
  mind_max_cells: process.env.CHRONOS_MIND_MAX_CELLS || '120 (default)',
};
fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive:true });
fs.writeFileSync(path.resolve(OUT), JSON.stringify(doc,null,2));
console.log(JSON.stringify({ version: doc.version, cells: cells.length, tables: tables.length, out: OUT },null,2));
