#!/usr/bin/env node
/**
 * Launch The Ark's own token. DRY RUN BY DEFAULT.
 *
 *   node tools/deploy-ark-token.mjs [--rpc URL] [--deployer 0x..] [--json]
 *                                   [--supply N] [--seed-tokens N] [--seed-usdc N]
 *                                   [--creator 0x..] [--treasury 0x..]
 *                                   [--account NAME] [--send]
 *
 * Without --send this prints the config, every rule it was checked against, the
 * six addresses the launch will occupy, the pool it will create, what it costs
 * in dollars, and the exact commands. It exits without broadcasting anything.
 *
 * This does NOT reimplement the launch. `script/DeployArk.s.sol` is the
 * launcher and stays the launcher; it has been broadcast on Arc three times and
 * its ordering is exercised by a fork test. This file is the preflight and the
 * hand-off in front of it: everything that can be got wrong before 11M gas is
 * spent, checked while it is still free.
 *
 * WHY A SEPARATE TOOL AND NOT MORE SOLIDITY. `DeployArk._preflight` runs inside
 * revm, so it can only see what revm can execute. Three of the checks that
 * matter most are outside that: the deployer's live nonce (which fixes every
 * address below), whether the pool address is already squatted, and whether the
 * deployer is on USDC's blocklist. All three are plain JSON-RPC reads, and all
 * three are cheap here and impossible there.
 *
 * WHY THE LP MINT IS NOT PART OF THE FORGE RUN, and why that is a property of
 * the chain rather than a shortcut. Arc's USDC mutating paths are node
 * precompiles at 0x1800...0000-0005 whose on-chain code is the single byte
 * 0xef. The node implements them natively; revm cannot execute them. The
 * position manager's mint pulls USDC with `transferFrom`, which consults the
 * blocklist precompile, so `forge script` dies in its LOCAL simulation with
 * OpcodeNotFound before it broadcasts anything. `--skip-simulation` does not
 * rescue it either: forge collects its transaction list FROM that simulation,
 * so a run that dies there has produced nothing to skip to. That is why
 * `ARK_SKIP_LP_MINT` defaults to true, why the forge run ends at the two
 * approvals, and why the mint is a separate `cast send` straight at the node
 * where the precompile is real. Everything before the mint simulates cleanly
 * because none of it moves USDC.
 *
 * THE KEY IS NEVER READ. This process checks whether ARK_DEPLOYER_KEY is set
 * and never looks at its value, so the key cannot be printed, logged or passed
 * to a child by accident. `forge --private-key` wants the key in argv, where it
 * is visible in a process listing, so this tool will not build that command
 * line: it prints it with the shell variable left unexpanded for you to run.
 * `--account` (a Foundry keystore name, not a key) is the path this tool will
 * spawn for you, because its name travels safely in the environment.
 */

// ---------------------------------------------------------------- keccak ----
//
// Pure JS because node has sha3-256 and NOT keccak256, and the two differ in
// their padding byte. Needed for three things: predicting CREATE addresses,
// predicting the pool's CREATE2 address, and EIP-55 checksumming. `selfTest`
// below refuses to run the tool if any of it is wrong.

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

const selector = (signature) => "0x" + keccak256(Buffer.from(signature)).subarray(0, 4).toString("hex");

