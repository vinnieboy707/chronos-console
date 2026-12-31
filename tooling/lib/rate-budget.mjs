#!/usr/bin/env node
// PURPOSE: RATE BUDGET GATE — every paced host has a budget row, every documented limit has a source and a budget below it, and.
// RATE BUDGET GATE — every paced host has a budget row, every documented limit has a source and a budget below it, and
// a host with no published limit is marked FAILED with its pacer gap, never guessed.
//
//   node tooling/lib/rate-budget.mjs [--root DIR]
//
// Data: tooling/lib/rate-budget.json. The pacer's own per-host gaps are read from lib/components.cjs GAPS, so a gap
// changed in code without the budget row fails. Read-only, offline, prints no key.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { rootArg, isMain, fileText, report, PT_TIME } from './gate-common.mjs';

const DATA = 'tooling/lib/rate-budget.json';
const DOC = 'docs/RATE-BUDGET.md';
const COMPONENTS = 'ingest/chronos-console/lib/components.cjs';
const require = createRequire(import.meta.url);

export function loadComponents(root) {
  const resolved = require.resolve(join(root, COMPONENTS));
  delete require.cache[resolved];
  const C = require(resolved);
  const gaps = (C && C.GAPS) || {};
  const services = (C && C.SERVICES) || [];
  const providers = new Set();
  for (const s of services) for (const p of s.providers || []) providers.add(p);
  return { gaps, providers };
}

export function check(root) {
  const failures = [];
  const fail = (m) => failures.push(m);
  const data = fileText(root, DATA);
  if (!data.ok) return [data.why];
  let budget;
  try { budget = JSON.parse(data.text); }
  catch (e) { return [`${DATA} is not valid JSON: ${e.message}`]; }
  const rows = Array.isArray(budget && budget.rows) ? budget.rows : null;
  if (!rows || rows.length === 0) return [`${DATA} must hold a non-empty rows array`];
  if (typeof budget.readAtPt !== 'string' || !PT_TIME.test(budget.readAtPt)) fail(`readAtPt must be a PT read time (got ${JSON.stringify(budget.readAtPt)})`);

  let comps;
  try { comps = loadComponents(root); }
  catch (e) { return [`cannot load ${COMPONENTS}: ${e.message}`]; }
  const gapHosts = Object.keys(comps.gaps).filter((h) => h !== 'DEFAULT');
  const byHost = new Map();
  const ids = new Set();
  for (const row of rows) {
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    const host = typeof row.host === 'string' ? row.host.trim() : '';
    if (!id || !host) { fail('a row has no id or host'); continue; }
    if (ids.has(id)) fail(`duplicate id ${id}`);
    ids.add(id);
    if (byHost.has(host)) fail(`duplicate host ${host}`);
    byHost.set(host, row);
    for (const field of ['calledFor', 'note', 'sourceReadAt']) {
      if (typeof row[field] !== 'string' || row[field].trim() === '') fail(`${host}: missing ${field}`);
    }
    if (typeof row.sourceReadAt === 'string' && !PT_TIME.test(row.sourceReadAt)) fail(`${host}: sourceReadAt must be a PT read time (got ${JSON.stringify(row.sourceReadAt)})`);
    if (typeof row.sourceFile !== 'string' || !fileText(root, row.sourceFile).ok) fail(`${host}: sourceFile ${JSON.stringify(row.sourceFile)} does not exist`);
    if (!Array.isArray(row.fallbacks)) fail(`${host}: fallbacks must be an array`);
    if (!['OK', 'FAILED'].includes(row.limitStatus)) fail(`${host}: limitStatus must be OK or FAILED (got ${JSON.stringify(row.limitStatus)})`);
    if (row.gapMs === null || row.gapMs === undefined) {
      const provider = row.provider || host;
      if (!comps.providers.has(provider) && !comps.providers.has(host)) fail(`${host}: no gapMs and not a named provider in components.cjs`);
      if (host in comps.gaps) fail(`${host}: has a pacer gap in components.cjs but the row has no gapMs`);
    } else if (!Number.isInteger(row.gapMs) || row.gapMs <= 0) fail(`${host}: gapMs must be a positive integer`);
    if (row.limitStatus === 'OK') {
      if (!Number.isFinite(row.limit) || row.limit <= 0) fail(`${host}: OK row needs a positive limit`);
      if (!Number.isFinite(row.windowSeconds) || row.windowSeconds <= 0) fail(`${host}: OK row needs a positive windowSeconds`);
      if (!Number.isInteger(row.budgetPerMinute) || row.budgetPerMinute <= 0) fail(`${host}: OK row needs a positive integer budgetPerMinute`);
      const headroom = Number.isFinite(row.headroomPct) ? row.headroomPct : 20;
      if (headroom < 0 || headroom > 90) fail(`${host}: headroomPct must be 0..90 (got ${headroom})`);
      if (Number.isFinite(row.limit) && Number.isFinite(row.windowSeconds) && Number.isInteger(row.budgetPerMinute)) {
        const maxPerMinute = Math.floor((row.limit / (row.windowSeconds / 60)) * (1 - headroom / 100));
        if (row.budgetPerMinute > maxPerMinute) fail(`${host}: budgetPerMinute ${row.budgetPerMinute} exceeds ${maxPerMinute} (${row.limit} per ${row.windowSeconds}s at ${100 - headroom}% allowance)`);
      }
    } else if (row.limit !== null && row.limit !== undefined) {
      fail(`${host}: FAILED row must not carry a guessed limit (got ${JSON.stringify(row.limit)})`);
    }
  }
  for (const host of gapHosts) {
    const row = byHost.get(host);
    if (!row) { fail(`pacer host ${host} (gap ${comps.gaps[host]} ms in components.cjs) has no rate-budget row`); continue; }
    if (row.gapMs !== comps.gaps[host]) fail(`${host}: row gapMs ${row.gapMs} does not match components.cjs GAPS ${comps.gaps[host]}`);
  }
  for (const [host, row] of byHost) {
    if (row.gapMs !== null && row.gapMs !== undefined && !(host in comps.gaps)) fail(`${host}: gapMs ${row.gapMs} set but host is not in components.cjs GAPS`);
  }
  const doc = fileText(root, DOC);
  if (!doc.ok) fail(doc.why);
  else for (const host of byHost.keys()) if (!doc.text.includes(host)) fail(`${DOC} does not name host ${host}`);
  return failures;
}

if (isMain(import.meta.url)) {
  const root = rootArg();
  const failures = check(root);
  let rows = [];
  const data = fileText(root, DATA);
  if (data.ok) { try { rows = JSON.parse(data.text).rows; } catch (e) { rows = []; void e; } }
  const ok = rows.filter((r) => r.limitStatus === 'OK').length;
  report('rate budget gate', failures, `✓ rate budget OK: ${rows.length} host rows · ${ok} documented OK limit(s) under their cap · ${rows.length - ok} FAILED (no published limit, pacer gap only) · every components.cjs pacer host covered`);
}
