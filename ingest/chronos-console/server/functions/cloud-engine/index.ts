// PURPOSE: Cloud engine loop tick — called by Supabase pg_cron (public.chronos_cloud_tick -> pg_net) once a minute.
import { runCloudPass, SERVICE } from './engine.mjs';

// Cloud engine loop tick — called by Supabase pg_cron (public.chronos_cloud_tick -> pg_net) once a minute.
// It is the only door to the cloud pass, and it refuses unless the caller carries the scheduler key that lives in
// Supabase Vault and in this function's secret CHRONOS_CLOUD_KEY. No key, no service key and no value is ever
// printed or returned. The function reads Arbitrum One, quotes three V3 venues and writes public.heartbeats,
// public.cloud_scans, public.opportunities and the project loop event; it cannot sign and sends nothing.
type JsonObject = Record<string, unknown>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json(405, { ok: false, error: 'POST only' });
  const want = Deno.env.get('CHRONOS_CLOUD_KEY') || '';
  if (!want) return json(503, { ok: false, error: 'CHRONOS_CLOUD_KEY is not set on this function; run tools/cloudloop-setup.mjs' });
  const got = req.headers.get('x-chronos-cloud-key') || '';
  if (!same(got, want)) return json(401, { ok: false, error: 'missing or wrong x-chronos-cloud-key' });
  let body: JsonObject = {};
  try {
    const parsed: unknown = await req.json();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed as JsonObject;
  } catch { body = {}; }
  if (body && body.trigger !== undefined && body.trigger !== 'pg_cron' && body.trigger !== 'manual') {
    return json(400, { ok: false, error: "trigger must be 'pg_cron' or 'manual'" });
  }
  const serviceKey = Deno.env.get('SUPABASE_SECRET_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const r = await runCloudPass({
    fetchImpl: fetch, now: Date.now(),
    supabaseUrl: Deno.env.get('SUPABASE_URL') || '',
    serviceKey,
    version: typeof body.version === 'string' && body.version ? body.version.slice(0, 32) : null,
  });
  if (!r.ok) return json(r.status || 503, { ok: false, service: SERVICE, error: r.why });
  return json(200, r);
});
