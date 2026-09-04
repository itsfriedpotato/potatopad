#!/usr/bin/env node
/**
 * The Ark keeper. The layer that cranks.
 *
 *   node tools/sweep.mjs                                 reads tools/watch.config.json
 *   node tools/sweep.mjs --token 0x.. [--locker 0x..] [--json]
 *   node tools/sweep.mjs --loop --interval 300
 *   node tools/sweep.mjs --send --account arkKeeper      <- the only form that transacts
 *
 * WHY THIS EXISTS
 *
 * Every economic step in this protocol is a permissionless crank, and nothing in
 * the repo calls any of them (AUDIT-MAINNET.md finding 4). `swapBack()` converts
 * accrued tax to quote, `dispatch()` moves the four buckets, `collect()` harvests
 * LP fees, `distributeDividend()` pays holders. Until something calls them, tax
 * accrues as tokens inside the token contract, fees accrue inside the LP
 * position, and holders are credited nothing. Nothing is lost - it is all
 * recoverable the moment someone cranks - but the token behaves like a plain
 * token with an invisible sink, which is precisely the failure already on record
 * for the poor-mode keeper elsewhere in this monorepo.
 *
 * `tools/watch.mjs` notices that state and alerts. This one decides what to do
 * about it. The split is deliberate: the watcher must never transact, and this
 * must never be the thing you page on.
 *
 * THE ECONOMICS ARE THE POINT, NOT THE MECHANICS
 *
 * Only ONE of the four cranks pays its caller:
 *
 *   swapBack()            0.5% of proceeds, paid to msg.sender out of the swap
 *   dispatch()            nothing
 *   collect()             nothing
 *   distributeDividend()  nothing
 *
 * The swap-back trigger is $10 of accumulated tax, so the bounty at the trigger
 * is about five cents. Gas on Arc is paid in USDC, so five cents is a hard
 * number of gas units, and this tool prints it: at the live gas price it says
 * how much gas the bounty buys, so you can see whether a third party would
 * bother. If nobody would, the swap-back is ours to fund too.
 *
 * The other three are ours to fund unconditionally. That makes "is this call
 * worth making right now" a real question with a real answer, and every line of
 * output below carries it. A keeper that quietly loses money on every tick is
 * worse than no keeper, because it looks like it is working.
 *
 * DO NOT BLIND-CALL
 *
 * `dispatch()` is a no-op on empty buckets on the current source and REVERTS
 * (`NothingToDispatch`) on the build actually deployed to Arc today. `swapBack()`
 * reverts below its threshold. A loop that calls everything every tick therefore
 * either burns gas achieving nothing or fills the transaction history with
 * failures, and a failed transaction still costs its gas. So every call here is
 * simulated with `eth_call` against live state first, and the decision plus its
 * reasoning is printed whether the answer is yes or no.
 *
 * "NOT WORTH DOING YET" IS NOT "BROKEN"
 *
 * From outside, a pot under its trigger and a genuinely stuck pot look
 * identical: `swapBack()` reverts either way. AUDIT finding 5 documents three
 * different reverts near the curve floor and only one of them is a fault:
 *
 *   BelowSwapBackThreshold  the pot is worth under $10. Normal. Wait.
 *   NothingToSwapBack       pot empty (normal) OR in-range liquidity is zero
 *                           (finding 5 - the sized overload cannot rescue it
 *                           either, because the cap is zero for every size).
 *   SlippageFloorBreached   the cap-sized slice crosses the range boundary and
 *                           partial-fills. The no-arg form will fail here
 *                           forever; a smaller slice clears it, and this tool
 *                           goes and finds one.
 *
 * Only the second-with-zero-liquidity deserves a page. The output separates
 * them, and where it cannot tell, it says so rather than picking.
 *
 * ARC SPECIFICS THAT SHAPE THIS FILE
 *
 *   - The gas token IS USDC. Native 18dp and the 0x3600 ERC-20 view (6dp) are
 *     one balance, exactly 1e12 apart. So a gas estimate is denominated in the
 *     same asset as the bounty, and profit is a subtraction rather than a price
 *     assumption. Every money figure below is native 18dp internally.
 *   - `forge script` and anvil cannot simulate any of this: Arc's USDC mutating
 *     paths are node precompiles at 0x1800..0000-0005 whose on-chain code is a
 *     single 0xef byte, and revm cannot execute them. `eth_call` against the
 *     node CAN, because the node runs its own precompiles. Checked directly
 *     rather than assumed: an `eth_call` of `0x3600.transfer(0xdead, 1e6)` from
 *     a funded address returns true and `eth_estimateGas` prices it at 49,121,
 *     against 0x1800..0002 whose entire code is `0xef`. That is the whole
 *     reason this tool simulates over JSON-RPC instead of on a fork, and it is
 *     also why every gas figure below is a real node estimate rather than a
 *     constant somebody once measured.
 *   - `eth_getLogs` is capped at 10,000 blocks, so the holder scan is paged.
 *   - An endpoint can answer with an HTML error page, or a rate-limit message in
 *     a language you do not read. A body starting with "<" is a failure, and no
 *     error TEXT is ever matched to decide anything - only JSON-RPC error codes.
 *
 * SAFETY
 *
 * Dry run by default: one pass, print, exit, having sent nothing. `--send` is
 * the only path that transacts and it additionally needs a key source. Signing
 * is delegated to `cast`, as everywhere else in this repo. A private key is read
 * from an env var by name, passed to cast as its own argv entry, and never
 * printed, logged or written to the state file.
 *
 * No dependencies. Plain node ESM.
 */

import fs from "node:fs";
import {spawnSync} from "node:child_process";

// --------------------------------------------------------------- constants --

const CHAIN_ID = 5042;
const ZERO = "0x0000000000000000000000000000000000000000";
const USDC_SCALE = 1_000_000_000_000n; // native 18dp <-> the 6dp ERC-20 view
const Q96 = 2n ** 96n;
const MAX_LOG_SPAN = 10_000n; // Arc's hard eth_getLogs cap.

/** Straight from src/types/ArkTypes.sol. Named here so a reader can check them
 *  against the contract without opening it, NOT re-derived from anything. */
const SWAPBACK_BOUNTY_BPS = 50n; //  0.5% of proceeds, to msg.sender
const MIN_SWAPBACK_VALUE_USDC6 = 10_000_000n; // $10 trigger
const MAX_PRICE_IMPACT_BPS = 500n; // 5%, the swap-back slice cap
const BPS = 10_000n;
const DEFAULT_MAX_BATCH = 200n; // tracker MAX_BATCH, read on chain when exposed

/** Public endpoints, tried in order after $ARC_RPC_URL and --rpc.
 *  Both have been observed rate-limiting; neither is reliably the better one,
 *  so the list is a fallback chain rather than a preference. */
const FALLBACK_RPCS = ["https://arc-mainnet-rpc.baracat.meme", "https://rpc.arc-scan.org"];

/** Who the simulation pretends to be when no --from is given.
 *  It matters for exactly one thing: `swapBack` pays its bounty with
 *  `msg.sender.call{value:}`, and a caller that cannot receive native forfeits
 *  the bounty rather than reverting. A plain unused EOA models the normal case. */
const SIM_FROM = "0x1111111111111111111111111111111111111111";

// -------------------------------------------------------------- keccak-256 --

/**
 * Keccak-256, so every selector in this file is derived from its signature
 * string instead of pasted as a hash.
 *
 * watch.mjs makes the same choice and states the reason: a watcher that
 * silently stops matching is worse than no watcher. The same is true here and
 * worse, because this one can spend money on a call it mis-identified. watch.mjs
 * gets its hashes from the node's `web3_sha3`; that is ~40 round trips per run
 * here, against endpoints that rate-limit, so it is done locally.
 *
 * BigInt lanes rather than the usual 32-bit-pair trick: it is several times
 * slower and perhaps forty times easier to read and to check. This hashes about
 * forty short strings at startup, once.
 *
 * `selfTest` runs before anything else and refuses the whole run on a mismatch.
 * An unverified hash function silently producing wrong selectors would make
 * every capability verdict in this tool a lie.
 */
const MASK64 = (1n << 64n) - 1n;
const rotl64 = (x, n) => ((x << n) | (x >> (64n - n))) & MASK64;

const KECCAK_RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
// r[x][y], the standard rho offsets.
const KECCAK_ROT = [
  [0n, 36n, 3n, 41n, 18n],
  [1n, 44n, 10n, 45n, 2n],
  [62n, 6n, 43n, 15n, 61n],
  [28n, 55n, 25n, 21n, 56n],
  [27n, 20n, 39n, 8n, 14n],
];

function keccakF(a) {
  for (let round = 0; round < 24; round++) {
    const c = new Array(5);
    for (let x = 0; x < 5; x++) c[x] = a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20];
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5] ^ rotl64(c[(x + 1) % 5], 1n);
      for (let y = 0; y < 5; y++) a[x + 5 * y] ^= d;
    }
    const b = new Array(25).fill(0n);
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl64(a[x + 5 * y], KECCAK_ROT[x][y]);
      }
    }
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        a[x + 5 * y] = b[x + 5 * y] ^ (~b[((x + 1) % 5) + 5 * y] & b[((x + 2) % 5) + 5 * y] & MASK64);
      }
    }
    a[0] ^= KECCAK_RC[round];
  }
  return a;
}

/** @param {Buffer} msg @returns {string} 0x-prefixed 32-byte digest */
function keccak256(msg) {
  const RATE = 136; // 1088 bits, the keccak-256 rate
  const padLen = RATE - (msg.length % RATE);
  const buf = Buffer.concat([msg, Buffer.alloc(padLen)]);
  buf[msg.length] |= 0x01; // keccak padding, NOT sha3's 0x06
  buf[buf.length - 1] |= 0x80;

  const a = new Array(25).fill(0n);
  for (let off = 0; off < buf.length; off += RATE) {
    for (let i = 0; i < RATE / 8; i++) {
      a[i] ^= buf.readBigUInt64LE(off + i * 8);
    }
    keccakF(a);
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) out.writeBigUInt64LE(a[i], i * 8);
  return "0x" + out.toString("hex");
}

const sig4 = (signature) => keccak256(Buffer.from(signature, "utf8")).slice(0, 10);
const topic0 = (signature) => keccak256(Buffer.from(signature, "utf8"));

function keccakSelfTest() {
  const empty = keccak256(Buffer.alloc(0));
  const known = "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470";
  if (empty !== known) throw new Error(`keccak256 self-test failed (${empty}); refusing to run`);
  // A second vector that exercises the padding across a lane boundary.
  if (sig4("transfer(address,uint256)") !== "0xa9059cbb") {
    throw new Error("keccak256 self-test failed on transfer(address,uint256); refusing to run");
  }
}

// ------------------------------------------------------------------- names --

/** Every signature this tool sends or decodes, in one place. */
const FN = {
  // token
  totalSupply: "totalSupply()",
  balanceOf: "balanceOf(address)",
  decimals: "decimals()",
  symbol: "symbol()",
  swapBackThreshold: "swapBackThreshold()",
  minSwapBackTokens: "minSwapBackTokens()",
  mainPool: "mainPool()",
  tokenIsToken0: "tokenIsToken0()",
  taxProcessor: "taxProcessor()",
  dividendTracker: "dividendTracker()",
  swapBack: "swapBack()",
  swapBackSized: "swapBack(uint256,uint256)",
  // The SAME crank under its old name. This file previously reported the three
  // live Arc launches as having no swap-back entry point at all, and its own
  // note said not to conclude the tax was stranded without checking whether an
  // older build named it something else. It did: the deployed implementation
  // (0x1f80bf77..., 10,907 bytes) carries liquidate() at 0x28a07025 and
  // liquidate(uint256) at 0x415f1240, while symbol() greps PRESENT in the same
  // pass, which is what proves the scan itself works. The rename to swapBack
  // landed after those launches.
  //
  // Kept as a legacy alias rather than a rename, because a keeper has to drive
  // what is DEPLOYED, not what is in src/.
  liquidateLegacy: "liquidate()",
  liquidateLegacySized: "liquidate(uint256)",
  // processor
  buckets: "buckets()",
  dispatch: "dispatch()",
  executeBurn: "executeBurn(uint256,uint256)",
  untrackedNative18: "untrackedNative18()",
  // tracker
  distributeDividend: "distributeDividend(address[])",
  withdrawableDividendOf: "withdrawableDividendOf(address)",
  totalDeposited: "totalDepositedNative18()",
  totalPaid: "totalPaidNative18()",
  heldNative18: "heldNative18()",
  unfundedNative18: "unfundedNative18()",
  maxBatch: "MAX_BATCH()",
  // locker
  collect: "collect()",
  quoteIsToken0: "quoteIsToken0()",
  // pool
  slot0: "slot0()",
  liquidity: "liquidity()",
};
const SEL = Object.fromEntries(Object.entries(FN).map(([k, s]) => [k, sig4(s)]));

/**
 * Custom errors, by selector, with the verdict each one implies.
 *
 * `fault: true` means the call is failing for a reason a human should look at.
 * `fault: false` means the protocol is behaving exactly as designed and the only
 * correct action is to wait. Getting that column wrong is how a keeper either
 * pages at 3am over a $9 pot or stays quiet through a real deadlock.
 */
