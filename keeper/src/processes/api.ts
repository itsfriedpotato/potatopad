import { serviceHeartbeats } from "../core/supervisor/environment.ts";
import { Store } from "../core/store/index.ts";
import { apiServer } from "../core/api/index.ts";
import { heartbeat, loop, onShutdownSignals } from "../core/supervisor/index.ts";
import { operationsConfig, apiToken, webhook } from "../core/supervisor/config.ts";
import { createLogger } from "../core/log/index.ts";
import { alertText } from "../core/alerts/index.ts";
import { ALERT_PASS_STALE_MS } from "../core/alerts/engine.ts";
import { watchdogAlerts } from "../core/alerts/watchdog.ts";

const config = operationsConfig(process.env.KEEPER_OPERATIONS_FILE ?? "");
if (!process.env.KEEPER_DB_PATH) throw new Error("KEEPER_DB_PATH required");
const store = Store.open(process.env.KEEPER_DB_PATH);
const required = serviceHeartbeats(Boolean(config.holderFile), Boolean(config.ledgerFile));
const server = apiServer(store, apiToken(config), required);
const stop = heartbeat(store, "keeper-api", () => process.exit(1));
server.listen(config.port, "0.0.0.0");
const controller = new AbortController();
// Run B13 item 10: a crank that is dead, crash-looping or alive but frozen cannot deliver its own heartbeat and
// progress alerts. This process (no RPC, no keys; it reads the same store) evaluates and delivers them once the
// crank's alert pass is older than ALERT_PASS_STALE_MS, under the delivery claim the crank also takes, so nothing is
// delivered twice and the crank resumes delivering the moment it recovers. The webhook is the operations file's
// (every keeper mode has one, AF-24); without one this watchdog is off and the external monitor (HANDOFF step 4) is
// the only page.
const log = createLogger({ level: "info", base: { process: "keeper-api" } });
/** The crank's alert pass runs every 30 s; the watchdog looks at its marker on the same cadence (stale after ALERT_PASS_STALE_MS). */
const ALERT_WATCHDOG_MS = Math.min(30_000, ALERT_PASS_STALE_MS);
const hook = (() => { try { return webhook(config); } catch (error) { log.warn("api watchdog off: the webhook file is invalid", { error: alertText(error) }); return undefined; } })();
const watchdog = hook ? loop("alert-watchdog", async () => { await watchdogAlerts(store, log, hook, required); }, ALERT_WATCHDOG_MS, controller.signal, log) : Promise.resolve();
const close = () => { stop(); controller.abort(); server.closeAllConnections(); server.close(() => { void watchdog.finally(() => { store.close(); process.exit(0); }); }); };
onShutdownSignals(close);
