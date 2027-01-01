// PURPOSE: Loopdeploy.test module or file in chronos-console.
'use strict';
// deploy/loop-deploy.sh (T0: it applies the migrations and deploys the functions on your Supabase project), run for real
// in a copy of the repository against a local stand-in for the Supabase Management API. The script, curl, node, the
// migration files, the release gate's own fingerprint and `chronos release-check --record-deployed` / `seal --yes` all
// run as they do on your laptop. Two stand-ins: the HTTP server below for https://api.supabase.com (it records each
// call instead of running the SQL) and a recorder for the Supabase CLI. Their real counterpart is the owner's run
// against the live project, whose step 3 reads loop_health and cron.job back and lists the deployed functions
// (ACTIVE, verify_jwt false); the SQL itself is run on a real Postgres by tooling/test/project-loop-steps.pg.test.mjs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..', '..');
const SCRIPT = path.join(REPO, 'deploy', 'loop-deploy.sh');
const REF = 'abcdefghijklmnopqrst';
const TOKEN = 'sbp_test0123456789abcdef0123456789abcdef';
const MIGS = fs.readdirSync(path.join(ROOT, 'server', 'migrations')).filter((f) => f.endsWith('.sql')).sort();
const SKIP_TOP = new Set(['node_modules', 'data', '.git']);

/** a repository copy the script can change: deploy/, supabase/functions links, and the console (node_modules shared) */
function stage() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loop-deploy-'));
  fs.mkdirSync(path.join(root, 'deploy'));
  fs.copyFileSync(SCRIPT, path.join(root, 'deploy', 'loop-deploy.sh'));
  const con = path.join(root, 'ingest', 'chronos-console');
  fs.mkdirSync(con, { recursive: true });
  for (const ent of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (SKIP_TOP.has(ent.name)) continue;
    fs.cpSync(path.join(ROOT, ent.name), path.join(con, ent.name), { recursive: true });
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(con, 'node_modules'), 'dir');
  // the repository root's supabase/functions holds one link per function to the console's real code
  fs.mkdirSync(path.join(root, 'supabase', 'functions'), { recursive: true });
  for (const f of fs.readdirSync(path.join(con, 'server', 'functions'))) fs.symlinkSync(path.join('..', '..', 'ingest', 'chronos-console', 'server', 'functions', f), path.join(root, 'supabase', 'functions', f), 'dir');
  // the CLI stand-in: records its arguments, and refuses unless the token reached it through the environment and the
  // function's code is where `supabase functions deploy` looks for it (supabase/functions/<name>/index.ts)
  const log = path.join(root, 'cli.log');
  fs.writeFileSync(path.join(root, 'fakecli.sh'), [
    '#!/bin/sh',
    `printf '%s\\n' "$*" >> '${log}'`,
    `[ "$SUPABASE_ACCESS_TOKEN" = '${TOKEN}' ] || { echo 'the token did not reach the CLI' >&2; exit 3; }`,
    '[ -f "supabase/functions/$3/index.ts" ] || { echo "no code for $3" >&2; exit 4; }',
    '',
  ].join('\n'));
  return { root, con, log, cli: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []) };
}

/** the Management API stand-in: every call recorded; `fail` refuses the query that contains it; `jwt` is what it lists */
function fakeApi({ fail = null, jwt = false } = {}) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const call = { method: req.method, url: req.url, auth: req.headers.authorization || null, body: body ? JSON.parse(body) : null };
      calls.push(call);
      const send = (code, j) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
      if (call.auth !== `Bearer ${TOKEN}`) return send(401, { message: 'Unauthorized' });
      if (req.method === 'POST' && req.url === `/v1/projects/${REF}/database/query`) {
        const q = call.body.query;
        if (fail && q.includes(fail)) return send(400, { message: 'ERROR: 42601: syntax error at or near "stand-in"' });
        if (/from public\.loop_health/.test(q)) return send(201, ['cascade', 'chronos', 'honeycomb', 'keeper', 'portal', 'relay', 'research'].map((p) => ({ project: p, state: p === 'cascade' || p === 'portal' ? 'unwatched' : 'ok', quiet_seconds: 10, errors_last_hour: 0, open_instructions: 0 })));
        if (/from cron\.job/.test(q)) return send(201, [{ jobname: 'chronos-loop-feedback', schedule: '*/5 * * * *' }, { jobname: 'chronos-loop-prune', schedule: '29 11 * * *' }]);
        return send(201, []);
      }
      if (req.method === 'GET' && req.url === `/v1/projects/${REF}/functions`) {
        return send(200, ['alerts', 'cloud-engine', 'decisions', 'ingest', 'insights', 'release', 'vault'].map((slug, i) => ({ slug, name: slug, status: 'ACTIVE', version: 4 + i, verify_jwt: jwt })));
      }
      return send(404, { message: 'not found' });
    });
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res({ url: `http://127.0.0.1:${server.address().port}`, calls, close: () => new Promise((r) => server.close(r)) })));
}