/** EIP-55. Printed addresses are checksummed so a transcribed one fails loudly. */
function checksum(address) {
  const lower = address.toLowerCase().replace(/^0x/, "");
  const hash = keccak256(Buffer.from(lower)).toString("hex");
  let out = "0x";
  for (let i = 0; i < 40; i++) out += parseInt(hash[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  return out;
}

// ------------------------------------------------------ address prediction --

/**
 * CREATE: keccak(rlp([sender, nonce])), last 20 bytes.
 *
 * The nonce encoding is the classic bug in this function and it is invisible on
 * the one nonce you happen to test with. Four cases, all exercised by
 * `selfTest`: 0 is the empty-string 0x80, 1..127 is the bare byte, 128..255
 * takes a 0x81 length prefix, and 256+ takes 0x82.
 */
function createAddress(sender, nonce) {
  if (!Number.isInteger(nonce) || nonce < 0) throw new Error(`bad nonce ${nonce}`);
  const senderBytes = Buffer.from(sender.toLowerCase().replace(/^0x/, ""), "hex");
  if (senderBytes.length !== 20) throw new Error(`bad sender ${sender}`);

  let nonceRlp;
  if (nonce === 0) nonceRlp = Buffer.from([0x80]);
  else if (nonce <= 0x7f) nonceRlp = Buffer.from([nonce]);
  else {
    const be = [];
    for (let v = nonce; v > 0; v = Math.floor(v / 256)) be.unshift(v & 0xff);
    nonceRlp = Buffer.concat([Buffer.from([0x80 + be.length]), Buffer.from(be)]);
  }

  const payload = Buffer.concat([Buffer.from([0x94]), senderBytes, nonceRlp]);
  // Payload is at most 1 + 20 + 5 bytes, so the short-list prefix always applies.
  const encoded = Buffer.concat([Buffer.from([0xc0 + payload.length]), payload]);
  return "0x" + keccak256(encoded).subarray(12).toString("hex");
}

/**
 * The v3 pool for `token` against USDC at `fee`, before it exists.
 *
 * Uniswap's factory deploys pools with CREATE2, so the address is a pure
 * function of (factory, token0, token1, fee) and the pool creation code. Arc's
 * factory turns out to use the canonical init code hash unchanged, which
 * `selfTest` proves against three pools this repo actually created rather than
 * assuming. If that check ever fails the tool stops predicting and reads the
 * address back from the factory instead, because a confidently printed wrong
 * address is worse than no address.
 */
const POOL_INIT_CODE_HASH = "e34f199b19b2b4f47f68442619d555527d244f78a3297ea89325f843f87b8b54";

function predictPool(token, fee) {
  const a = token.toLowerCase();
  const [t0, t1] = BigInt(a) < BigInt(USDC) ? [a, USDC] : [USDC, a];
  const salt = keccak256(
    Buffer.concat([word(t0), word(t1), word(fee)])
  );
  const digest = keccak256(
    Buffer.concat([
      Buffer.from([0xff]),
      Buffer.from(V3_FACTORY.replace(/^0x/, ""), "hex"),
      salt,
      Buffer.from(POOL_INIT_CODE_HASH, "hex"),
    ])
  );
  return "0x" + digest.subarray(12).toString("hex");
}

// ------------------------------------------------------------ chain facts ---
//
// All verified on Arc mainnet. Hardcoded rather than read from env for the same
// reason DeployArk hardcodes the chain id: this tool describes a launch that
// spends real money and mints a permanent public token, so a typo pointing it
// at the wrong contracts is not an acceptable failure mode.

const ARC_CHAIN_ID = 5042;
const V3_FACTORY = "0xf0db7b58379503491d857db50ac9ece64c653918";
const NPM = "0x39654a85a4c05127f5fd6ed22caec077a0fb1377";

/**
 * Arc's ERC-20 view onto the native balance, at 6 decimals.
 *
 * The gas token IS USDC. The native 18-decimal balance and this contract's
 * 6-decimal `balanceOf` are ONE balance, exactly 1e12 apart, not two assets.
 * There is no wrapped native and nothing to wrap: SwapRouter02's `WETH9()`
 * points at a 53-byte stub that reverts on every call. The preflight below
 * asserts the 1e12 relationship on the live deployer rather than trusting it,
 * because an RPC that disagreed with it would make every dollar figure here
 * wrong by a factor of a trillion in one direction or the other.
 */
const USDC = "0x3600000000000000000000000000000000000000";
const USDC_SCALE = 1_000_000_000_000n; // 1e12 native wei per 6dp unit

const FEE_1PCT = 10_000;
const TICK_SPACING_1PCT = 200;
const MIN_FULL_TICK = -887_200;
const MAX_FULL_TICK = 887_200;

// Contract rules, mirrored from the Solidity so the failure message can name
// the exact rule. Kept next to their source so drift is visible in review.
const MAX_TAX_BPS = 1_000; // ArkConstants.MAX_TAX_BPS, 10%
const MAX_ARK_FEE_BPS = 1_000; // ArkTaxProcessor.MAX_ARK_FEE_BPS
const BPS = 10_000; // ArkConstants.BPS

// -------------------------------------------------------------- launch cfg --

/**
 * THE CONFIG THIS TOOL SUBMITS.
 *
 * The top block is fixed by the project and is not a default to be tuned. The
 * bottom block is NOT fixed and every value in it is a decision a human still
 * owes: they are DeployArk's own test defaults, which are correct for a
 * throwaway launch and were never chosen for this one. The report marks them.
 *
 * On socials: there is nowhere to put them on this path. `TokenMeta.imageURI`
 * and friends exist only on `ArkPortal`, which has never been deployed, and
 * they ride on its event rather than in storage even there. DeployArk writes no
 * metadata at all, so a token image is a frontend and indexer concern and this
 * tool must not imply it sets one.
 */
const FIXED = {
  name: "The Ark",
  symbol: "ARK",
  buyTaxBps: 100, // 1%
  sellTaxBps: 100, // 1%
  // All of the tax to the dev wallet. Nothing burned, no dividends.
  creatorBps: 10_000,
  burnBps: 0,
  dividendBps: 0,
  taxDuration: 0, // permanent, and it can never be re-armed once expired
  minimumShareBalance: 0n, // dividend dust filter, inert while dividendBps is 0
};

const NEEDS_A_HUMAN = {
  totalSupply: 1_000_000_000n * 10n ** 18n,
  seedTokens18: 200_000_000n * 10n ** 18n,
  seedUsdc6: 100_000_000n, // 100 USDC
  arkFeeBps: 100, // protocol cut of the tax stream, 1%
};

/**
 * Per-step gas, MEASURED, not estimated.
 *
 * Source: broadcast/DeployArk.s.sol/5042/run-1788032850039.json, the third and
 * most recent real launch from this script, at 40 gwei. Real receipts beat an
 * estimate here because most of these steps cannot be estimated in advance:
 * they call contracts that do not exist yet.
 *
 * TWO THINGS THIS TABLE DOES NOT COVER, both of which change the total:
 *
 *   - The LP mint is absent. That run had ARK_SKIP_LP_MINT=true, as every run
 *     on Arc does, so the position manager's mint was never sent and its gas
 *     was never observed. Budget for it separately.
 *   - createPool is 4.56M of the 11M and is skipped entirely if the pool
 *     already exists at the predicted address.
 *
 * Treat the total as a close baseline, not a quote.
 */
const MEASURED_GAS = [
  ["deploy ArkTaxToken implementation", 2_468_176],
  ["deploy ArkTaxProcessor implementation", 1_620_701],
  ["deploy ArkDividendTracker implementation", 1_084_436],
  ["clone token", 62_915],
  ["clone processor", 62_915],
  ["clone tracker", 62_915],
  ["tracker.initialize", 180_571],
  ["processor.initialize", 118_554],
  ["token.initialize", 466_055],
  ["factory.createPool", 4_558_740],
  ["pool.initialize", 70_466],
  ["token.setMainPool", 96_692],
  ["token.graduate", 42_492],
  ["USDC.approve(NPM)", 55_438],
  ["token.approve(NPM)", 49_109],
];

// ----------------------------------------------------------------- rpc ------

/**
 * Endpoints, tried in order.
 *
 * One endpoint is not enough here and that is observed rather than defensive:
 * baracat answered every request in this file one minute and then returned
 * `-32005 "tất cả upstream tạm hết sức"` on every eth_getCode the next, while
 * arc-scan served the same run fine. arc-scan is second because it rate limits
 * hard under sustained load (429), which matters for a log scan and not for the
 * couple of dozen reads this tool makes.
 *
 * `--rpc` and ARC_RPC_URL go to the front rather than replacing the list, so an
 * operator's choice is honoured without leaving them with a single point of
 * failure.
 */
/// 🔴 arc-mainnet-rpc.baracat.meme WAS FIRST HERE, AND FIRST IS THE DEFAULT.
/// `RPC = RPC_CANDIDATES[0]` below means a deploy run with no explicit endpoint
/// began against a host that answered 502 to every request on 2026-09-12. A
/// dead entry anywhere in a fallback list costs a timeout; a dead entry at the
/// front of a DEPLOY tool costs it on the one command you least want to retry.
let RPC_CANDIDATES = [
  "https://rpc.arc-scan.org",
];
let RPC = RPC_CANDIDATES[0];
/**
 * Every endpoint that actually served a request, and HOW MANY it served.
 *
 * A run can be spread across several when one is flaky rather than down, and
 * reporting only the last one to answer would name an endpoint that served two
 * reads out of thirty.
 *
 * The counts are load bearing, not decoration. They are what picks the single
 * URL handed to forge on the send path. A plain Set records insertion order, so
 * "the first entry" is whichever endpoint answered FIRST, and on a run that
 * failed over that is precisely the endpoint that then stopped answering. That
 * shape was observed here, not imagined: a preflight in which baracat answered
 * early, then failed over three separate times, still had baracat sitting first
 * in insertion order at the end of the run.
 */
const RPC_USED = new Map();
let rpcId = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * One JSON-RPC call: retry the endpoint, then fail over to the next one.
 *
 * The `<` guard is not paranoia. Arc's public endpoints intermittently answer
 * with an HTML error page carrying a 200, and `JSON.parse` on that throws
 * something that reads like a bug in this file. Worse, a body that happened to
 * parse would be treated as data. Treat anything that does not start as JSON as
 * a failed request.
 *
 * A JSON-RPC `error` object is NOT retried across endpoints. It is an answer:
 * a reverted eth_call means the same thing on every node, and rotating on it
 * would turn one honest revert into a report that every endpoint is broken.
 * Only transport failures and node-side exhaustion rotate.
 */
async function rpc(method, params, attempt = 0, endpointIndex = 0) {
  const endpoint = RPC_CANDIDATES[endpointIndex] ?? RPC_CANDIDATES[0];
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    });
    const text = await res.text();
    if (text.trimStart().startsWith("<")) throw new Error(`${method}: HTML response, not JSON`);
    const body = JSON.parse(text);
    if (body.error) {
      const e = new Error(`${method}: ${body.error.message}`);
      // -32005 is this endpoint saying its own upstreams are exhausted, which
      // is about the endpoint and not about the request.
      e.rpcAnswered = body.error.code !== -32005;
      throw e;
    }
    RPC_USED.set(endpoint, (RPC_USED.get(endpoint) ?? 0) + 1);
    return body.result;
  } catch (e) {
    if (e.rpcAnswered) throw e;
    if (attempt < 3) {
      await sleep(250 * 2 ** attempt); // 250ms, 500, 1s
      return rpc(method, params, attempt + 1, endpointIndex);
    }
    if (endpointIndex + 1 < RPC_CANDIDATES.length) {
      process.stderr.write(`  ${endpoint} is not answering, falling back\n`);
      return rpc(method, params, 0, endpointIndex + 1);
    }
    throw e;
  }
}

const call = (to, data) => rpc("eth_call", [{ to, data }, "latest"]);

/** eth_call that reports a revert instead of throwing. Used for probes whose
 *  failure is itself the answer. */
async function tryCall(tx) {
  try {
    return { ok: true, data: await rpc("eth_call", [tx, "latest"]) };
  } catch (e) {
    return { ok: false, error: String(e.message ?? e) };
  }
}

const word = (v) =>
  Buffer.from(
    (typeof v === "string" ? v.toLowerCase().replace(/^0x/, "") : BigInt(v).toString(16)).padStart(64, "0"),
    "hex"
  );
const hexWord = (v) => word(v).toString("hex");

// -------------------------------------------------------------- formatting --

const isAddress = (s) => typeof s === "string" && /^0x[0-9a-fA-F]{40}$/.test(s);
const ZERO = "0x0000000000000000000000000000000000000000";

/** 6dp USDC as dollars. */
function usd6(v) {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = a / 1_000_000n;
  const frac = (a % 1_000_000n).toString().padStart(6, "0").slice(0, 2);
  return `${neg ? "-" : ""}$${whole.toLocaleString("en-US")}.${frac}`;
}

/** 18dp native as dollars, since 1e18 wei is one USDC on Arc. */
const usd18 = (v) => usd6(v / USDC_SCALE);

/** 18dp token amount, whole units only. */
const tokens18 = (v) => (v / 10n ** 18n).toLocaleString("en-US");

const bpsPct = (v) => `${(v / 100).toFixed(2)}%`;

// ------------------------------------------------------------- self test ----

/**
 * Prove the predictor before anything trusts its output.
 *
 * Every pair below is real data this repo produced: six consecutive CREATEs
 * from one recorded broadcast, and the three pools those launches created. Six
 * addresses in a row confirm keccak, the RLP nonce encoding and the
 * consecutive-nonce model together, which is what makes the predicted addresses
 * further down worth printing at all.
 *
 * Returns whether pool prediction is usable. A keccak or CREATE failure is
 * fatal; a pool mismatch only means Arc's factory uses a non-canonical init
 * code hash, which costs a prediction, not correctness.
 */
