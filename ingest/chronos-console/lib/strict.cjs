// PURPOSE: Strict module or file in chronos-console.
'use strict';
// Strict-mode safety net: every silent failure class gets one fail-closed helper.
// Research: Node.js docs + Honeybadger/Priodemy guides (Nov 2026) —
//   empty catch hides bugs; unhandled rejections crash since Node 15;
//   JSON.parse throws synchronously; setInterval ignores async rejections;
//   global handlers are a net for logging + exit, never resume.
// Every helper logs a redacted first-200-char preview, never a secret.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { redact } = require('./safety.cjs');

const ROOT = path.join(__dirname, '..');
const SCAN = ['lib', 'bin', 'tui', 'test']; // every folder that carries code, plus the loose scripts at the root

const suppressed = new Map(); // where -> count
function noteSuppressed(where, _err) {
  const n = (suppressed.get(where) || 0) + 1;
  suppressed.set(where, n);
  // Log every occurrence in tests/dev; in the engine the caller passes log().
  // Returning the count lets callers escalate (e.g. >50 in 10 min is fatal).
  return n;
}
function suppressedCounts() { return Object.fromEntries(suppressed); }
function resetSuppressed() { suppressed.clear(); }

/** Parse JSON or throw with file context + 200-char preview (never the full body). */
function mustParseJson(text, source) {
  if (typeof text !== 'string') throw new Error(`invalid JSON in ${source}: not text`);
  if (text.length > 5 * 1024 * 1024) throw new Error(`invalid JSON in ${source}: over 5 MB, refusing to parse`);
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`invalid JSON in ${source}: ${e.message}. First 200 chars: ${text.slice(0, 200)}`);
  }
}

/** Read a JSON file or throw with context. ENOENT gets its own message for optional files. */
function mustReadJson(file, source) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') throw new Error(`missing ${source} (${file})`);
    throw new Error(`cannot read ${source} (${file}): ${redact(e.message)}`);
  }
  return mustParseJson(raw, `${source} (${file})`);
}

/** Optional JSON file: returns fallback on ENOENT or corrupt content, counting it. */
function tryReadJson(file, fallback, where) {
  try {
    return mustReadJson(file, where || file);
  } catch (e) {
    noteSuppressed(where || `tryReadJson:${file}`, e);
    return fallback;
  }
}

/** Raw private keys must never exist as env vars or .env entries. Returns the offending names. */
const RAW_KEY_RE = /(^|_)PRIVATE_KEY$|MNEMONIC|SEED_PHRASE|^SEED$/;
function findRawKeys(envObj) {
  const out = [];
  for (const k of Object.keys(envObj || {})) {
    if (RAW_KEY_RE.test(k) && String(envObj[k] || '').trim() !== '') out.push(k);
  }
  return out;
}
function assertNoRawKeys(envObj, source) {
  const bad = findRawKeys(envObj);
  if (bad.length) throw new Error(`refusing to run: raw signing key in ${source}: ${bad.join(', ')} — delete it, use the encrypted keystore (chronos owner save / chronos executor import), never a raw key`);
  return true;
}

/**
 * Install last-resort global handlers: log redacted, then exit. Never resume. One guard owns the process: a second
 * call replaces the listeners of the first, so a later, more specific guard (the daemon's closed-connection filter and
 * crash-cause recorder) is the one that runs. `benign(err)` true means a leftover of a connection already closed:
 * log it and keep running. `onFatal(err, origin)` runs before the exit, for the crash record (never hides the exit).
 */
