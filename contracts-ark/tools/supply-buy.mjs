#!/usr/bin/env node
/**
 * Buy a stated share of a token's supply across several wallets, and price the
 * buys the way they will actually happen: one after another, each one paying
 * the price the one before it left behind.
 *
 *   node tools/supply-buy.mjs --config supply-buy.config.json
 *   node tools/supply-buy.mjs --token 0x.. --target 3 --wallets 0xa:3,0xb:2,0xc:1
 *
 *   --target N        percent of TOTAL SUPPLY to acquire across all wallets
 *   --wallets SPEC    addr:weight,... or addr:40%,... (percent OF THE TARGET)
 *   --plan            (default) price it, broadcast nothing
 *   --print-commands  emit the `cast send` lines, keys left as $VAR. A capped
 *                     row comes out commented, because --execute refuses the
 *                     same plan and these two send identical transactions.
 *   --execute         actually buy. Requires --max-usdc and a key per wallet.
 *   --check           read live balances and report what was actually acquired
 *   --json            machine-readable plan
 *
 * WHY THIS TOOL EXISTS, and what it refuses to do
 *
 * The naive version of this is a spreadsheet: take the spot price, multiply by
 * the tokens you want, divide across the wallets. That answer is not merely
 * imprecise, it is wrong in a direction that always flatters the plan. Each buy
 * moves the price for the next one, so wallet five pays substantially more per
 * token than wallet one, and the total is not the target times spot. Pricing
 * every wallet at spot understates the cost of a 25%-of-supply raid by a factor
 * that grows with the size of the raid. So every row here is simulated against
 * the pool state the previous row left behind.
 *
 * Three things this tool CANNOT know, printed with every plan rather than
 * buried here:
 *
 *   1. The quote assumes liquidity is constant, which it is only between two
 *      initialized ticks. So the plan STOPS at that boundary rather than
 *      extrapolating through it. Every row it prints is exact arithmetic, and
 *      the part of a target that does not fit is reported as unpriced rather
 *      than guessed. Real pools usually do hold more liquidity past the
 *      boundary, so a shortfall here is a limit of the tool, not of the market.
 *      Extrapolating instead was tried and is why this rule exists: on a
 *      concentrated pool the constant-liquidity formula went asymptotic and
 *      produced a straight-faced two-billion-dollar plan.
 *   2. Anyone else trading in the same blocks changes the outcome, including
 *      someone front-running a visibly sequential campaign.
 *   3. The token may tax buys. Ark tokens are asked (`currentTaxes()`); a token
 *      that does not answer is reported as unknown, not assumed to be zero.
 *
 * ARC SPECIFICS that shape the transactions
 *
 *   - The gas token IS USDC. `msg.value` must be 0 on every router call, there
 *     is no wrapped native, and `refundETH`/`unwrapWETH9` must never be called
 *     even though SwapRouter02 carries them (its WETH9() is a stub that
 *     reverts). A wallet therefore pays for its own gas out of the same balance
 *     it is spending, so it cannot spend all of it. Hence the gas buffer.
 *   - Native (18dp) and the 0x3600 ERC-20 view (6dp) are ONE balance, exactly
 *     1e12 apart. Funding a wallet is a plain native send; no wrapping.
 *   - There is no Quoter deployed on Arc, canonical or otherwise. Quotes are
 *     computed here from slot0 and liquidity.
 *   - Token ordering is not fixed: 0x3600 sits about 21% up the address space,
 *     so roughly one token in five sorts below it and token0/token1 flip. The
 *     pool is asked which is which; nothing here assumes.
 *
 * Verification is deliberately NOT duplicated here. `tools/holders.mjs` already
 * replays the Transfer ledger, labels the pool and protocol addresses, and
 * reports concentration against circulating supply. `--check` reads the wallet
 * balances and answers "did we get what we planned"; everything about what that
 * did to the holder distribution comes from holders.mjs, and the plan prints the
 * exact command.
 *
 * No dependencies. Signing is delegated to `cast`, which is already the house
 * tool for anything that moves USDC on Arc (revm cannot execute Arc's USDC
 * precompiles, so forge script defers its own LP mint to cast for the same
 * reason).
 */

import fs from "node:fs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

// --------------------------------------------------------------- constants --

const CHAIN_ID = 5042;
const USDC = "0x3600000000000000000000000000000000000000";
const V3_FACTORY = "0xf0db7b58379503491d857dB50AC9ece64c653918";
const SWAP_ROUTER_02 = "0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77";
const ZERO = "0x0000000000000000000000000000000000000000";
const FEE_TIERS = [100, 500, 3000, 10000];

const Q96 = 2n ** 96n;
const USDC_SCALE = 1_000_000_000_000n; // native 18dp <-> the 6dp ERC-20 view
const MIN_SQRT = 4295128739n;
const MAX_SQRT = 1461446703485210103287273052203988822378723970342n;
const MIN_TICK = -887272n;
const MAX_TICK = 887272n;

const SEL = {
  name: "0x06fdde03",
  symbol: "0x95d89b41",
  decimals: "0x313ce567",
  totalSupply: "0x18160ddd",
  balanceOf: "0x70a08231",
  allowance: "0xdd62ed3e",
  getPool: "0x1698ee82",
  slot0: "0x3850c7bd",
  liquidity: "0x1a686502",
  token0: "0x0dfe1681",
  token1: "0xd21220a7",
  poolFee: "0xddca3f43",
  tickSpacing: "0xd0c93a7c",
  tickBitmap: "0x5339c296",
  ticks: "0xf30dba93",
  currentTaxes: "0xeb1e7387",
  isExempt: "0xad5dff73",
};

/** Gas the two transactions need. Generous: a tax token's transfer does far
 *  more work than a plain ERC-20's, and the buffer this feeds is cents. */
const GAS_APPROVE = 90_000n;
const GAS_SWAP = 700_000n;
/** Multiple applied to the measured gas price, and the floor under the result.
 *  Gas on Arc is trivial (1e18 wei is one dollar, so a 700k-gas swap at 25 gwei
 *  is under two cents); the floor exists so a wallet is never left unable to
 *  send anything, not because the estimate is expected to be tight. */
const GAS_SAFETY_MULT = 4n;
const GAS_BUFFER_FLOOR_6 = 250_000n; // $0.25

// --------------------------------------------------------------------- rpc --

let RPC = process.env.ARC_RPC_URL || "https://arc-mainnet-rpc.baracat.meme";
let rpcId = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** RPC is module state that `main` sets from --rpc. An importer (tools/wallets.mjs)
 *  has its own --rpc and must be able to point these same reads at it, rather
 *  than planning against one endpoint while quoting against another. */
const setRpc = (url) => {
  RPC = url;
};
const getRpc = () => RPC;

/**
 * One JSON-RPC call, with retries.
 *
 * The body is read as text and checked before parsing, because Arc's public
 * endpoints answer overload with an HTML error page rather than a JSON-RPC
 * error. `res.json()` on that throws something that reads like a network fault,
 * which is survivable, but a body starting with "<" must never be mistaken for
 * data by anything downstream.
 */
/**
 * `eth_call` via `trace_call`, for when a provider meters the two separately.
 *
 * Measured on Arc 2026-09-02: every endpoint refused `eth_call` at once — Infura
 * "project ID exceeded quota", arc-scan "temporarily out of capacity for eth_call" —
 * while on the SAME Infura endpoint `trace_call` answered 12 of 12 in 0.4s and
 * returned byte-identical results (totalSupply 1e27, name "Architects", decimals 18).
 * Providers bill these as different methods, so one budget running dry says nothing
 * about the other.
 *
 * Without it, `readToken` returns nothing and the caller reports "does not answer
 * totalSupply(), so it is not an ERC-20 token" — a real token declared fake because a
 * quota ran out. That sentence is the reason this shim exists.
 *
 * REVERTS ARE PRESERVED, verified against every shape rather than assumed:
 *
 *   real ERC-20             output=<data>  trace[0].error=null       -> return data
 *   EOA / no code           output=0x      trace[0].error=null       -> return "0x"
 *   contract, bad selector  output=0x      trace[0].error="Reverted" -> throw
 *
 * The last row is the load-bearing one: `eth_call` throws on a revert, and callers
 * read a throw as "this contract does not implement that method". Returning "0x" for
 * a revert would invert every capability check that depends on it.
 */
async function traceCallShim(params) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: ++rpcId,
      // params[0] is the call object and params[1] the block tag, the same shape
      // eth_call takes, so the trace type is the only addition.
      method: "trace_call",
      params: [params[0], ["trace"], params[1] ?? "latest"],
    }),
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
const isBudgetError = (m) =>
  /quota|out of capacity|exceeded|rate limit|too many|capacity/i.test(String(m ?? ""));

async function rpc(method, params, attempt = 0) {
  try {
    const res = await fetch(RPC, {
      method: "POST",
      headers: {"content-type": "application/json"},
      body: JSON.stringify({jsonrpc: "2.0", id: ++rpcId, method, params}),
    });
    const text = await res.text();
    if (text.trimStart().startsWith("<")) {
      throw new Error(`${method}: endpoint returned HTML, not JSON (rate limited or down)`);
    }
    const body = JSON.parse(text);
    if (body.error) {
      // The one substitution here. A spent eth_call budget does not mean the node
      // cannot execute the call, only that it will not do it under that name.
      if (method === "eth_call" && isBudgetError(body.error.message)) {
        return await traceCallShim(params);
      }
      throw new Error(`${method}: ${body.error.message}`);
    }
    return body.result;
  } catch (e) {
    // A revert is an ANSWER. Retrying it four times arrives at the same revert
    // four times slower, and the caller is already written to read a throw.
    if (e.reverted || attempt >= 4) throw e;
    await sleep(250 * 2 ** attempt);
    return rpc(method, params, attempt + 1);
  }
}

const call = (to, data) => rpc("eth_call", [{to, data}, "latest"]);
const hex = (n) => "0x" + n.toString(16);

// ------------------------------------------------------------ abi codecs ---

const encAddr = (a) => a.slice(2).toLowerCase().padStart(64, "0");
const encUint = (n) => BigInt(n).toString(16).padStart(64, "0");
const encInt = (n) => {
  let v = BigInt(n);
  if (v < 0n) v += 1n << 256n;
  return v.toString(16).padStart(64, "0");
};
const wordAt = (ret, i) => "0x" + ret.slice(2 + i * 64, 2 + (i + 1) * 64);
const uintAt = (ret, i) => BigInt(wordAt(ret, i));
const intAt = (ret, i) => {
  const v = uintAt(ret, i);
  return v >= 1n << 255n ? v - (1n << 256n) : v;
};
const addrAt = (ret, i) => "0x" + wordAt(ret, i).slice(-40).toLowerCase();

function decodeString(ret) {
  // Short-circuits to "" on anything odd rather than throwing: a missing name
  // must not kill a plan that is otherwise fine.
  try {
    const b = Buffer.from(ret.slice(2), "hex");
    const off = Number(BigInt("0x" + b.subarray(0, 32).toString("hex")));
    const len = Number(BigInt("0x" + b.subarray(off, off + 32).toString("hex")));
    return b.subarray(off + 32, off + 32 + len).toString("utf8");
  } catch {
    return "";
  }
}

// ------------------------------------------------------------- formatting --

const ceilDiv = (a, b) => (a + b - 1n) / b;
const bigMin = (a, b) => (a < b ? a : b);

function fmtUsd6(v, dp = 2) {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = a / 1_000_000n;
  const frac = (a % 1_000_000n).toString().padStart(6, "0").slice(0, dp);
  return `${neg ? "-" : ""}$${whole.toLocaleString("en-US")}${dp ? "." + frac : ""}`;
}

function fmtTokens(raw, decimals) {
  const d = 10n ** BigInt(decimals);
  const whole = raw / d;
  if (whole === 0n) {
    const frac = ((raw % d) * 10_000n) / d;
    return `0.${frac.toString().padStart(4, "0")}`;
  }
  return whole.toLocaleString("en-US");
}