function selfTest() {
  const hash = (s) => "0x" + keccak256(Buffer.from(s)).toString("hex");
  const vectors = [
    ["", "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"],
    ["abc", "0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45"],
  ];
  for (const [input, want] of vectors) {
    if (hash(input) !== want) throw new Error(`keccak256 self test failed on "${input}"`);
  }
  // A 200-byte input crosses the 136-byte rate boundary, so this is the only
  // vector that exercises the absorb loop running twice.
  if (
    "0x" + keccak256(Buffer.alloc(200, 0x41)).toString("hex") !==
    "0xab7d8657d5f56f6d401f5dd2a8dc07a7509c4d47a2bdecb909760eb81e287a3c"
  ) {
    throw new Error("keccak256 self test failed on a multi block input");
  }
  if (selector("Transfer(address,address,uint256)") !== "0xddf252ad") {
    throw new Error("selector derivation self test failed");
  }

  // Recorded broadcast: run-1788032850039.json, deployer nonce 263 onward.
  const RECORDED_DEPLOYER = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4";
  const RECORDED = [
    [263, "0x71bfa08bcc75206aff51f7069f60dec4bc14f7bc"],
    [264, "0xb648a796bf81510a18c133680fb1a6318f55eee3"],
    [265, "0xa831cf03653fb1bd2ee53b395768bec172216d73"],
    [266, "0xbc217d0712b26e3e00dd2291a4493035616a3fae"],
    [267, "0x2819658966e13e5fe2695c083d1f4509717182bf"],
    [268, "0x93a088fbba13f7997a7d05c546ba17b89c93189a"],
  ];
  for (const [nonce, want] of RECORDED) {
    if (createAddress(RECORDED_DEPLOYER, nonce) !== want) {
      throw new Error(`CREATE prediction self test failed at nonce ${nonce}`);
    }
  }
  // The RLP nonce boundaries the recorded data cannot reach. All six recorded
  // nonces are in the 256+ branch, so they would all still pass with the other
  // three encodings wrong. No pinned digests here, deliberately: inventing
  // expected values would be asserting against this same code. What is checked
  // is that every branch produces a well formed and DISTINCT address, which is
  // what a length prefix bug destroys (a mis-encoded 128 collides with 1).
  const BOUNDARY_NONCES = [0, 1, 127, 128, 255, 256, 65_535, 65_536];
  const boundaryDeployer = "0x0000000000000000000000000000000000000000";
  const seen = new Set();
  for (const nonce of BOUNDARY_NONCES) {
    const got = createAddress(boundaryDeployer, nonce);
    if (!isAddress(got)) throw new Error(`CREATE prediction malformed at nonce ${nonce}`);
    seen.add(got);
  }
  if (seen.size !== BOUNDARY_NONCES.length) {
    throw new Error("CREATE prediction collided across RLP nonce boundaries");
  }

  // Three pools this repo's own launches created.
  const POOLS = [
    ["0xb5505adbf16d532c685dbeca9e420047aba759b4", "0xd747f1f5f5d4dacafa5c395cae9ccb500c21698c"],
    ["0x15e1c3cf08ef196eabfb9e9abbf90b41ed56a1eb", "0xec04445c2080ca83049db6279ea40d0f1f42f7c3"],
    ["0xbc217d0712b26e3e00dd2291a4493035616a3fae", "0x3dbbaf5e96191c109519874e7101b1bccb557783"],
  ];
  return POOLS.every(([token, pool]) => predictPool(token, FEE_1PCT) === pool);
}

// -------------------------------------------------------------- validation --

/**
 * Every rule the contracts will enforce, checked here where failing is free.
 *
 * Each message names the exact rule and the contract that owns it, because the
 * on-chain versions revert with a bare custom error and a four-byte selector is
 * not a diagnosis. Sources: ArkTaxToken.initialize, ArkTaxProcessor.initialize,
 * and DeployArk._preflight.
 */
function validateConfig(cfg) {
  const broken = [];
  const check = (ok, rule) => {
    if (!ok) broken.push(rule);
  };

  check(
    cfg.buyTaxBps <= MAX_TAX_BPS,
    `ArkTaxToken.initialize: buyTaxBps <= ${MAX_TAX_BPS}. Got ${cfg.buyTaxBps}. Reverts TaxTooHigh.`
  );
  check(
    cfg.sellTaxBps <= MAX_TAX_BPS,
    `ArkTaxToken.initialize: sellTaxBps <= ${MAX_TAX_BPS}. Got ${cfg.sellTaxBps}. Reverts TaxTooHigh.`
  );
  check(
    cfg.buyTaxBps + cfg.sellTaxBps > 0,
    "ArkTaxToken.initialize: buyTaxBps + sellTaxBps != 0. Both are zero, which reverts " +
      "ZeroTaxNotAllowed. A token with no tax should not be launched through this lineage."
  );

  const sum = cfg.creatorBps + cfg.burnBps + cfg.dividendBps;
  check(
    sum === BPS,
    `ArkTaxToken.initialize and ArkTaxProcessor.initialize: creatorBps + burnBps + dividendBps == ${BPS}. ` +
      `Got ${cfg.creatorBps} + ${cfg.burnBps} + ${cfg.dividendBps} = ${sum}. Reverts AllocationMustSumTo10000.`
  );
  check(
    !(cfg.creatorBps > 0 && cfg.creatorWallet === ZERO),
    "ArkTaxToken.initialize: creatorBps > 0 requires a non zero creatorWallet. Reverts CreatorWalletRequired."
  );
  check(
    isAddress(cfg.creatorWallet),
    `creatorWallet must be a 20 byte address. Got ${cfg.creatorWallet}.`
  );
  check(
    cfg.treasury !== ZERO && isAddress(cfg.treasury),
    "ArkTaxProcessor.initialize: treasury must be non zero. Reverts ZeroAddress."
  );
  check(
    cfg.arkFeeBps <= MAX_ARK_FEE_BPS,
    `ArkTaxProcessor.initialize: arkFeeBps <= ${MAX_ARK_FEE_BPS}. Got ${cfg.arkFeeBps}. Reverts FeeTooHigh.`
  );
  check(cfg.totalSupply > 0n, "ArkTaxToken.initialize: totalSupply != 0. Reverts ZeroAddress.");

  // DeployArk._preflight, mirrored.
  check(
    cfg.seedTokens18 > 0n && cfg.seedTokens18 <= cfg.totalSupply,
    `DeployArk._preflight: 0 < seedTokens <= totalSupply. Got ${cfg.seedTokens18} against ${cfg.totalSupply}.`
  );
  check(cfg.seedUsdc6 > 0n, "DeployArk._preflight: seed USDC is zero.");

  // NOT a 1e12-cleanliness check, and the absence is deliberate.
  //
  // DeployArk._preflight has one: it computes `toNative18(seedUsdc6)`, which is
  // `seedUsdc6 * 1e12`, and then requires that be divisible by 1e12. That is
  // true for every input, so the require can never fire. Mirroring it here
  // would add a line that looks like a guard and checks nothing. The property
  // it was reaching for holds by construction anyway: the seed is entered in
  // 6dp, so it is representable in 6dp.
  //
  // The failure actually available is the opposite one, and it is a real
  // mistake to make: pasting an 18dp figure into the 6dp field, where "100
  // dollars" becomes a hundred trillion. Warned rather than rejected, because a
  // genuinely large seed is legal and this tool does not get to veto it.
  return broken;
}

/** Scale confusion in the seed. Advisory, not a rule any contract enforces. */
function seedScaleWarnings(cfg) {
  const warnings = [];
  if (cfg.seedUsdc6 >= 1_000_000_000_000n) {
    warnings.push(
      `seed USDC is ${cfg.seedUsdc6}, which is ${usd6(cfg.seedUsdc6)} at 6 decimals. If you meant an ` +
        "18dp amount, this field is not it: 100 dollars is 100000000."
    );
  }
  if (cfg.seedTokens18 < 10n ** 18n) {
    warnings.push(
      `seed tokens is ${cfg.seedTokens18}, which is under one whole token at 18 decimals. ` +
        "If you meant whole tokens, multiply by 1e18."
    );
  }
  return warnings;
}

// --------------------------------------------------------------- preflight --

