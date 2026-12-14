-- PENDING (2.10.1): apply in the Supabase SQL editor of qpjbikkfkpzywyzanrgv BEFORE deploying the portal function,
-- then move this section into server/schema.sql and the function into server/functions/, and run
-- node bin/chronos.cjs release-check --record-deployed
-- ── your personal agent: chat and the private portal page (v2.10.1) ──────────────────────────────────────────────
-- agent_chat: your messages from the portal page (role owner: new → taken by your acting primary engine → answered)
--   and the agent's replies (role agent, status reply). Written only by the portal function (service role); you can
--   read it signed in to your portal as owner; a signed-out visitor reads nothing.
-- portal_auth: one row, the salted PBKDF2-SHA256 hash of CHRONOS_PORTAL_PASSCODE sent by your engine (never the
--   passcode). portal_sessions: sha256 of each 2-hour browser session token. portal_failures: wrong passcodes (a hash
--   of the address only) for the 15-minute lockout. These three are readable by the portal function alone.
create table public.agent_chat (
  id bigint generated always as identity not null,
  ts timestamp with time zone not null default now(),
  thread text not null default 'main'::text,
  role text not null,
  text text not null,
  agent text,
  status text not null default 'new'::text,
  reply_to bigint,
  taken_by uuid,
  taken_at timestamp with time zone,
  detail jsonb,
  constraint agent_chat_pkey PRIMARY KEY (id),
  constraint agent_chat_reply_to_fkey FOREIGN KEY (reply_to) REFERENCES agent_chat(id) ON DELETE SET NULL,
  constraint agent_chat_taken_by_fkey FOREIGN KEY (taken_by) REFERENCES devices(id) ON DELETE SET NULL,
  constraint agent_chat_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'agent'::text]))),
  constraint agent_chat_status_check CHECK ((status = ANY (ARRAY['new'::text, 'taken'::text, 'answered'::text, 'reply'::text]))),
  constraint agent_chat_thread_check CHECK ((thread ~ '^[a-z0-9_-]{1,40}$'::text)),
  constraint agent_chat_text_check CHECK (((length(text) >= 1) AND (length(text) <= 8000)))
);
alter table public.agent_chat enable row level security;
create index agent_chat_thread_idx on public.agent_chat using btree (thread, id desc);
create index agent_chat_open_idx on public.agent_chat using btree (status, taken_at) where (role = 'owner'::text);

create table public.portal_auth (
  id smallint not null,
  salt text not null,
  hash text not null,
  iterations integer not null,
  set_at timestamp with time zone not null default now(),
  set_by uuid,
  constraint portal_auth_pkey PRIMARY KEY (id),
  constraint portal_auth_single CHECK ((id = 1)),
  constraint portal_auth_iterations_check CHECK (((iterations >= 100000) AND (iterations <= 2000000))),
  constraint portal_auth_set_by_fkey FOREIGN KEY (set_by) REFERENCES devices(id) ON DELETE SET NULL
);
alter table public.portal_auth enable row level security;

create table public.portal_sessions (
  token_hash text not null,
  created_at timestamp with time zone not null default now(),
  expires_at timestamp with time zone not null,
  last_seen timestamp with time zone not null default now(),
  constraint portal_sessions_pkey PRIMARY KEY (token_hash),
  constraint portal_sessions_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);
alter table public.portal_sessions enable row level security;

create table public.portal_failures (
  id bigint generated always as identity not null,
  ts timestamp with time zone not null default now(),
  ip_hash text not null,
  constraint portal_failures_pkey PRIMARY KEY (id)
);
alter table public.portal_failures enable row level security;
create index portal_failures_ts_idx on public.portal_failures using btree (ts desc);

drop policy if exists owner_read on public.agent_chat;
create policy owner_read on public.agent_chat for SELECT to authenticated using (is_owner());
revoke all on public.agent_chat from anon, authenticated;
revoke all on public.portal_auth from anon, authenticated;
revoke all on public.portal_sessions from anon, authenticated;
revoke all on public.portal_failures from anon, authenticated;
grant select on public.agent_chat to authenticated;
