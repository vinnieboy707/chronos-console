'use strict';
// The strict audit (chronos audit --strict, release gate step `strict`): each security check is proven to catch planted
// text and to pass the safe form; the shipped tree is clean; the strict lint is clean and its two own rules catch planted
// code; and the network timeouts added in 2.10.1 are really passed to the call. Stand-ins here (fetchImpl answers) are
// paired in test/counterparts.json with the real checks for Etherscan, OpenRouter, Google's metadata server and your node.
const test = require('node:test');
const assert = require('node:assert');
const SA = require('../lib/strictaudit.cjs');

const rules = (found) => found.map((f) => f.rule).sort();

test('each security check catches its planted text and passes the safe form', () => {
  const bad = [
    ["console.log('rpc ' + process.env.ARB_RPC_URL);", 'secret-log'],
    ["log(`key ${get('OPENROUTER_API_KEY')}`);", 'secret-log'],
    ["require('child_process').execFileSync('sh', ['-c', `command -v ${c}`]);", 'shell-string'],
    ["const { execSync } = require('child_process'); execSync('ls ' + dir);", 'shell-string'],
    ["spawn('x', [], { shell: true });", 'shell-string'],
    ["const u = 'http://api.example.com/v1';", 'plain-http'],
    ['const p = new ethers.JsonRpcProvider(url, 42161);', 'no-timeout'],
    ["const r = await fetch('https://api.example.com/x', { headers: {} });", 'no-timeout'],
    ['const r = await this.fetch(u, { headers: {} });', 'no-timeout'],
    ['const nonce = Math.random().toString(36);', 'weak-random'],
  ];
  for (const [src, rule] of bad) assert.deepStrictEqual(rules(SA.scanJs('lib/x.cjs', src)), [rule], src);
  const good = [
    "console.log('rpc ' + redact(process.env.ARB_RPC_URL));",
    "log('set: ARB_RPC_URL');",
    "execFileSync('sh', ['-c', 'command -v \"$1\"', 'sh', c]);",
    "const u = 'http://127.0.0.1:8545';",
    'const req = new ethers.FetchRequest(url); req.timeout = 1000; const p = new ethers.JsonRpcProvider(req, 42161);',
    "const r = await fetch('https://api.example.com/x', { signal: AbortSignal.timeout(5000) });",
    'const jitter = Math.random() * 100;',
    "// console.log(process.env.ARB_RPC_URL) in a comment is not code",
    "const s = 'shell: true is only text here';",
  ];
  for (const src of good) assert.deepStrictEqual(SA.scanJs('lib/x.cjs', src), [], src);
  assert.deepStrictEqual(rules(SA.scanTs('server/functions/x/index.ts', "await db.rpc(`select * from t where id = ${id}`);")), ['sql-concat']);
});

test('a written waiver needs a reason and something to waive; otherwise it is itself a finding', () => {
  const src = "const u = 'http://metadata.google.internal/x'; // strict-allow: plain-http — Google's metadata server is http only";
  const w = SA.applyWaivers('lib/x.cjs', src, SA.scanJs('lib/x.cjs', src));
  assert.deepStrictEqual([w.findings.length, w.waived.length], [0, 1]);
  const lazy = "const u = 'http://metadata.google.internal/x'; // strict-allow: plain-http — ok";
  assert.deepStrictEqual(rules(SA.applyWaivers('lib/x.cjs', lazy, SA.scanJs('lib/x.cjs', lazy)).findings), ['plain-http', 'waiver']);
  const stale = "const u = 'https://ok.example'; // strict-allow: plain-http — nothing here is plain http any more";
  assert.deepStrictEqual(rules(SA.applyWaivers('lib/x.cjs', stale, SA.scanJs('lib/x.cjs', stale)).findings), ['waiver']);
});

test('the schema check: every table has row-level security and anon / public may not write', () => {
  const ok = 'create table public.a (id int);\nalter table public.a enable row level security;\ngrant select on public.a to authenticated;';
  assert.deepStrictEqual(SA.scanSchema('s.sql', ok), []);
  assert.deepStrictEqual(rules(SA.scanSchema('s.sql', 'create table public.b (id int);')), ['rls-off']);
  assert.deepStrictEqual(rules(SA.scanSchema('s.sql', ok + '\ngrant insert on public.a to anon;')), ['anon-write']);
  assert.deepStrictEqual(rules(SA.scanSchema('s.sql', ok + '\ncreate policy w on public.a for INSERT to anon with check (true);')), ['anon-write']);
  assert.deepStrictEqual(rules(SA.scanSchema('s.sql', ok + "\ndo $$ begin execute 'delete from ' || t; end $$;")), ['sql-concat']);
});