/**
 * A price held as "USDC 6dp-units per whole token, scaled by 1e18", which is the
 * convention `ark-web/public/arc-tokens.json` stores, so the two can be compared
 * directly. Divide by 1e24 for dollars.
 *
 * Fixed decimal places do not work across this range: the same tool prices
 * dollar tokens and memecoins around 1e-9 USD. This keeps four significant
 * digits either way.
 */
function fmtPriceX18(p) {
  if (p === 0n) return "-";
  const DOLLARS = 10n ** 24n;
  const whole = p / DOLLARS;
  if (whole > 0n) {
    const cents = (p % DOLLARS) / 10n ** 20n; // four dp
    return `$${whole.toLocaleString("en-US")}.${cents.toString().padStart(4, "0")}`;
  }
  let lead = 0;
  let rest = p;
  while (rest < DOLLARS / 10n && lead < 24) {
    rest *= 10n;
    lead++;
  }
  const digits = ((rest * 10_000n) / DOLLARS).toString().padStart(4, "0").slice(0, 4);
  return `$0.${"0".repeat(lead)}${digits}`;
}

const pctOf = (part, whole) => (whole === 0n ? 0 : Number((part * 1_000_000n) / whole) / 10_000);

/** A premium, as a percent up to 10x and a multiplier past it. A raid on a thin
 *  pool produces four- and five-figure percentages, which are unreadable and
 *  overflow the column; "x254" is the same fact and fits. */
function fmtPremium(p) {
  if (p < 0) return `${p.toFixed(1)}%`;
  if (p >= 1000) return `x${(1 + p / 100).toFixed(0)}`;
  return `+${p.toFixed(1)}%`;
}

// ------------------------------------------------------------------ maths --

/**
 * Exact-input quote for USDC in, token out, INSIDE ONE TICK RANGE.
 *
 * This is the formula verified against live Arc pools (measured: $1 returns
 * 98.99% of spot on a 1% pool, $100 returns 98.74%, $1000 returns 96.51%). It
 * is Uniswap's own single-range arithmetic, so it is exact while liquidity does
 * not change and OPTIMISTIC once the price crosses an initialized tick, never
 * pessimistic. `rangeHeadroom()` below is what says which of the two you are in.
 *
 * Both orderings are handled because token0/token1 genuinely flip on Arc: USDC
 * at 0x3600 sits about 21% up the address space.
 */
function quoteBuy(st, usdcIn6) {
  if (st.liquidity === 0n) return null;
  if (usdcIn6 <= 0n) return null;
  const inLessFee = (usdcIn6 * BigInt(1_000_000 - st.fee)) / 1_000_000n;
  if (inLessFee === 0n) return null;

  if (st.tokenIsToken0) {
    // USDC is token1. Amount1 in, token0 out, so the price of token0 RISES.
    const sqrtNew = st.sqrtP + (inLessFee * Q96) / st.liquidity;
    if (sqrtNew >= MAX_SQRT) return null;
    const out = (st.liquidity * Q96 * (sqrtNew - st.sqrtP)) / (sqrtNew * st.sqrtP);
    return {out, sqrtNew};
  }
  // USDC is token0. Amount0 in, token1 out, so sqrtP FALLS (the pool prices
  // token1 in token0, and token1 just got more expensive).
  const sqrtNew = (st.liquidity * st.sqrtP * Q96) / (st.liquidity * Q96 + inLessFee * st.sqrtP);
  if (sqrtNew <= MIN_SQRT) return null;
  const out = (st.liquidity * (st.sqrtP - sqrtNew)) / Q96;
  return {out, sqrtNew};
}

/**
 * Exact-input quote keyed on DIRECTION rather than on intent.
 *
 * quoteBuy above answers "USDC in" and a sell needs "token in", but the two are
 * not different formulas. A v3 swap has exactly two cases and they are chosen by
 * WHICH TOKEN GOES IN, not by whether a human calls it a buy or a sell:
 *
 *   token0 in  -> sqrtP FALLS, token1 comes out
 *   token1 in  -> sqrtP RISES, token0 comes out
 *
 * Writing it once is the point. The alternative is a second copy of the
 * arithmetic for the sell side, and the failure mode of that copy is not a
 * crash: picking the wrong branch is wrong by the PRICE SQUARED while still
 * returning a plausible-looking number. On Arc that is a live risk rather than a
 * theoretical one, because USDC at 0x3600 sits about 21% up the address space,
 * so roughly one token in five sorts below it and the branch flips.
 *
 * quoteBuy stays the caller-facing name for the buy path and is proved equal to
 * this function on both orderings in tools.test.mjs, so the live measurements
 * behind it carry over rather than having to be re-earned.
 */
function quoteExactIn(st, amountIn, zeroForOne) {
  if (st.liquidity === 0n) return null;
  if (amountIn <= 0n) return null;
  const inLessFee = (amountIn * BigInt(1_000_000 - st.fee)) / 1_000_000n;
  if (inLessFee === 0n) return null;

  if (zeroForOne) {
    const sqrtNew = (st.liquidity * st.sqrtP * Q96) / (st.liquidity * Q96 + inLessFee * st.sqrtP);
    if (sqrtNew <= MIN_SQRT) return null;
    return {out: (st.liquidity * (st.sqrtP - sqrtNew)) / Q96, sqrtNew};
  }
  const sqrtNew = st.sqrtP + (inLessFee * Q96) / st.liquidity;
  if (sqrtNew >= MAX_SQRT) return null;
  return {out: (st.liquidity * Q96 * (sqrtNew - st.sqrtP)) / (sqrtNew * st.sqrtP), sqrtNew};
}

/**
 * Exact-input quote for TOKEN in, USDC out: the sell side.
 *
 * Selling is the opposite direction to buying, so the branch is the negation of
 * the one quoteBuy takes. It is written as st.tokenIsToken0 rather than copied
 * from quoteBuy with a sign flipped, because that is the single line a reader
 * has to be able to check: the token is what goes IN, so zeroForOne is true
 * exactly when the token is token0.
 *
 * This is the same rule the web app applies in both trade panels, where it reads
 * zeroForOne === (buying === usdcIsToken0). Since usdcIsToken0 is
 * !tokenIsToken0, a sell gives !(!tokenIsToken0), which is this line. Keeping
 * them in agreement is deliberate: a quote that differs between the tool and the
 * site is worse than either one being wrong on its own.
 *
 * POOL FILL ONLY. A token with a sell tax takes its cut in the transfer, before
 * the pool sees the amount, so the USDC that actually lands is lower. A caller
 * that knows the tax applies it; this function does not guess at one.
 */
function quoteSell(st, tokensIn) {
  return quoteExactIn(st, tokensIn, st.tokenIsToken0);
}

/**
 * The largest token amount this range can deliver at any price. The inverse
 * below divides by a quantity that goes to zero here, so this is the wall the
 * plan hits when a target is simply not buyable.
 *
 * It is an ASYMPTOTE, not a budget: the last few percent of it cost unbounded
 * money. `tokensToBoundary` is the limit the plan actually buys against when a
 * boundary is known, and the pool's real token balance is the other cap.
 *
 * This is not one of those caps. It exists so the report can SAY when a cap
 * sits near the asymptote, which is the case where the dollar figure beside it
 * is a mathematical limit rather than a purchase. A pool whose position spans
 * the whole range holds a real balance within a percent or two of this number,
 * so "98% of the balance" is also ~97% of the asymptote, and the last slice of
 * it prices at hundreds of times spot. Printing that total without saying so
 * would be the most flattering possible reading of an unbuyable target.
 */
function rangeMaxOut(st) {
  if (st.liquidity === 0n) return 0n;
  return st.tokenIsToken0
    ? (st.liquidity * Q96) / st.sqrtP
    : (st.liquidity * st.sqrtP) / Q96;
}

/** Tokens obtainable before the price reaches `sqrtB`, the nearest initialized
 *  tick in the direction this buying moves it. Zero once the price is there. */
function tokensToBoundary(st, sqrtB) {
  if (sqrtB === null || st.liquidity === 0n) return null;
  if (st.tokenIsToken0) {
    if (sqrtB <= st.sqrtP) return 0n;
    return (st.liquidity * Q96 * (sqrtB - st.sqrtP)) / (sqrtB * st.sqrtP);
  }
  if (sqrtB >= st.sqrtP) return 0n;
  return (st.liquidity * (st.sqrtP - sqrtB)) / Q96;
}

/**
 * Solve the other way: how much USDC buys exactly `targetOut` tokens.
 *
 * The closed form rounds up at every step, and then the result is fed back
 * through `quoteBuy` and nudged until the forward quote actually clears the
 * target. That round-trip is not defensive padding: it is the only thing that
 * catches a sign or rounding error in whichever of the two ordering branches
 * this pool did not exercise. A closed form that is quietly one branch wrong
 * produces a plausible number, which is the failure mode worth engineering
 * against.
 */
function solveUsdcIn(st, targetOut) {
  if (targetOut <= 0n || st.liquidity === 0n) return null;
  let sqrtNew, inLessFee;

  if (st.tokenIsToken0) {
    const denom = st.liquidity * Q96 - targetOut * st.sqrtP;
    if (denom <= 0n) return null; // more token0 than this range holds, at any price
    sqrtNew = ceilDiv(st.liquidity * Q96 * st.sqrtP, denom);
    if (sqrtNew >= MAX_SQRT) return null;
    inLessFee = ceilDiv(st.liquidity * (sqrtNew - st.sqrtP), Q96);
  } else {
    const drop = ceilDiv(targetOut * Q96, st.liquidity);
    if (drop >= st.sqrtP) return null;
    sqrtNew = st.sqrtP - drop;
    if (sqrtNew <= MIN_SQRT) return null;
    inLessFee = ceilDiv(st.liquidity * Q96 * (st.sqrtP - sqrtNew), sqrtNew * st.sqrtP);
  }

  let amountIn = ceilDiv(inLessFee * 1_000_000n, BigInt(1_000_000 - st.fee));
  for (let i = 0; i < 512; i++) {
    const q = quoteBuy(st, amountIn);
    if (q && q.out >= targetOut) return {amountIn, out: q.out, sqrtNew: q.sqrtNew};
    amountIn += amountIn / 1_000_000n > 0n ? amountIn / 1_000_000n : 1n;
  }
  // Not "unreachable": the guards above already returned null for that, and this
  // loop only nudges by 0.05% in total. Arriving here means the closed form and
  // the forward quote disagree by more than rounding, which is a bug in one of
  // the two ordering branches and must not be reported as a fact about the pool.
  throw new Error(
    `inversion did not round-trip for ${targetOut} tokens (token is token${st.tokenIsToken0 ? "0" : "1"}). ` +
      `This is a bug in the quote maths, not a property of the pool.`
  );
}

/** USDC 6dp-units per whole token, scaled by 1e18. */
function priceX18(sqrtP, tokenIsToken0, tokenDecimals) {
  const unit = 10n ** BigInt(tokenDecimals) * 10n ** 18n;
  return tokenIsToken0
    ? (sqrtP * sqrtP * unit) / (Q96 * Q96)
    : (Q96 * Q96 * unit) / (sqrtP * sqrtP);
}

/**
 * sqrtPriceX96 at a tick, in floating point rather than Uniswap's integer
 * TickMath.
 *
 * This DOES size real transactions, so be clear about the error rather than
 * waving at it: the result feeds `tokensToBoundary`, which is the cap a
 * range-bound wallet buys, which becomes an `amountIn` in a `cast send`. A
 * double carries 53 bits, so the returned sqrt price is off by about 1e-16
 * relative, and the cap it produces is off by the same 1e-16. On a cap measured
 * in whole tokens that is far below one wei, so it cannot move a quote; it is
 * still a floating-point number standing where an exact one could stand, and
 * the only reason that is acceptable is the size of the error.
 */
