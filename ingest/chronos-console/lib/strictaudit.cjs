'use strict';
// Strict code audit (chronos audit --strict, release gate step `strict`): a strict ESLint pass over lib/ bin/ tui/ test/
// (and server/functions with the TypeScript parser), a TypeScript parse of every server function, and security checks
// that ESLint cannot express: a secret value logged without redact(), a shell command built from a string, a plain
// http:// URL, a network call with no timeout (the 5-minute hang fixed in 2.10.0), Math.random near anything secret, SQL
// built by concatenation, and row-level security on every table of server/schema.sql with no write for anon.
// ESLint and TypeScript are build-machine tools, never shipped: they are looked up in node_modules, then in the sibling
// folder ../tools (npm install --prefix ../tools eslint@9 globals typescript typescript-eslint). Not found: the audit
// fails closed and says how to install them. Nothing here touches the network.
// A security finding may be waived for one line, in writing, on that line or the line above:
//   // strict-allow: <rule> — <why, at least 12 characters>
// A waiver with nothing to waive, or with no reason, is itself a finding, so an exception cannot outlive its reason.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LINT_DIRS = ['lib', 'bin', 'tui', 'test'];
const SERVER_DIR = path.join('server', 'functions');
const INSTALL = 'npm install --prefix ../tools eslint@9 globals typescript@5 typescript-eslint (on the build machine, beside this folder; never into the shipped libraries)';

// ── ESLint: where it is, and the strict configuration ────────────────────────────────────────────────────────────
function findTools({ root = ROOT, dir = null } = {}) {
  const cands = dir ? [dir] : [root, path.join(root, '..', 'tools')];
  for (const d of cands) {
    const nm = path.join(d, 'node_modules');
    if (fs.existsSync(path.join(nm, 'eslint', 'package.json')) && fs.existsSync(path.join(nm, 'globals', 'package.json'))) {
      // resolved the way Node resolves them from that folder (some ship only an "exports" map, no main file)
      const at = (p) => { try { return require.resolve(p, { paths: [d] }); } catch (e) { if (e.code === 'MODULE_NOT_FOUND') return null; throw e; } };
      return { dir: d, nm, eslint: at('eslint'), globals: at('globals'), typescript: at('typescript'), tsEslint: at('typescript-eslint') };
    }
  }
  return null;
}

// names that must never be redeclared in an inner scope: the CommonJS module bindings and the builtins the code relies on
const BUILTIN_NAMES = new Set(['require', 'module', 'exports', '__dirname', '__filename', 'process', 'console', 'JSON', 'Math', 'Promise', 'Buffer', 'Error', 'Object', 'Array', 'Number', 'String', 'Date', 'BigInt', 'Map', 'Set', 'Symbol', 'fetch', 'URL', 'globalThis', 'setTimeout', 'clearTimeout']);
// module-level imports that an inner declaration must not hide
const IMPORT_NAMES = new Set(['fs', 'path', 'os', 'crypto', 'ethers', 'redact', 'child_process', 'http', 'https']);

