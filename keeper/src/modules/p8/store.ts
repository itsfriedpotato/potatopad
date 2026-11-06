import type { Address, Hex } from 'viem';
import type { Store } from '../../core/store/index.ts';
export interface Launch {
    token: Address;
    creator: Address;
    hook: Address;
    escrow: Address;
    locker: Address;
    positionId: string;
    tickStart: number;
    tickBond: number;
    tokenIsToken0: boolean;
    quote: Address;
    payout: Address;
    quoteDecimals: number;
    poolId: Hex;
    burn: Address;
    liquidity: Address;
    lock: Address;
}
export class P8Store {
    readonly store: Store;
    readonly portal: Address;
    constructor(store: Store, portal: Address) { this.store = store; this.portal = portal; }
    launches(): Launch[] {
        return this.store.db.all<{
            record: string;
        }>('SELECT record FROM p8_launches WHERE portal=? ORDER BY block,token', this.portal).map(r => JSON.parse(r.record) as Launch);
    }
    get(token: Address): Launch | undefined {
        const row = this.store.db.get<{
            record: string;
        }>('SELECT record FROM p8_launches WHERE portal=? AND token=?', this.portal, token.toLowerCase());
        return row ? JSON.parse(row.record) as Launch : undefined;
    }
    cursor(key: string) { return this.store.db.get<{
        block: number;
        hash: Hex;
    }>('SELECT block,hash FROM p8_cursors WHERE key=?', `${this.portal}:${key}`); }
    commit(key: string, block: number, hash: Hex) {
        this.store.db.run('INSERT INTO p8_cursors VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET block=excluded.block,hash=excluded.hash', `${this.portal}:${key}`, block, hash.toLowerCase());
    }
    save(launch: Launch, block: number) {
        const binding = this.store.db.get<{
            portal: string;
        }>('SELECT portal FROM p8_launches WHERE token=?', launch.token);
        if (binding && binding.portal !== this.portal)
            throw Error('P8 token already bound to another portal');
        const old = this.get(launch.token);
        if (old && JSON.stringify(old) !== JSON.stringify(launch))
            throw Error('P8 immutable launch changed');
        this.store.db.run('INSERT INTO p8_launches VALUES(?,?,?,?) ON CONFLICT(token) DO NOTHING', this.portal, launch.token, JSON.stringify(launch), block);
    }
    holders(token: Address): Address[] {
        return this.store.db.all<{
            holder: Address;
        }>('SELECT holder FROM holders WHERE source=? ORDER BY holder', token).map(r => r.holder);
    }
}
