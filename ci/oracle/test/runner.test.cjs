// PURPOSE: Runner.test module or file in chronos-console.
'use strict';
// Unit tests for the Oracle CI runner. Stand-ins used here and their real counterparts (each also exercised for real):
// - fake GitHub statuses API (local http server)  -> api.github.com statuses API: `ci selftest` on the VM posts a
//   status and reads it back; the read-back half is also run against the real public repo by `node runner.cjs` dry-run
//   checks in README "Verify".
// - fake webhook (same local server)               -> the owner's CHRONOS_WEBHOOK_URL: `ci selftest` sends to it.
// - ls-remote text fixture                         -> `git ls-remote --heads` on the real repos: every `ci once`.
// - gate.yml: the test reads the REAL .github/workflows/gate.yml of this checkout.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const R = require('../runner.cjs');

const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);

test('ls-remote output parses to branch -> sha', () => {
  const h = R.parseLsRemote(`${A}\trefs/heads/main\n${B}\trefs/heads/claude/x\n${C}\trefs/tags/v1\nnoise\n`);
  assert.deepStrictEqual(h, { main: A, 'claude/x': B });
});

test('patterns: main, claude/*, race/* and nothing else', () => {
  const p = ['main', 'claude/*', 'race/*'];
  assert.ok(R.matches('main', p));
  assert.ok(R.matches('claude/ci-oracle', p));
  assert.ok(R.matches('race/a/b', p));
  assert.ok(!R.matches('cut/1-suite-guards', p));
  assert.ok(!R.matches('mainline', p));
});

test('head diff: new and changed heads are queued, unchanged are not, deleted are dropped', () => {
  const p = ['main', 'claude/*'];
  const prev = { main: A, 'claude/x': A, 'claude/gone': A };
  const d = R.diffHeads(prev, { main: A, 'claude/x': B, 'claude/new': C, 'cut/y': C }, p);
  assert.deepStrictEqual(d.todo.map((t) => [t.branch, t.reason]), [['claude/new', 'new'], ['claude/x', 'changed']]);
  assert.ok(!('claude/gone' in d.tested));
  assert.strictEqual(d.tested.main, A);
});

test('head diff: first run tests only main and records the rest as seen (baseline)', () => {
  const d = R.diffHeads(undefined, { main: A, 'claude/x': B, 'claude/y': C }, ['main', 'claude/*']);
  assert.deepStrictEqual(d.todo.map((t) => t.branch), ['main']);
  assert.deepStrictEqual(d.tested, { 'claude/x': B, 'claude/y': C });
  const all = R.diffHeads(undefined, { main: A, 'claude/x': B }, ['main', 'claude/*'], { baseline: false });
  assert.deepStrictEqual(all.todo.map((t) => t.branch), ['main', 'claude/x']);
});

test('lock: one holder at a time, released on release, stale lock taken over', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-lock-'));
  const f = path.join(dir, 'ci.lock');
  const rel = R.acquireLock(f);
  assert.ok(rel);
  assert.strictEqual(R.acquireLock(f), null, 'second acquire must fail while held');
  rel();
  assert.ok(!fs.existsSync(f));
  fs.writeFileSync(f, JSON.stringify({ pid: 2 ** 22 + 12345, at: 'x' })); // a pid that is not running
  const rel2 = R.acquireLock(f);
  assert.ok(rel2, 'stale lock must be taken over');
  assert.strictEqual(R.readLock(f).pid, process.pid);
  rel2();
});

test('status payload: valid states and context, description capped at 140 and redacted', () => {
  const p = R.statusPayload('failure', 'chronos-ci/gate', 'word '.repeat(80));
  assert.strictEqual(p.description.length, 140);
  assert.deepStrictEqual(Object.keys(p).sort(), ['context', 'description', 'state']);
  assert.throws(() => R.statusPayload('passed', 'chronos-ci/gate', ''), /state must be one of/);
  assert.throws(() => R.statusPayload('success', 'gate', ''), /chronos-ci\/<job>/);
  const tok = 'ghp_' + 'Z'.repeat(36);
  assert.ok(!R.statusPayload('error', 'chronos-ci/gate', `boom ${tok}`).description.includes(tok));
});

test('token file must be mode 600', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-tok-'));
  const f = path.join(dir, 't');
  assert.match(R.readToken(f).why, /no token file/);
  fs.writeFileSync(f, 'abc\n', { mode: 0o644 }); fs.chmodSync(f, 0o644);
  assert.match(R.readToken(f).why, /chmod 600/);
  fs.chmodSync(f, 0o600);
  assert.strictEqual(R.readToken(f).token, 'abc');
});