const plugin = {
  meta: { name: 'chronos-strict' },
  rules: {
    // a promise from an async function declared in the same file, dropped on the floor: its rejection is unhandled
    // and its work races whatever comes next. Await it, return it, .catch it, or mark the fire-and-forget with void.
    'no-floating-async': {
      meta: { type: 'problem', schema: [], messages: { floating: '{{name}}() is async and its promise is dropped: await it, return it, add .catch(...), or write void {{name}}(...) if it really runs on its own' } },
      create(context) {
        const fns = new Set(); const methods = new Set(); const calls = [];
        const isAsyncFn = (n) => n && (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression') && n.async;
        return {
          FunctionDeclaration(n) { if (n.async && n.id) fns.add(n.id.name); },
          VariableDeclarator(n) { if (n.id.type === 'Identifier' && isAsyncFn(n.init)) fns.add(n.id.name); },
          MethodDefinition(n) { if (n.value.async && n.key.type === 'Identifier') methods.add(n.key.name); },
          ExpressionStatement(n) { if (n.expression.type === 'CallExpression') calls.push(n.expression); },
          'Program:exit'() {
            for (const c of calls) {
              const k = c.callee;
              const name = k.type === 'Identifier' && fns.has(k.name) ? k.name
                : k.type === 'MemberExpression' && !k.computed && k.object.type === 'ThisExpression' && k.property.type === 'Identifier' && methods.has(k.property.name) ? 'this.' + k.property.name : null;
              if (name) context.report({ node: c, messageId: 'floating', data: { name } });
            }
          },
        };
      },
    },
    'no-shadow-important': {
      meta: { type: 'problem', schema: [], messages: { shadow: '{{name}} is redeclared here and hides {{what}}: rename it' } },
      create(context) {
        return {
          'Program:exit'(node) {
            const sm = context.sourceCode.scopeManager;
            const top = sm.scopes.filter((s) => s.block === node);
            const topNames = new Set(top.flatMap((s) => s.variables.map((v) => v.name)));
            for (const s of sm.scopes) {
              if (s.block === node) continue;
              for (const v of s.variables) {
                if (!v.defs.length || v.name === 'arguments') continue;
                const what = BUILTIN_NAMES.has(v.name) ? `the built-in ${v.name}` : IMPORT_NAMES.has(v.name) && topNames.has(v.name) ? `the module's own ${v.name}` : null;
                if (what) context.report({ node: v.defs[0].name, messageId: 'shadow', data: { name: v.name, what } });
              }
            }
          },
        };
      },
    },
  },
};

// the strict rule set: every rule an error, none weakened. `_`-prefixed names are the written way to say "unused on
// purpose" (a positional argument, a caught error that is deliberately not inspected).
const RULES = {
  'no-undef': 'error',
  'no-unused-vars': ['error', { vars: 'all', args: 'after-used', caughtErrors: 'all', argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_', ignoreRestSiblings: false }],
  eqeqeq: ['error', 'always'],
  'no-implicit-globals': 'error',
  'no-empty': ['error', { allowEmptyCatch: false }], // a catch with a comment saying why is not empty; a bare one is
  'no-eval': 'error',
  'no-implied-eval': 'error',
  'no-new-func': 'error',
  'consistent-return': 'error',
  'require-await': 'error',
  'no-shadow-restricted-names': 'error',
  'no-redeclare': 'error',
  'no-dupe-keys': 'error',
  'no-dupe-class-members': 'error',
  'no-duplicate-case': 'error',
  'no-unreachable': 'error',
  'no-fallthrough': 'error',
  'no-self-assign': 'error',
  'no-self-compare': 'error',
  'no-cond-assign': ['error', 'except-parens'],
  'no-constant-condition': ['error', { checkLoops: false }],
  'no-unsafe-finally': 'error',
  'no-control-regex': 'error',
  'no-unsafe-negation': 'error',
  'no-async-promise-executor': 'error',
  'no-promise-executor-return': 'error',
  'no-throw-literal': 'error',
  'no-with': 'error',
  'no-global-assign': 'error',
  'no-func-assign': 'error',
  'no-import-assign': 'error',
  'no-const-assign': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
  'chronos-strict/no-shadow-important': 'error',
};

function config(tools) {
  const G = require(tools.globals);
  const nodeGlobals = { ...G.node, ...G.es2024 };
  const out = [
    { ignores: ['**/node_modules/**', 'test/fixtures/**', 'test/mocks/**', 'vendor/**'] },
    {
      files: ['lib/**/*.cjs', 'bin/**/*.cjs', 'tui/**/*.cjs', 'test/**/*.cjs'],
      languageOptions: { ecmaVersion: 2024, sourceType: 'commonjs', globals: nodeGlobals },
      linterOptions: { reportUnusedDisableDirectives: 'error' },
      plugins: { 'chronos-strict': plugin },
      rules: RULES,
    },
    // an un-awaited promise in the engine's own code is a silent failure; tests use node:test, which awaits its own
    { files: ['lib/**/*.cjs'], rules: { 'chronos-strict/no-floating-async': 'error' } },
  ];
  if (tools.tsEslint) {
    const TS = require(tools.tsEslint);
    out.push({
      files: ['server/functions/**/*.ts'],
      languageOptions: { parser: TS.parser, ecmaVersion: 2024, sourceType: 'module', globals: { ...G.es2024, ...G.browser, Deno: 'readonly' } },
      linterOptions: { reportUnusedDisableDirectives: 'error' },
      plugins: { 'chronos-strict': plugin, '@typescript-eslint': TS.plugin },
      rules: { ...RULES, 'no-undef': 'off', 'no-unused-vars': 'off', '@typescript-eslint/no-unused-vars': RULES['no-unused-vars'], 'no-redeclare': 'off', 'chronos-strict/no-floating-async': 'error' },
    });
  }
  return out;
}

/** run the strict lint → { ok, errors, warnings, byRule, messages[] }; throws when ESLint is not installed */
async function lint({ root = ROOT, tools = findTools({ root }), files = null } = {}) {
  if (!tools) throw new Error(`ESLint is not installed: ${INSTALL}`);
  const { ESLint } = require(tools.eslint);
  const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: config(tools), errorOnUnmatchedPattern: false });
  const targets = files || [...LINT_DIRS, ...(tools.tsEslint ? [SERVER_DIR + '/**/*.ts'] : [])];
  const results = await eslint.lintFiles(targets);
  const messages = [];
  for (const r of results) for (const m of r.messages) messages.push({ file: path.relative(root, r.filePath).split(path.sep).join('/'), line: m.line, column: m.column, endLine: m.endLine, endColumn: m.endColumn, rule: m.ruleId || (m.fatal ? 'parse' : 'eslint'), severity: m.severity === 2 ? 'error' : 'warning', message: m.message });
  const byRule = {}; for (const m of messages) byRule[m.rule] = (byRule[m.rule] || 0) + 1;
  const errors = messages.filter((m) => m.severity === 'error').length;
  return { ok: messages.length === 0, files: results.length, errors, warnings: messages.length - errors, byRule, messages };
}

// ── TypeScript: every server function parses ─────────────────────────────────────────────────────────────────────
function tsParse({ root = ROOT, tools = findTools({ root }) } = {}) {
  if (!tools || !tools.typescript) throw new Error(`TypeScript is not installed: ${INSTALL}`);
  const ts = require(tools.typescript);
  const dir = path.join(root, SERVER_DIR); const out = []; let n = 0;
  for (const f of fs.readdirSync(dir).sort()) for (const g of fs.readdirSync(path.join(dir, f)).filter((x) => x.endsWith('.ts')).sort()) {
    const rel = path.join(SERVER_DIR, f, g).split(path.sep).join('/'); n++;
    const sf = ts.createSourceFile(rel, fs.readFileSync(path.join(root, rel), 'utf8'), ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
    for (const d of sf.parseDiagnostics || []) out.push({ file: rel, line: sf.getLineAndCharacterOfPosition(d.start || 0).line + 1, rule: 'ts-parse', message: ts.flattenDiagnosticMessageText(d.messageText, ' ') });
  }
  return { ok: out.length === 0, files: n, findings: out };
}

// ── security checks (no parser needed: each reads the code with comments and strings told apart) ─────────────────
const SEC = {
  'secret-log': 'a secret setting\'s value is logged without redact()',
  'shell-string': 'a shell command is built from a string (sh -c, exec, shell: true) instead of a fixed program and argument list',
  'plain-http': 'a plain http:// URL to a remote host: use https://',
  'no-timeout': 'a network call with no timeout: a node or API that stops answering hangs it for minutes',
  'weak-random': 'Math.random used where a value must not be guessable: use crypto.randomBytes / crypto.randomUUID',
  'sql-concat': 'SQL built by concatenating text: use parameters, or format() with %I / %L',
  'rls-off': 'a table without row-level security',
  'anon-write': 'the anon role (or public) may write a table',
  waiver: 'a strict-allow names a rule and a reason, and waives something that is still there',
};
const SEC_FIX = {
  'secret-log': 'wrap the value in redact() from lib/safety.cjs, or log the setting\'s name only',
  'shell-string': 'call execFile/spawn with the program and an argument array, without shell: true',
  'plain-http': 'use the https:// address (only loopback and the cloud metadata server are plain http)',
  'no-timeout': 'give it a timeout: ethers.FetchRequest with .timeout (chain.fixedProvider), or fetch(url, { signal: AbortSignal.timeout(ms) })',
  'weak-random': 'use crypto.randomBytes or crypto.randomUUID',
  'sql-concat': 'pass values as parameters (supabase-js filters, rpc arguments) or format(\'%I\', name) / format(\'%L\', value)',
  'rls-off': 'add: alter table public.<name> enable row level security;',
  'anon-write': 'revoke the grant from anon / public; writes go through the server functions (service role)',
  waiver: 'state why in at least 12 characters, or delete the waiver',
};
const SECRET_NAME = /(?:_KEY|_SECRET|_TOKEN|PASSWORD|PASSPHRASE|PRIVATE|MNEMONIC|SEED|RPC_URL|WSS_URL|WEBHOOK_URL)\b/;
const WAIVER = /\/\/\s*strict-allow:\s*([a-z][\w-]*)\s*(?:[—–:-]+\s*(.*))?$/;
const MIN_REASON = 12;
// A file that cannot carry a comment without changing what is deployed (a server function: its fingerprint is in
// server/DEPLOYED.json) is waived here instead: { file, rule, contains, reason }. Same rules: a reason, and an entry
// that matches nothing is a finding.
const ALLOW_FILE = path.join(__dirname, 'strictaudit-allow.json');

/** the text with comments blanked (same length, newlines kept); strings kept */
function stripComments(src) {
  const a = src.split(''); let i = 0; const n = a.length;
  const blank = (s, e) => { for (let k = s; k < e; k++) if (a[k] !== '\n') a[k] = ' '; };
  while (i < n) {
    const c = a[i], d = a[i + 1];
    if (c === '/' && d === '/') { const e = src.indexOf('\n', i); const end = e < 0 ? n : e; blank(i, end); i = end; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2; blank(i, end); i = end; continue; }
    if (c === '"' || c === "'" || c === '`') { let k = i + 1; while (k < n && a[k] !== c) { if (a[k] === '\\') k++; k++; } i = k + 1; continue; }
    i++;
  }
  return a.join('');
}
/** the text with comments AND string contents blanked: what the code does, not what it says */
function codeOnly(src) {
  const a = stripComments(src).split(''); let i = 0; const n = a.length;
  while (i < n) {
    const c = a[i];
    if (c === '"' || c === "'" || c === '`') { let k = i + 1; while (k < n && a[k] !== c) { if (a[k] === '\\') { a[k] = ' '; k++; } if (a[k] !== '\n') a[k] = ' '; k++; } i = k + 1; continue; }
    i++;
  }
  return a.join('');
}
/** the argument text of the call whose "(" is at `open` (balanced parentheses; strings may hold parentheses) */
function callArgs(text, open) {
  let depth = 0; let q = null;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '\\') { i++; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) return text.slice(open + 1, i); }
  }
  return text.slice(open + 1);
}
const lineAt = (text, idx) => text.slice(0, idx).split('\n').length;

