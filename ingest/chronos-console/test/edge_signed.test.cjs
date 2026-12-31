// PURPOSE: Edge signed.test module or file in chronos-console.
'use strict';
// Runtime proof for the six Supabase edge functions in this repo: each one
// refuses an unsigned POST (401) and accepts a POST signed by an approved
// device (200). The handlers are the real server/functions/*/index.ts files,
// loaded by Node 24 with type stripping; only the Supabase client and the
// Deno runtime shim are test stand-ins. The Ed25519 keypair is generated at
// test time and never leaves this process: it is a test key, not a device key.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { webcrypto } = require('node:crypto');
const { registerHooks } = require('node:module');

const ROOT = path.join(__dirname, '..');
const FUNCTIONS = path.join(ROOT, 'server', 'functions');
const SLUGS = ['alerts', 'decisions', 'ingest', 'insights', 'release', 'vault'];

// --- Supabase client stub ---------------------------------------------------
// One shared object the data: URL module below calls into. It records every
// write so an unsigned call can be checked to write nothing.
const dbState = {
  approvedPub: '',
  calls: [],
  writes: [],
  reset(pub) { this.approvedPub = pub; this.calls = []; this.writes = []; },
  makeQuery,
};

function makeQuery(table) {
  const q = {
    _table: table,
    _eq: null,
    select() { return q; },
    insert(rows) { dbState.writes.push({ table, op: 'insert', rows }); return Promise.resolve({ data: null, error: null }); },
    upsert(rows) { dbState.writes.push({ table, op: 'upsert', rows }); return Promise.resolve({ data: null, error: null }); },
    update(patch) { dbState.writes.push({ table, op: 'update', patch }); return q; },
    delete() { return q; },
    eq(col, val) { if (col === 'pubkey') q._eq = val; return q; },
    in() { return q; },
    is() { return q; },
    neq() { return q; },
    not() { return q; },
    gte() { return q; },
    order() { return q; },
    limit() { return q; },
    maybeSingle() {
      if (table === 'devices' && q._eq && q._eq === dbState.approvedPub) {
        return Promise.resolve({
          data: { id: 'test-device-id', status: 'approved', code: 'TEST-CODE', can_publish: true },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    },
    single() { return q.maybeSingle(); },
    then(resolve, reject) {
      dbState.calls.push({ table });
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    },
  };
  return q;
}

const stubModule = `
export function createClient() {
  const state = globalThis.__CHRONOS_SUPABASE_STUB__;
  return {
    from(table) { return state.makeQuery(table); },
    rpc(name, args) {
      state.calls.push({ rpc: name, args });
      return Promise.resolve({ data: { ok: true }, error: null });
    },
    storage: {
      from() {
        return {
          download: () => Promise.resolve({ data: null, error: null }),
          upload: () => Promise.resolve({ error: null }),
          createSignedUrl: () => Promise.resolve({ data: { signedUrl: 'https://example.test/x' }, error: null }),
        };
      },
    },
  };
}
`;
globalThis.__CHRONOS_SUPABASE_STUB__ = dbState;

const STUB_URL = 'data:text/javascript;base64,' + Buffer.from(stubModule, 'utf8').toString('base64');
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('npm:@supabase/supabase-js')) return { url: STUB_URL, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

// --- Deno runtime shim ------------------------------------------------------
let handler = null;
const env = {
  SUPABASE_URL: 'https://project.example.test',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-test-not-real',
};
globalThis.Deno = {
  env: { get: (name) => env[name] },
  serve: (fn) => { handler = fn; },
};

// --- Ed25519 test keypair ---------------------------------------------------
const enc = new TextEncoder();
const b64 = (buf) => Buffer.from(buf).toString('base64');
let pair;
let testPub = '';
async function makeKeypair() {
  pair = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  testPub = b64(await webcrypto.subtle.exportKey('spki', pair.publicKey));
}
async function sign(ts, body, withKey = pair.privateKey) {
  const msg = enc.encode(`${ts}.${body}`);
  return b64(await webcrypto.subtle.sign('Ed25519', withKey, msg));
}

// Minimal valid body per function: each reaches a 200 only after auth passes.
const VALID = {
  alerts: JSON.stringify({ kind: 'verify', title: 'signed probe' }),
  decisions: JSON.stringify({ op: 'list' }),
  ingest: JSON.stringify({ table: 'agent_events', rows: [{ agent: 'probe', severity: 'info', source: 'edge_signed.test', message: 'signed probe' }] }),
  insights: '{}',
  release: JSON.stringify({ op: 'executors' }),
  vault: JSON.stringify({ name: 'alert_email', secret: 'probe@example.test' }),
};

async function loadHandler(slug) {
  handler = null;
  const entry = path.join(FUNCTIONS, slug, 'index.ts');
  await import(pathToFileURL(entry).href + '?v=' + Date.now());
  assert.ok(handler, `${slug}: Deno.serve did not register a handler`);
  return handler;
}

async function call(fn, headers, body) {
  const req = new Request('https://project.example.test/functions/v1/probe', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  });
  const res = await fn(req);
  const text = await res.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* keep raw text in messages */ }
  return { status: res.status, body: parsed, text };
}

test.before(async () => { await makeKeypair(); });

test('every function refuses an unsigned POST (401) and writes nothing', async () => {
  for (const slug of SLUGS) {
    const fn = await loadHandler(slug);
    dbState.reset(testPub);
    const res = await call(fn, {}, VALID[slug]);
    assert.strictEqual(res.status, 401, `${slug}: unsigned must be 401, got ${res.status} ${res.text}`);
    assert.strictEqual(dbState.writes.length, 0, `${slug}: an unsigned call must write nothing`);
  }
});

test('every function accepts a signed POST from an approved device (200)', async () => {
  for (const slug of SLUGS) {
    const fn = await loadHandler(slug);
    dbState.reset(testPub);
    const ts = String(Date.now());
    const sig = await sign(ts, VALID[slug]);
    const res = await call(fn, { 'x-device-pub': testPub, 'x-chronos-ts': ts, 'x-chronos-sig': sig }, VALID[slug]);
    assert.strictEqual(res.status, 200, `${slug}: signed by approved device must be 200, got ${res.status} ${res.text}`);
    assert.ok(res.body && res.body.ok === true, `${slug}: response must say ok:true, got ${res.text}`);
  }
});

test('every function refuses a bad signature (401)', async () => {
  for (const slug of SLUGS) {
    const fn = await loadHandler(slug);
    dbState.reset(testPub);
    const ts = String(Date.now());
    const other = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
    const sig = await sign(ts, VALID[slug], other.privateKey);
    const res = await call(fn, { 'x-device-pub': testPub, 'x-chronos-ts': ts, 'x-chronos-sig': sig }, VALID[slug]);
    assert.strictEqual(res.status, 401, `${slug}: wrong key must be 401, got ${res.status} ${res.text}`);
    assert.strictEqual(dbState.writes.length, 0, `${slug}: a bad signature must write nothing`);
  }
});

test('every function refuses a signed body altered after signing (401)', async () => {
  for (const slug of SLUGS) {
    const fn = await loadHandler(slug);
    dbState.reset(testPub);
    const ts = String(Date.now());
    const sig = await sign(ts, VALID[slug]);
    const changed = VALID[slug] + ' '; // same JSON value, one byte different from what was signed
    const res = await call(fn, { 'x-device-pub': testPub, 'x-chronos-ts': ts, 'x-chronos-sig': sig }, changed);
    assert.strictEqual(res.status, 401, `${slug}: tampered body must be 401, got ${res.status} ${res.text}`);
    assert.strictEqual(dbState.writes.length, 0, `${slug}: a tampered body must write nothing`);
  }
});

test('every function refuses a signed call with a stale timestamp (401)', async () => {
  for (const slug of SLUGS) {
    const fn = await loadHandler(slug);
    dbState.reset(testPub);
    const ts = String(Date.now() - 120_000);
    const sig = await sign(ts, VALID[slug]);
    const res = await call(fn, { 'x-device-pub': testPub, 'x-chronos-ts': ts, 'x-chronos-sig': sig }, VALID[slug]);
    assert.strictEqual(res.status, 401, `${slug}: stale signature must be 401, got ${res.status} ${res.text}`);
    assert.strictEqual(dbState.writes.length, 0, `${slug}: a stale call must write nothing`);
  }
});

test.after(() => {
  console.log('\nedge signed-call proof: ' + SLUGS.join(', ') + ' (unsigned 401, signed 200, bad/stale/tampered 401)');
});
