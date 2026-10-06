import type { Store } from "../../core/store/index.ts";
import { LaunchRegistry } from "../../core/registry/index.ts";
import { alertText, raiseAlert } from "../../core/alerts/index.ts";
import { nullLogger } from "../../core/log/index.ts";
import type { MulticallReader } from "../../core/rpc/multicall.ts";
import { Discovery, counts, tokensAt, PORTALS, TAIL_MS, CENSUS_MS } from "./discover.ts";
import { applyClear, clearRequests, refuseClear } from "../../core/registry/quarantine.ts";
import { readStates } from "./read.ts";
import type { RawState } from "./buckets.ts";
export class Census {
    readonly store: Store;
    readonly registry: LaunchRegistry;
    readonly discovery: Discovery;
    readonly reader: MulticallReader;
    readonly onStates: ((states: RawState[], block: number) => void | Promise<void>) | undefined;
    #running = false;
    #fullRunning = false;
    constructor(store: Store, reader: MulticallReader, options: {
        onStates?: (states: RawState[], block: number) => void | Promise<void>;
    } = {}) {
        this.onStates = options.onStates;
        this.store = store;
        this.reader = reader;
        this.registry = new LaunchRegistry(store);
        this.discovery = new Discovery(reader, this.registry);
        store.db.run("INSERT INTO registry_schedule(module) VALUES('p6p7') ON CONFLICT DO NOTHING");
    }
    /** This only reads persisted data: startup never contacts RPC. */
    restored() { return this.registry.list(); }
    markHeadGap() { this.store.db.run("UPDATE registry_schedule SET head_gap=1 WHERE module='p6p7'"); }
    async tick(block: number, now = Date.now()) {
        if (this.#running)
            throw new Error("census already running");
        const s = this.store.db.get<{
            tail_at: number | null;
            full_at: number | null;
            head_gap: number;
        }>("SELECT * FROM registry_schedule WHERE module='p6p7'")!;
        if (s.tail_at !== null && now - s.tail_at < TAIL_MS)
            return null;
        this.#running = true;
        try {
            await this.checkGap(block, now);
            const launches = await this.discovery.run(block, false);
            // A clear that cannot be read stays pending; it never aborts the tail for every launch.
            await this.applyQuarantineClears(block, now).then(
                () => this.store.db.run("UPDATE alerts SET state='resolved' WHERE key='registry-quarantine-clear:p6p7' AND state='firing'"),
                error => raiseAlert(this.store, nullLogger, "registry-quarantine-clear:p6p7", "warn", { error: alertText(error) }, now));
            const states = await readStates(this.reader, launches, block, states => this.onStates?.(states, block));
            // An incomplete read is returned explicitly, but does not postpone a retry for a day.
            if (states.every(r => r.failures.length === 0))
                this.store.db.run("UPDATE registry_schedule SET tail_at=? WHERE module='p6p7'", now);
            await this.checkGap(block, now);
            return { full: false, block, states };
        }
        finally {
            this.#running = false;
        }
    }
    /** GK-5 schedules this separately from tick: a full read can take longer than
     * 90 seconds. Independent locks keep the bounded tail available meanwhile.
     * A head gap during this pass is retained for another full reconciliation. */
    async fullCensus(block: number, now = Date.now()) {
        if (this.#fullRunning)
            return null;
        const schedule = this.store.db.get<{
            full_at: number | null;
            head_gap: number;
        }>("SELECT full_at,head_gap FROM registry_schedule WHERE module='p6p7'")!;
        if (schedule.full_at !== null && schedule.head_gap === 0 && now - schedule.full_at < CENSUS_MS)
            return null;
        this.#fullRunning = true;
        // Invalidate completion before consuming the gap: a crash forces another full pass.
        // A newly detected gap during the read survives completion.
        this.store.db.run("UPDATE registry_schedule SET full_at=NULL,head_gap=0 WHERE module='p6p7'");
        try {
            await this.checkGap(block, now);
            const launches = await this.discovery.run(block, true);
            if (launches.length === 0)
                throw new Error("empty full census: population not verified");
            const states = await readStates(this.reader, launches, block, states => this.onStates?.(states, block));
            if (states.every(row => row.failures.length === 0)) {
                this.store.db.run("UPDATE registry_schedule SET full_at=? WHERE module='p6p7'", now);
            }
            else {
                this.markHeadGap();
            }
            await this.checkGap(block, now);
            return { full: true, block, states };
        }
        catch (error) {
            this.markHeadGap();
            throw error;
        }
        finally {
            this.#fullRunning = false;
        }
    }
    /** H22a: apply each pending operator clear only if the launch is live at its index at `block`
     * (after this pass's discovery has corrected recorded positions); otherwise refuse it with
     * what was observed. A cleared launch rejoins on the next pass. */
    async applyQuarantineClears(block: number, now = Date.now()) {
        const pending = clearRequests(this.store, this.registry.module);
        if (!pending.length)
            return;
        const ns = await counts(this.reader, block);
        for (const req of pending) {
            const i = PORTALS.findIndex(p => p.toLowerCase() === req.portal);
            if (i < 0) {
                refuseClear(this.store, req.id, { why: "portal is not enumerated by this keeper", block }, now);
                continue;
            }
            // A read older than the evidence that quarantined the launch cannot clear it: stay pending.
            if (block < this.registry.highWater(req.portal))
                continue;
            if (req.idx >= ns[i]!) {
                refuseClear(this.store, req.id, { why: "index is beyond the live tokenCount", tokenCount: ns[i], block }, now);
                continue;
            }
            const [live] = await tokensAt(this.reader, PORTALS[i]!, req.idx, 1, block);
            if (live !== req.token)
                refuseClear(this.store, req.id, { why: "launch is still not live at that index", observed: live, block }, now);
            else
                applyClear(this.store, req, block, now);
        }
    }
    async checkGap(block: number, now = Date.now()) {
        const expected = await counts(this.reader, block);
        const seen = PORTALS.map(p => this.registry.list(p).length);
        const gap = expected.some((n, i) => seen[i]! < n);
        const row = this.store.db.get<{
            gap_since: number | null;
        }>("SELECT gap_since FROM registry_schedule WHERE module='p6p7'")!;
        if (!gap) {
            this.store.db.run("UPDATE registry_schedule SET gap_since=NULL WHERE module='p6p7'");
            this.store.db.run("UPDATE alerts SET state='resolved' WHERE key='registry-gap:p6p7'");
            return;
        }
        const since = row.gap_since ?? now;
        this.store.db.run("UPDATE registry_schedule SET gap_since=? WHERE module='p6p7'", since);
        if (now - since > 300000)
            raiseAlert(this.store, nullLogger, "registry-gap:p6p7", "warn", { expected, seen, since }, now);
    }
}
