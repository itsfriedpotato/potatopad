/** Local Anvil rehearsal only. Public default test account; no supplied keys. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAddress, zeroAddress } from 'viem';
import type { Address } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { RpcPool } from '../src/core/rpc/pool.ts';
import { fetchTransport } from '../src/core/rpc/transport.ts';
import type { Transport } from '../src/core/rpc/transport.ts';
import { Signer } from '../src/core/signer/index.ts';
import type { UnsignedTx } from '../src/core/signer/index.ts';
import { Secret, nullLogger } from '../src/core/log/index.ts';
import { Lane, WalletLease } from '../src/core/sender/index.ts';
import type { Action } from '../src/core/sender/index.ts';
import { Journal } from '../src/core/journal/index.ts';
import { ARC_MAX_TX_GAS, GasPlanner } from '../src/core/gas/index.ts';
import { createP9Runtime } from '../src/modules/p9/runtime.ts';
import type { LaunchedArgs } from '../src/modules/p9/read.ts';
import { reconcileP9Receipts } from '../src/modules/p9/operations.ts';
import { createP9Verifier } from '../src/modules/p9/simulation.ts';
export const REHEARSAL_KEEPER = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266' as Address;
// Anvil public default account0, never a user-supplied credential.
const PUBLIC_ANVIL_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
export function localUrl(value: string) {
    if (!/^http:\/\/127\.0\.0\.1:[0-9]+\/?$/.test(value))
        throw Error('explicit http://127.0.0.1:port required');
    const url = new URL(value);
    if (!url.port || Number(url.port) < 1 || Number(url.port) > 65535)
        throw Error('invalid local port');
    return url.href;
}
/** All wire traffic uses one immutable loopback destination, with redirect:error.
 * Identity is remeasured before every signature and every raw broadcast, including retries. */
