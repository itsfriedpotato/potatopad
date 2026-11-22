/**
 * The page's one tick, moved here from views/Holder.tsx as it was (R9-18): one tick every TICK_MS; after an HTTP 429 the next one waits
 * twice as long, up to MAX_TICK_MS; and the check that Multicall3 has code before anything is read through it. One ticker is shared by
 * every migration on a page, so several migrations still mean one clock, one 429 counter and one Multicall3 check.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { PublicClient } from "viem";
import { multicallProblem, takeRateLimited } from "../lib/arc";
import { TICK_MS, nextTickMs } from "../lib/poll";

export interface Ticker {
  tick: number;
  /** Ask for a read now (after a send, or when a countdown reaches zero). */
  refresh: () => void;
  /** undefined: not known yet (retried each tick). null: Multicall3 has code. A string: why the page can't read this chain. */
  mcProblem: string | null | undefined;
  /** A read failed on a 429: back the next tick off too, as a 429 the transport saw does. */
  noteRateLimited: () => void;
}

export function useTicker(read: PublicClient): Ticker {
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  // R9-18: a read that failed on a 429 backs the next tick off too, as a 429 the transport saw does.
  const rateLimitedRead = useRef(false);
  const noteRateLimited = useCallback(() => {
    rateLimitedRead.current = true;
  }, []);
  // R9-18: Multicall3 must have code before the page reads through it. undefined: not known yet (retried each tick).
  const [mcProblem, setMcProblem] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (mcProblem !== undefined) return;
    let live = true;
    multicallProblem(read).then((problem) => live && setMcProblem(problem), () => undefined);
    return () => {
      live = false;
    };
  }, [read, mcProblem, tick]);

  // R9-18: one tick every TICK_MS; after an HTTP 429 the next one waits twice as long, up to MAX_TICK_MS.
  useEffect(() => {
    let delay = TICK_MS;
    let id: ReturnType<typeof setTimeout>;
    const schedule = () => {
      id = setTimeout(() => {
        const limited = takeRateLimited() || rateLimitedRead.current;
        rateLimitedRead.current = false;
        delay = nextTickMs(delay, limited);
        refresh();
        schedule();
      }, delay);
    };
    schedule();
    return () => clearTimeout(id);
  }, [refresh]);

  return { tick, refresh, mcProblem, noteRateLimited };
}
