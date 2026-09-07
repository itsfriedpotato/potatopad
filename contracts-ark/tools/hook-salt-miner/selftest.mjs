#!/usr/bin/env node
/**
 * Prove the miner's primitives before anything trusts them.
 *
 *   node tools/hook-salt-miner/selftest.mjs
 *
 * Five things, in the order of what each would catch:
 *
 *   1. KNOWN-ANSWER VECTORS for keccak256, including a 200-byte input that
 *      crosses the 136-byte rate, so a broken permutation or a wrong pad byte
 *      fails here rather than producing a plausible 32-byte number. Every
 *      literal below came from `cast keccak` on this machine.
 *   2. AGREEMENT WITH THE OTHER IMPLEMENTATION IN THIS REPOSITORY.
 *      `tools/remediate-v4-token/mini-keccak.mjs` is an independent BigInt
 *      Keccak-256 written for a different tool by a different pass. Both run
 *      over the same pseudo-random input at every length from 0 to 300 bytes
 *      and are asserted equal. Two implementations agreeing is worth more than
 *      either one's vectors: they share no code and no assumption about lane
 *      packing.
 *   3. NOT SHA3 - the positive control. `crypto.createHash("sha3-256")` is run
 *      over the same input and asserted DIFFERENT. This is the one mistake the
 *      whole file exists to prevent, and an assertion that something differs is
 *      worthless unless the thing it differs from is also pinned, so the wrong
 *      answer is written down too.
 *   4. THE ENCODERS against `cast abi-encode` / `cast create2` literals, so an
 *      encoding slip cannot hide behind a correct hash.
 *   5. THE MINING LOOP'S FAST PATH reads the same bytes the address string does.
 *
 * `node:` imports appear ONLY in this file and in the CLIs. `keccak256.mjs` and
 * `hook-salt-miner.mjs` - the two a browser loads - have none.
 */
import crypto from "node:crypto";
import {keccak256, low16OfAddress} from "./keccak256.mjs";
import {keccak256 as slowKeccak} from "../remediate-v4-token/mini-keccak.mjs";
import {
  hexToBytes,
  bytesToHex,
  abiEncodeAddressBytes32,
  create2Address,
} from "./hook-salt-miner.mjs";

let failures = 0;
function check(name, got, want) {
  const ok = got === want;
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}`);
  if (!ok) {
    console.log(`        got  ${got}`);
    console.log(`        want ${want}`);
  }
}

const utf8 = (s) => new TextEncoder().encode(s);
const h = (b) => bytesToHex(b);

// ------------------------------------------------------------ 1. vectors --
console.log("1. keccak256 known-answer vectors (literals from `cast keccak`)");
check(
  'keccak256("")',
  h(keccak256(new Uint8Array(0))),
  "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",
);
check(
  'keccak256("abc")',
  h(keccak256(utf8("abc"))),
  "0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45",
);
check(
  "keccak256(Transfer(address,address,uint256))",
  h(keccak256(utf8("Transfer(address,address,uint256)"))),
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
);
// 200 bytes crosses the 136-byte rate, so this is the ONLY case here that runs
// the absorb loop twice. A single-block-only bug passes everything above it.
check(
  "keccak256(200 x 0x41) - two blocks",
  h(keccak256(new Uint8Array(200).fill(0x41))),
  "0xab7d8657d5f56f6d401f5dd2a8dc07a7509c4d47a2bdecb909760eb81e287a3c",
);
// 136 bytes is exactly the rate: the pad lands in a block of its own. This is
// the boundary an off-by-one in the absorb loop gets wrong.
check(
  "keccak256(136 x 0x41) - exactly one rate, pad in its own block",
  h(keccak256(new Uint8Array(136).fill(0x41))),
  slowKeccak(new Uint8Array(136).fill(0x41)),
);
// 135 bytes: pad byte and stop byte land in the SAME byte of the same block.
check(
  "keccak256(135 x 0x41) - pad and stop collide in one byte",
  h(keccak256(new Uint8Array(135).fill(0x41))),
  slowKeccak(new Uint8Array(135).fill(0x41)),
);

// ------------------------------------- 2. agreement with the BigInt version --
console.log("\n2. agreement with tools/remediate-v4-token/mini-keccak.mjs");
{
  // Deterministic pseudo-random (xorshift32), so any failure is reproducible.
  let seed = 0x12345678;
  const next = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) & 0xff;
  };
  let disagreements = 0;
  let cases = 0;
  for (let len = 0; len <= 300; len++) {
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = next();
    const fast = bytesToHex(keccak256(bytes));
    const slow = slowKeccak(bytes);
    cases++;
    if (fast !== slow) {
      disagreements++;
      if (disagreements <= 3) {
        console.log(`        len ${len}: fast ${fast}`);
        console.log(`        len ${len}: slow ${slow}`);
      }
    }
  }
  check(`${cases} lengths 0..300 agree, byte for byte`, disagreements, 0);
}

// --------------------------------------- 3. the SHA3 positive control --
console.log("\n3. positive control: this is Keccak-256 and NOT SHA3-256");
{
  const ours = h(keccak256(utf8("abc")));
  const sha3 = "0x" + crypto.createHash("sha3-256").update("abc").digest("hex");
  const differ = ours !== sha3;
  if (!differ) failures++;
  console.log(`${differ ? "ok  " : "FAIL"}  sha3-256("abc") differs from keccak256("abc")`);
  console.log(`        keccak256 ${ours}`);
  console.log(`        sha3-256  ${sha3}`);
  check(
    "and the wrong answer is pinned, so the control cannot pass vacuously",
    sha3,
    "0x3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532",
  );
}

// ---------------------------------------------- 4. the encoders against cast --
console.log("\n4. abi.encode and CREATE2, against `cast` literals");
check(
  "abi.encode(address,bytes32), left-padded into two words",
  h(
    abiEncodeAddressBytes32(
      hexToBytes("0x000000000000000000000000000000000000dEaD"),
      hexToBytes("0x0000000000000000000000000000000000000000000000000000000000000001"),
    ),
  ),
  "0x000000000000000000000000000000000000000000000000000000000000dead" +
    "0000000000000000000000000000000000000000000000000000000000000001",
);
check(
  "create2Address matches `cast create2 --deployer --salt --init-code-hash`",
  create2Address(
    "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
    "0x1c4a3a3b7f6d61b7a0f7f5c1e2b6c3a3ff0d6f68b6e0d3c8b13f16d92eb9b2b3",
    "0x96e8ac4277198ff8b6f785478aa9a39f403cb768dd02cbee326c3e7da348845f",
  ),
  "0x59f237d403ffae200289bb838c432adb6980c55b",
);

// ------------------------------------------- 5. the mining loop's fast path --
console.log("\n5. low16OfAddress reads the same bytes the address string does");
{
  let bad = 0;
  for (let i = 0; i < 4096; i++) {
    const d = keccak256(
      abiEncodeAddressBytes32(
        hexToBytes("0x000000000000000000000000000000000000dEaD"),
        hexToBytes("0x" + i.toString(16).padStart(64, "0")),
      ),
    );
    const addr = "0x" + bytesToHex(d).slice(26);
    if (low16OfAddress(d) !== parseInt(addr.slice(-4), 16)) bad++;
  }
  check("4096 digests: packed low-16 equals the parsed address suffix", bad, 0);
}

console.log(`\n${failures === 0 ? "SELFTEST PASSED" : `SELFTEST FAILED: ${failures} check(s)`}`);
process.exit(failures === 0 ? 0 : 1);
