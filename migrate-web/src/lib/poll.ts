/**
 * R9-18: how often the holder view reads the chain. One read per tick (the migration and the wallet, batched through Multicall3), the
 * full migration check every VERIFY_EVERY_TICKS ticks (it also runs before every send), and on an HTTP 429 the tick doubles, up to
 * MAX_TICK_MS, coming back to TICK_MS after a tick without one.
 */
export const TICK_MS = 15_000;
export const MAX_TICK_MS = 120_000;
/** The full verifyMigration re-check, in ticks: once a minute. Every send runs it again first, whatever the tick. */
export const VERIFY_EVERY_TICKS = 4;

export function nextTickMs(currentMs: number, rateLimited: boolean): number {
  return rateLimited ? Math.min(currentMs * 2, MAX_TICK_MS) : TICK_MS;
}

/** The verify round a tick belongs to: the check reruns when this changes. */
export const verifyRound = (tick: number) => Math.floor(tick / VERIFY_EVERY_TICKS);

/** True when `error`, or anything in its cause chain, is an HTTP 429 (viem's HttpRequestError carries `status`). */
export function isRateLimited(error: unknown): boolean {
  for (let e = error as { status?: unknown; cause?: unknown; message?: unknown } | undefined, i = 0; e && i < 10; e = e.cause as typeof e, i++) {
    if (e.status === 429) return true;
    if (typeof e.message === "string" && /\b429\b|too many requests/i.test(e.message)) return true;
  }
  return false;
}
