/**
 * WHO HOLDS THE TOKEN, AND WHAT THE TRACKER OWES THEM.
 *
 * TWO SOURCES, AND THE SECOND IS THE AUTHORITY. `Transfer` logs give the set of
 * addresses that have EVER touched the token - a candidate list, nothing more.
 * Whether an address is a shareholder now, and what it is owed, is read from the
 * tracker itself with `shareOf` and `withdrawableOf`. A keeper that paid from the
 * log set alone would send `distribute` full of addresses owed nothing, which
 * costs 3,375 gas each (measured) and pays nobody.
 *
 * THE LOG SCAN IS THE EXPENSIVE PART AND IT IS CACHED. Arc caps `eth_getLogs` at
 * 10,000 blocks, so a token launched 680,000 blocks ago costs 68 pages on the
 * first run. The state file carries a per-token high-water block, so every later
 * run reads only what is new. A cold scan is minutes; a warm one is a handful of
 * calls.
 *
 * 🔴 THE POPULATION THIS CODE OPERATES ON WAS ZERO UNTIL 2026-09-07, AND IS NOT
 * ANY MORE. That mattered enough to be a finding, so its ending is one too.
 *
 * WHAT WAS TRUE, measured 2026-09-06 at head 19,481,023: both live launches -
 * `ARGUS` on pad `0x0F1C…` and `ARCASH` on pad `0xBed9…` - reported
 * `tracker == address(0)`, because both launched with `dividendBps = 0`. No
 * holder on Arc had ever been owed a reward by any contract in this repository,
 * and every line below was exercised by tests and by nothing else.
 *
 * WHAT IS TRUE NOW, measured at head 19,676,281: `JOAN` on the v4 HOOKED pad
 * `0x7A17Ab01…` carries tracker `0xb9df68b8…` in `RewardMode.QUOTE`, with
 * `payoutDecimals` 6, `totalShares` 2.689e26 and 25 holders - all 25 read, none
 * unreadable. The hooked line is what changed: its splitter has a `dividendBps`
 * allocation and `_fundTracker` delivers it, where nothing on the other two lines
 * ever funded a tracker at all.
 *
 * So this file now runs against a real population, and the units below stopped
 * being a claim about test fixtures. `keeper.mjs` prints the holder count on
 * every run rather than letting an empty result read as "nothing to do".
 */

import {SEL, TOPIC, ZERO, addrWord, encAddr, word} from "./abi.mjs";
import {line, quoteOf} from "./lines.mjs";

/**
 * The block a contract first had code, by bisection.
 *
 * Needed because a token's `Transfer` history starts at its launch and scanning
 * from genesis would be 19 million blocks of nothing. Arc's endpoint serves full
 * archive state - `eth_getBalance` at head-700,000 answers - so the bisection is
 * available; on an endpoint with a short state window it is not, and this returns
 * null rather than guessing a start block.
 */
export async function birthBlock(rpc, address, headBlock) {
  const at = async (b) => rpc.send("eth_getCode", [address, "0x" + b.toString(16)]);
  let lo = 0n;
  let hi = BigInt(headBlock);
  try {
    if ((await at(lo)) !== "0x") return lo;
  } catch {
    return null; // no archive depth at genesis: cannot bisect honestly
  }
  if ((await at(hi)) === "0x") return null; // no code at head either
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    let c;
    try {
      c = await at(mid);
    } catch {
      return null;
    }
    if (c === "0x") lo = mid + 1n;
    else hi = mid;
  }
  return lo;
}

/**
 * Every address that has ever received or sent the token.
 *
 * BOTH SIDES OF EVERY TRANSFER, not just `to`. A holder who received once and
 * has since moved part of their balance is still a holder; a holder who received
 * ONLY through a contract that then forwarded to them appears as a `to`. Taking
 * only one side loses real holders, and the loss is silent.
 */
export async function scanHolderCandidates(rpc, token, fromBlock, toBlock, onPage) {
  const logs = await rpc.getLogsPaged({address: token, topics: [TOPIC.transfer]}, fromBlock, toBlock, onPage);
  const set = new Set();
  for (const l of logs) {
    if (l.topics.length < 3) continue;
    const from = "0x" + l.topics[1].slice(26).toLowerCase();
    const to = "0x" + l.topics[2].slice(26).toLowerCase();
    if (from !== ZERO) set.add(from);
    if (to !== ZERO) set.add(to);
  }
  return {candidates: [...set], logCount: logs.length};
}

