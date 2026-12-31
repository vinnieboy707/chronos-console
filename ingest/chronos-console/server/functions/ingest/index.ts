// PURPOSE: Engine -> database sync, accepted only from devices you approved (see auth.ts). Only the allowlisted columns of the.
import type { DbRow } from 'npm:@supabase/supabase-js@2.45.4';
import { authentic, out, service } from './auth.ts';

// Engine -> database sync, accepted only from devices you approved (see auth.ts). Only the allowlisted columns of the
// allowlisted tables are written.
// A request carries one table ({ table, rows }) or, from engines that batch (lib/sync.cjs), several:
// { batch: [{ table, rows }, ...] } (1..20 segments). Every segment is checked before anything is written; a refused
// segment is answered 400 with its number (segment). Segments are written in order; a database error at segment i is
// answered 422 with done: i (the segments before it are written). batch_id: the engine's key for this delivery, the
// same on a retry. Once the whole request is written the key is kept in delivery_keys (2026-12-14 migration), and a
// redelivery is answered 200 duplicate without writing again. Without that table the request is written as before.
// approvals: the engine may only CREATE a pending proposal (ref, agent, kind, title, detail). It can never set the
// status; only the owner can, in the portal. An existing ref is never overwritten.
const TABLES: Record<string, { cols: string[]; conflict?: string; ignoreDuplicates?: boolean }> = {
  opportunities: { cols: ['scanned_at','block','route_key','asset','amount_raw','legs','gross_usd','gas_usd','premium_usd','net_usd'], conflict: 'block,route_key' },
  shadow_runs: { cols: ['ts','block','route_key','stage','win','net_usd','profit_usd','gas_usd','failed','error'], conflict: 'block,route_key' },
  executions: { cols: ['tx_hash','sent_at','route_key','status','receipt_block','gas_used','gas_usd','profit_usd','net_usd','tax_reserve_usd','updated_at'], conflict: 'tx_hash' },
  mode_events: { cols: ['ts','mode','reason'] },
  balances_verified: { cols: ['label','token','address','amount','verified','block','ts'], conflict: 'label,token' },
  heartbeats: { cols: ['service','ts','mode','version','detail'], conflict: 'service' },
  agent_events: { cols: ['ts','agent','severity','source','message','action','outcome','detail'] },
  approvals: { cols: ['ref','agent','kind','title','detail'], conflict: 'ref', ignoreDuplicates: true },
  payouts: { cols: ['ts','tx_hash','kind','token','amount_raw','amount_usd','to_address','block'], conflict: 'tx_hash' },
  // the company's daily reports, immediate alerts and build requests (read in the portal; owner-only)
  reports: { cols: ['day','kind','title','body','critical'] },
  // path to profit: the closest routes of a scan with their cost breakdown (device is set here, never by the engine)
  route_stats: { cols: ['ts','block','route_key','path','legs','lender','size_usd','gross_usd','premium_usd','gas_usd','net_usd','floor_usd','killer','approved'], conflict: 'device,block,route_key', ignoreDuplicates: true },
  // chain research: flash-loan transactions the engine read from receipts (one row per transaction, first report kept)
  chain_trades: { cols: ['tx_hash','block','contract','sender','lender','assets','success','legs','venues','gas_used','gas_price_gwei','gas_usd','kept_usd','net_usd','priced'], conflict: 'tx_hash', ignoreDuplicates: true },
  // price-move relay: which watched pools moved, broadcast at once to every engine (device set here)
  pool_moves: { cols: ['block','pools'] },
};
const ADDR = /^0x[0-9a-f]{40}$/;
const KILLERS = ['no price gap','flash-loan fee','gas','below your floor','price impact cap','flash liquidity','venue not executable','gas ceiling','other rule','none'];

