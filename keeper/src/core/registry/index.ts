import type { Address, Hex } from "viem";
import type { Store } from "../store/index.ts";
export interface Launch {
    token: Address;
    portal: Address;
    creator: Address;
    locker: Address;
    splitter: Address;
    quote: Address;
    tracker: Address;
    poolId: Hex;
    hook: Address;
    payout: Address;
}
export class LaunchRegistry {
    readonly store: Store;
    readonly module: string;
    constructor(store: Store, module = "p6p7") { this.store = store; this.module = module; }
    list(portal?: Address): Launch[] {
        return this.store.db.all<{
            extra: string;
        }>(`SELECT extra FROM launches WHERE module = ?${portal ? " AND portal = ?" : ""} ORDER BY created_at, token`, this.module, ...(portal ? [portal.toLowerCase()] : [])).map(r => JSON.parse(r.extra) as Launch);
    }
    get(token: Address): Launch | undefined {
        const r = this.store.db.get<{
            extra: string;
        }>("SELECT extra FROM launches WHERE module=? AND token=?", this.module, token.toLowerCase());
        return r ? JSON.parse(r.extra) as Launch : undefined;
    }
    /** Atomic page + cursor. Discovery never advances past an unreadable page. */
    savePage(rows: Launch[], portal: Address, count: number, block: number, now = Date.now(), positions: { index: number; token: Address }[] = []): void {
        this.store.tx(db => {
            for (const r of rows) {
                const normalized = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.toLowerCase()])) as unknown as Launch;
                const existing = this.get(normalized.token);
                if (existing && JSON.stringify(existing) !== JSON.stringify(normalized))
                    throw new Error(`immutable launch changed: ${r.token}`);
                db.run(`INSERT INTO launches(module,token,portal,locker,splitter,tracker,quote,creator,pool_id,discovered_block,extra,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(module,token) DO NOTHING`, this.module, normalized.token, normalized.portal, normalized.locker, normalized.splitter, normalized.tracker, normalized.quote, normalized.creator, normalized.poolId, block, JSON.stringify(normalized), now, now);
            }
            for (const position of positions) {
                const token = position.token.toLowerCase();
                const existing = db.get<{ token: string }>(
                    "SELECT token FROM registry_positions WHERE module=? AND portal=? AND idx=?",
                    this.module, portal.toLowerCase(), position.index);
                if (existing && existing.token !== token) throw new Error("registry index changed: reconcile reorg");
                // The unique token constraint rejects a repeated page under new indices.
                db.run("INSERT INTO registry_positions(module,portal,idx,token) VALUES(?,?,?,?) ON CONFLICT(module,portal,idx) DO NOTHING",
                    this.module, portal.toLowerCase(), position.index, token);
            }
            this.store.setCursor(this.module, "portal", portal.toLowerCase(), count, now);
        });
    }
    cursor(portal: Address): number { return this.store.getCursor(this.module, "portal", portal.toLowerCase()) ?? 0; }
}
