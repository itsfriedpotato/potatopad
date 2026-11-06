import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Store, StoreError, MIGRATIONS_DIR, readMigrations } from "../src/core/store/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "gk-store-"));

const PRD_TABLES = ["launches", "cursors", "holders", "dirty", "targets", "tx_journal", "prices", "heartbeats", "alerts", "p8_launches", "p8_cursors", "p8_values", "ledger_heads", "ledger_logs", "ledger_bindings", "ledger_candidates", "lane_resume_requests"];

describe("store: migrations", () => {
  test("001–017 create every GK-PRD §8 table, STRICT, in WAL mode", () => {
    const d = tmp();
    const s = Store.open(join(d, "k.sqlite"));
    const tables = s.db.all<{ name: string; strict: number }>("SELECT name, strict FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite_%'");
    for (const t of PRD_TABLES) assert.ok(tables.some((x) => x.name === t && x.strict === 1), `${t} STRICT`);
    assert.equal(s.db.get<{ journal_mode: string }>("PRAGMA journal_mode")!.journal_mode, "wal");
    assert.equal(s.db.get<{ synchronous: number }>("PRAGMA synchronous")!.synchronous, 2, "FULL");
    assert.equal(s.applied.length, 20);
    s.close();
    rmSync(d, { recursive: true });
  });

  test("STRICT and CHECK constraints refuse bad rows", () => {
    const s = Store.open(":memory:");
    assert.throws(() => s.db.run("INSERT INTO cursors VALUES ('m', 'topic', 'x', 'not a number', 0)"));
    assert.throws(() => s.db.run("INSERT INTO cursors VALUES ('m', 'bogus', 'x', 1, 0)"));
    assert.throws(() => s.db.run("INSERT INTO tx_journal (chain_id, wallet, nonce, hash, raw, state, created_at, updated_at, module, kind, action_id, to_addr, calldata, gas, gas_price, out, send_status) VALUES (1, 'w', 1, 'h', 'r', 'lost', 0, 0, 'm', 'k', 'a', 't', '0x', 1, '1', 1, 'unknown')"));
    s.close();
  });

  test("re-open is idempotent and keeps data", () => {
    const d = tmp();
    const f = join(d, "k.sqlite");
    let s = Store.open(f);
    s.setCursor("p6p7", "topic", "0xabc", 100);
    s.close();
    s = Store.open(f);
    assert.equal(s.getCursor("p6p7", "topic", "0xabc"), 100);
    assert.equal(s.db.all("SELECT * FROM schema_migrations").length, 20);
    s.close();
    rmSync(d, { recursive: true });
  });

  test("an applied migration that was edited is refused", () => {
    const d = tmp();
    const mig = join(d, "migrations");
    mkdirSync(mig);
    copyFileSync(join(MIGRATIONS_DIR, "001.sql"), join(mig, "001.sql"));
    Store.open(join(d, "k.sqlite"), { migrationsDir: mig }).close();
    writeFileSync(join(mig, "001.sql"), readFileSync(join(mig, "001.sql"), "utf8") + "\n-- edited\n");
    assert.throws(() => Store.open(join(d, "k.sqlite"), { migrationsDir: mig }), (e: unknown) => e instanceof StoreError && /changed after it was applied/.test(e.message));
    rmSync(d, { recursive: true });
  });

  test("a database newer than the code is refused", () => {
    const d = tmp();
    const mig = join(d, "migrations");
    mkdirSync(mig);
    copyFileSync(join(MIGRATIONS_DIR, "001.sql"), join(mig, "001.sql"));
    writeFileSync(join(mig, "002.sql"), "CREATE TABLE extra (x INTEGER) STRICT;");
    Store.open(join(d, "k.sqlite"), { migrationsDir: mig }).close();
    rmSync(join(mig, "002.sql"));
    assert.throws(() => Store.open(join(d, "k.sqlite"), { migrationsDir: mig }), /no such file exists/);
    rmSync(d, { recursive: true });
  });

  test("a failing migration rolls back and leaves no partial schema", () => {
    const d = tmp();
    const mig = join(d, "migrations");
    mkdirSync(mig);
    copyFileSync(join(MIGRATIONS_DIR, "001.sql"), join(mig, "001.sql"));
    writeFileSync(join(mig, "002.sql"), "CREATE TABLE half (x INTEGER) STRICT; CREATE TABLE launches (y INTEGER);");
    assert.throws(() => Store.open(join(d, "k.sqlite"), { migrationsDir: mig }), /002.sql failed/);
    rmSync(join(mig, "002.sql"));
    const s = Store.open(join(d, "k.sqlite"), { migrationsDir: mig });
    assert.equal(s.db.get("SELECT name FROM sqlite_master WHERE name = 'half'"), undefined);
    s.close();
    rmSync(d, { recursive: true });
  });

  test("migration numbering must be contiguous", () => {
    const d = tmp();
    writeFileSync(join(d, "001.sql"), "SELECT 1;");
    writeFileSync(join(d, "003.sql"), "SELECT 1;");
    assert.throws(() => readMigrations(d), /without gaps/);
    rmSync(d, { recursive: true });
  });
});

