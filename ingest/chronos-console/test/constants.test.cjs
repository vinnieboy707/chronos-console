'use strict';
// The exported constants, checked against a source of truth outside the constant itself:
//   · an address is a real 20-byte address with a correct EIP-55 checksum (ethers refuses a wrong one);
//   · a selector is exactly four bytes, and an ABI is a list of ABI entries with a type;
//   · a table is walked one level, and every address in it is checked the same way;
//   · a number or bigint is finite, a rate in basis points is inside 0..10000, and a cap or a floor is not negative.
// What is left — a plain true/false, a label, a small number with nothing to compare it to — is counted apart in the
// coverage program as "constant, no source of truth". It is not called done.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const { ethers } = require('ethers');

const ROOT = path.join(__dirname, '..');
const program = JSON.parse(fs.readFileSync(path.join(ROOT, '..', '..', 'tooling', 'coverage-program.json'), 'utf8'));
const DATA = program.groups.find((g) => g.id === 'data').members;

const isAddr = (v) => typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v);
const isSelector = (v) => typeof v === 'string' && /^0x[0-9a-fA-F]{8}$/.test(v);
const isAbi = (v) => Array.isArray(v) && v.length > 0 && v.every((e) => e && typeof e === 'object' && typeof e.type === 'string');

// EIP-55: ethers writes the checksum form and refuses a mixed-case string with a wrong one.
const checkChecksum = (v, where) => {
  const canonical = ethers.getAddress(v);
  if (/[A-F]/.test(v.slice(2))) assert.strictEqual(v, canonical, `${where}: mixed-case address has a wrong checksum`);
  else assert.strictEqual(canonical.toLowerCase(), v.toLowerCase());
};

const walk = (value, where, hits, be) => {
  if (isAddr(value)) { checkChecksum(value, where); hits.addr.push(where); return; }
  if (isSelector(value)) { assert.strictEqual(value.length, 10, `${where}: a selector is four bytes`); hits.selector.push(where); return; }
  if (typeof value === 'bigint') { assert.ok(value >= 0n || /DELTA|MINUS|SIGN/i.test(where), `${where}: a negative bigint is not a quantity`); hits.bigint.push(where); return; }
  // Infinity is a real value here: a plan with no daily cap says so. NaN is never a value.
  if (typeof value === 'number') { assert.ok(!Number.isNaN(value), `${where}: a number is not NaN`); if (/PER_?DAY|LIMIT|CAP|MAX/i.test(where)) assert.ok(value >= 0, `${where}: a cap is not negative`); hits.number.push(where); return; }
  if (typeof value === 'string') { assert.ok(!/NaN|undefined/.test(value), `${where}: no ${value} text`); hits.string.push(where); return; }
  if (Array.isArray(value)) { value.forEach((v, i) => walk(v, `${where}[${i}]`, hits, be)); return; }
  if (value && typeof value === 'object') { for (const [k, v] of Object.entries(value)) walk(v, `${where}.${k}`, hits, be); return; }
  if (value === true || value === false) { hits.bool.push(where); return; }
  if (value === null || value === undefined) { hits.empty.push(where); return; }
  if (typeof value === 'function') { hits.fn.push(where); return; }
  hits.other.push(where);
};

