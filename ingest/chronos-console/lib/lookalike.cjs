'use strict';
// Address-poisoning guard (READINESS R-SEC-5, 2026-12-19). An attacker sends dust from an address made to look like
// one of your wallets, hoping it is copied from the wallet's history into a payout, an owner or an operator field. On
// 2026-12-14T23:18Z dust reached the owner wallet from 0xf98c1480…b2c362, which imitates the gas wallet 0xf98C2648…6362:
// the first four hex characters match and the last three. A wallet shows 0xf98C…6362, so ends are what a person checks.
//
// Rule: an address LOOKS ALIKE when it is not any wallet this install knows, yet shares its first ENDS and its last
// ENDS hex characters (any case) with one of them. ENDS is 3, so the incident above is caught; a match of 4 and 4 is
// caught too. A random address hits this for one known wallet about once in 16.7 million.
// The known wallets are the public addresses in the wallet keys below (never a key, never a secret). The places that
// take a destination or counterparty address from outside call this: lib/deploy.cjs preflight (owner, operator),
// lib/payout.cjs txs (owner, tax vault, payout wallet) and `chronos set` for a wallet key (checkSet).
const { isAddress } = require('./addr.cjs');

const ENDS = 3;
const WALLET_KEYS = Object.freeze(['GAS_WALLET_ADDRESS', 'CHRONOS_EXECUTOR_ADDRESS', 'PAYOUT_WALLET_ADDRESS', 'TAX_RESERVE_VAULT', 'OPERATING_TREASURY', 'CHRONOS_FLASH_ARB_ADDRESS', 'CONTRACT_ADDRESS']);
const hex = (a) => String(a).toLowerCase().slice(2);

/**
 * The public wallet addresses this install knows, read through get(key) from WALLET_KEYS plus any `extra`
 * [{ name, address }]. Returns [{ name, address }] with each address once (lowercase), named by every key that holds it.
 * A value that is not a 0x address is skipped.
 */
function knownWallets(get, extra = []) {
  const by = new Map();
  const add = (name, v) => {
    if (!isAddress(v)) return;
    const a = String(v).toLowerCase();
    if (by.has(a)) { if (!by.get(a).name.split(' / ').includes(name)) by.get(a).name += ' / ' + name; } else by.set(a, { name, address: a });
  };
  for (const k of WALLET_KEYS) { let v; try { v = get(k); } catch (_) { v = undefined; /* an unreadable key is simply not known */ } add(k, v); }
  for (const e of extra || []) if (e) add(e.name, e.address);
  return [...by.values()];
}

/**
 * The known wallet that `address` imitates, or null: another known wallet (not the same address, any case) whose first
 * ENDS and last ENDS hex characters match. Being configured does not clear an address: a poisoned address saved as the
 * payout wallet still imitates the gas wallet. Null for a value that is not an address.
 */
function imitates(address, known) {
  if (!isAddress(address)) return null;
  const a = hex(address);
  return (known || []).find((k) => { const b = hex(k.address); return b !== a && a.slice(0, ENDS) === b.slice(0, ENDS) && a.slice(-ENDS) === b.slice(-ENDS); }) || null;
}

/** One refusal line for `role` when `address` imitates a known wallet, else null. */
function why(address, known, role) {
  const k = imitates(address, known);
  return k ? `${role} ${address} looks like ${k.name} ${k.address} (same first and last ${ENDS} hex characters) but is not it: address poisoning? Copy the address from your own records, never from a transaction history` : null;
}

/** Refusal lines for every { role, address } pair that imitates a known wallet; empty when none does. */
function refusals(roles, known) {
  return (roles || []).map((r) => why(r.address, known, r.role)).filter(Boolean);
}

/** Returns `address` unchanged, or throws naming the role, the address and the wallet it imitates. */
function assertNotLookalike(address, known, role) {
  const w = why(address, known, role);
  if (w) throw new Error(w);
  return address;
}

/**
 * `chronos set KEY VALUE` for a wallet key: the refusal text when VALUE imitates a wallet already configured (read
 * through get), or null when it may be saved. Keys that are not wallet keys are never refused here.
 */
function checkSet(key, value, get) {
  if (!WALLET_KEYS.includes(key)) return null;
  const w = why(value, knownWallets(get), key);
  return w ? 'not saved: ' + w : null;
}

module.exports = { ENDS, WALLET_KEYS, knownWallets, imitates, refusals, assertNotLookalike, checkSet };
