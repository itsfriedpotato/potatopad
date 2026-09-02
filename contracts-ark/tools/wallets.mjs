#!/usr/bin/env node
/**
 * Decide how many wallets a supply target needs, create them, and plan moving
 * USDC from one funded wallet into each of them.
 *
 *   node tools/wallets.mjs --token 0x.. --target 10 --max-share 1
 *   node tools/wallets.mjs --token 0x.. --target 10 --max-share 1 --create
 *   node tools/wallets.mjs --token 0x.. --target 10 --max-share 1 --funder 0x.. --fund --max-usdc 120
 *   node tools/wallets.mjs --check --token 0x..
 *
 * This is the step IN FRONT OF tools/supply-buy.mjs, which takes a list of
 * addresses that already exist and are already funded. This tool produces that
 * list, and prints the exact --wallets spec to hand it.
 *
 * THE THING MOST PEOPLE GET WRONG, stated before anything else
 *
 * More wallets does NOT cost more USDC for the same number of tokens. The pool
 * charges for SIZE, not for how many addresses the size arrives from: the price
 * impact of buying X tokens is the same whether one address buys X or ten
 * addresses buy X/10 each in a row. Splitting across N wallets costs the same
 * as one wallet PLUS N times the per-transfer and per-swap gas.
 *
 * So this tool does not assert that, it MEASURES it. Every plan prices the same
 * target twice against the same pool state, once as a single wallet and once as
 * the fleet, and prints both totals to the cent-and-then-some along with the
 * gas the split actually costs. If the two USDC totals ever diverge by more
 * than rounding, the number on the page is the truth and this paragraph is the
 * thing that is wrong.
 *
 * What the wallet count actually buys is the MAXIMUM SHARE ANY SINGLE ADDRESS
 * SHOWS. That is the whole product. It is not anonymity: the wallets are funded
 * from one address, in one sequence, in identical amounts, which is about as
 * legible a pattern as on-chain analysis gets. tools/holders.mjs will draw it
 * for you. --hops inserts single-use wallets and real waiting time between the
 * funder and each recipient; that changes the shape of the funding graph, not
 * its root, and this paragraph stays true with it on.
 *
 * WHAT THIS TOOL CANNOT KNOW, and says so in every run rather than here
 *
 *   - Whether Arc's node-level blocklist will refuse a given native transfer.
 *     It is enforced at the node and cannot be emulated or predicted offline,
 *     so a plan that looks perfect can still have a transfer rejected.
 *   - What the pool looks like by the time the buys happen. The quote is
 *     against the pool as it stands, and supply-buy.mjs re-quotes per wallet
 *     for exactly that reason.
 *   - Everything supply-buy.mjs itself cannot know. This tool imports its
 *     quote maths rather than keeping a second copy, so its limits are these
 *     limits: the plan stops at the nearest initialized tick and does not
 *     extrapolate through it, and an unknown buy tax is not assumed to be zero.
 *
 * THE RISK, in one sentence: --create writes private keys to a file, and losing
 * that file loses every dollar in those wallets, with no recovery path of any
 * kind. That is the whole risk of this tool and there is no mitigation for it
 * beyond backing the file up somewhere you control.
 *
 * No dependencies. Signing is delegated to `cast`, which is the house tool for
 * anything that moves USDC on Arc.
 */

import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {generateKeyPairSync, createPrivateKey, createPublicKey, randomBytes} from "node:crypto";

// The quote maths, the chain reads and the gas constants come from
// supply-buy.mjs rather than being reimplemented here. Two copies of tick
// arithmetic WILL drift, and that one has been checked against live Arc pools.
import {
  CHAIN_ID,
  USDC_SCALE,
  GAS_APPROVE,
  GAS_SWAP,
  GAS_SAFETY_MULT,
  GAS_BUFFER_FLOOR_6,
  SEL,
  rpc,
  call,
  setRpc,
  getRpc,
  encAddr,
  uintAt,
  ceilDiv,
  fmtUsd6,
  fmtTokens,
  fmtPriceX18,
  pctOf,
  redactKeys,
  readToken,
  findPool,
  readPool,
  readBuyTax,
  readExempt,
  findQuoteLimit,
  buildPlan,
  maxAchievable,
} from "./supply-buy.mjs";

// ---------------------------------------------------------------- keccak ----
//
// Copied VERBATIM from tools/deploy-ark-token.mjs rather than written again.
// Node ships sha3-256, which is NOT keccak256: the two differ only in one
// padding byte, so the wrong one produces perfectly plausible addresses that
// nobody holds the keys to. That is a silent, unrecoverable failure, which is
// why this is a copy of an implementation already proven in this repo and why
// `selfTest` below refuses to run the tool on a mismatch.
//
// It is a copy and not an import because deploy-ark-token.mjs calls main() at
// module scope, so importing it would run the deployer.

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

