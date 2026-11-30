# Imported: the Honeycomb mind state and the Pickle Rick cells

Source: Google Drive, `MASTER - Honeycomb Cloud MCP Server Mind State and Runbook (combines 35 files)` (id
`18Xv18DtjZNkQtzqB3LtngrdKsgDqKJ9bDP0X_toh3TY`) and `MASTER - APEX Coding Genie System Prompt v1 and v2 (combines 4
files)` (id `1RsrrbOVtPTNfqeHU5PrBQjKq4tzCPW-wrE6P6hmkKNM`). Imported 2026-11-30 from the owner's Drive. The masters
combine dozens of documents each; this note records their structure, their cell taxonomy and how Chronos deploys the
same idea — it does not pretend to hold every word of the masters.

## What the sources are

- 28 Mind State specifications, versions 2.0.0 through 22.0.0 (August 2026). Each version is a fresh write-up of what
  that release adds, not a running total, so a large "removed" list usually means the previous write-up was replaced.
- 5 short archived-version notes (1.0.0, 2.1.0, 3.0.0, 3.5.0, 4.0.0).
- 2 Master Operational Runbooks (4.0.0 and 15.0.0 "master canon").
- The APEX Coding Genie prompt, v1.0 (346 lines) and v2.0 Complete Edition (781 lines).

## The topology

A hexagonal mesh: every domain is a **cell** with an ID (`CELL ALPHA`, then `HEX-02` … `HEX-22`), a duty and its own
state, and one MCP server exposes them together over STDIO and HTTP/SSE. Later versions add a persistent vault HUD, an
agent bridge, a chaos/self-healing suite, an escalation matrix, a zip-audit orchestrator and a real-execution router.

**Pickle Rick** appears first as a persona cell (`HEX-08-PICKLE-RICK`, v2.1.0 Universal AI Adapter & Pickle Rick
Persona), then as a wormhole terminal (v3.5.0) and a dynamic engine (v13.5.0): the cell whose job is to get unstuck —
name the next route, then the next, and never stop at a problem.

## How Chronos deploys it (2.9.55)

`lib/hive.cjs` maps the idea onto the engine that actually exists, with fifteen cells: reactor, pulse, comb, lens, hand,
guard, vault, **Rick (resolver)**, cortex, window, seal, thread, library, compass, mesh. Each cell has one duty, one
health signal read from what the console already holds — the signed engine state, the `.env` keys, the journal, the
archive and the money models (`collect()` fills them, so no cell is blank for want of a fact) — the command that fixes
or measures it, and at most one thing it needs from the owner. `chronos genie hive` prints them; the resolver refuses to
report an open cell without a route, and the output ends on one ask.

What is deliberately different from the source documents: these cells are not a separate server. They read the same
briefing, findings and facts as the rest of the console, and they are read-only. A cell that cannot be measured says
`unmeasured` — counted apart from failing, never worded as a fault — and names the read that would measure it, instead
of inventing a green light.

## Getting the full masters into the brain

The masters are tens of thousands of words and Drive's API exports them truncated through the connector. To index the
complete text on the device: open the master in Drive, *File → Download → Markdown* (or plain text), then run
`chronos genie learn ~/Downloads/honeycomb-master.md` (and the same for the APEX prompt and the Pickle Rick versions).
Every text is scrubbed, secrets are skipped by name, and the archive cites the file and heading it quotes.
