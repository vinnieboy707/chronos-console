<!-- source: https://developers.uniswap.org/docs/trading/swapping-api/getting-started.md | fetched with Firecrawl firecrawl_scrape on 2026-11-28 (cell D2); scrapeId 01a2243d-9df2-71a8-ba9c-90ac76de6435 -->
\# Swapping via the Uniswap API (/docs/trading/swapping-api/getting-started)

High-level overview of swapping through the Uniswap API

\## High Level Message Flow

The diagram below is an illustration of the token swap flow where steps in gray are taken through the Uniswap API and steps in red are written to the blockchain by the integrator.

![Workflow for swapping API messaging](https://developers.uniswap.org/docs/trading/swapping-api/%7B__img0%7D)

1\. The integrator checks if they have given the necessary approval to the \[Permit2 contract\](/docs/protocols/permit2/overview) to spend the token they intended to swap through a \[\`/check\_approval\`\](/docs/api-reference/check\_approval) request.
 1\. If the approval is not yet in place, a fully-formed transaction is returned to the integrator to sign.
2\. The integrator makes a request for quote for their desired swap using a \[\`/quote\`\](/docs/api-reference/aggregator\_quote) request.
 1\. Quotes are requested whether the integrator is seeking to perform a token for token swap, a cross-chain bridge, or a token wrap/unwrap.
 2\. The integrator specifies their desired execution paths (Uniswap protocols or UniswapX) through the \`protocols\` array (see more below).
 3\. The integrator receives back the best available quote and a fully-formed transaction for signature to approve the the swap.
 4\. When no permit signature needs to be embedded in the calldata, the \`/quote\` response also includes the ready-to-send swap transaction (\`swapTransaction\`), so step 3's \`/swap\` call is optional for those quotes.
3\. Depending upon the desired outcome and selected \`protocols\`, the integrator makes either an \[\`/order\`\](/docs/api-reference/post\_order) or \[\`/swap\`\](/docs/api-reference/create\_swap\_transaction) API request
 1\. \`/order\` requests are submitted when the swap will be filled by a UniswapX RFQ market maker. In this case the order is "gasless" because the market maker will write the transaction to chain to fill the swap.
 2\. \`/swap\` requests are submitted when the swap will be filled by a "classic" v2, v3, or v4 Uniswap protocol pool, or in the event that the swap is a bridge or a token wrap/unwrap. This is a "gasful" transaction because the integrator will write the transaction to the chain to fill the swap.

\> \[!NOTE\]
\> \*\*UniswapX Minimum Quote Values\*\*
>
\> If using UniswapX protocols, quote requests must meet a per-chain minimum quotable size. Below that, UniswapX is included only when its quote improves on the AMM route by at least 0.2%.
>
\> Requests that meet neither condition return a 404 with \`errorCode: QuoteAmountTooLowError\`. See \[Supported Chains\](/docs/trading/swapping-api/supported-chains#uniswapx-chain-support) for details.

For full request and response schemas for each endpoint, see the \[API Reference\](/docs/api-reference).

For developer support, please reach out to our team via the \[Help form\](https://developers.uniswap.org/docs?form=help).