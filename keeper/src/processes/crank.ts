import { checkCrankModules } from "./crank-modules.ts";
import { P8Runtime } from "../modules/p8/runtime.ts";
import { p8LanesSettling, p8LiveGate, p8SendStall, p8Snapshot, recordP8Pass } from "../modules/p8/operations.ts";
import { serviceHeartbeats } from "../core/supervisor/environment.ts";
import { reconcileP9 } from "../modules/p9/reconcile.ts";
import { HeadFollower } from "../core/follower/index.ts";
import { p9Follower } from "../modules/p9/follower.ts";
import { createP9MonitorRuntime } from "../modules/p9/monitor-runtime.ts";
import type { Address } from "viem";
import { loadConfig } from "../core/config/index.ts";
import { Store } from "../core/store/index.ts";
import { LOGS_RANGE_CEILING, RpcPool } from "../core/rpc/pool.ts";
import { createLogger, scrub } from "../core/log/index.ts";
import { operationsConfig, webhook, readConfigFile, checkRpcHosts } from "../core/supervisor/config.ts";
import { heartbeat, onShutdownSignals } from "../core/supervisor/index.ts";
import { runCrank } from "../core/supervisor/crank.ts";
import { SendControl, walletRoleSends } from "../core/supervisor/send-control.ts";
import { status, recordSnapshot } from "../core/api/status.ts";
import type { WalletSnapshot } from "../core/api/status.ts";
import { evaluateAlerts, deliverAlerts, claimDelivery, markAlertPass } from "../core/alerts/engine.ts";
import { factoryScanPacing, scanP9Factories } from "../modules/p9/factories.ts";
import { settleSimulateFallbackIfServed } from "../modules/p9/simulation.ts";
import { c9P8Source, stateC9Watch } from "../modules/p9/c9.ts";
import { isP9Quarantined } from "../modules/p9/quarantine.ts";
import { alertText, raiseAlert, resolveAlert } from "../core/alerts/index.ts";
import { ARC_MAX_TX_GAS, GasPlanner } from "../core/gas/index.ts";
import { Lane, WalletLease } from "../core/sender/index.ts";
import { awaitLeasesFree } from "../core/sender/duplicate.ts";
import type { Action, SubmitResult } from "../core/sender/index.ts";
import { Journal } from "../core/journal/index.ts";
import { openKeystore } from "../core/signer/index.ts";
import { nativeTopup, nativeTopupVerifier } from "../core/topup/index.ts";
import { GasManager } from "../core/gasmgr/manager.ts";
import { dailyBurn } from "../core/gasmgr/burn.ts";
import { routeAction } from "../core/gasmgr/routing.ts";
import { P6P7Runtime } from "../modules/p6p7/runtime.ts";
import { setRuntime, getRuntime } from "../core/api/observations.ts";
import { IN_FLIGHT } from "../core/journal/index.ts";
import { isolate, isolatedUntil, recovered } from "../modules/p9/isolation.ts";
import { observeP9Lanes, p9Snapshot, recordP9Plan } from "../modules/p9/status.ts";
import { reconcileP9Receipts } from "../modules/p9/operations.ts";
import { settleSkipRuns } from "../modules/p9/module.ts";
import { createP9Runtime } from "../modules/p9/runtime.ts";
import { addonSkipRuns } from "../modules/p9/addon.ts";
import { dispatchP9Plan } from "../modules/p9/dispatch.ts";
import { bindCaller, p9Group, P9_GROUPS } from "../modules/p9/receipts.ts";
import { pruneJournal } from "../core/store/retention.ts";
import { holderPolicy } from "../modules/holders/runtime.ts";
import { P9_RESCAN_MIN_SPAN, holderRescanAlerted, p9RescanTargets } from "../modules/holders/rescan.ts";
import { checkHolderP9Gate, dividendPushedByHolder } from "../modules/holders/control.ts";
// AF-115 (e) (R3): a config refusal (KEEPER_RPC_CAPS included) prints its scrubbed message only, never a stack or
// cause: loadConfig has registered the endpoint URLs as secrets by the time it refuses.
const { cfg, ops } = (() => {
    try { return { cfg: loadConfig(), ops: operationsConfig(process.env.KEEPER_OPERATIONS_FILE ?? "") }; }
    catch (error) {
        process.stderr.write(`keeper-crank refused to start: ${scrub(error instanceof Error ? `${error.name}: ${error.message}` : String(error))}\n`);
        process.exit(1);
    }
})();
if (cfg.send && !ops.sendControlFile)
    throw new Error("sending requires a live sendControlFile");
