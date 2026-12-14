import { authentic, out, service } from './auth.ts';
// Your private portal page and its API: chat with your personal agent, live status, your team, pending approvals.
//   Browser (same origin, a passcode session):
//     GET  /portal                the page (one file, no third-party script; CSP with a per-response nonce)
//     GET  /portal/api/health     { ok, passcode_set } (no session needed; nothing private)
//     POST /portal/api/login      { passcode } → HttpOnly Secure SameSite=Strict cookie (2 h). The passcode is checked
//                                 against the salted PBKDF2-SHA256 hash your engine stored (constant-time compare);
//                                 5 wrong ones from one address, or 20 from anywhere, in 15 min → locked 15 min.
//     POST /portal/api/logout     ends this session
//     GET  /portal/api/state      engines (heartbeats), mode, version, last alerts, pending approvals, your team
//     GET  /portal/api/chat?thread=main   the last 50 messages of a thread
//     POST /portal/api/chat       { text, thread } → a new message for your agent (60 per 10 min at most)
//     POST /portal/api/decide     { ref, decision: approved | denied } → the same approvals row the decisions function
//                                 hands to the engine (pending and unexpired only; the action itself stays on the engine)
//     Every POST needs x-chronos-portal: 1 and a JSON body: a page on another site cannot send one.
//   Engine (signed by an approved device, auth.ts; only your acting primary polls):
//     { op: 'set_passcode', salt, hash, iterations }   stores the hash (never a passcode) and signs every browser out
//     { op: 'chat_pending' }    → { messages, active }  claims new messages (and ones a crashed engine left 2 min)
//     { op: 'chat_reply', id, reply, agent, spawned, proposals }   the agent's answer to message id
//     { op: 'ping' }            → { ok, passcode_set }  (chronos verify-real)
// No API key, service-role key or secret is ever sent to the page.
const enc = new TextEncoder();
const SESSION_MS = 2 * 3600_000;
const COOKIE = '__Host-chronos_portal';
const FAIL_WINDOW_MS = 15 * 60_000, FAIL_PER_IP = 5, FAIL_ALL = 20;
const ACTIVE_MS = 120_000, STALE_TAKEN_MS = 120_000;
const THREAD = /^[a-z0-9_-]{1,40}$/;
const REF = /^[0-9a-f]{32}$/;

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const b64d = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (u: Uint8Array) => b64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hex = (u: Uint8Array) => [...u].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256hex = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s))));
/** constant-time: every byte is compared, whatever the first difference */
export function same(a: Uint8Array, b: Uint8Array): boolean {
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return d === 0;
}
async function pbkdf2(pass: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, k, 256));
}
const decodes = (s: unknown, min: number, max: number) => { try { const n = typeof s === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(s) ? b64d(s).length : -1; return n >= min && n <= max; } catch { return false; } };

const SECURITY: Record<string, string> = {
  'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=31536000', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};
const json = (status: number, body: unknown, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'content-security-policy': "default-src 'none'; frame-ancestors 'none'", ...SECURITY, ...extra } });
const CLEAR = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
const tokenOf = (req: Request) => { const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)__Host-chronos_portal=([A-Za-z0-9_-]{43})(?:;|$)/); return m ? m[1] : null; };
const ipOf = (req: Request) => (req.headers.get('x-forwarded-for') || req.headers.get('cf-connecting-ip') || 'unknown').split(',')[0].trim().slice(0, 64);
const DB_DOWN = 'your database did not answer: try again in a minute (chronos verify-real checks the portal)';

/** the session behind the cookie, or the Response to send (signed out / expired) */
async function session(req: Request, db: any): Promise<{ hash: string } | Response> {
  const tok = tokenOf(req);
  if (!tok) return json(401, { error: 'signed out: enter your passcode', signin: true });
  const hash = await sha256hex(tok);
  const { data, error } = await db.from('portal_sessions').select('token_hash,expires_at,last_seen').eq('token_hash', hash).maybeSingle();
  if (error) return json(503, { error: DB_DOWN });
  if (!data || !(Date.parse(data.expires_at) > Date.now())) {
    if (data) await db.from('portal_sessions').delete().eq('token_hash', hash);
    return json(401, { error: data ? 'signed out: your session ended after 2 hours, enter your passcode again' : 'signed out: enter your passcode', signin: true }, { 'set-cookie': CLEAR });
  }
  if (Date.now() - Date.parse(data.last_seen) > 30_000) await db.from('portal_sessions').update({ last_seen: new Date().toISOString() }).eq('token_hash', hash);
  return { hash };
}

