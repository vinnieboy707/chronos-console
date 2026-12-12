'use strict';
const test = require('node:test');
const E = require('../lib/execpolicy.cjs');
test('policy', () => { E.policy(); });
