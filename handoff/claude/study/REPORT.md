# chronos study (accepted by VP 2026-11-28; ships after 2.9.22)
Read-only 30-day study of older Arbitrum blocks through the owner's Etherscan V2 free key. It ranks the top
arbitrage contracts and gives a GO/NO-GO on DEX-DEX work: GO if at least 50 winning arbitrages a day are reachable
in our pools at a median of at least $0.10.
- Etherscan free tier: 3 calls/s and 100K calls/day (docs.etherscan.io/resources/rate-limits). Budget: 20K a day.
- Prices: Etherscan's eth_call only takes `latest`, so a past price is read from the Chainlink feed behind each Aave
  source (AnswerUpdated rounds before each block), after checking that feed against Aave's price now. Any other
  token is unpriced and never counted as a winner.
- Run: chronos verify-real (study-source check), then chronos study --days 3 (~1 h 20 min), then chronos study with
  `--resume` each day (about 5 days for 30 days of history).
- Tests: 8/8. 11 planted bugs, all caught. Not yet run against live Etherscan.
