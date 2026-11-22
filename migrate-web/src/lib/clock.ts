/**
 * The countdown's clock. Its base is the chain's clock: each successful read of the migration gives the block's timestamp, and the page
 * counts seconds forward from there with performance.now(). The device's wall clock (Date.now) is never the base, so a wrong device
 * clock can't move a deadline. The stage itself never flips from this clock: at zero the page asks for a fresh read.
 */
import type { Stage } from "./stage";

export interface ClockAnchor {
  /** The block timestamp of a read. */
  chainNow: bigint;
  /** performance.now() when that read arrived, in milliseconds. */
  at: number;
}

/** The chain time now, by an anchor and a monotonic millisecond clock. */
export function runningNow(anchor: ClockAnchor, nowMs: number): bigint {
  const elapsed = Math.floor((nowMs - anchor.at) / 1000);
  return anchor.chainNow + BigInt(elapsed > 0 ? elapsed : 0);
}

/** A new read may not step the display back by a few seconds: block times trail real time by a little, differently on each read. */
export const MAX_KEPT_STEP_BACK_SECONDS = 3n;

/** The anchor after a new read. A read that would step the running clock back by 3 s or less keeps the running one. */
export function reanchor(prev: ClockAnchor | null, chainNow: bigint, atMs: number): ClockAnchor {
  if (prev) {
    const running = runningNow(prev, atMs);
    if (chainNow < running && running - chainNow <= MAX_KEPT_STEP_BACK_SECONDS) return prev;
  }
  return { chainNow, at: atMs };
}

export interface CountdownParts {
  days: string;
  hours: string;
  minutes: string;
  seconds: string;
  /** The target has been reached: the page asks the chain again rather than deciding anything itself. */
  done: boolean;
  /** Seconds left, never below zero. */
  left: bigint;
}

const two = (n: bigint) => n.toString().padStart(2, "0");

/** "10d 10h 23m 07s" as four zero-padded groups. */
export function countdownParts(target: bigint, now: bigint): CountdownParts {
  const left = target > now ? target - now : 0n;
  return { days: two(left / 86_400n), hours: two((left % 86_400n) / 3_600n), minutes: two((left % 3_600n) / 60n), seconds: two(left % 60n), done: left === 0n, left };
}

export interface CountdownTarget {
  target: bigint;
  label: "until deposits close" | "left to claim";
}

/** depositEnd while deposits are open, burnAt during claims, none otherwise. */
export function countdownTarget(stage: Stage, m: { depositEnd: bigint; burnAt: bigint }): CountdownTarget | null {
  if (stage === "deposits") return { target: m.depositEnd, label: "until deposits close" };
  if (stage === "claims") return { target: m.burnAt, label: "left to claim" };
  return null;
}