async function login(req: Request, db: any): Promise<Response> {
  const ipHash = (await sha256hex('chronos-portal:' + ipOf(req))).slice(0, 32);
  const since = new Date(Date.now() - FAIL_WINDOW_MS).toISOString();
  await db.from('portal_failures').delete().lt('ts', since);
  const { data: fails, error: fe } = await db.from('portal_failures').select('ip_hash').gte('ts', since).limit(500);
  if (fe) return json(503, { error: DB_DOWN });
  const mine = (fails || []).filter((f: any) => f.ip_hash === ipHash).length;
  if (mine >= FAIL_PER_IP || (fails || []).length >= FAIL_ALL) return json(429, { error: 'too many wrong passcodes: wait 15 minutes. Termux still reaches your agent: chronos chat' }, { 'retry-after': '900' });
  let b: any; try { b = JSON.parse(await req.text()); } catch { return json(400, { error: 'bad json' }); }
  const pass = typeof b?.passcode === 'string' ? b.passcode : '';
  if (!pass || pass.length > 256) return json(400, { error: 'enter your passcode' });
  const { data: a, error: ae } = await db.from('portal_auth').select('salt,hash,iterations').eq('id', 1).maybeSingle();
  if (ae) return json(503, { error: DB_DOWN });
  if (!a || !Number.isInteger(a.iterations) || a.iterations < 100_000 || a.iterations > 2_000_000) return json(503, { error: 'no passcode set yet: on your primary device run chronos set CHRONOS_PORTAL_PASSCODE (the engine sends only its salted hash)' });
  const got = await pbkdf2(pass, b64d(a.salt), a.iterations);
  if (!same(got, b64d(a.hash))) {
    await db.from('portal_failures').insert({ ip_hash: ipHash });
    return json(401, { error: 'wrong passcode', left: Math.max(0, FAIL_PER_IP - mine - 1) });
  }
  const tok = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const now = new Date(); const expires = new Date(now.getTime() + SESSION_MS).toISOString();
  await db.from('portal_sessions').delete().lt('expires_at', now.toISOString());
  const { error: se } = await db.from('portal_sessions').insert({ token_hash: await sha256hex(tok), expires_at: expires, last_seen: now.toISOString() });
  if (se) return json(503, { error: DB_DOWN });
  await db.from('portal_failures').delete().eq('ip_hash', ipHash);
  return json(200, { ok: true, expires_at: expires }, { 'set-cookie': `${COOKIE}=${tok}; Path=/; Max-Age=${SESSION_MS / 1000}; HttpOnly; Secure; SameSite=Strict` });
}

async function state(db: any): Promise<Response> {
  const iso = new Date().toISOString();
  const [hb, alerts, approvals] = await Promise.all([
    db.from('heartbeats').select('service,ts,mode,version,detail').gte('ts', new Date(Date.now() - 7 * 86400_000).toISOString()).order('ts', { ascending: false }).limit(20),
    db.from('reports').select('id,ts,title,critical').eq('kind', 'alert').order('ts', { ascending: false }).limit(10),
    db.from('approvals').select('ref,agent,kind,title,detail,created_at,expires_at').eq('status', 'pending').gt('expires_at', iso).order('created_at', { ascending: false }).limit(20),
  ]);
  if (hb.error || alerts.error || approvals.error) return json(503, { error: DB_DOWN });
  const engines = (hb.data || []).map((h: any) => {
    const d = h.detail || {};
    return { service: h.service, ts: h.ts, mode: h.mode, version: h.version, role: d.role || null, acting: d.acting || null, paused: !!d.paused, error: d.error || null, lastScanAt: d.lastScanAt || null, chat: d.chat ? d.chat.portal || null : null, team: Array.isArray(d.team) ? d.team.slice(0, 30) : null };
  });
  const lead = engines.find((e: any) => e.acting === 'primary' && e.team) || engines.find((e: any) => e.team);
  return json(200, { ok: true, at: iso, engines: engines.map(({ team: _team, ...e }: any) => e), team: lead ? lead.team : [], alerts: alerts.data || [], approvals: (approvals.data || []).filter((x: any) => x.ref) });
}

