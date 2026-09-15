import { effectivePolicy } from "./config.mjs";
import pg from "pg";
import { randomUUID, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
export const json = (value) =>
  JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v));
// Only allowlisted settings enter runs. Never serialize process.env or RPC errors.
export function publicSettings(c) {
  const keys = [
    "chainId",
    "buildId",
    "endpointAlias",
    "rpcMinIntervalMs",
    "confirmations",
    "pollSeconds",
    "maxIdleSeconds",
    "gasBudgetMultiple",
    "minPayoutMultiple",
    "keeperAddress",
    "maxGas",
    "maxGasPriceWei",
    "seedHash",
    "deploymentId",
    "workerSlot",
    "allowedTokens",
    "allLaunches",
  ];
  const out = Object.fromEntries(
    keys.filter((k) => c[k] !== undefined).map((k) => [k, c[k]]),
  );
  if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(out.endpointAlias ?? ""))
    throw new Error("Use a credential-free endpoint alias");
  out.effectivePolicy = effectivePolicy(c);
  return out;
}
export class Store {
  constructor(url) {
    if (typeof url !== "string" || !/^postgres(?:ql)?:\/\//i.test(url))
      throw new Error("Explicit PostgreSQL connection URL required");
    this.pool = new pg.Pool({ connectionString: url, max: 8 });
  }
  async close() {
    await this.pool.end();
  }
  async tx(fn) {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      const r = await fn(c);
      await c.query("COMMIT");
      return r;
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  async migrate() {
    await this.tx(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(714062001)");
      await c.query(
        await readFile(
          new URL("./migrations/001.sql", import.meta.url),
          "utf8",
        ),
      );
    });
  }
  async run(config, block) {
    const settings = publicSettings(config),
      id = randomUUID();
    await this.pool.query(
      "INSERT INTO fee_runs(id,build_id,chain_id,config_hash,settings,endpoint_alias,start_block) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [
        id,
        config.buildId,
        config.chainId,
        createHash("sha256").update(json(settings)).digest("hex"),
        settings,
        config.endpointAlias,
        String(block),
      ],
    );
    return id;
  }
  async launch(l) {
    await this.pool.query(
      `INSERT INTO fee_launches(id,chain_id,portal,token,revision,splitter,locker,quote_asset,discovered_block,metadata)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(id) DO UPDATE SET metadata=EXCLUDED.metadata,revision=EXCLUDED.revision,splitter=EXCLUDED.splitter,locker=EXCLUDED.locker,quote_asset=EXCLUDED.quote_asset,discovered_block=EXCLUDED.discovered_block WHERE fee_launches.discovered_block<=EXCLUDED.discovered_block AND
 (EXCLUDED.metadata->>'metadataScope' IS DISTINCT FROM 'registry' OR fee_launches.metadata->>'metadataScope' = 'registry')`,
      [
        l.id,
        l.chainId,
        l.pad,
        l.token,
        String(l.portalRevision ?? l.kind),
        l.splitter ?? null,
        l.locker ?? null,
        l.quoteAsset ?? null,
        String(l.discoveredBlock),
        JSON.parse(json(l)),
      ],
    );
  }
  async evaluate({
    run,
    launch,
    block,
    hash,
    decision,
    reason,
    observations,
    next,
  }) {
    await this.tx(async (c) => {
      await c.query(
        "INSERT INTO fee_evaluations(run_id,launch_id,block_number,block_hash,decision,reason,observations,next_evaluation_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
        [
          run,
          launch,
          String(block),
          hash,
          decision,
          reason,
          JSON.parse(json(observations)),
          next,
        ],
      );
      await c.query(
        "UPDATE fee_launches SET next_evaluation_at=CASE WHEN requested_at>(SELECT started_at FROM fee_runs WHERE id=$3) THEN LEAST(next_evaluation_at,now()) ELSE $2 END WHERE id=$1",
        [launch, next, run],
      );
    });
  }
  async enqueue({
    launch,
    action,
    plan,
    due = new Date(),
    reason = "eligible",
    route = null,
  }) {
    // A refresh never resets eligible age or accelerates an existing retry deadline.
    return this.tx(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        launch + ":" + action,
      ]);
      const { rows } = await c.query(
        "SELECT * FROM fee_jobs WHERE launch_id=$1 AND action=$2 AND state IN ('ready','leased','prepared','broadcast','deferred')",
        [launch, action],
      );
      if (rows.length) return rows[0];
      const previous = (
        await c.query(
          "SELECT a.confirmed_at,a.prepared_at,a.outcome FROM fee_attempts a JOIN fee_jobs j ON j.id=a.job_id WHERE j.launch_id=$1 AND j.action=$2 ORDER BY a.prepared_at DESC LIMIT 1",
          [launch, action],
        )
      ).rows[0];
      if (previous) {
        const wait =
          previous.outcome?.problem || previous.outcome?.paid === 0
            ? 300000
            : 60000;
        due = new Date(
          Math.max(
            new Date(due).getTime(),
            new Date(previous.confirmed_at ?? previous.prepared_at).getTime() +
              wait,
          ),
        );
      }
      const id = randomUUID();
      return (
        await c.query(
          "INSERT INTO fee_jobs(id,launch_id,action,state,due_at,reason,plan,route_key) VALUES($1,$2,$3,'ready',$4,$5,$6,$7) RETURNING *",
          [id, launch, action, due, reason, JSON.parse(json(plan)), route],
        )
      ).rows[0];
    });
  }
  async lease(owner, seconds = 60, allowedTokens = null) {
    return this.tx(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(714062002)");
      // Prepared/broadcast work is never recycled as a fresh job on lease expiry.
      await c.query(
        "UPDATE fee_jobs SET state='ready',lease_owner=null,lease_until=null,reason='expired-unsent-lease' WHERE state='leased' AND lease_until<now() AND NOT EXISTS(SELECT 1 FROM fee_attempts a WHERE a.job_id=fee_jobs.id)",
      );
      return (
        (
          await c.query(
            `WITH candidate AS (SELECT j.id FROM fee_jobs j WHERE state IN ('ready','deferred') AND due_at<=now()
 AND ($3::text[] IS NULL OR j.launch_id IN (SELECT id FROM fee_launches WHERE lower(token)=ANY($3::text[])))
 AND NOT (SELECT paused FROM fee_controls WHERE singleton)
 AND NOT EXISTS(SELECT 1 FROM fee_jobs busy WHERE busy.route_key=j.route_key AND busy.state IN ('leased','prepared','broadcast'))
 ORDER BY eligible_since,created_at,id FOR UPDATE SKIP LOCKED LIMIT 1)
 UPDATE fee_jobs SET state='leased',lease_owner=$1,lease_until=now()+$2*interval '1 second',generation=generation+1,updated_at=now() WHERE id IN (SELECT id FROM candidate) RETURNING *`,
            [
              owner,
              seconds,
              allowedTokens?.map((x) => x.toLowerCase()) ?? null,
            ],
          )
        ).rows[0] ?? null
      );
    });
  }
  async defer(job, reason, delaySeconds) {
    return this.pool.query(
      "UPDATE fee_jobs SET state='deferred',due_at=now()+$4*interval '1 second',reason=$5,retry_count=retry_count+1,lease_owner=null,lease_until=null,updated_at=now() WHERE id=$1 AND lease_owner=$2 AND generation=$3 AND state='leased' RETURNING id",
      [job.id, job.lease_owner, job.generation, delaySeconds, reason],
    );
  }
  async evaluationDue(chainId) {
    return (
      await this.pool.query(
        "SELECT EXISTS(SELECT 1 FROM fee_launches WHERE chain_id=$1 AND next_evaluation_at<=now()) AS due",
        [chainId],
      )
    ).rows[0].due;
  }
  async renew(job, seconds = 60) {
    const r = await this.pool.query(
      "UPDATE fee_jobs SET lease_until=now()+$4*interval '1 second' WHERE id=$1 AND lease_owner=$2 AND generation=$3 AND state='leased' AND lease_until>now() RETURNING id",
      [job.id, job.lease_owner, job.generation, seconds],
    );
    if (!r.rowCount) throw new Error("Lease lost");
  }
  async dispatch(connection, fn) {
    // Serialize the dispatch boundary with pause. Pause waits for an already
    // authorized dispatch; once pause returns, no later dispatch can begin.
    await connection.query("BEGIN");
    try {
      const row = (
        await connection.query(
          "SELECT paused FROM fee_controls WHERE singleton FOR SHARE",
        )
      ).rows[0];
      if (!row || row.paused) {
        await connection.query("COMMIT");
        return false;
      }
      await fn();
      await connection.query("COMMIT");
      return true;
    } catch (e) {
      await connection.query("ROLLBACK");
      throw e;
    }
  }
  async prepare(job, a, plan) {
    return this.tx(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(714062002)");
      const check = await c.query(
        "SELECT id FROM fee_jobs WHERE id=$1 AND lease_owner=$2 AND generation=$3 AND state='leased' AND lease_until>now() FOR UPDATE",
        [job.id, job.lease_owner, job.generation],
      );
      if (!check.rowCount) throw new Error("Lease lost before prepare");
      if (
        (
          await c.query(
            "SELECT paused FROM fee_controls WHERE singleton FOR SHARE",
          )
        ).rows[0].paused
      )
        throw new Error("Processing paused");
      if (plan?.action === "convert") {
        const route = plan.routeKey;
        if (typeof route !== "string" || !route)
          throw new Error("Fresh conversion route missing");
        const busy = await c.query(
          "SELECT id FROM fee_jobs WHERE route_key=$1 AND id<>$2 AND state IN ('leased','prepared','broadcast') LIMIT 1",
          [route, job.id],
        );
        if (busy.rowCount) throw new Error("Fresh conversion route busy");
        await c.query("UPDATE fee_jobs SET route_key=$2 WHERE id=$1", [
          job.id,
          route,
        ]);
      }
      if (plan)
        await c.query("UPDATE fee_jobs SET plan=$2 WHERE id=$1", [
          job.id,
          JSON.parse(json(plan)),
        ]);
      const id = randomUUID();
      await c.query(
        `INSERT INTO fee_attempts(id,job_id,signer,chain_id,nonce,destination,calldata_hash,tx_hash,signed_raw,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'prepared')`,
        [
          id,
          job.id,
          a.signer.toLowerCase(),
          a.chainId,
          String(a.nonce),
          a.to,
          a.calldataHash,
          a.hash,
          a.raw,
        ],
      );
      await c.query(
        "UPDATE fee_jobs SET state='prepared',updated_at=now() WHERE id=$1",
        [job.id],
      );
      return id;
    });
  }
  async markBroadcast(id) {
    await this.tx(async (c) => {
      const a = (
        await c.query(
          "UPDATE fee_attempts SET state='broadcast',broadcast_at=COALESCE(broadcast_at,now()) WHERE id=$1 AND state IN ('prepared','broadcast','unknown') RETURNING job_id",
          [id],
        )
      ).rows[0];
      if (a)
        await c.query(
          "UPDATE fee_jobs SET state='broadcast',updated_at=now() WHERE id=$1",
          [a.job_id],
        );
    });
  }
  async pending(chain, signer) {
    return (
      await this.pool.query(
        "SELECT a.*,j.plan,j.action,j.launch_id FROM fee_attempts a JOIN fee_jobs j ON j.id=a.job_id WHERE a.chain_id=$1 AND a.signer=$2 AND a.state IN ('prepared','broadcast','unknown') ORDER BY a.nonce",
        [chain, signer.toLowerCase()],
      )
    ).rows;
  }
  async finish(id, receipt, outcome) {
    await this.tx(async (c) => {
      const state = BigInt(receipt.status) === 1n ? "confirmed" : "reverted";
      const a = (
        await c.query(
          "UPDATE fee_attempts SET state=$2,receipt=$3,outcome=$4,confirmed_at=now() WHERE id=$1 RETURNING job_id",
          [id, state, JSON.parse(json(receipt)), JSON.parse(json(outcome))],
        )
      ).rows[0];
      await c.query(
        "UPDATE fee_jobs SET state=$2,reason=$3,lease_owner=null,lease_until=null,updated_at=now() WHERE id=$1",
        [
          a.job_id,
          state === "confirmed" ? "confirmed" : "failed",
          outcome.why ?? state,
        ],
      );
      await c.query(
        "UPDATE fee_launches SET next_evaluation_at=now(),requested_at=now() WHERE id=(SELECT launch_id FROM fee_jobs WHERE id=$1)",
        [a.job_id],
      );
    });
  }
  async pause(actor, value) {
    await this.tx(async (c) => {
      await c.query("UPDATE fee_controls SET paused=$1", [value]);
      await c.query(
        "INSERT INTO fee_audit(actor,operation,subject,detail) VALUES($1,'pause','keeper',$2)",
        [actor, { paused: value }],
      );
    });
  }
  async withSender(chain, signer, fn) {
    const c = await this.pool.connect();
    let acquired = false;
    try {
      acquired = (
        await c.query(
          "SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked",
          [`${chain}:${signer.toLowerCase()}`],
        )
      ).rows[0].locked;
      if (!acquired) throw new Error("Sender already owned");
      return await fn(c);
    } finally {
      try {
        if (acquired)
          await c.query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [
            `${chain}:${signer.toLowerCase()}`,
          ]);
      } finally {
        c.release();
      }
    }
  }
}
