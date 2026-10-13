"""Read-only, chunked `eth_getLogs` over a fixed block range (standard library only).

- Only `eth_chainId`, `eth_blockNumber`, `eth_getLogs` and `eth_getBlockByNumber` (a dev lock's block timestamp) are
  sent; any other method raises before a request.
- Every endpoint is asked `eth_chainId` before its first `eth_getLogs`; a different chain drops it (printed). Audit
  round 2 R2-T-9: with `min_head` set (eventscan.py sets it to `--to-block`), the endpoint's own `eth_blockNumber` is
  read too, and an endpoint whose head is below it is dropped (refused): a lagging node answers an empty list for
  blocks it does not have yet.
- 429, 5xx, network errors and rate-limit messages back off exponentially (1 s doubling to 60 s). A 429 / rate limit
  retries the SAME endpoint; only a 5xx / network error rotates (Tooling D1 I9a: the endpoints are ARC_RPC_URL and
  Arc's official ones only, eventscan.py refuses any other).
- A range refusal halves the chunk and retries both halves; a one-block range that is still refused is an error.
  Measured 2026-10-10 (Tooling D1 I9a): rpc.mainnet.arc.io serves a 1,000-block range; rpc.drpc.mainnet.arc.io's free
  plan answers "ranges over 10000 blocks are not supported on free plan" (code 35) for 1,000 blocks, which halving
  absorbs.
- Logs are de-duplicated by (blockHash, transactionHash, logIndex), so an overlap or a retried chunk never counts a log
  twice; `removed: true` logs are dropped; a log outside the asked range or address set is an error, and so is an
  answer that is not a list (R2-T-10: exit 2, not 1).
- R2-T-9, a short answer: with two or more endpoints every chunk is read from each of them, and an endpoint that answers
  a chunk with a strict subset of another's logs is refused (dropped) and the fuller answer kept; two answers that
  are not subsets of each other are an error. An endpoint that cannot serve the chunk at all (it refuses even one
  block, or gives up) is only reported. A chunk that only one endpoint answered, empty, is read again after the
  endpoint's head is re-checked; a different second answer is an error. A capped, non-empty answer from a single
  endpoint is not detectable here: the runbook's two runs against two RPCs (equal `logs.total`) cover it.
"""
import json
import time
import urllib.parse
import urllib.error
import urllib.request

READ_METHODS = {"eth_chainId", "eth_blockNumber", "eth_getLogs", "eth_getBlockByNumber"}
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
        self.min_head = None  # R2-T-9: an endpoint whose own head is below this is refused (eventscan: --to-block)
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
            return self.drop(ep, f"chain {got} is not {self.chain_id}")
        if self.min_head is not None:  # R2-T-9: a lagging endpoint is refused before its first eth_getLogs
            kind, res = self._post(ep, "eth_blockNumber", [])
            if kind != "ok":
                return kind, res
            h = int(res, 16)
            if h < self.min_head:
                return self.drop(ep, f"its head {h} is below --to-block {self.min_head}")
        self.verified.add(ep)
        return "ok", None

    def drop(self, ep, why):
        """Refuse an endpoint for the rest of the run (printed, host only)."""
        if ep in self.endpoints:
            self.endpoints.remove(ep)
        self.verified.discard(ep)
        self.log(f"  rpc {host(ep)}: DROPPED, {why}")
        if not self.endpoints:
            raise RpcError(f"no endpoint left ({host(ep)}: {why})")
        return "dropped", None

    def call(self, method, params, ep=None):
        """`ep` pins one endpoint (R2-T-9's cross-check): it is retried, never rotated away from."""
        pinned = ep
        delay = 1.0
        for _ in range(self.max_attempts):
            ep = pinned or self._endpoint()
            try:
                if ep not in self.verified:
                    kind, res = self._verify(ep)
                    if kind == "dropped":
                        if pinned:
                            raise RpcError(f"{method} {host(ep)}: the endpoint was dropped")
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
            if kind != "rate" and not pinned:  # Tooling D1 I9a: a rate limit retries the same endpoint
                self._rotate()
        raise RpcError(f"{method}: gave up after {self.max_attempts} attempts")

    def head(self, ep=None):
        return int(self.call("eth_blockNumber", [], ep=ep), 16)

    def logs(self, addresses, frm, to, ep=None):
        got = self.call("eth_getLogs", [{"address": addresses, "fromBlock": hex(frm), "toBlock": hex(to)}], ep=ep)
        if not isinstance(got, list):  # R2-T-10: a null / non-list answer is an RPC failure (exit 2), not a difference
            raise RpcError(f"eth_getLogs {frm}..{to}: the answer is not a list ({type(got).__name__})")
        return got

    def block_timestamp(self, number, block_hash=None):
        """R2-T-9: a block's timestamp (the canary dev lock's `firstUnlock` is checked against it); the block's hash
        must be the log's, so a node on another fork or behind answers an error, not a wrong time."""
        b = self.call("eth_getBlockByNumber", [hex(number), False])
        if not isinstance(b, dict) or "timestamp" not in b or int(b.get("number", "0x0"), 16) != number:
            raise RpcError(f"eth_getBlockByNumber {number}: no such block in the answer")
        if block_hash and (b.get("hash") or "").lower() != block_hash.lower():
            raise RpcError(f"eth_getBlockByNumber {number}: hash {b.get('hash')} is not the log's {block_hash}")
        return int(b["timestamp"], 16)


