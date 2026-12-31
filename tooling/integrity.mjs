#!/usr/bin/env node
// PURPOSE: Whole-system consistency and integrity check for the console tree.
/**
 * Whole-system consistency and integrity check for the console tree.
 *
 *   node tooling/integrity.mjs             check everything; exit 1 on any failure
 *   node tooling/integrity.mjs --write     regenerate MAP.json and MAP.md, then check
 *   node tooling/integrity.mjs --self-test run the fixtures, then this tree
 *   node tooling/integrity.mjs --live      also ask a live Postgres catalog (read-only)
 *
 * Four parts, one mechanism:
 *
 *   1. the input/output map, generated from the code (MAP.json machine, MAP.md page);
 *   2. contradictions between the parts of that map, each naming both sides and file:line;
 *   3. integrity: the seal, the schema the code names, the config files against their schema;
 *   4. verification coverage: a test must CALL a function, not import it, or it is untested.
 *
 * Nothing here writes to the console tree, the database or the chain: the only writes are the two map artefacts,
 * and only with --write. The live leg is read-only or not run, with the reason printed.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WRAPPER = resolve(HERE, '..');
const CONSOLE = join(WRAPPER, 'ingest', 'chronos-console');
const _MAP_JSON = join(WRAPPER, 'MAP.json');
const _MAP_MD = join(WRAPPER, 'MAP.md');
const ALLOW_FILE = join(HERE, 'integrity-allow.json');
const BUDGET_FILE = join(HERE, 'integrity-budget.json');
const SHA = (text) => createHash('sha256').update(text).digest('hex');
const lineOf = (text, index) => text.slice(0, index).split('\n').length;
const STRIP_COMMENTS = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
// Blank a matched span but keep every newline, so an index into the text is an index into the mask.
// The order is the rule: strings first, comments after. Comments first is a lie that hides live code — a string
// holding `//` (any URL) blanked the rest of its line, and a string holding `/*` opened a comment that ran to the
// next `*/` or to the end of the file. That is how `DV.publish(...)` in bin/chronos.cjs was reported dead while it
// ran on every publish: probe it with tooling/integrity-fixtures/masked-use.
const BLANK = (m) => m.replace(/[^\n]/g, ' ');
const MASK = (text) => text
  .replace(/`(?:\\.|[^`\\])*`/g, BLANK) // a template can hold both quote kinds and ${…} calls: blank it whole
  .replace(/'(?:\\.|[^'\\\n])*'/g, BLANK)
  .replace(/"(?:\\.|[^"\\\n])*"/g, BLANK)
  .replace(/\/\*[\s\S]*?\*\//g, BLANK)
  .replace(/\/\/[^\n]*/g, BLANK);

const read = (file) => readFileSync(file, 'utf8');
const list = (dir, ext) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(ext)).sort().map((f) => join(dir, f)) : []);
const failure = (part, message) => ({ part, message });

// ── 1. the input/output map ─────────────────────────────────────────────────────────────────────────────────────

/** The signature between the first "(" after `from` and its matching ")". */
function signatureOf(text, from) {
  const open = text.indexOf('(', from);
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') { depth--; if (depth === 0) return text.slice(open + 1, i); }
  }
  return '';
}

/** The body of a definition: between its opening brace and its matching one. */
function bodyOf(text, from) {
  const start = text.indexOf('{', from);
  if (start < 0) return '';
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') { depth--; if (depth === 0) return text.slice(start, i + 1); }
  }
  return text.slice(start);
}

/** Every top-level key of an object literal that starts at `from` (the "{"), shorthand names included. */
function objectKeys(text, from) {
  const body = bodyOf(text, from);
  const inner = body.slice(1, -1);
  const keys = [];
  let depth = 0; let quote = ''; let token = '';
  const flush = () => {
    const part = token.trim();
    token = '';
    if (part === '' || part.startsWith('...')) return;
    const m = /^([A-Za-z_$][\w$]*)\s*:/.exec(part) || /^([A-Za-z_$][\w$]*)\s*(?:\(|=|,|$)/.exec(part);
    if (m) keys.push(m[1]);
  };
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) { token += ch; if (ch === quote && inner[i - 1] !== '\\') quote = ''; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; token += ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') { depth++; token += ch; continue; }
    if (ch === ')' || ch === ']' || ch === '}') { depth--; token += ch; continue; }
    if (ch === ',' && depth === 0) { flush(); continue; }
    token += ch;
  }
  flush();
  return [...new Set(keys)];
}

/** Where a local name is defined: `{ index, kind }`, or null for an imported or re-exported name. */
function definitionOf(text, name) {
  const patterns = [
    new RegExp(`(?:^|\\n)\\s*(?:async\\s+)?function\\s+${name}\\s*\\(`, 'm'),
    new RegExp(`(?:^|\\n)\\s*(?:const|let|var)\\s+${name}\\s*=\\s*(?:async\\s*)?(?:\\(|function\\b|${name}\\s*=>)`, 'm'),
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    if (m) return { index: m.index, kind: 'local' };
  }
  return null;
}

