'use strict';
const test = require('node:test');
const D = require('../lib/db.cjs');
test('read', () => { D.selectHeartbeats({ from: () => ({ select: () => [] }) }); });
