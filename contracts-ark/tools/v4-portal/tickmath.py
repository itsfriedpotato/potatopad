"""A Python port of contracts-ark/src/libraries/TickMath.sol and of the Portal's
forward pricing path, written from the SOURCE FILE, not from memory.

It exists to answer one question the Solidity envelope test structurally cannot:
how far is the tick the Portal OPENS AT from the exact real tick of the ratio the
caller REQUESTED. The existing test measures align(t) - t, which is bounded by
spacing/2 for every int24 regardless of FDV, supply or orientation, so it cannot
report anything but <= 100.

THIS PORT IS AN INSTRUMENT AND IS VALIDATED BEFORE USE (see validate.py):
round-trip identities, and agreement with the deployed-on-fork contract's own
tickStart over the whole grid it is used on. A model that agrees with itself is
not evidence.
"""
from decimal import Decimal, getcontext
import math

getcontext().prec = 80

MIN_TICK = -887272
MAX_TICK = 887272
MIN_SQRT_RATIO = 4295128739
MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342
U256 = (1 << 256) - 1

_MAGIC = [
    (0x2,   0xfff97272373d413259a46990580e213a),
    (0x4,   0xfff2e50f5f656932ef12357cf3c7fdcc),
    (0x8,   0xffe5caca7e10e4e61c3624eaa0941cd0),
    (0x10,  0xffcb9843d60f6159c9db58835c926644),
    (0x20,  0xff973b41fa98c081472e6896dfb254c0),
    (0x40,  0xff2ea16466c96a3843ec78b326b52861),
    (0x80,  0xfe5dee046a99a2a811c461f1969c3053),
    (0x100, 0xfcbe86c7900a88aedcffc83b479aa3a4),
    (0x200, 0xf987a7253ac413176f2b074cf7815e54),
    (0x400, 0xf3392b0822b70005940c7a398e4b70f3),
    (0x800, 0xe7159475a2c29b7443b29c7fa6e889d9),
    (0x1000, 0xd097f3bdfd2022b8845ad8f792aa5825),
    (0x2000, 0xa9f746462d870fdf8a65dc1f90e061e5),
    (0x4000, 0x70d869a156d2a1b890bb3df62baf32f7),
    (0x8000, 0x31be135f97d08fd981231505542fcfa6),
    (0x10000, 0x9aa508b5b7a84e1c677de54f3e99bc9),
    (0x20000, 0x5d6af8dedb81196699c329225ee604),
    (0x40000, 0x2216e584f5fa1ea926041bedfe98),
    (0x80000, 0x48a170391f7dc42444e8fa2),
]


def get_sqrt_ratio_at_tick(tick: int) -> int:
    abs_tick = -tick if tick < 0 else tick
    assert abs_tick <= MAX_TICK, "T"
    ratio = 0xfffcb933bd6fad37aa2d162d1a594001 if (abs_tick & 0x1) else (1 << 128)
    for bit, mag in _MAGIC:
        if abs_tick & bit:
            ratio = (ratio * mag) >> 128
    if tick > 0:
        ratio = U256 // ratio
    return (ratio >> 32) + (0 if ratio % (1 << 32) == 0 else 1)


def _msb(x: int) -> int:
    return x.bit_length() - 1


def get_tick_at_sqrt_ratio(sqrt_price_x96: int) -> int:
    assert MIN_SQRT_RATIO <= sqrt_price_x96 < MAX_SQRT_RATIO, "R"
    ratio = sqrt_price_x96 << 32
    msb = _msb(ratio)
    r = (ratio >> (msb - 127)) if msb >= 128 else (ratio << (127 - msb))
    log_2 = (msb - 128) << 64
    for i in range(63, 49, -1):
        r = (r * r) >> 127
        f = r >> 128
        log_2 |= f << i
        r >>= f
    log_sqrt10001 = log_2 * 255738958999603826347141
    tick_low = (log_sqrt10001 - 3402992956809132418596140100660247210) >> 128
    tick_hi = (log_sqrt10001 + 291339464771989622907027621153398088495) >> 128
    if tick_low == tick_hi:
        return tick_low
    return tick_hi if get_sqrt_ratio_at_tick(tick_hi) <= sqrt_price_x96 else tick_low


def align_to_spacing(tick: int, spacing: int = 200) -> int:
    """A port of ArgusV4Portal._alignToSpacing. Solidity's `/` and `%` on signed
    ints TRUNCATE TOWARD ZERO; Python's floor. Written explicitly so the
    difference cannot hide."""
    q = int(tick / spacing) if tick < 0 else tick // spacing
    q = -((-tick) // spacing) if tick < 0 else tick // spacing
    r = tick - q * spacing
    if r >= spacing // 2:
        q += 1
    elif r <= -(spacing // 2):
        q -= 1
    return q * spacing


def sqrt_start(token_is_0: bool, supply: int, fdv6: int):
    """The Portal's _sqrtPriceX96FromFdv + the range check, exactly.
    Returns (ok, raw_sqrt, unsnapped_tick, tick_start)."""
    a0, a1 = (supply, fdv6) if token_is_0 else (fdv6, supply)
    if a0 == 0 or a1 == 0:
        return (False, 0, 0, 0)
    ratio_x128 = (a1 << 128)
    if ratio_x128 // a0 >= (1 << 128) * (1 << 128):
        pass
    # Math.mulDiv(a1, 1<<128, a0) - exact floor, panics only if it exceeds 2**256
    prod = (a1 << 128) // a0
    if prod > U256:
        return (False, 0, 0, 0)
    raw = math.isqrt(prod) << 32
    if raw < MIN_SQRT_RATIO or raw >= MAX_SQRT_RATIO:
        return (False, 0, 0, 0)
    unsnapped = get_tick_at_sqrt_ratio(raw)
    t = align_to_spacing(unsnapped)
    if t <= -887200 or t >= 887200:
        return (False, 0, 0, 0)
    return (True, raw, unsnapped, t)


_LN10001 = Decimal(1).scaleb(0)


def exact_tick(token_is_0: bool, supply: int, fdv6: int) -> Decimal:
    """t* = ln(a1/a0) / ln(1.0001), at 80 significant digits. The REQUESTED
    ratio's real-valued tick - the reference the Portal's output is measured
    against. No fixed-point approximation anywhere in it."""
    a0, a1 = (supply, fdv6) if token_is_0 else (fdv6, supply)
    return (Decimal(a1) / Decimal(a0)).ln() / Decimal("1.0001").ln()