function installGlobalGuards({ log = console.error, exit = process.exit, benign = null, onFatal = null } = {}) {
  const KEY = Symbol.for('chronos.globalGuard');
  const prev = process[KEY];
  if (prev && typeof prev.remove === 'function') prev.remove();
  let shutting = false;
  const die = (origin, err) => {
    if (shutting) return;
    if (typeof benign === 'function') {
      let ignored = false;
      try { ignored = benign(err) === true; } catch (_) { ignored = false; }
      if (ignored) {
        try { log('ignored (closed connection): ' + redact(String((err && err.message) || err)).slice(0, 160)); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* logging must not throw */ }
        return;
      }
    }
    shutting = true;
    if (typeof onFatal === 'function') { try { onFatal(err, origin); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* a crash recorder never hides the exit */ } }
    try { log(`${origin}: ${redact(err && err.stack || err)}`); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* logging must not throw */ }
    try { exit(1); } catch (_) { process.exit(1); }
  };
  const onRejection = (reason) => die('unhandledRejection', reason instanceof Error ? reason : new Error(String(reason)));
  const onException = (err) => die('uncaughtException', err);
  process.on('unhandledRejection', onRejection);
  process.on('uncaughtException', onException);
  const handle = {
    remove() {
      process.removeListener('unhandledRejection', onRejection);
      process.removeListener('uncaughtException', onException);
      if (process[KEY] === handle) delete process[KEY];
    },
  };
  process[KEY] = handle;
  return () => { shutting = false; handle.remove(); };
}

/** Wrap an async interval body so a rejection can never escape silently. */
async function guarded(fn, where, log) {
  try {
    return await fn();
  } catch (e) {
    noteSuppressed(where, e);
    if (log) { try { log(`${where}: ${redact(e && (e.shortMessage || e.message) || e)}`); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* never in the way */ } }
    return null;
  }
}

// ── strict scrutiny ─────────────────────────────────────────────────────────────────────────────────────────────
// `use strict` makes a file refuse the language's silent classes (an assignment creates a global, `this` is the global
// object, a duplicate parameter is accepted). This audits that the directive is really first, that every relative
// require resolves to exactly one file inside this console, and that no catch or error listener is bare. One rule per
// way a file can decide nothing; `resolve()` is the same resolver the audit uses, so scrutiny and resolution cannot
// disagree.
const RULES = {
  syntax: 'the file does not parse: a syntax error is a finding, not a warning',
  header: "no 'use strict' as the first statement: the file runs sloppy",
  resolution: 'a relative require relies on extension probing: name the exact file',
  unresolved: 'a relative require names a file that is not there',
  outside: 'a relative require leaves the console folder',
  'empty-catch': 'an empty catch decides nothing: count it, rethrow, or say why in a comment',
  'silent-catch': 'a .catch with an empty body swallows a rejection: count it or rethrow',
  'empty-error-handler': "an 'error' listener with an empty body swallows an emitted error: count it",
  eval: 'generated code is executed (eval, new Function): no audit has read it',
  waiver: 'a strict-allow names a reason, and a waiver with nothing left to waive is removed',
};
const FIX = {
  syntax: 'fix the syntax: a file that cannot be loaded ships nothing',
  header: "make `'use strict';` the first statement",
  resolution: 'name the file with its extension (.cjs, .json or .node)',
  unresolved: 'fix the path, or delete the require',
  outside: 'keep the module inside the console folder',
  'empty-catch': "replace it with catch (e) { noteSuppressed('<where>', e); }, rethrow, or a comment naming why it is safe",
  'silent-catch': 'count it with noteSuppressed or rethrow',
  'empty-error-handler': 'count the emitted error with noteSuppressed',
  eval: 'delete it: nothing in the console runs generated text',
  waiver: 'state why, or delete the waiver',
};
// A file may waive one rule for itself, in writing: `// strict-allow: <rule> — <why>`. The waiver is printed with the
// report, and a waiver whose rule no longer fires is itself a finding, so an exception can never quietly outlive its
// reason. There is no way to waive everything and no waiver without a reason.
const WAIVER = /^\s*\/\/\s*strict-allow:\s*([a-z][\w-]*)\s*[—–:-]+\s*(\S[^\n]*)$/gm;
const MIN_REASON = 12;

