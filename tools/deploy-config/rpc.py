"""Read-only JSON-RPC client for the Portal 9 deploy-config measurement (Python 3 standard library only).

- Only read methods are allowed (eth_call, eth_getLogs, eth_getBlockByNumber, eth_getStorageAt, eth_getCode,
  eth_chainId, eth_blockNumber, and for IA-F3b's safe_creation.py eth_getTransactionByHash and
  eth_getTransactionReceipt); anything else raises before a request is made.
- Every response for a fixed block is cached on disk (default $TMPDIR/portal9-deploy-config-cache), so a re-run at the
  same block makes no requests. `eth_blockNumber` is never cached. The key includes the endpoints' chain id (one
  uncached eth_chainId per instance) and the endpoint list, so a cache written for one chain, or for a local fork,
  never answers another (2026-10-06 (i), Low 8). A fully cached re-run therefore still makes that one request.
- Tooling D1 I9a (M, 2026-10-08): official endpoints only. An endpoint is ARC_RPC_URL or https://rpc.mainnet.arc.io;
  anything else raises before a request is made. AF-107 (M, 2026-10-16: dRPC retired): https://rpc.drpc.mainnet.arc.io
  is no longer an official endpoint and is refused like any other host. A loopback node (a local anvil fork,
  itself forked from one of those; audit round 2 R2-T-4: only an IP literal in 127.0.0.0/8 or ::1, never a host name)
  is accepted ONLY for a rehearsal (`rehearsal=True`, which a tool passes only for a config with `_standIns`;
  re-audit RA-T-3): with the production config every tool refuses it, so no "on-chain" fact is read from a node the
  operator or an attacker runs. The official endpoints match exactly (scheme, host, path; case and a trailing slash aside). A 429 or a JSON-RPC rate-limit error backs off exponentially
  and retries the SAME endpoint; only a 5xx / network error moves to the next allowed endpoint. Measured 2026-10-10:
  rpc.mainnet.arc.io serves 1,000-block eth_getLogs ranges. The allowlist is that host plus the config's pinned
  rpc.paidNodeHosts (AF-107).
- Run A18 item 8 (M's brief, 2026-10-27; run A16b's limits): the official host refuses bursts (`-32603` / 429 under
  load) and wide log queries, so a remote endpoint is read SERIALLY by default: at most `max_rps` requests a second
  (default 1.0: one request, then at least 1 s before the next), every `eth_getLogs` SENT covers at most
  `max_log_range` blocks (default 2,000) and `max_log_addresses` addresses (default 1), and every failure that is not an
  answer backs off exponentially (2 s doubling, each wait capped at `max_backoff`, default 600 s) until `give_up_s`
  (default 3,600 s) has passed for that request. A caller may still ASK for a wider query (measure.py's 10,000-block,
  multi-address chunks, so its cache keys are unchanged): `logs` serves it from the cache when the same question was
  answered before, and otherwise splits it into compliant queries, sends them one by one and merges the answers in chain
  order (block, log index), exactly the order the wide query returns; the merged answer is cached under the wide
  question too. An answer is never retried: an execution revert, a client error (-32600 / -32601 / -32602 / -32700),
  or a "result too large" for `eth_getLogs` (raised at once, so a caller can split). A loopback node (a rehearsal fork)
  is not throttled (`max_rps` defaults to unthrottled there; the caps still apply). The paid node accepts more: pass
  `--max-rps`, `--log-range`, `--log-addresses` on measure.py / remeasure.py / preflight.py (`add_rpc_args`).
- Run A21 (T3; Andrew's round 7: "rpc.py:228-237: one 5xx sends the rest of a --max-rps 20 sweep to
  https://rpc.mainnet.arc.io at 20 requests a second. Keep limits per endpoint."): the spacing, the log caps and the
  serial rule belong to EACH endpoint (`limits[i]`, its own last-request clock). The caller's `max_rps`, `min_interval`,
  `max_log_range` and `max_log_addresses` set a non-official endpoint's (the paid node, a loopback fork); the official
  host ALWAYS gets at least `OFFICIAL_MIN_INTERVAL_S` (1 s) between its requests, eth_getLogs of at most
  `DEFAULT_LOG_RANGE` (2,000) blocks and one address, whatever was asked, including after a fallback from another
  endpoint. `logs` splits a question by the caps of the endpoint that will answer it, and splits a piece again when a
  failure moves it to an endpoint with tighter caps (`_WiderThanEndpoint`); a direct `call("eth_getLogs")` wider than
  the official host's caps is refused before it is sent (`TooLarge`, so a caller splits). The backoff after a failure
  is per request, as before.
- AF-13 (P9 audit final changes; `R2 J4`; the official-endpoints rule): no RPC URL on any command line. A tool's
  `--rpc-url` takes the alias `arc` (the URL in ARC_RPC_URL; `arc2`: ARC_RPC_URL_2), never a URL (`rpc_arg`): argv is
  readable by every process on the machine and lands in shell history. A forge command line gets the alias too
  (contracts-portal9/foundry.toml `[rpc_endpoints] arc = "${ARC_RPC_URL}"`). A loopback node (a rehearsal) may be named
  by its URL: it carries no key. And ARC_RPC_URL (or ARC_RPC_URL_2) is no longer trusted whatever its host: it must be
  on an official Arc host or on a host the production config pins (`rpc.paidNodeHosts`, the paid node's host, a deploy
  input; empty until set), or it is refused like any other endpoint.
"""
import argparse
import hashlib
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

