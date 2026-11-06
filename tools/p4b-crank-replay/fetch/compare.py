"""Compare my rebuilt sets against Andrew's for blocks <= APIN. Writes compare.json. No RPC."""
import json, os
from fetch_consts import *

OUT = os.path.dirname(os.path.abspath(__file__))
AND = os.path.join(os.environ["TMPDIR"], "r10", "andrew", "crank_replay", "data")
res = {}


def ld(p):
    return json.load(open(p))


def ident(l):
    return (l["x"], l["i"], l["a"].lower(), tuple(t.lower() for t in l["t"]), l["d"].lower())


for n in ["burnx", "liqx", "lockx", "locker", "hook"]:
    mine = [l for l in ld(os.path.join(OUT, "logs_%s.json" % n)) if l["b"] <= APIN]
    his = ld(os.path.join(AND, "logs_%s.json" % n))
    his_after = [l for l in his if l["b"] > APIN]
    M = {ident(l) for l in mine}
    H = {ident(l) for l in his}
    only_m = [l for l in mine if ident(l) not in H]
    only_h = [l for l in his if ident(l) not in M]
    res[n] = {"mine": len(mine), "his": len(his), "identical": len(M & H), "mine_dupes": len(mine) - len(M),
              "his_dupes": len(his) - len(H), "his_after_pin": len(his_after),
              "only_mine": only_m[:10], "only_his": only_h[:10], "n_only_mine": len(only_m), "n_only_his": len(only_h),
              "his_block_range": [min(l["b"] for l in his), max(l["b"] for l in his)] if his else None}

# launched / bundles (records, not logs)
for n, fields in [("launched", ["token", "creator", "hook", "escrow", "locker", "positionId", "tickStart", "tickBond", "block", "tx", "logIndex"]),
                  ("bundles", ["wallets", "quoteIn", "tokensOut", "block", "tx"])]:
    mine = {k: v for k, v in ld(os.path.join(OUT, n + ".json")).items() if v["block"] <= APIN}
    his = ld(os.path.join(AND, n + ".json"))
    norm = lambda v: tuple(str(v[f]).lower() for f in fields)
    same = sum(1 for k in mine if k in his and norm(mine[k]) == norm(his[k]))
    diff = [(k, mine.get(k), his.get(k)) for k in set(mine) | set(his) if k not in mine or k not in his or norm(mine[k]) != norm(his[k])]
    res[n] = {"mine": len(mine), "his": len(his), "identical": same, "n_diff": len(diff), "diff": diff[:10]}

json.dump(res, open(os.path.join(OUT, "compare.json"), "w"), indent=1)
for n, r in res.items():
    print(n, {k: v for k, v in r.items() if k not in ("only_mine", "only_his", "diff")})
    for k in ("only_mine", "only_his", "diff"):
        if r.get(k):
            print("  ", k, json.dumps(r[k][:3])[:600])