const ERRORS = {};
for (const [sig, meaning] of Object.entries({
  "BelowSwapBackThreshold()": {fault: false, say: "pot is under the $10 trigger"},
  "NothingToSwapBack()": {fault: null, say: "nothing to sell, or nothing to sell INTO"},
  "SlippageFloorBreached()": {fault: null, say: "the cap-sized slice did not clear the 85% floor"},
  "PoolNotSet()": {fault: false, say: "not graduated yet"},
  "NothingToDispatch()": {fault: false, say: "buckets empty (this build reverts where current source no-ops)"},
  "NothingToBurn()": {fault: false, say: "burn bucket empty"},
  "BurnAmountTooSmall()": {fault: false, say: "burn bucket is below one representable USDC unit"},
  "PoolTooThinToBurn()": {fault: true, say: "pool has no in-range liquidity to buy into"},
  "NotImplemented()": {fault: false, say: "pre-graduation buyback, not wired"},
  "OnlySelf()": {fault: true, say: "called a self-only entry point directly"},
  "BatchTooLarge()": {fault: true, say: "batch over MAX_BATCH - this tool built it wrong"},
  "PositionNotBound()": {fault: true, say: "locker holds no LP position"},
  "NothingToClaim()": {fault: false, say: "nothing owed"},
  "PayoutFailed()": {fault: true, say: "a native send failed"},
  "ZeroAddress()": {fault: true, say: "zero address argument"},
  "OnlyToken()": {fault: true, say: "caller is not the token"},
  "OnlyOwner()": {fault: true, say: "caller is not the owner"},
  "ReentrancyGuardReentrantCall()": {fault: true, say: "reentrancy guard tripped"},
})) {
  ERRORS[sig4(sig)] = {sig, ...meaning};
}
const SEL_ERROR_STRING = sig4("Error(string)");
const SEL_PANIC = sig4("Panic(uint256)");

const TRANSFER_TOPIC = topic0("Transfer(address,address,uint256)");
const PARTS_DEPLOYED_TOPIC = topic0("PartsDeployed(address,address,address,address)");
/// Portal views used by discoverViaPortal. sig4 already exists above and is the
/// one implementation of a selector in this file; do not add a second.
const SEL_TOKEN_COUNT = sig4("tokenCount()");
const SEL_ALL_TOKENS = sig4("allTokens(uint256)");
const SEL_LAUNCHES = sig4("launches(address)");
const SEL_BOND = sig4("bond(address)");
const SEL_BONDABLE = sig4("bondable(address)");

// --------------------------------------------------------------------- rpc --

let RPCS = [];
let rpcIdx = 0;
let rpcId = 0;
let rpcCalls = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A JSON-RPC execution error: the node ran the call and the EVM reverted.
 *  Distinct from a transport failure, which is retried; this never is. */
class EvmRevert extends Error {
  constructor(data, message) {
    super(message || "execution reverted");
    this.data = typeof data === "string" && data.startsWith("0x") ? data : null;
  }
}

/**
 * One JSON-RPC call, with backoff and endpoint rotation.
 *
 * Two failure classes, and conflating them is the bug this shape exists to
 * avoid. A REVERT is an answer - the node executed and the EVM said no - and
 * retrying it just asks the same question again. A TRANSPORT failure is not an
 * answer at all, and treating it as one would let a rate-limited endpoint be
 * reported as "this crank is broken".
 *
 * They are told apart by the JSON-RPC error CODE (3 is the execution error) and
 * never by the message text. One endpoint here returns its rate-limit notice in
 * Vietnamese; another returns an HTML page. Neither is parseable and neither
 * should have to be.
 */
/** Quota or capacity, as opposed to a revert or a malformed request. */
const isBudgetError = (m) =>
  /quota|out of capacity|exceeded|rate limit|too many|capacity|not serve/i.test(String(m ?? ""));

/**
 * `eth_call` re-asked as `trace_call`, for a provider that meters the two apart.
 *
 * Measured on Arc 2026-09-02: every endpoint refused `eth_call` at once while
 * `trace_call` on the same Infura endpoint answered fine. Every read in this
 * keeper is an `eth_call`, so without this the whole tool reports "RPC FAILURE"
 * and cranks nothing - which is indistinguishable, from the outside, from a
 * chain where there is nothing to crank.
 *
 * REVERTS ARE PRESERVED as EvmRevert, because a revert is the interesting answer
 * here: `tryCall` is built around reading it, and `verdictForRevert` decides
 * whether the protocol is healthy from exactly that.
 */
async function traceCallShim(url, params) {
  const res = await fetch(url, {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: ++rpcId,
      method: "trace_call",
      params: [params[0], ["trace"], params[1] ?? "latest"],
    }),
  });
  const text = await res.text();
  if (text.trim().startsWith("<")) throw new Error(`${url} returned HTML, not JSON-RPC`);
  const body = JSON.parse(text);
  if (body.error) throw new Error(`trace_call: ${body.error.message}`);
  const r = body.result ?? {};
  const traceError = r.trace?.[0]?.error ?? r.error ?? null;
  // trace_call reports the revert but not its return data, and describeRevert
  // needs that data to name a custom error. Pass what there is: the output is
  // the revert payload on a reverted call.
  if (traceError) throw new EvmRevert(r.output ?? "0x", String(traceError));
  return r.output ?? "0x";
}

async function rpc(method, params, attempt = 0) {
  const url = RPCS[rpcIdx % RPCS.length];
  try {
    rpcCalls++;
    const res = await fetch(url, {
      method: "POST",
      headers: {"content-type": "application/json"},
      body: JSON.stringify({jsonrpc: "2.0", id: ++rpcId, method, params}),
    });
    const text = await res.text();
    // An HTML body is an error page, never data. Parsing it would throw
    // somewhere less obvious and be reported as a chain fact.
    if (text.trim().startsWith("<")) throw new Error(`${url} returned HTML, not JSON-RPC`);
    const body = JSON.parse(text);
    if (body.error) {
      if (body.error.code === 3) throw new EvmRevert(body.error.data, body.error.message);
      // A spent eth_call budget does not mean the node cannot execute the call,
      // only that it will not do it under that name.
      if (method === "eth_call" && isBudgetError(body.error.message)) {
        return await traceCallShim(url, params);
      }
      throw new Error(`${method}: ${body.error.message}`);
    }
    return body.result;
  } catch (e) {
    if (e instanceof EvmRevert) throw e;
    if (attempt >= 5) throw new Error(`${method} failed after 6 attempts: ${e.message}`);
    // Rotate endpoints as well as backing off: the usual cause is one endpoint
    // shedding load, and the other one is usually fine.
    rpcIdx++;
    await sleep(300 * 2 ** attempt); // 0.3s, 0.6, 1.2, 2.4, 4.8
    return rpc(method, params, attempt + 1);
  }
}

const hexq = (n) => "0x" + n.toString(16);

/**
 * An endpoint, safe to print.
 *
 * A keyed RPC carries its credential in the PATH - Infura is
 * `https://host/v3/<key>` - and this banner is the first line of every pass, so
 * printing the raw URL writes that key into the log of whatever is running the
 * keeper. On Railway that is a retained, shareable log. The container entrypoint
 * was already careful to print host-only; this line was not, which is exactly
 * how a redaction that exists in one place fails.
 *
 * Host and scheme only. That is enough to tell endpoints apart, which is the
 * whole job of the banner.
 */
function safeUrl(u) {
  try {
    const {protocol, host} = new URL(u);
    return `${protocol}//${host}`;
  } catch {
    return "(unparseable endpoint)";
  }
}

/** A read that must succeed. Throws on revert. */
const call = (to, data, from) => rpc("eth_call", [from ? {to, data, from} : {to, data}, "latest"]);

/**
 * A read that is allowed to fail, returning the failure instead of throwing.
 * Every crank simulation goes through this: a revert is the interesting answer.
 */
async function tryCall(to, data, from) {
  try {
    return {ok: true, ret: await call(to, data, from)};
  } catch (e) {
    if (e instanceof EvmRevert) return {ok: false, data: e.data, revert: true};
    throw e; // transport - not this contract's fault, must not be reported as one
  }
}

async function tryEstimateGas(to, data, from) {
  try {
    return {ok: true, gas: BigInt(await rpc("eth_estimateGas", [{to, data, from}]))};
  } catch (e) {
    if (e instanceof EvmRevert) return {ok: false, data: e.data, revert: true};
    throw e;
  }
}

// ------------------------------------------------------------ abi coder ----

const word = (hexStr, i) => BigInt("0x" + hexStr.slice(2).slice(i * 64, (i + 1) * 64));
const addrWord = (hexStr, i) => "0x" + hexStr.slice(2).slice(i * 64, (i + 1) * 64).slice(24);
const encAddr = (a) => a.slice(2).toLowerCase().padStart(64, "0");
const encUint = (v) => v.toString(16).padStart(64, "0");

/** address[] as a single dynamic argument. */
function encAddrArray(list) {
  return encUint(32n) + encUint(BigInt(list.length)) + list.map(encAddr).join("");
}

function decodeString(ret) {
  try {
    const b = Buffer.from(ret.slice(2), "hex");
    const off = Number(word(ret, 0));
    const len = Number(BigInt("0x" + b.subarray(off, off + 32).toString("hex")));
    return b.subarray(off + 32, off + 32 + len).toString("utf8");
  } catch {
    return "";
  }
}

/** Human-readable revert. Unknown selectors are printed raw rather than guessed. */
function describeRevert(data) {
  if (!data || data === "0x") return {label: "revert (no data)", fault: null, empty: true};
  const sel = data.slice(0, 10);
  if (ERRORS[sel]) {
    const e = ERRORS[sel];
    // `sig` is what callers switch on and `label` is what gets printed. They
    // are the same string today; keeping both means a nicer label later cannot
    // silently break the routing.
    return {sig: e.sig, label: e.sig, fault: e.fault, say: e.say};
  }
  if (sel === SEL_ERROR_STRING) return {label: `Error("${decodeString("0x" + data.slice(10))}")`, fault: true};
  if (sel === SEL_PANIC) return {label: `Panic(0x${word("0x" + data.slice(10), 0).toString(16)})`, fault: true};
  return {label: `unknown error ${sel}`, fault: null, unknown: true};
}

/**
 * A decoded revert, turned into a verdict.
 *
 * The one rule worth stating: four bytes this tool cannot NAME are
 * "unexplained", never "broken". BLOCKED is printed under the heading "a call
 * that should work and does not", and an unrecognised selector does not support
 * that claim - it could be a legacy build's error, or a dependency's. UNKNOWN's
 * heading is "an unexplained result", which is exactly what it is. Named errors
 * keep whatever the ERRORS table says about them, which is the column that
 * decides whether anyone gets paged.
 */
function verdictForRevert(r) {
  if (r.unknown) return {verdict: "UNKNOWN", fault: "unknown"};
  return r.fault === false ? {verdict: "SKIP", fault: null} : {verdict: "BLOCKED", fault: "protocol"};
}

// ----------------------------------------------------------------- money ----

function fmtUsd(native18, dp = 4) {
  const neg = native18 < 0n;
  const v = neg ? -native18 : native18;
  // Below a tenth of a cent the fixed-point form reads "$0.0000" for everything
  // from a real dust bucket to literal zero, and those are different decisions.
  if (v !== 0n && v < 10n ** 14n) return (neg ? "-$" : "$") + Number(v) / 1e18;
  const unit = 10n ** 18n;
  const whole = v / unit;
  const frac = ((v % unit) * 10n ** BigInt(dp)) / unit;
  return (neg ? "-$" : "$") + whole.toLocaleString("en-US") + "." + frac.toString().padStart(dp, "0");
}

function fmtTokens(raw, decimals) {
  const d = 10n ** BigInt(decimals);
  return (raw / d).toLocaleString("en-US");
}

const fmtGas = (g) => g.toLocaleString("en-US");

// ------------------------------------------------------------- pool math ----

/**
 * The three pieces of {ArkTaxToken} arithmetic this tool has to reproduce to
 * explain a decision, mirrored exactly.
 *
 * They are only ever used for REPORTING - "the pot is worth $3.20 of the $10
 * trigger". Every actual go/no-go comes from simulating the real call, so a
 * drift between these and the contract shows up as a mismatch in the output and
 * never as a wrong action. That is on purpose: the contract is the authority,
 * this is the explanation.
 */
const mulDiv = (a, b, d) => (a * b) / d;

/** {ArkTaxToken-_spotQuoteUsdc6}: zero-impact value of `amountTokens` in quote. */
function spotQuoteUsdc6(amountTokens, sqrtPriceX96, tokenIs0) {
  if (sqrtPriceX96 === 0n) return 0n;
  return tokenIs0
    ? mulDiv(mulDiv(amountTokens, sqrtPriceX96, Q96), sqrtPriceX96, Q96)
    : mulDiv(mulDiv(amountTokens, Q96, sqrtPriceX96), Q96, sqrtPriceX96);
}

/** {ArkTaxToken-_thresholdTokens}, without the `minSwapBackTokens` floor, which
 *  is read separately because it is storage and this is pure. */
function thresholdTokens(sqrtPriceX96, tokenIs0) {
  if (sqrtPriceX96 === 0n) return null;
  const v = MIN_SWAPBACK_VALUE_USDC6;
  return tokenIs0
    ? mulDiv(mulDiv(v, Q96, sqrtPriceX96), Q96, sqrtPriceX96)
    : mulDiv(mulDiv(v, sqrtPriceX96, Q96), sqrtPriceX96, Q96);
}

/** {ArkTaxToken-_safeSellCap}: the largest slice inside the 5% impact budget. */
function safeSellCap(sqrtPriceX96, poolLiquidity, tokenIs0) {
  if (poolLiquidity === 0n || sqrtPriceX96 === 0n) return 0n;
  const budget = (poolLiquidity * MAX_PRICE_IMPACT_BPS) / BPS;
  return tokenIs0 ? mulDiv(budget, Q96, sqrtPriceX96) : mulDiv(budget, sqrtPriceX96, Q96);
}

// ------------------------------------------------------ capability probe ----

