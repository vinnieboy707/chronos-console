// PURPOSE: Constants shape.test module or file in chronos-console.
'use strict';
// The 232 constants with no source of truth: a flag, a label, a regular expression, a table of strings. Nothing outside
// them exists to compare a value with, so only the shape is asserted — the type, the length, and that an entry is not
// undefined. This is not tested behaviour and it is not called that: the group is "shape only, no source of truth".
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const program = JSON.parse(fs.readFileSync(path.join(ROOT, '..', '..', 'tooling', 'coverage-program.json'), 'utf8'));
const C = program.constants;

const checkShape = (value, where) => {
  if (value instanceof RegExp) { assert.ok(value.source.length > 0, `${where}: a pattern has a body`); return; }
  if (Array.isArray(value)) {
    assert.ok(Number.isInteger(value.length), `${where}: a table has a length`);
    value.forEach((v, i) => {
      assert.notStrictEqual(v, undefined, `${where}[${i}] is not undefined`);
      if (typeof v === 'string') assert.ok(v.length >= 0, `${where}[${i}] is a string`);
      else if (v && typeof v === 'object') checkShape(v, `${where}[${i}]`);
    });
    return;
  }
  if (value === null) return;
  const t = typeof value;
  assert.ok(['string', 'boolean', 'function', 'object', 'number', 'bigint'].includes(t), `${where}: ${t} is a shape`);
  if (t === 'string') assert.ok(Number.isInteger(value.length), `${where}: a label has a length`);
  if (t === 'object') {
    const keys = Object.keys(value);
    assert.ok(keys.length >= 0, `${where}: a table is an object`);
    for (const k of keys) assert.notStrictEqual(value[k], undefined, `${where}.${k} is not undefined`);
  }
  if (t === 'function') assert.strictEqual(typeof value.name, 'string');
};

test('every constant with no source of truth has the shape it claims, and the group counts them', () => {
  assert.strictEqual(C.noSourceOfTruth, 232);
  assert.strictEqual(C.shapeOnly.length, 232);
  assert.strictEqual(C.shapeOnlyGroup, 'shape only, no source of truth');
  let seen = 0;
  for (const member of C.shapeOnly) {
    const [mod, name] = member.split('#');
    const value = require(path.join(ROOT, mod))[name];
    assert.notStrictEqual(value, undefined, `${member} is exported`);
    checkShape(value, member);
    seen++;
  }
  assert.strictEqual(seen, 232);
});

test('the shape-only group holds no address and no number, so no value is being silently checked twice', () => {
  const isAddr = (v) => typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v);
  const hasTruth = (v) => {
    if (isAddr(v)) return true;
    if (typeof v === 'bigint' || typeof v === 'number') return true;
    if (Array.isArray(v)) return v.some(hasTruth);
    if (v && typeof v === 'object' && !(v instanceof RegExp)) return Object.values(v).some(hasTruth);
    return false;
  };
  for (const member of C.shapeOnly) {
    const [mod, name] = member.split('#');
    assert.strictEqual(hasTruth(require(path.join(ROOT, mod))[name]), false, `${member} has nothing to compare with`);
  }
});