/** every security finding in one JS file's text */
function scanJs(rel, src) {
  const code = stripComments(src); const bare = codeOnly(src); const out = [];
  const add = (rule, idx, detail) => out.push({ rule, file: rel, line: lineAt(code, idx), detail: detail || SEC[rule], fix: SEC_FIX[rule] });
  // a secret setting's value logged without redact
  for (const m of code.matchAll(/\b(?:console\.(?:log|error|warn|info)|log|this\.log)\s*\(/g)) {
    const args = callArgs(code, m.index + m[0].length - 1);
    if (/redact\s*\(|mask\s*\(/.test(args)) continue;
    const v = args.match(/process\.env\.([A-Z0-9_]+)|process\.env\[['"]([A-Z0-9_]+)['"]\]|\b(?:get|envGet)\(\s*['"]([A-Z0-9_]+)['"]\s*\)/);
    if (v && SECRET_NAME.test(v[1] || v[2] || v[3])) add('secret-log', m.index, `${SEC['secret-log']}: ${v[1] || v[2] || v[3]}`);
  }
  // a shell command from a string
  // exec / execSync always run a shell: as a member of child_process, or destructured from it and called bare
  for (const m of bare.matchAll(/\b(?:cp|childProcess|child_process)\s*\.\s*(?:exec|execSync)\s*\(/g)) add('shell-string', m.index);
  for (const m of code.matchAll(/\brequire\(\s*['"]child_process['"]\s*\)\s*\.\s*(?:exec|execSync)\s*\(/g)) add('shell-string', m.index);
  const named = new Set(); for (const m of code.matchAll(/\{([^}]*)\}\s*=\s*require\(\s*['"](?:node:)?child_process['"]\s*\)/g)) for (const n of m[1].split(',').map((x) => x.trim())) if (n === 'exec' || n === 'execSync') named.add(n);
  for (const n of named) for (const m of bare.matchAll(new RegExp(`(?<![.\\w$])${n}\\s*\\(`, 'g'))) add('shell-string', m.index);
  for (const m of bare.matchAll(/\bshell\s*:\s*true\b/g)) add('shell-string', m.index);
  for (const m of code.matchAll(/\[\s*['"]-c['"]\s*,\s*`[^`]*\$\{/g)) add('shell-string', m.index, `${SEC['shell-string']}: sh -c with an interpolated string`);
  // plain http to a remote host
  for (const m of code.matchAll(/(['"`])http:\/\/([^/'"`\s:$]*)/g)) {
    const host = m[2];
    if (!host || /^(127\.0\.0\.1|localhost|\[::1\]|::1|0\.0\.0\.0|x)$/.test(host)) continue;
    add('plain-http', m.index, `${SEC['plain-http']}: http://${host}`);
  }
  // network calls with no timeout
  for (const m of code.matchAll(/\bnew\s+ethers\.(JsonRpcProvider|WebSocketProvider)\s*\(/g)) {
    const args = callArgs(code, m.index + m[0].length - 1);
    if (m[1] === 'JsonRpcProvider' && /^\s*req\b/.test(args)) continue; // built on an ethers.FetchRequest named req: its timeout is set beside it
    add('no-timeout', m.index, `${SEC['no-timeout']}: new ethers.${m[1]}(${args.split(',')[0].trim().slice(0, 40)}) without a FetchRequest timeout`);
  }
  for (const m of code.matchAll(/(?:^|[^.\w$])((?:this\.)?(?:fetch|fetchImpl))\s*\(/g)) {
    const at = m.index + m[0].length - 1; const args = callArgs(code, at);
    if (/\bsignal\s*[:,}]|\bsignal\b\s*$|AbortSignal\.timeout/.test(args)) continue;
    add('no-timeout', m.index + m[0].indexOf(m[1]), `${SEC['no-timeout']}: ${m[1]}(…) without a signal`);
  }
  for (const m of code.matchAll(/\bhttps?\.(?:request|get)\s*\(/g)) { const args = callArgs(code, m.index + m[0].length - 1); if (!/timeout/.test(args) && !/\.setTimeout\(/.test(code.slice(m.index, m.index + 2000))) add('no-timeout', m.index, `${SEC['no-timeout']}: http(s).request without a timeout`); }
  // Math.random near anything secret
  for (const m of code.matchAll(/Math\.random\s*\(/g)) {
    const ctx = code.slice(Math.max(0, code.lastIndexOf('\n', m.index)), code.indexOf('\n', m.index) < 0 ? code.length : code.indexOf('\n', m.index));
    if (/key|secret|token|nonce|salt|pass|seed|id\b|ID\b/i.test(ctx)) add('weak-random', m.index);
  }
  return out;
}

/** security findings in a server function (TypeScript) */
function scanTs(rel, src) {
  const out = scanJs(rel, src);
  const code = stripComments(src);
  for (const m of code.matchAll(/\.(?:rpc|sql|query)\s*\(\s*`[^`]*\$\{/g)) out.push({ rule: 'sql-concat', file: rel, line: lineAt(code, m.index), detail: SEC['sql-concat'], fix: SEC_FIX['sql-concat'] });
  for (const m of code.matchAll(/['"`]\s*(?:select|insert|update|delete)\b[^'"`]*['"`]\s*\+/gi)) out.push({ rule: 'sql-concat', file: rel, line: lineAt(code, m.index), detail: SEC['sql-concat'], fix: SEC_FIX['sql-concat'] });
  return out;
}

/** row-level security and grants in the schema */
function scanSchema(rel, sql) {
  const out = []; const text = sql.replace(/--[^\n]*/g, (s) => ' '.repeat(s.length));
  const add = (rule, idx, detail) => out.push({ rule, file: rel, line: lineAt(text, idx), detail: detail || SEC[rule], fix: SEC_FIX[rule] });
  const rls = new Set([...text.matchAll(/alter\s+table\s+(?:public\.)?(\w+)\s+enable\s+row\s+level\s+security/gi)].map((m) => m[1].toLowerCase()));
  for (const m of text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?(\w+)/gi)) if (!rls.has(m[1].toLowerCase())) add('rls-off', m.index, `${SEC['rls-off']}: ${m[1]}`);
  for (const m of text.matchAll(/grant\s+([^;]*?)\s+on\s+([^;]*?)\s+to\s+([^;]*);/gi)) {
    if (/\b(anon|public)\b/i.test(m[3]) && /\b(all|insert|update|delete|truncate)\b/i.test(m[1])) add('anon-write', m.index, `${SEC['anon-write']}: grant ${m[1]} on ${m[2]} to ${m[3]}`);
  }
  for (const m of text.matchAll(/create\s+policy\s+\w+\s+on\s+([\w.]+)\s+for\s+(\w+)\s+to\s+([^\n]*?)\s+(?:using|with)\b/gi)) {
    if (/\b(anon|public)\b/i.test(m[3]) && !/^select$/i.test(m[2])) add('anon-write', m.index, `${SEC['anon-write']}: policy for ${m[2]} on ${m[1]} to ${m[3]}`);
  }
  for (const m of text.matchAll(/execute\s+([^;]*?\|\|[^;]*);/gi)) if (!/format\s*\(/i.test(m[1])) add('sql-concat', m.index);
  return out;
}

/** apply the written waivers in `src` to `found`; unused or reasonless waivers become findings */
function applyWaivers(rel, src, found) {
  const lines = src.split('\n'); const waivers = [];
  lines.forEach((l, i) => { const m = l.match(WAIVER); if (m) waivers.push({ line: i + 1, rule: m[1], reason: (m[2] || '').trim(), used: false }); });
  const kept = []; const waived = [];
  for (const f of found) {
    const w = waivers.find((x) => x.rule === f.rule && (x.line === f.line || x.line === f.line - 1) && x.reason.length >= MIN_REASON);
    if (w) { w.used = true; waived.push({ ...f, reason: w.reason }); } else kept.push(f);
  }
  for (const w of waivers) {
    if (!(w.rule in SEC) || w.rule === 'waiver') kept.push({ rule: 'waiver', file: rel, line: w.line, detail: `strict-allow names an unknown rule: ${w.rule}`, fix: SEC_FIX.waiver });
    else if (w.reason.length < MIN_REASON) kept.push({ rule: 'waiver', file: rel, line: w.line, detail: `strict-allow: ${w.rule} gives no reason`, fix: SEC_FIX.waiver });
    else if (!w.used) kept.push({ rule: 'waiver', file: rel, line: w.line, detail: `strict-allow: ${w.rule} has nothing left to waive: delete it`, fix: SEC_FIX.waiver });
  }
  return { findings: kept, waived };
}

function listFiles(root, dir, ext) {
  const out = []; const abs = path.join(root, dir);
  let ents = []; try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; return out; }
  for (const e of ents) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) { if (!/^(node_modules|fixtures|mocks)$/.test(e.name) && !e.name.startsWith('.')) out.push(...listFiles(root, rel, ext)); } else if (ext.test(e.name)) out.push(rel.split(path.sep).join('/'));
  }
  return out.sort();
}

function readAllow(file = ALLOW_FILE) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).allow || []; } catch (e) { if (e.code === 'ENOENT') return []; throw new Error(`${path.basename(file)} is not valid JSON: ${e.message}`); }
}

/** every security finding in the tree → { ok, files, findings, waived, byRule } */
function security({ root = ROOT, allow = readAllow() } = {}) {
  const findings = []; const waived = []; let files = 0; const used = new Set();
  const take = (rel, src, found) => {
    const r = applyWaivers(rel, src, found); waived.push(...r.waived); files++;
    const lines = src.split('\n');
    for (const f of r.findings) {
      const i = allow.findIndex((a) => a.file === rel && a.rule === f.rule && typeof a.contains === 'string' && a.contains && (lines[f.line - 1] || '').includes(a.contains) && String(a.reason || '').length >= MIN_REASON);
      if (i >= 0) { used.add(i); waived.push({ ...f, reason: allow[i].reason }); } else findings.push(f);
    }
  };
  // the tests plant insecure text on purpose (that is how each check is proven to catch); they are linted, not scanned
  for (const d of ['lib', 'bin', 'tui']) for (const rel of listFiles(root, d, /\.cjs$/)) { const src = fs.readFileSync(path.join(root, rel), 'utf8'); take(rel, src, scanJs(rel, src)); }
  for (const rel of listFiles(root, SERVER_DIR, /\.ts$/)) { const src = fs.readFileSync(path.join(root, rel), 'utf8'); take(rel, src, scanTs(rel, src)); }
  const schema = path.join(root, 'server', 'schema.sql');
  if (fs.existsSync(schema)) { const src = fs.readFileSync(schema, 'utf8'); take('server/schema.sql', src, scanSchema('server/schema.sql', src)); }
  allow.forEach((a, i) => { if (!used.has(i)) findings.push({ rule: 'waiver', file: path.relative(root, ALLOW_FILE).split(path.sep).join('/'), line: 0, detail: `entry ${i} (${a.file} ${a.rule}) ${String(a.reason || '').length < MIN_REASON ? 'gives no reason' : 'matches nothing: delete it'}`, fix: SEC_FIX.waiver }); });
  const byRule = {}; for (const k of Object.keys(SEC)) byRule[k] = 0; for (const f of findings) byRule[f.rule] += 1;
  return { ok: findings.length === 0, files, findings, waived, byRule, rules: SEC };
}

/** the whole strict audit: lint + TypeScript parse + security → { ok, lint, ts, security, ms } */
async function audit({ root = ROOT, toolsDir = null } = {}) {
  const t0 = Date.now(); const tools = findTools({ root, dir: toolsDir });
  const sec = security({ root });
  if (!tools) return { ok: false, tools: null, problem: `ESLint is not installed: ${INSTALL}`, security: sec, ms: Date.now() - t0 };
  const l = await lint({ root, tools });
  let ts; try { ts = tsParse({ root, tools }); } catch (e) { ts = { ok: false, files: 0, findings: [{ file: SERVER_DIR, line: 0, rule: 'ts-missing', message: e.message }] }; }
  return { ok: l.ok && ts.ok && sec.ok, tools: tools.dir, lint: l, ts, security: sec, ms: Date.now() - t0 };
}

function lines(a) {
  const out = [];
  if (a.problem) out.push(`✗ ${a.problem}`);
  if (a.lint) {
    out.push(`${a.lint.ok ? '✓' : '✗'} strict lint · ${a.lint.files} file(s) · ${a.lint.errors} error(s), ${a.lint.warnings} warning(s)`);
    for (const m of a.lint.messages.slice(0, 200)) out.push(`    ${m.file}:${m.line}  ${m.rule} — ${m.message}`);
    if (a.lint.messages.length > 200) out.push(`    … and ${a.lint.messages.length - 200} more (--json lists every one)`);
  }
  if (a.ts) { out.push(`${a.ts.ok ? '✓' : '✗'} TypeScript parse · ${a.ts.files} server file(s) · ${a.ts.findings.length} problem(s)`); for (const f of a.ts.findings) out.push(`    ${f.file}:${f.line}  ${f.rule} — ${f.message}`); }
  const s = a.security;
  out.push(`${s.ok ? '✓' : '✗'} security · ${s.files} file(s) · ${s.findings.length} finding(s) · ${s.waived.length} written waiver(s)`);
  for (const f of s.findings) out.push(`    ${f.file}:${f.line}  ${f.rule} — ${f.detail}\n      fix: ${f.fix}`);
  out.push(a.ok ? `✓ strict audit passed (${(a.ms / 1000).toFixed(1)} s)` : '✗ strict audit failed: fix each line above, then run chronos audit --strict again');
  return out;
}

module.exports = { audit, lines, lint, codeOnly, readAllow, tsParse, security, scanJs, scanTs, scanSchema, applyWaivers, stripComments, findTools, config, RULES, SEC, plugin, INSTALL };
