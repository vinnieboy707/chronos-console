# MetaMask planted bugs (cell E) for test/mutate.cjs

Paste these 22 lines into the M array of test/mutate.cjs (same shape as its entries: [file, from, to, what breaks, tests]).
Each was applied alone to the dev tree (2.9.22 + cell E), the named test file run, and the file restored; all 22 made
test/walletbridge.test.cjs fail, and lib/walletbridge.cjs and tui/owner.cjs were byte-identical afterwards (md5 checked).
The 6 walletbridge entries already in test/mutate.cjs still match the rebuilt code exactly and stay as they are.

```js
 ["tui/owner.cjs","if (o !== ethers.getAddress(account)) return `MetaMask account","if (false) return `MetaMask account","a MetaMask account that is not the contract owner may connect",["test/walletbridge.test.cjs"]],
 ["tui/owner.cjs","catch (e) { return `could not read owner()","catch (e) { return null; return `could not read owner()","owner() unreadable: the owner check lets any account through",["test/walletbridge.test.cjs"]],
 ["tui/owner.cjs","if (o === null) return `there is no contract at","if (false) return `there is no contract at","an address without a contract passes the owner check",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","try { why = checkAccount ? await checkAccount(a) : null; }","try { why = null; }","the bridge connects MetaMask without the owner check",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","if (!hosts().has(h)) return send(res, 421, 'text/plain', 'wrong host');","","the MetaMask page answers a rebound host name (DNS rebinding)",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","linkHost = 'localhost',","linkHost = '127.0.0.1',","the link names 127.0.0.1, which MetaMask Mobile on Android refuses",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","function pick(){const mm=found.find((f)=>RDNS.includes(String(f.info.rdns)));","function pick(){const mm=window.ethereum?{provider:window.ethereum,info:{name:'injected',rdns:'x'}}:found.find((f)=>RDNS.includes(String(f.info.rdns)));","the page uses whatever wallet is window.ethereum instead of MetaMask (EIP-6963)",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","if(found.length)return null;","if(found.length)return {p:found[0].provider,name:found[0].info.name};","a browser without MetaMask connects another wallet",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","const n=x&&x.data&&x.data.originalError&&x.data.originalError.code;","const n=undefined;","MetaMask Mobile's nested 4902 is missed: Arbitrum One is never added",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","chainId:parseInt(await W.p.request({method:'eth_chainId'}),16),pid:PID","chainId:CH.chainId,pid:PID","the page reports Arbitrum One whatever chain MetaMask is on",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","if (b.kind === 'accountsChanged' && account && ethers.isAddress(b.account || '') && ethers.getAddress(String(b.account).toLowerCase()) === account) return json(res, 200, {});","","MetaMask announcing the same account again stops the run",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","if (current && current.handed && b.pid !== pid) {","if (false) {","a reload while MetaMask is asking re-offers a step that may have been sent",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","if (me.handed) { stopAll(","if (false) { stopAll(","a step handed to MetaMask that times out is reported as nothing sent",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","if (BigInt(r.value || 0) !== BigInt(t.value || 0)) throw","if (false) throw","a MetaMask transaction with another ETH value is accepted",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","if (r.chainId !== undefined && r.chainId !== null && BigInt(r.chainId) !== BigInt(ARBITRUM.chainId)) throw stop(","if (false) throw stop(","a transaction your node reports for another chain is accepted",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","if (t.chainId !== undefined && t.chainId !== null && BigInt(t.chainId) !== BigInt(ARBITRUM.chainId)) throw new Error(`transaction is for chain","if (false) throw new Error(`transaction is for chain","a transaction for another chain reaches the MetaMask page",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","Object.assign({from:acct,chainId:CH.hex},r.tx)","Object.assign({from:acct},r.tx)","MetaMask is not told the chain, so it would send on whatever network it is on",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","if(!a||!a[0]||a[0].toLowerCase()!==acct.toLowerCase()){","if(false){","a step is handed to MetaMask after you switched account without an event",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","if (f.maxFeePerGas) fees = { maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas || 0n };","if (f.maxFeePerGas) fees = { maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas || 0n, gasPrice: f.gasPrice };","gasPrice is mixed with the EIP-1559 fee cap (MetaMask refuses both)",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","if(Date.now()-since>=GIVEUP){","if(false){","the page keeps polling forever after Chronos stopped",["test/walletbridge.test.cjs"]],
 ["tui/owner.cjs","  if (phone) await (d.clearClipboard || clearClipboard)();\n","","the MetaMask link stays on the phone's clipboard after connecting",["test/walletbridge.test.cjs"]],
 ["lib/walletbridge.cjs","if (e && e.code === 'EADDRINUSE') {","if (false) {","another program on the second loopback (::1) can receive the localhost link",["test/walletbridge.test.cjs"]],
```

Run log (one line per bug):

```
#0 CAUGHT: a MetaMask account that is not the contract owner may connect · by: only the contract's owner (owner() read on chain) can connect: another | the owner check reads owner() of the real contract bytecode on chain a
#1 CAUGHT: owner() unreadable: the owner check lets any account through · by: the owner check reads owner() of the real contract bytecode on chain a
#2 CAUGHT: an address without a contract passes the owner check · by: the owner check reads owner() of the real contract bytecode on chain a
#3 CAUGHT: the bridge connects MetaMask without the owner check · by: only the contract's owner (owner() read on chain) can connect: another | a connection is refused until the account passes the owner check; a re
#4 CAUGHT: the MetaMask page answers a rebound host name (DNS rebinding) · by: the bridge refuses every request without its secret link, from another
#5 CAUGHT: the link names 127.0.0.1, which MetaMask Mobile on Android refuses · by: MetaMask signing: the real page deploys contract v2.3 and sends a setu | the bridge refuses every request without its secret link, from another | on the phone: the localhost link goes to the MetaMask app and the clip
#6 CAUGHT: the page uses whatever wallet is window.ethereum instead of MetaMask (EIP-6963) · by: MetaMask is chosen among the wallets in the browser (EIP-6963), never 
#7 CAUGHT: a browser without MetaMask connects another wallet · by: MetaMask is chosen among the wallets in the browser (EIP-6963), never 
#8 CAUGHT: MetaMask Mobile's nested 4902 is missed: Arbitrum One is never added · by: test/walletbridge.test.cjs
#9 CAUGHT: the page reports Arbitrum One whatever chain MetaMask is on · by: MetaMask on another network: Arbitrum One is added (4902, nested as Me
#10 CAUGHT: MetaMask announcing the same account again stops the run · by: a connection is refused until the account passes the owner check; a re
#11 CAUGHT: a reload while MetaMask is asking re-offers a step that may have been sent · by: test/walletbridge.test.cjs
#12 CAUGHT: a step handed to MetaMask that times out is reported as nothing sent · by: no answer from the page: "nothing was sent" only when the step never r | test/walletbridge.test.cjs
#13 CAUGHT: a MetaMask transaction with another ETH value is accepted · by: the MetaMask signer refuses a transaction that differs from the one Ch
#14 CAUGHT: a transaction your node reports for another chain is accepted · by: the MetaMask signer refuses a transaction that differs from the one Ch
#15 CAUGHT: a transaction for another chain reaches the MetaMask page · by: test/walletbridge.test.cjs
#16 CAUGHT: MetaMask is not told the chain, so it would send on whatever network it is on · by: MetaMask signing: the real page deploys contract v2.3 and sends a setu
#17 CAUGHT: a step is handed to MetaMask after you switched account without an event · by: MetaMask announcing the same account again changes nothing; another ac
#18 CAUGHT: gasPrice is mixed with the EIP-1559 fee cap (MetaMask refuses both) · by: the MetaMask signer refuses a transaction that differs from the one Ch
#19 CAUGHT: the page keeps polling forever after Chronos stopped · by: the page stops (and says so) when Chronos no longer answers
#20 CAUGHT: the MetaMask link stays on the phone's clipboard after connecting · by: on the phone: the localhost link goes to the MetaMask app and the clip
#21 CAUGHT: another program on the second loopback (::1) can receive the localhost link · by: the bridge does not start when another program holds its second loopba | test/walletbridge.test.cjs
```
