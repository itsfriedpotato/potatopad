#!/usr/bin/env python3
"""VERIFICATION INSTRUMENT (verify/v4-portal).

An INDEPENDENT re-implementation of the Portal's pricing path, written from
`src/ArgusV4Portal.sol` and `src/libraries/TickMath.sol` rather than from
`tools/v4-portal/tickmath.py` (the remediation's port) or from the audit's.
It exists so the F2 numbers can be checked by a different route than either
document used.

IT IS ANCHORED ON THE CHAIN, NOT ON A DOCUMENT. Its self-test reproduces the
six `tickStart` values that `test_L7_*` obtained from SIX REAL LAUNCHES against
the live Arc PoolManager. A port that agreed only with another port would be
the tautology this whole finding is about.

  python3 tools/v4-portal/verify-envelope.py
"""
from decimal import Decimal, getcontext
from math import isqrt
import random, sys

getcontext().prec = 90

MIN_TICK, MAX_TICK = -887272, 887272
MIN_SQRT = 4295128739
MAX_SQRT = 1461446703485210103287273052203988822378723970342
U256 = (1 << 256) - 1
Q96 = 1 << 96

_MAGIC = [
    (0x1, 0xfffcb933bd6fad37aa2d162d1a594001), (0x2, 0xfff97272373d413259a46990580e213a),
    (0x4, 0xfff2e50f5f656932ef12357cf3c7fdcc), (0x8, 0xffe5caca7e10e4e61c3624eaa0941cd0),
    (0x10, 0xffcb9843d60f6159c9db58835c926644), (0x20, 0xff973b41fa98c081472e6896dfb254c0),
    (0x40, 0xff2ea16466c96a3843ec78b326b52861), (0x80, 0xfe5dee046a99a2a811c461f1969c3053),
    (0x100, 0xfcbe86c7900a88aedcffc83b479aa3a4), (0x200, 0xf987a7253ac413176f2b074cf7815e54),
    (0x400, 0xf3392b0822b70005940c7a398e4b70f3), (0x800, 0xe7159475a2c29b7443b29c7fa6e889d9),
    (0x1000, 0xd097f3bdfd2022b8845ad8f792aa5825), (0x2000, 0xa9f746462d870fdf8a65dc1f90e061e5),
    (0x4000, 0x70d869a156d2a1b890bb3df62baf32f7), (0x8000, 0x31be135f97d08fd981231505542fcfa6),
    (0x10000, 0x9aa508b5b7a84e1c677de54f3e99bc9), (0x20000, 0x5d6af8dedb81196699c329225ee604),
    (0x40000, 0x2216e584f5fa1ea926041bedfe98), (0x80000, 0x48a170391f7dc42444e8fa2),
]


def sqrt_ratio_at_tick(tick: int) -> int:
    a = abs(tick)
    assert a <= MAX_TICK, "T"
    ratio = 0xfffcb933bd6fad37aa2d162d1a594001 if a & 1 else 1 << 128
    for bit, mag in _MAGIC[1:]:
        if a & bit:
            ratio = (ratio * mag) >> 128
    if tick > 0:
        ratio = U256 // ratio
    return (ratio >> 32) + (0 if ratio % (1 << 32) == 0 else 1)


def tick_at_sqrt_ratio(sp: int) -> int:
    assert MIN_SQRT <= sp < MAX_SQRT, "R"
    ratio = sp << 32
    msb = ratio.bit_length() - 1
    r = (ratio >> (msb - 127)) if msb >= 128 else (ratio << (127 - msb))
    log_2 = (msb - 128) << 64
    for i in range(63, 49, -1):
        r = (r * r) >> 127
        f = r >> 128
        log_2 |= f << i
        r >>= f
    log_sqrt10001 = log_2 * 255738958999603826347141
    lo = (log_sqrt10001 - 3402992956809132418596140100660247210) >> 128
    hi = (log_sqrt10001 + 291339464771989622907027621153398088495) >> 128
    if lo == hi:
        return lo
    return hi if sqrt_ratio_at_tick(hi) <= sp else lo