async function preflight(cfg, deployer, poolPredictable) {
  const out = { warnings: seedScaleWarnings(cfg), fatal: [] };

  const chainId = Number(BigInt(await rpc("eth_chainId", [])));
  out.chainId = chainId;
  if (chainId !== ARC_CHAIN_ID) {
    out.fatal.push(`wrong chain: this RPC reports ${chainId}, Arc mainnet is ${ARC_CHAIN_ID}`);
    return out; // Nothing below means anything on another chain.
  }

  const block = await rpc("eth_getBlockByNumber", ["latest", false]);
  out.blockNumber = BigInt(block.number);
  out.gasLimit = BigInt(block.gasLimit);
  out.baseFee = BigInt(block.baseFeePerGas ?? "0x0");
  out.gasPrice = BigInt(await rpc("eth_gasPrice", []));

  // The pinned addresses actually hold code. An empty address here means the
  // wrong chain or a wrong constant, and every step after it would fail.
  for (const [label, address] of [["v3 factory", V3_FACTORY], ["position manager", NPM], ["USDC view", USDC]]) {
    if ((await rpc("eth_getCode", [address, "latest"])) === "0x") {
      out.fatal.push(`no code at the pinned ${label} ${checksum(address)}`);
    }
  }

  // Every tick in DeployArk is snapped to 200. A factory whose 1% tier used a
  // different spacing would make the full range bounds silently invalid.
  try {
    const spacing = Number(
      BigInt(await call(V3_FACTORY, selector("feeAmountTickSpacing(uint24)") + hexWord(FEE_1PCT)))
    );
    out.tickSpacing = spacing;
    if (spacing !== TICK_SPACING_1PCT) {
      out.fatal.push(`1% tier reports spacing ${spacing}, expected ${TICK_SPACING_1PCT}`);
    }
  } catch (e) {
    out.warnings.push(`could not read feeAmountTickSpacing: ${e.message}`);
  }

  // --- deployer ---
  out.nonce = Number(BigInt(await rpc("eth_getTransactionCount", [deployer, "latest"])));

  // "latest" counts mined transactions only. If the deployer already has one in
  // flight, the launch lands at a higher nonce and every predicted address
  // below is wrong with no error raised anywhere, which is the single failure
  // this tool exists to prevent. One extra call buys the case away.
  //
  // HONEST LIMIT, twice over. An endpoint that does not index a mempool answers
  // "pending" with the "latest" count, so this check can pass while saying
  // nothing. And it is a snapshot: a transaction sent between this read and the
  // broadcast moves the nonce just the same. It catches the case it can see and
  // claims nothing about the case it cannot.
  out.pendingNonce = null;
  try {
    out.pendingNonce = Number(BigInt(await rpc("eth_getTransactionCount", [deployer, "pending"])));
  } catch (e) {
    out.warnings.push(`could not read the pending nonce, so in-flight transactions are unchecked: ${e.message}`);
  }
  if (out.pendingNonce !== null && out.pendingNonce > out.nonce) {
    out.fatal.push(
      `the deployer has ${out.pendingNonce - out.nonce} transaction(s) in flight: the nonce is ` +
        `${out.nonce} at latest and ${out.pendingNonce} at pending. Every address predicted below is ` +
        "computed from the latest nonce and would be wrong. Wait for them to land, then rerun."
    );
  }

  out.native18 = BigInt(await rpc("eth_getBalance", [deployer, "latest"]));
  out.usdc6 = BigInt(await call(USDC, selector("balanceOf(address)") + hexWord(deployer)));

  // ONE balance, two scales. Asserted rather than assumed: if these ever
  // disagreed, every dollar figure printed here would be wrong by 1e12 and the
  // funding check would pass or fail for the wrong reason.
  out.scaleConsistent = out.native18 / USDC_SCALE === out.usdc6;
  if (!out.scaleConsistent) {
    out.fatal.push(
      `native balance ${out.native18} and 6dp balanceOf ${out.usdc6} are not 1e12 apart. ` +
        "One of them is not what this tool thinks it is; do not trust any figure below."
    );
  }

  // --- blocklist ---
  //
  // 0x3600 is a Circle FiatToken, so it carries the standard
  // isBlacklisted(address) view and this is a real read rather than a guess:
  // the neighbouring candidate names (isBlocked, blacklisted, isFrozen) all
  // revert on this contract, which is what a missing function looks like, while
  // this one returns a clean 32 byte word. blacklister() also answers, which
  // corroborates the interface.
  //
  // The obvious alternative probe, eth_call of transferFrom(deployer, deployer,
  // 1), does NOT work and was tried: the allowance check fires first and it
  // reverts with "transfer amount exceeds allowance" for a blocklisted and a
  // clean address alike. It discriminates nothing.
  //
  // HONEST LIMIT. This covers the ERC-20 blocklist that `transferFrom`
  // consults, which is the one the LP mint hits. Arc ALSO has a node level
  // blocklist on native transfers that is not exposed here and cannot be
  // emulated. A false from this call is good news about one of the two.
  const bl = await tryCall({ to: USDC, data: selector("isBlacklisted(address)") + hexWord(deployer) });
  if (bl.ok && /^0x0{63}[01]$/.test(bl.data)) {
    out.blacklisted = bl.data.endsWith("1");
    if (out.blacklisted) out.fatal.push("deployer is blocklisted on USDC. The LP mint cannot succeed.");
  } else {
    out.blacklisted = null; // "could not verify", never "not blocklisted"
    out.warnings.push(
      "could not verify the USDC blocklist: isBlacklisted(address) did not return a clean bool. " +
        "Treat the deployer's status as unknown."
    );
  }

  // --- predicted addresses ---
  //
  // DeployArk's transaction order, which fixes the nonce each contract lands
  // on. Confirmed against a recorded broadcast in selfTest.
  const n = out.nonce;
  out.predicted = {
    tokenImpl: createAddress(deployer, n),
    processorImpl: createAddress(deployer, n + 1),
    trackerImpl: createAddress(deployer, n + 2),
    token: createAddress(deployer, n + 3),
    processor: createAddress(deployer, n + 4),
    tracker: createAddress(deployer, n + 5),
  };

  // Nothing may already sit on them. A non empty address here means the nonce
  // moved, which invalidates every prediction rather than just one.
  for (const [label, address] of Object.entries(out.predicted)) {
    if ((await rpc("eth_getCode", [address, "latest"])) !== "0x") {
      out.fatal.push(`predicted ${label} ${checksum(address)} already holds code: the nonce has moved`);
    }
  }

  // --- the pool, and whether anyone squatted it ---
  out.pool = poolPredictable ? predictPool(out.predicted.token, FEE_1PCT) : null;
  out.poolExisting = null;
  try {
    const got = await call(
      V3_FACTORY,
      selector("getPool(address,address,uint24)") +
        hexWord(out.predicted.token) +
        hexWord(USDC) +
        hexWord(FEE_1PCT)
    );
    const existing = "0x" + got.slice(-40);
    out.poolExisting = existing === ZERO ? null : existing;
  } catch (e) {
    out.warnings.push(`could not query factory.getPool: ${e.message}`);
  }

  if (out.poolExisting) {
    // DeployArk reuses an existing pool and then calls initialize(sqrtPrice) on
    // it UNCONDITIONALLY, where ArkPortal guards with `if (existing == 0)`. So
    // an already priced pool at this address reverts the launch after roughly
    // 6M gas has been spent on the implementations and clones. This is the only
    // place that failure is catchable before the money is gone.
    // Three outcomes, not two. "Could not read the price" is NOT "the pool is
    // unpriced": collapsing them would report the survivable case on the
    // evidence of no evidence, which is the same mistake the blocklist probe
    // above refuses to make when isBlacklisted does not answer cleanly.
    let priced = null;
    let priceReadError = "";
    try {
      const slot0 = await call(out.poolExisting, selector("slot0()"));
      // A short return would reinterpret whatever bytes did come back as a
      // price, so demand the whole first word rather than slicing hopefully.
      // Note "0x" alone lands in the catch, which is where it belongs.
      if (typeof slot0 !== "string" || slot0.length < 66) throw new Error(`slot0() returned ${slot0}`);
      priced = BigInt("0x" + slot0.slice(2, 66)) !== 0n;
    } catch (e) {
      priceReadError = String(e.message ?? e);
    }
    if (priced === true) {
      out.fatal.push(
        `a pool already exists AND is priced at ${checksum(out.poolExisting)}. DeployArk calls ` +
          "pool.initialize unconditionally, so the launch will revert partway through. Change the " +
          "deployer, or burn a nonce, to move the token address."
      );
    } else if (priced === false) {
      out.warnings.push(
        `a pool already exists at ${checksum(out.poolExisting)} but is not priced. DeployArk will ` +
          "reuse and price it, which is survivable and saves the createPool gas."
      );
    } else {
      out.fatal.push(
        `a pool already exists at ${checksum(out.poolExisting)} and its price COULD NOT BE READ ` +
          `(${priceReadError}). Treat that as blocked rather than as good news: DeployArk calls ` +
          "pool.initialize unconditionally, so if that pool is priced the launch reverts after " +
          "roughly 6M gas. Read slot0() by hand before going any further."
      );
    }
  }

  return out;
}

