# Shared handoff log

One line per commit: `<ISO time> | device <hostname> | <agent> | <commit> | <one-line summary>`, for the 2.15.0 commits made before the shared handoff kit reached main (PR #35). From the merge of #35 on, every commit has its entry under `handoff/log/` (`node .agents/handoff.mjs note`).

2026-12-15T01:00:46+00:00 | device vm | claude (cell M, Chronos honeycomb) | bc33c10 | 2.12.0: react to a pool swap in 250 ms, send without waiting for the receipt, race telemetry
2026-12-15T01:07:27+00:00 | device vm | claude (cell M, Chronos honeycomb) | ed48702 | Merge origin/main (ca4eabf: #3, #15, #17) into batch B; docs regenerated, resealed
2026-12-18T12:11:18+00:00 | device vm | claude (cell M, Chronos honeycomb) | 2919abb | Merge origin/main (4cf293e, 2.13.0) into batch B; renumber to 2.14.0, docs regenerated, resealed
2026-12-18T10:06:20-08:00 | device vm | claude (cell M, Chronos honeycomb) | fd8c50a | Merge origin/race/batch-b-speed (2.14.0 race speed) into 2.15.0; generated counts and seal regenerated later
2026-12-15T05:19:17+00:00 | device vm | claude (cell M, Chronos honeycomb) | 5cb6cef | 2.14.0: record which limit stopped each loan size, and measure the largest size inside the impact cap
2026-12-18T12:06:09+00:00 | device vm | claude (cell M, Chronos honeycomb) | d92cff0 | Merge main (4cf293e) into claude/loan-sizing
2026-12-18T10:06:27-08:00 | device vm | claude (cell M, Chronos honeycomb) | df18c73 | Merge origin/claude/loan-sizing (2.14.0 size bound) into 2.15.0; both 2.14.0 changelog sections kept
2026-12-18T10:07:56-08:00 | device vm | claude (cell M, Chronos honeycomb) | 7cdce53 | 2.15.0: port 2.10.2's oracle-read fix onto main's price path: a failed Aave oracle read is retried once at the scan block, and a read that fails twice is reported as unre
2026-12-18T10:16:46-08:00 | device vm | claude (cell M, Chronos honeycomb) | 64a3ce9 | 2.15.0: port chronos study (with Etherscan throttle/chain stops and main's day cap), research V4/WETH fixes, chronos balances, chronos uniswapx, the go.sh Termux:API chec
2026-12-18T10:20:46-08:00 | device vm | claude (cell M, Chronos honeycomb) | 708c10d | 2.15.0: planted bugs for the ported study, research, balances, uniswapx, go.sh, oracle retry and gate hardening
2026-12-18T10:37:17-08:00 | device vm | claude (cell M, Chronos honeycomb) | 48bd81f | 2.15.0: live compatibility with 2.10.1 (v2 contract, 2.10.1 keystore, retire a 2.10.x key agent, owner .env values) and the EXEC_TIP_SHARE_BPS upgrade note
2026-12-18T10:38:17-08:00 | device vm | claude (cell M, Chronos honeycomb) | a43e5eb | 2.15.0: version, CHANGELOG, VOCABULARY (bid share, size bound, race telemetry, day cap, escaped/ambiguous planted bug, legacy key agent), docs regenerated
2026-12-18T16:35:44-08:00 | device vm | claude (cell M, Chronos honeycomb) | 87f0e57 | 2.15.0: strict-audit fixes (escaped requires in planted-bug strings)
2026-12-18T16:37:53-08:00 | device vm | claude (cell M, Chronos honeycomb) | ee66a80 | Merge origin/main (2.15.0 candidate, uniswapx, sizes, lenders, v4 quotes, contract v3 3.3.0, speed pack) into claude/2.15.0
2026-12-18T16:38:44-08:00 | device vm | claude (cell M, Chronos honeycomb) | 9ae2ce3 | 2.15.0: after the merge with main: study --winners naming, components index (Ethereum for chronos balances), the public winner tx hash allowed by the key scan, planted-bu
2026-12-18T16:45:00-08:00 | device vm | claude (cell M, Chronos honeycomb) | 499702d | 2.15.0: sealed (274 code files + 7 libraries), docs counts regenerated
2026-12-18T16:48:19-08:00 | device vm | claude (cell M, Chronos honeycomb) | 4f8f169 | 2.15.0: reseal over the shipped library bundle (vendor/deps.tgz); library hashes equal main's
2026-12-18T16:57:16-08:00 | device vm | claude (cell M, Chronos honeycomb) | 8cb70e7 | 2.15.0: catch the surviving main planted bug 'priority-fee bid eats into the floor' with an EXEC_TIP_SHARE_BPS=8000 executor case; upgrade note and CHANGELOG say an old-s
2026-12-18T17:08:15-08:00 | device vm | claude (cell M, Chronos honeycomb) | 8fc806b | 2.15.0: planted bugs judgeable while the server deploy is pending: the server-deployed assertion moves unchanged to test/serverdeployed.test.cjs; a non-parsing planted bu
2026-12-19T01:23:51Z | device vm | claude (cell M, Chronos honeycomb) | e669e4b | handoff/LOG.md: one stamped line per 2.15.0 commit
