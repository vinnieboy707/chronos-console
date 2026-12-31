#!/usr/bin/env node
// PURPOSE: PROOF REGISTER GATE — every rule or claim row names its source line, its quote and its guarding test; the line still.
// PROOF REGISTER GATE — every rule or claim row names its source line, its quote and its guarding test; the line still
// says the quote and the test still exists.
//
//   node tooling/lib/proof-register.mjs [--root DIR]
//
// Data: tooling/lib/proof-register.json. Rows: id, kind, plain, source {file,line,readAt}, quote, link, test ("file ::
// title"). A DERIVED row needs derived {date,reason} and no quote. Read-only, offline, prints no key.
import { rootArg, isMain, fileText, report, norm, PT_TIME } from './gate-common.mjs';

const DATA = 'tooling/lib/proof-register.json';
const DOC = 'docs/PROOF-REGISTER.md';
const KINDS = new Set(['policy', 'procedure', 'rule', 'parameter', 'threshold', 'vocabulary', 'design decision', 'version']);

export function validate(rows, root) {
  const errors = [];
  const ids = new Set();
  for (const row of rows) {
    const id = typeof row?.id === 'string' && row.id.trim() ? row.id : '<missing id>';
    const fail = (m) => errors.push(`${id}: ${m}`);
    if (id === '<missing id>') fail('missing id');
    else if (ids.has(id)) fail('duplicate id');
    ids.add(id);
    if (!KINDS.has(row.kind)) fail(`unknown kind ${JSON.stringify(row.kind)}`);
    if (typeof row.plain !== 'string' || row.plain.trim() === '') fail('missing plain rule');
    if (typeof row.quote !== 'string' || norm(row.quote) === '') {
      if (!row.derived) fail('source row needs a quote');
    }
    if (row.derived) {
      if (typeof row.derived.date !== 'string' || typeof row.derived.reason !== 'string' || norm(row.derived.reason) === '') fail('DERIVED row needs date and reason');
      if (row.quote !== undefined) fail('DERIVED row must not carry a quote');
    }
    const source = row.source && typeof row.source === 'object' ? row.source : null;
    if (!source) fail('missing source');
    else {
      if (typeof source.readAt !== 'string' || !PT_TIME.test(source.readAt)) fail('source.readAt must be a PT read time');
      if (typeof source.file !== 'string' || !Number.isInteger(source.line) || source.line < 1) fail('source needs file and a positive integer line');
      else {
        const t = fileText(root, source.file);
        if (!t.ok) fail(`missing source file ${source.file}`);
        else {
          const lines = t.text.split('\n');
          if (source.line > lines.length) fail(`source line ${source.file}:${source.line} is outside the file (${lines.length} lines)`);
          else if (!row.derived && typeof row.quote === 'string' && !norm(lines[source.line - 1]).includes(norm(row.quote))) fail(`quote no longer matches ${source.file}:${source.line}`);
        }
      }
    }
    if (typeof row.link !== 'string' || !row.link.includes('#')) fail('link must be path#Lline');
    else {
      const [target, anchor] = row.link.split('#');
      const t = fileText(root, target);
      if (!t.ok) fail(`dead link: ${target} does not exist`);
      else {
        const m = /^L(\d+)$/.exec(anchor);
        if (!m) fail(`bad line anchor ${anchor}`);
        else {
          const lines = t.text.split('\n');
          const lineNo = Number(m[1]);
          if (lineNo < 1 || lineNo > lines.length) fail(`dead link: ${row.link} is outside the file (${lines.length} lines)`);
          else if (!row.derived && typeof row.quote === 'string') {
            const targetLine = lines[lineNo - 1];
            const sameLine = source && source.file === target && source.line === lineNo;
            if (!sameLine && !targetLine.includes('<!-- GENERATED:')) fail(`link line ${row.link} is not the quoted source line; quote would not match`);
          }
        }
      }
    }
    if (typeof row.test !== 'string' || !row.test.includes('::')) fail('test must read "path :: title"');
    else {
      const [testFile, testTitle] = row.test.split('::').map((s) => s.trim());
      const t = fileText(root, testFile);
      if (!t.ok) fail(`missing test file ${testFile}`);
      else if (!testTitle) fail(`missing test title for ${testFile}`);
      else if (!t.text.includes(testTitle) && !t.text.includes(testTitle.replace(/'/g, "\\'"))) fail(`test title "${testTitle}" not found in ${testFile}`);
    }
  }
  return errors;
}

export function check(root) {
  const failures = [];
  const data = fileText(root, DATA);
  if (!data.ok) return [data.why];
  let parsed;
  try { parsed = JSON.parse(data.text); }
  catch (e) { return [`${DATA} is not valid JSON: ${e.message}`]; }
  const rows = Array.isArray(parsed && parsed.rows) ? parsed.rows : null;
  if (!rows || rows.length === 0) return [`${DATA} must hold a non-empty rows array`];
  for (const e of validate(rows, root)) failures.push(e);
  const doc = fileText(root, DOC);
  if (!doc.ok) failures.push(doc.why);
  else for (const row of rows) if (typeof row.id === 'string' && !doc.text.includes(row.id)) failures.push(`${DOC} does not name row ${row.id}`);
  return failures;
}

if (isMain(import.meta.url)) {
  const root = rootArg();
  const failures = check(root);
  let rows = [];
  const data = fileText(root, DATA);
  if (data.ok) { try { rows = JSON.parse(data.text).rows; } catch (e) { rows = []; void e; } }
  report('proof register', failures, `✓ proof register OK: ${rows.length} rows (${rows.filter((r) => r.derived).length} DERIVED), every source line still says its quote and every guarding test exists`);
}
