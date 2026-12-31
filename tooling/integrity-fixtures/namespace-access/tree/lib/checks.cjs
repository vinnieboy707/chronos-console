// PURPOSE: Checks module or file in chronos-console.
'use strict';
// The real shape: checks are dispatched by a string key, so the entry point names CHECKS and run, never baseUrl.
const BS = require('./b.cjs');
const CHECKS = {
  witness: { run: () => BS.baseUrl() },
};
module.exports = { CHECKS };