// ------------------------------------------------------------------ report --

function main_report(cfg, deployer, pf, poolPredictable, keystoreAccount) {
  const p = (s = "") => console.log(s);
  const row = (k, v) => p(`  ${k.padEnd(26)}${v}`);
  // A failed preflight does not just annotate this report, it invalidates the
  // actionable half of it. Everything below is computed from state the
  // preflight rejected, so the commands are withheld rather than printed with a
  // caveat above them that scrolls off the top of a 200 line report.
  const blocked = pf.fatal.length > 0;

  p();
  p(
    blocked
      ? "  THE ARK: LAUNCH PLAN, BLOCKED BY THE PREFLIGHT (nothing has been sent)"
      : "  THE ARK: LAUNCH PLAN (dry run, nothing has been sent)"
  );
  p("  " + "-".repeat(78));
  row("chain", `Arc mainnet ${pf.chainId}, block ${pf.blockNumber}`);
  row("rpc", [...RPC_USED].map(([url, n]) => `${url} (${n})`).join(", ") || RPC);
  row("deployer", checksum(deployer));
  p();

  p("  CONFIG, FIXED BY THE PROJECT");
  row("name / symbol", `${JSON.stringify(cfg.name)} / ${cfg.symbol}`);
  row("buy / sell tax", `${bpsPct(cfg.buyTaxBps)} / ${bpsPct(cfg.sellTaxBps)}`);
  row("tax split", `creator ${bpsPct(cfg.creatorBps)}, burn ${bpsPct(cfg.burnBps)}, dividends ${bpsPct(cfg.dividendBps)}`);
  row("creator wallet", checksum(cfg.creatorWallet));
  row("tax duration", cfg.taxDuration === 0 ? "permanent (0)" : `${cfg.taxDuration}s`);
  row("socials", "none, and there is nowhere on chain to put them on this path");
  p();

  p("  CONFIG A HUMAN STILL OWES A DECISION ON");
  p("  These are DeployArk's TEST defaults unless you passed a flag. They were");
  p("  chosen for a throwaway launch, not for this one.");
  row("total supply", `${tokens18(cfg.totalSupply)} ARK`);
  row("seed tokens", `${tokens18(cfg.seedTokens18)} ARK (${((Number(cfg.seedTokens18) / Number(cfg.totalSupply)) * 100).toFixed(2)}% of supply)`);
  row("seed USDC", usd6(cfg.seedUsdc6));
  row("implied opening FDV", usd6((cfg.totalSupply * cfg.seedUsdc6) / cfg.seedTokens18));
  row("protocol fee (arkFeeBps)", bpsPct(cfg.arkFeeBps));
  row("treasury", checksum(cfg.treasury));
  p();

  p("  ADDRESSES THIS LAUNCH WILL OCCUPY");
  if (blocked) p("  UNRELIABLE: the preflight failed. Do not use these. Reasons are at the end.");
  p(`  All six are CREATE from the deployer at consecutive nonces starting ${pf.nonce}.`);
  p("  They are valid ONLY if the deployer sends nothing else first. One stray");
  p("  transaction shifts every address below, including the pool.");
  row(`token impl        (n=${pf.nonce})`, checksum(pf.predicted.tokenImpl));
  row(`processor impl    (n=${pf.nonce + 1})`, checksum(pf.predicted.processorImpl));
  row(`tracker impl      (n=${pf.nonce + 2})`, checksum(pf.predicted.trackerImpl));
  row(`ARK token         (n=${pf.nonce + 3})`, checksum(pf.predicted.token));
  row(`processor         (n=${pf.nonce + 4})`, checksum(pf.predicted.processor));
  row(`tracker           (n=${pf.nonce + 5})`, checksum(pf.predicted.tracker));
  if (poolPredictable) {
    row("pool (1%, vs USDC)", checksum(pf.pool));
  } else {
    row("pool (1%, vs USDC)", "NOT PREDICTABLE: the factory's init code hash is not canonical");
  }
  if (cfg.dividendBps === 0) {
    // Summed from the table rather than pinned, so it cannot drift away from
    // the numbers printed twenty lines below it.
    const trackerGas = MEASURED_GAS.filter(([l]) =>
      /ArkDividendTracker implementation|clone tracker|tracker\.initialize/.test(l)
    ).reduce((s, [, g]) => s + BigInt(g), 0n);
    p();
    p(`  Note: the tracker is deployed, cloned and initialized (${trackerGas.toLocaleString("en-US")} gas,`);
    p(`  ${usd18(trackerGas * pf.gasPrice)}) even though dividendBps is 0 and nothing will ever be sent`);
    p("  to it. ArkPortal skips the tracker entirely in this case; DeployArk does");
    p("  not, and changing that is a .sol edit.");
  }
  p();

  p("  DEPLOYER FUNDING");
  p("  Arc's gas token IS USDC. The native 18dp balance and the 6dp ERC-20 view");
  p("  at 0x3600 are one balance, exactly 1e12 apart, so gas reads in dollars.");
  row("native (18dp)", `${pf.native18} wei = ${usd18(pf.native18)}`);
  row("ERC-20 view (6dp)", `${pf.usdc6} = ${usd6(pf.usdc6)}`);
  row("1e12 relationship", pf.scaleConsistent ? "consistent" : "INCONSISTENT, see fatal above");
  row(
    "nonce",
    pf.pendingNonce === null
      ? `${pf.nonce} (latest; pending could not be read)`
      : pf.pendingNonce > pf.nonce
        ? `${pf.nonce} latest, ${pf.pendingNonce} PENDING: transactions are in flight`
        : `${pf.nonce} (latest and pending agree, so nothing is in flight)`
  );
  row(
    "USDC blocklist",
    pf.blacklisted === null
      ? "COULD NOT VERIFY"
      : pf.blacklisted
        ? "BLOCKLISTED"
        : "not blocklisted (ERC-20 list only, not the node level native list)"
  );
  p();

  p("  COST");
  const total = MEASURED_GAS.reduce((s, [, g]) => s + BigInt(g), 0n);
  row("gas price (live)", `${Number(pf.gasPrice) / 1e9} gwei, base fee ${Number(pf.baseFee) / 1e9} gwei`);
  row("block gas limit", pf.gasLimit.toLocaleString("en-US"));
  p();
  for (const [label, gas] of MEASURED_GAS) {
    const over = BigInt(gas) > pf.gasLimit ? "  EXCEEDS BLOCK GAS LIMIT" : "";
    p(`    ${label.padEnd(42)}${gas.toLocaleString("en-US").padStart(11)}  ${usd18(BigInt(gas) * pf.gasPrice).padStart(9)}${over}`);
  }
  p(`    ${"".padEnd(42)}${"-".repeat(11)}`);
  p(`    ${"total (forge run)".padEnd(42)}${total.toLocaleString("en-US").padStart(11)}  ${usd18(total * pf.gasPrice).padStart(9)}`);
  p();
  p("  Gas is measured from run-1788032850039.json, the last real launch from");
  p("  this script. It does NOT include the LP mint, which every Arc run defers,");
  p("  so it has never been observed here. Budget for it separately.");
  // TWO funding bars, and they are different numbers. Checking only one leaves
  // a gap, and which one is the gap depends on the gas price:
  //
  //   measured  seed + the gas actually observed on the last real launch
  //   script    seed + a flat 1e18, which is what DeployArk._preflight
  //             literally requires ("deployer underfunded for seed + gas")
  //
  // Neither dominates. The measured total is 11,000,175 gas, so it passes 1
  // USDC only above about 91 gwei. Below that the script's flat headroom is the
  // higher bar, and a balance sitting between the two reads as funded here and
  // then reverts inside forge's simulation. Above it the reverse holds. So both
  // are computed and the binding one is named.
  const gasCost18 = total * pf.gasPrice;
  const seed18 = cfg.seedUsdc6 * USDC_SCALE;
  const needMeasured = gasCost18 + seed18;
  const needScript = seed18 + 10n ** 18n;
  const scriptBinds = needScript >= needMeasured;
  const need = scriptBinds ? needScript : needMeasured;
  row("seed liquidity", usd6(cfg.seedUsdc6));
  row("seed + measured gas", usd18(needMeasured));
  row("seed + 1 USDC", `${usd18(needScript)}  <- DeployArk._preflight's own require`);
  row("must hold", `${usd18(need)} (${scriptBinds ? "the script's require binds" : "measured gas binds"})`);
  row("deployer holds", usd18(pf.native18));
  if (pf.native18 < need) {
    p();
    p(
      scriptBinds
        ? "  UNDERFUNDED. DeployArk._preflight requires the seed plus a flat 1 USDC and"
        : "  UNDERFUNDED. The measured gas for this run exceeds the script's flat 1 USDC"
    );
    p(
      scriptBinds
        ? "  will revert in forge's simulation before anything is broadcast."
        : "  of headroom, so the run would strand partway through even if forge started it."
    );
  } else {
    row("headroom after", usd18(pf.native18 - need));
  }
  p();

  // The env block. DeployArk reads EVERY parameter through vm.envOr with a test
  // default, so anything left unset is silently launched at 500/500 tax and a
  // 3000/2000/5000 split. Printing all of it verbatim is what lets a human diff
  // intent against what forge will actually receive.
  p("  DECODED INITIALIZE ARGUMENTS");
  p("  What the contracts are actually handed, with the predicted addresses");
  p("  substituted. The fields marked below are set by DeployArk itself, appear");
  p("  in no env var, and have no setter afterwards.");
  p();
  for (const line of initializeArgs(cfg, pf, deployer)) p(line);
  p();
  p("  Two of those are disclosures rather than plumbing:");
  p();
  p("    extraExempt includes the DEPLOYER. That wallet trades ARK untaxed");
  p("    forever. It is fixed at initialize with no setter, and it is there");
  p("    because the deployer executes the LP mint and would otherwise pay the");
  p("    sell surcharge to seed its own pool. On a 1% / 1% token launched as the");
  p("    project's own, say so publicly rather than let someone find it.");
  p();
  p("    portal is the DEPLOYER, not a contract. On this path there is no Portal,");
  p("    so the deployer keeps setMainPool and graduate permanently. Both are");
  p("    one-shot and both are spent during the launch, so the standing power is");
  p("    small, but the role does not expire and cannot be handed over.");
  p();

  p("  THE ENV FORGE WILL RECEIVE");
  p("  Every one of these is set explicitly. DeployArk falls back to TEST");
  p("  defaults for anything unset, so an omission here does not fail loudly, it");
  p("  launches a different token.");
  p();
  for (const line of envBlock(cfg)) p(`    export ${line}`);
  p();

  if (blocked) {
    // Withheld, not annotated. A caveat printed above a copy-pasteable command
    // loses to the command: the exit code is already 1, and the thing that
    // actually reaches the operator is the last screen of output.
    p("  COMMANDS: WITHHELD");
    p();
    p("  The preflight failed, so nothing here is safe to run. Copying step 3 out");
    p("  of a blocked run is how a launch spends 6M gas and then reverts, or lands");
    p("  at addresses that are not the ones printed above.");
    p();
    for (const f of pf.fatal) p(`    - ${f}`);
    p();
    p("  Clear these, rerun, and the commands come back.");
    p();
    p("  STILL NEEDS A HUMAN, once the above is cleared");
    for (const line of stillNeedsAHuman(cfg)) p(line);
    p();
    return;
  }

  p("  COMMANDS");
  p();
  p("  1. Build, so forge is not compiling a tree you have not seen:");
  p("       cd contracts-ark && forge build");
  p();
  p("  2. Rehearse against real Arc state. This is not ceremony: the fork test");
  p("     is the only place the full sequence runs before mainnet, and it has");
  p("     already caught a silent shift overflow that mispriced a pool by 1.5e7x.");
  p("       forge test --match-path 'test/fork/*' -vv");
  p();
  p("  3. Broadcast the 15 transactions above:");
  if (keystoreAccount) {
    p(`       forge script script/DeployArk.s.sol --rpc-url $ARC_RPC_URL \\`);
    p(`         --broadcast --account ${keystoreAccount} --sender ${checksum(deployer)}`);
  } else {
    p("       forge script script/DeployArk.s.sol --rpc-url $ARC_RPC_URL \\");
    p("         --broadcast --private-key $ARK_DEPLOYER_KEY");
    p();
    p("     Prefer a keystore. --private-key puts the key in argv where any");
    p("     process listing can read it:");
    p("       cast wallet import arkDeployer --interactive");
    p("       node tools/deploy-ark-token.mjs --account arkDeployer");
  }
  p();
  p("  4. Mint the LP position. THIS IS A SEPARATE TRANSACTION AND IT HAS TO BE.");
  p("     The mint pulls USDC with transferFrom, which consults the blocklist");
  p("     precompile at 0x1800...0001 whose on-chain code is the single byte");
  p("     0xef. revm cannot execute it, so forge script dies in its LOCAL");
  p("     simulation before broadcasting, and --skip-simulation does not help");
  p("     because forge builds its transaction list from that same simulation.");
  p("     Sent straight at the node the precompile is real. The approvals are");
  p("     already in place from step 3.");
  p();
  if (poolPredictable) {
    for (const line of mintCommand(pf.predicted.token, cfg, deployer)) p(line);
  } else {
    p("     The pool address could not be predicted, so read it back after step 3");
    p("     with factory.getPool before building this command.");
  }
  p();
  p("     msg.value MUST be 0. Arc has no wrapped native and SwapRouter02's");
  p("     WETH9() is a 53 byte stub that reverts, so never send value and never");
  p("     call refundETH or unwrapWETH9 even though both are in the bytecode.");
  p();

  p("  STILL NEEDS A HUMAN");
  for (const line of stillNeedsAHuman(cfg)) p(line);
  p();
}

