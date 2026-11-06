"""Read-only Arc RPC client for the R16b differential fixtures (spec v2.20 §9.2, §0.11 Q9c).

Only read methods are allowed. Every response is cached under $TMPDIR/r16b/cache (key = sha256 of method + params), so a
re-run makes no network calls. Pacing 0.55 s between calls; HTTP 429 and errors back off exponentially (2 s -> 60 s) and
rotate endpoints every third failure. Modelled on the P4b fetcher (tools/p4b-crank-replay/fetch/rpc.py on
portal9/p4c-bucket-split).
"""
import hashlib
import json
import os
import time
import urllib.error
import urllib.request

ROOT = os.path.join(os.environ["TMPDIR"], "r16b")
CACHE = os.path.join(ROOT, "cache")
os.makedirs(CACHE, exist_ok=True)
# Tooling D1 I9a (M, 2026-10-08): ARC_RPC_URL or Arc's official endpoints only (rpc.mainnet.arc.io serves 1,000-block
# getLogs, measured 2026-10-10; rpc.drpc.mainnet.arc.io's free plan refuses them).
URLS = [os.environ["ARC_RPC_URL"]] if os.environ.get("ARC_RPC_URL") else ["https://rpc.mainnet.arc.io", "https://rpc.drpc.mainnet.arc.io"]
ALLOWED = {"eth_chainId", "eth_blockNumber", "eth_getLogs", "eth_call", "eth_getBlockByNumber"}
STATS = {"calls": 0, "cached": 0, "http429": 0, "errors": 0}
_last = [0.0]
_uidx = [0]


class RangeError(Exception):
    pass


def _post(url, method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(url, data=body, headers={"content-type": "application/json", "user-agent": "argus-r16b-readonly/1"})
    with urllib.request.urlopen(req, timeout=90) as r:
        return json.loads(r.read())


def call(method, params, range_err_ok=False):
    assert method in ALLOWED, method
    key = hashlib.sha256(json.dumps([method, params], sort_keys=True).encode()).hexdigest()
    path = os.path.join(CACHE, key + ".json")
    if method != "eth_chainId" and os.path.exists(path):
        STATS["cached"] += 1
        return json.load(open(path))
    backoff, tries = 2.0, 0
    while True:
        dt = time.time() - _last[0]
        if dt < 0.55:
            time.sleep(0.55 - dt)
        _last[0] = time.time()
        url = URLS[_uidx[0] % len(URLS)]
        STATS["calls"] += 1
        tries += 1
        try:
            j = _post(url, method, params)
        except urllib.error.HTTPError as e:
            STATS["http429" if e.code == 429 else "errors"] += 1
            print("HTTP", e.code, url, method, "backoff", backoff, flush=True)
        except Exception as e:  # network
            STATS["errors"] += 1
            print("ERR", type(e).__name__, str(e)[:100], url, "backoff", backoff, flush=True)
        else:
            if "error" not in j:
                if method != "eth_chainId":
                    json.dump(j["result"], open(path, "w"))
                return j["result"]
            STATS["errors"] += 1
            msg = json.dumps(j["error"])[:300]
            print("RPCERR", url, method, msg, flush=True)
            if range_err_ok and any(s in msg.lower() for s in ("range", "too many", "limit", "exceed", "results")):
                raise RangeError(msg)
        if tries % 3 == 0 and len(URLS) > 1:
            _uidx[0] += 1
        time.sleep(backoff)
        backoff = min(backoff * 2, 60)
        if tries > 20:
            raise RuntimeError("giving up on %s" % method)


def chain_check():
    cid = call("eth_chainId", [])
    assert int(cid, 16) == 5042, cid
