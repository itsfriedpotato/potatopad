#!/usr/bin/env python3
"""Run D3 (T3): the 7-day high / low of real v4 pools, to set verify_batch.py's band ceilings on evidence.

Read-only. Reads every PoolManager `Swap` log over the 7 days up to a fixed block, keeps each pool's prices, then finds
the key of the most active pools from `Initialize` logs. Serial through a loopback rpc_pacer.py (>= 1 s between requests,
start to start), eth_getLogs of at most 2,000 blocks and one address, split further only when the host says the answer
is too large. Nothing here retries around a refusal: rpc.py's backoff waits, and the pacer logs every status.

Two numbers per pool. `spotHiOverLo`: the highest and lowest price any swap left in the pool. `mean600HiOverLo`: the same
over 600-s time-weighted means of the tick, which is what the reader compares with the band. Times come from a straight
line between the first and last block's timestamps, so a mean's edges are good to about a block.

    python3 docs/portal9/addon/rpc_pacer.py 8591 LOG &      # with ARC_RPC_URL in its environment
    python3 docs/portal9/addon/measure_7d_ranges.py http://127.0.0.1:8591 OUT.json [HEAD_BLOCK]
    python3 docs/portal9/addon/measure_7d_ranges.py --keys http://127.0.0.1:8591 OUT.json

--keys fills in the keys a first run left empty: for each pool, a binary search on its slot0 (the block where its price stops
being 0, about 25 eth_getStorageAt reads), then its Initialize log at that block. (The first run's scan asked for only 40 of
the pools per chunk, and scanned only 6,000,000 blocks back.)
"""
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "..", "tools", "deploy-config"))
import rpc  # noqa: E402

PM = "0x8366a39CC670B4001A1121B8F6A443A643e40951"
USDC = "0x3600000000000000000000000000000000000000"
WETH_POOL = "0x0e3778957c57c367e7ea5513122d3e300a1ee635166e22d07c284b01dcea1f95"  # fee 2500, spacing 25, hookless
SWAP = rpc.topic("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)")
INIT = rpc.topic("Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)")
WEEK_S, WINDOW_S, CHUNK = 7 * 86_400, 600, 2_000
BLOCK_TIME_S = 0.508  # only to place the week's first block; the real timestamps are then read
KEY_POOLS, KEY_SCAN_BLOCKS, KEY_IDS_PER_QUERY = 80, 6_000_000, 40
HOOK_MASK = (1 << 14) - 1
POOL_MANAGER_FIRST_BLOCK = 1_948_056  # measure.py POOL_MANAGER_FROM_BLOCK
FAMILIES = {0x28EC: "Portal 9 TaxHook bits", 0x20CC: "Portal 8 bits", 0x2044: "Portal 7 bits"}


def get_logs(r, topics, frm, to, out):
    """One range: sent as asked, halved only when the host answers that the result is too large."""
    try:
        out.extend(r.call("eth_getLogs", [{"address": PM, "topics": topics, "fromBlock": hex(frm), "toBlock": hex(to)}]))
    except rpc.TooLarge:
        if frm == to:
            raise
        mid = (frm + to) // 2
        get_logs(r, topics, frm, mid, out)
        get_logs(r, topics, mid + 1, to, out)


def signed24(word):
    v = int(word, 16) & ((1 << 24) - 1)
    return v - (1 << 24) if v >= 1 << 23 else v


def mean_range(series, t_of, start, end):
    """(max / min) of 600-s means of the tick, as a price ratio, with one mean every 60 s. `series`: [(block, tick)] in
    order; each tick holds until the next swap. None when the pool has no price at the week's start."""
    if not series:
        return None
    pts = [(t_of(b), tk) for b, tk in series]
    means, i, n = [], 0, len(pts)
    cum, last_t, cur = 0.0, pts[0][0], pts[0][1]
    grid = pts[0][0] + WINDOW_S
    hist = [(last_t, 0.0)]
    while grid <= end:
        while i < n and pts[i][0] <= grid:
            cum += cur * (pts[i][0] - last_t)
            last_t, cur = pts[i]
            hist.append((last_t, cum))
            i += 1
        now_cum = cum + cur * (grid - last_t)
        target = grid - WINDOW_S
        while len(hist) > 1 and hist[1][0] <= target:
            hist.pop(0)
        t0, c0 = hist[0]
        held = cur
        if len(hist) > 1:
            held = (hist[1][1] - c0) / (hist[1][0] - t0) if hist[1][0] > t0 else cur
        at_target = c0 + held * (target - t0)
        means.append((now_cum - at_target) / WINDOW_S)
        grid += 60
    if not means:
        return None
    return math.pow(1.0001, max(means) - min(means))


def classify(row, frm):
    k = row["key"]
    hook = int(k["hooks"], 16)
    row["hookBits"] = f"0x{hook & HOOK_MASK:04x}"
    row["family"] = "hookless" if hook == 0 else FAMILIES.get(hook & HOOK_MASK, "other hook")
    row["usdcCounter"] = USDC.lower() in (k["currency0"], k["currency1"])
    row["fullWeek"] = k["initializedAtBlock"] <= frm


