# Generic single-substring mutant. MUT_OLD must occur exactly MUT_N times
# (default 1); every occurrence is replaced with MUT_NEW.
import os, sys
p = sys.argv[1]
old = os.environ["MUT_OLD"]
new = os.environ["MUT_NEW"]
n = int(os.environ.get("MUT_N", "1"))
s = open(p).read()
got = s.count(old)
assert got == n, f"expected {n} occurrences of MUT_OLD, found {got}"
open(p, "w").write(s.replace(old, new))
