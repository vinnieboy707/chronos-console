#!/usr/bin/env node
// PURPOSE: Runner module or file in chronos-console.
'use strict';
// Chronos CI: a self-hosted runner for a small always-on Linux box (built for an Oracle Cloud Always Free VM).
// Every few minutes it lists the remote branch heads, and for each new or changed head it is told to watch it checks
// the commit out in a clean worktree and runs what .github/workflows/gate.yml runs at that commit, plus the full
// planted-bug run (console repo) or `forge test` (contracts repo). One job at a time, behind a lock. Results go to a
// GitHub commit status on the tested SHA (read back to confirm), the owner's alert webhook, and JSON files.
// Node built-ins only: no npm dependency.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

let redact = (s) => String(s).replace(/(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, '[redacted]');
try { redact = require(path.join(__dirname, '../../ingest/chronos-console/lib/safety.cjs')).redact; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* fallback above */ }

const HOME = os.homedir();
const expand = (p) => String(p || '').replace(/^~(?=\/|$)/, HOME);

function config(env = process.env) {
  const ciHome = expand(env.CI_HOME || '~/chronos-ci');
  const cfgDir = expand(env.CI_CONFIG_DIR || '~/.config/chronos-ci');
  return {
    home: ciHome,
    logs: path.join(ciHome, 'logs'),
    results: path.join(ciHome, 'results'),
    repos: path.join(ciHome, 'repos'),
    work: path.join(ciHome, 'work'),
    state: path.join(ciHome, 'state.json'),
    lock: path.join(ciHome, 'ci.lock'),
    reposFile: expand(env.CI_REPOS_FILE || path.join(cfgDir, 'repos.conf')),
    tokenFile: expand(env.CI_TOKEN_FILE || path.join(cfgDir, 'github-token')),
    webhook: env.CHRONOS_WEBHOOK_URL && env.CHRONOS_WEBHOOK_URL !== 'off' ? env.CHRONOS_WEBHOOK_URL : null,
    keepLogs: Number(env.CI_KEEP_LOGS || 200),
    logDays: Number(env.CI_LOG_DAYS || 14),
    gateTimeoutMin: env.CI_GATE_TIMEOUT_MIN ? Number(env.CI_GATE_TIMEOUT_MIN) : null,
    mutateTimeoutMin: Number(env.CI_MUTATE_TIMEOUT_MIN || 120),
    forgeTimeoutMin: Number(env.CI_FORGE_TIMEOUT_MIN || 30),
    baseline: env.CI_BASELINE !== '0',
    passEnv: String(env.CI_PASS_ENV || 'ARB_RPC_URL').split(',').map((s) => s.trim()).filter(Boolean),
  };
}

const DEFAULT_REPOS = 'console https://github.com/vinnieboy707/chronos-console.git console main,claude/*,race/*';

/** repos.conf: one repo a line, `name url kind patterns [ssh-key-file]`; kind is console or forge; # comments */
function parseRepos(text) {
  const out = [];
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const [name, url, kind, patterns, key] = line.split(/\s+/);
    if (!name || !url || !['console', 'forge'].includes(kind) || !patterns) {
      throw new Error(`repos.conf: bad line "${line}": write  name url console|forge main,claude/*,race/* [ssh-key-file]`);
    }
    const slug = ownerRepo(url);
    if (!slug) throw new Error(`repos.conf: cannot read owner/repo from ${url}: use https://github.com/OWNER/REPO.git or git@github.com:OWNER/REPO.git`);
    out.push({ name, url, kind, patterns: patterns.split(','), key: key ? expand(key) : null, slug });
  }
  return out;
}

function ownerRepo(url) {
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(String(url));
  return m ? `${m[1]}/${m[2]}` : null;
}

function loadRepos(cfg) {
  const text = fs.existsSync(cfg.reposFile) ? fs.readFileSync(cfg.reposFile, 'utf8') : DEFAULT_REPOS;
  return parseRepos(text);
}

