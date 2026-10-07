"""preflight.py: offline, stdlib only. The committed config and the anvil config must refuse; a filled config passes
the offline checks; the live checks refuse a wrong chain, a local node and a malformed Safe (stub RPC, no network)."""
import contextlib
import copy
import io
import json
import os
import unittest

import preflight as pf
from rpc import RpcError, keccak256, selector

HERE = os.path.dirname(os.path.abspath(__file__))
DEPLOY = os.path.join(os.path.dirname(os.path.dirname(HERE)), "docs", "portal9", "deploy")


def load(name):
    with open(os.path.join(DEPLOY, name)) as f:
        return json.load(f)


def addr(tag):
    """A realistic (non-placeholder) address, deterministic per tag."""
    return "0x" + keccak256(tag.encode()).hex()[-40:]


def filled():
    c = load("portal9-deploy-config.json")
    a = c["addresses"]
    for k in pf.REQUIRED_ADDRESSES:
        a[k] = addr(k)
    a["safeCreationTx"] = "0x" + keccak256(b"creation").hex()
    a["hotKeys"] = [addr("hot1")]
    c["measuredAtBlock"] = pf.R12B_PIN + 100000
    c["line"]["identitySigners"]["signers"] = sorted((addr(f"signer{i}") for i in range(3)), key=lambda s: int(s, 16))
    return c


def has(problems, text):
    return any(text in p for p in problems)


class Offline(unittest.TestCase):
    def test_committed_config_refuses_every_null_input(self):
        p = pf.offline_problems(load("portal9-deploy-config.json"))
        for k in ["safe", "safeCreationTx", "pauser", "deployer", "buybackWallet", "teamWallet", "lockVault",
                  "canaryTrader", "keeper"]:
            self.assertTrue(has(p, f".addresses.{k} is null"), k)
        self.assertTrue(has(p, "identitySigners.signers has 0"))
        self.assertTrue(has(p, "R12b pin"))
        # The v4 cross-check pools' measured nulls are by design, never reported.
        self.assertFalse(has(p, "pricePools[1].measured"))
        self.assertFalse(has(p, "headroomOfPinFloors"))
        self.assertEqual(len(p), 11, p)

    def test_filled_config_passes_offline(self):
        self.assertEqual(pf.offline_problems(filled()), [])

    def test_anvil_config_refuses(self):
        # tools/portal9-rehearsal rewrites safe / lockVault / signers in this file while it runs; every assertion
        # below holds both for the committed file and mid-rehearsal.
        p = pf.offline_problems(load("portal9-deploy-config.anvil.json"))
        self.assertTrue(has(p, "_standIns block"))
        self.assertTrue(has(p, "STAND-IN"))
        self.assertTrue(has(p, "LOCAL ANVIL"))
        self.assertTrue(has(p, "addresses.keeper 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266 is an anvil default"))
        for k in ["buybackWallet", "teamWallet", "deployer", "pauser", "canaryTrader"]:
            self.assertTrue(has(p, f"addresses.{k} 0x"), k)
        c = load("portal9-deploy-config.anvil.json")
        c["addresses"].update(safe="0x0000000000000000000000000000000000000001",
                              lockVault="0x0000000000000000000000000000000000000000")  # the committed values
        p = pf.offline_problems(c)
        self.assertTrue(has(p, "addresses.lockVault 0x0000000000000000000000000000000000000000 is the zero address"))
        self.assertTrue(has(p, "addresses.safe 0x0000000000000000000000000000000000000001 is a low placeholder"))

    def test_placeholder_patterns(self):
        self.assertIsNone(pf.stand_in_reason(addr("x")))
        self.assertIsNone(pf.stand_in_reason("0x4e59b44847b379578588920ca78fbf26c0b4956c"))  # the CREATE2 deployer
        self.assertIsNone(pf.stand_in_reason("0x000000000022D473030F116dDEE9F6B43aC78BA3"))  # Permit2 (vanity zeros)
        self.assertIn("anvil", pf.stand_in_reason("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"))
        self.assertIn("pattern", pf.stand_in_reason("0x5afE000000000000000000000000000000000005"[:-1] + "f"))
        self.assertIn("low", pf.stand_in_reason("0x0000000000000000000000000000000000000051"))

    def test_wrong_chain_and_line_values(self):
        c = filled()
        c["chainId"] = 1
        c["line"]["launchFee"] = 5
        c["line"]["buybackBps"] = 7000
        p = pf.offline_problems(c)
        self.assertTrue(has(p, "chainId is 1"))
        self.assertTrue(has(p, "line.launchFee is 5"))
        self.assertTrue(has(p, "line.buybackBps is 7000"))

    def test_address_roles(self):
        c = filled()
        a = c["addresses"]
        a["buybackWallet"] = a["deployer"]
        a["teamWallet"] = a["deployer"]
        a["keeper"] = a["safe"]
        a["hotKeys"] = [a["safe"]]
        p = pf.offline_problems(c)
        self.assertTrue(has(p, "deployer is buybackWallet"))
        self.assertTrue(has(p, "teamWallet equals buybackWallet"))
        self.assertTrue(has(p, "addresses.keeper is the Safe"))
        self.assertTrue(has(p, "hotKeys[0] is the Safe"))

    def test_signers(self):
        c = filled()
        s = c["line"]["identitySigners"]["signers"]
        c["line"]["identitySigners"]["signers"] = list(reversed(s))
        self.assertTrue(has(pf.offline_problems(c), "not strictly ascending"))
        c["line"]["identitySigners"]["signers"] = s[:2]
        self.assertTrue(has(pf.offline_problems(c), "has 2 address(es)"))

    def test_unexpected_null_is_reported(self):
        c = filled()
        c["quotes"]["EURC"]["pricePools"][0]["minLiquidity"] = None
        self.assertTrue(has(pf.offline_problems(c), ".quotes.EURC.pricePools[0].minLiquidity is null"))

    def test_bad_hash(self):
        c = filled()
        c["addresses"]["safeCreationTx"] = "0x1234"
        self.assertTrue(has(pf.offline_problems(c), "not a 32-byte transaction hash"))


