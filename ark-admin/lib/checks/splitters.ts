import {formatUnits, parseAbi, toEventSelector, type PublicClient} from "viem";

import {
  CARRY_ALERT_USDC,
  CARRY_WARN_USDC,
  CRANK_SILENCE_ALERT_HOURS,
  CRANK_SILENCE_WARN_HOURS,
  LAUNCH_PORTAL,
} from "../config";
import {read} from "../rpc";
import type {Check, Level} from "../types";

/// Splitter clogging, defined the way the chain defines it.
///
/// 🔴 CARRY, NEVER `balanceOf`. A splitter's USDC balance mixes parked
/// principal, an unswept token leg, and fees that arrived seconds ago, so a
/// balance-watching monitor calls a healthy splitter clogged and a clogged one
/// healthy. The real quantity is in the event: `distribute()` may swap at most
/// 0.5% of pool depth per 8 blocks, takes one slice, and announces the remainder
/// as `carriedQuote6` / `carriedToken18`.
///
/// That distinction is not theoretical. POTATO's burn ran flawlessly every ~1.4
/// hours while its carry climbed to $614 and 5% of supply sat unburned, because
/// one crank per keeper pass could never drain a cap that refills faster than it
/// was being spent. Every surface that looked at balances said it was fine.
///
/// A CLOG IS A CARRY THAT DOES NOT FALL. A large carry right after a crank is
/// normal on a busy token; the same carry three cranks later is the fault.

const DISTRIBUTED = toEventSelector(
  "Distributed(uint256,uint256,uint256,uint256)"
);

/// 🔴 THIS TOPIC IS NOT UNIQUE TO ARGUS. 571 unrelated contracts on Arc emit the
/// same signature, so a chain-wide scan by topic returns mostly other people's
/// protocols and ranks them by a number that means something else entirely.
/// Every query here is therefore ADDRESS-FILTERED to splitters read from the
/// Portal. Learned the hard way while diagnosing POTATO.
const portalAbi = parseAbi([
  "function tokenCount() view returns (uint256)",
  "function getTokens(uint256 offset, uint256 limit) view returns (address[])",
]);

/// The three shapes `launches(address)` has taken across Portal versions. They
/// differ only by trailing fields, and the splitter is word 5 in all of them, so
/// the first that decodes is good enough for this purpose.
const launchAbis = [
  parseAbi([
    "function launches(address) view returns (address creator, int24 tickStart, bool tokenIsToken0, address locker, address hook, address splitter, uint16 buyTaxBps, uint16 sellTaxBps, uint256 positionId, int24 tickBond, address quoteAsset)",
  ]),
  parseAbi([
    "function launches(address) view returns (address creator, int24 tickStart, bool tokenIsToken0, address locker, address hook, address splitter, uint16 buyTaxBps, uint16 sellTaxBps, uint256 positionId, int24 tickBond)",
  ]),
  parseAbi([
    "function launches(address) view returns (address creator, int24 tickStart, bool tokenIsToken0, address locker, address hook, address splitter, uint16 buyTaxBps, uint16 sellTaxBps, uint256 positionId)",
  ]),
];

export type SplitterRow = {
  token: `0x${string}`;
  splitter: `0x${string}`;
  carryUsdc: number;
  carryTokens: number;
  lastCrankBlock: bigint | null;
  hoursSinceCrank: number | null;
};

export type SplitterScan = {
  pairs: {token: `0x${string}`; splitter: `0x${string}`}[];
  /// How many launches the Portal says exist.
  declared: number;
  /// Launches whose `launches()` read FAILED, as opposed to ones that decoded
  /// and had no splitter.
  ///
  /// 🔴 A PARTIAL SCAN MUST NOT RENDER AS A COMPLETE ONE. The summary used to
  /// say "across 57" and then "across 92" on consecutive runs while the Portal's
  /// tokenCount sat at 93, because a failed read silently dropped a splitter
  /// from the denominator. A carry total computed over an unknown subset is a
  /// smaller number wearing the confidence of a correct one, which is the one
  /// thing this panel refuses everywhere else.
  unread: number;
};