READ_METHODS = {"eth_call", "eth_getLogs", "eth_getBlockByNumber", "eth_getStorageAt", "eth_getCode", "eth_chainId",
                "eth_blockNumber", "eth_getTransactionByHash", "eth_getTransactionReceipt"}
# Tooling D1 I9a: Arc's official endpoint, the only default (it serves 1,000-block logs). AF-107 (M, 2026-10-16): dRPC
# (rpc.drpc.mainnet.arc.io) is retired; the allowlist is this host plus the config's pinned rpc.paidNodeHosts.
OFFICIAL_ENDPOINTS = ["https://rpc.mainnet.arc.io"]
DEFAULT_ENDPOINTS = OFFICIAL_ENDPOINTS
# The User-Agent of every request (the official host answers 403 to urllib's default, Python-urllib/x.y). Round 8
# leftovers (F3): test_remeasure's relay sends this one too.
USER_AGENT = "portal9-deploy-config/1"
RATE_LIMIT_MARKERS = ("rate", "limit exceeded", "too many")
# Run A18 item 8: the official host's limits (run A16b: about 11,100 requests in 3.7 h at >= 1.2 s, single-address
# 2,000-block eth_getLogs, no error; the 0.15 s spacing and multi-address 10,000-block queries were refused under load).
DEFAULT_MAX_RPS = 1.0
DEFAULT_LOG_RANGE = 2_000
DEFAULT_LOG_ADDRESSES = 1
MAX_BACKOFF_S = 600
OFFICIAL_MIN_INTERVAL_S = 1.0  # run A21 (T3): the official host's spacing, on every request it gets
GIVE_UP_S = 3_600
CLIENT_ERROR_CODES = (-32600, -32601, -32602, -32700)  # a malformed request: retrying cannot help
TOO_LARGE_MARKERS = ("block range", "range too", "too many results", "response size", "query returned more than",
                     "exceeds max", "max results", "result too large", "response too large")


class RpcError(Exception):
    pass


# AF-13: the production config, whose `rpc.paidNodeHosts` pins the paid node's host (a deploy input).
CONFIG_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "docs",
                           "portal9", "deploy", "portal9-deploy-config.json")
ALIASES = {"arc": "ARC_RPC_URL", "arc2": "ARC_RPC_URL_2"}


class Endpoint(str):
    """An `--rpc-url` value (AF-13): the URL it stands for, as a str, and `alias`, the name given on the command line
    (`arc`, `arc2`, or a loopback URL as written), which is what a forge command line gets. Its repr shows the alias,
    never the URL."""
    alias = None

    def __repr__(self):
        return f"Endpoint({self.alias!r})"