export class LocalAnvil {
    readonly url: string;
    readonly wire: Transport;
    constructor(url: string, wire: Transport = fetchTransport) { this.url = localUrl(url); this.wire = wire; }
    private async requestRaw<T>(method: string, params: unknown[] = []): Promise<T> {
        const response = await this.wire(this.url, JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), 30000);
        if (response.status !== 200)
            throw Error('local RPC HTTP failure');
        const data = JSON.parse(response.body);
        if (data.error || !Object.hasOwn(data, 'result'))
            throw Error(`local RPC refused ${method}`);
        return data.result as T;
    }
    async guard() {
        const client = await this.requestRaw<string>('web3_clientVersion');
        const chain = await this.requestRaw<string>('eth_chainId');
        if (typeof client !== 'string' || !client.toLowerCase().startsWith('anvil/') || chain !== '0x13b2')
            throw Error('local Anvil chain5042 required');
        return { client, chainId: 5042 };
    }
    readonly transport: Transport = async (url, body, timeout) => {
        if (localUrl(url) !== this.url)
            throw Error('rehearsal endpoint changed');
        const payload = JSON.parse(body), requests = Array.isArray(payload) ? payload : [payload];
        const reads = new Set(['web3_clientVersion', 'eth_chainId', 'eth_blockNumber', 'eth_getBlockByNumber', 'eth_getCode', 'eth_getBalance', 'eth_getLogs', 'eth_call', 'eth_simulateV1', 'eth_getTransactionCount', 'eth_getTransactionReceipt', 'eth_getTransactionByHash', 'eth_estimateGas', 'eth_createAccessList', 'eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_feeHistory']);
        for (const r of requests) {
            if (r.method === 'eth_sendRawTransaction')
                await this.guard();
            else if (!reads.has(r.method))
                throw Error('unsupported rehearsal RPC method');
        }
        return this.wire(this.url, body, timeout);
    };
    async mine(blocks: number) {
        if (!Number.isSafeInteger(blocks) || blocks < 1 || blocks > 20)
            throw Error('local mining bound1..20');
        await this.guard();
        return this.requestRaw('anvil_mine', ['0x' + blocks.toString(16), '0x1']);
    }
}
class LocalSigner extends Signer {
    readonly local: LocalAnvil;
    constructor(local: LocalAnvil) {
        super(new Secret(PUBLIC_ANVIL_KEY), { chainId: 5042, gate: () => true, chainIdOf: async () => { await local.guard(); return 5042; } });
        this.local = local;
    }
    override async sign(tx: UnsignedTx, gate: () => boolean = () => true) { const observed = await this.local.guard(); console.log(JSON.stringify({ rehearsalSignatureGuard: observed, localOnly: true })); return super.sign(tx, gate); }
}
const addr = (v: unknown): Address => {
    if (typeof v !== 'string' || !isAddress(v) || v.toLowerCase() === zeroAddress)
        throw Error('missing rehearsal address');
    return v.toLowerCase() as Address;
};
export function deploymentBindings(config: any, predicted: any, deploymentBlock: string) {
    if (config.chainId !== 5042 || predicted.chainId !== 5042 || !/^(0|[1-9][0-9]*)$/.test(deploymentBlock))
        throw Error('invalid rehearsal chain/block');
    const safe = addr(config.addresses?.safe);
    if (safe === REHEARSAL_KEEPER || addr(config.addresses?.keeper) !== REHEARSAL_KEEPER || addr(predicted.safe) !== safe)
        throw Error('stale predicted artifacts or wrong rehearsal actors');
    // Lane removal + vesting vault V5 (contracts dfbe2b19): there is no lockVault input; the vesting vault is a line
    // contract (`line.VestingVault`). A config or predicted file that still names `lockVault` predates V5: refuse it.
    if (config.addresses?.lockVault !== undefined || predicted.lockVault !== undefined)
        throw Error('stale predicted artifacts: lockVault is pre-V5 (the vesting vault is line.VestingVault)');
    const vault = addr(predicted.line?.VestingVault);
    if (vault === safe || vault === REHEARSAL_KEEPER)
        throw Error('stale predicted artifacts or wrong rehearsal actors');
    // The canary population is the deploy config's: one launch per quote admitted at deploy, plus one per basket. Run
    // B16b item 3: the deploy config (contracts `docs/portal9/deploy/portal9-deploy-config.json` at 3dbde45b, contracts
    // run A17; M's rulings of 2026-10-25 and 2026-10-27) admits five quotes at deploy (USDC, EURC, cirBTC, XAUM, ARGUS;
    // WETH and GBPA have admitAtDeploy false and are admitted later by the Safe) plus two baskets: seven launches; nine
    // once both are admitted. No name or count is hard-coded here: the quotes are the config's quoteOrder filtered by
    // admitAtDeploy, and the expected count is this binding's `quotes.length + baskets.length`, whatever the config says.
    if (!Array.isArray(config.quoteOrder) || !Array.isArray(config.baskets))
        throw Error('config needs quoteOrder and baskets');
    const quoteNames = config.quoteOrder.filter((q: string) => config.quotes?.[q]?.admitAtDeploy);
    if (!quoteNames.length || !config.baskets.length || new Set(quoteNames).size !== quoteNames.length)
        throw Error('expected at least one admitted quote and one basket, each named once');
    const quotes: Address[] = quoteNames.map((q: string) => addr(config.quotes[q].address));
    const baskets: Address[][] = config.baskets.map((b: any) => (Array.isArray(b?.constituentAddresses) ? b.constituentAddresses : []).map(addr).sort());
    if (new Set(quotes).size !== quotes.length || baskets.some(x => x.length < 2 || new Set(x).size !== x.length) || new Set(baskets.map(x => x.join(':'))).size !== baskets.length)
        throw Error('duplicate/invalid quote population');
    const line = predicted.line;
    return { safe, quotes, baskets, expectedLaunches: quotes.length + baskets.length, params: { portal: addr(predicted.portal?.address), executor: addr(line?.LaneExecutor), router: addr(line?.FeeRouter), creatorRegistry: addr(line?.CreatorRegistry), desk: addr(line?.TakeoverDesk), lineControl: addr(line?.LineControl), quoteRegistry: addr(line?.QuoteRegistry), deploymentBlock, floorRaw: Object.fromEntries(quotes.map(q => [q, '1'])) as Record<string, string> } };
}
/** The environment variable `tools/portal9-rehearsal` exports with the manifest's path (contracts run A12). */
export const CANARY_MANIFEST_ENV = 'PORTAL9_CANARY_MANIFEST';
/**
 * Run B12 item 4 (contracts run A12): the canary manifest `tools/portal9-deploy bundle` writes at deploy step 12.2,
 * `portal9-canary-manifest<variant>.json`, beside the predicted file and named like it (`.anvil` in a rehearsal). It
 * holds the canary set actually built: a quote skipped with `--skip-unpriced` or a canary dropped later
 * (`canary-manifest --drop`) is not in it, so the launches to expect are its `canaries`, not the config's admitted
 * quotes and baskets. The path: an explicit argument, else `PORTAL9_CANARY_MANIFEST` (the rehearsal tool exports it),
 * else the sibling of the predicted file. A named manifest that is missing refuses; a missing sibling means "none"
 * (the driver then falls back to the config, `configPopulation`).
 */
