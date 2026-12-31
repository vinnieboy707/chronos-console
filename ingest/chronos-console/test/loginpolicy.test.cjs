// PURPOSE: Loginpolicy.test module or file in chronos-console.
'use strict';
// The door's proof: one email, one approved device, one session. These tests drive the decision function with every
// combination that matters and read the migration from disk, because a policy that says one thing and a schema that
// allows another is the defect that matters here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const LP = require('../lib/loginpolicy.cjs');

const SQL = fs.readFileSync(path.join(__dirname, '..', 'server', 'migrations', '2026-12-05-device-login.sql'), 'utf8');
const OWNER = 'owner@example.test';
const GOOD = { email: OWNER, ownerEmail: OWNER, device: 'pubkeyAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', enrolled: true, approved: true, revokedAt: null, attemptsInWindow: 0 };

test('every rule has a unique id and a reason a reader can act on', () => {
  const ids = LP.RULES.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const r of LP.RULES) {
    assert.ok(r.rule && r.why, `${r.id} explains itself`);
    assert.ok(r.why.length > 30, `${r.id} gives a real reason`);
  }
  assert.deepEqual(LP.CODES, ids.concat('allow'));
});

test('the only full pass is the owner email, an enrolled approved device, and no failures', () => {
  const d = LP.decide(GOOD);
  assert.equal(d.allow, true);
  assert.equal(d.code, 'allow');
  assert.equal(d.rule, null);
});

test('one failing dimension is enough to refuse, and the code names it', () => {
  const cases = [
    ['email-not-owner', { email: 'someone@else.test' }],
    ['no-device-key', { device: '' }],
    ['device-unknown', { enrolled: false }],
    ['device-pending', { approved: false }],
    ['throttled', { attemptsInWindow: LP.MAX_ATTEMPTS }],
  ];
  for (const [code, patch] of cases) {
    const d = LP.decide({ ...GOOD, ...patch });
    assert.equal(d.allow, false, `${code} refuses`);
    assert.equal(d.code, code);
    assert.ok(d.fix && d.why, `${code} says why and what to do`);
  }
});

test('an empty email is refused before anything else is read', () => {
  const d = LP.decide({ ...GOOD, email: '  ' });
  assert.equal(d.code, 'email-required');
  assert.equal(d.allow, false);
});

test('a second allowed address cannot pass, because the allowlist holds one row', () => {
  const a = LP.decide({ ...GOOD, email: 'second@example.test' });
  assert.equal(a.code, 'email-not-owner');
  assert.match(a.why, /one row/);
  assert.equal(LP.decide({ ...GOOD, email: OWNER.toUpperCase() }).allow, true, 'case is not a second person');
});

test('a revoked device never signs in, even while another flag still says approved', () => {
  const d = LP.decide({ ...GOOD, revokedAt: '2026-12-01T00:00:00.000Z' });
  assert.equal(d.code, 'device-revoked');
  assert.equal(d.allow, false);
});

test('the throttle opens exactly at the stated count and names the window', () => {
  assert.equal(LP.decide({ ...GOOD, attemptsInWindow: LP.MAX_ATTEMPTS - 1 }).allow, true);
  const d = LP.decide({ ...GOOD, attemptsInWindow: LP.MAX_ATTEMPTS + 5 });
  assert.equal(d.code, 'throttled');
  assert.match(d.fix, new RegExp(String(LP.WINDOW_MIN)));
});

test('the steps are numbered in order, link every page, and never spend money', () => {
  const steps = LP.steps();
  assert.ok(steps.length >= 6);
  steps.forEach((s, i) => {
    assert.equal(s.n, i + 1);
    assert.equal(s.of, steps.length);
    assert.match(s.href, /^https:\/\/supabase\.com\/dashboard\/project\/cgahfflzotplqsanetbb\//);
    assert.ok(s.why && s.command && s.done, `step ${s.n} is complete`);
    assert.ok(!/deploy|payout|--send/.test(s.command), `step ${s.n} does not spend`);
  });
});

test('the summary states the numbers the policy actually uses', () => {
  const s = LP.summary();
  assert.equal(s.rules, LP.RULES.length);
  assert.equal(s.maxAttempts, 5);
  assert.equal(s.windowMin, 15);
  assert.equal(s.sessionDays, 30);
  assert.equal(s.deviceTable, 'public.devices');
  assert.equal(s.project, 'cgahfflzotplqsanetbb');
});

test('the migration is idempotent: every create can run twice', () => {
  const tables = [...SQL.matchAll(/create table (?!if not exists)(\w+)/gi)].map((m) => m[1]);
  assert.deepEqual(tables, [], 'every create table is guarded with if not exists');
  const indexes = [...SQL.matchAll(/create index (?!if not exists)(\w+)/gi)].map((m) => m[1]);
  assert.deepEqual(indexes, [], 'every create index is guarded');
  const policies = (SQL.match(/create policy /g) || []).length;
  const drops = (SQL.match(/drop policy if exists /g) || []).length;
  assert.equal(policies, drops, 'each policy is dropped before it is created');
  assert.match(SQL, /create or replace view public\.owner_open_devices/);
  assert.match(SQL, /on conflict \(session_id\) do nothing/);
});

test('the migration protects every table it creates, and only the owner reads it', () => {
  for (const t of ['owner_email_allowlist', 'owner_login_attempts', 'owner_device_sessions']) {
    assert.match(SQL, new RegExp(`alter table public\\.${t} enable row level security`), `${t} has RLS`);
    assert.match(SQL, new RegExp(`revoke all on public\\.${t} from anon, authenticated`), `${t} grants nothing to the public`);
  }
  assert.ok((SQL.match(/is_owner\(\)/g) || []).length >= 3, 'policies use the existing is_owner() helper');
  assert.match(SQL, /create policy owner_read on public\.owner_email_allowlist for select to authenticated using \(is_owner\(\)\)/);
});

test('the migration binds to the existing device register instead of inventing a second one', () => {
  assert.match(SQL, /references public\.devices \(pubkey\)/);
  assert.ok(!/create table if not exists public\.(owner_)?devices/i.test(SQL), 'no second devices table');
  for (const fn of ['chronos_approve_device', 'chronos_revoke_device', 'chronos_login_session', 'chronos_login_note', 'chronos_login_window', 'chronos_login_prune']) {
    assert.match(SQL, new RegExp(`function public\\.${fn}`), `${fn} exists`);
  }
  assert.match(SQL, /to_regclass\('auth\.sessions'\)/, 'revocation ends sessions where the schema allows it');
});

test('the allowlist holds exactly one row by construction', () => {
  assert.match(SQL, /id boolean primary key default true check \(id\)/);
});

test('the migration carries no key, token or password', () => {
  assert.ok(!/0x[0-9a-f]{40,}/i.test(SQL), 'no address or private key');
  assert.ok(!/sk-[A-Za-z0-9]{10,}/.test(SQL), 'no sk- key');
  assert.ok(!/eyJ[A-Za-z0-9_-]{10,}/.test(SQL), 'no jwt');
  assert.ok(!/password\s*=\s*['"]?\S/i.test(SQL), 'no password literal');
  assert.ok(!/service_role|api_?key/i.test(SQL), 'no service key');
});
