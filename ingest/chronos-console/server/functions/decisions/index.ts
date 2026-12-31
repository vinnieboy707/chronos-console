// PURPOSE: Owner decisions back to the engine. Returns only ref + yes/no: the action itself lives on the engine, so nothing.
import type { DbRow } from 'npm:@supabase/supabase-js@2.45.4';
import { authentic, out, service } from './auth.ts';

// Owner decisions back to the engine. Returns only ref + yes/no: the action itself lives on the engine, so nothing
// here can make the engine do something it did not propose.
//   {op:'list'}                 -> decided, not yet applied: [{ref, status, decided_at}]
//   {op:'ack', ref, result}     -> marks it applied (result: short text)
// The project loop (server/migrations/2026-12-14-project-loop.sql), always for the signing device's own project
// (devices.project, 2026-12-15-loop-devices.sql; 'chronos' until the owner assigns it elsewhere) and never one the
// body names:
//   {op:'instructions'}                         -> its open instructions: [{id, action, reason, payload, created_at}]
//   {op:'close', id, status, result}            -> loop_instruction_close: status 'done' or 'refused', result an object
/** the device's devices.project; before the migration there is no column and every device is 'chronos', as it was */
async function loopProjectOf(db: ReturnType<typeof service>, device: string): Promise<{ project: string } | { error: string }> {
  const { data, error } = await db.from('devices').select('project').eq('id', device).maybeSingle();
  if (error) return /project/.test(error.message) && /does not exist|column/i.test(error.message) ? { project: 'chronos' } : { error: error.message };
  if (!data || Array.isArray(data) || typeof data.project !== 'string' || !data.project) return { error: 'this device has no project' };
  return { project: data.project };
}
Deno.serve(async (req) => {
  const a = await authentic(req, 10_000);
  if (a instanceof Response) return a;
  const raw = a.raw;
  let b: DbRow;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out(400, { error: 'bad json' });
    b = parsed as DbRow;
  } catch { return out(400, { error: 'bad json' }); }
  const db = service();
  if (b.op === 'list') {
    const { data, error } = await db.from('approvals').select('ref,status,decided_at').in('status', ['approved', 'denied']).is('applied_at', null).not('ref', 'is', null).limit(50);
    if (error) return out(422, { error: error.message });
    return out(200, { ok: true, decisions: data });
  }
  if (b.op === 'ack' && typeof b.ref === 'string' && /^[0-9a-f]{32}$/.test(b.ref)) {
    const { error } = await db.from('approvals').update({ applied_at: new Date().toISOString(), applied_result: String(b.result || '').slice(0, 300) }).eq('ref', b.ref).is('applied_at', null);
    if (error) return out(422, { error: error.message });
    return out(200, { ok: true });
  }
  let loopProject = '';
  if (b.op === 'instructions' || b.op === 'close') {
    const lp = await loopProjectOf(db, a.device);
    if ('error' in lp) return out(503, { error: `the device's project could not be read: ${lp.error}` });
    loopProject = lp.project;
  }
  if (b.op === 'instructions') {
    const { data, error } = await db.from('project_instructions').select('id,action,reason,payload,created_at').eq('to_project', loopProject).eq('status', 'open').order('created_at', { ascending: true }).limit(20);
    if (error) return out(422, { error: error.message });
    return out(200, { ok: true, project: loopProject, instructions: data });
  }
  if (b.op === 'close') {
    if (typeof b.id !== 'number' || !Number.isSafeInteger(b.id) || b.id <= 0) return out(400, { error: 'id must be a positive integer' });
    if (b.status !== 'done' && b.status !== 'refused') return out(400, { error: "status must be 'done' or 'refused'" });
    const result = b.result === undefined ? {} : b.result;
    if (!result || typeof result !== 'object' || Array.isArray(result) || JSON.stringify(result).length > 2000) return out(400, { error: 'result must be an object of at most 2000 characters as JSON' });
    const { data, error } = await db.rpc('loop_instruction_close', { p_id: b.id, p_project: loopProject, p_status: b.status, p_result: result });
    if (error) return out(422, { error: error.message });
    const res = data as DbRow | null;
    if (!res || res.ok !== true) return out(409, { error: (res && res.code) || 'not closed', detail: data });
    return out(200, { ok: true, id: b.id, status: b.status });
  }
  return out(400, { error: 'op must be list, ack, instructions or close' });
});
