#!/usr/bin/env python3
"""CLOSING PASS INSTRUMENT (close/v4-portal). WHERE THE 101-TICK BOUND HOLDS.

WHY THIS EXISTS. `V4_PORTAL_VERIFICATION.md` V3 found that R1 publishes
"THE BOUND IS `spacing/2 + 1` = 101 TICKS, OPEN" with no scope and instructs
another codebase to carry it, while over the space `launch` admits a geometric
sweep put 2.20% over 101 with a worst case of 5,305.73 ticks. IT DID NOT COMMIT
THE SWEEP - only the numbers. That is the same defect the remediation convicted
the audit of ("the audit's own reproductions were not runnable"), one document
along, so this instrument is committed and its two anchor points are checked
against the published figures before anything else is believed.

WHAT IT ADDS. A percentage over a geometric ladder is a statistic about the
LADDER, not about `launch`: every ladder reconstructible from the
verification's own description of its grid gives 0.5-0.7%, not 2.20%. A
correction that instructs another codebase needs a REGION, not a rate, so the
region is derived here in closed form and then checked empirically.

  python3 tools/v4-portal/close-envelope-region.py

The pricing model is `verify-envelope.py`'s, loaded rather than re-copied, so
this inherits its self-test - including the six `tickStart` values `test_L7`
read out of live StateView after six real launches through the Arc PoolManager.
"""
from decimal import Decimal, getcontext
from math import ceil, isqrt
import importlib.util
import os
import random
import sys

getcontext().prec = 90

_HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("verify_envelope", os.path.join(_HERE, "verify-envelope.py"))
_ve = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_ve)

tick_start, t_star, Refused, selftest = _ve.tick_start, _ve.t_star, _ve.Refused, _ve.selftest
MIN_SQRT = _ve.MIN_SQRT
I128_MAX = (1 << 127) - 1
LN10001 = Decimal(10001).ln() - Decimal(10000).ln()


