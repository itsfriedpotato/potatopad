import json, os, time, urllib.request, urllib.error, hashlib

OUT = os.path.join(os.environ["TMPDIR"], "r10", "p8logs")
CACHE = os.path.join(OUT, "cache")
os.makedirs(CACHE, exist_ok=True)
# drpc (free plan) refuses eth_getLogs ranges above a few hundred blocks (HTTP 400, code 35, measured 2026-10-02:
# 100 blocks ok, 500 refused); thirdweb serves 1000-block ranges. Logs therefore go to thirdweb first.
URLS = [os.environ["ARC_RPC_URL"]] if os.environ.get("ARC_RPC_URL") else ["https://5042.rpc.thirdweb.com", "https://arc.drpc.org"]
STATS_F = os.path.join(OUT, "rpc_stats.json")
STATS = json.load(open(STATS_F)) if os.path.exists(STATS_F) else {"calls": 0, "http429": 0, "errors": 0, "by_url": {}, "wall": 0.0}
_last = [0.0]
_uidx = [0]


def save_stats():
    json.dump(STATS, open(STATS_F, "w"), indent=1)


class RpcError(Exception):
    pass


def _post(url, method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(url, data=body, headers={"content-type": "application/json", "user-agent": "p8logs-readonly/1"})
    with urllib.request.urlopen(req, timeout=90) as r:
        return json.loads(r.read())


ALLOWED = {"eth_chainId", "eth_blockNumber", "eth_getLogs", "eth_call", "eth_getBlockByNumber"}


def call(method, params, range_err_ok=False):
    assert method in ALLOWED
    backoff = 2.0
    tries = 0
    while True:
        dt = time.time() - _last[0]
        if dt < 0.55:
            time.sleep(0.55 - dt)
        _last[0] = time.time()
        url = URLS[_uidx[0] % len(URLS)]
        STATS["calls"] += 1
        STATS["by_url"][url] = STATS["by_url"].get(url, 0) + 1
        tries += 1
        try:
            j = _post(url, method, params)
        except urllib.error.HTTPError as e:
            if e.code == 429:
                STATS["http429"] += 1
            else:
                STATS["errors"] += 1
            print("HTTP", e.code, url, method, "backoff", backoff, flush=True)
        except Exception as e:
            STATS["errors"] += 1
            print("ERR", type(e).__name__, str(e)[:100], url, "backoff", backoff, flush=True)
        else:
            if "error" not in j:
                return j["result"]
            STATS["errors"] += 1
            msg = json.dumps(j["error"])[:300]
            print("RPCERR", url, method, msg, flush=True)
            if range_err_ok and any(s in msg.lower() for s in ("range", "too many", "limit", "exceed", "10000", "20000", "results")):
                raise RpcError(msg)
            if method == "eth_call" and tries >= 2:
                raise RuntimeError("eth_call error: " + msg)
        if tries % 3 == 0 and len(URLS) > 1:
            _uidx[0] += 1
            print("switching endpoint ->", URLS[_uidx[0] % len(URLS)], flush=True)
        time.sleep(backoff)
        backoff = min(backoff * 2, 60)
        if tries > 20:
            raise RuntimeError("giving up on %s %s" % (method, params))


def compact(l):
    return {"a": l["address"].lower(), "t": [t.lower() for t in l["topics"]], "d": l["data"].lower(),
            "b": int(l["blockNumber"], 16), "x": l["transactionHash"].lower(), "i": int(l["logIndex"], 16)}


def get_logs(flt, a, b):
    """flt: dict with address and/or topics. Cached per (filter, a, b). Halves on range refusal."""
    key = hashlib.sha256(json.dumps(flt, sort_keys=True).encode()).hexdigest()[:16]
    fn = os.path.join(CACHE, "%s_%d_%d.json" % (key, a, b))
    if os.path.exists(fn):
        return json.load(open(fn))
    p = dict(flt)
    p["fromBlock"] = hex(a)
    p["toBlock"] = hex(b)
    try:
        res = call("eth_getLogs", [p], range_err_ok=True)
    except RpcError:
        if a == b:
            raise
        m = (a + b) // 2
        print("halving", a, b, flush=True)
        return get_logs(flt, a, m) + get_logs(flt, m + 1, b)
    out = [compact(l) for l in res]
    json.dump(out, open(fn, "w"))
    json.dump({"filter": flt, "from": a, "to": b}, open(fn + ".meta", "w"))
    save_stats()
    return out


def scan(flt, start, end, step=1000):
    key = hashlib.sha256(json.dumps(flt, sort_keys=True).encode()).hexdigest()[:16]
    have = {}
    for f in os.listdir(CACHE):
        if f.startswith(key + "_") and f.endswith(".json"):
            _, x, y = f[:-5].split("_")
            x, y = int(x), int(y)
            if y > have.get(x, -1):
                have[x] = y
    out = []
    a = start
    n = 0
    while a <= end:
        b = have[a] if a in have and have[a] <= end else min(a + step - 1, end)
        out += get_logs(flt, a, b)
        a = b + 1
        n += 1
        if n % 100 == 0:
            print("  at", a, "logs", len(out), "calls", STATS["calls"], flush=True)
    return out