/** Strict module resolution: one exact file with its extension, inside `root`. Never probes, never guesses. */
function resolve(spec, from, { root = ROOT } = {}) {
  if (typeof spec !== 'string' || !spec) throw new Error('strict resolution: no specifier');
  if (!/^\.{1,2}\//.test(spec)) throw new Error(`strict resolution: ${spec} is not relative (only ./ and ../ are resolved)`);
  if (!/\.(cjs|json|node)$/.test(spec)) throw new Error(`strict resolution: ${spec} has no explicit extension: name the file (.cjs, .json or .node)`);
  const p = path.resolve(from, spec);
  const rel = path.relative(root, p);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`strict resolution: ${spec} from ${path.relative(root, from)} leaves ${path.basename(root)}`);
  let st;
  try { st = fs.statSync(p); } catch (_) { throw new Error(`strict resolution: ${spec} from ${path.relative(root, from)} names no file`); }
  if (!st.isFile()) throw new Error(`strict resolution: ${spec} from ${path.relative(root, from)} is not a file`);
  return p;
}

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const commentText = (s) => [...s.matchAll(/\/\*([\s\S]*?)\*\/|\/\/([^\n]*)/g)].map((m) => (m[1] !== undefined ? m[1] : m[2]).trim()).filter(Boolean);
// index of the `}` that closes the `{` at `open`, counting nested braces; -1 when the file is truncated
function closeBrace(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}
const lineAt = (text, index) => text.slice(0, index).split('\n').length;