/**
 * Does this deployed contract actually HAVE this entry point?
 *
 * This is not a nicety. The three Ark launches live on Arc today run an
 * implementation that predates the current `src/`: its token exposes
 * `accumulatedTax()`, `graduated()` and `config()` but no `swapBack` of any
 * arity, and its processor reverts `NothingToDispatch()` where current source
 * returns quietly. A keeper that could not tell "this function does not exist"
 * from "this call failed" would report a missing entry point as a protocol
 * fault, page someone, and be wrong.
 *
 * Two independent signals, because neither alone is sound:
 *
 *   1. BYTECODE. Solidity emits every external selector as a PUSH4 in its
 *      dispatcher, so scanning the runtime code for the 4-byte immediate finds
 *      it. EIP-1167 clones - which is what the Portal deploys - hold 45 bytes
 *      and no dispatcher, so the implementation is resolved first.
 *      False POSITIVES are possible (any 4 bytes of code or data can look like a
 *      PUSH4 immediate); false negatives essentially are not, which is the
 *      direction that matters. The one real blind spot is a selector whose
 *      leading byte is zero, which solc pushes with a shorter opcode; none of
 *      the selectors here are, and `assertScannableSelectors` checks that.
 *   2. THE CALL ITSELF. A dispatcher that falls through reverts with ZERO bytes
 *      of return data. Every failure this codebase raises deliberately is a
 *      custom error, which is four bytes. So empty-data corroborates absence.
 *
 * When the two agree, the verdict is stated plainly. When they disagree it is
 * reported as inconclusive, which is the honest answer and has actually to be
 * an option or the tool is just guessing with extra steps.
 */
function assertScannableSelectors() {
  for (const [k, s] of Object.entries(SEL)) {
    if (s.slice(2, 4) === "00") {
      throw new Error(`selector for ${FN[k]} starts with a zero byte; the bytecode scan cannot see it`);
    }
  }
}

const CLONE_RE = /^363d3d373d3d3d363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3$/;

async function loadCode(address) {
  const code = await rpc("eth_getCode", [address, "latest"]);
  const body = code.slice(2);
  const m = body.match(CLONE_RE);
  if (m) {
    const impl = "0x" + m[1];
    const implCode = await rpc("eth_getCode", [impl, "latest"]);
    return {address, impl, bytes: (implCode.length - 2) / 2, body: implCode.slice(2), clone: true};
  }
  return {address, impl: null, bytes: body.length / 2, body, clone: false};
}

function codeHasSelector(code, selector) {
  if (!code || code.bytes === 0) return false;
  const needle = selector.slice(2);
  const hexBody = code.body;
  for (let i = 0; i + 10 <= hexBody.length; i += 2) {
    if (hexBody.slice(i, i + 2) === "63" && hexBody.slice(i + 2, i + 10) === needle) return true;
  }
  return false;
}

/**
 * Whether the runtime code carries a 32-byte EVENT TOPIC as a PUSH32 immediate.
 *
 * The sibling of {codeHasSelector}, and needed for the same reason: telling two
 * immutable builds apart from outside. A selector rides in PUSH4 (0x63) because
 * the dispatcher compares against it; a topic is EMITTED, so it rides in PUSH32
 * (0x7f). Scanning for the wrong opcode finds nothing and reads as "this build
 * does not do that", which is the quiet wrong answer rather than a loud one.
 */
function codeHasTopic(code, topic) {
  if (!code || code.bytes === 0) return false;
  const needle = topic.slice(2);
  const hexBody = code.body;
  for (let i = 0; i + 66 <= hexBody.length; i += 2) {
    if (hexBody.slice(i, i + 2) === "7f" && hexBody.slice(i + 2, i + 66) === needle) return true;
  }
  return false;
}

// -------------------------------------------------------------- discovery ---

/**
 * The parts of one launch.
 *
 * Config is authoritative where it is given, because it is the only place a fee
 * locker can come from on a build whose `portal()` is an EOA. Everything else is
 * read off the token, so `--token 0x..` alone is enough for a launch that is not
 * in the watcher's config yet.
 */
async function resolveLaunch(entry, ctx, state) {
  const token = entry.token;
  const out = {token, pool: entry.pool ?? null, processor: entry.processor ?? null,
    tracker: entry.tracker ?? null, locker: entry.locker ?? null, portal: entry.portal ?? null,
    notes: []};

  const read = async (sel) => {
    const r = await tryCall(token, sel);
    return r.ok ? addrWord(r.ret, 0) : null;
  };
  if (!out.pool) out.pool = await read(SEL.mainPool);
  if (!out.processor) out.processor = await read(SEL.taxProcessor);
  if (!out.tracker) out.tracker = await read(SEL.dividendTracker);
  if (out.pool === ZERO) out.pool = null;
  if (out.processor === ZERO) out.processor = null;
  if (out.tracker === ZERO) out.tracker = null;

  // The locker is the one part the token does not point at. The Portal logs it
  // (`PartsDeployed`), so it is findable when a portal is configured and that
  // portal is a contract - but only inside a 10,000 block window, and we do not
  // know the launch block for free. Rather than bisect for a deploy block on a
  // keeper tick, this is left to config and the gap is stated in the report.
  if (!out.locker && out.portal) {
    const found = await findLockerViaPortal(out.portal, token, ctx, state);
    if (found.locker) out.locker = found.locker;
    else out.notes.push(`locker not found: ${found.why}`);
  }

  const [sym, dec, sup] = await Promise.all([
    tryCall(token, SEL.symbol), tryCall(token, SEL.decimals), tryCall(token, SEL.totalSupply),
  ]);
  out.symbol = sym.ok ? decodeString(sym.ret) : "?";
  out.decimals = dec.ok ? Number(word(dec.ret, 0)) : 18;
  out.totalSupply = sup.ok ? word(sup.ret, 0) : 0n;
  return out;
}

/**
 * EVERY launch the Portal has made, read from its own storage.
 *
 * This is the answer to "how does a new launch get into the keeper": it does not,
 * the keeper asks the Portal. A hand-maintained token list has to be edited at the
 * exact moment somebody is busy launching, and forgetting is SILENT, because a
 * launch missing from the list looks identical to one with nothing to crank.
 *
 * Storage rather than the PartsDeployed log on purpose. The log search below is
 * bounded to a 10,000 block window around the launch and fails outside it;
 * `launches(token)` is authoritative, unbounded, and one call. The log path stays
 * for tokens whose portal is an EOA, which is every token deployed before this
 * Portal existed.
 *
 * Returns [] rather than throwing when the Portal cannot be read, so one bad RPC
 * call does not make a keeper drop the tokens it was already watching.
 */
async function discoverViaPortal(portal) {
  const count = await rpc("eth_call", [{to: portal, data: SEL_TOKEN_COUNT}, "latest"]).catch(() => null);
  if (!count || count === "0x") return [];
  const n = Number(BigInt(count));
  if (!Number.isFinite(n) || n <= 0) return [];

  const out = [];
  for (let i = 0; i < n; i++) {
    const idx = BigInt(i).toString(16).padStart(64, "0");
    const t = await rpc("eth_call", [{to: portal, data: SEL_ALL_TOKENS + idx}, "latest"]).catch(() => null);
    if (!t || t.length < 66) continue;
    const token = "0x" + t.slice(26, 66);

    // creator, tickStart, tickBond, tokenIsToken0, bonded, pool, processor,
    // tracker, locker, positionId: ten fixed-width words, read by offset.
    const L = await rpc("eth_call", [
      {to: portal, data: SEL_LAUNCHES + token.slice(2).padStart(64, "0")},
      "latest",
    ]).catch(() => null);
    if (!L || L.length < 2 + 64 * 10) continue;
    const addr = (k) => "0x" + L.slice(2 + k * 64, 2 + (k + 1) * 64).slice(24);

    out.push({
      token,
      pool: addr(5),
      processor: addr(6),
      tracker: addr(7),
      // Straight from the Portal. This line is what makes "every new launch has
      // a fee locker" true by construction rather than by remembering a key.
      locker: addr(8),
      portal,
      discovered: true,
    });
  }
  return out;
}

/**
 * The locker, from the Portal's `PartsDeployed` log.
 *
 * Searched at the LAUNCH block rather than at the chain tip. `PartsDeployed`
 * fires once, in the transaction that created the token, and Arc caps
 * `eth_getLogs` at 10,000 blocks - about 84 minutes - so a tip-anchored search
 * finds a launch only for the first hour of its life and silently reports "no
 * locker" for every launch older than that. The token's first block is found by
 * bisection once and remembered, which is the same block the log is in.
 *
 * Every way this can come back empty is a DIFFERENT fact about the launch, so
 * each returns its own reason rather than a bare null. "The portal is an EOA"
 * and "the log is not where we looked" lead a reader to opposite conclusions,
 * and the build deployed to Arc today is the first of those: its `portal()` is
 * the deployer's own address and there is no locker to find.
 */
async function findLockerViaPortal(portal, token, ctx, state) {
  const code = await rpc("eth_getCode", [portal, "latest"]);
  if (code === "0x") {
    return {locker: null, why: `portal ${portal.slice(0, 10)}… is an EOA, so this launch has no fee locker`};
  }

  const key = `birth:${token.toLowerCase()}`;
  let birth = state[key] ? BigInt(state[key]) : null;
  if (birth === null) {
    birth = await findFirstCodeBlock(token, ctx.blockNumber);
    if (birth === null) return {locker: null, why: "no archive depth to find the launch block"};
    state[key] = String(birth);
  }
  const from = birth > 2n ? birth - 2n : 0n;
  const to = from + MAX_LOG_SPAN - 1n > ctx.blockNumber ? ctx.blockNumber : from + MAX_LOG_SPAN - 1n;
  const logs = await rpc("eth_getLogs", [{
    address: portal,
    topics: [PARTS_DEPLOYED_TOPIC, "0x" + encAddr(token)],
    fromBlock: hexq(from), toBlock: hexq(to),
  }]);
  if (logs.length === 0) {
    return {locker: null, why: `no PartsDeployed log for this token on ${portal.slice(0, 10)}… near block ${birth}`};
  }
  // data is (processor, tracker, locker); the token is the indexed topic.
  return {locker: addrWord(logs[logs.length - 1].data, 2), why: null};
}

// ------------------------------------------------------------ crank: swap ---

/**
 * `swapBack()` - the only crank that pays its caller.
 *
 * Everything about this one is a subtraction: the bounty is 0.5% of proceeds and
 * the gas is denominated in the same asset, so when the simulation SUCCEEDS the
 * profit is exact rather than estimated. When it reverts there is no gas
 * estimate to have, so the question is inverted and the report prints the
 * break-even: how much gas the bounty at the current pot would pay for. That
 * number is what tells you whether a third party will ever do this for you.
 */