/**
 * The decisions no preflight can make, printed on the clean path and on the
 * blocked one alike.
 *
 * Shared rather than duplicated because a blocked run is exactly when someone
 * is about to change the config and rerun, so this is the list they need most.
 */
function stillNeedsAHuman(cfg) {
  return [
    "  1. Supply, seed size and opening FDV. The defaults above are test values.",
    `     As configured the opening FDV is ${usd6((cfg.totalSupply * cfg.seedUsdc6) / cfg.seedTokens18)}.`,
    "  2. The LP position is minted TO THE DEPLOYER and is not locked. There is",
    "     no locker on this path: ArkFeeLocker exists in src/ but only ArkPortal",
    "     mints into it, and ArkPortal has never been deployed. The README calls a",
    "     token launched by this script a test instrument for exactly this reason.",
    "     Decide deliberately whether The Ark's own token ships with an unlocked LP.",
    "  3. Treasury and creator wallet are the same address unless you set them",
    "     apart. With creatorBps at 10000 the protocol fee and the creator",
    "     proceeds then land in one wallet.",
    "  3a. Decide how to disclose the deployer's permanent tax exemption and its",
    "      permanent portal role. Both are visible on chain to anyone who looks.",
    "  4. Token artwork: use ark-web/public/brand/ark-roundel.png. Nothing on this",
    "     path writes it on chain, so it is a frontend and indexer input.",
    "  5. Verification on Blockscout, and the first swap to confirm the tax",
    "     actually skims, before pointing anyone at the token.",
  ];
}

/**
 * The deferred LP mint, against whichever token address the caller has.
 *
 * Shared between the dry run (which passes the PREDICTED token) and the post
 * send hand-off (which passes the address forge actually deployed). Those are
 * the same address only if the deployer's nonce did not move, which is exactly
 * the assumption that must not be baked in silently.
 */
function mintCommand(token, cfg, deployer) {
  const tokenIsToken0 = BigInt(token) < BigInt(USDC);
  const [t0, t1] = tokenIsToken0 ? [token, USDC] : [USDC, token];
  const [a0, a1] = tokenIsToken0 ? [cfg.seedTokens18, cfg.seedUsdc6] : [cfg.seedUsdc6, cfg.seedTokens18];
  return [
    `     Token ordering: ARK is ${tokenIsToken0 ? "token0" : "token1"}. Read pool.token0() to confirm;`,
    "     0x3600 sits about 21% up the address space, so roughly one token in",
    "     five sorts below it and the pair flips.",
    "",
    "       cast send " + checksum(NPM) + " \\",
    '         "mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256))" \\',
    `         "(${t0},${t1},${FEE_1PCT},${MIN_FULL_TICK},${MAX_FULL_TICK},${a0},${a1},0,0,` +
      `${checksum(deployer)},$(($(date +%s) + 600)))" \\`,
    "         --rpc-url $ARC_RPC_URL --account <your keystore>",
    "",
    "     amount0Min and amount1Min are 0 above because this is the first",
    "     position in a pool nobody else can have traded yet. Do not copy that",
    "     choice to any later mint.",
  ];
}

