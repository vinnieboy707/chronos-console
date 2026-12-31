// PURPOSE: Chronos module or file in chronos-console.
'use strict';
const D = require('../lib/db.cjs');
D.selectHeartbeats({ from: () => ({ select: () => [] }) });
