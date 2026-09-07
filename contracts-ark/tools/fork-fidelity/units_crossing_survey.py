#!/usr/bin/env python3
"""Where does a fork-derived number cross 6dp <-> 18dp, and does it go through ArgusUnits?

A crossing is any arithmetic that multiplies or divides by the 1e12 scale, plus
every call into the library that exists to perform it. The point of the survey
is the RAW column: a bare 1e12 does the same thing as `ArgusUnits.toUsdc6`
today and drifts away from it silently if either ever changes.

Classification is mechanical. The tolerance argument of `assertApproxEqRel` is
excluded by position, not by guesswork: forge-std reads it as a 1e18-scaled
percentage, so a 1e12 there is 0.0001%, not a scale factor.
"""
import os, re, sys, json

LIB_CALL = re.compile(r'ArgusUnits\.(toUsdc6|toNative18|isRepresentable|splitDust|SCALE)')
RAW_MUL  = re.compile(r'(?<![\w.])(\*|/)\s*(1e12|1_000_000_000_000|SCALE)(?![\w])')
RAW_MUL2 = re.compile(r'(?<![\w.])(1e12|1_000_000_000_000)\s*(\*|/)')
APPROX   = re.compile(r'assertApproxEq(Rel|Abs)')

def strip_comments(lines):
    """Yield (lineno, code) with // and /* */ removed. Conservative: a line that
    opens a block comment contributes only its prefix."""
    out, inblk = [], False
    for i, raw in enumerate(lines, 1):
        s = raw
        if inblk:
            if '*/' in s:
                s = s.split('*/', 1)[1]; inblk = False
            else:
                continue
        while '/*' in s:
            pre, rest = s.split('/*', 1)
            if '*/' in rest:
                s = pre + rest.split('*/', 1)[1]
            else:
                s = pre; inblk = True; break
        s = s.split('//', 1)[0]
        if s.strip():
            out.append((i, s))
    return out

def classify(code):
    lib = bool(LIB_CALL.search(code))
    raw = bool(RAW_MUL.search(code) or RAW_MUL2.search(code))
    if APPROX.search(code) and raw and not RAW_MUL2.search(code):
        # `assertApproxEqRel(a, b, 1e12, "...")` - 1e12 is the tolerance, and it
        # is not preceded by * or /. Only flag if a real operator is attached.
        if not re.search(r'(\*|/)\s*1e12', code):
            raw = False
    return lib, raw

def scan(roots):
    rows = []
    for root in roots:
        for dp, _, fns in os.walk(root):
            if 'node_modules' in dp or '/lib/' in dp + '/':
                continue
            for fn in sorted(fns):
                if not fn.endswith('.sol'):
                    continue
                p = os.path.join(dp, fn)
                if p.endswith('src/libraries/ArgusUnits.sol'):
                    continue
                lines = open(p, errors='replace').read().split('\n')
                for ln, code in strip_comments(lines):
                    lib, raw = classify(code)
                    if lib or raw:
                        rows.append({"file": p, "line": ln, "via_library": lib,
                                     "raw_1e12": raw, "code": code.strip()[:130]})
    return rows

if __name__ == "__main__":
    roots = sys.argv[1:] or ["src", "test", "script"]
    rows = scan(roots)
    raws = [r for r in rows if r["raw_1e12"] and not r["via_library"]]
    libs = [r for r in rows if r["via_library"]]
    both = [r for r in rows if r["raw_1e12"] and r["via_library"]]
    print(f"roots scanned      : {roots}")
    print(f"crossing sites     : {len(rows)}")
    print(f"  via ArgusUnits   : {len(libs)}")
    print(f"  RAW 1e12 only    : {len(raws)}")
    print(f"  both on one line : {len(both)}")
    print()
    print("--- RAW crossings (no ArgusUnits on the line) ---")
    for r in raws:
        print(f"  {r['file']}:{r['line']}")
        print(f"      {r['code']}")
    if os.environ.get("JSON"):
        open(os.environ["JSON"], "w").write(json.dumps(rows, indent=1))
