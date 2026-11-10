"""rpc.py's disk cache (2026-10-06 (i), pre-handoff Low 8): keyed by chain id. Offline: urlopen is replaced."""
import io
import argparse
import json
import os
import re
import subprocess
import sys
import shutil
import tempfile
import unittest
import urllib.error
import urllib.parse
import urllib.request

import rpc

HERE = os.path.dirname(os.path.abspath(__file__))


class FakeNode:
    """Answers eth_chainId with `chain` and eth_call with `answer`; counts requests. No network."""

    def __init__(self, chain, answer):
        self.chain, self.answer, self.requests = chain, answer, []

    def __call__(self, req, timeout=None):
        body = json.loads(req.data)
        self.requests.append(body["method"])
        result = hex(self.chain) if body["method"] == "eth_chainId" else self.answer
        return io.BytesIO(json.dumps({"jsonrpc": "2.0", "id": 1, "result": result}).encode())


class Cache(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="rpc-cache-")
        self.real = urllib.request.urlopen

    def tearDown(self):
        urllib.request.urlopen = self.real
        shutil.rmtree(self.dir)

    def read(self, node, endpoint="https://rpc.mainnet.arc.io"):
        urllib.request.urlopen = node
        r = rpc.Rpc(endpoints=[endpoint], cache_dir=self.dir, min_interval=0, rehearsal=rpc.is_loopback(endpoint))
        return r.call("eth_call", [{"to": "0x" + "11" * 20, "data": "0x"}, hex(100)])

    def test_L8_one_cache_never_answers_another_chain(self):
        self.assertEqual(self.read(FakeNode(5042, "0xaa")), "0xaa")
        other = FakeNode(1, "0xbb")
        self.assertEqual(self.read(other), "0xbb")  # chain 1 is not served chain 5042's cached answer
        self.assertIn("eth_call", other.requests)

    def test_L8_control_the_same_chain_is_served_from_the_cache(self):
        self.assertEqual(self.read(FakeNode(5042, "0xaa")), "0xaa")
        again = FakeNode(5042, "0xcc")
        self.assertEqual(self.read(again), "0xaa")
        self.assertEqual(again.requests, ["eth_chainId"])  # one uncached chain id read, no eth_call

    def test_R8_F3_every_request_carries_USER_AGENT(self):
        """Round 8 leftovers (F3): the official host answers 403 to urllib's default User-Agent; every request rpc.py
        sends carries USER_AGENT (test_remeasure's relay sends the same constant)."""
        agents = []
        node = FakeNode(5042, "0xaa")

        def capture(req, timeout=None):
            agents.append(req.get_header("User-agent"))
            return node(req, timeout)
        self.assertEqual(self.read(capture), "0xaa")
        self.assertEqual(set(agents), {rpc.USER_AGENT})
        self.assertGreaterEqual(len(agents), 2)  # eth_chainId and eth_call
        self.assertFalse(rpc.USER_AGENT.startswith("Python-urllib"))

    def test_L8_a_local_fork_of_the_same_chain_is_not_served_mainnets_answer(self):
        self.assertEqual(self.read(FakeNode(5042, "0xaa")), "0xaa")
        fork = FakeNode(5042, "0xdd")  # anvil --fork answers chain 5042 too (round-1 L3)
        self.assertEqual(self.read(fork, "http://127.0.0.1:8545"), "0xdd")
        self.assertIn("eth_call", fork.requests)