export function canaryManifestPath(predicted: string, explicit?: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
    const named = explicit ?? env[CANARY_MANIFEST_ENV];
    if (named !== undefined) {
        if (!named || !existsSync(named))
            throw Error(`canary manifest named but missing: ${named}`);
        return resolve(named);
    }
    const m = /^portal9-predicted-addresses((?:\.[a-z0-9]+)?)\.json$/.exec(basename(predicted));
    if (!m)
        return undefined;
    const sibling = join(dirname(resolve(predicted)), `portal9-canary-manifest${m[1]}.json`);
    return existsSync(sibling) ? sibling : undefined;
}
export interface CanaryPopulation {
    source: 'manifest' | 'config';
    /** One simple-quote launch per address, and one basket launch per sorted constituent set. */
    quotes: Address[];
    baskets: Address[][];
    /** Manifest only: the basket canary's quote (the basket token) by its constituent key, checked on chain. */
    basketQuotes?: Record<string, Address>;
    /** Manifest only: the canaries' tokens (`Portal.predictToken(Safe, salt, …)`, so they name this Portal and Safe). */
    tokens?: Address[];
    expectedLaunches: number;
    canaries: string[];
    skipped: string[];
    dropped: string[];
    /** Manifest only (run B17): the Safe nonce plan as the manifest states it, never derived from a count. */
    safeNonces?: SafeNoncePlan;
}
export interface SafeNoncePlan {
    safeNonceAtBuild: number;
    canaries: { name: string; safeTxNonce: number }[];
    /** A dropped canary's nonce, consumed by a Safe rejection (contracts run A21, T1). */
    rejections: { name: string; safeTxNonce: number; file: string }[];
    /** The Safe's nonce() once the canaries' block (canaries and rejections) has executed. */
    nonceAfterCanaries: number;
    claimsFile: string;
    fund?: { safeTxNonce: number; nonceAfter: number };
    claims?: { safeTxNonce: number; nonceAfter: number };
    unpause?: { safeTxNonce: number; nonceAfter: number };
    dexFactory?: { safeTxNonce: number; nonceAfter: number };
    priceVenue?: { safeTxNonce: number; nonceAfter: number };
}
type Bindings = ReturnType<typeof deploymentBindings>;
/** No manifest: one launch per quote admitted at deploy and per basket, as the config says. */
export function configPopulation(bindings: Bindings, config: any): CanaryPopulation {
    const canaries = [...config.quoteOrder.filter((q: string) => config.quotes[q]?.admitAtDeploy), ...config.baskets.map((b: any, i: number) => typeof b?.symbol === 'string' ? b.symbol : `basket${i}`)];
    return { source: 'config', quotes: bindings.quotes, baskets: bindings.baskets, expectedLaunches: bindings.expectedLaunches, canaries, skipped: [], dropped: [] };
}
const isNonce = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
/**
 * The manifest's format is `tools/portal9-deploy`'s (`canary_manifest`, `nonce_plan`, `drop_canary`, `load_manifest` on
 * the contracts branch): `canaries[]` rows `{ name, kind, quote, token, file, safeTxNonce, nonceAfter }` with Safe tx
 * nonces from `safeNonceAtBuild`, then `fund`, `claims`, `unpause` and (contracts run A21) `dexFactory` (12.11a) and
 * `priceVenue` (12.11b) continuing the plan; `skipped[]` `{ name, quote, reason }`; `dropped[]` a canary row plus
 * `reason` and `droppedSafeTxNonce`; since run A21 (T1) `rejections[]`, the Safe rejection at each dropped canary's own
 * nonce (no later nonce moves, so the canaries' nonces have a gap exactly there), and `superseded[]`, the claims file
 * the rebuilt one replaced at the same nonce; `counts` when written by the tool. The manifest carries no chain id or Safe (checked when a later writer adds `chainId` / `safe`); it is tied
 * to this deployment by its quotes (each canary's or skipped quote's address must be the config's for that name,
 * and only a quote admitted here or a basket of this config may appear) and, on chain, by its tokens.
 */