function sqrtFromTick(tick) {
  const v = Math.pow(1.0001, Number(tick) / 2) * 2 ** 96;
  if (!isFinite(v) || v <= 0) return null;
  return BigInt(Math.floor(v));
}

/** Uniswap's tick compression, including the floor for negatives that BigInt's
 *  truncating division does not do. Negative ticks are the normal case here: a
 *  6dp quote token against an 18dp token puts spot far below tick 0. */
function compressTick(tick, spacing) {
  let c = tick / spacing;
  if (tick < 0n && tick % spacing !== 0n) c -= 1n;
  return c;
}

/** Words of tick bitmap read in one direction. 128 parallel eth_calls is cheap;
 *  at the 200 spacing every Arc launch pool uses it covers the entire tick range
 *  several times over, so the scan is exhaustive there rather than bounded. */
const MAX_SCAN_WORDS = 128;

/**
 * How many bitmap words to read at once.
 *
 * This was `Promise.all` over all 128 at once, and the comment above still says
 * "128 parallel eth_calls is cheap". That was true while eth_call was answered
 * by the node directly. It stopped being true on 2026-09-02, when every endpoint
 * metered eth_call and each of those 128 became a `trace_call` instead: a burst
 * that size is a rate limit, not a request, and `Promise.all` rejects on the
 * FIRST of them to fail.
 *
 * The cost of that was a whole campaign. The Argus launch stopped after three
 * wallets with `tick bitmap unreadable mid-run`, thirteen wallets still funded
 * and the token already live, because one word out of 128 came back throttled.
 *
 * 8 is not tuned; it is the same ceiling the rest of this tooling already uses
 * against Arc endpoints, and it is small enough that `rpc()`'s own retry has
 * room to work instead of 128 retries stampeding at once.
 */
const SCAN_CONCURRENCY = 8;

/** `Promise.all` with a ceiling on how many are in flight. Order is preserved. */
async function mapCapped(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({length: Math.min(limit, items.length)}, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * Where the quote stops being arithmetic.
 *
 * This is NOT a decoration on the output any more: it is the cap that keeps the
 * plan finite. Without it the constant-liquidity formula runs at its asymptote
 * and produces enormous, straight-faced nonsense on a concentrated pool.
 *
 * It walks the tick bitmap outward from the current tick, in the direction this
 * buying moves the price, and returns the first thing that bounds the quote:
 *
 *   kind "tick"       an initialized tick. Liquidity changes here; past it this
 *                     tool does not know the number, so it does not quote.
 *   kind "scan-edge"  no initialized tick within the scanned span, and the span
 *                     stopped short of the end of the tick range. The span's far
 *                     edge is still a real bound: liquidity is provably constant
 *                     inside it, because the bitmap says nothing is initialized
 *                     there. Only reachable on tight tick spacings.
 *   kind "none"       the scan reached the end of the tick range without finding
 *                     anything. Liquidity is constant at any price on this side,
 *                     so nothing bounds the quote except the pool's own balance.
 *   kind "unknown"    the bitmap could not be read. No boundary, no confidence.
 *
 * A found tick is confirmed against `ticks()`, whose liquidityGross must be
 * non-zero. That is a positive control on the decode: the negative statement
 * this function also makes ("nothing is initialized in here") would otherwise be
 * indistinguishable from a decoder quietly reading zeros.
 */
async function findQuoteLimit(pool, spacing, tickCurrent, st) {
  const movingUp = st.tokenIsToken0; // buying token0 raises sqrtP; buying token1 lowers it
  const cNow = compressTick(tickCurrent, spacing);
  const wNow = cNow >> 8n;
  const wEnd = compressTick(movingUp ? MAX_TICK : MIN_TICK, spacing) >> 8n;
  const step = movingUp ? 1n : -1n;

  const words = [];
  for (let i = 0; i < MAX_SCAN_WORDS; i++) {
    const w = wNow + step * BigInt(i);
    if (movingUp ? w > wEnd : w < wEnd) break;
    words.push(w);
  }
  const reachedRangeEnd = words.length < MAX_SCAN_WORDS;

  let maps;
  try {
    maps = await mapCapped(words, SCAN_CONCURRENCY, (w) => call(pool, SEL.tickBitmap + encInt(w)));
  } catch {
    return {kind: "unknown"};
  }

  const found = [];
  words.forEach((w, i) => {
    let bm;
    try {
      bm = BigInt(maps[i]);
    } catch {
      bm = 0n;
    }
    if (bm === 0n) return;
    for (let b = 0n; b < 256n; b++) {
      if ((bm >> b) & 1n) found.push(((w << 8n) + b) * spacing);
    }
  });
  found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (!movingUp) found.reverse();

  // The first candidate that actually leaves room. A price sitting exactly on an
  // initialized tick yields zero headroom, which would cap every wallet at zero
  // and report an empty plan about a perfectly tradeable pool.
  for (const t of found) {
    if (movingUp ? t <= tickCurrent : t > tickCurrent) continue;
    const sqrtB = sqrtFromTick(t);
    if (sqrtB === null) continue;
    if (movingUp ? sqrtB <= st.sqrtP : sqrtB >= st.sqrtP) continue;
    try {
      if (uintAt(await call(pool, SEL.ticks + encInt(t)), 0) === 0n) return {kind: "unknown"};
    } catch {
      return {kind: "unknown"};
    }
    return {kind: "tick", tick: t, sqrt: sqrtB, usdc6: usdcToReach(st, sqrtB)};
  }

  if (reachedRangeEnd) return {kind: "none"};
  const edge = (words[words.length - 1] << 8n) + (movingUp ? 255n : 0n);
  const tickEdge = edge * spacing;
  const sqrtEdge = sqrtFromTick(tickEdge);
  if (sqrtEdge === null) return {kind: "unknown"};
  return {kind: "scan-edge", tick: tickEdge, sqrt: sqrtEdge, usdc6: usdcToReach(st, sqrtEdge)};
}

/** USDC in, fee included, to move the price from `st.sqrtP` to `sqrtB`. */
function usdcToReach(st, sqrtB) {
  const inLessFee = st.tokenIsToken0
    ? (st.liquidity * (sqrtB - st.sqrtP)) / Q96
    : (st.liquidity * Q96 * (st.sqrtP - sqrtB)) / (sqrtB * st.sqrtP);
  if (inLessFee <= 0n) return 0n;
  return (inLessFee * 1_000_000n) / BigInt(1_000_000 - st.fee);
}

// ------------------------------------------------------------- chain reads --

async function readToken(token) {
  const [n, s, d, sup] = await Promise.all([
    call(token, SEL.name),
    call(token, SEL.symbol),
    call(token, SEL.decimals),
    call(token, SEL.totalSupply),
  ]);
  return {
    address: token.toLowerCase(),
    name: decodeString(n),
    symbol: decodeString(s),
    decimals: Number(uintAt(d, 0)),
    totalSupply: uintAt(sup, 0),
  };
}

/**
 * Find the pool by asking the FACTORY, across every fee tier, and keep the one
 * holding the most USDC.
 *
 * Deliberately not `token.mainPool()`: only our own contracts have that, so a
 * third-party token would fall through silently and the whole plan would be
 * priced against nothing. holders.mjs learned this the hard way.
 */
async function findPool(token, feeOverride) {
  const tiers = feeOverride ? [feeOverride] : FEE_TIERS;
  const found = [];
  await Promise.all(
    tiers.map(async (fee) => {
      const data =
        SEL.getPool + encAddr(token) + encAddr(USDC) + encUint(fee);
      let addr;
      try {
        addr = addrAt(await call(V3_FACTORY, data), 0);
      } catch {
        return;
      }
      if (addr === ZERO) return;
      try {
        const usdc6 = uintAt(await call(USDC, SEL.balanceOf + encAddr(addr)), 0);
        found.push({pool: addr, fee, usdc6});
      } catch {}
    })
  );
  if (found.length === 0) return null;
  found.sort((a, b) => (b.usdc6 > a.usdc6 ? 1 : b.usdc6 < a.usdc6 ? -1 : 0));
  return {...found[0], alternatives: found.slice(1)};
}

async function readPool(pool, token) {
  const [s0, liq, t0, t1, feeRet, spacingRet, poolTok] = await Promise.all([
    call(pool, SEL.slot0),
    call(pool, SEL.liquidity),
    call(pool, SEL.token0),
    call(pool, SEL.token1),
    call(pool, SEL.poolFee),
    call(pool, SEL.tickSpacing),
    call(token, SEL.balanceOf + encAddr(pool)),
  ]);
  const token0 = addrAt(t0, 0);
  const token1 = addrAt(t1, 0);
  const tokenLc = token.toLowerCase();
  if (token0 !== tokenLc && token1 !== tokenLc) {
    throw new Error(`pool ${pool} does not hold ${token}`);
  }
  return {
    pool,
    sqrtP: uintAt(s0, 0),
    tick: intAt(s0, 1),
    liquidity: uintAt(liq, 0),
    token0,
    token1,
    tokenIsToken0: token0 === tokenLc,
    fee: Number(uintAt(feeRet, 0)),
    tickSpacing: intAt(spacingRet, 0),
    poolTokenBalance: uintAt(poolTok, 0),
  };
}

/** Buy tax, if the token will say. A token that does not answer is UNKNOWN and
 *  is reported as such; assuming zero would quietly overstate every wallet's
 *  landed share by exactly the tax rate. */
async function readBuyTax(token) {
  try {
    const ret = await call(token, SEL.currentTaxes);
    const buy = Number(uintAt(ret, 0));
    const sell = Number(uintAt(ret, 1));
    if (buy > 10_000 || sell > 10_000) return {known: false};
    return {known: true, buyBps: buy, sellBps: sell};
  } catch {
    return {known: false};
  }
}

async function readExempt(token, addr) {
  try {
    const ret = await call(token, SEL.isExempt + encAddr(addr));
    return uintAt(ret, 0) === 1n;
  } catch {
    return null; // the token has no such notion
  }
}

// ------------------------------------------------------------------ config --

/**
 * Wallets carry either a `weight` or an explicit `pct`, never a mix.
 *
 * The mix is rejected rather than reconciled because the two have opposite
 * failure behaviour and the task they serve is different. Weights are
 * normalized, so they cannot be wrong. Percents are checked to sum to 100 and
 * are meant to be wrong when they do not: normalizing them would make the
 * "sums to 100%" validation structurally incapable of ever failing, which is
 * the shape of check that keeps reporting success after it stops checking.
 */
function normalizeWallets(list) {
  if (!Array.isArray(list) || list.length === 0) throw new Error("no wallets configured");
  const hasWeight = list.some((w) => w.weight !== undefined && w.weight !== null);
  const hasPct = list.some((w) => w.pct !== undefined && w.pct !== null);
  if (hasWeight && hasPct) {
    throw new Error("wallets mix `weight` and `pct`. Use one or the other for every wallet.");
  }
  if (!hasWeight && !hasPct) throw new Error("every wallet needs a `weight` or a `pct`");

  const seen = new Set();
  const out = list.map((w, i) => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(w.address || "")) {
      throw new Error(`wallet ${i + 1}: "${w.address}" is not an address`);
    }
    const a = w.address.toLowerCase();
    if (seen.has(a)) throw new Error(`wallet ${a} appears twice`);
    seen.add(a);
    return {
      label: w.label || String.fromCharCode(97 + i),
      address: a,
      weight: hasWeight ? Number(w.weight) : null,
      // Percents are carried as integer basis points of the target so the sum
      // check is exact. 12.5% is 1250 bps and sums without floating-point slack.
      bps: hasPct ? Math.round(Number(w.pct) * 100) : null,
      keyEnv: w.keyEnv || null,
      account: w.account || null,
    };
  });

  if (hasPct) {
    const sum = out.reduce((s, w) => s + w.bps, 0);
    if (sum !== 10_000) {
      const pretty = out.map((w) => `${w.label} ${(w.bps / 100).toFixed(2)}%`).join(", ");
      throw new Error(
        `wallet percentages sum to ${(sum / 100).toFixed(2)}%, not 100%: ${pretty}\n` +
          `They are shares OF THE TARGET, so they must total 100% however large the target is.`
      );
    }
  } else {
    const total = out.reduce((s, w) => s + w.weight, 0);
    if (!(total > 0)) throw new Error("wallet weights must be positive and sum above zero");
    // Largest-remainder, so the shares total exactly 10000 bps rather than
    // 9999 and a wallet quietly buying less than its weight.
    const exact = out.map((w) => (w.weight / total) * 10_000);
    const floors = exact.map((x) => Math.floor(x));
    let left = 10_000 - floors.reduce((s, x) => s + x, 0);
    const order = exact
      .map((x, i) => ({i, frac: x - Math.floor(x)}))
      .sort((a, b) => b.frac - a.frac);
    for (const {i} of order) {
      if (left <= 0) break;
      floors[i] += 1;
      left -= 1;
    }
    out.forEach((w, i) => (w.bps = floors[i]));
  }
  return out;
}

