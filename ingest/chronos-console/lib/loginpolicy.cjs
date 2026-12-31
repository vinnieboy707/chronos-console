// PURPOSE: Loginpolicy module or file in chronos-console.
'use strict';
// LOGIN POLICY — who may sign in to this tool: exactly one owner email, and a device row in public.devices that says
// approved. The portal and the console app are the same door: a magic link (or a one-time code) is only the first half,
// and the session is then bound to the Ed25519 device key that asked for it. An unknown, pending or revoked device gets
// no session, a second email is refused by name, and repeated failures are throttled. Nothing here reads a network,
// writes a row or touches a key: it answers one question with a code, a reason and the fix.
const PROJECT_REF = 'cgahfflzotplqsanetbb';
const OWNER_EMAIL_KEY = 'CHRONOS_OWNER_EMAIL';
const MAX_ATTEMPTS = 5;          // failures from one email inside one window before the door is throttled
const WINDOW_MIN = 15;           // the window those failures are counted in
const SESSION_DAYS = 30;         // how long a session bound to an approved device may last
const DEVICE_TABLE = 'public.devices';

/** The rules, in the order they are checked. The first one that fails is the answer: a refusal never lists two. */
const RULES = [
  { id: 'email-required', rule: 'the attempt must name an email', why: 'an empty field cannot be compared with the allowlist, and guessing which account was meant is how a wrong session gets opened' },
  { id: 'email-not-owner', rule: `the email must be the single row in public.owner_email_allowlist (${OWNER_EMAIL_KEY})`, why: 'this is a personal tool with one operator; a second allowed address is a second person who can read the business' },
  { id: 'no-device-key', rule: 'the browser or app must present an enrolled Ed25519 public key', why: 'the session is bound to a device key, so a link that arrives on an unknown machine cannot become a session there' },
  { id: 'device-unknown', rule: `that public key must exist in ${DEVICE_TABLE}`, why: 'the table is the register of this owner\'s machines; a key that is not in it was never enrolled, approved or seen by you' },
  { id: 'device-revoked', rule: 'a revoked device never signs in again', why: 'revocation is the only control that works on a lost phone, and it must win over an earlier approval or a still-valid session' },
  { id: 'device-pending', rule: 'a device you have not approved gets no session; it waits, and you are told its pairing code', why: 'enrolling is a request, not a permission: anyone can run enroll, and only you can approve the code you see' },
  { id: 'throttled', rule: `after ${MAX_ATTEMPTS} failures from one email in ${WINDOW_MIN} minutes the door waits`, why: 'a magic link that can be requested in a loop is an email flood and a guessing surface; the count is per email, in a fixed window' },
];

const CODES = RULES.map((r) => r.id).concat('allow');

const SOURCE = {
  email: 'public.owner_email_allowlist (one row, enforced by its primary key)',
  device: `${DEVICE_TABLE} (pubkey, status, last_seen)`,
  session: 'public.owner_device_sessions (device_pubkey → auth.sessions.id)',
  attempts: 'public.owner_login_attempts (one row per attempt, allowed or refused)',
  migration: 'server/migrations/2026-12-05-device-login.sql',
};

/**
 * The one decision. Every input is a fact the caller has already read from the database or the device; nothing is
 * inferred. → {allow, code, why, fix, rule}
 */