async function browser(req: Request, sub: string): Promise<Response> {
  const db = service();
  if (req.method === 'GET' && sub === '/api/health') {
    const { data, error } = await db.from('portal_auth').select('id').eq('id', 1).maybeSingle();
    return error ? json(503, { error: DB_DOWN }) : json(200, { ok: true, passcode_set: !!data });
  }
  if (req.method === 'POST') {
    // a page on another site can send neither this header nor a JSON body without a preflight this function never allows
    if (req.headers.get('x-chronos-portal') !== '1' || !/^application\/json\b/.test(req.headers.get('content-type') || '')) return json(403, { error: 'refused: not sent by your portal page' });
    if (sub === '/api/login') return login(req, db);
  }
  const s = await session(req, db);
  if (s instanceof Response) return s;
  if (req.method === 'POST' && sub === '/api/logout') { await db.from('portal_sessions').delete().eq('token_hash', s.hash); return json(200, { ok: true }, { 'set-cookie': CLEAR }); }
  if (req.method === 'GET' && sub === '/api/state') return state(db);
  if (req.method === 'GET' && sub === '/api/chat') {
    const thread = new URL(req.url).searchParams.get('thread') || 'main';
    if (!THREAD.test(thread)) return json(400, { error: 'thread: 1-40 of a-z 0-9 _ -' });
    const { data, error } = await db.from('agent_chat').select('id,ts,thread,role,text,agent,status,reply_to,detail').eq('thread', thread).order('id', { ascending: false }).limit(50);
    if (error) return json(503, { error: DB_DOWN });
    return json(200, { ok: true, thread, messages: (data || []).reverse() });
  }
  if (req.method === 'POST' && (sub === '/api/chat' || sub === '/api/decide')) {
    let b: any; try { b = JSON.parse(await req.text()); } catch { return json(400, { error: 'bad json' }); }
    if (sub === '/api/chat') {
      const text = typeof b?.text === 'string' ? b.text.trim() : ''; const thread = b?.thread === undefined ? 'main' : b.thread;
      if (!text || text.length > 4000) return json(400, { error: 'a message is 1 to 4000 characters' });
      if (typeof thread !== 'string' || !THREAD.test(thread)) return json(400, { error: 'thread: 1-40 of a-z 0-9 _ -' });
      const { data: recent, error: re } = await db.from('agent_chat').select('id').eq('role', 'owner').gte('ts', new Date(Date.now() - 600_000).toISOString()).limit(100);
      if (re) return json(503, { error: DB_DOWN });
      if ((recent || []).length >= 60) return json(429, { error: '60 messages in 10 minutes: wait a little (this keeps a stuck page from spending your AI budget)' });
      const { data, error } = await db.from('agent_chat').insert({ thread, role: 'owner', text, status: 'new' }).select('id');
      if (error) return json(503, { error: DB_DOWN });
      return json(200, { ok: true, id: data && data[0] ? data[0].id : null });
    }
    const ref = String(b?.ref || ''), decision = String(b?.decision || '');
    if (!REF.test(ref) || !['approved', 'denied'].includes(decision)) return json(400, { error: 'ref and decision (approved or denied) needed' });
    const iso = new Date().toISOString();
    const { data, error } = await db.from('approvals').update({ status: decision, decided_at: iso }).eq('ref', ref).eq('status', 'pending').gt('expires_at', iso).select('ref');
    if (error) return json(503, { error: DB_DOWN });
    if (!data || !data.length) return json(409, { error: 'already decided or expired: nothing changed' });
    return json(200, { ok: true, ref, decision, note: 'your engine applies it within a minute and records the result' });
  }
  return json(404, { error: 'no such page' });
}

