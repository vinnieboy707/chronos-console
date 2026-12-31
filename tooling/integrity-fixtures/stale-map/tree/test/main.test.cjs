// PURPOSE: Main.test module or file in chronos-console.
'use strict';
const test = require('node:test');
const M = require('../lib/main.cjs');
test('main', () => { M.main(); });