function parseWalletsFlag(spec) {
  return spec.split(",").map((part, i) => {
    const [addr, share] = part.split(":");
    if (share === undefined) throw new Error(`--wallets entry "${part}" needs addr:weight or addr:pct%`);
    const isPct = share.trim().endsWith("%");
    return {
      label: String.fromCharCode(97 + i),
      address: (addr || "").trim(),
      weight: isPct ? undefined : Number(share),
      pct: isPct ? Number(share.trim().slice(0, -1)) : undefined,
      keyEnv: `ARK_BUY_KEY_${String.fromCharCode(65 + i)}`,
    };
  });
}

// -------------------------------------------------------------- the plan ----

/**
 * Size one wallet's buy: how many tokens to ask the pool for, and what that
 * costs, against a given pool state.
 *
 * The single place that applies the caps. `execute` calls this rather than
 * replaying the planned amounts, so the two cannot drift: a parallel copy in the
 * execute path is how a plan comes to print RANGE-END while the transaction it
 * sends asks for the uncapped amount.
 *
 *   poolLeft   tokens the pool still holds. Past it there is nothing to sell.
 *   limitSqrt  the price at which this tool stops quoting. See findQuoteLimit.
 */
function sizeBuy(st, wantNet, {taxBps, poolLeft, limitSqrt}) {
  const wantGross = taxBps > 0 ? ceilDiv(wantNet * 10_000n, BigInt(10_000 - taxBps)) : wantNet;
  const toLimit = tokensToBoundary(st, limitSqrt);

  let ask = wantGross;
  let capped = false;
  if (poolLeft !== null && ask > poolLeft) {
    ask = poolLeft;
    capped = "pool";
  }
  if (toLimit !== null && ask > toLimit) {
    ask = toLimit;
    capped = "range";
  }
  if (ask <= 0n) {
    return {ask: 0n, wantGross, capped, solved: null, exhausted: poolLeft !== null && poolLeft <= 0n};
  }
  return {ask, wantGross, capped, solved: solveUsdcIn(st, ask), exhausted: false};
}

/**
 * Walk the wallets in order, each one quoted against the state the previous one
 * left. This sequencing IS the tool; a plan that prices every wallet at the
 * opening spot understates a large campaign badly and reads perfectly sensibly
 * while doing it.
 */
function buildPlan(ctx) {
  const {tok, pool0, wallets, targetTokens, buyTax, slippageBps} = ctx;
  const st = {
    sqrtP: pool0.sqrtP,
    liquidity: pool0.liquidity,
    fee: pool0.fee,
    tokenIsToken0: pool0.tokenIsToken0,
  };
  const spot = priceX18(st.sqrtP, st.tokenIsToken0, tok.decimals);

  // A pool cannot send out tokens it does not hold. The constant-liquidity
  // formula will happily quote more than that, because its "reserve" is the
  // virtual one implied by L; 98% of the real balance is the hard stop.
  const realCeiling = (pool0.poolTokenBalance * 98n) / 100n;

  const rows = [];
  let cumTokensNet = 0n;
  let cumTokensGross = 0n;
  let cumUsdc = 0n;
  let firstAvgX18 = null;
  let stopped = null;

  for (const w of wallets) {
    const wantNet = (targetTokens * BigInt(w.bps)) / 10_000n;
    // To LAND `wantNet` in the wallet the pool must send more, because the token
    // skims the buy tax off the transfer out. The router's amountOutMinimum is
    // checked against the pool's gross delta, not against what arrives, so both
    // numbers are carried: gross drives the slippage floor, net drives the share
    // of supply.
    const taxBps = w.exempt ? 0 : buyTax.known ? buyTax.buyBps : 0;
    const priceBefore = priceX18(st.sqrtP, st.tokenIsToken0, tok.decimals);

    // Two different ceilings, and which one binds changes what the answer means.
    // "The pool is empty" and "I stopped quoting" are not the same claim, and
    // only the first is about the pool.
    const poolLeft = realCeiling > cumTokensGross ? realCeiling - cumTokensGross : 0n;
    const {solved, capped, exhausted} = sizeBuy(st, wantNet, {
      taxBps,
      poolLeft,
      limitSqrt: ctx.limitSqrt,
    });
    if (!solved) {
      stopped = {
        label: w.label,
        wantNet,
        reason: exhausted
          ? "the pool has no token balance left to sell at any price"
          : "the current liquidity range is exhausted, and this tool does not quote past it",
      };
      break;
    }

    const gross = solved.out;
    const net = taxBps > 0 ? gross - (gross * BigInt(taxBps)) / 10_000n : gross;
    const priceAfter = priceX18(solved.sqrtNew, st.tokenIsToken0, tok.decimals);
    // Average price actually paid, in the same 1e18-scaled USDC6-per-token unit
    // as spot, so the columns are comparable.
    const avgX18 = gross > 0n ? (solved.amountIn * 10n ** BigInt(tok.decimals) * 10n ** 18n) / gross : 0n;
    if (firstAvgX18 === null) firstAvgX18 = avgX18;

    cumTokensGross += gross;
    cumTokensNet += net;
    cumUsdc += solved.amountIn;

    rows.push({
      ...w,
      capped,
      usdcIn6: solved.amountIn,
      tokensGross: gross,
      tokensNet: net,
      minOutGross: (gross * BigInt(10_000 - slippageBps)) / 10_000n,
      taxBps,
      priceBefore,
      priceAfter,
      avgX18,
      vsSpotPct: spot > 0n ? Number(((avgX18 - spot) * 10_000n) / spot) / 100 : 0,
      vsFirstPct: firstAvgX18 > 0n ? Number(((avgX18 - firstAvgX18) * 10_000n) / firstAvgX18) / 100 : 0,
      cumTokensNet,
      cumUsdc,
      cumPctSupply: pctOf(cumTokensNet, tok.totalSupply),
    });

    st.sqrtP = solved.sqrtNew;
  }

  return {
    spot,
    rows,
    stopped,
    cumUsdc,
    cumTokensNet,
    cumPctSupply: pctOf(cumTokensNet, tok.totalSupply),
    endPrice: priceX18(st.sqrtP, st.tokenIsToken0, tok.decimals),
    realCeiling,
  };
}

/**
 * The largest share of supply this pool can actually deliver, found by bisection
 * on the same simulation. Printed whenever the target does not fit, because
 * "unreachable" on its own is not an answer anyone can act on.
 */
function maxAchievable(ctx) {
  const {tok, pool0, buyTax} = ctx;
  const st = {
    sqrtP: pool0.sqrtP,
    liquidity: pool0.liquidity,
    fee: pool0.fee,
    tokenIsToken0: pool0.tokenIsToken0,
  };
  const taxBps = buyTax.known ? buyTax.buyBps : 0;
  const toLimit = tokensToBoundary(st, ctx.limitSqrt);
  const poolCeiling = (pool0.poolTokenBalance * 98n) / 100n;
  let lo = 0n;
  let hi = toLimit === null ? poolCeiling : bigMin(poolCeiling, toLimit);
  if (hi === 0n) return null;
  for (let i = 0; i < 96 && lo < hi; i++) {
    const mid = (lo + hi + 1n) / 2n;
    const s = solveUsdcIn(st, mid);
    if (s) lo = mid;
    else hi = mid - 1n;
  }
  if (lo === 0n) return null;
  const s = solveUsdcIn(st, lo);
  if (!s) return null;
  const net = taxBps > 0 ? s.out - (s.out * BigInt(taxBps)) / 10_000n : s.out;
  return {tokensNet: net, usdc6: s.amountIn, pctSupply: pctOf(net, tok.totalSupply)};
}

// ------------------------------------------------------------- preflight ----

/**
 * What is true of each wallet right now. Failures ANNOTATE the plan rather than
 * suppress it: the plan is worth reading before the wallets are funded, which
 * is exactly when none of this passes.
 */
async function preflight(rows, gasBuffer6) {
  return Promise.all(
    rows.map(async (r) => {
      const [balRet, allowRet] = await Promise.all([
        rpc("eth_getBalance", [r.address, "latest"]),
        call(USDC, SEL.allowance + encAddr(r.address) + encAddr(SWAP_ROUTER_02)),
      ]);
      // Native 18dp and the 6dp view are ONE balance. Floor, do not round: the
      // 6dp view cannot represent the remainder.
      const balance6 = BigInt(balRet) / USDC_SCALE;
      const need = r.usdcIn6 + gasBuffer6;
      const key = r.account
        ? {kind: "keystore", ref: r.account, present: true}
        : r.keyEnv
        ? {kind: "env", ref: r.keyEnv, present: Boolean(process.env[r.keyEnv])}
        : {kind: "none", ref: null, present: false};
      return {
        ...r,
        balance6,
        allowance6: uintAt(allowRet, 0),
        need,
        shortfall6: balance6 >= need ? 0n : need - balance6,
        key,
      };
    })
  );
}

// --------------------------------------------------------------- rendering --

