// PURPOSE: Chronos module or file in chronos-console.
'use strict';
const { CHECKS } = require('../lib/checks.cjs');
const key = process.argv[2] || 'witness';
CHECKS[key].run();
require('../lib/destructure.cjs').take();
require('../lib/reexport.cjs').viaReexport();
require('../lib/default.cjs').viaDefault();
