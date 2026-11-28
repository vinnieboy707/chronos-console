# Mainnet deploy — every command, in order, copy-paste ready

Nothing here sends until a step says YES. Phone steps run in Termux; cloud steps here.

## 0. Hygiene (every session)

```bash
cd ingest/chronos-console
node bin/chronos.cjs session        # seal, docs, env names, tree — all green before new work
node bin/chronos.cjs keys inject    # pull Settings → Secrets into .env (names printed, never values)
node bin/chronos.cjs doctor         # expect "ready: run chronos"
```

## 1. Contract (phone Termux, owner YES at each send)

```bash
chronos deploy --plan              # costs only, no sends
chronos deploy --v2                # deploys ChronosFlashArbV2, verifies on Etherscan/Arbiscan
chronos deploy --v2 --metamask     # same, every signature approved in MetaMask
```

## 2. Allowlist (the Dromos flip — 3 signatures)

Sheet with exact calldata: `tooling/org/queue/dromos-live-signing-sheet.md`.
After each confirmation, from cloud or phone:

```bash
node bin/chronos.cjs watch-allow        # exit 1 while anything is missing
node bin/chronos.cjs watch-allow --loop 60   # poll until all true (exit 0)
```

## 3. Prove it (read-only, nothing sent)

```bash
node bin/chronos.cjs verify-real   # every stand-in vs its real system
node bin/chronos.cjs release-check # 9/9 gate before any packaging
# keyed shadow scan (phone tuning: floor $0.05, ladder from $25):
ARB_RPC_URL="https://arb-mainnet.g.alchemy.com/v2/$ALCHEMY_API_KEY" \
MIN_NET_PROFIT_USD=0.05 SCAN_TOPK=5 SCAN_MAX_LEGS=5 node scan.cjs
```

## 4. Go live (executor + money flow, owner YES)

```bash
chronos executor unlock            # phone key agent (or cloud KMS enrollment first)
chronos payout                     # T1 reserve → TAX_RESERVE_VAULT, rest → PAYOUT_WALLET_ADDRESS
chronos phone                      # keep the engine alive: wake lock, boot start, battery
chronos publish                    # ship the sealed release to approved devices
```

## 5. Session close (every session)

```bash
node bin/chronos.cjs session close # checklist once green
# append HANDOFF.md, file it: chronos handoff; commit the sealed change-set
```
