import { serviceHeartbeats } from "../core/supervisor/environment.ts";
import { Store } from "../core/store/index.ts";
import { apiServer } from "../core/api/index.ts";
import { heartbeat } from "../core/supervisor/index.ts";
import { operationsConfig, apiToken } from "../core/supervisor/config.ts";

const config = operationsConfig(process.env.KEEPER_OPERATIONS_FILE ?? "");
if (!process.env.KEEPER_DB_PATH) throw new Error("KEEPER_DB_PATH required");
const store = Store.open(process.env.KEEPER_DB_PATH);
const server = apiServer(store, apiToken(config), serviceHeartbeats(Boolean(config.holderFile), Boolean(config.ledgerFile)));
const stop = heartbeat(store, "keeper-api", () => process.exit(1));
server.listen(config.port, "0.0.0.0");
const close = () => { stop(); server.closeAllConnections(); server.close(() => { store.close(); process.exit(0); }); };
process.once("SIGTERM", close); process.once("SIGINT", close);