class OfficialOnly(unittest.TestCase):
    """Tooling D1 I9a (M, 2026-10-08): ARC_RPC_URL or Arc's official endpoints only (a loopback fork for the rehearsal);
    a 429 or a JSON-RPC rate limit backs off and retries the SAME endpoint; only a 5xx / network error moves on."""

    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="rpc-cache-")
        self.real_open, self.real_sleep = urllib.request.urlopen, rpc.time.sleep
        rpc.time.sleep = lambda s: None
        self.env = os.environ.pop("ARC_RPC_URL", None)

    def tearDown(self):
        urllib.request.urlopen, rpc.time.sleep = self.real_open, self.real_sleep
        shutil.rmtree(self.dir)
        if self.env is not None:
            os.environ["ARC_RPC_URL"] = self.env

    def test_defaults_are_the_official_endpoints(self):
        self.assertEqual(rpc.DEFAULT_ENDPOINTS, ["https://rpc.mainnet.arc.io"])  # AF-107: dRPC retired
        self.assertEqual(rpc.Rpc(cache_dir=self.dir).endpoints, rpc.DEFAULT_ENDPOINTS)
        os.environ["ARC_RPC_URL"] = "https://paid.example/v2/KEY"
        real = rpc.paid_hosts
        rpc.paid_hosts = lambda path=None: {"paid.example"}  # AF-13: the config pins the paid node's host
        try:
            self.assertEqual(rpc.Rpc(cache_dir=self.dir).endpoints, ["https://paid.example/v2/KEY"] + rpc.DEFAULT_ENDPOINTS)
        finally:
            rpc.paid_hosts = real

    def test_AF_13_arc_rpc_url_only_on_an_official_or_pinned_host(self):
        """AF-13: ARC_RPC_URL was trusted whatever its host. Now an unpinned host is refused like any other endpoint,
        before any request, its key never shown; an official host, or the host the config pins, is accepted."""
        urllib.request.urlopen = lambda *a, **k: self.fail("no request may be made")
        real = rpc.paid_hosts
        try:
            rpc.paid_hosts = lambda path=None: set()
            os.environ["ARC_RPC_URL"] = "https://paid.example/v2/KEY9"
            self.assertFalse(rpc.endpoint_allowed("https://paid.example/v2/KEY9"))
            with self.assertRaises(rpc.RpcError) as cm:
                rpc.Rpc(cache_dir=self.dir)
            self.assertIn("AF-13", str(cm.exception))
            self.assertNotIn("KEY9", str(cm.exception))
            os.environ["ARC_RPC_URL"] = "https://rpc.mainnet.arc.io/v2/KEY9"  # an official host, keyed path
            self.assertTrue(rpc.endpoint_allowed("https://rpc.mainnet.arc.io/v2/KEY9"))
            rpc.paid_hosts = lambda path=None: {"paid.example"}
            os.environ["ARC_RPC_URL"] = "https://PAID.example/v2/KEY9"
            self.assertTrue(rpc.endpoint_allowed("https://paid.example/v2/KEY9"))
            self.assertFalse(rpc.endpoint_allowed("https://other.example/v2/KEY9"), "only ARC_RPC_URL itself")
            os.environ["ARC_RPC_URL_2"] = "https://evil.example/KEY"
            self.assertFalse(rpc.endpoint_allowed("https://evil.example/KEY"), "ARC_RPC_URL_2 on an unpinned host")
            # AF-86 item 9: https only, unless loopback (a pinned or official host over http is refused)
            for u in ("http://paid.example/v2/KEY9", "http://rpc.mainnet.arc.io/v2/KEY9", "ws://paid.example/KEY9",
                      "paid.example/v2/KEY9"):
                os.environ["ARC_RPC_URL"] = u
                self.assertFalse(rpc.env_host_allowed(u), u)
                self.assertFalse(rpc.endpoint_allowed(u), u)
            self.assertTrue(rpc.env_host_allowed("HTTPS://paid.example/v2/KEY9"))
            rpc.paid_hosts = lambda path=None: {"127.0.0.1"}
            self.assertTrue(rpc.env_host_allowed("http://127.0.0.1:8545"), "loopback may be http")
            self.assertFalse(rpc.env_host_allowed("http://localhost:8545"), "a name is never loopback")
        finally:
            rpc.paid_hosts = real
            os.environ.pop("ARC_RPC_URL_2", None)

    def test_AF_13_paid_hosts_come_from_the_config(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump({"rpc": {"paidNodeHosts": ["Node.Example", "", 7]}}, f)
        try:
            self.assertEqual(rpc.paid_hosts(f.name), {"node.example"})
        finally:
            os.unlink(f.name)
        self.assertEqual(rpc.paid_hosts("/nonexistent.json"), set())
        # Round 10 (F2): the committed config pins the owner's QuickNode host since 2026-11-10 (a deploy input; host
        # only, no key). Every pinned entry is a bare lower-case host name: no scheme, path, port or credentials.
        pinned = rpc.paid_hosts(rpc.CONFIG_PATH)
        self.assertEqual(pinned, {"aged-autumn-lambo.arc-mainnet.quiknode.pro"})
        for h in pinned:
            self.assertRegex(h, r"^[a-z0-9.-]+$", "a host name only: no scheme, path, port or key")

    def test_AF_13_rpc_url_takes_an_alias_never_a_url(self):
        """AF-13: `--rpc-url arc` resolves ARC_RPC_URL (its alias kept for forge); a URL on argv is refused, its key
        never echoed; a loopback node may be named (no key)."""
        os.environ["ARC_RPC_URL"] = "https://rpc.mainnet.arc.io/KEY3"
        e = rpc.rpc_arg("arc")
        self.assertEqual(str(e), "https://rpc.mainnet.arc.io/KEY3")
        self.assertEqual(rpc.forge_rpc(e), "arc")
        self.assertNotIn("KEY3", repr(e))
        with self.assertRaises(argparse.ArgumentTypeError) as cm:
            rpc.rpc_arg("https://rpc.mainnet.arc.io/KEY3")
        self.assertIn("AF-13", str(cm.exception))
        self.assertNotIn("KEY3", str(cm.exception))
        os.environ.pop("ARC_RPC_URL_2", None)
        with self.assertRaises(argparse.ArgumentTypeError):
            rpc.rpc_arg("arc2")  # ARC_RPC_URL_2 unset
        self.assertEqual(rpc.forge_rpc(rpc.rpc_arg("http://127.0.0.1:8545")), "http://127.0.0.1:8545")
        self.assertEqual(rpc.forge_rpc("https://x.example"), "https://x.example")  # a plain str passes through

    def test_third_party_endpoints_are_refused_before_any_request(self):
        urllib.request.urlopen = lambda *a, **k: self.fail("no request may be made")
        for u in ("https://5042.rpc.thirdweb.com", "https://arc.drpc.org", "https://rpc.arc-scan.org/KEY7"):
            with self.assertRaises(rpc.RpcError) as cm:
                rpc.Rpc(endpoints=[u], cache_dir=self.dir)
            self.assertIn("Tooling D1 I9a", str(cm.exception))
            self.assertNotIn("KEY7", str(cm.exception))
        for u in ("https://rpc.mainnet.arc.io/", "https://RPC.MAINNET.ARC.IO"):
            rpc.Rpc(endpoints=[u], cache_dir=self.dir)  # allowed
        rpc.Rpc(endpoints=["http://127.0.0.1:8545"], cache_dir=self.dir, rehearsal=True)  # a rehearsal's fork

    def test_AF_107_drpc_is_retired(self):
        """AF-107 (M, 2026-10-16): dRPC is no longer an official endpoint. rpc.drpc.mainnet.arc.io is refused before any
        request, as an endpoint and as ARC_RPC_URL / ARC_RPC_URL_2 (its host is not official and not pinned); the
        allowlist is rpc.mainnet.arc.io plus the config's rpc.paidNodeHosts."""
        urllib.request.urlopen = lambda *a, **k: self.fail("no request may be made")
        self.assertEqual(rpc.official_hosts(), {"rpc.mainnet.arc.io"})
        for u in ("https://rpc.drpc.mainnet.arc.io", "https://RPC.DRPC.MAINNET.ARC.IO/", "https://rpc.drpc.mainnet.arc.io/KEY"):
            self.assertFalse(rpc.endpoint_allowed(u), u)
            with self.assertRaises(rpc.RpcError) as cm:
                rpc.Rpc(endpoints=[u], cache_dir=self.dir)
            self.assertIn("host rpc.drpc.mainnet.arc.io", str(cm.exception))
        real = rpc.paid_hosts
        rpc.paid_hosts = lambda path=None: set()
        try:
            for var in ("ARC_RPC_URL", "ARC_RPC_URL_2"):
                os.environ[var] = "https://rpc.drpc.mainnet.arc.io/v2/KEY"
                self.assertFalse(rpc.env_host_allowed(os.environ[var]), var)
                self.assertFalse(rpc.endpoint_allowed(os.environ[var]), var)
                os.environ.pop(var)
            # A pinned paid host still passes; the official one always does.
            rpc.paid_hosts = lambda path=None: {"paid.example"}
            os.environ["ARC_RPC_URL_2"] = "https://paid.example/v2/KEY"
            self.assertTrue(rpc.endpoint_allowed("https://paid.example/v2/KEY"))
            self.assertTrue(rpc.endpoint_allowed("https://rpc.mainnet.arc.io"))
        finally:
            rpc.paid_hosts = real
            os.environ.pop("ARC_RPC_URL_2", None)
        for name in ("portal9-deploy-config.json", "portal9-deploy-config.anvil.json"):
            with open(os.path.join(os.path.dirname(os.path.dirname(HERE)), "docs", "portal9", "deploy", name)) as f:
                eps = json.load(f)["rpc"]["endpoints"]
            self.assertEqual(eps, ["https://rpc.mainnet.arc.io"], name)

    def test_R2_T_4_loopback_is_a_real_ip_literal_only(self):
        """Audit round 2 R2-T-4: a host that merely starts with 127. (a DNS name) was allowed as loopback."""
        urllib.request.urlopen = lambda *a, **k: self.fail("no request may be made")
        for u in ("http://127.evil.example/k", "https://127.0.0.1.nip.io/", "http://localhost:8545",
                  "http://127.1:8545", "http://0x7f.0.0.1:8545", "http://0177.0.0.1:8545", "http://[::ffff:127.0.0.1]:8545",
                  "http://127.0.0.1.evil.example:8545", "http://[::2]:8545", "http://128.0.0.1:8545",
                  "https://rpc.mainnet.arc.io.evil.example", "https://rpc.mainnet.arc.io@evil.example",
                  "https://evil.example/https://rpc.mainnet.arc.io", "https://rpc.mainnet.arc.io/x"):
            self.assertFalse(rpc.is_loopback(u), u)
            self.assertFalse(rpc.endpoint_allowed(u), u)
            self.assertFalse(rpc.endpoint_allowed(u, rehearsal=True), u)  # RA-T-3: not even for a rehearsal
            with self.assertRaises(rpc.RpcError):
                rpc.Rpc(endpoints=[u], cache_dir=self.dir, rehearsal=True)
        for u in ("http://127.0.0.1:8545", "http://127.255.0.9:1/", "http://[::1]:8545"):
            self.assertTrue(rpc.is_loopback(u), u)
            self.assertTrue(rpc.endpoint_allowed(u, rehearsal=True), u)

    def test_RA_T_3_loopback_only_for_a_rehearsal(self):
        """Re-audit RA-T-3: a loopback node (`verify --rpc-url http://127.0.0.1:8545`, a go-live scan against a local
        fork) is refused unless the caller is running a rehearsal config (`_standIns`); so is a loopback ARC_RPC_URL."""
        urllib.request.urlopen = lambda *a, **k: self.fail("no request may be made")
        for u in ("http://127.0.0.1:8545", "http://127.0.0.1:8545/", "http://127.255.0.9:1/", "http://[::1]:8545"):
            self.assertFalse(rpc.endpoint_allowed(u), u)
            self.assertFalse(rpc.endpoint_allowed(u, rehearsal=False), u)
            with self.assertRaises(rpc.RpcError) as cm:
                rpc.require_allowed(u, "--rpc-url")
            self.assertIn("_standIns", str(cm.exception))
            with self.assertRaises(rpc.RpcError):
                rpc.Rpc(endpoints=[u], cache_dir=self.dir)
            self.assertEqual(rpc.require_allowed(u, "--rpc-url", rehearsal=True), u)
        os.environ["ARC_RPC_URL"] = "http://127.0.0.1:8545"
        try:
            self.assertFalse(rpc.endpoint_allowed("http://127.0.0.1:8545"))
            with self.assertRaises(rpc.RpcError):
                rpc.Rpc(cache_dir=self.dir)  # the default endpoints start with a loopback ARC_RPC_URL
        finally:
            del os.environ["ARC_RPC_URL"]
        self.assertTrue(rpc.endpoint_allowed("https://rpc.mainnet.arc.io", rehearsal=True))  # official stays official

    def _flaky(self, first):
        """Answers `first` once (an HTTP error code, or a JSON-RPC error message), then eth_chainId / eth_call."""
        seen = []

        def node(req, timeout=None):
            seen.append(req.full_url)
            body = json.loads(req.data)
            if len(seen) == 1:
                if isinstance(first, int):
                    raise urllib.error.HTTPError(req.full_url, first, "x", {}, None)
                return io.BytesIO(json.dumps({"jsonrpc": "2.0", "id": 1, "error": {"message": first}}).encode())
            return io.BytesIO(json.dumps({"jsonrpc": "2.0", "id": 1, "result": "0x13b2" if body["method"] ==
                                          "eth_chainId" else "0xaa"}).encode())
        urllib.request.urlopen = node
        r = rpc.Rpc(cache_dir=self.dir, min_interval=0)
        self.assertEqual(r.call("eth_chainId", [], cache=False), "0x13b2")
        return seen

    def test_429_retries_the_same_endpoint(self):
        self.assertEqual(self._flaky(429), [rpc.OFFICIAL_ENDPOINTS[0]] * 2)

    def test_rate_limit_error_retries_the_same_endpoint(self):
        self.assertEqual(self._flaky("Too many requests, rate limit exceeded"), [rpc.OFFICIAL_ENDPOINTS[0]] * 2)

    def test_5xx_moves_to_the_next_allowed_endpoint(self):
        """A 5xx moves on: from a pinned paid ARC_RPC_URL to the official endpoint (AF-107: the only official one)."""
        real = rpc.paid_hosts
        rpc.paid_hosts = lambda path=None: {"paid.example"}
        os.environ["ARC_RPC_URL"] = "https://paid.example/v2/KEY"
        try:
            self.assertEqual(self._flaky(503), ["https://paid.example/v2/KEY"] + rpc.OFFICIAL_ENDPOINTS)
        finally:
            rpc.paid_hosts = real
            os.environ.pop("ARC_RPC_URL", None)


class BurstRefusingNode:
    """Run A18 item 8: a fake Arc node on 127.0.0.1 shaped like the official host under load (run A16b): it answers
    `-32603 internal error` to a request that comes sooner than `gap` seconds after the previous one, refuses an
    eth_getLogs over more than one address or more than `max_range` blocks ("block range too large"), and serves logs
    from a fixed set (two addresses, one log every 250 blocks each). Counts every request and every refusal."""

    def __init__(self, gap=0.2, max_range=2_000):
        import http.server
        import threading
        self.gap, self.max_range, self.last, self.lock = gap, max_range, 0.0, threading.Lock()
        self.requests, self.refused, self.log_queries, self.refuse_all = 0, [], [], False
        self.addresses = ["0x" + "a1" * 20, "0x" + "b2" * 20]
        self.all_logs = sorted(({"address": a, "blockNumber": hex(b), "logIndex": hex(i), "topics": ["0x" + "11" * 32],
                                 "data": "0x"} for i, a in enumerate(self.addresses) for b in range(0, 10_000, 250)),
                               key=lambda lg: (int(lg["blockNumber"], 16), int(lg["logIndex"], 16)))
        node = self

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                out = node.answer(body)
                data = json.dumps(dict(out, jsonrpc="2.0", id=body.get("id"))).encode()
                self.send_response(200)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()

    def answer(self, body):
        import time as _t
        with self.lock:
            now = _t.time()
            burst = self.refuse_all or (self.requests and now - self.last < self.gap)
            self.requests += 1
            self.last = now
        if burst:
            self.refused.append("burst")
            return {"error": {"code": -32603, "message": "internal error"}}
        m, p = body["method"], body["params"]
        if m == "eth_chainId":
            return {"result": "0x13b2"}
        if m == "eth_call" and p[0].get("data") == "0xdead":
            return {"error": {"code": 3, "message": "execution reverted"}}
        if m == "eth_getLogs":
            f = p[0]
            addrs = f["address"] if isinstance(f["address"], list) else [f["address"]]
            frm, to = int(f["fromBlock"], 16), int(f["toBlock"], 16)
            self.log_queries.append((len(addrs), to - frm + 1))
            if len(addrs) > 1 or to - frm + 1 > self.max_range:
                self.refused.append("logs")
                return {"error": {"code": -32005, "message": "block range too large or too many addresses"}}
            return {"result": [lg for lg in self.all_logs if lg["address"] in addrs
                               and frm <= int(lg["blockNumber"], 16) <= to]}
        return {"result": "0xaa"}


class A18SerialClient(unittest.TestCase):
    """Run A18 item 8 (M's brief, 2026-10-27): the official host's limits built into rpc.py. A remote endpoint is read
    serially (1 request a second by default), every eth_getLogs SENT covers at most 2,000 blocks and one address (a wider
    question is split and merged, and cached whole), any failure that is not an answer backs off exponentially to a
    10-minute cap until the give-up time, and an answer (a revert, a client error, a too-large log query) is never
    retried. Against a fake node on 127.0.0.1 that refuses bursts and wide log queries."""

    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="rpc-cache-")
        self.node = BurstRefusingNode()

    def tearDown(self):
        self.node.close()
        shutil.rmtree(self.dir)

    def client(self, **kw):
        return rpc.Rpc(endpoints=[self.node.url], cache_dir=self.dir, rehearsal=True, **kw)

    def test_the_defaults_are_the_official_hosts(self):
        self.assertEqual((rpc.DEFAULT_MAX_RPS, rpc.DEFAULT_LOG_RANGE, rpc.DEFAULT_LOG_ADDRESSES, rpc.MAX_BACKOFF_S),
                         (1.0, 2_000, 1, 600))
        remote = rpc.Rpc(endpoints=["https://rpc.mainnet.arc.io"], cache_dir=self.dir)
        self.assertEqual((remote.min_interval, remote.max_log_range, remote.max_log_addresses, remote.max_backoff),
                         (1.0, 2_000, 1, 600))
        self.assertEqual(self.client().min_interval, 0)  # a loopback rehearsal node is not throttled unless asked
        self.assertEqual(self.client(max_rps=4).min_interval, 0.25)
        # run A21 (T3): the official host keeps its 1 s whatever the caller asks (was 0 here before run A21)
        self.assertEqual(rpc.Rpc(endpoints=["https://rpc.mainnet.arc.io"], cache_dir=self.dir, max_rps=0).min_interval, 1.0)
        ap = rpc.add_rpc_args(argparse.ArgumentParser())
        self.assertEqual(rpc.rpc_kwargs(ap.parse_args([])), {"max_rps": None, "max_log_range": 2_000, "max_log_addresses": 1})
        self.assertEqual(rpc.rpc_kwargs(ap.parse_args(["--max-rps", "20", "--log-range", "10000", "--log-addresses", "0"])),
                         {"max_rps": 20.0, "max_log_range": 10_000, "max_log_addresses": 0})
        with self.assertRaises(rpc.RpcError):
            self.client(max_log_range=0)

    def test_serial_spacing_passes_where_a_burst_is_refused(self):
        r = self.client(max_rps=4)  # 0.25 s apart, above the node's 0.2 s
        for i in range(6):
            self.assertEqual(r.call("eth_call", [{"to": "0x" + "11" * 20, "data": "0x"}, hex(i)]), "0xaa")
        self.assertEqual(self.node.refused, [])
        burst = self.client(min_interval=0)  # the pre-A18 burst: refused, then backed off and served
        burst.backoff_start = 0.25
        for i in range(3):
            self.assertEqual(burst.call("eth_call", [{"to": "0x" + "22" * 20, "data": "0x"}, hex(i)]), "0xaa")
        self.assertIn("burst", self.node.refused)  # the node refused the burst; the backoff carried it through

    def test_a_wide_log_question_is_split_merged_in_chain_order_and_cached_whole(self):
        r = self.client(max_rps=4)
        got = r.logs(self.node.addresses, [["0x" + "11" * 32]], 0, 9_999)  # measure.py's 10,000-block, two-address shape
        self.assertEqual(got, self.node.all_logs)  # exactly what the wide query would return, in chain order
        self.assertEqual(self.node.refused, [])
        self.assertEqual(len(self.node.log_queries), 2 * 5)  # two addresses x five 2,000-block pieces, each sent alone
        self.assertTrue(all(n == 1 and span <= 2_000 for n, span in self.node.log_queries))
        sent = r.requests
        self.assertEqual(r.logs(self.node.addresses, [["0x" + "11" * 32]], 0, 9_999), got)  # the whole question cached
        self.assertEqual(r.requests, sent)
        part = r.logs(self.node.addresses[0], [["0x" + "11" * 32]], 2_000, 3_999)  # a piece the split already asked
        self.assertEqual(r.requests, sent)
        self.assertEqual(part, [lg for lg in got if lg["address"] == self.node.addresses[0]
                                and 2_000 <= int(lg["blockNumber"], 16) <= 3_999])
        wide = rpc.Rpc(endpoints=[self.node.url], cache_dir=tempfile.mkdtemp(prefix="rpc-cache-"), rehearsal=True,
                       min_interval=0.25, max_log_range=None, max_log_addresses=0)  # no caps: the node refuses it
        with self.assertRaises(rpc.TooLarge):
            wide.logs(self.node.addresses, [["0x" + "11" * 32]], 0, 9_999)

    def test_an_answer_is_never_retried_and_a_dead_host_gives_up(self):
        r = self.client(max_rps=4)
        r._key("eth_chainId", [])  # the cache key's one chain-id read, first
        n = self.node.requests
        with self.assertRaisesRegex(rpc.RpcError, "execution reverted"):
            r.call("eth_call", [{"to": "0x" + "11" * 20, "data": "0xdead"}, "0x1"])
        self.assertEqual(self.node.requests, n + 1)  # one request: a revert is an answer
        self.node.gap = 3_600  # every request now a "burst": the host refuses everything
        dead = self.client(max_rps=4, give_up_s=1.2)
        dead.backoff_start = 0.2
        with self.assertRaisesRegex(rpc.RpcError, "gave up after"):
            dead.call("eth_call", [{"to": "0x" + "33" * 20, "data": "0x"}, "0x1"], cache=False)
        self.assertGreaterEqual(len(self.node.refused), 3)  # backed off between attempts (0.2, 0.4, ...)

    def test_the_tools_take_the_transport_options(self):
        """measure.py, remeasure.py (freshness, extend) and preflight.py take --max-rps, --log-range, --log-addresses."""
        for argv in (["measure.py"], ["remeasure.py", "freshness"], ["remeasure.py", "extend"], ["preflight.py"]):
            out = subprocess.run([sys.executable, os.path.join(HERE, argv[0])] + argv[1:] + ["--help"],
                                 capture_output=True, text=True, timeout=60).stdout
            for opt in ("--max-rps", "--log-range", "--log-addresses"):
                self.assertIn(opt, out, argv)

    def test_the_backoff_doubles_to_its_cap(self):
        waits = []
        real = rpc.time.sleep
        rpc.time.sleep = waits.append
        try:
            self.node.refuse_all = True
            r = self.client(min_interval=0, max_backoff=8, give_up_s=40)
            with self.assertRaises(rpc.RpcError):
                r.call("eth_call", [{"to": "0x" + "44" * 20, "data": "0x"}, "0x1"], cache=False)
        finally:
            rpc.time.sleep = real
        self.assertEqual(waits[:6], [2.0, 4.0, 8, 8, 8, 8])  # 2 s doubling, each wait capped (600 s by default)


