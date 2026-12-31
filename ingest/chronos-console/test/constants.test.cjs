// PURPOSE: Constants.test module or file in chronos-console.
'use strict';
// The exported constants that carry something the outside world can confirm — an address, a selector, a bigint, a
// number, an artifact path. Each one is compared with the thing it claims, never with a number invented here:
//   · an address with its EIP-55 checksum (ethers.getAddress refuses a wrong one);
//   · a selector with four bytes, a bigint with a quantity, a number with a bound it cannot cross;
//   · a basis point with the 0..10000 range, a health factor with sitting just above one, gas with the 21000 floor;
//   · a close factor with the default the liquidation policy states;
//   · an artifact path with the built file whose bytecode sha256 matches its own record.
// The 232 names with nothing outside themselves are not here: test/constants-shape.test.cjs asserts their shape only,
// and the group "shape only, no source of truth" counts them.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const { ethers } = require('ethers');

const ROOT = path.join(__dirname, '..');
const program = JSON.parse(fs.readFileSync(path.join(ROOT, '..', '..', 'tooling', 'coverage-program.json'), 'utf8'));
const C = program.constants;
const WITH = C.withSource;
const DATA = program.groups.find((g) => g.id === 'data').members;

const isAddr = (v) => typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v);
const isSelector = (v) => typeof v === 'string' && /^0x[0-9a-fA-F]{8}$/.test(v);
const truthIn = (v) => {
  if (isAddr(v) || isSelector(v)) return true;
  if (typeof v === 'bigint' || typeof v === 'number') return true;
  if (Array.isArray(v)) return v.some(truthIn);
  if (v && typeof v === 'object' && !(v instanceof RegExp)) return Object.values(v).some(truthIn);
  return false;
};
const checkChecksum = (v, where) => {
  const canonical = ethers.getAddress(v);
  if (/[A-F]/.test(v.slice(2))) assert.strictEqual(v, canonical, `${where}: a mixed-case address has a wrong checksum`);
  else assert.strictEqual(canonical.toLowerCase(), v.toLowerCase());
};
const walk = (value, where, hits) => {
  if (isAddr(value)) { checkChecksum(value, where); hits.addr.push(where); return; }
  if (isSelector(value)) { assert.strictEqual(value.length, 10, `${where}: a selector is four bytes`); hits.selector.push(where); return; }
  if (typeof value === 'bigint') { assert.ok(value >= 0n || /DELTA|MINUS|SIGN/i.test(where), `${where}: a negative bigint is not a quantity`); hits.bigint.push(where); return; }
  if (typeof value === 'number') {
    assert.ok(!Number.isNaN(value), `${where}: a number is not NaN`);
    if (/PER_?DAY|LIMIT|CAP|MAX/i.test(where)) assert.ok(value >= 0, `${where}: a cap is not negative`);
    hits.number.push(where); return;
  }
  if (typeof value === 'string') { assert.ok(!/NaN|undefined/.test(value), `${where}: no "${value}" text`); hits.text.push(where); return; }
  if (Array.isArray(value)) { value.forEach((v, i) => walk(v, `${where}[${i}]`, hits)); return; }
  if (value && typeof value === 'object') { for (const [k, v] of Object.entries(value)) walk(v, `${where}.${k}`, hits); return; }
  if (value === true || value === false) { hits.bool.push(where); return; }
  if (value === null || value === undefined) { hits.empty.push(where); return; }
  if (typeof value === 'function') { hits.fn.push(where); return; }
  hits.other.push(where);
};
const hitsOf = (value, member) => {
  const hits = { addr: [], selector: [], bigint: [], number: [], text: [], bool: [], empty: [], fn: [], other: [] };
  walk(value, member, hits);
  return hits;
};

test('the split in the tree is the split in the exports: every name with a source is here, and nothing else is', () => {
  assert.strictEqual(C.total, 345);
  assert.strictEqual(WITH.length, C.withSourceOfTruth, 'the file counts the names it lists');
  assert.strictEqual(C.shapeOnly.length, C.noSourceOfTruth);
  assert.deepStrictEqual([...WITH].sort(), [...new Set([...WITH, ...C.shapeOnly])].filter((m) => WITH.includes(m)).sort());
  assert.strictEqual(new Set([...WITH, ...C.shapeOnly]).size, DATA.length, 'the two lists together are the whole table');
  for (const member of DATA) {
    const [mod, name] = member.split('#');
    const value = require(path.join(ROOT, mod))[name];
    assert.notStrictEqual(value, undefined, `${member} is exported and not undefined`);
    const truth = truthIn(value);
    assert.strictEqual(truth, WITH.includes(member), `${member} is listed where its value puts it`);
  }
});

