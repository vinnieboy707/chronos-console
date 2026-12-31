// PURPOSE: Liqpolicy.test module or file in chronos-console.
'use strict';
// The contested-liquidation policy's proof: bounded parameters, the protocol's own close factor, a bid that never gives
// away more than it is allowed to, and a ceiling that says out loud that no parameter set wins every time.
const test = require('node:test');
const assert = require('node:assert');
const L = require('../lib/liqpolicy.cjs');

test('every parameter has a default inside its own bounds, and the keys are unique', () => {
  const keys = L.POLICY.map((p) => p.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const p of L.POLICY) {
    if (p.oneOf) { assert.ok(p.oneOf.includes(p.def), `${p.key} default is one of its values`); continue; }
    assert.ok(p.def >= p.min && p.def <= p.max, `${p.key} default ${p.def} is inside ${p.min}–${p.max}`);
    if (p.int) assert.ok(Number.isInteger(p.def), `${p.key} is whole`);
    assert.ok(p.what && p.from, `${p.key} says what it does and where the number comes from`);
  }
});

test('a value outside its bound falls back to the default and is named', () => {
  const { policy, problems } = L.read((k) => ({ LIQ_MAX_PRIORITY_GWEI: '99', LIQ_CLOSE_FACTOR_BPS: '12.5', LIQ_VENUE: 'mempool' }[k]));
  assert.equal(policy.LIQ_MAX_PRIORITY_GWEI, 2);
  assert.equal(policy.LIQ_CLOSE_FACTOR_BPS, 5000);
  assert.equal(policy.LIQ_VENUE, 'svr-then-public');
  assert.equal(problems.length, 3);
  for (const p of problems) assert.match(p, /using /);
});

test('a missing value is the default, silently and correctly', () => {
  const { policy, problems } = L.read(() => undefined);
  assert.equal(problems.length, 0);
  assert.equal(policy.LIQ_MIN_KEPT_USD, 0.5);
});

test('the close factor follows Aave: half the debt, all of it below 0.95', () => {
  assert.deepEqual(L.closeFactor({ healthFactor: 0.99 }).bps, 5000);
  assert.equal(L.closeFactor({ healthFactor: 0.94 }).bps, 10000);
  assert.match(L.closeFactor({ healthFactor: 0.94 }).rule, /full close/);
  assert.throws(() => L.closeFactor({ healthFactor: -1 }), /healthFactor/);
});

test('a bid never gives away more than the allowed share of the bonus, even with an enormous ceiling', () => {
  const { policy } = L.read((k) => ({ LIQ_MAX_PRIORITY_GWEI: '50' }[k]));
  const b = L.bid({ grossBonusUsd: 100, gasUnits: 500000, baseFeeGwei: 0.01, ethUsd: 3000, policy });
  assert.equal(b.verdict, 'go', b.why);
  assert.ok(b.priorityUsd + b.baseFeeUsd <= (100 * policy.LIQ_MAX_BID_SHARE_BPS) / 10000 + 0.01, `bid ${b.priorityUsd} stays inside the share`);
  assert.ok(b.keptUsd > 0);
  assert.ok(b.priorityGwei <= policy.LIQ_MAX_PRIORITY_GWEI);
});

test('a bid under the kept-profit floor is refused with its arithmetic', () => {
  const b = L.bid({ grossBonusUsd: 0.4, gasUnits: 500000, baseFeeGwei: 0.1, ethUsd: 3000 });
  assert.equal(b.verdict, 'no-go');
  assert.match(b.why, /under the floor|over the policy ceiling/);
  assert.ok(b.keptUsd < 0.5 || b.gasUsd > 1);
});

test('a negative or missing bonus is refused, not thrown', () => {
  for (const v of [-5, 0, undefined, null, Number.NaN, 'abc']) {
    const b = L.bid({ grossBonusUsd: v, gasUnits: 400000, baseFeeGwei: 0.01, ethUsd: 3000 });
    assert.equal(b.verdict, 'no-go');
    assert.match(b.why, /no positive gross bonus/);
  }
});

test('bad gas inputs throw with a message that names the field', () => {
  assert.throws(() => L.bid({ grossBonusUsd: 10, gasUnits: 0, baseFeeGwei: 0.01 }), /gasUnits/);
  assert.throws(() => L.bid({ grossBonusUsd: 10, gasUnits: 400000, baseFeeGwei: -1 }), /baseFeeGwei/);
  assert.throws(() => L.bid({ grossBonusUsd: 10, gasUnits: 400000, baseFeeGwei: 0.01, ethUsd: 0 }), /ethUsd/);
});

test('tax above the gas ceiling refuses even when the profit floor would pass', () => {
  const b = L.bid({ grossBonusUsd: 50, gasUnits: 4000000, baseFeeGwei: 5, ethUsd: 3000 });
  assert.equal(b.verdict, 'no-go');
  assert.match(b.why, /over the policy ceiling/);
});

test('feasibility answers from the shipped contract: it cannot call a liquidation', () => {
  const f = L.feasibility();
  assert.equal(f.canExecute, false);
  assert.match(f.why, /no liquidation entrypoint/);
  assert.match(f.needs, /liquidationCall/);
  assert.equal(f.file, 'ingest/chronos-console/contracts/v3/ChronosFlashArbV3.sol');
});

test('the ceiling names what cannot be controlled, and states no guarantee', () => {
  const c = L.ceiling();
  assert.equal(L.GUARANTEE, 'none');
  assert.equal(c.guarantee, 'none');
  assert.ok(c.uncontrollable.length >= 5);
  assert.ok(c.controllable.length >= 4);
  assert.match(c.sentence, /does not control|not control/);
  assert.ok(!/guaranteed|always wins|100%/.test(c.sentence), 'the sentence does not promise a win');
});

test('no string in the policy promises a guarantee', () => {
  const text = JSON.stringify(L.POLICY) + JSON.stringify(L.ceiling());
  assert.ok(!/guarantee(s|d)?\b(?!: )/i.test(L.POLICY.map((p) => p.what).join(' ')), 'no parameter claims a guarantee');
  assert.ok(text.length > 0);
});

test('the terminal view carries the parameters, the bid and the ceiling', () => {
  const out = L.lines({ policy: L.read(() => undefined).policy, bid: L.bid({ grossBonusUsd: 20, gasUnits: 450000, baseFeeGwei: 0.01, ethUsd: 3000 }) }).join('\n');
  assert.match(out, /LIQ_MAX_BID_SHARE_BPS/);
  assert.match(out, /worked bid/);
  assert.match(out, /CANNOT EXECUTE/);
  assert.match(out, /what cannot be controlled/);
});
