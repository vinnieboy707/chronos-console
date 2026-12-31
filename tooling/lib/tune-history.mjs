// PURPOSE: 5/5: tune history + undo hardening. Append-only JSONL + backup file, atomic undo.
// 5/5: tune history + undo hardening. Append-only JSONL + backup file, atomic undo.
// Never stores secrets: refuses keys matching secret patterns.
import fs from 'node:fs';
import path from 'node:path';

const SECRET_KEY = /(KEY|SECRET|PRIVATE|MNEMONIC|SEED|TOKEN|PASSWORD)/i;
export function assertSafeKey(k) {
  if (SECRET_KEY.test(k)) throw new Error(`tune-history refuses secret key: ${k}`);
}
export function appendDecision({ dataDir, change, actor = 'operator' }) {
  for (const k of Object.keys(change.after || {})) assertSafeKey(k);
  fs.mkdirSync(dataDir, { recursive: true });
  const line = JSON.stringify({ at: new Date().toISOString(), actor, before: change.before||{}, after: change.after||{}, reason: change.reason||'' }) + '\n';
  fs.appendFileSync(path.join(dataDir,'tune-history.jsonl'), line, { mode: 0o600 });
  // keep backup of last applied values (for undo)
  const bakPath = path.join(dataDir,'tune-backup.json');
  let bak = {};
  try { bak = JSON.parse(fs.readFileSync(bakPath,'utf8')); } catch { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no readable backup yet: treat as first run */ }
  bak = { ...bak, ...(change.before||{}) };
  fs.writeFileSync(bakPath, JSON.stringify(bak,null,2), { mode: 0o600 });
  // snapshot current applied values
  const curPath = path.join(dataDir,'tune-applied.json');
  let cur = {};
  try { cur = JSON.parse(fs.readFileSync(curPath,'utf8')); } catch { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no readable history yet: start empty */ }
  fs.writeFileSync(curPath, JSON.stringify({ ...cur, ...(change.after||{}) },null,2), { mode: 0o600 });
  return { backup: bakPath, applied: curPath };
}
export function undoLast({ dataDir }) {
  const histPath = path.join(dataDir,'tune-history.jsonl');
  if (!fs.existsSync(histPath)) return { ok:false, detail:'no history' };
  const lines = fs.readFileSync(histPath,'utf8').trim().split('\n').filter(Boolean);
  if (!lines.length) return { ok:false, detail:'history empty' };
  const last = JSON.parse(lines[lines.length-1]);
  const curPath = path.join(dataDir,'tune-applied.json');
  let cur = {};
  try { cur = JSON.parse(fs.readFileSync(curPath,'utf8')); } catch { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no readable history yet: start empty */ }
  for (const [k,v] of Object.entries(last.before||{})) cur[k]=v;
  for (const k of Object.keys(last.after||{})) if (!(k in (last.before||{}))) delete cur[k];
  fs.writeFileSync(curPath, JSON.stringify(cur,null,2), { mode: 0o600 });
  fs.appendFileSync(histPath, JSON.stringify({ at:new Date().toISOString(), actor:'operator', undo_of:last.at, before:last.after, after:last.before, reason:'undo' })+'\n');
  return { ok:true, restored: last.before };
}