// ---- heads ------------------------------------------------------------------------------------------------------
/** `git ls-remote --heads` output -> { branch: sha } */
function parseLsRemote(text) {
  const heads = {};
  for (const line of String(text).split('\n')) {
    const m = /^([0-9a-f]{40})\s+refs\/heads\/(\S+)$/.exec(line.trim());
    if (m) heads[m[2]] = m[1];
  }
  return heads;
}

function globToRe(p) { return new RegExp('^' + p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$'); }
function matches(branch, patterns) { return patterns.some((p) => globToRe(p).test(branch)); }

/**
 * Which heads need a job. `tested` is { branch: sha } of what was already tested (undefined = this repo was never
 * seen). On first sight with `baseline`, only main is tested and every other head is recorded as seen, so a new
 * install does not queue every old branch. Returns { todo: [{branch, sha, reason}], tested } (tested updated for the
 * baseline and with deleted branches dropped).
 */
function diffHeads(tested, now, patterns, { baseline = true } = {}) {
  const first = (tested === null || tested === undefined);
  const prev = { ...(tested || {}) };
  const todo = [];
  for (const b of Object.keys(prev)) if (!(b in now)) delete prev[b];
  for (const [branch, sha] of Object.entries(now)) {
    if (!matches(branch, patterns)) continue;
    if (prev[branch] === sha) continue;
    if (first && baseline && branch !== 'main') { prev[branch] = sha; continue; }
    todo.push({ branch, sha, reason: branch in prev ? 'changed' : 'new' });
  }
  todo.sort((a, b) => (a.branch === 'main' ? -1 : b.branch === 'main' ? 1 : a.branch.localeCompare(b.branch)));
  return { todo, tested: prev };
}

// ---- lock -------------------------------------------------------------------------------------------------------
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }

/** one job at a time. Returns a release function, or null when a live process holds the lock. A stale lock (its pid is gone) is taken over. */
function acquireLock(file, info = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      const fd = fs.openSync(file, 'wx', 0o600);
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), ...info }));
      fs.closeSync(fd);
      return () => { try { const h = readLock(file); if (h && h.pid === process.pid) fs.unlinkSync(file); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* gone */ } };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const h = readLock(file);
      if (h && Number.isInteger(h.pid) && alive(h.pid)) return null;
      try { fs.unlinkSync(file); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* raced */ }
    }
  }
  return null;
}
function readLock(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } }

// ---- gate.yml ---------------------------------------------------------------------------------------------------
/** the `run:` steps of the gate workflow, in order: [{ name, run, cwd }], plus the job's timeout-minutes */
function parseGate(yml) {
  const steps = [];
  let timeoutMin = null;
  let cur = null;
  const lines = String(yml).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = /^\s+timeout-minutes:\s*(\d+)/.exec(line);
    if (t && (timeoutMin === null || timeoutMin === undefined)) timeoutMin = Number(t[1]);
    const item = /^(\s*)- (\w[\w-]*):\s*(.*)$/.exec(line);
    if (item) { cur = { name: null, run: null, cwd: '.', uses: null, indent: item[1].length + 2 }; steps.push(cur); }
    if (!cur) continue;
    const kv = /^\s*(?:- )?(name|run|working-directory|uses):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const ind = line.search(/\S/) + (line.trim().startsWith('- ') ? 2 : 0);
    if (ind !== cur.indent) continue;
    let v = kv[2].trim();
    if (v === '|' || v === '>') {
      const block = [];
      while (i + 1 < lines.length && (lines[i + 1].trim() === '' || lines[i + 1].search(/\S/) > ind)) block.push(lines[++i].trim());
      v = block.filter(Boolean).join(kv[2].trim() === '|' ? '\n' : ' ');
    } else v = v.replace(/^["']|["']$/g, '');
    if (kv[1] === 'working-directory') cur.cwd = v; else cur[kv[1]] = v;
  }
  return { steps: steps.filter((s) => s.run).map(({ name, run, cwd }) => ({ name: name || run, run, cwd })), timeoutMin };
}

// ---- commit status ----------------------------------------------------------------------------------------------
const STATES = ['pending', 'success', 'failure', 'error'];
/** the body for POST /repos/{owner}/{repo}/statuses/{sha}; GitHub caps description at 140 characters */
function statusPayload(state, context, description) {
  if (!STATES.includes(state)) throw new Error(`status state must be one of ${STATES.join(', ')}; got ${state}`);
  if (!/^chronos-ci\/[\w.-]+$/.test(context)) throw new Error(`status context must look like chronos-ci/<job>; got ${context}`);
  const d = redact(String(description || '')).replace(/\s+/g, ' ').trim();
  return { state, context, description: d.length > 140 ? d.slice(0, 139) + '…' : d };
}

/** the token file must exist and be private (mode 600); returns the token or { why } */
function readToken(file) {
  let st;
  try { st = fs.statSync(file); } catch (_) { return { why: `no token file at ${file}: create it with the one-line command in ci/oracle/README.md (step 5)` }; }
  if (st.mode & 0o077) return { why: `token file ${file} is readable by others: run  chmod 600 ${file}` };
  const tok = fs.readFileSync(file, 'utf8').trim();
  if (!tok) return { why: `token file ${file} is empty: write the fine-grained token (commit statuses: write) into it` };
  return { token: tok };
}

async function gh(method, url, token, body, fetchImpl = fetch) {
  const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'chronos-ci' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body) headers['content-type'] = 'application/json';
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 15000);
  try {
    const r = await fetchImpl(url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ac.signal });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch (_) { /* not json */ }
    return { ok: r.ok, status: r.status, json };
  } finally { clearTimeout(timer); }
}

