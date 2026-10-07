/**
 * Audit C-4 (step 3b): multi-lane P9 dispatch. One plan's actions go to every idle lane in one pass, at
 * most ONE action per lane (a lane is serial: it holds one unresolved nonce), instead of `break` after the
 * first send (soak M2: one send per pass, lane 3 sent 0, lat150-n50 never drained).
 *
 * DUPLICATE SAFETY (A-2 / H1 guarantees kept):
 *  - every target of an action is CLAIMED in a pass-local set synchronously, before the first await, so two
 *    lanes never take the same target in one pass (a plan dedupes by first target; claims cover all);
 *  - a target in flight in the journal (`isPending`: pending, or included but not yet settled, A-1) is
 *    skipped, and `skip` (the crank's "included after the plan block" check) drops work already done;
 *  - an action a lane refused BEFORE signing (busy, halted, underfunded, a preflight that no longer proves
 *    the work, quarantined, RPC down) left nothing on chain, so its claim is released for this pass's other
 *    lanes only when the refusal was the LANE's (busy, halted, lease, underfunded, send-off); a refusal of the
 *    ACTION itself is final for this pass and reported as unsent;
 *  - `dropped` (never reached a node, nonce free) is the same as an action refusal: unsent, not retried here.
 *
 * The caller acknowledges the launch's dirty mark only when `unsent` is empty (and the plan refused nothing).
 */
import type { Action, SubmitResult } from "../../core/sender/index.ts";

export interface DispatchLane {
  wallet: string;
  submit(a: Action): Promise<SubmitResult | { status: string; reason?: string }>;
}

export interface DispatchResult {
  submitted: { wallet: string; target: string }[];
  /** First target of every planned action not sent this pass and not already in flight. */
  unsent: string[];
  /** Wallets that refused for lack of funds (the caller defers them). */
  underfunded: string[];
  /** Per-action refusals, for the log. */
  refused: { target: string; reason: string }[];
}

/** Refusals that say nothing about the action: another lane may take it in the same pass. */
const LANE_REFUSALS = new Set(["busy", "halted", "lease-lost", "send-off", "underfunded"]);

export async function dispatchP9Plan(input: {
  actions: readonly Action[];
  lanes: readonly DispatchLane[];
  isPending(target: string): boolean;
  skip?(a: Action): boolean;
}): Promise<DispatchResult> {
  const claimed = new Set<string>();
  const done = new Set<number>();
  const out: DispatchResult = { submitted: [], unsent: [], underfunded: [], refused: [] };
  const actions = input.actions;
  const free = (i: number) => !done.has(i) && actions[i]!.targets.every((t) => !claimed.has(t));
  // Drop duplicates, in-flight targets and already-done work up front (synchronously, before any lane awaits).
  for (let i = 0; i < actions.length; i++) {
    const a = actions[i]!;
    if (actions.findIndex((b) => b.targets[0] === a.targets[0]) !== i || a.targets.some((t) => input.isPending(t)) || input.skip?.(a) === true) done.add(i);
  }
  const unsent = new Set<number>();
  // A lane that finds nothing free waits while other lanes' claims are unresolved: a lane-level refusal releases its
  // action, and an idle lane must still be there to take it in this pass.
  let inFlight = 0;
  let wake: (() => void)[] = [];
  const settle = () => { const w = wake; wake = []; for (const f of w) f(); };
  const worker = async (lane: DispatchLane) => {
    for (;;) {
      const i = actions.findIndex((_, k) => free(k));
      if (i < 0) {
        if (inFlight === 0) return;
        await new Promise<void>((r) => wake.push(r));
        continue;
      }
      const a = actions[i]!;
      // Claim synchronously: no other worker can pick these targets once this line has run.
      for (const t of a.targets) claimed.add(t);
      done.add(i);
      let r: { status: string; reason?: string };
      inFlight++;
      try {
        r = await lane.submit(a);
      } catch (e) {
        // A thrown submit may have signed and journaled (the journal is the truth): never hand it to another lane.
        unsent.add(i);
        out.refused.push({ target: a.targets[0]!, reason: `submit threw: ${String(e).slice(0, 160)}` });
        inFlight--;
        settle();
        return;
      }
      inFlight--;
      settle();
      if (r.status === "submitted" || r.status === "journaled-unsent") {
        out.submitted.push({ wallet: lane.wallet, target: a.targets[0]! });
        return; // one action per lane per pass
      }
      if (r.status === "refused" && LANE_REFUSALS.has(r.reason ?? "")) {
        // Nothing was signed and the action is not at fault: release it for another lane, and this lane stops.
        for (const t of a.targets) claimed.delete(t);
        done.delete(i);
        if (r.reason === "underfunded") out.underfunded.push(lane.wallet);
        return;
      }
      // The action itself was refused (or dropped before reaching a node): unsent this pass; the lane is still idle.
      unsent.add(i);
      out.refused.push({ target: a.targets[0]!, reason: r.reason ?? r.status });
    }
  };
  await Promise.all(input.lanes.map(worker));
  for (let i = 0; i < actions.length; i++) if (unsent.has(i) || !done.has(i)) out.unsent.push(actions[i]!.targets[0]!);
  return out;
}
