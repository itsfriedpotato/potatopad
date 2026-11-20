/**
 * Review 10, R10-09: the one rule for "is the endpoint's head the current block", shared by every tool and the holder page (through
 * late-quote-lib). No imports, so anything can import it without a cycle.
 *
 * The age is the local clock's whole seconds less the head block's timestamp. A head exactly MAX_HEAD_AGE_SECONDS old is current; one
 * second older is stale (`age > MAX`, the comparison every tool already made). A head ahead of the local clock (a negative age) is current.
 */
export const MAX_HEAD_AGE_SECONDS = 60n;

/** The head's age in whole seconds, from the local clock (milliseconds, Date.now() by default). Negative when the head is ahead of it. */
export function headAgeSeconds(headTimestamp: bigint, nowMs: number = Date.now()): bigint {
  return BigInt(Math.floor(nowMs / 1000)) - headTimestamp;
}

/** True when a head this old isn't the current block: more than MAX_HEAD_AGE_SECONDS. Exactly the limit is still current. */
export function isHeadStale(headAge: bigint): boolean {
  return headAge > MAX_HEAD_AGE_SECONDS;
}
