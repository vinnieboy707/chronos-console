'use strict';
function scrub(text) {
  const { redact } = require('./safety.cjs');
  return redact(String(text)).replace(/\b0x[0-9a-fA-F]{64}\b/g, '[64-hex redacted]').replace(/\b(sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/g, '[token redacted]').replace(/\b[A-Za-z0-9_-]{32,}\b/g, (m) => (/[0-9]/.test(m) && /[A-Za-z]/.test(m) ? '[token redacted]' : m));
}
module.exports = { scrub };
