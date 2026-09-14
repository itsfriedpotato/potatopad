/** Read-only chain backfill. This role cannot create jobs, sign or send. */
import { holderHistory, restoreHistory } from "../lib/history.mjs";
import { Planner } from "./planner.mjs";
export class HistoryWorker {
  constructor(
    store,
    config,
    { rpc, maxTokens = 8, scan = holderHistory } = {},
  ) {
    if (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 64)
      throw Error("Invalid history batch size");
    this.store = store;
    this.c = config;
    this.planner = new Planner(store, config, { rpc });
    this.maxTokens = maxTokens;
    this.scan = scan;
  }
  async pass() {
    return this.store.withSender(this.c.chainId, "history-worker", async () => {
      const { at, hash } = await this.planner.snapshot();
      const rows = (
        await this.store.pool.query(
          `SELECT h.* FROM fee_cursors h
        LEFT JOIN fee_cursors a ON a.name=replace(h.name,'history:','history-attempt:')
        WHERE h.name LIKE $1 AND EXISTS (SELECT 1 FROM fee_launches l WHERE l.chain_id=$2 AND lower(l.token)=split_part(h.name,':',4))
        ORDER BY COALESCE(a.updated_at,to_timestamp(0)),h.name LIMIT $3`,
          [
            `history:${this.c.chainId}:holders:%`,
            this.c.chainId,
            this.maxTokens,
          ],
        )
      ).rows;
      const result = {
        examined: 0,
        catchingUp: 0,
        caughtUp: 0,
        unavailable: 0,
      };
      for (const row of rows) {
        const attempt = row.name.replace(/^history:/, "history-attempt:");
        // Attempt ordering is separate from verified progress. Even failed
        // histories rotate, so one broken token cannot pin the front forever.
        await this.store.pool.query(
          "INSERT INTO fee_cursors(name,block_number,block_hash,state) VALUES($1,$2,$3,$4) ON CONFLICT(name) DO UPDATE SET block_number=EXCLUDED.block_number,block_hash=EXCLUDED.block_hash,state=EXCLUDED.state,updated_at=clock_timestamp()",
          [attempt, String(at), hash, { status: "running" }],
        );
        let status;
        try {
          const key = row.state?.key;
          if (
            row.name !== `history:${this.c.chainId}:${key}` ||
            !/^holders:0x[0-9a-f]{40}$/.test(key)
          )
            throw Error("Invalid holder checkpoint identity");
          const state = await restoreHistory(this.planner.rpc, [row], at);
          const scan = await this.scan(
            this.planner.rpc,
            key.slice(8),
            at,
            state,
            {
              bounded: true,
              checkpoint: (data) => this.planner.checkpoint(at, hash, data),
            },
          );
          if (scan.ok) {
            result.caughtUp++;
            status = "caught-up";
          } else if (scan.scannedTo !== undefined) {
            result.catchingUp++;
            status = "catching-up";
          } else {
            result.unavailable++;
            status = "unavailable";
          }
        } catch {
          result.unavailable++;
          status = "unavailable";
        }
        result.examined++;
        await this.store.pool.query(
          "UPDATE fee_cursors SET state=$2 WHERE name=$1",
          [attempt, { status }],
        );
      }
      return {
        ...result,
        state:
          result.unavailable || result.catchingUp
            ? "incomplete"
            : "pass-complete",
      };
    });
  }
}
