# PAGES AUDIT — the enterprise page set, defined and checked

**Hand this prompt to a coding agent working in this repository.** It audits every page the product has, judges each
against the enterprise page set, and returns a build plan. The inventory below was generated from the files at the
commit this file was written at; regenerate it before acting (`node bin/chronos.cjs pages`) rather than trusting it.
This text is generated too: `node bin/chronos.cjs pages --prompt > PAGES-AUDIT-PROMPT.md` rewrites it from the code.

## The objective

Make this product runnable from its pages by one owner: every requirement in the table below answered by a built page
that names its audience, states its purpose and shows its evidence. Today 0 of 10 are covered, 2 are
partial and 8 have no page at all.

## Read these first, in this order

- `AGENTS.md` — the per-prompt contract (ledger, plan, seal, gate, push). It outranks this prompt.
- `POLICIES.md` §18, §19, §22 — the moments, the ledger and the blast-radius tiers.
- `VOCABULARY.md` — one word, one meaning. A page that prints a number without its scope is a defect.
- `ingest/chronos-console/lib/pages.cjs` — the page inventory, the enterprise set and this prompt. Change the model
  there, never in a page by hand.
- `ingest/chronos-console/web/center/index.html` and `app.js` — the ten console views and their renderer.
- `site/index.html`, `site/genie.js` — the public page and its read-only widget.
- `ingest/chronos-console/tui/app.cjs` — the six terminal screens.
- `ingest/chronos-console/lib/docs.cjs` — the generated documents (the one list of them).
- `ingest/chronos-console/lib/centerlive.cjs` — where a console view gets its numbers (files the CLI already wrote).

## What "enterprise grade" means here

A page is enterprise grade only when every one of these holds. A page that misses one is partial, and says which:

1. **One audience and one decision.** The page names who opens it and what they decide from it.
2. **A purpose on the record.** The purpose is in `lib/pages.cjs`, not only in the markup, so the audit can read it.
3. **Every number carries its scope and its source.** "block 12345, read at 14:02 UTC" is a fact; a bare number is not.
4. **Unknown is said out loud.** A value that was not measured reads `—` with the reason; it is never a zero and never a tick.
5. **Read-only where it is read.** A page may not carry a key, a wallet, a signature or a send path. The deploy stays a
   handoff: the page shows the command, the owner runs it where the key lives.
6. **A failure has a way out.** Every failing check on the page names the one command that fixes it, or the owner step
   that only a person can take.
7. **It survives an empty state.** With no scan, no key and no contract the page still renders, and says what is missing.

## The page set as it stands

| Page | Kind | State | Purpose |
| --- | --- | --- | --- |
| `center:readiness` | console-view | partial | Every check the console can make, with the one command that fixes the first thing that is not green. A check that did not run says not run — it is never a tick. |
| `center:center` | console-view | built | The heartbeat: what the engine is doing, what the last scan saw, and the best route with its net after fees and gas. |
| `center:market` | console-view | built | What the last scan found and priced, and the pools priced outside Aave's universe from their own contracts. A number that was never measured reads as — and says |
| `center:route` | console-view | built | Every candidate the last scan kept: its legs, what each leg really costs, and the allowlist call that still stands between it and the contract. |
| `center:plan` | console-view | built | The CLI's own last priced plan: the creation transaction and every setup call, with the total and the wallet balance beside it. Nothing on this page can sign. |
| `center:receipt` | console-view | built | What the CLI actually sent, step by step, with the on-chain hash. A step is done only when its receipt is confirmed in a block. |
| `center:money` | console-view | built | The rules this stack enforces, every way it can earn, and what is untapped right now. Nothing here is a promise of profit: a dollar counts only when a receipt p |
| `center:operations` | console-view | built | The engine's own state, the real gap between scans with each long one explained, the last audit and the connections as they were probed. |
| `center:research` | console-view | built | What flash-loan arbitrage actually landed on Arbitrum in the window measured, and the lessons from old blocks that now order the quote table. |
| `center:audit` | console-view | built | The last audit's checks, the deploy receipts and the hash-chained scan history, newest first. It is read from the files the CLI wrote; this page cannot append t |
| `site:home` | site | built | Chronos is two things: a 24/7 engine that measures price gaps across eleven DEX venues and simulates the exact contract call before anything is sent, and a sing |
| `site:genie` | site | built | Genie on the web — a read-only briefing, not a trading console. The real Genie runs in your terminal, where the owner keystore and the executor live. This page  |
| `tui:overview` | tui | built | the Overview screen of the terminal console (tab 1 of 6) |
| `tui:routes` | tui | built | the Routes screen of the terminal console (tab 2 of 6) |
| `tui:visuals` | tui | built | the Visuals screen of the terminal console (tab 3 of 6) |
| `tui:measure` | tui | built | the Measure screen of the terminal console (tab 4 of 6) |
| `tui:policies` | tui | built | the Policies screen of the terminal console (tab 5 of 6) |
| `tui:system` | tui | built | the System screen of the terminal console (tab 6 of 6) |
| `doc:README.md` | document | built | the generated project home document |
| `doc:docs/README.md` | document | built | the generated docs home document |
| `doc:docs/COMPANY.md` | document | built | the generated company document |
| `doc:docs/ARCHITECTURE.md` | document | built | the generated architecture document |
| `doc:docs/CONFIGURATION.md` | document | built | the generated configuration document |
| `doc:docs/COMMANDS.md` | document | built | the generated commands document |
| `doc:docs/OPERATIONS.md` | document | built | the generated operations document |
| `doc:docs/SECURITY.md` | document | built | the generated security document |
| `doc:docs/TESTING.md` | document | built | the generated testing document |
| `doc:docs/RELEASING.md` | document | built | the generated releasing document |
| `doc:docs/API.md` | document | built | the generated server api document |
| `doc:CHANGELOG.md` | document | built | the generated changelog document |

