// PURPOSE: Destructure module or file in chronos-console.
'use strict';
const { viaDestructure } = require('./b.cjs');
function take() { return viaDestructure(); }
module.exports = { take };
