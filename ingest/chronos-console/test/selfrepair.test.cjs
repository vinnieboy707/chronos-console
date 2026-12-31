// PURPOSE: Selfrepair.test module or file in chronos-console.
'use strict';
// Self-repair wiring in lib/daemon.cjs: the hang watchdog starts before start-up discovery (so a hang while connecting
// or discovering is ended and restarted, not only a hang in the main loop), start-up init gets a bounded grace and
// beats while it retries, and the first clean start after a crash says so (with the recorded cause) without waiting
// for a crash loop. Before this wiring watchdog.start() came after startWithBackoff(): a hung start-up never reached
// the watchdog, and the engine was only a single BOOT beat until it connected (live proof from Supabase, 2026-12-30
// 00:11 PT: localhost-H8S8 BOOT v2.15.0 pass 0 from 01:32:45 UTC, database watchdog down since 01:50 UTC).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const DAEMON = path.resolve(process.env.CHRONOS_DAEMON_FILE || path.join(__dirname, '..', 'lib', 'daemon.cjs'));
const text = fs.readFileSync(DAEMON, 'utf8');

test('the watchdog starts before start-up discovery, so a start-up hang is ended and restarted', () => {
  const starts = [...text.matchAll(/watchdog\.start\(\)/g)].map((m) => m.index);
  const backoff = text.indexOf('startWithBackoff({');
  assert.ok(backoff > 0, 'daemon uses startWithBackoff');
  assert.strictEqual(starts.length, 1, 'watchdog.start() is called exactly once');
  assert.ok(starts[0] < backoff, `watchdog.start() at ${starts[0]} must come before startWithBackoff at ${backoff}`);
  assert.match(text, /watchdog\.grace\(INIT_GRACE_SEC\)/, 'start-up init gets the bounded INIT_GRACE_SEC grace');
  assert.match(text, /wait:\s*async \(ms\) => \{[\s\S]*?watchdog\.beat\(false\)/, 'each backoff wait tick beats the watchdog');
});

test('a clean start after a crash logs the recovery and names the recorded cause', () => {
  assert.match(text, /recovered after a crash restart/, 'the restart log names the recovery');
  assert.match(text, /const recentCause = crash\.cause && crash\.cause\.at/, 'only a recent crash cause is shown');
  assert.match(text, /title: recentCause \? 'Chronos engine running after a crash'/, 'the start notice says it recovered from a crash');
});