def align(tick: int, spacing: int = 200, away_from_zero_ties: bool = True) -> int:
    """`_alignToSpacing`. Solidity `/` and `%` truncate toward zero."""
    q = int(tick / spacing) if tick < 0 else tick // spacing
    r = tick - q * spacing
    if r >= spacing // 2:
        q += 1
    elif (r <= -(spacing // 2)) if away_from_zero_ties else (r < -(spacing // 2)):
        q -= 1
    return q * spacing


class Refused(Exception):
    pass


def sqrt_price_from_fdv(supply: int, fdv6: int, token_is0: bool) -> int:
    a0, a1 = (supply, fdv6) if token_is0 else (fdv6, supply)
    if a0 == 0 or a1 // a0 >= (1 << 128):
        raise Refused("PriceOutOfRange (ratio guard)")
    sp = isqrt((a1 << 128) // a0) << 32
    if sp < MIN_SQRT or sp >= MAX_SQRT:
        raise Refused("PriceOutOfRange (range check)")
    return sp


def tick_start(supply: int, fdv6: int, token_is0: bool, **kw):
    """Returns (tickStart, unsnapped). Raises Refused exactly where launch does."""
    if supply == 0 or fdv6 == 0:
        raise Refused("InvalidConfig")
    if supply > (1 << 127) - 1:
        raise Refused("SupplyTooLarge")
    sp = sqrt_price_from_fdv(supply, fdv6, token_is0)
    un = tick_at_sqrt_ratio(sp)
    ts = align(un, 200, **kw)
    if ts <= -887200 or ts >= 887200:
        raise Refused("TickRangeInvalid")
    return ts, un


LN10001 = Decimal(10001).ln() - Decimal(10000).ln()


def t_star(supply: int, fdv6: int, token_is0: bool) -> Decimal:
    """The EXACT real-valued tick of the ratio the caller asked for."""
    a0, a1 = (supply, fdv6) if token_is0 else (fdv6, supply)
    return (Decimal(a1).ln() - Decimal(a0).ln()) / LN10001


# ---------------------------------------------------------------- self-tests
def selftest():
    ok = True
    # (1) lattice round-trip: getTickAtSqrtRatio(getSqrtRatioAtTick(t)) == t
    bad = [t for t in list(range(-887200, 887201, 977)) + [-887272, 887271, 0, -1, 1]
           if tick_at_sqrt_ratio(sqrt_ratio_at_tick(t)) != t]
    print(f"  round-trip ticks           : {1817 if not bad else '?'} checked, mismatches {len(bad)}")
    ok &= not bad

    # (2) the report's own published intermediates
    ts, un = tick_start(10**27, 2500 * 10**6, True)
    print(f"  report intermediates       : tickStart {ts} unsnapped {un}   (report: -405400 / -405323)")
    ok &= (ts, un) == (-405400, -405323)

    # (3) THE CHAIN ANCHOR - the six tickStart values test_L7 read out of live
    #     StateView after six REAL launches through the Arc PoolManager.
    L7 = [
        (10**27, 14_160_676_954_845, True, -319000),
        (2_209_778_803_397_728_198_676_869_633_629, 187_049_714_894_776, True, -370200),
        (829_741_787_114_273_913_171_142_380_590, 5_952_813_850_322_309, True, -325800),
        (10**27, 2_500_000_000, True, -405400),
        (10**27, 14_160_676_954_845, False, 318800),
        (10**27, 2_500_000_000, False, 405400),
    ]
    mism = 0
    for s, f, t0, want in L7:
        got, _ = tick_start(s, f, t0)
        if got != want:
            mism += 1
            print(f"    MISMATCH supply={s} fdv={f} tokenIs0={t0}: model {got} vs chain {want}")
    print(f"  live-launch anchor (L7)    : 6 points, mismatches {mism}")
    ok &= mism == 0
    return ok


def report_grid():
    """The report's own grid: supply 1e27, fdv = 1 -> 1e20 stepping fdv*21/20 + 1."""
    pts, fdv = [], 1
    while fdv <= 10**20:
        pts.append(fdv)
        fdv = fdv * 21 // 20 + 1
    rows = []
    for f in pts:
        for t0 in (True, False):
            try:
                ts, un = tick_start(10**27, f, t0)
            except Refused:
                continue
            e = Decimal(ts) - t_star(10**27, f, t0)
            rows.append((t0, f, ts, un, e))
    return rows


def main():
    print("=== SELF-TEST (must pass before any number below is believed) ===")
    if not selftest():
        print("SELF-TEST FAILED"); sys.exit(1)

    print("\n=== C3. THE REPORT'S OWN 1,786-POINT GRID, RE-PRICED ===")
    rows = report_grid()
    worst = max(abs(r[4]) for r in rows)
    over = [r for r in rows if abs(r[4]) > 100]
    print(f"  grid points priced (both orientations) : {len(rows)}")
    print(f"  worst |tickStart - t*|                 : {worst:.6f}")
    print(f"  points exceeding 100 ticks             : {len(over)} of {len(rows)}  ({100*len(over)/len(rows):.3f}%)")
    for t0, f, ts, un, e in over:
        print(f"    tokenIs0={t0}  fdv6 {f:>22}  tickStart {ts:>8}  |err| {abs(e):.6f}")
    # the report's instrument, for comparison
    print(f"  the OLD instrument  max|align(t)-t|    : {max(abs(r[3] - r[2]) for r in rows)}")

    print("\n=== C4. MY OWN SWEEP FOR THE BOUND ===")
    random.seed(20260905)
    N = 400_000
    worst_r, worst_pt, overs = Decimal(0), None, 0
    for _ in range(N):
        supply = random.randint(10**18, 10**33)
        fdv = random.randint(1, 10**9) * 10**6
        t0 = random.random() < 0.5
        try:
            ts, _ = tick_start(supply, fdv, t0)
        except Refused:
            continue
        e = abs(Decimal(ts) - t_star(supply, fdv, t0))
        if e > 100:
            overs += 1
        if e > worst_r:
            worst_r, worst_pt = e, (supply, fdv, t0, ts)
    print(f"  realistic band  supply 1e18-1e33, FDV $1-$1e9, n={N}")
    print(f"    sup |tickStart - t*|   : {worst_r:.6f}")
    print(f"    exceeding 100 ticks    : {overs}  ({100*overs/N:.3f}%)")
    print(f"    worst point            : supply {worst_pt[0]} fdv6 {worst_pt[1]} tokenIs0 {worst_pt[2]} tickStart {worst_pt[3]}")

    print("\n=== C4b. IS 101 A BOUND OVER EVERYTHING `launch` ADMITS? ===")
    worst_a, pt_a, n_a, over_a = Decimal(0), None, 0, 0
    for _ in range(200_000):
        supply = random.randint(1, (1 << 127) - 1)
        fdv = random.randint(1, 10**24)
        t0 = random.random() < 0.5
        try:
            ts, _ = tick_start(supply, fdv, t0)
        except Refused:
            continue
        n_a += 1
        e = abs(Decimal(ts) - t_star(supply, fdv, t0))
        if e > 101:
            over_a += 1
        if e > worst_a:
            worst_a, pt_a = e, (supply, fdv, t0, ts)
    print(f"  admitted launches sampled : {n_a}")
    print(f"    sup |tickStart - t*|    : {worst_a:.4f}")
    print(f"    exceeding 101 ticks     : {over_a}  ({100*over_a/max(n_a,1):.3f}% of admitted)")
    print(f"    worst point             : supply {pt_a[0]} fdv6 {pt_a[1]} tokenIs0 {pt_a[2]} tickStart {pt_a[3]}")

    print("\n=== C4c. WHERE THE 101 COMES FROM: THE TIE-BREAK, ISOLATED ===")
    same = tie = 0
    worst_tz = Decimal(0)
    for t0, f, ts, un, e in rows:
        ts2 = align(un, 200, away_from_zero_ties=False)
        if ts2 == ts:
            same += 1
        else:
            tie += 1
        e2 = abs(Decimal(ts2) - t_star(10**27, f, t0))
        if e2 > worst_tz:
            worst_tz = e2
    print(f"  same grid, ties rounded TOWARD zero on the negative branch:")
    print(f"    points where tickStart moves : {tie} of {len(rows)}")
    print(f"    worst |tickStart - t*|       : {worst_tz:.6f}   (away-from-zero: {worst:.6f})")


if __name__ == "__main__":
    main()