class StubRpc:
    """eth_* answers from a table; no network."""

    def __init__(self, chain=5042, code="0x6001", calls=None):
        self.chain, self.code_, self.calls = chain, code, calls or {}

    def call(self, method, params, cache=True):
        if method == "eth_chainId":
            return hex(self.chain)
        if method == "eth_getCode":
            return self.code_
        if method == "eth_call":
            return self.calls[params[0]["data"]]
        raise RpcError(f"stub: {method}")


def word(n):
    return n.to_bytes(32, "big").hex()


def safe_calls(owners, threshold=2, nonce=0, version="1.4.1"):
    v = version.encode()
    return {
        selector("VERSION()"): "0x" + word(32) + word(len(v)) + v.hex().ljust(64, "0"),
        selector("getThreshold()"): "0x" + word(threshold),
        selector("getOwners()"): "0x" + word(32) + word(len(owners)) + "".join(o[2:].rjust(64, "0") for o in owners),
        selector("nonce()"): "0x" + word(nonce),
    }


def STUB2(url):
    """The second RPC (--rpc-url-2): a chain-5042 stub, never the network."""
    return StubRpc()


class Live(unittest.TestCase):
    def cfg(self, code):
        c = filled()
        c["safeChecks"]["proxyCodeHashes"] = ["0x" + keccak256(bytes.fromhex(code[2:])).hex()]
        return c

    def test_wrong_chain(self):
        p = pf.live_problems(filled(), StubRpc(chain=1), "https://x", "https://y", version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, "chain id is 1"))

    def test_local_node_and_same_rpc(self):
        p = pf.live_problems(filled(), StubRpc(code="0x"), "http://127.0.0.1:8545", "http://127.0.0.1:8545/",
                             version=lambda u: "anvil/v1.7.1", rpc2=STUB2)
        self.assertTrue(has(p, "is a local node (anvil/v1.7.1)"))
        self.assertTrue(has(p, "same endpoint"))
        self.assertTrue(has(p, "addresses.lockVault"))
        self.assertTrue(has(p, "R-LV-1"))

    def test_not_a_safe_proxy(self):
        p = pf.live_problems(filled(), StubRpc(code="0x6001"), "https://x", "https://y", version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, "not a listed SafeProxy runtime"))

    def test_safe_shape(self):
        code = "0x60016002"
        c = self.cfg(code)
        calls = safe_calls([c["addresses"]["deployer"], addr("owner2")], threshold=1, nonce=2, version="1.3.0")
        p = pf.live_problems(c, StubRpc(code=code, calls=calls), "https://x", "https://y", version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, "VERSION() is '1.3.0'"))
        self.assertTrue(has(p, "threshold is 1"))
        self.assertTrue(has(p, "addresses.deployer"))
        self.assertTrue(has(p, "is a Safe owner"))
        self.assertTrue(has(p, "nonce() is 2"))
        self.assertTrue(has(p, "creation transaction"))  # the stub cannot serve it: refused, never skipped

    def test_good_safe_still_needs_its_creation_tx(self):
        code = "0x60016002"
        c = self.cfg(code)
        calls = safe_calls([addr("owner1"), addr("owner2")])
        p = pf.live_problems(c, StubRpc(code=code, calls=calls), "https://x", "https://y", version=lambda u: "", rpc2=STUB2)
        self.assertEqual(len(p), 1, p)
        self.assertTrue(has(p, "creation transaction"))


