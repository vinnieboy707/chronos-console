# MetaMask end to end (accepted 2026-11-28, in dev for 2.9.24)
- The phone link uses http://localhost (MetaMask Mobile allows only localhost). The owner() on-chain check refuses a wrong account. MetaMask is picked by EIP-6963. The hidden 4902 code is handled; the chain id is pinned to 0xa4b1; fees are EIP-1559; sent transactions are re-checked.
- Reloads are safe; there is a host check against DNS rebinding; Termux calls are bounded.
- New commands: chronos owner status and chronos owner connect. New setting: CHRONOS_WALLET_BRIDGE_PORT (SSH tunnel between devices).
- Tests: walletbridge 15 pass, 1 skipped (no IPv6 here). 22 planted bugs, all caught. Not yet run against real MetaMask: the owner runs chronos owner connect.
- Verified on chain: owner() of 0x31837899...D076 = 0xbdf5...407a.