## The page set that must exist

| Requirement | Purpose | Audience | State | Served by | Gap | Tier | Estimate |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Executive overview | the goals of the business, the numbers that matter this week, and the decisions waiting on the owner | the owner, in the first ten seconds of opening the tool | missing | center:center | no page carries: goals, decisions, week | T2 | 120 min |
| Business and financials | revenue actually received, costs paid, the tax reserve and how many days the balance buys | the owner as the business, not as the operator | missing | center:money | no page carries: revenue, cost, reserve | T2 | 120 min |
| Operations and telemetry | the engine state, the scan cadence, and every credential the console uses with its live call count | the owner when something looks wrong | partial | center:operations | no page carries: credential | T2 | 90 min |
| Activation ramp | each stage of activation in order, the trigger that starts it, and the resolution when it fails | the owner bringing a new device or a new chain online | missing | — | no page carries: stage, trigger, resolution | T2 | 120 min |
| Incident console | every open incident, the resolution ladder it is on, and the ones whose remedy only the owner can carry out | the owner on call | missing | center:readiness | no page carries: incident, resolution, owner | T2 | 90 min |
| Reports library | every generated report by tier and date, with the one-click link that produces the next one | the owner and anyone they send a report to | missing | — | no page carries: tier, report, date | T2 | 60 min |
| Settings and keys | every setting with its range, which credentials are present, and which were accepted by the real service | the owner setting up or rotating a credential | missing | — | no page carries: setting, credential, range | T2 | 90 min |
| Audit and decisions | who changed what, when, and the reason on record, newest first | the owner reviewing a change after the fact | missing | center:audit | no page carries: audit, decision, when | T2 | 60 min |
| Guided onboarding | each setup step with its link, its drafted answer and the record that it was completed | the owner on a new device | missing | site:home | no page carries: setup, link, completed | T2 | 90 min |
| Help and support | where to look when a check fails, and the command that fixes the first thing that is not green | the owner at 3 a.m. with no one to ask | partial | doc:docs/OPERATIONS.md | no page carries: command, fail | T3 | 60 min |

## What to produce

One table, one row per requirement that is not covered, in dependency order, with these columns:

| Requirement | Page to build or extend | Sections it must carry | Route in the product | Tier | Estimate (min) | Proof it is done |
| --- | --- | --- | --- | --- | --- | --- |

Then, in three sentences each: what the page shows, what it refuses to show, and what a reader can decide after it.

## The rules

- Never guess. If a number is not in a file the page can read, the page says so.
- No page without a purpose and an audience, both recorded in `lib/pages.cjs`.
- No secret on a page, ever — not a key, not a token, not a masked value. Presence and verification are the facts shown.
- No money path on a read-only page. `bin/chronos.cjs` states where a send may happen; a page is never one of them.
- One new page, one new test. `test/pages.test.cjs` must fail if the page loses its purpose.
- Follow the tiers: `T0` money and chain, `T1` truth and gates, `T2` data and integrations, `T3` presentation. A console
  view is `T2`; a document is `T3`. Never change two tiers in one change-set without saying why.
- Close the ledger item with `--proof` and the command output, never with an opinion.

## The commands to run, in this order

```sh
# from the repository root; an installed device runs the same commands as `chronos …`
node tooling/triggers.mjs run prompt
node tooling/plan.mjs list
node ingest/chronos-console/bin/chronos.cjs pages                     # regenerate the inventory
node ingest/chronos-console/bin/chronos.cjs pages --prompt > PAGES-AUDIT-PROMPT.md
node ingest/chronos-console/bin/chronos.cjs docs --check              # documents match the code
node tooling/lib/tiers.mjs                                            # every file has a tier
node --test ingest/chronos-console/test/pages.test.cjs
node tooling/triggers.mjs run last-edit
node tooling/triggers.mjs run seal
node ingest/chronos-console/bin/chronos.cjs seal --yes
node tooling/triggers.mjs run commit
git commit -m "audit every page against the enterprise set"
node tooling/triggers.mjs run push
node tooling/openwork.mjs done <item-id> --proof "<the command output above>"
```