class T3LimitsPerEndpoint(unittest.TestCase):
    """Run A21 (T3, Andrew's round 7: "rpc.py:228-237: one 5xx sends the rest of a --max-rps 20 sweep to
    https://rpc.mainnet.arc.io at 20 requests a second. Keep limits per endpoint."). A virtual clock replaces time.time /
    time.sleep, and urlopen answers by URL: the paid node fails once with a 503, the rest of the sweep falls back to the
    official host, which must still get >= 1 s between requests, 2,000-block single-address eth_getLogs and backoff."""

    PAID, OFFICIAL = "https://paid.example/v2/KEY", "https://rpc.mainnet.arc.io"

    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="rpc-t3-")
        self.now, self.sent = [1_000.0], []
        saved = (rpc.time.time, rpc.time.sleep, urllib.request.urlopen, rpc.paid_hosts, os.environ.get("ARC_RPC_URL"))

        def restore():
            rpc.time.time, rpc.time.sleep, urllib.request.urlopen, rpc.paid_hosts = saved[:4]
            if saved[4] is None:
                os.environ.pop("ARC_RPC_URL", None)
            else:
                os.environ["ARC_RPC_URL"] = saved[4]
            shutil.rmtree(self.dir)
        self.addCleanup(restore)
        rpc.time.time = lambda: self.now[0]
        rpc.time.sleep = lambda s: self.now.__setitem__(0, self.now[0] + s)
        rpc.paid_hosts = lambda path=None: {"paid.example"}
        os.environ["ARC_RPC_URL"] = self.PAID
        urllib.request.urlopen = self.node

    def node(self, req, timeout=None):
        body = json.loads(req.data)
        self.sent.append((req.full_url, self.now[0], body["method"], body["params"]))
        if req.full_url == self.PAID and sum(1 for u, *_ in self.sent if u == self.PAID) == 2:  # its second request
            raise urllib.error.HTTPError(req.full_url, 503, "x", {}, None)
        m = body["method"]
        result = "0x13b2" if m == "eth_chainId" else [] if m == "eth_getLogs" else "0xaa"
        return io.BytesIO(json.dumps({"jsonrpc": "2.0", "id": 1, "result": result}).encode())

    def test_T3_the_official_host_keeps_its_limits_after_a_fallback(self):
        r = rpc.Rpc(cache_dir=self.dir, max_rps=20, max_log_range=10_000, max_log_addresses=0)
        self.assertEqual(r.endpoints, [self.PAID, self.OFFICIAL])
        self.assertEqual(r.limits, [{"min_interval": 0.05, "range": 10_000, "addresses": None},
                                    {"min_interval": 1.0, "range": 2_000, "addresses": 1}])
        self.assertEqual(r.logs(["0x" + "a1" * 20, "0x" + "b2" * 20], [["0x" + "11" * 32]], 0, 9_999), [])
        for i in range(5):
            self.assertEqual(r.call("eth_call", [{"to": "0x" + "11" * 20, "data": "0x"}, hex(i)]), "0xaa")
        paid = [x for x in self.sent if x[0] == self.PAID]
        official = [x for x in self.sent if x[0] == self.OFFICIAL]
        self.assertEqual(len(paid), 2)  # the chain id, then the wide query: 503
        self.assertEqual(paid[1][2], "eth_getLogs")
        self.assertGreater(len(official), 10)  # the rest of the sweep: 2 addresses x 5 pieces of 2,000 blocks, the calls
        gaps = [b[1] - a[1] for a, b in zip(official, official[1:])]
        self.assertGreaterEqual(min(gaps), 1.0, gaps)  # never 20 a second on the official host
        logs = [x[3][0] for x in official if x[2] == "eth_getLogs"]
        self.assertEqual(len(logs), 10)
        for f in logs:
            self.assertIsInstance(f["address"], str)  # one address a query
            self.assertLessEqual(int(f["toBlock"], 16) - int(f["fromBlock"], 16) + 1, 2_000)
        self.assertGreaterEqual(official[0][1] - paid[1][1], 2.0)  # the backoff after the 5xx (2 s), then the move

    def test_T3_the_paid_node_keeps_the_callers_limits(self):
        urllib.request.urlopen = lambda req, timeout=None: (self.sent.append((req.full_url, self.now[0])),
                                                             io.BytesIO(b'{"jsonrpc":"2.0","id":1,"result":"0x13b2"}'))[1]
        r = rpc.Rpc(cache_dir=self.dir, max_rps=20)
        for _ in range(5):
            r.call("eth_chainId", [], cache=False)
        gaps = [b[1] - a[1] for a, b in zip(self.sent, self.sent[1:])]
        self.assertTrue(all(abs(g - 0.05) < 1e-9 for g in gaps), gaps)
        self.assertTrue(all(u == self.PAID for u, _ in self.sent))

    def test_T3_a_direct_wide_query_never_reaches_the_official_host(self):
        r = rpc.Rpc(endpoints=[self.OFFICIAL], cache_dir=self.dir, max_log_range=10_000, max_log_addresses=0)
        r._chain = 5042
        n = len(self.sent)
        for f in ({"address": ["0x" + "a1" * 20, "0x" + "b2" * 20], "fromBlock": "0x0", "toBlock": "0x10"},
                  {"address": "0x" + "a1" * 20, "fromBlock": "0x0", "toBlock": hex(2_000)},
                  {"address": "0x" + "a1" * 20, "fromBlock": "0x0", "toBlock": "latest"}):
            with self.assertRaises(rpc.TooLarge):
                r.call("eth_getLogs", [f])
        self.assertEqual(len(self.sent), n)
        self.assertEqual(r.call("eth_getLogs", [{"address": "0x" + "a1" * 20, "fromBlock": "0x0", "toBlock": hex(1_999)}]), [])