/** posts the status, then reads the commit's statuses back and checks the newest one for this context matches */
async function postStatus({ slug, sha, payload, token, api = 'https://api.github.com', fetchImpl = fetch }) {
  const w = await gh('POST', `${api}/repos/${slug}/statuses/${sha}`, token, payload, fetchImpl);
  if (!w.ok) {
    const fix = w.status === 401 ? 'the token is wrong or expired: make a new one' : w.status === 403 || w.status === 404
      ? `the token cannot write statuses on ${slug}: give it "Commit statuses: Read and write" on this repository` : 'try again later';
    return { posted: false, verified: false, why: `GitHub answered ${w.status} to the status post: ${fix}` };
  }
  const back = await readBack({ slug, sha, context: payload.context, token, api, fetchImpl });
  const verified = !!back && back.state === payload.state && back.description === payload.description;
  return { posted: true, verified, why: verified ? null : `posted, but the read-back shows ${back ? back.state : 'nothing'} for ${payload.context}` };
}

async function readBack({ slug, sha, context, token, api = 'https://api.github.com', fetchImpl = fetch }) {
  const r = await gh('GET', `${api}/repos/${slug}/commits/${sha}/statuses?per_page=100`, token, null, fetchImpl);
  if (!r.ok || !Array.isArray(r.json)) return null;
  return r.json.find((s) => s.context === context) || null; // newest first
}

// ---- webhook ----------------------------------------------------------------------------------------------------
/** the same body shape lib/notify.cjs sends, so Discord/Slack-style hooks that work for Chronos work here */
function webhookBody(title, message, level) {
  const t = redact(title), c = redact(message);
  return { content: `${t}: ${c}`, text: `${t}: ${c}`, title: t, message: c, level, id: 'chronos-ci', channel: 'ci', at: new Date().toISOString() };
}
async function sendWebhook(url, body, fetchImpl = fetch) {
  if (!url) return { sent: false, why: 'CHRONOS_WEBHOOK_URL is not set' };
  if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)) return { sent: false, why: 'CHRONOS_WEBHOOK_URL must start with https://' };
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 8000);
  try { const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ac.signal }); return { sent: r.ok, why: r.ok ? null : `webhook answered ${r.status}` }; }
  catch (e) { return { sent: false, why: `webhook failed: ${redact(e.message)}` }; } finally { clearTimeout(timer); }
}

