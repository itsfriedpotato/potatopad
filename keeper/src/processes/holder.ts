import { P8Runtime } from "../modules/p8/runtime.ts";
import { p8LiveGate } from "../modules/p8/operations.ts";
import { holderP8Tick } from "../modules/holders/p8.ts";
import { holderRescanTick } from "../modules/holders/rescan.ts";
import type { RescanTarget } from "../modules/holders/rescan.ts";
/** Separate holder service: its environment lists only holder keystores. */
import type { Address } from 'viem';
import { loadConfig } from '../core/config/index.ts';
import { Store } from '../core/store/index.ts';
import { LOGS_RANGE_CEILING, RpcPool } from '../core/rpc/pool.ts';
import { createLogger } from '../core/log/index.ts';
import { operationsConfig, checkRpcHosts, webhook } from '../core/supervisor/config.ts';
import { SendControl } from '../core/supervisor/send-control.ts';
import { heartbeat, loop, onShutdownSignals } from '../core/supervisor/index.ts';
import { alertText } from '../core/alerts/index.ts';
import { openKeystore } from '../core/signer/index.ts';
import { Lane, WalletLease } from '../core/sender/index.ts';
import { awaitLeasesFree } from '../core/sender/duplicate.ts';
import { Journal } from '../core/journal/index.ts';
import { ARC_MAX_TX_GAS, GasPlanner } from '../core/gas/index.ts';
import { raiseAlert, resolveAlert } from '../core/alerts/index.ts';
import { setRuntime } from '../core/api/observations.ts';
import { createP9Runtime } from '../modules/p9/runtime.ts';
import { settleSimulateFallbackIfServed } from '../modules/p9/simulation.ts';
import { checkHolderP9Gate, holderGateReason, holderModuleGate } from '../modules/holders/control.ts';
import { HolderRuntime, holderPolicy } from '../modules/holders/runtime.ts';
const cfg = loadConfig(), ops = operationsConfig(process.env.KEEPER_OPERATIONS_FILE ?? '');
if (!ops.holderFile)
    throw Error('holderFile required for holder process');
if (cfg.send && !ops.sendControlFile)
    throw Error('holder signing requires live send-control file');
