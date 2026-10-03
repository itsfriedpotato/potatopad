"""Pin files + eth_call config for cranked launches. Results cached in config_calls.json."""
import json, os, sys, time, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import rpc
from fetch_consts import *

T0 = time.time()
OUT = rpc.OUT
AND = os.path.join(os.environ["TMPDIR"], "r10", "andrew", "crank_replay", "data")
CC_F = os.path.join(OUT, "config_calls.json")
CC = json.load(open(CC_F)) if os.path.exists(CC_F) else {}
FORK = END

assert rpc.call("eth_chainId", []) == "0x13b2"

# pins
for name, b in [("pin_andrew.json", APIN), ("pin_fork.json", FORK)]:
    fn = os.path.join(OUT, name)
    if not os.path.exists(fn):
        blk = rpc.call("eth_getBlockByNumber", [hex(b), False])
        ts = int(blk["timestamp"], 16)
        json.dump({"pin": b, "timestamp": ts, "utc": datetime.datetime.utcfromtimestamp(ts).strftime("%Y-%m-%dT%H:%M:%SZ"),
                   "hash": blk["hash"]}, open(fn, "w"))
    print(name, open(fn).read())


def ec(to, data, block):
    k = "%s|%s|%d" % (to, data, block)
    if k not in CC:
        try:
            CC[k] = rpc.call("eth_call", [{"to": to, "data": data}, hex(block)])
        except RuntimeError as e:
            CC[k] = "ERROR:" + str(e)[:200]
        json.dump(CC, open(CC_F, "w"))
    return CC[k]


def u(h):
    return int(h, 16) if h and not h.startswith("ERROR") and h != "0x" else h


launched = json.load(open(os.path.join(OUT, "launched.json")))
by_tok = {}
for n in ["burnx", "liqx", "lockx"]:
    for l in json.load(open(os.path.join(OUT, "logs_%s.json" % n))):
        tok = "0x" + l["t"][1][-40:]
        d = by_tok.setdefault(tok, {"burnx": [0, 0], "liqx": [0, 0], "lockx": [0, 0]})
        d[n][0 if l["b"] <= APIN else 1] += 1
assert all(t in launched for t in by_tok), [t for t in by_tok if t not in launched]
print("cranked tokens total", len(by_tok), "with a crank <= APIN", sum(1 for d in by_tok.values() if any(v[0] for v in d.values())))

ESC = [("treasuryBps", "0x4dc10ea1"), ("burnBps", "0x53deb3d6"), ("liquidityBps", "0xc9f62af2"), ("lockBps", "0xec6315c2"),
       ("dividendBps", "0xe51fde32"), ("creatorBps", "0xde90e29b"), ("quoteAsset", "0xfdf262b7")]
HK = [("buyTaxBps", "0xc473413a"), ("sellTaxBps", "0xcffd129c"), ("quoteIsToken0", "0x9f12b90f")]


def read(tok, blk):
    L = launched[tok]
    r = {}
    for nm, sel in ESC:
        r["e." + nm] = u(ec(L["escrow"], sel, blk))
    r["e.quoteAsset"] = "0x" + ("%064x" % r["e.quoteAsset"])[-40:] if isinstance(r["e.quoteAsset"], int) else r["e.quoteAsset"]
    for nm, sel in HK:
        r["h." + nm] = u(ec(L["hook"], sel, blk))
    pm = ec(L["locker"], "0x791b98bc", blk)
    pm = "0x" + pm[-40:]
    r["positionManager"] = pm
    r["p.liq"] = u(ec(pm, "0x1efeed33" + "%064x" % L["positionId"], blk))
    r["quoteDecimals"] = u(ec(r["e.quoteAsset"], "0x313ce567", blk)) if r["e.quoteAsset"].startswith("0x") else None
    return r


# Probe historical state once: escrow treasuryBps of the first cranked token at APIN must not error.
st = json.load(open(os.path.join(AND, "state.json")))["state"]
cfg = {"note": "eth_call at atAndrewPin=23046572 (historical state, full field set) for launches <= 23046572; atForkPin=23926200: p.liq only for those, full field set for launches after 23046572",
       "tokens": {}}
mism = []
for tok in sorted(by_tok, key=lambda t: launched[t]["block"]):
    e = {"counts": {k: {"lePin": v[0], "afterPin": v[1]} for k, v in by_tok[tok].items()}, "launchBlock": launched[tok]["block"]}
    if launched[tok]["block"] <= APIN:
        e["atAndrewPin"] = read(tok, APIN)
        if tok in st:
            for k, v in e["atAndrewPin"].items():
                if k in st[tok] and str(st[tok][k]).lower() != str(v).lower() and not (k == "h.quoteIsToken0" and int(st[tok][k]) == v):
                    mism.append((tok, k, v, st[tok][k]))
        else:
            mism.append((tok, "missing in state.json", None, None))
    if launched[tok]["block"] <= APIN:
        # escrow bps/quoteAsset are set once in bind() (AlreadyBound guard), hook taxes are immutable:
        # at the fork pin only the position liquidity is re-read.
        L = launched[tok]
        pm = e["atAndrewPin"]["positionManager"]
        e["atForkPin"] = {"p.liq": u(ec(pm, "0x1efeed33" + "%064x" % L["positionId"], FORK))}
    else:
        e["atForkPin"] = read(tok, FORK)
    cfg["tokens"][tok] = e
    print(tok, "ok", rpc.STATS["calls"], flush=True)
cfg["mismatches_vs_state_json"] = mism
json.dump(cfg, open(os.path.join(OUT, "config.json"), "w"), indent=1)
print("mismatches", len(mism), mism[:10])
errs = [(t, b, k, v) for t, e in cfg["tokens"].items() for b in ("atAndrewPin", "atForkPin") if b in e for k, v in e[b].items() if isinstance(v, str) and v.startswith("ERROR")]
print("call errors", len(errs), errs[:5])
rpc.STATS["wall"] += time.time() - T0
rpc.save_stats()