function renderPlan(ctx, plan, pre, maxOut) {
  const {tok, pool0, poolPick, buyTax, targetPct, targetTokens, slippageBps, gasBuffer6, gasNote, limit} = ctx;
  const L = console.log;

  L("");
  L(`  ${tok.name} ($${tok.symbol})   ${tok.address}`);
  L(
    `  supply ${fmtTokens(tok.totalSupply, tok.decimals)}   ` +
      `pool ${pool0.pool.slice(0, 10)}… fee ${(pool0.fee / 10_000).toFixed(2)}%   ` +
      `token is token${pool0.tokenIsToken0 ? "0" : "1"}`
  );
  L(
    `  pool holds ${fmtUsd6(poolPick.usdc6)} USDC and ` +
      `${fmtTokens(pool0.poolTokenBalance, tok.decimals)} ${tok.symbol} ` +
      `(${pctOf(pool0.poolTokenBalance, tok.totalSupply).toFixed(2)}% of supply)`
  );
  if (poolPick.alternatives.length) {
    L(
      `  other tiers exist and are NOT used: ` +
        poolPick.alternatives.map((a) => `${(a.fee / 10_000).toFixed(2)}% ${fmtUsd6(a.usdc6)}`).join(", ")
    );
  }
  L(`  spot ${fmtPriceX18(plan.spot)} per token   tick ${pool0.tick}   liquidity ${pool0.liquidity}`);

  if (buyTax.known) {
    L(
      `  buy tax ${(buyTax.buyBps / 100).toFixed(2)}% from ${buyTax.source}` +
        (buyTax.sellBps === null ? "" : ` (sell ${(buyTax.sellBps / 100).toFixed(2)}%)`) +
        `. Rows are grossed up:`
    );
    L(`  the pool must send more than lands, and the slippage floor is on the gross.`);
  } else {
    L(`  buy tax UNKNOWN: this token does not expose currentTaxes(). If it taxes buys,`);
    L(`  every wallet lands SHORT of its row by the tax rate, and the totals overstate.`);
  }
  L("");
  L(
    `  TARGET ${targetPct.toFixed(2)}% of supply = ${fmtTokens(targetTokens, tok.decimals)} ${tok.symbol} ` +
      `across ${ctx.wallets.length} wallet(s)`
  );
  L("");

  const head =
    "  " +
    "wallet".padEnd(16) +
    "USDC in".padStart(13) +
    "tokens out".padStart(18) +
    "%sup".padStart(7) +
    "cum%".padStart(7) +
    "avg $/token".padStart(15) +
    "vs spot".padStart(10) +
    "vs w1".padStart(9);
  L(head);
  L("  " + "-".repeat(head.length - 2));
  for (const r of plan.rows) {
    L(
      "  " +
        `${r.label} ${r.address.slice(0, 8)}…`.padEnd(16) +
        fmtUsd6(r.usdcIn6, 0).padStart(13) +
        fmtTokens(r.tokensNet, tok.decimals).padStart(18) +
        pctOf(r.tokensNet, tok.totalSupply).toFixed(2).padStart(7) +
        r.cumPctSupply.toFixed(2).padStart(7) +
        fmtPriceX18(r.avgX18).padStart(15) +
        fmtPremium(r.vsSpotPct).padStart(10) +
        fmtPremium(r.vsFirstPct).padStart(9) +
        (r.capped === "pool" ? "  POOL-EMPTY" : r.capped === "range" ? "  RANGE-END" : "")
    );
  }
  L("  " + "-".repeat(head.length - 2));
  const totalGross = plan.rows.reduce((s, r) => s + r.tokensGross, 0n);
  const blendedX18 =
    totalGross > 0n ? (plan.cumUsdc * 10n ** BigInt(tok.decimals) * 10n ** 18n) / totalGross : 0n;
  const blendedVsSpot = plan.spot > 0n ? Number(((blendedX18 - plan.spot) * 10_000n) / plan.spot) / 100 : 0;
  L(
    "  " +
      "TOTAL".padEnd(16) +
      fmtUsd6(plan.cumUsdc, 0).padStart(13) +
      fmtTokens(plan.cumTokensNet, tok.decimals).padStart(18) +
      "".padStart(7) +
      plan.cumPctSupply.toFixed(2).padStart(7) +
      fmtPriceX18(blendedX18).padStart(15) +
      fmtPremium(blendedVsSpot).padStart(10)
  );
  const movePct = plan.spot > 0n ? Number(((plan.endPrice - plan.spot) * 10_000n) / plan.spot) / 100 : 0;
  L("");
  L(
    `  Price moves ${fmtPriceX18(plan.spot)} -> ${fmtPriceX18(plan.endPrice)} (${fmtPremium(movePct)}). ` +
      `The TOTAL row is the`
  );
  L(`  blended price actually paid, which is lower than the finishing price because`);
  L(`  the early wallets bought before the move. "vs w1" is the escalation: wallet N`);
  L(`  pays that much more per token than wallet 1, purely because it went later.`);

  if (plan.stopped) {
    L("");
    L(`  !! PLAN STOPPED at wallet ${plan.stopped.label}: ${plan.stopped.reason}.`);
    L(`     Wallets after it are not priced, because there is no price to quote.`);
  }
  const rangeBound = plan.rows.some((r) => r.capped === "range") || plan.stopped?.reason?.includes("range");
  if (plan.rows.some((r) => r.capped) || plan.stopped) {
    L("");
    L(rangeBound ? `  THIS TOOL WILL NOT QUOTE THE WHOLE TARGET.` : `  THE TARGET DOES NOT FIT THIS POOL.`);
    if (maxOut) {
      L(
        `  The most it will quote is ${maxOut.pctSupply.toFixed(2)}% of supply for about ` +
          `${fmtUsd6(maxOut.usdc6, 0)}.`
      );
      if (!rangeBound) {
        // Not hedged: main refuses to plan at all unless the quote is bounded by
        // a confirmed tick, so by here the arithmetic is exact.
        L(`  That is exact arithmetic against the pool as it stands, not a guess.`);
        // ... but exact is not the same as buyable, and this is the one place the
        // difference can hide. The cap is 98% of the pool's real token balance,
        // and on a full-range position that is also ~97% of the asymptote, where
        // the last slice prices at hundreds of times spot. Say so next to the
        // number rather than leaving it to be inferred from the vs-spot column.
        const asym = rangeMaxOut({
          liquidity: pool0.liquidity, sqrtP: pool0.sqrtP, tokenIsToken0: pool0.tokenIsToken0,
        });
        const nearAsym = asym > 0n ? pctOf(plan.realCeiling, asym) : 0;
        if (nearAsym >= 90) {
          L(
            `  It is not, however, a purchase anyone should expect to complete: that cap is ` +
              `${nearAsym.toFixed(1)}%`
          );
          L(`  of this range's asymptote, and the last slice of it prices at hundreds of times`);
          L(`  spot. Read the figure as the mathematical limit it is, not as a budget.`);
        }
      }
    } else {
      L(`  This pool cannot deliver a meaningful share at any price.`);
    }
    if (rangeBound) {
      // Worth separating loudly. "The pool is empty" and "I stopped quoting" are
      // very different claims, and only the first is about the pool.
      L(
        `  The binding limit here is the LIQUIDITY RANGE, not the pool's balance: it still`
      );
      L(
        `  holds ${fmtTokens(pool0.poolTokenBalance, tok.decimals)} ${tok.symbol}, some of it behind an ` +
          `initialized tick. More may well be`
      );
      L(`  buyable past that boundary. This tool does not price it, so it does not claim it.`);
    } else {
      L(`  Getting to ${targetPct.toFixed(2)}% would mean buying tokens the pool does not hold.`);
    }
  }

  // ---- what this cannot know, in the plan and not in a comment -------------
  L("");
  L("  WHAT THIS PLAN CANNOT KNOW");
  const cappedPlan = plan.rows.some((r) => r.capped) || Boolean(plan.stopped);
  // Headroom to the boundary is stated in TOKENS, not dollars, and that is not a
  // style choice. In both orderings the tokens between here and a boundary are
  // bounded by the range's own reserve, while the DOLLARS to get there are not:
  // they go to the asymptote as the boundary approaches the end of the tick
  // range. A full-range Ark pool therefore produced a straight-faced
  // "$34,659,490,344,922,665,255,527,319,816,919 of buying away" against a pool
  // holding $36k, which overflowed the line and told the reader nothing. Tokens
  // are also the unit the plan's own total is in, so the two compare directly.
  const limitTokens = tokensToBoundary(
    {liquidity: pool0.liquidity, sqrtP: pool0.sqrtP, tokenIsToken0: pool0.tokenIsToken0},
    ctx.limitSqrt
  );
  const headroom = limitTokens === null ? null : `${fmtTokens(limitTokens, tok.decimals)} ${tok.symbol}`;
  if (rangeBound) {
    // The plan was cut off AT the boundary rather than quoted through it. Saying
    // "the quotes are optimistic" here would be the wrong disclosure: they are
    // exact as far as they go, and the missing part is not priced at all.
    L(`  1. Liquidity is constant only between initialized ticks, and this plan was cut`);
    L(
      `     off AT that boundary (tick ${limit.tick}, ${headroom ?? "?"} of headroom). ` +
        `Every row above is exact`
    );
    L(`     arithmetic. What is NOT above is the rest of the target: real pools usually`);
    L(`     hold more liquidity past the boundary, at a price that needs a multi-range`);
    L(`     walk this tool does not do. The shortfall is a gap in the tool, not proof`);
    L(`     the tokens are unbuyable.`);
  } else if (limit.kind === "none") {
    L(`  1. Liquidity is constant only between initialized ticks, and the bitmap shows`);
    L(`     no initialized tick anywhere on the side this buying moves the price.`);
    L(`     Liquidity therefore does not change at any size, and every row above is`);
    L(`     exact arithmetic rather than an upper bound.`);
    if (cappedPlan) L(`     Exact is not achievable: the pool's own balance is what binds above.`);
  } else {
    L(`  1. Liquidity is constant only between initialized ticks. This plan takes`);
    L(
      `     ${fmtTokens(totalGross, tok.decimals)} ${tok.symbol} out of the ` +
        `${headroom ?? "?"} this range holds before`
    );
    L(`     tick ${limit.tick}, so it stays inside and the quotes above are exact`);
    L(`     arithmetic, not a bound.`);
    if (limit.kind === "scan-edge") {
      L(`     (That is the edge of a bounded bitmap scan, not a real tick. Nothing is`);
      L(`     initialized inside it, which is the part that matters.)`);
    }
    if (cappedPlan) L(`     Exact is not achievable: the cap above is a separate limit, and it binds.`);
  }
  L(`  2. Anyone else trading in these blocks changes the result. A sequence of`);
  L(`     buys of this size is visible and front-runnable; the later wallets are`);
  L(`     the ones that suffer for it.`);
  if (!buyTax.known) {
    L(`  3. Whether this token taxes buys is unknown, so tokens landed may be lower`);
    L(`     than shown and the share of supply short of target.`);
  } else {
    L(`  3. The tax read is today's. An Ark creator can lower it, and a duration can`);
    L(`     expire, between this plan and the buy.`);
  }

  // ---- funding -------------------------------------------------------------
  L("");
  L(`  FUNDING (USDC is the gas token, so a wallet cannot spend its whole balance)`);
  L(`  gas buffer ${fmtUsd6(gasBuffer6)} per wallet   ${gasNote}`);
  L("");
  // Wide enough for a seven-figure buy plus cents plus a separating space.
  // At padStart(13) a $1,653,069.47 row filled its column exactly and the
  // balance, needs and shortfall figures printed as one unreadable run of
  // digits, on precisely the raid-sized plan the columns exist to show.
  const FW = 16;
  const fhead =
    "  " +
    "wallet".padEnd(16) +
    "balance".padStart(FW) +
    "needs".padStart(FW) +
    "shortfall".padStart(FW) +
    "allowance".padStart(11) +
    "  key";
  L(fhead);
  L("  " + "-".repeat(fhead.length - 2));
  if (pre.length === 0) L(`  (nothing to fund: not one wallet could be priced against this pool)`);
  for (const r of pre) {
    const keyTxt =
      r.key.kind === "keystore"
        ? `keystore ${r.key.ref}`
        : r.key.kind === "env"
        ? `${r.key.ref} ${r.key.present ? "set" : "MISSING"}`
        : "none configured";
    L(
      "  " +
        `${r.label} ${r.address.slice(0, 8)}…`.padEnd(16) +
        fmtUsd6(r.balance6).padStart(FW) +
        fmtUsd6(r.need).padStart(FW) +
        (r.shortfall6 === 0n ? "-" : fmtUsd6(r.shortfall6)).padStart(FW) +
        (r.allowance6 >= r.usdcIn6 ? "ok" : "approve").padStart(11) +
        "  " +
        keyTxt
    );
  }
  const short = pre.filter((r) => r.shortfall6 > 0n);
  if (short.length) {
    const total = short.reduce((s, r) => s + r.shortfall6, 0n);
    L("");
    L(`  ${short.length} wallet(s) underfunded by ${fmtUsd6(total)} in total. Send plain native`);
    L(`  USDC to each address; there is no wrapping step on Arc.`);
  }

  L("");
  L(`  VERIFY AFTER BUYING`);
  L(`    node tools/supply-buy.mjs ${ctx.configArg} --check`);
  L(`    node tools/holders.mjs ${tok.address}`);
  L(`  holders.mjs finds the deploy block itself; do not pass it a recent --from,`);
  L(`  which produces a partial ledger and trips its own drift warning.`);
  L("");
}

// --------------------------------------------------------- cast plumbing ----

/**
 * The two calls a buy is, on Arc.
 *
 * `value` is absent and must stay absent: there is no wrapped native here, so
 * SwapRouter02's WETH9() is a stub that reverts, and `refundETH`/`unwrapWETH9`
 * must never appear even though the router's bytecode carries both.
 * sqrtPriceLimitX96 is 0, i.e. no limit: amountOutMinimum is the protection,
 * and it is computed on the pool's GROSS output because that is what
 * SwapRouter02 compares against. A floor computed on the post-tax amount would
 * be slack by exactly the tax rate and would protect nothing.
 */
