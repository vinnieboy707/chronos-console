'use strict';
const SECRET_NAME = /(^\.env|\.env$|\.env\.|secret|passw|private.?key|keystore|mnemonic|seed|wallet.?backup|credential|\.pem$|\.key$|id_rsa|chronos-keys\.enc)/i;
module.exports = { SECRET_NAME };
