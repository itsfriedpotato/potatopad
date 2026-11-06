import type { LaunchRegistry } from '../../core/registry/index.ts';
import { Planner, PriceGate } from '../../core/planner/index.ts';
import type { PlanningLane, TargetRow } from '../../core/planner/index.ts';
import type { Action, SubmitResult } from '../../core/sender/index.ts';
import { bundle, BUNDLE_CAPS } from './actions.ts';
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
        for (const row of selected) {
            if (result.status === 'submitted' || result.status === 'journaled-unsent')
                deps.planner.markSubmitted(row, now);
            else
                deps.planner.requeue(row.id, now + 1000, result.status === 'refused' ? result.reason : 'dropped');
        }
        return result;
    }
    catch (error) {
        for (const row of selected)
            deps.planner.requeue(row.id, now + 1000, String(error));
        throw error;
    }
}