// The project loop (server/migrations/2026-12-14-project-loop.sql): {loop:'event', rows} writes each row through the
// loop_event_write door. The project is the signing device's own (devices.project, 2026-12-15-loop-devices.sql; every
// device is 'chronos' until the owner assigns it elsewhere): a row can never speak for another project, whatever it
// carries. Which kinds that project may write is the door's check (loop_projects.kinds); the route checks each field's
// shape first and names the bad field.
const LOOP_KIND = /^[a-z][a-z0-9_]{1,47}$/;
const LOOP_SEVERITIES = ['debug', 'info', 'warn', 'error', 'fatal'];
const LOOP_MODES = ['live', 'shadow', 'mock'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function loopRowProblem(r: unknown): string | null {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'row must be an object';
  const row = r as DbRow;
  if (typeof row.kind !== 'string' || !LOOP_KIND.test(row.kind)) return 'kind must be 2 to 48 lowercase letters, digits or _, starting with a letter';
  if (row.severity !== undefined && !LOOP_SEVERITIES.includes(String(row.severity))) return `severity must be one of ${LOOP_SEVERITIES.join(', ')}`;
  if (!LOOP_MODES.includes(String(row.mode))) return `mode must be one of ${LOOP_MODES.join(', ')}`;
  if (row.subject !== undefined && (typeof row.subject !== 'string' || row.subject.length > 200)) return 'subject must be text of at most 200 characters';
  if (row.payload !== undefined && (!row.payload || typeof row.payload !== 'object' || Array.isArray(row.payload))) return 'payload must be an object';
  if (row.payload !== undefined && JSON.stringify(row.payload).length > 8000) return 'payload must be at most 8000 characters as JSON';
  if (row.correlation_id !== undefined && row.correlation_id !== null && (typeof row.correlation_id !== 'string' || !UUID.test(row.correlation_id))) return 'correlation_id must be a uuid';
  if (row.idempotency_key !== undefined && row.idempotency_key !== null && (typeof row.idempotency_key !== 'string' || row.idempotency_key.length < 1 || row.idempotency_key.length > 128)) return 'idempotency_key must be 1 to 128 characters';
  return null;
}

/**
 * The project a device speaks for: its devices.project. Before 2026-12-15-loop-devices.sql is applied there is no such
 * column and every device is 'chronos', as it was; any other failure to read it is an error, never a guess.
 */
async function loopProjectOf(db: ReturnType<typeof service>, device: string): Promise<{ project: string } | { error: string }> {
  const { data, error } = await db.from('devices').select('project').eq('id', device).maybeSingle();
  if (error) return /project/.test(error.message) && /does not exist|column/i.test(error.message) ? { project: 'chronos' } : { error: error.message };
  if (!data || Array.isArray(data) || typeof data.project !== 'string' || !data.project) return { error: 'this device has no project' };
  return { project: data.project };
}

type Spec = { cols: string[]; conflict?: string; ignoreDuplicates?: boolean };
type Prepared = { table: string; rows: Record<string, unknown>[]; spec: Spec } | { error: string };
const KEY = /^[0-9a-f]{24}(\.[0-9]{1,3}[ab]{0,12})?$/;

/** one { table, rows } checked and cut to its allowlisted columns, or the reason it is refused */
function prepare(body: DbRow, a: { device: string }): Prepared {
  const table = typeof body.table === 'string' ? body.table : '';
  const spec = TABLES[table];
  if (!spec) return { error: 'unknown table' };
  if (!Array.isArray(body.rows) || body.rows.length === 0 || body.rows.length > 500) return { error: 'rows 1..500' };
  const rows: DbRow[] = [];
  for (const raw of body.rows as unknown[]) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'each row must be an object' };
    const r = raw as DbRow;
    rows.push(Object.fromEntries(spec.cols.filter((c) => r[c] !== undefined).map((c) => [c, r[c]])));
  }
  if (table === 'reports' && rows.some((r) => !['daily-report', 'alert', 'build-request', 'audit', 'handoff'].includes(String(r.kind)) || typeof r.title !== 'string' || r.title.length > 200)) return { error: 'bad report' };
  if (table === 'route_stats') {
    if (rows.some((r) => !KILLERS.includes(String(r.killer)) || typeof r.route_key !== 'string' || !Number.isFinite(r.net_usd))) return { error: 'bad route_stats row' };
    for (const r of rows) r.device = a.device;
  }
  if (table === 'chain_trades') {
    if (rows.some((r) => typeof r.tx_hash !== 'string' || !/^0x[0-9a-f]{64}$/.test(r.tx_hash) || typeof r.contract !== 'string' || !ADDR.test(r.contract) || typeof r.lender !== 'string' || typeof r.success !== 'boolean' || typeof r.legs !== 'number' || !Number.isInteger(r.legs) || r.legs < 0 || r.legs > 30 || (r.venues !== undefined && (!Array.isArray(r.venues) || r.venues.length > 40)))) return { error: 'bad chain_trades row' };
    for (const r of rows) r.device = a.device;
  }
  if (table === 'pool_moves') {
    if (rows.length > 20 || rows.some((r) => typeof r.block !== 'number' || !Number.isInteger(r.block) || r.block <= 0 || !Array.isArray(r.pools) || r.pools.length < 1 || r.pools.length > 500 || r.pools.some((x: unknown) => typeof x !== 'string' || !ADDR.test(x)))) return { error: 'bad pool_moves row' };
    for (const r of rows) r.device = a.device;
  }
  if (table === 'approvals' && rows.some((r) => typeof r.ref !== 'string' || !/^[0-9a-f]{32}$/.test(r.ref))) return { error: 'bad ref' };
  return { table, rows, spec };
}

