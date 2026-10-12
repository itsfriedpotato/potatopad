import type { LaunchRegistry } from '../../core/registry/index.ts';
import { Planner, PriceGate } from '../../core/planner/index.ts';
import type { PlanningLane, TargetRow } from '../../core/planner/index.ts';
import type { Action, SubmitResult } from '../../core/sender/index.ts';
import { bundle, BUNDLE_CAPS } from './actions.ts';
import { INNER_CALLS_FAILED } from '../../core/gas/index.ts';
export interface DispatchDeps {
    planner: Planner;
    registry: LaunchRegistry;
    submit: (action: Action) => Promise<SubmitResult>;
    priceNow: (row: TargetRow) => Promise<number | undefined>;
}
/** One batch per call; invoke as targets arrive. Sender owns mandatory simulation,
 * explicit gas, journal/nonces and receipt proof. No keys enter this adapter. */
export async function dispatch(deps: DispatchDeps, lane: PlanningLane = 'normal', now = Date.now()): Promise<SubmitResult | undefined> {
    const gate = new PriceGate(deps.planner.store), rows = deps.planner.due(lane, now, 100);
    const selected: TargetRow[] = [];
    for (const row of rows) {
        if (row.module !== 'p6p7')
            continue;
        if (selected.length && row.kind !== selected[0]!.kind)
            continue;
        if (row.kind === 'distribute') {
            let price: number | undefined;
            try {
                price = await deps.priceNow(row);
            }
            catch { /* Only this pool is withheld. */ }
            const decision=gate.check(row, price, now, deps.planner.options.bigUsd);
            if (!decision.allow) {
                if(decision.reason==='price-unavailable')deps.planner.requeue(row.id,now+30_000,decision.reason);
                continue;
            }
            if (selected.length && (row.value_usd > 25 || selected[0]!.value_usd > 25))
                continue;
        }
        const cap = BUNDLE_CAPS[row.kind as keyof typeof BUNDLE_CAPS];
        if (!cap)
            continue;
        if (deps.planner.reserve(row, now))
            selected.push(row);
        if (selected.length >= cap || row.kind === 'distribute' && row.value_usd > 25)
            break;
    }
    if (!selected.length)
        return undefined;
    try {
        const action = bundle(selected.map(row => { const launch = deps.registry.get(row.token as `0x${string}`); if (!launch)
            throw new Error('missing registry target'); return { row, launch }; }));
        const result = await deps.submit(action);
        // KEEP-5: a bundle refused because some inner calls fail at the final gas backs off only those rows (a minute),
        // so one dead row cannot starve its bundle mates; they are re-bundled at the next pass without it.
        const failed = result.status === 'refused' ? innerFailures(result.detail) : undefined;
        selected.forEach((row, i) => {
            if (result.status === 'submitted' || result.status === 'journaled-unsent')
                deps.planner.markSubmitted(row, now);
            else if (failed?.has(i))
                deps.planner.requeue(row.id, now + 60_000, 'inner-call-failed');
            else
                deps.planner.requeue(row.id, now + 1000, result.status === 'refused' ? result.reason : 'dropped');
        });
        return result;
    }
    catch (error) {
        for (const row of selected)
            deps.planner.requeue(row.id, now + 1000, String(error));
        throw error;
    }
}
/** KEEP-5: the bundle indices named by a final-gas refusal (core/gas `INNER_CALLS_FAILED`), or undefined. */
export function innerFailures(detail: string | undefined): Set<number> | undefined {
    if (detail === undefined || !detail.startsWith(INNER_CALLS_FAILED))
        return undefined;
    return new Set(detail.slice(INNER_CALLS_FAILED.length).split(',').map(Number).filter(Number.isInteger));
}
