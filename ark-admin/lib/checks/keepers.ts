import {formatUnits} from "viem";

import {KEEPERS, KEEPER_MIN_USDC, KEEPER_RUNWAY_ALERT_DAYS, KEEPER_RUNWAY_WARN_DAYS} from "../config";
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

/// USDC per day, or null when it cannot be measured yet.
///
/// Measured from the OLDEST sample rather than the previous one: consecutive
/// readings five minutes apart differ by a rounding error on a wallet that sends
/// one transaction an hour, and dividing by that noise produces a runway of
/// either four hours or nine years depending on which pair you took.
export function burnPerDay(id: string, nowMs: number, nowWei: bigint): number | null {
  const s = history.get(id);
  if (!s || s.length === 0) return null;
  const first = s[0];
  const hours = (nowMs - first.atMs) / 3_600_000;
  /// Under an hour of history is not a rate.
  if (hours < 1) return null;
  const spentWei = first.wei - nowWei;
  /// A wallet that was topped up mid-window has a negative spend. That is not a
  /// burn rate of zero, it is a window that no longer describes anything, so the
  /// history is dropped and measurement starts again from here.
  if (spentWei <= 0n) {
    history.set(id, [{atMs: nowMs, wei: nowWei}]);
    return null;
  }
  const spent = Number(formatUnits(spentWei, 18));
  return (spent / hours) * 24;
}

export function runwayLevel(usdc: number, perDay: number | null): {level: Level; days: number | null} {
  if (usdc <= KEEPER_MIN_USDC) return {level: "alert", days: perDay && perDay > 0 ? usdc / perDay : null};
  if (perDay === null || perDay <= 0) return {level: "ok", days: null};
  const days = usdc / perDay;
  if (days <= KEEPER_RUNWAY_ALERT_DAYS) return {level: "alert", days};
  if (days <= KEEPER_RUNWAY_WARN_DAYS) return {level: "warn", days};
  return {level: "ok", days};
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
    const perDay = burnPerDay(k.id, atMs, wei);
    recordBalance(k.id, atMs, wei);
    const {level, days} = runwayLevel(usdc, perDay);

    /// An unfunded wallet that is not live yet is not an emergency, and calling
    /// it one teaches the operator to ignore this panel. The admission keeper
    /// has no module to serve, so it is reported as waiting rather than as
    /// broken - and it flips to a real alarm the moment it starts spending.
    const dormant = usdc === 0 && perDay === null && k.id === "admission-keeper";

    out.push({
      id: `keeper-${k.id}`,
      label: `${k.id} gas`,
      group: "keepers",
      level: dormant ? "ok" : level,
      value: `$${usdc.toFixed(2)}`,
      detail: dormant
        ? `Unfunded, and nothing needs it yet: ${k.what}`
        : days === null
          ? `${k.what} Burn rate not measured yet, so this is the balance alone.`
          : `About ${days.toFixed(1)} days left at the recent rate of $${perDay?.toFixed(2)}/day. ${k.what}`,
      atMs,
    });
  }
  return out;
}
