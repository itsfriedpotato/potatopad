import { decodeEventLog, parseAbiItem, toEventSelector, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import type { Store } from '../../core/store/index.ts';
import type { Logger } from '../../core/log/index.ts';
import type { Log, LogFilter } from '../../core/rpc/pool.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';
import { raiseAlert } from '../../core/alerts/index.ts';

const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
/** Run B16 item 6: a holder the slow rescan found that the regular scan had not recorded (warn). */
export const RESCAN_ADDED_ALERT = 'holders:rescan-added';

/** One launch the rescan walks: its holder set is `holders` rows with `source` = `token`, scanned by the regular path from `origin` up to `cursor`. */
export interface RescanTarget { token: Address; origin: number; cursor: number | null }
interface RescanState { token: string | null; next: number; rounds: number; at: number }

/**
 * Run B16 item 6 (Andrew round 7: an `eth_getLogs` answer the endpoint silently truncated lost holders for good, and
 * his test made 0 dividend pushes): a slow per-launch rescan of the holder set. One launch at a time, in token order,
 * one window of `span` blocks of that token's `Transfer` logs per tick (one address per request), from the launch's
 * origin up to the block the regular scan has reached (its cursor: nothing past what the regular path claims to have
 * read), then the next launch; after the last one it starts over. Every address a Transfer names is a holder (the
 * zero address never is), so a holder the regular scan missed is inserted (membership only grows; `pendingOf` still
 * decides any push) and alerted, `holders:rescan-added:<module>:<token>` (warn), naming the holders and the window.
 * A round over N launches takes about N × ⌈Δ / span⌉ ticks (Δ the blocks since the origin): slow on purpose, it is a
 * safety net, not the discovery path. Progress in `keeper_runtime` `holders:rescan:<module>`.
 */
export async function holderRescanTick(input: {
    store: Store; log: Logger; module: 'p9' | 'p8'; targets: readonly RescanTarget[]; span: number;
    rpc: { getLogs(f: LogFilter): Promise<Log[]> }; now?: number;
}): Promise<{ token: Address; from: number; to: number; added: Address[] } | null> {
    const { store, module, span } = input, now = input.now ?? Date.now();
    if (!Number.isInteger(span) || span < 1 || span > 10_000) throw Error('invalid holder rescan span');
    const targets = [...input.targets].filter(t => t.cursor !== null && t.cursor >= t.origin).sort((x, y) => x.token.toLowerCase() < y.token.toLowerCase() ? -1 : 1);
    if (!targets.length) return null;
    const key = `holders:rescan:${module}`, state = getRuntime<RescanState>(store, key) ?? { token: null, next: -1, rounds: 0, at: now };
    let i = targets.findIndex(t => t.token.toLowerCase() === state.token);
    let next = state.next, rounds = state.rounds;
    // The current launch is done (or gone): the next one in token order, from its origin.
    if (i < 0 || next > targets[i]!.cursor!) {
        const after = i < 0 ? targets.findIndex(t => state.token !== null && t.token.toLowerCase() > state.token) : i + 1;
        i = after < 0 || after >= targets.length ? 0 : after;
        if (state.token !== null && i === 0) rounds++;
        next = targets[i]!.origin;
    }
    const target = targets[i]!, to = Math.min(target.cursor!, next + span - 1), source = target.token;
    const logs = await input.rpc.getLogs({ address: target.token, topics: [toEventSelector(TRANSFER)], fromBlock: next, toBlock: to });
    const seen = new Set<Address>();
    for (const log of logs) {
        const n = Number(BigInt(log.blockNumber));
        if (log.address.toLowerCase() !== target.token.toLowerCase() || log.removed || !Number.isSafeInteger(n) || n < next || n > to)
            throw Error('holder rescan: foreign or noncanonical log');
        const args = decodeEventLog({ abi: [TRANSFER], topics: log.topics as [Hex, ...Hex[]], data: log.data as Hex, strict: true }).args;
        for (const h of [args.from, args.to]) if (h.toLowerCase() !== zeroAddress) seen.add(h.toLowerCase() as Address);
    }
    const added: Address[] = [];
    store.tx(db => {
        for (const holder of seen)
            if (db.run('INSERT INTO holders(source,holder,share,changed_block,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(source,holder) DO NOTHING', source, holder, '0', to, now).changes === 1)
                added.push(holder);
        setRuntime(store, key, { token: target.token.toLowerCase(), next: to + 1, rounds, at: now, from: next, to, launches: targets.length, index: i } satisfies RescanState & Record<string, unknown>, now);
    });
    if (added.length)
        raiseAlert(store, input.log, `${RESCAN_ADDED_ALERT}:${module}:${target.token.toLowerCase()}`, 'warn', { module, token: target.token, count: added.length, holders: added.slice(0, 20), fromBlock: next, toBlock: to,
            note: 'the slow holder rescan found holders the regular scan never recorded (an eth_getLogs answer that was silently truncated?); they are now in the holder set and their dividends are planned as usual. Repeated alerts point at the endpoint: check KEEPER_RPC_CAPS and the provider' }, now);
    return { token: target.token, from: next, to, added };
}
