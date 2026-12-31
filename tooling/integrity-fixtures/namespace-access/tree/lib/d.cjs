// PURPOSE: D module or file in chronos-console.
'use strict';
// Reached only from a test, through the export object: D.viaTest().
function viaTest() { return 5; }
module.exports = { viaTest };
