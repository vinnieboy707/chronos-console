// PURPOSE: Orphan module or file in chronos-console.
'use strict';
// Reached by nothing at all. The rule must still report it, whatever the mask does.
function orphan() { return 2; }
module.exports = { orphan };
