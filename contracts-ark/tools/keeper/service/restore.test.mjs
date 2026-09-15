import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "./store.mjs";
const db = process.env.FEE_TEST_DATABASE_URL;
test(
  "backup restore preserves unresolved signed bytes, nonce, pause and audit; migration is repeatable",
  { skip: !db, timeout: 60000 },
  async () => {
    const base = new URL(db);
    assert.ok(
      ["localhost", "127.0.0.1", "::1"].includes(base.hostname),
      "restore drill is local only",
    );
    const schema = "restore_" + randomUUID().replaceAll("-", "");
    const root = new Store(db);
    await root.pool.query(`CREATE SCHEMA ${schema}`);
    base.searchParams.set("options", `-c search_path=${schema}`);
    let s = new Store(base.href);
    const dir = await mkdtemp(join(tmpdir(), "fee-restore-"));
    try {
      const previousSchema = await readFile(
        new URL(
          "../../../../docs/fee-processing/fixtures/package1-schema.sql",
          import.meta.url,
        ),
        "utf8",
      );
      await s.pool.query(previousSchema);
      await s.pause("test", false);
      const addr = "0x" + "1".repeat(40),
        hash = "0x" + "2".repeat(64);
      await s.launch({
        id: "fixture",
        chainId: 5042,
        pad: addr,
        token: addr,
        kind: "v3",
        discoveredBlock: 1,
      });
      await s.enqueue({
        launch: "fixture",
        action: "collect",
        plan: { action: "collect", locker: addr },
      });
      const j = await s.lease(randomUUID());
      await s.prepare(j, {
        signer: addr,
        chainId: 5042,
        nonce: 7,
        to: addr,
        calldataHash: hash,
        hash,
        raw: "0x1234",
      });
      await s.pause("backup-test", true);
      await s.migrate();
      await s.migrate();
      // Reapplying the earlier package's additive schema models old-app rollback.
      await s.pool.query(previousSchema);
      assert.equal((await s.pending(5042, addr))[0].signed_raw, "0x1234");
      await s.close();
      const env = { ...process.env, PGDATABASE: db };
      execFileSync(
        "pg_dump",
        [
          "--dbname",
          db,
          "--format=custom",
          "--schema",
          schema,
          "--file",
          join(dir, "backup.dump"),
        ],
        { env, stdio: "pipe" },
      );
      await root.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      execFileSync(
        "pg_restore",
        [
          "--exit-on-error",
          "--no-owner",
          "--dbname",
          db,
          join(dir, "backup.dump"),
        ],
        { env, stdio: "pipe" },
      );
      s = new Store(base.href);
      await s.migrate();
      const pending = await s.pending(5042, addr);
      assert.equal(pending.length, 1);
      assert.equal(pending[0].signed_raw, "0x1234");
      assert.equal(pending[0].nonce, "7");
      assert.equal(await s.lease(randomUUID()), null);
      assert.equal(
        (await s.pool.query("SELECT paused FROM fee_controls")).rows[0].paused,
        true,
      );
      assert.equal(
        (
          await s.pool.query(
            "SELECT count(*) FROM fee_audit WHERE actor='backup-test'",
          )
        ).rows[0].count,
        "1",
      );
    } finally {
      await s.close().catch(() => {});
      await root.pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await root.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
