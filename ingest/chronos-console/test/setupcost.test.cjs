// PURPOSE: Setupcost.test module or file in chronos-console.
'use strict';
// `chronos deploy --plan` on a fresh deploy prices the setup calls from lib/deploy.cjs SETUP_GAS, because the calls go
// to an address that does not exist yet and the node would price an empty account at 21,000. A table like that is only
// honest while it matches the artifact: this file deploys the shipped V3 build to the local EVM and calls every setter
// with the arguments the planner produces, so a contract change that moves any of them fails here instead of quietly
// understating the bill the owner reads before typing YES.
const test = require('node:test');
const assert = require('node:assert');
const { ethers } = require('ethers');
const D = require('../lib/deploy.cjs');
const evm = require('./evm.cjs');

const AAVE = '0x794a61358D6845594F94dc1DB02A252b5b4814aD';
const LENDERS = { vault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8', morpho: '0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb', v4: '0x1F98400000000000000000000000000000000004' };
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';

test('the fresh-deploy setup table is what the shipped artifact\'s own setters cost', async () => {
  const art = D.artifactFor({ v3: true });
  const bp = new ethers.BrowserProvider(evm.provider({ chain: { chainId: 42161, hardfork: 'shanghai' }, wallet: { totalAccounts: 2, defaultBalance: 100 }, logging: { quiet: true } }));
  const s = await bp.getSigner(0);
  const c = await new ethers.ContractFactory(art.abi, art.bytecode, s).deploy(...D.ctorArgs(art, AAVE, LENDERS));
  await c.waitForDeployment();
  const addr = await c.getAddress();
  const I = new ethers.Interface(art.abi);
  // one call per setter the planner emits, with the same shapes it emits (fee 31 on a V2 factory is the worst case)
  const cases = {
    setOperator: [USDC, true],
    setRouter: ['0xE592427A0AEce92De3Edee1F18E0157C05861564', true],
    setFactory: ['0xc35DADB65012eC5796536bD9864eD8773aBc74C4', true, 31],
    setV3Lookup: ['0x88a60ee77392577c355C0acb2A8d476D5a4EC03a', 1],
    setCurvePool: ['0x7f90122BF0700F9E7e1F688fe926940E8839F353', true],
    setMaxLoan: [USDC, 30005220609n],
    setToken: [USDC, true],
  };
  assert.deepStrictEqual(Object.keys(cases).sort(), Object.keys(D.SETUP_GAS).sort(), 'every setter in the table is measured here, and every setter measured here is in the table');
  for (const [fn, args] of Object.entries(cases)) {
    const r = await (await s.sendTransaction({ to: addr, data: I.encodeFunctionData(fn, args) })).wait();
    assert.strictEqual(r.gasUsed, D.SETUP_GAS[fn], `${fn} costs ${r.gasUsed} gas; SETUP_GAS says ${D.SETUP_GAS[fn]} — update the table with the measured number`);
  }
});

test('a fresh-deploy plan covers every listed step without estimating against an address that does not exist', async () => {
  let estimated = 0;
  const provider = { getFeeData: async () => ({ gasPrice: 40000000n }), estimateGas: async () => { estimated++; throw new Error('no contract yet'); } };
  const ethPrice8 = 157341000000n; // $1,573.41 with 8 decimals
  const steps = [
    { fn: 'setRouter', title: 'setRouter(router, true)', why: 'a router' },
    { fn: 'setFactory', title: 'setFactory(factory, true, 31)', why: 'a V2 factory' },
    { id: 'gas', title: 'send 0.001 ETH to the executor', to: '0x' + '11'.repeat(20), value: 10n ** 15n },
  ];
  const p = await D.priceFreshSetup(provider, steps, ethPrice8);
  // read the table instead of restating it: a recompile that shifts gas must not silently disagree with this test
  assert.deepStrictEqual(p.rows.map((r) => r.gas), [(D.SETUP_GAS.setRouter * 120n) / 100n, (D.SETUP_GAS.setFactory * 120n) / 100n, 21000n], 'each step gets its measured gas plus the 20 % the live price adds');
  assert.strictEqual(estimated, 0, 'nothing was estimated against an address with no code');
  assert.strictEqual(p.value, 10n ** 15n, 'the executor top-up is real ETH, counted apart from gas');
  assert.ok(p.worstUsd > 0 && Number.isFinite(p.worstUsd), 'the total is priced in USD');
  assert.ok(p.worstUsd > 0.0);
  await assert.rejects(() => D.priceFreshSetup(provider, [{ fn: 'setSomethingNew', title: 'x', why: 'y' }], ethPrice8), /no measured gas/, 'a setter with no measured gas refuses instead of printing a total it cannot stand behind');
});