// ---- logs and results -------------------------------------------------------------------------------------------
/** keeps the newest `keep` files and none older than `days` days */
function rotate(dir, keep, days, now = Date.now()) {
  let files; try { files = fs.readdirSync(dir); } catch (_) { return 0; }
  const list = files.map((f) => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.m - a.m);
  let n = 0;
  list.forEach((x, i) => { if (i >= keep || now - x.m > days * 864e5) { fs.unlinkSync(path.join(dir, x.f)); n++; } });
  return n;
}

function readJson(file, dflt) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return dflt; } }
function writeJson(file, v) { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(v, null, 2)); fs.renameSync(tmp, file); }

// ---- running ----------------------------------------------------------------------------------------------------
// network settings a build needs behind a proxy (none on a plain Oracle VM)
const NET_ENV = ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'];
/** a clean environment for the jobs: no webhook, no token, only what a build needs */
function jobEnv(cfg, env = process.env) {
  const out = { PATH: `${HOME}/.foundry/bin:${env.PATH || '/usr/local/bin:/usr/bin:/bin'}`, HOME, LANG: env.LANG || 'C.UTF-8', CI: 'true', CHRONOS_CI: 'oracle' };
  for (const k of [...NET_ENV, ...cfg.passEnv]) if (env[k]) out[k] = env[k];
  return out;
}

function runCmd(cmd, { cwd, env, timeoutMs, log }) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    fs.appendFileSync(log, `\n$ ${cmd}   (in ${cwd})\n`);
    const fd = fs.openSync(log, 'a');
    const p = spawn('bash', ['-eo', 'pipefail', '-c', cmd], { cwd, env, stdio: ['ignore', fd, fd], detached: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-p.pid, 'SIGTERM'); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* gone */ }
      setTimeout(() => { try { process.kill(-p.pid, 'SIGKILL'); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* gone */ } }, 10000).unref();
    }, timeoutMs);
    p.on('close', (code) => { clearTimeout(timer); fs.closeSync(fd); resolve({ code: timedOut ? 124 : code, timedOut, ms: Date.now() - t0 }); });
  });
}

function git(args, opts = {}) { return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }); }
function gitEnv(repo) {
  const e = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  if (repo.key) e.GIT_SSH_COMMAND = `ssh -i ${repo.key} -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new`;
  return e;
}
function lsRemote(repo) { return parseLsRemote(git(['ls-remote', '--heads', repo.url], { env: gitEnv(repo) })); }

function checkout(cfg, repo, sha) {
  const mirror = path.join(cfg.repos, `${repo.name}.git`);
  const env = gitEnv(repo);
  if (!fs.existsSync(mirror)) git(['clone', '--bare', '--quiet', repo.url, mirror], { env });
  git(['-C', mirror, 'fetch', '--quiet', '--prune', 'origin', '+refs/heads/*:refs/remotes/origin/*'], { env });
  const dir = path.join(cfg.work, `${repo.name}-${sha.slice(0, 12)}`);
  try { git(['-C', mirror, 'worktree', 'remove', '--force', dir]); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* none */ }
  fs.rmSync(dir, { recursive: true, force: true });
  git(['-C', mirror, 'worktree', 'prune']);
  git(['-C', mirror, 'worktree', 'add', '--quiet', '--detach', dir, sha]);
  if (fs.existsSync(path.join(dir, '.gitmodules'))) git(['-C', dir, 'submodule', 'update', '--init', '--recursive', '--quiet'], { env });
  return { dir, cleanup: () => { try { git(['-C', mirror, 'worktree', 'remove', '--force', dir]); } catch (_) { fs.rmSync(dir, { recursive: true, force: true }); } } };
}

/** the jobs for one commit: [{ context, steps: [{name, run, cwd}], timeoutMin }] */
function planJobs(cfg, repo, dir) {
  if (repo.kind === 'forge') return [{ context: 'chronos-ci/forge', steps: [{ name: 'forge test', run: 'forge test', cwd: '.' }], timeoutMin: cfg.forgeTimeoutMin }];
  const ymlPath = path.join(dir, '.github/workflows/gate.yml');
  if (!fs.existsSync(ymlPath)) throw new Error(`this commit has no .github/workflows/gate.yml: nothing defines the gate, so the job fails closed`);
  const g = parseGate(fs.readFileSync(ymlPath, 'utf8'));
  if (!g.steps.length) throw new Error('gate.yml has no run: steps that this runner could read: check its format');
  return [
    { context: 'chronos-ci/gate', steps: g.steps, timeoutMin: cfg.gateTimeoutMin || g.timeoutMin || 25 },
    { context: 'chronos-ci/mutate', steps: [{ name: 'planted bugs (full run)', run: 'node test/mutate.cjs "$PWD"', cwd: 'ingest/chronos-console' }], timeoutMin: cfg.mutateTimeoutMin },
  ];
}