/**
 * What the three initialize calls will actually receive.
 *
 * The env block above shows what a human chose. This shows what the contracts
 * are handed once DeployArk has substituted addresses into it, and the two are
 * not the same document: the fields below are set by the SCRIPT, do not appear
 * in any env var, and several of them are permanent.
 */
function initializeArgs(cfg, pf, deployer) {
  const a = pf.predicted;
  const taxConfig =
    `TaxConfig(buyTaxBps: ${cfg.buyTaxBps}, sellTaxBps: ${cfg.sellTaxBps}, ` +
    `creatorBps: ${cfg.creatorBps}, burnBps: ${cfg.burnBps}, dividendBps: ${cfg.dividendBps}, ` +
    `creatorWallet: ${checksum(cfg.creatorWallet)}, taxDuration: ${cfg.taxDuration}, ` +
    `minimumShareBalance: ${cfg.minimumShareBalance})`;
  return [
    `  ArkDividendTracker(${checksum(a.tracker)}).initialize(`,
    `      token_               ${checksum(a.token)}`,
    `      taxProcessor_        ${checksum(a.processor)}`,
    `      minimumShareBalance_ ${cfg.minimumShareBalance}`,
    "  )",
    "",
    `  ArkTaxProcessor(${checksum(a.processor)}).initialize(`,
    `      token_               ${checksum(a.token)}`,
    `      dividendTracker_     ${checksum(a.tracker)}`,
    `      treasury_            ${checksum(cfg.treasury)}`,
    `      arkFeeBps_           ${cfg.arkFeeBps} (${bpsPct(cfg.arkFeeBps)})`,
    `      cfg                  ${taxConfig}`,
    "  )",
    "",
    `  ArkTaxToken(${checksum(a.token)}).initialize(InitParams(`,
    `      name                 ${JSON.stringify(cfg.name)}`,
    `      symbol               ${JSON.stringify(cfg.symbol)}`,
    `      totalSupply          ${cfg.totalSupply}  (${tokens18(cfg.totalSupply)} ARK)`,
    `      supplyRecipient      ${checksum(deployer)}  <- the whole supply mints HERE, not to the pool`,
    `      owner                ${checksum(cfg.creatorWallet)}  <- may call reduceTaxes and renounce`,
    `      portal               ${checksum(deployer)}  <- permanent onlyPortal role, and tax exempt`,
    `      taxProcessor         ${checksum(a.processor)}`,
    `      dividendTracker      ${checksum(a.tracker)}`,
    `      extraExempt          [${checksum(deployer)}, ${checksum(NPM)}]`,
    `      config               ${taxConfig}`,
    "  ))",
  ];
}

/** The exact env DeployArk will read. Order matches the script's _readParams. */
function envBlock(cfg) {
  return [
    `ARK_TOKEN_NAME=${JSON.stringify(cfg.name)}`,
    `ARK_TOKEN_SYMBOL=${JSON.stringify(cfg.symbol)}`,
    `ARK_TOTAL_SUPPLY=${cfg.totalSupply}`,
    `ARK_FEE_BPS=${cfg.arkFeeBps}`,
    `ARK_TREASURY=${cfg.treasury}`,
    `ARK_SEED_TOKENS=${cfg.seedTokens18}`,
    `ARK_SEED_USDC=${cfg.seedUsdc6}`,
    "ARK_SKIP_LP_MINT=true",
    `ARK_BUY_TAX_BPS=${cfg.buyTaxBps}`,
    `ARK_SELL_TAX_BPS=${cfg.sellTaxBps}`,
    `ARK_CREATOR_BPS=${cfg.creatorBps}`,
    `ARK_BURN_BPS=${cfg.burnBps}`,
    `ARK_DIVIDEND_BPS=${cfg.dividendBps}`,
    `ARK_CREATOR_WALLET=${cfg.creatorWallet}`,
    `ARK_TAX_DURATION=${cfg.taxDuration}`,
    `ARK_MIN_SHARE=${cfg.minimumShareBalance}`,
  ];
}

// -------------------------------------------------------------------- main --

function usage() {
  console.error(`
usage: node tools/deploy-ark-token.mjs [options]

  --deployer 0x..     the launching address (public, not a key). Also
                      ARK_DEPLOYER_ADDRESS. Required.
  --rpc URL           default ARC_RPC_URL, then a working Arc endpoint
  --creator 0x..      creator wallet, receives all tax. Default: the deployer
  --treasury 0x..     protocol fee destination. Default: the deployer
  --supply N          total supply, 18dp raw
  --seed-tokens N     tokens into the pool, 18dp raw
  --seed-usdc N       USDC into the pool, 6dp raw (100000000 is $100)
  --ark-fee-bps N     protocol cut of the tax stream. Default 100
  --account NAME      a Foundry keystore name, for --send
  --json              machine readable output
  --send              actually broadcast. Requires --account.

Dry run by default. Without --send nothing is broadcast.
`);
}