def forge_rpc(url):
    """The `--rpc-url` value for a forge command line: the alias, never a URL from the environment (AF-13). Forge
    knows `arc` only (contracts-portal9/foundry.toml); `arc2` is the event scans' second RPC and never reaches forge."""
    alias = getattr(url, "alias", None)
    if alias == "arc2":
        raise RpcError("--rpc-url arc2 names the event scans' second RPC; a forge step reads the deploy RPC: --rpc-url arc")
    return alias or url


def rpc_arg(value):
    """argparse `type` for every tool's `--rpc-url` (AF-13): `arc` / `arc2` (resolved from ARC_RPC_URL /
    ARC_RPC_URL_2, which must be set) or a loopback node's URL; any other URL is refused, its host only shown."""
    v = (value or "").strip()
    if v in ALIASES:
        url = os.environ.get(ALIASES[v], "").strip()
        if not url:
            raise argparse.ArgumentTypeError(f"{v}: {ALIASES[v]} is not set (export it; the URL never goes on a command "
                                             "line, AF-13)")
        e = Endpoint(url)
        e.alias = v
        return e
    if is_loopback(v):
        e = Endpoint(v)
        e.alias = v
        return e
    raise argparse.ArgumentTypeError(f"a URL on the command line is refused (host {host_of(v)}): export ARC_RPC_URL "
                                     "(and ARC_RPC_URL_2) and pass --rpc-url arc (arc2) (AF-13)")


def paid_hosts(path=CONFIG_PATH):
    """AF-13: the hosts the production config pins for the paid node (`rpc.paidNodeHosts`), lower case."""
    try:
        with open(path) as f:
            hosts = (json.load(f).get("rpc") or {}).get("paidNodeHosts") or []
    except (OSError, ValueError, AttributeError):
        return set()
    return {h.strip().lower() for h in hosts if isinstance(h, str) and h.strip()}


def official_hosts():
    return {host_of(u).lower() for u in OFFICIAL_ENDPOINTS}


def env_host_allowed(url):
    """AF-13: an ARC_RPC_URL / ARC_RPC_URL_2 endpoint is on an official Arc host or a host the config pins. AF-86 item
    9: and over https, unless the host is loopback (a plain-http paid node would send its key in the clear)."""
    try:
        scheme = urllib.parse.urlsplit((url or "").strip()).scheme.lower()
    except ValueError:
        return False
    if scheme != "https" and not is_loopback(url):
        return False
    h = host_of(url).lower()
    return h in official_hosts() or h in paid_hosts()


def _norm(url):
    return (url or "").strip().rstrip("/").lower()


def host_of(url):
    """The host only (an endpoint URL may carry a paid key in its path or query; messages never print more)."""
    try:
        return urllib.parse.urlsplit((url or "").strip()).hostname or "?"
    except ValueError:
        return "?"


def is_loopback(url):
    """Audit round 2 R2-T-4: a real IP literal in 127.0.0.0/8, or ::1; nothing else. Never a name (`localhost`,
    `127.evil.example`, `127.0.0.1.nip.io` resolve wherever DNS says), and never a short, octal, hex or IPv4-mapped
    spelling (`127.1`, `0x7f.1`, `::ffff:127.0.0.1`): only what `ipaddress` reads as written."""
    import ipaddress
    try:
        ip = ipaddress.ip_address(host_of(url))
    except ValueError:
        return False
    if ip.version == 4:
        return ip in ipaddress.ip_network("127.0.0.0/8")
    return ip == ipaddress.ip_address("::1")


def endpoint_allowed(url, rehearsal=False):
    """Tooling D1 I9a: ARC_RPC_URL or an official Arc endpoint; a loopback node (a local fork) only with `rehearsal`
    (re-audit RA-T-3: a config with `_standIns`). Nothing else. A loopback ARC_RPC_URL is a loopback node too.
    AF-13: ARC_RPC_URL / ARC_RPC_URL_2 only on an official Arc host or a host the config pins (`env_host_allowed`)."""
    if not url:
        return False
    if is_loopback(url):
        return bool(rehearsal)
    if _norm(url) in map(_norm, OFFICIAL_ENDPOINTS):
        return True
    envs = [os.environ.get(k) for k in ALIASES.values()]
    return any(e and _norm(url) == _norm(e) for e in envs) and env_host_allowed(url)