class NoKeysCommitted(unittest.TestCase):
    """Tooling D1 DEPLOY-9: no committed Portal 9 file (tools/, docs/portal9/, contracts-portal9/ outside lib/) holds an
    RPC URL that carries a key (a long token in its path or query, or a key=/apikey= parameter). The paths are printed,
    never the values."""
    KEYED = re.compile(r"https?://[^\s\"'`<>)]+?(?:/[A-Za-z0-9_-]{24,}|[?&](?:api[-_]?key|apikey|key|token|dkey)=[^\s\"'&]+)")
    PLACEHOLDERS = ("0123456789abcdef0123456789abcdef", "SECRET", "KEY", "<")
    # Round 8 leftovers (F2): the public npm registry, matched on the exact https host (no port, no user info). Its
    # package-lock.json `resolved` URLs carry long package-name segments, not keys. Lockfiles are scanned like every
    # other file: only this host's URLs pass, so a keyed RPC URL inside a lockfile is still found.
    PUBLIC_HOSTS = ("registry.npmjs.org",)

    @classmethod
    def keyed_urls(cls, text):
        """The URLs in `text` that look keyed and are not a placeholder, an explorer link or a public host's."""
        out = []
        for m in cls.KEYED.finditer(text):
            u = m.group(0)
            if any(p in u for p in cls.PLACEHOLDERS) or "/tx/" in u or "/address/" in u or "github.com" in u:
                continue
            try:
                parts = urllib.parse.urlsplit(u)
                public = parts.scheme == "https" and parts.netloc.lower() in cls.PUBLIC_HOSTS
            except ValueError:  # a malformed URL is never passed
                public = False
            if not public:
                out.append(u)
        return out

    @classmethod
    def keyed_files(cls, root, files):
        """The files (paths under `root`) that hold a keyed URL; the values are never returned."""
        bad = []
        for f in files:
            if not f or "/lib/" in f or f.endswith((".png", ".jpg", ".pdf")):
                continue
            try:
                with open(os.path.join(root, f), encoding="utf-8") as fh:
                    text = fh.read()
            except (UnicodeDecodeError, OSError):
                continue
            if cls.keyed_urls(text):
                bad.append(f)
        return bad

    def test_no_rpc_url_with_a_key_is_committed(self):
        repo = os.path.dirname(os.path.dirname(HERE))
        files = subprocess.run(["git", "ls-files", "--", "tools", "docs/portal9", "contracts-portal9"], cwd=repo,
                               capture_output=True, text=True, check=True).stdout.split("\n")
        self.assertEqual(self.keyed_files(repo, files), [], "files with a keyed RPC URL (values not printed)")

    def test_R8_F2_a_public_npm_resolved_url_passes_and_a_keyed_url_in_a_lockfile_does_not(self):
        """Round 8 leftovers (F2): the two committed lockfiles (#157) failed the scan on registry.npmjs.org URLs. The URLs
        are built at run time, so this file holds no keyed-looking literal."""
        npm = ("https://" + "registry.npmjs.org" + "/@typescript/native-preview-darwin-arm64/-/"
               "native-preview-darwin-arm64-7.0.0-dev.1.tgz")
        keyed = "https://" + "paid-node.example" + "/v2/" + "Zq9x" * 8
        self.assertIsNotNone(self.KEYED.search(npm), "the registry URL does look keyed to the pattern")
        self.assertEqual(self.keyed_urls(npm), [])
        self.assertEqual(self.keyed_urls(keyed), [keyed])
        # host-exact: a look-alike host, a port, user info or plain http is not the public registry
        for host in ("registry.npmjs.org.example", "registry.npmjs.org:8443", "u:" + "t" * 8 + "@registry.npmjs.org",
                     "evil-registry.npmjs.org"):
            u = "https://" + host + "/" + "Zq9x" * 8
            self.assertEqual(self.keyed_urls(u), [u], host)
        self.assertEqual(len(self.keyed_urls("http://" + "registry.npmjs.org" + "/" + "Zq9x" * 8)), 1)
        lock = {"name": "x", "lockfileVersion": 3, "packages": {"node_modules/a": {"resolved": npm}}}
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "package-lock.json"), "w", encoding="utf-8") as f:
                json.dump(lock, f, indent=2)
            self.assertEqual(self.keyed_files(d, ["package-lock.json"]), [], "registry URLs only: passes")
            lock["packages"]["node_modules/b"] = {"resolved": npm, "rpc": keyed}
            with open(os.path.join(d, "package-lock.json"), "w", encoding="utf-8") as f:
                json.dump(lock, f, indent=2)
            self.assertEqual(self.keyed_files(d, ["package-lock.json"]), ["package-lock.json"], "a keyed URL in a lockfile")

    def test_scan_and_report_print_hosts_only(self):
        sys.path.insert(0, os.path.join(os.path.dirname(HERE), "portal9-eventscan"))
        import scan
        self.assertEqual(scan.host("https://paid.example/v2/SECRET0123456789abcdefABCDEF?k=1"), "paid.example")



