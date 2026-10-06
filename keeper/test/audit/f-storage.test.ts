/**
 * Keeper audit step 2, surface (f): storage. Failing repros for every High and Medium finding in
 * round1/f-storage.md. Each test asserts the DESIRED behaviour and fails on the current code when
 * run with AUDIT_RUN=1; by default every test is skipped.
 *
 * On-disk databases go under $AUDIT_TMP (else the OS temp dir) and are removed.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, type Db } from "../../src/core/store/index.ts";
import { Planner } from "../../src/core/planner/index.ts";
import { heartbeat } from "../../src/core/supervisor/index.ts";

const RUN = process.env.AUDIT_RUN === '1';
const tmp = () => mkdtempSync(join(process.env.AUDIT_TMP ?? tmpdir(), "audit-f-"));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Settled (included) p6p7 journal rows, one action each. */
function settledActions(store: Store, n: number, module = "p6p7"): void {
  store.tx((db) => {
    for (let i = 0; i < n; i++)
      db.run(
        `INSERT INTO tx_journal (chain_id, wallet, nonce, hash, raw, targets, state, block, created_at, updated_at, module, kind, action_id,
           to_addr, calldata, gas, gas_price, proof, out, send_status, broadcasts, receipt_status, verdict, verify)
         VALUES (5042, '0xw', ?, ?, '0x', '[]', 'included', 1, 0, 0, ?, 'collect', ?, '0xt', '0x', 1, '1', '[]', 1, 'accepted', 1, 1, 'proved',
           '{"proved":[],"unproved":[]}')`,
        i, "0x" + i.toString(16).padStart(64, "0"), module, `audit-${module}-${i}`,
      );
  });
}

/** Counts every statement issued through the store's Db for the duration of fn. */
function countStatements(db: Db, fn: () => void): number {
  let n = 0;
  const target = db as unknown as Record<string, (...a: unknown[]) => unknown>;
  const saved: Record<string, (...a: unknown[]) => unknown> = {};
  for (const m of ["exec", "run", "get", "all"]) {
    const orig = target[m]!.bind(db);
    saved[m] = orig;
    target[m] = (...a: unknown[]) => { n++; return orig(...a); };
  }
  try { fn(); } finally { for (const m of Object.keys(saved)) delete target[m]; }
  return n;
}

