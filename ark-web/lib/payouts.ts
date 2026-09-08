import {ARC, PORTAL_DEPLOY_BLOCKS} from "@/lib/arc";
import {rpcUrl} from "@/lib/rpc";

/* ------------------------------------------------------------------------- *
 * What a launch has ACTUALLY paid out, summed from its own logs.
 *
 * THE QUESTION THIS ANSWERS, AND WHY NO CONTRACT CAN. `ArgusV4HookedSplitter`
 * keeps `claimableQuote6` - money a push FAILED to deliver - and nothing else
 * about the past. There is no `totalPaidTo(address)`, no running counter, no
 * accumulator to read: on the healthy path the splitter sends the creator their
 * tax and forgets it happened. So a creator asking "how much have I actually
 * been paid" can only be answered from `Paid` and `Claimed` events, and this
 * module is the one place that walks them.
 *
 * 🔴 TWO EVENTS, NOT ONE, AND THEY ARE DISJOINT. `_pushQuote` emits
 * {Paid} when the send lands and {PayFailed} when it does not, parking the
 * amount in `claimableQuote6`; `claim()` later emits {Claimed} when the owner
 * withdraws it. Summing only `Paid` therefore MISSES every cent that was ever
 * parked and later claimed - which is precisely the creator this feature exists
 * for. They would watch "Still to be claimed" fall to zero on withdrawal while
 * "Paid so far" did not move, and conclude the money had vanished. The two paths
 * never overlap, so adding them double-counts nothing, and both topics fit in
 * one `eth_getLogs` filter for the same price as one.
 *
 * 🔴 A PARTIAL WALK IS NOT A SMALLER TOTAL, IT IS NO TOTAL. Arc caps
 * `eth_getLogs` at a 10,000-block range and a week of Arc is over a million
 * blocks, so the figure is a sum over ~18 requests today and more every day.
 * Nothing about a short walk looks wrong: it returns fewer rows and a smaller,
 * entirely plausible number. Measured on $LOCK's splitter on 2026-09-08 - a scan
 * of the last two pages reports 2 payments totalling $14.807108, and the walk
 * from the splitter's deployment reports 12 totalling $197.803814. So this
 * module reports `null` until it has covered the whole span contiguously, and a
 * caller renders nothing rather than a number that is quietly a fourteenth of
 * the truth.
 *
 * SERVER ONLY. `rpcUrl()` answers `/api/rpc` in a browser, and pushing an
 * eighteen-page log walk through our own rate-limited proxy once per visitor per
 * page view is the shape `lib/apiGuard.ts` exists to complain about. Every
 * caller is a React Server Component; the cache below is per process and the
 * incremental watermark means a warm process pays one page, the way
 * `lib/launchDates.ts` does.
 * ------------------------------------------------------------------------- */

/// Under Arc's 10,000-block `eth_getLogs` cap, with room for an endpoint that
/// counts the range inclusively. Same figure `lib/launchDates.ts` walks with.
export const PAGE_BLOCKS = 9_000n;

/// Pages asked for at once. In order, so the watermark below only ever advances
/// over a contiguous prefix.
const BATCH = 4;

/// How long one call may spend walking before it gives up and leaves the rest
/// for the next one. The walk is RESUMABLE - the watermark and the running sums
/// survive in the cache - so a budget here costs a render or two of "no figure",
/// never a wrong figure.
const BUDGET_MS = 6_000;

/// A span this long is not a launch, it is a misconfigured floor. Refuse rather
/// than walk 36 million blocks a page at a time.
const MAX_PAGES = 4_000;

const RPC_TIMEOUT_MS = 12_000;

/// Verified against the chain with `web3_sha3` on 2026-09-08 rather than
/// transcribed, the same way `lib/launchDates.ts` establishes its own - a topic
/// typed by hand and confirmed with a hash of the same typo is confirmed by
/// nothing.
///
///   Paid(address indexed to, address indexed currency, uint256 amount)
///   Claimed(address indexed to, address indexed currency, uint256 amount)
///
/// 🔴 `ArgusV4RewardTracker` DECLARES ITS OWN `Paid` WITH THE SAME TYPES -
/// `Paid(address indexed user, address indexed destination, uint256 amount)` -
/// so it carries an identical topic0 with an entirely different meaning in
/// topic2. Every filter below is pinned to a single `address`, which is what
/// keeps the two apart; a walk that dropped the address filter would add the
/// tracker's dividend payouts into a creator's tax total.
export const PAID_TOPIC = "0x9def4e2802183d68ce90a6a226a2962b59298616c27165f12c4fbc5c84cdd778";
export const CLAIMED_TOPIC = "0xf7a40077ff7a04c7e61f6f26fb13774259ddf1b6bce9ecf26a8276cdd3992683";