function keccak256(input) {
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

/** EIP-55. Printed addresses are checksummed so a transcribed one fails loudly. */
function checksum(address) {
  const lower = address.toLowerCase().replace(/^0x/, "");
  const hash = keccak256(Buffer.from(lower)).toString("hex");
  let out = "0x";
  for (let i = 0; i < 40; i++) out += parseInt(hash[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  return out;
}

// -------------------------------------------------------------- key maths ---

/** DER for the secp256k1 OID, 1.3.132.0.10. */
const SECP256K1_OID = Buffer.from("06052b8104000a", "hex");

/**
 * A raw 32-byte private scalar, wrapped as the SEC1 DER that node's crypto
 * accepts:
 *
 *   SEQUENCE { INTEGER 1, OCTET STRING(32) key, [0] { OID secp256k1 } }
 *
 * This exists so a key can go BACK IN after it has come out as hex, which is
 * what makes the round-trip check below possible: without it the tool could
 * only check the address it derived, never that the hex it is about to write to
 * disk is the thing that controls that address.
 */
function sec1Der(scalar) {
  if (scalar.length !== 32) throw new Error(`private scalar is ${scalar.length} bytes, not 32`);
  const inner = Buffer.concat([
    Buffer.from([0x02, 0x01, 0x01]),
    Buffer.from([0x04, 0x20]),
    scalar,
    Buffer.from([0xa0, SECP256K1_OID.length]),
    SECP256K1_OID,
  ]);
  return Buffer.concat([Buffer.from([0x30, inner.length]), inner]);
}

/**
 * The address for an SPKI-encoded public key: keccak256 of the UNCOMPRESSED
 * point WITHOUT its 0x04 prefix, last 20 bytes.
 *
 * The 0x04 is checked rather than assumed. Hashing 65 bytes instead of 64, or
 * hashing a compressed point, produces a valid-looking address for a key nobody
 * holds, and nothing on chain would ever tell you.
 */
function addressFromSpki(spki) {
  const point = spki.subarray(spki.length - 65);
  if (point[0] !== 0x04) {
    throw new Error(`public key is not an uncompressed point (leading byte 0x${point[0].toString(16)})`);
  }
  return "0x" + keccak256(point.subarray(1)).subarray(12).toString("hex");
}

/** The address a private scalar controls. Hex in, address out, nothing logged. */
function addressFromPrivateHex(hex) {
  const scalar = Buffer.from(hex.replace(/^0x/, ""), "hex");
  const key = createPrivateKey({key: sec1Der(scalar), format: "der", type: "sec1"});
  return addressFromSpki(createPublicKey(key).export({format: "der", type: "spki"}));
}

/**
 * One wallet, generated with node's own secp256k1.
 *
 * The scalar is pulled out of the SEC1 encoding at a fixed offset, and that
 * offset is VALIDATED against the two header bytes rather than trusted, because
 * a silently mis-sliced scalar is the exact failure this whole file is arranged
 * to prevent. Then the hex is fed back through `addressFromPrivateHex` and the
 * address it produces is compared to the one derived from the generated public
 * key. Those are two different paths to the same address; agreeing means the
 * hex about to be written to disk really is the key to the address about to be
 * printed.
 */
function newWallet(label) {
  const {privateKey, publicKey} = generateKeyPairSync("ec", {namedCurve: "secp256k1"});
  const spki = publicKey.export({format: "der", type: "spki"});
  const address = addressFromSpki(spki);

  const der = privateKey.export({format: "der", type: "sec1"});
  // 30 <len> 02 01 01 04 20 <32 bytes>
  if (der[2] !== 0x02 || der[3] !== 0x01 || der[4] !== 0x01 || der[5] !== 0x04 || der[6] !== 0x20) {
    throw new Error("unexpected SEC1 layout from node's key export; refusing to guess where the key is");
  }
  const hex = "0x" + der.subarray(7, 39).toString("hex");

  if (addressFromPrivateHex(hex) !== address) {
    throw new Error("generated key does not round-trip to its own address; refusing to write it");
  }
  return {label, address, privateKey: hex};
}

/**
 * Two keypairs whose addresses were confirmed independently, with
 * `cast wallet address --private-key ...`, not by this code.
 *
 * A self-test that only checks this file against itself proves nothing, and the
 * failure it is meant to catch (sha3 instead of keccak, a mis-sliced point) is
 * self-consistent: it would produce the same wrong address every time.
 */
const KEYPAIR_VECTORS = [
  {
    priv: "0x0000000000000000000000000000000000000000000000000000000000000001",
    addr: "0x7e5f4552091a69125d5dfcb7b8c2659029395bdf",
  },
  {
    priv: "0x4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318",
    addr: "0x2c7536e3605d9c16a7a3d7b1898e529396a65c23",
  },
];

/** Runs before anything else and throws. A wallet tool that generates addresses
 *  nobody holds the keys to is the worst possible failure, and it is silent. */
function selfTest() {
  const empty = "0x" + keccak256(Buffer.alloc(0)).toString("hex");
  if (empty !== "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470") {
    // A truncated digest, because `redactKeys` matches on shape and a full
    // 32-byte hash is key-shaped: printing it whole gets it replaced by
    // [REDACTED] and the message loses the one detail worth having.
    throw new Error(
      `keccak256 self-test failed on the empty input (got ${empty.slice(0, 18)}…, ` +
        `expected 0xc5d2460186f723…); refusing to run`
    );
  }
  // A second vector, long enough to exercise the padding away from byte 0.
  const sel = keccak256(Buffer.from("transfer(address,uint256)")).subarray(0, 4).toString("hex");
  if (sel !== "a9059cbb") {
    throw new Error(`keccak256 self-test failed on transfer(address,uint256) (0x${sel}); refusing to run`);
  }
  for (const v of KEYPAIR_VECTORS) {
    const got = addressFromPrivateHex(v.priv);
    if (got !== v.addr) {
      throw new Error(
        `key derivation self-test failed: a known private key derived ${got}, not ${v.addr}. ` +
          `Refusing to generate wallets.`
      );
    }
  }
  // And one freshly generated key, which is the path --create actually uses.
  newWallet("selftest");
}

// ------------------------------------------------------------- fleet file ---

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_FLEET = path.resolve(HERE, "..", ".wallet-fleet.json");

const FLEET_WARNING =
  "PRIVATE KEYS. Whoever holds this file holds these wallets. Losing it loses " +
  "every dollar in them, permanently: there is no seed phrase and no recovery.";

/**
 * Refuse to write keys anywhere git would pick them up.
 *
 * `git check-ignore` is asked rather than the path being pattern-matched here,
 * because the question is not "does this look like the default name" but "would
 * committing this repo publish this file". Only git can answer that. An
 * unanswerable question is treated as a no: a tool that cannot verify the file
 * is ignored must not write keys into it.
 */
function assertGitIgnored(file) {
  const res = spawnSync("git", ["check-ignore", "-q", "--", file], {cwd: HERE, encoding: "utf8"});
  if (res.error) {
    throw new Error(
      `could not run \`git check-ignore\` to prove ${file} is gitignored (${res.error.code}), ` +
        `so this tool will not write private keys there.`
    );
  }
  if (res.status === 0) return;
  if (res.status === 1) {
    throw new Error(
      `${file} is NOT gitignored, so writing private keys there risks committing them.\n` +
        `  Add a line matching it to contracts-ark/.gitignore and re-run. The default path is\n` +
        `  covered by the ".wallet-fleet.json" and "*.fleet.json" entries already there.`
    );
  }
  throw new Error(
    `\`git check-ignore\` exited ${res.status} for ${file}, so whether it is ignored is unknown. ` +
      `Refusing to write private keys.`
  );
}

function readFleet(file) {
  if (!fs.existsSync(file)) return null;
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${file} exists but is not readable JSON: ${e.message}`);
  }
  if (!Array.isArray(raw.wallets) || raw.wallets.length === 0) {
    throw new Error(`${file} holds no wallets`);
  }
  // The addresses in the file are not trusted: they are re-derived from the
  // keys. A hand-edited or half-written file that pairs an address with the
  // wrong key would otherwise send money to an address nobody can spend from,
  // and this is the one moment that is still cheap to catch.
  raw.wallets.forEach((w, i) => {
    if (!/^0x[0-9a-fA-F]{64}$/.test(w.privateKey || "")) {
      throw new Error(`${file}: wallet ${i + 1} has no 32-byte private key`);
    }
    const derived = addressFromPrivateHex(w.privateKey);
    if (derived !== String(w.address || "").toLowerCase()) {
      throw new Error(
        `${file}: wallet ${i + 1} records address ${w.address}, but its key controls ${derived}. ` +
          `Refusing to use it.`
      );
    }
    w.address = derived;
  });
  return raw;
}

/** Writes the file 0600, and reports what that actually achieved on THIS
 *  platform rather than a generic hedge. */
function writeFleet(file, fleet) {
  assertGitIgnored(file);
  const body = JSON.stringify({...fleet, warning: FLEET_WARNING}, null, 2) + "\n";
  fs.writeFileSync(file, body, {mode: 0o600});
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Best effort. The note below is what the user actually acts on.
  }
  return process.platform === "win32"
    ? "mode 0600 was requested and is a no-op on win32: the file's protection is the " +
        "directory ACL it inherits."
    : "mode 0600: owner read/write only.";
}

// --------------------------------------------------------------- hops file --

/**
 * Where the single-use intermediate wallets for --hops are recorded.
 *
 * A hop wallet is created in memory and funded seconds later. If the process
 * dies anywhere in that chain — Ctrl+C during a wait, a killed terminal, a
 * power cut — whatever the hop still holds is stranded unless its key exists
 * somewhere, and "somewhere" that git can publish is the one place it must not
 * be. So hop keys go through the exact treatment the fleet file gets: the same
 * gitignore proof BEFORE the first write, the same 0600, the same warning.
 *
 * The file is append-only within a run and is NOT deleted afterwards. Deleting
 * it would re-create the stranding risk it exists to prevent; the user deletes
 * it once they have checked the hops are empty.
 */
function hopsFileFor(fleetFile) {
  return fleetFile.replace(/\.json$/i, "") + ".hops.json";
}

/** Append one chain's hop keys, before the first transfer that needs them. */
function recordHops(file, entries) {
  assertGitIgnored(file);
  let existing = [];
  if (fs.existsSync(file)) {
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (e) {
      throw new Error(`${file} exists but is not readable JSON: ${e.message}`);
    }
    if (!Array.isArray(raw.hops)) throw new Error(`${file} holds no hops array`);
    existing = raw.hops;
  }
  const body =
    JSON.stringify(
      {warning: FLEET_WARNING, updatedAt: new Date().toISOString(), hops: [...existing, ...entries]},
      null,
      2
    ) + "\n";
  fs.writeFileSync(file, body, {mode: 0o600});
}

// ------------------------------------------------------------ wallet count --

/**
 * How many wallets a target needs, and why.
 *
 * The input is the user's constraint, not an invented one: a maximum share of
 * supply any single address may end up holding. `ceil(target / cap)` is the
 * starting point, but it is NOT the answer on its own, and the difference is
 * the kind of thing that hides for a long time. The shares are integer basis
 * points of the target and they must total exactly 10000, so a count that does
 * not divide 10000 gives its first few wallets one extra bp. At 10% target and
 * a 3.3334% cap that is three wallets at 3.3340%, which is over the cap the
 * user stated. So the count is raised until the LARGEST share the split can
 * produce fits, which is `ceil(10000/count)` bps of the target.
 *
 * `--wallets N` overrides all of it. The realized share is still measured from
 * the priced plan and checked against the cap afterwards, because an explicit N
 * is exactly the case where the constraint can be violated, and because the
 * measurement is the only claim here that is not arithmetic about intentions.
 */
export function deriveCount({targetPct, maxSharePct, explicit}) {
  if (explicit !== null) {
    return {count: explicit, why: `--wallets ${explicit}, given explicitly`, cap: maxSharePct};
  }
  const worstShare = (n) => (targetPct * Math.ceil(10_000 / n)) / 10_000;
  const start = Math.ceil(targetPct / maxSharePct - 1e-9);
  let count = start;
  while (worstShare(count) > maxSharePct + 1e-9 && count < 10_000) count++;
  const why =
    `ceil(${targetPct}% target / ${maxSharePct}% cap) = ${start}` +
    (count === start
      ? `. The largest of ${count} equal shares is ${worstShare(count).toFixed(4)}% of supply.`
      : `, raised to ${count}: at ${start} the rounding of an equal split puts ` +
        `${worstShare(start).toFixed(4)}% in one wallet, over the cap.`);
  return {count, why, cap: maxSharePct};
}

/** Equal shares as integer basis points OF THE TARGET, summing to exactly
 *  10000. Largest-remainder, so the fleet buys the whole target rather than
 *  9999/10000 of it and a few wallets quietly landing short. */
export function equalShares(count) {
  const base = Math.floor(10_000 / count);
  const bps = new Array(count).fill(base);
  for (let i = 0; i < 10_000 - base * count; i++) bps[i] += 1;
  return bps;
}

/**
 * Uneven shares from a weight list, as integer basis points OF THE TARGET
 * summing to exactly 10000.
 *
 * Equal shares are the safe default and they are also a signature: ten addresses
 * holding 3.0000% each, bought in sequence in one block range, is a pattern any
 * holder tool renders as one entity wearing ten hats. Uneven weights are the
 * only thing here that changes that, and the tool should not pretend otherwise:
 * it changes how the fleet LOOKS, not who controls it, and the funding transfers
 * still come from one wallet and sit in the same Transfer log.
 *
 * Largest-remainder for the same reason as equalShares: the fleet must buy the
 * whole target rather than 9999/10000 of it with the shortfall landing wherever
 * the rounding fell.
 */
export function weightedShares(weights) {
  const total = weights.reduce((a, w) => a + w, 0);
  if (!(total > 0)) throw new Error("weights must sum to something above zero");
  const exact = weights.map((w) => (w / total) * 10_000);
  const bps = exact.map(Math.floor);
  const short = 10_000 - bps.reduce((a, b) => a + b, 0);
  // Hand the remainder to the largest fractional parts, not to the first N,
  // which would systematically favour whichever wallet was listed first.
  const order = exact
    .map((v, i) => ({i, frac: v - Math.floor(v)}))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; k < short; k++) bps[order[k % order.length].i] += 1;
  return bps;
}

const labelFor = (i) => `w${String(i + 1).padStart(2, "0")}`;

/**
 * A path as it must appear inside a POSIX shell command this tool prints.
 *
 * `path.resolve` produces backslashes on win32, and an unquoted backslash path
 * inside `$( )` is eaten as escapes: C:\Users\foxs3 becomes C:Usersfoxs3 and
 * node throws ENOENT. Node accepts forward slashes on Windows, so the slashes
 * are flipped and the result is quoted. Every printed command here is meant to
 * be pasted and run; one that does not run is the same defect as a comment
 * claiming behaviour the code lacks.
 */
const shPath = (p) => `"${p.replace(/\\/g, "/")}"`;

// ---------------------------------------------------------------- pricing ---

/** buildPlan against a given set of wallet shares. Shared by the fleet plan and
 *  the single-wallet baseline so the two cannot differ by anything except the
 *  split itself. */
function price(base, wallets) {
  return buildPlan({...base, wallets});
}

// ------------------------------------------------------------------- gas ----

/**
 * What a plain native transfer costs on this chain, measured.
 *
 * A ZERO-value estimate, because that is the one a node will answer without the
 * sender already holding the money. The destination is a real fleet address
 * when there is one and a fresh random address otherwise: fresh is what the
 * real destinations are, and an address with no code is what makes 21000 the
 * right number, so a random one is the faithful stand-in rather than a
 * convenient one.
 *
 * This is NOT a prediction that the real transfer will be accepted. Arc
 * enforces a blocklist on native transfers at the node; no estimate and no
 * offline simulation can see it. The fallback below is labelled an assumption
 * rather than a measurement, because that is what it is.
 */
async function measureTransferGas(from, to) {
  const dest = to ?? "0x" + randomBytes(20).toString("hex");
  const params = from ? {from, to: dest, value: "0x0"} : {to: dest, value: "0x0"};
  const who = from ? `from ${from.slice(0, 10)}…` : `no sender (no --funder)`;
  const where = to ? `to fleet wallet ${dest.slice(0, 10)}…` : `to a fresh address`;
  try {
    const ret = await rpc("eth_estimateGas", [params]);
    return {
      gas: BigInt(ret),
      source: `measured by eth_estimateGas: zero value, ${who}, ${where}`,
    };
  } catch (e) {
    return {gas: 21_000n, source: `ASSUMED 21000; eth_estimateGas failed (${e.message})`};
  }
}

// --------------------------------------------------------------- rendering --

function renderPlan(v) {
  const {
    tok, pool0, poolPick, buyTax, targetPct, targetTokens, count, why, cap, plan: planDisclosure,
    fleetFile, fleet, rows, planN, plan1, compare, maxOut,
    gasPrice, gasBuffer6, gasNote, transferGas, transferSource,
    funder, funderBal6, funderGas6, fundTotal6, sendCount, limit, maxRowPct,
    fundOut6, hops, hopDelays, hopGas6, hopFile, totalHopWait,
  } = v;
  const L = console.log;

  L("");
  L(`  ${tok.name} ($${tok.symbol})   ${checksum(tok.address)}`);
  L(
    `  supply ${fmtTokens(tok.totalSupply, tok.decimals)}   ` +
      `pool ${pool0.pool.slice(0, 10)}… fee ${(pool0.fee / 10_000).toFixed(2)}%   ` +
      `holds ${fmtUsd6(poolPick.usdc6)} USDC and ${pctOf(pool0.poolTokenBalance, tok.totalSupply).toFixed(2)}% of supply`
  );
  L(`  spot ${fmtPriceX18(planN.spot)} per token   tick ${pool0.tick}`);

  // A planned launch cannot open at the FDV you asked for, and the operator
  // does not choose which way it misses. Said here, next to the numbers it
  // moves, rather than left as a footnote.
  if (planDisclosure) {
    const p = planDisclosure;
    L("");
    L(`  YOU ASKED FOR $${p.requested.toLocaleString("en-US")} AND CANNOT HAVE IT`);
    L(`  A v3 pool opens AT a tick, and the 1% tier's spacing is 200 ticks, which is`);
    L(`  2.02% of price. The tick for this supply and FDV sits beside a boundary, so`);
    L(`  the two possible orderings snap in OPPOSITE directions:`);
    L(`    token sorts above USDC, about 4 in 5:  $${p.actual.toFixed(2)}   <- priced off this`);
    L(`    token sorts below USDC, about 1 in 5:  $${p.other.toFixed(2)}`);
    L(`  The salt grind picks the address and the address picks the leg, so this is a`);
    L(`  coin flip you do not call, so this plan budgets for the COMMON and dearer`);
    L(`  leg. Landing on the other one costs about 1% less than shown, never more.`);
    L(`  Measured on a fork launch of both legs, not derived: $2,969.96 and $3,029.96`);
    L(`  for a $3,000 request on a 1e9 supply.`);
  }
  if (buyTax.known) {
    L(`  buy tax ${(buyTax.buyBps / 100).toFixed(2)}% from ${buyTax.source}. Rows are grossed up.`);
  } else {
    L(`  buy tax UNKNOWN: this token does not expose currentTaxes(). If it taxes buys,`);
    L(`  every wallet lands short of its row and the fleet ends under target.`);
  }

  // ---- 1. how many wallets ------------------------------------------------
  L("");
  L(`  HOW MANY WALLETS`);
  L(`  target ${targetPct.toFixed(2)}% of supply = ${fmtTokens(targetTokens, tok.decimals)} ${tok.symbol}`);
  if (cap !== null) L(`  cap    no single wallet above ${cap}% of supply`);
  L(`  count  ${count}   ${why}`);
  L(`  realized maximum single-wallet share, from the priced plan: ${maxRowPct.toFixed(4)}% of supply`);
  if (cap !== null && maxRowPct > cap + 1e-9) {
    L(`  !! THAT IS OVER THE ${cap}% CAP. The count does not satisfy the constraint it was given.`);
  }

  // ---- 2. the money -------------------------------------------------------
  L("");
  L(`  WHAT IT COSTS`);
  const head =
    "  " + "wallet".padEnd(16) + "USDC in".padStart(13) + "tokens".padStart(18) +
    "%sup".padStart(8) + "cum%".padStart(8) + "avg $/token".padStart(15);
  L(head);
  L("  " + "-".repeat(head.length - 2));
  for (const r of planN.rows) {
    const who = r.address ? `${r.label} ${r.address.slice(0, 8)}…` : `${r.label} (not created)`;
    L(
      "  " + who.padEnd(16) +
        fmtUsd6(r.usdcIn6, 0).padStart(13) +
        fmtTokens(r.tokensNet, tok.decimals).padStart(18) +
        pctOf(r.tokensNet, tok.totalSupply).toFixed(3).padStart(8) +
        r.cumPctSupply.toFixed(3).padStart(8) +
        fmtPriceX18(r.avgX18).padStart(15) +
        (r.capped === "pool" ? "  POOL-EMPTY" : r.capped === "range" ? "  RANGE-END" : "")
    );
  }
  L("  " + "-".repeat(head.length - 2));
  L(
    "  " + `TOTAL (${count} wallets)`.padEnd(16) +
      fmtUsd6(planN.cumUsdc, 0).padStart(13) +
      fmtTokens(planN.cumTokensNet, tok.decimals).padStart(18) +
      "".padStart(8) +
      planN.cumPctSupply.toFixed(3).padStart(8)
  );

  if (planN.stopped) {
    L("");
    L(`  !! PLAN STOPPED at ${planN.stopped.label}: ${planN.stopped.reason}.`);
  }
  if (planN.rows.some((r) => r.capped) || planN.stopped) {
    L("");
    L(`  THE TARGET DOES NOT FIT THIS POOL as priced.`);
    if (maxOut) {
      L(
        `  The most this tool will quote is ${maxOut.pctSupply.toFixed(2)}% of supply for about ` +
          `${fmtUsd6(maxOut.usdc6, 0)}.`
      );
    }
    L(`  Lower --target, or see supply-buy.mjs for the full breakdown of which limit binds.`);
  }

  // ---- 3. the split, measured --------------------------------------------
  L("");
  L(`  WHAT THE SPLIT COSTS (the thing people assume wrong)`);
  if (!compare.valid) {
    L(`  NOT COMPARABLE: ${compare.reason}.`);
    L(`  A dollar delta across two differently-capped plans looks like evidence and is not,`);
    L(`  so none is printed. Bring the target inside what the pool can deliver and re-run.`);
  } else {
    L(`  Same ${fmtTokens(targetTokens, tok.decimals)} ${tok.symbol}, priced twice against the same pool:`);
    L("");
    // Six decimal places, not two. This is the tool's headline claim, and USDC's
    // own smallest unit is 1e-6: rounding the difference to cents would hide
    // exactly the discrepancy the reader came here to check.
    L(
      `    1 wallet      ${fmtUsd6(plan1.cumUsdc, 6).padStart(16)}   ` +
        `${fmtTokens(plan1.cumTokensNet, tok.decimals)} ${tok.symbol} landed`
    );
    L(
      `    ${String(count).padStart(2)} wallets    ${fmtUsd6(planN.cumUsdc, 6).padStart(16)}   ` +
        `${fmtTokens(planN.cumTokensNet, tok.decimals)} ${tok.symbol} landed`
    );
    L(
      `    difference    ${fmtUsd6(compare.usdcDelta, 6).padStart(16)}   ` +
        `${compare.tokenDelta >= 0n ? "+" : "-"}${fmtTokens(
          compare.tokenDelta < 0n ? -compare.tokenDelta : compare.tokenDelta, tok.decimals
        )} ${tok.symbol}`
    );
    L("");
    L(`  The pool charges for SIZE, not for how many addresses the size arrives from, so`);
    L(`  those two USDC figures are the same buy. Any difference above is integer rounding:`);
    L(`  each wallet's slice rounds independently, ${count} times instead of once.`);
  }
  L("");
  L(`  What the split DOES cost is gas, and it is two separate numbers:`);
  const burnedDelta18 = BigInt(count - 1) * (transferGas + GAS_APPROVE + GAS_SWAP) * gasPrice;
  const burnedDelta6 = ceilDiv(burnedDelta18, USDC_SCALE);
  const movedDelta6 = BigInt(count - 1) * gasBuffer6;
  L(
    `    burned   ${fmtUsd6(burnedDelta6, 4).padStart(14)}   ${count - 1} extra x ` +
      `(${transferGas} transfer + ${GAS_APPROVE} approve + ${GAS_SWAP} swap) gas at ${gasPrice} wei`
  );
  // Only one of those three numbers was measured. Saying so is the difference
  // between a figure and an upper bound, and this file's whole claim is that it
  // measures rather than asserts.
  L(`             ${"".padStart(14)}   transfer gas is measured; approve and swap are supply-buy.mjs's`);
  L(`             ${"".padStart(14)}   fixed ceilings, not measurements, so burned is an upper bound`);
  L(
    `    moved    ${fmtUsd6(movedDelta6, 4).padStart(14)}   ${count - 1} extra x the ` +
      `${fmtUsd6(gasBuffer6)} gas buffer each wallet must hold`
  );
  // The unspent remainder is stated as a number rather than as "most of it".
  // The buffer is floored at $0.25 while the measured swap gas is well under
  // that, so the gap is real and worth naming; it is also the part a reader
  // would otherwise assume is recoverable automatically.
  //
  // A wallet's own burn is approve + swap and NOTHING ELSE. The inbound funding
  // transfer is paid by the FUNDER, out of funderGas6, before the wallet holds
  // anything at all. Charging it here would contradict the gas buffer printed a
  // few lines below, which is sized from exactly these two gas numbers.
  const perWalletBurn6 = ceilDiv((GAS_APPROVE + GAS_SWAP) * gasPrice, USDC_SCALE);
  const leftover6 = gasBuffer6 > perWalletBurn6 ? gasBuffer6 - perWalletBurn6 : 0n;
  L(`  Burned is spent and gone. Moved is the buffer each wallet must hold: at this gas`);
  L(
    `  price a wallet burns ${fmtUsd6(perWalletBurn6, 4)} of its ${fmtUsd6(gasBuffer6)} buffer on its ` +
      `own approve and swap, leaving`
  );
  L(`  ${fmtUsd6(leftover6, 4)} sitting in it. The funder pays the inbound transfer, not the wallet.`);
  L(`  THIS TOOL DOES NOT SWEEP THAT BACK. Getting it out is ${count} more transfers you would`);
  L(`  have to send yourself, each costing gas of its own.`);
  L("");
  L(`  So the wallet count does not buy you a cheaper or a more expensive buy. It buys the`);
  L(`  maximum share any single address shows: ${maxRowPct.toFixed(4)}% here instead of ` +
    `${planN.cumPctSupply.toFixed(2)}%.`);
  L(`  It does NOT buy anonymity. One funder, one sequence, ${count} near-identical amounts is`);
  L(`  a pattern; node tools/holders.mjs ${tok.address} will draw it.`);
  if (hops > 0) {
    L(`  --hops puts ${hops} single-use wallet(s) and waiting time between the funder and each`);
    L(`  recipient. The amounts stop being identical and the timing stops being one burst, but`);
    L(`  every chain still starts at the same funder address: the graph still has one root.`);
  }

  // ---- 4. funding ---------------------------------------------------------
  L("");
  L(`  FUNDING (USDC is the gas token, so a wallet cannot spend its whole balance)`);
  L(`  gas buffer ${fmtUsd6(gasBuffer6)} per wallet   ${gasNote}`);
  L(`  transfer gas ${transferGas}   ${transferSource}`);
  L("");
  const FW = 16;
  const fhead =
    "  " + "wallet".padEnd(16) + "buy".padStart(FW) + "+buffer".padStart(FW) +
    "holds".padStart(FW) + "SEND".padStart(FW);
  L(fhead);
  L("  " + "-".repeat(fhead.length - 2));
  for (const r of rows) {
    const who = r.address ? `${r.label} ${r.address.slice(0, 8)}…` : `${r.label} (not created)`;
    L(
      "  " + who.padEnd(16) +
        fmtUsd6(r.usdcIn6).padStart(FW) +
        fmtUsd6(r.need6).padStart(FW) +
        (r.address ? fmtUsd6(r.balance6) : "-").padStart(FW) +
        (r.funderSend6 === 0n ? "-" : fmtUsd6(r.funderSend6)).padStart(FW) +
        (r.unpriced ? "  UNPRICED" : "")
    );
  }
  L("  " + "-".repeat(fhead.length - 2));
  L("  " + "TOTAL TO SEND".padEnd(16) + "".padStart(FW) + "".padStart(FW) + "".padStart(FW) + fmtUsd6(fundOut6).padStart(FW));
  // A row is unpriced exactly when the plan stopped before reaching it, so its
  // buy amount is not small, it is ABSENT. Without this marker such a row shows
  // a SEND of the bare gas buffer and reads like a cheap wallet rather than an
  // unquoted one, and TOTAL TO SEND reads like the cost of the target.
  if (rows.some((r) => r.unpriced)) {
    L("");
    L(`  UNPRICED rows are the wallets the plan stopped before reaching. Their buy was never`);
    L(`  quoted, so their SEND is the gas buffer and NOTHING ELSE, and TOTAL TO SEND is not`);
    L(`  the cost of the target. --fund refuses while the plan stops short.`);
  }
  if (hops > 0) {
    const hopExtra6 = fundOut6 - fundTotal6;
    L("");
    L(`  HOPS. Each SEND goes funder -> ${hops === 1 ? "one single-use wallet" : `${hops} single-use wallets`} -> the`);
    L(`  recipient, waiting ${hopDelays.map(fmtWait).join(", then ")} before each onward send. SEND is`);
    L(`  the recipient's top-up plus ${fmtUsd6(hopGas6, 4)} of gas per hop: a hop pays for its own`);
    L(`  onward send out of what arrives and keeps the safety-multiple change. That change is`);
    L(`  the ${fmtUsd6(hopExtra6, 4)} between TOTAL TO SEND and what recipients receive, and this tool`);
    L(`  does not sweep it back.`);
    L(`  At ${sendCount} chain(s) to fund, about ${fmtWait(totalHopWait)} of waiting is built into the`);
    L(`  --fund run. Hop keys are appended to ${hopFile}`);
    L(`  BEFORE a chain's first transfer, so a run interrupted mid-chain is recoverable:`);
    L(`  re-running --fund tops the recipient up from the funder (it does not resume the`);
    L(`  chain), and whatever sat in the hop wallets is moved with those keys, by hand.`);
    L(`  Delete the file once the hops are empty.`);
  }
  L("");
  L(`  Funder ${funder ? checksum(funder) : "(none given: pass --funder 0x.. to check its balance)"}`);
  if (funder) {
    const need = fundOut6 + funderGas6;
    L(
      `    holds ${fmtUsd6(funderBal6)}   needs ${fmtUsd6(need)} ` +
        `(${fmtUsd6(fundOut6)} to send${hops > 0 ? ", hop gas included," : ""} + ${fmtUsd6(funderGas6, 4)} for the ${sendCount} transfer(s) ` +
        `it actually sends)`
    );
    if (funderBal6 < need) {
      L(`    SHORT BY ${fmtUsd6(need - funderBal6)}. It cannot pay for its own transfers out of what it sends.`);
    }
  }
  L("");
  L(`  These are plain native sends; there is no wrapping step on Arc. Arc also enforces a`);
  L(`  blocklist on native transfers AT THE NODE, which cannot be emulated or predicted`);
  L(`  offline, so a transfer can still be refused after everything above checks out.`);

  // ---- 5. what this cannot know ------------------------------------------
  L("");
  L(`  WHAT THIS PLAN CANNOT KNOW`);
  if (limit.kind === "none") {
    L(`  1. Liquidity is constant only between initialized ticks, and the bitmap shows no`);
    L(`     initialized tick anywhere on the side this buying moves the price. Nothing`);
    L(`     bounds the quote except the pool's own balance.`);
  } else {
    L(`  1. Liquidity is constant only between initialized ticks. The quote above stops at`);
    L(`     tick ${limit.tick} and does not extrapolate through it, so the part of a target`);
    L(`     that does not fit is reported as unpriced rather than guessed.`);
    // "tick" and "scan-edge" are not the same claim: the first is an initialized
    // tick confirmed against ticks(), the second is where a bounded bitmap scan
    // ran out. Collapsing them asserts a tick that findQuoteLimit never found.
    // Wording mirrors supply-buy.mjs, which is where the distinction is defined.
    if (limit.kind === "scan-edge") {
      L(`     (That is the edge of a bounded bitmap scan, not a real tick. Nothing is`);
      L(`     initialized inside it, which is the part that matters.)`);
    }
  }
  L(`     That is supply-buy.mjs's rule, imported rather than re-implemented; run it`);
  L(`     for the full disclosure.`);
  L(`  2. Anyone else trading in these blocks changes the result, including someone`);
  L(`     front-running a visibly sequential campaign.`);
  L(`  3. Whether Arc's node-level blocklist accepts each transfer.`);
  // The failure that lives in the seam between these two tools, and the one
  // most likely to actually happen. The SEND column is sized from a quote taken
  // now; supply-buy.mjs --execute deliberately re-quotes against fresh state
  // per wallet, so there is no slack between the two numbers. Say it here, in
  // the plan, rather than leaving it to be discovered as a revert.
  L(`  4. What the price will be when you actually buy. The SEND column above is this`);
  L(`     plan's cost plus the gas buffer and NOTHING ELSE, while supply-buy.mjs re-quotes`);
  L(`     each wallet against fresh state. If the price drifts up in between, every wallet`);
  L(`     is underfunded and needs a top-up before it can buy. Fund with headroom, or fund`);
  L(`     and buy close together.`);
  if (hops > 0) {
    L(`     --hops stretches that window by design: the last chain finishes about`);
    L(`     ${fmtWait(totalHopWait)} after the first starts.`);
  }
  if (!buyTax.known) L(`  5. Whether this token taxes buys, so the fleet may land under target.`);

  // ---- 6. next ------------------------------------------------------------
  L("");
  if (!fleet) {
    L(`  NO FLEET YET. Nothing above has an address, and nothing has been written.`);
    L(`  Create the ${count} wallets:`);
    L(`    node tools/wallets.mjs ${v.echoArgs} --create`);
    L("");
    return;
  }
  L(`  FLEET FILE  ${fleetFile}`);
  L(`  Losing that file loses every dollar in these wallets. There is no recovery.`);
  L("");
  // Only real addresses reach the spec. Rows for wallets that --create has not
  // made yet emitted `null:5.00%`, which pastes cleanly into supply-buy.mjs and
  // then dies there on something that was never an address.
  const missing = rows.filter((r) => !r.address).length;
  if (missing > 0) {
    L(`  ${missing} of ${rows.length} wallets in this plan do not exist yet, so there is no`);
    L(`  --wallets spec to hand over. Run the same command with --create first.`);
  } else {
    L(`  HAND IT TO supply-buy.mjs`);
    L(`    node tools/supply-buy.mjs --token ${tok.address} --target ${targetPct} \\`);
    L(`      --wallets ${rows.map((r) => `${r.address}:${(r.bps / 100).toFixed(2)}%`).join(",")}`);
  }
  if (count > 26) {
    L(`    (over 26 wallets, supply-buy.mjs's inline labels run past 'z' into punctuation.`);
    L(`     Cosmetic only, but a --config file is easier to read at this size.)`);
  }
  L("");
  L(`  supply-buy.mjs --execute wants a key per wallet in ARK_BUY_KEY_A..Z. To load them`);
  L(`  from the fleet file without printing them:`);
  L(`    eval "$(node -e 'const w=require("fs").readFileSync(process.argv[1],"utf8");` +
    `JSON.parse(w).wallets.forEach((x,i)=>i<26&&console.log(\`export ARK_BUY_KEY_\${String.fromCharCode(65+i)}=\${x.privateKey}\`))' \\`);
  L(`      ${shPath(fleetFile)})"`);
  L(`  That puts private keys into that shell's environment, where every child process can`);
  L(`  read them. It does not print them. A foundry keystore per wallet is the safer path.`);
  L("");
}

// ------------------------------------------------------------------ check ---

async function runCheck(file, tokenArg) {
  const fleet = readFleet(file);
  if (!fleet) throw new Error(`no fleet file at ${file}: nothing to check`);
  const L = console.log;

  // Checked here too, not only on the planning path. Balances read from the
  // wrong chain are not an error, they are a confident wrong answer: the same
  // addresses exist everywhere and would simply report zero.
  const chainId = Number(BigInt(await rpc("eth_chainId", [])));
  if (chainId !== CHAIN_ID) {
    throw new Error(`RPC ${getRpc()} is chain ${chainId}, not Arc mainnet ${CHAIN_ID}`);
  }

  const bals = await Promise.all(
    fleet.wallets.map((w) => rpc("eth_getBalance", [w.address, "latest"]))
  );
  let tok = null;
  let toks = null;
  if (tokenArg) {
    tok = await readToken(tokenArg);
    toks = await Promise.all(
      fleet.wallets.map((w) => call(tok.address, SEL.balanceOf + encAddr(w.address)).then((r) => uintAt(r, 0)))
    );
  }

  L("");
  L(`  FLEET ${file}`);
  L(`  ${fleet.wallets.length} wallet(s)${tok ? `   ${tok.name} ($${tok.symbol})` : ""}`);
  L("");
  const head =
    "  " + "wallet".padEnd(8) + "address".padEnd(44) + "USDC".padStart(14) +
    (tok ? tok.symbol.slice(0, 12).padStart(20) + "%sup".padStart(9) : "");
  L(head);
  L("  " + "-".repeat(head.length - 2));
  let usdcTotal = 0n;
  let tokTotal = 0n;
  let maxPct = 0;
  fleet.wallets.forEach((w, i) => {
    const usdc6 = BigInt(bals[i]) / USDC_SCALE;
    usdcTotal += usdc6;
    let tail = "";
    if (tok) {
      const b = toks[i];
      tokTotal += b;
      const p = pctOf(b, tok.totalSupply);
      if (p > maxPct) maxPct = p;
      tail = fmtTokens(b, tok.decimals).padStart(20) + p.toFixed(3).padStart(9);
    }
    L("  " + (w.label || labelFor(i)).padEnd(8) + checksum(w.address).padEnd(44) + fmtUsd6(usdc6).padStart(14) + tail);
  });
  L("  " + "-".repeat(head.length - 2));
  L(
    "  " + "TOTAL".padEnd(8) + "".padEnd(44) + fmtUsd6(usdcTotal).padStart(14) +
      (tok ? fmtTokens(tokTotal, tok.decimals).padStart(20) + pctOf(tokTotal, tok.totalSupply).toFixed(3).padStart(9) : "")
  );
  L("");
  if (tok) {
    L(`  Largest single wallet: ${maxPct.toFixed(4)}% of supply. That is the number the fleet`);
    L(`  exists to hold down, and it is measured here from live balanceOf, not from a plan.`);
    L("");
    L(`  These are balances, not a distribution. For concentration against circulating`);
    L(`  supply, who else holds, and snipe timing:`);
    L(`    node tools/holders.mjs ${tok.address}`);
  } else {
    L(`  Pass --token 0x.. to also report what share of a token's supply the fleet holds.`);
  }
  L(`  USDC shown is the native balance, which is the same balance that pays for gas.`);
  L("");
}

// ------------------------------------------------------------------- fund ---

/**
 * Send one plain native transfer and wait for its receipt.
 *
 * The key reaches `cast` in argv, which is where it is visible in a process
 * listing; that is the same trade supply-buy.mjs makes, for the same reason,
 * and a foundry keystore avoids it. `keyShown` is what the printed command
 * shows instead of the key: an env var NAME for the funder, a hops-file label
 * for an intermediate wallet. Everything this prints goes through `redactKeys`.
 */
function sendNative(to, amount6, key, keyShown, label) {
  const wei = (amount6 * USDC_SCALE).toString();
  const args = ["send", to, "--value", wei, "--rpc-url", getRpc(), "--private-key", key, "--json"];
  const shown = ["send", to, "--value", wei, "--rpc-url", getRpc(), "--private-key", keyShown];
  console.log(`    cast ${shown.join(" ")}`);
  const res = spawnSync("cast", args, {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  if (res.error) throw new Error(`${label}: could not run cast: ${redactKeys(String(res.error.message))}`);
  if (res.status !== 0) {
    // Redacted rather than trusted: a failed argument parse is exactly the case
    // that quotes the value back, and this is the one place being wrong writes a
    // private key to the terminal.
    throw new Error(`${label}: cast exited ${res.status}: ${redactKeys(String(res.stderr)).slice(0, 400)}`);
  }
  let receipt;
  try {
    receipt = JSON.parse(res.stdout);
  } catch {
    throw new Error(`${label}: cast did not return a receipt`);
  }
  if (receipt.status && BigInt(receipt.status) !== 1n) {
    throw new Error(`${label}: transfer reverted (${receipt.transactionHash})`);
  }
  return receipt;
}

// --------------------------------------------------------------- waiting ----

const MIN = 60_000;
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

function fmtWait(minutes) {
  if (minutes >= 60) {
    const m = Math.round(minutes);
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
  }
  return `${minutes}m`;
}

/**
 * The wait between a hop being funded and its onward send. Said out loud with
 * the clock time it ends, because a silent 5-minute process looks exactly like
 * a hung one.
 */
async function pause(minutes, what) {
  if (!(minutes > 0)) return;
  const back = new Date(Date.now() + minutes * MIN);
  console.log(`    waiting ${fmtWait(minutes)} before ${what} (back at ${back.toTimeString().slice(0, 8)})…`);
  await sleep(minutes * MIN);
}

// ------------------------------------------------------------------- main ---

const FUNDER_KEY_ENV = "ARK_FUNDER_KEY";

function usage() {
  console.error(
    [
      "usage: (dry run by default: writes nothing, sends nothing)",
      "  node tools/wallets.mjs --token 0x.. --target 10 --max-share 1 [--funder 0x..]",
      "",
      "how many wallets:",
      "  --max-share P   no single wallet may end up holding more than P% of supply.",
      "                  The count starts at ceil(target / P) and is raised if the",
      "                  rounding of an equal split would put one wallet over P.",
      "  --wallets N     set the count explicitly instead. The realized share is still",
      "                  checked against --max-share when both are given.",
      "",
      "modes:",
      "  --create        generate the missing wallets and WRITE THEIR PRIVATE KEYS to",
      "                  the fleet file. Sends nothing.",
      "  --fund          send the funding transfers. Requires --max-usdc and",
      `                  ${FUNDER_KEY_ENV} in the environment.`,
      "  --check         report what the fleet holds now. Takes an optional --token.",
      "  --require-funded  exit 1 if any wallet in the plan still needs funding,",
      "                  naming which and by how much. A launch preflight; sends",
      "                  nothing. Exits 0 when every wallet holds its buy plus the gas buffer.",
      "",
      "options:",
      "  --file PATH     fleet file (default ../.wallet-fleet.json beside this tool)",
      "  --max-usdc N    total dollar ceiling on --fund. Required by it.",
      "  --funder 0x..   the funding wallet. Its key is never read except by --fund.",
      "  --hops N        fund through N single-use intermediate wallets per recipient",
      "                  instead of directly (default 0). Hop keys are appended to a",
      "                  *.hops.json file beside the fleet file BEFORE that chain's",
      "                  first transfer, so an interrupted run is recoverable.",
      "  --hop-delay M   minutes to wait before each hop's onward send: one value,",
      '                  or one per hop ("3,5"). Default 3.',
      "  --rpc URL       (default $ARC_RPC_URL)",
      "  --fee N         force a pool fee tier",
      "  --buy-tax-bps N override the on-chain buy tax read",
      "  --gas-buffer N  dollars left in each wallet for its own gas (default: measured)",
    ].join("\n")
  );
  process.exit(1);
}

async function main() {
  // Before anything else, including before touching the network: an unverified
  // key derivation makes every address this tool prints a guess.
  selfTest();

  const args = process.argv.slice(2);
  const flag = (n, d) => {
    const i = args.indexOf(n);
    return i >= 0 && args[i + 1] ? args[i + 1] : d;
  };
  const has = (n) => args.includes(n);

  if (has("--rpc")) setRpc(flag("--rpc", getRpc()));
  const file = path.resolve(flag("--file", DEFAULT_FLEET));

  if (has("--check")) {
    const t = flag("--token", null);
    if (t && !/^0x[0-9a-fA-F]{40}$/.test(t)) throw new Error(`--token ${t} is not an address`);
    await runCheck(file, t);
    return;
  }

  const token = flag("--token", null);
  // --plan-fdv sizes against a launch that has not happened, so there is no
  // address to give yet. Every other mode needs one.
  if (!has("--plan-fdv") && (!token || !/^0x[0-9a-fA-F]{40}$/.test(token))) usage();
  if (has("--plan-fdv") && token && !/^0x[0-9a-fA-F]{40}$/.test(token)) {
    throw new Error(`--token ${token} is not an address`);
  }

  const targetPct = Number(flag("--target", ""));
  if (!(targetPct > 0) || targetPct > 100) {
    throw new Error(`--target must be a percent of supply above 0 and at most 100 (got ${flag("--target", "")})`);
  }
  const maxSharePct = has("--max-share") ? Number(flag("--max-share", "")) : null;
  const explicit = has("--wallets") ? Number(flag("--wallets", "")) : null;
  // --weights also states the count, by giving one entry per wallet, so it
  // satisfies the same requirement --max-share and --wallets do.
  if (maxSharePct === null && explicit === null && !has("--weights")) {
    throw new Error(
      "give --max-share P (no wallet above P% of supply) or --wallets N. " +
        "The count is your constraint to state; this tool will not invent one."
    );
  }
  if (maxSharePct !== null && !(maxSharePct > 0 && maxSharePct <= 100)) {
    throw new Error(`--max-share must be a percent above 0 and at most 100 (got ${maxSharePct})`);
  }
  if (explicit !== null && !(Number.isInteger(explicit) && explicit > 0)) {
    throw new Error(`--wallets must be a positive whole number (got ${flag("--wallets", "")})`);
  }

  const funderArg = flag("--funder", null);
  if (funderArg && !/^0x[0-9a-fA-F]{40}$/.test(funderArg)) {
    throw new Error(`--funder ${funderArg} is not an address`);
  }

  // `flag` returns its default when the flag is LAST in argv, so a bare
  // `--gas-buffer` used to plan a $0.00 buffer: every wallet funded with exactly
  // its buy and no gas money. On a chain where USDC is the gas token that is a
  // guaranteed-failing buy, and --fund would send it happily because it is LESS
  // money than the ceiling. Checked here, with the other arguments, so it
  // refuses before a single chain read rather than after the whole plan.
  const gasBufferRaw = has("--gas-buffer") ? flag("--gas-buffer", null) : null;
  const gasBufferFlag = has("--gas-buffer") ? Number(gasBufferRaw) : null;
  if (has("--gas-buffer") && !(gasBufferFlag > 0)) {
    throw new Error(
      `--gas-buffer must be a dollar amount above zero (got ` +
        `${gasBufferRaw === null ? "no value" : JSON.stringify(gasBufferRaw)}). USDC is the gas token ` +
        `on Arc, so a wallet funded with no buffer cannot pay for its own swap.`
    );
  }

  // The hop chain. --hops 0 (the default) is the direct funder -> recipient
  // transfer. Each hop is a fresh single-use wallet that pays for its own
  // onward send out of what arrives, which is why a hopped SEND is larger than
  // the recipient's top-up by one hop-gas amount per hop. The delays are the
  // whole point of the feature, so they default to a real wait rather than 0.
  let hops = 0;
  if (has("--hops")) {
    const raw = flag("--hops", "");
    if (raw === "") throw new Error("--hops needs a value: a whole number from 0 to 8");
    hops = Number(raw);
    if (!(Number.isInteger(hops) && hops >= 0 && hops <= 8)) {
      throw new Error(`--hops must be a whole number from 0 to 8 (got ${raw})`);
    }
  }
  const hopDelayArg = has("--hop-delay") ? flag("--hop-delay", "") : null;
  if (hopDelayArg !== null && hops === 0) {
    throw new Error("--hop-delay needs --hops: with no intermediate wallets there is nothing to wait between");
  }
  const hopDelays = (() => {
    if (hops === 0) return [];
    const rawParts = (hopDelayArg ?? "3").split(",").map((x) => x.trim());
    if (rawParts.some((x) => x === "")) {
      throw new Error(`--hop-delay has an empty entry (got ${JSON.stringify(hopDelayArg)})`);
    }
    const parts = rawParts.map(Number);
    if (parts.some((m) => !Number.isFinite(m) || m < 0)) {
      throw new Error(`--hop-delay entries must be minutes, zero or more (got ${hopDelayArg})`);
    }
    if (parts.length === 1) return new Array(hops).fill(parts[0]);
    if (parts.length !== hops) {
      throw new Error(`--hop-delay gives ${parts.length} wait(s) but --hops is ${hops}: one value, or one per hop`);
    }
    return parts;
  })();

  const chainId = Number(BigInt(await rpc("eth_chainId", [])));
  if (chainId !== CHAIN_ID) {
    throw new Error(`RPC ${getRpc()} is chain ${chainId}, not Arc mainnet ${CHAIN_ID}`);
  }

  // PRE-LAUNCH sizing, which is what makes the operator's ordering possible:
  // prep and fund the wallets BEFORE the token exists, so they are ready to buy
  // the moment it launches rather than being funded while it sits on the market.
  //
  // There is no pool to read yet, but an Ark launch is fully determined in
  // advance. The entire supply goes in as ONE single-sided v3 position starting
  // at the tick for `startFdv`, holding zero quote. For a range [Pa, Pb] holding
  // token amount X with no quote side:
  //     X = L * (1/sqrt(Pa) - 1/sqrt(Pb))
  // which gives L, and the price starts at sqrt(Pa). Those are every field the
  // planner needs, so it is CONSTRUCTED here and the identical cumulative-impact
  // walk runs against it. No second copy of the maths.
  //
  // WHAT THIS CANNOT KNOW, and it is not a rounding detail: it assumes nobody
  // trades between the launch and your buys. A launch is public the moment it
  // lands, and anyone buying first moves the price against you and takes tokens
  // out of the range you planned to buy. These figures are the BEST case.
  let tok, pool0, poolPick, planDisclosure = null;
  if (has("--plan-fdv")) {
    const startFdv = Number(flag("--plan-fdv", ""));
    const supplyWhole = Number(flag("--supply", "1000000000"));
    const feeTier = has("--fee") ? Number(flag("--fee", "")) : 10_000;
    if (!(startFdv > 0)) throw new Error("--plan-fdv needs the opening FDV in dollars, e.g. --plan-fdv 3000");
    if (!(supplyWhole > 0)) throw new Error("--supply must be a positive token count");

    const Q96 = 2 ** 96;
    const MAX_USABLE_TICK = 887_200;
    const Pa = startFdv / supplyWhole;            // USDC per whole token, human units
    const Pb = Math.pow(1.0001, MAX_USABLE_TICK); // top of the curve range
    const L = supplyWhole / (1 / Math.sqrt(Pa) - 1 / Math.sqrt(Pb));

    // Uniswap prices RAW amounts and knows nothing about decimals, so an 18dp
    // token quoted against the 6dp USDC view sits a factor of 1e12 from the
    // human price. Folded in once, here, rather than at each use.
    const rawPaExact = Pa / 1e12;

    // SNAP TO A TICK. A v3 pool cannot open at an arbitrary price, only AT a
    // tick, and ArkPortal._tickForFdv aligns to the 1% tier's spacing of 200.
    // One spacing is 2.02% of price, and for a 1e9 supply at a round dollar FDV
    // the unsnapped tick lands within a hair of a boundary, so the snap is
    // roughly a full half-spacing.
    //
    // Measured on a real fork launch, both legs, and reproduced independently
    // here: a $3,000 request opens at $2,969.963132 when the token sorts as
    // token0 and $3,029.957337 when it sorts as token1. That is a 2.02% spread
    // in the price the operator actually buys into, and they do not choose it:
    // the salt grind moves the address, the address decides the leg.
    //
    // Modelling the REQUESTED FDV rather than the reachable one made every
    // figure in this plan about 1% wrong before the first buy, in a direction
    // nobody picks. So the plan is now built from the snapped tick.
    const SPACING = 200;

    // FAITHFUL PORT of ArkPortal._alignToSpacing (ArkPortal.sol:968-975), not an
    // approximation of it. Solidity's int division truncates TOWARD ZERO and %
    // takes the sign of the dividend, then it rounds to NEAREST with ties away
    // from zero. Math.floor does none of that: it goes toward -infinity.
    //
    // The first version of this used Math.floor and produced the right answer,
    // which is the dangerous kind of wrong. At a $3,000 FDV on 1e9 supply the
    // exact tick lands where floor and round-to-nearest coincide, so it agreed
    // with the chain and looked verified. Change --plan-fdv or --supply and they
    // diverge by a full spacing: at an exact tick of -403,450 the Portal gives
    // -403,400 and floor gives -403,600, which is 2.02% of price. Caught by an
    // agent reading both rules side by side rather than by any test.
    const align = (tick) => {
      let q = Math.trunc(tick / SPACING);
      const r = tick % SPACING;
      if (r >= SPACING / 2) q += 1;
      else if (r <= -SPACING / 2) q -= 1;
      return q * SPACING;
    };

    // getTickAtSqrtRatio floors to an integer before alignment, so the port has
    // to floor here too or it aligns a tick the chain never sees.
    const tickExact = Math.log(rawPaExact) / Math.log(1.0001);
    const tickToken0 = align(Math.floor(tickExact));
    const tickToken1 = align(Math.floor(-tickExact));

    const fdvIfToken0 = Math.pow(1.0001, tickToken0) * 1e12 * supplyWhole;
    const fdvIfToken1 = (1 / Math.pow(1.0001, tickToken1)) * 1e12 * supplyWhole;

    // PRICE OFF THE COMMON LEG. 0x3600 sits about 21% up the address space, so
    // roughly 4 addresses in 5 sort ABOVE it, which makes USDC token0 and the
    // launched token token1. That is the ~79% case and it is the MORE EXPENSIVE
    // one, because the two legs snap in opposite directions.
    //
    // The first version of this priced off the token0 leg, which is the ~21%
    // case AND the cheaper one, so it quoted the lucky outcome as the plan.
    // Budgeting off the optimistic tail is how a fleet runs out of money at
    // wallet nine.
    const openFdvActual = fdvIfToken1;
    const openFdvOther = fdvIfToken0;
    const rawPa = openFdvActual / supplyWhole / 1e12;

    tok = {
      // The zero address, not a made-up one. It is valid 40-hex so checksum() and
      // every downstream formatter work, and it is the one value nobody mistakes
      // for a real token. If --token was given (a planned relaunch of a known
      // address) that is used instead.
      address: (token || "0x0000000000000000000000000000000000000000").toLowerCase(),
      name: "planned launch",
      symbol: flag("--symbol", "ARK"),
      decimals: 18,
      totalSupply: BigInt(Math.round(supplyWhole)) * 10n ** 18n,
      planned: true,
    };
    pool0 = {
      pool: "0x0000000000000000000000000000000000000000",
      sqrtP: BigInt(Math.floor(Math.sqrt(rawPa) * Q96)),
      // BigInt, not Number: findQuoteLimit does `>> 8n` on the compressed tick
      // and on the spacing, so a Number here is a 'cannot mix BigInt' at the
      // first quote rather than at construction, which is a long way from the
      // line that caused it.
      tick: BigInt(Math.round(Math.log(rawPa) / Math.log(1.0001))),
      liquidity: BigInt(Math.floor(L * 1e12)),
      token0: "0x3600000000000000000000000000000000000000",
      token1: tok.address,
      // The token is treated as token0, and sqrtP above is built for exactly
      // that case: price = usdcRaw/tokenRaw = rawPa. Setting this to false while
      // computing sqrtP this way is wrong BY THE PRICE SQUARED, which is the
      // documented Arc trap and is what the self-check below exists to catch.
      //
      // Which side a real launch lands on is not knowable here, because the
      // address is ground at launch. It does not matter: the COST of buying a
      // share of supply off a single-sided range is identical either way, only
      // the internal algebra differs. So one consistent orientation is chosen
      // rather than a guess dressed up as a fact.
      tokenIsToken0: true,
      fee: feeTier,
      tickSpacing: 200n,
      poolTokenBalance: BigInt(Math.round(supplyWhole)) * 10n ** 18n,
      planned: true,
    };
    // Zero USDC in the pool, and that is the launch working as designed rather
    // than a gap in the model: an Ark curve is minted single-sided with the
    // whole supply and no quote side at all. The first dollar of USDC in that
    // pool is the first buy.
    poolPick = {pool: "0x0000000000000000000000000000000000000000", fee: feeTier, usdc6: 0n};
    planDisclosure = {requested: startFdv, actual: openFdvActual, other: openFdvOther};

    // Self-check the constructed state against the input it came from. If the
    // implied FDV does not land back on --plan-fdv, the orientation or the 1e12
    // scale is wrong, and every dollar figure downstream is wrong with it. This
    // is cheap and it fails LOUDLY, which a price that is merely implausible
    // does not: 3e29 per token still renders as a number and still sums.
    const impliedRaw = (Number(pool0.sqrtP) / Q96) ** 2;      // usdcRaw per tokenRaw
    const impliedFdv = impliedRaw * 1e12 * supplyWhole;        // back to whole units
    // Checked against the SNAPPED FDV, not the requested one. Comparing against
    // the request would now fail on the correction itself, and widening the
    // tolerance to absorb it would blind the check to the orientation bug it
    // exists to catch, which is an error of the price SQUARED rather than 1%.
    if (!(impliedFdv > openFdvActual * 0.995 && impliedFdv < openFdvActual * 1.005)) {
      throw new Error(
        `constructed curve implies an FDV of $${impliedFdv.toPrecision(8)}, not the ` +
          `$${openFdvActual.toPrecision(8)} the tick snap actually reaches. The orientation or ` +
          `the 1e12 scale is wrong; refusing to price it.`
      );
    }
  } else {
    tok = await readToken(token);
    poolPick = await findPool(token, has("--fee") ? Number(flag("--fee", "")) : null);
    if (!poolPick) throw new Error(`no USDC pool found for ${token} at any fee tier`);
    pool0 = await readPool(poolPick.pool, tok.address);
  }

  const taxOverride = has("--buy-tax-bps") ? Number(flag("--buy-tax-bps", "0")) : null;
  let buyTax;
  if (taxOverride !== null) {
    if (!(taxOverride >= 0 && taxOverride < 10_000)) throw new Error("--buy-tax-bps out of range");
    buyTax = {known: true, buyBps: taxOverride, sellBps: null, source: "override"};
  } else {
    buyTax = {...(await readBuyTax(token)), source: "currentTaxes()"};
  }

  const st0 = {
    sqrtP: pool0.sqrtP, liquidity: pool0.liquidity, fee: pool0.fee, tokenIsToken0: pool0.tokenIsToken0,
  };
  // A PLANNED launch has no pool to read a bitmap from, and does not need one.
  // An Ark launch mints the entire supply as ONE position from tickStart to
  // MAX_USABLE_TICK and nothing else exists in that pool, so there is no
  // initialized tick to cross and liquidity really is constant across the whole
  // range. That is a stronger guarantee than the live case, where the walk stops
  // at the first boundary it cannot see past, and it is exactly why the
  // Architects plan capped at 0.18% while this one will not cap at all.
  //
  // It is also the one assumption a real launch can break: the moment anyone
  // else adds liquidity or trades, this stops being true. Stated in the output
  // rather than left in a comment.
  const limit = pool0.planned
    ? {kind: "range-end", tick: BigInt(887_200)}
    : await findQuoteLimit(pool0.pool, pool0.tickSpacing, pool0.tick, st0);
  if (limit.kind === "unknown") {
    throw new Error(
      `could not read and confirm the tick bitmap for pool ${pool0.pool}, so there is nothing to ` +
        `bound the quote. Refusing to price it. Retry, or try another --rpc endpoint.`
    );
  }

  // --weights 5,3,2,1,1 gives an UNEVEN fleet. The list length is the count, so
  // it cannot disagree with --wallets: passing both is rejected rather than one
  // silently winning.
  const weightsArg = has("--weights")
    ? flag("--weights", "")
        .split(",")
        .map((x) => {
          const n = Number(x.trim());
          if (!Number.isFinite(n) || n <= 0) {
            throw new Error(`--weights entry "${x.trim()}" is not a positive number`);
          }
          return n;
        })
    : null;
  if (weightsArg && explicit !== null) {
    throw new Error("give --weights or --wallets, not both: the weight list already sets the count");
  }
  const {count, why, cap} = weightsArg
    ? {
        count: weightsArg.length,
        why: `--weights, ${weightsArg.length} entries in ratio ${weightsArg.join(":")}`,
        cap: maxSharePct,
      }
    : deriveCount({targetPct, maxSharePct, explicit});
  // Shares are integer basis points OF THE TARGET and must total exactly 10000,
  // so past 10000 wallets there is nothing left to hand out: `equalShares` gives
  // the surplus wallets 0 bps, and buildPlan then reports the first of them as a
  // stop whose reason is "the current liquidity range is exhausted". That is a
  // statement about the pool, and it is false: the pool is untouched, the split
  // ran out of basis points. Refuse, and say what the finest share actually is.
  if (count > 10_000) {
    throw new Error(
      `${count} wallets cannot be split evenly: shares are integer basis points of the target and ` +
        `must total exactly 10000, so past 10000 wallets some would get nothing.\n` +
        `  The finest share this tool can express is 1 bp of the target, ` +
        `${(targetPct / 10_000).toFixed(6)}% of supply. ` +
        (explicit !== null
          ? `Lower --wallets to 10000 or fewer.`
          : `Raise --max-share to at least that, or lower --target.`)
    );
  }
  const targetTokens = (tok.totalSupply * BigInt(Math.round(targetPct * 100))) / 10_000n;
  // --weights turns the equal split into a stated one. The count comes from the
  // list itself, so --weights and --wallets disagreeing is a user error rather
  // than something to reconcile silently.
  const bps = weightsArg ? weightedShares(weightsArg) : equalShares(count);

  // ---- the fleet ----------------------------------------------------------
  let fleet = readFleet(file);
  if (has("--create")) {
    // The path is proved gitignored BEFORE a key exists, not just before one is
    // written. Generating first and refusing after would leave 10 private keys
    // in the heap of a process that was never allowed to keep them.
    assertGitIgnored(file);
    const existing = fleet ? fleet.wallets.length : 0;
    const toMake = count - existing;
    if (toMake <= 0) {
      console.log(`\n  ${file} already holds ${existing} wallet(s); ${count} are needed. Nothing created.`);
    } else {
      // Never overwrite: the file only ever grows. A regenerated fleet file is
      // an unrecoverable loss of whatever the old wallets held, and it would
      // look exactly like a successful run.
      const made = [];
      for (let i = existing; i < count; i++) made.push(newWallet(labelFor(i)));
      const next = {
        chainId: CHAIN_ID,
        createdAt: fleet?.createdAt ?? new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        wallets: [...(fleet?.wallets ?? []), ...made],
      };
      const modeNote = writeFleet(file, next);
      fleet = readFleet(file);
      console.log("");
      console.log(`  CREATED ${made.length} wallet(s). File now holds ${fleet.wallets.length}.`);
      console.log(`  ${file}`);
      console.log(`  ${modeNote}`);
      console.log("");
      for (const w of made) console.log(`    ${w.label}  ${checksum(w.address)}`);
      console.log("");
      console.log(`  THE KEYS ARE IN THAT FILE AND NOWHERE ELSE. No seed phrase, no recovery.`);
      console.log(`  Losing it loses every dollar these wallets ever hold. Back it up now,`);
      console.log(`  somewhere you control, before you send anything to them.`);
    }
  }

  if (fleet && fleet.wallets.length > count) {
    console.log(
      `\n  note: ${file} holds ${fleet.wallets.length} wallets and this plan uses the first ${count}. ` +
        `The rest are untouched.`
    );
  }
  if (fleet && fleet.wallets.length < count && !has("--create")) {
    console.log(
      `\n  note: ${file} holds ${fleet.wallets.length} wallet(s) and ${count} are needed. ` +
        `Rows without an address below are the ones --create would add.`
    );
  }

  // Wallet objects for the plan. Real addresses where the fleet has them; a
  // labelled placeholder otherwise, so the plan is readable before anything is
  // written and no address that does not exist is ever printed as one.
  const wallets = bps.map((b, i) => ({
    label: labelFor(i),
    address: fleet?.wallets[i]?.address ?? null,
    bps: b,
    exempt: false,
  }));
  const anyPlaceholder = wallets.some((w) => w.address === null);
  if (buyTax.known && !anyPlaceholder) {
    await Promise.all(
      wallets.map(async (w) => {
        w.exempt = (await readExempt(token, w.address)) === true;
      })
    );
  }

  // ---- price it, twice ----------------------------------------------------
  const base = {tok, pool0, buyTax, targetTokens, slippageBps: 500,
    limitSqrt: limit.kind === "tick" || limit.kind === "scan-edge" ? limit.sqrt : null};
  const planN = price(base, wallets);
  // The single-wallet baseline uses the FIRST FLEET WALLET's own address and its
  // own exempt flag, not a synthetic one: a different exempt answer between the
  // two runs changes the gross-up, and the delta below would then be an artifact
  // of the comparison rather than a fact about the split.
  const plan1 = price(base, [{...wallets[0], bps: 10_000}]);

  const capped = (p) => p.rows.some((r) => r.capped) || Boolean(p.stopped);
  const compare = capped(planN) || capped(plan1)
    ? {
        valid: false,
        reason: capped(planN) && capped(plan1)
          ? "both the single-wallet and the fleet plan hit a cap"
          : capped(planN)
          ? "the fleet plan hits a cap and the single-wallet plan does not"
          : "the single-wallet plan hits a cap and the fleet plan does not",
      }
    : {
        valid: true,
        usdcDelta: planN.cumUsdc - plan1.cumUsdc,
        tokenDelta: planN.cumTokensNet - plan1.cumTokensNet,
      };

  const maxRowPct = planN.rows.reduce((m, r) => Math.max(m, pctOf(r.tokensNet, tok.totalSupply)), 0);
  const maxOut = maxAchievable(base);

  // ---- gas ----------------------------------------------------------------
  const gasPrice = BigInt(await rpc("eth_gasPrice", []));
  const measured18 = gasPrice * (GAS_APPROVE + GAS_SWAP) * GAS_SAFETY_MULT;
  const measured6 = ceilDiv(measured18, USDC_SCALE);
  const gasBuffer6 =
    gasBufferFlag !== null
      ? BigInt(Math.round(gasBufferFlag * 1e6))
      : measured6 > GAS_BUFFER_FLOOR_6
      ? measured6
      : GAS_BUFFER_FLOOR_6;
  const gasNote =
    `(${GAS_APPROVE + GAS_SWAP} gas x ${gasPrice} wei x${GAS_SAFETY_MULT} = ${fmtUsd6(measured6, 4)}` +
    (gasBufferFlag !== null ? ", overridden)" : ", floored at $0.25)");

  const {gas: transferGas, source: transferSource} = await measureTransferGas(
    funderArg,
    wallets.find((w) => w.address)?.address ?? null
  );

  // ---- funding rows -------------------------------------------------------
  const balances = await Promise.all(
    wallets.map((w) => (w.address ? rpc("eth_getBalance", [w.address, "latest"]) : Promise.resolve("0x0")))
  );
  const byLabel = new Map(planN.rows.map((r) => [r.label, r]));
  const rows = wallets.map((w, i) => {
    const row = byLabel.get(w.label);
    const usdcIn6 = row ? row.usdcIn6 : 0n;
    const need6 = usdcIn6 + gasBuffer6;
    const balance6 = BigInt(balances[i]) / USDC_SCALE;
    return {
      ...w,
      usdcIn6,
      need6,
      balance6,
      // What is already there counts. Re-running after a partial funding then
      // tops up rather than double-sending, and a wallet that is already funded
      // shows a dash instead of a transfer nobody needs.
      send6: balance6 >= need6 ? 0n : need6 - balance6,
      unpriced: !row,
    };
  });
  const fundTotal6 = rows.reduce((s, r) => s + r.send6, 0n);
  // Gas for the transfers that are ACTUALLY going to be sent. A wallet already
  // holding what it needs shows a dash and is never sent to, so reserving gas
  // for it would overstate what the funder needs and could refuse a --fund that
  // would have gone through.
  const sendCount = rows.filter((r) => r.send6 > 0n).length;
  const funderGas6 = ceilDiv(BigInt(sendCount) * transferGas * gasPrice * GAS_SAFETY_MULT, USDC_SCALE);

  // A hopped transfer pays for its own onward send out of what arrives, so the
  // funder's SEND carries the recipient's top-up PLUS one hop-gas amount per
  // intermediate wallet. Hop i then holds exactly enough to send the rest on
  // and pay its own gas, and keeps the safety-multiplier change, which this
  // tool does not sweep back. With --hops 0 every funderSend6 equals send6 and
  // fundOut6 IS fundTotal6, so the direct path is unchanged.
  const hopGas6 = ceilDiv(transferGas * gasPrice * GAS_SAFETY_MULT, USDC_SCALE);
  for (const r of rows) {
    r.funderSend6 = r.send6 > 0n ? r.send6 + BigInt(hops) * hopGas6 : 0n;
  }
  const fundOut6 = fundTotal6 + BigInt(sendCount) * BigInt(hops) * hopGas6;
  const hopFile = hops > 0 ? hopsFileFor(file) : null;
  const totalHopWait = sendCount * hopDelays.reduce((a, b) => a + b, 0);

  let funderBal6 = 0n;
  if (funderArg) funderBal6 = BigInt(await rpc("eth_getBalance", [funderArg, "latest"])) / USDC_SCALE;

  // --file is carried through: without it the suggested --create command writes
  // to the DEFAULT path, which is a different fleet from the one just planned.
  const echoArgs =
    `--token ${tok.address} --target ${targetPct}` +
    (maxSharePct !== null ? ` --max-share ${maxSharePct}` : "") +
    (explicit !== null ? ` --wallets ${explicit}` : "") +
    (file === DEFAULT_FLEET ? "" : ` --file ${shPath(file)}`);

  renderPlan({
    tok, pool0, poolPick, buyTax, targetPct, targetTokens, count, why, cap, plan: planDisclosure,
    fleetFile: file, fleet, rows, planN, plan1, compare, maxOut,
    gasPrice, gasBuffer6, gasNote, transferGas, transferSource,
    funder: funderArg, funderBal6, funderGas6, fundTotal6, sendCount, limit, maxRowPct,
    fundOut6, hops, hopDelays, hopGas6, hopFile, totalHopWait,
    echoArgs,
  });

  if (!has("--fund")) {
    // --require-funded turns the plan into a launch preflight with an exit
    // code: 0 when every wallet in the plan already holds its buy plus the gas
    // buffer, 1 naming who is short and by how much. Nothing is sent either
    // way. launch.mjs gates on this before it will deploy.
    if (has("--require-funded")) {
      const short = rows.filter((r) => r.send6 > 0n);
      if (short.length > 0) {
        console.log(`  NOT FUNDED: ${short.length} wallet(s) still need ${fmtUsd6(short.reduce((s, r) => s + r.send6, 0n))} in total:`);
        for (const r of short) {
          console.log(`    ${r.label} ${r.address ?? "(not created)"}  short ${fmtUsd6(r.send6)}`);
        }
        // exitCode, not process.exit: a hard exit here, with fetch sockets still draining,
        // trips a libuv assertion on win32 that reads like a crash mid-preflight.
        process.exitCode = 1;
      } else {
        console.log(`  FUNDED: every wallet in this plan holds its buy plus the gas buffer.`);
      }
    }
    return;
  }

  // ---- fund ---------------------------------------------------------------
  //
  // Everything below refuses rather than warns. This is the only path that
  // moves money, and every one of these is a condition the tool cannot infer.
  if (!has("--max-usdc")) {
    throw new Error("--fund requires --max-usdc: state the total dollar ceiling for the transfers");
  }
  const maxUsdc6 = BigInt(Math.round(Number(flag("--max-usdc", "0")) * 1e6));
  if (!(maxUsdc6 > 0n)) throw new Error("--max-usdc must be above zero");
  if (!fleet || fleet.wallets.length < count) {
    throw new Error(`--fund needs all ${count} wallets to exist. Run --create first.`);
  }
  if (cap !== null && maxRowPct > cap + 1e-9) {
    throw new Error(
      `--fund refused: the priced plan puts ${maxRowPct.toFixed(4)}% of supply in one wallet, over the ` +
        `${cap}% cap. Raise --wallets or lower --target.`
    );
  }
  if (capped(planN) || planN.stopped) {
    throw new Error("--fund refused: the plan does not complete against this pool, so the amounts are not the target's");
  }
  if (!process.env[FUNDER_KEY_ENV]) {
    throw new Error(`--fund needs ${FUNDER_KEY_ENV} in the environment. It is read from there and never printed.`);
  }
  let funder;
  try {
    funder = addressFromPrivateHex(process.env[FUNDER_KEY_ENV]);
  } catch (e) {
    throw new Error(`${FUNDER_KEY_ENV} is not a usable private key: ${redactKeys(String(e.message))}`);
  }
  if (funderArg && funder !== funderArg.toLowerCase()) {
    // Said without printing either key, and worth saying: funding from the wrong
    // wallet is not recoverable by re-running.
    throw new Error(
      `${FUNDER_KEY_ENV} controls ${checksum(funder)}, but --funder names ${checksum(funderArg)}. ` +
        `Refusing to fund from a wallet you did not name.`
    );
  }
  if (fleet.wallets.some((w) => w.address === funder)) {
    throw new Error(
      `the funder ${checksum(funder)} is itself in the fleet file. It would be funding itself, ` +
        `double-counting its gas and the ceiling. Remove it from the fleet or fund from another wallet.`
    );
  }
  if (fundOut6 > maxUsdc6) {
    throw new Error(
      `--fund refused: the transfers total ${fmtUsd6(fundOut6)}${hops > 0 ? " with hop gas included" : ""}, ` +
        `over the ${fmtUsd6(maxUsdc6)} ceiling`
    );
  }
  const funderNeed = fundOut6 + funderGas6;
  const liveFunder6 = BigInt(await rpc("eth_getBalance", [funder, "latest"])) / USDC_SCALE;
  if (liveFunder6 < funderNeed) {
    throw new Error(
      `--fund refused: funder holds ${fmtUsd6(liveFunder6)} and needs ${fmtUsd6(funderNeed)} ` +
        `(${fmtUsd6(fundOut6)} to send plus ${fmtUsd6(funderGas6, 4)} for its own transfers)`
    );
  }

  console.log(
    `  FUNDING. Ceiling ${fmtUsd6(maxUsdc6)}, sending ${fmtUsd6(fundOut6)} across ${sendCount} chain(s)` +
      (hops > 0
        ? `, ${hops} hop(s) each, about ${fmtWait(totalHopWait)} of waiting. Keep this process alive.`
        : ".")
  );
  const funderKey = process.env[FUNDER_KEY_ENV];
  let sent = 0n;
  for (const r of rows) {
    if (r.send6 === 0n) {
      console.log(`\n  ${r.label} ${checksum(r.address)}: already holds ${fmtUsd6(r.balance6)}, nothing to send.`);
      continue;
    }
    if (hops === 0) {
      console.log(`\n  ${r.label} ${checksum(r.address)}  ${fmtUsd6(r.send6)}`);
      const rc = sendNative(r.address, r.send6, funderKey, `"$${FUNDER_KEY_ENV}"`, `wallet ${r.label}`);
      sent += r.send6;
      console.log(`    done ${rc.transactionHash}`);
      continue;
    }
    // A hopped chain. The keys are on disk BEFORE the first transfer points at
    // them: after this write there is no window in which a funded hop exists
    // whose key does not.
    const chain = [];
    for (let i = 0; i < hops; i++) chain.push(newWallet(`${r.label}-hop${i + 1}`));
    recordHops(
      hopFile,
      chain.map((w, i) => ({
        recipient: r.address,
        hop: i + 1,
        of: hops,
        label: w.label,
        address: w.address,
        privateKey: w.privateKey,
        createdAt: new Date().toISOString(),
      }))
    );
    console.log(
      `\n  ${r.label} ${checksum(r.address)}  ${fmtUsd6(r.send6)} via ` +
        chain.map((w) => w.address.slice(0, 10) + "…").join(" -> ")
    );
    const rc0 = sendNative(
      chain[0].address, r.funderSend6, funderKey, `"$${FUNDER_KEY_ENV}"`, `wallet ${r.label} (funder -> hop 1)`
    );
    console.log(`    done ${rc0.transactionHash}`);
    for (let i = 0; i < hops; i++) {
      const last = i === hops - 1;
      const dest = last ? r.address : chain[i + 1].address;
      // What this hop sends on: the recipient's top-up plus the gas every
      // REMAINING hop needs. Its own send is paid out of what it keeps back.
      const amount6 = r.send6 + BigInt(hops - i - 1) * hopGas6;
      await pause(hopDelays[i], last ? `hop ${i + 1} -> ${r.label}` : `hop ${i + 1} -> hop ${i + 2}`);
      const rc = sendNative(
        dest, amount6, chain[i].privateKey, `<${chain[i].label} key, in ${path.basename(hopFile)}>`,
        `wallet ${r.label} hop ${i + 1}`
      );
      console.log(`    done ${rc.transactionHash}`);
    }
    sent += r.send6;
  }
  console.log("");
  console.log(`  sent ${fmtUsd6(sent)} across ${sendCount} wallet(s)`);
  if (hops > 0) {
    console.log(`  hop keys: ${hopFile}`);
    console.log(`  Check the hops are empty, then delete that file. They keep the gas change;`);
    console.log(`  this tool does not sweep it.`);
  }
  console.log(`  node tools/wallets.mjs --check --token ${tok.address} --file ${shPath(file)}`);
  console.log("");
}

/**
 * Run `main` only when this file IS the program.
 *
 * Until this existed, `main()` was called at module scope, so ANY import of this
 * file ran the whole tool against the importer's argv: `selfTest()`, then a
 * throw about a missing --target, then `process.exit(1)` out of the importing
 * process. That made the two exported helpers above unreachable to a test, which
 * is how the wallet-count derivation reached a $1,300 acquisition with nothing
 * asserting it. A guard is the precondition for testing it at all.
 *
 * Copied from tools/supply-buy.mjs rather than imported, for the same reason the
 * keccak block above is a copy: supply-buy exports a list and this is not on it,
 * and a guard that depends on an import is a guard that runs after the import it
 * is supposed to protect. The comparison is on the resolved real path,
 * lowercased on win32, because `process.argv[1]` arrives there as a Windows path
 * whose drive letter and segment case need not match the one `import.meta.url`
 * was built from.
 */
function isEntryPoint() {
  const arg = process.argv[1];
  if (!arg) return false;
  const norm = (p) => {
    let r = p;
    try {
      r = fs.realpathSync(p);
    } catch {
      // Not resolvable. Compare the raw strings instead; being wrong here only
      // costs the guard, and a false negative is the safe direction.
    }
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  return norm(fileURLToPath(import.meta.url)) === norm(arg);
}

if (isEntryPoint()) {
  main().catch((e) => {
    console.error("\n" + redactKeys(String(e.message ?? e)));
    process.exit(1);
  });
}
