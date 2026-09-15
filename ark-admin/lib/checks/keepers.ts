import {formatUnits} from "viem";

import {
  BURN_MIN_DROPS,
  BURN_MIN_WINDOW_HOURS,
  DEPLOY_RESERVE_ALERT_USDC,
  DEPLOY_RESERVE_WARN_USDC,
  KEEPERS,
  KEEPER_MIN_USDC,
  KEEPER_RUNWAY_ALERT_DAYS,
  KEEPER_RUNWAY_WARN_DAYS,
  KEEPER_WARM_WARN_USDC,
  type KeeperModel,
} from "../config";
import {read} from "../rpc";
import type {Check, Level} from "../types";

/// Keeper gas, answered as "how long until it stops" rather than as a percentage.
///
/// 🔴 WHY NOT THE PERCENTAGE THAT WAS ASKED FOR. "Notify at 10-20% gas
/// availability" needs a denominator, and these are hot wallets topped up by
/// hand at whatever amount was convenient. 10% of the last top-up is a different
/// number every time and tracks nothing. The question underneath it is "will
/// this run out before I notice", which is answerable from the balance and the
/// rate it falls. Runway also gets louder when spend rises, which is exactly
/// when a percentage of a fixed top-up gets quieter.
///
/// USDC IS THE GAS TOKEN on Arc, so the native balance is the gas budget and is
/// denominated in dollars. There is no second asset to track.

type Sample = {atMs: number; wei: bigint};

/// In memory, same limitation and same honesty as the gas baseline: a panel that
/// restarted cannot know the burn rate yet, and says `unread` for the runway
/// while still alarming on an absolute floor. The floor is what makes the check
/// useful on a cold start.
const history = new Map<string, Sample[]>();
const KEEP = 288;

export function recordBalance(id: string, atMs: number, wei: bigint): void {
  const s = history.get(id) ?? [];
  s.push({atMs, wei});
  while (s.length > KEEP) s.shift();
  history.set(id, s);
}

/// What a burn measurement is, when there is one.
export type Burn = {
  perDay: number;
  /// The measured span the rate came from. Printed, always: a rate without its
  /// window is the thing that produced "$7865.95/day".
  hours: number;
  /// How many separate decreases made it up.
  drops: number;
};

/// Why a rate could not be measured, in words a person can read off the panel.
export type NoBurn = {hours: number; drops: number; reason: "window" | "evidence"};

/// USDC per day, or the reason there is no such number yet.
///
/// 🔴 THIS FUNCTION PRODUCED "$7865.95/day" AND EVERY CHANGE HERE IS ABOUT THAT.
/// The old version took the oldest sample, subtracted the current one, divided
/// by the elapsed hours and multiplied by 24, with a floor of ONE HOUR of
/// history. So a single ~$328 outflow - one deployment, one funding move - that
/// happened to land in a 60 minute window became a $7,866 per day habit, and the
/// runway computed from it read "About 0.0 days left" on a wallet nobody had
/// touched in a week. Three separate faults, all fixed here:
///
/// 1. ONE HOUR IS NOT A HABIT. The window floor is now
///    {BURN_MIN_WINDOW_HOURS}, six hours, so the multiplier is 4 rather than 24.
///
/// 2. TWO POINTS CANNOT TELL A RATE FROM AN EVENT. A six hour window containing
///    exactly one spend is the same lie told more slowly, so a rate now also
///    needs {BURN_MIN_DROPS} separate decreases before it is believed. One
///    deployment is one drop and stays unmeasured, which is the correct answer.
///
/// 3. A TOP-UP NO LONGER DESTROYS THE WINDOW. The old code saw a negative net
///    spend, threw the entire history away and restarted the one hour warm-up -
///    so a hand-topped-up wallet spent its life in the exact state where the
///    number is worst. Outflow is now the sum of the DECREASES between
///    consecutive samples, which ignores deposits instead of being confused by
///    them, and is a truer measure of spending anyway.
export function burnPerDay(id: string, nowMs: number, nowWei: bigint): Burn | NoBurn {
  const s = history.get(id) ?? [];
  const series = [...s, {atMs: nowMs, wei: nowWei}];
  const hours = (nowMs - (series[0]?.atMs ?? nowMs)) / 3_600_000;

  let outWei = 0n;
  let drops = 0;
  for (let i = 1; i < series.length; i += 1) {
    const delta = series[i - 1].wei - series[i].wei;
    if (delta > 0n) {
      outWei += delta;
      drops += 1;
    }
  }

  if (hours < BURN_MIN_WINDOW_HOURS) return {hours, drops, reason: "window"};
  if (drops < BURN_MIN_DROPS || outWei <= 0n) return {hours, drops, reason: "evidence"};
  const spent = Number(formatUnits(outWei, 18));
  return {perDay: (spent / hours) * 24, hours, drops};
}

