import { restoreHistory, historyKey } from "../lib/history.mjs";
import { plannerArgs } from "./config.mjs";
import { runKeeper } from "../keeper.mjs";
import { Rpc } from "../lib/rpc.mjs";
import { SENDABLE } from "../lib/broadcast.mjs";
import { json } from "./store.mjs";
export const launchId = (chain, pad, token) =>
  `${chain}:${pad.toLowerCase()}:${token.toLowerCase()}`;
export function redact(value) {
  return JSON.parse(json(value), (key, v) =>
    /private.?key|authorization|password|signed_raw/i.test(key)
      ? undefined
      : typeof v === "string"
        ? v
            .replace(/https?:\/\/[^\s"<>]+/gi, "[endpoint]")
            .split("\nheaders:")[0]
        : v,
  );
}
export async function verifySnapshot(rpc, at, hash) {
  const current = await rpc.send("eth_getBlockByNumber", [
    "0x" + BigInt(at).toString(16),
    false,
  ]);
  if (!current?.hash || current.hash.toLowerCase() !== hash.toLowerCase())
    throw new Error("Canonical block changed during snapshot read");
}
export async function verifiedDiscoveryCache(rpc, state, at) {
  const anchor = state?.registryAnchor;
  if (!anchor) return {};
  if (BigInt(anchor.block) > at)
    throw new Error("Discovery cache ahead of planner snapshot");
  const b = await rpc.send("eth_getBlockByNumber", [
    "0x" + BigInt(anchor.block).toString(16),
    false,
  ]);
  if (!b?.hash) throw new Error("Discovery cache anchor unavailable");
  if (b.hash.toLowerCase() !== anchor.hash.toLowerCase()) return {};
  return {
    discoveredPads: state.discoveredPads ?? {},
    deployerHighWater: state.deployerHighWater ?? {},
  };
}
export class Planner {
  constructor(store, config, { rpc, run = runKeeper } = {}) {
    this.store = store;
    this.c = config;
    this.rpc = rpc ?? new Rpc(process.env.ARC_RPC_URL);
    this.run = run;
  }
  async history(at, keys) {
    if (keys?.length === 0) return {};
    const rows = (
      await this.store.pool.query(
        keys
          ? "SELECT * FROM fee_cursors WHERE name=ANY($1::text[])"
          : "SELECT * FROM fee_cursors WHERE name LIKE $1",
        [
          keys
            ? keys.map((key) => `history:${this.c.chainId}:${key}`)
            : `history:${this.c.chainId}:%`,
        ],
      )
    ).rows;
    return restoreHistory(this.rpc, rows, at);
  }
  async checkpoint(at, hash, { key, value }) {
    if (!historyKey(key) || BigInt(value.scannedTo) > at)
      throw Error("Invalid history checkpoint");
    await verifySnapshot(this.rpc, at, hash);
    const name = `history:${this.c.chainId}:${key}`;
    await this.store.tx(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        name,
      ]);
      const old = (
        await c.query("SELECT * FROM fee_cursors WHERE name=$1 FOR UPDATE", [
          name,
        ])
      ).rows[0];
      if (old) {
        if (BigInt(old.block_number) > at) return;
        const oldCanonical =
          BigInt(old.block_number) === at
            ? hash
            : (
                await this.rpc.send("eth_getBlockByNumber", [
                  "0x" + BigInt(old.block_number).toString(16),
                  false,
                ])
              )?.hash;
        if (!oldCanonical) throw Error("Previous history anchor unavailable");
        // A stale writer must not erase a longer verified prefix. An orphaned
        // prefix is deliberately replaceable so reorg recovery can start over.
        if (
          oldCanonical.toLowerCase() === old.block_hash.toLowerCase() &&
          BigInt(old.state.value.scannedTo) > BigInt(value.scannedTo)
        )
          return;
      }
      await c.query(
        "INSERT INTO fee_cursors(name,block_number,block_hash,state) VALUES($1,$2,$3,$4) ON CONFLICT(name) DO UPDATE SET block_number=EXCLUDED.block_number,block_hash=EXCLUDED.block_hash,state=EXCLUDED.state,updated_at=now()",
        [name, String(at), hash, redact({ key, value })],
      );
    });
  }

  args(block) {
    return plannerArgs(this.c, block);
  }
  async snapshot() {
    if (Number(await this.rpc.send("eth_chainId", [])) !== this.c.chainId)
      throw new Error("Chain mismatch");
    const head = await this.rpc.headBlockNumber();
    const at = head - BigInt(this.c.confirmations) + 1n;
    if (at < 0n) throw new Error("No confirmed block");
    const b = await this.rpc.send("eth_getBlockByNumber", [
      "0x" + at.toString(16),
      false,
    ]);
    if (!b?.hash) throw new Error("Block unavailable");
    return { at, hash: b.hash };
  }
  async pass() {
    return this.store.withSender(this.c.chainId, "planner", () =>
      this.runPass(),
    );
  }
  async runPass() {
    const { at, hash } = await this.snapshot(),
      run = await this.store.run(this.c, at);
    try {
      const cursor = (
        await this.store.pool.query("SELECT * FROM fee_cursors WHERE name=$1", [
          `discovery:${this.c.chainId}`,
        ])
      ).rows[0];
      if (cursor && at < BigInt(cursor.block_number))
        throw new Error("Chain head behind planner cursor");
      let state = cursor?.state ?? {};
      // Discovery already walked the trusted deployer at a canonical registry
      // anchor. Reuse only its provenance on a planner's first pass; financial
      // state and every launch are still read fresh by the full planner.
      if (!cursor) {
        const events = (
          await this.store.pool.query(
            "SELECT state FROM fee_cursors WHERE name=$1",
            [`events:${this.c.chainId}`],
          )
        ).rows[0]?.state;
        state = await verifiedDiscoveryCache(this.rpc, events, at);
      }

      if (cursor) {
        const b = await this.rpc.send("eth_getBlockByNumber", [
          "0x" + BigInt(cursor.block_number).toString(16),
          false,
        ]);
        if (!b?.hash) throw new Error("Cursor block unavailable");
        if (b.hash !== cursor.block_hash) {
          state = {};
          await this.store.pool.query(
            "INSERT INTO fee_alerts(key,condition,subject,detail) VALUES($1,'discovery-reorg',$1,'{}') ON CONFLICT(key) DO UPDATE SET last_seen=now(),resolved_at=null",
            [`discovery:${this.c.chainId}`],
          );
        }
      }
      Object.assign(state, await this.history(at));
      const launches = new Map();
      const healthy = new Map();
      const record = async (l, actions) => {
        await verifySnapshot(this.rpc, at, hash);
        const id = launchId(this.c.chainId, l.pad, l.token);
        launches.set(l.token.toLowerCase(), id);
        await this.store.launch({
          ...redact(l),
          id,
          chainId: this.c.chainId,
          discoveredBlock: at,
        });
        for (const a of actions) {
          const decision = !a.ok ? "unknown" : a.act ? "eligible" : "deferred";
          await this.store.evaluate({
            run,
            launch: id,
            block: at,
            hash,
            decision,
            reason: a.ok
              ? a.act
                ? "eligible"
                : "policy-deferred"
              : "read-or-simulation-unavailable",
            observations: redact(a),
            next: new Date(Date.now() + 300000),
          });
          if (a.ok && a.act && SENDABLE.has(a.action))
            await this.store.enqueue({
              launch: id,
              action: a.action,
              plan: redact(a),
              route:
                a.action === "convert"
                  ? `${a.forwarder}:${l.conversion?.route?.pool}`
                  : null,
            });
        }
        healthy.set(id, actions.length > 0 && actions.every((a) => a.ok));
      };
      const result = await this.run({
        argv: this.args(at),
        initialState: state,
        observer: {
          checkpoint: (data) => this.checkpoint(at, hash, data),
          discovery: async ({ disc }) => {
            await verifySnapshot(this.rpc, at, hash);
            for (const p of disc.padLaunches)
              for (const l of p.launches ?? [])
                if (l.ok)
                  await this.store.launch({
                    ...redact(l),
                    id: launchId(this.c.chainId, p.pad, l.token),
                    pad: p.pad,
                    chainId: this.c.chainId,
                    discoveredBlock: at,
                  });
          },
          launch: async ({ launch, actions }) => record(launch, actions),
          routes: async ({ actions }) => {
            await verifySnapshot(this.rpc, at, hash);
            for (const a of actions) {
              const id = launches.get(a.token?.toLowerCase());
              if (!id) continue;
              await this.store.evaluate({
                run,
                launch: id,
                block: at,
                hash,
                decision: !a.ok ? "unknown" : a.act ? "eligible" : "deferred",
                reason: "conversion-policy",
                observations: redact(a),
                next: new Date(Date.now() + 300000),
              });
              if (!a.ok) healthy.set(id, false);
              if (a.ok && a.act)
                await this.store.enqueue({
                  launch: id,
                  action: a.action,
                  plan: redact(a),
                  route: a.routeKey ?? `${a.forwarder}:${a.quoteAsset}`,
                });
            }
          },
          complete: async ({ state, out }) => {
            await verifySnapshot(this.rpc, at, hash);
            for (const [id, ok] of healthy)
              if (ok)
                await this.store.pool.query(
                  "UPDATE fee_launches SET evaluated_at=now() WHERE id=$1",
                  [id],
                );
            await this.store.pool.query(
              "UPDATE fee_runs SET report=$2 WHERE id=$1",
              [
                run,
                redact({
                  problems: out.problems,
                  rpcCalls: out.rpcCalls,
                  launches: out.launches.length,
                  actions: out.actions.length,
                }),
              ],
            );
            await this.store.pool.query(
              "INSERT INTO fee_cursors(name,block_number,block_hash,state) VALUES($1,$2,$3,$4) ON CONFLICT(name) DO UPDATE SET block_number=EXCLUDED.block_number,block_hash=EXCLUDED.block_hash,state=EXCLUDED.state,updated_at=now()",
              [`discovery:${this.c.chainId}`, String(at), hash, redact(state)],
            );
          },
        },
      });
      await this.store.pool.query(
        "UPDATE fee_runs SET ended_at=now(),state=$2 WHERE id=$1",
        [run, result === 0 ? "complete" : "incomplete"],
      );
      return result;
    } catch (e) {
      await this.store.pool.query(
        "UPDATE fee_runs SET ended_at=now(),state='failed' WHERE id=$1",
        [run],
      );
      throw e;
    }
  }
  async replan(job) {
    const row = (
      await this.store.pool.query(
        "SELECT metadata,portal,token FROM fee_launches WHERE id=$1",
        [job.launch_id],
      )
    ).rows[0];
    if (!row) throw new Error("Launch missing");
    const { at, hash } = await this.snapshot();
    const run = await this.store.run(this.c, at);
    let match = null;
    let metrics = {};
    const capture = (actions) => {
      for (const a of actions)
        if (
          a.action === job.action &&
          (!a.token ||
            a.token.toLowerCase() === row.metadata.token.toLowerCase())
        )
          match = a;
    };
    try {
      const provenance = (
        await this.store.pool.query(
          "SELECT state FROM fee_cursors WHERE name=$1",
          [`events:${this.c.chainId}`],
        )
      ).rows[0]?.state?.discoveredPads?.[row.portal.toLowerCase()];
      const result = await this.run({
        // Holder enumeration is only needed when revalidating holder payments.
        argv: this.args(at).filter(
          (x) => job.action === "distribute" || x !== "--holders",
        ),
        initialState: await this.history(
          at,
          (job.action === "distribute"
            ? [`holders:${row.token.toLowerCase()}`]
            : job.action === "collect"
              ? [`collectHistory:${row.metadata.locker?.toLowerCase()}`]
              : []
          ).filter(historyKey),
        ),
        targetLaunch: {
          pad: row.portal,
          token: row.token,
          index: row.metadata.index,
          source: provenance?.source,
        },
        launchFilter: row.token,
        actionFilter: job.action,
        observer: {
          checkpoint: (data) => this.checkpoint(at, hash, data),
          discovery: async () => {},
          launch: async ({ actions }) => capture(actions),
          routes: async ({ actions }) => capture(actions),
          complete: async ({ out }) => {
            metrics = {
              rpcCalls: out.rpcCalls,
              rpcCacheHits: out.rpcCacheHits,
              launches: out.launches.length,
            };
          },
        },
      });
      await verifySnapshot(this.rpc, at, hash);
      await this.store.evaluate({
        run,
        launch: job.launch_id,
        block: at,
        hash,
        decision: !match?.ok ? "unknown" : match.act ? "eligible" : "deferred",
        reason: "pre-send-revalidation",
        observations: redact(
          match ?? { action: job.action, why: "No matching action" },
        ),
        next: new Date(Date.now() + 300000),
      });
      await this.store.pool.query(
        "UPDATE fee_runs SET ended_at=now(),state=$2,report=$3 WHERE id=$1",
        [
          run,
          result === 0 ? "complete" : "incomplete",
          { role: "revalidation", job: job.id, ...metrics },
        ],
      );
      return match;
    } catch (e) {
      await this.store.pool.query(
        "UPDATE fee_runs SET ended_at=now(),state='failed' WHERE id=$1",
        [run],
      );
      throw e;
    }
  }
}