async function evalSwapBack(ctx, L) {
  // Named after what THIS deployment answers to, so the output does not say
  // swapBack() next to a token that has no such function.
  const entry = L.code.swapBackSelector ?? SEL.swapBack;
  const label = L.code.swapBackIsLegacy ? "liquidate() [pre-rename swapBack]" : "swapBack()";
  const d = {crank: label, target: L.token, verdict: "SKIP", why: "", calldata: entry};

  if (!L.code.hasSwapBack) {
    d.verdict = "ABSENT";
    d.fault = "deployment";
    // Size the hole rather than just naming it. Without a swap-back entry point
    // the accrued tax has no exit at all: it is not waiting on a keeper, it is
    // waiting on a redeployment, and how much is sitting there is the number
    // that decides whether anyone cares.
    const econ = await swapBackEconomics(ctx, L);
    d.potTokens = econ.pot;
    d.potValue = econ.potValue;
    // Careful with the strength of this claim. The scan proves these two
    // selectors are absent. It does NOT prove the build has no swap-back at
    // all: an older implementation could expose the same behaviour under a name
    // this tool has never heard of, and it would look identical from here.
    // "No entry point I can call" is what was established, so it is what gets
    // said. Overstating it to "the tax can never be sold" would be exactly the
    // kind of confident wrong sentence this file is meant not to print.
    d.why = econ.pot === 0n
      ? "no swapBack entry point matching current src on this build. Nothing is stranded yet " +
        "because no tax has accrued, but this tool has no way to sell any that does"
      : `no swapBack entry point matching current src on this build, so ${fmtTokens(econ.pot, L.decimals)} ` +
        `tokens of accrued tax (${fmtUsd(econ.potValue)} at spot) have no exit this tool can call`;
    d.detail = L.code.impl
      ? `implementation ${L.code.impl} (${L.code.bytes} bytes) carries neither ${SEL.swapBack} nor ${SEL.swapBackSized}`
      : `${L.token} carries neither ${SEL.swapBack} nor ${SEL.swapBackSized}`;
    d.note = "deployment drift rather than a runtime fault: no keeper tick fixes it. Before " +
      "concluding the tax is stranded, disassemble the implementation and check whether an " +
      "older build named the swap-back something else - absence of these two selectors is not " +
      "absence of the function";
    return d;
  }
  if (!L.pool) {
    d.why = "not graduated: no main pool";
    return d;
  }

  // `entry`, not SEL.swapBack. Simulating a name this deployment does not have
  // reverts with no data, which is indistinguishable from "the crank failed" and
  // would report every pre-rename token as broken.
  const sim = await tryCall(L.token, entry, ctx.from);
  if (sim.ok) {
    const proceeds = word(sim.ret, 0);
    const bounty = (proceeds * SWAPBACK_BOUNTY_BPS) / BPS;
    const est = await tryEstimateGas(L.token, entry, ctx.from);
    // The estimate can fail where the call succeeded - they are separate node
    // paths and the estimator adds a gas cap - so this is not assumed.
    d.gas = est.ok ? est.gas : null;
    d.cost = est.ok ? est.gas * ctx.gasPrice : null;
    d.value = proceeds;
    d.reward = bounty;
    if (d.cost === null) {
      d.verdict = "CALL";
      d.why = `sells for ${fmtUsd(proceeds)}, bounty ${fmtUsd(bounty)}; gas could not be estimated`;
      return d;
    }
    d.net = bounty - d.cost;
    d.verdict = d.net > 0n ? "CALL" : "CALL-AT-A-LOSS";
    d.why =
      `sells for ${fmtUsd(proceeds)}, pays us ${fmtUsd(bounty)}, costs ${fmtUsd(d.cost)} ` +
      `(${fmtGas(est.gas)} gas) -> ${d.net > 0n ? "+" : ""}${fmtUsd(d.net)}`;
    if (d.net <= 0n) {
      d.note = "profitable for nobody at this gas price, so no third party will do it either";
    }
    return d;
  }

  const r = describeRevert(sim.data);
  d.revert = r.label;

  if (r.empty) {
    // Bytecode said the function exists and the call returned no data. Say so
    // and stop; anything else here would be a guess dressed as a diagnosis.
    d.verdict = "UNKNOWN";
    d.why = "reverted with no return data, but the bytecode carries the selector - inconclusive";
    d.fault = "unknown";
    return d;
  }

  // Common to every skip reason below: what the pot is actually worth, which is
  // the number that makes "wait" or "page" the obvious call.
  const econ = await swapBackEconomics(ctx, L);
  d.potTokens = econ.pot;
  d.potValue = econ.potValue;
  d.sliceValue = econ.sliceValue;
  d.breakEvenGas = econ.breakEvenGas;

  if (r.sig === "BelowSwapBackThreshold()") {
    d.verdict = "SKIP";
    // Stated in TOKENS on both sides, with the values alongside. The trigger is
    // $10 worth of tokens but it is floored by `minSwapBackTokens`, so on a
    // thin launch the binding threshold can be worth well over $10 - and a
    // message phrased purely in dollars would then read "pot is $14.00 of the
    // $10.00 trigger", which is nonsense that looks like a bug in the contract.
    d.why = econ.thresholdTokens === null
      ? `pot is ${fmtUsd(econ.potValue)} and under the trigger; the threshold could not be read`
      : `pot is ${fmtTokens(econ.pot, L.decimals)} tokens (${fmtUsd(econ.potValue)}), trigger is ` +
        `${fmtTokens(econ.thresholdTokens, L.decimals)} tokens, from ${econ.thresholdSource}`;
    d.note = econ.breakEvenGas !== null
      ? `at the trigger the bounty is ${fmtUsd(econ.triggerBounty)}, which at ${ctx.gasPriceGwei} gwei buys ` +
        `${fmtGas(econ.triggerBreakEvenGas)} gas. Anything over that and nobody cranks it for the bounty.`
      : null;
    return d;
  }

  if (r.sig === "NothingToSwapBack()") {
    // The one revert that is two completely different situations.
    if (econ.pot === 0n) {
      d.verdict = "SKIP";
      d.why = "no tax accrued yet";
      return d;
    }
    if (econ.liquidity === 0n) {
      d.verdict = "BLOCKED";
      d.fault = "protocol";
      d.why =
        `in-range liquidity is ZERO, so the sell cap is zero for every slice size. ` +
        `${fmtTokens(econ.pot, L.decimals)} tokens of tax are stuck until a buy moves the tick back in range.`;
      d.note = "AUDIT-MAINNET.md finding 5: the sized swapBack overload cannot rescue this one. " +
        "It recovers on its own with the next buy; page only if it persists.";
      return d;
    }
    d.verdict = "UNKNOWN";
    d.fault = "unknown";
    d.why = `pot is ${fmtTokens(econ.pot, L.decimals)} tokens and liquidity is ${econ.liquidity}, ` +
      "so neither documented cause of NothingToSwapBack applies";
    return d;
  }

  if (r.sig === "SlippageFloorBreached()") {
    // Finding 5's reachable case. The no-arg form recomputes the same slice
    // every time and fails identically forever, which is exactly what the sized
    // overload exists for - so go and find a slice that works instead of just
    // reporting the failure.
    // Halve down from the slice the no-arg path actually tried, which is
    // min(pot, cap). Starting at the raw cap when the pot is smaller would
    // spend the first several iterations re-testing the identical failing
    // swap, because sellTokens is clamped to the pot either way.
    const startSlice = econ.pot < econ.cap ? econ.pot : econ.cap;
    const found = await findWorkableSlice(ctx, L, startSlice);
    if (found.size !== null) {
      d.verdict = "CALL-SIZED";
      d.sizedMax = found.size;
      d.calldata = SEL.swapBackSized + encUint(found.size) + encUint(0n);
      d.gas = found.gas;
      d.cost = found.gas === null ? null : found.gas * ctx.gasPrice;
      d.value = found.proceeds;
      d.reward = (found.proceeds * SWAPBACK_BOUNTY_BPS) / BPS;
      d.net = d.cost === null ? null : d.reward - d.cost;
      d.why =
        `the automatic slice crosses the range boundary and partial-fills. A slice of ` +
        `${fmtTokens(found.size, L.decimals)} tokens clears the floor and returns ${fmtUsd(found.proceeds)}`;
      d.note = `found by halving from the cap in ${found.tries} simulation(s); it is a slice that WORKS, ` +
        "not the largest one that would";
      return d;
    }
    d.verdict = "BLOCKED";
    d.fault = "protocol";
    d.why = `every slice from ${fmtTokens(startSlice, L.decimals)} tokens down to 1/${2 ** found.tries} ` +
      "of that breaches the 85% floor";
    d.note = "AUDIT-MAINNET.md finding 5. Value is not lost; it recovers when the tick moves off the boundary.";
    return d;
  }

  Object.assign(d, verdictForRevert(r));
  d.why = `${r.label}${r.say ? ` - ${r.say}` : ""}`;
  return d;
}

/** Pot size, what it is worth, and the gas the bounty would buy. */
async function swapBackEconomics(ctx, L) {
  const out = {pot: 0n, potValue: 0n, sliceValue: 0n, cap: 0n, liquidity: 0n,
    breakEvenGas: null, triggerBounty: 0n, triggerBreakEvenGas: 0n,
    thresholdTokens: null, thresholdSource: null};

  // `balanceOf(token)` rather than `accumulatedTax()`, which returns exactly
  // this. The ERC-20 read works on every build including ones that predate the
  // convenience view, and the pot is the first number every verdict here needs.
  const potR = await tryCall(L.token, SEL.balanceOf + encAddr(L.token));
  out.pot = potR.ok ? word(potR.ret, 0) : 0n;
  if (!L.pool) return out;

  const [s0, liq] = await Promise.all([tryCall(L.pool, SEL.slot0), tryCall(L.pool, SEL.liquidity)]);
  if (!s0.ok) return out;
  const sqrtP = word(s0.ret, 0);
  out.liquidity = liq.ok ? word(liq.ret, 0) : 0n;

  const tokenIs0R = await tryCall(L.token, SEL.tokenIsToken0);
  const tokenIs0 = tokenIs0R.ok ? word(tokenIs0R.ret, 0) === 1n : null;
  if (tokenIs0 === null) return out;

  // usdc6 -> native18. The two scales meeting is the easiest thing in this file
  // to get backwards, so every quote figure is converted here and nowhere else.
  out.potValue = spotQuoteUsdc6(out.pot, sqrtP, tokenIs0) * USDC_SCALE;
  out.cap = safeSellCap(sqrtP, out.liquidity, tokenIs0);
  const slice = out.pot < out.cap ? out.pot : out.cap;
  out.sliceValue = spotQuoteUsdc6(slice, sqrtP, tokenIs0) * USDC_SCALE;

  // Prefer the contract's own view over the local mirror, and say which was
  // used. The mirror exists for builds that do not expose the view at all.
  const thr = await tryCall(L.token, SEL.swapBackThreshold);
  if (thr.ok) {
    out.thresholdTokens = word(thr.ret, 0);
    out.thresholdSource = "swapBackThreshold()";
  } else {
    // The mirror is pure, so the storage floor has to be fetched separately and
    // applied here exactly as {_thresholdTokens} applies it. Without the floor
    // the mirror is not a mirror, it is a different number that usually agrees.
    const priced = thresholdTokens(sqrtP, tokenIs0);
    const floorR = await tryCall(L.token, SEL.minSwapBackTokens);
    const floor = floorR.ok ? word(floorR.ret, 0) : 0n;
    out.thresholdTokens = priced === null ? null : priced < floor ? floor : priced;
    out.thresholdSource = priced === null
      ? null
      : `local mirror of _thresholdTokens${floorR.ok ? "" : " (minSwapBackTokens unreadable, floor assumed 0)"}`;
  }

  const bountyNow = (out.sliceValue * SWAPBACK_BOUNTY_BPS) / BPS;
  out.breakEvenGas = ctx.gasPrice === 0n ? null : bountyNow / ctx.gasPrice;
  out.triggerBounty = (MIN_SWAPBACK_VALUE_USDC6 * USDC_SCALE * SWAPBACK_BOUNTY_BPS) / BPS;
  out.triggerBreakEvenGas = ctx.gasPrice === 0n ? 0n : out.triggerBounty / ctx.gasPrice;
  return out;
}

/**
 * Halve down from the slice the no-arg path already tried, until one clears the
 * 85% floor.
 *
 * Halving rather than a binary search on purpose. A binary search would find the
 * largest workable slice, but "largest" is a moving target - the boundary it is
 * searching against shifts with every trade in the pool - so the extra round
 * trips buy a number that is stale before it is used. One that WORKS is the
 * whole requirement, and the report says that is what it is rather than
 * implying it is the maximum.
 */
async function findWorkableSlice(ctx, L, startSlice) {
  const MAX_TRIES = 12;
  let size = startSlice;
  for (let i = 1; i <= MAX_TRIES; i++) {
    size = size / 2n;
    if (size === 0n) return {size: null, tries: i};
    const data = SEL.swapBackSized + encUint(size) + encUint(0n);
    const sim = await tryCall(L.token, data, ctx.from);
    if (sim.ok) {
      const est = await tryEstimateGas(L.token, data, ctx.from);
      return {size, proceeds: word(sim.ret, 0), gas: est.ok ? est.gas : null, tries: i};
    }
  }
  return {size: null, tries: MAX_TRIES};
}

// -------------------------------------------------------- crank: dispatch ---

/**
 * `dispatch()` - pays the caller nothing, so it is ours to fund.
 *
 * The decision is entirely about whether the buckets hold enough to be worth the
 * gas. Two live examples from Arc mainnet, both real:
 *
 *   processor 0xcBd8… holds $1.67 in the burn bucket. 162,677 gas at 25 gwei is
 *   $0.0041, so the call moves over 400x its own cost. Obviously worth it.
 *
 *   processor 0xf388… holds 8.88e10 wei, which is $0.0000000888. The call still
 *   SUCCEEDS - dispatch does not revert on a bucket too small to spend, it emits
 *   `BurnFailed` and carries it - so a keeper that only checked for success
 *   would call this every tick, pay $0.0015 every time, achieve nothing, and
 *   raise a `BurnFailed` alert in watch.mjs on every pass forever.
 *
 * That second one is why "did the simulation succeed" is not the question.
 */
