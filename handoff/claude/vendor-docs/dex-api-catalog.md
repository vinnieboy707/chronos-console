# DEX API settings for lib/catalog.cjs (cell D2, 2026-11-28): proposal only

Nothing here has been applied. lib/ was not edited. Facts are in `dev/docs/vendor/{uniswap,sushi,balancer}/FACTS.md`.

## Uniswap
`UNISWAP_API_KEY` already exists:
- It is in lib/catalog.cjs line 162. Its test is GET https://trade-api.gateway.uniswap.org/v1/supported_chains with `x-api-key`.
- The verify-real data-apis check re-tests it (lib/realcheck.cjs, the `ONEINCH_API_KEY`/`ETHERSCAN_API_KEY`/`UNISWAP_API_KEY` loop).

**Propose nothing.** The UniswapX order feed (api.uniswap.org/v2/orders) needs no key.

## Sushi: `SUSHI_API_KEY` (format-only)
Why it can only be format-checked:
- The Sushi API answers without a key. Live today: GET https://api.sushi.com/liquidity-providers/v7/42161 → 200.
- [PRIOR] A made-up key also got 200.
- The OpenAPI spec declares no security scheme.
- So no live call can tell a good key from a bad one.
- The docs do not state the key's format or header, so the check is deliberately loose.

Ready-to-paste line, for the `Data services` group next to UNISWAP_API_KEY:
```js
  { group: 'Data services', key: 'SUSHI_API_KEY', secret: true, what: 'optional Sushi API key (api.sushi.com quote/v7, swap/v7, price/v1, liquidity-providers/v7). The API answers without one, so this is only format-checked; Chronos uses Sushi only as a venue list and a cross-check', test: fmtOnly(/^[A-Za-z0-9_\-.]{16,128}$/, 'expected the key only (16-128 letters, digits, - _ .)') },
```
Do **not** add it to realcheck's data-apis live loop: a 200 there proves nothing about the key. If a live check of the
Sushi API is wanted, add a keyless one (GET /liquidity-providers/v7/42161, 200 with a JSON array) under its own name.

## Balancer: two optional settings
No key exists or is documented for https://api-v3.balancer.fi (not POST-tested this run). The settings are switches and addresses.

```js
  { group: 'Connection', key: 'CHRONOS_BALANCER_V3_VAULT', secret: false, what: 'Balancer V3 Vault that research/study read for V3 pool swaps (default: Arbitrum One\'s 0xbA133333…19bA9; off to skip). Not a lender: it holds almost no WETH/USDC (read on chain 2026-11-28)', test: fmtOnly(/^(off|0x[0-9a-fA-F]{40})$/, 'an address or off') },
  { group: 'Data services', key: 'CHRONOS_BALANCER_API', secret: false, what: 'use the Balancer API (api-v3.balancer.fi GraphQL, no key) to list V3 pools for discovery (default off; its prices are cached 5 minutes, so it is never used for pricing)', test: fmtOnly(/^(on|off)$/, 'on or off') },
```

Also, for completeness:
- `CHRONOS_BALANCER_VAULT` (the V2 lender, fee 0 verified today) exists in lib/envkeys.cjs but is **not** in lib/catalog.cjs.
- If the catalog is meant to be complete, add:
```js
  { group: 'Connection', key: 'CHRONOS_BALANCER_VAULT', secret: false, what: 'Balancer V2 Vault the engine borrows from at its live flash fee (0 on 2026-11-28; default: Arbitrum One\'s 0xBA122222…F2C8; off to skip)', test: fmtOnly(/^(off|0x[0-9a-fA-F]{40})$/, 'an address or off') },
```

## Owner commands
`chronos set KEY` prompts for the value; secrets are typed hidden (docs/COMMANDS.md).
- `chronos set SUSHI_API_KEY`: hidden prompt. Paste the key and press Enter. Optional; leave it unset unless Sushi issues you one.
- `chronos set CHRONOS_BALANCER_V3_VAULT`: shown prompt. Answer `off` or an address. Leave it unset for the default once a code cell adds it.
- `chronos set CHRONOS_BALANCER_API`: shown prompt. Answer `on` or `off`.
- `chronos set UNISWAP_API_KEY`: already exists, hidden prompt. Free key from developers.uniswap.org/dashboard.
