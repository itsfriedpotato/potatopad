"""Build compact log sets from the cache only (no RPC). Then compare to Andrew's data."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import rpc
from fetch_consts import *

OUT = rpc.OUT
AND = os.path.join(os.environ["TMPDIR"], "r10", "andrew", "crank_replay", "data")


def key(l):
    return (l["b"], l["i"])


def s32(h):
    v = int(h, 16)
    return v - (1 << 256) if v >> 255 else v


def words(d):
    d = d[2:]
    return [d[i:i + 64] for i in range(0, len(d), 64)]


def addr(w):
    return "0x" + w[-40:]


portal = sorted(rpc.scan({"address": PORTAL}, START, END), key=key)
topics = sorted(rpc.scan({"topics": [[T_BURN, T_LIQ, T_LOCK] + T_HOOK + [T_PRIN]]}, START, END), key=key)

from collections import Counter
pc = Counter(l["t"][0] for l in portal)
print("portal logs", len(portal), "first block", portal[0]["b"] if portal else None, "by topic0", dict(pc))

launched, bundles = {}, {}
for l in portal:
    if l["t"][0] == T_LAUNCHED:
        w = words(l["d"])
        tok = addr(l["t"][1])
        launched[tok] = {"token": tok, "creator": addr(l["t"][2]), "hook": addr(w[0]), "escrow": addr(w[1]),
                         "locker": addr(w[2]), "positionId": int(w[3], 16), "tickStart": s32(w[4]), "tickBond": s32(w[5]),
                         "block": l["b"], "tx": l["x"], "logIndex": l["i"]}
    elif l["t"][0] == T_BUNDLE:
        w = words(l["d"])
        tok = addr(l["t"][1])
        assert tok not in bundles, tok
        bundles[tok] = {"wallets": int(w[0], 16), "quoteIn": int(w[1], 16), "tokensOut": int(w[2], 16), "block": l["b"], "tx": l["x"]}
print("launches", len(launched), "bundles", len(bundles))

hooks = {v["hook"] for v in launched.values()}
lockers = {v["locker"] for v in launched.values()}
assert len(hooks) == len(launched) and len(lockers) == len(launched)
EX = {"burnx": (EXEC[0], T_BURN), "liqx": (EXEC[1], T_LIQ), "lockx": (EXEC[2], T_LOCK)}
sets = {n: [l for l in topics if l["a"] == a and l["t"][0] == t] for n, (a, t) in EX.items()}
sets["hook"] = [l for l in topics if l["a"] in hooks and l["t"][0] in T_HOOK]
sets["locker"] = [l for l in topics if l["a"] in lockers and l["t"][0] == T_PRIN]
other = Counter((l["t"][0][:10]) for l in topics if not (l["a"] in hooks or l["a"] in lockers or l["a"] in EXEC))
print("topic-filter logs not from P8 hooks/lockers/executors (dropped):", sum(other.values()), dict(other))
# executor-topic logs from executor addresses with an unexpected topic, or hook topics from non-hooks among P8 set
for n in sets:
    print(n, len(sets[n]))


def write(name, obj):
    json.dump(obj, open(os.path.join(OUT, name), "w"))


write("logs_portal.json", portal)
for n, L in sets.items():
    write("logs_%s.json" % n, L)
write("launched.json", launched)
write("bundles.json", bundles)
