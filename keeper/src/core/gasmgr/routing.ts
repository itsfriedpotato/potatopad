import type { Action, SubmitResult } from "../sender/index.ts";
export interface RoutedLane {
    wallet: string;
    halted: string | undefined;
    hasPending(): boolean;
    submit(action: Action): Promise<SubmitResult>;
}
/** A locally eligible lane may fail the fresh gas-cost check; try the next lane. */
export async function routeAction(lanes: readonly RoutedLane[], action: Action, eligible: (wallet: string) => boolean, defer: (wallet: string) => void): Promise<SubmitResult> {
    for (const lane of lanes) {
        if (lane.halted || lane.hasPending() || !eligible(lane.wallet))
            continue;
        const result = await lane.submit(action);
        if (result.status !== "refused" || !["underfunded", "busy", "halted"].includes(result.reason))
            return result;
        if (result.reason === "underfunded")
            defer(lane.wallet);
    }
    return { status: "refused", reason: "busy", detail: "no funded idle lane" };
}
