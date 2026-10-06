import type { RawState } from './buckets.ts';
import { buckets, subtract, usd } from './buckets.ts';
import { Planner, PriceGate } from '../../core/planner/index.ts';
import type { TargetRow } from '../../core/planner/index.ts';
import { tokenSideValue } from '../../core/pricer/index.ts';
import { arg } from './discover.ts';
/** Values are measurements supplied by pricer/pool readers, never fixed env USD.
 * reserveUsd is the pool's measured quote reserve, not virtual liquidity. */
export interface LaunchValuation {
    quotePrices: Readonly<Record<string, number>>;
    tokenSpotUsd?: number;
    poolQuoteReserveUsd?: number;
    tokenDecimals: number;
}
export function enqueueState(planner: Planner, state: RawState, valuation: LaunchValuation, now = Date.now()): TargetRow[] {
    const b = buckets(state), token0 = BigInt(state.launch.token) < BigInt(state.launch.quote);
    const tokenAmounts = { collect: token0 ? state.collect0 : state.collect1, distribute: subtract(state.balanceToken, state.accountedToken), claim: state.creatorToken };
    const quoteAmounts = { collect: b.collectable, distribute: b.unallocated, claim: b.creatorCredit };
    const out: TargetRow[] = [];
    for (const kind of ['collect', 'distribute', 'claim'] as const) {
        const quoteRaw = quoteAmounts[kind], tokenRaw = tokenAmounts[kind];
        // A failed read never deletes an existing queued target as "zero".
        if (quoteRaw === null || tokenRaw === null)
            continue;
        const quoteUsd = usd(quoteRaw, state.launch.quote, valuation.quotePrices);
        const token = tokenSideValue(tokenRaw, valuation.tokenDecimals, valuation.tokenSpotUsd, valuation.poolQuoteReserveUsd, quoteUsd ?? 0);
        const row = planner.enqueue({ module: 'p6p7', kind, token: state.launch.token,
            calldata: kind === 'collect' ? '0xe5225381' : kind === 'distribute' ? '0xe4fc6b6d' : arg('0x1e83409a', state.launch.creator),
            valueUsd: (quoteUsd ?? 0) + token.usd, hasValue: quoteRaw > 0n || tokenRaw > 0n,
            floorEligible: token.floorEligible || (quoteRaw > 0n && quoteUsd !== null && quoteUsd > 0) }, now);
        if (row)
            out.push(row);
    }
    if (valuation.tokenSpotUsd !== undefined)
        new PriceGate(planner.store).observe(state.launch.token, valuation.tokenSpotUsd, now);
    return out;
}