test('gate.yml (the real one in this checkout) parses to its run steps and timeout', () => {
  const yml = fs.readFileSync(path.join(__dirname, '../../../.github/workflows/gate.yml'), 'utf8');
  const g = R.parseGate(yml);
  assert.ok(g.timeoutMin > 0);
  assert.ok(g.steps.length >= 4);
  assert.ok(g.steps.every((s) => s.run && !/\$\{\{/.test(s.run)));
  assert.ok(g.steps.some((s) => s.run.includes('release-check')));
  assert.ok(g.steps.every((s) => s.cwd === 'ingest/chronos-console'));
});

test('gate parser: block scalars and steps without working-directory', () => {
  const g = R.parseGate('jobs:\n  a:\n    timeout-minutes: 7\n    steps:\n      - uses: x@v1\n      - name: two\n        run: |\n          echo 1\n          echo 2\n      - run: echo 3\n');
  assert.strictEqual(g.timeoutMin, 7);
  assert.deepStrictEqual(g.steps, [{ name: 'two', run: 'echo 1\necho 2', cwd: '.' }, { name: 'echo 3', run: 'echo 3', cwd: '.' }]);
});

test('repos.conf parses, and a bad line names the fix', () => {
  const r = R.parseRepos('# c\nconsole https://github.com/o/r.git console main,claude/*\ncontracts git@github.com:o/c.git forge main ~/.ssh/k\n');
  assert.deepStrictEqual(r.map((x) => [x.name, x.slug, x.kind]), [['console', 'o/r', 'console'], ['contracts', 'o/c', 'forge']]);
  assert.ok(r[1].key.endsWith('/.ssh/k') && !r[1].key.startsWith('~'));
  assert.throws(() => R.parseRepos('x y z'), /name url console\|forge/);
});

test('job env carries no webhook and no token', () => {
  const e = R.jobEnv(R.config({}), { PATH: '/bin', CHRONOS_WEBHOOK_URL: 'https://h', GITHUB_TOKEN: 't', ARB_RPC_URL: 'https://rpc' });
  assert.ok(!('CHRONOS_WEBHOOK_URL' in e) && !('GITHUB_TOKEN' in e));
  assert.strictEqual(e.ARB_RPC_URL, 'https://rpc');
});

test('job timeout kills the command', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-run-'));
  const r = await R.runCmd('sleep 30', { cwd: dir, env: { PATH: process.env.PATH }, timeoutMs: 300, log: path.join(dir, 'l') });
  assert.strictEqual(r.code, 124);
  assert.ok(r.timedOut);
});

test('log rotation keeps the newest N', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-rot-'));
  for (let i = 0; i < 5; i++) { const f = path.join(dir, `${i}.log`); fs.writeFileSync(f, ''); fs.utimesSync(f, 1000 + i, 1000 + i); }
  R.rotate(dir, 2, 1e9, 2000 * 1000);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['3.log', '4.log']);
});

test('status post is read back (stand-in GitHub API) and webhook gets the Chronos body shape', async () => {
  const statuses = []; const hooks = [];
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method === 'POST' && /\/repos\/o\/r\/statuses\/[0-9a-f]{40}$/.test(req.url)) {
        assert.strictEqual(req.headers.authorization, 'Bearer T');
        statuses.unshift(JSON.parse(body)); res.writeHead(201); return res.end('{}');
      }
      if (req.method === 'GET' && /\/commits\/[0-9a-f]{40}\/statuses/.test(req.url)) { res.writeHead(200); return res.end(JSON.stringify(statuses)); }
      if (req.url === '/hook') { hooks.push(JSON.parse(body)); res.writeHead(204); return res.end(); }
      if (req.url.includes('/statuses/')) { res.writeHead(403); return res.end('{}'); }
      res.writeHead(404); res.end();
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const api = `http://127.0.0.1:${srv.address().port}`;
  try {
    const payload = R.statusPayload('success', 'chronos-ci/gate', 'passed (5 steps)');
    const ok = await R.postStatus({ slug: 'o/r', sha: A, payload, token: 'T', api });
    assert.deepStrictEqual([ok.posted, ok.verified], [true, true]);
    const bad = await R.postStatus({ slug: 'x/y', sha: A, payload, token: 'T', api });
    assert.strictEqual(bad.posted, false);
    assert.match(bad.why, /Commit statuses: Read and write/);
    const w = await R.sendWebhook(`${api}/hook`, R.webhookBody('Chronos CI passed', 'console main aaaaaaa: gate success', 'info'));
    assert.ok(w.sent);
    assert.deepStrictEqual(Object.keys(hooks[0]).sort(), ['at', 'channel', 'content', 'id', 'level', 'message', 'text', 'title']);
  } finally { srv.close(); }
});