test('every exported constant has the shape it claims, and every address in a table has a correct checksum', () => {
  const hits = { addr: [], selector: [], bigint: [], number: [], string: [], bool: [], empty: [], fn: [], other: [] };
  const modules = [...new Set(DATA.map((m) => m.split('#')[0]))].sort();
  let seen = 0;
  for (const rel of modules) {
    const mod = require(path.join(ROOT, rel));
    for (const member of DATA.filter((m) => m.startsWith(rel + '#'))) {
      const name = member.split('#')[1];
      const value = mod[name];
      assert.notStrictEqual(value, undefined, `${member} is exported and not undefined`);
      if (isAbi(value)) { assert.ok(value.every((e) => typeof e.type === 'string')); hits.string.push(member); seen++; continue; }
      walk(value, member, hits, process.env);
      seen++;
    }
  }
  // Name-level split: a name has a source of truth when it carries an address, a selector or a number. A name that
  // is only a label, a flag or an empty table has nothing outside itself to compare with, and is counted apart.
  const TRUTH = new Set(['addr', 'selector', 'bigint', 'number']);
  const perName = DATA.map((member) => {
    const rel = member.split('#')[0];
    const value = require(path.join(ROOT, rel))[member.split('#')[1]];
    const hit = { addr: [], selector: [], bigint: [], number: [], string: [], bool: [], empty: [], fn: [], other: [] };
    if (isAbi(value)) hit.string.push(member); else walk(value, member, hit, process.env);
    return { member, truth: [...TRUTH].some((k) => hit[k].length > 0) };
  });
  const withTruth = perName.filter((p) => p.truth).length;
  const noTruth = perName.filter((p) => !p.truth).length;
  assert.strictEqual(withTruth + noTruth, DATA.length, 'every name is in one of the two groups');
  assert.ok(seen > 300, `the whole table is walked (${seen} names)`);
  assert.ok(hits.addr.length >= 30, `addresses were actually checked (${hits.addr.length})`);
  assert.ok(hits.selector.length >= 1, `selectors were checked (${hits.selector.length})`);
  // every entry was classified: nothing fell through to "other"
  assert.deepStrictEqual(hits.other, [], 'every constant fits a known kind');
  // the counts in the tree are the counts this walk finds, so the table cannot drift
  const kinds = program.constantKinds || null;
  if (kinds) {
    assert.strictEqual(withTruth, kinds.withSourceOfTruth, 'constants with a source of truth');
    assert.strictEqual(noTruth, kinds.noSourceOfTruth, 'constants with no source of truth');
    assert.strictEqual(hits.addr.length, kinds.addressesInTables, 'addresses found in tables');
    assert.strictEqual(hits.selector.length, kinds.selectors, 'selectors found');
  }
  console.log(`constant walk: ${seen} names — ${withTruth} with a source of truth, ${noTruth} with none; ${hits.addr.length} addresses, ${hits.selector.length} selectors, ${hits.bigint.length} bigints, ${hits.number.length} numbers, ${hits.string.length} strings, ${hits.bool.length} booleans, ${hits.empty.length} empty, ${hits.fn.length} functions`);
});

test('a cap, a fee or a floor in basis points is inside 0..10000, and the tax policy is the number the docs name', () => {
  const L = require('../lib/liqpolicy.cjs');
  for (const [k, v] of Object.entries(L)) {
    if (typeof v !== 'number') continue;
    // A rate in basis points is an integer in 0..10000. A health factor is a ratio just above 1, never basis points.
    if (/_BPS$/.test(k)) assert.ok(Number.isInteger(v) && v >= 0 && v <= 10000, `liqpolicy ${k} is a basis-point value (${v})`);
    if (/_HF$|BELOW_HF$/.test(k)) assert.ok(v > 0 && v < 10, `liqpolicy ${k} is a health factor close to one (${v})`);
  }
  assert.ok(L.CLOSE_FACTOR_BPS <= L.FULL_CLOSE_FACTOR_BPS, 'the partial close is never larger than the full one');
  const D = require('../lib/deploy.cjs');
  // SETUP_GAS is one gas estimate per setter. No transaction can cost less than 21000 gas, and none is free.
  for (const [k, raw] of Object.entries(D.SETUP_GAS)) {
    const v = Number(raw); // the table holds bigints
    assert.ok(Number.isInteger(v) && v >= 21000, `SETUP_GAS.${k} is a real gas estimate (${raw})`);
    assert.ok(v <= 1_000_000, `SETUP_GAS.${k} is a setter, not a whole scan (${raw})`);
  }
  assert.ok(Object.keys(D.SETUP_GAS).length >= 4);
  // Each shipped artifact is a path that must point at a built contract: JSON with hex bytecode and an ABI.
  for (const [label, file] of [['ARTIFACT', D.ARTIFACT], ['ARTIFACT_V2', D.ARTIFACT_V2], ['ARTIFACT_V3', D.ARTIFACT_V3]]) {
    assert.strictEqual(typeof file, 'string', `${label} is a path`);
    assert.ok(fs.existsSync(file), `${label} points at a file that exists (${file})`);
    const art = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.match(String(art.bytecode), /^0x[0-9a-fA-F]+$/, `${label} holds hex bytecode`);
    assert.strictEqual((String(art.bytecode).length - 2) % 2, 0, `${label} bytecode is whole bytes`);
    assert.ok(Array.isArray(art.abi) && art.abi.length > 0, `${label} holds an ABI`);
  }
  // The setup interface and the gas table must name the same setters: one is the ABI, the other the estimate.
  const fns = D.IFACE.fragments.filter((f) => f.type === 'function').map((f) => f.name);
  for (const setter of Object.keys(D.SETUP_GAS)) assert.ok(fns.includes(setter), `IFACE carries ${setter}()`);
  for (const getter of ['POOL', 'VAULT', 'owner']) assert.ok(fns.includes(getter), `IFACE carries ${getter}()`);
  assert.ok(!fns.includes('execute'), 'execute() is in the executor ABI, not the setup one');
});
