"""rpc.py's disk cache (2026-10-06 (i), pre-handoff Low 8): keyed by chain id. Offline: urlopen is replaced."""
import io
import json
import shutil
import tempfile
import unittest
import urllib.request

import rpc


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

    def read(self, node, endpoint="https://node.invalid"):
        urllib.request.urlopen = node
        r = rpc.Rpc(endpoints=[endpoint], cache_dir=self.dir, min_interval=0)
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


if __name__ == "__main__":
    unittest.main()
