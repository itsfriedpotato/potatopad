"""Read-only, chunked `eth_getLogs` over a fixed block range (standard library only).

- Only `eth_chainId`, `eth_blockNumber` and `eth_getLogs` are sent; any other method raises before a request.
- Every endpoint is asked `eth_chainId` before its first `eth_getLogs`; a different chain drops it (printed).
- 429, 5xx, network errors and rate-limit messages back off exponentially (1 s doubling to 60 s). A 429 / rate limit
  retries the SAME endpoint; only a 5xx / network error rotates (Tooling D1 I9a: the endpoints are ARC_RPC_URL and
  Arc's official ones only, eventscan.py refuses any other).
- A range refusal halves the chunk and retries both halves; a one-block range that is still refused is an error.
  Measured 2026-10-10 (Tooling D1 I9a): rpc.mainnet.arc.io serves a 1,000-block range; rpc.drpc.mainnet.arc.io's free
  plan answers "ranges over 10000 blocks are not supported on free plan" (code 35) for 1,000 blocks, which halving
  absorbs.
- Logs are de-duplicated by (blockHash, transactionHash, logIndex), so an overlap or a retried chunk never counts a log
  twice; `removed: true` logs are dropped; a log outside the asked range or address set is an error.
"""
import json
import time
import urllib.parse
import urllib.error
import urllib.request

READ_METHODS = {"eth_chainId", "eth_blockNumber", "eth_getLogs"}
RATE_MARKERS = ("too many requests", "rate limit", "rate-limit", "ratelimit", "exceeded the rate", "throttl",
                "capacity", "temporar", "timeout", "timed out", "try again")
RANGE_MARKERS = ("requested blocks", "block range", "blocks range", "range too", "ranges over", "range is too",
                 "response size", "too many results", "query returned more than", "results limit", "max results",
                 "exceeds max", "log limit", "logs limit")


class RpcError(Exception):
    pass


def host(url):
    """Tooling D1 DEPLOY-9: the host only. An endpoint may carry a paid key in its path or query, and these lines go
    to the terminal and the committed report."""
    try:
        return urllib.parse.urlsplit((url or "").strip()).hostname or "?"
    except ValueError:
        return "?"


class RangeRefused(RpcError):
    pass


def classify(message):
    m = message.lower()
    if any(s in m for s in RATE_MARKERS):
        return "rate"
    if any(s in m for s in RANGE_MARKERS):
        return "range"
    return "error"