def fill_keys(url, path):
    with open(path) as f:
        res = json.load(f)
    r = rpc.Rpc(endpoints=[url], rehearsal=True, min_interval=0, max_log_range=CHUNK, max_log_addresses=1,
                cache_dir=os.environ.get("D3_CACHE"))
    for row in res["pools"]:
        if row.get("key"):
            continue
        pid = row["poolId"]
        slot = int.from_bytes(rpc.keccak256(bytes.fromhex(pid[2:]) + (6).to_bytes(32, "big")), "big")
        lo, hi = POOL_MANAGER_FIRST_BLOCK, res["head"]  # the first block with a price is in (lo, hi]
        while hi - lo > 1:
            mid = (lo + hi) // 2
            if r.storage(PM, slot, mid):
                hi = mid
            else:
                lo = mid
        logs = []
        get_logs(r, [INIT, pid], hi, hi, logs)
        if not logs:
            print(f"{pid}: no Initialize log at {hi}", flush=True)
            continue
        lg = logs[0]
        d = lg["data"][2:]
        row["key"] = {"currency0": "0x" + lg["topics"][2][26:], "currency1": "0x" + lg["topics"][3][26:],
                      "fee": int(d[:64], 16), "tickSpacing": signed24(d[64:128]), "hooks": "0x" + d[128 + 24:192],
                      "initializedAtBlock": hi}
        classify(row, res["from"])
        print(f"{pid}: block {hi} {row['family']} usdc {row['usdcCounter']} full week {row['fullWeek']}", flush=True)
        with open(path, "w") as f:
            json.dump(res, f, indent=1)
            f.write("\n")
    res["requests"] += r.requests


def main():
    if sys.argv[1] == "--keys":
        return fill_keys(sys.argv[2], sys.argv[3])
    url, out_path = sys.argv[1], sys.argv[2]
    r = rpc.Rpc(endpoints=[url], rehearsal=True, min_interval=0, max_log_range=CHUNK, max_log_addresses=1,
                cache_dir=os.environ.get("D3_CACHE"))
    head = int(sys.argv[3]) if len(sys.argv) > 3 else int(r.call("eth_blockNumber", [], cache=False), 16)
    t_head = int(r.block(head)["timestamp"], 16)
    frm = head - int(WEEK_S / BLOCK_TIME_S)
    while True:  # the first block at or after head's time less 7 days, to about a block
        t_frm = int(r.block(frm)["timestamp"], 16)
        off = t_frm - (t_head - WEEK_S)
        if abs(off) <= 2:
            break
        frm -= int(off / BLOCK_TIME_S)

    def t_of(b):
        return t_frm + (b - frm) * (t_head - t_frm) / (head - frm)
    print(f"head {head} ts {t_head}; week from {frm} ts {t_frm}: {(head - frm + 1) // CHUNK + 1} chunks", flush=True)
    pools = {}
    b = frm
    n_chunks = 0
    while b <= head:
        e = min((b // CHUNK + 1) * CHUNK - 1, head)
        logs = []
        get_logs(r, [SWAP], b, e, logs)
        for lg in logs:
            if lg.get("removed"):
                continue
            d = lg["data"][2:]
            pid = lg["topics"][1].lower()
            sqrt = int(d[128:192], 16)
            tick = signed24(d[256:320])
            p = pools.setdefault(pid, {"n": 0, "lo": sqrt, "hi": sqrt, "series": []})
            p["n"] += 1
            p["lo"], p["hi"] = min(p["lo"], sqrt), max(p["hi"], sqrt)
            p["series"].append((int(lg["blockNumber"], 16), tick))
        b = e + 1
        n_chunks += 1
        if n_chunks % 25 == 0:
            print(f"swap scan at {b}: {n_chunks} chunks, {len(pools)} pools, {sum(p['n'] for p in pools.values())} swaps",
                  flush=True)
    print(f"swap scan done: {len(pools)} pools, {sum(p['n'] for p in pools.values())} swaps", flush=True)
    ranked = sorted(pools, key=lambda k: -pools[k]["n"])[:KEY_POOLS]
    if WETH_POOL not in ranked:
        ranked.append(WETH_POOL)
    keys, b = {}, head
    while b > head - KEY_SCAN_BLOCKS and len(keys) < len(ranked):
        s = max((b // CHUNK) * CHUNK, head - KEY_SCAN_BLOCKS)
        want = [i for i in ranked if i not in keys][:KEY_IDS_PER_QUERY]  # the head of the list only: --keys fills the rest
        logs = []
        get_logs(r, [INIT, want], s, b, logs)
        for lg in logs:
            d = lg["data"][2:]
            pid = lg["topics"][1].lower()
            keys[pid] = {"currency0": "0x" + lg["topics"][2][26:], "currency1": "0x" + lg["topics"][3][26:],
                         "fee": int(d[:64], 16), "tickSpacing": signed24(d[64:128]), "hooks": "0x" + d[128 + 24:192],
                         "initializedAtBlock": int(lg["blockNumber"], 16)}
        if ((head - b) // CHUNK) % 100 == 0:
            print(f"key scan at {b}: {len(keys)} / {len(ranked)}", flush=True)
        b = s - 1
    rows = []
    for pid in ranked:
        p = pools.get(pid)
        k = keys.get(pid)
        row = {"poolId": pid, "swaps": p["n"] if p else 0, "key": k}
        if p:
            row["spotHiOverLo"] = round((p["hi"] / p["lo"]) ** 2, 4)
            m = mean_range(p["series"], t_of, t_frm, t_head)
            row["mean600HiOverLo"] = round(m, 4) if m else None
        if k:
            classify(row, frm)
        rows.append(row)
    res = {"_comment": "Run D3 (T3): written by measure_7d_ranges.py; see its docstring for what each number is.",
           "head": head, "headTimestamp": t_head, "from": frm, "fromTimestamp": t_frm, "poolsSwapped": len(pools),
           "swaps": sum(p["n"] for p in pools.values()), "requests": r.requests, "pools": rows}
    with open(out_path, "w") as f:
        json.dump(res, f, indent=1)
        f.write("\n")
    print(f"wrote {out_path}: {len(rows)} pools, {r.requests} requests", flush=True)


if __name__ == "__main__":
    main()