describe("audit f: storage", () => {
  test("F-1: a steady dispatch tick does not revisit every settled p6p7 action (Planner.reconcileJournal is O(new rows), not O(history))",
    { skip: RUN ? false : 'AUDIT F-1: repro, un-skip in step 3' }, () => {
      const store = Store.open(":memory:");
      const planner = new Planner(store);
      settledActions(store, 2_000);
      planner.reconcileJournal(1); // first pass: every action is new and is reconciled once
      const statements = countStatements(store.db, () => planner.reconcileJournal(2));
      // Measured on current code: 4,001 statements for 2,000 settled actions (1 DISTINCT + byAction + getCursor per action),
      // i.e. ~26 µs per historical action on EVERY 1 s dispatch tick (1.3 s/tick at 50,000 actions).
      assert.ok(statements <= 10, `steady-state reconcileJournal issued ${statements} statements for 2,000 already-settled actions`);
      store.close();
    });

  test("F-2: with a long settled history, each per-pass journal/runtime query costs O(recent work), not O(history)",
    { skip: RUN ? false : 'AUDIT F-2: repro, un-skip in step 3', timeout: 120_000 }, () => {
      const store = Store.open(":memory:");
      const now = 1_759_700_000_000, N = 100_000, mods = ["p9", "p9", "p9", "p6p7", "holders"], kinds = ["claimDividendsFor", "crankBuy", "crankLiquidity", "collect", "syncDeposit"];
      // Realistic payload sizes (a legacy-signed P9 call: ~180-byte raw, 68-byte calldata, one proof requirement).
      const RAW = "0x" + "ab".repeat(180), DATA = "0x" + "cd".repeat(68), TO = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
      const PROOF = JSON.stringify([{ address: TO, topic0: "0x" + "ee".repeat(32), semantic: "claim" }]);
      // N settled rows, all older than a day, every one already fully post-processed (gas cost, P9 receipt, holder receipt):
      // the steady state of a keeper that has run for a while. Nothing is left for any query below to return.
      for (let b = 0; b < N; b += 10_000)
        store.tx((db) => {
          for (let i = b; i < Math.min(N, b + 10_000); i++) {
            const m = i % 5, at = now - 2 * 86_400_000 - (N - i) * 3_600, hash = "0x" + i.toString(16).padStart(64, "0");
            db.run(`INSERT INTO tx_journal (chain_id, wallet, nonce, hash, raw, targets, state, block, created_at, updated_at, module, kind, action_id,
                to_addr, calldata, gas, gas_price, proof, out, send_status, broadcasts, receipt_status, verdict, verify)
              VALUES (5042, ?, ?, ?, ?, ?, 'included', ?, ?, ?, ?, ?, ?, ?, ?, 3000000, '1000000000', ?, 1, 'accepted', 1, 1, 'proved', ?)`,
              "0xw" + (i % 3), Math.floor(i / 3), hash, RAW, JSON.stringify([String(i)]), 1_000 + i, at, at, mods[m]!, kinds[m]!, crypto.randomUUID(), TO, DATA, PROOF,
              JSON.stringify({ proved: [String(i)], unproved: [] }));
            db.run("INSERT INTO keeper_runtime(key, value, at) VALUES (?, ?, ?)", "gas-cost:" + hash, JSON.stringify({ wei: "1", at }), at);
            if (m === 1 || m === 2) db.run("INSERT INTO keeper_runtime(key, value, at) VALUES (?, ?, ?)", "p9:receipt:" + (i + 1), "{}", at);
            if (m !== 3) db.run("INSERT INTO holder_receipts VALUES (?, ?)", i + 1, at);
          }
        });
      // Copied verbatim from the cited lines; each runs on a 1–30 s loop in the crank (or the holder process), synchronously.
      // Round 2: RETENTION ALONE CANNOT PASS THIS TEST, by design. The rows are 2.0–6.2 days old, inside any
      // retention window R >= 7 d that F-8 allows, so a prune deletes nothing here. At 100k rows a full scan costs
      // 15–55 ms on this host and an indexed / high-water-mark query costs < 1 ms, so the 5 ms budget separates the
      // two with margin on either side. The fix must make each query O(new work) (F-2 fix (a)); retention is (b).
      const hot: [string, string, (string | number)[]][] = [
        ["src/modules/p9/monitor-runner.ts:64", "SELECT max(updated_at) at FROM tx_journal WHERE module='p9' AND state='included' AND verdict='proved'", []],
        ["src/modules/p9/operations.ts:12", `SELECT j.* FROM tx_journal j
      WHERE j.module='p9' AND j.state='included' AND j.kind IN ('crankBuy','crankLiquidity')
      AND NOT EXISTS(SELECT 1 FROM keeper_runtime r WHERE r.key='p9:receipt:'||j.id)
      ORDER BY j.id LIMIT 100`, []],
        ["src/core/gasmgr/burn.ts:12", `SELECT j.hash,j.updated_at FROM tx_journal j
    LEFT JOIN keeper_runtime r ON r.key='gas-cost:'||j.hash
    WHERE j.state='included' AND j.updated_at>=? AND r.key IS NULL ORDER BY j.id LIMIT 100`, [now - 86400000]],
        ["src/core/gasmgr/burn.ts:32", `SELECT count(*) n FROM tx_journal j LEFT JOIN keeper_runtime r ON r.key='gas-cost:'||j.hash
    WHERE j.state='included' AND j.updated_at>=? AND r.key IS NULL`, [now - 86400000]],
        ["src/core/gasmgr/burn.ts:38", "SELECT value FROM keeper_runtime WHERE key LIKE 'gas-cost:%' AND json_extract(value,'$.at')>=?", [now - 86400000]],
        ["src/modules/holders/store.ts:89", "SELECT id,state,block,targets,verify,verdict FROM tx_journal j WHERE j.module IN ('holders','p9') AND j.state IN ('included','dropped','foreign') AND NOT EXISTS(SELECT 1 FROM holder_receipts h WHERE h.journal_id=j.id) ORDER BY id", []],
        ["src/core/planner/index.ts:113", "SELECT DISTINCT action_id,chain_id FROM tx_journal WHERE module='p6p7' AND state<>'pending'", []],
      ];
      const slow: string[] = [];
      for (const [where, sql, p] of hot) {
        store.db.all(sql, ...p); // warm
        const t = performance.now();
        store.db.all(sql, ...p);
        const ms = performance.now() - t;
        if (ms > 5) slow.push(`${where}: ${ms.toFixed(1)} ms`);
      }
      // Measured on current code at 300,000 rows (file DB, 486 MiB, ~12.7 days at the soak's 982 sends/h), warm cache:
      // monitor-runner 304 ms, planner DISTINCT 319 ms, burn LIKE 96 ms, operations 92 ms, holders 87 ms — per pass,
      // on the crank's event loop, growing linearly forever (no retention exists).
      assert.deepEqual(slow, [], `per-pass queries over ${N} settled rows (budget 5 ms each)`);
      store.close();
    });

  test("F-3: one transient SQLITE_BUSY (a writer holding the lock > busy_timeout once) does not make the heartbeat fatal",
    { skip: RUN ? false : 'AUDIT F-3: repro, un-skip in step 3', timeout: 30_000 }, async () => {
      const d = tmp();
      const f = join(d, "k.sqlite");
      const keeper = Store.open(f), other = Store.open(f);
      let fatal: unknown;
      const stop = heartbeat(keeper, "audit-f3", (e) => { fatal = e; }, 50);
      try {
        // Another process (operator script, ledger re-crawl, a future in-place VACUUM) holds the write lock for ~5.5 s, once.
        other.db.exec("BEGIN IMMEDIATE");
        other.db.run("INSERT INTO keeper_runtime(key, value, at) VALUES ('audit', '1', 0)");
        await sleep(5_600); // the next beat blocks for busy_timeout (5,000 ms), then throws "database is locked"
        other.db.exec("ROLLBACK");
        await sleep(300);
        // Current code: onFailure on the FIRST failed beat → crank/api/holder/ledger process.exit(1) without lane.close()
        // → the next crank waits out the 60 s wallet-lease TTL (soak M1). Soak chaos #10 restarted the api child this way.
        assert.equal(fatal, undefined, `heartbeat was fatal after one transient lock: ${String(fatal)}`);
        const at = keeper.db.get<{ at: number }>("SELECT at FROM heartbeats WHERE process = 'audit-f3'")!.at;
        assert.ok(Date.now() - at < 2_000, "heartbeats resumed after the lock was released");
      } finally {
        stop();
        keeper.close();
        other.close();
        rmSync(d, { recursive: true, force: true });
      }
    });
});
