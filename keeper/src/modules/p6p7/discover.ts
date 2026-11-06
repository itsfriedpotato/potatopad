import { decodeAbiParameters, encodeAbiParameters, parseAbiParameters, toFunctionSelector } from "viem";
import type { Address, Hex } from "viem";
import type { Launch } from "../../core/registry/index.ts";
import { LaunchRegistry } from "../../core/registry/index.ts";
import { MulticallReader } from "../../core/rpc/multicall.ts";
import type { ReadResult } from "../../core/rpc/multicall.ts";
export const ZERO: Address = "0x0000000000000000000000000000000000000000";
export const PORTALS: readonly Address[] = ["0xa5628a11c412596e1f63b75a2c0284f843c549d6", "0xb021be536808f551b31789422fd28a6c9c6e97da"];
export const TAIL_N = 3000;
export const TAIL_MS = 90000;
export const CENSUS_MS = 86400000;
export function required(r: ReadResult | undefined, label: string): Hex {
    if (!r?.success || !/^0x(?:[0-9a-f]{64})+$/i.test(r.data))
        throw new Error(`${label}: unreadable`);
    return r.data;
}
export function uint(r: ReadResult | undefined, label: string): bigint { return decodeAbiParameters(parseAbiParameters("uint256"), required(r, label))[0]; }
export function address(r: ReadResult | undefined, label: string): Address { return decodeAbiParameters(parseAbiParameters("address"), required(r, label))[0].toLowerCase() as Address; }
export function arg(selector: Hex, a: Address): Hex { return (selector + encodeAbiParameters(parseAbiParameters("address"), [a]).slice(2)) as Hex; }
const countToNumber = (n: bigint) => {
    if (n > BigInt(Number.MAX_SAFE_INTEGER))
        throw new Error("unsafe tokenCount");
    return Number(n);
};
export async function counts(reader: MulticallReader, block: number, portals = PORTALS): Promise<number[]> {
    return (await reader.read(portals.map(target => ({ target, data: "0x9f181b5e" })), block)).map((r, i) => countToNumber(uint(r, `tokenCount ${portals[i]}`)));
}
/** Portal.getTokens(start, n) pinned at `block`: exactly n distinct nonzero tokens or a throw. */
export async function tokensAt(reader: MulticallReader, portal: Address, start: number, n: number, block: number): Promise<Address[]> {
    const data = ("0x494cfc6c" + encodeAbiParameters(parseAbiParameters("uint256,uint256"), [BigInt(start), BigInt(n)]).slice(2)) as Hex;
    const page = required((await reader.read([{ target: portal, data }], block))[0], "getTokens");
    const toks = decodeAbiParameters(parseAbiParameters("address[]"), page)[0].map(t => t.toLowerCase() as Address);
    if (toks.length !== n || new Set(toks).size !== n || toks.includes(ZERO))
        throw new Error("partial/duplicate/zero token page");
    return toks;
}
/** Explicit range supports bounded evidence capture as well as a full 0..count census.
 * Quarantined launches (H22a) are recorded at their index but not returned. */
export async function discoverRange(reader: MulticallReader, registry: LaunchRegistry, portal: Address, from: number, to: number, block: number): Promise<Launch[]> {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from)
        throw new Error("bad discovery range");
    const out: Launch[] = [];
    for (let start = from; start < to; start += 200) {
        const n = Math.min(200, to - start);
        const toks = await tokensAt(reader, portal, start, n, block);
        const missing = toks.filter(t => !registry.get(t));
        const rs = await reader.read(missing.map(t => ({ target: portal, data: arg("0x1f2d8550", t) })), block);
        const ls = missing.map((token, i) => {
            const h = required(rs[i], "launches");
            if (h.length !== 2 + 64 * 11)
                throw new Error("launches must return 11 words");
            const a = (j: number) => ("0x" + h.slice(2 + j * 64 + 24, 2 + (j + 1) * 64)).toLowerCase() as Address;
            return { token, portal, creator: a(0), locker: a(3), hook: a(4), splitter: a(5), quote: a(10) };
        });
        const tr = await reader.read(ls.map(l => ({ target: l.splitter, data: "0x6bcb411a" })), block);
        const pools = await reader.read(ls.map(l => ({ target: l.hook, data: toFunctionSelector("poolId()") })), block);
        const tracked = ls.map((l, i) => ({ ...l, tracker: address(tr[i], "rewardTracker"), poolId: required(pools[i], "hook.poolId") }));
        const payoutRows = await reader.read(tracked.filter(l => l.tracker !== ZERO).map(l => ({ target: l.tracker, data: "0x3eac5251" })), block);
        let pi = 0;
        const complete = tracked.map(l => ({ ...l, payout: l.tracker === ZERO ? ZERO : address(payoutRows[pi++], "payoutAsset") }));
        // Bounded ranges may start beyond a missing prefix: never claim the prefix was seen.
        const old = registry.cursor(portal);
        registry.savePage(complete, portal, start <= old ? Math.max(old, start + n) : old, block, Date.now(), toks.map((token, index) => ({ token, index: start + index })));
        out.push(...toks.filter(t => !registry.isQuarantined(t)).map(t => registry.get(t)!));
    }
    return out;
}
export class Discovery {
    readonly reader: MulticallReader;
    readonly registry: LaunchRegistry;
    constructor(reader: MulticallReader, registry: LaunchRegistry) { this.reader = reader; this.registry = registry; }
    /** On restart callers list the store immediately. Periodic passes are explicit. */
    async run(block: number, full = false): Promise<Launch[]> {
        const ns = await counts(this.reader, block);
        const out: Launch[] = [];
        for (let i = 0; i < PORTALS.length; i++) {
            const p = PORTALS[i]!, n = ns[i]!;
            // H22a: a shrinking tokenCount quarantines the removed launches instead of wedging the tail.
            this.registry.quarantineBeyond(p, n, block);
            // The tail stays bounded even on first startup. The independent full pass fills
            // any older prefix or >3000 burst; its cursor cannot be certified by this tail.
            out.push(...await discoverRange(this.reader, this.registry, p, full ? 0 : Math.max(0, n - TAIL_N), n, block));
        }
        return out;
    }
}