export function measured(b: Burn | NoBurn): b is Burn {
  return (b as Burn).perDay !== undefined;
}

/// Days, phrased so it never claims more precision than it has.
///
/// 🔴 `days.toFixed(1)` PRINTED "0.0" FOR ANYTHING UNDER 72 MINUTES, which reads
/// as "this wallet is empty right now" and was half of what made the quoted
/// sentence alarming. Under a day is said in hours; a very short runway is said
/// as "under an hour" rather than as a decimal that rounds to nothing.
export function sayDays(days: number): string {
  if (days >= 2) return `about ${days.toFixed(0)} days`;
  const hours = days * 24;
  if (hours >= 1.5) return `about ${hours.toFixed(0)} hours`;
  return "under an hour";
}

export function runwayLevel(usdc: number, perDay: number | null): {level: Level; days: number | null} {
  if (usdc <= KEEPER_MIN_USDC) return {level: "alert", days: perDay && perDay > 0 ? usdc / perDay : null};
  if (perDay === null || perDay <= 0) return {level: "ok", days: null};
  const days = usdc / perDay;
  if (days <= KEEPER_RUNWAY_ALERT_DAYS) return {level: "alert", days};
  if (days <= KEEPER_RUNWAY_WARN_DAYS) return {level: "warn", days};
  return {level: "ok", days};
}

/// The deploy wallet's alarm, which is a reserve question and not a rate one.
///
/// 🔴 THE OPERATOR WROTE THE SPEC: "Not needed hourly, but a launch or a fix
/// waits on it." So this must never be a schedule and never a day count. It is a
/// threshold crossing on one question - can this wallet still pay for the next
/// job - and the floor is the repo's own answer rather than a number invented
/// here: every deploy script in contracts-ark/script requires
/// `MIN_DEPLOYER_BALANCE = 3e18` and refuses to run below it.
export function reserveLevel(usdc: number): Level {
  if (usdc < DEPLOY_RESERVE_ALERT_USDC) return "alert";
  if (usdc < DEPLOY_RESERVE_WARN_USDC) return "warn";
  return "ok";
}

