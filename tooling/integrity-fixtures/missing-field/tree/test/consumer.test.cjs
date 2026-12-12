'use strict';
const test = require('node:test');
const C = require('../lib/consumer.cjs');
test('use', () => { C.use(); });