async function evalDispatch(ctx, L) {
  const d = {crank: "dispatch()", target: L.processor, verdict: "SKIP", why: "", calldata: SEL.dispatch};
  const addNote = (n) => {
    d.note = d.note ? `${d.note}. ${n}` : n;
  };
  if (!L.processor) {
    d.verdict = "UNKNOWN";
    d.why = "no tax processor on this token";
    return d;
  }
  if (!L.procCode.hasDispatch) {
    d.verdict = "ABSENT";
    d.fault = "deployment";
    d.why = `processor ${L.processor} has no dispatch() selector`;
    return d;
  }

  const b = await tryCall(L.processor, SEL.buckets);
  if (!b.ok) {
    d.verdict = "UNKNOWN";
    d.why = `buckets() reverted: ${describeRevert(b.data).label}`;
    return d;
  }
  const creator = word(b.ret, 0), burn = word(b.ret, 1), dividend = word(b.ret, 2), treasury = word(b.ret, 3);
  const total = creator + burn + dividend + treasury;
  d.buckets = {creator, burn, dividend, treasury};
  d.value = total;

  if (total === 0n) {
    d.why = "all four buckets are empty";
    d.note = L.procCode.revertsOnEmptyDispatch
      ? "this build REVERTS on an empty dispatch, so a blind call costs gas and leaves a failed tx"
      : "empty is the expected state: swapBack() dispatches at the end of every swap-back";
    return d;
  }

  const sim = await tryCall(L.processor, SEL.dispatch, ctx.from);
  if (!sim.ok) {
    const r = describeRevert(sim.data);
    d.revert = r.label;
    Object.assign(d, verdictForRevert(r));
    d.why = `${r.label}${r.say ? ` - ${r.say}` : ""} with ${fmtUsd(total)} in the buckets`;
    return d;
  }

  const est = await tryEstimateGas(L.processor, SEL.dispatch, ctx.from);
  d.gas = est.ok ? est.gas : null;
  d.cost = est.ok ? est.gas * ctx.gasPrice : null;

  // The burn bucket is the one leg that can succeed at the dispatch level while
  // achieving nothing: `dispatch` wraps it in try/catch and carries the bucket.
  // Simulating it separately is the only way to see that from outside, since
  // eth_call returns no events.
  let burnLeg = null;
  if (burn !== 0n && L.procCode.hasExecuteBurn) {
    const r = await tryCall(L.processor, SEL.executeBurn + encUint(burn) + encUint(0n), L.processor);
    burnLeg = r.ok
      ? {ok: true, spent: word(r.ret, 0), burned: word(r.ret, 1)}
      : {ok: false, ...describeRevert(r.data)};
    d.burnLeg = burnLeg;
  } else if (burn !== 0n) {
    d.burnLeg = {ok: null, label: "not separately simulatable on this build"};
  }

  // The creator's slice is subtracted on a CLAIM-BASED launch, because there it
  // does not move: `dispatch()` credits `claimable[creatorWallet]` and the money
  // stays in the processor until the creator withdraws it. Counting it as moved
  // would overstate every pass summary by the largest single bucket, and this
  // figure is what the "worth calling" line is read against.
  //
  // Detected by asking, not assumed: `claimable(creatorWallet)` is non-zero only
  // on a processor that parks. Older launches push and are unaffected - both
  // behaviours exist on chain permanently because processors are immutable
  // clones, so the keeper has to handle each rather than pick one.
  //
  // Dispatch is still WORTH CALLING on a claim-based launch: crediting the
  // creator is the payout, it just lands in a mapping instead of a wallet. Only
  // the reported figure changes, and only so the summary stops claiming money
  // left the contract when it did not.
  const parksCreator = L.parksCreatorSlice === true;
  const notMoved = (burnLeg && burnLeg.ok === false ? burn : 0n) + (parksCreator ? creator : 0n);
  const movable = total - notMoved;
  d.movable = movable;
  // What the call would ACTUALLY move, which is what the pass summary adds up.
  // Leaving `value` at the bucket total would credit this call with a burn
  // bucket the simulation just showed will not move.
  d.value = movable;

  // Do not let an unverifiable leg be reported as a verified one. When the burn
  // bucket is the whole value and the burn cannot be simulated, "moves $1.67" is
  // a hope, not a measurement, and the figure below has to be read that way.
  if (burn !== 0n && d.burnLeg && d.burnLeg.ok === null) {
    addNote(`${fmtUsd(burn)} of the total is the burn bucket, and this build does not expose ` +
      "executeBurn, so whether that leg succeeds cannot be checked before sending. If it fails " +
      "the bucket is carried and the call emits BurnFailed instead of moving anything");
  }

  if (movable === 0n) {
    d.why = `${fmtUsd(total)} is all in the burn bucket and the burn leg reverts ` +
      `(${burnLeg.label}), so the call would move nothing and carry the bucket`;
    addNote("it would still emit BurnFailed, which watch.mjs reports. Calling it on a loop is how that alert becomes noise");
    return d;
  }

  if (d.cost !== null && movable < d.cost * ctx.minRatio) {
    d.why = `moves ${fmtUsd(movable)} for ${fmtUsd(d.cost)} of gas (${fmtGas(est.gas)} gas), ` +
      `${ratioStr(movable, d.cost)} - under the ${ctx.minRatio}x floor`;
    return d;
  }

  d.verdict = "CALL";
  d.why = d.cost === null
    ? `moves ${fmtUsd(movable)}; gas could not be estimated`
    : `moves ${fmtUsd(movable)} for ${fmtUsd(d.cost)} of gas (${fmtGas(est.gas)} gas), ${ratioStr(movable, d.cost)}`;
  addNote("pays the caller nothing: this is protocol spend, not keeper revenue");
  return d;
}

/** value-moved over gas-cost, the number every unpaid crank is judged on.
 *  Very small ratios go exponential rather than rounding to a flat "0.0000x",
 *  which reads as "roughly break-even" when it is nothing of the kind. */
function ratioStr(value, cost) {
  if (cost === 0n) return "free";
  const r = Number(value) / Number(cost);
  if (r >= 1) return `${r.toFixed(0)}x`;
  if (r >= 0.0001) return `${r.toFixed(4)}x`;
  return `${r.toExponential(1)}x`;
}

// --------------------------------------------------------- crank: collect ---

/**
 * `collect()` - LP fee harvest. Pays the caller nothing.
 *
 * Simulating it answers the question exactly: the return is the pending
 * `(amount0, amount1)` the position manager would hand over, so there is no
 * estimating and no `positions()` fee-growth arithmetic to get wrong.
 *
 * The two legs carry DIFFERENT SCALES and the locker's own comment says so: the
 * quote leg is 6dp because it is a raw 0x3600 amount, the token leg is 18dp
 * because it is the launched ERC-20's own. Pool ordering is not fixed on Arc, so
 * which is which comes from `quoteIsToken0()` and is never assumed.
 */
async function evalCollect(ctx, L) {
  const d = {crank: "collect()", target: L.locker, verdict: "SKIP", why: "", calldata: SEL.collect};
  if (!L.locker) {
    d.verdict = "UNKNOWN";
    d.why = "no fee locker configured for this launch, and the token does not point at one";
    d.note = "add a \"locker\" key to the config entry, or a \"portal\" so it can be read from PartsDeployed";
    return d;
  }
  if (!L.lockerCode.hasCollect) {
    d.verdict = "ABSENT";
    d.fault = "deployment";
    d.why = `locker ${L.locker} has no collect() selector`;
    return d;
  }

  const q = await tryCall(L.locker, SEL.quoteIsToken0);
  if (!q.ok) {
    d.verdict = "UNKNOWN";
    d.why = "quoteIsToken0() reverted, so the two legs cannot be told apart - refusing to price it";
    return d;
  }
  const quoteIs0 = word(q.ret, 0) === 1n;

  const sim = await tryCall(L.locker, SEL.collect, ctx.from);
  if (!sim.ok) {
    const r = describeRevert(sim.data);
    d.revert = r.label;
    Object.assign(d, verdictForRevert(r));
    d.why = `${r.label}${r.say ? ` - ${r.say}` : ""}`;
    return d;
  }

  const amount0 = word(sim.ret, 0), amount1 = word(sim.ret, 1);
  const quoteUsdc6 = quoteIs0 ? amount0 : amount1;
  const tokenSide18 = quoteIs0 ? amount1 : amount0;
  d.value = quoteUsdc6 * USDC_SCALE; // 6dp -> 18dp, once, here
  d.tokenSide = tokenSide18;

  const est = await tryEstimateGas(L.locker, SEL.collect, ctx.from);
  d.gas = est.ok ? est.gas : null;
  d.cost = est.ok ? est.gas * ctx.gasPrice : null;

  if (d.value === 0n && tokenSide18 === 0n) {
    d.why = "no fees have accrued since the last collect";
    return d;
  }
  if (d.cost !== null && d.value < d.cost * ctx.minRatio) {
    d.why =
      `harvests ${fmtUsd(d.value)} of quote (plus ${fmtTokens(tokenSide18, L.decimals)} tokens to burn) ` +
      `for ${fmtUsd(d.cost)} of gas, ${ratioStr(d.value, d.cost)} - under the ${ctx.minRatio}x floor`;
    d.note = "fees keep accruing in the position and nothing expires; waiting costs nothing but time";
    return d;
  }

  d.verdict = "CALL";
  d.why =
    `harvests ${fmtUsd(d.value)} of quote to treasury and creator, plus ` +
    `${fmtTokens(tokenSide18, L.decimals)} tokens burned` +
    (d.cost === null ? "; gas could not be estimated" : `, for ${fmtUsd(d.cost)} of gas (${fmtGas(est.gas)} gas)`);
  d.note = "pays the caller nothing: protocol spend";
  return d;
}

// -------------------------------------------------- crank: distribute ------

/**
 * `distributeDividend(users)` - push holders their dividends. Pays nothing.
 *
 * This is the crank where naive economics go most wrong, because the cost is
 * per-holder and the benefit is per-holder, and they are not the same holders.
 * Pushing a dividend worth less than the gas of pushing it destroys value; doing
 * it two hundred at a time destroys it two hundred times.
 *
 * So the marginal cost of one more address is MEASURED rather than assumed: the
 * batch is estimated at one address and at two, and the difference is what an
 * extra holder costs. Then only holders owed more than that get included.
 *
 * And the benefit is measured too, by simulating the assembled batch rather
 * than trusting the sum of `withdrawableDividendOf`. The tracker's payout is
 * stipend-capped and soft-fails, so those two numbers come apart in exactly the
 * cases that matter; the long comment at the simulation says how.
 *
 * And it is worth saying plainly, because it changes what this crank is FOR:
 * every holder can call `withdrawDividends()` themselves for roughly the same
 * gas, paid by them. Pushing is a courtesy, not a repair. This tool therefore
 * recommends and never insists.
 */