def require_allowed(url, what="endpoint", rehearsal=False):
    if not endpoint_allowed(url, rehearsal):
        loop = " (a loopback node is accepted only for a rehearsal config with _standIns, RA-T-3)" if is_loopback(url) else ""
        raise RpcError(f"refusing {what} on host {host_of(url)}: tooling uses only ARC_RPC_URL on an official Arc host "
                       f"or the config's rpc.paidNodeHosts (AF-13), {' or '.join(OFFICIAL_ENDPOINTS)} "
                       f"(Tooling D1 I9a){loop}")
    return url


class TooLarge(RpcError):
    """Run A18: the endpoint refused an eth_getLogs as too large (an answer: the caller splits the range)."""


class _WiderThanEndpoint(TooLarge):
    """Run A21 (T3): an eth_getLogs piece wider than the caps of the official endpoint about to answer it (after a
    fallback): `logs` splits it again by that endpoint's caps; a direct caller sees TooLarge and splits."""


def is_official(url):
    """Round 8 (T12): the official HOST, by the parsed host, not the whole URL. An ARC_RPC_URL on rpc.mainnet.arc.io with
    a keyed path or a query (`endpoint_allowed` admits it, AF-13) is the official host and gets its limits; before round 8
    only the exact URL did, so such an endpoint was read unthrottled. A loopback URL is never official."""
    if not url or is_loopback(url):
        return False
    return host_of(url).lower() in official_hosts()


def endpoint_limits(url, min_interval, max_log_range, max_log_addresses):
    """Run A21 (T3): one endpoint's limits. The caller's settings, except that the official host never gets less than
    OFFICIAL_MIN_INTERVAL_S between requests, more than DEFAULT_LOG_RANGE blocks or more than one address a query."""
    if not is_official(url):
        return {"min_interval": min_interval, "range": max_log_range, "addresses": max_log_addresses}
    return {"min_interval": max(min_interval, OFFICIAL_MIN_INTERVAL_S),
            "range": DEFAULT_LOG_RANGE if max_log_range is None else min(max_log_range, DEFAULT_LOG_RANGE),
            "addresses": 1}


def add_rpc_args(ap):
    """Run A18 item 8: the transport options of every tool that reads the chain through Rpc (measure.py, remeasure.py,
    preflight.py). The defaults are what the official host accepts; a paid node may take more."""
    ap.add_argument("--max-rps", type=float, default=None,
                    help=f"requests a second, sent one at a time (default {DEFAULT_MAX_RPS} on a remote endpoint, the "
                         "official host's limit; 0 = unthrottled; a loopback rehearsal node is unthrottled by default)")
    ap.add_argument("--log-range", type=int, default=DEFAULT_LOG_RANGE,
                    help=f"blocks per eth_getLogs sent (default {DEFAULT_LOG_RANGE:,}); a wider question is split")
    ap.add_argument("--log-addresses", type=int, default=DEFAULT_LOG_ADDRESSES,
                    help=f"addresses per eth_getLogs sent (default {DEFAULT_LOG_ADDRESSES}; 0 = no cap)")
    return ap


def rpc_kwargs(a):
    """The Rpc keyword arguments of `add_rpc_args`' options."""
    return {"max_rps": a.max_rps, "max_log_range": a.log_range, "max_log_addresses": a.log_addresses}