function decide({ email = '', ownerEmail = '', device = '', enrolled = false, approved = false, revokedAt = null, attemptsInWindow = 0 } = {}) {
  const mail = String(email || '').trim().toLowerCase();
  const owner = String(ownerEmail || '').trim().toLowerCase();
  const key = String(device || '').trim();
  const refused = (code, why, fix) => ({ allow: false, code, why, fix, rule: code });

  if (!mail) return refused('email-required', RULES[0].why, 'sign in with the magic link: an empty field cannot be matched against the allowlist');
  if (!owner || mail !== owner) return refused('email-not-owner', `this email is not the one row in public.owner_email_allowlist, so it is not the owner`, 'read it with: select email from public.owner_email_allowlist — the table holds one row on purpose');
  if (!key) return refused('no-device-key', RULES[2].why, 'open the portal on this device, or run chronos device enroll here first; a link opened somewhere else cannot sign in');
  if (enrolled !== true) return refused('device-unknown', RULES[3].why, 'run chronos device enroll on this machine, then approve its pairing code in the portal → Devices');
  if (revokedAt) return refused('device-revoked', RULES[4].why, 'use a device you still hold and enroll it again, or approve this one again from the portal → Devices');
  if (approved !== true) return refused('device-pending', RULES[5].why, 'in the portal → Devices, approve the pairing code shown by chronos device wait on that device');
  if (Number(attemptsInWindow) >= MAX_ATTEMPTS) return refused('throttled', RULES[6].why, `wait ${WINDOW_MIN} minutes; the window is only cleared by time (select chronos_login_prune(${WINDOW_MIN}) reads it)`);
  return {
    allow: true, code: 'allow', rule: null,
    why: `the owner email, an enrolled device approved in ${DEVICE_TABLE}, and no failures in the window`,
    fix: `the session is bound to that key for at most ${SESSION_DAYS} days; revoke the device to end it sooner`,
  };
}

/** The owner's path, in order, with the page each step happens on. `done` is the proof to look for, not a promise. */
function steps() {
  const sql = `https://supabase.com/dashboard/project/${PROJECT_REF}/sql/new`;
  const auth = `https://supabase.com/dashboard/project/${PROJECT_REF}/auth/providers`;
  const devices = `https://supabase.com/dashboard/project/${PROJECT_REF}/editor`;
  const arr = [
    { title: 'Set the one owner email', why: 'the allowlist holds exactly one row; a second address would be a second operator', href: sql, command: 'chronos login --sql', done: 'select email from public.owner_email_allowlist returns your address and nothing else' },
    { title: 'Make email the only way in', why: 'a magic link or one-time code cannot be reused from a leaked password, and sign-ups must stay off', href: auth, command: 'chronos login --steps', done: 'Email provider on, password sign-in off, "Allow new users to sign up" off' },
    { title: 'Enroll this device', why: 'the session is bound to this machine\'s Ed25519 key, so a link opened elsewhere has nothing to bind to', href: devices, command: 'chronos device enroll', done: 'a pairing code is printed and the device appears as pending' },
    { title: 'Approve the pairing code', why: 'enrolling is a request; approval is the only thing that turns it into a permission', href: devices, command: 'chronos device wait', done: 'public.devices shows this pubkey with status approved' },
    { title: 'Sign in and bind the session', why: 'the session row records which device key it belongs to, so revoking the device can end the session', href: `https://supabase.com/dashboard/project/${PROJECT_REF}/auth/users`, command: 'chronos login', done: 'public.owner_device_sessions holds the session id against this pubkey' },
    { title: 'Revoke a device you no longer hold', why: 'a lost phone must lose access before it is found; revocation also deletes the sessions bound to it', href: sql, command: 'chronos login revoke <pubkey>', done: 'public.devices shows revoked and auth.sessions no longer holds that session' },
    { title: 'Check the door', why: 'the decision is a pure function, so you can see the answer for any email and device before you rely on it', href: sql, command: 'chronos login check', done: 'chronos login check prints allow for this device and refuses every other email' },
  ];
  return arr.map((s, i) => ({ ...s, n: i + 1, of: arr.length }));
}

/** one decision as text: the verdict, the reason, and the exact fix */
function lines(d) {
  const out = [`  ${d.allow ? '✓ allow' : '✗ refuse'} · ${d.code}`];
  out.push(`    why: ${d.why}`);
  out.push(`    fix: ${d.fix}`);
  return out;
}

/** the policy as a record: what is enforced, where, and with which numbers */
function summary() {
  return {
    project: PROJECT_REF, ownerEmailKey: OWNER_EMAIL_KEY, rules: RULES.length, codes: CODES,
    maxAttempts: MAX_ATTEMPTS, windowMin: WINDOW_MIN, sessionDays: SESSION_DAYS,
    deviceTable: DEVICE_TABLE, source: SOURCE,
  };
}

module.exports = { decide, steps, lines, summary, RULES, CODES, SOURCE, PROJECT_REF, OWNER_EMAIL_KEY, MAX_ATTEMPTS, WINDOW_MIN, SESSION_DAYS };
