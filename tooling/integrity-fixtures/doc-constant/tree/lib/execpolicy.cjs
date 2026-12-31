// PURPOSE: Execpolicy module or file in chronos-console.
'use strict';
const POLICY = [{ key: 'CHRONOS_MODE', def: 'auto', oneOf: ['auto', 'shadow'], what: 'mode' }];
function policy() { return POLICY[0]; }
module.exports = { POLICY, policy };
