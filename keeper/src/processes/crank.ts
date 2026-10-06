import { ledgerPolicy } from "../modules/ledger/runtime.ts";
import { P8Runtime } from "../modules/p8/runtime.ts";
import { p8LiveGate, p8Snapshot } from "../modules/p8/operations.ts";
import { serviceHeartbeats } from "../core/supervisor/environment.ts";
import { reconcileP9 } from "../modules/p9/reconcile.ts";
import { HeadFollower } from "../core/follower/index.ts";
import { p9Follower } from "../modules/p9/follower.ts";
import { readFileSync } from "node:fs";
import { createP9MonitorRuntime } from "../modules/p9/monitor-runtime.ts";
import type { Address } from "viem";
import { loadConfig } from "../core/config/index.ts";
import { Store } from "../core/store/index.ts";
import { RpcPool } from "../core/rpc/pool.ts";
import { createLogger } from "../core/log/index.ts";
import { operationsConfig, webhook } from "../core/supervisor/config.ts";
import { heartbeat } from "../core/supervisor/index.ts";
import { runCrank } from "../core/supervisor/crank.ts";
import { SendControl } from "../core/supervisor/send-control.ts";
import { status, recordSnapshot } from "../core/api/status.ts";
import type { WalletSnapshot } from "../core/api/status.ts";
import { evaluateAlerts, deliverAlerts } from "../core/alerts/engine.ts";
import { scanP9Factories } from "../modules/p9/factories.ts";
import { isP9Quarantined } from "../modules/p9/quarantine.ts";
import { alertText, raiseAlert } from "../core/alerts/index.ts";
import { GasPlanner } from "../core/gas/index.ts";
import { Lane, WalletLease } from "../core/sender/index.ts";
import type { Action, SubmitResult } from "../core/sender/index.ts";
import { Journal } from "../core/journal/index.ts";
import { openKeystore } from "../core/signer/index.ts";
import { nativeTopup, nativeTopupVerifier } from "../core/topup/index.ts";
import { GasManager } from "../core/gasmgr/manager.ts";
import { dailyBurn } from "../core/gasmgr/burn.ts";
import { routeAction } from "../core/gasmgr/routing.ts";
import { P6P7Runtime } from "../modules/p6p7/runtime.ts";
import { setRuntime, getRuntime } from "../core/api/observations.ts";
import { observeP9Lanes, p9Snapshot, recordP9Plan } from "../modules/p9/status.ts";
import { reconcileP9Receipts } from "../modules/p9/operations.ts";
import { createP9Runtime } from "../modules/p9/runtime.ts";
const cfg = loadConfig(), ops = operationsConfig(process.env.KEEPER_OPERATIONS_FILE ?? "");
if (cfg.send && !ops.sendControlFile)
    throw new Error("sending requires a live sendControlFile");