async function splittersOf(c: PublicClient): Promise<SplitterScan> {
  const count = (await c.readContract({
    address: LAUNCH_PORTAL,
    abi: portalAbi,
    functionName: "tokenCount",
  })) as bigint;

  const tokens: `0x${string}`[] = [];
  const PAGE = 200n;
  for (let off = 0n; off < count; off += PAGE) {
    const page = (await c.readContract({
      address: LAUNCH_PORTAL,
      abi: portalAbi,
      functionName: "getTokens",
      args: [off, PAGE],
    })) as `0x${string}`[];
    tokens.push(...page);
    if (page.length === 0) break;
  }

  /// 🔴 BOUNDED CONCURRENCY, NOT A LOOP AND NOT Promise.all. One `launches()`
  /// read per token, done strictly in sequence, measured at 79 SECONDS for the
  /// whole snapshot on the first live run - a monitor nobody will wait for. The
  /// opposite extreme is worse: a hundred simultaneous reads is exactly the
  /// parallel fan-out that makes rpc.arc-scan.org return 35 of 48 requests bad,
  /// and this panel falls back to that node whenever the primary is unwell,
  /// which is precisely when it is being read.
  const out: {token: `0x${string}`; splitter: `0x${string}`}[] = [];
  let unread = 0;
  const LIMIT = 6;
  for (let i = 0; i < tokens.length; i += LIMIT) {
    const batch = await Promise.all(
      tokens.slice(i, i + LIMIT).map(async (token) => {
        /// Distinguish "no shape decoded" from "the read failed". The first is a
        /// launch with no splitter to watch; the second is a hole in the scan.
        let transportFailed = false;
        for (const abi of launchAbis) {
          try {
            const r = (await c.readContract({
              address: LAUNCH_PORTAL,
              abi,
              functionName: "launches",
              args: [token],
            })) as readonly unknown[];
            const splitter = r[5] as `0x${string}`;
            if (splitter && !/^0x0{40}$/i.test(splitter)) return {token, splitter};
            return null;
          } catch (e) {
            /// Wrong shape for this Portal version, OR the node could not serve
            /// the read. Only the second is a hole in the scan, and a revert is
            /// how a wrong shape presents.
            const m = String((e as Error)?.message ?? "").toLowerCase();
            if (!m.includes("revert")) transportFailed = true;
          }
        }
        return transportFailed ? "unread" : null;
      })
    );
    for (const b of batch) {
      if (b === "unread") unread += 1;
      else if (b) out.push(b);
    }
  }
  return {pairs: out, declared: tokens.length, unread};
}

export function carryLevel(usdc: number, hoursSilent: number | null): Level {
  if (usdc >= CARRY_ALERT_USDC) return "alert";
  if (hoursSilent !== null && hoursSilent >= CRANK_SILENCE_ALERT_HOURS && usdc > 0) return "alert";
  if (usdc >= CARRY_WARN_USDC) return "warn";
  if (hoursSilent !== null && hoursSilent >= CRANK_SILENCE_WARN_HOURS && usdc > 0) return "warn";
  return "ok";
}

