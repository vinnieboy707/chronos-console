// PURPOSE: R8 accuracy and persistence: the tests that can fail.
// R8 accuracy and persistence: the tests that can fail.
//
// Run from the repository root:
//
//     node --test tools/rule-r8.test.cjs
//
// Each test breaks when the part of the rule it names is removed from
// accuracy.cjs. Read docs/skills/R8-accuracy-and-persistence.md first.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const accuracy = require('../lib/accuracy.cjs');

const raiser = (message) => () => {
  throw new Error(message);
};

test('R8: a failed read renders as FAILED, never as zero or an empty list', async () => {
  const ladder = new accuracy.Ladder('jobs', [{ label: 'api', call: raiser('connection reset') }], {
    sleep: async () => {},
  });
  const reading = await ladder.run();

  assert.equal(reading.ok, false);
  assert.equal(reading.render(), `FAILED: ${reading.error}`);
  assert.match(reading.render(), /connection reset/);
  for (const wrong of ['0 results', '0 jobs found', 'none found', '[]']) {
    assert.ok(!reading.render().includes(wrong), `a failed read must not say ${wrong}`);
  }
  assert.equal(reading.value, null);
});

test('R8: the ladder climbs to a different method and reaches a third method before it reports', async () => {
  const tried = [];
  const method = (name) => () => {
    tried.push(name);
    throw new Error(`${name} did not answer`);
  };
  const waits = [];
  const ladder = new accuracy.Ladder('fee', [
    { label: 'plain-fetch', call: method('plain-fetch') },
    { label: 'json-api', call: method('json-api') },
    { label: 'second-source', call: method('second-source') },
  ], { sleep: async (ms) => waits.push(ms) });
  const reading = await ladder.run();

  assert.deepEqual(tried, ['plain-fetch', 'plain-fetch', 'json-api', 'json-api', 'second-source', 'second-source']);
  assert.equal(new Set(tried.slice(0, 3)).size, 2, 'the third attempt must use a different method');
  assert.equal(new Set(tried).size, 3, 'the third distinct method must be reached before any report');
  assert.equal(reading.attempts.length, 6);
  assert.equal(reading.rung, 4);
  assert.deepEqual(waits, [1000, 3000, 9000, 9000, 9000]);
  for (const word of ['plain-fetch', 'json-api', 'second-source', 'Unblock']) {
    assert.ok(reading.render().includes(word), `the report must name ${word}`);
  }
});

test('R8: the caps stop the seventh attempt', async () => {
  const params = accuracy.loadParams();
  assert.equal(params.attemptsPerMethod * params.methodsPerTarget, params.totalAttemptsPerFact);

  const calls = [];
  const counted = (name) => () => {
    calls.push(name);
    throw new Error(`${name} did not answer`);
  };
  const ladder = new accuracy.Ladder('fact', [
    { label: 'a', call: counted('a') },
    { label: 'b', call: counted('b') },
    { label: 'c', call: counted('c') },
    { label: 'd', call: counted('d') },
  ], { params, sleep: async () => {} });
  const reading = await ladder.run();

  assert.equal(calls.length, 6);
  assert.equal(calls.filter((name) => name === 'a').length, 2);
  assert.equal(calls.filter((name) => name === 'd').length, 0, 'a fourth method is past methodsPerTarget');
  assert.equal(reading.attempts.length, 6);
});

test('R8: a money number with one source is refused', () => {
  assert.throws(() => accuracy.moneyClaim('loan size', [['rpc', 1000]]), /two independent sources/);
  assert.throws(() => accuracy.moneyClaim('loan size', [['rpc', 1000], ['rpc', 1000]]), /two independent sources/);
  assert.deepEqual(accuracy.moneyClaim('loan size', [['rpc', 1000], ['api', 1000]]), {
    value: 1000, sources: ['rpc', 'api'],
  });
});

test('R8: two disagreeing sources are refused with both printed', () => {
  assert.throws(() => accuracy.moneyClaim('loan size', [['rpc', 1000], ['api', 1012]]), (error) => {
    const text = String(error.message);
    return text.includes('rpc says 1000') && text.includes('api says 1012') && text.includes('difference 12');
  });
});

test('R8: a send step is never retried', async () => {
  let calls = 0;
  const reading = await accuracy.sendStep(() => {
    calls += 1;
    throw new Error('nonce too low');
  });

  assert.equal(calls, 1, 'a send is attempted once and never resent');
  assert.equal(reading.calls, 1);
  assert.equal(reading.ok, false);
  assert.match(reading.render(), /FAILED/);
  assert.match(reading.render(), /nonce too low/);
});

test('R8: the parameters come from the one file', () => {
  const params = accuracy.loadParams();
  assert.equal(params.attemptsPerMethod, 2);
  assert.equal(params.methodsPerTarget, 3);
  assert.equal(params.totalAttemptsPerFact, 6);
  assert.deepEqual(params.waitsMs, [1000, 3000, 9000]);
  assert.deepEqual(params.timeoutsMs, [20000, 40000]);
  assert.equal(params.stepBudgetMs, 300000);
  assert.equal(params.resendSends, false);
});