export function manifestPopulation(bindings: Bindings, config: any, manifest: any): CanaryPopulation {
    const fail = (why: string): never => { throw Error(`canary manifest refused: ${why}`); };
    const maddr = (v: unknown, what: string): Address => {
        if (typeof v !== 'string' || !isAddress(v) || v.toLowerCase() === zeroAddress)
            fail(`${what} is not an address`);
        return (v as string).toLowerCase() as Address;
    };
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
        fail('not an object');
    for (const k of ['canaries', 'skipped', 'dropped', 'fund', 'claims', 'unpause', 'safeNonceAtBuild'])
        if (!Object.hasOwn(manifest, k))
            fail(`no \`${k}\``);
    if (!Array.isArray(manifest.canaries) || !Array.isArray(manifest.skipped) || !Array.isArray(manifest.dropped))
        fail('canaries, skipped and dropped must be lists');
    if (!isNonce(manifest.safeNonceAtBuild))
        fail('safeNonceAtBuild is not a Safe nonce');
    if (manifest.chainId !== undefined && manifest.chainId !== 5042)
        fail(`chainId ${JSON.stringify(manifest.chainId)} is not the rehearsal chain 5042`);
    if (manifest.safe !== undefined && maddr(manifest.safe, 'safe') !== bindings.safe)
        fail(`safe ${manifest.safe} is not the bindings' Safe ${bindings.safe}`);
    const admitted = new Map<string, Address>();
    for (const q of config.quoteOrder as string[])
        if (config.quotes[q]?.admitAtDeploy)
            admitted.set(q, addr(config.quotes[q].address));
    const basketParts = new Map<string, Address[]>();
    (config.baskets as any[]).forEach((b, i) => {
        if (typeof b?.symbol !== 'string' || !b.symbol || basketParts.has(b.symbol))
            fail('the config\'s baskets need distinct symbols to be matched by name');
        basketParts.set(b.symbol, bindings.baskets[i]!);
    });
    const seen = new Set<string>();
    const named = (row: any, list: string) => {
        if (!row || typeof row.name !== 'string' || !row.name)
            fail(`a ${list} row has no name`);
        if (seen.has(row.name))
            fail(`${row.name} is listed twice`);
        seen.add(row.name);
        return row.name as string;
    };
    const kindOf = (row: any, n: string): 'quote' | 'basket' => {
        const q = maddr(row.quote, `${n}'s quote`);
        if (admitted.has(n)) {
            if (admitted.get(n) !== q)
                fail(`${n}'s quote ${row.quote} is not this config's ${admitted.get(n)} (another chain or config?)`);
            return 'quote';
        }
        if (basketParts.has(n))
            return 'basket';
        return fail(`${n} is neither a quote admitted at deploy nor a basket of this config`);
    };
    const quotes: Address[] = [], baskets: Address[][] = [], tokens: Address[] = [], canaries: string[] = [], basketQuotes: Record<string, Address> = {};
    const first = manifest.safeNonceAtBuild as number;
    const canaryRows: { name: string; safeTxNonce: number; nonceAfter: number }[] = [];
    for (const row of manifest.canaries) {
        const n = named(row, 'canaries'), kind = kindOf(row, n);
        if (row.kind !== kind)
            fail(`${n} is a ${kind} here, the manifest says ${JSON.stringify(row.kind)}`);
        if (typeof row.file !== 'string' || !new RegExp(`^portal9-safe-bundle-canary-${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.[a-z0-9]+)?\\.json$`).test(row.file))
            fail(`${n}'s file ${JSON.stringify(row.file)} is not its canary bundle`);
        if (!isNonce(row.safeTxNonce) || row.nonceAfter !== row.safeTxNonce + 1)
            fail(`${n}'s Safe tx nonce ${row.safeTxNonce} -> ${row.nonceAfter} breaks the plan from ${first}`);
        canaryRows.push({ name: n, safeTxNonce: row.safeTxNonce, nonceAfter: row.nonceAfter });
        const token = maddr(row.token, `${n}'s token`);
        if (tokens.includes(token))
            fail(`token ${token} twice`);
        tokens.push(token);
        canaries.push(n);
        if (kind === 'quote')
            quotes.push(admitted.get(n)!);
        else {
            const parts = basketParts.get(n)!;
            baskets.push(parts);
            basketQuotes[parts.join(':')] = maddr(row.quote, `${n}'s quote`);
        }
    }
    if (!canaries.length)
        fail('no canary (the tool refuses to drop the last one)');
    const skipped: string[] = [], dropped: string[] = [];
    for (const row of manifest.skipped) {
        const n = named(row, 'skipped');
        kindOf(row, n);
        if (typeof row.reason !== 'string' || !row.reason)
            fail(`${n} skipped without a reason`);
        skipped.push(n);
    }
    const droppedAt = new Map<string, number>();
    for (const row of manifest.dropped) {
        const n = named(row, 'dropped');
        kindOf(row, n);
        maddr(row.token, `${n}'s token`);
        if (typeof row.reason !== 'string' || !row.reason || !isNonce(row.droppedSafeTxNonce))
            fail(`${n} dropped without a reason and its droppedSafeTxNonce`);
        dropped.push(n);
        droppedAt.set(n, row.droppedSafeTxNonce);
    }
    // Run B17 (AF-369; contracts run A21, T1): a drop moves no nonce. The dropped canary's own Safe tx nonce is consumed
    // by a Safe rejection (`rejections[]` `{ name, safeTxNonce, nonceAfter, file }`), so the canaries' nonces may have
    // gaps, and every gap must be exactly a rejection of a canary listed in `dropped` at its `droppedSafeTxNonce`. Any
    // other gap, a rejection without its dropped canary, or a dropped canary without its rejection (the pre-A21 drop,
    // which shifted every later nonce while the signed fund batch kept its own) is refused.
    if (manifest.rejections !== undefined && !Array.isArray(manifest.rejections))
        fail('rejections must be a list');
    const rejections: { name: string; safeTxNonce: number; nonceAfter: number; file: string }[] = [];
    for (const r of (manifest.rejections ?? []) as any[]) {
        if (!r || typeof r.name !== 'string' || !r.name)
            fail('a rejections row has no name');
        if (!isNonce(r.safeTxNonce) || r.nonceAfter !== r.safeTxNonce + 1)
            fail(`the rejection of ${r.name}: Safe tx nonce ${r.safeTxNonce} -> ${r.nonceAfter} is not one Safe transaction`);
        if (typeof r.file !== 'string' || !r.file)
            fail(`the rejection of ${r.name} names no file`);
        if (!droppedAt.has(r.name))
            fail(`the rejection at Safe tx nonce ${r.safeTxNonce} names ${r.name}, which is not a dropped canary (only a dropped canary's nonce is rejected)`);
        if (droppedAt.get(r.name) !== r.safeTxNonce)
            fail(`the rejection of ${r.name} is at Safe tx nonce ${r.safeTxNonce}, but ${r.name} was dropped at ${droppedAt.get(r.name)}`);
        if (rejections.some(x => x.name === r.name))
            fail(`${r.name} has two rejections`);
        rejections.push({ name: r.name, safeTxNonce: r.safeTxNonce, nonceAfter: r.nonceAfter, file: r.file });
    }
    for (const [n, at] of droppedAt)
        if (!rejections.some(r => r.name === n))
            fail(`${n} was dropped at Safe tx nonce ${at} but no rejection consumes that nonce (a drop before contracts run A21 shifted the later nonces; redo it with \`canary-manifest --drop\`)`);
    // The canaries' block: from safeNonceAtBuild, each nonce once, either the next canary in the 12.3 order or a dropped
    // canary's rejection. Nothing here counts canaries: every nonce below is the manifest's own, checked against the slot.
    let nonce = first;
    const pending = new Map(rejections.map(r => [r.safeTxNonce, r]));
    const takeRejections = () => { while (pending.has(nonce)) { pending.delete(nonce); nonce++; } };
    for (const c of canaryRows) {
        takeRejections();
        if (c.safeTxNonce !== nonce)
            fail(`${c.name}'s Safe tx nonce ${c.safeTxNonce} -> ${c.nonceAfter} breaks the plan from ${first}: nonce ${nonce} is neither the next canary nor a dropped canary's rejection (rejections at ${JSON.stringify(rejections.map(r => r.safeTxNonce))})`);
        nonce++;
    }
    takeRejections();
    for (const r of pending.values())
        fail(`the rejection of ${r.name} at Safe tx nonce ${r.safeTxNonce} is not in the canaries' block ${first}..${nonce - 1}`);
    const canaryNonceAfter = nonce;
    // Then fund, claims, unpause and, since contracts run A21 (R1), 12.11a (`dexFactory`) and 12.11b (`priceVenue`),
    // each one Safe transaction at the next nonce. A manifest written before A21 has no dexFactory / priceVenue.
    const plan: Record<string, { safeTxNonce: number; nonceAfter: number }> = {};
    const later: [string, string][] = [['fund', 'fund'], ['claims', 'claims'], ['unpause', 'unpause'], ['dexFactory', '12.11a'], ['priceVenue', '12.11b']];
    for (const [k, step] of later) {
        const x = manifest[k];
        if (x === undefined && (k === 'dexFactory' || k === 'priceVenue'))
            continue;
        if (!x || typeof x !== 'object' || !isNonce(x.safeTxNonce) || x.nonceAfter !== x.safeTxNonce + 1 || x.safeTxNonce !== nonce)
            fail(`fund, claims and unpause nonces do not follow the canaries: ${k} (${step}) is at Safe tx nonce ${x?.safeTxNonce} -> ${x?.nonceAfter}, the plan's next is ${nonce} -> ${nonce + 1}`);
        if ((k === 'dexFactory' || k === 'priceVenue') && x.step !== undefined && x.step !== step)
            fail(`${k}'s step is ${JSON.stringify(x.step)}, not ${step}`);
        plan[k] = { safeTxNonce: x.safeTxNonce, nonceAfter: x.nonceAfter };
        nonce++;
    }
    if ((manifest.dexFactory === undefined) !== (manifest.priceVenue === undefined))
        fail('dexFactory (12.11a) and priceVenue (12.11b) come together');
    // The claims batch after a drop is the rebuilt one at the same nonce; a file listed as superseded is never the plan's.
    if (manifest.superseded !== undefined && !Array.isArray(manifest.superseded))
        fail('superseded must be a list');
    for (const x of (manifest.superseded ?? []) as any[])
        if (x?.file === manifest.claims.file)
            fail(`claims.file ${manifest.claims.file} is listed as superseded`);
    const counts = manifest.counts;
    if (counts !== undefined) {
        if (counts.canaries !== canaries.length || counts.quotes !== quotes.length || counts.baskets !== baskets.length || counts.skipped !== skipped.length || counts.dropped !== dropped.length)
            fail('counts disagree with the lists');
        if (counts.admittedQuotesInConfig !== undefined && counts.admittedQuotesInConfig !== admitted.size)
            fail(`counts.admittedQuotesInConfig ${counts.admittedQuotesInConfig}, but this config admits ${admitted.size} quotes at deploy`);
    }
    // Run B17: the tool writes 12.7's count into `steps` (`drop_canary` rewrites it after a drop); it is the canaries'.
    const cranked = manifest.steps?.['12.7 keeper launches cranked'];
    if (cranked !== undefined && cranked !== canaries.length)
        fail(`steps["12.7 keeper launches cranked"] is ${cranked}, but the manifest lists ${canaries.length} canaries`);
    for (const n of [...admitted.keys(), ...basketParts.keys()])
        if (!seen.has(n))
            fail(`${n} is admitted in this config but is neither a canary, skipped nor dropped (a stale manifest?)`);
    const safeNonces: SafeNoncePlan = { safeNonceAtBuild: first, canaries: canaryRows.map(c => ({ name: c.name, safeTxNonce: c.safeTxNonce })), rejections: rejections.map(r => ({ name: r.name, safeTxNonce: r.safeTxNonce, file: r.file })), nonceAfterCanaries: canaryNonceAfter, claimsFile: manifest.claims.file, ...plan };
    return { source: 'manifest', quotes, baskets, basketQuotes, tokens, expectedLaunches: canaries.length, canaries, skipped, dropped, safeNonces };
}
/** On chain, the launched tokens must be exactly the manifest's: `predictToken(Safe, salt, …)` names this Portal and Safe. */
export function checkManifestTokens(launched: readonly Address[], manifest: readonly Address[]) {
    const want = new Set(manifest.map(t => t.toLowerCase())), got = new Set(launched.map(t => t.toLowerCase()));
    for (const t of got)
        if (!want.has(t))
            throw Error(`launched token ${t} is not in the canary manifest`);
    for (const t of want)
        if (!got.has(t))
            throw Error(`canary manifest token ${t} was not launched on this deployment (another chain, Safe or Portal?)`);
}
/**
 * AF-121 (J11, AF-120): `creatorOfRecord` is the creator of record only: a contract launcher's WALLET launch names any
 * `payout.wallet`, so a launch naming the Safe proves nothing about who launched. `Launched.launcher` (the address key:
 * the caller or the permit signer) does: every canary must have been launched by the Safe itself.
 */
