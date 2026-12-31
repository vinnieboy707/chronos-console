// PURPOSE: B module or file in chronos-console.
'use strict';
function baseUrl() { return 'https://a.example'; }
function viaDestructure() { return 1; }
function viaReexport() { return 2; }
function viaDefault() { return 3; }
module.exports = { baseUrl, viaDestructure, viaReexport, viaDefault };