const control = new SendControl(ops.sendControlFile ?? "");
const log = createLogger({ level: cfg.logLevel });
const store = Store.open(cfg.dbPath), controller = new AbortController();
const stopBootHeartbeat = heartbeat(store, "keeper-crank", () => process.exit(1));
process.once("SIGTERM", () => controller.abort());
process.once("SIGINT", () => controller.abort());
const rpc = new RpcPool({ chainId: cfg.chainId, endpoints: cfg.rpc.endpoints, timeoutMs: cfg.rpc.timeoutMs, logger: log });
const lanes: Lane[] = [];
const roles = new Map<string, string>();
try {
    const ledger = ops.ledgerFile ? ledgerPolicy(ops.ledgerFile) : undefined;
    // Unsupported modules cannot silently claim that their requested work is running.
    for (const [name, module] of Object.entries(cfg.modules)) {
        if (module?.mode === "OFF") continue;
        if (name === "legacy" || name === "v3") {
            if (!ledger?.[name] || module.mode !== "MONITOR" || module.send || Object.keys(module.params).length)
                throw Error(`${name} requires matching read-only ledger policy and empty params`);
        } else if (!["p6p7", "p8", "p9"].includes(name)) throw new Error(`module ${name} runtime is not installed`);
    }
    if (cfg.modules.p6p7 && Object.keys(cfg.modules.p6p7.params).length)
        throw new Error("p6p7 runtime currently uses PRD defaults; unknown params refused");
    const p6 = cfg.modules.p6p7 && cfg.modules.p6p7.mode !== "OFF" ? new P6P7Runtime(store, rpc) : undefined;
    const p8 = cfg.modules.p8 && cfg.modules.p8.mode !== "OFF" ? new P8Runtime(store, rpc, cfg.modules.p8.params, log) : undefined;
    const p9 = cfg.modules.p9 && cfg.modules.p9.mode !== "OFF" ? createP9Runtime({ rpc, store, params: cfg.modules.p9.params, wallets: ops.wallets.map(w => w.address.toLowerCase() as Address), maxGas: cfg.sender?.gas.maxGas ?? 30000000n }) : undefined;
    if (p9 && !ops.p9MonitorFile)
        throw new Error("P9 runtime requires explicit p9MonitorFile");
    const monitors = p9 ? createP9MonitorRuntime(p9.module, JSON.parse(readFileSync(ops.p9MonitorFile!, "utf8"))) : undefined;
    const p9Head = p9 && monitors ? new HeadFollower(store, rpc, p9Follower(p9.module, monitors.monitor.policy.identityClaims, () => setRuntime(store, "p9:head-gap", Number(getRuntime(store, "p9:head-gap") ?? 0) + 1))) : undefined;
    const hook = webhook(ops);
    await rpc.start();
    if (controller.signal.aborted)
        throw new Error("startup stopped");
    const signGate = () => control.allowed();
    const effectiveFloor = (wallet: typeof ops.wallets[number]) => [cfg.sender?.gas.balanceFloorWei ?? 0n, BigInt(wallet.gasFloorWei), wallet.role === "hub" ? BigInt(ops.hubTopups?.reserveWei ?? "0") : 0n].reduce((a, b) => a > b ? a : b);
    if (cfg.send) {
        if (!cfg.sender)
            throw new Error("send enabled without sender configuration");
        for (const path of cfg.sender.keystores) {
            const signer = await openKeystore(path, { file: cfg.sender.passwordFile }, { chainId: cfg.chainId, gate: signGate, chainIdOf: async () => Number(await rpc.request<string>("eth_chainId")) });
            const wallet = ops.wallets.find(w => w.address.toLowerCase() === signer.address);
            if (!wallet || wallet.role === "holder" || lanes.some(l => l.wallet === signer.address))
                throw new Error("crank keystore must bind one unique crank/hub inventory wallet");
            const floor = effectiveFloor(wallet);
            const gate = (module: string) => control.allowed(module) && (wallet.role === "hub" ? module === "ops" && ops.hubTopups?.enabled === true : module === "p6p7" || module === "p9" || (module === "p8" && !!p8 && p8LiveGate(p8.config)));
            const lane = new Lane({ store, pool: rpc, signer, gas: new GasPlanner(rpc, { ...cfg.sender.gas, balanceFloorWei: floor }),
                lease: new WalletLease(store, cfg.chainId, signer.address, { ttlMs: cfg.sender.leaseTtlMs }), journal: new Journal(store, cfg.chainId), gate, log,
                options: { dropMs: cfg.sender.dropMs }, semanticVerifiers: { ops: nativeTopupVerifier, ...(p8 ? { p8: p8.verifier } : {}), ...(p9 ? { p9: p9.verifier } : {}) } });
            await lane.open();
            lanes.push(lane);
            roles.set(lane.wallet, wallet.role);
        }
    }
    let wallets: WalletSnapshot[] = ops.wallets.map(w => ({ ...w, balanceWei: null, balanceUsd: null }));
    let balancesAt = 0, launchIndex = 0, p8Index = 0;
    const refreshBalances = async () => {
        wallets = await Promise.all(ops.wallets.map(async (w) => {
            try {
                const balance = BigInt(await rpc.request<string>("eth_getBalance", [w.address, "latest"]));
                return { ...w, balanceWei: String(balance), balanceUsd: cfg.chainId === 5042 ? Number(balance) / 1e18 : null };
            }
            catch {
                return { ...w, balanceWei: null, balanceUsd: null };
            }
        }));
        balancesAt = Date.now();
    };
    const deferredWallets = new Map<string, number>();
    const eligible = (address: string) => roles.get(address) === "crank" && (deferredWallets.get(address) ?? 0) <= Date.now() && wallets.some(w => w.address.toLowerCase() === address && w.balanceWei !== null && BigInt(w.balanceWei) >= effectiveFloor(w));
    const defer = (address: string) => { deferredWallets.set(address, Date.now() + 30000); };
    const idle = () => lanes.find(l => !l.halted && !l.hasPending() && eligible(l.wallet));
    const refused = (reason: "send-off" | "busy", detail: string): SubmitResult => ({ status: "refused", reason, detail });
    const submit = async (action: Action): Promise<SubmitResult> => {
        if (!control.allowed("p6p7") || action.module !== "p6p7")
            return refused("send-off", "module sending disabled");
        return routeAction(lanes, action, eligible, defer);
    };
    const hub = lanes.find(l => roles.get(l.wallet) === "hub");
    const gasManager = hub ? new GasManager(store, { outcome: id => hub.outcome(id), submit: (to, value, actionId) => hub.submit({ ...nativeTopup(to as Address, value), actionId }) }) : undefined;
    stopBootHeartbeat();
    await runCrank(store, {
        head: async () => { const results = await Promise.allSettled([p6?.follow(), p9Head?.tick(await rpc.blockNumber())]); const failed = results.find(r => r.status === "rejected"); if (failed?.status === "rejected")
            throw failed.reason; },
        dirty: async () => { await p6?.dirty(); },
        tail: async () => { await p6?.scan(false); }, full: async () => { await p6?.scan(true); },
        dispatch: async () => {
            await Promise.all(lanes.map(l => l.tick()));
            if (Date.now() - balancesAt > 30000)
                await refreshBalances();
            await p6?.dispatch(submit);
        },
        observe: async () => { await refreshBalances(); recordSnapshot(store, { portals: [...(p6?.snapshots() ?? []), ...(p8 ? [p8Snapshot(p8)] : []), ...(p9 ? [p9Snapshot(store, p9.module)] : [])], wallets, dailyBurnUsd: await dailyBurn(store, rpc, cfg.chainId).catch(() => null) }); },
        gas: async () => {
            if (gasManager && hub && ops.hubTopups?.enabled && cfg.sender) {
                await refreshBalances();
                await gasManager.tick({ hub: hub.wallet, balances: wallets, hubReserveWei: BigInt(ops.hubTopups.reserveWei), maxFeeWei: cfg.sender.gas.maxGas * cfg.sender.gas.maxGasPriceWei });
            }
        },
        alerts: async () => {
            evaluateAlerts(store, log, status(store, serviceHeartbeats(Boolean(ops.holderFile), Boolean(ops.ledgerFile))));
            if (hook)
                await deliverAlerts(store, hook);
        },
        ...(p8 ? {
            p8Monitor: async () => { if (p8.db.launches().length) await p8.monitor(await rpc.blockNumber(), Date.now(), 40); },
            p8: async () => {
                const block = await rpc.blockNumber();
                const registry = await p8.discover(block);
                if (!registry.complete || !p8LiveGate(p8.config)) return;
                const launches = p8.db.launches();
                if (!launches.length) return;
                const launch = launches[p8Index++ % launches.length]!;
                const lane = idle();
                if (!lane || !control.allowed("p8")) return;
                const plan = await p8.plan(launch, lane.wallet, block, "CRANK", true, "crank");
                for (const action of plan.actions) {
                    const result = await lane.submit(action);
                    if (result.status === "submitted") break;
                    if (result.status === "refused" && result.reason === "underfunded") { defer(lane.wallet); break; }
                }
            },
        } : {}),
        ...(p9 && p9Head ? { p9Reconcile: async () => { await reconcileP9(p9.module, p9Head, BigInt(await rpc.blockNumber())); } } : {}),
        ...(monitors ? { p9Identity: { intervalMs: monitors.identityPollMs, run: async () => { await monitors.runner.identity(BigInt(await rpc.blockNumber())); } }, p9Monitor: async () => { await monitors.runner.pass(BigInt(await rpc.blockNumber())); } } : {}),
        ...(p9 ? { p9: async () => {
                await reconcileP9Receipts(store, p9.module);
                const block = BigInt(await rpc.blockNumber());
                await p9.module.discover(block);
                // H22c: a clear that cannot be read stays pending; it never stops P9 for every launch.
                await p9.module.applyQuarantineClears(block).then(
                    () => store.db.run("UPDATE alerts SET state='resolved' WHERE key='registry-quarantine-clear:p9' AND state='firing'"),
                    error => raiseAlert(store, log, "registry-quarantine-clear:p9", "warn", { error: alertText(error) }));
                // Factory discovery only feeds markPool candidates: a refused pair must not stop planning.
                await scanP9Factories(store, log, p9.factories, block);
                const launches = p9.store.launches();
                setRuntime(store, "p9:head", Number(block));
                setRuntime(store, "p9:discovered-at", Date.now());
                const total = await p9.reader.call<bigint>("Portal", p9.reader.portal!, "launchCount", [], block);
                setRuntime(store, "p9:registry-expected", Number(total));
                // Completeness counts recorded positions; a quarantined launch (H22c) is recorded or moved, never missing.
                if (!launches.length || BigInt(p9.store.recordedCount(p9.reader.portal!)) !== total)
                    return;
                let dirty = p9Head?.take();
                // H22c: a quarantined launch's dirty mark is kept but waits; it is never acked by another launch's plan.
                if (dirty && isP9Quarantined(store.db, dirty.token)) {
                    p9Head!.defer(dirty, Date.now() + 3_600_000);
                    dirty = undefined;
                }
                const launch = launches.find(l => l.token === dirty?.token) ?? launches[launchIndex++ % launches.length]!;
                await p9.module.followHolders(launch, p9.deploymentBlock, block);
                setRuntime(store, "p9:followed-at", Date.now());
                await observeP9Lanes(p9.module, launch, block);
                const lane = idle(), wallet = lane?.wallet ?? ops.wallets.find(w => w.role === "crank")?.address as Address | undefined;
                if (!wallet)
                    return;
                const plan = await p9.module.plan(launch, wallet, block, p9.factories.candidates(launch.token));
                recordP9Plan(store, launch.token, plan.actions.flatMap(a => a.targets), Date.now(), plan.refused.map(r => r.target));
                if (dirty) {
                    if (plan.refused.length === 0)
                        p9Head!.ack(dirty);
                    else
                        p9Head!.defer(dirty, Date.now() + 30000);
                }
                log.info("p9-plan", { token: launch.token, block, actions: plan.actions.length, refused: plan.refused.length });
                if (!lane || !control.allowed("p9"))
                    return;
                for (const action of plan.actions) {
                    if (ops.holderFile && action.kind === "claimDividendsFor")
                        continue;
                    if (store.db.get("SELECT j.id FROM tx_journal j,json_each(j.targets) t WHERE j.state='pending' AND t.value=? LIMIT 1", action.targets[0]!))
                        continue;
                    const result = await lane.submit(action);
                    if (result.status === "submitted")
                        break;
                    if (result.status === "refused" && result.reason === "underfunded") {
                        defer(lane.wallet);
                        break;
                    }
                }
            } } : {}),
    }, controller.signal, log, () => process.exit(1));
}
finally {
    stopBootHeartbeat();
    for (const lane of lanes)
        lane.close();
    store.close();
}
