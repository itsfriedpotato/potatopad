#!/usr/bin/env python3
"""Run D1 (V4 quote add-on design): scan Arc's Uniswap v4 PoolManager Initialize logs from START to END, serially,
through tools/deploy-config/rpc.py (official host: 1 request a second, 2,000-block single-address eth_getLogs, backoff
to 600 s; responses cached under $TMPDIR/portal9-deploy-config-cache). Read-only. ARC_RPC_URL from the environment.
Writes every decoded Initialize log (all pools, hooked or not) to OUT as JSON, appending chunk by chunk so a stop resumes.
Usage: survey_v4_init_scan.py START END OUT"""
import json, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "tools", "deploy-config"))
import rpc  # noqa: E402

PM = "0x8366a39CC670B4001A1121B8F6A443A643e40951"
T_INIT = rpc.topic("Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)")


def decode(lg):
    d = lg["data"][2:]
    w = [int(d[i:i + 64], 16) for i in range(0, len(d), 64)]
    ts = w[1] - (1 << 256) if w[1] >= 1 << 255 else w[1]
    return {"id": lg["topics"][1].lower(), "c0": "0x" + lg["topics"][2][26:].lower(),
            "c1": "0x" + lg["topics"][3][26:].lower(), "fee": w[0], "ts": ts, "hooks": "0x%040x" % w[2],
            "sqrtP": w[3], "block": int(lg["blockNumber"], 16)}


def main():
    start, end, out = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
    state = json.load(open(out)) if os.path.exists(out) else {"from": start, "cursor": start - 1, "pools": []}
    r = rpc.Rpc()
    a = state["cursor"] + 1
    n = 0
    while a <= end:
        b = min(a + r.max_log_range - 1, end)
        logs = r.logs(PM, [T_INIT], a, b)
        state["pools"].extend(decode(l) for l in logs)
        state["cursor"] = b
        n += 1
        if n % 50 == 0 or b == end:
            json.dump(state, open(out + ".tmp", "w"))
            os.replace(out + ".tmp", out)
            print(f"cursor {b:,} ({len(state['pools'])} pools, {r.requests} requests, {r.cache_hits} cached)", flush=True)
        a = b + 1


if __name__ == "__main__":
    main()