function buildCalls(r, tok, pool) {
  const approve = {
    to: USDC,
    sig: "approve(address,uint256)",
    args: [SWAP_ROUTER_02, r.usdcIn6.toString()],
  };
  const swap = {
    to: SWAP_ROUTER_02,
    sig: "exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))",
    args: [
      `(${USDC},${tok.address},${pool.fee},${r.address},${r.usdcIn6},${r.minOutGross},0)`,
    ],
  };
  return [approve, swap];
}

/** Anything key-shaped, gone. Matches on shape, not on the value this run
 *  happens to hold, so it also catches a key that reached the output by some
 *  route this file did not think of. Addresses are 40 hex and survive. */
const redactKeys = (s) => s.replace(/(0x)?[0-9a-fA-F]{64}/g, "[REDACTED]");

/** The wallet flags for `cast`, plus a redacted copy for anything printed.
 *  The key value appears in the first and never in the second. */
function walletFlags(r) {
  if (r.key.kind === "keystore") {
    const f = ["--account", r.key.ref];
    return {real: f, shown: f};
  }
  if (r.key.kind === "env") {
    const v = process.env[r.key.ref];
    return {
      real: v ? ["--private-key", v] : null,
      shown: ["--private-key", `"$${r.key.ref}"`],
    };
  }
  return {real: null, shown: ["--account", "<KEYSTORE-NAME>"]};
}

/**
 * The same transactions `--execute` would send, printed for the user to run.
 *
 * A CAPPED row is commented out, and so is everything after a stopped plan.
 * These two paths send identical transactions, so they must refuse identical
 * plans, and `--execute` refuses both: it will not run a plan that stopped, and
 * `execute()` throws the moment a wallet caps. Printing a paste-ready `cast
 * send` for a row the report has just labelled POOL-EMPTY is the same footgun
 * without the guard, and it is the expensive one: a capped row is the wallet
 * that pays a hundred times spot for what the pool has left. Commenting out is
 * deliberate rather than omitting: the user asked to see the commands, and one
 * that is visible and inert can still be read, costed, and un-commented on
 * purpose.
 */
function printCommands(ctx, plan, pre) {
  const {tok, pool0} = ctx;
  const blocked = plan.rows.some((r) => r.capped) || Boolean(plan.stopped);
  console.log("");
  if (blocked) {
    console.log("  # !! SOME LINES BELOW ARE COMMENTED OUT ON PURPOSE.");
    console.log("  # A capped wallet buys what is left rather than its share of the target,");
    console.log("  # at whatever that costs. --execute refuses this plan outright; this path");
    console.log("  # sends the same transactions, so it will not hand you a paste-ready one.");
    console.log("  # Re-run with a target the pool can deliver, or un-comment deliberately.");
    console.log("");
  }
  console.log("  # Run these yourself, in this order, waiting for each receipt.");
  console.log("  # POSIX shell quoting. The key is never expanded here.");
  console.log(`  export ARC_RPC_URL="${RPC}"`);
  for (const r of pre) {
    const flags = walletFlags(r).shown.join(" ");
    const off = r.capped ? (r.capped === "pool" ? "the pool has nothing else to sell" : "the liquidity range ends here") : null;
    const p = off ? "  # " : "  ";
    console.log("");
    console.log(`  # wallet ${r.label}  ${r.address}  ${fmtUsd6(r.usdcIn6)} in`);
    if (off) console.log(`  # DISABLED: capped, ${off}. This is not ${r.label}'s share of the target.`);
    for (const c of buildCalls(r, tok, pool0)) {
      console.log(
        `${p}cast send ${c.to} "${c.sig}" ${c.args.map((a) => `"${a}"`).join(" ")} \\\n` +
          `${p}  --rpc-url "$ARC_RPC_URL" ${flags}`
      );
    }
  }
  if (plan.stopped) {
    console.log("");
    console.log(`  # wallet ${plan.stopped.label} and everything after it: NO COMMANDS.`);
    console.log(`  # ${plan.stopped.reason}, so there is no amount to put in one.`);
  }
  console.log("");
  console.log("  # Amounts go stale. Re-run the plan if more than a few blocks pass,");
  console.log("  # or use --execute, which re-quotes against fresh state per wallet.");
  console.log("");
}