/// PrincipalAdded(uint128 liqBefore, uint128 liqAfter, uint256 quote6, uint256 token18)
/// on `ArgusV4HookedLocker`. Nothing indexed, so all four words are in `data`.
export const PRINCIPAL_ADDED_TOPIC =
  "0xdbc1a21e0b07eee7c76ba8b65bddb46b0a0f30256917b75485be64cebf7e3974";

/// The two scales one splitter pays in, kept apart all the way to the screen.
///
/// `Paid(to, quoteAsset, amount)` carries a SIX-DECIMAL amount - `_pushQuote`
/// emits `amountUsdc6` and converts to native only inside the `call` - while
/// `Paid(to, token, amount)` carries the launched token's eighteen. Adding them,
/// or handing the quote leg to a native-18 formatter, is the 1e12 error this
/// codebase names in four other files.
export type PayoutSums = {
  quote6: bigint;
  token18: bigint;
  /// How many separate payments the sums are made of.
  ///
  /// 🔴 DISTINCT TRANSACTIONS, NOT ROWS. One crank can pay the same
  /// address in BOTH currencies - `_pushQuote` then `_pushToken` - which is two
  /// `Paid` logs for one payment, and the treasury on $LOCK's splitter has
  /// exactly that shape: 26 rows across 13 payments. Counting rows would tell a
  /// reader they had been paid twice as often as they were. A transaction sits
  /// in exactly one block and therefore in exactly one page, so per-page counts
  /// add up across the walk without a set spanning it.
  payments: number;
};

export type LogRow = {topics?: string[]; data?: string; transactionHash?: string};

/* ---------------------------------- pure ---------------------------------- */

/// The half-open walk as inclusive [from, to] pages, in ascending order.
///
/// Exported for the test: an off-by-one that overlaps two pages DOUBLE-COUNTS a
/// payment, and one that leaves a gap drops one, and both look like a plausible
/// dollar figure on the card.
export function planPages(from: bigint, to: bigint, page = PAGE_BLOCKS): [bigint, bigint][] {
  const out: [bigint, bigint][] = [];
  if (to < from) return out;
  for (let lo = from; lo <= to; lo += page) {
    const hi = lo + page - 1n;
    out.push([lo, hi > to ? to : hi]);
  }
  return out;
}

/// Sum a page of `Paid`/`Claimed` logs, splitting the two currencies.
///
/// The currency is topics[2], left-padded to 32 bytes. Anything that is not the
/// quote asset is the launched token: a splitter only ever pays in those two -
/// see `_pushQuote` and `_pushToken` - so there is no third bucket to lose value
/// into. A row without both topics is skipped rather than counted as zero.
export function sumByCurrency(logs: readonly LogRow[], quoteAsset: string): PayoutSums {
  const quote = quoteAsset.toLowerCase();
  let quote6 = 0n;
  let token18 = 0n;
  const txs = new Set<string>();
  let untagged = 0;
  for (const l of logs) {
    const currency = l.topics?.[2];
    if (!currency || !l.data || l.data === "0x") continue;
    const amount = BigInt(l.data.slice(0, 66));
    if ("0x" + currency.slice(26).toLowerCase() === quote) quote6 += amount;
    else token18 += amount;
    // A row with no transaction hash cannot be grouped, so it counts as its own
    // payment rather than being dropped: over-counting a payment overstates how
    // OFTEN somebody was paid, which is a smaller lie than losing the money.
    if (l.transactionHash) txs.add(l.transactionHash.toLowerCase());
    else untagged++;
  }
  return {quote6, token18, payments: txs.size + untagged};
}

/// Sum a page of `PrincipalAdded` logs.
///
/// 🔴 ONLY THE ROWS THAT MOVED LIQUIDITY. The event's first two words are
/// `liqBefore` and `liqAfter`, read by the locker from `getPositionLiquidity`
/// either side of the mint - a MEASURED delta rather than the splitter's own
/// `PrincipalDelivered` self-report, which is why this reads the locker's event.
/// A row where the two are equal added nothing however it accounted for itself,
/// and counting its quote and token words would report money as added to a
/// position that did not grow.
export function sumPrincipal(logs: readonly LogRow[]): PayoutSums {
  let quote6 = 0n;
  let token18 = 0n;
  let mints = 0;
  for (const l of logs) {
    const d = l.data;
    if (!d || d.length < 2 + 4 * 64) continue;
    const w = (i: number) => BigInt("0x" + d.slice(2 + i * 64, 2 + (i + 1) * 64));
    if (w(1) <= w(0)) continue;
    quote6 += w(2);
    token18 += w(3);
    mints++;
  }
  return {quote6, token18, payments: mints};
}

