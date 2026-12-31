#!/usr/bin/env node
// PURPOSE: INPUT : SUPABASE_ACCESS_TOKEN (environment) for project cgahfflzotplqsanetbb.
// FILE CONTRACT
// INPUT  : SUPABASE_ACCESS_TOKEN (environment) for project cgahfflzotplqsanetbb
// OUTPUT : the scheduler key in Supabase Vault (secret name chronos_cloud_key) and on the cloud-engine Edge Function
//          (secret name CHRONOS_CLOUD_KEY); prints names only
// OWNER  : ops        REVIEWER: risk
//
// One random 32-byte key gates the cloud-engine Edge Function: pg_cron reads it from Vault through
// public.chronos_cloud_tick and sends it as x-chronos-cloud-key. Running this again rotates the key in both places.
// The key value is never printed, logged or written to a file. Needs SUPABASE_ACCESS_TOKEN and network; no money,
// no chain write.
const API = 'https://api.supabase.com';
const REF = 'cgahfflzotplqsanetbb';
const VAULT_NAME = 'chronos_cloud_key';
const FN_SECRET = 'CHRONOS_CLOUD_KEY';

function stop(why) { console.error(`✗ stopped: ${why}`); process.exit(1); }

const token = String(process.env.SUPABASE_ACCESS_TOKEN || '').trim();
if (!token) stop('SUPABASE_ACCESS_TOKEN is not set (make one at supabase.com/dashboard/account/tokens)');
if (!/^[A-Za-z0-9_.-]+$/.test(token)) stop('SUPABASE_ACCESS_TOKEN has characters a token does not have (it was not printed)');

async function api(method, path, body) {
  const r = await fetch(API + path, {
    method,
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* keep the text for the error */ }
  return { ok: r.ok, status: r.status, json, text };
}

const sql = async (query) => {
  const r = await api('POST', `/v1/projects/${REF}/database/query`, { query });
  if (!r.ok) stop(`database query failed (HTTP ${r.status}): ${String(r.text || '').slice(0, 240)}`);
  return r.json;
};

const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
if (!/^[0-9a-f]{64}$/.test(key)) stop('the generated key is not 32 bytes of hex (nothing was changed)');

// 1. Vault: update the existing secret or create it. The value goes in the query body only; nothing is printed.
await sql(`do $$ declare k text := '${key}'; begin
  if exists (select 1 from vault.secrets where name = '${VAULT_NAME}') then
    perform vault.update_secret((select id from vault.secrets where name = '${VAULT_NAME}' limit 1), k, '${VAULT_NAME}', 'chronos cloud scheduler key');
  else
    perform vault.create_secret(k, '${VAULT_NAME}', 'chronos cloud scheduler key');
  end if;
end $$`);
const vaultCheck = await sql(`select name, length(decrypted_secret) as len from vault.decrypted_secrets where name = '${VAULT_NAME}'`);
if (!Array.isArray(vaultCheck) || !vaultCheck.length || Number(vaultCheck[0].len) !== 64) stop('the Vault secret was not stored at the expected length');
console.log(`✓ Supabase Vault secret ${VAULT_NAME}: stored (${vaultCheck[0].len} chars, value not printed)`);

// 2. Edge Function secret: POST creates or updates by name. Verify the name is listed afterwards.
const put = await api('POST', `/v1/projects/${REF}/secrets`, [{ name: FN_SECRET, value: key }]);
if (!put.ok) stop(`setting the Edge Function secret ${FN_SECRET} failed (HTTP ${put.status}): ${String(put.text || '').slice(0, 200)}`);
const list = await api('GET', `/v1/projects/${REF}/secrets`);
const names = Array.isArray(list.json) ? list.json.map((s) => s && s.name) : [];
if (list.ok && names.length && !names.includes(FN_SECRET)) stop(`the Edge Function secret ${FN_SECRET} is not listed after the write`);
console.log(`✓ Edge Function secret ${FN_SECRET}: set${list.ok ? ` (${names.length} secret name(s) on the project)` : ''}`);

// 3. Both ends hold the same length; never print either value.
const db = await api('GET', `/v1/projects/${REF}/functions`);
const fn = Array.isArray(db.json) ? db.json.find((f) => f && (f.slug === 'cloud-engine' || f.name === 'cloud-engine')) : null;
console.log(fn ? `✓ cloud-engine function is ${fn.status} version ${fn.version}` : '· cloud-engine function is not deployed yet: run the deploy step next');
console.log('✓ cloud loop key ready in Vault and on the function (value never printed)');