/** One `cast send`. The argv is built with the key in it and logged without. */
function castSend(c, flags, label) {
  const args = ["send", c.to, c.sig, ...c.args, "--rpc-url", RPC, ...flags.real, "--json"];
  const shown = ["send", c.to, c.sig, ...c.args, "--rpc-url", RPC, ...flags.shown];
  console.log(`    cast ${shown.join(" ")}`);
  const res = spawnSync("cast", args, {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  // Redacted for the same reason as stderr below: libuv writes this text, not
  // this file, and a spawn failure can quote the argv back.
  if (res.error) throw new Error(`${label}: could not run cast: ${redactKeys(String(res.error.message))}`);
  if (res.status !== 0) {
    // Redact rather than trust. The previous version of this line asserted that
    // "foundry does not print it back" and passed 400 characters of another
    // program's stderr straight into an exception, which is a claim about a
    // tool this file does not control, made in the one place where being wrong
    // writes a private key to the terminal and to any log capturing it. A
    // failed argument parse is exactly the case that quotes the value back.
    // 64 hex characters with or without 0x is the shape of the thing.
    throw new Error(`${label}: cast exited ${res.status}: ${redactKeys(String(res.stderr)).slice(0, 400)}`);
  }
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

// ---------------------------------------------------------------- execute ---

/**
 * Buy, sequentially, RE-QUOTING against fresh pool state before each wallet.
 *
 * The plan is not an execution schedule. By the third wallet the price has moved
 * because of the first two, and possibly because of strangers. Replaying the
 * planned amountIn would size every wallet against a world that no longer
 * exists, and the slippage floors would be the thing that noticed, one revert at
 * a time. So each wallet re-reads slot0 and re-solves.
 *
 * The cumulative ceiling is enforced as it goes, not once at plan time, because
 * that is the only place it can actually stop anything.
 */
async function execute(ctx, pre) {
  const {tok, pool0, targetTokens, buyTax, slippageBps, maxUsdc6, gasBuffer6, bestEffort, buyDelayMs} = ctx;
  let spent = 0n;
  let landed = 0n;
  const done = [];
  // Every row that bought less than its share, and why. Kept so the run reports
  // the deficit as a fact at the end rather than leaving the caller to infer it
  // from a total that looks plausible.
  const short = [];

  let settled = 0;
  for (const r of pre) {
    const flags = walletFlags(r);
    if (!flags.real) throw new Error(`wallet ${r.label}: no key configured`);

    // Pause BETWEEN wallets, never before the first or after the last.
    //
    // Not politeness, and not only rate limiting. `castSend` returns on a
    // receipt, so the previous swap is mined - but the endpoint answering the
    // next `readPool` is not obliged to have caught up, and Arc produces a
    // block roughly every half second. Re-quoting against a "latest" that still
    // predates our own swap sizes this wallet against a pool that has already
    // moved, and the slippage floor is then set for tokens the pool will not
    // send. That reverts, which is the failure --best-effort exists to absorb
    // and this avoids needing to.
    if (settled > 0 && buyDelayMs > 0) {
      await sleep(buyDelayMs);
    }
    settled++;

    const fresh = await readPool(pool0.pool, tok.address);
    const st = {
      sqrtP: fresh.sqrtP,
      liquidity: fresh.liquidity,
      fee: fresh.fee,
      tokenIsToken0: fresh.tokenIsToken0,
    };
    // Re-find the limit too, not just the price: another trader can move the
    // price across an initialized tick between wallets, which changes where this
    // tool stops quoting. Sizing against the plan-time limit would be sizing
    // against a range the pool has already left.
    const limit = await findQuoteLimit(fresh.pool, fresh.tickSpacing, fresh.tick, st);
    if (limit.kind === "unknown") {
      if (!bestEffort) {
        throw new Error(`wallet ${r.label}: tick bitmap unreadable mid-run, so the quote is unbounded. Stopping.`);
      }
      // Degrade rather than strand the fleet. Two things still bound the buy
      // with no tick limit: the pool's own token balance, which sizeBuy applies
      // anyway, and the wallet's USDC, which it cannot exceed. What is lost is
      // the guarantee that liquidity is constant across the move, so an
      // overstated quote sets too high a floor and the swap REVERTS. That fails
      // closed, costs gas, and leaves the remaining wallets to carry on - which
      // is strictly better than stopping with the token already live.
      console.log(
        `
  wallet ${r.label}: tick bitmap unreadable, so the quote is unbounded. ` +
          `Sizing against the pool balance alone (--best-effort).`
      );
      short.push({label: r.label, why: "tick bitmap unreadable", missing6: null});
    }
    const poolTokens = uintAt(await call(tok.address, SEL.balanceOf + encAddr(fresh.pool)), 0);
    const wantNet = (targetTokens * BigInt(r.bps)) / 10_000n;
    const taxBps = r.exempt ? 0 : buyTax.known ? buyTax.buyBps : 0;
    let {solved, capped} = sizeBuy(st, wantNet, {
      taxBps,
      poolLeft: (poolTokens * 98n) / 100n,
      // "unknown" reaches here only under --best-effort, and lands on null:
      // no tick bound, pool balance only. See the branch above.
      limitSqrt: limit.kind === "tick" || limit.kind === "scan-edge" ? limit.sqrt : null,
    });
    if (!solved) {
      if (!bestEffort) throw new Error(`wallet ${r.label}: nothing left to buy against current state`);
      // Nothing for THIS wallet means nothing for the ones behind it either:
      // the pool only gets emptier from here. Stop rather than log the same
      // line once per remaining wallet.
      console.log(`
  wallet ${r.label}: nothing left to buy against current state. Stopping.`);
      short.push({label: r.label, why: "pool exhausted", missing6: null});
      break;
    }
    if (capped) {
      // Loud, and it stops the run. A capped wallet means the world moved since
      // the plan, and the rest of the sequence was sized against the old world.
      //
      // Be honest about what this can and cannot undo: main refuses a plan that
      // is capped at plan time, so reaching here means the pool changed between
      // the plan and this wallet. The wallets BEFORE this one have already
      // bought and cannot be recalled. Stopping here caps the damage at a
      // partial campaign; it does not prevent one.
      const why = capped === "pool" ? "pool balance" : "liquidity range";
      if (!bestEffort) {
        throw new Error(
          `wallet ${r.label}: the ${why} now caps this ` +
            `buy below its share of the target, after ${done.length} wallet(s) already bought. ` +
            `Those cannot be undone. Re-plan against the pool as it now stands before continuing.`
        );
      }
      // `solved` is already sized to the cap, so buying it is the most this
      // wallet can take. Continue rather than strand the rest of the fleet.
      console.log(`
  wallet ${r.label}: the ${why} caps this buy below its row — taking the cap (--best-effort).`);
      short.push({label: r.label, why, missing6: null});
    }

    if (spent + solved.amountIn > maxUsdc6) {
      console.log(
        `\n  STOPPED before wallet ${r.label}: it needs ${fmtUsd6(solved.amountIn)} and the ` +
          `cumulative ceiling of ${fmtUsd6(maxUsdc6)} leaves ${fmtUsd6(maxUsdc6 - spent)}.`
      );
      break;
    }

    const bal6 = BigInt(await rpc("eth_getBalance", [r.address, "latest"])) / USDC_SCALE;
    if (bal6 < solved.amountIn + gasBuffer6) {
      const missing6 = solved.amountIn + gasBuffer6 - bal6;
      if (!bestEffort) {
        throw new Error(
          `wallet ${r.label}: holds ${fmtUsd6(bal6)}, needs ${fmtUsd6(solved.amountIn + gasBuffer6)} ` +
            `including the ${fmtUsd6(gasBuffer6)} gas buffer`
        );
      }
      // Spend the balance less the gas buffer, and RE-QUOTE for that smaller
      // input. Reusing `solved.out` would set a floor for tokens this wallet is
      // no longer buying, and the swap would revert on every single row.
      const affordable = bal6 > gasBuffer6 ? bal6 - gasBuffer6 : 0n;
      const q = affordable > 0n ? quoteBuy(st, affordable) : null;
      if (!q || q.out <= 0n) {
        console.log(
          `
  wallet ${r.label} SKIPPED: holds ${fmtUsd6(bal6)}, which does not cover the ` +
            `${fmtUsd6(gasBuffer6)} gas buffer and a buy on top.`
        );
        short.push({label: r.label, why: "unfunded", missing6});
        continue;
      }
      console.log(
        `
  wallet ${r.label}: holds ${fmtUsd6(bal6)}, its row needs ` +
          `${fmtUsd6(solved.amountIn + gasBuffer6)} — spending ${fmtUsd6(affordable)} instead (--best-effort).`
      );
      short.push({label: r.label, why: "short", missing6});
      solved = {...solved, amountIn: affordable, out: q.out};
    }

    const live = {
      ...r,
      usdcIn6: solved.amountIn,
      minOutGross: (solved.out * BigInt(10_000 - slippageBps)) / 10_000n,
    };
    console.log(`\n  wallet ${r.label} ${r.address}`);
    console.log(
      `    in ${fmtUsd6(solved.amountIn)}  expect ${fmtTokens(solved.out, tok.decimals)} gross  ` +
        `floor ${fmtTokens(live.minOutGross, tok.decimals)}`
    );

    const [approve, swap] = buildCalls(live, tok, fresh);
    const allow = uintAt(await call(USDC, SEL.allowance + encAddr(r.address) + encAddr(SWAP_ROUTER_02)), 0);
    // A revert here is the one failure --best-effort had not covered: one stale
    // quote would stop the campaign with the token live and the wallets behind
    // it still holding their money. Caught, the wallet is named and skipped and
    // the run goes on; a failed send moves no funds, and the closing --check
    // reconciles. Without --best-effort a revert stays fatal, exactly as before.
    if (allow < solved.amountIn) {
      try {
        castSend(approve, flags, `wallet ${r.label} approve`);
      } catch (e) {
        if (!bestEffort) throw e;
        console.log(
          `\n  wallet ${r.label} approve REVERTED: ${redactKeys(String(e.message ?? e)).slice(0, 200)} — ` +
            `skipping it (--best-effort).`
        );
        short.push({label: r.label, why: "approve reverted", missing6: solved.amountIn});
        continue;
      }
    }
    let rc;
    try {
      rc = castSend(swap, flags, `wallet ${r.label} swap`);
    } catch (e) {
      if (!bestEffort) throw e;
      console.log(
        `\n  wallet ${r.label} swap REVERTED: ${redactKeys(String(e.message ?? e)).slice(0, 200)} — ` +
          `continuing (--best-effort).`
      );
      short.push({label: r.label, why: "swap reverted", missing6: solved.amountIn});
      continue;
    }

    spent += solved.amountIn;
    const net = taxBps > 0 ? solved.out - (solved.out * BigInt(taxBps)) / 10_000n : solved.out;
    landed += net;
    done.push({label: r.label, tx: rc.transactionHash, usdc6: solved.amountIn});
    console.log(`    done ${rc.transactionHash}`);
  }

  console.log("");
  console.log(`  spent ${fmtUsd6(spent)} across ${done.length} wallet(s)`);
  if (short.length > 0) {
    // Named, not summarised. Which wallets fell short is what the caller fixes;
    // the percentage is what they decide on.
    console.log("");
    console.log(`  ${short.length} wallet(s) did NOT buy their full row:`);
    for (const x of short) {
      console.log(
        `    ${String(x.label).padEnd(4)} ${x.why}${x.missing6 !== null ? `, short ${fmtUsd6(x.missing6)}` : ""}`
      );
    }
    const gotPct = targetTokens > 0n ? Number((landed * 10_000n) / targetTokens) / 100 : 0;
    console.log(`  landed ${gotPct.toFixed(2)}% of the tokens this run set out to buy.`);
  }
  console.log(`  run --check, then node tools/holders.mjs ${tok.address}`);
  return {spent, landed, done, short};
}

// ------------------------------------------------------------------ check ---

/**
 * What the wallets actually hold now, against the share of supply that was
 * asked for.
 *
 * The comparison is against the TARGET, not against a re-simulated plan. See
 * the call site: a plan simulated after the buy quotes a pool the buy has
 * already drained, and the shortfall it is supposed to expose is exactly what
 * it would then hide.
 *
 * Deliberately thin. It answers only "did these wallets get the share we set
 * out to get", from live `balanceOf`. Concentration, the pool's own share,
 * snipe timing and the rest come from holders.mjs, which already replays the
 * whole ledger; this would be a worse second copy of it.
 */
async function runCheck(ctx, plannedByAddr) {
  const {tok} = ctx;
  const rows = await Promise.all(
    ctx.wallets.map(async (w) => {
      const bal = uintAt(await call(tok.address, SEL.balanceOf + encAddr(w.address)), 0);
      return {...w, bal};
    })
  );
  const total = rows.reduce((s, r) => s + r.bal, 0n);
  console.log("");
  console.log(`  ${tok.name} ($${tok.symbol})   held by ${rows.length} configured wallet(s)`);
  console.log("");
  const head =
    "  " + "wallet".padEnd(16) + "balance".padStart(20) + "%supply".padStart(9) + "target".padStart(20) + "  status";
  console.log(head);
  console.log("  " + "-".repeat(head.length - 2));
  for (const r of rows) {
    const planned = plannedByAddr.get(r.address) ?? null;
    const status =
      planned === null
        ? "-"
        : r.bal >= planned
        ? "at or above target"
        : `short by ${fmtTokens(planned - r.bal, tok.decimals)}`;
    console.log(
      "  " +
        `${r.label} ${r.address.slice(0, 8)}…`.padEnd(16) +
        fmtTokens(r.bal, tok.decimals).padStart(20) +
        pctOf(r.bal, tok.totalSupply).toFixed(2).padStart(9) +
        (planned === null ? "-" : fmtTokens(planned, tok.decimals)).padStart(20) +
        "  " +
        status
    );
  }
  console.log("  " + "-".repeat(head.length - 2));
  console.log(
    "  " +
      "TOTAL".padEnd(16) +
      fmtTokens(total, tok.decimals).padStart(20) +
      pctOf(total, tok.totalSupply).toFixed(2).padStart(9)
  );
  console.log(
    "  " +
      `target was ${ctx.targetPct.toFixed(2)}% of supply across these wallets. Balances include`
  );
  console.log(`  anything they already held, so a wallet that was not empty reads high.`);
  console.log("");
  console.log(`  These are balances, not a distribution. For concentration against`);
  console.log(`  circulating supply, who else holds, and snipe timing:`);
  console.log(`    node tools/holders.mjs ${tok.address}`);
  console.log("");
}

// ------------------------------------------------------------------- main ---

function usage() {
  console.error(
    [
      "usage:",
      "  node tools/supply-buy.mjs --config supply-buy.config.json [--target N] [--rpc URL]",
      "  node tools/supply-buy.mjs --token 0x.. --target N --wallets 0xa:3,0xb:2 [--fee 10000]",
      "",
      "modes: (default is plan only, nothing is broadcast)",
      "  --print-commands   emit the cast send lines, keys left as $VAR.",
      "                     A capped row comes out commented out.",
      "  --execute          buy, re-quoting per wallet. Needs --max-usdc and keys.",
      "  --check            report what the wallets actually hold now",
      "  --json             machine-readable plan",
      "",
      "options:",
      "  --slippage-bps N   floor under each swap, on the pool's gross output (default 500)",
      "  --buy-delay N      seconds to wait between wallets (default 1, 0 disables).",
      "                     Lets the endpoint catch up with our own last swap before the",
      "                     next wallet re-quotes against it.",
      "  --best-effort      a wallet that cannot afford its row buys what it CAN and the",
      "                     run continues, instead of throwing and stranding the rest of",
      "                     the fleet. Every short row is named at the end with the",
      "                     percentage actually landed. Without it, one underfunded",
      "                     wallet stops a campaign the earlier wallets already paid for.",
      "  --max-usdc N       cumulative dollar ceiling. Required by --execute.",
      "  --gas-buffer N     dollars left in each wallet for its own gas (default: measured)",
    ].join("\n")
  );
  process.exit(1);
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (n, d) => {
    const i = args.indexOf(n);
    return i >= 0 && args[i + 1] ? args[i + 1] : d;
  };
  const has = (n) => args.includes(n);

  const cfgPath = flag("--config", null);
  let cfg = {};
  if (cfgPath) {
    if (!fs.existsSync(cfgPath)) throw new Error(`no such config: ${cfgPath}`);
    cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  }

  RPC = flag("--rpc", cfg.rpc || RPC);
  const token = flag("--token", cfg.token);
  if (!token || !/^0x[0-9a-fA-F]{40}$/.test(token)) usage();

  const targetPct = Number(flag("--target", cfg.targetPct));
  if (!(targetPct > 0) || targetPct > 100) {
    throw new Error(`--target must be a percent of supply above 0 and at most 100 (got ${flag("--target", cfg.targetPct)})`);
  }
  const bestEffort = has("--best-effort") || cfg.bestEffort === true;
  // Seconds, fractional allowed. 1s by default: cheap against a campaign that
  // takes minutes anyway, and it buys the node time to agree with the chain.
  const buyDelaySec = Number(flag("--buy-delay", cfg.buyDelaySec ?? 1));
  if (!(buyDelaySec >= 0) || !Number.isFinite(buyDelaySec)) {
    throw new Error("--buy-delay must be a non-negative number of seconds");
  }
  const buyDelayMs = Math.round(buyDelaySec * 1000);
  const slippageBps = Number(flag("--slippage-bps", cfg.slippageBps ?? 500));
  if (!(slippageBps >= 0 && slippageBps < 10_000)) throw new Error("--slippage-bps out of range");

  const walletSpec = has("--wallets") ? parseWalletsFlag(flag("--wallets", "")) : cfg.wallets;
  const wallets = normalizeWallets(walletSpec);

  const chainId = Number(BigInt(await rpc("eth_chainId", [])));
  if (chainId !== CHAIN_ID) {
    throw new Error(`RPC ${RPC} is chain ${chainId}, not Arc mainnet ${CHAIN_ID}`);
  }

  const tok = await readToken(token);
  const poolPick = await findPool(token, cfg.fee ? Number(cfg.fee) : has("--fee") ? Number(flag("--fee", "")) : null);
  if (!poolPick) throw new Error(`no USDC pool found for ${token} at any fee tier`);
  const pool0 = await readPool(poolPick.pool, tok.address);

  // `--buy-tax-bps` is for the token that taxes buys without exposing a getter,
  // which is most of them. It OVERRIDES the on-chain read rather than filling in
  // for it, so a wrong number here silently under-buys; the plan says where the
  // figure came from for that reason.
  const taxOverride = has("--buy-tax-bps") ? Number(flag("--buy-tax-bps", "0")) : cfg.buyTaxBps;
  let buyTax;
  if (taxOverride !== undefined && taxOverride !== null) {
    if (!(taxOverride >= 0 && taxOverride < 10_000)) throw new Error("--buy-tax-bps out of range");
    buyTax = {known: true, buyBps: Number(taxOverride), sellBps: null, source: "override"};
  } else {
    buyTax = {...(await readBuyTax(token)), source: "currentTaxes()"};
  }

  // Exemption is per wallet and only exists on our own tokens. A wallet that is
  // exempt pays no buy tax, so its row must not be grossed up.
  await Promise.all(
    wallets.map(async (w) => {
      w.exempt = buyTax.known ? (await readExempt(token, w.address)) === true : false;
    })
  );

  // targetPct is a percent, carried as integer hundredths of a percent so 12.34%
  // is exact. Percent of supply is therefore supply * pctX100 / 10000.
  const targetTokens = (tok.totalSupply * BigInt(Math.round(targetPct * 100))) / 10_000n;

  // --check runs HERE, before the pool is priced, and compares against the
  // stated target share rather than against a freshly simulated plan.
  //
  // Two bugs live in the obvious version. The first is that a plan simulated
  // after the buy is priced against the pool the buy left behind, which holds
  // far fewer tokens, so wallets cap and the "planned" column silently shrinks
  // to what a second campaign could still get. A wallet that came up 68m short
  // then read "at or above plan", and a wallet that got nothing at all was
  // dropped from the report entirely. The second is that pricing at all makes
  // --check depend on the tick bitmap: the run below refuses to continue when
  // it cannot bound a quote, which would refuse to tell you what you own for a
  // reason that has nothing to do with owning it.
  //
  // The target share is `targetTokens * bps`, which is a token count fixed when
  // the user chose the target and is identical to what the plan quotes whenever
  // nothing caps. It is what the user asked for, so it is what the result is
  // measured against.
  if (has("--check")) {
    const planned = new Map(wallets.map((w) => [w.address, (targetTokens * BigInt(w.bps)) / 10_000n]));
    await runCheck({tok, wallets, targetPct}, planned);
    return;
  }

  // Gas buffer, measured rather than guessed, then floored. The wallet pays for
  // its own transactions out of the balance it is spending.
  const gasPrice = BigInt(await rpc("eth_gasPrice", []));
  const measured18 = gasPrice * (GAS_APPROVE + GAS_SWAP) * GAS_SAFETY_MULT;
  const measured6 = ceilDiv(measured18, USDC_SCALE);
  const gasBufferFlag = has("--gas-buffer") ? Number(flag("--gas-buffer", "0")) : cfg.gasBufferUsdc;
  const gasBuffer6 =
    gasBufferFlag !== undefined && gasBufferFlag !== null
      ? BigInt(Math.round(Number(gasBufferFlag) * 1e6))
      : measured6 > GAS_BUFFER_FLOOR_6
      ? measured6
      : GAS_BUFFER_FLOOR_6;
  const gasNote =
    `(${GAS_APPROVE + GAS_SWAP} gas x ${gasPrice} wei x${GAS_SAFETY_MULT} = ${fmtUsd6(measured6, 4)}` +
    (gasBufferFlag !== undefined && gasBufferFlag !== null ? ", overridden" : ", floored at $0.25") +
    ")";

  // The limit is read before anything is priced, because it is what bounds the
  // pricing: past the nearest initialized tick the liquidity is a different
  // number and this tool does not know it, so it does not quote there.
  const st0 = {
    sqrtP: pool0.sqrtP, liquidity: pool0.liquidity, fee: pool0.fee, tokenIsToken0: pool0.tokenIsToken0,
  };
  const limit = await findQuoteLimit(pool0.pool, pool0.tickSpacing, pool0.tick, st0);
  // No boundary, no plan. Every quote below is bounded by this: without it the
  // constant-liquidity formula has nothing stopping it at its asymptote, and it
  // will produce enormous, confident, useless numbers rather than fail.
  if (limit.kind === "unknown") {
    throw new Error(
      `could not read and confirm the tick bitmap for pool ${pool0.pool}, so there is nothing to ` +
        `bound the quote. Refusing to price it. Retry, or try another --rpc endpoint.`
    );
  }

  const ctx = {
    tok, pool0, poolPick, wallets, buyTax, targetPct, targetTokens,
    slippageBps, gasBuffer6, gasNote, limit, bestEffort, buyDelayMs,
    limitSqrt: limit.kind === "tick" || limit.kind === "scan-edge" ? limit.sqrt : null,
    maxUsdc6: has("--max-usdc") ? BigInt(Math.round(Number(flag("--max-usdc", "0")) * 1e6)) : cfg.maxUsdc ? BigInt(Math.round(Number(cfg.maxUsdc) * 1e6)) : null,
    configArg: cfgPath ? `--config ${cfgPath}` : `--token ${tok.address} --target ${targetPct} --wallets ${wallets.map((w) => `${w.address}:${(w.bps / 100).toFixed(2)}%`).join(",")}`,
  };

  const plan = buildPlan(ctx);
  const pre = await preflight(plan.rows, gasBuffer6);

  // Always, not only when the plan overflows: the "does not fit" block reports
  // it, and it is pure local arithmetic with no extra chain reads.
  const maxOut = maxAchievable(ctx);

  if (has("--json")) {
    console.log(
      JSON.stringify(
        {
          chainId, token: tok.address, symbol: tok.symbol, decimals: tok.decimals,
          totalSupply: tok.totalSupply.toString(),
          pool: pool0.pool, fee: pool0.fee, tokenIsToken0: pool0.tokenIsToken0,
          sqrtPriceX96: pool0.sqrtP.toString(), liquidity: pool0.liquidity.toString(),
          spotPriceUsdc6X18: plan.spot.toString(),
          buyTax: buyTax.known ? buyTax.buyBps : null,
          targetPct, targetTokens: targetTokens.toString(),
          gasBufferUsdc6: gasBuffer6.toString(),
          quoteLimitKind: limit.kind,
          quoteLimitTick: limit.tick === undefined ? null : Number(limit.tick),
          quoteLimitUsdc6: limit.usdc6 === undefined ? null : limit.usdc6.toString(),
          // The plan is CUT OFF at the boundary, never quoted through it, so this
          // says the target overflowed the range, not that the numbers crossed it.
          cappedAtRangeBoundary: plan.rows.some((r) => r.capped === "range") ||
            Boolean(plan.stopped?.reason?.includes("range")),
          totalUsdc6: plan.cumUsdc.toString(),
          totalTokensNet: plan.cumTokensNet.toString(),
          totalPctSupply: plan.cumPctSupply,
          maxAchievable: maxOut
            ? {pctSupply: maxOut.pctSupply, usdc6: maxOut.usdc6.toString(), tokens: maxOut.tokensNet.toString()}
            : null,
          // BigInt does not survive JSON.stringify, and `stopped` carries one.
          stopped: plan.stopped
            ? {label: plan.stopped.label, wantTokens: plan.stopped.wantNet.toString(), reason: plan.stopped.reason}
            : null,
          wallets: pre.map((r) => ({
            label: r.label, address: r.address, shareOfTargetBps: r.bps,
            usdcIn6: r.usdcIn6.toString(),
            tokensGross: r.tokensGross.toString(), tokensNet: r.tokensNet.toString(),
            minOutGross: r.minOutGross.toString(),
            avgPriceUsdc6X18: r.avgX18.toString(),
            priceBeforeUsdc6X18: r.priceBefore.toString(),
            priceAfterUsdc6X18: r.priceAfter.toString(),
            vsSpotPct: r.vsSpotPct, vsFirstWalletPct: r.vsFirstPct,
            cumPctSupply: r.cumPctSupply,
            balance6: r.balance6.toString(), shortfall6: r.shortfall6.toString(),
            allowance6: r.allowance6.toString(),
            capped: r.capped,
          })),
        },
        null,
        2
      )
    );
    return;
  }

  renderPlan(ctx, plan, pre, maxOut);

  if (has("--print-commands")) printCommands(ctx, plan, pre);

  if (has("--execute")) {
    // Two conditions, both about stating an intent this tool cannot infer: a
    // cumulative dollar ceiling, and a key per wallet. The ceiling is required
    // rather than defaulted because the whole point of it is that the user
    // chose the number.
    if (!ctx.maxUsdc6) throw new Error("--execute requires --max-usdc: state the cumulative dollar ceiling");
    const missing = pre.filter((r) => !walletFlags(r).real);
    if (missing.length) {
      throw new Error(
        `--execute needs a key for every wallet. Missing: ${missing.map((r) => r.label).join(", ")}. ` +
          `Set the configured env var, or give the wallet an "account" naming a foundry keystore.`
      );
    }
    if (plan.stopped) throw new Error("--execute refused: the plan does not complete against this pool");
    // A capped row is refused here, not discovered mid-run. `execute` throws on
    // a cap, but by the time it reaches wallet c it has already broadcast a and
    // b, which is the part-filled sequence it is trying to avoid. The plan
    // already knows, so the refusal belongs before the first transaction.
    const cappedRows = plan.rows.filter((r) => r.capped);
    if (cappedRows.length) {
      throw new Error(
        `--execute refused: wallet(s) ${cappedRows.map((r) => r.label).join(", ")} are capped by the ` +
          `${cappedRows[0].capped === "pool" ? "pool's token balance" : "liquidity range"} and would buy ` +
          `what is left rather than their share of the target, at whatever that costs. ` +
          `Lower --target to something this pool can deliver.`
      );
    }
    if (plan.cumUsdc > ctx.maxUsdc6) {
      throw new Error(
        `--execute refused: the plan spends ${fmtUsd6(plan.cumUsdc)}, over the ${fmtUsd6(ctx.maxUsdc6)} ceiling`
      );
    }
    console.log(`  EXECUTING. Ceiling ${fmtUsd6(ctx.maxUsdc6)}. Each wallet is re-quoted against fresh state.`);
    await execute(ctx, pre);
  }
}

// ------------------------------------------------------------------ module --

/**
 * Run `main` only when this file IS the program.
 *
 * `tools/wallets.mjs` imports the quote maths and the chain reads from here
 * rather than keeping a second copy of tick arithmetic, and importing a module
 * evaluates all of it. Without this guard that import would run a plan against
 * the importer's argv, and `usage()` would `process.exit(1)` out of it before
 * the importing tool ever got control.
 *
 * The comparison is on the resolved real path, lowercased on win32, because
 * `process.argv[1]` arrives there as a Windows path whose drive letter and
 * segment case need not match the one `import.meta.url` was built from. Getting
 * this wrong turns supply-buy.mjs into a silent no-op, which is why it was
 * checked by diffing this tool's own output either side of the change rather
 * than by reading the condition.
 */
function isEntryPoint() {
  const arg = process.argv[1];
  if (!arg) return false;
  const norm = (p) => {
    let r = p;
    try {
      r = fs.realpathSync(p);
    } catch {
      // Not resolvable (deleted, or a path this process cannot stat). Compare
      // the raw strings instead; being wrong here only costs the guard, and a
      // false negative is the safe direction.
    }
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  return norm(fileURLToPath(import.meta.url)) === norm(arg);
}

if (isEntryPoint()) {
  main().catch((e) => {
    console.error("\n" + String(e.message ?? e));
    process.exit(1);
  });
}

/**
 * What tools/wallets.mjs imports. Exported rather than copied because two
 * copies of tick maths WILL drift, and this one has been checked against live
 * Arc pools. Nothing here is re-implemented downstream; if a caller needs
 * something else, add it to this list rather than to a second implementation.
 */
export {
  // constants
  CHAIN_ID,
  USDC,
  USDC_SCALE,
  GAS_APPROVE,
  GAS_SWAP,
  GAS_SAFETY_MULT,
  GAS_BUFFER_FLOOR_6,
  SEL,
  // rpc
  rpc,
  call,
  setRpc,
  getRpc,
  // abi
  encAddr,
  uintAt,
  // formatting
  ceilDiv,
  fmtUsd6,
  fmtTokens,
  fmtPriceX18,
  fmtPremium,
  pctOf,
  // key hygiene, shared so a second tool that spawns `cast` cannot redact less
  redactKeys,
  // chain reads
  readToken,
  findPool,
  readPool,
  readBuyTax,
  readExempt,
  // quote maths and the sequential plan
  quoteBuy,
  quoteSell,
  quoteExactIn,
  findQuoteLimit,
  buildPlan,
  maxAchievable,
  priceX18,
};
