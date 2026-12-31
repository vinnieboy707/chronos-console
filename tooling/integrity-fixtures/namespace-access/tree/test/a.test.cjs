// PURPOSE: A.test module or file in chronos-console.
'use strict';
const test = require('node:test');
const { probe } = require('../lib/use.cjs');
test('probe', () => { probe(); });