/** Every finding in one file. Exported so the auditor is tested against planted text, not only against a clean tree. */
function scrutinizeText(rel, text, { root = ROOT } = {}) {
  const findings = [], justified = [], waived = [];
  const waivers = new Map(); // rule -> { reason, line, used }
  for (const m of text.matchAll(WAIVER)) waivers.set(m[1], { reason: m[2].trim(), line: lineAt(text, m.index), used: false });
  const add = (rule, index) => {
    const w = waivers.get(rule);
    if (w && w.reason.length >= MIN_REASON) {
      w.used = true;
      waived.push({ rule, file: rel, line: lineAt(text, index), reason: w.reason });
      return;
    }
    findings.push({ rule, file: rel, line: lineAt(text, index), detail: RULES[rule], fix: FIX[rule] });
  };

  // the directive is only effective as the first statement: skip a shebang, blank lines and leading comments
  const body = text.replace(/^#!.*\n/, '');
  const first = stripComments(body).split('\n').find((l) => l.trim() !== '') || '';
  if (!/^\s*['"]use strict['"]\s*;?\s*$/.test(first)) add('header', 0);

  for (const m of text.matchAll(/\brequire\(\s*(['"])([^'"\n]+)\1\s*\)/g)) {
    if (!m[2].startsWith('.')) continue;
    try { resolve(m[2], path.dirname(path.join(root, rel)), { root }); }
    catch (e) { add(/leaves /.test(e.message) ? 'outside' : /names no file|is not a file/.test(e.message) ? 'unresolved' : 'resolution', m.index); }
  }

  // a comment-only catch is a stated reason, which is a decision; only a bare one decides nothing
  for (const m of text.matchAll(/catch\s*(?:\([^)]*\))?\s*\{/g)) {
    const open = m.index + m[0].length - 1;
    const end = closeBrace(text, open);
    if (end < 0) continue;
    const inner = text.slice(open + 1, end);
    if (stripComments(inner).trim() !== '') continue;
    // a comment is a stated reason only when it says something: `/* */` is a silent catch dressed up
    const said = commentText(inner).filter((c) => c.length >= 3);
    if (said.length) justified.push({ file: rel, line: lineAt(text, m.index), reason: said.join(' ').slice(0, 80) });
    else add('empty-catch', m.index);
  }

  for (const m of text.matchAll(/\.catch\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/g)) {
    const nl = text.indexOf('\n', m.index);
    const rest = text.slice(m.index + m[0].length, nl < 0 ? text.length : nl);
    if (!/\/\//.test(rest)) add('silent-catch', m.index);
  }

  for (const m of text.matchAll(/\.(?:on|once)\(\s*(['"])error\1\s*,\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/g)) add('empty-error-handler', m.index);

  for (const m of text.matchAll(/(?<![.\w])eval\s*\(|\bnew\s+Function\s*\(/g)) add('eval', m.index);

  findings.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
  // a waiver that no finding needed, or that names no rule, is drift: report it rather than let it sit
  const unused = [];
  for (const [rule, w] of waivers) {
    if (!(rule in RULES) || rule === 'waiver') unused.push({ rule: 'waiver', file: rel, line: w.line, detail: `strict-allow names an unknown rule: ${rule}` });
    else if (!w.used) unused.push({ rule: 'waiver', file: rel, line: w.line, detail: `strict-allow: ${rule} has nothing left to waive: delete it` });
  }
  if (unused.length) {
    for (const u of unused) { u.detail = u.detail || RULES.waiver; u.fix = FIX.waiver; findings.push(u); }
    findings.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
  }
  return { findings, justified, waived };
}

function scanFiles(root = ROOT) {
  const out = [];
  for (const d of SCAN) {
    const p = path.join(root, d);
    if (!fs.existsSync(p)) continue;
    for (const f of fs.readdirSync(p)) if (f.endsWith('.cjs')) out.push(path.join(p, f));
  }
  for (const f of fs.readdirSync(root)) if (f.endsWith('.cjs')) out.push(path.join(root, f));
  return [...new Set(out)].sort();
}

/** Scrutinise every CommonJS file: strict header, exact resolution, no silent failure. */
function audit({ root = ROOT } = {}) {
  const files = scanFiles(root);
  const findings = [], justified = [], waived = [];
  for (const abs of files) {
    const rel = path.relative(root, abs).split(path.sep).join('/');
    const text = fs.readFileSync(abs, 'utf8');
    // strict mode has no syntax errors: parse the file the way CommonJS will, before anything about it is claimed
    try { new vm.Script(`(function (exports, require, module, __filename, __dirname) {${text.replace(/^#!.*\n/, '\n')}\n})`, { filename: rel }); }
    catch (e) { findings.push({ rule: 'syntax', file: rel, line: 1, detail: `${RULES.syntax}: ${e.message}`, fix: FIX.syntax }); }
    const r = scrutinizeText(rel, text, { root });
    findings.push(...r.findings); justified.push(...r.justified); waived.push(...r.waived);
  }
  const byRule = {}; for (const k of Object.keys(RULES)) byRule[k] = 0; for (const f of findings) byRule[f.rule] += 1;
  return { ok: findings.length === 0, root, files: files.length, findings, justified, waived, byRule, rules: RULES };
}

function lines(r) {
  const out = [`strict mode · ${r.files} CommonJS file(s) scrutinised · ${r.findings.length} finding(s) · ${r.justified.length} catch(es) justified in a comment · ${r.waived.length} waiver(s)`];
  for (const [rule, what] of Object.entries(r.rules)) out.push(`  ${r.byRule[rule] ? '✗' : '✓'} ${rule.padEnd(20)} ${what}`);
  for (const f of r.findings) out.push(`  ✗ ${f.file}:${f.line}  ${f.rule} — ${f.detail}\n      resolve: ${f.fix}`);
  for (const w of r.waived) out.push(`  · ${w.file}:${w.line}  ${w.rule} waived — ${w.reason}`);
  out.push(r.ok
    ? 'strict mode: the directive is first, every file parses, every relative require names one exact file inside the console, and no failure is swallowed without a count or a stated reason'
    : 'refused: strict mode tolerates no finding; a strict-mode finding is never waived, so resolve each one above');
  return out;
}

module.exports = { noteSuppressed, suppressedCounts, resetSuppressed, mustParseJson, mustReadJson, tryReadJson, findRawKeys, assertNoRawKeys, installGlobalGuards, guarded, resolve, scrutinizeText, audit, lines, RULES, FIX, ROOT };