/**
 * What the tracker actually owes each candidate, read from the tracker.
 *
 * `withdrawableOf` (v4) and `withdrawableDividendOf` (v3) both return
 * settled-plus-accrued, so one call per holder is the whole answer. THE UNITS
 * DIFFER BETWEEN THE LINES AND BETWEEN THE MODES, and getting that wrong is a
 * 1e12 error in whichever direction it slipped:
 *
 *   v3                       native 18dp. The payout is a native `call{value:}`.
 *   v4 `RewardMode.QUOTE`    the PAYOUT ASSET'S own units, which for `0x3600`
 *                            is 6dp. Pinned by `test_D2` in
 *                            `test/fork/KeeperEconomics.t.sol`, which asserts
 *                            `syncDeposit()` returns 100e6 and not 100e18 for
 *                            the same value.
 *   v4 `RewardMode.IN_KIND`  the launch token's units, 18dp, and NOT a quote
 *                            value at all - it cannot be compared against a gas
 *                            cost without a price, and this tool does not
 *                            pretend to have one.
 *
 * So the return carries the raw figure AND its scale, and the caller converts.
 *
 * 🔴 THE SELECTOR COMES FROM `lines.mjs`, AND THIS IS THE SITE THAT MADE THE
 * TABLE NECESSARY. It used to read `kind === "v4" ? withdrawableOf :
 * withdrawableDividendOf`, so ANY kind that was not the literal string `"v4"`
 * got the v3 selector - including, the moment the hooked line was named, every
 * launch on it. `ArgusV4RewardTracker` does not declare
 * `withdrawableDividendOf(address)`, so on chain that call REVERTS; the loop
 * below correctly records `owedRaw: null` for each holder; and `planDistribute`
 * then filters `owedRaw !== null` before it counts anything, so the whole holder
 * set vanishes and the row reads "no holder is owed anything", `ok: true`, exit
 * 0. Every step is individually reasonable and the result is a false statement
 * about who is owed money.
 *
 * The hooked line takes the v4 values here - same tracker contract, same
 * selectors, same scales - and that is written down in the table rather than
 * inherited from a string comparison, because the two facts "hooked is like v4
 * here" and "hooked was never considered here" used to look identical.
 */
export async function readOwed(rpc, {kind, tracker, rewardMode, payoutDecimals, quoteAsset, quoteDecimals}, addresses, {concurrency = 1} = {}) {
  const L = line(kind);
  const sel = L.owedSel;
  // Settled BEFORE any holder is read, so an unknown scale costs no calls. The
  // tracker's own `payoutDecimals()` wins wherever the caller read it; the
  // fallback is the LAUNCH's quote - `0x3600`'s six on every Portal before #6,
  // and whatever the launch named on #6.
  const scale = L.owedIsNative18 || rewardMode === 2 ? 18 : (payoutDecimals ?? quoteScale(quoteAsset, quoteDecimals));
  const out = [];
  for (let i = 0; i < addresses.length; i += concurrency) {
    const slice = addresses.slice(i, i + concurrency);
    const rets = await Promise.all(slice.map((a) => rpc.call(tracker, sel + encAddr(a))));
    for (let j = 0; j < slice.length; j++) {
      const r = rets[j];
      if (!r.ok || r.ret.length < 66) {
        out.push({address: slice[j], owedRaw: null, unreadable: r.err ?? "short return"});
        continue;
      }
      out.push({address: slice[j], owedRaw: word(r.ret, 0)});
    }
  }
  return {
    holders: out,
    scale,
    comparableToGas: !(L.hasRewardMode && rewardMode === 2),
  };
}

/** Raw payout units -> native 18dp, so a value can be compared against gas. */
export function toNative18(raw, decimals) {
  const d = BigInt(decimals);
  if (d > 18n) throw new Error(`payout decimals ${decimals} > 18`);
  return BigInt(raw) * 10n ** (18n - d);
}

/**
 * The LAUNCH's quote decimals, for {readOwed}'s fallback when no tracker scale
 * was read, or a THROW naming why there are none. `keeper.mjs` turns a throw out
 * of the plan layer into a reported problem. Six is not a fallback for a quote
 * whose decimals are unknown, because six is only `0x3600`'s.
 */
function quoteScale(quoteAsset, quoteDecimals) {
  const q = quoteOf({quoteAsset, quoteDecimals});
  if (!q.ok) throw new Error(`the payout scale fell back to the launch's quote, and ${q.why}`);
  return q.decimals;
}

/**
 * Holders the keeper has declined to pay, tracked across runs.
 *
 * 🔴 THE REQUIREMENT THIS SERVES: a parked payout is by design, and a holder the
 * keeper skips forever is not. `pending` on the tracker survives everything and
 * the holder can always call `withdraw()` themselves, so nothing is LOST - but a
 * keeper that quietly declines the same address on every tick for a year while
 * printing a clean report is misrepresenting what it does. So a skip is a
 * RECORDED EVENT with a first-seen timestamp, and one that persists past
 * `escalateAfterSeconds` is promoted to the report's problem list.
 *
 * Pure: it takes the previous state and returns the next one. `keeper.mjs` owns
 * reading and writing the file.
 */
export function updateSkipLedger(previous, {tracker, skips, now, escalateAfterSeconds = 14 * 86400}) {
  const next = {...(previous ?? {})};
  const key = tracker.toLowerCase();
  const book = {...(next[key] ?? {})};
  const seen = new Set();

  for (const s of skips) {
    const a = s.address.toLowerCase();
    seen.add(a);
    const prior = book[a];
    book[a] = {
      firstSeen: prior?.firstSeen ?? now,
      lastSeen: now,
      times: (prior?.times ?? 0) + 1,
      why: s.why,
      owed: String(s.owedNative18 ?? s.owedRaw ?? 0),
    };
  }
  // A holder no longer being skipped is a holder who got paid or left. Drop them
  // rather than carrying a stale grievance.
  for (const a of Object.keys(book)) if (!seen.has(a)) delete book[a];

  next[key] = book;

  const escalate = [];
  for (const [a, rec] of Object.entries(book)) {
    if (now - rec.firstSeen >= escalateAfterSeconds) {
      escalate.push({tracker, address: a, ...rec, forSeconds: now - rec.firstSeen});
    }
  }
  return {state: next, escalate};
}
