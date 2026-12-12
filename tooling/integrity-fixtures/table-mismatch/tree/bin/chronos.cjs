'use strict';
const D = require('../lib/db.cjs');
D.selectHeartbeats({ from: () => ({ select: () => [] }) });
