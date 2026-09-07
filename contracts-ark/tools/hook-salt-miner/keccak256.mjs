/**
 * Keccak-256, the Ethereum one.
 *
 * 🔴 NODE'S `crypto.createHash("sha3-256")` IS NOT THIS FUNCTION. SHA3-256 is
 * FIPS-202 and pads with 0x06; Keccak-256 is the original submission and pads
 * with 0x01. Same permutation, different digest, and the difference is silent -
 * you get a 32-byte hash that is simply the wrong one. `tools/launch.mjs` and
 * `tools/spike-selector-sweep.mjs` both carry the same note, and this file
 * exists for the same reason they do.
 *
 * WHY A THIRD COPY IN THIS REPOSITORY. `tools/remediate-v4-token/mini-keccak.mjs`
 * already has a correct Keccak-256, in BigInt. It is not usable here: the miner
 * runs it about 33,000 times per launch and 6.6 million times over the
 * measurement sample, and BigInt lane arithmetic is measurably too slow for that
 * (the numbers are in `HOOK_SALT_MINING.md` §6). This one uses 32-bit lane
 * halves in an Int32Array. `selftest.mjs` runs both over the same random inputs
 * and asserts they agree, so the fast one is checked against the slow one rather
 * than trusted.
 *
 * NO DEPENDENCIES AND NO `node:` IMPORTS, DELIBERATELY. This file is loaded
 * unchanged by a browser front end and by a Web Worker. Everything it touches -
 * Uint8Array, Int32Array - exists in both runtimes.
 */

// Round constants of keccak-f[1600], split into high and low 32-bit halves.
const RC_HI = new Int32Array([
  0x00000000, 0x00000000, 0x80000000, 0x80000000, 0x00000000, 0x00000000,
  0x80000000, 0x80000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000,
  0x00000000, 0x80000000, 0x80000000, 0x80000000, 0x80000000, 0x80000000,
  0x00000000, 0x80000000, 0x80000000, 0x80000000, 0x00000000, 0x80000000,
]);
const RC_LO = new Int32Array([
  0x00000001, 0x00008082, 0x0000808a, 0x80008000, 0x0000808b, 0x80000001,
  0x80008081, 0x00008009, 0x0000008a, 0x00000088, 0x80008009, 0x8000000a,
  0x8000808b, 0x0000008b, 0x00008089, 0x00008003, 0x00008002, 0x00000080,
  0x0000800a, 0x8000000a, 0x80008081, 0x00008080, 0x80000001, 0x80008008,
]);

// Rho rotation offsets, indexed by lane `x + 5 * y`.
const RHO = [
  0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8,
  18, 2, 61, 56, 14,
];

// Pi destination for each source lane: PI[x + 5*y] = y + 5 * ((2x + 3y) % 5).
const PI = new Int32Array(25);
for (let y = 0; y < 5; y++) {
  for (let x = 0; x < 5; x++) PI[x + 5 * y] = y + 5 * ((2 * x + 3 * y) % 5);
}

/** Rate of Keccak-256 in bytes: 200 - 2 * 32. */
export const RATE = 136;

// Scratch buffers, module-level so the hot loop allocates nothing.
const A = new Int32Array(50); // state, lane i at [2i] = lo, [2i + 1] = hi
const B = new Int32Array(50); // post-rho/pi
const C = new Int32Array(10);
const D = new Int32Array(10);

/**
 * keccak-f[1600] in place over `A`.
 *
 * Written as loops rather than unrolled. The unrolled form is faster and is
 * what a published library ships; it is also 400 lines that cannot be read
 * against the specification. §6 records what the loop form actually measures,
 * which is the number that decides whether this is fast enough - and it is.
 */
