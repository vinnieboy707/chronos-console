// PURPOSE: Use module or file in chronos-console.
'use strict';
const U = require('./urls.cjs');
const endpoint = 'https://node.example/rpc'; // the // in this string used to blank the rest of this line
const marker = '/* a marker, not a comment */'; // this /* used to open a comment that never closed
function run() { return U.hidden() + endpoint.length + marker.length; }
module.exports = { run };
