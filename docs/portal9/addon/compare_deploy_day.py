#!/usr/bin/env python3
"""Run D3 (T7): the deploy-day files a rehearsal just wrote, against the committed `.anvil` set (`git show HEAD:<file>`).
Byte-identical, or for a canary or fund batch the words that differ, each named: it fails on any other difference (a target,
a selector, a call's count, a word outside the time- and price-dependent set of the runbook's §9). Read-only."""
import json
import os
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
D = "docs/portal9/deploy/"
EXACT = ["portal9-predicted-addresses.anvil.json", "portal9-safe-bundle-configure.anvil.json",
         "portal9-safe-bundle-configure.anvil.md", "portal9-safe-bundle-baskets.anvil.json",
         "portal9-safe-bundle-baskets.anvil.md", "portal9-safe-bundle-canary-claims.anvil.json",
         "portal9-safe-bundle-canary-claims.anvil.md"]
CANARIES = ["USDC", "EURC", "cirBTC", "XAUM", "ARGUS", "bUSDC-EURC", "bUSDC-ARGUS"]
# Portal.launch's head words (the runbook's §6.3): 15 openingBuyQuote, 17 minTokensOut, 22 maxSeedQuote, 23 expectedTermsHash
# (a basket's terms follow its price), 24 deadline.
LAUNCH_WORDS = {15: "openingBuyQuote", 17: "minTokensOut", 22: "maxSeedQuote", 23: "expectedTermsHash", 24: "deadline"}
APPROVE_MINT = {"0x095ea7b3": {1: "approve amount"}, "0x94bf804d": {0: "mint amount"}, "0xa9059cbb": {1: "transfer amount"}}


def head(f):
    return subprocess.run(["git", "-C", REPO, "show", f"HEAD:{D}{f}"], capture_output=True, check=True).stdout


def words(data):
    return [data[10 + k:10 + k + 64] for k in range(0, len(data) - 10, 64)]


def compare_batch(f):
    a, b = json.loads(head(f)), json.load(open(os.path.join(REPO, D, f)))
    bad, seen = [], {}
    if len(a["transactions"]) != len(b["transactions"]):
        bad.append("another number of calls")
    ma, mb = dict(a["meta"]), dict(b["meta"])
    ma.pop("checksum"), mb.pop("checksum")  # it follows the transactions
    if ma != mb:
        bad.append("another meta")
    for i, (x, y) in enumerate(zip(a["transactions"], b["transactions"])):
        if x["to"] != y["to"] or x["value"] != y["value"] or x["data"][:10] != y["data"][:10] or len(x["data"]) != len(y["data"]):
            bad.append(f"call {i}: another target, value, selector or length")
            continue
        allowed = LAUNCH_WORDS if x["data"][:10] == "0x5c093a86" else APPROVE_MINT.get(x["data"][:10], {})
        for j, (u, v) in enumerate(zip(words(x["data"]), words(y["data"]))):
            if u != v:
                if j not in allowed:
                    bad.append(f"call {i} word {j}: outside the time- and price-dependent set")
                else:
                    seen[allowed[j]] = seen.get(allowed[j], 0) + 1
    return bad, seen


def main():
    ok = True
    for f in EXACT:
        same = head(f) == open(os.path.join(REPO, D, f), "rb").read()
        ok &= same
        print(f"{'byte-identical' if same else 'DIFFERS':16} {f}")
    a, b = json.loads(head("portal9-canary-manifest.anvil.json")), json.load(open(os.path.join(REPO, D, "portal9-canary-manifest.anvil.json")))
    fa, fb = a["fund"].pop("sha256"), b["fund"].pop("sha256")
    same = a == b
    ok &= same
    print(f"{'equal' if same else 'DIFFERS':16} portal9-canary-manifest.anvil.json, but fund.sha256 ({fa[:12]}... -> {fb[:12]}...), which follows the fund file")
    for name in [f"canary-{c}" for c in CANARIES] + ["canary-fund"]:
        f = f"portal9-safe-bundle-{name}.anvil.json"
        bad, seen = compare_batch(f)
        ok &= not bad
        print(f"{'time/price only' if not bad else 'DIFFERS':16} {f}: {seen if not bad else bad}")
    print("deploy day: " + ("every target, selector and call the same; every other byte the same" if ok else "DIFFERS"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
