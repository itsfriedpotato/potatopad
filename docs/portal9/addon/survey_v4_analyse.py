#!/usr/bin/env python3
"""Run D1 (V4 quote add-on design), survey step 2: classify the v4 pools initialised between the Run A12 index's cursor
and the fork block (survey_v4_init_scan.py's output) together with the committed hookless QUOTE/USDC index
(docs/portal9/deploy/portal9-v4-pools.json), then, for the assets with a live hookless pool against USDC or native,
serially read (rpc.py: 1 request a second on the official host) each pool's in-range liquidity and price at BLOCK, the
token's symbol and decimals, and whether a Uniswap v3 / Aero Lite / Aero CL USDC pool exists for it (its factory's
getPool on every tier). Read-only; ARC_RPC_URL from the environment.
Usage: survey_v4_analyse.py SCAN_JSON BLOCK OUT_JSON [TOP_N]"""
import json, math, os, sys
from collections import Counter, defaultdict
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "..", "tools", "deploy-config"))
import rpc  # noqa: E402

PM = "0x8366a39CC670B4001A1121B8F6A443A643e40951"
USDC = "0x3600000000000000000000000000000000000000"
NATIVE = "0x0000000000000000000000000000000000000000"
V3 = ("0xf0db7b58379503491d857dB50AC9ece64c653918", "getPool(address,address,uint24)", [100, 500, 3000, 10000])
AERO = ("0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03", "getPool(address,address,int24)", [1, 10, 50, 100, 200, 2000])
AERO_CL = ("0x7F83235643181E440433400a027618Cd50879751", "getPool(address,address,int24)",
           [1, 10, 50, 100, 150, 200, 250])
POOLS_SLOT = 6
MAX_POOLS_READ = 8  # per token: the newest hookless USDC / native pools (request budget)


def w(x):
    return "%064x" % (x % (1 << 256))


def addr_word(a):
    return "0" * 24 + a.lower()[2:]


def main():
    scan_path, block, out = sys.argv[1], int(sys.argv[2]), sys.argv[3]
    top_n = int(sys.argv[4]) if len(sys.argv) > 4 else 25
    scan = json.load(open(scan_path))["pools"]
    idx = json.load(open(os.path.join(HERE, "..", "deploy", "portal9-v4-pools.json")))
    pools = list(scan)
    for p in idx["pools"].values():  # the pre-cursor hookless QUOTE/USDC pools
        pools.append({"id": p["id"], "c0": p["currency0"], "c1": p["currency1"], "fee": p["fee"], "ts": p["tickSpacing"],
                      "hooks": p["hooks"], "block": p["initializedAtBlock"], "fromIndex": True})
    hook_count = Counter(p["hooks"] for p in pools if int(p["hooks"], 16))
    summary = {"scanFrom": json.load(open(scan_path))["from"], "scanTo": json.load(open(scan_path))["cursor"],
               "poolsScanned": len(scan), "poolsFromIndex": len(idx["pools"]),
               "hookless": sum(1 for p in scan if not int(p["hooks"], 16)),
               "hooked": sum(1 for p in scan if int(p["hooks"], 16)),
               "distinctHooks": len({p["hooks"] for p in scan if int(p["hooks"], 16)}),
               "hooksServingOnePool": sum(1 for h, n in hook_count.items() if n == 1),
               "topSharedHooks": hook_count.most_common(10)}
    counter_of = Counter()
    by_token = defaultdict(lambda: {"pools": 0, "hookless": 0, "hooked": 0, "counters": Counter(), "cands": []})
    for p in scan:
        for a, b in ((p["c0"], p["c1"]), (p["c1"], p["c0"])):
            if a in (USDC, NATIVE):
                continue
            t = by_token[a]
            t["pools"] += 1
            hooked = bool(int(p["hooks"], 16))
            t["hooked" if hooked else "hookless"] += 1
            cn = "USDC" if b == USDC else "native" if b == NATIVE else "other"
            t["counters"][cn] += 1
            counter_of[cn] += 1
            if not hooked and cn in ("USDC", "native"):
                t["cands"].append(p)
    summary["poolSidesByCounter"] = dict(counter_of)
    summary["tokens"] = len(by_token)
    summary["tokensOnlyHooked"] = sum(1 for t in by_token.values() if t["hookless"] == 0)
    summary["tokensWithHooklessUsdOrNativePool"] = sum(1 for t in by_token.values() if t["cands"])
    # rank tokens with a hookless USDC / native pool by pool count, read the top N live
    ranked = sorted(((a, t) for a, t in by_token.items() if t["cands"]), key=lambda x: -len(x[1]["cands"]))[:top_n]
    r = rpc.Rpc()
    bn = hex(block)
    rows = []
    for a, t in ranked:
        row = {"token": a, "poolsInScan": t["pools"], "hooked": t["hooked"], "hookless": t["hookless"],
               "counters": dict(t["counters"]), "v4": []}
        for sel, key in (("0x95d89b41", "symbol"), ("0x313ce567", "decimals")):
            try:
                res = r.call("eth_call", [{"to": a, "data": sel}, bn])
                if key == "decimals":
                    row[key] = int(res, 16)
                else:
                    raw = bytes.fromhex(res[2:])
                    row[key] = raw[64:64 + int.from_bytes(raw[32:64], "big")].decode(errors="replace") if len(raw) >= 64 \
                        else raw.rstrip(b"\0").decode(errors="replace")
            except Exception as e:  # noqa: BLE001
                row[key] = f"? {str(e)[:40]}"
        row["hooklessUsdOrNativePools"] = len(t["cands"])
        for p in sorted(t["cands"], key=lambda x: -x["block"])[:MAX_POOLS_READ]:  # the newest ones
            base = int(rpc.keccak256(bytes.fromhex(p["id"][2:] + w(POOLS_SLOT))).hex(), 16)
            s0 = int(r.call("eth_call", [{"to": PM, "data": "0x1e2eaeaf" + w(base)}, bn]), 16)
            liq = int(r.call("eth_call", [{"to": PM, "data": "0x1e2eaeaf" + w(base + 3)}, bn]), 16) & ((1 << 128) - 1)
            sq = s0 & ((1 << 160) - 1)
            counter = p["c1"] if p["c0"] == a else p["c0"]
            row["v4"].append({"id": p["id"], "counter": "USDC" if counter == USDC else "native", "fee": p["fee"],
                              "ts": p["ts"], "sqrtPriceX96": sq, "liquidity": liq})
        row["v4"].sort(key=lambda x: -x["liquidity"])
        # other venues against USDC
        other = []
        for fac, sig, tiers in (V3, AERO, AERO_CL):
            s = rpc.selector(sig)
            for tier in tiers:
                data = s + addr_word(a) + addr_word(USDC) + w(tier)
                res = r.call("eth_call", [{"to": fac, "data": data}, bn])
                pa = "0x" + res[-40:]
                if int(pa, 16):
                    other.append({"factory": fac, "tier": tier, "pool": pa})
        row["nonV4UsdcPools"] = other
        rows.append(row)
        print(row.get("symbol"), a, len(row["v4"]), "v4 cands;", len(other), "non-v4 USDC pools", flush=True)
    json.dump({"summary": summary, "top": rows}, open(out, "w"), indent=1, default=str)


if __name__ == "__main__":
    main()
