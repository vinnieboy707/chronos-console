#!/usr/bin/env node
// PURPOSE: One run of every read-only check this repository asks for, in the order the triggers demand, with a live.
// One run of every read-only check this repository asks for, in the order the triggers demand, with a live
// progress bar, per-stage telemetry and a failure block that is impossible to miss.
//
//   node tooling/run-all.mjs              # the full battery, sequential
//   node tooling/run-all.mjs --no-color   # plain, for a log
//
// Everything each stage writes goes to one log file; the bar shows the last line it produced, the stage's
// elapsed time against its estimate, and the global percentage. Nothing is hidden: every command, exit code,
// duration and output-line count is printed again in the closing table, and a non-zero exit anywhere makes
// this process exit non-zero. Values of environment settings are never printed, only how many names are set.

import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONSOLE = join(ROOT, 'ingest/chronos-console');
const CHRONOS = join(CONSOLE, 'bin/chronos.cjs');
const TRIGGERS = join(ROOT, 'tooling/triggers.mjs');
const NO_COLOR = process.argv.includes('--no-color') || process.env.NO_COLOR === '1';
const TTY = process.stdout.isTTY && !NO_COLOR;

const COLOR = { reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m' };
const paint = (c, s) => (TTY ? `${COLOR[c]}${s}${COLOR.reset}` : s);

// weight is the estimate in seconds; it only shapes how the bar moves between stage boundaries.
const STAGES = [
  { name: 'prompt', cwd: ROOT, cmd: 'node', args: [TRIGGERS, 'run', 'prompt'], weight: 3 },
  { name: 'verify', cwd: CONSOLE, cmd: 'node', args: [CHRONOS, 'verify'], weight: 3 },
  { name: 'doctor', cwd: CONSOLE, cmd: 'node', args: [CHRONOS, 'doctor'], weight: 6 },
  { name: 'connections', cwd: CONSOLE, cmd: 'node', args: [CHRONOS, 'connections'], weight: 25 },
  { name: 'verify-real', cwd: CONSOLE, cmd: 'node', args: [CHRONOS, 'verify-real'], weight: 75 },
  { name: 'last-edit', cwd: ROOT, cmd: 'node', args: [TRIGGERS, 'run', 'last-edit'], weight: 3 },
  { name: 'seal', cwd: ROOT, cmd: 'node', args: [TRIGGERS, 'run', 'seal'], weight: 115 },
  { name: 'gate', cwd: CONSOLE, cmd: 'node', args: [CHRONOS, 'release-check', '--fresh'], weight: 115 },
];

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const logDir = join(ROOT, 'reports');
const logPath = join(logDir, `run-all-${stamp}.log`);
mkdirSync(logDir, { recursive: true });
writeFileSync(logPath, '');

const startedAt = Date.now();
const results = [];
let current = null;
let barTimer = null;
let killed = false;

function envNames() {
  const interesting = /^(CHRONOS|ALCHEMY|ETHERSCAN|ARB|ARBITRUM|SUPABASE|GITHUB|OPENROUTER|ANTHROPIC|GEMINI|ONEINCH|TAX_|PAYOUT)/;
  const set = Object.keys(process.env).filter((k) => interesting.test(k) && process.env[k] && process.env[k].length > 0);
  return set.sort();
}

function git(...args) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

function fmt(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function bar(fraction, width) {
  const filled = Math.max(0, Math.min(width, Math.round(fraction * width)));
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

function draw() {
  if (!current) return;
  const totalWeight = STAGES.reduce((n, s) => n + s.weight, 0);
  const doneWeight = results.reduce((n, r) => n + r.weight, 0);
  const elapsed = (Date.now() - current.startedAt) / 1000;
  const partial = Math.min(0.97, elapsed / current.stage.weight);
  const fraction = Math.min(1, (doneWeight + current.stage.weight * partial) / totalWeight);
  const elapsedAll = (Date.now() - startedAt) / 1000;
  const eta = fraction > 0.02 ? (elapsedAll / fraction) * (1 - fraction) : 0;
  const cols = process.stdout.columns || 100;
  const width = Math.max(10, Math.min(34, cols - 62));
  const last = current.lastLine.length > 46 ? `${current.lastLine.slice(0, 45)}…` : current.lastLine;
  const line =
    `[${bar(fraction, width)}] ${String(Math.round(fraction * 100)).padStart(3)}% ` +
    `${String(results.length + 1).padStart(2)}/${STAGES.length} ${current.stage.name.padEnd(12)} ` +
    `elapsed ${fmt(elapsed)} (est ${fmt(current.stage.weight)}) ETA ${fmt(eta)} ` +
    `${paint('dim', last)}`;
  process.stdout.write(`\r\x1b[2K${line.slice(0, Math.max(20, cols - 1))}`);
}

function clearLine() {
  if (TTY) process.stdout.write('\r\x1b[2K');
  else process.stdout.write('\n');
}

function runStage(stage) {
  return new Promise((resolve) => {
    const startedAtStage = Date.now();
    current = { stage, startedAt: startedAtStage, lastLine: 'starting…' };
    const header = `\n$ ${stage.cmd} ${stage.args.map((a) => (a.startsWith('/') ? relative(ROOT, a) : a)).join(' ')}\n(cwd ${relative(ROOT, stage.cwd) || '.'})\n`;
    appendFileSync(logPath, header);
    if (!TTY) process.stdout.write(header);
    if (TTY) barTimer = setInterval(draw, 120);

    const child = spawn(stage.cmd, stage.args, { cwd: stage.cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let lines = 0;
    let tail = [];
    const onData = (chunk) => {
      const text = chunk.toString();
      appendFileSync(logPath, text);
      lines += text.split('\n').length - 1;
      for (const ln of text.split('\n')) {
        if (ln.trim() !== '') {
          current.lastLine = ln.trim();
          tail.push(ln);
          if (tail.length > 40) tail.shift();
        }
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => {
      appendFileSync(logPath, `spawn error: ${err.message}\n`);
      current.spawnError = err.message;
    });
    child.on('close', (code, signal) => {
      if (barTimer) clearInterval(barTimer);
      barTimer = null;
      clearLine();
      const seconds = (Date.now() - startedAtStage) / 1000;
      const failed = code !== 0;
      const mark = failed ? paint('red', '✗ FAIL') : paint('green', '✓ ok  ');
      const line = `${mark} ${stage.name.padEnd(12)} ${fmt(seconds).padStart(6)} · ${String(lines).padStart(5)} lines · exit ${code}${signal ? ` signal ${signal}` : ''}`;
      process.stdout.write(`${line}\n`);
      if (failed) {
        process.stdout.write(paint('red', `${'!'.repeat(78)}\n!! FAILED: ${stage.name} — ${stage.cmd} ${stage.args.join(' ')}\n`));
        for (const ln of tail.slice(-15)) process.stdout.write(paint('red', `!! ${ln}\n`));
        process.stdout.write(paint('red', `${'!'.repeat(78)}\n`));
      }
      results.push({ stage: stage.name, weight: stage.weight, code, signal, seconds, lines, tail: tail.slice(-25) });
      current = null;
      resolve();
    });
    process.once('SIGINT', () => {
      killed = true;
      child.kill('SIGINT');
    });
  });
}

function summary() {
  const width = 96;
  const rule = '─'.repeat(width);
  const failed = results.filter((r) => r.code !== 0);
  const total = (Date.now() - startedAt) / 1000;
  process.stdout.write(`\n${rule}\nFULL DISCLOSURE — every stage, its command, exit and time\n${rule}\n`);
  for (const r of results) {
    const status = r.code === 0 ? 'ok  ' : 'FAIL';
    process.stdout.write(`${status} ${r.stage.padEnd(12)} exit ${String(r.code).padStart(3)} ${fmt(r.seconds).padStart(6)} ${String(r.lines).padStart(5)} lines\n`);
  }
  process.stdout.write(`${rule}\ntotal ${fmt(total)} · ${results.length}/${STAGES.length} stages ran · log ${relative(ROOT, logPath)}\n`);
  process.stdout.write(`work tree: ${git('status', '--porcelain').out.split('\n').filter(Boolean).length} changed paths (tracked+untracked) after the run\n`);
  if (git('status', '--porcelain').out.trim() === '') process.stdout.write('work tree: clean\n');
  if (failed.length === 0) {
    process.stdout.write(paint('green', '\nALL STAGES PASSED. Nothing needs your attention from this run.\n'));
    return 0;
  }
  process.stdout.write(paint('red', `\n${'█'.repeat(width)}\n██ ${failed.length} STAGE(S) FAILED — THESE NEED YOUR ATTENTION\n`));
  for (const r of failed) {
    process.stdout.write(paint('red', `██ ${r.stage}: exit ${r.code}\n`));
    for (const ln of r.tail.slice(-8)) process.stdout.write(paint('red', `██   ${ln}\n`));
  }
  process.stdout.write(paint('red', `${'█'.repeat(width)}\n`));
  return 1;
}

async function main() {
  const head = git('rev-parse', '--short', 'HEAD').out || 'unknown';
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD').out || 'unknown';
  const dirty = git('status', '--porcelain').out.split('\n').filter(Boolean).length;
  const names = envNames();
  process.stdout.write(`${paint('bold', 'CHRONOS — full read-only battery, one run')}\n`);
  process.stdout.write(`started ${new Date().toISOString()} · ${STAGES.length} stages · node ${process.version} · cwd ${relative(process.cwd(), ROOT) || '.'}\n`);
  process.stdout.write(`git ${branch} @ ${head} · ${dirty} changed path(s) before the run\n`);
  process.stdout.write(`settings present (names only, values never shown): ${names.length ? names.join(', ') : 'none'}\n`);
  process.stdout.write(`log: ${relative(ROOT, logPath)}\n`);
  process.stdout.write(`${'─'.repeat(96)}\n`);
  for (const stage of STAGES) {
    if (killed) break;
    await runStage(stage);
  }
  if (killed) {
    clearLine();
    process.stdout.write(paint('red', '\nINTERRUPTED — a stage was killed before it finished; the results above are partial.\n'));
    process.exit(130);
  }
  process.exit(summary());
}

main();
