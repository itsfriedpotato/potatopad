/**
 * R-SND-1: one key, one process. The wallet lease, in one process and across two.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Store } from "../src/core/store/index.ts";
import { WalletLease, LeaseHeld, LeaseLost } from "../src/core/sender/lease.ts";
import { tmpDir } from "./fakes/rig.ts";
import { FakeClock } from "./fakes/arc.ts";

const here = dirname(fileURLToPath(import.meta.url));
const W = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";

describe("lease: one process per key", () => {
  test("a live owner keeps it; a second owner is refused until the heartbeat is older than the TTL", () => {
    const s = Store.open(":memory:");
    const clock = new FakeClock();
    const a = new WalletLease(s, 31337, W, { ttlMs: 60_000, now: clock.now, owner: "A" });
    const b = new WalletLease(s, 31337, W, { ttlMs: 60_000, now: clock.now, owner: "B" });
    a.acquire();
    assert.equal(a.held(), true);
    assert.throws(() => b.acquire(), (e: unknown) => e instanceof LeaseHeld && /leased by another process/.test(e.message));
    clock.advance(59_000);
    a.heartbeat();
    clock.advance(59_000);
    assert.throws(() => b.acquire(), LeaseHeld, "heartbeats keep it");
    clock.advance(1_001); // 60,001 ms since the last heartbeat
    assert.equal(a.held(), false, "lapsed");
    b.acquire();
    assert.equal(b.held(), true);
    assert.throws(() => a.heartbeat(), LeaseLost, "the old owner finds out at its next heartbeat");
    assert.throws(() => a.assertHeld(), LeaseLost);
    b.release();
    a.acquire();
    assert.equal(a.held(), true);
    s.close();
  });

  test("the lease is per (chain, wallet): another wallet or another chain is independent", () => {
    const s = Store.open(":memory:");
    new WalletLease(s, 31337, W, { ttlMs: 60_000, owner: "A" }).acquire();
    new WalletLease(s, 31337, "0x70997970c51812dc3a010c7d01b50e0d17dc79c8", { ttlMs: 60_000, owner: "B" }).acquire();
    new WalletLease(s, 5042, W, { ttlMs: 60_000, owner: "B" }).acquire();
    s.close();
  });

  test("a second PROCESS on the same key and the same store is refused; after release it can take it", () => {
    const d = tmpDir("gk2-lease-");
    const db = join(d, "keeper.sqlite");
    const s = Store.open(db);
    const mine = new WalletLease(s, 31337, W, { ttlMs: 60_000 });
    mine.acquire();
    const run = () => spawnSync(process.execPath, ["--no-warnings", join(here, "fakes/lease-child.ts"), db, W], { encoding: "utf8" });
    const refused = run();
    assert.equal(refused.status, 3, refused.stdout + refused.stderr);
    assert.match(refused.stdout, new RegExp(`LeaseHeld: wallet ${W} is leased by another process \\(pid ${process.pid}`));
    mine.release();
    const ok = run();
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.throws(() => mine.acquire(), LeaseHeld, "and now this process is the second one");
    s.close();
  });
});
