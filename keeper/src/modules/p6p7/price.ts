import { decodeAbiParameters, encodeAbiParameters, parseAbiParameters, toFunctionSelector } from 'viem';
import type { Address, Hex } from 'viem';
import type { Launch } from '../../core/registry/index.ts';
import type { ReadRpc } from '../../core/rpc/multicall.ts';
import { readSqrtPrice, quotePerToken } from '../../core/pricer/index.ts';
import { sqrtAtTick } from '../../core/pricer/tick.ts';
import { QUOTES } from './buckets.ts';
/** A conservative pool reserve cap: quote principal of the launch's locked
 * position only. Other LP positions and accrued fees can only increase the
 * total pool reserve. Never substitute the singleton's total token balance. */
export async function readLaunchPrice(rpc: ReadRpc, launch: Launch, block: number, quoteUsd: number) {
    if (!(quoteUsd > 0 && Number.isFinite(quoteUsd)))
        throw new Error('positive quote price required');
    const metadata = QUOTES[launch.quote];
    if (!metadata)
        throw new Error('unknown quote decimals');
    const call = async (target: Address, signature: string, args: Hex = '0x') => {
        const data = (toFunctionSelector(signature) + args.slice(2)) as Hex;
        const result = await rpc.request('eth_call', [{ to: target, data }, '0x' + block.toString(16)]);
        if (typeof result !== 'string')
            throw new Error('price read unavailable');
        return result as Hex;
    };
    const sqrt = await readSqrtPrice(rpc, launch.poolId, block);
    const [tokenDecimals] = decodeAbiParameters(parseAbiParameters('uint8'), await call(launch.token, 'decimals()'));
    const [manager] = decodeAbiParameters(parseAbiParameters('address'), await call(launch.locker, 'positionManager()'));
    const [position] = decodeAbiParameters(parseAbiParameters('uint256'), await call(launch.locker, 'positionId()'));
    const [lower] = decodeAbiParameters(parseAbiParameters('int24'), await call(launch.splitter, 'tickLower()'));
    const [upper] = decodeAbiParameters(parseAbiParameters('int24'), await call(launch.splitter, 'tickUpper()'));
    if (lower >= upper)
        throw new Error('invalid locked position range');
    const [liquidity] = decodeAbiParameters(parseAbiParameters('uint128'), await call(manager, 'getPositionLiquidity(uint256)', encodeAbiParameters(parseAbiParameters('uint256'), [position])));
    const a = sqrtAtTick(lower), b = sqrtAtTick(upper), p = sqrt < a ? a : sqrt > b ? b : sqrt, Q = 1n << 96n;
    const quoteIs0 = BigInt(launch.quote) < BigInt(launch.token);
    const reserveRaw = quoteIs0 ? liquidity * Q * (b - p) / b / p : liquidity * (p - a) / Q;
    const tokenSpotUsd = quotePerToken(sqrt, launch.token, launch.quote, tokenDecimals, metadata.decimals) * quoteUsd;
    return { sqrtPriceX96: sqrt, tokenDecimals, tokenSpotUsd, poolQuoteReserveUsd: Number(reserveRaw) / 10 ** metadata.decimals * quoteUsd, reserveRaw,
        reserveBasis: 'locked-position-principal' as const };
}