test('the shipped tree passes every security check (each waiver written and still needed)', () => {
  const s = SA.security();
  assert.deepStrictEqual(s.findings.map((f) => `${f.file}:${f.line} ${f.rule} ${f.detail}`), []);
  assert.ok(s.files > 100 && s.waived.length > 0);
});

const tools = SA.findTools();
test('the strict lint: the whole tree is clean and the console\'s own rules catch planted code', { skip: tools ? false : `ESLint is not installed: ${SA.INSTALL}` }, async () => {
  const l = await SA.lint({ tools });
  assert.deepStrictEqual(l.messages.map((m) => `${m.file}:${m.line} ${m.rule} ${m.message}`), []);
  assert.ok(l.files > 150);
  const { ESLint } = require(tools.eslint);
  const e = new ESLint({ cwd: require('path').join(__dirname, '..'), overrideConfigFile: true, overrideConfig: SA.config(tools) });
  const [r] = await e.lintText("'use strict';\nconst fs = require('fs');\nasync function go() { await fs.promises.stat('.'); }\nfunction run(fs) { go(); return fs; }\nmodule.exports = { run };\n", { filePath: 'lib/planted.cjs' });
  assert.deepStrictEqual(r.messages.map((m) => m.ruleId).sort(), ['chronos-strict/no-floating-async', 'chronos-strict/no-shadow-important']);
  const t = SA.tsParse({ tools }); assert.ok(t.ok && t.files >= 6, JSON.stringify(t.findings));
});

test('network calls carry their timeouts: node provider, Etherscan, OpenRouter cost, metadata token; a redirect off the allowlist is refused', async () => {
  const C = require('../lib/chain.cjs');
  const p = C.fixedProvider('https://arb1.arbitrum.io/rpc', { timeoutMs: 1234 });
  assert.strictEqual(p._getConnection().timeout, 1234); p.destroy();
  assert.strictEqual(C.fixedProvider('https://arb1.arbitrum.io/rpc')._getConnection().timeout, C.RPC_REQUEST_TIMEOUT_MS);

  // an Etherscan that never answers: the call gives up on its own signal
  const hang = (_u, o) => new Promise((_, rej) => { o.signal.addEventListener('abort', () => rej(new Error('aborted'))); });
  const L = require('../lib/liquidations.cjs');
  const t0 = Date.now(); const keep = setTimeout(() => {}, 10000); // AbortSignal.timeout's timer does not hold the process open; a real socket would
  await assert.rejects(new L.EtherscanV2('K'.repeat(34), 42161, { fetchImpl: hang, gapMs: 0, timeoutMs: 50 }).get({ module: 'proxy', action: 'eth_blockNumber' }), /aborted/);
  assert.ok(Date.now() - t0 < 5000); clearTimeout(keep);

  const { Brain } = require('../lib/llm.cjs'); let seen = null;
  const b = new Brain({ get: () => '', fetchImpl: (u, o) => { seen = o; return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: { total_cost: 0.001 } }) }); } });
  assert.strictEqual(await b._orCost({ key: 'k' }, { id: 'gen-1' }), 0.001);
  assert.ok(seen && seen.signal instanceof AbortSignal, 'the generation lookup has a timeout');

  const { KmsSigner } = require('../lib/kms.cjs'); let tok = null;
  const k = new KmsSigner('projects/p/locations/global/keyRings/r/cryptoKeys/k/cryptoKeyVersions/1', null, { endpoint: 'https://cloudkms.googleapis.com/v1/', fetchImpl: (u, o) => { tok = o; return Promise.resolve({ ok: true, json: () => Promise.resolve({ access_token: 't', expires_in: 300 }) }); } });
  assert.strictEqual(await k._token(), 't'); assert.ok(tok && tok.signal instanceof AbortSignal, 'the metadata token request has a timeout');

  const { createAnalyst } = require('../lib/vpagent.cjs'); let opts = null; let turn = 0;
  const brain = { ready: true, chat: () => Promise.resolve(++turn === 1 ? { text: JSON.stringify({ tools: [{ tool: 'fetch', url: 'https://docs.arbitrum.io/x' }] }), via: 'K' } : { text: JSON.stringify({ answer: { cause: 'x', evidence: [], next: [], confidence: 'low' } }), via: 'K' }) };
  const a = createAnalyst({ brain, archive: { search: () => [] }, mind: { context: () => [] }, logTail: () => [], lastAudit: () => null, bs: null, checks: [], runCheck: () => Promise.resolve({}), actions: [], act: () => Promise.resolve(''), propose: () => '',
    fetchImpl: (u, o) => { opts = o; return Promise.resolve({ text: () => Promise.resolve('page') }); } });
  await a('q');
  assert.strictEqual(opts && opts.redirect, 'error', 'a redirect could leave the allowlist');
});
