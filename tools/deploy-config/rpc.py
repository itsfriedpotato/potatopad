"""Read-only JSON-RPC client for the Portal 9 deploy-config measurement (Python 3 standard library only).

- Only read methods are allowed (eth_call, eth_getLogs, eth_getBlockByNumber, eth_getStorageAt, eth_getCode,
  eth_chainId, eth_blockNumber, and for IA-F3b's safe_creation.py eth_getTransactionByHash and
  eth_getTransactionReceipt); anything else raises before a request is made.
- Every response for a fixed block is cached on disk (default $TMPDIR/portal9-deploy-config-cache), so a re-run at the
  same block makes no requests. `eth_blockNumber` is never cached. The key includes the endpoints' chain id (one
  uncached eth_chainId per instance) and the endpoint list, so a cache written for one chain, or for a local fork,
  never answers another (2026-10-06 (i), Low 8). A fully cached re-run therefore still makes that one request.
- 429 / 5xx / network errors back off exponentially and rotate endpoints (two other windows share the free RPCs).
"""
import hashlib
import json
import os
import time
import urllib.error
import urllib.request

READ_METHODS = {"eth_call", "eth_getLogs", "eth_getBlockByNumber", "eth_getStorageAt", "eth_getCode", "eth_chainId",
                "eth_blockNumber", "eth_getTransactionByHash", "eth_getTransactionReceipt"}
# thirdweb first: its free getLogs range is 1,000 blocks; drpc's free plan refuses ranges much over ~500.
DEFAULT_ENDPOINTS = ["https://5042.rpc.thirdweb.com", "https://arc.drpc.org"]


class RpcError(Exception):
    pass


class Rpc:
    def __init__(self, endpoints=None, cache_dir=None, min_interval=0.15, verbose=False):
        env = os.environ.get("ARC_RPC_URL")
        self.endpoints = endpoints or ([env] if env else []) + [e for e in DEFAULT_ENDPOINTS if e != env]
        self.cache_dir = cache_dir or os.path.join(os.environ.get("TMPDIR", "/tmp"), "portal9-deploy-config-cache")
        os.makedirs(self.cache_dir, exist_ok=True)
        self.min_interval = min_interval
        self.verbose = verbose
        self._last = 0.0
        self._ep = 0
        self.requests = 0
        self.cache_hits = 0
        self._chain = None

    def _key(self, method, params):
        # (i) Low 8: the chain id is part of the key, so one cache directory never answers one chain with another's
        # responses (the endpoints' chain is read once per instance, uncached).
        if self._chain is None:
            self._chain = int(self.call("eth_chainId", [], cache=False), 16)
        # Round-1 L3: the endpoints too. A loopback anvil fork answers chain 5042 as well; its URL differs.
        eps = sorted(e.strip().rstrip("/").lower() for e in self.endpoints)
        return hashlib.sha256(json.dumps([self._chain, eps, method, params], sort_keys=True).encode()).hexdigest()

    def call(self, method, params, cache=True):
        if method not in READ_METHODS:
            raise RpcError(f"refusing non-read method {method}")
        path = os.path.join(self.cache_dir, self._key(method, params) + ".json") if cache else None
        if cache and os.path.exists(path):
            self.cache_hits += 1
            with open(path) as f:
                return json.load(f)["result"]
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
        delay = 1.0
        for attempt in range(12):
            wait = self.min_interval - (time.time() - self._last)
            if wait > 0:
                time.sleep(wait)
            ep = self.endpoints[self._ep % len(self.endpoints)]
            self._last = time.time()
            try:
                req = urllib.request.Request(ep, data=body, headers={"content-type": "application/json",
                                                                     "user-agent": "portal9-deploy-config/1"})
                with urllib.request.urlopen(req, timeout=60) as r:
                    resp = json.loads(r.read())
                self.requests += 1
            except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, ConnectionError, json.JSONDecodeError) as e:
                code = getattr(e, "code", None)
                if self.verbose:
                    print(f"  rpc {method} {ep}: {e} (retry in {delay:.0f}s)")
                time.sleep(delay)
                delay = min(delay * 2, 60)
                if code != 429:
                    self._ep += 1
                continue
            if "error" in resp:
                msg = json.dumps(resp["error"])
                if any(s in msg.lower() for s in ("rate", "limit exceeded", "too many", "timeout", "temporar")):
                    if self.verbose:
                        print(f"  rpc {method} {ep}: {msg} (retry in {delay:.0f}s)")
                    time.sleep(delay)
                    delay = min(delay * 2, 60)
                    self._ep += 1
                    continue
                raise RpcError(msg)
            if cache:
                with open(path, "w") as f:
                    json.dump({"method": method, "params": params, "result": resp["result"]}, f)
            return resp["result"]
        raise RpcError(f"{method}: gave up after retries")

    # ------------------------------------------------------------ helpers
    def block(self, n):
        return self.call("eth_getBlockByNumber", [hex(n), False])

    def head(self):
        return int(self.call("eth_blockNumber", [], cache=False), 16)

    def eth_call(self, to, data, block):
        return self.call("eth_call", [{"to": to, "data": data}, hex(block)])

    def code(self, addr, block):
        return self.call("eth_getCode", [addr, hex(block)])

    def storage(self, addr, slot, block):
        return int(self.call("eth_getStorageAt", [addr, hex(slot) if isinstance(slot, int) else slot, hex(block)]), 16)

    def logs(self, address, topics, frm, to):
        return self.call("eth_getLogs", [{"address": address, "topics": topics, "fromBlock": hex(frm), "toBlock": hex(to)}])


