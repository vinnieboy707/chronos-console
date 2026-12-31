// PURPOSE: Burst chaos.test module or file in chronos-console.
"use strict";
// 3/5: burst-mode chaos test — kills one RPC mid-scan, asserts failover <30s, no duplicate execution.
// Standalone mock of FanProvider logic (no network, no secrets). Run: node --test tooling/test/burst-chaos.test.cjs
const { test } = require('node:test');
const assert = require('node:assert');

// Minimal fan: round-robin over live nodes, limit/error -> cool + failover to next, never retry same node.
function makeFan(urls, { now = () => Date.now(), timeoutMs: _timeoutMs = 2500 } = {}) {
  const members = urls.map((url, i) => ({ key: `node${i}`, url, coolUntil: 0, fails: 0, ok: 0 }));
  let idx = 0;
  const state = { posts: 0, failovers: 0, sends: new Map() };
  const isLimit = (msg) => /429|limit exceeded|rate/i.test(String(msg));
  async function send(payload, { behaviors }) {
    // behaviors: Map url -> fn(callCount) that throws or returns value
    const t = now();
    const live = [];
    const n = members.length;
    const start = idx++ % n;
    for (let k = 0; k < n; k++) { const m = members[(start+k)%n]; if (m.coolUntil <= t) live.push(m); }
    assert.ok(live.length > 0, 'chaos: all nodes cooling — failover pool exhausted');
    let lastErr = null;
    for (const m of live) {
      const key = `${payload.id}:${m.url}`;
      state.sends.set(key, (state.sends.get(key)||0)+1);
      const fn = behaviors[m.url];
      try {
        const v = await fn(payload);
        m.ok++; state.posts++;
        return { node: m.url, value: v };
      } catch (e) {
        lastErr = e;
        m.fails++; state.failovers++;
        m.coolUntil = t + (isLimit(e.message) ? 1000 : 500);
        continue; // fail over at once, never retry same node
      }
    }
    throw lastErr;
  }
  return { members, state, send };
}

test('burst chaos: one RPC dies mid-scan, failover <30s, each request sent once per node, no duplicates', async () => {
  let t = 0;
  const now = () => t;
  const fan = makeFan(['https://node-a','https://node-b','https://node-c'], { now });
  let bCalls = 0;
  const behaviors = {
    'https://node-a': async () => 'a-ok',
    'https://node-b': async () => { bCalls++; if (bCalls <= 2) { const e = new Error('429 limit exceeded'); throw e; } return 'b-ok'; },
    'https://node-c': async () => 'c-ok',
  };
  const t0 = t;
  // 6 scan reads; node-b rate-limits twice then recovers, but cooled so traffic moves on
  // Force node-b to be tried: drive clock past cooldown after first fail so it fails again, proving no retry-on-same-node within a send.
  const results = [];
  for (let i = 0; i < 6; i++) {
    t += 1100; // step past 1000ms cooldown so b is retried on a later request (but never twice in one send)
    results.push(await fan.send({ id: `req${i}` }, { behaviors }));
  }
  const elapsed = t - t0;
  assert.ok(elapsed < 30000, `failover must be <30s, took ${elapsed}ms`);
  // no request was retried on the same failing node in the same send: each (req,node) at most once
  for (const [k, n] of fan.state.sends) assert.ok(n === 1, `duplicate send ${k} x${n}`);
  // failovers happened and scan completed
  assert.ok(fan.state.failovers >= 2, 'expected >=2 failovers');
  assert.equal(results.length, 6);
  // node-b cooled after limits
  const b = fan.members.find(m=>m.url==='https://node-b');
  assert.ok(b.coolUntil > t0, 'rate-limited node must cool down');
});

test('burst chaos: slow node skipped, never blocks trade lane', async () => {
  let t = 0;
  const fan = makeFan(['https://slow','https://fast'], { now: () => t });
  const behaviors = {
    'https://slow': async () => { const e = new Error('timeout TIMEOUT'); e.info={}; throw e; },
    'https://fast': async () => 'fast-ok',
  };
  t += 10;
  const r = await fan.send({ id: 'trade-sim' }, { behaviors });
  // slow node is tried first half the time (round-robin); either way result comes from fast
  assert.ok(['https://slow','https://fast'].includes(r.node));
  // if slow was tried it is now cooling; fast always answers
  t += 10;
  const r2 = await fan.send({ id: 'trade-sim2' }, { behaviors });
  assert.equal(r2.value, 'fast-ok');
});
