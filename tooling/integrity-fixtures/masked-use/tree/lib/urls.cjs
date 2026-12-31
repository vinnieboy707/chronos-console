// PURPOSE: Urls module or file in chronos-console.
'use strict';
// Reached only from a call that sits after two strings which look like comments. The old mask blanked the strings
// and then treated the second one as an open block comment, hiding every line below it to the end of the file.
function hidden() { return 1; }
module.exports = { hidden };
