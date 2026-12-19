# R6 — Shared handoff between agents

Applies to every agent that commits here: Claude sessions, Freebuff and Chenzo. Long form: `CONTRIBUTING.md` and
`RELEASING.md`; short form: `AGENTS.md` section 0.

No agent works an item another agent holds, and no commit leaves without a handoff entry that names its agent, its device, its item and the next action.

- A claim lives in `OPEN-WORK.json` with an expiry (4 hours, renewed by every entry). `node .agents/handoff.mjs claim`
  refuses an item another agent holds; the pre-commit hook refuses an entry for it.
- Every commit stages exactly one new entry under `handoff/log/` (never edited afterwards) and carries the trailers
  `Agent:`, `Device:`, `Work-Item:`, `Handoff:`. The pre-push hook and `release-check` refuse commits without them, so
  `--no-verify` is caught twice; `.claude/settings.json` refuses it before it runs.
- A device is a plain name (vdizzle, H8S8, EJCZ, oracle-vm, claude-cloud, freebuff-cloud), never an IP. Each entry
  records that device's workspace (version, runtimes, hooks, env variable names, never values).
- A session ends with `node .agents/handoff.mjs wrapup` passing; a version with `release-check <version>` passing,
  including the strict audit (no syntax error, conflict marker or silent catch) and every gate the last release passed.

Test: `node --test .agents/test/handoff.test.mjs` (real git repositories, real hooks, a real bare remote).