class Rpc:
    def __init__(self, endpoints=None, cache_dir=None, min_interval=None, verbose=False, rehearsal=False, max_rps=None,
                 max_log_range=DEFAULT_LOG_RANGE, max_log_addresses=DEFAULT_LOG_ADDRESSES, max_backoff=MAX_BACKOFF_S,
                 give_up_s=GIVE_UP_S):
        env = os.environ.get("ARC_RPC_URL")
        self.endpoints = endpoints or ([env] if env else []) + [e for e in DEFAULT_ENDPOINTS if _norm(e) != _norm(env)]
        for e in self.endpoints:
            require_allowed(e, rehearsal=rehearsal)  # RA-T-3: a loopback node only for a rehearsal config
        self.cache_dir = cache_dir or os.path.join(os.environ.get("TMPDIR", "/tmp"), "portal9-deploy-config-cache")
        os.makedirs(self.cache_dir, exist_ok=True)
        # Run A18 item 8: serial by default on a remote endpoint (1 request a second); `min_interval` (seconds) wins
        # when given, else `max_rps` (0 = unthrottled); a loopback-only node is unthrottled unless asked.
        if min_interval is None:
            local = all(is_loopback(e) for e in self.endpoints)
            rps = (0 if local else DEFAULT_MAX_RPS) if max_rps is None else max_rps
            min_interval = 0 if not rps else 1.0 / rps
        if not (max_log_range is None or (type(max_log_range) is int and max_log_range >= 1)):
            raise RpcError(f"max_log_range {max_log_range!r}: a whole number of blocks, at least 1")
        # Run A21 (T3): the limits are each endpoint's (the official host's never above its own, whatever was asked);
        # `min_interval`, `max_log_range` and `max_log_addresses` stay the first endpoint's, as read before run A21.
        self.limits = [endpoint_limits(e, min_interval, max_log_range, max_log_addresses or None) for e in self.endpoints]
        self.min_interval = self.limits[0]["min_interval"] if self.limits else min_interval
        self.max_log_range = self.limits[0]["range"] if self.limits else max_log_range
        self.max_log_addresses = self.limits[0]["addresses"] if self.limits else (max_log_addresses or None)
        self.max_backoff, self.give_up_s = max_backoff, give_up_s
        self.backoff_start = 2.0  # the first wait after a failure (doubling to max_backoff)
        self.verbose = verbose
        self._last = [0.0] * len(self.endpoints)  # run A21 (T3): each endpoint's own clock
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

    def _path(self, method, params):
        return os.path.join(self.cache_dir, self._key(method, params) + ".json")

    def _cached(self, method, params):
        """(True, result) when the same question was answered before (counted as a cache hit), else (False, None)."""
        path = self._path(method, params)
        if os.path.exists(path):
            self.cache_hits += 1
            with open(path) as f:
                return True, json.load(f)["result"]
        return False, None

    def _store(self, method, params, result):
        with open(self._path(method, params), "w") as f:
            json.dump({"method": method, "params": params, "result": result}, f)

    def call(self, method, params, cache=True):
        if method not in READ_METHODS:
            raise RpcError(f"refusing non-read method {method}")
        if cache:
            hit, result = self._cached(method, params)
            if hit:
                return result
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
        delay, t0, failures, waited = self.backoff_start, time.time(), 0, 0.0
        while True:
            i = self._ep % len(self.endpoints)
            ep, lim = self.endpoints[i], self.limits[i]
            if method == "eth_getLogs" and not self._fits(i, params):  # run A21 (T3): checked before anything is sent
                raise _WiderThanEndpoint(f"eth_getLogs wider than {host_of(ep)}'s limits ({lim['addresses']} address(es), "
                                         f"{lim['range']} blocks): split it")
            wait = lim["min_interval"] - (time.time() - self._last[i])  # run A21 (T3): this endpoint's spacing
            if wait > 0:
                time.sleep(wait)
            self._last[i] = time.time()
            move = True  # run A18: any failure that is not an answer backs off; I9a: a rate limit stays on the endpoint
            try:
                req = urllib.request.Request(ep, data=body, headers={"content-type": "application/json",
                                                                     "user-agent": USER_AGENT})
                with urllib.request.urlopen(req, timeout=60) as r:
                    resp = json.loads(r.read())
                self.requests += 1
                why = None
            except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, ConnectionError, json.JSONDecodeError) as e:
                code = getattr(e, "code", None)
                why, move = f"{type(e).__name__} {code or ''}", code != 429  # a 429 retries the same endpoint
                resp = None
            if resp is not None and "error" in resp:
                err = resp["error"]
                msg = json.dumps(err)
                low = msg.lower()
                code = err.get("code") if isinstance(err, dict) else None
                if "revert" in low or code == 3 or code in CLIENT_ERROR_CODES:
                    raise RpcError(msg)  # an answer: retrying cannot change it
                if method == "eth_getLogs" and any(s in low for s in TOO_LARGE_MARKERS):
                    raise TooLarge(msg)  # an answer too: the caller splits the range
                why, move = msg[:160], not any(s in low for s in RATE_LIMIT_MARKERS)
            if why is None:
                if cache:
                    self._store(method, params, resp["result"])
                return resp["result"]
            failures += 1
            if max(waited, time.time() - t0) + delay > self.give_up_s:  # the waits planned, or the clock
                raise RpcError(f"{method}: gave up after {failures} failure(s) in {time.time() - t0:.0f} s (last: {why})")
            if self.verbose:
                print(f"  rpc {method} {host_of(ep)}: {why} (retry in {delay:.0f}s)", flush=True)
            time.sleep(delay)
            waited += delay
            delay = min(delay * 2, self.max_backoff)
            if move:  # I9a: only a 5xx / network / server error moves to the next allowed endpoint
                self._ep += 1

    def _fits(self, i, params):
        """Run A21 (T3): an eth_getLogs query within endpoint i's caps (the official host's only are enforced here:
        a non-official endpoint gets what its caller asks, as before; `logs` splits by every endpoint's caps)."""
        if not is_official(self.endpoints[i]):
            return True
        f = params[0] if params and isinstance(params[0], dict) else {}
        addrs = f.get("address")
        n = len(addrs) if isinstance(addrs, list) else 1
        try:
            span = int(f.get("toBlock"), 16) - int(f.get("fromBlock"), 16) + 1
        except (TypeError, ValueError):
            return False  # a symbolic block ("latest") on the official host: its span cannot be bounded
        lim = self.limits[i]
        return n <= (lim["addresses"] or n) and (lim["range"] is None or span <= lim["range"])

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
        """eth_getLogs for `address` (one, or a list) over [frm, to]. Run A18: a question the cache has answered is
        served from it; otherwise the query SENT is split to at most the answering endpoint's addresses and blocks each
        (aligned to multiples of the range, so a later question shares the pieces), the pieces are sent one by one and
        merged in chain order (block, log index), and the merged answer is cached under the whole question. Run A21
        (T3): the caps are those of the endpoint that answers (`limits`); a piece a failure moved to an endpoint with
        tighter caps (the official host) is split again by them."""
        params = [{"address": address, "topics": topics, "fromBlock": hex(frm), "toBlock": hex(to)}]
        hit, result = self._cached("eth_getLogs", params)
        if hit:
            return result
        addrs = address if isinstance(address, list) else [address]
        whole = (addrs, frm, to)
        work, out = [whole], []
        while work:
            group, start, end = work.pop(0)
            lim = self.limits[self._ep % len(self.endpoints)]
            cap_a, cap_r = lim["addresses"] or len(group) or 1, lim["range"]
            if len(group) > cap_a or (cap_r is not None and end - start + 1 > cap_r):
                pieces = []
                for j in range(0, len(group), cap_a):
                    b = start
                    while b <= end:
                        e = end if cap_r is None else min((b // cap_r + 1) * cap_r - 1, end)
                        pieces.append((group[j:j + cap_a], b, e))
                        b = e + 1
                work = pieces + work
                continue
            q = params if (group, start, end) == whole else [
                {"address": group[0] if len(group) == 1 else group, "topics": topics, "fromBlock": hex(start),
                 "toBlock": hex(end)}]
            try:
                got = self.call("eth_getLogs", q)
            except _WiderThanEndpoint:
                if self.limits[self._ep % len(self.endpoints)] == lim:
                    raise  # no tighter endpoint took it over: never loop
                work.insert(0, (group, start, end))  # a fallback moved it: split again by the new endpoint's caps
                continue
            if (group, start, end) == whole:
                return got
            out.extend(got)
        out.sort(key=lambda lg: (int(lg["blockNumber"], 16), int(lg["logIndex"], 16)))
        self._store("eth_getLogs", params, out)
        return out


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