function tail(file, n = 8) { try { return fs.readFileSync(file, 'utf8').trimEnd().split('\n').slice(-n).map(redact); } catch (_) { return []; } }

async function report(cfg, repo, head, job, outcome, opts) {
  const out = { status: null, webhook: null };
  if (!opts.post) return out;
  const tok = readToken(cfg.tokenFile);
  if (tok.token) out.status = await postStatus({ slug: repo.slug, sha: head.sha, payload: statusPayload(outcome.state, job.context, outcome.description), token: tok.token, fetchImpl: opts.fetchImpl });
  else out.status = { posted: false, verified: false, why: tok.why };
  return out;
}

async function testHead(cfg, repo, head, opts = {}) {
  const say = opts.say || console.log;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.mkdirSync(cfg.logs, { recursive: true });
  const log = path.join(cfg.logs, `${stamp}-${repo.name}-${head.branch.replace(/[^\w.-]+/g, '_')}-${head.sha.slice(0, 7)}.log`);
  fs.writeFileSync(log, `chronos-ci ${repo.slug} ${head.branch} ${head.sha} (${head.reason})\n`);
  const result = { repo: repo.name, slug: repo.slug, branch: head.branch, sha: head.sha, reason: head.reason, started: new Date().toISOString(), log, jobs: [] };
  let co = null;
  try {
    co = checkout(cfg, repo, head.sha);
    let jobs = planJobs(cfg, repo, co.dir);
    if (opts.only && opts.only.length) jobs = jobs.map((j) => ({ ...j, steps: j.steps.filter((s) => opts.only.some((o) => s.name.includes(o))) })).filter((j) => j.steps.length);
    for (const job of jobs) {
      if (opts.dry) {
        say(`  [dry-run] ${job.context} (timeout ${job.timeoutMin} min):`);
        for (const s of job.steps) say(`      ${s.cwd.padEnd(24)} ${s.run}`);
        say(`      would post ${JSON.stringify(statusPayload('pending', job.context, `running on ${os.hostname()}`))}`);
        result.jobs.push({ context: job.context, state: 'dry-run', steps: job.steps.length });
        continue;
      }
      await report(cfg, repo, head, job, { state: 'pending', description: `running on ${os.hostname()}` }, opts);
      const deadline = Date.now() + job.timeoutMin * 60000;
      let state = 'success', failed = null;
      for (const s of job.steps) {
        const left = deadline - Date.now();
        const r = left > 0 ? await runCmd(s.run, { cwd: path.join(co.dir, s.cwd), env: jobEnv(cfg), timeoutMs: left, log }) : { code: 124, timedOut: true, ms: 0 };
        say(`  ${job.context}: ${r.code === 0 ? 'ok  ' : 'FAIL'} ${s.name} (${Math.round(r.ms / 1000)}s)`);
        if (r.code !== 0) { state = 'failure'; failed = r.timedOut ? `${s.name}: timed out after ${job.timeoutMin} min` : `${s.name}: exit ${r.code}`; break; }
      }
      const description = state === 'success' ? `passed (${job.steps.length} steps)` : `failed at ${failed}; log ${path.basename(log)}`;
      const rep = await report(cfg, repo, head, job, { state, description }, opts);
      result.jobs.push({ context: job.context, state, description, status: rep.status });
    }
  } catch (e) {
    const why = redact(e.message);
    fs.appendFileSync(log, `\nchronos-ci error: ${why}\n`);
    result.jobs.push({ context: 'chronos-ci/setup', state: 'error', description: why });
    if (!opts.dry) await report(cfg, repo, head, { context: 'chronos-ci/gate' }, { state: 'error', description: `runner error: ${why}` }, opts);
  } finally { if (co) co.cleanup(); }
  result.finished = new Date().toISOString();
  result.ok = result.jobs.every((j) => j.state === 'success' || j.state === 'dry-run');
  result.tail = tail(log);
  if (!opts.dry) {
    const line = result.jobs.map((j) => `${j.context.replace('chronos-ci/', '')} ${j.state}`).join(', ');
    result.webhook = opts.post ? await sendWebhook(cfg.webhook, webhookBody(`Chronos CI ${result.ok ? 'passed' : 'FAILED'}`, `${repo.name} ${head.branch} ${head.sha.slice(0, 7)}: ${line}`, result.ok ? 'info' : 'warn'), opts.fetchImpl) : { sent: false, why: 'no-post' };
    saveResult(cfg, result);
  }
  return result;
}

