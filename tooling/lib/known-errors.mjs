#!/usr/bin/env node
// PURPOSE: KNOWN-ERRORS LEDGER — every past fault names its fix commit, its guarding test and its source, and every one resolves.
// KNOWN-ERRORS LEDGER — every past fault names its fix commit, its guarding test and its source, and every one resolves.
//
//   node tooling/lib/known-errors.mjs [--root DIR]
//
// Reads the table in docs/KNOWN-ERRORS.md: | ID | Fault | Fix commit | Guarding test | Source |. A row fails when the
// id is duplicated, a field is empty, the fix commit is not a hex hash, the guarding test file or test title does not
// exist, or the source file does not exist. Read-only, offline, prints no key.
import { rootArg, isMain, fileText, report } from './gate-common.mjs';

const DOC = 'docs/KNOWN-ERRORS.md';
const HEADER = ['ID', 'Fault', 'Fix commit', 'Guarding test', 'Source'];

export function parseLedger(text) {
  const rows = [];
  let sawHeader = false;
  for (const line of text.split('\n')) {
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    if (cells.length < 5) continue;
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
    if (!sawHeader) { sawHeader = true; continue; }
    if (/^KE-\d+$/.test(cells[0])) rows.push({ id: cells[0], fault: cells[1], fixCommit: cells[2], test: cells[3], source: cells[4] });
  }
  return rows;
}

const strip = (s) => String(s || '').replace(/^`|`$/g, '').trim();

export function validate(rows, root) {
  const errors = [];
  const ids = new Set();
  for (const row of rows) {
    const fail = (m) => errors.push(`${row.id}: ${m}`);
    if (ids.has(row.id)) fail('duplicate id');
    ids.add(row.id);
    if (row.fault.trim() === '') fail('missing fault');
    if (!/^[0-9a-f]{7,40}$/.test(row.fixCommit)) fail(`fix commit ${JSON.stringify(row.fixCommit)} is not a hex commit hash`);
    const [testFile, testTitle] = row.test.split('::').map((s) => strip(s));
    if (!testFile || !testTitle) fail('guarding test must read "path :: test title"');
    else {
      const t = fileText(root, testFile);
      if (!t.ok) fail(`guarding test file ${testFile} does not exist`);
      else if (!t.text.includes(testTitle) && !t.text.includes(testTitle.replace(/'/g, "\\'"))) fail(`guarding test "${testTitle}" not found in ${testFile}`);
    }
    const source = strip(row.source);
    if (!source) fail('missing source');
    else if (!fileText(root, source).ok) fail(`source ${source} does not exist`);
  }
  return errors;
}

export function check(root) {
  const failures = [];
  const doc = fileText(root, DOC);
  if (!doc.ok) return [doc.why];
  const firstRow = doc.text.split('\n').find((l) => l.trim().startsWith('| ID |'));
  if (!firstRow) failures.push(`${DOC} has no ledger table header`);
  else {
    const header = firstRow.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    if (JSON.stringify(header) !== JSON.stringify(HEADER)) failures.push(`${DOC} header is ${JSON.stringify(header)}, expected ${JSON.stringify(HEADER)}`);
  }
  const rows = parseLedger(doc.text);
  if (rows.length === 0) failures.push(`${DOC} has no KE rows`);
  for (const e of validate(rows, root)) failures.push(e);
  return failures;
}

if (isMain(import.meta.url)) {
  const root = rootArg();
  const failures = check(root);
  const rows = fileText(root, DOC).ok ? parseLedger(fileText(root, DOC).text) : [];
  report('known-errors ledger', failures, `✓ known-errors ledger OK: ${rows.length} rows, every fix commit is a hash, every guarding test and source exists`);
}