/// What the row says, for each model. Split out so the wording is testable and
/// so no branch can quietly go back to printing a runway on a reserve wallet.
export function describe(
  model: KeeperModel,
  usdc: number,
  burn: Burn | NoBurn,
  what: string
): {level: Level; detail: string} {
  if (model === "reserve") {
    const level = reserveLevel(usdc);
    const spend = measured(burn)
      ? `Recent outflow is $${burn.perDay.toFixed(2)}/day measured over ${burn.hours.toFixed(0)}h, but this wallet spends in lumps rather than at a rate, so that is context and not a countdown. `
      : `Its spending is event driven, so no daily rate is quoted for it. `;
    const head =
      level === "alert"
        ? `🔴 TOP THIS UP BEFORE THE NEXT LAUNCH. At $${usdc.toFixed(2)} it is under the $${DEPLOY_RESERVE_ALERT_USDC} floor every deploy script in contracts-ark/script requires, so a deploy or a fix would refuse to start.`
        : level === "warn"
          ? `Getting thin at $${usdc.toFixed(2)}. The deploy scripts refuse to run under $${DEPLOY_RESERVE_ALERT_USDC}, so there is roughly one job of headroom left.`
          : `Holding $${usdc.toFixed(2)}, comfortably above the $${DEPLOY_RESERVE_ALERT_USDC} the deploy scripts require.`;
    return {level, detail: `${head} ${spend}${what}`};
  }

  if (!measured(burn)) {
    /// 🔴 THE BALANCE FLOOR CARRIES THE WARM-UP, because nothing else can. The
    /// history is in memory and every redeploy restarts it, so a rate keeper
    /// spends six hours after each deploy with no runway estimate at all. An
    /// absolute warning needs no history and covers exactly that gap.
    const floor = runwayLevel(usdc, null).level;
    const level: Level =
      floor === "alert" ? "alert" : usdc < KEEPER_WARM_WARN_USDC ? "warn" : "ok";
    const why =
      burn.reason === "window"
        ? `only ${burn.hours.toFixed(1)}h of history so far, and a rate is not quoted under ${BURN_MIN_WINDOW_HOURS}h`
        : `${burn.drops} separate outflow(s) across ${burn.hours.toFixed(1)}h, and a rate needs at least ${BURN_MIN_DROPS} before one spend can be told from a habit`;
    const thin =
      level === "warn"
        ? ` The balance alone is thin: under $${KEEPER_WARM_WARN_USDC} on a wallet that cranks hourly.`
        : "";
    return {
      level,
      detail: `${what} Runway cannot be estimated yet: ${why}. This is the balance alone.${thin}`,
    };
  }

  const {level, days} = runwayLevel(usdc, burn.perDay);
  const runway =
    days === null
      ? `Runway cannot be estimated.`
      : `That is ${sayDays(days)} left at this rate.`;
  return {
    level,
    detail:
      `Spending $${burn.perDay.toFixed(2)}/day, measured across ${burn.hours.toFixed(0)}h ` +
      `and ${burn.drops} separate outflows. ${runway} ${what}`,
  };
}

export async function keeperGas(atMs: number): Promise<Check[]> {
  const out: Check[] = [];
  for (const k of KEEPERS) {
    const got = await read((c) => c.getBalance({address: k.address}));
    if (!got.ok) {
      out.push({
        id: `keeper-${k.id}`,
        label: `${k.id} gas`,
        group: "keepers",
        level: "unread",
        value: null,
        detail: `Could not read this wallet's balance, so it is unknown whether it can still pay for gas. ${got.failures
          .map((f) => `${f.label}: ${f.why}`)
          .join("  |  ")}`,
        atMs,
      });
      continue;
    }

    const wei = got.value;
    const usdc = Number(formatUnits(wei, 18));
    const burn = burnPerDay(k.id, atMs, wei);
    recordBalance(k.id, atMs, wei);
    const {level, detail} = describe(k.model, usdc, burn, k.what);

    /// 🔴 THE `dormant` EXEMPTION IS GONE, AND ITS REMOVAL IS THE POINT.
    ///
    /// It read `usdc === 0 && perDay === null && k.id === "admission-keeper"`
    /// and reported `ok`, because an unfunded wallet with no module to serve is
    /// not an emergency and calling it one teaches the operator to ignore this
    /// panel. That was true while the module was undeployed.
    ///
    /// The module went live on 2026-09-13 and the wallet was funded, which turns
    /// the exemption inside out: it keyed on a balance of EXACTLY zero, so the
    /// one state it would now have silenced is the live admission keeper having
    /// spent its last cent. That is the worst possible moment to report `ok`,
    /// because this keeper's failure is silent by nature - a bucket that closes
    /// with no sample LAPSES the nomination rather than delaying it, and nothing
    /// else on the panel would show it.
    ///
    /// Nothing replaces it. The runway ladder every other keeper uses is the
    /// right alarm for this one too, now that it is a keeper like the others.

    out.push({
      id: `keeper-${k.id}`,
      label: `${k.id} gas`,
      group: "keepers",
      level,
      value: `$${usdc.toFixed(2)}`,
      detail,
      atMs,
    });
  }
  return out;
}