export function checkLaunchedBy(logs: readonly LaunchedArgs[], tokens: readonly Address[], safe: Address) {
    const by = new Map<string, string>();
    for (const l of logs) {
        if (by.has(l.token.toLowerCase()))
            throw Error('two Launched logs for one token');
        by.set(l.token.toLowerCase(), l.launcher.toLowerCase());
    }
    for (const t of tokens) {
        const launcher = by.get(t.toLowerCase());
        if (launcher === undefined)
            throw Error(`launch ${t} has no Launched log in the scanned range`);
        if (launcher !== safe.toLowerCase())
            throw Error(`launch ${t} names the Safe as creator of record but was launched by ${launcher}`);
    }
}
export async function rehearsalLane(local: LocalAnvil, store: Store, pool: RpcPool, maxGas = ARC_MAX_TX_GAS) {
    await local.guard();
    const signer = new LocalSigner(local);
    const lane = new Lane({ store, pool, signer, journal: new Journal(store, 5042), lease: new WalletLease(store, 5042, signer.address, { ttlMs: 60000 }), gate: module => module === 'p9',
        gas: new GasPlanner(pool, { maxGas, maxGasPriceWei: 200000000000n, marginPct: 120, headroomPct: 110, balanceFloorWei: 0n }), semanticVerifiers: { p9: createP9Verifier(pool) } });
    await lane.open();
    return lane;
}
export async function submitAndProve(lane: Lane, action: Action) {
    const sent = await lane.submit(action);
    if (sent.status !== 'submitted')
        return { target: action.targets[0], kind: action.kind, sent };
    for (let i = 0; i < 100; i++) {
        await lane.tick();
        const outcome = lane.outcome(sent.actionId);
        if (outcome.state !== 'pending') {
            if (outcome.state !== 'included' || outcome.verdict !== 'proved')
                throw Error(`unproved rehearsal action ${action.kind}`);
            return { target: action.targets[0], kind: action.kind, sent, outcome };
        }
        await new Promise(r => setTimeout(r, 50));
    }
    throw Error('rehearsal receipt timeout; persisted journal must be reconciled before retry');
}
export interface RehearsalOptions {
    rpc: string;
    config: string;
    predicted: string;
    deploymentBlock: string;
    database: string;
    output: string;
    passes: number;
    /** The canary manifest's path; otherwise `PORTAL9_CANARY_MANIFEST`, else the predicted file's sibling, else none. */
    manifest?: string | undefined;
}
/**
 * The rehearsal's one-endpoint pool (exported so the step-3b test drives exactly this construction).
 * Step 3b: the GK15 dry run on a forked node failed here with "AllEndpointsFailed: eth_getLogs ... after 0
 * attempt(s)": windows reaching pre-fork history time out upstream, and the probe read those timeouts as
 * "inconclusive", leaving no usable range or depth. The pool now reads a timeout on a size rung as "too big".
 */
