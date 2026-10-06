"""preflight.py: offline, stdlib only. The committed config and the anvil config must refuse; a filled config passes
the offline checks; the live checks refuse a wrong chain, a local node and a malformed Safe (stub RPC, no network)."""
import copy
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


class Live(unittest.TestCase):
    def cfg(self, code):
        c = filled()
        c["safeChecks"]["proxyCodeHashes"] = ["0x" + keccak256(bytes.fromhex(code[2:])).hex()]
        return c

    def test_wrong_chain(self):
        p = pf.live_problems(filled(), StubRpc(chain=1), "https://x", "https://y", version=lambda u: "")
        self.assertTrue(has(p, "chain id is 1"))

    def test_local_node_and_same_rpc(self):
        p = pf.live_problems(filled(), StubRpc(code="0x"), "http://127.0.0.1:8545", "http://127.0.0.1:8545/",
                             version=lambda u: "anvil/v1.7.1")
        self.assertTrue(has(p, "is a local node (anvil/v1.7.1)"))
        self.assertTrue(has(p, "same endpoint"))
        self.assertTrue(has(p, "addresses.lockVault"))
        self.assertTrue(has(p, "R-LV-1"))

    def test_not_a_safe_proxy(self):
        p = pf.live_problems(filled(), StubRpc(code="0x6001"), "https://x", "https://y", version=lambda u: "")
        self.assertTrue(has(p, "not a listed SafeProxy runtime"))

    def test_safe_shape(self):
        code = "0x60016002"
        c = self.cfg(code)
        calls = safe_calls([c["addresses"]["deployer"], addr("owner2")], threshold=1, nonce=2, version="1.3.0")
        p = pf.live_problems(c, StubRpc(code=code, calls=calls), "https://x", "https://y", version=lambda u: "")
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
        p = pf.live_problems(c, StubRpc(code=code, calls=calls), "https://x", "https://y", version=lambda u: "")
        self.assertEqual(len(p), 1, p)
        self.assertTrue(has(p, "creation transaction"))


if __name__ == "__main__":
    unittest.main()
