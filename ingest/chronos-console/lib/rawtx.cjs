// PURPOSE: Rawtx module or file in chronos-console.
'use strict';
// Read a signed transaction's bytes without a library: Keccak-256 (the hash Ethereum uses) and the RLP envelope of an
// EIP-1559 (type 2) transaction. Read-only: nothing here signs, holds a key, or talks to a network. It exists so the
// direct sequencer lane (lib/seqsubmit.cjs) can check the exact bytes it is handed before it forwards them, with no
// dependency that could change underneath it.
// Keccak-256 is FIPS 202's sponge (rate 136 bytes, 24 rounds of Keccak-f[1600]) with the original 0x01 padding byte;
// SHA3-256 is the same sponge with 0x06. test/seqsubmit.test.cjs proves the sponge against Node's own sha3-256 at every
// length up to several blocks, then the 0x01 variant against published Keccak-256 vectors.

const MASK = (1n << 64n) - 1n;
const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n, 0x000000000000808bn, 0x0000000080000001n,
  0x8000000080008081n, 0x8000000000008009n, 0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n,
  0x000000000000800an, 0x800000008000000an, 0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
// rotation offset of lane (x, y), indexed x + 5y
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
const rotl = (v, n) => (n === 0 ? v : ((v << BigInt(n)) | (v >> BigInt(64 - n))) & MASK);

function permute(A) {
  const C = new Array(5); const B = new Array(25);
  for (let r = 0; r < 24; r++) {
    for (let x = 0; x < 5; x++) C[x] = A[x] ^ A[x + 5] ^ A[x + 10] ^ A[x + 15] ^ A[x + 20];
    for (let x = 0; x < 5; x++) { const d = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1); for (let y = 0; y < 25; y += 5) A[x + y] ^= d; }
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(A[x + 5 * y], ROT[x + 5 * y]);
    for (let y = 0; y < 25; y += 5) for (let x = 0; x < 5; x++) A[x + y] = B[x + y] ^ (~B[((x + 1) % 5) + y] & MASK & B[((x + 2) % 5) + y]);
    A[0] ^= RC[r];
  }
}

/** the 256-bit sponge: pad 0x01 = Keccak-256 (Ethereum), 0x06 = SHA3-256 (FIPS 202) → Buffer(32) */
function sponge256(input, pad) {
  const msg = Buffer.from(input);
  const rate = 136;
  const blocks = Math.floor(msg.length / rate) + 1;
  const p = Buffer.alloc(blocks * rate);
  msg.copy(p);
  p[msg.length] ^= pad;
  p[p.length - 1] ^= 0x80;
  const A = new Array(25).fill(0n);
  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < rate / 8; i++) A[i] ^= p.readBigUInt64LE(b * rate + i * 8);
    permute(A);
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) out.writeBigUInt64LE(A[i], i * 8);
  return out;
}

/** Keccak-256 of bytes (Buffer, Uint8Array or 0x-hex string) → '0x' + 64 lowercase hex */
function keccak256(data) { return '0x' + sponge256(toBytes(data), 0x01).toString('hex'); }
/** SHA3-256 (only to prove the sponge against Node's own implementation) */
function sha3_256(data) { return '0x' + sponge256(toBytes(data), 0x06).toString('hex'); }

function toBytes(data) {
  if (typeof data === 'string') {
    if (!/^0x([0-9a-fA-F]{2})*$/.test(data)) throw new Error('raw transaction: not 0x-prefixed whole bytes of hex');
    return Buffer.from(data.slice(2), 'hex');
  }
  if (data instanceof Uint8Array) return Buffer.from(data);
  throw new Error('raw transaction: expected hex text or bytes');
}