// the price-move relay: every engine listening on Realtime topic chronos-pool-moves gets the moved pools at once
async function broadcastMoves(rows: DbRow[]): Promise<boolean> {
  const base = Deno.env.get('SUPABASE_URL')!, key = (Deno.env.get('SUPABASE_SECRET_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'))!;
  const messages = rows.map((r) => ({ topic: 'chronos-pool-moves', event: 'moves', payload: { block: r.block, pools: r.pools, at: new Date().toISOString() }, private: false }));
  const b = await fetch(`${base}/realtime/v1/api/broadcast`, { method: 'POST', headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ messages }) }).catch(() => null);
  return !!(b && b.ok);
}

Deno.serve(async (req) => {
  const a = await authentic(req);
  if (a instanceof Response) return a;
  const raw = a.raw;
  let body: DbRow;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out(400, { error: 'bad json' });
    body = parsed as DbRow;
  } catch { return out(400, { error: 'bad json' }); }
  if (body.loop !== undefined) {
    if (body.loop !== 'event') return out(400, { error: "loop must be 'event'" });
    if (!Array.isArray(body.rows) || body.rows.length === 0 || body.rows.length > 100) return out(400, { error: 'rows 1..100' });
    const db = service();
    const lp = await loopProjectOf(db, a.device);
    if ('error' in lp) return out(503, { error: `the device's project could not be read: ${lp.error}` });
    const results: unknown[] = [];
    for (const r of body.rows as unknown[]) {
      const problem = loopRowProblem(r);
      if (problem) { results.push({ ok: false, code: 'bad_row', why: problem }); continue; }
      const row = r as DbRow;
      // the device is set here, never by the engine: what a row claims about its sender is overwritten
      const payload = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload) ? row.payload as DbRow : {};
      const { data, error } = await db.rpc('loop_event_write', {
        p_project: lp.project, p_kind: row.kind, p_severity: row.severity ?? 'info', p_mode: row.mode, p_subject: row.subject ?? '',
        p_payload: { ...payload, device: a.device }, p_correlation_id: row.correlation_id ?? null, p_idempotency_key: row.idempotency_key ?? null,
      });
      results.push(error ? { ok: false, code: 'rpc_error', why: error.message } : data);
    }
    return out(200, { ok: true, project: lp.project, results });
  }
  const isBatch = Array.isArray(body.batch);
  const segs: DbRow[] = isBatch ? body.batch as DbRow[] : [body];
  if (isBatch && (segs.length < 1 || segs.length > 20)) return out(400, { error: 'batch 1..20', segment: 0 });
  const prepared: { table: string; rows: Record<string, unknown>[]; spec: Spec }[] = [];
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (!seg) return out(400, { error: 'missing segment', segment: i });
    const p = prepare(seg, a);
    if ('error' in p) return out(400, isBatch ? { error: p.error, segment: i } : { error: p.error });
    prepared.push(p);
  }
  const db = service();
  const key = typeof body.batch_id === 'string' && KEY.test(body.batch_id) ? body.batch_id : null;
  if (key) {
    const { data, error } = await db.from('delivery_keys').select('key').eq('fn', 'ingest').eq('device', a.device).eq('key', key).maybeSingle();
    if (!error && data) return out(200, { ok: true, duplicate: true, written: 0 });
  }
  let written = 0, broadcast: boolean | null = null;
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i];
    if (!item) return out(500, { error: 'internal: missing prepared segment' });
    const { table, rows, spec } = item;
    const q = spec.conflict
      ? db.from(table).upsert(rows, { onConflict: spec.conflict, ignoreDuplicates: !!spec.ignoreDuplicates })
      : db.from(table).insert(rows);
    const { error } = await q;
    if (error) return out(422, isBatch ? { error: error.message, done: i } : { error: error.message });
    written += rows.length;
    if (table === 'pool_moves') broadcast = (await broadcastMoves(rows)) && broadcast !== false;
  }
  // kept only after the whole request is written: a redelivery is then answered without writing again
  if (key) await db.from('delivery_keys').upsert({ fn: 'ingest', device: a.device, key }, { onConflict: 'fn,device,key', ignoreDuplicates: true }).then(() => null, () => null);
  return out(200, broadcast === null ? { ok: true, written } : { ok: true, written, broadcast });
});
