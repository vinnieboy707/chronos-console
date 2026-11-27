# Skill: Profit Router

## Job
Given a promoted candidate, choose the **single cheapest legal execution path** and size it correctly.

## Decision order
1. **Lender**: Uniswap V4 flash accounting (0 fee) → Balancer V2 Vault (0 fee) → Morpho Blue (0 fee) → Aave V3 (live `FLASHLOAN_PREMIUM_TOTAL`, never hardcoded). Ties break toward the lender with measured lower gas.
2. **Legs**: fewest legs that capture the spread; prefer direct pool swaps when the deployed contract allows that factory.
3. **Size**: largest size in `SIZE_LADDER_USD` whose net still clears the floor after impact. Never exceed `MAX_LOAN_HEADROOM_PCT` of available liquidity.
4. **Venue allowlist**: only venues the deployed contract actually permits (`allowedFactories`). A route the contract cannot call is not a route.

## Learning loop
- `gas.cjs` learns measured gas per `lender|kinds` route type. Until 3 measurements exist, use the conservative prior.
- `success.cjs` tracks route-level win rate; a route that repeatedly shadow-passes but reverts live loses priority.

## Output
`{ route, lender, legs, sizeUsd, expectedNetUsd, gasAssumed, gasMeasured, confidence }`

## Never
- Execute without a fresh shadow pass in the same block.
- Chase momentum / "top gainers". This is spread capture, not trend following.
- Round a loss up into a win: report negative net as negative.
