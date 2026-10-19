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
RATE_LIMIT_MARKERS = ("rate", "limit exceeded", "too many")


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


class Rpc:
    def __init__(self, endpoints=None, cache_dir=None, min_interval=0.15, verbose=False, rehearsal=False):
        env = os.environ.get("ARC_RPC_URL")
        self.endpoints = endpoints or ([env] if env else []) + [e for e in DEFAULT_ENDPOINTS if _norm(e) != _norm(env)]
        for e in self.endpoints:
            require_allowed(e, rehearsal=rehearsal)  # RA-T-3: a loopback node only for a rehearsal config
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
                    print(f"  rpc {method} {host_of(ep)}: {type(e).__name__} {code or ''} (retry in {delay:.0f}s)")
                time.sleep(delay)
                delay = min(delay * 2, 60)
                if code != 429:  # I9a: a 429 retries the same official endpoint; only 5xx / network errors move on
                    self._ep += 1
                continue
            if "error" in resp:
                msg = json.dumps(resp["error"])
                low = msg.lower()
                if any(s in low for s in RATE_LIMIT_MARKERS + ("timeout", "temporar")):
                    if self.verbose:
                        print(f"  rpc {method} {host_of(ep)}: {msg} (retry in {delay:.0f}s)")
                    time.sleep(delay)
                    delay = min(delay * 2, 60)
                    if not any(s in low for s in RATE_LIMIT_MARKERS):  # I9a: rate limits stay on this endpoint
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
