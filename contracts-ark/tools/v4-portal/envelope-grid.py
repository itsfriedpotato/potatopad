#!/usr/bin/env python3
"""F2 REPRODUCTION. Re-runs V4_PORTAL_REPORT.md's OWN 1,786-point FDV grid and
reports both quantities side by side:

  - what the report's instrument measured: |_align(t) - t|, which is bounded by
    spacing/2 for every int24 ever and therefore cannot report anything but 100;
  - what matters: |tickStart - t*|, where t* is the exact real-valued tick of the
    ratio the caller REQUESTED, at 80 significant digits.

The overrun is inside the report's own grid. Run from contracts-ark/:
    python3 tools/v4-portal/envelope-grid.py
"""
import sys, os
from decimal import Decimal, getcontext
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tickmath as tm

getcontext().prec = 80

def main():
    supply = 10**27
    pts = 0
    worst_old = 0
    worst_new = Decimal(0)
    worst_pt = None
    over = []

    fdv = 1
    while fdv <= 10**20:                      # the report's own grid, exactly
        for o in (True, False):
            ok, raw, uns, ts = tm.sqrt_start(o, supply, fdv)
            if not ok:
                continue
            pts += 1
            worst_old = max(worst_old, abs(ts - uns))
            err = abs(Decimal(ts) - tm.exact_tick(o, supply, fdv))
            if err > worst_new:
                worst_new, worst_pt = err, (o, fdv, ts, uns)
            if err > 100:
                over.append((o, fdv, ts, uns, err))
        fdv = (fdv * 21) // 20 + 1

    print(f"grid points priced (both orientations)     {pts}")
    print(f"THE REPORT'S INSTRUMENT   |align(t) - t|   {worst_old}")
    print(f"THE QUANTITY THAT MATTERS |tickStart - t*| {worst_new:.6f}")
    print(f"points exceeding 100 ticks                 {len(over)} of {pts}"
          f"   ({100.0*len(over)/pts:.3f}%)")
    print()
    for o, fdv, ts, uns, e in over:
        print(f"  tokenIs0={str(o):5s} fdv6={fdv:>22d}  tickStart={ts:>8d}"
              f"  unsnapped={uns:>8d}  |err|={e:.6f}")

    # POSITIVE CONTROL for the model itself: it must reproduce the report's own
    # published intermediates. If this line changes, the model drifted, not the
    # Portal.
    ok, _, uns, ts = tm.sqrt_start(True, 10**27, 2_500_000_000)
    assert (ts, uns) == (-405400, -405323), (ts, uns)
    print("\nCONTROL: reproduces the report's published tickStart/unsnapped "
          "(-405400 / -405323) at supply 1e27, FDV $2,500 - OK")

if __name__ == "__main__":
    main()