export function rehearsalPool(local: LocalAnvil) {
    return new RpcPool({ chainId: 5042, endpoints: [{ url: local.url, canSend: true, priority: 0, logsMaxRange: 500 }], transport: local.transport, logger: nullLogger });
}
export async function runRehearsal(options: RehearsalOptions) {
    if (!Number.isSafeInteger(options.passes) || options.passes < 1 || options.passes > 300)
        throw Error('passes must be1..300');
    const manifestPath = canaryManifestPath(options.predicted, options.manifest);
    const paths = [options.config, options.predicted, options.database, options.output, ...(manifestPath ? [manifestPath] : [])].map(p => resolve(p));
    if (new Set(paths).size !== paths.length)
        throw Error('rehearsal paths must be distinct');
    const local = new LocalAnvil(options.rpc);
    await local.guard();
    const config = JSON.parse(readFileSync(options.config, 'utf8'));
    const bindings = deploymentBindings(config, JSON.parse(readFileSync(options.predicted, 'utf8')), options.deploymentBlock);
    // Run B12 item 4: the launches to expect are the canary manifest's when one exists (the set actually built at deploy
    // step 12.2: a skipped or dropped canary is not waited for), the config's admitted quotes and baskets only without one.
    const population = manifestPath ? manifestPopulation(bindings, config, JSON.parse(readFileSync(manifestPath, 'utf8'))) : configPopulation(bindings, config);
    const store = Store.open(options.database), pool = rehearsalPool(local);
    let lane: Lane | undefined;
    const evidence: unknown[] = [];
    const report: Record<string, unknown> = { scope: 'local-Anvil-only', liveDeploymentAcceptance: false, keeper: REHEARSAL_KEEPER, creator: bindings.safe, launcher: bindings.safe, expectedLaunches: population.expectedLaunches, expectedLaunchesFrom: population.source, canaryManifest: manifestPath ?? null, canaries: population.canaries, skippedCanaries: population.skipped, droppedCanaries: population.dropped, safeNoncePlan: population.safeNonces ?? null, discoveredLaunches: 0, passesCompleted: 0, actions: evidence, dutiesNotDemonstrated: ['canary-population full fork until run', 'identity recovery/CTO lifecycle', 'hosted restart and seven-day operation'] };
    try {
        console.log(JSON.stringify({ measurement: 'local rehearsal RPC probe', probes: await pool.start() }));
        const initial = BigInt(await pool.blockNumber());
        if (BigInt(options.deploymentBlock) > initial)
            throw Error('deployment block beyond head');
        const code = await pool.request<string>('eth_getCode', [bindings.safe, 'latest']);
        if (code === '0x')
            throw Error('creator Safe has no code');
        let runtime = createP9Runtime({ rpc: pool, store, params: bindings.params, wallets: [REHEARSAL_KEEPER], maxGas: ARC_MAX_TX_GAS });
        await runtime.module.discover(initial);
        const launches = runtime.store.launches();
        const count = await runtime.reader.call<bigint>('Portal', bindings.params.portal, 'launchCount', [], initial);
        report.discoveredLaunches = launches.length;
        const expected = population.expectedLaunches;
        console.log(JSON.stringify({ measurement: 'P9 local launchCount plus production discovery', block: String(initial), count: String(count), records: launches.length, expected, from: population.source, canaries: population.canaries, skipped: population.skipped, dropped: population.dropped }));
        if (count !== BigInt(expected) || launches.length !== expected)
            throw Error(`${expected} actual local launches required (${population.source === 'manifest' ? `the canary manifest's canaries: ${population.canaries.join(', ')}` : 'one per admitted quote and basket in the config'})`);
        if (population.tokens)
            checkManifestTokens(launches.map(l => l.token), population.tokens);
        checkLaunchedBy(await runtime.reader.launchLogs(BigInt(options.deploymentBlock), initial), launches.map(l => l.token), bindings.safe);
        const remaining = new Set(population.quotes), baskets = new Set(population.baskets.map(x => x.join(':')));
        for (const l of launches) {
            const creator = await runtime.reader.call<Address>('CreatorRegistry', bindings.params.creatorRegistry, 'creatorOfRecord', [l.token], initial);
            if (creator.toLowerCase() !== bindings.safe)
                throw Error('launch creator differs from actual rehearsal Safe');
            const kind = await runtime.reader.call<number>('QuoteRegistry', bindings.params.quoteRegistry, 'kind', [l.quote], initial);
            if (kind === 0) {
                if (!remaining.delete(l.quote.toLowerCase() as Address))
                    throw Error('unexpected/duplicate simple quote');
            }
            else if (kind === 1) {
                const [parts] = await runtime.reader.call<readonly [
                    Address[],
                    bigint[]
                ]>('QuoteRegistry', bindings.params.quoteRegistry, 'basketParts', [l.quote], initial);
                const key = parts.map(x => x.toLowerCase()).sort().join(':');
                if (!baskets.delete(key))
                    throw Error('unexpected/duplicate basket');
                if (population.basketQuotes && population.basketQuotes[key] !== l.quote.toLowerCase())
                    throw Error(`basket launch quote ${l.quote} differs from the canary manifest's ${population.basketQuotes[key]}`);
                bindings.params.floorRaw[l.quote.toLowerCase()] = '1';
            }
            else
                throw Error('unrecognized quote kind');
        }
        if (remaining.size || baskets.size)
            throw Error('incomplete quote/basket coverage');
        runtime = createP9Runtime({ rpc: pool, store, params: bindings.params, wallets: [REHEARSAL_KEEPER], maxGas: ARC_MAX_TX_GAS });
        await runtime.module.planner.assertWallets(launches, initial);
        lane = await rehearsalLane(local, store, pool);
        if (lane.hasPending())
            throw Error('existing pending rehearsal journal needs explicit resolution');
        report.launches = launches.map(l => ({ token: l.token, quote: l.quote, escrow: l.escrow }));
        for (let pass = 0; pass < options.passes; pass++) {
            for (const l of launches) {
                const block = BigInt(await pool.blockNumber());
                await runtime.module.followHolders(l, runtime.deploymentBlock, block);
                const plan = await runtime.module.plan(l, REHEARSAL_KEEPER, block);
                evidence.push({ pass, token: l.token, block: String(block), refused: plan.refused });
                for (const action of plan.actions)
                    evidence.push({ pass, token: l.token, ...await submitAndProve(lane, action) });
                await reconcileP9Receipts(store, runtime.module);
            }
            report.passesCompleted = pass + 1;
            if (pass + 1 < options.passes)
                await local.mine(10);
        }
        report.journal = store.db.all("SELECT kind,verdict,count(*) count FROM tx_journal WHERE module='p9' GROUP BY kind,verdict");
        const dutyEvidence = launches.map(l => ({ token: l.token, duties: Object.fromEntries(['crankBuy', 'crankLiquidity', 'pushTreasury', 'claimDividendsFor', 'claimCreatorLeg'].map(kind => [kind, store.db.get<{
                    n: number;
                }>("SELECT count(*) n FROM tx_journal WHERE module='p9' AND kind=? AND verdict='proved' AND (to_addr=? OR EXISTS(SELECT 1 FROM json_each(targets) t WHERE t.value LIKE ?))", kind, l.escrow.toLowerCase(), l.token.toLowerCase() + ':%')!.n])) }));
        report.dutyEvidence = dutyEvidence;
        if (dutyEvidence.some(row => Object.values(row.duties).some(count => count < 1)))
            throw Error(`each of the ${expected} launches needs a proved receipt for all five keeper duties`);
        report.dutiesNotDemonstrated = ['identity recovery/CTO lifecycle', 'hosted restart and seven-day operation'];
        report.completed = true;
        return report;
    }
    catch (error) {
        report.error = String(error);
        throw error;
    }
    finally {
        try {
            report.finishedAt = new Date().toISOString();
            writeFileSync(options.output, JSON.stringify(report, (_k, v) => typeof v === 'bigint' ? String(v) : v, 2) + '\n');
        }
        finally {
            lane?.close();
            store.close();
        }
    }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [rpc, config, predicted, deploymentBlock, database, output, passes, manifest, ...extra] = process.argv.slice(2);
    if (!rpc || !config || !predicted || !deploymentBlock || !database || !output || !passes || manifest === '' || extra.length)
        throw Error('usage: node scripts/rehearse-p9.ts RPC CONFIG PREDICTED DEPLOYMENT_BLOCK DATABASE OUTPUT PASSES [CANARY_MANIFEST]');
    await runRehearsal({ rpc, config, predicted, deploymentBlock, database, output, passes: Number(passes), manifest });
}