const policy = holderPolicy(ops.holderFile), control = new SendControl(ops.sendControlFile ?? '', process.env, policy.p9), log = createLogger({ level: cfg.logLevel });
const store = Store.open(cfg.dbPath), abort = new AbortController();
const lanes: Lane[] = [];
/** B-3: every exit path releases the leases first. */
const releaseAll = () => { for (const lane of lanes) { try { lane.close(); } catch { /* store may be gone */ } } };
// Run B13 item 8: the leases are released on the signal itself, not after the loops drain (an RPC outage used to leave
// a holder's lease behind for about a minute, the TTL); a closed lane signs nothing.
onShutdownSignals(() => { abort.abort(); releaseAll(); }, log);
// Run B13 item 6: as the crank, a sending holder waits for its wallets' leases before it writes its heartbeat.
if (cfg.send && cfg.sender) {
    const wait = await awaitLeasesFree(store, log, { process: 'holder', chainId: cfg.chainId, ttlMs: cfg.sender.leaseTtlMs, signal: abort.signal,
        wallets: ops.wallets.filter(w => w.role === 'holder').map(w => w.address.toLowerCase()) });
    if (wait.aborted) { store.close(); process.exit(0); }
}
const beat = heartbeat(store, 'keeper-holder', () => { releaseAll(); process.exit(1); });
const rpc = new RpcPool({ chainId: cfg.chainId, endpoints: cfg.rpc.endpoints, timeoutMs: cfg.rpc.timeoutMs, deadlineMs: cfg.rpc.deadlineMs, logger: log });
const runtime = new HolderRuntime(store, rpc, policy);
try {
    // AF-86 (AF-24): the crank's rule, before any RPC request: a valid alert channel (webhook() refuses an invalid
    // file), or no start. The holder's alerts reach the operator only through it.
    if (!webhook(ops))
        throw Error('every keeper mode requires an alert channel (AF-24): set webhookFile in operations.json');
    // AF-26b (b): every endpoint on an official Arc host or a pinned paid-node host; refused before any request.
    checkRpcHosts(store, log, cfg.rpc.endpoints.map(e => e.url), ops);
    if (Object.keys(policy.p6p7FromBlock).length && (!cfg.modules.p6p7 || cfg.modules.p6p7.mode === 'OFF'))
        throw Error('holder P6/P7 source config requires enabled p6p7 module');
    if (policy.p9 && (!cfg.modules.p9 || cfg.modules.p9.mode === 'OFF'))
        throw Error('holder P9 config requires enabled p9 module');
    // AF-22: P9 on with the holder lane off would leave every P9 dividend push unsent: refused, loudly.
    if (checkHolderP9Gate(store, log, control, 'startup'))
        throw Error('refused: holder policy p9 true with send.json holders off (AF-22, alert holder-p9-gate-off)');
    // Run B14 item 2: the census (p8 "census" or true) needs p8.yaml's params (portal, fromBlock; any mode, OFF included: the
    // crank's C9 watcher discovers the launches the same way); the pushes (p8 true) need the module enabled, as before.
    if (policy.p8 && !cfg.modules.p8) throw Error("holder P8 requires p8.yaml (params.portal and params.fromBlock; mode OFF is enough for the census)");
    if (policy.p8Push && cfg.modules.p8!.mode === "OFF") throw Error("holder P8 requires enabled p8 module");
    const p8 = policy.p8 ? new P8Runtime(store, rpc, cfg.modules.p8!.params, log) : undefined;
    const p8Mode = policy.p8Push ? "push" : "census";
    let p8Index = 0;
    const p9 = policy.p9 ? createP9Runtime({ rpc, store, params: cfg.modules.p9!.params, wallets: ops.wallets.map(w => w.address.toLowerCase() as Address), maxGas: cfg.sender?.gas.maxGas ?? ARC_MAX_TX_GAS }) : undefined;
    await rpc.start();
    if (abort.signal.aborted)
        throw Error('holder startup stopped');
    // Run B14 item 2: p8 opens only in push mode (holderFile p8 true); census mode never plans a push, whatever send.json says.
    const moduleGate = (module: string) => holderModuleGate(control, policy, () => !!p8 && p8LiveGate(p8.config), module);
    if (cfg.send) {
        if (!cfg.sender)
            throw Error('holder send enabled without sender config');
        for (const path of cfg.sender.keystores) {
            const signer = await openKeystore(path, { file: cfg.sender.passwordFile }, { chainId: cfg.chainId, gate: () => control.allowed('holders'), chainIdOf: async () => Number(await rpc.request<string>('eth_chainId')) });
            const wallet = ops.wallets.find(w => w.address.toLowerCase() === signer.address);
            if (!wallet || wallet.role !== 'holder' || lanes.some(l => l.wallet === signer.address))
                throw Error('holder keystore must bind one unique holder inventory wallet');
            const floor = BigInt(wallet.gasFloorWei) > cfg.sender.gas.balanceFloorWei ? BigInt(wallet.gasFloorWei) : cfg.sender.gas.balanceFloorWei;
            const lane = new Lane({ store, pool: rpc, signer, gas: new GasPlanner(rpc, { ...cfg.sender.gas, balanceFloorWei: floor }), lease: new WalletLease(store, cfg.chainId, signer.address, { ttlMs: cfg.sender.leaseTtlMs }), journal: new Journal(store, cfg.chainId), gate: moduleGate, cancelGate: () => control.allowed('holders'),
                // R2-K-5: only send.json's own `false` (holders, or the row's source module: p6p7 for holder pushes) cancels.
                switchedOff: (module: string) => control.switchedOff('holders', module === 'holders' ? 'p6p7' : module),
                // RA-K-1: why the gate is closed, named in the per-nonce `module-gated` alert.
                gateReason: (module: string) => holderGateReason(control, policy.p9, () => p8 ? p8LiveGate(p8.config) : undefined, module, !!p8 && !policy.p8Push), log, options: { dropMs: cfg.sender.dropMs, confirmDepth: cfg.sender.confirmDepth }, semanticVerifiers: { ...(p9 ? { p9: p9.verifier } : {}), ...(p8 ? { p8: p8.verifier } : {}) } });
            lanes.push(lane); // B-3: registered before open(), so a failed open is released on the way out
            await lane.open();
            lane.startLeaseRenewal();
        }
    }
    const deferred = new Map<string, number>();
    // Run B16 item 6: one window of one launch's Transfer logs per tick; a failure is alerted and retried next tick.
    const rescan = async (module: 'p9' | 'p8', targets: RescanTarget[]) => {
        try {
            await holderRescanTick({ store, log, module, targets, rpc, span: Math.min(LOGS_RANGE_CEILING, Math.max(policy.scanSpan, rpc.logsRangeMax())) });
            resolveAlert(store, `holders:rescan-error:${module}`);
        } catch (error) { raiseAlert(store, log, `holders:rescan-error:${module}`, 'warn', { module, error: alertText(error) }); }
    };
    await Promise.all([
        loop('holder-scan', async () => {
            const block = await rpc.blockNumber(), result = await runtime.scan(block);
            setRuntime(store, 'holders:scan', { ...result, block, at: Date.now() });
            for (const error of result.errors)
                raiseAlert(store, log, `holders:scan:${error.source}`, 'warn', error);
            if (!result.sources && !policy.p9 && !policy.p8)
                raiseAlert(store, log, 'holders:no-sources', 'warn', { note: 'zero sources is not acceptance' });
        }, policy.intervalMs, abort.signal, log),
        loop('holder-plan', async () => {
            checkHolderP9Gate(store, log, control, 'reload');
            const block = await rpc.blockNumber(), result = await runtime.plan(block);
            setRuntime(store, 'holders:plan', { ...result, block, at: Date.now() });
            for (const error of result.errors)
                raiseAlert(store, log, `holders:read:${error.source}`, 'warn', error);
        }, policy.intervalMs, abort.signal, log),
        ...(p9 ? [loop('holder-p9', async () => {
                const wallet = ops.wallets.find(w => w.role === 'holder')?.address as Address | undefined;
                if (!wallet)
                    throw Error('P9 holder planning needs explicit holder wallet binding');
                const block = BigInt(await rpc.blockNumber());
                const result = await runtime.p9(p9.module, p9.deploymentBlock, block, wallet);
                setRuntime(store, 'holders:p9', { ...result, block: String(block), at: Date.now() });
                // Run B16 item 6: the slow per-launch rescan (a silently truncated eth_getLogs answer cannot lose a holder for good).
                await rescan('p9', p9.module.planner.store.launches().map(l => ({ token: l.token.toLowerCase() as Address, origin: Number(p9.deploymentBlock),
                    cursor: p9.module.planner.store.scan(l.token)?.block ?? null })));
                // R2-K-6: this process uses the fallback too, so it also settles it once eth_simulateV1 is served again.
                await settleSimulateFallbackIfServed(store, log, rpc);
            }, policy.intervalMs, abort.signal, log)] : []),
        // Run B13 item 3: the batched, bounded holder census of EVERY launch each tick, reported in /status p8Holders; then,
        // in push mode with the gate open, one launch's dividend plan in rotation (src/modules/holders/p8.ts).
        // Run B14 item 2: census mode (holderFile p8 "census") never plans a push, whatever send.json says.
        ...(p8 ? [loop('holder-p8', async () => {
            await holderP8Tick({ p8, store, rpc, policy, mode: p8Mode, gate: () => moduleGate('p8'), lanes, deferred, nextIndex: () => p8Index++ });
            // Run B16 item 6: the slow per-launch rescan of the census's holder sets.
            await rescan('p8', p8.db.launches().map(l => ({ token: l.token, origin: p8.config.fromBlock, cursor: p8.db.cursor('holders:' + l.token)?.block ?? null })));
        }, policy.intervalMs, abort.signal, log)] : []),
        loop('holder-send', async () => {
            // Lane isolation: one lane's fault never stops the others' ticks or dispatch.
            const ticks = await Promise.allSettled(lanes.map(l => l.tick()));
            ticks.forEach((t, i) => { if (t.status === 'rejected') log.error('lane-tick-failed', { wallet: lanes[i]!.wallet, error: alertText(t.reason) }); });
            runtime.db.reconcile();
            if (!control.allowed('holders'))
                return;
            for (const lane of lanes) {
                if (lane.halted || lane.hasPending() || (deferred.get(lane.wallet) ?? 0) > Date.now())
                    continue;
                const result = await runtime.dispatch(lane.wallet, action => lane.submit(action), p9?.module);
                if (result?.status === 'refused' && result.reason === 'underfunded')
                    deferred.set(lane.wallet, Date.now() + 30000);
            }
        }, 1000, abort.signal, log),
    ]);
}
finally {
    beat();
    releaseAll();
    store.close();
}
