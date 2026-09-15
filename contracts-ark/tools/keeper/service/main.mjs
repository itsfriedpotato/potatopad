import { HistoryWorker } from "./history-worker.mjs";
import { defaultRpcInterval } from "../lib/rpc.mjs";
import { createHash } from "node:crypto";
import { effectivePolicy } from "./config.mjs";
import { Monitor } from "./monitoring.mjs";
import { readFile } from "node:fs/promises";
import { Store } from "./store.mjs";
import { Planner } from "./planner.mjs";
import { Discovery } from "./discovery.mjs";
import { Chain } from "./chain.mjs";
import { Executor } from "./engine.mjs";
import { serve } from "./server.mjs";
import { webhookDelivery } from "./notifications.mjs";
import { refreshAlerts, notifyAlerts } from "./operations.mjs";
const role = process.argv[2];
if (
  !["discovery", "planner", "executor", "api", "alerts", "history"].includes(
    role,
  )
)
  throw new Error(
    "Role must be discovery, planner, executor, api, alerts or history",
  );
const c = JSON.parse(await readFile(process.env.FEE_CONFIG, "utf8"));
if (
  c.chainId !== 5042 ||
  !c.buildId ||
  !Number.isInteger(c.confirmations) ||
  c.confirmations < 1 ||
  c.confirmations > 10000
)
  throw new Error("Explicit build/chain/finality policy required");
effectivePolicy(c);
c.rpcMinIntervalMs = defaultRpcInterval();
c.seedHash = createHash("sha256")
  .update(await readFile(new URL("../pads.json", import.meta.url)))
  .digest("hex");
const s = new Store(process.env.FEE_DATABASE_URL);
let stop = false;
process.once("SIGTERM", () => {
  stop = true;
});
process.once("SIGINT", () => {
  stop = true;
});
// Migrations are a separate reviewed operation; startup never changes schema.
const planner = new Planner(s, c);
const discovery = new Discovery(s, c);
const history = new HistoryWorker(s, c, { rpc: planner.rpc });
let delivery;
if (role === "alerts") {
  if (process.env.FEE_NOTIFICATIONS_ENABLED !== "1")
    throw new Error("Notifications must be explicitly enabled");
  delivery = webhookDelivery(
    process.env.FEE_ALERT_WEBHOOK,
    process.env.FEE_ALERT_SECRET,
  );
}
const monitor = new Monitor(s, c, role);
let executor;
if (role === "executor") {
  if (
    c.allLaunches !== true &&
    (!Array.isArray(c.allowedTokens) ||
      !c.allowedTokens.length ||
      c.allowedTokens.some(
        (t) => typeof t !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(t),
      ))
  )
    throw new Error("Explicit canary token list or allLaunches=true required");
  if (process.env.FEE_DURABLE_SEND !== "1")
    throw new Error(
      "Executor requires explicit FEE_DURABLE_SEND=1; run planner for shadow mode",
    );
  if (!process.env.FEE_DURABLE_KEY)
    throw new Error("Dedicated signing key required");
  /**
   * 🔴 "DEDICATED" WAS ASSERTED AND NOT CHECKED, AND THE CUTOVER IS EXACTLY
   * WHEN IT BREAKS. `store.withSender` takes a Postgres advisory lock keyed on
   * `${chain}:${signer}`, but the legacy keeper takes no lock at all. Point
   * both at one wallet and they each read `getTransactionCount("pending")`,
   * each build a transaction on the same nonce, and one replaces the other.
   * `engine.reconcile()` then marks the attempt `'unknown'`, a state it
   * deliberately refuses to guess about, so the queue stalls until a human
   * resolves it by hand.
   *
   * Comparing the keys is enough and does not need an address: two identical
   * secrets are the same signer, and the failure needs them to be identical.
   * Normalised for case and an optional `0x`, because the same key written two
   * ways is still one wallet.
   */
  const normaliseKey = (k) => String(k).trim().toLowerCase().replace(/^0x/, "");
  if (
    process.env.ARK_KEEPER_KEY &&
    normaliseKey(process.env.ARK_KEEPER_KEY) === normaliseKey(process.env.FEE_DURABLE_KEY)
  ) {
    throw new Error(
      "FEE_DURABLE_KEY is the legacy keeper's ARK_KEEPER_KEY. Two senders on one " +
        "nonce replace each other's transactions and strand the queue in 'unknown'. " +
        "Fund a separate wallet for the durable executor.",
    );
  }
  executor = new Executor({
    store: s,
    chain: new Chain(c, process.env.FEE_DURABLE_KEY),
    adapter: planner,
    allowedTokens: c.allLaunches === true ? null : c.allowedTokens,
    confirmations: c.confirmations,
  });
}
if (role === "api") {
  const server = serve(s, c);
  const shutdown = () => server.close(() => void s.close());
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
} else {
  try {
    while (!stop) {
      const start = Date.now();
      try {
        const result = await monitor.run(
          async () =>
            role === "alerts"
              ? await s.withSender(c.chainId, "notifications", () =>
                  notifyAlerts(s, delivery),
                )
              : role === "discovery"
                ? await discovery.pass()
                : role === "history"
                  ? await history.pass()
                  : role === "planner"
                    ? await planner.pass()
                    : await executor.tick(),
          executor?.chain,
          role === "alerts" ? undefined : planner.rpc,
        );
        await refreshAlerts(s);
        console.log(
          JSON.stringify({
            event: role + "-pass",
            result,
            elapsedMs: Date.now() - start,
          }),
        );
      } catch {
        console.error(
          JSON.stringify({
            event: role + "-failed",
            reason: "See durable state; RPC/database/signing unavailable",
          }),
        );
      }
      const seconds =
        role !== "executor"
          ? Math.max(10, c.pollSeconds ?? (role === "discovery" ? 30 : 60))
          : 5;
      for (let i = 0; i < seconds && !stop; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        if ((i + 1) % 15 === 0) await monitor.touch().catch(() => {});
        if (role === "planner" && (i + 1) % 5 === 0) {
          try {
            if (await s.evaluationDue(c.chainId)) break;
          } catch {
            /* normal retry interval */
          }
        }
      }
    }
  } finally {
    await s.close();
  }
}
