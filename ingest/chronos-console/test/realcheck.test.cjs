// PURPOSE: Realcheck.test module or file in chronos-console.
'use strict';
// Every stand-in has a real counterpart (test/counterparts.json → lib/realcheck.cjs), the contract v2 probe works
// end to end on the stand-ins (so a failure on Arbitrum One means the real protocol differs, not that the probe is
// broken), and a check that could not run is never reported as a pass.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers } = require('ethers');
const evm = require('./evm.cjs');
const RC = require('../lib/realcheck.cjs');
const { runProbe } = require('../lib/v2probe.cjs');

const T = __dirname;
const reg = JSON.parse(fs.readFileSync(path.join(T, 'counterparts.json'), 'utf8'));

function discover() {
  const tests = fs.readdirSync(T).filter((f) => f.endsWith('.cjs') && f !== path.basename(__filename) && f !== 'mutate.cjs');
  const read = (f) => fs.readFileSync(path.join(T, f), 'utf8');
  const contracts = fs.readdirSync(path.join(T, 'mocks')).filter((f) => f.endsWith('.sol')).flatMap((f) => [...read(path.join('mocks', f)).matchAll(/^contract (\w+)/gm)].map((m) => m[1]));
  const fixtures = [...fs.readdirSync(path.join(T, 'fixtures')).filter((f) => f.endsWith('.json')), ...fs.readdirSync(path.join(T, 'fixtures', 'v2')).map((f) => 'v2/' + f)];
  const fakes = ['devchain.cjs', 'portal:render_test.js']; // the portal's own render test enforces its side
  for (const f of tests) {
    const s = read(f);
    for (const m of s.matchAll(/function (fake\w+)/g)) fakes.push(m[1]);
    if (/createServer\(/.test(s)) fakes.push('server:' + f);
    if (/new BlockFeed\(/.test(s)) fakes.push('feed:' + f);
    if (/fetchImpl/.test(s)) fakes.push('fetch:' + f);
  }
  return { contracts, fixtures, fakes: [...new Set(fakes)] };
}

function problemsFor(found, reg) {
  const problems = [];
  for (const [group, names] of Object.entries(found)) {
    for (const n of names) if (!reg[group][n]) problems.push(`${group}: ${n} has no real counterpart in test/counterparts.json`);
    for (const n of Object.keys(reg[group])) if (!names.includes(n)) problems.push(`${group}: ${n} is registered but no longer used`);
    for (const [n, e] of Object.entries(reg[group])) {
      if (!e.real || !e.checks || !e.checks.length) problems.push(`${group}: ${n} names no real system or check`);
      for (const c of e.checks || []) if (!RC.CHECKS[c]) problems.push(`${group}: ${n} → check ${c} does not exist in lib/realcheck.cjs`);
    }
  }
  const used = new Set(Object.values(reg).filter((g) => typeof g === 'object').flatMap((g) => Object.values(g).flatMap((e) => e.checks || [])));
  for (const id of Object.keys(RC.CHECKS)) if (!used.has(id) && !['rpc-is-arbitrum', 'contract-deployed'].includes(id)) problems.push(`check ${id} answers no stand-in`);
  return problems;
}

test('every stand-in is paired with a real system and a real check that exists', () => {
  assert.deepStrictEqual(problemsFor(discover(), reg), []);
});

test('the guard objects to an orphan stand-in, a stale entry and a check that does not exist', () => {
  const found = discover();
  const orphan = problemsFor({ ...found, contracts: [...found.contracts, 'MockOrphan'] }, reg);
  assert.ok(orphan.some((p) => p.includes('MockOrphan has no real counterpart')));
  const stale = problemsFor({ ...found, fakes: found.fakes.filter((f) => f !== 'fakeKms') }, reg);
  assert.ok(stale.some((p) => p.includes('fakeKms is registered but no longer used')));
  const bad = JSON.parse(JSON.stringify(reg)); bad.fakes.fakeKms.checks = ['no-such-check'];
  assert.ok(problemsFor(found, bad).some((p) => p.includes('no-such-check does not exist')));
});

test('a check that could not run is reported as not run, never as a pass', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-')); const env = path.join(dir, '.env');
  fs.writeFileSync(env, 'ARB_RPC_URL=\nCHRONOS_ALERT_WEBHOOK_URL=off\n', { mode: 0o600 }); // off: the default (your portal) is checked against the real project by verify-real
  const keep = {}; for (const k of Object.keys(process.env)) if (/^(ARBITRUM_WSS_URL|ARB_WSS_URL|ALCHEMY_WSS_URL|CHRONOS_EXECUTOR_KMS_KEY|CHRONOS_ALERT_WEBHOOK_URL|OPENROUTER_API_KEY|CHRONOS_FLASH_ARB_ADDRESS|CONTRACT_ADDRESS|ARB_RPC_URL|RPC_URL|ARBITRUM_RPC_URL|ALCHEMY_RPC_URL|ARB_PRIVATE_RPC|ALCHEMY_API_KEY|INFURA_API_KEY|SWIFTNODES_API_KEY|GETBLOCK_API_KEY)$/.test(k) || /^(DRPC|ANKR|CHAINSTACK|GETBLOCK)_/.test(k)) { keep[k] = process.env[k]; delete process.env[k]; } // hermetic: live RPC keys in this shell would satisfy loadConfig and flip the expected fail
  try {
    const r = await RC.verifyReal({ envFile: env, only: ['wss-feed', 'kms-signer', 'alert-webhook', 'ai-agent', 'contract-deployed', 'rpc-is-arbitrum'], dataDir: dir });
    const by = Object.fromEntries(r.results.map((x) => [x.id, x.status]));
    assert.deepStrictEqual(by, { 'rpc-is-arbitrum': RC.FAIL, 'wss-feed': RC.SKIP, 'contract-deployed': RC.SKIP, 'kms-signer': RC.SKIP, 'alert-webhook': RC.SKIP, 'ai-agent': RC.SKIP });
    assert.ok(fs.existsSync(path.join(dir, 'live', 'realcheck.json')), 'result recorded');
  } finally { for (const [k, v] of Object.entries(keep)) if (v !== undefined) process.env[k] = v; }
});

test('the contract v2 probe passes every check on the stand-ins and fails on a lying router, a low fee, a foreign pool', async () => {
  const provider = new ethers.BrowserProvider(evm.provider({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, miner: { blockGasLimit: '0x3B9ACA00', callGasLimit: '0x3B9ACA00' }, wallet: { deterministic: true, totalAccounts: 2, defaultBalance: 100000 } }));
  const owner = await provider.getSigner(0); const A = (c) => c.getAddress();
  const art = (n) => JSON.parse(fs.readFileSync(path.join(T, 'fixtures', 'v2', n + '.json'), 'utf8'));
  const deploy = async (n, ...a) => { const c = await new ethers.ContractFactory(art(n).abi, art(n).bytecode, owner).deploy(...a); await c.waitForDeployment(); return c; };
  const usdc = await deploy('MockToken', 'USDC', 6), usdt = await deploy('MockNoReturnToken'), weth = await deploy('MockWETH');
  const [U, W, Tt] = await Promise.all([A(usdc), A(weth), A(usdt)]);
  const aave = await deploy('MockAavePool', 5n), vault = await deploy('MockBalancerVaultFull'), morpho = await deploy('MockMorpho'), pm = await deploy('MockPoolManager');
  const r1 = await deploy('MockRouter'), v2r = await deploy('MockV2Router'), v3f = await deploy('MockV3Factory'), v2f = await deploy('MockV2Factory');
  const pool = await deploy('MockV3Pool', await A(v3f), U, W, 500); await v3f.register(U, W, 500, await A(pool));
  if (U.toLowerCase() < W.toLowerCase()) await pool.setRate(5n * 10n ** 8n, 1n); else await pool.setRate(1n, 5n * 10n ** 8n);
  const pair = await deploy('MockV2Pair', await A(v2f), W, U, 30n); await v2f.register(W, U, await A(pair));
  const E = (n) => BigInt(n) * 10n ** 18n, M = (n) => BigInt(n) * 10n ** 6n;
  await weth.mint(await A(pair), E(1000)); await usdc.mint(await A(pair), M(2_000_000)); await pair.sync();
  for (const t of [usdc, usdt]) for (const x of [aave, vault, morpho, pm, r1, v2r]) await t.mint(await A(x), M(10_000_000));
  // v2.1 venues: a pool keyed by tick spacing (Aero Slipstream style) and an Algebra pool (Camelot style), same price as the Uniswap pool
  const tsf = await deploy('MockV3FactoryTS'), alg = await deploy('MockAlgebraFactory');
  for (const [fac, reg] of [[tsf, (p) => tsf.register(U, W, 100, p)], [alg, (p) => alg.register(U, W, p)]]) {
    const p = await deploy('MockV3Pool', await A(fac), U, W, 100);
    if (U.toLowerCase() < W.toLowerCase()) await p.setRate(5n * 10n ** 8n, 1n); else await p.setRate(1n, 5n * 10n ** 8n);
    await weth.mint(await A(p), E(1000)); await reg(await A(p));
  }
  const curve = await deploy('MockCurvePool', U, Tt, 1n, 1n); await usdt.mint(await A(curve), M(10_000_000)); await r1.setRate(Tt, U, 1n, 1n); // USDC → USDT0 on Curve, back 1:1 on Uniswap V3
  await usdc.mint(await A(pool), M(10_000_000)); await weth.mint(await A(pool), E(1000));
  for (const x of [r1, v2r]) await weth.mint(await A(x), E(1000));
  await r1.setRate(W, U, 2020n * 10n ** 6n, 10n ** 18n); await r1.setRate(W, Tt, 2000n * 10n ** 6n, 10n ** 18n); await v2r.setRate(W, U, 2000n * 10n ** 6n, 10n ** 18n);
  const cfg = { aave: await A(aave), vault: await A(vault), weth: W, usdc: U, usdt: Tt, v3Factories: [await A(v3f)], v3Routers: [await A(r1)], v2Factories: [await A(v2f)], v2Fees: [30], v2Routers: [await A(v2r)], probeWeth: E(10), dumpWeth: E(1), sizes: [M(100), M(1000), M(5000)], morpho: await A(morpho), v4: await A(pm), curvePools: [await A(curve)], cl: [await A(tsf), await A(alg)], clModes: [1, 2], clFees: [100, 0] };
  const opts = { from: await owner.getAddress(), value: E(20), gas: 900_000_000n };
  const dir = path.join(__dirname, '..', 'contracts', 'v2');
  const good = await runProbe(provider, cfg, dir, opts);
  assert.deepStrictEqual(good.filter((c) => !c.ok).map((c) => c.name), []);
  assert.strictEqual(good.length, 18, 'incl. the Morpho, Uniswap V4, Curve and v2.1-venue checks');
  assert.strictEqual(good.find((c) => c.name === 'venue-legs-real').values[0], '2', 'both v2.1 venues traded through the contract');
  const curveRow = good.find((c) => c.name === 'curve-leg-real'); assert.strictEqual(curveRow.values[0], '1', 'the Curve pool traded');
  assert.ok(good.find((c) => c.name === 'real-profit-v4').values[1] !== '0', 'a real V4 loan made the same profit route work');
  const lax = await deploy('MockLaxRouter'); await usdc.mint(await A(lax), M(10_000_000)); await lax.setRate(W, U, 2020n * 10n ** 6n, 10n ** 18n); await lax.setPayBps(9000n);
  const other = await deploy('MockV3Factory'); await other.register(U, W, 500, await A(pool));
  const bad = await runProbe(provider, { ...cfg, v2Fees: [20], v3Routers: [await A(r1), await A(lax)], v3Factories: [await A(v3f), await A(other)] }, dir, opts);
  const failed = bad.filter((c) => !c.ok).map((c) => c.name).sort();
  assert.deepStrictEqual(failed, ['pair-fee-matches-setting', 'pools-belong-to-their-factory', 'routers-pay-what-they-report']);
});

test('grants: server/schema.sql revokes anon on every table and view it creates, and the live comparison catches a grant that is still there', async () => {
  const G = require('../lib/grants.cjs');
  const exp = G.expected();
  assert.ok(exp.relations.length >= 28, 'every table and view is read out of server/schema.sql');
  assert.deepStrictEqual(exp.relations.filter((r) => r.anonOpen !== false).map((r) => `${r.name} (${r.kind})`), [],
    'each relation the schema creates is revoked from anon (the live check compares the deployed database with this)');
  // a view shipped without its revoke is caught without the live database, by the suite the gate runs
  const loose = G.differences(G.expected('create or replace view public.leaky with (security_invoker = true) as select 1 as x;'), []);
  assert.match(G.report(loose).join('; '), /server\/schema\.sql creates leaky \(view\) and never revokes anon on it/);
  // the schema revokes it and the deployed database still answers a signed-out read: both halves are named
  const sql = 'create table public.kept (id int); revoke all on public.kept from anon, authenticated;';
  const open = G.report(G.differences(G.expected(sql), [{ name: 'kept', live: 'open', why: '1 row(s) came back' }])).join('; ');
  assert.match(open, /may still select 1 of the 1 relations/, 'the grant that survived is counted');
  assert.match(open, /1 of them return rows now \(kept\)/, 'and named');
  assert.match(open, /run the revoke from server\/schema\.sql on the deployed database/, 'and says what to do about it');
  assert.deepStrictEqual(G.report(G.differences(G.expected(sql), [{ name: 'kept', live: 'closed', why: '' }])), [], 'revoked live: no difference');
  assert.deepStrictEqual(G.report(G.differences(G.expected(sql), [{ name: 'kept', live: 'error', why: 'timed out' }])), ['could not be asked: kept: timed out'], 'a relation that could not be asked is never a pass');
});

test('grants check: the relations anon may still select fail and are named; a refused key is not run', async () => {
  const keptUrl = process.env.CHRONOS_PORTAL_SUPABASE_URL;
  process.env.CHRONOS_PORTAL_SUPABASE_URL = 'https://abcdefghijklmnop.supabase.co';
  try {
    const refuse = async () => ({ status: 401, text: async () => '{"message":"Invalid API key"}' });
    const noKey = await RC.CHECKS['portal-grants'].run({ fetchImpl: refuse });
    assert.strictEqual(noKey.status, RC.SKIP, 'a refused key is not a leak report');
    assert.match(noKey.detail, /CHRONOS_PORTAL_PUBLISHABLE_KEY is not set and the built-in key/, 'names the missing key');
    assert.match(noKey.detail, /the grants cannot be asked/, 'says what could not be asked');
    // the real schema's relations, answered by a portal that closes all but three (and allows one with no rows)
    const withRows = new Set(['chain_policies', 'mainnet_progress', 'chain_numbers']);
    const fake = async (url) => {
      const t = url.split('/rest/v1/')[1].split('?')[0];
      if (withRows.has(t)) return { status: 200, text: async () => '[{"key":"trades_studied"}]' };
      if (t === 'genie_threads') return { status: 200, text: async () => '[]' };
      return { status: 401, text: async () => `{"code":"42501","message":"permission denied for table ${t}"}` };
    };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grants-run-'));
    const leak = await RC.CHECKS['portal-grants'].run({ fetchImpl: fake, dataDir: dir });
    assert.strictEqual(leak.status, RC.FAIL);
    // the block the check printed is on disk, pasteable as it stands, next to the answer the console reads
    const block = fs.readFileSync(path.join(dir, 'live', 'grants.sql'), 'utf8');
    assert.match(block, /^revoke all on public\..* from anon, authenticated;\n/, 'the file opens with the first revoke');
    assert.match(block, /grant \w+[^;]* to authenticated;\n$/, 'and ends with the grant back');
    assert.ok(block.trim().split('\n').every((l) => /^(revoke|grant) .*;$/.test(l)), 'the file holds the statements and nothing else');
    assert.match(fs.readFileSync(path.join(dir, 'live', 'grants.json'), 'utf8'), /"status": "fail"/, 'the last answer is beside it');
    assert.match(leak.detail, /may still select 4 of the 28 relations/, 'three with rows and one anon may select but which is empty');
    assert.match(leak.detail, /3 of them return rows now \(mainnet_progress, chain_policies, chain_numbers\)/, 'the leaked views are named, in the schema\'s order');
    assert.match(leak.detail, /run the revoke from server\/schema\.sql on the deployed database, then chronos verify-real/, 'prints the fix');
    const closed = async () => ({ status: 401, text: async () => '{"code":"42501","message":"permission denied"}' });
    const ok = await RC.CHECKS['portal-grants'].run({ fetchImpl: closed, dataDir: dir });
    assert.strictEqual(ok.status, RC.PASS);
    assert.strictEqual(fs.existsSync(path.join(dir, 'live', 'grants.sql')), false, 'a closed database leaves no block to paste by mistake');
    assert.match(ok.detail, /28 tables and views from server\/schema\.sql: each revokes anon, and a signed-out visitor may select none of them/);
    const down = async () => { throw new Error('ECONNREFUSED'); };
    const unknown = await RC.CHECKS['portal-grants'].run({ fetchImpl: down });
    assert.strictEqual(unknown.status, RC.SKIP, 'nothing could be asked: not run, never a pass');
    assert.match(unknown.detail, /28 of 28 relations could not be asked/);
  } finally { if (keptUrl === undefined) delete process.env.CHRONOS_PORTAL_SUPABASE_URL; else process.env.CHRONOS_PORTAL_SUPABASE_URL = keptUrl; }
});

test('grants: the fix it prints is the schema\'s own statements, and the last answer is kept for the console', () => {
  const G = require('../lib/grants.cjs');
  const exp = G.expected();
  const st = G.sql({ readable: ['route_insights', 'mainnet_progress', 'genie_threads'] }, exp);
  assert.ok(st.length && st.every((s) => /;$/.test(s) && !/\n/.test(s)), 'each line is one terminated statement');
  assert.strictEqual(st.filter((s) => /^revoke all on public\.route_insights, public\.profit_gap, public\.mainnet_progress/.test(s)).length, 1, 'a statement that closes several relations is printed once');
  assert.ok(st.includes('grant insert on public.genie_threads to authenticated;'), 'the grant back is the schema\'s own text');
  assert.strictEqual(st.filter((s) => /^grant /.test(s)).length, 3, 'the group select, plus genie_threads insert and update');
  assert.ok(st.findIndex((s) => /^revoke /.test(s)) < st.findIndex((s) => /^grant /.test(s)), 'every revoke comes before the grants: a grant that ran first would be wiped by its revoke');
  // the report says where to paste it, then the statements themselves
  const rep = G.report({ readable: ['genie_threads'], rows: [], neverRevoked: [], missing: [], unknown: [], relations: 28 }, exp).join('\n');
  assert.match(rep, /paste this into the deployed database[\s\S]*revoke all on public\.genie_threads from anon, authenticated;/);
  assert.match(rep, /grant insert on public\.genie_threads to authenticated;/);
  assert.deepStrictEqual(G.sql({ readable: [] }, exp), [], 'nothing is printed when nothing is wrong');
  // the last answer is on disk for the console, and an absent file is null (not a pass)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grants-'));
  G.save(dir, { status: 'fail', detail: 'x' });
  assert.deepStrictEqual([G.last(dir).status, G.last(dir).detail], ['fail', 'x']);
  assert.strictEqual(G.last(fs.mkdtempSync(path.join(os.tmpdir(), 'none-'))), null);
  // the statements go to a file of their own: one per line, terminated, newline at the end, 0600 like the answer
  G.save(dir, { status: 'fail', detail: 'x' }, st);
  const f = path.join(dir, 'live', 'grants.sql');
  assert.strictEqual(fs.readFileSync(f, 'utf8'), st.join('\n') + '\n', 'the file is the block exactly');
  assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
  G.save(dir, { status: 'pass', detail: 'y' });
  assert.strictEqual(fs.existsSync(f), false, 'a pass removes the block, so an old fix is never pasted over a closed database');
});

test('grants watch: the engine asks on its own timer and alerts while a grant outlives the schema', async () => {
  const G = require('../lib/grants.cjs');
  let clock = 0; const asked = [], sent = [];
  const tick = G.watch({ runCheck: async () => { asked.push(clock); return { status: 'fail', detail: 'chain_policies: a signed-out visitor may still select it' }; }, send: async (a) => sent.push(a), now: () => clock });
  assert.strictEqual((await tick()).status, 'fail', 'the first tick asks at once');
  assert.strictEqual(asked.length, 1);
  assert.match(sent[0].detail, /chain_policies/, 'the alert says which relation');
  clock += 10 * 60000; await tick();
  assert.strictEqual(asked.length, 1, 'not asked again inside the hour');
  clock += 55 * 60000; await tick();
  assert.strictEqual(asked.length, 2, 'asked again after the hour');
  assert.strictEqual(sent.length, 2, 'a leak that is still there alerts again (the notifier dedupes while it is unchanged)');
  const quiet = G.watch({ runCheck: async () => ({ status: 'pass', detail: '28 relations closed' }), send: async () => sent.push('a pass must never alert'), now: () => 0 });
  assert.strictEqual((await quiet()).status, 'pass');
  assert.strictEqual(sent.length, 2, 'a pass sends nothing');
  const broken = G.watch({ runCheck: async () => { throw new Error('no network'); }, send: async () => sent.push('a failure to ask is not a leak'), now: () => 0 });
  assert.strictEqual((await broken()).status, 'not run', 'a check that could not run is not run, not a leak');
  assert.strictEqual(sent.length, 2, 'nothing is alerted for a check that could not run');
  let ran = false; const backup = G.watch({ connected: () => false, runCheck: async () => { ran = true; return { status: 'pass' }; }, send: async () => {} });
  assert.strictEqual(await backup(), null); assert.strictEqual(ran, false, 'a standby or unpaired engine does not ask');
});

test('relay check: a refused portal key is not run and names the key; an unreachable relay is still a failure', async () => {
  const seen = [];
  const refuse = async (url, opts = {}) => { seen.push({ url, apikey: opts.headers && opts.headers.apikey }); return { status: 401, text: async () => '{"message":"Invalid API key"}' }; };
  const keptUrl = process.env.CHRONOS_PORTAL_SUPABASE_URL;
  process.env.CHRONOS_PORTAL_SUPABASE_URL = 'https://abcdefghijklmnop.supabase.co';
  try {
    const noKey = await RC.CHECKS['relay-realtime'].run({ fetchImpl: refuse });
    assert.strictEqual(noKey.status, RC.SKIP, 'a refused key is not a dead relay');
    assert.match(noKey.detail, /CHRONOS_PORTAL_PUBLISHABLE_KEY is not set and the built-in key/, 'names the missing key');
    assert.match(noKey.detail, /HTTP 401: Invalid API key/, 'says why it could not be asked');
    assert.match(noKey.detail, /relay topic cannot be asked/, 'says what could not be asked');
    assert.doesNotMatch(noKey.detail, /no join within/, 'no 15 s silence blamed on the relay');
    // the key set in .env is the one asked with (it used to be read from this shell only)
    const fromFile = (k) => (k === 'CHRONOS_PORTAL_PUBLISHABLE_KEY' ? 'sb_publishable_fromEnvFile' : undefined);
    const setKey = await RC.CHECKS['relay-realtime'].run({ get: fromFile, fetchImpl: refuse });
    assert.match(setKey.detail, /CHRONOS_PORTAL_PUBLISHABLE_KEY you set/);
    assert.strictEqual(seen[seen.length - 1].apikey, 'sb_publishable_fromEnvFile');
    assert.match(seen[seen.length - 1].url, /^https:\/\/abcdefghijklmnop\.supabase\.co\/rest\/v1\//, 'asks the portal the relay uses');
    const tables = await RC.CHECKS['portal-backend'].run({ get: fromFile, fetchImpl: refuse });
    assert.strictEqual(tables.status, RC.SKIP);
    assert.match(tables.detail, /CHRONOS_PORTAL_PUBLISHABLE_KEY you set/, 'the tables check reads .env too');
  } finally { if (keptUrl === undefined) delete process.env.CHRONOS_PORTAL_SUPABASE_URL; else process.env.CHRONOS_PORTAL_SUPABASE_URL = keptUrl; }
});

test('portal check: refused or empty passes; readable rows, a missing table or no answer fails', async () => {
  const http = require('http');
  let mode = 'refuse';
  const srv = http.createServer((q, r) => {
    const t = q.url.split('/rest/v1/')[1].split('?')[0];
    if (mode === 'badkey') { r.writeHead(401); return r.end('{"message":"Invalid API key"}'); }
    if (mode === 'leak' && t === 'payouts') { r.writeHead(200); return r.end('[{"amount_usd":1}]'); }
    if (mode === 'missing' && t === 'reports') { r.writeHead(404); return r.end('{"code":"PGRST205","message":"Could not find the table"}'); }
    if (t === 'heartbeats') { r.writeHead(200); return r.end('[]'); }
    r.writeHead(401); r.end('{"code":"42501","message":"permission denied for table ' + t + '"}');
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  process.env.CHRONOS_PORTAL_SUPABASE_URL = 'http://127.0.0.1:' + srv.address().port;
  const keptKey = process.env.CHRONOS_PORTAL_PUBLISHABLE_KEY; delete process.env.CHRONOS_PORTAL_PUBLISHABLE_KEY;
  try {
    const run = () => RC.CHECKS['portal-backend'].run({});
    assert.strictEqual((await run()).status, RC.PASS);
    mode = 'leak'; const leak = await run(); assert.strictEqual(leak.status, RC.FAIL); assert.match(leak.detail, /payouts: a signed-out visitor can read rows/);
    mode = 'missing'; const miss = await run(); assert.strictEqual(miss.status, RC.FAIL); assert.match(miss.detail, /reports: table missing/);
    // a refused key is one missing key, not 21 broken tables: say not run and name it
    mode = 'badkey'; const nokey = await run();
    assert.strictEqual(nokey.status, RC.SKIP, 'a refused key is not reported as 21 tables failing');
    assert.match(nokey.detail, /CHRONOS_PORTAL_PUBLISHABLE_KEY is not set and the built-in key/, 'names the missing key');
    assert.match(nokey.detail, /HTTP 401: Invalid API key/, 'says why it could not be asked');
    assert.doesNotMatch(nokey.detail, /agent_events|payouts/, 'no per-table list');
    process.env.CHRONOS_PORTAL_PUBLISHABLE_KEY = 'sb_publishable_wrong'; const wrong = await run();
    assert.match(wrong.detail, /CHRONOS_PORTAL_PUBLISHABLE_KEY you set/, 'names the key you set');
  } finally { delete process.env.CHRONOS_PORTAL_SUPABASE_URL; delete process.env.CHRONOS_PORTAL_PUBLISHABLE_KEY; if (keptKey !== undefined) process.env.CHRONOS_PORTAL_PUBLISHABLE_KEY = keptKey; srv.close(); }
});
