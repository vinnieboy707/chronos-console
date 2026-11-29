'use strict';
// Policy: no hard-coded prices (docs/PRICES.md). Every price, USD conversion and gas price the engine acts on comes
// from a live feed: token and ETH prices from the Aave V3 oracle checked against its Chainlink feeds
// (lib/pricefeed.cjs), gas from eth_gasPrice / the block's base fee, AI cost from OpenRouter's own report.
// This scanner reads lib/, bin/, tui/ and server/ for numeric literals that sit near a price-like name (price, usd,
// gwei, eth) and reports each one. A finding is allowed only when lib/pricepolicy-allow.json names it with a reason:
// a reviewed policy threshold (gas ceiling, staleness limit), a "not priced yet" zero, a unit constant, a provider's
// credit cost, an owner setting's default. test/pricepolicy.test.cjs fails on any finding that is not allowlisted, on
// an allowlist entry that matches nothing, and on an entry with no reason; the release gate runs that test.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIRS = ['lib', 'bin', 'tui', 'server'];
const EXT = /\.(c?js|mjs|ts)$/;
const ALLOW_FILE = path.join(__dirname, 'pricepolicy-allow.json');
// a price-like name: contains price, usd or gwei, or is / starts / ends with eth as its own word part (weth, ethUsd,
// gasEth, EXEC_MIN_GAS_ETH), never ethers, etherscan, ethereum, method …
const isName = (t) => /price|usd|gwei/i.test(t) || /^w?eth$/i.test(t) || /^w?eth[A-Z0-9_]/.test(t) || /[a-z0-9_]W?Eth(?:$|[A-Z0-9_])/.test(t) || /(?:^|_)W?ETH(?:_|$)/.test(t);
const NAME = { test: (s) => (String(s).match(/[A-Za-z_$][\w$]*/g) || []).some(isName) };
// formatting arguments, not values
const FORMAT = /(toFixed|toPrecision|toLocaleString|slice|substring|substr|padStart|padEnd|repeat|FractionDigits\s*:|formatUnits\([^()]*,|parseUnits\([^()]*,)\s*\(?\s*$/;

function walk(dir) {
  const out = []; let ents = [];
  try { ents = fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }); } catch (_) { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) out.push(...walk(p)); } else if (EXT.test(e.name)) out.push(p);
  }
  return out.sort();
}

/**
 * Blank out comments (both copies) and, in the "numbers" copy, every string, template text and regex literal except
 * a string that is just a number ('0.05'): those stay, a quoted price is still a price. Same length as the input.
 */
