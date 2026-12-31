// PURPOSE: Addr module or file in chronos-console.
'use strict';
// The one 0x-address pattern. This module exists because 22 files each carried their own copy, which is how a rule
// drifts. Two behaviours, kept apart on purpose:
//   · ADDR        any mix of case, exactly 20 bytes — the engine's check everywhere;
//   · ADDR_LOWER  lowercase only — two call sites have always refused a mixed-case value (relay's contract field and
//                 research's pool map, which lowercases first); that is deliberate, not a bug to "fix" here.
// EIP-55 checksums are NOT validated here: callers that need a canonical address pass the value through getAddress().
// test/strict.test.cjs fails if any module outside this file writes its own 0x pattern.
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const ADDR_LOWER = /^0x[0-9a-f]{40}$/;
// an address or the literal "off" (a catalog format check)
const ADDR_OR_OFF = /^(off|0x[0-9a-fA-F]{40})$/;
/** true for a 0x-prefixed 20-byte hex string (any case); false for everything else, including '' */
const isAddress = (v) => ADDR.test(v || '');

module.exports = { ADDR, ADDR_LOWER, ADDR_OR_OFF, isAddress };