/* --------------------------------- transport ------------------------------ */

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(rpcUrl(), {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
    cache: "no-store",
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok || text.trimStart().startsWith("<")) throw new Error(`${method}: HTTP ${res.status}`);
  const j = JSON.parse(text) as {result?: T; error?: {message?: string}};
  if (j.error) throw new Error(j.error.message ?? "rpc error");
  if (j.result === undefined) throw new Error("no result");
  return j.result;
}

const hex = (n: bigint) => "0x" + n.toString(16);
const topicFor = (a: string) => "0x" + a.slice(2).toLowerCase().padStart(64, "0");

/* --------------------------------- the floor ------------------------------ */

/// Deploy block per address, and `null` for "asked, could not establish".
const deployBlocks = new Map<string, bigint | null>();

/**
 * The first block a clone's code existed at.
 *
 * THE FLOOR IS THE WHOLE CORRECTNESS ARGUMENT. Start the walk after the first
 * payout and the total comes back smaller with nothing to show it - so this
 * bisects for the clone's own deployment rather than assuming one, and every
 * failure path either produces a floor that is provably EARLY or produces
 * nothing at all.
 *
 *  - `floor` is the Portal that launched this token, from
 *    {PORTAL_DEPLOY_BLOCKS}. A clone cannot predate the contract that deployed
 *    it, so this is always safe, and it is what the bisection is bounded by.
 *  - If the address ALREADY HAS CODE at `floor`, the floor is wrong and every
 *    answer from here would be a truncation. Report nothing.
 *  - If the endpoint will not serve a historical `eth_getCode` at all - the
 *    keyed upstream need not be archival - fall back to `floor` itself. Too
 *    early only ever costs pages.
 */
async function deployBlockOf(
  address: string,
  floor: bigint,
  head: bigint,
  deadline: number
): Promise<bigint | null> {
  const key = address.toLowerCase();
  const held = deployBlocks.get(key);
  if (held !== undefined) return held;

  let answer: bigint | null;
  try {
    if ((await rpc<string>("eth_getCode", [address, hex(floor)])) !== "0x") {
      // Code at the Portal's own deployment. Either the floor is stale or this
      // is not one of that Portal's clones; both make every later block a guess.
      answer = null;
    } else if ((await rpc<string>("eth_getCode", [address, hex(head)])) === "0x") {
      // No code at all. Nothing was ever deployed here to emit anything.
      answer = null;
    } else {
      let lo = floor;
      let hi = head;
      while (lo < hi) {
        // 🔴 THE BISECTION IS SEQUENTIAL AND SITS ON THE RENDER'S
        // CRITICAL PATH, so it takes the same deadline the paged walk takes.
        // Measured against the keyed endpoint the app actually reads through
        // (Infura, 2026-09-08) it is 19 probes in 796ms, which is fine - but
        // "fine when measured" is not a bound, and this is the one await in
        // this module a caller cannot resume from. Giving up returns the
        // PORTAL's block, which is a true floor rather than a guess: too early
        // only ever costs pages, and the pages are budgeted.
        if (Date.now() > deadline) return floor;
        const mid = (lo + hi) / 2n;
        if ((await rpc<string>("eth_getCode", [address, hex(mid)])) !== "0x") hi = mid;
        else lo = mid + 1n;
      }
      answer = lo;
    }
  } catch {
    // Not archival, or the endpoint blinked. The Portal's block is a true floor
    // either way; the only cost is walking blocks that hold nothing.
    answer = floor;
  }
  // NOT REACHED ON THE TIMEOUT PATH, which returns `floor` directly above
  // rather than falling through - so a slow first request does not freeze the
  // wider floor in for the life of the process. The next call bisects again.
  deployBlocks.set(key, answer);
  return answer;
}

/* ---------------------------------- scans --------------------------------- */

type Scan = {
  /// The floor this walk started from. A cached scan whose floor no longer
  /// matches the caller's is discarded rather than extended.
  from: bigint;
  /// Covered contiguously through here, inclusive. Only ever advanced over a
  /// batch of pages that ALL answered.
  coveredTo: bigint;
  quote6: bigint;
  token18: bigint;
  payments: number;
  /// Whether the span [from, coveredTo] has ever been walked with no gap. Until
  /// this is true the sums are a floor on the truth, not the truth, and callers
  /// are given null.
  complete: boolean;
};

const scans = new Map<string, Scan>();
const inflight = new Map<string, Promise<Scan | null>>();

type Walk = {
  /// Cache key. Must name every input the sums depend on.
  key: string;
  address: string;
  floor: bigint;
  topics: (string | string[] | null)[];
  fold: (logs: LogRow[]) => PayoutSums;
};