function saveResult(cfg, result) {
  fs.mkdirSync(cfg.results, { recursive: true });
  const latest = readJson(path.join(cfg.results, 'latest.json'), {});
  latest[`${result.repo}:${result.branch}`] = result;
  writeJson(path.join(cfg.results, 'latest.json'), latest);
  const hist = path.join(cfg.results, 'history.jsonl');
  fs.appendFileSync(hist, JSON.stringify(result) + '\n');
  const lines = fs.readFileSync(hist, 'utf8').trimEnd().split('\n');
  if (lines.length > 1000) fs.writeFileSync(hist, lines.slice(-1000).join('\n') + '\n');
}

// ---- commands ---------------------------------------------------------------------------------------------------
async function once(cfg, opts = {}) {
  const say = opts.say || console.log;
  const release = opts.dry ? () => {} : acquireLock(cfg.lock, { cmd: 'once' });
  if (!release) { const h = readLock(cfg.lock); say(`a job is already running (pid ${h && h.pid}, since ${h && h.at}); this tick is skipped. See it with: ci status`); return { skipped: true }; }
  try {
    const state = readJson(cfg.state, { repos: {} });
    const done = [];
    for (const repo of loadRepos(cfg)) {
      let now;
      try { now = lsRemote(repo); } catch (e) { say(`${repo.name}: cannot list branches (${redact(e.message).split('\n')[0]}). Fix: check the clone access in ci/oracle/README.md step 3.`); continue; }
      const prev = state.repos[repo.name] && state.repos[repo.name].tested;
      const d = diffHeads(prev, now, repo.patterns, { baseline: cfg.baseline });
      say(`${repo.name} (${repo.slug}): ${Object.keys(now).length} heads, ${d.todo.length} to test${(prev === null || prev === undefined) && cfg.baseline ? ' (first run: only main, the others are recorded as seen)' : ''}`);
      if (!opts.dry) { state.repos[repo.name] = { tested: d.tested }; writeJson(cfg.state, state); }
      for (const head of d.todo) {
        say(`→ ${repo.name} ${head.branch} ${head.sha.slice(0, 7)} (${head.reason})`);
        const r = await testHead(cfg, repo, head, opts);
        done.push(r);
        if (!opts.dry) { d.tested[head.branch] = head.sha; state.repos[repo.name] = { tested: d.tested }; writeJson(cfg.state, state); }
      }
    }
    rotate(cfg.logs, cfg.keepLogs, cfg.logDays);
    return { done };
  } finally { release(); }
}

async function runBranch(cfg, branch, opts = {}) {
  const say = opts.say || console.log;
  const repos = loadRepos(cfg).filter((r) => !opts.repo || r.name === opts.repo);
  if (!repos.length) throw new Error(`no repo named ${opts.repo} in ${cfg.reposFile}`);
  const repo = repos[0];
  const now = lsRemote(repo);
  if (!now[branch]) throw new Error(`${repo.name} has no branch ${branch}: list them with  git ls-remote --heads ${repo.url}`);
  const release = opts.dry ? () => {} : acquireLock(cfg.lock, { cmd: `run ${branch}` });
  if (!release) { const h = readLock(cfg.lock); say(`a job is already running (pid ${h && h.pid}); wait for it (ci status) and run this again`); return { skipped: true, code: 75 }; }
  try { return await testHead(cfg, repo, { branch, sha: now[branch], reason: 'manual' }, opts); } finally { release(); }
}