def _urllib_transport(url, body, timeout):
    req = urllib.request.Request(url, data=body, headers={"content-type": "application/json",
                                                         "user-agent": "portal9-eventscan/1"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


class Client:
    def __init__(self, endpoints, chain_id, transport=None, sleep=time.sleep, max_attempts=10, timeout=60,
                 log=print):
        if not endpoints:
            raise RpcError("no RPC endpoint")
        self.endpoints = list(endpoints)
        self.chain_id = chain_id
        self.transport = transport or _urllib_transport
        self.sleep = sleep
        self.max_attempts = max_attempts
        self.timeout = timeout
        self.log = log
        self.verified = set()
        self._ep = 0
        self.requests = 0
        self.retries = 0

    def _endpoint(self):
        return self.endpoints[self._ep % len(self.endpoints)]

    def _rotate(self):
        self._ep += 1

    def _post(self, ep, method, params):
        if method not in READ_METHODS:
            raise RpcError(f"refusing non-read method {method}")
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
        self.requests += 1
        status, raw = self.transport(ep, body, self.timeout)
        try:
            resp = json.loads(raw)
        except (ValueError, TypeError):
            resp = None
        if isinstance(resp, dict) and "error" in resp:
            msg = json.dumps(resp["error"])
            kind = "rate" if status == 429 else classify(msg)
            return kind, msg
        if status == 429:
            return "rate", f"HTTP 429 {raw[:200]!r}"
        if status >= 500 or resp is None or "result" not in resp:
            return "transient", f"HTTP {status} {raw[:200]!r}"
        if status >= 400:
            return "error", f"HTTP {status} {raw[:200]!r}"
        return "ok", resp["result"]

    def _verify(self, ep):
        kind, res = self._post(ep, "eth_chainId", [])
        if kind != "ok":
            return kind, res
        got = int(res, 16)
        self.log(f"  rpc {host(ep)}: eth_chainId = {got}")
        if got != self.chain_id:
            self.endpoints.remove(ep)
            self.log(f"  rpc {host(ep)}: DROPPED, chain {got} is not {self.chain_id}")
            if not self.endpoints:
                raise RpcError(f"no endpoint serves chain {self.chain_id}")
            return "dropped", None
        self.verified.add(ep)
        return "ok", None

    def call(self, method, params):
        delay = 1.0
        for _ in range(self.max_attempts):
            ep = self._endpoint()
            try:
                if ep not in self.verified:
                    kind, res = self._verify(ep)
                    if kind == "dropped":
                        continue
                    if kind == "ok":
                        kind, res = self._post(ep, method, params)
                else:
                    kind, res = self._post(ep, method, params)
            except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as e:
                kind, res = "transient", str(e)
            if kind == "ok":
                return res
            if kind == "range":
                raise RangeRefused(f"{host(ep)}: {res}")
            if kind == "error":
                raise RpcError(f"{method} {host(ep)}: {res}")
            self.retries += 1
            self.log(f"  rpc {method} {host(ep)}: {res[:160]} (retry in {delay:.0f}s)")
            self.sleep(delay)
            delay = min(delay * 2, 60)
            if kind != "rate":  # Tooling D1 I9a: a rate limit retries the same endpoint
                self._rotate()
        raise RpcError(f"{method}: gave up after {self.max_attempts} attempts")

    def head(self):
        return int(self.call("eth_blockNumber", []), 16)

    def logs(self, addresses, frm, to):
        return self.call("eth_getLogs", [{"address": addresses, "fromBlock": hex(frm), "toBlock": hex(to)}])


def scan(client, addresses, frm, to, chunk, log=print):
    """Every log of `addresses` in [frm, to], de-duplicated and sorted. Returns (logs, stats)."""
    if frm > to:
        raise RpcError(f"empty range {frm}..{to}")
    if chunk < 1:
        raise RpcError("chunk must be >= 1")
    addrs = [a.lower() for a in addresses]
    want = set(addrs)
    seen, out = set(), []
    stats = {"chunks": 0, "splits": 0, "duplicatesDropped": 0, "removedDropped": 0}

    def fetch(lo, hi):
        try:
            got = client.logs(addrs, lo, hi)
        except RangeRefused as e:
            if lo == hi:
                raise RpcError(f"one-block range {lo} refused: {e}")
            mid = (lo + hi) // 2
            stats["splits"] += 1
            log(f"  range {lo}..{hi} refused, splitting at {mid}")
            fetch(lo, mid)
            fetch(mid + 1, hi)
            return
        stats["chunks"] += 1
        for lg in got:
            bn = int(lg["blockNumber"], 16)
            if not lo <= bn <= hi:
                raise RpcError(f"log at block {bn} outside the asked range {lo}..{hi}")
            if lg["address"].lower() not in want:
                raise RpcError(f"log from {lg['address']}, which was not asked for")
            if lg.get("removed"):
                stats["removedDropped"] += 1
                continue
            key = (lg.get("blockHash") or bn, lg["transactionHash"], int(lg["logIndex"], 16))
            if key in seen:
                stats["duplicatesDropped"] += 1
                continue
            seen.add(key)
            out.append(lg)

    start = frm
    while start <= to:
        end = min(start + chunk - 1, to)
        fetch(start, end)
        start = end + 1
    out.sort(key=lambda lg: (int(lg["blockNumber"], 16), int(lg.get("transactionIndex", "0x0"), 16),
                             int(lg["logIndex"], 16)))
    return out, stats