def scan(client, addresses, frm, to, chunk, log=print):
    """Every log of `addresses` in [frm, to], de-duplicated and sorted. Returns (logs, stats)."""
    if frm > to:
        raise RpcError(f"empty range {frm}..{to}")
    if chunk < 1:
        raise RpcError("chunk must be >= 1")
    addrs = [a.lower() for a in addresses]
    want = set(addrs)
    seen, out = set(), []
    stats = {"chunks": 0, "splits": 0, "duplicatesDropped": 0, "removedDropped": 0, "crossChecked": 0,
             "emptyRereads": 0}
    no_logs = set()  # endpoints that refused even one block (drpc's free plan): not asked for logs again

    def read(lo, hi, ep):
        """[(key, log)] of one endpoint's answer for lo..hi (halving on a range refusal), checked and de-duplicated."""
        try:
            got = client.logs(addrs, lo, hi, ep=ep)
        except RangeRefused as e:
            if lo == hi:
                raise RpcError(f"one-block range {lo} refused: {e}")
            mid = (lo + hi) // 2
            stats["splits"] += 1
            log(f"  range {lo}..{hi} refused, splitting at {mid}")
            return read(lo, mid, ep) + read(mid + 1, hi, ep)
        stats["chunks"] += 1
        res, keys = [], set()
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
            if key in keys:
                stats["duplicatesDropped"] += 1
                continue
            keys.add(key)
            res.append((key, lg))
        return res

    def chunk_logs(lo, hi):
        """R2-T-9: one chunk, cross-checked across the endpoints, or (one answer) an empty answer read twice."""
        eps = list(client.endpoints)
        if len(eps) == 1:
            answers = {eps[0]: read(lo, hi, None)}
        else:
            answers = {}
            for ep in eps:
                if ep in no_logs:
                    continue
                try:
                    answers[ep] = read(lo, hi, ep)
                except RpcError as e:
                    if str(e).startswith("one-block range"):
                        no_logs.add(ep)
                    log(f"  rpc {host(ep)}: cannot serve {lo}..{hi} ({str(e)[:160]}); not cross-checked by it")
            if not answers:
                raise RpcError(f"no endpoint served {lo}..{hi}")
        if len(answers) > 1:
            stats["crossChecked"] += 1
            sets = {ep: {k for k, _ in a} for ep, a in answers.items()}
            best = max(sets, key=lambda ep: len(sets[ep]))
            for ep, ks in sets.items():
                if ks == sets[best]:
                    continue
                if not ks < sets[best]:
                    raise RpcError(f"{host(ep)} and {host(best)} answer {lo}..{hi} with different logs")
                client.drop(ep, f"it answered {lo}..{hi} with {len(ks)} logs, {host(best)} with {len(sets[best])}")
            return answers[best]
        (ep, got), = answers.items()
        if not got:  # a suspicious empty chunk: the endpoint's head again, then the same range again
            stats["emptyRereads"] += 1
            h = client.head(ep=ep if len(eps) > 1 else None)
            if h < hi:
                raise RpcError(f"{host(ep)}: head {h} is below {hi} on the re-read of an empty chunk")
            again = read(lo, hi, ep if len(eps) > 1 else None)
            if again:
                raise RpcError(f"{host(ep)} answered {lo}..{hi} with no log, then with {len(again)}")
        return got

    start = frm
    while start <= to:
        end = min(start + chunk - 1, to)
        for key, lg in chunk_logs(start, end):
            if key in seen:
                stats["duplicatesDropped"] += 1
                continue
            seen.add(key)
            out.append(lg)
        start = end + 1
    out.sort(key=lambda lg: (int(lg["blockNumber"], 16), int(lg.get("transactionIndex", "0x0"), 16),
                             int(lg["logIndex"], 16)))
    return out, stats