export async function splitterHealth(atMs: number): Promise<Check[]> {
  const got = await read(async (c) => {
    const {pairs, declared, unread} = await splittersOf(c);
    if (pairs.length === 0) return {rows: [] as SplitterRow[], scanned: 0, declared, unread};

    const head = await c.getBlockNumber();
    /// ~10,000 blocks is the getLogs cap on Arc and about 85 minutes, which is
    /// longer than the keeper's pass. A splitter with no Distributed in it has
    /// missed at least one crank.
    const from = head - 9_499n;
    const addresses = pairs.map((p) => p.splitter);

    /// ONE address-filtered query for every splitter at once. Per-splitter
    /// scans would be a hundred round trips against a node that already rate
    /// limits parallel fan-out.
    const logs = await c.getLogs({address: addresses, fromBlock: from, toBlock: head});

    const newest = new Map<string, {block: bigint; carryQ: bigint; carryT: bigint}>();
    for (const l of logs) {
      if ((l.topics?.[0] ?? "").toLowerCase() !== DISTRIBUTED.toLowerCase()) continue;
      const d = l.data ?? "0x";
      if (d.length < 2 + 64 * 4) continue;
      const w = (i: number) => BigInt("0x" + d.slice(2 + i * 64, 66 + i * 64));
      const key = (l.address as string).toLowerCase();
      const prev = newest.get(key);
      if (!prev || l.blockNumber! > prev.block) {
        newest.set(key, {block: l.blockNumber!, carryQ: w(2), carryT: w(3)});
      }
    }

    /// Block time, measured rather than assumed, so "hours since" is real.
    const [a, b] = await Promise.all([
      c.getBlock({blockNumber: head}),
      c.getBlock({blockNumber: head - 5_000n}),
    ]);
    const secPerBlock = Number(a.timestamp - b.timestamp) / 5_000;

    const rows: SplitterRow[] = pairs.map((p) => {
      const hit = newest.get(p.splitter.toLowerCase());
      return {
        token: p.token,
        splitter: p.splitter,
        carryUsdc: hit ? Number(formatUnits(hit.carryQ, 6)) : 0,
        carryTokens: hit ? Number(formatUnits(hit.carryT, 18)) : 0,
        lastCrankBlock: hit?.block ?? null,
        hoursSinceCrank: hit ? (Number(head - hit.block) * secPerBlock) / 3600 : null,
      };
    });
    return {rows, scanned: pairs.length, declared, unread};
  });

  if (!got.ok) {
    return [
      {
        id: "splitter-carry",
        label: "Splitter carry",
        group: "splitters",
        level: "unread",
        value: null,
        detail: `Could not read the Portal or its splitters, so a clogged splitter would not be seen. ${got.failures
          .map((f) => `${f.label}: ${f.why}`)
          .join("  |  ")}`,
        atMs,
      },
    ];
  }

  const {rows, scanned, declared, unread} = got.value;
  const flagged = rows
    .filter((r) => carryLevel(r.carryUsdc, r.hoursSinceCrank) !== "ok")
    .sort((x, y) => y.carryUsdc - x.carryUsdc);

  const total = rows.reduce((s, r) => s + r.carryUsdc, 0);

  /// 🔴 THE SAME DEFECT THE RUNWAY HAD: AN UNKNOWN PRINTED AS A CONFIDENT ZERO.
  /// Carry is only readable from a `Distributed` event, so a splitter that has
  /// not cranked inside the ~85 minute window has an UNKNOWN carry. It was being
  /// given `carryUsdc: 0`, which then summed into the total and counted toward
  /// the "across N" denominator as though it had been measured. So "$12.00
  /// across 120" claimed 120 readings when perhaps eight existed, and the other
  /// 112 were silence rendered as health.
  ///
  /// The LEVEL is deliberately left alone: most silent splitters belong to
  /// tokens with no trading, where nothing to distribute is the correct and
  /// quiet state, and alarming on those would be exactly the cry-wolf this pass
  /// is removing. Only the arithmetic and the wording change, so the figure
  /// stops overstating what it covers.
  const observed = rows.filter((r) => r.lastCrankBlock !== null).length;
  const silent = rows.length - observed;

  const summary: Check = {
    id: "splitter-carry",
    label: "Splitter carry",
    group: "splitters",
    /// An incomplete scan is not a clean bill of health. It reports `unread`,
    /// which is this panel's word for "I could not find out", rather than a
    /// green light over a partial denominator.
    level:
      unread > 0
        ? "unread"
        : flagged.length === 0
          ? "ok"
          : carryLevel(flagged[0].carryUsdc, flagged[0].hoursSinceCrank),
    value:
      unread > 0
        ? `$${total.toFixed(2)} across ${observed} of ${declared}`
        : `$${total.toFixed(2)} across ${observed}`,
    detail:
      (unread > 0
        ? `🔴 INCOMPLETE: ${unread} of ${declared} launches could not be read, so this total is a FLOOR and a clogged splitter could be hiding in the gap. `
        : "") +
      `This total is the carry of the ${observed} splitter(s) that actually cranked in the last ~85 minutes. ` +
      (silent > 0
        ? `${silent} more of the ${scanned} read did not emit a Distributed in the window, so their carry is UNKNOWN rather than zero and is not in the total. For a token with no trading that is the normal, quiet state. ` +
          `A carry cannot be read without a crank, so silence here is a gap in the measurement and not evidence of health. `
        : "") +
      (flagged.length === 0
        ? `Nothing measured is outside the normal range. Carry comes from the Distributed event, not from balances.`
        : `${flagged.length} splitter(s) holding an unusual carry or missing cranks. Highest is $${flagged[0].carryUsdc.toFixed(2)}.`),
    atMs,
  };

  /// One row per flagged splitter, each with the command that clears it. The
  /// panel never sends this: `distribute()` is permissionless so the operator
  /// can run it from anywhere, and a panel that could crank would need a hot key
  /// for a job the keeper already does.
  const details: Check[] = flagged.slice(0, 12).map((r) => ({
    id: `splitter-${r.splitter.toLowerCase()}`,
    label: `carry ${r.splitter.slice(0, 10)}...`,
    group: "splitters" as const,
    level: carryLevel(r.carryUsdc, r.hoursSinceCrank),
    value: `$${r.carryUsdc.toFixed(2)}`,
    detail:
      `Token ${r.token}. ` +
      (r.hoursSinceCrank === null
        ? `No Distributed event in the last ~85 minutes, so it has missed at least one keeper pass.`
        : `Last crank ${r.hoursSinceCrank.toFixed(1)}h ago, leaving ${r.carryTokens.toLocaleString("en-US", {
            maximumFractionDigits: 0,
          })} tokens carried.`) +
      ` A carry that does not fall across successive cranks is the clog; a large one straight after a crank is normal.`,
    action: {
      why: "Drain this splitter's carry. Permissionless, so any funded wallet can send it.",
      to: r.splitter,
      value: "0",
      /// `distribute()`
      data: "0xe4fc6b6d",
      cli: `cast send ${r.splitter} "distribute()" --rpc-url https://rpc.arc-scan.org`,
    },
    atMs,
  }));

  return [summary, ...details];
}