// Day-one D1 item 4: the crank yields P9 dividend pushes to the holder service only when the holder
// POLICY actually owns them (policy.p9), not whenever a holderFile merely exists — a holderFile scoped
// to P6/P7 (p9: false) must not silently strip P9 dividends that nothing else would then claim.
const p9DividendsByHolder = ops.holderFile ? holderPolicy(ops.holderFile).p9 : false;
const control = new SendControl(ops.sendControlFile ?? "", process.env, p9DividendsByHolder);
const log = createLogger({ level: cfg.logLevel });
const store = Store.open(cfg.dbPath), controller = new AbortController();
const lanes: Lane[] = [];
/** B-3: every exit path releases the leases first (a fatal heartbeat used to exit with them held). */
const releaseAll = () => { for (const lane of lanes) { try { lane.close(); } catch { /* store may be gone */ } } };
// Run B13 item 8: the leases are released on the signal itself, before the loops drain (a loop stuck in an RPC call
// during an outage used to hold them until the drain window ended and the TTL lapsed); a closed lane signs nothing.
onShutdownSignals(() => { controller.abort(); releaseAll(); }, log);
// Run B13 item 6: a sending crank whose wallets another live crank still leases (a redeploy overlap) waits here, before
// it writes a heartbeat or a start the health check reads; a wait past two lease TTLs is alerted as crank-duplicate.
if (cfg.send && cfg.sender) {
    const wait = await awaitLeasesFree(store, log, { process: "crank", chainId: cfg.chainId, ttlMs: cfg.sender.leaseTtlMs, signal: controller.signal,
        wallets: ops.wallets.filter(w => w.role !== "holder").map(w => w.address.toLowerCase()) });
    if (wait.aborted) { store.close(); process.exit(0); }
}
const fatal = () => { releaseAll(); process.exit(1); };
// G-4: the boot heartbeat says "boot"; /healthz is not green until runCrank says "running". Each start is
// recorded, so a crash loop that reaches its run loop between crashes is still visible (3 starts in 5 min).
setRuntime(store, "crank:starts", [...(getRuntime<number[]>(store, "crank:starts") ?? []).filter(t => Date.now() - t <= 3_600_000).slice(-9), Date.now()]);
const stopBootHeartbeat = heartbeat(store, "keeper-crank", fatal, 30_000, { phase: "boot" });
const rpc = new RpcPool({ chainId: cfg.chainId, endpoints: cfg.rpc.endpoints, timeoutMs: cfg.rpc.timeoutMs, deadlineMs: cfg.rpc.deadlineMs, logger: log });
const roles = new Map<string, string>();
// AF-86 (AF-29, AF-24): the alert channel is built first, so every startup refusal after it (a refused p9 monitor
// policy's config-invalid:p9MonitorFile included) is delivered before the crank exits (the catch below).
let hook: ReturnType<typeof webhook>;
let starting = true;
try {
    // Day-one D1 item 7: a misconfigured webhook is still refused at startup (H-1): webhook() throws and the
    // crank crash-loops, which shows on /healthz (the remaining channel). A FAILING (but valid) channel is
    // surfaced separately as alert-delivery-failing in the health check (status.ts).
    hook = webhook(ops);
    // Unsupported modules cannot silently claim that their requested work is running (AF-115 (d): shared with handoff-check).
    checkCrankModules(cfg.modules, ops);
    const p6 = cfg.modules.p6p7 && cfg.modules.p6p7.mode !== "OFF" ? new P6P7Runtime(store, rpc) : undefined;
    const p8 = cfg.modules.p8 && cfg.modules.p8.mode !== "OFF" ? new P8Runtime(store, rpc, cfg.modules.p8.params, log) : undefined;
    const p9 = cfg.modules.p9 && cfg.modules.p9.mode !== "OFF" ? createP9Runtime({ rpc, store, params: cfg.modules.p9.params, wallets: ops.wallets.map(w => w.address.toLowerCase() as Address), maxGas: cfg.sender?.gas.maxGas ?? ARC_MAX_TX_GAS, multicall: cfg.rpc.multicall as Address | null, log,
        factoryPacing: factoryScanPacing(cfg.rpc.endpoints.map(e => e.url), () => rpc.logsRangeMax()) }) : undefined;
    if (p9 && !ops.p9MonitorFile)
        throw new Error("P9 runtime requires explicit p9MonitorFile");
    // Day-one D1 item 11: a missing or invalid p9 monitor config raises config-invalid:p9MonitorFile, not a silent crash.
    // AF-29: the monitor policy is built inside the parse, so a refused policy (e.g. twapGuard venues without a band)
    // also raises config-invalid:p9MonitorFile before the crank refuses to start.
    const monitors = p9 ? readConfigFile(store, log, "p9MonitorFile", ops.p9MonitorFile!, text => createP9MonitorRuntime(p9.module, JSON.parse(text), log)) : undefined;
    // R2-K-3: the C9 watch covers Portal 8 pools whatever the P8 crank mode: with P8 OFF a read-only watcher
    // discovers its launches from the same p8.yaml params. Stated at startup and on /status (`c9`).
    const c9 = c9P8Source(cfg.modules.p8, p8, params => new P8Runtime(store, rpc, params, log));
    const p8Watch = monitors ? c9.watcher : undefined;
    stateC9Watch(store, log, Boolean(monitors), c9.source);
    const p9Head = p9 && monitors ? new HeadFollower(store, rpc, p9Follower(p9.module, monitors.monitor.policy.identityClaims, () => setRuntime(store, "p9:head-gap", Number(getRuntime(store, "p9:head-gap") ?? 0) + 1))) : undefined;
    // AF-26b (b): every endpoint on an official Arc host or a pinned paid-node host; refused before any request.
    checkRpcHosts(store, log, cfg.rpc.endpoints.map(e => e.url), ops);
    // AF-22: the holder policy owns P9 dividends but send.json leaves the holder lane off with P9 on: refused, loudly.
    if (checkHolderP9Gate(store, log, control, "startup"))
        throw new Error("refused: holder policy p9 true with send.json holders off (AF-22, alert holder-p9-gate-off)");
    // G-8, widened by AF-24 (R2 J5): every mode needs a valid alert channel, a monitor-only crank (KEEPER_SEND=0,
    // modules MONITOR) included: its alerts are its only output, and disclosure D-1 promises that Argus monitors.
    // webhook() above has already refused an invalid file (H-1); this refuses a missing one.
    if (!hook)
        throw new Error("every keeper mode requires an alert channel (AF-24): set webhookFile in operations.json");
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
                throw new Error("crank keystore must bind one unique crank/hub/addon inventory wallet");
            const floor = effectiveFloor(wallet);
            const gate = (module: string) => control.allowed(module) && walletRoleSends(wallet.role, module, { isKeeper: signer.address === p9?.addon?.keeper, hubTopups: ops.hubTopups?.enabled === true, p8Live: () => !!p8 && p8LiveGate(p8.config) });
            const lane = new Lane({ store, pool: rpc, signer, gas: new GasPlanner(rpc, { ...cfg.sender.gas, balanceFloorWei: floor }, { onSkew: (k) => raiseAlert(store, log, `gas-price-skew:${cfg.chainId}`, "warn",
                    { market: String(k.market), baseFee: String(k.baseFee), second: k.second === undefined ? null : String(k.second), used: String(k.used), note: "eth_gasPrice is far above the head base fee: the lower cross-checked price was used (K-1)" }, Date.now(), { event: true }),
                    // Day-one D1 item 11: eth_createAccessList unsupported — gas bounds degraded to padded eth_estimateGas.
                    onAccessListUnsupported: () => raiseAlert(store, log, `rpc:access-list-degraded:${cfg.chainId}`, "critical",
                    { note: "no RPC endpoint serves eth_createAccessList; gas bounds now use a padded eth_estimateGas with no EIP-2930 warm-list correction. assertExecutable still re-checks at the final gas limit. Restore an endpoint that serves eth_createAccessList." }, Date.now()) }),
                lease: new WalletLease(store, cfg.chainId, signer.address, { ttlMs: cfg.sender.leaseTtlMs }), journal: new Journal(store, cfg.chainId), gate, log,
                // KEEP-75: a cancel of a switched-off module's nonce needs only the global switch (send.json send:true, SEND=1).
                cancelGate: signGate,
                // R2-K-5: only send.json's own `false` for the row's module cancels (never a derived gate or a failed read).
                switchedOff: (module: string) => control.switchedOff(module),
                // RA-K-1: why `gate` is closed, named in the per-nonce `module-gated` alert.
                gateReason: (module: string) => control.closedReason(module) ?? (wallet.role === "hub"
                    ? (module !== "ops" ? `a hub lane sends only ops, not ${module}` : "hub top-ups are disabled (operations.json hubTopups.enabled is not true)")
                    : wallet.role === "addon" && module !== "addon" ? `an addon wallet's lane sends only the add-on's pokes, not ${module}`
                    : module === "p8" ? (!p8 ? "the P8 module is not running in this crank (p8.yaml mode OFF or absent)" : "the P8 live gate is closed: p8.yaml mode or send no longer allows sending, failover is not allowed, or its params changed since start")
                    : module === "addon" ? (!p9?.addon ? "p9.yaml has no addon block" : "only addon.keeper's lane sends the add-on's pokes")
                    : `a crank lane does not send ${module}`),
                // Run B13 item 9: p9.yaml's crankSkipRunAlert (default 5) is the run of on-chain skips before skip-run:p9:<target>.
                options: { dropMs: cfg.sender.dropMs, confirmDepth: cfg.sender.confirmDepth, ...(p9 ? { skipRunAlert: p9.crankSkipRunAlert } : {}) }, semanticVerifiers: { ops: nativeTopupVerifier, ...(p8 ? { p8: p8.verifier } : {}), ...(p9 ? { p9: p9.verifier } : {}), ...(p9?.addonVerifier ? { addon: p9.addonVerifier } : {}) },
                // Run B18 item 1: an included poke that stored nothing counts toward p9:addon-poke-skip-run:<asset>.
                ...(p9?.addon ? { skipRuns: addonSkipRuns(p9.addon.pokeSkipRunAlert) } : {}) });
            // B-3: registered before open(), so a failed open is released on the way out.
            lanes.push(lane);
            roles.set(lane.wallet, wallet.role);
            await lane.open();
            lane.startLeaseRenewal();
        }
        // Day-one D1 item 11: probe eth_createAccessList once at startup (a self no-op from a crank wallet), so
        // its absence is known and alerted before the first send — not only when a send degrades. The call
        // populates the pool's per-endpoint unsupported set; supports() then tells whether any endpoint serves it.
        const probeWallet = lanes.find(l => roles.get(l.wallet) === "crank")?.wallet;
        if (probeWallet) {
            await rpc.request("eth_createAccessList", [{ from: probeWallet, to: probeWallet, data: "0x", value: "0x0" }, "latest"]).catch(() => undefined);
            if (!rpc.supports("eth_createAccessList"))
                raiseAlert(store, log, `rpc:access-list-degraded:${cfg.chainId}`, "critical",
                    { note: "no RPC endpoint serves eth_createAccessList (probed at startup); gas bounds will use a padded eth_estimateGas with no EIP-2930 warm-list correction. Restore an endpoint that serves eth_createAccessList." }, Date.now());
            else
                resolveAlert(store, `rpc:access-list-degraded:${cfg.chainId}`);
        }
    }
    let wallets: WalletSnapshot[] = ops.wallets.map(w => ({ ...w, balanceWei: null, balanceUsd: null, floorWei: String(effectiveFloor(w)) }));
    let balancesAt = 0, launchIndex = 0, p8Index = 0, p9Pass = 0;
    // AF-86: the crank wallets whose wallet-low, wallet-underfunded or module-gated alert blocks the AF-25 preflight.
    const crankWallets = ops.wallets.filter(w => w.role === "crank").map(w => w.address);
    const journal = new Journal(store, cfg.chainId);
    const refreshBalances = async () => {
        wallets = await Promise.all(ops.wallets.map(async (w) => {
            try {
                const balance = BigInt(await rpc.request<string>("eth_getBalance", [w.address, "latest"]));
                return { ...w, balanceWei: String(balance), balanceUsd: cfg.chainId === 5042 ? Number(balance) / 1e18 : null, floorWei: String(effectiveFloor(w)) };
            }
            catch {
                return { ...w, balanceWei: null, balanceUsd: null, floorWei: String(effectiveFloor(w)) };
            }
        }));
        balancesAt = Date.now();
    };
    const deferredWallets = new Map<string, number>();
    // Run B18 item 1: the add-on's keeper lane is kept for a poke that is due, so other work cannot hold a feed past its slot.
    const eligible = (address: string) => roles.get(address) === "crank" && !p9?.addonDuty?.holdsLane(address) && (deferredWallets.get(address) ?? 0) <= Date.now() && wallets.some(w => w.address.toLowerCase() === address && w.balanceWei !== null && BigInt(w.balanceWei) >= effectiveFloor(w));
    const defer = (address: string) => { deferredWallets.set(address, Date.now() + 30000); };
    const idle = () => lanes.find(l => !l.halted && !l.hasPending() && eligible(l.wallet));
    /** C-4: every idle, eligible crank lane, rotated so no lane is always first (lane 3 sent 0 in the step-1 soak). */
    let laneRotation = 0;
    const idleLanes = () => {
        const all = lanes.filter(l => !l.halted && !l.hasPending() && eligible(l.wallet));
        const k = all.length ? laneRotation++ % all.length : 0;
        return [...all.slice(k), ...all.slice(0, k)];
    };
    /** A-1: a target whose work is pending, or included but not yet settled, is in flight. */
    const inFlight = (target: string) => store.db.get(`SELECT j.id FROM tx_journal j,json_each(j.targets) t WHERE ${IN_FLIGHT("j")} AND t.value=? LIMIT 1`, target) !== undefined;
    /** C-4: work included (and proved: review round 2, R2-2) at a block after the plan's read block was done after we read the state: never re-sent. */
    const doneAfter = (target: string, block: bigint) => store.db.get(`SELECT j.id FROM tx_journal j,json_each(j.targets) t WHERE j.state='included' AND j.receipt_status=1 AND j.verdict='proved' AND j.kind<>'cancel' AND j.block>? AND t.value=? LIMIT 1`, Number(block), target) !== undefined;
    const refused = (reason: "send-off" | "busy", detail: string): SubmitResult => ({ status: "refused", reason, detail });
    const submit = async (action: Action): Promise<SubmitResult> => {
        if (!control.allowed("p6p7") || action.module !== "p6p7")
            return refused("send-off", "module sending disabled");
        return routeAction(lanes, action, eligible, defer);
    };
    const hub = lanes.find(l => roles.get(l.wallet) === "hub");
    const gasManager = hub ? new GasManager(store, { outcome: id => hub.outcome(id), submit: (to, value, actionId) => hub.submit({ ...nativeTopup(to as Address, value), actionId }) }) : undefined;
    stopBootHeartbeat();
    // G-4: progress markers are this process's. Ones it maintains start fresh now (and go stale if never
    // rewritten); ones it does not maintain (a module since disabled) are removed, so they cannot hold
    // /healthz red forever. `crank:running-since` ends a crash loop once this crank has stayed up.
    const runningAt = Date.now();
    for (const key of ["crank:dispatch-at", "crank:rpc-ok-at", ...(p9 ? ["p9:discovered-at", "p9:planned-at"] : [])]) setRuntime(store, key, runningAt);
    if (!p9) store.db.run("DELETE FROM keeper_runtime WHERE key IN ('p9:discovered-at','p9:planned-at')");
    setRuntime(store, "crank:running-since", runningAt);
    starting = false;
    await runCrank(store, {
        head: async () => { const results = await Promise.allSettled([p6?.follow(), p9Head?.tick(await rpc.blockNumber())]); const failed = results.find(r => r.status === "rejected"); if (failed?.status === "rejected")
            throw failed.reason; },
        dirty: async () => { await p6?.dirty(); },
        tail: async () => { await p6?.scan(false); }, full: async () => { await p6?.scan(true); },
        dispatch: async () => {
            // A-5 / lane isolation: one lane's fault never stops the others' ticks or P6/P7 dispatch.
            const ticks = await Promise.allSettled(lanes.map(l => l.tick()));
            ticks.forEach((t, i) => { if (t.status === "rejected") log.error("lane-tick-failed", { wallet: lanes[i]!.wallet, error: alertText(t.reason) }); });
            setRuntime(store, "crank:lanes", { halted: lanes.filter(l => l.halted).map(l => ({ wallet: l.wallet, why: l.halted })) });
            if (Date.now() - balancesAt > 30000)
                await refreshBalances();
            await p6?.dispatch(submit);
            setRuntime(store, "crank:dispatch-at", Date.now());
        },
        observe: async () => {
            // G-4: "last successful RPC" progress marker; observations themselves are recorded even with RPC down.
            await rpc.blockNumber().then(() => setRuntime(store, "crank:rpc-ok-at", Date.now()), () => undefined);
            // Day-one D1 item 8: read the live gas price every observe pass (independent of sends) so a price
            // above the ceiling is seen even when nothing is sending; the alert then fires after a bounded time.
            const gasPriceWei = cfg.sender ? await rpc.request<string>("eth_gasPrice", []).then(p => String(BigInt(p)), () => null) : null;
            await refreshBalances(); recordSnapshot(store, { portals: [...(p6?.snapshots() ?? []), ...(p8 ? [p8Snapshot(p8)] : []), ...(p9 ? [p9Snapshot(store, p9.module)] : [])], wallets, dailyBurnUsd: await dailyBurn(store, rpc, cfg.chainId).catch(() => null),
                // Day-one D1 item 5: cost of one send at the current gas ceiling, for the wallet-low alert.
                oneSendWei: cfg.sender ? String(cfg.sender.gas.maxGas * cfg.sender.gas.maxGasPriceWei) : null,
                gasPriceWei, gasCeilingWei: cfg.sender ? String(cfg.sender.gas.maxGasPriceWei) : null }); },
        gas: async () => {
            if (gasManager && hub && ops.hubTopups?.enabled && cfg.sender) {
                await refreshBalances();
                await gasManager.tick({ hub: hub.wallet, balances: wallets, hubReserveWei: BigInt(ops.hubTopups.reserveWei), maxFeeWei: cfg.sender.gas.maxGas * cfg.sender.gas.maxGasPriceWei });
            }
        },
        alerts: async () => {
            // R2-K-6: the fallback's recovery notice in every process setup (a holder-only P9 deployment has no crank P9 pass).
            await settleSimulateFallbackIfServed(store, log, rpc).catch(error => log.warn("simulate-fallback settle failed", { error: alertText(error) }));
            checkHolderP9Gate(store, log, control, "reload");
            evaluateAlerts(store, log, status(store, serviceHeartbeats(Boolean(ops.holderFile), Boolean(ops.ledgerFile))));
            // Run B13 item 10: the pass is stamped (the api delivers in this crank's place once it goes stale) and
            // delivery is claimed, so the api's watchdog and this crank never deliver at once.
            markAlertPass(store);
            if (hook && claimDelivery(store, "keeper-crank"))
                await deliverAlerts(store, hook);
        },
        ...(p8 ? {
            p8Monitor: async () => { if (p8.db.launches().length) await p8.monitor(await rpc.blockNumber(), Date.now(), 40); },
            p8: async () => {
                const block = await rpc.blockNumber();
                const registry = await p8.discover(block);
                const launches = p8.db.launches(), known = launches.map(l => l.token);
                // AF-25: every tick is recorded for the cutover preflight (cutover-compare.ts preflight). Run B13 item 1: the
                // record carries every known launch and the one planned, so the preflight compares sets, not counts.
                const closed = !registry.complete ? "the Portal 8 registry census is not complete" : !p8LiveGate(p8.config)
                    ? "the P8 live gate is closed: p8.yaml mode CRANK, send true, failover enabled with teamDecision and floors, KEEPER_SEND=1, params unchanged since start"
                    : control.closedReason("p8");
                if (closed) { recordP8Pass(store, { live: false, reason: closed, known, planned: false, crankWallets }, Date.now(), log); return; }
                if (!launches.length) { recordP8Pass(store, { live: true, known, planned: false, crankWallets }, Date.now(), log); return; }
                const lane = idle();
                // AF-86: a tick with no lane able to send restarts the pass; run B5: unless every crank lane is busy
                // settling our own P8 send (a single-wallet host between a send and its receipt), which is progress.
                if (!lane) {
                    const settling = p8LanesSettling(store, cfg.chainId, lanes.filter(l => roles.get(l.wallet) === "crank")
                        .map(l => ({ wallet: l.wallet, halted: l.halted, eligible: eligible(l.wallet), pending: journal.pending(l.wallet) })));
                    recordP8Pass(store, { live: true, known, planned: false, ...(settling ? { settling } : { stall: "no-idle-lane" as const }), crankWallets }, Date.now(), log);
                    return;
                }
                const launch = launches[p8Index++ % launches.length]!;
                const plan = await p8.plan(launch, lane.wallet, block, "CRANK", true, "crank");
                // Run B16 item 5(a): a launch counts as planned only when a send went out or there was nothing to send;
                // every send refused or dropped (or a submit that threw) is a stall and breaks the pass window.
                const results: SubmitResult[] = [];
                let threw = true;
                try {
                    for (const action of plan.actions) {
                        const result = await lane.submit(action);
                        results.push(result);
                        if (result.status === "submitted" || result.status === "journaled-unsent") break;
                        if (result.status === "refused" && result.reason === "underfunded") { defer(lane.wallet); break; }
                    }
                    threw = false;
                } finally {
                    // Round 8 T5: a plan error (a due duty whose simulation or read failed) is a stall too.
                    const stall = p8SendStall(plan.actions.length, results, threw, plan.errors.length);
                    recordP8Pass(store, { live: true, known, planned: launch.token, ...(stall ? { stall } : {}), ...(plan.errors.length ? { planErrors: plan.errors } : {}), crankWallets }, Date.now(), log);
                }
            },
        } : {}),
        // R2-K-3: read-only Portal 8 discovery for the C9 watch (P8 module OFF): no escrow reads, plans or sends.
        ...(p8Watch ? { p8: async () => { await p8Watch.discover(await rpc.blockNumber()); } } : {}),
        ...(p9 && p9Head ? { p9Reconcile: async () => { await reconcileP9(p9.module, p9Head, BigInt(await rpc.blockNumber())); } } : {}),
        ...(monitors ? { p9Identity: { intervalMs: monitors.identityPollMs, run: async () => { await monitors.runner.identity(BigInt(await rpc.blockNumber())); } }, p9Monitor: async () => { await monitors.runner.pass(BigInt(await rpc.blockNumber())); } } : {}),
        // Factory discovery only feeds markPool candidates: a refused window must not stop planning. Run B16 item 2: its
        // own loop (one cursor per factory, paced by the endpoint's rules), so the official host's 1 s spacing never
        // holds up a plan.
        ...(p9?.addonDuty ? { p9Addon: async () => {
                const duty = p9.addonDuty!;
                const keeperLane = lanes.find(l => l.wallet === duty.config.keeper && !l.halted), open = Boolean(keeperLane) && control.allowed("addon");
                duty.keyMissing = () => control.allowed("addon") && !lanes.some(l => l.wallet === duty.config.keeper);
                if (duty.waiting()) return;
                const block = BigInt(await rpc.blockNumber()), pending = keeperLane?.hasPending() ?? false;
                await duty.tick(block, BigInt((await p9.module.header(block)).timestamp), {
                    lane: open && !pending ? { wallet: keeperLane!.wallet, submit: (a: Action) => keeperLane!.submit(a) } : undefined, busy: open && pending,
                    isPending: inFlight, skip: a => doneAfter(a.targets[0]!, block) });
            } } : {}),
        ...(p9 ? { p9Factories: async () => { await scanP9Factories(store, log, p9.factories, BigInt(await rpc.blockNumber())); } } : {}),
        // Round 8 T7: the crank owns Portal 9 dividends (no holderFile, or p9 false), so it also runs the slow holder rescan
        // the holder service runs when it owns them (run B16 item 6): one window of one launch's Transfer logs a second.
        ...(p9 && !p9DividendsByHolder ? { p9HolderRescan: async () => {
                await holderRescanAlerted({ store, log, module: "p9", targets: p9RescanTargets(p9.module.planner.store, p9.deploymentBlock), rpc,
                    span: Math.min(LOGS_RANGE_CEILING, Math.max(P9_RESCAN_MIN_SPAN, rpc.logsRangeMax())) });
            } } : {}),
        ...(p9 ? { p9: async () => {
                await reconcileP9Receipts(store, p9.module);
                const block = BigInt(await rpc.blockNumber());
                await p9.module.discover(block);
                // H22c: a clear that cannot be read stays pending; it never stops P9 for every launch.
                await p9.module.applyQuarantineClears(block).then(
                    () => store.db.run("UPDATE alerts SET state='resolved' WHERE key='registry-quarantine-clear:p9' AND state='firing'"),
                    error => raiseAlert(store, log, "registry-quarantine-clear:p9", "warn", { error: alertText(error) }));
                // Day-one D1 item 6: eth_simulateV1 is needed for every plan and final-gas preflight. When no endpoint serves
                // it (-32601 everywhere) P9 does not halt: the P9 simulator falls back to eth_call per call (spec §8.4).
                // DR-K-13 / R2-K-6 (M, 2026-10-13, decision 2): each fallback USE raises the critical rpc:simulate-fallback
                // (P9Simulator → markSimulateFallback), paged at the first use and hourly while uses continue; nothing is
                // raised here without a use. The way back (served again, unused for 5 min) is settled in the alerts job.
                await settleSimulateFallbackIfServed(store, log, rpc);
                // Day-one D1 item 6: an endpoint that answers eth_simulateV1 with an error OTHER than -32601
                // reports caps.simulate "unknown" and otherwise only produces per-launch plan errors. Surface it
                // once as a top-level alert instead of a silent per-launch warn.
                const simErr = rpc.snapshot().filter(e => e.state === "active" && e.caps.simulate === "unknown");
                if (simErr.length)
                    raiseAlert(store, log, "rpc:simulate-error", "warn", { endpoints: simErr.map(e => ({ endpoint: e.endpoint, state: e.state })),
                        note: "an endpoint answered eth_simulateV1 with an error other than method-not-found; P9 simulations through it fail. Check its eth_simulateV1 support." });
                else
                    resolveAlert(store, "rpc:simulate-error");
                const launches = p9.store.launches();
                setRuntime(store, "p9:head", Number(block));
                setRuntime(store, "p9:discovered-at", Date.now());
                // O-9 (step 3b): discovery already read launchCount at this block; it is not read twice.
                const total = p9.module.lastDiscovery?.block === block ? p9.module.lastDiscovery.total : await p9.reader.call<bigint>("Portal", p9.reader.portal!, "launchCount", [], block);
                setRuntime(store, "p9:registry-expected", Number(total));
                // Completeness counts recorded positions; a quarantined launch (H22c) is recorded or moved, never missing.
                if (BigInt(p9.store.recordedCount(p9.reader.portal!)) !== total)
                    return;
                // G-4: a complete registry with nothing launched yet is P9 doing its work.
                if (!launches.length) {
                    setRuntime(store, "p9:planned-at", Date.now());
                    return;
                }
                // O-6 (step 3b): with sending on and every crank lane busy, nothing planned now could be sent: skip the
                // plan (its reads) and leave the dirty marks where they are. Monitor-only keepers keep planning for /status.
                const sendingP9 = control.allowed("p9") && lanes.some(l => roles.get(l.wallet) === "crank");
                const lanesNow = sendingP9 ? idleLanes() : [];
                if (sendingP9 && lanesNow.length === 0)
                    return;
                // C-2: every 4th pass is a round-robin pass, so dirty marks can never take every pass.
                let dirty = ++p9Pass % 4 === 0 ? undefined : p9Head?.take();
                // H22c: a quarantined launch's dirty mark is kept but waits; it is never acked by another launch's plan.
                if (dirty && isP9Quarantined(store.db, dirty.token)) {
                    p9Head!.defer(dirty, Date.now() + 3_600_000);
                    dirty = undefined;
                }
                // C-1: an isolated launch's mark waits for its retry time.
                const held = dirty && isolatedUntil(store, dirty.token);
                if (dirty && held) {
                    p9Head!.defer(dirty, held.retryAt);
                    dirty = undefined;
                }
                let launch = launches.find(l => l.token === dirty?.token);
                // The round robin always advances, past quarantined and isolated launches.
                for (let i = 0; !launch && i < launches.length; i++) {
                    const next = launches[launchIndex++ % launches.length]!;
                    if (!isP9Quarantined(store.db, next.token) && !isolatedUntil(store, next.token)) launch = next;
                }
                if (!launch)
                    return;
                const wallet = lanesNow[0]?.wallet ?? ops.wallets.find(w => w.role === "crank")?.address as Address | undefined;
                let plan: Awaited<ReturnType<typeof p9.module.plan>>;
                try {
                    await p9.module.followHolders(launch, p9.deploymentBlock, block);
                    setRuntime(store, "p9:followed-at", Date.now());
                    // O-4/O-7 (step 3b): the lane observation runs alongside the plan, so its escrow reads share the plan's
                    // batched requests (and its laneBudget reads are answered once per block).
                    const observed = observeP9Lanes(p9.module, launch, block);
                    if (!wallet) {
                        await observed;
                        return;
                    }
                    [, plan] = await Promise.all([observed, p9.module.plan(launch, wallet, block, p9.factories.candidates(launch.token))]);
                }
                catch (error) {
                    // C-1/C-7: this launch alone is isolated with backoff and an alert; RPC unavailability rethrows.
                    isolate(store, log, launch.token, error);
                    if (dirty)
                        p9Head!.backoff(dirty);
                    return;
                }
                recovered(store, log, launch.token);
                // G-4: the "last completed plan" marker; stale if every launch is isolated or the registry never completes.
                setRuntime(store, "p9:planned-at", Date.now());
                recordP9Plan(store, launch.token, plan.actions.flatMap(a => a.targets), Date.now(), plan.refused.map(r => r.target));
                // Round 8 T8: a skip run whose work this completed plan no longer has ends here, not only on a proved send.
                settleSkipRuns(p9.module.planner.store, launch.token, plan, plan.block, inFlight);
                log.info("p9-plan", { token: launch.token, block, actions: plan.actions.length, refused: plan.refused.length });
                // C-4: one action per idle lane, targets claimed before any await, in-flight and already-done work skipped.
                let unsent: string[] = [];
                if (lanesNow.length > 0) {
                    const out = await dispatchP9Plan({
                        actions: plan.actions.filter(a => !dividendPushedByHolder(p9DividendsByHolder, a.kind)),
                        lanes: lanesNow.map(l => ({ wallet: l.wallet, submit: (a: Action) => l.submit(a) })),
                        isPending: inFlight,
                        skip: a => doneAfter(a.targets[0]!, plan.block),
                        // Review round 1: R1 claims are proven for the lane that sends them; R2 grouped work goes one at a time.
                        bind: (a, w) => bindCaller(a, w),
                        group: p9Group,
                        groupPending: g => {
                            const [name, token] = g.split(":"), kinds = P9_GROUPS[name!] ?? [];
                            return store.db.get(`SELECT j.id FROM tx_journal j,json_each(j.targets) t WHERE ${IN_FLIGHT("j")} AND j.module='p9' AND j.kind IN (SELECT value FROM json_each(?))${token ? " AND lower(t.value) LIKE ? || ':%'" : ""} LIMIT 1`,
                                JSON.stringify(kinds), ...(token ? [token] : [])) !== undefined;
                        },
                    });
                    for (const w of out.underfunded) defer(w);
                    unsent = out.unsent;
                    if (out.submitted.length || out.refused.length)
                        log.info("p9-dispatch", { token: launch.token, submitted: out.submitted, unsent: out.unsent.length, refused: out.refused.slice(0, 5) });
                }
                if (dirty) {
                    if (plan.refused.length === 0 && unsent.length === 0) {
                        p9Head!.ack(dirty);
                        store.db.run("UPDATE alerts SET state='resolved',resolved_at=? WHERE key=? AND state='firing'", Date.now(), `p9:refusing:${dirty.token}`);
                    }
                    else if (plan.refused.length === 0) {
                        // C-4: planned work left unsent this pass (more actions than idle lanes, or an action refused at
                        // the lane): the mark is kept and is due again at once, ordered behind marks that waited longer.
                        p9Head!.defer(dirty, Date.now());
                    }
                    else {
                        // C-2: a launch refused again and again backs off (30 s → 10 min) and alerts after 5 in a row.
                        const fails = p9Head!.backoff(dirty);
                        if (fails >= 5)
                            raiseAlert(store, log, `p9:refusing:${dirty.token}`, "warn", { token: dirty.token, fails, refused: plan.refused.slice(0, 5) });
                    }
                }
            } } : {}),
        // D-6 (step 3b): unmeasured capabilities (a 429 burst during the startup probe) are re-measured, not kept until a restart.
        reprobe: async () => { await rpc.reprobeIncomplete(); },
        // F-1/F-2 (step 3b): settled history past the window is pruned in batches (archived first if KEEPER_ARCHIVE_DIR).
        retention: async () => {
            const r = pruneJournal(store, { windowMs: cfg.retentionDays * 86_400_000, ...(cfg.archiveDir ? { archiveDir: cfg.archiveDir } : {}) });
            setRuntime(store, "retention:last", { ...r, at: Date.now(), windowDays: cfg.retentionDays });
            if (r.rows || r.alerts || r.targetHistory) log.info("retention", { ...r, windowDays: cfg.retentionDays });
        },
    }, controller.signal, log, fatal, rpc);
}
catch (error) {
    // AF-86: a startup refusal's alerts (config-invalid:*, holder-p9-gate-off, …) go out before the crank exits.
    if (starting && hook) await deliverAlerts(store, hook).catch(e => log.warn("startup alert delivery failed", { error: alertText(e) }));
    throw error;
}
finally {
    stopBootHeartbeat();
    releaseAll();
    store.close();
}
