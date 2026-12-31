// PURPOSE: Ns.test module or file in chronos-console.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const D = require('../lib/d.cjs');
test('a test reaches the helper through the object', () => { assert.equal(D.viaTest(), 5); });
