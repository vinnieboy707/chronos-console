// PURPOSE: Reexport module or file in chronos-console.
'use strict';
const b = require('./b.cjs');
module.exports = { viaReexport: b.viaReexport };