def q_of(supply, fdv6, token_is0):
    """`Math.sqrt(ratioX128)` - the floored integer square root the Portal takes."""
    a0, a1 = (supply, fdv6) if token_is0 else (fdv6, supply)
    return isqrt((a1 << 128) // a0)


def worst_floor_ticks(q):
    """Sup over f in [0,1) of the tick cost of flooring sqrt to q: 2*log_1.0001((q+f)/q)."""
    return (2 * (Decimal(q + 1).ln() - Decimal(q).ln())) / LN10001


def err(supply, fdv6, token_is0):
    ts, un = tick_start(supply, fdv6, token_is0)
    return abs(Decimal(ts) - t_star(supply, fdv6, token_is0)), ts, un


def main():
    print("=== SELF-TEST (inherited from verify-envelope.py; chain-anchored) ===")
    if not selftest():
        print("SELF-TEST FAILED"); sys.exit(1)

    print("\n=== 1. THE TWO ANCHOR POINTS THE RECORD ALREADY CARRIES ===")
    ok = True
    for label, s, f, t0, want_err, want_ts in [
        ("verification V3 worst  (1e38, fdv6 2, tokenIs0)", 10**38, 2, True, Decimal("5305.7346"), -873400),
        ("audit E.5              (4.927e37, fdv6 1)       ",
         49269609804781974438694403402127765867, 1, True, Decimal("5452.8975"), -873400),
    ]:
        e, ts, un = err(s, f, t0)
        hit = (round(e, 4) == want_err) and ts == want_ts
        ok &= hit
        print(f"  {label}: tickStart {ts} unsnapped {un} |err| {e:.4f}  q={q_of(s,f,t0)}  "
              f"{'REPRODUCED' if hit else 'MISMATCH (want ' + str(want_err) + ')'}")
    if not ok:
        print("  ANCHOR MISMATCH - the model has drifted; nothing below is evidence."); sys.exit(1)

    print("\n=== 2. THE MECHANISM, IN CLOSED FORM - AND THERE ARE TWO FLOORS, NOT ONE ===")
    print("  MY FIRST DERIVATION OF THIS SECTION WAS WRONG AND SECTION 4's CONTROL CAUGHT")
    print("  IT. I bounded only the sqrt floor, concluded `q >= 20001 => |err| < 101`, and")
    print("  the empirical check returned 8 counterexamples. The missing term is the")
    print("  SECOND floor, in `getTickAtSqrtRatio`. Both are below.")
    print()
    print("    t*  the exact real tick of the ratio the caller asked for")
    print("    q   = Math.sqrt(ratioX128); FLOOR ONE. The realised price is q^2/2^128")
    print("        against a requested (q+f)^2/2^128, f in [0,1), which costs")
    print("            c = 2*log_1.0001((q+f)/q)  ticks,  sup over f  c_max(q) = 2*log_1.0001((q+1)/q)")
    print("    un  = getTickAtSqrtRatio(q<<32); FLOOR TWO. `un = floor(t* - c)`, so as soon")
    print("        as c carries t* across an integer tick, un drops a WHOLE TICK below")
    print("        floor(t*) - and that whole tick propagates through the snap.")
    print("    tickStart = _alignToSpacing(un),  |tickStart - un| <= spacing/2 = 100")
    print()
    print("  Writing k = floor(t*) and un = k - j, the error telescopes to")
    print("      |tickStart - t*| <= 100 + 1 + j,  open,   with j = k - floor(t* - c) <= ceil(c_max(q))")
    print("  so THE BOUND IS  101 + ceil(c_max(q)),  OPEN.  R1's published 101 is the")
    print("  c = 0 idealisation. c is never 0, so 101 IS NOT A BOUND ANYWHERE - it is an")
    print("  excellent approximation wherever c_max(q) is tiny, and nothing more.")
    print()
    print(f"  {'q':>12}  {'c_max(q) ticks':>18}  {'bound = 101+ceil(c_max)':>24}")
    for q in [2, 3, 5, 10, 100, 1000, 5000, 10000, 20000, 20001, 10**5, 10**7, 10**10]:
        c = worst_floor_ticks(q)
        print(f"  {q:>12}  {c:>18.6f}  {101 + ceil(c):>24}")

    q_star = 2
    while worst_floor_ticks(q_star) >= 1:
        q_star += 1
    print(f"\n  q >= {q_star} is where c_max drops below one tick, so the bound there is 102,")
    print(f"  open - ONE MORE THAN PUBLISHED. Below q = {q_star} it grows without limit, to")
    print(f"  {101 + ceil(worst_floor_ticks(2))} at the floor q = 2, which is where both anchor points in section 1 sit.")

    ratio_star = Decimal(q_star * q_star) / Decimal(2**128)
    print("\n=== 3. THE SAME REGION IN THE CALLER'S OWN VARIABLES ===")
    print(f"  q >= {q_star}  <=>  ratio >= {q_star}^2 / 2^128 = {ratio_star:.6e}, where")
    print("      ratio = fdv6 / supply      when the token is currency0")
    print("      ratio = supply / fdv6      when the token is currency1")
    print("  Worked for currency0 (60% of launches by the report's own census), because the")
    print("  abstract form hides how far away the corner is:")
    for supply, human in [(10**27, "1e9 tokens @ 18dp"), (10**30, "1e12 tokens @ 18dp"),
                          (10**33, "1e15 tokens @ 18dp"), (10**36, "1e18 tokens @ 18dp"),
                          (I128_MAX, "int128.max, the ceiling")]:
        need6 = ratio_star * Decimal(supply)
        print(f"    supply 1e{len(str(supply))-1:<3} ({human:<24}) leaves the 102-bound only below "
              f"FDV ${need6/Decimal(10**6):.3e}"
              + ("   <- UNREACHABLE, fdv6 >= 1 already clears it" if need6 <= 1 else ""))

    print("\n=== 4. BOTH BOUNDS, CHECKED RATHER THAN ASSERTED ===")
    random.seed(20260905)
    trials = []
    for _ in range(150_000):
        trials.append((random.randint(1, I128_MAX), random.randint(1, 10**24), random.random() < 0.5))
    # Deliberately over-sample the corner: a UNIFORM sample of the admitted space
    # never lands there (the verification measured 200,000 points, zero over 101),
    # which is exactly why the corner went unnoticed for three documents.
    for _ in range(150_000):
        e = random.randint(25, 38)
        trials.append((min(random.randint(10**e, 10**(e + 1) - 1), I128_MAX),
                       random.randint(1, 10**5), random.random() < 0.5))
    buckets, over_pub, over_bound, n, sup = {}, 0, 0, 0, Decimal(0)
    worst_pub = None
    for supply, fdv6, t0 in trials:
        try:
            e, ts, un = err(supply, fdv6, t0)
        except Refused:
            continue
        n += 1
        q = q_of(supply, fdv6, t0)
        b = 101 + ceil(worst_floor_ticks(q))
        if e > 101:
            over_pub += 1
            if q >= q_star and (worst_pub is None or e > worst_pub[1]):
                worst_pub = (q, e, supply, fdv6, t0)
        if e > b:
            over_bound += 1
        sup = max(sup, e)
        key = 0 if q < 3 else 1 if q < 10 else 2 if q < 10**3 else 3 if q < q_star else 4
        d = buckets.setdefault(key, {"n": 0, "sup": Decimal(0), "o": 0})
        d["n"] += 1; d["sup"] = max(d["sup"], e); d["o"] += (e > 101)
    names = {0: "q = 2 (the floor)", 1: "3 <= q < 10", 2: "10 <= q < 1e3",
             3: f"1e3 <= q < {q_star}", 4: f"q >= {q_star}"}
    print(f"  admitted launches sampled : {n}    sup |tickStart - t*| : {sup:.4f}")
    for k in sorted(buckets):
        d = buckets[k]
        print(f"    {names[k]:<22} n={d['n']:>7}  sup={d['sup']:>12.4f}  over 101 = {d['o']:>6}")
    print(f"\n  exceeding R1's published 101      : {over_pub}")
    print(f"  exceeding 101 + ceil(c_max(q))    : {over_bound}      <- MUST BE ZERO")
    if worst_pub:
        q_w, e_w, s_w, f_w, t_w = worst_pub
        print(f"  worst breach of 101 with c_max < 1 tick : |err| {e_w:.6f} at q = {q_w}")
        print(f"    input: supply {s_w}  fdv6 {f_w} (= ${Decimal(f_w)/Decimal(10**6):.2e})  tokenIs0 {t_w}")
        print("    This is still a corner - it is not a launch anyone would make - and it is")
        print("    NOT the claim being made here. The claim is narrower and it is structural:")
        print("    a breach of 101 needs only the SECOND floor to carry one tick, which costs")
        print("    no extreme input at all, only c_max(q) worth of luck. 101 is therefore an")
        print("    EMPIRICAL fact about a sampled band, never a theorem. 102 is the theorem.")
    if over_bound:
        print("\n  *** THE DERIVED BOUND IS WRONG. Nothing above is evidence. ***")
        sys.exit(1)

    print("\n=== 5. THE BAND R1 IS ACTUALLY ABOUT ===")
    random.seed(20260905)
    qs, nb, supb, ob = [], 0, Decimal(0), 0
    for _ in range(400_000):
        s2 = random.randint(10**18, 10**33)
        f2 = random.randint(1, 10**9) * 10**6
        t2 = random.random() < 0.5
        try:
            e, _, _ = err(s2, f2, t2)
        except Refused:
            continue
        nb += 1; qs.append(q_of(s2, f2, t2)); supb = max(supb, e); ob += (e > 101)
    qs.sort()
    print(f"  supply 1e18-1e33, FDV $1-$1e9, n={nb}   (the verification's own band and seed)")
    print(f"    sup |tickStart - t*|  : {supb:.6f}      exceeding 101 : {ob}")
    print(f"    q  min {qs[0]}  median {qs[nb//2]}")
    print(f"    c_max at the band's SMALLEST q : {worst_floor_ticks(qs[0]):.3e} ticks")
    print("  So in the band anyone will actually launch in, 101 is an excellent EMPIRICAL")
    print("  approximation - the chance of the second floor carrying a tick is about")
    print(f"  c_max, i.e. {float(worst_floor_ticks(qs[0])):.1e} at the very worst q here and ~1e-23 at the median -")
    print("  and 102 is the THEOREM. Both belong in a sentence that instructs another pad.")

    print("\n=== 6. WHY THIS PUBLISHES A REGION AND NOT A RATE ===")
    def sweep(sups, fdvs, label):
        rows = []
        for s3 in sups:
            for f3 in fdvs:
                for t3 in (True, False):
                    try:
                        e, _, _ = err(s3, f3, t3)
                    except Refused:
                        continue
                    rows.append(e)
        over = [e for e in rows if e > 101]
        print(f"  {label:<44} n={len(rows):>6}  sup={max(rows):>10.4f}  over 101={len(over):>3} ({100*len(over)/len(rows):.2f}%)")
    dec = lambda lo, hi: [10**k for k in range(lo, hi + 1)]
    d125 = lambda lo, hi: sorted({m * 10**k for k in range(lo, hi + 1) for m in (1, 2, 5) if m * 10**k <= 10**hi})
    sweep(dec(1, 38) + [I128_MAX], dec(0, 24), "decades x decades (+int128.max)")
    sweep(dec(1, 38) + [I128_MAX], d125(0, 24), "decades x 1-2-5   (+int128.max)")
    sweep(d125(1, 38) + [I128_MAX], d125(0, 24), "1-2-5   x 1-2-5   (+int128.max)")
    print("  V3 published 1,090 points / 24 over / 2.20% from a grid it did NOT commit.")
    print("  None of the ladders its own description admits reproduces that rate; they")
    print("  span 0.5-0.7%, and the rate moves with the LADDER, because a geometric ladder")
    print("  decides for itself how much of the corner it visits. ITS WORST CASE IS EXACT")
    print("  (section 1) AND ITS RATE IS NOT A PROPERTY OF `launch`. A correction that")
    print("  instructs another codebase has to carry the REGION, which is sections 2-3.")


if __name__ == "__main__":
    main()