class R8T12OfficialByHost(unittest.TestCase):
    """Round 8 (T12): the official host is matched by its parsed host, so a keyed path or a query on it keeps the official
    limits; another host whose URL merely contains the official name does not get them (or the official exemption)."""

    def test_R8_T12_is_official_by_host(self):
        for u in ("https://rpc.mainnet.arc.io", "https://rpc.mainnet.arc.io/", "https://RPC.Mainnet.Arc.io/v2/KEY9",
                  "https://rpc.mainnet.arc.io:443/"):
            self.assertTrue(rpc.is_official(u), u)
        for u in ("https://rpc.mainnet.arc.io.evil.example/", "https://evil.example/rpc.mainnet.arc.io",
                  "https://evil.example/?h=rpc.mainnet.arc.io", "http://127.0.0.1:8545/rpc.mainnet.arc.io", "", None):
            self.assertFalse(rpc.is_official(u), u)

    def test_R8_T12_a_keyed_official_url_gets_the_official_limits(self):
        lim = rpc.endpoint_limits("https://rpc.mainnet.arc.io/v2/KEY9", 0, 50_000, 10)
        self.assertEqual((lim["min_interval"] >= rpc.OFFICIAL_MIN_INTERVAL_S, lim["range"], lim["addresses"]),
                         (True, rpc.DEFAULT_LOG_RANGE, 1))
        lim = rpc.endpoint_limits("https://paid.example/KEY", 0, 50_000, 10)
        self.assertEqual((lim["min_interval"], lim["range"], lim["addresses"]), (0, 50_000, 10))

if __name__ == "__main__":
    unittest.main()