async function main() {
  const poolPredictable = selfTest();

  const args = process.argv.slice(2);
  // A flag that is present but has no value is an ERROR, never a fallback to the
  // default. `--seed-usdc --json` silently launching at the test seed is the
  // same class of failure the env block exists to prevent, and it would be
  // reintroduced here by the usual `args[i+1] || dflt` shape.
  const flag = (name, dflt = null) => {
    const i = args.indexOf(name);
    if (i < 0) return dflt;
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) {
      console.error(`\n  ${name} was given with no value.\n`);
      process.exit(1);
    }
    return value;
  };
  if (args.includes("--help") || args.includes("-h")) {
    usage();
    process.exit(0);
  }

  const chosen = flag("--rpc", process.env.ARC_RPC_URL || null);
  if (chosen) RPC_CANDIDATES = [chosen, ...RPC_CANDIDATES.filter((u) => u !== chosen)];
  RPC = RPC_CANDIDATES[0];
  const asJson = args.includes("--json");
  const send = args.includes("--send");
  const keystoreAccount = flag("--account", process.env.ETH_KEYSTORE_ACCOUNT || null);

  // --json promises a parseable document. On the send path forge's own output
  // is inherited straight onto this stdout, so the two together produce JSON
  // with a build log stapled through the middle of it, which a caller either
  // fails to parse or, worse, parses partially.
  if (asJson && send) {
    console.error(
      "\n  --json and --send cannot be combined: forge writes to this same stdout,\n" +
        "  so the JSON would not survive. Take the dry run with --json, then send\n" +
        "  on its own.\n"
    );
    process.exit(1);
  }

  const deployer = (flag("--deployer", process.env.ARK_DEPLOYER_ADDRESS) || "").toLowerCase();
  if (!isAddress(deployer)) {
    console.error(
      "\nA deployer ADDRESS is required: --deployer 0x.. or ARK_DEPLOYER_ADDRESS.\n" +
        "This is the public address, never a key. With a keystore:\n" +
        "  cast wallet address --account <name>\n"
    );
    usage();
    process.exit(1);
  }

  const cfg = {
    ...FIXED,
    totalSupply: BigInt(flag("--supply", String(NEEDS_A_HUMAN.totalSupply))),
    seedTokens18: BigInt(flag("--seed-tokens", String(NEEDS_A_HUMAN.seedTokens18))),
    seedUsdc6: BigInt(flag("--seed-usdc", String(NEEDS_A_HUMAN.seedUsdc6))),
    arkFeeBps: Number(flag("--ark-fee-bps", String(NEEDS_A_HUMAN.arkFeeBps))),
    creatorWallet: (flag("--creator", deployer) || deployer).toLowerCase(),
    treasury: (flag("--treasury", deployer) || deployer).toLowerCase(),
  };

  // Config first, and without touching the network. A broken allocation is
  // knowable offline and there is no reason to spend a round trip to learn it.
  const broken = validateConfig(cfg);
  if (broken.length) {
    console.error("\n  CONFIG REJECTED. The contracts would revert on each of these:\n");
    for (const rule of broken) console.error(`    - ${rule}`);
    console.error("");
    process.exit(1);
  }

  const pf = await preflight(cfg, deployer, poolPredictable);

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          dryRun: !send,
          chainId: pf.chainId,
          rpcUsed: Object.fromEntries(RPC_USED), // endpoint -> requests it served
          deployer: checksum(deployer),
          config: {
            ...cfg,
            totalSupply: cfg.totalSupply.toString(),
            seedTokens18: cfg.seedTokens18.toString(),
            seedUsdc6: cfg.seedUsdc6.toString(),
            minimumShareBalance: cfg.minimumShareBalance.toString(),
          },
          env: envBlock(cfg),
          nonce: pf.nonce,
          pendingNonce: pf.pendingNonce ?? null,
          predicted: Object.fromEntries(
            Object.entries(pf.predicted ?? {}).map(([k, v]) => [k, checksum(v)])
          ),
          pool: pf.pool ? checksum(pf.pool) : null,
          poolAlreadyExists: pf.poolExisting ? checksum(pf.poolExisting) : null,
          balanceNative18: pf.native18?.toString() ?? null,
          balanceUsdc6: pf.usdc6?.toString() ?? null,
          blacklisted: pf.blacklisted,
          gasPriceWei: pf.gasPrice?.toString() ?? null,
          measuredGasTotal: MEASURED_GAS.reduce((s, [, g]) => s + g, 0),
          warnings: pf.warnings,
          fatal: pf.fatal,
        },
        null,
        2
      )
    );
  } else {
    if (pf.fatal.length) {
      console.error("\n  PREFLIGHT FAILED\n");
      for (const f of pf.fatal) console.error(`    - ${f}`);
      console.error("");
    }
    if (pf.chainId === ARC_CHAIN_ID && !pf.fatal.some((f) => f.startsWith("wrong chain"))) {
      main_report(cfg, deployer, pf, poolPredictable && pf.pool !== null, keystoreAccount);
    }
    if (pf.warnings.length) {
      console.log("  WARNINGS");
      for (const w of pf.warnings) console.log(`    - ${w}`);
      console.log("");
    }
    // Repeated, on stdout, as the LAST thing printed. The first copy goes to
    // stderr before a report that can run past two hundred lines, and on a
    // combined terminal that is a copy nobody reads.
    if (pf.fatal.length) {
      console.log("  PREFLIGHT FAILED. NOTHING ABOVE IS SAFE TO RUN.");
      for (const f of pf.fatal) console.log(`    - ${f}`);
      console.log("");
    }
  }

  if (pf.fatal.length) process.exit(1);

  if (!send) {
    if (!asJson) {
      console.log("  DRY RUN. Nothing was broadcast. Add --send with --account to launch.");
      console.log("");
    }
    return;
  }

  // --- send ---
  //
  // Only the keystore path is spawnable. ETH_KEYSTORE_ACCOUNT carries a keystore
  // NAME, which is safe in an environment; --private-key would put the key in
  // argv, so this tool refuses to build that command and prints it instead with
  // the shell variable left for the operator's own shell to expand. The value of
  // ARK_DEPLOYER_KEY is never read by this process at any point.
  if (!keystoreAccount) {
    console.error(
      "\n  --send requires --account <keystore name>.\n\n" +
        "  A raw key would have to go in argv, where a process listing can read it.\n" +
        "  Import once, then rerun:\n" +
        "    cast wallet import arkDeployer --interactive\n" +
        "    node tools/deploy-ark-token.mjs --deployer <addr> --account arkDeployer --send\n\n" +
        (process.env.ARK_DEPLOYER_KEY !== undefined
          ? "  ARK_DEPLOYER_KEY is set in this environment. Its value has not been read.\n" +
            "  Run step 3 from the report yourself if you want to use it.\n"
          : "")
    );
    process.exit(1);
  }

  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  // forge takes one URL, so hand it the endpoint that served the MOST of this
  // preflight. Not the first one to answer: on a run that failed over, the
  // first to answer is the one that then stopped answering, and it would still
  // be first in insertion order.
  const forgeRpc =
    [...RPC_USED.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? RPC_CANDIDATES[0];
  const env = { ...process.env, ETH_KEYSTORE_ACCOUNT: keystoreAccount, ARC_RPC_URL: forgeRpc };
  // The child is spawned with --account, so it has no use for a raw key. A
  // child inherits the parent environment by default, so this is a deletion
  // rather than a refusal to pass something: narrow the blast radius of the one
  // variable in this environment that must not travel further than it has to.
  delete env.ARK_DEPLOYER_KEY;
  for (const line of envBlock(cfg)) {
    const eq = line.indexOf("=");
    let value = line.slice(eq + 1);
    // envBlock quotes strings for shell copy paste; spawn wants them raw.
    if (value.startsWith('"')) value = JSON.parse(value);
    env[line.slice(0, eq)] = value;
  }

  // The keystore, not --deployer, decides who actually signs. If they differ,
  // the launch still succeeds and every address in the report above is wrong,
  // which is the worst combination available: no error, and a mint command
  // pointing at a token that was never deployed. This tool cannot resolve the
  // keystore itself without triggering a second password prompt, so it says so.
  console.log(`\n  CHECK BEFORE YOU CONFIRM: the keystore "${keystoreAccount}" must resolve to`);
  console.log(`  ${checksum(deployer)}, the address every prediction above was`);
  console.log("  computed from. Verify with:");
  console.log(`    cast wallet address --account ${keystoreAccount}`);
  console.log("\n  BROADCASTING. This spends real money and mints a permanent token.\n");
  const r = spawnSync(
    "forge",
    [
      "script",
      "script/DeployArk.s.sol",
      "--rpc-url",
      forgeRpc,
      "--broadcast",
      "--account",
      keystoreAccount,
      "--sender",
      deployer,
    ],
    // fileURLToPath, not URL.pathname: on Windows the latter yields "/C:/..."
    // and percent-encodes any space in the path.
    { cwd: fileURLToPath(new URL("..", import.meta.url)), env, stdio: "inherit" }
  );
  if (r.status !== 0) process.exit(r.status ?? 1);

  // Read the address forge actually deployed rather than recomputing it.
  //
  // Re-running the dry run here would be wrong and quietly so: the launch just
  // consumed six nonces, so a fresh prediction describes the NEXT launch, not
  // this one. Someone pasting that mint would send it against an address with
  // no code. The broadcast file is the record of what happened, so read it.
  //
  // transactions[3] is the token clone. That index is DeployArk's own ordering
  // (three implementations, then three clones, token first) and is asserted
  // below rather than assumed, because a reordered script would silently move
  // it and the failure would be a mint against the processor.
  console.log("\n  The forge run is done. THE LP MINT IS STILL OUTSTANDING.\n");
  try {
    const { readFileSync } = await import("node:fs");
    const path = fileURLToPath(new URL("../broadcast/DeployArk.s.sol/5042/run-latest.json", import.meta.url));
    const record = JSON.parse(readFileSync(path, "utf8"));

    // Who actually signed. The keystore decides that, not --deployer, and the
    // check above it could only ask the operator to look. Here it is knowable:
    // every broadcast entry carries `transaction.from`. If it is not the
    // address every prediction was computed from, the report described a launch
    // that did not happen, and the mint below would name the wrong recipient,
    // which is a position minted to a wallet that is not the one holding the
    // supply.
    const signer = (record.transactions?.[0]?.transaction?.from ?? "").toLowerCase();
    if (signer !== deployer) {
      throw new Error(
        `the broadcast was signed by ${signer || "an address this record does not name"}, not the ` +
          `--deployer ${checksum(deployer)}. Build the mint against the signer, not against anything ` +
          "printed above."
      );
    }

    const clone = record.transactions[3];
    const initToken = record.transactions.find((t) => (t.function ?? "").startsWith("initialize((string"));
    const token = clone?.contractAddress;
    if (!token || !initToken || initToken.contractAddress?.toLowerCase() !== token.toLowerCase()) {
      throw new Error("transactions[3] is not the address that received the token initialize");
    }
    console.log(`  Deployed ARK token: ${checksum(token)}`);
    console.log("  Mint the position with:\n");
    for (const line of mintCommand(token.toLowerCase(), cfg, deployer)) console.log(line);
    console.log("");
  } catch (e) {
    console.log(`  Could not read the deployed token address back: ${e.message}`);
    console.log("  Take it from forge's output above, or from");
    console.log("  broadcast/DeployArk.s.sol/5042/run-latest.json (the CREATE that");
    console.log("  received initialize((string,...)) ), then build command 4 against it.");
    console.log("  Do NOT re-run the dry run for this: the nonce has moved, so it would");
    console.log("  print addresses for a launch that has not happened.\n");
  }
}

main().catch((e) => {
  console.error("\n" + String(e.message ?? e));
  process.exit(1);
});
