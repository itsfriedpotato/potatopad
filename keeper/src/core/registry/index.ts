import type { Address, Hex } from "viem";
import type { Store } from "../store/index.ts";
import { isQuarantined, notQuarantined, quarantinePosition } from "./quarantine.ts";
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
    /** Registered launches, excluding quarantined ones (H22a): they are not canonical members. */
    list(portal?: Address): Launch[] {
        return this.store.db.all<{
            extra: string;
        }>(`SELECT extra FROM launches WHERE module = ?${portal ? " AND portal = ?" : ""} AND ${notQuarantined("launches.module", "launches.token")} ORDER BY created_at, token`, this.module, ...(portal ? [portal.toLowerCase()] : [])).map(r => JSON.parse(r.extra) as Launch);
    }
    isQuarantined(token: Address | string): boolean { return isQuarantined(this.store.db, this.module, token); }
    get(token: Address): Launch | undefined {
        const r = this.store.db.get<{
            extra: string;
        }>("SELECT extra FROM launches WHERE module=? AND token=?", this.module, token.toLowerCase());
        return r ? JSON.parse(r.extra) as Launch : undefined;
    }
    /** Atomic page + cursor. Discovery never advances past an unreadable page. H22a: a position the
     * canonical page disagrees with quarantines the launch recorded there (and a launch the page
     * shows at a new index), in this same transaction; the rest of the page still commits. */
    savePage(rows: Launch[], portal: Address, count: number, block: number, now = Date.now(), positions: { index: number; token: Address }[] = []): void {
        this.store.tx(db => {
            // Only a read at or above every recorded read's block may contradict the record (H22a).
            // An older one (the slow daily pass, a lagging endpoint) that disagrees fails this page.
            // Equal is allowed: every page of one pass reads at the same block.
            const authoritative = block >= this.highWater(portal);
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
                // An older read cannot bring back a launch that a newer read quarantined. One that only
                // agrees with the recorded position (a 'moved' launch still live) is fine.
                if (!authoritative && isQuarantined(db, this.module, token) &&
                    !db.get("SELECT 1 FROM registry_positions WHERE module=? AND portal=? AND idx=? AND token=?", this.module, portal.toLowerCase(), position.index, token))
                    throw new Error(`registry token ${token} is quarantined and block ${block} is older than block ${this.highWater(portal)}: stale read`);
                const existing = db.get<{ token: string }>(
                    "SELECT token FROM registry_positions WHERE module=? AND portal=? AND idx=?",
                    this.module, portal.toLowerCase(), position.index);
                if (existing && existing.token !== token && !authoritative)
                    throw new Error(`registry index ${position.index} disagrees at block ${block}, older than block ${this.highWater(portal)}: stale read`);
                if (existing && existing.token !== token)
                    quarantinePosition(db, this.store, { module: this.module, portal, idx: position.index, token: existing.token, cause: "replaced", replacedBy: token, block }, now);
                const elsewhere = db.get<{ portal: string; idx: number }>(
                    "SELECT portal, idx FROM registry_positions WHERE module=? AND token=? AND NOT (portal=? AND idx=?)",
                    this.module, token, portal.toLowerCase(), position.index);
                if (elsewhere && !authoritative)
                    throw new Error(`registry token ${token} moved at block ${block}, older than block ${this.highWater(portal)}: stale read`);
                if (elsewhere)
                    quarantinePosition(db, this.store, { module: this.module, portal: elsewhere.portal, idx: elsewhere.idx, token, cause: "moved", replacedBy: null, block, extra: { nowAt: { portal: portal.toLowerCase(), index: position.index } } }, now);
                db.run("INSERT INTO registry_positions(module,portal,idx,token) VALUES(?,?,?,?) ON CONFLICT(module,portal,idx) DO NOTHING",
                    this.module, portal.toLowerCase(), position.index, token);
            }
            this.store.setCursor(this.module, "portal", portal.toLowerCase(), count, now);
            if (authoritative)
                this.store.setCursor(this.module, "portal", `hw:${portal.toLowerCase()}`, block, now);
        });
    }
    /** The newest block at which this portal's enumeration was recorded (H22a high-water). */
    highWater(portal: Address | string): number { return this.store.getCursor(this.module, "portal", `hw:${portal.toLowerCase()}`) ?? -1; }
    /** H22a: tokenCount is `count` at `block`. Every recorded position at or beyond it was removed
     * by the canonical chain: quarantine those launches and pull the contiguous cursor back to it. */
    quarantineBeyond(portal: Address, count: number, block: number, now = Date.now()): number {
        const p = portal.toLowerCase();
        // A count read at a block older than a recorded read is not evidence of removal.
        if (block < this.highWater(p))
            return 0;
        const stale = this.store.db.all<{ idx: number; token: string }>("SELECT idx, token FROM registry_positions WHERE module=? AND portal=? AND idx>=? ORDER BY idx", this.module, p, count);
        const cursor = this.cursor(portal);
        if (!stale.length && cursor <= count)
            return 0;
        this.store.tx(db => {
            for (const row of stale)
                quarantinePosition(db, this.store, { module: this.module, portal: p, idx: row.idx, token: row.token, cause: "removed", replacedBy: null, block, extra: { tokenCount: count } }, now);
            // The only backwards cursor move: the chain itself no longer has that prefix.
            if (cursor > count)
                db.run("UPDATE cursors SET value=?, updated_at=? WHERE module=? AND kind='portal' AND name=?", count, now, this.module, p);
            this.store.setCursor(this.module, "portal", `hw:${p}`, block, now);
        });
        return stale.length;
    }
    cursor(portal: Address): number { return this.store.getCursor(this.module, "portal", portal.toLowerCase()) ?? 0; }
}
