#!/usr/bin/env node
/**
 * Is one person standing behind many of this token's wallets?
 *
 *   node tools/cluster.mjs <token> [--rpc URL] [--min-share PCT] [--top N]
 *                          [--min-cluster-share PCT] [--fanout N] [--json]
 *                          [--no-cache] [--cache-dir DIR] [--funding-from BLOCK]
 *
 * READ ONLY. This tool signs nothing, holds no key and opens no keystore.
 *
 * WHAT IT ANSWERS. A block explorer will show you a holder list, and a holder
 * list is exactly the wrong shape for the question a buyer is actually asking.
 * Twelve wallets at 2% each look like twelve people and read as healthy
 * distribution. If one wallet funded all twelve, that is one person holding 24%
 * and the holder list is actively misleading. The number that matters is the
 * COMBINED share behind a common funder, and nothing on chain publishes it.
 *
 * HOW. Three passes, each cheap for the thing it is good at:
 *
 *   1. Replay the token's Transfer logs to nominate every address that has ever
 *      touched it, then read exact balances with a live `balanceOf` through
 *      Multicall3. Same split as ark-web/app/api/holders/route.ts: the logs
 *      nominate, the chain decides. A missed log costs a candidate; it can never
 *      corrupt a number.
 *   2. For each holder, find the EARLIEST inbound USDC transfer. On Arc, USDC is
 *      the gas token, so that transfer is the wallet's birth: before it, the
 *      address could not pay for anything. Whoever sent it is the funder.
 *   3. Group holders by common funder, subtract the addresses that fund people
 *      for a living, and rank what is left by combined share of supply.
 *
 * ============================ THE TWO TRAPS ================================
 *
 * TRAP 1: WHERE ARC'S NATIVE TRANSFERS ACTUALLY EMIT.
 *
 * Funding a wallet on Arc is usually a NATIVE send, not an ERC-20 `transfer()`.
 * It is easy to believe those land on the 6-decimal ERC-20 view at 0x3600, and
 * a scan of that address alone looks like it is working: it returns real logs,
 * finds real funders, prints a real table.
 *
 * It is wrong. Native sends emit under EIP-7708 from the pseudo-address
 * 0xffff...fffe, and 0x3600 mirrors only the subset that went through the
 * ERC-20 entry point. Measured on this chain, at 10,000-block windows:
 *
 *     block         pseudo   0x3600   in both   pseudo-only   0x3600-only
 *     4,600,000         14       11        11             3             0
 *     4,608,426         56       21        21            35             0
 *     8,000,000         23       23        23             0             0
 *    12,000,000         60       12        12            48             0
 *    16,000,000        652      440       440           212             0
 *
 * The pseudo-address is a strict SUPERSET in every window sampled, and at
 * ARCANINE's launch block it carried 35 of 56 events that 0x3600 never saw. A
 * 0x3600-only scan would have found no funder for most wallets and reported the
 * token clean. That is the worst failure this tool has: a false NEGATIVE that
 * reads as a clean bill of health.
 *
 * So both addresses are scanned, as an `address` array, which the node accepts
 * in one call at no extra cost. The two emitters carry the SAME event at
 * different scale, native being 18dp and the 0x3600 view 6dp at exactly 1e12,
 * so values are normalised to 6dp and the pair is deduplicated.
 *
 * TRAP 2: CALLING A BRIDGE A SYBIL.
 *
 * The naive version of this tool groups by funder and stops. Every wallet a
 * bridge, exchange or faucet ever paid lands in one enormous "cluster", the tool
 * announces that 60% of an honest token is one person, and a real project gets
 * accused of something it did not do. A false accusation is a real harm, and it
 * is the failure mode this file spends the most code avoiding:
 *
 *   - CODE. A funder with bytecode is a router, bridge, pool or contract wallet.
 *     Not a person.
 *   - FAN-OUT. A funder is scanned for how many DISTINCT addresses it paid,
 *     chain-wide, in a window around the funding events. Infrastructure pays
 *     hundreds; a person funding alts pays a handful.
 *   - NONCE AT FUNDING TIME. Read at the block of the funding, not today, so a
 *     wallet that got busy years later is not retroactively called a bridge.
 *     Reported as evidence, never used alone to convict.
 *   - The known protocol addresses, the pool, the token, and zero.
 *
 * And the ranking is by COMBINED SUPPLY SHARE, never by wallet count. Ten dust
 * wallets sharing a funder are noise. Three wallets holding 25% are the finding.
 *
 * ================================= COST ====================================
 *
 * Measured on ARCANINE, 1,796 holders over 13.7M blocks of history: about 4,200
 * RPC calls and ten minutes cold, about half that warm. Two thirds of it is the
 * funding scan, and that is the shape of the question rather than a slow
 * implementation: "the FIRST inbound transfer" means from block zero, and Arc
 * caps eth_getLogs at 10,000 blocks, so the floor is roughly 1,800 requests. The
 * topic-array trick keeps that from being multiplied by the holder count; the
 * cache keeps the transfer half from being paid twice.
 *
 * ================================ HONESTY ==================================
 *
 * "Funded by the same address" is EVIDENCE, not proof of one owner. An OTC desk
 * pays many buyers; a market maker funds its own venues; a friend group splits a
 * bridge transfer. The output says so on every run rather than in a footnote,
 * and it reports how much of the holder set it actually resolved, so an
 * incomplete scan can never be read as a clean one.
 */

import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

// Multicall3's aggregate3 codec, reused rather than rewritten. viem is the right
// tool for this and is NOT resolvable from contracts-ark (it lives in
// ark-web/node_modules, and this directory has no package.json), so the choice
// is between importing the encoder that already drives the whole /tokens index
// and hand-rolling a second one. Hand-rolling loses: aggregate3 nests a dynamic
// array of dynamic tuples, the offsets are exactly the thing that fails
// SILENTLY, and a wrong one returns 0x, which decodes to an empty holder table
// that looks identical to a token nobody holds. tools.test.mjs now covers these
// two functions, which it did not before this file existed.
import {encodeAggregate3, decodeAggregate3} from "./arc-tokens.mjs";
// Chain reads and formatting that supply-buy.mjs already got right, including
// finding the pool through the FACTORY rather than through a `mainPool()` only
// our own contracts have.
import {SEL, encAddr, fmtUsd6, findPool, readToken, setRpc} from "./supply-buy.mjs";

// --------------------------------------------------------------- constants --

const CHAIN_ID = 5042;

export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

/// EIP-7708. Native value transfers emit a Transfer log from this pseudo-address
/// at native 18dp scale. See TRAP 1: this is the superset, not 0x3600.
export const NATIVE_EMITTER = "0xfffffffffffffffffffffffffffffffffffffffe";
/// The 6-decimal ERC-20 view of the same balance.
export const USDC_ERC20 = "0x3600000000000000000000000000000000000000";
/// Native 18dp to the 6dp view. One balance, two scales.
export const USDC_SCALE = 1_000_000_000_000n;

/// Both emitters of a USDC movement, scanned together in one call.
export const USDC_EMITTERS = [NATIVE_EMITTER, USDC_ERC20];

export const ZERO = "0x0000000000000000000000000000000000000000";
export const DEAD = "0x000000000000000000000000000000000000dead";
export const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";

/// Arc's hard eth_getLogs cap. Exceeding it fails the whole request rather than
/// truncating the answer, so every scan here is paged at exactly this width.
export const MAX_LOG_SPAN = 10_000n;

/// Never a person. Grouping by any of these produces the giant fake cluster that
/// TRAP 2 is about, so they are removed before clustering rather than explained
/// away afterwards.
export const NEVER_A_FUNDER = new Set([
  ZERO,
  DEAD,
  NATIVE_EMITTER,
  USDC_ERC20,
  MULTICALL3,
  "0x53bf6b0684ec7ef91e1387da3d1a1769bc5a6f77", // SwapRouter02
  "0x49423aae94f2daeca4ffc10f68b249160382e596", // UniversalRouter
  "0x39654a85a4c05127f5fd6ed22caec077a0fb1377", // Uniswap NPM
]);

export const KNOWN_LABEL = {
  [ZERO]: "zero address",
  [DEAD]: "burn address",
  [NATIVE_EMITTER]: "native USDC log emitter",
  [USDC_ERC20]: "USDC (0x3600)",
  [MULTICALL3]: "Multicall3",
  "0x53bf6b0684ec7ef91e1387da3d1a1769bc5a6f77": "SwapRouter02",
  "0x49423aae94f2daeca4ffc10f68b249160382e596": "UniversalRouter",
  "0x39654a85a4c05127f5fd6ed22caec077a0fb1377": "Uniswap NPM",
};

/// Below this, in 6dp USDC, a transfer is not plausibly what put a wallet in
/// business. Ten cents pays for a great many transactions on Arc, so this is
/// deliberately far under any real funding; it is here to catch the spam-airdrop
/// dust that would otherwise read as a funding relationship between strangers.
export const DUST_USD6 = 100_000n; // $0.10

/// Arc's block time, for turning a block span into something a human can judge.
/// Approximate on purpose: it is used for the "about 3 minutes apart" gloss next
/// to an exact block span, never for a decision.
export const SECONDS_PER_BLOCK = 0.506;

export const DEFAULTS = {
  /// Smallest holding, as a percentage of total supply, that enters the funding
  /// analysis. Not a cost control: the topic filter takes thousands of addresses
  /// in one call, so the page count does not depend on how many holders are
  /// analysed. It exists so the report is about holdings that could matter.
  minSharePct: 0.01,
  /// Hard cap on analysed wallets, ordered by balance.
  top: 2500,
  /// A cluster below this combined share of supply is not reported. Ten dust
  /// wallets sharing a funder are noise.
  minClusterSharePct: 0.25,
  /// Distinct addresses a funder can pay, in the window around its funding
  /// events, before it is called infrastructure rather than a person.
  ///
  /// 100, and the number is measured rather than chosen. Across the funders
  /// behind ARCANINE's largest positions the separation was total: the one
  /// contract had paid 1,677 distinct addresses, and the EOAs had paid 1, 6 and
  /// 17. Nothing sat in between. The first default here was 25, which would have
  /// called that 17-payee wallet a bridge and deleted a real group from the
  /// report, and a deletion is the one error that leaves no trace in the output.
  fanOut: 100,
  /// Blocks either side of a funder's funding events that the fan-out scan
  /// reads. Centred on the events, not on head: a bridge that was busy then and
  /// is dormant now must still read as a bridge.
  fanOutWindow: 60_000n,
  /// Ceiling on pages the fan-out pass may spend in total. When hit, fan-out is
  /// reported as a LOWER BOUND and no funder is cleared on it.
  ///
  /// High enough that it is normally not reached, and that is the point. An
  /// under-measured fan-out UNDERCOUNTS, so it fails to exclude infrastructure,
  /// so the cheap setting is the one that reports a bridge as a person. The
  /// first default was 400 and it truncated on BOTH test tokens: every cluster
  /// printed "measurement incomplete", which is the tool saying it had not
  /// finished the check that stops it accusing the innocent. 28 funders on
  /// ARCANINE completed inside 2,000. This pass is the slowest part of a warm
  /// run and it is worth it.
  fanOutPages: 2500,
  /// Nonce at funding time above which a funder is flagged as a probable hot
  /// wallet. Evidence in the report, never a conviction on its own.
  hotNonce: 400,
  concurrency: 8,
};

// --------------------------------------------------------------------- rpc --

/// The public endpoints, in preference order. rpc.labsapis.com is deliberately
/// absent: it answers with malformed JSON.
/// arc-mainnet-rpc.baracat.meme removed 2026-09-12: 502 to every request. It was
/// FIRST here, so every run began by timing out against a dead host.
const DEFAULT_RPCS = ["https://rpc.arc-scan.org"];

/**
 * A private endpoint from contracts-ark/.env, if there is one.
 *
 * Read at runtime and NEVER printed. The value carries an API key, which is why
 * the file is gitignored and why `endpointLabel` below exists: an error message
 * that quotes the URL it failed on would put that key into a terminal, a log
 * file, or a pasted bug report. Every message here names the HOST only.
 *
 * Absent is the normal case for a fresh checkout, and the tool works on the two
 * public endpoints without it.
 */
