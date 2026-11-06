import { operationsConfig, checkRpcHosts, webhook } from "../core/supervisor/config.ts";
/** Fixed read-only ledger worker. Policy file is argv[2]; no keys are opened. */
import { loadConfig } from '../core/config/index.ts';
import { Store } from '../core/store/index.ts';
import { RpcPool } from '../core/rpc/pool.ts';
import { createLogger } from '../core/log/index.ts';
import { heartbeat, loop, onShutdownSignals } from '../core/supervisor/index.ts';
import { LedgerRuntime, ledgerPolicy } from '../modules/ledger/runtime.ts';
const ops = process.env.KEEPER_OPERATIONS_FILE ? operationsConfig(process.env.KEEPER_OPERATIONS_FILE) : undefined;
const policyFile = process.argv[2] ?? ops?.ledgerFile;
const policy = ledgerPolicy(policyFile ?? '');
const cfg = loadConfig(), log = createLogger({ level: cfg.logLevel });
const store = Store.open(cfg.dbPath), rpc = new RpcPool({ endpoints: cfg.rpc.endpoints.map(e => ({ ...e, canSend: false })), chainId: cfg.chainId, timeoutMs: cfg.rpc.timeoutMs, deadlineMs: cfg.rpc.deadlineMs, logger: log });
const abort = new AbortController();
onShutdownSignals(() => abort.abort(), log);
const stop = heartbeat(store, 'keeper-ledger', () => process.exit(1));
try {
    // AF-86 (AF-24): the crank's rule, before any RPC request: a valid alert channel (webhook() refuses an invalid
    // file), or no start. Its alerts reach the operator only through it.
    if (!ops || !webhook(ops))
        throw Error('every keeper mode requires an alert channel (AF-24): set KEEPER_OPERATIONS_FILE, and webhookFile in operations.json');
    // AF-26b (b): every endpoint on an official Arc host or a pinned paid-node host; refused before any request.
    checkRpcHosts(store, log, cfg.rpc.endpoints.map(e => e.url), ops);
    await rpc.start();
    const runtime = new LedgerRuntime(store, rpc, policy, log);
    await runtime.initialize();
    await loop('keeper-ledger', async () => { await runtime.tick(await rpc.blockNumber()); }, policy.intervalMs, abort.signal, log);
}
finally {
    stop();
    store.close();
}
