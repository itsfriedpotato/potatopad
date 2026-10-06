// SPDX-License-Identifier: GPL-2.0-or-later
// BigInt port of contracts-ark/src/libraries/TickMath.sol getSqrtRatioAtTick,
// itself the Uniswap v3-core algorithm. Keep rounding exactly as the source.
const FACTORS = [0xfffcb933bd6fad37aa2d162d1a594001n,
    0xfff97272373d413259a46990580e213an,
    0xfff2e50f5f656932ef12357cf3c7fdccn,
    0xffe5caca7e10e4e61c3624eaa0941cd0n,
    0xffcb9843d60f6159c9db58835c926644n,
    0xff973b41fa98c081472e6896dfb254c0n,
    0xff2ea16466c96a3843ec78b326b52861n,
    0xfe5dee046a99a2a811c461f1969c3053n,
    0xfcbe86c7900a88aedcffc83b479aa3a4n,
    0xf987a7253ac413176f2b074cf7815e54n,
    0xf3392b0822b70005940c7a398e4b70f3n,
    0xe7159475a2c29b7443b29c7fa6e889d9n,
    0xd097f3bdfd2022b8845ad8f792aa5825n,
    0xa9f746462d870fdf8a65dc1f90e061e5n,
    0x70d869a156d2a1b890bb3df62baf32f7n,
    0x31be135f97d08fd981231505542fcfa6n,
    0x9aa508b5b7a84e1c677de54f3e99bc9n,
    0x5d6af8dedb81196699c329225ee604n,
    0x2216e584f5fa1ea926041bedfe98n,
    0x48a170391f7dc42444e8fa2n];
export function sqrtAtTick(tick: number): bigint {
    if (!Number.isInteger(tick) || Math.abs(tick) > 887272)
        throw new Error('invalid tick');
    const n = Math.abs(tick);
    let ratio = 1n << 128n;
    for (let i = 0; i < FACTORS.length; i++)
        if (n & (1 << i))
            ratio = ratio * FACTORS[i]! >> 128n;
    if (tick > 0)
        ratio = ((1n << 256n) - 1n) / ratio;
    return (ratio >> 32n) + (ratio % (1n << 32n) === 0n ? 0n : 1n);
}

/** Exact LaneExecutor._sqrtAt/_bucketQuote interpolation, allowance in 1e-6 ticks. */
export function bucketQuote(depthRaw: bigint, allowance: bigint): bigint {
    if (depthRaw < 0n || allowance < 0n || allowance / 1000000n >= 887272n) throw Error('invalid depth/allowance');
    const t = Number(allowance / 1000000n), a = sqrtAtTick(t), b = sqrtAtTick(t + 1);
    const sqrt = a + (b - a) * (allowance % 1000000n) / 1000000n;
    return depthRaw * (sqrt - (1n << 96n)) / (1n << 96n);
}
