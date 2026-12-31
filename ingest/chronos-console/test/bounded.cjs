// PURPOSE: Bounded module or file in chronos-console.
'use strict';
// A wait must settle on its own terms. Some promises in this suite only settle on a long production timer (the
// MetaMask bridge gives a step 15 minutes) or on node's per-test timeout (10 minutes). A regression then reads as a
// timeout kill instead of a failed assertion, and it stalls every later check. bound() races the wait against a short
// guard, so the test fails in seconds with a message that names the wait.
//
// Rule (enforced by test/waits.test.cjs): every await of a bridge promise, and every await of a long-running
// process/UI promise, goes through bound().
//
// The guard timer is deliberately NOT unref'd. An unref'd guard cannot keep the event loop alive, so when the awaited
// promise is the only thing left (a bridge request that never answers, a stand-in that holds no handle) node ends the
// loop first and cancels the test with "Promise resolution is still pending but the event loop has already resolved":
// the named failure this helper exists to give never arrives. finally() clears the timer the moment the race settles,
// so a ref'd guard keeps nothing alive after the wait is over.
function bounded(p, ms, what) {
  let t;
  const guard = new Promise((_, rej) => {
    t = setTimeout(() => rej(new Error(`${what || 'this wait'} did not settle within ${ms} ms`)), ms);
  });
  return Promise.race([p, guard]).finally(() => clearTimeout(t));
}

module.exports = { bounded };
