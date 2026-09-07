/**
 * keccak256, pure JS.
 *
 * Node ships `sha3-256` and NOT `keccak256`, and the two differ in one padding
 * byte: SHA3 pads with 0x06, Keccak with 0x01. Every Ethereum selector, topic
 * and address hash is the Keccak variant, so `crypto.createHash("sha3-256")`
 * produces a digest that is the right length, the right shape, and wrong.
 *
 * TRANSCRIBED FROM `tools/deploy-ark-token.mjs`, which has carried this
 * implementation against live deployments (CREATE and CREATE2 address
 * prediction, EIP-55 checksumming). It is copied rather than imported FROM
 * there because that file is a deploy tool that broadcasts, and a read-only
 * generator should not have to load it to hash a string. The self test below is
 * the same one, and it runs at import: a silently wrong keccak would emit a
 * bundle full of plausible, wrong selectors, which is worse than not emitting
 * one.
 */

const MASK64 = (1n << 64n) - 1n;
const ROUND_CONSTANTS = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

const rotl64 = (x, n) => (n === 0n ? x : ((x << n) | (x >> (64n - n))) & MASK64);

function keccakF1600(a) {
  for (let round = 0; round < 24; round++) {
    const c = new Array(5);
    for (let x = 0; x < 5; x++) c[x] = a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20];
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5] ^ rotl64(c[(x + 1) % 5], 1n);
      for (let y = 0; y < 25; y += 5) a[x + y] ^= d;
    }
    let x = 1, y = 0, current = a[1];
    for (let t = 0; t < 24; t++) {
      const nx = y, ny = (2 * x + 3 * y) % 5, i = nx + 5 * ny;
      const held = a[i];
      a[i] = rotl64(current, BigInt((((t + 1) * (t + 2)) / 2) % 64));
      current = held;
      x = nx;
      y = ny;
    }
    for (let row = 0; row < 25; row += 5) {
      const [l0, l1, l2, l3, l4] = [a[row], a[row + 1], a[row + 2], a[row + 3], a[row + 4]];
      a[row] = l0 ^ ((~l1 & MASK64) & l2);
      a[row + 1] = l1 ^ ((~l2 & MASK64) & l3);
      a[row + 2] = l2 ^ ((~l3 & MASK64) & l4);
      a[row + 3] = l3 ^ ((~l4 & MASK64) & l0);
      a[row + 4] = l4 ^ ((~l0 & MASK64) & l1);
    }
    a[0] ^= ROUND_CONSTANTS[round];
  }
}

/** @returns {Buffer} the 32-byte digest. */
export function keccak256(input) {
  const RATE = 136; // 1088 bits, the rate for a 256-bit digest
  const src = Buffer.from(input);
  const padLen = RATE - (src.length % RATE);
  const padded = Buffer.concat([src, Buffer.alloc(padLen)]);
  padded[src.length] |= 0x01; // Keccak's pad byte. SHA3 uses 0x06 here.
  padded[padded.length - 1] |= 0x80;

  const state = new Array(25).fill(0n);
  for (let off = 0; off < padded.length; off += RATE) {
    for (let i = 0; i < RATE / 8; i++) state[i] ^= padded.readBigUInt64LE(off + i * 8);
    keccakF1600(state);
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) out.writeBigUInt64LE(state[i], i * 8);
  return out;
}

/** keccak256 of an ASCII string, as bare lowercase hex with no `0x`. */
export const keccak_256 = (s) => keccak256(Buffer.from(s, "utf8")).toString("hex");

// ------------------------------------------------------------- self test --

{
  const hash = (s) => `0x${keccak_256(s)}`;
  for (const [input, want] of [
    ["", "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"],
    ["abc", "0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45"],
  ]) {
    if (hash(input) !== want) throw new Error(`keccak256 self test failed on "${input}"`);
  }
  // A 200-byte input crosses the 136-byte rate boundary, so this is the only
  // vector that exercises the absorb loop running twice.
  if (
    `0x${keccak256(Buffer.alloc(200, 0x41)).toString("hex")}` !==
    "0xab7d8657d5f56f6d401f5dd2a8dc07a7509c4d47a2bdecb909760eb81e287a3c"
  ) {
    throw new Error("keccak256 self test failed on a multi block input");
  }
  // The end-to-end case this module actually exists for: a real event topic0
  // and a real function selector, both of which anyone can check by eye.
  if (hash("Transfer(address,address,uint256)").slice(0, 10) !== "0xddf252ad") {
    throw new Error("selector derivation self test failed");
  }
  if (hash("LAUNCH_STRUCT_WORDS()").slice(0, 10) !== "0x0729d77d") {
    throw new Error("selector derivation self test failed on LAUNCH_STRUCT_WORDS");
  }
}
