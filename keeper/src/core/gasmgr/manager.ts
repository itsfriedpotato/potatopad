import { IN_FLIGHT } from "../journal/index.ts";
import type { Store } from "../store/index.ts";
import type { SubmitResult, ActionOutcome } from "../sender/index.ts";
import { getRuntime, setRuntime } from "../api/observations.ts";
import { topups } from "./index.ts";
import type { GasInventory } from "./index.ts";
export interface HubSender {
    submit(to: string, value: bigint, actionId: string): Promise<SubmitResult>;
    outcome(actionId: string): ActionOutcome;
}
/** Re-plan from fresh balances; one stable action id per recipient per hour.
 * The sender's persisted journal blocks uncertain outcomes across a restart.
 * This manager never signs and has no access to key material. */
export class GasManager {
    readonly store: Store;
    readonly sender: HubSender;
    constructor(store: Store, sender: HubSender) { this.store = store; this.sender = sender; }
    async tick(inventory: GasInventory, now = Date.now()): Promise<SubmitResult | undefined> {
        const previous = getRuntime<number>(this.store, "hub-cycle");
        const cycle = previous === undefined || now - previous >= 3600000 ? now : previous;
        if (cycle !== previous)
            setRuntime(this.store, "hub-cycle", cycle, now);
        // A previous-hour pending action must resolve before a new cycle can fund it again.
        if (this.store.db.get(`SELECT id FROM tx_journal j WHERE module='ops' AND kind='native-topup' AND ${IN_FLIGHT("j")} LIMIT 1`))
            return undefined;
        for (const plan of topups(inventory)) {
            const actionId = `hub:${inventory.hub.toLowerCase()}:${cycle}:${plan.to.toLowerCase()}`;
            const outcome = this.sender.outcome(actionId);
            if (outcome.state === "pending" || outcome.state === "included")
                continue;
            // A replaced action may have reached the recipient via an unknown foreign tx.
            // Fresh inventory is authoritative; the journal still handles nonce ownership.
            return this.sender.submit(plan.to, plan.value, actionId);
        }
        return undefined;
    }
}
