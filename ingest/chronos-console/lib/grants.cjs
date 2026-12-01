'use strict';
// What server/schema.sql promises about privileges and what the deployed database actually does: every table and every
// view the schema creates is revoked from anon, so a signed-out visitor can read none of it. `chronos verify-real`
// (portal-grants) asks the live project one relation at a time; the release gate never does — it needs the live
// database and a network — the credential-free half (does the schema revoke every relation it creates?) is asserted by
// test/realcheck.test.cjs, which the gate runs.
const fs = require('fs');
const path = require('path');

const SCHEMA = path.join(__dirname, '..', 'server', 'schema.sql');

/** what server/schema.sql declares: every table and view it creates, and whether a revoke (or a later grant) leaves anon out */
function expected(sql = fs.readFileSync(SCHEMA, 'utf8')) {
  const rel = new Map();
  const ensure = (name, kind) => { if (!rel.has(name)) rel.set(name, { name, kind, anonOpen: null }); return rel.get(name); };
  // comments go first: they are prose (some of them hold a semicolon), and half a comment line left in front of a
  // statement hides the `create` or `revoke` it belongs to
  const clean = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  for (const st of clean.split(';')) {
    const s = st.trim();
    const created = s.match(/^create (table|or replace view) public\.(\w+)/i);
    if (created) { ensure(created[2], /^table$/i.test(created[1]) ? 'table' : 'view'); continue; }
    if (!/^(revoke|grant)\b/i.test(s) || / on function /i.test(s)) continue; // a function's rights are not a relation's
    const roles = (s.match(/ (?:from|to) ([^;]+)$/) || [, ''])[1];
    if (!/\banon\b/i.test(roles)) continue;
    for (const m of s.matchAll(/public\.(\w+)/g)) {
      const r = rel.get(m[1]);
      if (r) r.anonOpen = /^grant/i.test(s); // in statement order: a revoke closes anon, a later grant to anon opens it
    }
  }
  return { relations: [...rel.values()] };
}

/** asks the deployed database what a signed-out visitor gets from each relation → [{ name, live, why }] */
async function probe({ url, key, fetchImpl = fetch, relations, timeoutMs = 10000 }) {
  const base = String(url).replace(/\/+$/, '');
  const rows = [];
  for (const r of relations) {
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${base}/rest/v1/${r.name}?select=*&limit=1`, { headers: { apikey: key }, signal: ac.signal });
      const body = await res.text(); let j = null; try { j = JSON.parse(body); } catch (_) { /* not json */ }
      const why = String((j && j.message) || body.slice(0, 60)).trim();
      if (res.status === 200 && Array.isArray(j)) rows.push({ name: r.name, live: j.length ? 'open' : 'empty', why: j.length ? `${j.length} row(s) came back` : 'no rows came back, but anon may still select' });
      else if (/PGRST205|42P01|does not exist/i.test(body)) rows.push({ name: r.name, live: 'missing', why });
      else if ((res.status === 401 || res.status === 403) && /42501|permission denied/i.test(body)) rows.push({ name: r.name, live: 'closed', why: '' });
      else if (res.status === 401 || res.status === 403) rows.push({ name: r.name, live: 'refused', why: `the key was refused (HTTP ${res.status}${why ? ': ' + why : ''})` });
      else rows.push({ name: r.name, live: 'error', why: `HTTP ${res.status}` });
    } catch (e) { rows.push({ name: r.name, live: 'error', why: e.name === 'AbortError' ? 'timed out' : 'not reachable' }); }
    finally { clearTimeout(timer); }
  }
  return rows;
}

/** what differs between the schema's promise and the deployed database; a relation that could not be asked is unknown, never a pass */
function differences(exp, rows) {
  const live = new Map(rows.map((r) => [r.name, r]));
  const out = { neverRevoked: [], readable: [], rows: [], missing: [], unknown: [], relations: exp.relations.length };
  for (const r of exp.relations) {
    if (r.anonOpen !== false) { out.neverRevoked.push(`${r.name} (${r.kind})`); continue; }
    const l = live.get(r.name) || { live: 'error', why: 'not asked' };
    if (l.live === 'open') { out.readable.push(r.name); out.rows.push(r.name); } // rows came back: a real leak
    else if (l.live === 'empty') out.readable.push(r.name); // no rows yet, but anon may still select: the grant is there
    else if (l.live === 'missing') out.missing.push(r.name);
    else if (l.live !== 'closed') out.unknown.push(`${r.name}: ${l.why || l.live}`);
  }
  return out;
}

/** the differences as the lines a person reads: what is wrong, which relations, and the command that fixes it */
function report(d) {
  const lines = [];
  if (d.neverRevoked.length) lines.push(`server/schema.sql creates ${d.neverRevoked.join(', ')} and never revokes anon on ${d.neverRevoked.length === 1 ? 'it' : 'them'}`);
  if (d.readable.length) {
    const rows = d.rows.length ? `, and ${d.rows.length} of them return rows now (${d.rows.join(', ')})` : ' (no rows came back, so nothing leaks yet, but the grant is there)';
    lines.push(`a signed-out visitor may still select ${d.readable.length} of the ${d.relations} relations server/schema.sql revokes${rows}: run the revoke from server/schema.sql on the deployed database, then chronos verify-real`);
  }
  if (d.missing.length) lines.push(`the deployed database has no such table or view: ${d.missing.join(', ')}: apply server/schema.sql, then chronos verify-real`);
  if (d.unknown.length) lines.push(`could not be asked: ${d.unknown.join('; ')}`);
  return lines;
}

/** the grants check on the engine's own timer: the release gate cannot ask a live project, and the daily real checks
 *  wait for the VP, so a grant that outlives server/schema.sql is caught by the engine, not by whoever runs them */
function watch({ runCheck, send, log = () => {}, everyMs = 60 * 60 * 1000, ready = () => true, now = () => Date.now() }) {
  let last = null;
  return async function tick() {
    if (!ready()) return null; // a warm backup or an unpaired engine does not ask
    const t = now();
    if (last !== null && t - last < everyMs) return null;
    last = t;
    let r;
    try { r = await runCheck(); } catch (e) { r = { status: 'not run', detail: String((e && e.message) || e) }; }
    if (r.status === 'fail') { try { await send({ status: r.status, detail: r.detail }); } catch (_) { /* the next tick asks again */ } }
    if (r.status !== 'pass') log(`grants: ${r.status} · ${String(r.detail).slice(0, 200)}`);
    return r;
  };
}

module.exports = { expected, probe, differences, report, watch, SCHEMA };
