'use strict';
// A wait must settle on its own terms. Some promises in this suite only settle on a long production timer (the
// MetaMask bridge gives a step 15 minutes) or on node's per-test timeout (10 minutes). A regression then reads as a
// timeout kill instead of a failed assertion, and it stalls every later check. bound() races the wait against a short
// guard, so the test fails in seconds with a message that names the wait.
//
// Rule (enforced by test/waits.test.cjs): every await of a bridge promise, and every await of a long-running
// process/UI promise, goes through bound().
function bounded(p, ms, what) {
  let t;
  const guard = new Promise((_, rej) => {
    t = setTimeout(() => rej(new Error(`${what || 'this wait'} did not settle within ${ms} ms`)), ms);
    if (t.unref) t.unref();
  });
  return Promise.race([p, guard]).finally(() => clearTimeout(t));
}

module.exports = { bounded };
