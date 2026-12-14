-- NEEDS DEPLOY (2.10.1, ported from Freebuff 2.9.72–2.9.75). Not yet part of server/schema.sql, because the release
-- gate requires the shipped schema to be the deployed one (server/DEPLOYED.json). The owner runs this once in the
-- Supabase SQL editor of project qpjbikkfkpzywyzanrgv as the owner role (postgres), then moves it into schema.sql and
-- records the new hash in DEPLOYED.json. chronos verify-real's portal-grants check shows whether it is needed.
-- ── signed-out visitors on tables this file did not create, and on every table created later ─────────────────────
-- The live project's tables were created by the server functions, not by this file, so they carried the project's
-- default grant to anon (select, insert, update, delete) while the revokes above only name the tables this file
-- creates. On 2026-12-03 the grants check found a signed-out visitor could still select 26 of the 28 relations here.
-- Revoke the role itself on what already exists, then take anon out of the default grant, so a table created next
-- month is closed without anyone remembering this file. Run by the owner role (postgres); a revoke cannot undo a
-- grant made by another role.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
