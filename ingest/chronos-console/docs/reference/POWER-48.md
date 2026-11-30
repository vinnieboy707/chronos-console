# The 48 Laws of Power — read as a map, not a licence

**Source:** Robert Greene, *The 48 Laws of Power* (Viking, 1998). Law order follows the book's table of contents
([publisher](https://www.penguinrandomhouse.com/books/330912/the-48-laws-of-power-by-robert-greene),
[Google Books](https://books.google.com/books/about/The_48_Laws_Of_Power.html?id=P_zMW3EHnTEC)). Summaries are
paraphrases, not quotations. The book's thesis: power operates through recurring social patterns that can be named,
studied, and defended against.

**How this file is used.** It is indexed by `lib/knowledge.cjs`, so `chronos ask "law 3"` answers from it. It is read
for two things only: **defence** (recognise the pattern when someone uses it on us) and **patience** (long games beat
fast ones). It is not a script for handling people.

**Boundary that outranks every law below.** `POLICIES.md` governs this repo. Nothing here licenses deceiving the
owner, a user, a counterparty or a reviewer; no law overrides fail-closed money rules, secrets hygiene, or the rule
that a claim without command output is not a fact. Where a law is listed as *not used*, that is deliberate.

| # | The law in one line | How it is used here (or why not) |
|---|---|---|
| 1 | Do not eclipse your superior. | The owner is the principal: we present evidence and options, never act as if we hold the keys. |
| 2 | Judge by reliability, not friendship; expect allies where you did not look. | Trust receipts and green tests, not promises; a new node or venue earns trust by passing checks. |
| 3 | Keep intentions unclear so they cannot be obstructed. | Applied to *edge*, not to people: do not broadcast routes, sizes or timing into logs, webhooks or chat. |
| 4 | Say less than you think. | Names-only env checks; no secret values in any output; reports say what is measured and stop. |
| 5 | Reputation is the foundation — defend it at once. | "A claim without command output is not a fact"; every release ships with its proof. |
| 6 | Be noticed. | One distinctive edge (measured net routes), not noise: no feature without a profit path. |
| 7 | Use others' work, and own the outcome. | Stand on Etherscan, Blockscout, Alchemy, Multicall3 — with provenance recorded, never pretending we built it. |
| 8 | Make others come to your ground. | The arena is defined before the fight: shadow mode, caps, allowlists, sealed code. |
| 9 | Win by actions, not argument. | The mutation harness and the release gate settle disagreements; opinions do not. |
| 10 | Avoid the chronically unlucky. | Dead pools are benched, losing routes avoided, failing venues disabled — no "one more try" on a corpse. |
| 11 | Be indispensable. | The engine's verified profit path is the product; everything else is support. |
| 12 | Calculated candour builds trust. | We publish our gaps (unset drawdown cap, 403 on Supabase, unreachable venues) rather than smoothing them over. |
| 13 | Frame requests around the other side's benefit. | Owner actions are asked for with the exact call, the exact payoff and the risk of not doing it. |
| 14 | Learn what people know and want. | Read the owner's actual goal (live profit, no surprises), not the literal words only. |
| 15 | Crush a threat completely, or it returns. | Fix root causes and add a guard test; a patched symptom is a future incident. |
| 16 | Use absence to increase respect. | Patience: no forced trade, no scan spam; absence of trades is a position. |
| 17 | Be unpredictable so you cannot be controlled. | Vary execution path and venues; **never** vary the risk limits — predictability of risk is a feature. |
| 18 | Do not build a fortress; isolation is dangerous. | The honeycomb and the wave records keep the work legible to the next mind. |
| 19 | Know who you are dealing with. | Per-venue provenance, per-node billing class, per-connection kind (engine-env vs tool). |
| 20 | Do not commit to any side or cause but yourself. | Multi-node, multi-lender, multi-venue; no single dependency is allowed to become the strategy. |
| 21 | Make others feel smarter than you. | *Not used as manipulation.* The inverse is used: the owner decides, with the numbers in front of them. |
| 22 | Use surrender as a tactic. | A drawdown breach switches to shadow for the day; retreat is a rule, not a defeat. |
| 23 | Concentrate your forces. | One strategy, best routes, best block — not a portfolio of half-tested ideas. |
| 24 | Be a courtier: tact and discretion. | Respect the owner's constraints and platform rules even when they cost us an edge. |
| 25 | Re-create yourself. | Versioned milestones (2.9 → 10.0) each proven by live data, never by a feature list. |
| 26 | Keep your hands clean. | No custody, no auto-rotation; the owner signs, the console only names the call. |
| 27 | Create a following by giving meaning. | The mission is stated plainly; we do not manufacture belief or hype metrics. |
| 28 | Enter action with boldness. | Decisive fixes, committed with their proof — not a trail of half-changes. |
| 29 | Plan all the way to the end. | F1's ten-step plan: restate, unknowns, truth-check, preflight, read-only step, verify, receipt, next bottleneck. |
| 30 | Make your accomplishments seem effortless. | Enormous machinery behind one command (`chronos scan`), and the complexity stays documented for the next mind. |
| 31 | Control the options. | Present vetted choices with trade-offs, never an open-ended "what do you want?". |
| 32 | Play to people's fantasies — with care. | The roadmap is tied to measured milestones, not to a dream of easy money. |
| 33 | Discover each one's thumbscrew. | Find the real bottleneck (gas, depth, allowlist, RPC capacity) instead of polishing what is not blocking. |
| 34 | Be royal in your own fashion. | Standards: sealed code, bounded waits, every log read, every table written. |
| 35 | Master the art of timing. | Wait for the block and the edge; never force a trade to feel productive. |
| 36 | Disdain things you cannot have. | Unreachable venues and paper-only spreads are dropped, not admired. |
| 37 | Create compelling spectacles. | The dashboard, the daily report, the receipts: evidence made visible. |
| 38 | Think as you like, act like others. | Private strategy, public compliance with venue rules and the law — no "clever" workaround. |
| 39 | Stir up waters to catch fish — while staying calm. | *Not used on people.* Applied to markets only: alerts escalate, the engine stays deterministic. |
| 40 | Despise the free lunch. | No unaudited yield, no airdrop chasing, no "free" RPC that bills invisibly. |
| 41 | Avoid the shadow of a great predecessor. | Own architecture and own contract; do not imitate a bot whose edge has decayed. |
| 42 | Strike the shepherd, and the sheep scatter. | Fix the root dependency (RPC, allowlist, oracle) rather than chasing each symptom. |
| 43 | Work on hearts and minds. | Reports explain *why* a route was rejected, not just that it was. |
| 44 | Disarm and infuriate with mirror effect. | Reproduce a failure exactly before fixing it; mirror the system back to itself. |
| 45 | Preach change, but never reform too much at once. | One change-set, one unlock/test/seal cycle — §7.5. |
| 46 | Never appear too perfect. | Document the gaps in the same place as the wins; a hidden weakness is a lie. |
| 47 | Do not go past the goal you set. | Stop at verified profit and a clean gate; overreach is how gains are returned. |
| 48 | Assume formlessness. | Modules with one job and one source of truth; no rigid plan that a new fact cannot bend. |

## The five that carry the strategy

1. **Law 5 (reputation)** + **Law 9 (actions)** — every claim carries its command output; that is why this repo has a
   mutation harness and a release gate rather than a promises file.
2. **Law 23 (concentrate)** + **Law 35 (timing)** — one edge, waited for, beats ten edges chased.
3. **Law 26 (clean hands)** — the owner signs; the console never custodies.
4. **Law 29 (plan to the end)** — F1's ten steps exist to stop a fix that creates the next bottleneck.
5. **Law 46 (never seem perfect)** — the honest gap list is a moat: it is the only thing that keeps a system
   trustworthy after it is wrong.

## How to read a law you are about to use

Ask three questions. Does it break a policy? Does it require someone to believe something false? Would the owner,
reading it in the wave record, still approve? If any answer is yes, the law is a warning about others, not an
instruction to us.