function permute() {
  for (let round = 0; round < 24; round++) {
    // theta
    for (let x = 0; x < 5; x++) {
      const i = 2 * x;
      C[i] = A[i] ^ A[i + 10] ^ A[i + 20] ^ A[i + 30] ^ A[i + 40];
      C[i + 1] = A[i + 1] ^ A[i + 11] ^ A[i + 21] ^ A[i + 31] ^ A[i + 41];
    }
    for (let x = 0; x < 5; x++) {
      const p = 2 * ((x + 4) % 5);
      const n = 2 * ((x + 1) % 5);
      // D[x] = C[x-1] ^ rotl64(C[x+1], 1)
      D[2 * x] = C[p] ^ (((C[n] << 1) | (C[n + 1] >>> 31)) | 0);
      D[2 * x + 1] = C[p + 1] ^ (((C[n + 1] << 1) | (C[n] >>> 31)) | 0);
    }
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) {
        const i = 2 * (x + 5 * y);
        A[i] ^= D[2 * x];
        A[i + 1] ^= D[2 * x + 1];
      }
    }

    // rho + pi
    for (let lane = 0; lane < 25; lane++) {
      const n = RHO[lane];
      const s = 2 * lane;
      const lo = A[s];
      const hi = A[s + 1];
      const d = 2 * PI[lane];
      if (n === 0) {
        B[d] = lo;
        B[d + 1] = hi;
      } else if (n < 32) {
        B[d] = ((lo << n) | (hi >>> (32 - n))) | 0;
        B[d + 1] = ((hi << n) | (lo >>> (32 - n))) | 0;
      } else if (n === 32) {
        B[d] = hi;
        B[d + 1] = lo;
      } else {
        const m = n - 32;
        B[d] = ((hi << m) | (lo >>> (32 - m))) | 0;
        B[d + 1] = ((lo << m) | (hi >>> (32 - m))) | 0;
      }
    }

    // chi
    for (let y = 0; y < 5; y++) {
      const row = 5 * y;
      for (let x = 0; x < 5; x++) {
        const i = 2 * (row + x);
        const j = 2 * (row + ((x + 1) % 5));
        const k = 2 * (row + ((x + 2) % 5));
        A[i] = B[i] ^ (~B[j] & B[k]);
        A[i + 1] = B[i + 1] ^ (~B[j + 1] & B[k + 1]);
      }
    }

    // iota
    A[0] ^= RC_LO[round];
    A[1] ^= RC_HI[round];
  }
}

/** Absorb `len` bytes of `bytes` starting at `off` into the state at `base`. */
function absorbBlock(bytes, off, len) {
  for (let i = 0; i < len; i++) {
    const b = bytes[off + i];
    const lane = (i / 8) | 0;
    const byteInLane = i & 7;
    const half = 2 * lane + (byteInLane < 4 ? 0 : 1);
    A[half] ^= b << (8 * (byteInLane & 3));
  }
}

/**
 * Keccak-256 of a byte array.
 *
 * @param {Uint8Array} bytes
 * @returns {Uint8Array} 32 bytes
 */
export function keccak256(bytes) {
  A.fill(0);

  let off = 0;
  const n = bytes.length;
  while (n - off >= RATE) {
    absorbBlock(bytes, off, RATE);
    permute();
    off += RATE;
  }

  // Final block: remaining bytes, then Ethereum's 0x01 pad and the 0x80 stop.
  const rem = n - off;
  absorbBlock(bytes, off, rem);
  // pad byte 0x01 at position `rem`
  {
    const lane = (rem / 8) | 0;
    const byteInLane = rem & 7;
    A[2 * lane + (byteInLane < 4 ? 0 : 1)] ^= 0x01 << (8 * (byteInLane & 3));
  }
  // stop byte 0x80 at position RATE - 1 (byte 7 of lane 16 -> high half, top byte)
  A[2 * 16 + 1] ^= 0x80 << 24;
  permute();

  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    const lane = (i / 8) | 0;
    const byteInLane = i & 7;
    const half = A[2 * lane + (byteInLane < 4 ? 0 : 1)];
    out[i] = (half >>> (8 * (byteInLane & 3))) & 0xff;
  }
  return out;
}

/**
 * The low 20 bytes of a keccak-256 digest, as the 4 low bytes packed into a
 * number - enough to test the 14-bit hook mask without materialising an
 * address string. Byte 31 of the digest is the address's low byte.
 *
 * Exposed so the mining loop can skip hex formatting on the 16,383 tries out of
 * 16,384 that lose. It reads the SAME digest bytes {@link keccak256} returns;
 * `selftest.mjs` asserts the two agree on the mask for random inputs.
 *
 * @param {Uint8Array} digest 32 bytes
 * @returns {number} the low 16 bits of the address
 */
export function low16OfAddress(digest) {
  return (digest[30] << 8) | digest[31];
}