class PreHandoff(unittest.TestCase):
    """Pre-handoff review 2026-10-06 (h): PH-4 .. PH-7 and the preflight Lows. Offline stubs, no network."""

    def test_PH4_deleted_key_is_refused_offline_and_live(self):
        for k in pf.REQUIRED_ADDRESSES + ["safeCreationTx", "hotKeys"]:
            c = filled()
            del c["addresses"][k]
            self.assertTrue(has(pf.offline_problems(c), f"addresses.{k} is absent"), k)
        c = filled()
        del c["addresses"]["safe"]
        p = pf.live_problems(c, StubRpc(), "https://x", "https://y", version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, "live Safe checks and the creation check did not run"), p)
        c = filled()
        del c["measuredAtBlock"]
        self.assertTrue(has(pf.offline_problems(c), "measuredAtBlock is absent"))

    def test_PH4_main_refuses_a_deleted_safe(self):
        c = filled()
        for k in ("safe", "safeCreationTx", "lockVault"):
            del c["addresses"][k]
        path = os.path.join(os.environ.get("TMPDIR", "/tmp"), "ph4-preflight-config.json")
        with open(path, "w") as f:
            json.dump(c, f)
        try:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(pf.main(["--config", path]), 1)
            for k in ("safe", "safeCreationTx", "lockVault"):
                self.assertIn(f"REFUSED: addresses.{k} is absent", out.getvalue())
        finally:
            os.remove(path)

    def test_PH4_measured_at_block_must_be_a_later_int(self):
        for bad in ("23926200", 1, True, 23926200.0):
            c = filled()
            c["measuredAtBlock"] = bad
            self.assertTrue(has(pf.offline_problems(c), "measuredAtBlock"), bad)

    def test_PH5_a_remeasured_config_with_null_headCheck_passes_offline(self):
        c = filled()
        c["headCheck"] = None  # what measure.py --no-head --write writes
        self.assertEqual(pf.offline_problems(c), [])
        c["headCheck"] = {"block": None}  # only the whole object, exactly null
        self.assertTrue(has(pf.offline_problems(c), ".headCheck.block is null"))

    def test_PH6_buyback_wallet_owner_is_refused(self):
        code = "0x60016002"
        c = filled()
        c["safeChecks"]["proxyCodeHashes"] = ["0x" + keccak256(bytes.fromhex(code[2:])).hex()]
        calls = safe_calls([c["addresses"]["buybackWallet"], addr("owner2")])
        p = pf.live_problems(c, StubRpc(code=code, calls=calls), "https://x", "https://y", version=lambda u: "",
                             rpc2=STUB2)
        self.assertTrue(has(p, "addresses.buybackWallet"), p)
        self.assertTrue(has(p, "is a Safe owner"), p)

    def test_PH6_buyback_wallet_or_lock_vault_as_the_safe_is_refused(self):
        for k in ("buybackWallet", "lockVault"):
            c = filled()
            c["addresses"][k] = c["addresses"]["safe"]
            self.assertTrue(has(pf.offline_problems(c), f"addresses.{k} is the Safe"), k)

    def test_PH7_non_canonical_safe_checks_are_refused(self):
        c = filled()
        sc = c["safeChecks"]
        sc["proxyFactories"].append(addr("evil-factory"))
        sc["proxyVersions"].append("1.4.1")
        sc["proxyFactoryCodeHashes"].append("0x" + keccak256(b"evil").hex())
        sc["proxyCodeHashes"].append("0x" + keccak256(b"evil-proxy").hex())
        p = pf.offline_problems(c)
        self.assertTrue(has(p, "not a canonical Safe deployment"), p)
        c = filled()
        c["safeChecks"]["singletonCodeHashes"][0] = "0x" + keccak256(b"x").hex()
        self.assertTrue(has(pf.offline_problems(c), "singletons / singletonNames"))

    def test_PH7_committed_safe_checks_are_canonical(self):
        self.assertEqual(pf.safe_creation.canonical_problems(load("portal9-deploy-config.json")["safeChecks"]), [])

    def test_PHL1_rpc2_chain_spelling_and_loopback(self):
        p = pf.live_problems(filled(), StubRpc(), "https://RPC.example.io:443/", "https://rpc.example.io",
                             version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, "same endpoint"), p)
        p = pf.live_problems(filled(), StubRpc(), "https://x", "http://localhost:8545", version=lambda u: "",
                             rpc2=STUB2)
        self.assertTrue(has(p, "is a loopback address"), p)
        p = pf.live_problems(filled(), StubRpc(), "https://x", "http://192.168.1.20:8545", version=lambda u: "",
                             rpc2=STUB2)
        self.assertFalse(has(p, "loopback"), p)  # M's own LAN node is allowed (§5.3 step 10)

    def test_N6_every_loopback_spelling_is_refused(self):
        for u in ("http://2130706433:8545", "http://0x7f000001:8545", "http://[::ffff:127.0.0.1]:8545",
                  "http://localhost.:8545", "http://foo.localhost:8545", "http://0:8545", "http://[::1]:8545",
                  "http://127.0.0.2:8545", "http://0.0.0.0:8545"):
            self.assertTrue(pf.is_local_host(u), u)
        for u in ("https://5042.rpc.thirdweb.com", "http://192.168.1.20:8545", "http://10.0.0.5:8545", "https://x"):
            self.assertFalse(pf.is_local_host(u), u)
        p = pf.live_problems(filled(), StubRpc(), "https://x", "https://y", version=lambda u: "",
                             rpc2=lambda u: StubRpc(chain=1))
        self.assertTrue(has(p, "--rpc-url-2's chain id is 1"), p)

    def test_PHL10_main_refuses_while_portal9_config_is_set(self):
        old = os.environ.get("PORTAL9_CONFIG")
        os.environ["PORTAL9_CONFIG"] = os.path.join(DEPLOY, "portal9-deploy-config.anvil.json")
        try:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(pf.main(["--config", os.path.join(DEPLOY, "portal9-deploy-config.json")]), 1)
            self.assertIn("REFUSED: PORTAL9_CONFIG is set", out.getvalue())
        finally:
            os.environ.pop("PORTAL9_CONFIG") if old is None else os.environ.__setitem__("PORTAL9_CONFIG", old)


if __name__ == "__main__":
    unittest.main()