async function evalDistribute(ctx, L, state) {
  const d = {crank: "distributeDividend()", target: L.tracker, verdict: "SKIP", why: ""};
  // Notes accumulate. An earlier version assigned `d.note` and the last write
  // won, so the one caveat that mattered - "the per-holder filter was not
  // applied" - was silently overwritten by the closing remark every time.
  const addNote = (n) => {
    d.note = d.note ? `${d.note}. ${n}` : n;
  };
  if (!L.tracker) {
    d.verdict = "UNKNOWN";
    d.why = "no dividend tracker on this token";
    return d;
  }
  if (!L.trackerCode.hasDistribute) {
    d.verdict = "ABSENT";
    d.fault = "deployment";
    d.why = `tracker ${L.tracker} has no distributeDividend(address[]) selector`;
    return d;
  }

  const [dep, paid, held, unfunded] = await Promise.all([
    tryCall(L.tracker, SEL.totalDeposited), tryCall(L.tracker, SEL.totalPaid),
    tryCall(L.tracker, SEL.heldNative18), tryCall(L.tracker, SEL.unfundedNative18),
  ]);
  const deposited = dep.ok ? word(dep.ret, 0) : 0n;
  const paidOut = paid.ok ? word(paid.ret, 0) : 0n;
  const heldBank = held.ok ? word(held.ret, 0) : 0n;
  d.tracker = {deposited, paidOut, held: heldBank, unfunded: unfunded.ok ? word(unfunded.ret, 0) : 0n};

  // The cheap gate. `heldNative18` is deposited-but-uncredited - it belongs to
  // nobody yet - so it is subtracted rather than counted as owed.
  const owed = deposited > paidOut + heldBank ? deposited - paidOut - heldBank : 0n;
  d.value = owed;
  if (owed === 0n) {
    d.why = heldBank > 0n
      ? `nothing credited to holders yet; ${fmtUsd(heldBank)} is banked awaiting eligible shares`
      : "nothing owed to any holder";
    return d;
  }
  if (ctx.noHolders) {
    d.verdict = "UNKNOWN";
    d.why = `${fmtUsd(owed)} is owed across holders, but --no-holders was passed so the set was not scanned`;
    return d;
  }

  const holders = await holderCandidates(ctx, L, state);
  if (holders.truncated) {
    addNote(`holder set truncated at ${ctx.maxHolders} of ${holders.total} in FIRST-RECEIPT order, ` +
      "so this pass checked the oldest recipients and not the largest. The biggest unpaid holder " +
      "may be outside the window; raise --max-holders to be sure");
  }
  if (holders.list.length === 0) {
    d.verdict = "UNKNOWN";
    d.why = `${fmtUsd(owed)} is owed but no holder addresses were found in the scanned range`;
    return d;
  }

  // Live per-holder amounts. This is one eth_call each; it is the reason the
  // candidate set is capped and cached.
  const owedBy = [];
  for (const a of holders.list) {
    const r = await tryCall(L.tracker, SEL.withdrawableDividendOf + encAddr(a));
    if (!r.ok) continue;
    const v = word(r.ret, 0);
    if (v > 0n) owedBy.push({address: a, amount: v});
  }
  owedBy.sort((x, y) => (y.amount > x.amount ? 1 : y.amount < x.amount ? -1 : 0));
  d.payable = owedBy.length;
  if (owedBy.length === 0) {
    d.verdict = "UNKNOWN";
    d.why = `${fmtUsd(owed)} is owed by the tracker's own accounting but no scanned holder is owed anything`;
    addNote("the owed balance is probably held by an address that never appeared as a Transfer recipient");
    return d;
  }

  // Marginal cost of one more address, measured, not guessed.
  const one = await tryEstimateGas(L.tracker, SEL.distributeDividend + encAddrArray([owedBy[0].address]), ctx.from);
  let marginal = null, base = null;
  if (one.ok && owedBy.length > 1) {
    const two = await tryEstimateGas(
      L.tracker, SEL.distributeDividend + encAddrArray([owedBy[0].address, owedBy[1].address]), ctx.from);
    if (two.ok && two.gas > one.gas) {
      marginal = two.gas - one.gas;
      base = one.gas - marginal;
    }
  }
  if (marginal === null && one.ok) {
    // Only one payable holder, or the two estimates did not separate. The
    // single-address estimate is then the ONLY honest gas figure available, so
    // batches are capped at one address and each is costed at what was actually
    // measured. An earlier version set marginal to zero and kept the 200-address
    // batch size, which costed two hundred payouts at the price of one and made
    // every ratio flatter than the truth in the direction that says "call it".
    base = one.gas;
    marginal = 0n;
    addNote("per-holder marginal gas could not be measured (fewer than two payable holders, or " +
      "the two estimates did not separate), so batches are capped at one address, each costed at " +
      "its own measured estimate, and the sub-gas filter is NOT applied");
  }
  if (!one.ok) {
    d.verdict = "UNKNOWN";
    d.why = `gas for a single-holder batch could not be estimated: ${describeRevert(one.data).label}`;
    return d;
  }
  d.baseGas = base;
  d.marginalGas = marginal;
  const marginalCost = marginal * ctx.gasPrice;

  // A holder whose dividend does not cover the gas of pushing it is a net loss
  // to whoever funds the keeper, and they can still claim it themselves later.
  const included = marginal === 0n ? owedBy : owedBy.filter((h) => h.amount > marginalCost);
  const dropped = owedBy.length - included.length;
  d.included = included.length;
  d.dropped = dropped;
  d.droppedValue = owedBy.slice(included.length).reduce((s, h) => s + h.amount, 0n);

  if (included.length === 0) {
    d.why =
      `${owedBy.length} holder(s) are owed ${fmtUsd(owedBy.reduce((s, h) => s + h.amount, 0n))} in total, ` +
      `but every one is owed less than the ${fmtUsd(marginalCost)} it costs to push`;
    addNote("they can each call withdrawDividends() themselves whenever it is worth their own gas");
    return d;
  }

  const planned = planBatches(included, ctx, base, marginal, L);

  /**
   * Simulate every batch and use what the TRACKER says it will pay, not the sum
   * of `withdrawableDividendOf`.
   *
   * Those are not the same number, and the gap is the whole reason this crank
   * needs simulating like the other three. {ArkDividendTracker-_withdrawFor}
   * sends with a 30,000 gas stipend and, when that send fails, credits the
   * holder back, emits `ClaimFailed` and returns ZERO rather than reverting.
   * The batch still succeeds. So a holder that is a contract with an expensive
   * `receive`, or one Arc's node-level blocklist refuses, or a tracker holding
   * less native than it owes, all produce a call that costs full gas and
   * delivers nothing - and from `withdrawableDividendOf` alone every one of
   * them is indistinguishable from a healthy holder. Calling it anyway is the
   * dispatch/BurnFailed trap in a different costume: gas every pass, plus a
   * `ClaimFailed` alert in watch.mjs every pass, forever.
   *
   * `distributeDividend` returns `(paidNative18, skipped)`, so the answer is
   * exact and free. Batches are simulated INDEPENDENTLY, each against latest
   * state, because `eth_call` cannot chain one onto the next: if the tracker
   * cannot fund all of them at once the sum below is an upper bound. That case
   * is `unfundedNative18`, which is read for this launch and reported next to
   * this decision rather than folded into it.
   */
  const batches = [];
  for (const b of planned) {
    const calldata = SEL.distributeDividend + encAddrArray(b.list.map((h) => h.address));
    const sim = await tryCall(L.tracker, calldata, ctx.from);
    if (!sim.ok) {
      const r = describeRevert(sim.data);
      d.revert = r.label;
      Object.assign(d, verdictForRevert(r));
      d.why = `a ${b.list.length}-address batch reverts: ${r.label}${r.say ? ` - ${r.say}` : ""}`;
      return d;
    }
    batches.push({
      holders: b.list.length,
      projected: b.delivered,
      delivered: word(sim.ret, 0),
      skipped: Number(word(sim.ret, 1)),
      gas: b.gas,
      cost: b.gas * ctx.gasPrice,
      calldata,
    });
  }

  // A batch the tracker says pays nothing is pure loss, so it is never sent.
  // Dropping it here rather than at the whole-decision level keeps the good
  // batches of a mixed pass callable.
  const paying = batches.filter((b) => b.delivered > 0n);
  const projected = batches.reduce((s, b) => s + b.projected, 0n);
  const skippedHolders = batches.reduce((s, b) => s + b.skipped, 0);
  d.projected = projected;
  d.skippedHolders = skippedHolders;

  if (paying.length === 0) {
    // Money is owed and the push delivers none of it. Two different situations
    // and only one is a fault, so they are not given the same verdict.
    if (d.tracker.unfunded > 0n) {
      d.verdict = "BLOCKED";
      d.fault = "protocol";
      d.why =
        `${included.length} holder(s) are owed ${fmtUsd(projected)} but every simulated batch pays ` +
        `zero, and the tracker is UNFUNDED by ${fmtUsd(d.tracker.unfunded)}: it does not hold what it owes`;
      addNote("this is not a keeper problem. Find out why the tracker is short before cranking anything");
      return d;
    }
    d.verdict = "SKIP";
    d.why =
      `${included.length} holder(s) are owed ${fmtUsd(projected)} on the tracker's books, but every ` +
      `simulated batch pays zero`;
    // Careful about the cause. `skipped` counts every entry that produced no
    // payment, and the tracker's own docstring lists three: the zero address,
    // nothing owed, and a send that failed. The addresses here were all read as
    // owed a moment ago, so a refused send is much the likeliest, but this tool
    // cannot see WHICH from the return value and does not get to pick one.
    addNote("most likely each payout is being refused inside the 30k gas stipend, but the return " +
      "value cannot say which of the three skip reasons applied. Either way pushing does not " +
      "reach them however often it is called, and each attempt costs gas and emits ClaimFailed. " +
      "They can call claim(), which forwards all the gas they need");
    return d;
  }

  d.batches = paying;
  // Holders in the batches that will actually be SENT, which is not
  // `included.length` once a batch that pays nothing has been dropped.
  const sending = paying.reduce((s, b) => s + b.holders, 0);
  const delivered = paying.reduce((s, b) => s + b.delivered, 0n);
  const cost = paying.reduce((s, b) => s + b.cost, 0n);
  d.value = delivered;
  d.cost = cost;
  d.gas = paying.reduce((s, b) => s + b.gas, 0n);
  // Say it whenever the simulation and the books disagree. A silent difference
  // here is a keeper quietly paying for holders it cannot actually reach.
  if (delivered !== projected) {
    addNote(`the tracker's books say ${fmtUsd(projected)} is owed to these holders but the simulated ` +
      `batches pay ${fmtUsd(delivered)}: ${skippedHolders} payout(s) come back skipped, which for an ` +
      "address read as owed means the send is being refused inside the 30k stipend. Those stay " +
      "credited to the holder for them to claim(). Every figure here is the simulated one");
  }

  if (delivered < cost * ctx.minRatio) {
    d.why =
      `would deliver ${fmtUsd(delivered)} to ${sending} holder(s) for ${fmtUsd(cost)} of gas, ` +
      `${ratioStr(delivered, cost)} - under the ${ctx.minRatio}x floor`;
    addNote("holders can self-claim; pushing is a courtesy and this is not the moment for it");
    return d;
  }

  d.verdict = "CALL";
  d.why =
    `delivers ${fmtUsd(delivered)} to ${sending} holder(s) in ${d.batches.length} batch(es) ` +
    `for ${fmtUsd(cost)} of gas, ${ratioStr(delivered, cost)}` +
    (dropped ? `; ${dropped} holder(s) owed ${fmtUsd(d.droppedValue)} left out as sub-gas` : "");
  addNote("pays the caller nothing: protocol spend, and every holder could do it themselves");
  return d;
}

/** Batched to MAX_BATCH and to a fraction of the block gas limit, whichever
 *  binds first. A batch that does not fit in a block is not a batch. */
function planBatches(included, ctx, base, marginal, L) {
  // marginal === 0n means it could not be MEASURED, not that an extra holder is
  // free. Batching past one address would then price N payouts at the cost of
  // one, so the batch size collapses to one and every row carries a real
  // estimate. Fewer, honestly-priced batches beat one cheap-looking lie.
  const size = marginal === 0n
    ? 1
    : Math.max(1, Math.min(
      Number(L.maxBatch),
      // Half the block gas limit, so a batch cannot be the only thing in a
      // block and cannot fail for being too large after the pool state moves.
      Math.max(1, Number((ctx.blockGasLimit / 2n - base) / marginal)),
    ));
  const out = [];
  for (let i = 0; i < included.length; i += size) {
    const list = included.slice(i, i + size);
    out.push({
      list,
      delivered: list.reduce((s, h) => s + h.amount, 0n),
      gas: base + marginal * BigInt(list.length),
    });
  }
  return out;
}

/**
 * Addresses that have ever RECEIVED this token, cached with a block cursor.
 *
 * Deliberately not `holders.mjs`. That tool bisects for the deploy block and
 * replays the whole Transfer ledger into balances, which is the right shape for
 * a report and the wrong shape for something that runs every five minutes. All
 * this needs is the address SET - the amount owed comes from the tracker itself,
 * one call per address - so it keeps a cursor and reads only what is new.
 *
 * First run on an established token is still a paged scan back to the token's
 * first block; after that it is one request per pass. The starting block is
 * found by bisection ONCE and then remembered.
 */
async function holderCandidates(ctx, L, state) {
  const key = `holders:${L.token.toLowerCase()}`;
  const saved = state[key] ?? {cursor: null, addrs: []};
  const set = new Set(saved.addrs);

  const latest = ctx.blockNumber;
  let from;
  if (saved.cursor) {
    from = BigInt(saved.cursor) + 1n;
  } else {
    from = await findFirstCodeBlock(L.token, latest);
    if (from === null) {
      from = latest > 500_000n ? latest - 500_000n : 0n;
      ctx.warn(`${L.token}: no archive depth, holder scan starts at ${from} and may be incomplete`);
    }
  }
  if (from > latest) return {list: [...set], truncated: false, total: set.size};

  for (let s = from; s <= latest; s += MAX_LOG_SPAN) {
    const e = s + MAX_LOG_SPAN - 1n > latest ? latest : s + MAX_LOG_SPAN - 1n;
    const logs = await rpc("eth_getLogs", [{
      address: L.token, topics: [TRANSFER_TOPIC], fromBlock: hexq(s), toBlock: hexq(e),
    }]);
    for (const lg of logs) {
      const to = "0x" + lg.topics[2].slice(26).toLowerCase();
      if (to === ZERO) continue;
      set.add(to);
    }
  }

  // Never the pool, the protocol contracts or the burn address: the tracker
  // excludes them, so asking what they are owed is a wasted call per pass.
  for (const skip of [L.pool, L.processor, L.tracker, L.locker, L.token,
    "0x000000000000000000000000000000000000dead"]) {
    if (skip) set.delete(skip.toLowerCase());
  }

  // Insertion order, which is order of first receipt: the Set was seeded from
  // the cached list and then extended block by block. The cap therefore keeps
  // the OLDEST recipients, which has nothing to do with who is owed the most.
  // Sorting by amount is not available here - the amounts come from one call
  // per address, which is the cost the cap exists to bound - so the honest move
  // is to say which order it is rather than to imply a ranking.
  const all = [...set];
  state[key] = {cursor: String(latest), addrs: all};
  const truncated = all.length > ctx.maxHolders;
  return {list: truncated ? all.slice(0, ctx.maxHolders) : all, truncated, total: all.length};
}

/** First block at which an address has code, by bisection (~25 calls). */
async function findFirstCodeBlock(address, latest) {
  const has = async (bn) => {
    const c = await rpc("eth_getCode", [address, hexq(bn)]);
    return c && c !== "0x";
  };
  try {
    if (await has(0n)) return 0n;
  } catch {
    return null; // no archive access
  }
  let lo = 0n, hi = latest;
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    try {
      if (await has(mid)) hi = mid;
      else lo = mid + 1n;
    } catch {
      return null;
    }
  }
  return lo;
}

// ------------------------------------------------------------------ send ----

/**
 * The wallet flags for `cast`, plus a redacted copy for anything printed.
 * Same shape as supply-buy.mjs: the key value appears in the first and never in
 * the second, and it is only ever read from an env var by NAME.
 */
function walletFlags(ctx) {
  if (ctx.account) return {real: ["--account", ctx.account], shown: ["--account", ctx.account]};
  if (ctx.keyEnv) {
    const v = process.env[ctx.keyEnv];
    return {real: v ? ["--private-key", v] : null, shown: ["--private-key", `"$${ctx.keyEnv}"`]};
  }
  return {real: null, shown: ["--account", "<KEYSTORE-NAME>"]};
}

/**
 * One `cast send`, with raw calldata where cast expects a signature.
 *
 * That is a supported form, not a shortcut: `cast send [TO] [SIG] [ARGS]` treats
 * a 0x-prefixed SIG as complete calldata. Checked read-only before relying on
 * it - `cast call <processor> 0xe9c4a3ac --rpc-url $ARC_RPC_URL` returns `0x`
 * rather than an argument error. It matters here because
 * `distributeDividend(address[])` would otherwise need its address array
 * re-encoded as a cast argument string, and the encoder in this file has
 * already built the exact bytes the simulation was run against. Sending
 * anything other than the bytes that were simulated is how a dry run stops
 * meaning anything.
 */