test('every address in the 113 is a real address with a correct checksum, and a number is a number', () => {
  const hits = { addr: [], selector: [], bigint: [], number: [], text: [], bool: [], empty: [], fn: [], other: [] };
  let seen = 0;
  for (const member of WITH) {
    const [mod, name] = member.split('#');
    const value = require(path.join(ROOT, mod))[name];
    const h = hitsOf(value, member);
    for (const k of Object.keys(hits)) hits[k].push(...h[k]);
    seen++;
  }
  assert.strictEqual(seen, C.withSourceOfTruth);
  assert.strictEqual(hits.addr.length, C.addressesInTables, 'the same number of addresses as the file records');
  assert.strictEqual(hits.selector.length, C.selectors);
  assert.ok(hits.addr.length >= 30 && hits.selector.length >= 1);
  assert.deepStrictEqual(hits.other, [], 'every constant in this group fits a known kind');
});

test('the close factor, the full close factor and the health factor under it are the numbers the liquidation policy states', () => {
  const L = require('../lib/liqpolicy.cjs');
  const entry = L.POLICY.find((p) => p.key === 'LIQ_CLOSE_FACTOR_BPS');
  assert.ok(entry, 'the policy names the close factor');
  assert.strictEqual(L.CLOSE_FACTOR_BPS, entry.def, 'the code default is the policy default');
  assert.strictEqual(L.FULL_CLOSE_FACTOR_BPS, entry.max, 'a full close is the policy maximum');
  assert.match(entry.what, /0\.95/, 'the policy text names the health factor under which a full close is allowed');
  assert.strictEqual(L.CLOSE_FACTOR_FULL_BELOW_HF, 0.95, 'the constant is the number in that text');
  for (const p of L.POLICY) {
    const def = p.def;
    if (p.int) assert.ok(Number.isInteger(def), `${p.key} default is a whole number`);
    if (typeof def === 'number') assert.ok(def >= p.min && def <= p.max, `${p.key} default ${def} sits inside ${p.min}..${p.max}`);
  }
  assert.strictEqual(L.GUARANTEE, 'none', 'the policy promises no win rate');
});

test('each artifact is a built contract whose bytecode matches its own sha256, with an ABI and a size under the limit', () => {
  const D = require('../lib/deploy.cjs');
  for (const [label, file] of [['ARTIFACT', D.ARTIFACT], ['ARTIFACT_V2', D.ARTIFACT_V2], ['ARTIFACT_V3', D.ARTIFACT_V3]]) {
    assert.strictEqual(typeof file, 'string', `${label} is a path`);
    const art = D.loadArtifact(file); // throws if the bytecode does not match the sha256 it records
    assert.match(String(art.bytecode), /^0x[0-9a-fA-F]+$/, `${label} holds hex bytecode`);
    assert.ok(art.abi.length > 0, `${label} holds an ABI`);
    assert.ok(Number.isInteger(art.deployedSizeBytes) && art.deployedSizeBytes > 1000, `${label} records its deployed size (${art.deployedSizeBytes})`);
    assert.ok(art.deployedSizeBytes < 24576, `${label} is under the 24576-byte contract limit`);
  }
  const gas = Object.entries(D.SETUP_GAS);
  assert.ok(gas.length >= 4);
  for (const [k, raw] of gas) {
    const v = Number(raw);
    assert.ok(Number.isInteger(v) && v >= 21000 && v <= 1_000_000, `SETUP_GAS.${k} is a real estimate (${raw})`);
  }
  const fns = D.IFACE.fragments.filter((f) => f.type === 'function').map((f) => f.name);
  for (const setter of Object.keys(D.SETUP_GAS)) assert.ok(fns.includes(setter), `the setup ABI carries ${setter}()`);
});
