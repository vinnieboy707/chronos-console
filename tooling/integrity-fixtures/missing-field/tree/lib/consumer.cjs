'use strict';
const P = require('./producer.cjs');
function use() { const r = P.make(); return r.missing; }
module.exports = { use };