function castSend(to, calldata, ctx, label) {
  const flags = walletFlags(ctx);
  if (!flags.real) throw new Error(`${label}: no key source. Pass --account NAME or --key ENVVAR.`);
  const args = ["send", to, calldata, "--rpc-url", RPCS[0], ...flags.real, "--json"];
  // `"$ARC_RPC_URL"`, not the URL. A keyed endpoint carries its credential in the
  // path, and this line is printed on every send - so an armed keeper was writing
  // the RPC key into its own logs beside a private key it had been careful to
  // redact. Symmetric with flags.shown now: both secrets print as the variable
  // that holds them, which also keeps the line copy-pasteable for an operator
  // whose environment has them set.
  const shown = ["send", to, calldata, "--rpc-url", '"$ARC_RPC_URL"', ...flags.shown, "--json"];
  // stderr under --json. `pass` promises that nothing but JSON reaches stdout in
  // that mode, and this line runs BEFORE the JSON document is written, so a
  // console.log here would put a bare `cast send ...` in front of it and make
  // the flag decorative. It is also the one line printed on the sending path,
  // which is the last place to discover the output does not parse.
  const line = `    cast ${shown.join(" ")}`;
  if (ctx.json) process.stderr.write(line + "\n");
  else console.log(line);
  const res = spawnSync("cast", args, {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  if (res.error) throw new Error(`${label}: could not run cast: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`${label}: cast exited ${res.status}: ${String(res.stderr).slice(0, 400)}`);
  let receipt;
  try {
    receipt = JSON.parse(res.stdout);
  } catch {
    throw new Error(`${label}: cast did not return a receipt`);
  }
  if (receipt.status && BigInt(receipt.status) !== 1n) {
    throw new Error(`${label}: transaction reverted (${receipt.transactionHash})`);
  }
  return receipt;
}

// ---------------------------------------------------------------- report ----

const VERDICT_TAG = {
  CALL: "CALL   ",
  "CALL-SIZED": "CALL*  ",
  "CALL-AT-A-LOSS": "CALL-  ",
  SKIP: "skip   ",
  BLOCKED: "BLOCKED",
  ABSENT: "ABSENT ",
  UNKNOWN: "???    ",
};

function printLaunch(L, decisions, ctx) {
  console.log("");
  console.log(`  ${L.token}  ${L.symbol ? "$" + L.symbol : ""}`);
  const bits = [];
  if (L.pool) bits.push(`pool ${L.pool.slice(0, 10)}…`);
  if (L.processor) bits.push(`processor ${L.processor.slice(0, 10)}…`);
  if (L.tracker) bits.push(`tracker ${L.tracker.slice(0, 10)}…`);
  bits.push(L.locker ? `locker ${L.locker.slice(0, 10)}…` : "locker NOT CONFIGURED");
  console.log(`    ${bits.join("  ")}`);
  if (L.code.clone) console.log(`    token implementation ${L.code.impl}  (${L.code.bytes} bytes)`);
  for (const n of L.notes) console.log(`    note: ${n}`);

  for (const d of decisions) {
    console.log("");
    // 36 = 4 indent + 7 verdict tag + 2 + 22 crank column + 1.
    console.log(`    ${VERDICT_TAG[d.verdict] ?? d.verdict}  ${d.crank.padEnd(22)} ${wrap(d.why, 36)}`);
    if (d.note) console.log(`             ${wrap(d.note, 13)}`);
    if (d.detail) console.log(`             ${wrap(d.detail, 13)}`);
    // The exact transaction, so a human can run it by hand without --send.
    // Calldata is shown whole: a truncated blob is not something anyone can
    // paste, and the point of printing it is that it can be pasted.
    if (d.verdict.startsWith("CALL")) {
      if (d.batches) {
        for (const b of d.batches) {
          console.log(`             cast send ${d.target} ${b.calldata}   # ${b.holders} holder(s)`);
        }
      } else if (d.calldata) {
        console.log(`             cast send ${d.target} ${d.calldata}`);
      }
    }
  }
}

function wrap(text, indent) {
  const width = 92 - indent;
  const words = String(text).split(" ");
  const lines = [];
  let line = "";
  for (const w of words) {
    if (line.length + w.length + 1 > width) {
      lines.push(line);
      line = w;
    } else line = line ? line + " " + w : w;
  }
  if (line) lines.push(line);
  return lines.join("\n" + " ".repeat(indent));
}

// ------------------------------------------------------------------ pass ----

// ------------------------------------------------------------ crank: bond ---

/**
 * `bond(token)` - latch a launch as graduated once it has crossed its bond tick.
 *
 * THIS CRANK WAS MISSING, and its absence is the bug it exists to fix. ARGUS
 * crossed its bond tick and sat at 98% on the board indefinitely, because
 * `bond()` is permissionless and NOTHING WAS CALLING IT. `bondable()` returned
 * true and `launches().bonded` stayed false: the chain was ready and no one
 * asked.
 *
 * It is unlike the other four cranks in a way that changes how it is judged.
 * swapBack, dispatch, collect and distribute all move money, so each is gated on
 * a value-to-gas ratio and correctly declines when it would destroy value.
 * `bond()` moves NOTHING - it sets one bool and emits `Bonded`. The LP position
 * was minted into the locker at launch, so there is no migration of funds here,
 * only of status.
 *
 * So there is no ratio to clear and no threshold to wait for. Its value is that
 * every reader of the chain - the board, the indexer, an explorer - stops
 * describing a graduated token as still boarding. A crank whose only product is
 * a correct state cannot be justified in dollars, and gating it on dollars is
 * how it never runs. It is called whenever it is callable, for gas.
 */
async function evalBond(ctx, L) {
  const d = {crank: "bond()", target: L.portal, verdict: "SKIP", why: ""};
  if (!L.portal) {
    d.verdict = "UNKNOWN";
    d.why = "no portal configured for this launch, so graduation cannot be latched";
    d.note = 'add a "portal" key to the config entry';
    return d;
  }
  const arg = L.token.slice(2).toLowerCase().padStart(64, "0");
  d.calldata = SEL_BOND + arg;

  const code = await loadCode(L.portal);
  if (!codeHasSelector(code, SEL_BOND)) {
    // An EOA portal, or a pre-bond build. Neither is a fault in THIS launch.
    d.verdict = "ABSENT";
    d.why = `portal ${L.portal.slice(0, 10)}… has no bond(address) selector`;
    return d;
  }

  const able = await tryCall(L.portal, SEL_BONDABLE + arg, ctx.from);
  if (!able.ok) {
    d.verdict = "UNKNOWN";
    d.why = "bondable() reverted, so whether this launch has graduated cannot be read";
    return d;
  }
  if (word(able.ret, 0) !== 1n) {
    d.why = "has not crossed its bond tick yet";
    return d;
  }

  // bondable() true and bond() reverting means ALREADY bonded, which is the
  // ordinary steady state for a graduated token and not a fault.
  const sim = await tryCall(L.portal, d.calldata, ctx.from);
  if (!sim.ok) {
    const r = describeRevert(sim.data);
    d.revert = r.label;
    Object.assign(d, verdictForRevert(r));
    d.why = `${r.label}${r.say ? ` - ${r.say}` : ""}`;
    return d;
  }

  const est = await tryEstimateGas(L.portal, d.calldata, ctx.from);
  d.gas = est.ok ? est.gas : null;
  d.cost = est.ok ? est.gas * ctx.gasPrice : null;

  d.verdict = "CALL";
  d.why =
    "has crossed its bond tick and is NOT yet latched as graduated" +
    (d.cost === null ? "; gas could not be estimated" : `, for ${fmtUsd(d.cost)} of gas (${fmtGas(est.gas)} gas)`);
  d.note =
    "pays the caller nothing and moves no funds: it sets one bool so every reader stops " +
    "calling a graduated token still boarding. Deliberately NOT gated on a value ratio.";
  return d;
}

async function evaluateLaunch(ctx, entry, state) {
  const L = await resolveLaunch(entry, ctx, state);

  // One code read per contract, reused by every capability question below.
  const [tokenCode, procCode, trackerCode, lockerCode] = await Promise.all([
    loadCode(L.token),
    L.processor ? loadCode(L.processor) : Promise.resolve(null),
    L.tracker ? loadCode(L.tracker) : Promise.resolve(null),
    L.locker ? loadCode(L.locker) : Promise.resolve(null),
  ]);
  L.code = {
    ...tokenCode,
    hasSwapBack:
      codeHasSelector(tokenCode, SEL.swapBack) ||
      codeHasSelector(tokenCode, SEL.swapBackSized) ||
      codeHasSelector(tokenCode, SEL.liquidateLegacy) ||
      codeHasSelector(tokenCode, SEL.liquidateLegacySized),
    // Which name this deployment actually answers to. The crank is called
    // through this rather than through SEL.swapBack, so a pre-rename token is
    // driven instead of being reported broken.
    swapBackSelector: codeHasSelector(tokenCode, SEL.swapBack)
      ? SEL.swapBack
      : codeHasSelector(tokenCode, SEL.liquidateLegacy)
        ? SEL.liquidateLegacy
        : null,
    swapBackIsLegacy:
      !codeHasSelector(tokenCode, SEL.swapBack) && codeHasSelector(tokenCode, SEL.liquidateLegacy),
  };
  L.procCode = {
    ...(procCode ?? {bytes: 0}),
    hasDispatch: codeHasSelector(procCode, SEL.dispatch),
    hasExecuteBurn: codeHasSelector(procCode, SEL.executeBurn),
    // The legacy build reverts NothingToDispatch on empty buckets where the
    // current source returns quietly. Carrying that selector is the tell.
    revertsOnEmptyDispatch: codeHasSelector(procCode, sig4("NothingToDispatch()")),
  };
  // Does this build PARK the creator's slice instead of pushing it?
  //
  // Read off the CODE rather than probed with a call, because the obvious probe
  // is wrong: `claimable(creatorWallet)` reads zero on a claim-based launch that
  // has not dispatched yet, and zero is what a push-based launch reports
  // forever. The two are indistinguishable by state at the moment it matters
  // most - a launch that has just opened.
  //
  // `CreatorFeeAccrued` exists only on the parking build and is emitted on every
  // dispatch there, so its topic is a positive tell that does not wait on any
  // money having moved. PUSH32, not PUSH4: a topic is emitted rather than
  // dispatched on, so codeHasSelector would find nothing and read as "no".
  L.parksCreatorSlice = codeHasTopic(
    procCode,
    topic0("CreatorFeeAccrued(address,uint256,uint256)")
  );
  L.trackerCode = {
    ...(trackerCode ?? {bytes: 0}),
    hasDistribute: codeHasSelector(trackerCode, SEL.distributeDividend),
  };
  L.lockerCode = {...(lockerCode ?? {bytes: 0}), hasCollect: codeHasSelector(lockerCode, SEL.collect)};

  // Per launch, not on ctx: a value carried over from the previous tracker
  // would size this one's batches against the wrong contract's limit.
  const mb = L.tracker ? await tryCall(L.tracker, SEL.maxBatch) : {ok: false};
  L.maxBatch = mb.ok ? word(mb.ret, 0) : DEFAULT_MAX_BATCH;
  L.maxBatchSource = mb.ok ? "MAX_BATCH()" : "default";

  const decisions = [
    await evalSwapBack(ctx, L),
    await evalDispatch(ctx, L),
    await evalCollect(ctx, L),
    await evalDistribute(ctx, L, state),
    await evalBond(ctx, L),
  ];

  // Two cheap reads that are not cranks but sharpen the "genuinely broken"
  // column, so they are stated once per launch rather than becoming a fifth row.
  if (L.processor) {
    const u = await tryCall(L.processor, SEL.untrackedNative18);
    if (u.ok && word(u.ret, 0) > 0n) {
      L.notes.push(`processor holds ${fmtUsd(word(u.ret, 0))} that no bucket and no parked payout accounts for`);
    }
  }
  const dd = decisions.find((d) => d.tracker);
  if (dd && dd.tracker.unfunded > 0n) {
    L.notes.push(`tracker is UNFUNDED by ${fmtUsd(dd.tracker.unfunded)}: it owes more than it holds. Investigate.`);
  }

  return {L, decisions};
}

