// PURPOSE: Reportflush.test module or file in chronos-console.
'use strict';
// A test file's results reach the runner even when the runner is busy as the file ends (test/isolate.cjs).
// `chronos test` passes --test-force-exit, and the runner hands it to every child: the child calls process.exit() as
// soon as its last test ends. Node writes a child's stdout socket without blocking, so whatever the runner had not read
// yet stayed queued in the child and the exit discarded it: the child still exited 0, and test/console.test.cjs lost
// its last 6 to 8 results in about one run in three (the release gate's "N of M declared test(s) never reported").
// Everything here is real: the real node:test child protocol, the real --test-force-exit, a real socket between the
// two processes, and test/isolate.cjs exactly as `chronos test` loads it. The one thing arranged is the runner's pause:
// this file does not read the child for a moment, which is what a runner busy with three other files does.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { DefaultDeserializer } = require('v8');

const ISOLATE = path.join(__dirname, 'isolate.cjs');
const N = 3; // results in the file below: few enough that their reports stay under the stream's high-water mark

// the frames node --test parses from a child: 0xff 0x0f, a 4-byte big-endian length, then one v8-serialized event
function frames(buf) {
  const out = []; let i = 0;
  while (i + 6 <= buf.length) {
    if (buf[i] !== 0xff || buf[i + 1] !== 0x0f) { const j = buf.indexOf(Buffer.from([0xff, 0x0f]), i + 1); if (j < 0) break; i = j; continue; }
    const len = buf.readUInt32BE(i + 2);
    if (i + 6 + len > buf.length) break;
    const d = new DefaultDeserializer(buf.subarray(i + 6, i + 6 + len)); d.readHeader(); out.push(d.readValue());
    i += 6 + len;
  }
  return out;
}

// run one test file as the runner runs it, but read nothing from it for `pauseMs` (the runner busy with other files)
function runPaused(file, pauseMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--require', ISOLATE, '--test-force-exit', file], {
      cwd: path.join(__dirname, '..'), env: { ...process.env, NODE_TEST_CONTEXT: 'child-v8' }, stdio: ['ignore', 'pipe', 'ignore'] });
    // listening from the start: Node resumes an unread child stdout when the child exits and drops what it holds
    const chunks = []; let paused = true; let exitedWhilePaused = false; let code = null; let ended = false;
    child.stdout.on('data', (c) => chunks.push(c));
    child.stdout.pause();
    const finish = () => { if (code === null || !ended) return; clearTimeout(guard); clearTimeout(wake); const buf = Buffer.concat(chunks); resolve({ code, exitedWhilePaused, bytes: buf.length, events: frames(buf) }); };
    child.on('error', reject);
    child.on('exit', (c) => { code = c; exitedWhilePaused = paused; finish(); });
    child.stdout.on('end', () => { ended = true; finish(); });
    const wake = setTimeout(() => { paused = false; child.stdout.resume(); }, pauseMs);
    // a child that never ends is a failure by name here, not a 10-minute per-test timeout
    const guard = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`the paused child did not finish within 60 s of being read (exit ${code}, output ${ended ? 'ended' : 'open'})`)); }, pauseMs + 60000);
  });
}

test('a file whose runner is busy as it ends still reports every result, its plan and its summary', async () => {
  // The first test prints until the socket to the runner is full (a write no longer completes at once), so the results
  // of the tests after it wait in the child, as they did in test/console.test.cjs. Then --test-force-exit exits. With
  // blocking writes it keeps printing, 2 MB in all, each write waiting for the reader.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-reportflush-'));
  const file = path.join(dir, 'busy.cjs');
  fs.writeFileSync(file, [
    "'use strict';",
    "const test = require('node:test');",
    "test('prints until the socket is full', () => { const c = 'x'.repeat(4096); for (let n = 0; n < 512 && process.stdout.writableLength === 0; n++) process.stdout.write(c); });",
    `for (let i = 1; i < ${N}; i++) test('ends at once ' + i, () => {});`, ''].join('\n'));
  try {
    const r = await runPaused(file, 1500);
    const passed = r.events.filter((e) => e.type === 'test:pass').length;
    assert.strictEqual(r.code, 0, 'the child ends cleanly');
    assert.strictEqual(passed, N, `${N - passed} of ${N} results were lost at the forced exit (the child exited ${r.exitedWhilePaused ? 'while nothing read it' : 'after it was read'}, ${r.bytes} bytes arrived)`);
    assert.ok(r.events.some((e) => e.type === 'test:plan'), 'the plan arrives');
    assert.ok(r.events.some((e) => e.type === 'test:summary'), 'the summary arrives');
    assert.strictEqual(r.exitedWhilePaused, false, 'the child waits for its output to be read instead of exiting over it');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the real file that lost its tail (test/console.test.cjs) reports every test it declares to a reader that pauses, and blocking writes do not stall it', async () => {
  const declared = (fs.readFileSync(path.join(__dirname, 'console.test.cjs'), 'utf8').match(/^(?:test|t)\(/gm) || []).length;
  const r = await runPaused(path.join(__dirname, 'console.test.cjs'), 1500);
  const passed = r.events.filter((e) => e.type === 'test:pass').length;
  const failed = r.events.filter((e) => e.type === 'test:fail').length;
  assert.strictEqual(passed + failed, declared, `test/console.test.cjs declares ${declared} tests and reported ${passed + failed}`);
  assert.strictEqual(failed, 0);
  assert.ok(r.events.some((e) => e.type === 'test:summary'), 'its summary arrives');
});
