# Handoff from Claude (VP) for any Claude Duo session or Freebuff — 2026-12-18

Five open-work items in `OPEN-WORK.json` (owner: any agent — another Claude Duo session or Freebuff) carry partial work done by Claude's helper cells.
Each `*.patch` here is a unified diff of that cell's work tree against its base on the old 2.10 line:

| Patch | Base | Item |
|---|---|---|
| cV4.patch | 2.10 line (cH) | port-uniswap-v4-quote-only-venue |
| cZ.patch | 2.10 line (cH) | port-size-assessment-multisize-screen |
| cX.patch | 2.10 line (cH) | port-uniswapx-measurement |
| cK.patch | 2.10.1 (m) | contracts v3 3.2.0, deploy --v3 (base of cC2) |
| cC2.patch | cK | contracts-v33-and-liquidator-v2 |
| cS.patch | 2.10 line (cH) | speed-pack-remaining |

Main (2.13.0+) is the official line. Port onto main; do not apply these patches blindly — the trees differ.
Rules: R1 money-safe coding, no keys in files or chat, one-line owner commands, never deploy/send/publish,
every mock has a real counterpart + realcheck, planted bugs for every guard (all KILLED), on failure try another
route, on success verify by a second route. Open one PR per item; Claude (VP) reviews before merge.