/** RLP: one item at offset → { value: Buffer | item[], end } (strict: a length that runs past the input throws) */
function rlpItem(b, o) {
  if (o >= b.length) throw new Error('rlp: read past the end');
  const t = b[o];
  const need = (start, len) => { if (start + len > b.length) throw new Error('rlp: length runs past the end'); };
  const lenOf = (start, n) => { need(start, n); if (n > 4) throw new Error('rlp: length too long'); let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[start + i]; return v; };
  if (t < 0x80) return { value: b.subarray(o, o + 1), end: o + 1 };
  if (t <= 0xb7) { const len = t - 0x80; need(o + 1, len); return { value: b.subarray(o + 1, o + 1 + len), end: o + 1 + len }; }
  if (t <= 0xbf) { const n = t - 0xb7; const len = lenOf(o + 1, n); need(o + 1 + n, len); return { value: b.subarray(o + 1 + n, o + 1 + n + len), end: o + 1 + n + len }; }
  let start, len;
  if (t <= 0xf7) { start = o + 1; len = t - 0xc0; } else { const n = t - 0xf7; len = lenOf(o + 1, n); start = o + 1 + n; }
  need(start, len);
  const items = []; let i = start;
  while (i < start + len) { const it = rlpItem(b, i); items.push(it.value); i = it.end; }
  if (i !== start + len) throw new Error('rlp: list length does not match its items');
  return { value: items, end: start + len };
}

/** RLP-decode a whole buffer: exactly one item and nothing after it */
function rlpDecode(b) {
  const it = rlpItem(b, 0);
  if (it.end !== b.length) throw new Error('rlp: bytes after the item');
  return it.value;
}

const big = (v) => { if (!Buffer.isBuffer(v)) throw new Error('rlp: expected a number, got a list'); return v.length ? BigInt('0x' + v.toString('hex')) : 0n; };

/**
 * A signed EIP-1559 transaction's bytes → its fields. Throws on anything else (a legacy or another typed transaction,
 * a short list, an unsigned one). The signature is read but not verified: the lane checks the bytes against the
 * executor's own record instead (lib/seqsubmit.cjs).
 */
function decodeType2(raw) {
  const b = toBytes(raw);
  if (!b.length || b[0] !== 0x02) throw new Error(`raw transaction: type ${b.length ? '0x' + b[0].toString(16) : 'none'}, expected 0x2 (EIP-1559)`);
  const f = rlpDecode(b.subarray(1));
  if (!Array.isArray(f) || f.length !== 12) throw new Error(`raw transaction: ${Array.isArray(f) ? f.length : 'no'} fields, a signed EIP-1559 transaction has 12`);
  const [chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gasLimit, to, value, data, accessList, yParity, r, s] = f;
  if (!Buffer.isBuffer(to) || to.length !== 20) throw new Error('raw transaction: no 20-byte destination (a contract creation is never a trade)');
  if (!Array.isArray(accessList)) throw new Error('raw transaction: access list is not a list');
  if (!Buffer.isBuffer(data)) throw new Error('raw transaction: calldata is not bytes');
  if (big(r) === 0n || big(s) === 0n) throw new Error('raw transaction: not signed');
  return {
    type: 2, chainId: big(chainId), nonce: big(nonce), maxPriorityFeePerGas: big(maxPriorityFeePerGas), maxFeePerGas: big(maxFeePerGas),
    gasLimit: big(gasLimit), to: '0x' + to.toString('hex'), value: big(value), data: '0x' + data.toString('hex'), yParity: big(yParity),
    hash: '0x' + sponge256(b, 0x01).toString('hex'),
  };
}

/** RLP-encode (tests build transactions with it; the engine itself never encodes) */
function rlpEncode(x) {
  const lenBytes = (n) => { const h = n.toString(16); return Buffer.from(h.length % 2 ? '0' + h : h, 'hex'); };
  const head = (len, short, long) => (len <= 55 ? Buffer.from([short + len]) : Buffer.concat([Buffer.from([long + lenBytes(len).length]), lenBytes(len)]));
  if (Array.isArray(x)) { const body = Buffer.concat(x.map(rlpEncode)); return Buffer.concat([head(body.length, 0xc0, 0xf7), body]); }
  let b;
  if (typeof x === 'bigint' || typeof x === 'number') { const v = BigInt(x); b = v === 0n ? Buffer.alloc(0) : lenBytes(v); }
  else b = toBytes(x);
  if (b.length === 1 && b[0] < 0x80) return b;
  return Buffer.concat([head(b.length, 0x80, 0xb7), b]);
}

module.exports = { keccak256, sha3_256, rlpDecode, rlpEncode, decodeType2, toBytes };
