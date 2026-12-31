// PURPOSE: Racetel.test module or file in chronos-console.
'use strict';
// Race telemetry (lib/racetel.cjs): one line per settled send in data/race.jsonl, read back and summarised. No data
// gives nulls, never zeros; a partial or broken line is skipped; a write that cannot happen never throws.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const RT = require('../lib/racetel.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'race-'));

test('no data: an empty list and a summary of nulls, never zeros', () => {
  const dir = tmp();
  assert.deepStrictEqual(RT.read(dir), []);
  assert.deepStrictEqual(RT.summary([]), { n: 0, landed: 0, reverted: 0, pending: 0, medianDetectToSendMs: null, medianLandedIndex: null, medianBlocksToLand: null, lostTo: 0 });
  assert.deepStrictEqual(RT.summary(null).medianDetectToSendMs, null);
});

test('append writes one private line per send; read parses them and skips partial lines; summary counts them', () => {
  const dir = path.join(tmp(), 'nested', 'data'); // mkdir -p
  assert.strictEqual(RT.append(dir, { txHash: '0x01', status: 'success', detectToSendMs: 40, landedIndex: 3, blocksToLand: 1, possibleRivals: null }), true);
  assert.strictEqual(RT.append(dir, { txHash: '0x02', status: 'reverted', detectToSendMs: 60, landedIndex: 7, blocksToLand: 2, possibleRivals: [{ hash: '0xaa', to: '0xbb', index: 2, tipGwei: '0.5' }] }), true);
  assert.strictEqual(RT.append(dir, { txHash: '0x03', status: 'reverted', detectToSendMs: 80, landedIndex: 5, blocksToLand: 1, possibleRivals: null }), true);
  assert.strictEqual(RT.append(dir, { txHash: '0x04', status: 'pending', detectToSendMs: null, landedIndex: null, blocksToLand: null, possibleRivals: null }), true);
  const f = path.join(dir, 'race.jsonl');
  assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600, 'only the owner reads it');
  fs.appendFileSync(f, '{"txHash":"0x05","status":"succ'); // a write cut short
  fs.appendFileSync(f, '\nnot json\n\n');
  const lines = RT.read(dir);
  assert.deepStrictEqual(lines.map((x) => x.txHash), ['0x01', '0x02', '0x03', '0x04'], 'partial and broken lines skipped');
  assert.ok(lines.every((x) => typeof x.at === 'string'));
  const s = RT.summary(lines);
  assert.deepStrictEqual(s, { n: 4, landed: 1, reverted: 2, pending: 1, medianDetectToSendMs: 60, medianLandedIndex: 5, medianBlocksToLand: 1, lostTo: 1 });
  assert.strictEqual(s.lostTo, 1, 'a revert whose rival read failed (null) is not counted as lost to a rival');
});

test('read since a time keeps only newer lines', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'race.jsonl'), JSON.stringify({ at: '2026-01-01T00:00:00.000Z', txHash: '0xold', status: 'success' }) + '\n');
  RT.append(dir, { txHash: '0xnew', status: 'success' });
  assert.deepStrictEqual(RT.read(dir, Date.parse('2026-06-01T00:00:00Z')).map((x) => x.txHash), ['0xnew']);
});

test('append never throws: a directory that cannot be written returns false', () => {
  const dir = tmp(); const blocker = path.join(dir, 'file'); fs.writeFileSync(blocker, 'x');
  assert.strictEqual(RT.append(path.join(blocker, 'sub'), { txHash: '0x01' }), false);
});
