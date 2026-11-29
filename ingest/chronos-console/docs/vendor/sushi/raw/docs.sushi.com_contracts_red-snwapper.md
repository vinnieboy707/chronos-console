<!-- source: https://docs.sushi.com/contracts/red-snwapper | fetched with Firecrawl firecrawl_scrape on 2026-11-28 (cell D2); scrapeId 01a2243e-3f52-753b-9fc5-41005434ba57 -->
[Skip to content](https://docs.sushi.com/contracts/red-snwapper#vocs-content)

[Sushi 🧑‍🍳](https://docs.sushi.com/)

[Sushi 🧑‍🍳](https://docs.sushi.com/)

Search...

Ctrl

K

On this page

Copy page for AI

# Red Snwapper

RedSnwapper is a facade for the execution router contracts (RouteProcessor), and handles single & multi token swaps.

## Functions [Copy link and go to this section](https://docs.sushi.com/contracts/red-snwapper\#functions "Copy link and go to this section")

### snwap [Copy link and go to this section](https://docs.sushi.com/contracts/red-snwapper\#snwap "Copy link and go to this section")

```
function snwap(
  IERC20 tokenIn,
  uint amountIn,
  address recipient,
  IERC20 tokenOut,
  uint amountOutMin,
  address executor,
  bytes calldata executorData
) external payable returns (uint amountOut)
```

1. Transfers `amountIn` of `tokenIn` to `executor`.
2. Launches `executor` with `executorData` and `value = msg.value`.
3. Checks that `recipient`'s `tokenOut` balance increased by at least `amountOutMin`.

#### Parameters [Copy link and go to this section](https://docs.sushi.com/contracts/red-snwapper\#parameters "Copy link and go to this section")

| Name | Type | Description |
| --- | --- | --- |
| `tokenIn` | `IERC20` | The token being swapped |
| `amountIn` | `uint` | The amount of `tokenIn` to swap (0 means take from contract balance) |
| `recipient` | `address` | The address receiving the swapped tokens |
| `tokenOut` | `IERC20` | The token to receive after the swap |
| `amountOutMin` | `uint` | Minimum amount of `tokenOut` that must be received |
| `executor` | `address` | The contract that will execute the swap logic |
| `executorData` | `bytes` | Data payload passed to the `executor` |

#### Return Values [Copy link and go to this section](https://docs.sushi.com/contracts/red-snwapper\#return-values "Copy link and go to this section")

| Name | Type | Description |
| --- | --- | --- |
| `amountOut` | `uint` | The actual amount of `tokenOut` received |

### snwapMultiple [Copy link and go to this section](https://docs.sushi.com/contracts/red-snwapper\#snwapmultiple "Copy link and go to this section")

```
function snwapMultiple(
  InputToken[] calldata inputTokens,
  OutputToken[] calldata outputTokens,
  Executor[] calldata executors
) external payable returns (uint[] memory amountOut)
```

1. Transfers each of the `inputTokens` to `inputTokens[i].transferTo`.
2. Launches all specified `executors`.
3. Checks that the final `recipient`'s `tokenOut` balance(s) are each at least their corresponding `amountOutMin`.

#### Parameters [Copy link and go to this section](https://docs.sushi.com/contracts/red-snwapper\#parameters-1 "Copy link and go to this section")

| Name | Type | Description |
| --- | --- | --- |
| `inputTokens` | `InputToken[]` | Array of input token structs, each describing what token to transfer |
| `outputTokens` | `OutputToken[]` | Array of output token structs, each describing the expected output |
| `executors` | `Executor[]` | Array of executor structs to be launched sequentially |

#### Return Values [Copy link and go to this section](https://docs.sushi.com/contracts/red-snwapper\#return-values-1 "Copy link and go to this section")

| Name | Type | Description |
| --- | --- | --- |
| `amountOut` | `uint[] memory` | Actual amounts of each output token received |

## Deployments [Copy link and go to this section](https://docs.sushi.com/contracts/red-snwapper\#deployments "Copy link and go to this section")

| Network | Address |
| --- | --- |
| ETHEREUM | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://etherscan.io/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| OP MAINNET | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://optimistic.etherscan.io/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| CRONOS MAINNET | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://explorer.cronos.org/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| ROOTSTOCK MAINNET | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://explorer.rsk.co/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| BNB SMART CHAIN | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://bscscan.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| GNOSIS | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://gnosisscan.io/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| FUSE | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://explorer.fuse.io/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| POLYGON | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://polygonscan.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| MONAD | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://monadscan.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| SONIC | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://sonicscan.org/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| MANTA PACIFIC MAINNET | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://pacific-explorer.manta.network/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| X LAYER | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://www.oklink.com/xlayer/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| BITTORRENT | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://bttcscan.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| FANTOM | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://ftmscan.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| BOBA NETWORK | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://bobascan.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| FILECOIN MAINNET | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://filfox.info/en/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| ZKSYNC ERA | [`0x35e98c2b3894d71d3d4d7edb8b30e4f36e2f9179`](https://explorer.zksync.io//address/0x35e98c2b3894d71d3d4d7edb8b30e4f36e2f9179) |
| HYPEREVM | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://hyperevmscan.io/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| METIS | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://explorer.metis.io/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| POLYGON ZKEVM | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://zkevm.polygonscan.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| CORE DAO | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://scan.coredao.org/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| KAVA EVM | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://kavascan.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| MEGAETH | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://megaeth.blockscout.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| ROBINHOOD CHAIN | [`0x8e6fd69a77e88ee20ba4b4fbd59dfcda3ec0e98a`](https://robin.etherscan.io/address/0x8e6fd69a77e88ee20ba4b4fbd59dfcda3ec0e98a) |
| MANTLE | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://mantlescan.xyz//address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| ARC | [`0xE52abd50ad151ecDf56427effD715E703696a6B1`](https://arc.etherscan.io/address/0xE52abd50ad151ecDf56427effD715E703696a6B1) |
| ZETACHAIN | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://zetascan.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| BASE | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://basescan.org/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| PLASMA | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://plasmascan.to/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| HAQQ MAINNET | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://explorer.haqq.network/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| APECHAIN | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://apescan.io/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| MODE MAINNET | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://modescan.io/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| ARBITRUM ONE | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://arbiscan.io/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| CELO | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://celoscan.io/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| HEMI | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://explorer.hemi.xyz/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| AVALANCHE | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://snowtrace.io/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| BOBA BNB | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://bnb.bobascan.com//address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| LINEA MAINNET | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://lineascan.build/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| BERACHAIN | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://berascan.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| TATARA | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://explorer.tatara.katana.network/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| TAIKO MAINNET | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://taikoscan.io/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| SCROLL | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://scrollscan.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| BOKUTO | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://bokuto.katanascan.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| KATANA | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://katanascan.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| SEPOLIA | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://sepolia.etherscan.io/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |
| SKALE EUROPA HUB | [`0xac4c6e212a361c968f1725b4d055b47e63f80b75`](https://elated-tan-skat.explorer.mainnet.skalenodes.com/address/0xac4c6e212a361c968f1725b4d055b47e63f80b75) |

## Examples [Copy link and go to this section](https://docs.sushi.com/contracts/red-snwapper\#examples "Copy link and go to this section")

### Using a contract to call RedSnwapper [Copy link and go to this section](https://docs.sushi.com/contracts/red-snwapper\#using-a-contract-to-call-redsnwapper "Copy link and go to this section")

Below is an example Solidity contract that can be used to call RedSnwapper.

It expects "self" as the `source` parameter when calling the API, and will pre-fund RedSnwapper with the input tokens before executing the swap.
In case "sender" is used as the `source`, the contract can be simplified by removing the token transfer logic, although an `approve` call is still be needed.

The `source` parameter is disregarded when the input token is native (ETH), in which case the contract must be pre-funded with enough ETH to cover the swap.

```
contract RedSnwapperProxy {
  constant address NATIVE = 0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE;
  constant address RED_SNWAPPER = 0xac4c6e212a361c968f1725b4d055b47e63f80b75;

  function swap(bytes calldata data) external payable returns (uint256 amountOut) {
    // Skip the first 4 bytes (function selector), decode the input token and amountIn
    (address tokenIn, uint256 amountIn) = abi.decode(data[4:], (address, uint256));

    // If the "source" parameter used to call the API is "self", we need to pre-fund the contract
    uint256 nativeAmount = 0;
    if (tokenIn == NATIVE) {
      require(msg.value >= amountIn, "Not enough ETH sent");
      nativeAmount = amountIn;
    } else {
      IERC20(tokenIn).transfer(RED_SNWAPPER, amountIn);
    }

    // Call RedSnwapper
    (bool success, bytes memory returnData) = RED_SNWAPPER.call{value: nativeAmount}(data);
    require(success, "RedSnwapper call failed");

    amountOut = abi.decode(returnData, (uint256));
  }
}
```

Last updated: 10/22/2026, 09:15 AM

Copy page for AI

Ask AI...

Ctrl

I