export function privateRpcFromEnv(envPath) {
  if (process.env.ARC_RPC_URL) return process.env.ARC_RPC_URL;
  const file = envPath ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".env");
  try {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?ARC_RPC_URL\s*=\s*(.*)$/.exec(line);
      if (!m) continue;
      const v = m[1].trim().replace(/^(['"])(.*)\1$/, "$2");
      if (/^https?:\/\//.test(v)) return v;
    }
  } catch {
    // No .env is normal.
  }
  return null;
}

/** The host, for messages. Never the path: that is where the key lives. */
export function endpointLabel(url) {
  try {
    return new URL(url).host;
  } catch {
    return "rpc endpoint";
  }
}

/// Abort and retry elsewhere after this long. Chosen from a measurement rather
/// than from caution: the endpoints answer in under 90ms when healthy, so two
/// seconds is 20x the median and anything slower is a stall worth abandoning.
/// The first attempt gets the tight deadline; later ones are given longer,
/// because by then the alternative may be no answer at all.
const REQUEST_TIMEOUT_MS = 2_000;

let RPCS = [...DEFAULT_RPCS];
let rpcId = 0;

/** Put the private endpoint first when there is one. Idempotent. */
export function useEnvRpc(url = privateRpcFromEnv()) {
  if (!url) return false;
  RPCS = [url, ...DEFAULT_RPCS.filter((u) => u !== url)];
  return true;
}

export const rpcStats = {calls: 0, retries: 0, rateLimited: 0, failed: 0};

/// Per-endpoint cooldown. A 429 is about ONE endpoint, so the answer is to stop
/// asking that one for a moment, not to sleep the whole scan. Without this a
/// throttled endpoint keeps taking its turn in the rotation and burns a retry
/// every time; measured on a full ARCANINE scan that is a third of all calls.
const cooldownUntil = new Map();

/**
 * Does this error mean "one endpoint wants less traffic"?
 *
 * Matched on the MESSAGE as well as the code, because neither Arc endpoint uses
 * the standard -32005 for its own overload and their wording has nothing in
 * common. rpc.arc-scan.org says "arc-scan.org is rate limiting requests from
 * this client. Retry shortly"; arc-mainnet-rpc.baracat.meme answers in
 * Vietnamese, "tất cả upstream tạm hết sức - thử lại sau", which is "all
 * upstreams temporarily exhausted, try again later".
 *
 * Getting this wrong is not a slow scan, it is a WRONG one. An unrecognised
 * throttle skips the cooldown, so the exhausted endpoint keeps its turn in the
 * rotation and burns every retry on a node that is refusing; the call then fails
 * for good. That is what made the deploy-block bisection give up, and a
 * bisection that gives up used to take the whole scan window with it.
 */
function looksThrottled(message, status) {
  if (status === 429) return true;
  // "exceeded quota" is here because a key that has run out answers every call
  // that way forever. Treating it as throttling puts the endpoint into cooldown
  // and moves on, which is what should happen: a dead endpoint must FAIL OVER,
  // not fail. The private endpoint from .env is the one this happens to.
  return /rate limit|limit exceeded|too many|upstream|exhaust|capacity|retry shortly|try again|quota|thử lại|hết/i.test(
    String(message ?? "")
  );
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Consecutive failures per endpoint PER METHOD.
 *
 * Not a refinement, the thing that makes the fast path work at all. The two Arc
 * endpoints are not interchangeable: arc-mainnet-rpc.baracat.meme cannot serve
 * archive `eth_getCode`, and the way it cannot is easy to miss. It answers fine
 * for a block BEFORE a contract existed, because "no account here" needs no
 * historical state, and fails with "tất cả upstream tạm hết sức" for every block
 * at or after the deployment. Traced across a real bisection, it answered every
 * probe below the deploy block and refused every probe at or above it.
 *
 * Blind rotation therefore sent about half of a 24-probe bisection to an
 * endpoint that could never answer, each probe burning its retries between a
 * node that refuses and a node that is throttled. The bisection failed on
 * essentially every run, the tool silently took the slow path, and the only
 * visible symptom was a scan starting at block 0.
 *
 * Two failures of one method on one endpoint is enough to stop preferring it for
 * that method. It is never removed: the count resets on a success, so an
 * endpoint that was merely having a bad minute comes straight back.
 */
const methodFailures = new Map();
const healthKey = (url, method) => `${url}|${method}`;

/** The endpoint to use now: not in cooldown and not the one that keeps refusing
 *  this method. Never returns nothing, because a scan that cannot pick an
 *  endpoint should wait, not fail. */
function pickEndpoint(attempt, method) {
  const now = Date.now();
  const free = RPCS.filter((u) => (cooldownUntil.get(u) ?? 0) <= now);
  const pool = free.length > 0 ? free : RPCS;
  const healthy = pool.filter((u) => (methodFailures.get(healthKey(u, method)) ?? 0) < 2);
  const usable = healthy.length > 0 ? healthy : pool;
  // PREFERENCE, not round robin. RPCS is in preference order and the first entry
  // is the private endpoint when there is one, which is an order of magnitude
  // faster and is not rate limited. Spreading load evenly across three endpoints
  // means two thirds of a scan runs at the speed of the throttled ones, and a
  // measured Architects run spent 270s doing what the fast endpoint alone does
  // in a fraction of that. Rotation is for RETRIES, which is where it belongs.
  if (free.length > 0 || healthy.length > 0) {
    return attempt === 0 ? usable[0] : usable[(rpcId + attempt) % usable.length];
  }
  let best = RPCS[0];
  for (const u of RPCS) if ((cooldownUntil.get(u) ?? 0) < (cooldownUntil.get(best) ?? 0)) best = u;
  return best;
}

/**
 * One JSON-RPC call, rotating endpoints, honouring rate limits.
 *
 * Three failure shapes are handled separately because they want different
 * responses. A 429 or -32005 is one endpoint asking for quiet, so that endpoint
 * goes into cooldown and the call moves to the other. A body starting with "<"
 * is an HTML error page, which `res.json()` would report as a parse fault and
 * which must never reach a decoder. Anything else is transient and retried.
 */
/**
 * `eth_call` via `trace_call`, for when the node meters the two separately.
 *
 * Measured on Arc 2026-09-02, and it is not a hypothetical: `eth_call` was refused
 * by every endpoint at once — Infura "project ID exceeded quota", arc-scan
 * "temporarily out of capacity for eth_call" — while on the SAME Infura endpoint
 * `trace_call` answered 12 of 12 in 0.4s and returned byte-identical results
 * (totalSupply 1e27, name "Architects", decimals 18, pool slot0). Providers meter
 * these as different methods, so one budget running dry says nothing about the other.
 *
 * Without this a scan stops dead and, worse, the failure surfaces as "does not answer
 * totalSupply(), so it is not an ERC-20 token" — a real token declared fake because a
 * quota ran out.
 *
 * REVERTS ARE PRESERVED, which is the whole reason this is safe to do. The mapping was
 * verified against all four shapes rather than assumed:
 *
 *   real ERC-20              output=<data>  trace[0].error=null       -> return data
 *   EOA / no code            output=0x      trace[0].error=null       -> return "0x"
 *   contract, bad selector   output=0x      trace[0].error="Reverted" -> throw
 *
 * That last row is the one that matters: `eth_call` THROWS on a revert, and callers
 * here read a throw as "this contract does not implement that method". Returning "0x"
 * for a revert would invert the meaning of every capability check in the scanner.
 *
 * Only ever reached when eth_call failed for a QUOTA or CAPACITY reason. A revert, a
 * bad request or a network fault falls through to the normal retry path untouched.
 */
async function traceCallShim(url, params, id) {
  const res = await fetch(url, {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "trace_call",
      // `params[0]` is the call object and `params[1]` the block tag, the same
      // shape eth_call takes, so the only addition is the trace type.
      params: [params[0], ["trace"], params[1] ?? "latest"],
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS * 3),
  });
  const text = await res.text();
  if (text.trimStart().startsWith("<")) throw new Error("trace_call: not JSON");
  const body = JSON.parse(text);
  if (body.error) throw new Error(`trace_call: ${body.error.message}`);
  const traceError = body.result?.trace?.[0]?.error ?? body.result?.error ?? null;
  if (traceError) {
    const e = new Error(`eth_call: execution reverted (${traceError})`);
    e.reverted = true;
    throw e;
  }
  return body.result?.output ?? "0x";
}

/** Quota or capacity, as opposed to a revert or a malformed request. */
function isBudgetError(message) {
  return /quota|out of capacity|exceeded|rate limit|too many|capacity/i.test(String(message ?? ""));
}

export async function rpc(method, params, attempt = 0) {
  if (attempt === 0) rpcStats.calls++;
  const url = pickEndpoint(attempt, method);
  rpcId++;
  try {
    const wait = (cooldownUntil.get(url) ?? 0) - Date.now();
    if (wait > 0) await sleep(Math.min(wait, 4000));
    const res = await fetch(url, {
      method: "POST",
      headers: {"content-type": "application/json"},
      body: JSON.stringify({jsonrpc: "2.0", id: rpcId, method, params}),
      // A HARD PER-REQUEST DEADLINE, and it is worth 7x on a paged scan.
      //
      // The failure mode on Arc is a STALL, not an error: the endpoint's median
      // is 78-88ms, but a request that goes bad takes ten seconds and then
      // SUCCEEDS. A retry-on-error loop never fires, because nothing errors.
      // Measured over 200 pages at the same shape and concurrency: 6.6 pages/s
      // with a 30s ceiling against 36.4 pages/s aborting at 2s and retrying on
      // the other endpoint, with p95 falling from 10,031ms to 2,264ms.
      //
      // So the abort is the mechanism, not a safety net: giving up early and
      // asking someone else is the fast path.
      signal: AbortSignal.timeout(attempt === 0 ? REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS * 3),
    });
    const text = await res.text();
    if (text.trimStart().startsWith("<")) {
      // The HOST, never the URL. One of these endpoints carries an API key in
      // its path, and an error string is the easiest way for a secret to reach
      // a log file or a pasted bug report.
      const e = new Error(`${method}: ${endpointLabel(url)} returned HTML, not JSON`);
      e.rateLimited = res.status === 429;
      throw e;
    }
    const body = JSON.parse(text);
    // A response with NEITHER result nor error. Arc has been observed doing
    // this, and it is the most dangerous shape a node can return because it
    // does not look like a failure: `body.result` is undefined, nothing throws,
    // and the value flows into a caller that expects data.
    //
    // Where it lands is what makes it serious. `eth_getCode` returning undefined
    // reads as "no code" at one call site, which calls a CONTRACT an EOA and
    // promotes a desk into a report as a human funder; at another it reads as
    // "has code", which tells a reader the liquidity may be locked when nothing
    // was read at all. One direction accuses somebody, the other reassures them.
    // Making it an ERROR here fixes every call site at once, because every one
    // of them already handles a throw.
    if (!("result" in body) && !body.error) {
      throw new Error(`${method}: ${endpointLabel(url)} answered with neither a result nor an error`);
    }
    if (body.error) {
      // The one substitution in this function. `eth_call` is metered separately from
      // `trace_call` by these providers, so a spent eth_call budget does not mean the
      // node cannot execute the call — only that it will not do it under that name.
      if (method === "eth_call" && isBudgetError(body.error.message)) {
        try {
          const out = await traceCallShim(url, params, rpcId);
          methodFailures.set(healthKey(url, method), 0);
          return out;
        } catch (shimErr) {
          // A revert is a real answer and belongs to the caller, not to the retry
          // loop: retrying it on another endpoint would waste seven attempts to
          // arrive at the same revert.
          if (shimErr.reverted) throw shimErr;
          // Anything else and we fall through to the original error, so the endpoint
          // rotation still gets its turn.
        }
      }
      const e = new Error(`${method}: ${body.error.message}`);
      if (body.error.code === -32005 || looksThrottled(body.error.message, res.status)) {
        e.rateLimited = true;
        // The node's own figure is a floor, not the whole answer: a node that
        // says "retry after 0" is still asking for less traffic, and sleeping
        // zero is a busy loop aimed at exactly that node.
        e.retryAfterMs = (body.error.data?.retry_after_seconds ?? 0) * 1000;
      }
      throw e;
    }
    methodFailures.set(healthKey(url, method), 0);
    return body.result;
  } catch (e) {
    methodFailures.set(healthKey(url, method), (methodFailures.get(healthKey(url, method)) ?? 0) + 1);
    if (e.rateLimited) {
      rpcStats.rateLimited++;
      cooldownUntil.set(url, Date.now() + Math.max(e.retryAfterMs ?? 0, 400 + 250 * attempt));
    }
    if (attempt >= 7) {
      rpcStats.failed++;
      throw e;
    }
    rpcStats.retries++;
    if (!e.rateLimited) await sleep(Math.min(4000, 200 * 2 ** Math.min(attempt, 4)));
    return rpc(method, params, attempt + 1);
  }
}

/**
 * One call, retried until a deadline instead of under the shared ceiling.
 *
 * For the handful of reads whose ANSWER decides whether someone gets named. On
 * this chain a call has maybe a one-in-ten chance of exhausting its retries, and
 * for a paged scan that is a countable gap. For the funder code check it is a
 * contract quietly recorded as "not confirmed to be a wallet" and printed in a
 * ranked list of suspected operators. These reads are a few dozen per run, so
 * being stubborn about them is nearly free.
 */
export async function patientRpc(method, params, deadline) {
  let wait = 250;
  for (;;) {
    try {
      return await rpc(method, params);
    } catch (e) {
      if (Date.now() > deadline) throw e;
      await sleep(wait);
      wait = Math.min(wait * 2, 3000);
    }
  }
}

export const call = (to, data) => rpc("eth_call", [{to, data}, "latest"]);
export const hex = (n) => "0x" + n.toString(16);

/** The last 20 bytes of an indexed-address topic, lowercased. */
export const addrFromTopic = (w) => "0x" + String(w).slice(-40).toLowerCase();

/** An address as a 32-byte topic, which is how eth_getLogs wants it. */
export const padTopic = (a) => "0x" + String(a).replace(/^0x/, "").toLowerCase().padStart(64, "0");

export const chunk = (arr, n) => {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};

// ------------------------------------------------------- pure: unit scaling --

/**
 * A USDC amount from a Transfer log, normalised to 6 decimals.
 *
 * The two emitters carry the same movement at different scale. Comparing a
 * native 18dp value against a 0x3600 6dp value without this makes every amount
 * look distinct, which quietly turns the "these wallets were funded identically"
 * signal off: it never fires, and its absence reads as evidence of innocence.
 */
export function usdc6From(value, emitter) {
  const v = typeof value === "bigint" ? value : BigInt(value ?? 0);
  return String(emitter).toLowerCase() === NATIVE_EMITTER ? v / USDC_SCALE : v;
}

/**
 * Collapse the double emission.
 *
 * A single native send appears twice, once per emitter, at two scales. Keyed on
 * the normalised value it is one event. Two genuinely identical transfers inside
 * one transaction would also collapse; that costs a duplicate row in an amount
 * histogram and never changes who funded whom, which is the trade taken.
 */
export function dedupeFundingEvents(events) {
  const seen = new Set();
  const out = [];
  for (const e of events) {
    const k = `${e.txHash}|${e.from}|${e.to}|${e.value6}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(e);
  }
  return out;
}

// ----------------------------------------------------- pure: cluster signals --

/** Basis points of `whole`, as a percentage number. Zero whole is zero, not NaN. */
export const pctOfSupply = (part, whole) =>
  whole === 0n ? 0 : Number((part * 1_000_000n) / whole) / 10_000;

/**
 * How tightly a set of blocks sits together.
 *
 * `span` is the headline: four wallets funded inside 200 blocks is a script,
 * four funded across two months is a person who bought more than once. The
 * median gap separates "four in a row" from "three together and one much later",
 * which the span alone cannot.
 */
export function blockTightness(blocks) {
  const b = [...blocks].map(BigInt).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  if (b.length === 0) return {n: 0, span: 0n, medianGap: 0n, maxGap: 0n, first: null, last: null};
  if (b.length === 1) return {n: 1, span: 0n, medianGap: 0n, maxGap: 0n, first: b[0], last: b[0]};
  const gaps = [];
  for (let i = 1; i < b.length; i++) gaps.push(b[i] - b[i - 1]);
  const sorted = [...gaps].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  return {
    n: b.length,
    span: b[b.length - 1] - b[0],
    medianGap: sorted[sorted.length >> 1],
    maxGap: sorted[sorted.length - 1],
    first: b[0],
    last: b[b.length - 1],
  };
}

/**
 * How alike a set of funding amounts is.
 *
 * `modeShare` is the signal that actually fires on a sybil: a script funds
 * wallets with the SAME number, so the most common value covers most of the set.
 * The spread is carried too, because "all within a few percent" is nearly as
 * strong and a mode of one would miss it. Integer maths throughout: these are
 * 6dp USDC amounts and floating point on a $50.00 that is 50_000_000n is a
 * rounding argument nobody needs.
 */
export function amountSimilarity(values6, dustBelow = DUST_USD6) {
  const v = values6.map((x) => (typeof x === "bigint" ? x : BigInt(x))).filter((x) => x > 0n);
  if (v.length === 0) {
    return {n: 0, distinct: 0, mode: 0n, modeCount: 0, modeShare: 0, spreadPct: 0, median: 0n, dust: 0};
  }
  const counts = new Map();
  for (const x of v) counts.set(x, (counts.get(x) ?? 0) + 1);
  let mode = v[0];
  let modeCount = 0;
  for (const [x, c] of counts) if (c > modeCount || (c === modeCount && x > mode)) {
    mode = x;
    modeCount = c;
  }
  const sorted = [...v].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const median = sorted[sorted.length >> 1];
  const lo = sorted[0];
  const hi = sorted[sorted.length - 1];
  // Spread relative to the median, so one outlier does not swamp a tight set the
  // way a mean would.
  const spreadPct = median === 0n ? 0 : Number(((hi - lo) * 10_000n) / median) / 100;
  return {
    n: v.length,
    distinct: counts.size,
    mode,
    modeCount,
    modeShare: modeCount / v.length,
    spreadPct,
    median,
    /// How many of these were too small to have funded anything. Carried because
    /// a dust transfer is a WEAKER link than an ordinary one, not a stronger
    /// one: it is what a spam airdrop looks like, and treating it as "this
    /// address funded that wallet" is how a tool invents a relationship between
    /// two strangers. Observed on ARCANINE's largest apparent cluster, whose
    /// 4%-of-supply wallet was linked by a transfer worth less than a cent.
    dust: v.filter((x) => x < dustBelow).length,
  };
}

/**
 * Is this funder infrastructure rather than a person?
 *
 * Returns a REASON, not just a boolean, because the reason is what makes the
 * exclusion auditable. A tool that silently drops the bridge and silently drops
 * the sybil looks the same from outside.
 *
 * `fanOut` may be a lower bound when the fan-out pass ran out of budget. In that
 * case it can still CONVICT, since a lower bound over the threshold is a real
 * observation, but it must never CLEAR: `fanOutComplete` false means "not yet
 * shown to be infrastructure", not "shown to be a person".
 */
export function classifyFunder(f, opts = {}) {
  const fanOutLimit = opts.fanOut ?? DEFAULTS.fanOut;
  const hotNonce = opts.hotNonce ?? DEFAULTS.hotNonce;
  const addr = String(f.address ?? "").toLowerCase();
  const measured = {
    fanOut: f.fanOut ?? 0,
    fanOutComplete: Boolean(f.fanOutComplete),
    nonceAtFunding: f.nonceAtFunding ?? 0,
    /// `hasCode` is a tri-state and the third state matters: null is "the code
    /// check did not come back", which is not the same as "there is no code".
    codeUnknown: f.hasCode === null || f.hasCode === undefined,
  };

  if (NEVER_A_FUNDER.has(addr)) {
    return {...measured, infrastructure: true, reasonCode: "protocol", reason: KNOWN_LABEL[addr] ?? "protocol address", certain: true};
  }
  if (opts.excluded?.has(addr)) {
    return {...measured, infrastructure: true, reasonCode: "protocol", reason: opts.excludedLabel?.get(addr) ?? "the pool or a protocol address", certain: true};
  }
  if (f.hasCode === true) {
    return {...measured, infrastructure: true, reasonCode: "code", reason: "has bytecode, so it is a contract and not a person", certain: true};
  }
  if (f.fanOut >= fanOutLimit) {
    // Set aside on the fan-out COUNT alone: no bytecode, not a protocol address,
    // nothing else against it. That is a weaker exclusion than the others and
    // the caller is expected to say so rather than making the group disappear.
    // A threshold silently deciding what a reader is allowed to see is the wrong
    // shape for a safety tool, and the cost of being wrong here is hiding a
    // block of supply from somebody about to buy it.
    return {
      ...measured,
      infrastructure: true,
      reasonCode: "fanout",
      reason: `has paid ${f.fanOut}${f.fanOutComplete ? "" : "+"} distinct addresses around these fundings, which is more typical of a desk or an exchange than of one person`,
      certain: true,
    };
  }
  if (f.nonceAtFunding >= hotNonce) {
    // Not a conviction. A busy EOA is a plausible hot wallet AND a plausible
    // person who trades a lot, and this tool must not settle that from a nonce.
    return {
      ...measured,
      infrastructure: false,
      reasonCode: "hot-wallet",
      reason: `nonce ${f.nonceAtFunding} at funding time, so possibly a hot wallet`,
      certain: false,
      suspectHotWallet: true,
    };
  }
  return {...measured, infrastructure: false, reasonCode: null, reason: "", certain: false};
}

/**
 * Group analysed holders by their first funder and turn each group into a
 * cluster with a combined share.
 *
 * Clustering is ONE HOP, deliberately. Following funding chains transitively
 * would sweep an exchange's whole customer base into one blob two hops out, and
 * the extra reach is not worth the false accusation.
 *
 * If the funder is itself a holder, its own balance joins the cluster and it is
 * marked as the head. That is the shape the user actually got rugged by: a main
 * wallet funding its own alts. Reporting only the alts would understate a
 * cluster by exactly the biggest wallet in it.
 */
export function buildClusters({fundings, balances, funders = new Map(), totalSupply, circulating, excluded = new Set(), thresholds = {}, reciprocals = new Map()}) {
  const byFunder = new Map();
  for (const [holder, f] of fundings) {
    if (!f || !f.funder) continue;
    const funder = f.funder.toLowerCase();
    if (holder === funder) continue; // self-transfer, not a funding
    if (!byFunder.has(funder)) byFunder.set(funder, []);
    byFunder.get(funder).push({holder, ...f});
  }

  const clusters = [];
  for (const [funder, members] of byFunder) {
    // No early bail on the number of FUNDED wallets. The funder itself counts
    // when it holds the token, so "this address funded one wallet and both of
    // them hold" is a two-wallet group and a real observation - it is the exact
    // shape of a main wallet and one alt. Bailing here dropped a pair holding
    // 5.7% between them, where one had sent the other $15,000. The check that
    // matters is on the assembled group below.

    const info = funders.get(funder) ?? {address: funder};
    const verdict = classifyFunder({address: funder, ...info}, {excluded, ...thresholds});

    const funderBalance = excluded.has(funder) ? 0n : (balances.get(funder) ?? 0n);
    const funderIsHolder = funderBalance > 0n;

    // WALLETS THAT HAVE EXITED STAY IN THE GROUP. They used to be filtered out
    // here, and that made the most important question unanswerable: a group of
    // seven that all still hold and a group of twenty where thirteen have sold
    // looked identical, because the thirteen were silently dropped rather than
    // shown at zero. "Did this group take its money out" is the question a
    // buyer most needs answered, and dropping the sellers is exactly the wrong
    // way to answer it.
    //
    // A zero balance contributes zero to `combined`, so the group's CURRENT
    // share is unaffected; what changes is that the reader can see who left.
    const wallets = members.map((m) => ({
      ...m,
      balance: balances.get(m.holder) ?? 0n,
      isFunder: false,
    }));
    if (funderIsHolder) {
      wallets.push({
        holder: funder,
        balance: funderBalance,
        isFunder: true,
        funder: null,
        block: null,
        value6: 0n,
        firstBuyBlock: fundings.get(funder)?.firstBuyBlock ?? null,
      });
    }
    if (wallets.length < 2) continue;

    const combined = wallets.reduce((s, w) => s + w.balance, 0n);
    wallets.sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0));

    const fundedMembers = wallets.filter((w) => !w.isFunder);
    clusters.push({
      funder,
      funderIsHolder,
      /// The wallet this funder was paid BY, when one of the wallets it funded
      /// also paid it. Null is "not observed in the window read", not "no".
      reciprocal: reciprocals.get(funder) ?? null,
      infrastructure: verdict.infrastructure,
      verdict,
      wallets,
      walletCount: wallets.length,
      combined,
      supplyPct: pctOfSupply(combined, totalSupply),
      circulatingPct: circulating > 0n ? pctOfSupply(combined, circulating) : 0,
      funding: blockTightness(fundedMembers.map((w) => w.block)),
      /// How many TRANSACTIONS paid this group. The one observation that
      /// survived being attacked with a control: one transaction paying several
      /// recipients is a batch, and a batch is a single decision. N transactions
      /// in N blocks is a queue being worked through, which is what a payments
      /// desk does all day and what this tool mistook for a fleet.
      fundingTxs: new Set(fundedMembers.map((w) => w.txHash).filter(Boolean)).size,
      amounts: amountSimilarity(fundedMembers.map((w) => w.value6)),
      firstBuys: blockTightness(wallets.map((w) => w.firstBuyBlock).filter((b) => b !== null && b !== undefined)),
    });
  }

  return rankClusters(clusters);
}

/**
 * Order by COMBINED SUPPLY SHARE. Nothing else.
 *
 * There was a ranking here that put groups matching more "signals" first. It is
 * gone, and the reason is worth keeping. Measured against a healthy control
 * token, every one of those signals fired HARDER on the healthy one: tight
 * funding windows, identical amounts and same-block first buys describe how
 * wallets on this chain behave, not how a fraud behaves. Counting signals that
 * each fail against a control produces a confident ordering of noise, and a
 * confident ordering is precisely what a reader trusts.
 *
 * Size is the one thing here that is not a claim about intent: a bigger block of
 * supply behind a common source is a bigger fact, whatever it turns out to mean.
 * So the order says "how much", the rows say "what was seen", and nothing says
 * "who".
 */
export function rankClusters(clusters) {
  return [...clusters].sort((a, b) => {
    if (a.infrastructure !== b.infrastructure) return a.infrastructure ? 1 : -1;
    if (b.combined !== a.combined) return b.combined > a.combined ? 1 : -1;
    return b.walletCount - a.walletCount;
  });
}

/**
 * Which of the supporting signals this group matches, and which cut against it.
 *
 * Returns a COUNT and a list of statements, and deliberately no verdict. There
 * was a verdict here: the levels read "consistent with one operator",
 * "suggestive", "weak". That is an assertion about who controls an address, the
 * addresses are real people, and nothing this tool can see supports it. A
 * matched signal is a fact ("all fundings inside 174 blocks"); the conclusion is
 * the reader's, and the scoring that would justify one is still being measured
 * against a control token.
 *
 * `matched` is a tally of facts, not a probability. Do not print it as a score
 * out of anything.
 */
export function clusterSignals(cluster, opts = {}) {
  const tightBlocks = BigInt(opts.tightBlocks ?? 2_000);
  // Tolerant of a partly-built cluster, because rankClusters now calls this on
  // every candidate and a missing measurement must read as "no signal" rather
  // than throwing and taking the whole report down.
  const funding = cluster.funding ?? {n: 0, span: 0n, medianGap: 0n};
  const amounts = cluster.amounts ?? {n: 0, distinct: 0, modeCount: 0, modeShare: 0, spreadPct: 0, dust: 0};
  const firstBuys = cluster.firstBuys ?? {n: 0, span: 0n};
  /// Things observed about this group. Each one is a statement of fact.
  const signals = [];
  /// Things that cut the other way, kept in their own list so they cannot be
  /// mistaken for evidence FOR the group and cannot be quietly netted off.
  const against = [];

  if (cluster.infrastructure) {
    return {
      excluded: true,
      matched: 0,
      signals: [],
      against: [cluster.verdict?.reason ?? "classified as infrastructure"],
    };
  }

  if (cluster.walletCount >= 3) {
    signals.push(`${cluster.walletCount} wallets share one funder`);
  }
  if (funding.n >= 2 && funding.span <= tightBlocks) {
    signals.push(`all fundings inside ${funding.span} blocks`);
  } else if (funding.n >= 2 && funding.medianGap <= tightBlocks) {
    signals.push(`median gap between fundings is ${funding.medianGap} blocks`);
  }
  // THE AMOUNT FINGERPRINT IS GONE, and it is not coming back as "context".
  //
  // "N of N funded with the identical amount" was the most persuasive line this
  // tool produced and it does not survive a control. A verified code-less EOA,
  // 0x4124c42f, sends exactly 0.25 USDC to 202 recipients: a coefficient of
  // variation of 0.000, the maximum score the check can give, and it named eight
  // unrelated people. Identical amounts are what a price list looks like, and a
  // chain full of desks and faucets is full of them.
  //
  // Demoting it to "context" was considered and rejected: a number printed in a
  // report is read as evidence whatever label sits beside it. The amounts are
  // still shown in the member table, where they are a description of a transfer
  // and not an argument about a person.
  if (firstBuys.n >= 2 && firstBuys.span <= tightBlocks) {
    signals.push(`first acquisitions inside ${firstBuys.span} blocks`);
  }
  if (cluster.funderIsHolder) {
    signals.push("the funder holds the token itself");
  }
  if (cluster.fundingTxs === 1 && funding.n >= 2) {
    // Deliberately the only "how" signal left. Everything else that described
    // the SHAPE of the funding - tight windows, identical amounts, same-block
    // buys - fired harder on a healthy control token than on the one that
    // rugged. This one is different in kind: it is one decision, not a
    // coincidence of timing.
    signals.push(`all ${funding.n} were paid by a single transaction, so this was one batch`);
  }
  if (cluster.reciprocal) {
    // The strongest single observation available here, and it needs no
    // threshold. Infrastructure does not send money back to the wallets it
    // pays, so money going both ways between two addresses is a different kind
    // of fact from money going one way.
    // "was PAID by", not "was first funded by". The fan-out pass reads a window,
    // not all history, so what it can prove is that money moved back at some
    // point inside that window. Claiming it was the FIRST money in would be a
    // stronger statement than the scan supports.
    signals.push(
      `the funder was itself paid by ${cluster.reciprocal}, one of the wallets it funded, so money moved both ways`
    );
  }

  if (cluster.verdict?.suspectHotWallet) against.push(cluster.verdict.reason);
  if (cluster.verdict?.fanOutComplete === false) {
    against.push("the fan-out measurement did not finish, so this funder was not cleared of being infrastructure");
  }
  if (cluster.verdict?.codeUnknown) {
    against.push("the code check on this funder failed, so it was NOT confirmed to be a wallet rather than a contract");
  }
  if (amounts.dust > 0) {
    against.push(
      `${amounts.dust} of ${amounts.n} were linked by a transfer under ` +
        `${fmtUsd6(DUST_USD6)}, which is as consistent with spam as with funding`
    );
  }

  return {
    excluded: false,
    matched: signals.length,
    signals,
    against,
    /// Signals beyond the bare fact that these wallets share a funder. Zero
    /// means the ONLY thing observed is the shared funder, which is the weakest
    /// thing this tool reports and is what the ranking demotes.
    corroborating: signals.filter((t) => !/share one funder/.test(t)).length,
  };
}

// ------------------------------------------------------------------- cache --

/**
 * Scan results that cannot change, kept so a second run is not a second ten
 * minutes.
 *
 * Only two things are cached, and both are immutable facts rather than
 * summaries. Transfer logs for a CLOSED block range never change. A wallet's
 * FIRST inbound USDC transfer, found by a scan that started at block 0, never
 * changes either: nothing can be inserted before the beginning. Nothing derived
 * is cached, so a stale cache cannot produce a wrong cluster, only a smaller
 * saving.
 *
 * WHAT IT DOES NOT SAVE, because the shape of the question forbids it. A holder
 * who was not in the previous run needs their FIRST funding, and first means
 * from block zero, so one new wallet above the threshold costs the whole funding
 * scan again. The transfer half is still free, which is about half the work.
 * There is no way around this that does not amount to caching the answer to a
 * question that was never asked: the previous scan filtered on the previous
 * holder set, so it holds no evidence about an address that was not in it.
 */
function cachePath(dir, token) {
  return path.join(dir, `${CHAIN_ID}-${token.toLowerCase()}.json`);
}

function readCache(dir, token) {
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath(dir, token), "utf8"));
    if (raw.version !== 1 || String(raw.token).toLowerCase() !== token.toLowerCase()) return null;
    return raw;
  } catch {
    return null;
  }
}

function writeCache(dir, token, data) {
  try {
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(cachePath(dir, token), JSON.stringify({version: 1, token: token.toLowerCase(), ...data}));
  } catch (e) {
    process.stderr.write(`  cache not written: ${e.message}\n`);
  }
}

// ------------------------------------------------------------------- scans --

/**
 * eth_getLogs, halving the range when the RESPONSE is too big.
 *
 * Two different caps are in play on Arc and conflating them wastes a scan. The
 * 10,000-block REQUEST cap is why everything here is paged at that width. A
 * separate 20,000-RESULT cap refuses the whole query when a dense range answers
 * with too much, and no page width avoids it: one busy block can exceed it. So
 * a size refusal is retried on halves, while anything else is left to the
 * caller, because halving a rate limit turns one refused request into two.
 */
export async function getLogsSplit(filter, from, to) {
  try {
    return await rpc("eth_getLogs", [{...filter, fromBlock: hex(from), toBlock: hex(to)}]);
  } catch (e) {
    const msg = String(e?.message ?? "");
    if (to <= from || !/max results|response size|too many results|limit exceeded results|query returned more/i.test(msg)) throw e;
    const mid = from + (to - from) / 2n;
    const [a, b] = await Promise.all([getLogsSplit(filter, from, mid), getLogsSplit(filter, mid + 1n, to)]);
    return a.concat(b);
  }
}

export const pagesFor = (from, to) => {
  const out = [];
  for (let s = BigInt(from); s <= BigInt(to); s += MAX_LOG_SPAN) {
    const e = s + MAX_LOG_SPAN - 1n > BigInt(to) ? BigInt(to) : s + MAX_LOG_SPAN - 1n;
    out.push({lo: s, hi: e});
  }
  return out;
};

/**
 * Run pages concurrently, in ascending order, reporting progress.
 *
 * A page that fails after every retry is COUNTED, never swallowed: for the token
 * scan a lost page costs a candidate holder, and for the funding scan it costs a
 * funder we might have found. Both are reported as coverage gaps rather than
 * absorbed into a number that looks complete.
 */
export async function runPages(pages, fetchOne, {concurrency, onProgress}) {
  const results = new Array(pages.length);
  let next = 0;
  let done = 0;
  let failed = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= pages.length) return;
      try {
        results[i] = await fetchOne(pages[i]);
      } catch {
        results[i] = null;
        failed++;
      }
      done++;
      onProgress?.(done, pages.length, failed);
    }
  };
  await Promise.all(Array.from({length: Math.min(concurrency, Math.max(1, pages.length))}, worker));
  return {results, failed};
}

/** Every Transfer log the token has ever emitted, as {b, f, t}. */
export async function scanTokenTransfers(token, from, to, opts) {
  const pages = pagesFor(from, to);
  const {results, failed} = await runPages(
    pages,
    async ({lo, hi}) =>
      getLogsSplit({address: token, topics: [TRANSFER_TOPIC]}, lo, hi),
    opts
  );
  const logs = [];
  for (const page of results) {
    if (!page) continue;
    for (const l of page) {
      if (!l.topics || l.topics.length < 3) continue;
      // The VALUE is carried now. Without it a balance cannot be replayed, and a
      // replay is the only way to answer "did this group already sell": the
      // chain will tell you what a wallet holds NOW, and nothing else.
      logs.push({
        b: Number(BigInt(l.blockNumber)),
        f: addrFromTopic(l.topics[1]),
        t: addrFromTopic(l.topics[2]),
        v: (BigInt(l.data ?? "0x0")).toString(),
      });
    }
  }
  logs.sort((a, b) => a.b - b.b);
  return {logs, failedPages: failed, pages: pages.length};
}

/** Exact balances for every candidate, through Multicall3. */
export async function readBalances(token, addrs, onProgress) {
  const out = new Map();
  const groups = chunk(addrs, 150);
  let done = 0;
  for (const group of groups) {
    const data = encodeAggregate3(
      group.map((a) => ({
        target: token,
        // Per call. One address whose balanceOf reverts must not cost the other
        // 149 their row, and a failed call yields NO row rather than a zero,
        // because zero is a claim about a balance.
        allowFailure: true,
        callData: SEL.balanceOf + encAddr(a),
      }))
    );
    try {
      const res = decodeAggregate3(await call(MULTICALL3, data));
      res.forEach((r, i) => {
        if (r.success && r.returnData && r.returnData.length >= 66) {
          out.set(group[i], BigInt(r.returnData.slice(0, 66)));
        }
      });
    } catch {
      // This chunk is lost. The rest still reports, and the caller compares the
      // total accounted for against supply so a lost chunk shows up.
    }
    done += group.length;
    onProgress?.(done, addrs.length);
  }
  return out;
}

/**
 * The earliest inbound USDC transfer for each analysed holder.
 *
 * FORWARD from the floor, not backward from head, which is the one place this
 * departs from the obvious approach and it matters. Over a COMPLETE range the
 * two are identical. Neither scan is complete in practice, and under truncation
 * they differ badly: backward-with-a-budget yields "oldest inbound in a recent
 * window", which for any active wallet is a DEX payout or a sale proceed, and
 * calling that a funder is how this tool would invent clusters. Forward yields
 * the true first funding for everyone it resolves and an honest "unresolved" for
 * everyone else.
 *
 * Two early exits, both sound:
 *   - a holder is dropped once the scan passes the block it first RECEIVED the
 *     token, because funding after acquisition is not what funded the buy. It is
 *     recorded as "acquired without prior funding", which is itself a signal:
 *     the wallet was handed tokens rather than buying them.
 *   - the scan stops when nothing is left to find.
 */
export async function scanFunding(targets, from, head, opts) {
  const remaining = new Map(targets); // holder -> block it first received the token
  const found = new Map();
  /// The earliest sub-threshold transfer seen for a wallet still being searched.
  /// Kept, not discarded: it is disclosed next to whatever the funding turns out
  /// to be, and it is the whole answer for a wallet that never got anything
  /// bigger.
  const dust = new Map();
  const dustBelow = opts.dustBelow ?? DUST_USD6;
  /// Holders the scan walked PAST without finding any inbound USDC. A settled
  /// fact, not a gap: the window [from, their first receipt] was read in full,
  /// so there is nothing earlier to find. Kept apart from the holders still in
  /// flight when the loop ends, which are a gap, so the cache can keep the one
  /// and must re-ask the other.
  const unfunded = new Set();
  let failedPages = 0;
  let pagesRead = 0;
  let scannedTo = BigInt(from) - 1n;

  let cursor = BigInt(from);
  const ceiling = () => {
    let max = -1n;
    for (const b of remaining.values()) {
      const v = BigInt(b);
      if (v > max) max = v;
    }
    return max < 0n ? -1n : (max > head ? head : max);
  };

  while (remaining.size > 0) {
    const top = ceiling();
    if (top < cursor) break;

    // One wave: `concurrency` pages, so the drop-out and stop conditions are
    // re-evaluated often without paying a round trip per page.
    const wave = [];
    for (let k = 0; k < opts.concurrency && cursor <= top; k++) {
      const hi = cursor + MAX_LOG_SPAN - 1n > top ? top : cursor + MAX_LOG_SPAN - 1n;
      wave.push({lo: cursor, hi});
      cursor = hi + 1n;
    }
    if (wave.length === 0) break;

    const topics = [...remaining.keys()].map(padTopic);
    const {results, failed} = await runPages(
      wave,
      async ({lo, hi}) =>
        getLogsSplit(
          {
            address: USDC_EMITTERS,
            // The optimisation the whole tool rests on: an ARRAY at a topic
            // position is an OR, so every holder's inbound transfers arrive in
            // ONE call per page instead of one call per holder per page. Arc
            // accepts thousands of entries here.
            topics: [TRANSFER_TOPIC, null, topics],
          },
          lo,
          hi
        ),
      {concurrency: opts.concurrency}
    );
    failedPages += failed;
    pagesRead += wave.length;

    const events = [];
    for (const page of results) {
      if (!page) continue;
      for (const l of page) {
        if (!l.topics || l.topics.length < 3) continue;
        events.push({
          block: Number(BigInt(l.blockNumber)),
          // Arc puts blockTimestamp on every log, so the time of a funding is
          // free. Without it the gap between a wallet being funded and its first
          // buy would cost an eth_getBlockByNumber per address, and that gap
          // turned out to be the sharpest column in the report.
          time: l.blockTimestamp ? Number(BigInt(l.blockTimestamp)) : null,
          from: addrFromTopic(l.topics[1]),
          to: addrFromTopic(l.topics[2]),
          value6: usdc6From(BigInt(l.data ?? "0x0"), l.address),
          txHash: l.transactionHash,
          emitter: String(l.address).toLowerCase(),
        });
      }
    }
    events.sort((a, b) => a.block - b.block);

    for (const e of dedupeFundingEvents(events)) {
      if (!remaining.has(e.to)) continue;
      if (e.from === e.to) continue;
      if (e.value6 <= 0n) continue; // a zero-value log funds nothing

      // DUST IS NOT FUNDING, and this is the single most consequential line in
      // the file. A fraction of a cent is a probe, a spam drop or a nonce
      // setter. Anyone can send one to a stranger. Naming its sender as "the
      // funder" gets the most important attribution in the whole report wrong,
      // about a real person, in public.
      //
      // It happened on the two ARCANINE wallets that took the most out: both of
      // their first-ever inbound transfers were $0.01 and $0.00. A scan that
      // stops at the first non-zero transfer names whoever sent that cent.
      //
      // So dust is REMEMBERED and stepped over. The wallet stays in the search
      // until a transfer arrives that could plausibly have paid for something,
      // and the dust is carried alongside so the report can disclose it. Hiding
      // it would be its own error: somebody re-running this by hand would find
      // the earlier transfer and reasonably conclude the tool had missed it.
      if (e.value6 < dustBelow) {
        if (!dust.has(e.to)) {
          dust.set(e.to, {from: e.from, block: e.block, time: e.time, value6: e.value6, txHash: e.txHash});
        }
        continue;
      }

      found.set(e.to, {
        funder: e.from,
        block: e.block,
        time: e.time,
        value6: e.value6,
        txHash: e.txHash,
        emitter: e.emitter,
        /// An earlier, smaller transfer that arrived first and was stepped over.
        /// Null when the funding really was this wallet's first inbound.
        precededByDust: dust.get(e.to) ?? null,
      });
      remaining.delete(e.to);
    }

    scannedTo = wave[wave.length - 1].hi;
    // Drop anyone whose acquisition we have now passed without finding a funder.
    for (const [holder, firstTouch] of remaining) {
      if (scannedTo <= BigInt(firstTouch)) continue;
      remaining.delete(holder);
      // Only settled if every page under it actually answered. One failed page
      // anywhere means "we did not look", which must never be cached as "we
      // looked and there was nothing", because downstream that reads as a claim
      // about the WALLET rather than about the scan.
      if (failedPages === 0) unfunded.add(holder);
    }
    opts.onProgress?.(scannedTo, head, found.size, remaining.size, pagesRead);
  }

  return {
    found,
    /// Wallets whose only inbound before acquiring was dust. Not "unfunded" and
    /// not "funded": they received something, and it was too small to have paid
    /// for the buy, which is its own fact.
    dustOnly: new Map([...dust].filter(([a]) => !found.has(a))),
    unfunded: [...unfunded],
    unresolved: [...remaining.keys()],
    failedPages,
    pagesRead,
    scannedTo,
  };
}

/**
 * How many distinct addresses each candidate funder pays, chain-wide.
 *
 * The measurement that separates a bridge from a person, and the reason this
 * tool does not accuse honest tokens. Windows are centred on each funder's own
 * funding events rather than on head, because an endpoint that was busy then and
 * is dormant now is still infrastructure, and a window at head would clear it.
 *
 * Overlapping windows are merged so the common case, one burst of activity, is
 * a handful of pages rather than a handful per funder.
 */
export async function scanFanOut(funderBlocks, head, opts) {
  const windows = [];
  for (const [, blocks] of funderBlocks) {
    const b = blocks.map(BigInt).sort((x, y) => (x < y ? -1 : 1));
    const lo = b[0] > opts.window ? b[0] - opts.window : 0n;
    const hi = b[b.length - 1] + opts.window > head ? head : b[b.length - 1] + opts.window;
    windows.push({lo, hi});
  }
  windows.sort((a, b) => (a.lo < b.lo ? -1 : a.lo > b.lo ? 1 : 0));
  const merged = [];
  for (const w of windows) {
    const last = merged[merged.length - 1];
    if (last && w.lo <= last.hi + 1n) last.hi = w.hi > last.hi ? w.hi : last.hi;
    else merged.push({...w});
  }

  let pages = [];
  for (const w of merged) pages.push(...pagesFor(w.lo, w.hi));
  const complete = pages.length <= opts.maxPages;
  if (!complete) pages = pages.slice(0, opts.maxPages);

  const topics = [...funderBlocks.keys()].map(padTopic);
  const {results, failed} = await runPages(
    pages,
    async ({lo, hi}) =>
      Promise.all([
        // Outbound, which is the fan-out itself.
        getLogsSplit({address: USDC_EMITTERS, topics: [TRANSFER_TOPIC, topics]}, lo, hi),
        // Inbound, for the reciprocal check: money going BACK to a funder from
        // a wallet it funded. One extra call over pages already being read,
        // rather than a second walk of the chain.
        getLogsSplit({address: USDC_EMITTERS, topics: [TRANSFER_TOPIC, null, topics]}, lo, hi),
      ]),
    opts
  );

  const recipients = new Map();
  const senders = new Map();
  /// THE KEYHOLE. Read this before adding any measurement of a funder.
  ///
  /// Measuring an entity ONLY through the subset of its behaviour that touches
  /// your token manufactures the uniformity you then report as a fingerprint.
  /// The filter and the finding are the same operation, so the finding is
  /// guaranteed, and it is guaranteed on innocent addresses too.
  ///
  /// This is not hypothetical. Through the keyhole, 0xdb9f149e looked like a
  /// fleet being provisioned: 20 recipients, ONE amount, six blocks. Across its
  /// own activity it is a payments desk: ~119 sends in 83 transactions at 56
  /// distinct amounts, one transaction per recipient, a queue draining faster
  /// than Arc's 0.506s block time. The identical $10 is one tier of a price
  /// list. That misreading was published and had to be retracted.
  ///
  /// So a funder is characterised over ITS OWN activity, never over the slice
  /// of it that reached this token. The next person will reach for the slice,
  /// because it is already in memory and it looks like the relevant subset.
  const profile = new Map();
  for (const k of funderBlocks.keys()) {
    recipients.set(k, new Set());
    senders.set(k, new Set());
    profile.set(k, {txs: new Set(), amounts: new Set(), sends: 0, blocks: new Set(), seen: new Set()});
  }
  for (const page of results) {
    if (!page) continue;
    const [outbound, inbound] = page;
    for (const l of outbound ?? []) {
      if (!l.topics || l.topics.length < 3) continue;
      const f = addrFromTopic(l.topics[1]);
      const t = addrFromTopic(l.topics[2]);
      if (f === t) continue;
      recipients.get(f)?.add(t);
      const pr = profile.get(f);
      if (pr) {
        // Deduplicated, because BOTH emitters are being read and one movement
        // logs twice. Counting raw logs doubles every send and turns "one
        // transaction per recipient" into "nearly three", which is the opposite
        // of what this measurement is for.
        const v6 = usdc6From(BigInt(l.data ?? "0x0"), l.address);
        const key = `${l.transactionHash}|${f}|${t}|${v6}`;
        if (pr.seen.has(key)) continue;
        pr.seen.add(key);
        pr.sends++;
        pr.txs.add(l.transactionHash);
        pr.blocks.add(String(l.blockNumber));
        pr.amounts.add(String(v6));
      }
    }
    for (const l of inbound ?? []) {
      if (!l.topics || l.topics.length < 3) continue;
      const f = addrFromTopic(l.topics[1]);
      const t = addrFromTopic(l.topics[2]);
      if (f === t) continue;
      senders.get(t)?.add(f);
    }
  }
  return {
    fanOut: new Map([...recipients].map(([k, v]) => [k, v.size])),
    /// Per funder: how many sends, in how many transactions, over how many
    /// blocks, at how many distinct amounts. See the note above `profile`.
    profile: new Map(
      [...profile].map(([k, v]) => [
        k,
        {sends: v.sends, txs: v.txs.size, blocks: v.blocks.size, amounts: v.amounts.size},
      ])
    ),
    /// Who paid each funder, so the caller can ask whether any of them is a
    /// wallet that funder itself paid.
    paidBy: senders,
    complete: complete && failed === 0,
    pages: pages.length,
    failedPages: failed,
  };
}

/**
 * A wallet's first meaningful funder, remembered across runs and across tokens.
 *
 * This is the one thing worth caching, and it is worth it because the question
 * is expensive and the answer is permanent. "The FIRST inbound" means scanning
 * from block zero, which is roughly 1,800 paged requests and two thirds of a
 * report's cost, and nothing can ever be inserted before the beginning: once a
 * wallet's first funding is found, it is found forever.
 *
 * Keyed by WALLET, not by token, which is what makes it pay. The same addresses
 * turn up in token after token, so the second report on a chain is mostly cache
 * hits, and comparing two tokens stops costing twice.
 *
 * A NEGATIVE is cached differently and this is the part that has to be right. "I
 * searched and found nothing" is only true up to the block searched, so the
 * ceiling is stored with it. A later question with a HIGHER ceiling is not
 * answered by it and gets re-scanned; a lower or equal one is. Getting this
 * wrong would report a funded wallet as never funded, which reads as "this
 * wallet was handed tokens" and is a claim about a person.
 */
const FUNDER_CACHE_VERSION = 2;

export function funderCachePath(dir) {
  return path.join(dir, `funders-${CHAIN_ID}.json`);
}

export function readFunderCache(dir) {
  try {
    const raw = JSON.parse(fs.readFileSync(funderCachePath(dir), "utf8"));
    if (raw.version !== FUNDER_CACHE_VERSION) return {found: {}, none: {}};
    return {found: raw.found ?? {}, none: raw.none ?? {}};
  } catch {
    return {found: {}, none: {}};
  }
}

export function writeFunderCache(dir, cache) {
  try {
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(
      funderCachePath(dir),
      JSON.stringify({version: FUNDER_CACHE_VERSION, chainId: CHAIN_ID, ...cache})
    );
  } catch (e) {
    process.stderr.write(`  funder cache not written: ${e.message}
`);
  }
}

/**
 * Split a set of targets into what the cache already answers and what still has
 * to be scanned. Pure, so the negative-ceiling rule can be tested without a
 * chain or a filesystem.
 */
export function planFunderLookup(targets, cache) {
  const known = new Map();
  const noneBefore = new Map();
  const missing = new Map();
  for (const [addr, ceiling] of targets) {
    const hit = cache.found?.[addr];
    if (hit) {
      // Every amount comes back as a BIGINT, including the one nested inside
      // precededByDust. JSON has no bigint, so these go out as strings, and a
      // string that only the nested field forgot to convert does not fail at the
      // boundary: it fails much later, inside a formatter, as "Cannot mix BigInt
      // and other types", halfway through printing a finished report.
      known.set(addr, {
        ...hit,
        value6: BigInt(hit.value6),
        precededByDust: hit.precededByDust
          ? {...hit.precededByDust, value6: BigInt(hit.precededByDust.value6)}
          : null,
      });
      continue;
    }
    const neg = cache.none?.[addr];
    // Reusable only if the earlier scan reached at least as far as this question
    // needs. A shallower negative answers a shallower question and no other.
    if (neg !== undefined && Number(neg) >= Number(ceiling)) {
      noneBefore.set(addr, Number(neg));
      continue;
    }
    missing.set(addr, ceiling);
  }
  return {known, noneBefore, missing};
}

/**
 * Resolve every target's first meaningful funder, consulting the cache first.
 *
 * The one entry point both CLIs use, so the cache rule lives in exactly one
 * place. Returns the same shape scanFunding does plus where each answer came
 * from, because "we knew this already" and "we just measured it" are different
 * claims and the coverage line has to be able to tell them apart.
 */
export async function resolveFunders(targets, head, opts = {}) {
  const dir = opts.cacheDir;
  const cache = dir ? readFunderCache(dir) : {found: {}, none: {}};
  const {known, noneBefore, missing} = planFunderLookup(targets, cache);

  let scan = {found: new Map(), dustOnly: new Map(), unfunded: [], unresolved: [], failedPages: 0, pagesRead: 0};
  if (missing.size > 0) {
    scan = await scanFunding(missing, opts.from ?? 0n, head, opts);
  }

  const found = new Map([...known, ...scan.found]);
  const settledNone = new Map(noneBefore);
  for (const a of scan.unfunded) settledNone.set(a, Number(targets.get(a) ?? head));

  if (dir) {
    for (const [a, f] of scan.found) {
      cache.found[a] = {
        funder: f.funder,
        block: f.block,
        time: f.time,
        value6: f.value6.toString(),
        txHash: f.txHash,
        precededByDust: f.precededByDust
          ? {...f.precededByDust, value6: f.precededByDust.value6.toString()}
          : null,
      };
    }
    // Only a negative from a scan with NO failed pages is a fact about the
    // wallet. With a page missing it is a fact about the scan, and caching it
    // would turn a gap into a permanent claim that this address was never funded.
    if (scan.failedPages === 0) {
      for (const a of scan.unfunded) {
        const ceiling = Number(targets.get(a) ?? head);
        cache.none[a] = Math.max(Number(cache.none[a] ?? 0), ceiling);
      }
    }
    writeFunderCache(dir, cache);
  }

  return {
    found,
    fromCache: known.size,
    scanned: scan.found.size,
    noneBefore: settledNone,
    dustOnly: scan.dustOnly,
    unresolved: scan.unresolved,
    failedPages: scan.failedPages,
    pagesRead: scan.pagesRead,
  };
}

/**
 * Funders that were paid by a wallet they themselves funded.
 *
 * Money going BOTH ways between two addresses is a different kind of
 * observation from money going one way, and it needs no threshold to state. A
 * bridge, an exchange and a faucet all pay outward and none of them get paid
 * back by the wallet they funded. This was the strongest single thing found by
 * hand on ARCANINE: the address that funded a wallet which took out $448,000
 * had itself been funded BY that same wallet.
 *
 * Returns funder -> the wallet the money came back from. Only checked over the
 * blocks the fan-out pass actually read, so an absence here is "not seen in that
 * window", never "did not happen".
 */
export function findReciprocal(funderMembers, paidBy) {
  const out = new Map();
  for (const [funder, members] of funderMembers) {
    const back = paidBy?.get(funder);
    if (!back) continue;
    const hit = members.find((m) => back.has(m));
    if (hit) out.set(funder, hit);
  }
  return out;
}

/**
 * The token's creation block from the committed Arc index, if that file is
 * around.
 *
 * A hint, not a dependency: the tool runs standalone when the file is missing.
 * It is here because the bisection below CANNOT WORK on this chain right now.
 * Archive `eth_getCode` is served by exactly one of the two public endpoints,
 * and that one is the throttled one, so a 24-probe dependent chain runs out of
 * budget before it finishes. Measured: 21 probes and 52 throttles in 94 seconds,
 * then a give-up. Falling back to block 0 is correct but costs about 460 extra
 * pages on a token deployed a third of the way up the chain.
 *
 * ark-web already generates this index and its own holders route reads
 * createdBlock out of it, so the number exists and is free to read. Whatever it
 * says is CHECKED against the scan it produces: see the mint check in main.
 */
export function indexedCreatedBlock(token, roots) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = roots ?? [
    path.join(here, "..", "..", "ark-web", "public", "arc-tokens.json"),
    path.join(process.cwd(), "ark-web", "public", "arc-tokens.json"),
    path.join(process.cwd(), "public", "arc-tokens.json"),
  ];
  for (const file of candidates) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      for (const t of raw.tokens ?? []) {
        if (String(t.address ?? "").toLowerCase() !== String(token).toLowerCase()) continue;
        const b = Number(t.createdBlock ?? 0);
        if (Number.isFinite(b) && b > 0) return BigInt(b);
      }
    } catch {
      // Missing or unreadable is the normal case outside this repo.
    }
  }
  return null;
}

/**
 * First block at which the token has code, by bisection. ~25 calls, versus the
 * 1,800 paged requests a scan from genesis would cost.
 *
 * Retried as a WHOLE, not just per call, and this matters more than it looks. A
 * bisection is 25 dependent calls, so one permanent failure anywhere in it
 * abandons the answer. The first version gave up on that and fell back to a
 * recent window, which produced a report covering 22% of supply that announced
 * itself as covering the token: every share understated, every cluster
 * potentially invisible, and nothing on screen saying so. A transient throttle
 * must never be read as "this node has no archive".
 */
export async function findDeployBlock(token, latest, attempts = 3, budgetMs = 90_000) {
  // A hard wall-clock budget, because the retry ladder underneath makes the
  // worst case unbounded in a way the attempt count hides: 25 sequential probes,
  // each up to 8 tries, each waiting on an endpoint cooldown. Both public Arc
  // endpoints throttling at once turned "locate the deploy block" into minutes
  // of silence before the scan it is supposed to make cheaper had even started.
  // Failing here costs a slower scan; hanging here costs the run.
  const deadline = Date.now() + budgetMs;

  /**
   * One probe, retried until the budget runs out rather than under the shared
   * ceiling in `rpc`.
   *
   * Archive `eth_getCode` on Arc is served by exactly ONE of the two public
   * endpoints, and that one is also the throttled one. A bisection is 24
   * DEPENDENT probes, so the failure rates multiply: at a 10% chance of
   * exhausting a probe's retries, a 24-probe chain fails 92% of the time, which
   * is why this used to fail on essentially every run. Each individual probe is
   * cheap and there are only two dozen of them, so the right shape is to be
   * stubborn per probe and bounded overall.
   */
  const codeAt = async (bn) => {
    if (Date.now() > deadline) throw new Error("deploy-block bisection ran out of time");
    const c = await patientRpc("eth_getCode", [token, hex(bn)], deadline);
    // Never "no code" by default. A missing answer here does not just slow the
    // scan down, it moves the bisection LATER, which starts the whole report
    // after the token already had holders. Throwing sends it round the retry
    // loop instead, and the loop is bounded by the deadline above.
    if (typeof c !== "string") throw new Error("eth_getCode returned no code string");
    return c !== "0x";
  };
  for (let a = 0; a < attempts; a++) {
    if (Date.now() > deadline) return null;
    try {
      if (await codeAt(0n)) return 0n;
      let lo = 0n;
      let hi = latest;
      while (lo < hi) {
        const mid = (lo + hi) / 2n;
        if (await codeAt(mid)) hi = mid;
        else lo = mid + 1n;
      }
      // Prove the answer instead of trusting the walk. A bisection is only sound
      // if every probe told the truth, and an endpoint serving a pruned state
      // answers "no code" for a block it simply cannot see. That is not an
      // error, so nothing above would catch it, and the bisection would land
      // LATE: a scan floor after the token already had holders, silently missing
      // them. Two calls turn that into a detected failure.
      if (lo > 0n && (!(await codeAt(lo)) || (await codeAt(lo - 1n)))) continue;
      return lo;
    } catch {
      await sleep(1000 * (a + 1));
    }
  }
  return null;
}

// ------------------------------------------------------------------ report --

export const commas = (n) => Number(n).toLocaleString("en-US");
// ".." rather than an ellipsis: this prints to a Windows console often enough,
// and a single non-ASCII character there turns an address into mojibake.
export const short = (a) => `${a.slice(0, 10)}..${a.slice(-4)}`;

/** A block span as something a person can judge. Approximate by construction:
 *  it sits next to the exact block count, never instead of it. */
export function humanSpan(blocks) {
  const s = Number(blocks) * SECONDS_PER_BLOCK;
  if (s < 90) return `~${Math.round(s)}s`;
  if (s < 5400) return `~${Math.round(s / 60)}min`;
  if (s < 172800) return `~${(s / 3600).toFixed(1)}h`;
  return `~${(s / 86400).toFixed(1)}d`;
}

function printCluster(c, i) {
  const sig = clusterSignals(c);
  console.log("");
  console.log(
    `  #${i + 1}  funder ${c.funder}` +
      (c.funderIsHolder ? "  (holds the token itself)" : "")
  );
  console.log(
    `      ${c.walletCount} wallets   ${c.supplyPct.toFixed(3)}% of supply   ` +
      `${c.circulatingPct.toFixed(3)}% of circulating   ${sig.matched} matching signal${sig.matched === 1 ? "" : "s"}`
  );
  // What the funder was checked for, printed whether or not it cleared. An
  // exclusion nobody can see is indistinguishable from a bug, and so is the
  // absence of one.
  console.log(
    `      funder checks: ${c.verdict.codeUnknown ? "CODE CHECK FAILED, not confirmed a wallet" : "EOA (no bytecode)"}` +
      `, fan-out ${c.verdict.fanOut}` +
      `${c.verdict.fanOutComplete ? "" : "+ (measurement incomplete, so not cleared)"}` +
      `, nonce ${c.verdict.nonceAtFunding} at first funding`
  );
  if (c.funding.n >= 2) {
    console.log(
      `      funded across blocks ${commas(c.funding.first)} to ${commas(c.funding.last)} ` +
        `(span ${commas(c.funding.span)}, ${humanSpan(c.funding.span)})`
    );
  }
  if (c.amounts.n >= 1) {
    const same = c.amounts.modeCount > 1
      ? `${c.amounts.modeCount} of ${c.amounts.n} identical at ${fmtUsd6(c.amounts.mode)}`
      : `${c.amounts.distinct} distinct amounts, median ${fmtUsd6(c.amounts.median)}`;
    console.log(
      `      funding amounts: ${same}, spread ${c.amounts.spreadPct.toFixed(1)}%` +
        (c.amounts.dust ? `, ${c.amounts.dust} of them dust` : "")
    );
  }
  if (c.firstBuys.n >= 2) {
    console.log(
      `      first acquisitions blocks ${commas(c.firstBuys.first)} to ${commas(c.firstBuys.last)} ` +
        `(span ${commas(c.firstBuys.span)}, ${humanSpan(c.firstBuys.span)})`
    );
  }
  for (const r of sig.signals) console.log(`      - ${r}`);
  for (const r of sig.against) console.log(`      - AGAINST: ${r}`);
  for (const w of c.wallets) {
    if (!w.precededByDust) continue;
    console.log(
      `      - note: ${short(w.holder)} had an earlier ${fmtUsd6(w.precededByDust.value6)} from ` +
        `${short(w.precededByDust.from)} at block ${commas(w.precededByDust.block)}, too small to be the funding`
    );
  }
  console.log("      " + "wallet".padEnd(44) + "%supply".padStart(9) + "  funded".padStart(12) + "   at block   first buy");
  for (const w of c.wallets) {
    const pctW = pctOfSupply(w.balance, c.totalSupply ?? 0n);
    console.log(
      "      " + (w.holder + (w.isFunder ? " *" : "")).padEnd(44) +
        (w.supplyPct ?? pctW).toFixed(3).padStart(9) +
        (w.isFunder ? "        -" : fmtUsd6(w.value6)).padStart(12) +
        `   ${w.isFunder ? "-".padStart(10) : commas(w.block).padStart(10)}   ${w.firstBuyBlock ? commas(w.firstBuyBlock) : "-"}`
    );
  }
}

// -------------------------------------------------------------------- main --

function parseArgs(argv) {
  const args = argv.slice(2);
  const token = args.find((a) => /^0x[0-9a-fA-F]{40}$/.test(a));
  const flag = (name, dflt) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith("--") ? args[i + 1] : dflt;
  };
  return {
    token: token ? token.toLowerCase() : null,
    rpc: flag("--rpc", process.env.ARC_RPC_URL || null),
    minSharePct: Number(flag("--min-share", DEFAULTS.minSharePct)),
    top: Number(flag("--top", DEFAULTS.top)),
    minClusterSharePct: Number(flag("--min-cluster-share", DEFAULTS.minClusterSharePct)),
    fanOut: Number(flag("--fanout", DEFAULTS.fanOut)),
    fanOutPages: Number(flag("--fanout-pages", DEFAULTS.fanOutPages)),
    concurrency: Number(flag("--concurrency", DEFAULTS.concurrency)),
    fundingFrom: BigInt(flag("--funding-from", "0")),
    from: flag("--from", null),
    json: args.includes("--json"),
    // OFF by default. This is a forensic CLI and correctness beats speed: a
    // reader should not have to wonder whether a number came from the chain or
    // from a file. --cache is for iterating on the tool itself.
    cache: args.includes("--cache"),
    cacheDir: flag("--cache-dir", path.join(path.dirname(fileURLToPath(import.meta.url)), ".cache")),
    showAll: args.includes("--all"),
  };
}

async function main() {
  const opt = parseArgs(process.argv);
  if (!opt.token) {
    console.error(
      "usage: node tools/cluster.mjs <token> [--rpc URL] [--min-share PCT] [--top N]\n" +
        "                              [--min-cluster-share PCT] [--fanout N] [--all]\n" +
        "                              [--json] [--cache] [--concurrency N]"
    );
    process.exit(1);
  }
  const started = Date.now();
  // --rpc wins, then the private endpoint from .env, then the public two. The
  // private one is never named beyond its host: its path carries an API key.
  if (opt.rpc) RPCS = [opt.rpc, ...DEFAULT_RPCS.filter((u) => u !== opt.rpc)];
  else if (useEnvRpc()) say(`  using the private endpoint from .env (${endpointLabel(RPCS[0])})
`);
  // supply-buy.mjs has its own transport for the handful of reads borrowed from
  // it. Point it at the same preferred endpoint so a plan is never read from one
  // chain view and a cluster from another.
  setRpc(RPCS[0]);

  const say = (s) => {
    if (!opt.json) process.stderr.write(s);
  };

  const head = BigInt(await rpc("eth_blockNumber", []));

  // Say what is wrong in words. Handed an address that is not a token, the
  // reads below fail deep inside an ABI decoder and surface as "Cannot convert
  // 0x to a BigInt", which sends the reader looking for a bug in this tool
  // rather than at the address they typed.
  const [meta, pool] = await Promise.all([
    readToken(opt.token).catch(() => null),
    findPool(opt.token).catch(() => null),
  ]);
  if (!meta || meta.totalSupply === undefined) {
    throw new Error(
      `${opt.token} does not answer totalSupply() on chain ${CHAIN_ID}, so it is not an ERC-20 token there`
    );
  }
  const totalSupply = meta.totalSupply;

  // Labels and the set of addresses that are not holders in the sense a holder
  // list means. An unlabelled pool is counted as the largest holder AND as
  // circulating supply, which silently inflates every share in this report.
  const labels = {...KNOWN_LABEL};
  labels[opt.token] = "the token itself";
  if (pool?.pool) labels[pool.pool] = `uniswap pool ${pool.fee / 10000}%`;
  for (const alt of pool?.alternatives ?? []) labels[alt.pool] = `uniswap pool ${alt.fee / 10000}%`;
  const excluded = new Set(Object.keys(labels));

  let fromBlock;
  let deployBlockKnown = true;
  let floorSource = "--from";
  const indexed = opt.from ? null : indexedCreatedBlock(opt.token);
  if (opt.from) {
    fromBlock = BigInt(opt.from);
    deployBlockKnown = false;
  } else if (indexed !== null) {
    fromBlock = indexed;
    floorSource = "arc-tokens.json";
    say(`  deploy block ${fromBlock} (from the committed Arc index)\n`);
  } else {
    floorSource = "bisection";
    say("  locating deploy block ... ");
    fromBlock = await findDeployBlock(opt.token, head);
    if (fromBlock === null) {
      // Genesis, not a recent window. A short window makes a token look like it
      // has fewer holders and smaller clusters than it has, and the shortfall is
      // invisible unless someone reads the accounted-for line. Scanning from
      // zero is slow and right; the operator can override with --from.
      deployBlockKnown = false;
      floorSource = "block 0 fallback";
      fromBlock = 0n;
      say("FAILED. Falling back to a full scan from block 0, which is slow.\n");
      say("  Pass --from <block> if you know when the token was deployed.\n");
    } else {
      say(`${fromBlock}\n`);
    }
  }

  // ---- pass 1: the token's own transfers, resumed from cache where possible.
  const cached = opt.cache ? readCache(opt.cacheDir, opt.token) : null;
  let logs = [];
  let scanFrom = fromBlock;
  if (cached?.transfers && BigInt(cached.transfersFrom ?? -1) === fromBlock) {
    logs = cached.transfers;
    scanFrom = BigInt(cached.transfersTo) + 1n;
    say(`  cache: ${commas(logs.length)} transfers through block ${commas(cached.transfersTo)}\n`);
  }
  let tokenFailedPages = 0;
  if (scanFrom <= head) {
    const total = pagesFor(scanFrom, head).length;
    say(`  scanning ${commas(head - scanFrom + 1n)} blocks of transfers in ${commas(total)} pages ...\n`);
    const res = await scanTokenTransfers(opt.token, scanFrom, head, {
      concurrency: opt.concurrency,
      onProgress: (d, n, f) => {
        if (n > 8 && d % 25 === 0) say(`\r    ${d}/${n} pages, ${f} failed`);
      },
    });
    if (total > 8) say("\n");
    tokenFailedPages = res.failedPages;
    logs = [...logs, ...res.logs].sort((a, b) => a.b - b.b);
  }
  if (opt.cache) {
    writeCache(opt.cacheDir, opt.token, {
      ...(cached ?? {}),
      transfersFrom: fromBlock.toString(),
      transfersTo: head.toString(),
      transfers: logs,
    });
  }

  // Check the floor against what the scan actually found, rather than trusting
  // whichever source supplied it. A token's very first Transfer is its mint,
  // from the zero address. If the earliest log in the window is not one, the
  // window opened after the token already existed and holders whose history is
  // entirely behind it are missing. That is the same failure the accounted-for
  // line catches, said earlier and in words, and it is the check that makes it
  // safe to take a block number out of a file rather than off the chain.
  const floorVerified = logs.length > 0 && logs[0].f === ZERO;

  // Candidates, first inbound block, and first acquisition FROM THE POOL, which
  // is the one that means "bought" rather than "was sent some".
  const candidates = new Set();
  const firstTouch = new Map();
  const firstBuy = new Map();
  const poolSet = new Set([pool?.pool, ...(pool?.alternatives ?? []).map((a) => a.pool)].filter(Boolean));
  for (const l of logs) {
    candidates.add(l.f);
    candidates.add(l.t);
    if (!firstTouch.has(l.t)) firstTouch.set(l.t, l.b);
    if (poolSet.has(l.f) && !firstBuy.has(l.t)) firstBuy.set(l.t, l.b);
  }
  for (const b of [ZERO, DEAD]) candidates.delete(b);

  // ---- pass 2: exact balances.
  say(`  reading ${commas(candidates.size)} balances via Multicall3 ...\n`);
  const balances = await readBalances(opt.token, [...candidates], (d, n) => {
    say(`\r    ${d}/${n}`);
  });
  say("\n");

  const holders = [...balances.entries()]
    .filter(([, v]) => v > 0n)
    .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0));
  const circulating = holders.reduce((s, [a, v]) => (excluded.has(a) ? s : s + v), 0n);
  const accounted = holders.reduce((s, [, v]) => s + v, 0n);

  // ---- the analysis set: holders big enough that a cluster of them could matter.
  // pct of supply, carried to two decimal places of a percent. Written as one
  // multiply before the divide so the whole thing stays in integers: a
  // 0.01%-of-1e27 floor is exact here and is 1e23 rounded to a double.
  const minRaw = (totalSupply * BigInt(Math.round(opt.minSharePct * 100))) / 10_000n;
  const analysed = holders
    .filter(([a, v]) => !excluded.has(a) && v >= minRaw)
    .slice(0, opt.top);

  if (analysed.length === 0) {
    console.log("\n  No holder is large enough to analyse at --min-share " + opt.minSharePct + "%.\n");
    return;
  }

  // ---- pass 3: who funded each of them.
  const targets = new Map(
    analysed.map(([a]) => [a, firstTouch.get(a) ?? Number(head)])
  );
  let fundings = new Map();
  let fundingScan = {failedPages: 0, pagesRead: 0, scannedTo: opt.fundingFrom - 1n, unresolved: [], unfunded: []};
  const cachedFunding = new Map(Object.entries(cached?.funding ?? {}));
  const sameFloor = BigInt(cached?.fundingFrom ?? -1) === opt.fundingFrom;
  // The settled negatives from a previous run. Without these, the handful of
  // wallets that were never funded before they got the token are re-searched
  // from block zero on EVERY run - the most expensive question in the tool,
  // asked again to get the same answer. Seven such wallets cost ARCANINE its
  // entire 1,833-page funding scan on a run that was otherwise fully cached.
  const cachedUnfunded = new Set(sameFloor ? cached?.unfunded ?? [] : []);
  const unfunded = new Set();
  const needed = new Map();
  for (const [a, ft] of targets) {
    const hit = cachedFunding.get(a);
    if (hit && sameFloor) {
      fundings.set(a, {...hit, value6: BigInt(hit.value6)});
    } else if (cachedUnfunded.has(a)) {
      unfunded.add(a);
    } else {
      needed.set(a, ft);
    }
  }
  if (fundings.size > 0) say(`  cache: first funder known for ${commas(fundings.size)} wallets\n`);
  if (unfunded.size > 0) say(`  cache: ${commas(unfunded.size)} wallets already shown to have no funding before acquiring\n`);

  if (needed.size > 0) {
    say(`  finding the first USDC funding of ${commas(needed.size)} wallets ...\n`);
    fundingScan = await scanFunding(needed, opt.fundingFrom, head, {
      concurrency: opt.concurrency,
      onProgress: (at, to, found, left, pages) => {
        say(`\r    block ${commas(at)}/${commas(to)}  found ${found}  left ${left}  (${pages} pages)`);
      },
    });
    say("\n");
    for (const [a, f] of fundingScan.found) fundings.set(a, f);
    for (const a of fundingScan.unfunded) unfunded.add(a);
  }

  if (opt.cache) {
    const store = {};
    for (const [a, f] of fundings) {
      store[a] = {funder: f.funder, block: f.block, value6: f.value6.toString(), txHash: f.txHash, emitter: f.emitter};
    }
    writeCache(opt.cacheDir, opt.token, {
      ...(readCache(opt.cacheDir, opt.token) ?? {}),
      fundingFrom: opt.fundingFrom.toString(),
      funding: store,
      unfunded: [...unfunded],
    });
  }

  for (const [a, f] of fundings) f.firstBuyBlock = firstBuy.get(a) ?? firstTouch.get(a) ?? null;

  // ---- who among the funders is infrastructure.
  const funderBlocks = new Map();
  const fundedBy = new Map(); // funder -> the wallets it funded
  let reciprocals = new Map();
  for (const [holder, f] of fundings) {
    if (!f?.funder) continue;
    const k = f.funder.toLowerCase();
    if (NEVER_A_FUNDER.has(k) || excluded.has(k)) continue;
    if (!funderBlocks.has(k)) funderBlocks.set(k, []);
    funderBlocks.get(k).push(f.block);
    if (!fundedBy.has(k)) fundedBy.set(k, []);
    fundedBy.get(k).push(holder);
  }
  // Only funders that could form a cluster are worth investigating. One wallet
  // is not a cluster, and the fan-out pass is the expensive one.
  const candidateFunders = [...funderBlocks].filter(([, b]) => b.length >= 2);
  const funders = new Map();

  if (candidateFunders.length > 0) {
    say(`  checking ${candidateFunders.length} candidate funders for code and nonce ...\n`);
    await Promise.all(
      candidateFunders.map(async ([addr, blocks]) => {
        const at = Math.min(...blocks);
        // null, not a default, when the call does not come back. A failed
        // eth_getCode used to be swallowed as "0x", which means "no code", which
        // means "this is a person" - so a dropped request promoted a contract
        // into a reported cluster. It happened: one funder read as a 528-address
        // bridge on the run where its code check failed and as a plain contract
        // on the run where it did not. Every default here has to lean away from
        // accusing someone, and "unknown" is not "innocent".
        const deadline = Date.now() + 45_000;
        const [code, nonce] = await Promise.all([
          patientRpc("eth_getCode", [addr, "latest"], deadline).catch(() => null),
          patientRpc("eth_getTransactionCount", [addr, hex(BigInt(at))], deadline).catch(() => null),
        ]);
        funders.set(addr, {
          address: addr,
          hasCode: code === null ? null : code !== "0x",
          nonceAtFunding: nonce === null ? 0 : Number(BigInt(nonce)),
          nonceKnown: nonce !== null,
          fanOut: 0,
          fanOutComplete: false,
        });
      })
    );

    // Fan-out only for the ones code did not already settle. A contract is
    // already infrastructure; paying for its fan-out buys nothing.
    const needFanOut = new Map(
      candidateFunders.filter(([a]) => !funders.get(a)?.hasCode)
    );
    if (needFanOut.size > 0) {
      say(`  measuring fan-out for ${needFanOut.size} funders ...\n`);
      const fo = await scanFanOut(needFanOut, head, {
        concurrency: opt.concurrency,
        window: DEFAULTS.fanOutWindow,
        maxPages: opt.fanOutPages,
        onProgress: (d, n) => {
          if (d % 25 === 0) say(`\r    ${d}/${n} pages`);
        },
      });
      say("\n");
      for (const [a, n] of fo.fanOut) {
        const f = funders.get(a);
        if (f) {
          f.fanOut = n;
          f.fanOutComplete = fo.complete;
        }
      }
      reciprocals = findReciprocal(
        new Map([...needFanOut.keys()].map((a) => [a, fundedBy.get(a) ?? []])),
        fo.paidBy
      );
      if (reciprocals.size > 0) {
        say(`  ${reciprocals.size} funder(s) were themselves paid by a wallet they funded
`);
      }
      fundingScan.fanOutComplete = fo.complete;
      fundingScan.fanOutPages = fo.pages;
    }
  }

  // ---- clusters.
  const balancesForCluster = new Map(holders);
  const all = buildClusters({
    fundings,
    balances: balancesForCluster,
    funders,
    totalSupply,
    circulating,
    excluded,
    thresholds: {fanOut: opt.fanOut},
    reciprocals,
  }).map((c) => ({
    ...c,
    totalSupply,
    wallets: c.wallets.map((w) => ({...w, supplyPct: pctOfSupply(w.balance, totalSupply)})),
  }));

  const reportable = all.filter(
    (c) => !c.infrastructure && (opt.showAll || c.supplyPct >= opt.minClusterSharePct)
  );
  const infra = all.filter((c) => c.infrastructure);
  const elapsed = (Date.now() - started) / 1000;

  if (opt.json) {
    console.log(
      JSON.stringify(
        {
          chainId: CHAIN_ID,
          token: opt.token,
          symbol: meta.symbol,
          name: meta.name,
          decimals: meta.decimals,
          totalSupply: totalSupply.toString(),
          circulating: circulating.toString(),
          pool: pool?.pool ?? null,
          headBlock: head.toString(),
          scannedFromBlock: fromBlock.toString(),
          scanFloorSource: floorSource,
          scanFloorConfirmedByMint: floorVerified,
          deployBlockKnown,
          transfers: logs.length,
          holders: holders.length,
          analysed: analysed.length,
          fundingResolved: fundings.size,
          fundingUnresolved: analysed.length - fundings.size,
          /// Searched in full and genuinely never funded before acquiring: a
          /// fact about the wallet.
          fundingNoneBeforeAcquiring: unfunded.size,
          /// Not searched in full: a fact about this scan, and the reason a
          /// zero-cluster result is not a clean bill of health.
          fundingNotSearchedInFull: Math.max(analysed.length - fundings.size - unfunded.size, 0),
          fundingScannedTo: fundingScan.scannedTo.toString(),
          failedPages: {token: tokenFailedPages, funding: fundingScan.failedPages},
          rpcCalls: rpcStats.calls,
          elapsedSeconds: Number(elapsed.toFixed(1)),
          clusters: reportable.map((c) => ({
            funder: c.funder,
            funderIsHolder: c.funderIsHolder,
            wallets: c.walletCount,
            combined: c.combined.toString(),
            supplyPct: c.supplyPct,
            circulatingPct: c.circulatingPct,
            signals: clusterSignals(c),
            fundingSpanBlocks: Number(c.funding.span),
            firstBuySpanBlocks: Number(c.firstBuys.span),
            amountModeUsd6: c.amounts.mode.toString(),
            amountModeCount: c.amounts.modeCount,
            members: c.wallets.map((w) => ({
              address: w.holder,
              isFunder: w.isFunder,
              balance: w.balance.toString(),
              supplyPct: w.supplyPct,
              fundedUsd6: w.value6?.toString() ?? null,
              fundedAtBlock: w.block ?? null,
              firstBuyBlock: w.firstBuyBlock ?? null,
            })),
          })),
          infrastructureFunders: infra.map((c) => ({
            funder: c.funder,
            wallets: c.walletCount,
            supplyPct: c.supplyPct,
            reason: c.verdict.reason,
          })),
          disclaimer:
            "Shared funding is evidence of a common source, not proof of a single owner. " +
            "An OTC desk, a market maker and a friend group all fund many wallets legitimately.",
        },
        null,
        2
      )
    );
    return;
  }

  // ---------------------------------------------------------------- output --
  console.log("");
  console.log(`  ${meta.name} ($${meta.symbol})   ${opt.token}`);
  console.log(
    `  holders ${commas(holders.length)}   transfers ${commas(logs.length)}   ` +
      `${deployBlockKnown ? "deployed block" : "scanned from block"} ${commas(fromBlock)}   head ${commas(head)}`
  );
  if (poolSet.size === 0) {
    console.log("  pools: NONE IDENTIFIED. Every share below is overstated, because an");
    console.log("         unlabelled pool counts as the largest holder and as circulating.");
  } else {
    console.log(
      `  pool ${pool.pool} (${pctOfSupply(balances.get(pool.pool) ?? 0n, totalSupply).toFixed(2)}% of supply, excluded)`
    );
  }
  // THE honesty number for pass 1. Every balance above is read live and is
  // exact, but an address whose transfers all fall outside the scanned window is
  // never nominated at all. At 99%+ the holder set is effectively complete; a
  // low number means the window was too short and no cluster below can be read
  // as the whole picture.
  console.log(
    `  holdings accounted for: ${pctOfSupply(accounted, totalSupply).toFixed(2)}% of supply` +
      (tokenFailedPages ? `   (${tokenFailedPages} transfer pages failed)` : "")
  );
  if (floorVerified) {
    console.log(`  scan floor ${commas(fromBlock)} (${floorSource}), confirmed: the first log in it is the mint`);
  } else {
    console.log(`  !! scan floor ${commas(fromBlock)} (${floorSource}) is NOT confirmed: the first log in`);
    console.log("     the window is not a mint, so the token existed before it and a holder");
    console.log("     whose whole history predates it is missing from this report");
  }

  console.log("");
  console.log("  COVERAGE");
  console.log(
    `    analysed ${commas(analysed.length)} of ${commas(holders.length)} holders ` +
      `(every holder at or above ${opt.minSharePct}% of supply)`
  );
  const unresolved = analysed.length - fundings.size;
  const gaps = unresolved - unfunded.size;
  console.log(
    `    first funder found for ${commas(fundings.size)}, not found for ${commas(unresolved)}`
  );
  if (unfunded.size > 0) {
    console.log(
      `    ${commas(unfunded.size)} of those were searched in full and held no USDC before`
    );
    console.log("    receiving the token, so they were sent tokens rather than buying them");
  }
  if (gaps > 0 || fundingScan.failedPages) {
    // Two different things land in the same bucket, and only one of them is a
    // statement about the WALLET. Never printed together: "no funder found"
    // reads as "was airdropped", which is a claim about a person, while a page
    // this scan failed to read is a claim about this scan.
    console.log(
      `    !! ${commas(Math.max(gaps, 0))} were NOT searched in full` +
        (fundingScan.failedPages ? ` and ${fundingScan.failedPages} funding pages failed` : "") +
        ", so those are"
    );
    console.log("    gaps in this scan rather than wallets that were handed tokens.");
    console.log("    Re-run to close them: the cache keeps everything already resolved.");
  }

  console.log("");
  if (reportable.length === 0) {
    console.log(`  NO CLUSTER above ${opt.minClusterSharePct}% of supply.`);
    console.log("  Either the holders were funded independently, or every shared funder");
    console.log("  is infrastructure. This is a negative result, not a clean bill of health:");
    console.log("  see the coverage figures above for how much of the token it covers.");
  } else {
    console.log(`  CLUSTERS, ranked by combined share of supply (${reportable.length} above ${opt.minClusterSharePct}%)`);
    // Summed over the UNION of the wallets, not over the clusters. A wallet can
    // sit in two clusters at once: on Architects, 0xefdc7784 is the head of one
    // and a funded member of another, because it was funded by someone before
    // it funded others. Adding cluster totals counts it twice and inflates the
    // one headline figure a reader is most likely to quote.
    const clusteredWallets = new Map();
    for (const c of reportable) for (const w of c.wallets) clusteredWallets.set(w.holder, w.balance);
    const totalClustered = [...clusteredWallets.values()].reduce((s, v) => s + v, 0n);
    console.log(
      `  ${commas(clusteredWallets.size)} distinct wallets, holding ` +
        `${pctOfSupply(totalClustered, totalSupply).toFixed(2)}% of supply, ` +
        `${pctOfSupply(totalClustered, circulating).toFixed(2)}% of circulating.`
    );
    reportable.forEach((c, i) => printCluster(c, i));
  }

  if (infra.length > 0) {
    console.log("");
    console.log(`  EXCLUDED AS INFRASTRUCTURE (${infra.length}), which is why the numbers above are not nonsense:`);
    for (const c of infra.slice(0, 12)) {
      console.log(
        `    ${short(c.funder)}  ${String(c.walletCount).padStart(4)} wallets  ` +
          `${c.supplyPct.toFixed(2).padStart(6)}% of supply   ${c.verdict.reason}`
      );
    }
    if (infra.length > 12) console.log(`    ... and ${infra.length - 12} more`);
  }

  console.log("");
  console.log("  WHAT THIS IS AND IS NOT");
  console.log("  Shared funding is EVIDENCE of a common source. It is NOT proof of a single");
  console.log("  owner. An OTC desk pays many buyers, a market maker funds its own venues,");
  console.log("  and a group of friends splits one bridge transfer. Read the supporting");
  console.log("  signals, not the headline: identical amounts, minutes apart, followed by");
  console.log("  buys in the same block, is a script. Varied amounts weeks apart is a desk.");
  console.log("  Clustering here is ONE HOP: the direct funder only, never a funding chain,");
  console.log("  so one wallet can appear in two clusters: funded by one, funding others.");
  console.log("");
  console.log(
    `  ${rpcStats.calls} RPC calls (${rpcStats.retries} retries, ${rpcStats.rateLimited} rate limited, ` +
      `${rpcStats.failed} gave up) in ${elapsed.toFixed(1)}s`
  );
  console.log("");
}

// Only run when this file IS the program. `main()` at module scope would make
// every export above a trap: importing one pure helper for a test would kick off
// a multi-thousand-page chain scan, and the import itself looks harmless.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error("\n" + String(e.message ?? e));
    process.exit(1);
  });
}
