import { isAddress, zeroAddress } from 'viem';
import type { Address } from 'viem';
export interface P8Config {
    portal: Address;
    fromBlock: number;
    thresholds: Record<string, bigint>;
    failover: {
        enabled: boolean;
        teamDecision: string;
        floors: Record<string, bigint>;
    };
}
export function p8Config(input: unknown): P8Config {
    const object = (x: unknown, keys?: string[]) => {
        if (!x || typeof x !== 'object' || Array.isArray(x))
            throw Error('P8 config object required');
        const v = x as Record<string, unknown>;
        if (keys && Object.keys(v).some(k => !keys.includes(k)))
            throw Error('unknown P8 config key');
        return v;
    };
    const amounts = (x: unknown): Record<string, bigint> => {
        const out: Record<string, bigint> = {};
        for (const [address, value] of Object.entries(object(x))) {
            if (!isAddress(address) || address.toLowerCase() === zeroAddress || out[address.toLowerCase()] !== undefined ||
                typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value))
                throw Error('P8 positive raw amount/address required');
            out[address.toLowerCase()] = BigInt(value);
        }
        return out;
    };
    const c = object(input, ['portal', 'fromBlock', 'thresholds', 'failover']);
    if (typeof c.portal !== 'string' || !isAddress(c.portal) || c.portal.toLowerCase() === zeroAddress ||
        !Number.isSafeInteger(c.fromBlock) || Number(c.fromBlock) < 0)
        throw Error('P8 portal/deployment block required');
    const f = c.failover === undefined ? {} : object(c.failover, ['enabled', 'teamDecision', 'floors']);
    if (f.enabled !== undefined && typeof f.enabled !== 'boolean')
        throw Error('P8 failover enabled must be boolean');
    if (f.teamDecision !== undefined && (typeof f.teamDecision !== 'string' || !f.teamDecision.trim()))
        throw Error('P8 team decision must be nonempty');
    if (f.enabled === true && !f.teamDecision)
        throw Error('P8 failover requires recorded team decision');
    const floors = f.floors === undefined ? {} : amounts(f.floors);
    if (f.enabled === true && !Object.keys(floors).length)
        throw Error('P8 failover needs explicit quote floors');
    return { portal: c.portal.toLowerCase() as Address, fromBlock: Number(c.fromBlock), thresholds: amounts(c.thresholds ?? {}),
        failover: { enabled: f.enabled === true, teamDecision: String(f.teamDecision ?? ''), floors } };
}
export function failoverAllowed(config: P8Config, mode: string, send: boolean): boolean {
    return mode === 'CRANK' && send && config.failover.enabled && config.failover.teamDecision.trim().length > 0;
}
