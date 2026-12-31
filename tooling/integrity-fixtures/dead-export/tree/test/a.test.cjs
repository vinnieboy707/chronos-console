// PURPOSE: A.test module or file in chronos-console.
'use strict';
const test = require('node:test');
const A = require('../lib/a.cjs');
test('used', () => { A.used(); });