async function engine(req: Request): Promise<Response> {
  const a = await authentic(req, 50_000);
  if (a instanceof Response) return a;
  let b: any; try { b = JSON.parse(a.raw); } catch { return out(400, { error: 'bad json' }); }
  const db = service(); const now = Date.now(); const iso = new Date(now).toISOString();
  if (b?.op === 'ping') {
    const [c, p] = await Promise.all([db.from('agent_chat').select('id').limit(1), db.from('portal_auth').select('id').eq('id', 1).maybeSingle()]);
    if (c.error || p.error) return out(422, { error: (c.error || p.error).message });
    return out(200, { ok: true, passcode_set: !!p.data });
  }
  if (b?.op === 'set_passcode') {
    if (!decodes(b.salt, 16, 64) || !decodes(b.hash, 32, 32) || !Number.isInteger(b.iterations) || b.iterations < 100_000 || b.iterations > 2_000_000) return out(400, { error: 'salt (16-64 bytes), hash (32 bytes) and iterations (100000-2000000) needed' });
    const { error } = await db.from('portal_auth').upsert({ id: 1, salt: b.salt, hash: b.hash, iterations: b.iterations, set_at: iso, set_by: a.device }, { onConflict: 'id' });
    if (error) return out(422, { error: error.message });
    await db.from('portal_sessions').delete().neq('token_hash', ''); // a new passcode signs every browser out
    return out(200, { ok: true });
  }
  if (b?.op === 'chat_pending') {
    const claim = { status: 'taken', taken_by: a.device, taken_at: iso };
    const [fresh, stale, act] = await Promise.all([
      db.from('agent_chat').update(claim).eq('role', 'owner').eq('status', 'new').select('id,ts,thread,text'),
      db.from('agent_chat').update(claim).eq('role', 'owner').eq('status', 'taken').lt('taken_at', new Date(now - STALE_TAKEN_MS).toISOString()).select('id,ts,thread,text'),
      db.from('portal_sessions').select('token_hash').gt('last_seen', new Date(now - ACTIVE_MS).toISOString()).gt('expires_at', iso).limit(1),
    ]);
    const err = [fresh, stale, act].find((r: any) => r.error);
    if (err) return out(422, { error: err.error.message });
    const messages = [...(fresh.data || []), ...(stale.data || [])].sort((x: any, y: any) => x.id - y.id).slice(0, 20);
    return out(200, { ok: true, messages, active: (act.data || []).length > 0 });
  }
  if (b?.op === 'chat_reply') {
    const strs = (x: unknown) => Array.isArray(x) && x.length <= 20 && x.every((s) => typeof s === 'string' && s.length <= 300);
    if (!Number.isInteger(b.id) || b.id < 1 || typeof b.reply !== 'string' || b.reply.length > 8000 || typeof b.agent !== 'string' || b.agent.length < 1 || b.agent.length > 64 || !strs(b.spawned ?? []) || !strs(b.proposals ?? [])) return out(400, { error: 'bad reply' });
    const { data: q, error: qe } = await db.from('agent_chat').select('id,thread,role').eq('id', b.id).maybeSingle();
    if (qe) return out(422, { error: qe.message });
    if (!q || q.role !== 'owner') return out(404, { error: 'no such message' });
    const { error } = await db.from('agent_chat').insert({ thread: q.thread, role: 'agent', text: b.reply || '(no answer)', agent: b.agent, status: 'reply', reply_to: q.id, detail: { spawned: b.spawned ?? [], proposals: b.proposals ?? [] } });
    if (error) return out(422, { error: error.message });
    await db.from('agent_chat').update({ status: 'answered' }).eq('id', q.id);
    return out(200, { ok: true });
  }
  return out(400, { error: 'op must be ping, set_passcode, chat_pending or chat_reply' });
}

function page(): Response {
  const nonce = b64(crypto.getRandomValues(new Uint8Array(16)));
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
  return new Response(PAGE.split('{{NONCE}}').join(nonce), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp, ...SECURITY } });
}

