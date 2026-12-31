// PURPOSE: Consumer.test module or file in chronos-console.
'use strict';
const test = require('node:test');
const C = require('../lib/consumer.cjs');
test('use', () => { C.use(); });
