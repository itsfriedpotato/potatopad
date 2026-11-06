"""Two canonical runtime fixtures, real local EVM execution, no public RPC/Forge."""
import json
import socket
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import rehearsal_safe as rs
import safe_creation

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent


class RehearsalSafeTest(unittest.TestCase):
    def test_nonlocal_url_refused_before_network(self):
        with patch.object(rs.Local, "rpc", side_effect=AssertionError("network")):
            for url in ["https://rpc.mainnet.arc.io", "http://localhost:8545", "http://127.0.0.1:8545@evil.test", "http://127.0.0.1:8545/?redirect=x"]:
                with self.assertRaises(ValueError):
                    rs.Local(url)

    def test_real_safe_creation_execution_nonce_and_failure_controls(self):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0)); port = sock.getsockname()[1]
        child = subprocess.Popen(["anvil", "--host", "127.0.0.1", "--port", str(port), "--chain-id", "5042", "--auto-impersonate", "--silent"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            node = None
            for _ in range(100):
                try:
                    node = rs.Local(f"http://127.0.0.1:{port}"); break
                except OSError:
                    time.sleep(.05)
            self.assertIsNotNone(node)
            fixture = json.loads((HERE / "fixtures/safe141-runtime.json").read_text())
            self.assertEqual(len(fixture["entries"]), 2)
            for entry in fixture["entries"]:
                node.rpc("anvil_setCode", [entry["address"], entry["code"]])
            for owner in [rs.OPERATOR, *rs.OWNERS]:
                node.rpc("anvil_setBalance", [owner, hex(10**19)])
            with tempfile.TemporaryDirectory() as directory:
                config, state = Path(directory) / "config.json", Path(directory) / "state.json"
                config.write_bytes((ROOT / "docs/portal9/deploy/portal9-deploy-config.anvil.json").read_bytes())
                created = rs.create(node, config, 20261006, state)
                class ReadAdapter:
                    def code(self, address, block):
                        return node.rpc("eth_getCode", [address, hex(block)])
                    def call(self, method, params, cache=False):
                        return node.rpc(method, params)
                verified = safe_creation.verify_config(json.loads(config.read_text()), ReadAdapter())
                self.assertEqual(verified["threshold"], 2)
                self.assertEqual(verified["version"], "1.4.1")
                target = "0x000000000000000000000000000000000000dead"
                node.rpc("anvil_setCode", [target, "0x60006000fd"])
                before = state.read_bytes()
                with self.assertRaises(RuntimeError):
                    rs.execute(node, created["safe"], target, 0, "0x", 0, state)
                self.assertEqual(state.read_bytes(), before)
                self.assertEqual(int(node.call(created["safe"], rs.calldata("nonce()")), 16), 0)
                result = rs.execute(node, created["safe"], rs.ZERO, 0, "0x", 0, state)
                self.assertEqual(result["nonce"], 1)
                self.assertEqual(len(result["approvals"]), 2)
                # A stale recorded nonce must refuse before another approval/send.
                saved = json.loads(state.read_text()); saved["nonce"] = 0
                state.write_text(json.dumps(saved))
                with self.assertRaisesRegex(ValueError, "nonce/address"):
                    rs.execute(node, created["safe"], rs.ZERO, 0, "0x", 0, state)
                with self.assertRaisesRegex(ValueError, "already exists"):
                    rs.create(node, config, 20261006, state)
                try:  # AF-17: the refusal names the file and the --fresh way out
                    rs.create(node, config, 20261006, state)
                except ValueError as e:
                    self.assertIn(str(state), str(e))
                    self.assertIn("--fresh", str(e))
                print("Safe rehearsal proof: 2 pinned runtime fixtures; canonical creation verifier passed; 2 approvals; 1 real Safe execution; stale nonce refused.")
        finally:
            child.terminate()
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill(); child.wait()


if __name__ == "__main__":
    unittest.main()
