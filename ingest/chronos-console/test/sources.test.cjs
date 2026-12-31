// PURPOSE: Sources.test module or file in chronos-console.
'use strict';
// The registry's proof: every claim cites a source in the registry, every anchor exists and still carries its token,
// the note on disk is the note render() produces, and the document keeps its quotations short and its sentences plain.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../lib/sources.cjs');

const ROOT = path.join(__dirname, '..');
const words = (s) => String(s).trim().split(/\s+/).filter(Boolean).length;

test('every claim cites a source that is in the registry', () => {
  assert.ok(S.CLAIMS.length >= 10, 'the ingestion carries the whole article, not one line of it');
  for (const c of S.CLAIMS) {
    assert.ok(S.SOURCES.some((s) => s.id === c.source), `${c.id} cites ${c.source}`);
    assert.ok(c.text && c.finding && c.resolution, `${c.id} says what it found and what it did`);
  }
});

test('every status is one of the four, and each one is used', () => {
  for (const c of S.CLAIMS) assert.ok(S.STATUSES.includes(c.status), `${c.id}: ${c.status}`);
  const used = new Set(S.CLAIMS.map((c) => c.status));
  for (const s of S.STATUSES) assert.ok(used.has(s), `no claim is ${s}`);
  assert.deepEqual(S.STATUSES, ['confirmed', 'differs', 'silent', 'unverified']);
});

test('the audit totals add up to the number of claims', () => {
  const a = S.audit();
  assert.equal(a.claims, S.CLAIMS.length);
  assert.equal(a.confirmed + a.differs + a.silent + a.unverified, a.claims);
  assert.equal(a.rows.length, a.claims);
  assert.equal(a.gaps.length, a.differs + a.silent);
  assert.equal(a.ok, true, a.problems.join('; '));
});

test('every anchor file exists', () => {
  for (const c of S.CLAIMS) {
    const f = path.join(ROOT, c.anchor.file);
    assert.ok(fs.existsSync(f), `${c.id}: ${c.anchor.file} exists`);
  }
});

test('three anchors are checked by reading the file, so a claim cannot stay confirmed on a deleted symbol', () => {
  const pairs = [
    ['contracts/v3/ChronosFlashArbV3.sol', 'Unprofitable'],
    ['lib/chain.cjs', 'FLASHLOAN_PREMIUM_TOTAL'],
    ['lib/liquidations.cjs', 'ATLAS'],
  ];
  for (const [file, token] of pairs) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.ok(text.includes(token), `${file} still contains ${token}`);
  }
});

test('a claim whose anchor is gone is unverified, never confirmed', () => {
  const a = S.audit({ claims: [{ ...S.CLAIMS[0], id: 'ghost', anchor: { file: 'lib/there-is-no-such-file.cjs', token: 'x' } }] });
  assert.equal(a.rows[0].status, 'unverified');
  assert.equal(a.rows[0].declared, S.CLAIMS[0].status);
  assert.equal(a.rows[0].found, false);
  assert.match(a.problems[0], /does not contain/);
  assert.equal(a.ok, false);
});

test('a claim with a token that no longer exists in its file is unverified too', () => {
  const a = S.audit({ claims: [{ ...S.CLAIMS[0], id: 'stale-token', anchor: { file: 'lib/chain.cjs', token: 'THIS_TOKEN_IS_NOT_THERE' } }] });
  assert.equal(a.rows[0].status, 'unverified');
});

test('the note is generated from the registry and carries every claim id and the url', () => {
  const text = S.render();
  assert.match(text, new RegExp(S.SOURCES[0].url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  for (const c of S.CLAIMS) assert.ok(text.includes(c.id), `the note names ${c.id}`);
  assert.match(text, /What changed in this repository/);
  assert.match(text, /What the source does not say/);
});

test('the note on disk equals what render() produces: the document cannot drift from the audit', () => {
  assert.ok(fs.existsSync(S.NOTE), 'the note exists: run node -e "require(\'./lib/sources.cjs\').write()"');
  assert.equal(fs.readFileSync(S.NOTE, 'utf8'), S.render() + '\n');
});

test('no quotation runs past 25 words and no paragraph past 60', () => {
  const text = S.render();
  for (const m of text.matchAll(/"([^"]{2,})"/g)) assert.ok(words(m[1]) <= 25, `quotation too long: ${m[1].slice(0, 40)}`);
  // a bullet is its own sentence, so it is measured on its own; only running prose is joined into a paragraph
  const units = [];
  for (const block of text.split(/\n\s*\n/)) {
    const para = [];
    for (const raw of block.split('\n')) {
      const line = raw.trim();
      if (!line || /^[#|]/.test(line)) continue;
      if (/^[-*]\s/.test(line)) { units.push(line.replace(/^[-*]\s+/, '')); continue; }
      para.push(line);
    }
    if (para.length) units.push(para.join(' '));
  }
  for (const u of units) assert.ok(words(u) <= 60, `paragraph too long (${words(u)} words): ${u.slice(0, 60)}`);
});

test('write() produces the same text as render() at a chosen path, and reports its size', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-sources-'));
  const out = path.join(dir, 'note.md');
  const w = S.write({ file: out });
  assert.equal(w.file, out);
  assert.equal(w.bytes, fs.statSync(out).size);
  assert.equal(fs.readFileSync(out, 'utf8'), S.render() + '\n');
  assert.ok(w.lines > 20);
});

test('the terminal summary names every status and the anchor count', () => {
  const out = S.lines(S.audit()).join('\n');
  assert.match(out, /confirmed/);
  assert.match(out, /silent/);
  assert.match(out, /every anchor is present/);
});

test('an unknown source id is refused instead of resolved to undefined', () => {
  assert.throws(() => S.byId('no-such-source'), /no source with id/);
});
