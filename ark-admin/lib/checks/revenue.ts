import {formatUnits, parseAbi, parseAbiItem} from "viem";

import {USDC_ERC20} from "../config";
import {read} from "../rpc";
import type {Check} from "../types";

/// What Argus has actually earned.
///
/// 🔴 MEASURED, NOT MODELLED, AND THE DIFFERENCE IS LARGE. The obvious way to
/// answer "how much have we made" is volume times the fee rate times the
/// treasury share. That is a floor and it knows it: the 1% pool fee is always
/// on, but the creator's buy and sell tax is 0-10% each way, set per token, and
/// most of the revenue on a taxed launch comes from the tax rather than the pool
/// fee. A model built on the pool fee alone understates a taxed token by up to
/// an order of magnitude, and there is no blended rate to plug in because every
/// launch chose its own.
///
/// The chain does not need to be modelled. The splitter emits
/// `Paid(to, currency, amount)` on every payout, so summing the ones addressed
/// to the treasury is the real number, with the tax and the pool fee already in
/// it and nothing assumed about either.
///
/// TWO FIGURES, BECAUSE THEY ANSWER DIFFERENT QUESTIONS. The balance is what is
/// sitting there now and is exact but says nothing about rate. The windowed
/// inflow is the rate and is exact for its window. Neither is "all time": that
/// would be a 2,000 page log walk against a node that rate limits, and this
/// panel refreshes every few minutes.

const TREASURY = "0x934DEA9Ab179De155db10519aA89a8C418C50705" as const;

/// `Paid(to, currency, amount)` on the splitter, as a typed event rather than a
/// raw topic. Both addresses are indexed, so viem filters server side on the
/// treasury AND decodes `amount` for us. Hand-slicing topics out of a raw log
/// was the first draft and it is how an off-by-one in a word offset turns into
/// a revenue figure nobody can check.
const PAID = parseAbiItem(
  "event Paid(address indexed to, address indexed currency, uint256 amount)"
);

const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);

export async function argusRevenue(atMs: number): Promise<Check> {
  const got = await read(async (c) => {
    const head = await c.getBlockNumber();

    /// 🔴 PAGED, BECAUSE ONE PAGE IS NOT A WINDOW. Arc caps `eth_getLogs` at
    /// 10,000 blocks, which at ~0.5s a block is about 1.3 hours. The first
    /// version asked for exactly that and reported "$0.00 across 0 payouts"
    /// while the treasury was in fact taking 98 payouts and $199.58 over the
    /// same afternoon: a quiet 80 minutes is common, and a rate computed from
    /// one of them is noise presented as a daily figure. Six pages is about 8
    /// hours, which is long enough that a real lull reads as a lull.
    const PAGES = 6n;
    const span = 9_500n;
    const windowFrom = head - PAGES * span;
    const [held, a, b] = await Promise.all([
      c.readContract({address: USDC_ERC20, abi: erc20, functionName: "balanceOf", args: [TREASURY]}),
      c.getBlock({blockNumber: head}),
      c.getBlock({blockNumber: head - 5_000n}),
    ]);

    /// 🔴 COUNTED, BECAUSE A SKIPPED PAGE IS THE DIFFERENCE BETWEEN A RATE AND A
    /// FLOOR. Pages already failed silently here by design, which is right - one
    /// bad page should not void the figure - but the result was then printed as
    /// "about $X/day at that rate", a sentence that claims a measurement. A
    /// total missing an unknown number of payouts understates, and how badly is
    /// unknowable, so the wording below has to say which pages are missing.
    let skipped = 0;
    const logs: {args: {currency?: string; amount?: bigint}}[] = [];
    for (let hi = head; hi > windowFrom; hi -= span) {
      /// A page that fails is SKIPPED, not fatal, and the count below is
      /// therefore a floor. Silently treating a failed page as an empty one is
      /// how a revenue figure ends up short and confident.
      const page = await c
        .getLogs({event: PAID, args: {to: TREASURY}, fromBlock: hi - (span - 1n), toBlock: hi})
        .catch(() => {
          skipped += 1;
          return [];
        });
      logs.push(...(page as typeof logs));
      /// 🔴 PACED ON PURPOSE. When the primary endpoint is unwell every read on
      /// this panel lands on rpc.arc-scan.org, which returns 35 of 48 requests
      /// bad under parallel fan-out and starts answering "an internal error was
      /// received" when leaned on. Six back-to-back log queries is exactly that
      /// lean, and the panel was knocking over the only endpoint it had left -
      /// turning a degraded chain into an unreadable one by its own doing. A
      /// monitor must cost less than the thing it monitors.
      await new Promise((r) => setTimeout(r, 120));
    }

    /// Only the USDC leg is counted as revenue. A `Paid` in the launch's own
    /// token is real value but it is not dollars, and adding the two would
    /// invent a total in neither unit. Payouts in kind show up in the count.
    let usdc6 = 0n;
    let inKind = 0;
    for (const l of logs) {
      if ((l.args.currency ?? "").toLowerCase() === USDC_ERC20.toLowerCase()) {
        usdc6 += l.args.amount ?? 0n;
      } else {
        inKind += 1;
      }
    }

    const secPerBlock = Number(a.timestamp - b.timestamp) / 5_000;
    const hours = (Number(head - windowFrom) * secPerBlock) / 3600;
    return {
      heldUsdc: Number(formatUnits(held as bigint, 6)),
      windowUsdc: Number(formatUnits(usdc6, 6)),
      hours,
      payouts: logs.length,
      inKind,
      skipped,
      pages: Number(PAGES),
    };
  });

  if (!got.ok) {
    return {
      id: "revenue",
      label: "Argus revenue",
      group: "quotes",
      level: "unread",
      value: null,
      detail: `Could not read the treasury or its payout events. ${got.failures
        .map((f) => `${f.label}: ${f.why}`)
        .join("  |  ")}`,
      atMs,
    };
  }

  const {heldUsdc, windowUsdc, hours, payouts, inKind, skipped, pages} = got.value;
  const perDay = hours > 0 ? (windowUsdc / hours) * 24 : 0;
  /// A floor, always, and said as one. Every payout in a skipped page is missing
  /// from the numerator while the full window stays in the denominator.
  const atLeast = skipped > 0 ? "at least " : "";

  return {
    id: "revenue",
    label: "Argus revenue",
    group: "quotes",
    /// Never an alarm. Revenue is information, and a monitor that turns a slow
    /// trading day red trains the operator to ignore red.
    level: "ok",
    value: `$${heldUsdc.toFixed(2)} held`,
    detail:
      `Treasury ${TREASURY.slice(0, 10)}... holds $${heldUsdc.toFixed(2)} USDC now. ` +
      `It received ${atLeast}$${windowUsdc.toFixed(2)} across ${payouts} payout(s) in the last ${hours.toFixed(1)}h, ` +
      `${atLeast}about $${perDay.toFixed(2)}/day at that rate. ` +
      (skipped > 0
        ? `🔴 INCOMPLETE: ${skipped} of ${pages} log pages could not be read, so payouts in those hours are missing from the total and both figures are FLOORS rather than measurements. `
        : "") +
      (inKind > 0 ? `${inKind} payout(s) in the window were in a launch's own token rather than USDC and are not counted. ` : "") +
      `This is measured from Paid events, so the creator tax is already in it. The 10% treasury share is set on chain (treasuryBps 1000).`,
    atMs,
  };
}
