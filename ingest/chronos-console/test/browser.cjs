// PURPOSE: Browser module or file in chronos-console.
'use strict';
// Playwright is optional in this suite. Docs: playwright.dev/docs/library (library mode: `npm i playwright`) and
// playwright.dev/docs/browsers (`npx playwright install --with-deps chromium` installs the browser and its OS
// libraries; `--only-shell` is enough for headless tests).
//
// A machine that has the package but cannot start the browser (no system libraries, no root to install them) must not
// fail the suite: probe() launches and closes one browser, and the tests skip with the exact fix. On such a machine,
// extract the browser's shared libraries somewhere and set CHRONOS_PLAYWRIGHT_LIBS to that folder — launch() prepends
// it to LD_LIBRARY_PATH for the browser process only (verified: Ubuntu 24.04, chromium-headless-shell, no root).
async function probe() {
  let pw;
  try { pw = require('playwright'); } catch (_) { return { why: 'Playwright is not installed here: npm i -D playwright && npx playwright install --with-deps chromium' }; }
  // no executablePath() check: it names the full browser, while a headless launch uses chromium-headless-shell
  // (`npx playwright install --only-shell chromium`), which is enough for these tests
  const libs = process.env.CHRONOS_PLAYWRIGHT_LIBS;
  const env = libs ? { ...process.env, LD_LIBRARY_PATH: [libs, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') } : process.env;
  const launch = (opts = {}) => pw.chromium.launch({ ...opts, env });
  try { const b = await launch(); await b.close(); } catch (e) {
    const first = String(e.message).split('\n')[0].replace(/^browserType\.launch: /, '').slice(0, 140);
    return { why: `Chromium cannot start here (${first}): run npx playwright install --with-deps chromium, or point CHRONOS_PLAYWRIGHT_LIBS at the browser's shared libraries` };
  }
  return { launch };
}

let cached = null;
/** one probe per process → { launch(opts) } or { why } (the skip reason, which names the fix) */
function ready() { return (cached = cached || probe()); }

module.exports = { ready };