function run(root, args, env) {
  return new Promise((resolve) => {
    const base = { ...process.env, CHRONOS_NO_RESTART: '1', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' };
    delete base.SUPABASE_ACCESS_TOKEN; delete base.SUPABASE_API_URL; delete base.SUPABASE_CLI;
    const p = spawn(process.env.LOOP_DEPLOY_SHELL || 'sh', [path.join('deploy', 'loop-deploy.sh'), ...args], { cwd: root, env: { ...base, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.stdin.end();
    p.on('close', (code) => resolve({ code, out }));
  });
}
/** what the release gate would say about the copy (lib/releasegate.cjs, the same code the script uses) */
function changedIn(con) {
  const G = require(path.join(con, 'lib', 'releasegate.cjs'));
  const rec = JSON.parse(fs.readFileSync(path.join(con, 'server', 'DEPLOYED.json'), 'utf8'));
  const now = G.serverFingerprint();
  delete require.cache[require.resolve(path.join(con, 'lib', 'releasegate.cjs'))];
  return { rec, now, changed: Object.keys(now.functions).filter((f) => rec.functions[f] !== now.functions[f]) };
}

test('loop-deploy applies every migration in filename order, deploys the changed functions, checks them and records the deploy', async () => {
  const s = stage(); const api = await fakeApi();
  try {
    const before = changedIn(s.con);
    const expected = [...new Set([...before.changed, 'ingest', 'decisions'])].sort();
    const r = await run(s.root, [REF, '--yes'], { SUPABASE_API_URL: api.url, SUPABASE_CLI: `sh ${path.join(s.root, 'fakecli.sh')}`, SUPABASE_ACCESS_TOKEN: TOKEN });
    assert.strictEqual(r.code, 0, r.out);
    // 1. every migration, whole, in filename order, then the two checks, then the function list
    const queries = api.calls.filter((c) => c.method === 'POST').map((c) => c.body.query);
    assert.strictEqual(queries.length, MIGS.length + 2);
    MIGS.forEach((f, i) => assert.strictEqual(queries[i], fs.readFileSync(path.join(s.con, 'server', 'migrations', f), 'utf8'), `${f} is sent whole, as call ${i + 1}`));
    assert.match(queries[MIGS.length], /from public\.loop_health/);
    assert.match(queries[MIGS.length + 1], /from cron\.job/);
    assert.deepStrictEqual(api.calls.filter((c) => c.method === 'GET').map((c) => c.url), [`/v1/projects/${REF}/functions`]);
    assert.ok(api.calls.every((c) => c.auth === `Bearer ${TOKEN}`), 'every call carries the token, in the header');
    // 2. the changed functions and ingest and decisions, JWT verification off
    assert.deepStrictEqual(s.cli(), expected.map((f) => `functions deploy ${f} --remote=${REF} --no-verify-jwt --use-api --yes`));
    // 3. the check is printed
    assert.match(r.out, /✓ pg_cron chronos-loop-feedback \*\/5 \* \* \* \*/);
    for (const f of expected) assert.match(r.out, new RegExp(`✓ ${f} version \\d+ ACTIVE, verify_jwt false`));
    // 4. recorded: the release gate's server step now agrees, and the copy is sealed again
    const after = changedIn(s.con);
    assert.deepStrictEqual(after.changed, [], 'server/DEPLOYED.json records exactly what is shipped');
    assert.strictEqual(after.rec.schema, after.now.schema);
    assert.match(r.out, /git add ingest\/chronos-console\/server\/DEPLOYED\.json ingest\/chronos-console\/SEAL\.json && git commit/);
    assert.ok(!r.out.includes(TOKEN), 'the token is never printed');
  } finally { await api.close(); fs.rmSync(s.root, { recursive: true, force: true }); }
});

test('loop-deploy stops at the first refused migration, names it, deploys nothing and records nothing', async () => {
  const s = stage(); const api = await fakeApi({ fail: 'create or replace function public.loop_feedback()' });
  try {
    const rec = fs.readFileSync(path.join(s.con, 'server', 'DEPLOYED.json'), 'utf8');
    const r = await run(s.root, [REF, '--yes'], { SUPABASE_API_URL: api.url, SUPABASE_CLI: `sh ${path.join(s.root, 'fakecli.sh')}`, SUPABASE_ACCESS_TOKEN: TOKEN });
    assert.strictEqual(r.code, 1);
    assert.match(r.out, /✗ stopped: migration 2026-12-15-loop-feedback\.sql was refused \(HTTP 400\)/);
    assert.match(r.out, /42601: syntax error at or near/, 'the database\'s own answer is shown');
    const sent = api.calls.map((c) => c.body && c.body.query);
    assert.strictEqual(sent.length, MIGS.indexOf('2026-12-15-loop-feedback.sql') + 1, 'nothing after the refused file is sent');
    assert.deepStrictEqual(s.cli(), [], 'no function is deployed');
    assert.strictEqual(fs.readFileSync(path.join(s.con, 'server', 'DEPLOYED.json'), 'utf8'), rec, 'nothing is recorded');
  } finally { await api.close(); fs.rmSync(s.root, { recursive: true, force: true }); }
});

test('loop-deploy refuses to record a function that came up with JWT verification on', async () => {
  const s = stage(); const api = await fakeApi({ jwt: true });
  try {
    const rec = fs.readFileSync(path.join(s.con, 'server', 'DEPLOYED.json'), 'utf8');
    const r = await run(s.root, [REF, '--yes'], { SUPABASE_API_URL: api.url, SUPABASE_CLI: `sh ${path.join(s.root, 'fakecli.sh')}`, SUPABASE_ACCESS_TOKEN: TOKEN });
    assert.strictEqual(r.code, 1);
    assert.match(r.out, /verify_jwt true \(needs ACTIVE and false\)/);
    assert.match(r.out, /✗ stopped: a deployed function is not ACTIVE with JWT verification off/);
    assert.strictEqual(fs.readFileSync(path.join(s.con, 'server', 'DEPLOYED.json'), 'utf8'), rec);
  } finally { await api.close(); fs.rmSync(s.root, { recursive: true, force: true }); }
});

test('loop-deploy --dry-run sends nothing, deploys nothing and needs no token', async () => {
  const s = stage(); const api = await fakeApi();
  try {
    const r = await run(s.root, ['--dry-run', REF], { SUPABASE_API_URL: api.url, SUPABASE_CLI: `sh ${path.join(s.root, 'fakecli.sh')}` });
    assert.strictEqual(r.code, 0, r.out);
    assert.strictEqual(api.calls.length, 0); assert.deepStrictEqual(s.cli(), []);
    for (const f of MIGS) assert.ok(r.out.includes(f), `the plan names ${f}`);
    assert.match(r.out, /✓ dry run: nothing was sent and nothing was changed/);
  } finally { await api.close(); fs.rmSync(s.root, { recursive: true, force: true }); }
});

test('loop-deploy refuses before any call: no token and no terminal, no confirmation, a bad ref, a foreign API host', async () => {
  const s = stage(); const api = await fakeApi();
  const env = { SUPABASE_API_URL: api.url, SUPABASE_CLI: `sh ${path.join(s.root, 'fakecli.sh')}` };
  try {
    let r = await run(s.root, [REF, '--yes'], env);
    assert.strictEqual(r.code, 1); assert.match(r.out, /SUPABASE_ACCESS_TOKEN is not set and there is no terminal to type it in/);
    r = await run(s.root, [REF], { ...env, SUPABASE_ACCESS_TOKEN: TOKEN });
    assert.strictEqual(r.code, 1); assert.match(r.out, /no terminal to confirm on: run with --yes/);
    r = await run(s.root, ['NotAProjectRef', '--yes'], { ...env, SUPABASE_ACCESS_TOKEN: TOKEN });
    assert.strictEqual(r.code, 1); assert.match(r.out, /the project ref must be 20 lowercase letters/);
    r = await run(s.root, [REF, '--yes'], { ...env, SUPABASE_ACCESS_TOKEN: 'sbp_x y' });
    assert.strictEqual(r.code, 1); assert.match(r.out, /it was not printed/); assert.ok(!r.out.includes('sbp_x y'));
    for (const bad of ['https://api.example.com', 'http://127.0.0.1:1@evil.example', 'http://localhost:8080/../x']) {
      r = await run(s.root, [REF, '--yes'], { ...env, SUPABASE_API_URL: bad, SUPABASE_ACCESS_TOKEN: TOKEN });
      assert.strictEqual(r.code, 1, bad); assert.match(r.out, /the token is sent nowhere else|nothing more/, bad);
    }
    assert.strictEqual(api.calls.length, 0, 'no refusal sent anything'); assert.deepStrictEqual(s.cli(), []);
  } finally { await api.close(); fs.rmSync(s.root, { recursive: true, force: true }); }
});

test('loop-deploy never puts the token on a command line or in a file', () => {
  const src = fs.readFileSync(SCRIPT, 'utf8');
  const uses = src.split('\n').filter((l) => /\$\{?SUPABASE_ACCESS_TOKEN/.test(l) && !/^\s*#/.test(l));
  assert.ok(uses.length >= 3);
  for (const l of uses) {
    // the printf builtin into curl's stdin (-H @-), an empty test, or the shape check: never an argument to a program
    assert.match(l, /printf 'Authorization: Bearer %s\\n' "\$SUPABASE_ACCESS_TOKEN" \| curl -sS -X "\$1" -H @-|\[ -z "\$\{SUPABASE_ACCESS_TOKEN:-\}" \]|case "\$SUPABASE_ACCESS_TOKEN" in/, l);
  }
  assert.doesNotMatch(src, />\s*"?\$WORK\/[^"\s]*"?\s*<<|echo "\$SUPABASE_ACCESS_TOKEN"/);
  assert.match(src, /stty -echo/, 'typed with echo off');
  // the repository root's links are what `supabase functions deploy` reads
  const fdir = path.join(REPO, 'supabase', 'functions');
  if (fs.existsSync(fdir)) for (const f of fs.readdirSync(path.join(ROOT, 'server', 'functions'))) assert.strictEqual(fs.realpathSync(path.join(fdir, f)), fs.realpathSync(path.join(ROOT, 'server', 'functions', f)), `supabase/functions/${f} links to the console's code`);
});
