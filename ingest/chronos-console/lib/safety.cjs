// PURPOSE: Safety module or file in chronos-console.
'use strict';
// Safety helpers used everywhere text from outside reaches the screen or a log.
// 1) redact(): error messages from RPC libraries can contain your node URL (with its API key). Strip it.
// 2) clean():  token symbols and file contents are untrusted. A symbol containing terminal escape codes could
//    rewrite your screen, so control characters are removed and length is capped.
const URL_RE = /\b(?:https?|wss?):\/\/[^\s"'<>)]+/gi;
const KEYISH_RE = /\b[A-Za-z0-9_-]{32,}\b/g;              // long API-key-like tokens
const HEX64_RE = /\b0x[0-9a-fA-F]{64}\b/g;               // 32-byte hex (could be a private key)
const ADDR40_RE = /\b0x[0-9a-fA-F]{40}\b/g;              // 20-byte hex: a public address, which holds no secret

function redact(msg) {
  // A 42-character address matches KEYISH_RE, but masking it turns a command the page shows into one nobody can run
  // ("--owner [redacted]"). Addresses are public; it stays readable while every key-shaped token is still scrubbed.
  const addresses = [];
  return String((msg === null || msg === undefined) ? '' : msg)
    .replace(URL_RE, '[rpc-url]')
    .replace(HEX64_RE, '0x[64-hex]')
    .replace(ADDR40_RE, (a) => `\u0000${addresses.push(a) - 1}\u0000`)
    .replace(KEYISH_RE, '[redacted]')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => addresses[Number(i)]);
}
/**
 * Redact a JSON-able value without breaking it. redact() is a text scrubber: applied to already-serialized JSON it can
 * eat the backslash of an escaped quote (e.g. href=\"https://…\") and produce unparseable JSON. Redacting each
 * string value BEFORE serialization keeps every secret out while the structure stays valid. Returns a redacted clone.
 */
function redactJson(value) {
  return JSON.parse(JSON.stringify(value, (k, v) => (typeof v === 'string' ? redact(v) : v)));
}
function clean(s, max = 40) {
  // eslint-disable-next-line no-control-regex
  const t = String((s === null || s === undefined) ? '' : s).replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '').trim();
  return [...t].slice(0, max).join('');
}
/**
 * A rejection or error left behind by a connection the engine already closed or replaced (ethers' websocket provider
 * when a feed reconnects; the socket library when a socket is closed while still connecting). They carry no work and
 * must never end the engine. Anything else is still fatal. More than 50 in 10 minutes is treated as fatal too, so a
 * real loop is never hidden.
 */
const BENIGN = [/provider destroyed; cancelled request/, /WebSocket was closed before the connection was established/, /operation="eth_(un)?subscribe".*UNSUPPORTED_OPERATION|UNSUPPORTED_OPERATION.*operation="eth_(un)?subscribe"/];
const benignSeen = [];
function benignNetworkError(e, now = Date.now()) {
  const m = String((e && (e.shortMessage ? e.shortMessage + ' ' + (e.message || '') : e.message)) || e);
  if (!BENIGN.some((r) => r.test(m))) return false;
  while (benignSeen.length && now - benignSeen[0] > 600000) benignSeen.shift();
  benignSeen.push(now);
  return benignSeen.length <= 50;
}
module.exports = { benignNetworkError, redact, redactJson, clean };