function lex(src) {
  const code = src.split(''), nums = src.split('');
  const blank = (arr, a, b) => { for (let k = a; k < b; k++) if (arr[k] !== '\n') arr[k] = ' '; };
  let i = 0; const n = src.length; let prev = '';
  const tmpl = []; // template nesting: brace depth per open ${
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (tmpl.length && c === '}' && tmpl[tmpl.length - 1] === 0) { tmpl.pop(); i++; i = template(i); prev = '`'; continue; }
    if (tmpl.length && c === '{') tmpl[tmpl.length - 1]++;
    if (tmpl.length && c === '}') tmpl[tmpl.length - 1]--;
    if (c === '/' && d === '/') { const e = src.indexOf('\n', i); const j = e < 0 ? n : e; blank(code, i, j); blank(nums, i, j); i = j; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); const j = e < 0 ? n : e + 2; blank(code, i, j); blank(nums, i, j); i = j; continue; }
    if (c === "'" || c === '"') {
      let j = i + 1; while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      const body = src.slice(i + 1, j);
      if (!/^-?\d+(\.\d+)?$/.test(body)) blank(nums, i, j + 1);
      i = j + 1; prev = c; continue;
    }
    if (c === '`') { i = template(i + 1); prev = '`'; continue; }
    if (c === '/' && /[(,=:[!&|?{};+\-*%<>~^]$|^$/.test(prev)) {
      // a regex literal
      let j = i + 1, cls = false;
      while (j < n && src[j] !== '\n') { if (src[j] === '\\') { j += 2; continue; } if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false; else if (src[j] === '/' && !cls) break; j++; }
      while (j + 1 < n && /[a-z]/i.test(src[j + 1])) j++;
      blank(nums, i, j + 1); i = j + 1; prev = '/'; continue;
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  function template(k) { // k: just after ` or after the } closing a ${ }: blank text until ` or ${
    let j = k;
    while (j < n) {
      if (src[j] === '\\') { j += 2; continue; }
      if (src[j] === '`') { blank(nums, k, j + 1); return j + 1; }
      if (src[j] === '$' && src[j + 1] === '{') { blank(nums, k, j); tmpl.push(0); return j + 2; }
      j++;
    }
    blank(nums, k, n); return n;
  }
  return { code: code.join(''), nums: nums.join('') };
}

const NUM = /(?<![\w$.])(\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?n?|\.\d+)(?![\w.])/gi;

/**
 * What the literal does, from the operator next to it: arith (operand of * / ** << >> + -: a unit or scale), compare
 * (a bound in < > <= >= === !==), fallback (after || ?? or a ternary ?/: : what is used when the real value is
 * missing), value (assigned, an object field or an argument).
 */
function roleOf(pre, post) {
  const p = pre.replace(/\s+$/, ''), q = post.replace(/^\s+/, '');
  if (/(\*\*|[*/%]|<<|>>)$/.test(p) || /^(\*\*|[*/%]|<<|>>)/.test(q)) return 'arith';
  if (/(\|\||\?\?)$/.test(p) || /^(\|\||\?\?)/.test(q)) return 'fallback';
  if (/(?<![=!<>])(<=?|>=?)$|[=!]==?$/.test(p) || /^(<=?|>=?|[=!]==?)(?!>)/.test(q)) return 'compare';
  if (/[?:]$/.test(p) && /\?[^?:]*$/.test(p.replace(/[?:]$/, '').replace(/\?\?|\?\./g, '') + ' ')) return 'fallback';
  if (/[+-]$/.test(p) || /^[+-](?!>)/.test(q)) return 'arith';
  return 'value';
}

/** every price-looking literal in one source text → [{ line, col, value, text }] */
function scanText(src) {
  const { code, nums } = lex(src);
  const lines = code.split('\n'), nlines = nums.split('\n');
  const out = [];
  for (let li = 0; li < lines.length; li++) {
    const L = lines[li], N = nlines[li];
    for (const m of N.matchAll(NUM)) {
      const at = m.index; const end = at + m[1].length;
      if (FORMAT.test(N.slice(Math.max(0, at - 40), at))) continue;
      if (/\[\s*$/.test(N.slice(0, at)) && /^\s*\]/.test(N.slice(end))) continue; // an index, x[0]
      // the name this literal belongs to: the nearest name or string on its left (a setting's key for its min / max /
      // default), and for a unit or bound the name it multiplies or is compared with on its right
      const leftTok = (L.slice(0, at).replace(/['"]$/, '').match(/([A-Za-z_$][\w$]*|'[^'\n]*'|"[^"\n]*")[^A-Za-z_$'"]*$/) || [])[1] || '';
      let owner = leftTok;
      if (/^(min|max|def|suggest|default|lo|hi)$/.test(leftTok)) owner = (L.slice(0, at).match(/key:\s*'([^']+)'[^{}]*$/) || [])[1] || leftTok;
      const rightChain = (L.slice(end).match(/^[^A-Za-z_$'"]*?([A-Za-z_$][\w$.]*)/) || [])[1] || '';
      const role = roleOf(N.slice(0, at), N.slice(end));
      const named = isName(owner.replace(/^['"]|['"]$/g, '').replace(/^eth_[a-z]\w*$/, '')) || ((role === 'arith' || role === 'compare') && rightChain.split('.').some(isName));
      if (!named) continue;
      out.push({ line: li + 1, col: at + 1, value: m[1], role, name: owner || rightChain, text: L.trim().slice(0, 400) });
    }
  }
  return out;
}

/** every finding in the shipped code → [{ file, line, value, text }] */
function scan(root = ROOT) {
  const out = [];
  for (const d of DIRS) for (const f of walk(d)) {
    if (path.resolve(root, f) === __filename) continue; // this file describes the policy
    for (const x of scanText(fs.readFileSync(path.join(root, f), 'utf8'))) out.push({ file: f.split(path.sep).join('/'), ...x });
  }
  return out;
}

function loadAllow(file = ALLOW_FILE) { return JSON.parse(fs.readFileSync(file, 'utf8')).allow; }

/**
 * does an allowlist entry cover a finding? entry: { file ('*' = any), value (regex on the whole literal), role (arith |
 * compare | fallback | value), name (regex on the whole name it belongs to), near (regex on the line), reason }
 */
function covers(e, f) {
  if (e.file !== '*' && e.file !== f.file) return false;
  if (e.value !== undefined && !new RegExp(`^(?:${e.value})$`).test(f.value)) return false;
  if (e.role !== undefined && e.role !== f.role) return false;
  if (e.name !== undefined && !new RegExp(`^(?:${e.name})$`).test(String(f.name).replace(/^['"]|['"]$/g, ''))) return false;
  if (e.near !== undefined && !new RegExp(e.near).test(f.text)) return false;
  return true;
}

/** → { findings, unallowed, unused (entries that match nothing), noReason } */
function audit({ root = ROOT, allow = loadAllow() } = {}) {
  const findings = scan(root);
  const unallowed = findings.filter((f) => !allow.some((e) => covers(e, f)));
  const unused = allow.filter((e) => !findings.some((f) => covers(e, f)));
  const noReason = allow.filter((e) => !e.reason || String(e.reason).trim().length < 12);
  return { findings, unallowed, unused, noReason };
}

module.exports = { scan, scanText, lex, roleOf, audit, covers, loadAllow, NAME, DIRS, ALLOW_FILE };