# ---------------------------------------------------------------- keccak-256 (pure Python; hashlib has only SHA3)
_RC = [0x0000000000000001, 0x0000000000008082, 0x800000000000808A, 0x8000000080008000, 0x000000000000808B,
       0x0000000080000001, 0x8000000080008081, 0x8000000000008009, 0x000000000000008A, 0x0000000000000088,
       0x0000000080008009, 0x000000008000000A, 0x000000008000808B, 0x800000000000008B, 0x8000000000008089,
       0x8000000000008003, 0x8000000000008002, 0x8000000000000080, 0x000000000000800A, 0x800000008000000A,
       0x8000000080008081, 0x8000000000008080, 0x0000000080000001, 0x8000000080008008]
_ROT = [[0, 36, 3, 41, 18], [1, 44, 10, 45, 2], [62, 6, 43, 15, 61], [28, 55, 25, 21, 56], [27, 20, 39, 8, 14]]
_M = (1 << 64) - 1


def _rol(x, n):
    return ((x << n) | (x >> (64 - n))) & _M if n else x


def _f(a):
    for rc in _RC:
        c = [a[x][0] ^ a[x][1] ^ a[x][2] ^ a[x][3] ^ a[x][4] for x in range(5)]
        d = [c[(x - 1) % 5] ^ _rol(c[(x + 1) % 5], 1) for x in range(5)]
        a = [[a[x][y] ^ d[x] for y in range(5)] for x in range(5)]
        b = [[0] * 5 for _ in range(5)]
        for x in range(5):
            for y in range(5):
                b[y][(2 * x + 3 * y) % 5] = _rol(a[x][y], _ROT[x][y])
        a = [[b[x][y] ^ ((~b[(x + 1) % 5][y]) & b[(x + 2) % 5][y]) for y in range(5)] for x in range(5)]
        a[0][0] ^= rc
    return a


def keccak256(data: bytes) -> bytes:
    rate = 136
    p = bytearray(data) + b"\x01"
    p += b"\x00" * ((-len(p)) % rate)
    p[-1] |= 0x80
    a = [[0] * 5 for _ in range(5)]
    for off in range(0, len(p), rate):
        for i in range(rate // 8):
            a[i % 5][i // 5] ^= int.from_bytes(p[off + 8 * i: off + 8 * i + 8], "little")
        a = _f(a)
    return b"".join(a[i % 5][i // 5].to_bytes(8, "little") for i in range(4))


def selector(sig: str) -> str:
    return "0x" + keccak256(sig.encode()).hex()[:8]


def topic(sig: str) -> str:
    return "0x" + keccak256(sig.encode()).hex()


if keccak256(b"").hex() != "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470":  # (i) Low 17: not an assert
    raise SystemExit("rpc.py: the keccak-256 self-test failed")
