#!/usr/bin/env python3
"""Run D1: the cost to manipulate a recorded v4 price (models M2 / M3), with tools/deploy-config/measure.py's own push
model (`round_cost_usd`, copied here verbatim so this file imports nothing audited) and its window rule
cost(W) = per_push x (1 + W / t_arb). Offline; the pool figures are the fork reads recorded in V4_QUOTE_READER_DESIGN.md.
Usage: manipulation_math.py   (prints the tables the design doc quotes)"""
import math


def round_cost_usd(L, sqrt_p, fee_ppm, quote_is_token0, move_bps, usd_per_token1_raw):
    """measure.py round_cost_usd (run A11), verbatim: one push of the quote's USD price by move_bps in a constant-L
    range, in the cheaper direction. Returns (loss + fee, notional) in USD."""
    best = None
    for up in (True, False):
        r = 1 + move_bps / 10_000 if up else 1 - move_bps / 10_000
        p_ratio = r if quote_is_token0 else 1 / r
        s0 = sqrt_p / (1 << 96)
        s1 = s0 * math.sqrt(p_ratio)
        p0 = s0 * s0
        dy = L * (s1 - s0)
        dx = L * (1 / s1 - 1 / s0)
        loss = dy + dx * p0
        notional = max(dy, 0) + max(dx, 0) * p0
        cost = (loss + notional * fee_ppm / 1e6) * usd_per_token1_raw
        if best is None or cost < best[0]:
            best = (cost, notional * usd_per_token1_raw)
    return best


def no_arb_hold_cost(L, sqrt_p, quote_is_token0, move_bps, usd_per_token1_raw, buy_bps, sell_bps):
    """A pool with no second venue (an Argus token's only pool): nobody arbitrages the push back, so the attacker pushes
    once, holds through the window and unwinds against the same curve. With the TaxHook's LP fee of 0 the curve gives
    the round trip back except the two tax legs: cost ~ notional x (buy + sell tax). (Market risk while holding is
    ignored: it is not a cost an attacker must pay, only one it may.)"""
    _, notional = round_cost_usd(L, sqrt_p, 0, quote_is_token0, move_bps, usd_per_token1_raw)
    return notional * (buy_bps + sell_bps) / 10_000, notional


def show(name, L, sqrt_p, fee_ppm, q0, usd_per_t1, windows=(600, 1800, 3600), arbs=(12, 60, 600)):
    print(f"\n{name}: L={L:,} sqrtP={sqrt_p} fee={fee_ppm} ppm")
    s = sqrt_p / (1 << 96)
    print(f"  virtual reserves: token1 {L * s * usd_per_t1:,.0f} USD-equivalent")
    for mv in (500, 1000, 5000):
        c, n = round_cost_usd(L, sqrt_p, fee_ppm, q0, mv, usd_per_t1)
        print(f"  push {mv / 100:.0f}%: per push ${c:,.2f} (notional ${n:,.0f})")
        for w in windows:
            row = ", ".join(f"t_arb {a}s ${c * (1 + w / a):,.0f}" for a in arbs)
            print(f"    hold {w}s with arbitrage: {row}")


if __name__ == "__main__":
    # (a) WETH/USDC hookless v4 fee 2500 at the fork block 28,876,000: WETH token0, USDC token1 (1 raw = 1e-6 USD)
    show("WETH/USDC v4 0x0e37... (fork 28,876,000)", 1_062_904_047_299_574, 3_763_431_691_081_897_663_326_703, 2500,
         True, 1e-6)
    # Argus-style hooked pools: no arbitrage, tax both legs; virtual USDC reserves y_v = L * sqrtP (USDC = token1 or 0)
    print("\nArgus token's own hooked pool (no second venue; LP fee 0; tax per leg):")
    for yv in (10_000, 50_000, 250_000, 1_000_000):
        for taxes in ((100, 100), (300, 500), (1000, 1000)):
            for mv in (500, 10000):
                notional = yv * (math.sqrt(1 + mv / 10_000) - 1)  # USDC in, to raise the price by mv
                cost = notional * sum(taxes) / 10_000
                print(f"  y_v ${yv:>9,}  tax {taxes[0] / 100:.0f}%/{taxes[1] / 100:.0f}%  push {mv / 100:>3.0f}%: "
                      f"notional ${notional:>10,.0f}, hold cost ${cost:>8,.0f} (any window)")