function status(cfg, say = console.log) {
  const h = readLock(cfg.lock);
  say(h && alive(h.pid) ? `running: ${h.cmd} (pid ${h.pid}, since ${h.at})` : 'idle');
  const latest = readJson(path.join(cfg.results, 'latest.json'), {});
  const rows = Object.values(latest).sort((a, b) => String(b.finished).localeCompare(String(a.finished)));
  if (!rows.length) say('no results yet');
  for (const r of rows.slice(0, 20)) {
    say(`${r.ok ? 'PASS' : 'FAIL'}  ${r.repo} ${r.branch} ${r.sha.slice(0, 7)}  ${r.finished}  ${r.jobs.map((j) => `${j.context.replace('chronos-ci/', '')}=${j.state}${j.status ? (j.status.verified ? '(status ✓)' : `(status: ${j.status.why})`) : ''}`).join(' ')}`);
  }
  say(`logs: ${cfg.logs}   results: ${path.join(cfg.results, 'latest.json')}`);
}

async function selftest(cfg, say = console.log) {
  const repo = loadRepos(cfg)[0];
  const tok = readToken(cfg.tokenFile);
  if (!tok.token) { say(`selftest: ${tok.why}`); return 78; }
  const sha = lsRemote(repo).main;
  const payload = statusPayload('success', 'chronos-ci/selftest', `token check from ${os.hostname()} at ${new Date().toISOString()}`);
  const r = await postStatus({ slug: repo.slug, sha, payload, token: tok.token });
  say(r.verified ? `selftest: posted chronos-ci/selftest on ${repo.slug}@${sha.slice(0, 7)} and read it back ✓` : `selftest: ${r.why}`);
  const w = await sendWebhook(cfg.webhook, webhookBody('Chronos CI selftest', `runner on ${os.hostname()} can reach this webhook`, 'info'));
  say(w.sent ? 'selftest: webhook sent ✓' : `selftest: webhook not sent (${w.why})`);
  return r.verified ? 0 : 1;
}

async function main(argv) {
  const cfg = config();
  const flags = new Set(argv.filter((a) => a.startsWith('--') && !a.includes('=')));
  const only = argv.filter((a) => a.startsWith('--step=')).map((a) => a.slice(7));
  const repoArg = (argv.find((a) => a.startsWith('--repo=')) || '').slice(7) || null;
  const pos = argv.filter((a) => !a.startsWith('--'));
  const opts = { dry: flags.has('--dry-run'), post: !flags.has('--dry-run') && !flags.has('--no-post'), only, repo: repoArg };
  const cmd = pos[0] || 'help';
  if (cmd === 'once') { await once(cfg, opts); return 0; }
  if (cmd === 'run') { if (!pos[1]) throw new Error('usage: ci run <branch> [--repo=console|contracts] [--no-post] [--dry-run] [--step=<name part>]'); const r = await runBranch(cfg, pos[1], opts); return r.code || (r.ok === false ? 1 : 0); }
  if (cmd === 'status') { status(cfg); return 0; }
  if (cmd === 'selftest') return selftest(cfg);
  console.log('chronos-ci: once | run <branch> | status | selftest   (flags: --dry-run, --no-post, --repo=<name>, --step=<name part>)');
  return cmd === 'help' ? 0 : 64;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((c) => process.exit(c || 0), (e) => { console.error(`chronos-ci: ${redact(e.message)}`); process.exit(1); });
}

module.exports = { config, parseRepos, ownerRepo, parseLsRemote, matches, diffHeads, acquireLock, readLock, parseGate, statusPayload, readToken, postStatus, readBack, webhookBody, sendWebhook, rotate, jobEnv, planJobs, saveResult, runCmd };
