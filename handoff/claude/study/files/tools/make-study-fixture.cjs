'use strict';
// builds test/fixtures/study-etherscan.json from test/fixtures/arb-0xd3248f.json (real) + values read on Blockscout
// 2026-11-28 (real) + synthetic one-pool swaps (labelled). Usage: node make-study-fixture.cjs <scanner root>
const fs = require('fs'); const path = require('path');
const S = process.argv[2]; const FX = require(path.join(S, 'test/fixtures/arb-0xd3248f.json'));
const hx = (n) => '0x' + BigInt(n).toString(16);
const B = FX.blockNumber, TXI = FX.receipt.index;
const logs = FX.receipt.logs.map((l) => ({ address: l.address.toLowerCase(), topics: l.topics, data: l.data, blockNumber: hx(B), transactionHash: FX.tx, transactionIndex: hx(TXI), logIndex: hx(l.index), removed: false }));
const out = {
  _source: {
    built: '2026-11-28 by wip/cellK-files/tools/make-study-fixture.cjs',
    real: [
      'receipt: test/fixtures/arb-0xd3248f.json (copied from Blockscout), re-shaped as Etherscan proxy eth_getTransactionReceipt answers (hex quantities)',
      'transaction: Blockscout get_transaction_info 0xd3248f… (2026-11-28): raw input, type 2, nonce 141834, maxFeePerGas 22498000, maxPriorityFeePerGas 2400000',
      'block 528356999 baseFeePerGas 20000000 (Blockscout)',
      'factory() of both pools = 0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865 (PancakeSwap V3 factory; Blockscout read_contract 2026-11-28)',
      'Aave oracle 0xb56c2F0B… getSourceOfAsset(WETH) = 0xbD41b154…, its aggregator() = 0xa5E1a369… (Blockscout read_contract 2026-11-28)',
    ],
    synthetic: 'everything under "synthetic": one-pool swap logs, the block-by-time answers, the oracle price and the AnswerUpdated rounds, the txlist answer. They are made up to exercise paging, windows and pricing; they are NOT chain data.',
    realCounterpart: 'api.etherscan.io (V2, chainid 42161) with your key: chronos verify-real study-source re-reads this transaction live',
  },
  tx: FX.tx, blockNumber: B,
  receipt: { blockHash: '0x' + 'ab'.repeat(32), blockNumber: hx(B), contractAddress: null, cumulativeGasUsed: hx(1000000), effectiveGasPrice: hx(FX.receipt.effectiveGasPrice), from: FX.receipt.from.toLowerCase(), gasUsed: hx(FX.receipt.gasUsed), logs, status: '0x1', to: FX.receipt.to.toLowerCase(), transactionHash: FX.tx, transactionIndex: hx(TXI), type: '0x2' },
  transaction: { blockNumber: hx(B), from: FX.receipt.from.toLowerCase(), gas: hx(7500006), gasPrice: hx(22400000), maxFeePerGas: hx(22498000), maxPriorityFeePerGas: hx(2400000), hash: FX.tx, input: '0x00000000000000001f7e16870000000000000000008094ed27173d7800000002010000004bfc22a4da7f31f8a912a79a7e44a822398b43900100000054076c901d4fdf76c1fa1f77fafc3fc1022adbe5', nonce: hx(141834), to: FX.receipt.to.toLowerCase(), transactionIndex: hx(TXI), value: '0x0', type: '0x2' },
  block: { number: hx(B), baseFeePerGas: hx(FX.baseFeePerGas), timestamp: hx(Date.parse(FX._source.facts.timestamp) / 1000) },
  factories: { '0x54076c901d4fdf76c1fa1f77fafc3fc1022adbe5': '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865', '0x4bfc22a4da7f31f8a912a79a7e44a822398b4390': '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865' },
  aave: { oracle: '0xb56c2F0B653B2e0b10C9b928C8580Ac5Df02C7C7', wethSource: '0xbD41b1548a5A06544cBcf87c0c54864312842C00', wethAggregator: '0xa5E1a36938769cbd5a26f5e19D8FCB379f597c83' },
  synthetic: {
    _note: 'SYNTHETIC, not chain data',
    blockAtTime: { anchorBlock: B, anchorTs: Date.parse(FX._source.facts.timestamp) / 1000, blocksPerSecond: 4 },
    wethPrice8: '164441000000', addressesProvider: '0xa97684ead0e402dC232d5A977953DF7ECBaB3CDb',
    rounds: [[B - 50000, '160000000000'], [B - 10, '164441000000']],
    oneSwapPools: 'the test makes one-pool V3 swaps in pools 0x00..01 to 0x00..ff, one per synthetic transaction: never candidates',
  },
};
fs.writeFileSync(path.join(S, 'test/fixtures/study-etherscan.json'), JSON.stringify(out, null, 1) + '\n');
console.log('wrote', logs.length, 'logs');
