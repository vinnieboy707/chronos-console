// PURPOSE: Apipace.test module or file in chronos-console.
'use strict';
// ApiPacer: compress + batch + offset. No network: fake clock.
const test = require('node:test');
const assert = require('node:assert');
const { ApiPacer } = require('../lib/apipace.cjs');

test('per-host gaps stagger bursts: second call waits', async () => {
  let t = 1000000;
  const p = new ApiPacer({ get: () => undefined, now: () => t });
  assert.equal(p.waitMs('https://api.etherscan.io/v2/api', 'a'), 0);
  await p.pace('https://api.etherscan.io/v2/api', 'a');
  const w = p.waitMs('https://api.etherscan.io/v2/api', 'b');
  assert.ok(w >= 300 && w <= 600, `expected ~350ms gap, got ${w}`);
});

test('credit-metered scrape API is paced sparse (firecrawl 1/s)', async () => {
  let t = 1500000;
  const p = new ApiPacer({ get: () => undefined, now: () => t });
  assert.equal(p.waitMs('https://api.firecrawl.dev/v1/scrape', 'a'), 0);
  await p.pace('https://api.firecrawl.dev/v1/scrape', 'a');
  const w = p.waitMs('https://api.firecrawl.dev/v1/scrape', 'b');
  assert.ok(w >= 900 && w <= 1600, `expected ~1000ms gap, got ${w}`);
});

test('429 puts the host into cooldown; other hosts unaffected', async () => {
  let t = 2000000;
  const p = new ApiPacer({ get: () => undefined, now: () => t });
  await assert.rejects(
    p.run('https://api.etherscan.io/v2/api', async () => { const e = new Error('HTTP 429 rate limit'); throw e; }, { key: 'x' })
  );
  assert.ok(p.waitMs('https://api.etherscan.io/v2/api', 'y') >= 1000, 'etherscan should cool down');
  assert.equal(p.waitMs('https://api.blockscout.com/42161/api/v2/blocks', 'y'), 0, 'blockscout untouched');
});

test('identical in-flight keys share one call (compress)', async () => {
  let t = 3000000;
  const p = new ApiPacer({ get: () => undefined, now: () => t });
  let calls = 0;
  const fn = async () => { calls++; await new Promise((r) => setTimeout(r, 10)); return { ok: true }; };
  const [a, b] = await Promise.all([
    p.run('https://api.blockscout.com/x', fn, { key: 'same' }),
    p.run('https://api.blockscout.com/x', fn, { key: 'same' }),
  ]);
  assert.ok(a.ok && b.ok);
  assert.equal(calls, 1, `expected 1 upstream call, got ${calls}`);
});