export async function handle(req: Request): Promise<Response> {
  try {
    if (req.headers.get('x-device-pub')) return await engine(req);
    const sub = new URL(req.url).pathname.replace(/^.*?\/portal(?=\/|$)/, '').replace(/\/+$/, '') || '/';
    if (req.method === 'GET' && sub === '/') return page();
    if (sub.startsWith('/api/')) return await browser(req, sub);
    return json(404, { error: 'no such page' });
  } catch (_) { return json(500, { error: 'the portal function failed: see your Supabase function logs' }); }
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><title>Chronos · your agent</title>
<style nonce="{{NONCE}}">
:root{--bg:#0b1220;--card:#121b2e;--line:#22304d;--fg:#e6edf7;--dim:#8da2c0;--acc:#5eead4;--warn:#fbbf24;--bad:#f87171;--ok:#34d399}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
header{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);padding:10px 12px;display:flex;align-items:center;gap:8px;z-index:2}
header b{letter-spacing:.06em}header .sp{flex:1}button{font:inherit;color:var(--bg);background:var(--acc);border:0;border-radius:8px;padding:9px 14px;min-height:40px}
button.ghost{background:transparent;color:var(--dim);border:1px solid var(--line)}button.deny{background:var(--bad)}button:disabled{opacity:.5}
nav{display:flex;border-bottom:1px solid var(--line)}nav button{flex:1;border-radius:0;background:transparent;color:var(--dim);border-bottom:2px solid transparent}
nav button.on{color:var(--fg);border-bottom-color:var(--acc)}main{padding:12px;max-width:760px;margin:0 auto}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px;margin:0 0 10px}.dim{color:var(--dim);font-size:13px}
.hidden{display:none}input,textarea{font:inherit;width:100%;color:var(--fg);background:#0e1728;border:1px solid var(--line);border-radius:8px;padding:10px}
textarea{min-height:64px;resize:vertical}.row{display:flex;gap:8px;align-items:center;margin-top:8px}.row>*{flex:1}
.msg{padding:9px 11px;border-radius:12px;margin:6px 0;max-width:92%;white-space:pre-wrap;word-wrap:break-word}
.me{background:#1d3557;margin-left:auto}.ag{background:var(--card);border:1px solid var(--line)}.err{color:var(--bad)}
.tag{display:inline-block;font-size:12px;padding:1px 7px;border-radius:99px;border:1px solid var(--line);color:var(--dim);margin-right:4px}
.ok{color:var(--ok)}.warn{color:var(--warn)}.bad{color:var(--bad)}#log{min-height:40vh}
</style></head><body>
<header><b>◆ CHRONOS</b><span class="dim">your agent</span><span class="sp"></span><button id="out" class="ghost hidden">Sign out</button></header>
<section id="signin" class="hidden"><main><div class="card"><p>Enter your portal passcode.</p>
<input id="pass" type="password" autocomplete="current-password" aria-label="passcode">
<div class="row"><button id="go">Sign in</button></div><p id="signmsg" class="dim"></p>
<p class="dim">Set or change it on your primary device: chronos set CHRONOS_PORTAL_PASSCODE. From Termux you can always use: chronos chat</p></div></main></section>
<section id="app" class="hidden">
<nav><button data-tab="chat" class="on">Chat</button><button data-tab="status">Status</button><button data-tab="approvals">Approvals</button><button data-tab="team">Team</button></nav>
<main>
<div id="tab-chat"><div class="row"><input id="thread" value="main" aria-label="thread" maxlength="40"><button id="switch" class="ghost">Thread</button></div>
<div id="log"></div><textarea id="text" maxlength="4000" placeholder="Ask your agent… (how do I…, what is…, why…)"></textarea>
<div class="row"><button id="send">Send</button></div><p id="chatmsg" class="dim"></p></div>
<div id="tab-status" class="hidden"><div id="engines"></div><h3>Last alerts</h3><div id="alerts"></div></div>
<div id="tab-approvals" class="hidden"><p class="dim">Each approval carries only a reference: the change itself waits on your engine, which applies it within a minute.</p><div id="approvals"></div></div>
<div id="tab-team" class="hidden"><div id="team"></div></div>
</main></section>
<script nonce="{{NONCE}}">
(function () {
  var base = location.pathname.replace(/\\/+$/, '');
  var $ = function (id) { return document.getElementById(id); };
  var el = function (tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = String(text); return e; };
  var ago = function (iso) { var s = (Date.now() - Date.parse(iso)) / 1000; if (!(s >= 0)) return '?'; return s < 120 ? Math.round(s) + ' s ago' : s < 7200 ? Math.round(s / 60) + ' min ago' : (s / 3600).toFixed(1) + ' h ago'; };
  var signedIn = false, lastChat = '', tab = 'chat', thread = 'main';
  function show(signin, why) {
    signedIn = !signin; $('signin').classList.toggle('hidden', !signin); $('app').classList.toggle('hidden', signin); $('out').classList.toggle('hidden', signin);
    if (signin) { $('signmsg').textContent = why || ''; $('pass').focus(); }
  }
  function api(path, body) {
    var o = { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: body ? { 'content-type': 'application/json', 'x-chronos-portal': '1' } : {} };
    if (body) o.body = JSON.stringify(body);
    return fetch(base + path, Object.assign({ signal: AbortSignal.timeout(30000) }, o)).then(function (r) { // a stalled request gives up after 30 s
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401 && j.signin) { show(true, j.error); throw new Error(j.error); }
        if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
        return j;
      });
    });
  }
  $('go').onclick = function () {
    $('go').disabled = true;
    api('/api/login', { passcode: $('pass').value }).then(function () { $('pass').value = ''; show(false); refresh(); })
      .catch(function (e) { $('signmsg').textContent = e.message; }).then(function () { $('go').disabled = false; });
  };
  $('pass').onkeydown = function (e) { if (e.key === 'Enter') $('go').click(); };
  $('out').onclick = function () { api('/api/logout', {}).catch(function () {}).then(function () { show(true, 'signed out'); }); };
  Array.prototype.forEach.call(document.querySelectorAll('nav button'), function (b) {
    b.onclick = function () { tab = b.getAttribute('data-tab'); Array.prototype.forEach.call(document.querySelectorAll('nav button'), function (x) { x.classList.toggle('on', x === b); });
      ['chat', 'status', 'approvals', 'team'].forEach(function (t) { $('tab-' + t).classList.toggle('hidden', t !== tab); }); refresh(); };
  });
  $('switch').onclick = function () { var t = $('thread').value.trim(); if (!/^[a-z0-9_-]{1,40}$/.test(t)) { $('chatmsg').textContent = 'a thread name is 1-40 of a-z 0-9 _ -'; return; } thread = t; lastChat = ''; loadChat(); };
  $('send').onclick = function () {
    var t = $('text').value.trim(); if (!t) return; $('send').disabled = true;
    api('/api/chat', { text: t, thread: thread }).then(function () { $('text').value = ''; $('chatmsg').textContent = 'sent: your engine picks it up within seconds'; loadChat(); })
      .catch(function (e) { $('chatmsg').textContent = e.message; }).then(function () { $('send').disabled = false; });
  };
  function loadChat() {
    return api('/api/chat?thread=' + encodeURIComponent(thread)).then(function (j) {
      var key = JSON.stringify(j.messages); if (key === lastChat) return; lastChat = key;
      var log = $('log'); log.textContent = '';
      if (!j.messages.length) log.appendChild(el('p', 'dim', 'No messages in thread ' + thread + ' yet. Ask anything about Chronos.'));
      j.messages.forEach(function (m) {
        var d = el('div', 'msg ' + (m.role === 'owner' ? 'me' : 'ag'), m.text);
        if (m.role === 'owner' && m.status !== 'answered') d.appendChild(el('div', 'dim', m.status === 'new' ? 'waiting for your engine…' : m.status === 'taken' ? 'thinking…' : m.status));
        if (m.role === 'agent') { d.insertBefore(el('div', 'dim', m.agent || 'agent'), d.firstChild);
          var x = m.detail || {}; if (x.proposals && x.proposals.length) d.appendChild(el('div', 'warn', 'waiting for your approval: ' + x.proposals.join('; ')));
          if (x.spawned && x.spawned.length) d.appendChild(el('div', 'dim', 'started: ' + x.spawned.join(', '))); }
        log.appendChild(d);
      });
      log.lastChild.scrollIntoView({ block: 'end' });
    });
  }
  function loadState() {
    return api('/api/state').then(function (j) {
      var en = $('engines'); en.textContent = '';
      if (!j.engines.length) en.appendChild(el('p', 'dim', 'No engine has reported in 7 days: open Termux (chronos phone).'));
      j.engines.forEach(function (e) {
        var c = el('div', 'card'); var stale = Date.now() - Date.parse(e.ts) > 15 * 60000;
        c.appendChild(el('b', '', e.service)); c.appendChild(el('div', stale ? 'bad' : 'ok', (stale ? 'silent · last beat ' : 'beat ') + ago(e.ts)));
        var t = el('div'); [e.mode || '?', 'v' + (e.version || '?'), (e.role || 'primary') + (e.acting && e.acting !== e.role ? ' (acting ' + e.acting + ')' : ''), e.paused ? 'paused' : ''].forEach(function (x) { if (x) t.appendChild(el('span', 'tag', x)); });
        c.appendChild(t); if (e.lastScanAt) c.appendChild(el('div', 'dim', 'last scan ' + ago(e.lastScanAt)));
        if (e.error) c.appendChild(el('div', 'err', e.error)); if (e.chat) c.appendChild(el('div', 'dim', 'portal chat: ' + e.chat));
        en.appendChild(c);
      });
      var al = $('alerts'); al.textContent = ''; if (!j.alerts.length) al.appendChild(el('p', 'dim', 'none'));
      j.alerts.forEach(function (a) { var c = el('div', 'card'); c.appendChild(el('div', a.critical ? 'bad' : '', a.title)); c.appendChild(el('div', 'dim', ago(a.ts))); al.appendChild(c); });
      var ap = $('approvals'); ap.textContent = ''; if (!j.approvals.length) ap.appendChild(el('p', 'dim', 'Nothing waits for you.'));
      j.approvals.forEach(function (a) {
        var c = el('div', 'card'); c.appendChild(el('b', '', a.title));
        var t = el('div'); [a.agent, a.kind, 'expires ' + new Date(a.expires_at).toLocaleString()].forEach(function (x) { t.appendChild(el('span', 'tag', x)); }); c.appendChild(t);
        var d = a.detail || {}; Object.keys(d).forEach(function (k) { c.appendChild(el('div', 'dim', k + ': ' + (typeof d[k] === 'string' ? d[k] : JSON.stringify(d[k])))); });
        var r = el('div', 'row'); var yes = el('button', '', 'Approve'); var no = el('button', 'deny', 'Deny');
        var decide = function (v) { if (!confirm((v === 'approved' ? 'Approve' : 'Deny') + ': ' + a.title + '?')) return; yes.disabled = no.disabled = true;
          api('/api/decide', { ref: a.ref, decision: v }).then(function (x) { c.appendChild(el('div', 'ok', v + ' · ' + x.note)); }).catch(function (e) { c.appendChild(el('div', 'err', e.message)); yes.disabled = no.disabled = false; }); };
        yes.onclick = function () { decide('approved'); }; no.onclick = function () { decide('denied'); };
        r.appendChild(yes); r.appendChild(no); c.appendChild(r); ap.appendChild(c);
      });
      var tm = $('team'); tm.textContent = ''; if (!j.team.length) tm.appendChild(el('p', 'dim', 'Your primary engine has not listed its team yet.'));
      j.team.forEach(function (a) { var c = el('div', 'card'); c.appendChild(el('b', '', a.title || a.id)); if (a.role) c.appendChild(el('div', 'dim', a.role)); tm.appendChild(c); });
    });
  }
  function refresh() { if (!signedIn || document.hidden) return; (tab === 'chat' ? loadChat() : loadState()).catch(function (e) { if (signedIn) $('chatmsg').textContent = e.message; }); }
  setInterval(function () { if (tab === 'chat') refresh(); }, 3000);
  setInterval(function () { if (tab !== 'chat') refresh(); }, 15000);
  document.addEventListener('visibilitychange', refresh);
  api('/api/state').then(function () { show(false); refresh(); }).catch(function (e) { if (!signedIn) show(true, e.message); });
})();
</script></body></html>`;

Deno.serve(handle);
