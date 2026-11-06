#!/usr/bin/env python3
"""R16b: the test-only Portal 8 library copies in contracts-portal9/test/p8diff/v5/ differ from the byte-matched
std-JSON (portal8-baseline/ArgusV5RewardedToken/ArgusV5RewardedToken.std.json) by the 4-line origin header and the
pragma line only (spec v2.20 §0.11 Q9b). Exit 1 on any other difference."""
import json
import os
import sys

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
STD = os.path.join(ROOT, "portal8-baseline", "ArgusV5RewardedToken", "ArgusV5RewardedToken.std.json")
V5 = os.path.join(ROOT, "contracts-portal9", "test", "p8diff", "v5")
FILES = {"ArgusV5RewardAccounting.sol": "src/libraries/ArgusV5RewardAccounting.sol", "FullMath.sol": "src/libraries/FullMath.sol"}

src = json.load(open(STD))["sources"]
bad = 0
for name, path in FILES.items():
    orig = src[path]["content"]
    copy = open(os.path.join(V5, name), encoding="utf-8").read()
    lines = copy.split("\n")
    header, body = lines[:4], "\n".join(lines[4:])
    ok = all(l.startswith("// ") for l in header) and body == orig.replace("pragma solidity 0.8.24;", "pragma solidity 0.8.26;", 1) \
        and orig.count("pragma solidity 0.8.24;") == 1
    print(("OK  " if ok else "DIFF"), name, "<-", path)
    bad += not ok
sys.exit(1 if bad else 0)