async function walk(w: Walk): Promise<PayoutSums | null> {
  const running = inflight.get(w.key);
  if (running) {
    const done = await running;
    return done && done.complete
      ? {quote6: done.quote6, token18: done.token18, payments: done.payments}
      : null;
  }

  const task = (async (): Promise<Scan | null> => {
    const deadline = Date.now() + BUDGET_MS;

    let head: bigint;
    try {
      head = BigInt(await rpc<string>("eth_blockNumber", []));
    } catch {
      return scans.get(w.key) ?? null;
    }

    const start = await deployBlockOf(w.address, w.floor, head, deadline);
    if (start === null) return null;

    let scan = scans.get(w.key);
    // A different floor is a different sum. Never extend one walk with another's
    // watermark: the result would be a total over a span nobody chose.
    if (!scan || scan.from !== start) {
      scan = {
        from: start,
        coveredTo: start - 1n,
        quote6: 0n,
        token18: 0n,
        payments: 0,
        complete: false,
      };
      scans.set(w.key, scan);
    }

    const pages = planPages(scan.coveredTo + 1n, head);
    if (pages.length > MAX_PAGES) return scan.complete ? scan : null;

    for (let i = 0; i < pages.length; i += BATCH) {
      if (Date.now() > deadline) break;
      const batch = pages.slice(i, i + BATCH);
      let sums: PayoutSums[];
      try {
        sums = await Promise.all(
          batch.map(([lo, hi]) =>
            rpc<LogRow[]>("eth_getLogs", [
              {fromBlock: hex(lo), toBlock: hex(hi), address: w.address, topics: w.topics},
            ]).then(w.fold)
          )
        );
      } catch {
        // A failed page is a HOLE, and a hole is why this stops instead of
        // skipping. Whatever is already summed stays, the watermark does not
        // move past the gap, and the next call resumes at the same block.
        break;
      }
      for (const s of sums) {
        scan.quote6 += s.quote6;
        scan.token18 += s.token18;
        scan.payments += s.payments;
      }
      scan.coveredTo = batch[batch.length - 1][1];
    }

    // Complete the moment the walk has no gap behind it. It STAYS complete
    // afterwards: a later incremental page that fails leaves the figure a few
    // blocks stale, which is what every other number on this page already is,
    // rather than making a lifetime total that was true stop being reportable.
    if (scan.coveredTo >= head) scan.complete = true;
    return scan;
  })();

  inflight.set(w.key, task);
  try {
    const done = await task;
    return done && done.complete
      ? {quote6: done.quote6, token18: done.token18, payments: done.payments}
      : null;
  } catch {
    return null;
  } finally {
    inflight.delete(w.key);
  }
}

/// The Portal's own deployment, which is the earliest block any of its clones
/// can have existed at. Unknown Portal, no floor, no walk - reporting nothing is
/// the only honest answer available without one.
export function portalFloor(portal: string): bigint | null {
  return PORTAL_DEPLOY_BLOCKS[portal.toLowerCase()] ?? null;
}

/**
 * Everything one address has actually been PAID by a splitter, for its whole
 * life, in both currencies.
 *
 * `Paid` plus `Claimed`, because a payout that failed and was later withdrawn is
 * money that arrived - see the note at the top of this file.
 *
 * Null means the walk has not covered the launch's whole history yet, or could
 * not. It never means zero: a launch that has paid nothing returns
 * `{quote6: 0n, token18: 0n}`, and the difference is the difference between "you
 * have earned nothing" and "we do not know", which is the distinction this whole
 * card is built around.
 */
export async function readPaidTo(input: {
  splitter: string;
  who: string;
  portal: string;
}): Promise<PayoutSums | null> {
  const floor = portalFloor(input.portal);
  if (floor === null) return null;
  const address = input.splitter.toLowerCase();
  const who = input.who.toLowerCase();
  return walk({
    key: `paid:${address}:${who}`,
    address,
    floor,
    topics: [[PAID_TOPIC, CLAIMED_TOPIC], topicFor(who)],
    fold: (logs) => sumByCurrency(logs, ARC.USDC),
  });
}

/**
 * How much of the tax has been put back into the locked position, from the
 * LOCKER's own `PrincipalAdded`.
 *
 * 🔴 UNEXERCISED ON EVERY LIVE LAUNCH. As of 2026-09-08 all eighteen
 * launches on the two hooked Portals read `liquidityBps() == 0`, so no
 * `PrincipalAdded` has ever been emitted on Arc and this returns
 * `{quote6: 0n, token18: 0n}` for all of them. That is exactly why the caller
 * gates it on `liquidityBps > 0` and renders nothing rather than "$0.00": a zero
 * here today is a launch with no liquidity share, not a liquidity share that has
 * delivered nothing.
 */
export async function readPrincipalAdded(input: {
  locker: string;
  portal: string;
}): Promise<PayoutSums | null> {
  const floor = portalFloor(input.portal);
  if (floor === null) return null;
  const address = input.locker.toLowerCase();
  return walk({
    key: `principal:${address}`,
    address,
    floor,
    topics: [PRINCIPAL_ADDED_TOPIC],
    fold: sumPrincipal,
  });
}