describe("store: transactions and cursors", () => {
  test("tx rolls back on throw", () => {
    const s = Store.open(":memory:");
    assert.throws(() =>
      s.tx(() => {
        s.setCursor("m", "topic", "t", 5);
        throw new Error("boom");
      }),
    );
    assert.equal(s.getCursor("m", "topic", "t"), undefined);
    s.close();
  });

  test("a cursor never moves backwards", () => {
    const s = Store.open(":memory:");
    s.setCursor("m", "portal", "0xp", 10);
    s.setCursor("m", "portal", "0xp", 10);
    assert.throws(() => s.setCursor("m", "portal", "0xp", 9), /backwards/);
    s.close();
  });

  test("heartbeat upserts", () => {
    const s = Store.open(":memory:");
    s.heartbeat("keeper-crank", 1, 1000);
    s.heartbeat("keeper-crank", 2, 2000, { lag: 3 });
    assert.deepEqual(s.db.all("SELECT process, pid, at, info FROM heartbeats").map((r) => ({ ...r })), [{ process: "keeper-crank", pid: 2, at: 2000, info: '{"lag":3}' }]);
    s.close();
  });
});

describe("store: crash and reopen", () => {
  const KILLS = Number(process.env["GK_CRASH_KILLS"] ?? 25);
  test(`SIGKILL mid-write ${KILLS}×: reopens clean, no partial transaction, no lost commit`, { timeout: 120_000 }, async () => {
    const d = tmp();
    const f = join(d, "k.sqlite");
    Store.open(f).close();
    let maxSeen = 0;
    let killedMidRun = 0;
    for (let k = 0; k < KILLS; k++) {
      const child = spawn(process.execPath, ["--no-warnings", join(here, "fakes/store-writer.ts"), f], { stdio: ["ignore", "pipe", "inherit"] });
      const exited = new Promise<number | null>((r) => child.on("exit", (code) => r(code)));
      let lastAck = 0;
      let firstAck: () => void;
      const acked = new Promise<void>((r) => (firstAck = r));
      child.stdout.on("data", (b: Buffer) => {
        const v = Number(String(b).trim().split("\n").pop());
        if (v > lastAck) lastAck = v;
        firstAck();
      });
      await acked;
      await new Promise((r) => setTimeout(r, 5 + Math.random() * 40));
      child.kill("SIGKILL");
      const code = await exited;
      if (code === null) killedMidRun++;
      const s = Store.open(f);
      const ic = s.db.get<{ integrity_check: string }>("PRAGMA integrity_check")!.integrity_check;
      const partial = s.db.get<{ n: number }>("SELECT count(*) AS n FROM (SELECT nonce FROM tx_journal GROUP BY nonce HAVING count(*) <> 10)")!.n;
      const cursor = s.getCursor("test", "topic", "crash") ?? 0;
      const maxNonce = s.db.get<{ m: number }>("SELECT coalesce(max(nonce), 0) AS m FROM tx_journal")!.m;
      s.close();
      assert.equal(ic, "ok", `integrity after kill ${k}`);
      assert.equal(partial, 0, `no partial transaction after kill ${k}`);
      assert.equal(cursor, maxNonce, "cursor and journal committed together");
      assert.ok(cursor >= lastAck, `every acknowledged commit survived (cursor ${cursor} < ack ${lastAck})`);
      assert.ok(cursor >= maxSeen, "nothing went backwards");
      maxSeen = cursor;
    }
    assert.equal(killedMidRun, KILLS, "every child died by signal, not by exiting");
    assert.ok(maxSeen > KILLS, `made progress: ${maxSeen} commits`);
    rmSync(d, { recursive: true });
  });
});
