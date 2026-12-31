// PURPOSE: Logs module or file in chronos-console.
'use strict';
// Every log this device writes, in one place — and read. Before this, six of the eight were write-only: `chronos ask`
// read engine.out/err and nothing ever opened crash.log, errors.log, notifications.log, update.log, keystore/agent.log
// or the Drive log, so a failure could sit in a file forever. `chronos logs` reads all of them, labels every line with
// the file it came from, and exits 1 when the tail holds an error (so a script or the session checklist can react).
// Lines are redacted on the way out: a log is data, never a place to leak a key.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { redact } = require('./safety.cjs');

// where: relative to the data folder ('' = the folder itself), or null = ~/.chronos/logs (written by rclone)
const FILES = [
  { id: 'engine', name: 'engine.out.log', where: 'logs', what: 'the engine speaking (scans, trades, notices)' },
  { id: 'engine-errors', name: 'engine.err.log', where: 'logs', what: 'anything the engine wrote to stderr' },
  { id: 'crash', name: 'crash.log', where: '', what: 'uncaught errors and the last words before a crash' },
  { id: 'errors', name: 'errors.log', where: '', what: 'every problem the dashboard saw, and when it cleared' },
  { id: 'notifications', name: 'notifications.log', where: '', what: 'each notification: phone, webhook, email, or why not' },
  { id: 'update', name: 'update.log', where: '', what: 'the installer run by a self-update' },
  { id: 'release-tests', name: 'release-tests.log', where: '', what: 'the full suite output the release gate kept when its tests step failed' },
  { id: 'key-agent', name: 'agent.log', where: 'keystore', what: 'every signature the key agent made (hash only, no key)' },
  { id: 'drive', name: 'rclone.log', where: null, what: 'the Drive pull for the documentation archive' },
];

// a line worth reacting to, per file: an engine error stream is all errors; the others are mixed text
const ERROR = /\b(error|errors|fatal|crash|crashed|fail|fails|failed|failure|refused|denied|timed out|ECONNREFUSED|ENOENT|EACCES)\b/i;
const critical = (id, line) => (id === 'engine-errors' || id === 'crash' || id === 'errors' ? /\S/.test(line) : ERROR.test(line));

function fileOf(dataDir, f, home = os.homedir()) {
  return f.where === null ? path.join(home, '.chronos', 'logs', f.name) : path.join(dataDir, f.where, f.name);
}

/** read the tail of every log → { files: [{ id, rel, what, lines, error? }], problems: [{ id, line }] } */
function tail(dataDir, { lines = 60, home } = {}) {
  const n = Math.min(Math.max(Number(lines) || 60, 1), 500);
  const out = { files: [], problems: [] };
  for (const f of FILES) {
    const p = fileOf(dataDir, f, home);
    const entry = { id: f.id, rel: p.replace(home || os.homedir(), '~'), what: f.what, lines: [] };
    try {
      const text = fs.readFileSync(p, 'utf8');
      entry.lines = text.split('\n').filter((l) => l.trim()).map((l) => redact(l)).slice(-n);
    } catch (e) {
      entry.error = e.code === 'ENOENT' ? 'not written yet' : e.code || 'unreadable';
    }
    for (const l of entry.lines) if (critical(f.id, l)) out.problems.push({ id: f.id, line: l });
    out.files.push(entry);
  }
  return out;
}

/** the one place a log's path is built: writers call this, so no log can exist outside this list */
function logPath(dataDir, id, home = os.homedir()) {
  const f = FILES.find((x) => x.id === id);
  if (!f) throw new Error(`unknown log '${id}': add it to lib/logs.cjs FILES first`);
  return fileOf(dataDir, f, home);
}

const TS = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)/;

/** the error lines written in the last `hours` → the feedback the dashboard, doctor and daemon act on */
function recent(dataDir, { hours = 24, home } = {}) {
  const cutoff = Date.now() - hours * 3600000;
  const r = tail(dataDir, { lines: 500, home });
  const problems = [];
  for (const f of r.files) for (const l of f.lines) {
    const m = l.match(TS);
    if (m && Date.parse(m[1]) < cutoff) continue; // an old crash is history, not a live problem
    if (critical(f.id, l)) problems.push({ id: f.id, line: l });
  }
  return { problems, files: r.files };
}

module.exports = { FILES, tail, fileOf, critical, logPath, recent };
