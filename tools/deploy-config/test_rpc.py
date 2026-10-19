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
        self.assertEqual(rpc.paid_hosts(rpc.CONFIG_PATH), set(), "the committed config pins none (a deploy input)")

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


class NoKeysCommitted(unittest.TestCase):
    """Tooling D1 DEPLOY-9: no committed Portal 9 file (tools/, docs/portal9/, contracts-portal9/ outside lib/) holds an
    RPC URL that carries a key (a long token in its path or query, or a key=/apikey= parameter). The paths are printed,
    never the values."""
    KEYED = re.compile(r"https?://[^\s\"'`<>)]+?(?:/[A-Za-z0-9_-]{24,}|[?&](?:api[-_]?key|apikey|key|token|dkey)=[^\s\"'&]+)")
    PLACEHOLDERS = ("0123456789abcdef0123456789abcdef", "SECRET", "KEY", "<")

    def test_no_rpc_url_with_a_key_is_committed(self):
        repo = os.path.dirname(os.path.dirname(HERE))
        files = subprocess.run(["git", "ls-files", "--", "tools", "docs/portal9", "contracts-portal9"], cwd=repo,
                               capture_output=True, text=True, check=True).stdout.split("\n")
        bad = []
        for f in files:
            if not f or "/lib/" in f or f.endswith((".png", ".jpg", ".pdf")):
                continue
            try:
                with open(os.path.join(repo, f), encoding="utf-8") as fh:
                    text = fh.read()
            except (UnicodeDecodeError, OSError):
                continue
            for m in self.KEYED.finditer(text):
                u = m.group(0)
                if any(p in u for p in self.PLACEHOLDERS) or "/tx/" in u or "/address/" in u or "github.com" in u:
                    continue
                bad.append(f)
                break
        self.assertEqual(bad, [], "files with a keyed RPC URL (values not printed)")

    def test_scan_and_report_print_hosts_only(self):
        sys.path.insert(0, os.path.join(os.path.dirname(HERE), "portal9-eventscan"))
        import scan
        self.assertEqual(scan.host("https://paid.example/v2/SECRET0123456789abcdefABCDEF?k=1"), "paid.example")


if __name__ == "__main__":
    unittest.main()
