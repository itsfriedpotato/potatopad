import { operationsConfig } from "../core/supervisor/config.ts";
/** Fixed read-only ledger worker. Policy file is argv[2]; no keys are opened. */
import { loadConfig } from '../core/config/index.ts';
import { Store } from '../core/store/index.ts';
import { RpcPool } from '../core/rpc/pool.ts';
import { createLogger } from '../core/log/index.ts';
import { heartbeat, loop } from '../core/supervisor/index.ts';
import { LedgerRuntime, ledgerPolicy } from '../modules/ledger/runtime.ts';
const policyFile = process.argv[2] ?? operationsConfig(process.env.KEEPER_OPERATIONS_FILE ?? '').ledgerFile;
const policy = ledgerPolicy(policyFile ?? '');
const cfg = loadConfig(), log = createLogger({ level: cfg.logLevel });
const store = Store.open(cfg.dbPath), rpc = new RpcPool({ endpoints: cfg.rpc.endpoints.map(e => ({ ...e, canSend: false })), chainId: cfg.chainId, timeoutMs: cfg.rpc.timeoutMs, logger: log });
const abort = new AbortController();
process.once('SIGTERM', () => abort.abort());
process.once('SIGINT', () => abort.abort());
const stop = heartbeat(store, 'keeper-ledger', () => process.exit(1));
try {
    await rpc.start();
    const runtime = new LedgerRuntime(store, rpc, policy, log);
    await runtime.initialize();
    await loop('keeper-ledger', async () => { await runtime.tick(await rpc.blockNumber()); }, policy.intervalMs, abort.signal, log);
}
finally {
    stop();
    store.close();
}
