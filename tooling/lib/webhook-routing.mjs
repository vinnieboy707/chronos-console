#!/usr/bin/env node
// PURPOSE: WEBHOOK ROUTING GATE — every Chronos alert event kind has a row, its receiver file exists, the doc names it, and every.
// WEBHOOK ROUTING GATE — every Chronos alert event kind has a row, its receiver file exists, the doc names it, and every
// money or failure event goes to Chenzo.
//
//   node tooling/lib/webhook-routing.mjs [--root DIR]
//
// Data: tooling/lib/webhook-routing.json. Rows: event, sender, goesTo, route, receiverFile. The gate also scans the
// console lib for literal webhook kinds and resolver kinds, so an event added in code without a row fails the gate.
// Read-only, offline, prints no key.
import { rootArg, isMain, fileText, report } from './gate-common.mjs';

const DATA = 'tooling/lib/webhook-routing.json';
const DOC = 'docs/WEBHOOK-ROUTING.md';
const LIBS = 'ingest/chronos-console/lib';
const REQUIRED = ['escalated', 'resolved', 'alert', 'daily-report', 'mirror', 'verify', 'device', 'spend-cap', 'watchdog', 'blocked', 'safe-mode', 'init', 'start', 'exec', 'executor-ready', 'grants', 'exec-failing'];
const TO_CHENZO = ['escalated', 'resolved', 'alert', 'daily-report', 'mirror', 'verify', 'spend-cap', 'exec', 'exec-failing', 'grants'];
const ROUTE_RE = /(CHRONOS_ALERT_WEBHOOK_URL|CHRONOS_WEBHOOK_URL|ntfy)/;

export function discoverKinds(root) {
  const kinds = new Set();
  const libs = [`${LIBS}/daemon.cjs`, `${LIBS}/mirror.cjs`, `${LIBS}/realcheck.cjs`];
  for (const rel of libs) {
    const t = fileText(root, rel);
    if (!t.ok) continue;
    for (const m of t.text.matchAll(/webhook\(\s*(['"])([a-z-]+)\1/g)) kinds.add(m[2]);
    for (const m of t.text.matchAll(/if \(kind === '([a-z-]+)'\)/g)) kinds.add(m[1]);
    for (const m of t.text.matchAll(/send\(\s*'([a-z-]+)'/g)) kinds.add(m[1]);
  }
  return kinds;
}

export function check(root) {
  const failures = [];
  const fail = (m) => failures.push(m);
  const data = fileText(root, DATA);
  if (!data.ok) return [data.why];
  let rows;
  try { rows = JSON.parse(data.text); }
  catch (e) { return [`${DATA} is not valid JSON: ${e.message}`]; }
  if (!Array.isArray(rows) || rows.length === 0) return [`${DATA} must be a non-empty array`];

  const byEvent = new Map();
  for (const row of rows) {
    const event = typeof row.event === 'string' ? row.event.trim() : '';
    if (!event) { fail('a row has no event'); continue; }
    if (byEvent.has(event)) fail(`duplicate route for event ${event}`);
    byEvent.set(event, row);
    for (const field of ['sender', 'goesTo', 'route', 'receiverFile']) {
      if (typeof row[field] !== 'string' || row[field].trim() === '') fail(`${event}: missing ${field}`);
    }
    if (typeof row.route === 'string' && !ROUTE_RE.test(row.route)) fail(`${event}: route ${JSON.stringify(row.route)} names no alert channel`);
    if (typeof row.receiverFile === 'string' && !fileText(root, row.receiverFile).ok) fail(`${event}: receiverFile ${row.receiverFile} does not exist`);
  }
  for (const event of REQUIRED) if (!byEvent.has(event)) fail(`required event ${event} has no routing row`);
  for (const event of TO_CHENZO) {
    const row = byEvent.get(event);
    if (row && row.goesTo !== 'chenzo') fail(`${event} must go to chenzo, table says ${row.goesTo}`);
  }
  for (const kind of discoverKinds(root)) if (!byEvent.has(kind)) fail(`event kind "${kind}" appears in the console code but has no routing row`);

  const doc = fileText(root, DOC);
  if (!doc.ok) fail(doc.why);
  else {
    for (const event of byEvent.keys()) if (!doc.text.includes(`\`${event}\``) && !doc.text.includes(`| ${event} |`)) fail(`${DOC} does not name the ${event} route`);
  }
  return failures;
}

if (isMain(import.meta.url)) {
  const root = rootArg();
  const failures = check(root);
  let n = 0;
  const data = fileText(root, DATA);
  if (data.ok) { try { n = JSON.parse(data.text).length; } catch (e) { n = 0; void e; } }
  report('webhook routing gate', failures, `✓ webhook routing OK: ${n} route(s), every code event kind has a row, receivers exist, every money or failure event goes to Chenzo`);
}
