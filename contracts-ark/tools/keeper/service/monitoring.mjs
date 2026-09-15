import { failureInfo } from "./failure.mjs";
import { capacity } from "./capacity.mjs";
import { createHash } from "node:crypto";
import { publicSettings } from "./store.mjs";
// No thrown RPC error text or environment is serialized into operational state.
export class Monitor {
  constructor(
    store,
    config,
    role,
    id = (() => {
      const h = createHash("sha256")
        .update(
          `${config.deploymentId ?? "default"}:${role}:${config.workerSlot ?? "primary"}`,
        )
        .digest("hex")
        .slice(0, 32);
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    })(),
  ) {
    Object.assign(this, { store, config, role, id });
  }
  async update(state, detail = {}) {
    await this.store.pool.query(
      `INSERT INTO fee_workers(id,chain_id,role,build_id,state,detail,last_success_at)
      VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $5='healthy' THEN now() ELSE NULL END) ON CONFLICT(id) DO UPDATE SET heartbeat_at=now(),build_id=EXCLUDED.build_id,state=EXCLUDED.state,detail=EXCLUDED.detail,
      last_success_at=CASE WHEN EXCLUDED.state='healthy' THEN now() ELSE fee_workers.last_success_at END`,
      [
        this.id,
        this.config.chainId,
        this.role,
        this.config.buildId,
        state,
        { ...detail, settings: publicSettings(this.config) },
      ],
    );
  }
  async touch() {
    await this.store.pool.query(
      "UPDATE fee_workers SET heartbeat_at=now() WHERE id=$1",
      [this.id],
    );
  }
  async run(fn, chain, rpc) {
    const started = Date.now();
    await this.update("running");
    let heartbeat = Promise.resolve();
    const timer = setInterval(() => {
      heartbeat = heartbeat.then(() => this.touch()).catch(() => {});
    }, 15000);
    timer.unref();
    let rpcState = {};
    try {
      if (rpc) {
        try {
          const [chainId, head] = await Promise.all([
            rpc.send("eth_chainId", []),
            rpc.send("eth_blockNumber", []),
          ]);
          if (Number(chainId) !== this.config.chainId)
            throw new Error("Chain mismatch");
          rpcState = { rpc: "healthy", headBlock: String(BigInt(head)) };
        } catch (e) {
          rpcState = { rpc: "unavailable" };
          throw new Error("RPC health probe unavailable", { cause: e });
        }
      }
      let funding = {};
      if (chain) {
        try {
          const balance = BigInt(
            await chain.rpc.send("eth_getBalance", [chain.signer, "latest"]),
          );
          funding = {
            signer: chain.signer,
            balanceRaw: String(balance),
            minimumAttemptBudgetRaw: String(chain.maxGas * chain.maxGasPrice),
          };
          if (balance < chain.maxGas * chain.maxGasPrice) {
            // Reconciliation still runs below, even if no fresh send is affordable.
            funding.lowFunding = true;
          }
        } catch {
          funding = { signer: chain.signer, fundingUnknown: true };
        }
      }
      const result = await fn();
      clearInterval(timer);
      await heartbeat;
      await this.update(
        funding.lowFunding
          ? "low-funding"
          : funding.fundingUnknown
            ? "rpc-unavailable"
            : result === "incomplete" ||
                result === 1 ||
                result?.state === "incomplete"
              ? "incomplete"
              : "healthy",
        { ...rpcState, ...funding, result, elapsedMs: Date.now() - started },
      );
      return result;
    } catch (e) {
      clearInterval(timer);
      await heartbeat;
      await this.update(
        rpcState.rpc === "unavailable" ? "rpc-unavailable" : "failed",
        {
          ...rpcState,
          reason: "worker-pass-failed",
          ...failureInfo(e),
          elapsedMs: Date.now() - started,
        },
      ).catch(() => {});
      throw e;
    } finally {
      clearInterval(timer);
    }
  }
}
export async function overview(store, chainId, search = "") {
  if (typeof search !== "string" || search.length > 100)
    throw new Error("Invalid search");
  const term = search.toLowerCase();
  const results = await Promise.all([
    store.pool.query(
      "SELECT *,heartbeat_at<now()-interval '120 seconds' AS stale FROM fee_workers WHERE chain_id=$1 ORDER BY heartbeat_at DESC LIMIT 100",
      [chainId],
    ),
    store.pool.query(
      `SELECT j.*,l.token,l.splitter,l.quote_asset,l.revision,
      extract(epoch from now()-j.eligible_since)::bigint AS age_seconds,
      a.tx_hash,a.nonce,a.state AS transaction_state,a.outcome,a.confirmed_at
      FROM fee_jobs j JOIN fee_launches l ON l.id=j.launch_id
      LEFT JOIN LATERAL(SELECT tx_hash,nonce,state,outcome,confirmed_at FROM fee_attempts WHERE job_id=j.id ORDER BY prepared_at DESC LIMIT 1) a ON true
      WHERE l.chain_id=$1 AND ($2='' OR lower(l.token)=$2 OR lower(l.splitter)=$2 OR j.id::text=$2 OR a.tx_hash=$2 OR a.nonce::text=$2)
      ORDER BY CASE WHEN j.state IN ('confirmed','failed') THEN 1 ELSE 0 END,j.eligible_since,j.id LIMIT 101`,
      [chainId, term],
    ),
    store.pool.query(
      `SELECT DISTINCT ON(e.launch_id,e.observations->>'action') l.token,l.quote_asset,l.revision,e.*
      FROM fee_evaluations e JOIN fee_launches l ON l.id=e.launch_id WHERE l.chain_id=$1
      AND ($2='' OR lower(l.token)=$2 OR lower(l.splitter)=$2)
      ORDER BY e.launch_id,e.observations->>'action',e.id DESC LIMIT 101`,
      [chainId, term],
    ),
    store.pool.query(
      "SELECT name,block_number,block_hash,updated_at,state->'registryAnchor' AS registry_anchor FROM fee_cursors ORDER BY name LIMIT 100",
    ),
    store.pool.query(
      `SELECT count(*) FILTER(WHERE a.state='confirmed') AS confirmed,
      count(*) FILTER(WHERE a.state='reverted') AS reverted,
      count(*) FILTER(WHERE a.state IN ('prepared','broadcast','unknown')) AS unresolved,
      count(*) FILTER(WHERE a.outcome->>'problem'='true') AS no_progress
      FROM fee_attempts a WHERE chain_id=$1 AND prepared_at>now()-interval '1 hour'`,
      [chainId],
    ),
    store.pool.query(
      "SELECT count(*) AS total,count(*) FILTER(WHERE evaluated_at IS NULL OR evaluated_at<now()-interval '5 minutes') AS stale FROM fee_launches WHERE chain_id=$1",
      [chainId],
    ),
  ]);
  const [workers, jobs, evaluations, cursors, throughput, launches] =
    results.map((x) => x.rows);
  const carry = await capacity(store, chainId);
  // Plans contain calldata but no private keys; omit them from the browsing list.
  return {
    capacity: carry,
    capacityTruncated: carry.truncated,
    observedAt: new Date().toISOString(),
    workers,
    jobs: jobs.slice(0, 100).map(({ plan, ...j }) => j),
    hasMore: jobs.length > 100,
    evaluations: evaluations.slice(0, 100),
    evaluationsTruncated: evaluations.length > 100,
    cursors,
    throughput: throughput[0],
    launches: launches[0],
    throughputNote:
      "Counts of attempts in the last hour, not dollars processed. Compare per-asset observations and carry; cumulative fee accrual is unavailable when the adapter cannot measure it.",
  };
}
