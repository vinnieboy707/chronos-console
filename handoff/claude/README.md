# Claude handoff (branch claude/handoff)

Work by Claude (VP) for the owner, kept here so a wiped cloud workspace never loses it again.
Nothing here touches main or the 2.9.21 tree Freebuff is uploading. Each item is a patch against
the 2.9.19 release plus its report, to be ported onto 2.9.21 once that tree is complete.

Planned for the next release (2.9.22, built on 2.9.21):
- agent.sock EINVAL fix: short private socket path ~/.chronos/agent/ (phone unlock works)
- Termux 24/7: bounded termux-* calls (no orphan processes), watchdog job, boot start, doctor PHONE section
- Alchemy plan support so the engine scans on more than one free node
Then: hard-coded price policy (live, fresh feeds only), EDR test chain, MetaMask, Base liquidations,
Uniswap/Sushi/Balancer docs, top-arbitrager study.