function paramsOf(signature) {
  const parts = [];
  let depth = 0; let token = '';
  for (const ch of signature) {
    if ('([{'.includes(ch)) depth++;
    if (')]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) { parts.push(token); token = ''; continue; }
    token += ch;
  }
  if (token.trim() !== '') parts.push(token);
  return parts.map((raw) => {
    const text = raw.trim();
    if (text === '') return null;
    const eq = text.indexOf('=');
    const name = (eq < 0 ? text : text.slice(0, eq)).trim().slice(0, 60);
    return { name, default: eq < 0 ? null : text.slice(eq + 1).trim().slice(0, 40) };
  }).filter(Boolean);
}

/**
 * Returned object keys, from every `return {` in a body. `complete` is false when a return hands back a whole
 * object or spreads one, because then the keys were assembled somewhere this parser cannot see.
 */
function returnsOf(body) {
  const keys = [];
  let array = false; let complete = true;
  for (const m of body.matchAll(/return\s+(\{|\[|[A-Za-z_$][\w$]*)/g)) {
    if (m[1] === '[') { array = true; continue; }
    if (m[1] !== '{') { complete = false; continue; }
    const literal = bodyOf(body, m.index + m[0].length - 1);
    if (/\.\.\./.test(literal)) complete = false;
    keys.push(...objectKeys(body, m.index + m[0].length - 1));
  }
  return { keys: [...new Set(keys)], array, complete: complete && keys.length > 0 };
}

/** What a body writes: files, PostgREST tables, chain sends. */
function writesOf(body) {
  const files = []; const tables = []; const chain = [];
  for (const m of body.matchAll(/\b(writeFileSync|appendFileSync|writeFile|appendFile|mkdirSync|renameSync|unlinkSync|createWriteStream)\s*\(/g)) {
    const arg = body.slice(m.index + m[0].length, m.index + m[0].length + 90).split(',')[0].trim();
    files.push(`${m[1]}(${arg.slice(0, 50)})`);
  }
  for (const m of body.matchAll(/\.from\(\s*'([a-z_][a-z0-9_]*)'/g)) tables.push(m[1]);
  for (const m of body.matchAll(/enqueue\(\s*'([a-z_][a-z0-9_]*)'/g)) tables.push(m[1]);
  for (const m of body.matchAll(/\b(sendTransaction|sendRawTransaction|eth_sendRawTransaction|eth_sendTransaction|broadcastTransaction)\b/g)) chain.push(m[1]);
  return { files: [...new Set(files)], tables: [...new Set(tables)], chain: [...new Set(chain)] };
}

/** Refusal codes: a snake_case literal given to `code`, `reason` or `why`, and thrown error messages. */
function refusalsOf(text, body, bodyStart) {
  const out = [];
  for (const m of body.matchAll(/\b(?:code|reason|why|refusal)\s*:\s*'([a-z][a-z0-9]*(?:_[a-z0-9]+)+)'/g)) {
    out.push({ code: m[1], line: lineOf(text, bodyStart + m.index) });
  }
  for (const m of body.matchAll(/throw new Error\(\s*'([^'\\]{4,80})'/g)) {
    out.push({ code: `throw:${m[1].replace(/\$\{[^}]*\}/g, '…').slice(0, 60)}`, line: lineOf(text, bodyStart + m.index) });
  }
  return out;
}

/** Exported names of one module, with their local definition. */
function exportsOf(text, _file) {
  const out = [];
  const seen = new Set();
  const add = (exported, local, index) => {
    if (seen.has(exported)) return;
    seen.add(exported);
    out.push({ name: exported, local, line: lineOf(text, index) });
  };
  const block = [...text.matchAll(/module\.exports\s*=\s*\{/g)].pop();
  if (block) {
    const start = block.index + block[0].length - 1;
    const keys = objectKeys(text, start);
    const body = bodyOf(text, start).slice(1, -1);
    for (const key of keys) {
      const pair = new RegExp(`(?:^|,)\\s*${key}\\s*:\\s*([A-Za-z_$][\\w$]*)`).exec(body);
      add(key, pair ? pair[1] : key, start);
    }
  }
  for (const m of text.matchAll(/(?:module\.exports|exports)\.([A-Za-z_$][\w$]*)\s*=/g)) add(m[1], m[1], m.index);
  return out;
}

/** The whole map of a tree rooted at `root`. */
export function analyse(root = CONSOLE) {
  const files = [
    ...list(join(root, 'lib'), '.cjs'),
    ...list(join(root, 'bin'), '.cjs'),
    ...list(join(root, 'tui'), '.cjs'),
  ];
  const modules = [];
  const nameToModule = new Map();
  for (const file of files) {
    const text = read(file);
    const path = relative(root, file).split('\\').join('/');
    const exports = exportsOf(text, path).map((exp) => {
      const def = definitionOf(text, exp.local);
      if (!def) return { name: exp.name, line: exp.line, params: [], returns: { keys: [], array: false, complete: false }, writes: { files: [], tables: [], chain: [] }, refusals: [], calls: [], imported: true };
      const signature = signatureOf(text, def.index === undefined ? exp.line : text.indexOf('(', def.index));
      const body = bodyOf(text, def.index);
      const bodyStart = text.indexOf(body, def.index);
      const masked = MASK(body);
      const calls = [];
      for (const m of masked.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) if (m[1] !== exp.local) calls.push(m[1]);
      return {
        name: exp.name,
        line: lineOf(text, def.index),
        params: paramsOf(signature),
        returns: returnsOf(MASK(body)),
        writes: writesOf(body),
        refusals: refusalsOf(text, body, bodyStart),
        calls: [...new Set(calls)],
      };
    });
    for (const exp of exports) {
      if (!nameToModule.has(exp.name)) nameToModule.set(exp.name, []);
      nameToModule.get(exp.name).push(path);
    }
    const requires = [...text.matchAll(/require\(\s*'(\.[^']+)'\s*\)/g)].map((m) => {
      const target = resolve(dirname(file), m[1]);
      return relative(root, target).split('\\').join('/');
    });
    modules.push({
      path,
      requires: [...new Set(requires)],
      sha256: SHA(text),
      lines: text.split('\n').length,
      text,
      masked: MASK(text),
      exports,
    });
  }
  // who calls each export, outside its own module
  const callers = new Map();
  for (const mod of modules) {
    for (const exp of mod.exports) {
      const re = new RegExp(`\\b${exp.name}\\s*\\(`, 'g');
      const found = [];
      for (const other of modules) {
        if (other.path === mod.path) continue;
        const m = re.exec(other.masked);
        if (m) found.push({ module: other.path, line: lineOf(other.text, m.index) });
        re.lastIndex = 0;
      }
      const direct = [];
      for (const other of modules) {
        if (other.path !== mod.path) continue;
        for (const fn of other.exports) {
          if (fn.name !== exp.name && fn.calls.includes(exp.name)) direct.push(fn.name);
        }
      }
      callers.set(`${mod.path}#${exp.name}`, { outside: found, inside: direct });
    }
  }
  return { root, modules, nameToModule, callers, fileCount: files.length };
}

// ── 2. contradictions ───────────────────────────────────────────────────────────────────────────────────────

const yes = (list) => (Array.isArray(list) ? new Set(list) : new Set());

function allowList() {
  if (!existsSync(ALLOW_FILE)) return { deadExports: new Set(), untested: new Set(), refusals: new Set(), fields: new Set(), tables: new Set() };
  try {
    const raw = JSON.parse(read(ALLOW_FILE));
    return {
      deadExports: yes(raw.deadExports), untested: yes(raw.untested), refusals: yes(raw.refusals),
      fields: yes(raw.fields), tables: yes(raw.tables),
    };
  } catch (err) {
    return { deadExports: [], untested: [], refusals: [], fields: [], tables: [], error: `${ALLOW_FILE}: ${err.message}` };
  }
}

/** Members every JavaScript value already has: a read of one is never a missing field. */
const BUILTIN = new Set(['length', 'then', 'catch', 'finally', 'map', 'filter', 'forEach', 'slice', 'join', 'split', 'trim', 'toLowerCase', 'toUpperCase', 'includes', 'indexOf', 'startsWith', 'endsWith', 'push', 'pop', 'shift', 'unshift', 'concat', 'sort', 'reverse', 'some', 'every', 'find', 'findIndex', 'reduce', 'keys', 'values', 'entries', 'toString', 'valueOf', 'replace', 'replaceAll', 'match', 'matchAll', 'exec', 'test', 'get', 'set', 'has', 'add', 'delete', 'at', 'repeat', 'padStart', 'padEnd', 'toFixed', 'toPrecision', 'toISOString', 'getTime', 'toString', 'constructor', 'prototype', 'call', 'apply', 'bind', 'name', 'message', 'stack', 'length']);

/** The module a local alias stands for, from `const A = require('./x.cjs')`. */
function aliasModules(mod, map) {
  const out = new Map();
  const base = resolve(map.root, dirname(mod.path));
  for (const m of STRIP_COMMENTS(mod.text).matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*'(\.[^']+)'\s*\)/g)) {
    out.set(m[1], relative(map.root, resolve(base, m[2])).split('\\').join('/'));
  }
  return out;
}

/** (a) a caller reads a field the producer never sets, resolved through the require alias it came from. */
export function fieldContradictions(map, allow) {
  const out = [];
  const byModule = new Map(map.modules.map((m) => [m.path, new Map(m.exports.map((e) => [e.name, e]))]));
  for (const mod of map.modules) {
    const aliases = aliasModules(mod, map);
    const seen = new Set();
    for (const m of mod.masked.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\s*\(/g)) {
      const targetPath = aliases.get(m[2]);
      const exp = targetPath ? byModule.get(targetPath)?.get(m[3]) : null;
      if (!exp || !exp.returns.complete) continue;
      const varName = m[1];
      const keys = new Set(exp.returns.keys);
      const from = m.index + m[0].length;
      const window = mod.masked.slice(from, from + 5000).split(/\n\s*(?:const|let|var)\s+/)[0];
      if (new RegExp(`\\b${varName}\\s*=`).test(window)) continue;
      for (const read of window.matchAll(new RegExp(`\\b${varName}\\.([A-Za-z_$][\\w$]*)`, 'g'))) {
        const field = read[1];
        if (keys.has(field) || BUILTIN.has(field)) continue;
        const id = `${mod.path}: ${exp.name}() never sets ${field}`;
        if (seen.has(id) || allow.fields.has(id)) continue;
        seen.add(id);
        out.push(failure('contradiction', `${mod.path}:${lineOf(mod.text, from + read.index)} reads ${varName}.${field}, but ${targetPath}:${exp.line} ${exp.name}() returns { ${[...keys].join(', ')} }`));
      }
    }
    for (const m of mod.masked.matchAll(/const\s*\{([^}]*)\}\s*=\s*(?:await\s+)?([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\s*\(/g)) {
      const targetPath = aliases.get(m[2]);
      const exp = targetPath ? byModule.get(targetPath)?.get(m[3]) : null;
      if (!exp || !exp.returns.complete) continue;
      const keys = new Set(exp.returns.keys);
      for (const raw of m[1].split(',')) {
        const key = raw.trim().split(':')[0].trim();
        if (key === '' || keys.has(key)) continue;
        const id = `${mod.path}: ${exp.name}() never sets ${key}`;
        if (seen.has(id) || allow.fields.has(id)) continue;
        seen.add(id);
        out.push(failure('contradiction', `${mod.path}:${lineOf(mod.text, m.index)} destructures ${key}, but ${targetPath}:${exp.line} ${exp.name}() returns { ${[...keys].join(', ')} }`));
      }
    }
  }
  return out;
}

/** schema.sql tables, views and their columns. */
export function schemaOf(root = CONSOLE) {
  const file = join(root, 'server', 'schema.sql');
  if (!existsSync(file)) return { tables: new Map(), views: new Map(), found: false };
  const sql = read(file);
  const tables = new Map();
  for (const m of sql.matchAll(/create table public\.(\w+)\s*\(\n([\s\S]*?)\n\);/g)) {
    const cols = m[2].split('\n').map((l) => l.trim()).filter((l) => l !== '' && !/^constraint /.test(l) && !/^--/.test(l)).map((l) => l.split(/[\s(]/)[0]);
    tables.set(m[1], cols);
  }
  const views = new Map();
  for (const m of sql.matchAll(/create or replace view public\.(\w+)[^\n]* as\n([\s\S]*?);\n/g)) {
    const t = m[2].match(/\) as t\(([^)]*)\)/);
    if (t) { views.set(m[1], t[1].split(',').map((x) => x.trim())); continue; }
    let flat = m[2];
    for (let i = 0; i < 8; i++) flat = flat.replace(/\([^()]*\)/g, '0');
    const b = flat.match(/^select ([\s\S]*?)\s+from (?:public\.)?\w+/m);
    if (b) views.set(m[1], b[1].split(',').map((x) => x.trim()).map((x) => (x.match(/ as (\w+)$/) || [null, x.split(/\s/)[0]])[1]));
  }
  return { tables, views, found: true };
}

/** (b) a table or column the code names must exist in the schema, and a column read under the name it is written. */
export function tableContradictions(map, allow, schema = schemaOf(map.root)) {
  const out = [];
  if (!schema.found) return [failure('contradiction', 'server/schema.sql is missing, so no table the code names can be checked')];
  const all = new Map([...schema.tables, ...schema.views]);
  for (const mod of map.modules) {
    for (const m of mod.masked.matchAll(/\.from\(\s*'([a-z_][a-z0-9_]*)'/g)) {
      const table = m[1];
      const line = lineOf(mod.text, m.index);
      if (!all.has(table)) {
        const id = `${mod.path}: unknown table ${table}`;
        if (!allow.tables.has(id)) out.push(failure('contradiction', `${mod.path}:${line} uses table ${table}, which server/schema.sql does not create`));
        continue;
      }
      const cols = new Set(all.get(table));
      const rest = mod.text.slice(m.index, m.index + 600);
      const select = /\?select=([a-z_,]+)/.exec(rest);
      const list = select ? select[1].split(',') : [];
      const dotted = /\.select\(\s*'([a-z_,*]+)'/.exec(rest);
      if (dotted) list.push(...dotted[1].split(','));
      for (const col of list) {
        if (col === '*' || cols.has(col)) continue;
        const id = `${mod.path}: ${table}.${col}`;
        if (allow.tables.has(id)) continue;
        out.push(failure('contradiction', `${mod.path}:${line} reads ${table}.${col}, but server/schema.sql declares ${table}(${[...cols].join(', ')})`));
      }
    }
    for (const m of mod.masked.matchAll(/enqueue\(\s*'([a-z_][a-z0-9_]*)'/g)) {
      const table = m[1];
      if (!all.has(table) && !allow.tables.has(`${mod.path}: unknown table ${table}`)) out.push(failure('contradiction', `${mod.path}:${lineOf(mod.text, m.index)} enqueues to table ${table}, which server/schema.sql does not create`));
    }
  }
  return out;
}

/** The live catalog, when one was read: the same table and column rule against the database itself. */
export function liveContradictions(map, live) {
  const out = [];
  const names = new Set();
  for (const mod of map.modules) for (const m of mod.masked.matchAll(/\.from\(\s*'([a-z_][a-z0-9_]*)'/g)) names.add(m[1]);
  for (const mod of map.modules) for (const m of mod.masked.matchAll(/enqueue\(\s*'([a-z_][a-z0-9_]*)'/g)) names.add(m[1]);
  for (const table of names) {
    const key = `public.${table}`;
    if (!live.tables.has(key)) out.push(failure('integrity', `drift: the code names table ${table}, and the live catalog has no ${key}`));
  }
  return out;
}

/** (c) a refusal code nobody handles. */
export function refusalContradictions(map, allow) {
  const out = [];
  for (const mod of map.modules) {
    for (const exp of mod.exports) {
      for (const refusal of exp.refusals) {
        if (refusal.code.startsWith('throw:')) continue;
        const id = `${mod.path}: ${refusal.code}`;
        if (allow.refusals.has(id)) continue;
        const needle = `'${refusal.code}'`;
        let handled = false;
        for (const other of map.modules) {
          if (other.path === mod.path && other.text.indexOf(needle) === other.text.lastIndexOf(needle)) continue;
          if (other.masked.includes(needle)) { handled = true; break; }
        }
        if (!handled) out.push(failure('contradiction', `${mod.path}:${refusal.line} raises refusal ${refusal.code}, and nothing else in the tree names it`));
      }
    }
  }
  return out;
}

/**
 * (d) an export nothing calls and nothing can reach. Reachability starts at the entry points (bin/ and tui/), follows
 * the calls each export makes, and counts a test call as a call: a helper a command reaches is alive even when its own
 * name appears nowhere else.
 */
export function deadExportContradictions(map, allow, covered = new Set()) {
  const byName = new Map();
  for (const mod of map.modules) {
    for (const exp of mod.exports) {
      if (!byName.has(exp.name)) byName.set(exp.name, []);
      byName.get(exp.name).push({ mod, exp });
    }
  }
  const reach = new Set(covered);
  for (const mod of map.modules) {
    if (!/^(bin|tui)\//.test(mod.path)) continue;
    for (const m of mod.masked.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) reach.add(m[1]);
  }
  // A name is USED when something can see it, even when its own name is not printed next to it: property access
  // (`BS.baseUrl()`), destructuring (`const { baseUrl } = require(...)`), a re-export (`module.exports = { baseUrl }`),
  // a barrel (`module.exports = require('./x')`) and a spread into a default object (`{ ...require('./x') }`).
  // Reading only `name(` is what reported a live helper as dead.
  const reExported = new Set();
  const barrels = new Set();
  for (const mod of map.modules) {
    if (/module\.exports\s*=\s*require\(/.test(mod.masked) || /\.\.\.\s*require\(/.test(mod.masked)) {
      for (const req of mod.requires) barrels.add(req);
    }
    for (const exp of mod.exports) if (exp.imported) reExported.add(exp.name);
  }
  // A test reaches a helper through the same shapes as a module, and it is the tests' own object access that the
  // first batch proved was missing: device download/publish, cubudget monthOf. Read test/ with the same patterns.
  const testDir = join(map.root, 'test');
  const testTexts = existsSync(testDir)
    ? readdirSync(testDir).filter((f) => /\.(c?js|mjs)$/.test(f)).sort().map((f) => MASK(read(join(testDir, f))))
    : [];
  const seenFrom = (mod, exp) => {
    if (reExported.has(exp.name) || barrels.has(mod.path)) return true;
    const property = new RegExp(`\\b[A-Za-z_$][\\w$]*\\s*\\.\\s*${exp.name}\\b`);
    const destructured = new RegExp(`\\{[^}]*\\b${exp.name}\\b[^}]*\\}\\s*=\\s*require\\(|require\\([^)]*\\)\\s*\\.\\s*${exp.name}\\b`);
    for (const other of map.modules) {
      if (other.path === mod.path) continue;
      const fromThis = other.requires.includes(mod.path);
      if (fromThis && (property.test(other.masked) || destructured.test(other.masked))) return true;
      if (destructured.test(other.masked) && byName.get(exp.name).length === 1) return true;
    }
    for (const text of testTexts) {
      if (property.test(text) || destructured.test(text)) return true;
    }
    return false;
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, owners] of byName) {
      if (!reach.has(name)) continue;
      for (const { exp } of owners) for (const callee of exp.calls) if (!reach.has(callee)) { reach.add(callee); changed = true; }
    }
  }
  const out = [];
  for (const mod of map.modules) {
    for (const exp of mod.exports) {
      if (exp.imported || reach.has(exp.name) || seenFrom(mod, exp)) continue;
      const id = `${mod.path}: ${exp.name}`;
      if (allow.deadExports.has(id)) continue;
      out.push(failure('contradiction', `${mod.path}:${exp.line} exports ${exp.name}, and no entry point, module or test reaches it`));
    }
  }
  return out;
}

/** (e) a documented default or bound that no longer matches the code. */
export function docConstantContradictions(root = CONSOLE, allow = allowList()) {
  const out = [];
  const doc = join(root, 'docs', 'CONFIGURATION.md');
  if (!existsSync(doc)) return out;
  const text = read(doc);
  let catalog; let policy;
  try { catalog = createRequire(join(root, 'package.json'))('./lib/catalog.cjs'); } catch (err) { return [failure('contradiction', `lib/catalog.cjs cannot be read: ${err.message}`)]; }
  try { policy = createRequire(join(root, 'package.json'))('./lib/execpolicy.cjs'); } catch (err) { return [failure('contradiction', `lib/execpolicy.cjs cannot be read: ${err.message}`)]; }
  const settings = new Map((catalog.SETTINGS || []).map((s) => [s.key, s]));
  const policyKeys = new Map((policy.POLICY || []).map((p) => [p.key, p]));
  const num = (v) => String(v ?? '').trim();
  for (const m of text.matchAll(/^\|\s*`([A-Z][A-Z0-9_]+)`\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|/gm)) {
    const [, key, first, second] = m;
    const line = lineOf(text, m.index);
    // two column orders: policy rows are | key | default | allowed |, setting rows are | key | allowed | default |
    const rangeFirst = /–/.test(first);
    const third = rangeFirst ? second : first;
    const second2 = rangeFirst ? first : second;
    const p = policyKeys.get(key);
    if (p) {
      if (num(third) !== num(p.def)) {
        const id = `${key}: default`;
        if (!allow.fields.has(id)) out.push(failure('contradiction', `docs/CONFIGURATION.md:${line} says ${key} defaults to ${num(third)}, but lib/execpolicy.cjs:${lineOf(read(join(root, 'lib', 'execpolicy.cjs')), read(join(root, 'lib', 'execpolicy.cjs')).indexOf(`key: '${key}'`))} says ${num(p.def)}`));
      }
      const bound = `${num(p.min)} – ${num(p.max)}`;
      if (second2.includes('–') && second2.replace(/\s|\(whole\)/g, '') !== bound.replace(/\s/g, '')) {
        const id = `${key}: bounds`;
        if (!allow.fields.has(id)) out.push(failure('contradiction', `docs/CONFIGURATION.md:${line} gives ${key} the range ${second2}, but lib/execpolicy.cjs declares ${bound}`));
      }
      continue;
    }
    const s = settings.get(key);
    if (s && typeof s.suggest === 'string' && s.suggest !== '' && third !== '' && num(third) !== num(s.suggest)) {
      const id = `${key}: default`;
      if (!allow.fields.has(id)) out.push(failure('contradiction', `docs/CONFIGURATION.md:${line} says ${key} defaults to ${num(third)}, but lib/catalog.cjs suggests ${num(s.suggest)}`));
    }
  }
  return out;
}

// ── 3. integrity ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The tree against its seal. The seal's own verifier is the authority (lib/integrity.cjs): it hashes the vendored
 * dependency archive the way the seal was written, which a plain file hash does not. This only reads.
 */
export function sealDrift(root = CONSOLE) {
  let I;
  try { I = createRequire(join(root, 'package.json'))('./lib/integrity.cjs'); } catch (err) { return [failure('integrity', `lib/integrity.cjs cannot be read, so the seal cannot be verified: ${err.message}`)]; }
  if (typeof I.verify !== 'function') return [failure('integrity', 'lib/integrity.cjs offers no verify(), so the seal cannot be verified')];
  let r;
  try { r = I.verify(); } catch (err) { return [failure('integrity', `the seal check threw: ${err.message}`)]; }
  const out = [];
  if (!r.sealed) out.push(failure('integrity', 'SEAL.json is missing or unreadable: the tree has no seal'));
  for (const f of r.changed || []) out.push(failure('integrity', `drift: ${f} differs from the seal${r.sealedAt ? ` of ${r.sealedAt}` : ''}`));
  for (const f of r.missing || []) out.push(failure('integrity', `drift: ${f} is sealed, and is missing from the tree`));
  for (const f of r.added || []) out.push(failure('integrity', `drift: ${f} is code the seal does not list`));
  if ((r.foreign || []).length) out.push(failure('integrity', `drift: ${(r.foreign || []).length} file(s) in the tree are not the release's: ${(r.foreign || []).slice(0, 5).join(', ')}`));
  return out;
}

export function configDrift(root = CONSOLE) {
  const out = [];
  const env = join(root, '.env.scanner.example');
  if (!existsSync(env)) return out;
  const text = read(env);
  let catalog; let policy; let deploy;
  try {
    catalog = createRequire(join(root, 'package.json'))('./lib/catalog.cjs');
    policy = createRequire(join(root, 'package.json'))('./lib/execpolicy.cjs');
    deploy = createRequire(join(root, 'package.json'))('./lib/deploy.cjs');
  } catch (err) { return [failure('integrity', `the catalogs cannot be read: ${err.message}`)]; }
  const keys = [...(catalog.SETTINGS || []), ...(catalog.SECRETS || []), ...(policy.POLICY || []), ...(deploy.DEPLOY_POLICY || [])].map((x) => x.key);
  for (const key of keys) {
    if (!new RegExp(`^#?\\s*${key}=`, 'm').test(text)) out.push(failure('integrity', `${key} is a key the code reads, and .env.scanner.example does not list it`));
  }
  const registered = new Set(keys);
  for (const m of text.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)) {
    if (!registered.has(m[1])) out.push(failure('integrity', `.env.scanner.example lists ${m[1]}, which no catalog declares (line ${lineOf(text, m.index)})`));
  }
  for (const s of catalog.SETTINGS || []) {
    if (typeof s.min === 'number' && typeof s.max === 'number' && s.min > s.max) out.push(failure('integrity', `lib/catalog.cjs gives ${s.key} a range that is upside down (${s.min} – ${s.max})`));
  }
  for (const p of [...(policy.POLICY || []), ...(deploy.DEPLOY_POLICY || [])]) {
    if (p.min !== undefined && p.max !== undefined && p.min > p.max) out.push(failure('integrity', `the catalog gives ${p.key} a range that is upside down (${p.min} – ${p.max})`));
  }
  return out;
}

/** The live catalog leg: read-only, and never silently green. */
export async function liveCatalog({ root = CONSOLE, live = false } = {}) {
  const url = process.env.CHRONOS_INTEGRITY_DB_URL || process.env.DATABASE_URL || '';
  if (!live) return { ran: false, why: 'not run: pass --live to ask the database (read-only)' };
  if (url === '') return { ran: false, why: 'not run: no credentials (CHRONOS_INTEGRITY_DB_URL or DATABASE_URL is empty)' };
  let pg;
  try { pg = createRequire(join(root, 'package.json'))('pg'); } catch (err) { return { ran: false, why: `not run: the pg driver is not installed (${err.code || 'missing'})` }; }
  const client = new pg.Client({ connectionString: url, statement_timeout: 8000 });
  try {
    await client.connect();
    const { rows } = await client.query("select table_schema, table_name, column_name from information_schema.columns where table_schema in ('public') order by table_name, ordinal_position");
    const live = new Map();
    for (const row of rows) { const k = `${row.table_schema}.${row.table_name}`; if (!live.has(k)) live.set(k, []); live.get(k).push(row.column_name); }
    return { ran: true, tables: live };
  } catch (err) {
    return { ran: false, why: `not run: the catalog did not answer (${String(err.message || err).slice(0, 80)})` };
  } finally {
    try { await client.end(); } catch { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* already closed */ }
  }
}

// ── 4. coverage ─────────────────────────────────────────────────────────────────────────────────────────────

/** A test covers an export only when it CALLS the binding it imported. */
export function coverageOf(map, allow) {
  const tests = list(join(map.root, 'test'), '.test.cjs');
  const calls = new Map();
  for (const file of tests) {
    const text = read(file);
    const masked = MASK(text);
    const aliases = new Map();
    for (const m of STRIP_COMMENTS(text).matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*'\.[^']*'\s*\)/g)) aliases.set(m[1], file);
    const named = new Set();
    for (const m of STRIP_COMMENTS(text).matchAll(/const\s*\{([^}]*)\}\s*=\s*require\(\s*'\.[^']*'\s*\)/g)) for (const raw of m[1].split(',')) { const name = raw.trim().split(':')[0].trim(); if (name) { aliases.set(name, file); named.add(name); } }
    // A name imported by destructuring is used by calling it, or by constructing it: `parseDer(buf)` and
    // `new Executor(...)` both reach the export. Reading only `alias.name(` missed both, and called a tested class untested.
    for (const name of named) {
      const esc = name.replace(/\$/g, '\\$');
      for (const m of masked.matchAll(new RegExp(`(?:\\bnew\\s+)?\\b${esc}\\s*\\(`, 'g'))) {
        if (!calls.has(name)) calls.set(name, []);
        calls.get(name).push({ file: relative(map.root, file), line: lineOf(text, m.index) });
      }
    }
    for (const [alias] of aliases) {
      // `new X.Thing(` is a call too: a class exercised only through its constructor used to count as untested.
      for (const m of masked.matchAll(new RegExp(`(?:\\bnew\\s+)?\\b${alias.replace(/\$/g, '\\$')}\\.([A-Za-z_$][\\w$]*)\\s*\\(`, 'g'))) {
        const key = m[1];
        if (!calls.has(key)) calls.set(key, []);
        calls.get(key).push({ file: relative(map.root, file), line: lineOf(text, m.index) });
      }
    }
    for (const m of masked.matchAll(/require\(\s*'\.[^']*'\s*\)\.([A-Za-z_$][\w$]*)\s*\(/g)) {
      if (!calls.has(m[1])) calls.set(m[1], []);
      calls.get(m[1]).push({ file: relative(map.root, file), line: lineOf(text, m.index) });
    }
  }
  const direct = new Set(calls.keys());
  // transitive: an export a covered export calls (inside or across modules) is exercised by that test
  const covered = new Set(direct);
  let changed = true;
  while (changed) {
    changed = false;
    for (const mod of map.modules) {
      for (const exp of mod.exports) {
        if (!covered.has(exp.name)) continue;
        for (const callee of exp.calls) if (!covered.has(callee)) { covered.add(callee); changed = true; }
      }
    }
  }
  const untested = [];
  let directCount = 0; let transitiveCount = 0;
  for (const mod of map.modules) {
    for (const exp of mod.exports) {
      if (direct.has(exp.name)) { directCount++; continue; }
      if (covered.has(exp.name)) { transitiveCount++; continue; }
      const id = `${mod.path}: ${exp.name}`;
      if (allow.untested.has(id)) continue;
      untested.push({ module: mod.path, name: exp.name, line: exp.line });
    }
  }
  return { directCount, transitiveCount, covered, untested, testFiles: tests.length };
}

// ── the artefacts and the report ─────────────────────────────────────────────────────────────────────────────

export function artefacts(map, contradictions, coverage, dead = []) {
  const files = map.modules.map((m) => ({ path: m.path, sha256: m.sha256, lines: m.lines }));
  const json = {
    version: 1,
    tool: 'tooling/integrity.mjs',
    note: 'Generated from the code. Regenerate with: node tooling/integrity.mjs --write',
    root: 'ingest/chronos-console',
    files,
    modules: map.modules.map((m) => ({
      path: m.path,
      requires: m.requires,
      functions: m.exports.map((e) => ({
        name: e.name,
        line: e.line,
        params: e.params,
        returns: e.returns,
        writes: e.writes,
        refusals: e.refusals.map((r) => ({ code: r.code, line: r.line })),
        calls: e.calls,
        callers: (map.callers.get(`${m.path}#${e.name}`) || { outside: [], inside: [] }).outside,
        covered: {
          tested: coverage.covered.has(e.name),
          untested: coverage.untested.some((u) => u.module === m.path && u.name === e.name),
          dead: dead.some((f) => f.message.includes(`${e.name},`)),
        },
      })),
    })),
    summary: {
      modules: map.modules.length,
      functions: map.modules.reduce((n, m) => n + m.exports.length, 0),
      calls: map.modules.reduce((n, m) => n + m.exports.reduce((k, e) => k + e.calls.length, 0), 0),
      contradictions: contradictions.length,
      tested: coverage.covered.size,
      deadExports: dead.length,
      untested: coverage.untested.length,
    },
  };
  const rows = [];
  rows.push('# The input and output map', '');
  rows.push('<!-- Generated by `tooling/integrity.mjs --write` from the code in `ingest/chronos-console`. Do not edit by hand. -->', '');
  rows.push(`**${json.summary.modules} modules · ${json.summary.functions} exported functions · ${json.summary.calls} calls mapped · ${json.summary.tested} called by a test · ${json.summary.untested} untested · ${json.summary.deadExports} dead**`, '');
  rows.push('## Modules', '');
  rows.push('| Module | Functions | Tables written | Chain sends | Untested |', '| --- | --- | --- | --- | --- |');
  for (const mod of map.modules) {
    const writes = [...new Set(mod.exports.flatMap((e) => e.writes.tables))];
    const chain = [...new Set(mod.exports.flatMap((e) => e.writes.chain))];
    const untested = coverage.untested.filter((u) => u.module === mod.path).length;
    rows.push(`| \`${mod.path}\` | ${mod.exports.length} | ${writes.length ? writes.map((t) => `\`${t}\``).join(', ') : '—'} | ${chain.length ? chain.join(', ') : '—'} | ${untested || '—'} |`);
  }
  rows.push('', '## Every exported function', '');
  rows.push('| Module | Function | Inputs | Returns | Writes | Refuses | Called by | Test |');
  rows.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const mod of map.modules) {
    for (const exp of mod.exports) {
      const inputs = exp.params.map((p) => `${p.name}${p.default !== null ? ` = ${p.default}` : ''}`).join(', ') || '—';
      const returns = exp.returns.array ? '[] array' : exp.returns.keys.length ? `{ ${exp.returns.keys.join(', ')} }` : '—';
      const writes = [...exp.writes.files, ...exp.writes.tables.map((t) => `table ${t}`), ...exp.writes.chain].join(', ') || '—';
      const refuses = exp.refusals.map((r) => r.code).join(', ') || '—';
      const calledBy = (map.callers.get(`${mod.path}#${exp.name}`) || { outside: [] }).outside.map((c) => c.module).join(', ') || '—';
      const untested = coverage.untested.some((u) => u.module === mod.path && u.name === exp.name);
      rows.push(`| \`${mod.path}\` | \`${exp.name}\` | ${inputs} | ${returns} | ${writes} | ${refuses} | ${calledBy} | ${untested ? '**untested**' : 'called'} |`);
    }
  }
  rows.push('');
  return { json: `${JSON.stringify(json, null, 2)}\n`, md: rows.join('\n') };
}

// ── the CLI ─────────────────────────────────────────────────────────────────────────────────────────────────

export function run({ root = CONSOLE, mapDir = WRAPPER, write = false, liveResult = { ran: false, why: 'not run: pass --live to ask the database (read-only)' } } = {}) {
  const map = analyse(root);
  const allow = allowList();
  const failures = [];
  if (allow.error) failures.push(failure('contradiction', allow.error));
  const coverage = coverageOf(map, allow);
  const dead = deadExportContradictions(map, allow, coverage.covered);
  const contradictions = [
    ...fieldContradictions(map, allow),
    ...tableContradictions(map, allow, schemaOf(root)),
    ...refusalContradictions(map, allow),
    ...docConstantContradictions(root, allow),
  ];
  // The two counts a tree cannot fix in one change are a ratchet: they may fall, never rise. A fixture tree has no
  // budget file, so there every dead export and every untested function is a failure.
  // a fixture tree is judged strictly: the budget belongs to the real tree only
  const budget = mapDir === WRAPPER ? readBudget() : { deadExports: 0, untested: 0 };
  for (const f of dead.slice(budget.deadExports)) failures.push({ ...f, part: 'dead export' });
  for (const u of coverage.untested.slice(budget.untested)) failures.push(failure('coverage', `${u.module}:${u.line} exports ${u.name}, and no test calls it`));
  if (dead.length > budget.deadExports) failures.push(failure('budget', `${dead.length} dead exports, and tooling/integrity-budget.json records ${budget.deadExports}: a new one appeared`));
  if (coverage.untested.length > budget.untested) failures.push(failure('budget', `${coverage.untested.length} untested functions, and tooling/integrity-budget.json records ${budget.untested}: a new one appeared`));
  if (liveResult.ran) contradictions.push(...liveContradictions(map, liveResult));
  const built = artefacts(map, contradictions, coverage, dead);
  const jsonPath = join(mapDir, 'MAP.json');
  const mdPath = join(mapDir, 'MAP.md');
  if (write) {
    writeFileSync(jsonPath, built.json);
    writeFileSync(mdPath, built.md);
  } else {
    for (const [file, text] of [[jsonPath, built.json], [mdPath, built.md]]) {
      if (!existsSync(file)) { failures.push(failure('map', `${relative(mapDir, file)} is missing: run  node tooling/integrity.mjs --write`)); continue; }
      if (read(file) !== text) failures.push(failure('map', `${relative(mapDir, file)} is stale: run  node tooling/integrity.mjs --write`));
    }
  }
  failures.push(...contradictions, ...sealDrift(root), ...configDrift(root));
  return { map, contradictions, dead, coverage, failures, live: liveResult, table: tableOf(map, contradictions, dead, coverage, failures) };
}

function readBudget() {
  if (!existsSync(BUDGET_FILE)) return { deadExports: 0, untested: 0 };
  try {
    const raw = JSON.parse(read(BUDGET_FILE));
    return { deadExports: Number(raw.deadExports) || 0, untested: Number(raw.untested) || 0 };
  } catch { return { deadExports: 0, untested: 0 }; }
}

function tableOf(map, contradictions, dead, coverage, failures) {
  const drift = failures.filter((f) => f.part === 'integrity').length;
  return {
    modules: map.modules.length,
    functions: map.modules.reduce((n, m) => n + m.exports.length, 0),
    calls: map.modules.reduce((n, m) => n + m.exports.reduce((k, e) => k + e.calls.length, 0), 0),
    contradictions: contradictions.length,
    dead: dead.length,
    drift,
    untested: coverage.untested.length,
    stale: failures.filter((f) => f.part === 'map').length,
    passed: failures.length === 0,
  };
}

function print(t) {
  console.log('');
  console.log('  integrity · ingest/chronos-console');
  console.log('  | modules | functions | calls mapped | contradictions | dead exports | drift | untested | verdict |');
  console.log('  | --- | --- | --- | --- | --- | --- | --- | --- |');
  console.log(`  | ${t.modules} | ${t.functions} | ${t.calls} | ${t.contradictions} | ${t.dead} | ${t.drift}${t.stale ? ` (${t.stale} stale)` : ''} | ${t.untested} | ${t.passed ? 'pass' : 'FAIL'} |`);
}

function report(result, live = { ran: false, why: 'not run: pass --live to ask the database (read-only)' }) {
  print(result.table);
  console.log(`  live catalog: ${live.ran ? 'read (read-only)' : live.why}`);
  if (result.failures.length === 0) { console.log('  integrity OK\n'); return; }
  console.error(`\n${result.failures.length} integrity violation(s):`);
  for (const f of result.failures.slice(0, 60)) console.error(`- [${f.part}] ${f.message}`);
  if (result.failures.length > 60) console.error(`- … and ${result.failures.length - 60} more`);
  process.exitCode = 1;
}

function selfTest() {
  const dir = join(HERE, 'integrity-fixtures');
  const cases = existsSync(dir) ? readdirSync(dir).filter((f) => statSync(join(dir, f)).isDirectory()).sort() : [];
  let bad = 0;
  for (const name of cases) {
    const root = join(dir, name, 'tree');
    const spec = join(dir, name, 'fixture.json');
    if (!existsSync(spec)) { console.error(`✗ ${name}: no fixture.json`); bad++; continue; }
    const expect = JSON.parse(read(spec));
    run({ root, mapDir: root, write: true });
    let original;
    let victim;
    if (expect.stale) {
      victim = join(root, expect.stale);
      original = read(victim);
      writeFileSync(victim, `${original}\n// changed after the map was written\n`);
    }
    const result = run({ root, mapDir: root });
    if (victim) writeFileSync(victim, original);
    rmSync(join(root, 'MAP.json'), { force: true });
    rmSync(join(root, 'MAP.md'), { force: true });
    const text = result.failures.map((f) => f.message).join('\n');
    if (expect.not && text.includes(expect.not)) { console.error(`✗ ${name}: \"${expect.not}\" must not be reported: it is used\n${text}`); bad++; }
    else if (expect.fail && !text.includes(expect.fail)) { console.error(`✗ ${name}: expected "${expect.fail}", got ${result.failures.length} failure(s):\n${text}`); bad++; }
    else if (expect.pass && result.failures.length > 0) { console.error(`✗ ${name}: expected a pass, got:\n${text}`); bad++; }
    else console.log(`✓ ${name}`);
  }
  if (cases.length < 5) { console.error(`✗ only ${cases.length} fixtures: the five failure classes are required`); bad++; }
  const real = run({ root: CONSOLE, write: false });
  if (real.failures.length > 0) { console.error('✗ this tree does not pass its own check'); report(real); bad++; }
  else { console.log(`✓ this tree (${real.table.modules} modules, ${real.table.functions} functions)`); print(real.table); }
  if (bad > 0) process.exitCode = 1;
}

const argv = process.argv.slice(2);
if (argv.includes('--self-test')) selfTest();
else if (argv.includes('--live')) liveCatalog({ live: true }).then((live) => report(run({ write: argv.includes('--write'), liveResult: live }), live)).catch((e) => { console.error('integrity live failed: ' + (e && e.message ? e.message : e)); process.exitCode = 1; });
else report(run({ write: argv.includes('--write') }));