async function pass(ctx, launches, state) {
  rpcCalls = 0; // the report says "this pass", so the counter has to mean it
  ctx.blockNumber = BigInt(await rpc("eth_blockNumber", []));
  ctx.gasPrice = BigInt(await rpc("eth_gasPrice", []));
  ctx.gasPriceGwei = (Number(ctx.gasPrice) / 1e9).toFixed(2);
  const blk = await rpc("eth_getBlockByNumber", [hexq(ctx.blockNumber), false]);
  ctx.blockGasLimit = BigInt(blk.gasLimit);

  const perMillion = ctx.gasPrice * 1_000_000n;
  // Nothing but JSON may reach stdout in --json mode, or the output is not
  // parseable and the flag is decorative.
  if (!ctx.json) {
    console.log("");
    console.log(`  ARK KEEPER   block ${ctx.blockNumber}   gas ${ctx.gasPriceGwei} gwei ` +
      `(${fmtUsd(perMillion, 4)} per 1M gas, and gas is USDC)`);
    console.log(`  ${safeUrl(RPCS[rpcIdx % RPCS.length])}   ${launches.length} launch(es)   ` +
      (ctx.send ? "SEND ARMED" : "DRY RUN, nothing will be sent"));
    console.log(`  a crank that pays nothing must move at least ${ctx.minRatio}x its own gas cost (--min-ratio)`);
  }

  const results = [];
  for (const entry of launches) {
    const r = await evaluateLaunch(ctx, entry, state);
    results.push(r);
    if (!ctx.json) printLaunch(r.L, r.decisions, ctx);
  }

  if (!ctx.json) printSummary(results, ctx);

  if (ctx.send) {
    if (!ctx.json) {
      console.log("  SENDING. Only CALL and CALL-SIZED go out.");
      // Say what this flag does NOT do. The decisions above were simulated over
      // the preceding hundred-odd RPC calls and are not re-checked immediately
      // before broadcast, unlike supply-buy.mjs, which re-quotes per wallet
      // because a stale buy size is a real loss. Here a stale decision is
      // mostly wasted gas - dispatch no-ops on drained buckets, a holder with
      // nothing pending is skipped inside the batch - but it is wasted gas, and
      // a swap-back whose pot moved could revert outright.
      console.log("  Decisions were simulated over this pass, not re-checked at broadcast time.");
    }
    // CALL-AT-A-LOSS is deliberately NOT sent. It means the crank is worth doing
    // for the protocol but does not pay for itself at this gas price, which is a
    // spending decision and not one an unattended loop should make. It is
    // printed above with its exact `cast send` line for a human to run.
    for (const {L, decisions} of results) {
      for (const d of decisions) {
        if (d.verdict !== "CALL" && d.verdict !== "CALL-SIZED") continue;
        // --only narrows what an ARMED keeper may send. Arming is all-or-nothing
        // otherwise, and the four cranks are not equally consequential: bond()
        // sets a bool for $0.0009, while swapBack() sells the tax accumulator
        // and collect() harvests the position. Someone who wants graduation
        // latched automatically should not have to also hand a bot standing
        // permission to sell. The dry-run report is unaffected: everything is
        // still evaluated and printed, and a skipped crank says why.
        if (ctx.only && !ctx.only.has(d.crank.replace(/\(.*/, ""))) {
          console.log(`  skipping ${d.crank} for ${L.token}: not in --only`);
          continue;
        }
        if (!d.target) continue;
        if (d.batches) {
          for (const b of d.batches) castSend(d.target, b.calldata, ctx, `${L.token} ${d.crank}`);
        } else if (d.calldata) {
          castSend(d.target, d.calldata, ctx, `${L.token} ${d.crank}`);
        }
      }
    }
  }
  return results;
}

function printSummary(results, ctx) {
  const all = results.flatMap((r) => r.decisions.map((d) => ({...d, token: r.L.token})));
  const calls = all.filter((d) => d.verdict.startsWith("CALL"));
  const blocked = all.filter((d) => d.verdict === "BLOCKED");
  const absent = all.filter((d) => d.verdict === "ABSENT");
  const unknown = all.filter((d) => d.verdict === "UNKNOWN");

  const spend = calls.reduce((s, d) => s + (d.cost ?? 0n), 0n);
  const earn = calls.reduce((s, d) => s + (d.reward ?? 0n), 0n);
  const moved = calls.reduce((s, d) => s + (d.value ?? 0n), 0n);

  console.log("");
  console.log("  " + "-".repeat(92));
  if (calls.length === 0) {
    console.log("  Nothing is worth calling this pass. That is a result, not a failure:");
    console.log("  the reason for every skip is above, and none of them cost anything to reach.");
  } else {
    console.log(`  ${calls.length} call(s) worth making this pass. They move ${fmtUsd(moved)} of protocol value,`);
    console.log(`  cost ${fmtUsd(spend)} in gas and pay this keeper ${fmtUsd(earn)} back ` +
      `(net ${fmtUsd(earn - spend)} to whoever funds it).`);
  }
  if (blocked.length) {
    console.log("");
    console.log(`  ${blocked.length} BLOCKED - a call that should work and does not:`);
    for (const d of blocked) console.log(`    ${d.token.slice(0, 10)}…  ${d.crank}  ${d.revert ?? ""}`);
  }
  if (absent.length) {
    console.log("");
    console.log(`  ${absent.length} ABSENT - the deployed build has no selector this tool can call for that crank.`);
    console.log("  Deployment drift, not a runtime fault: no keeper tick fixes it, and an older build");
    console.log("  may still expose the same behaviour under a name this tool does not know.");
  }
  if (unknown.length) {
    console.log("");
    console.log(`  ${unknown.length} not evaluated (missing config or an unexplained result). Listed above.`);
  }
  console.log("");
  console.log(`  ${rpcCalls} RPC calls this pass.`);
  console.log("");
}

// ------------------------------------------------------------------ main ----

function usage() {
  console.error(`
The Ark keeper. Decides which permissionless cranks are worth calling, and why.

  node tools/sweep.mjs [options]

  --config PATH     launch list (default tools/watch.config.json)
  --token 0x..      evaluate one token instead; the parts are read off it
  --locker 0x..     fee locker for --token (nothing on chain points at it)
  --portals 0x..,0x..  every Portal to crank, newest first. Default $ARK_PORTALS.
                    A Portal cannot be replaced, so a second one runs beside the
                    first and BOTH need cranking; naming only one leaves the
                    other's tokens uncranked without erroring.
  --portal 0x..     one Portal. Also the Portal for --token, to read the locker
                    off PartsDeployed. Default $ARK_PORTAL.
  --rpc URL         endpoint. Default $ARC_RPC_URL, then the public fallbacks.
  --from 0x..       address the simulation runs as (default a neutral EOA)
  --min-ratio N     an unpaid crank must move N x its gas cost (default 10)
  --max-holders N   cap on the dividend candidate set (default 500)
  --no-holders      skip the dividend holder scan entirely
  --state PATH      cursor/cache file (default .sweep-state.json)
  --only a,b        when ARMED, send only these cranks. Names are the bare
                    function: swapBack, dispatch, collect, distributeDividend,
                    bond. Everything is still evaluated and reported; this only
                    narrows what may be BROADCAST. No effect on a dry run.
  --loop            keep passing (default: one pass, then exit)
  --interval SEC    seconds between passes with --loop (default 300)
  --json            machine-readable
  --selectors       print every selector this tool derives, and exit
  --send            ACTUALLY SEND the calls marked CALL. Needs a key source.
  --account NAME    foundry keystore name for --send
  --key ENVVAR      NAME of an env var holding the key. Never printed.

Dry run is the default and sends nothing. --send executes CALL and CALL-SIZED
only; CALL-AT-A-LOSS is a spending decision and is left to a human.
`.trim());
}

async function main() {
  keccakSelfTest();
  assertScannableSelectors();

  const args = process.argv.slice(2);
  const has = (n) => args.includes(n);
  const flag = (n, d) => {
    const i = args.indexOf(n);
    return i >= 0 && args[i + 1] ? args[i + 1] : d;
  };
  if (has("--help") || has("-h")) return usage();

  // Every selector this tool uses, printed so it can be checked against the
  // chain: `cast sig 'swapBack()'`, or the node's own web3_sha3. A local hash
  // function is only as trustworthy as the last time somebody diffed it.
  if (has("--selectors")) {
    for (const [k, s] of Object.entries(SEL)) console.log(`${s}  ${FN[k]}`);
    for (const [s, e] of Object.entries(ERRORS)) console.log(`${s}  ${e.sig}`);
    console.log(`${SEL_ERROR_STRING}  Error(string)`);
    console.log(`${SEL_PANIC}  Panic(uint256)`);
    console.log(`${TRANSFER_TOPIC}  Transfer(address,address,uint256)`);
    console.log(`${PARTS_DEPLOYED_TOPIC}  PartsDeployed(address,address,address,address)`);
    return;
  }

  const rpcFlag = flag("--rpc", process.env.ARC_RPC_URL || null);
  RPCS = [...new Set([rpcFlag, ...FALLBACK_RPCS].filter(Boolean))];

  const cfgPath = flag("--config", "tools/watch.config.json");
  // A LIST OF PORTALS, not one, and this is the line that has already cost this
  // pad an outage. A Portal has no owner and no upgrade path, so shipping a fix
  // means deploying a second one beside the first while the first keeps holding
  // its launches' lockers and its tokens keep trading. Pointed at one Portal, a
  // keeper stops cranking every token on the other, and it does so SILENTLY - no
  // error, no empty result, just a keeper doing nothing. That exact failure
  // happened here: when ARGUS would not bond, one of the causes was the Railway
  // keeper aimed at the retired pad.
  //
  // --portals wins over $ARK_PORTALS wins over the singular forms wins over the
  // config key, and any one of them is enough alone: a keeper pointed at Portals
  // needs no token list at all.
  const list = (v) =>
    String(v ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^0x[0-9a-fA-F]{40}$/.test(s));
  // `||` rather than `??`, so an env var set to the empty string falls through
  // to the next source instead of being taken as an answer of "no Portals".
  let portalsToWatch = list(
    flag("--portals", null) ||
      process.env.ARK_PORTALS ||
      flag("--portal", null) ||
      process.env.ARK_PORTAL ||
      ""
  );
  let launches = [];
  if (has("--token")) {
    launches = [{token: flag("--token", ""), locker: flag("--locker", null), portal: flag("--portal", null)}];
  } else if (fs.existsSync(cfgPath)) {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    launches = cfg.tokens ?? [];
    if (cfg.rpc && !rpcFlag) RPCS = [...new Set([cfg.rpc, ...RPCS])];
    // `portals` is the plural config key; `portal` stays readable so an existing
    // watch.config.json keeps working unchanged.
    if (portalsToWatch.length === 0) {
      portalsToWatch = list((cfg.portals ?? []).join(",") || cfg.portal);
    }
  }
  // Deduped case-insensitively: the same Portal twice is the same launches
  // twice, which would double every crank this run evaluates.
  portalsToWatch = portalsToWatch.filter(
    (p, i, a) => a.findIndex((q) => q.toLowerCase() === p.toLowerCase()) === i
  );

  // Ask EVERY Portal what it has launched, and MERGE. Discovery adds rather than
  // replaces, so a config entry for a token no Portal knows about (an older
  // deploy, a hand-added token) keeps working, while anything a Portal reports
  // arrives complete with its locker. `discoverViaPortal` stamps its own address
  // onto each entry it returns, so a token found on the older Portal keeps
  // cranking against the older Portal - which is what makes this correct rather
  // than merely non-crashing, since `bond()` is called ON the Portal that
  // launched the token.
  for (const portal of portalsToWatch) {
    const found = await discoverViaPortal(portal);
    const known = new Set(launches.map((l) => String(l.token).toLowerCase()));
    const added = found.filter((l) => !known.has(l.token.toLowerCase()));
    launches = [...launches, ...added];
    console.log(
      `  portal ${portal.slice(0, 10)}… reports ${found.length} launch(es), ${added.length} new to this run`
    );
  }
  if (launches.length === 0) {
    if (portalsToWatch.length > 0) {
      // Not an error. Portals that have launched nothing are the normal state of
      // a new pad, and a keeper should wait rather than exit and crash-loop.
      console.log(
        `  ${portalsToWatch.length} portal(s) have launched nothing yet. Nothing to crank.`
      );
      return;
    }
    console.error(`No launches. Pass --token 0x.., or point --config at a file with a "tokens" array.`);
    console.error(`(${cfgPath} ${fs.existsSync(cfgPath) ? "has none" : "does not exist"})`);
    process.exit(1);
  }

  const ctx = {
    from: flag("--from", SIM_FROM),
    minRatio: BigInt(flag("--min-ratio", "10")),
    maxHolders: Number(flag("--max-holders", "500")),
    noHolders: has("--no-holders"),
    json: has("--json"),
    send: has("--send"),
    // A Set of bare crank names, or null for "all of them". Parsed here rather
    // than in the loop so a typo is caught once, at startup, instead of silently
    // matching nothing and sending nothing for a week.
    only: (() => {
      const raw = flag("--only", null);
      if (raw === null) return null;
      const known = new Set(["swapBack", "dispatch", "collect", "distributeDividend", "bond"]);
      const want = raw.split(",").map((x) => x.trim()).filter(Boolean);
      const bad = want.filter((x) => !known.has(x));
      if (bad.length) {
        console.error(`--only: unknown crank(s) ${bad.join(", ")}. Known: ${[...known].join(", ")}`);
        process.exit(1);
      }
      return new Set(want);
    })(),
    account: flag("--account", null),
    keyEnv: flag("--key", null),
    // stderr, so a warning never lands inside --json output.
    warn: (m) => process.stderr.write(`    WARN  ${m}
`),
  };

  // The send gate. Two independent conditions, both explicit, because the cost
  // of getting this wrong is real money moving without anyone asking for it.
  if (ctx.send) {
    if (!ctx.account && !ctx.keyEnv) {
      console.error("--send needs a key source: --account <keystore> or --key <ENVVAR>. Refusing.");
      process.exit(1);
    }
    if (ctx.keyEnv && !process.env[ctx.keyEnv]) {
      console.error(`--send: env var ${ctx.keyEnv} is not set. Refusing.`);
      process.exit(1);
    }
    const net = await rpc("eth_chainId", []);
    if (BigInt(net) !== BigInt(CHAIN_ID)) {
      console.error(`--send: endpoint is chain ${BigInt(net)}, expected ${CHAIN_ID}. Refusing.`);
      process.exit(1);
    }
  }

  const statePath = flag("--state", ".sweep-state.json");
  const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : {};

  const interval = Number(flag("--interval", "300"));
  for (;;) {
    let results = null;
    try {
      results = await pass(ctx, launches, state);
      fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
    } catch (e) {
      // A transport failure is not a verdict. Never let one be printed as one,
      // and in --loop never let one end the keeper.
      process.stderr.write(`  RPC FAILURE: ${String(e.message).slice(0, 160)}
`);
      if (!has("--loop")) process.exit(2);
    }
    if (ctx.json && results) {
      console.log(JSON.stringify(results.map(({L, decisions}) => ({
        token: L.token, symbol: L.symbol, pool: L.pool, processor: L.processor,
        tracker: L.tracker, locker: L.locker, implementation: L.code.impl,
        decisions: decisions.map((d) => ({
          crank: d.crank, target: d.target, verdict: d.verdict, why: d.why, note: d.note ?? null,
          fault: d.fault ?? null, revert: d.revert ?? null,
          gas: d.gas?.toString() ?? null, costWei: d.cost?.toString() ?? null,
          valueWei: d.value?.toString() ?? null, rewardWei: d.reward?.toString() ?? null,
          netWei: d.net?.toString() ?? null,
          potTokens: d.potTokens?.toString() ?? null, potValueWei: d.potValue?.toString() ?? null,
          breakEvenGas: d.breakEvenGas?.toString() ?? null,
          sizedMaxTokens: d.sizedMax?.toString() ?? null,
          calldata: d.calldata ?? null,
          // `projectedWei` is what withdrawableDividendOf says is owed and
          // `deliveredWei` is what the simulated batch actually pays. They are
          // both here because a consumer that only sees the second one cannot
          // tell a healthy launch from one whose payouts are all being refused.
          projectedWei: d.projected?.toString() ?? null,
          skippedPayouts: d.skippedHolders ?? null,
          batches: d.batches?.map((b) => ({holders: b.holders, deliveredWei: b.delivered.toString(),
            projectedWei: b.projected.toString(), skipped: b.skipped,
            gas: b.gas.toString(), calldata: b.calldata})) ?? null,
        })),
      })), null, 2));
    }
    if (!has("--loop")) break;
    await sleep(interval * 1000);
  }
}

main().catch((e) => {
  console.error("\n" + String(e.message ?? e));
  process.exit(1);
});
