"""verify_batch.py (Tooling D1 DEPLOY-1..4). Offline: the SafeTx hash is pinned to a real Safe's getTransactionHash on
Arc; the batches are the committed anvil rehearsal bundles; the chain reads use a stub."""
import copy
import io
import json
import os
import contextlib
import tempfile
import unittest

import verify_batch as vb

HERE = os.path.dirname(os.path.abspath(__file__))
DEPLOY = os.path.join(os.path.dirname(os.path.dirname(HERE)), "docs", "portal9", "deploy")
CONFIGURE = os.path.join(DEPLOY, "portal9-safe-bundle-configure.anvil.json")
CANARY = os.path.join(DEPLOY, "portal9-safe-bundle-canary-USDC.anvil.json")
PREDICTED = os.path.join(DEPLOY, "portal9-predicted-addresses.anvil.json")
OWNERS = ["0x00000000000000000000000000000000000a11ce", "0x00000000000000000000000000000000000b0b01"]
HAS_BUILD = os.path.isdir(vb.OUT) and any(n.startswith("ArgusV6") for n in os.listdir(vb.OUT))


def load(p):
    with open(p) as f:
        return json.load(f)


def cfg(owners=OWNERS, threshold=2):
    """The anvil config with the rehearsal bundles' Safe and the expected signers filled."""
    c = load(os.path.join(DEPLOY, "portal9-deploy-config.anvil.json"))
    c["addresses"]["safe"] = load(CONFIGURE)["meta"]["createdFromSafeAddress"]
    c["addresses"]["safeOwners"], c["addresses"]["safeThreshold"] = owners, threshold
    return c


class StubRpc:
    def __init__(self, owners=OWNERS, threshold=2, nonce=0, chain=5042):
        self.owners, self.threshold, self.nonce, self.chain = owners, threshold, nonce, chain

    def call(self, method, params, cache=True):
        if method == "eth_chainId":
            return hex(self.chain)
        sel = params[0]["data"]
        if sel == vb.selector("getOwners()"):
            return "0x" + vb.abicodec.encode([("array", ("elem", "address"), None)], [self.owners]).hex()
        return "0x" + vb.word(self.threshold if sel == vb.selector("getThreshold()") else self.nonce).hex()


class Hash(unittest.TestCase):
    def test_safe_tx_hash_equals_a_real_safes_getTransactionHash(self):
        """Pinned 2026-10-10: getTransactionHash on the Arc Safe 0x544ebf74... (v1.4.1, fixture
        arc-v141-plain-0x544ebf74.json) for (MultiSendCallOnly, 0, 0xdeadbeef, DELEGATECALL, 0, 0, 0, 0, 0, nonce 7)."""
        tx = dict(to="0x9641d764fc13c8B624c04430C7356C1C7C8102e2", value=0, data="0xdeadbeef", operation=1,
                  safeTxGas=0, baseGas=0, gasPrice=0, gasToken=vb.ZERO, refundReceiver=vb.ZERO)
        self.assertEqual(vb.safe_tx_hash(tx, 7, "0x544ebf74b3c00b5db21e365b5258a589451529e4", 5042),
                         "0x4fa247110bebc5874cf464b71bdb3ed6b5282e57ce17ac7766debee68d0f6ad7")

    def test_batches_become_one_safe_transaction(self):
        ms = vb.multisend_call_only()
        self.assertEqual(ms.lower(), "0x9641d764fc13c8b624c04430c7356c1c7c8102e2")
        b = load(CANARY)
        tx = vb.safe_tx(b, ms)
        self.assertEqual((tx["to"], tx["operation"], tx["value"]), (ms, vb.DELEGATECALL, 0))
        self.assertTrue(all(tx[k] in (0, vb.ZERO) for k in vb.GAS_FIELDS))
        packed = vb.abicodec.decode([("elem", "bytes")], bytes.fromhex(tx["data"][10:]))[0]
        packed = bytes.fromhex(packed[2:]) if isinstance(packed, str) else packed
        t0 = b["transactions"][0]
        self.assertEqual(packed[:1 + 20].hex(), "00" + t0["to"][2:].lower())  # operation CALL, then `to`
        one = dict(b, transactions=b["transactions"][:1])
        self.assertEqual(vb.safe_tx(one, ms)["operation"], vb.CALL)  # a single call is sent as it is
        self.assertEqual(vb.safe_tx(one, ms)["to"], t0["to"])


@unittest.skipUnless(HAS_BUILD, "no build in contracts-portal9/out (forge build script)")
class Checks(unittest.TestCase):
    def setUp(self):
        self.idx = vb.abi_index()
        self.ms = vb.multisend_call_only()

    def check(self, batch, c=None):
        c = c or cfg()
        return vb.check_batch(batch, c, self.idx, vb.names(c, load(PREDICTED)), self.ms)

    def test_every_call_of_the_rehearsal_bundles_decodes(self):
        lines, _ = self.check(load(CONFIGURE))
        self.assertEqual(len(lines), 31)  # bundle 1 since Tooling D1 I2: 7 admitQuote + 6 setPricePools (runbook step 6)
        self.assertIn("LineControl pause()", lines[0])
        self.assertIn("admitQuote(", "".join(lines))
        lines, _ = self.check(load(CANARY))
        self.assertIn("approve(address,uint256)", lines[0])

    def test_a_call_to_the_safe_itself_is_refused(self):
        b = load(CONFIGURE)
        b["transactions"].append({"to": b["meta"]["createdFromSafeAddress"], "value": "0",
                                  "data": "0x694e80c3" + "00" * 31 + "01"})  # changeThreshold(1)
        with self.assertRaisesRegex(vb.Refused, "calls the Safe itself"):
            self.check(b)

    def test_unknown_selector_or_leftover_bytes_refused(self):
        b = load(CANARY)
        b["transactions"][0]["data"] = "0x12345678"
        with self.assertRaisesRegex(vb.Refused, "cannot decode"):
            self.check(b)
        b = load(CANARY)
        b["transactions"][0]["data"] += "00"
        with self.assertRaisesRegex(vb.Refused, "not the canonical encoding|do not decode"):
            self.check(b)

    def test_another_chain_or_safe_refused(self):
        b = load(CANARY)
        b["chainId"] = "1"
        with self.assertRaisesRegex(vb.Refused, "chain"):
            self.check(b)
        c = cfg()
        c["addresses"]["safe"] = "0x" + "11" * 20
        with self.assertRaisesRegex(vb.Refused, "made for Safe"):
            self.check(load(CANARY), c)

    def run_main(self, *argv):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = vb.main(list(argv))
        return code, out.getvalue()

    def test_anchors_then_verify_end_to_end(self):
        d = tempfile.mkdtemp()
        cp, sheet = os.path.join(d, "config.json"), os.path.join(d, "anchors.json")
        with open(cp, "w") as f:
            json.dump(cfg(), f)
        code, out = self.run_main("anchors", "--bundle", CONFIGURE, "--bundle", CANARY, "--nonce", "0", "--config", cp,
                                  "--predicted", PREDICTED, "--out", sheet)
        self.assertEqual(code, 0, out)
        rows = load(sheet)["anchors"]
        self.assertEqual([r["nonce"] for r in rows], [0, 1])
        code, out = self.run_main("verify", "--bundle", CANARY, "--nonce", "1", "--config", cp, "--predicted",
                                  PREDICTED, "--anchors", sheet)
        self.assertEqual(code, 0, out)
        self.assertIn("Portal9 verify-batch PASSED", out)
        code, out = self.run_main("verify", "--bundle", CANARY, "--nonce", "2", "--config", cp, "--predicted",
                                  PREDICTED, "--anchors", sheet)  # another nonce: no anchor
        self.assertEqual(code, 1)
        self.assertIn("0 entries", out)
        tampered = load(sheet)
        tampered["anchors"][1]["safeTxHash"] = "0x" + "00" * 32
        with open(sheet, "w") as f:
            json.dump(tampered, f)
        code, out = self.run_main("verify", "--bundle", CANARY, "--nonce", "1", "--config", cp, "--predicted",
                                  PREDICTED, "--anchors", sheet)
        self.assertEqual(code, 1)
        self.assertIn("anchor sheet's SafeTx hash", out)

    def test_proposed_transaction_gas_fields_and_fields(self):
        _, tx = self.check(load(CANARY))
        good = dict(tx, nonce=4)
        vb.check_proposed(good, tx, 4)
        for k, v in (("safeTxGas", 1), ("baseGas", 1), ("gasPrice", 1), ("gasToken", "0x" + "11" * 20),
                     ("refundReceiver", "0x" + "22" * 20)):
            with self.assertRaisesRegex(vb.Refused, "all five gas fields must be 0"):
                vb.check_proposed(dict(good, **{k: v}), tx, 4)
        for k, v in (("to", "0x" + "33" * 20), ("data", tx["data"] + "00"), ("operation", 0), ("value", 1)):
            with self.assertRaisesRegex(vb.Refused, f"'s {k} is not the batch's"):
                vb.check_proposed(dict(good, **{k: v}), tx, 4)
        with self.assertRaisesRegex(vb.Refused, "nonce"):
            vb.check_proposed(good, tx, 5)


class Signers(unittest.TestCase):
    def test_refuses_while_owners_or_threshold_are_null(self):
        committed = load(os.path.join(DEPLOY, "portal9-deploy-config.json"))
        self.assertIsNone(committed["addresses"]["safeOwners"])
        self.assertIsNone(committed["addresses"]["safeThreshold"])
        with self.assertRaisesRegex(vb.Refused, "are null"):
            vb.expected_signers(committed)
        for owners, t in ((OWNERS, 1), (OWNERS, 3), ([OWNERS[0], OWNERS[0]], 2), (["0x12"], 2), ([], 2)):
            with self.assertRaises(vb.Refused):
                vb.expected_signers(cfg(owners, t))
        self.assertEqual(vb.expected_signers(cfg()), (sorted(OWNERS), 2))

    def test_main_refuses_on_the_committed_config(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(vb.main(["verify", "--bundle", CANARY, "--nonce", "0", "--anchors", CANARY]), 1)
        self.assertIn("REFUSED: addresses.safeOwners / addresses.safeThreshold are null", out.getvalue())

    def test_chain_owners_threshold_and_nonce(self):
        c = cfg()
        owners, t = vb.expected_signers(c)
        self.assertEqual(vb.check_chain(StubRpc(nonce=3), c, 3, owners, t), 3)
        self.assertEqual(vb.check_chain(StubRpc(owners=list(reversed(OWNERS)), nonce=1), c, 3, owners, t), 1)
        with self.assertRaisesRegex(vb.Refused, "owners on chain"):
            vb.check_chain(StubRpc(owners=OWNERS + ["0x" + "44" * 20]), c, 3, owners, t)
        with self.assertRaisesRegex(vb.Refused, "threshold on chain is 1"):
            vb.check_chain(StubRpc(threshold=1), c, 3, owners, t)
        with self.assertRaisesRegex(vb.Refused, "past --nonce"):
            vb.check_chain(StubRpc(nonce=4), c, 3, owners, t)
        with self.assertRaisesRegex(vb.Refused, "not the config's chain"):
            vb.check_chain(StubRpc(chain=1), c, 3, owners, t)
        with self.assertRaises(vb.RpcError):  # Tooling D1 I9a: a third-party endpoint is refused before a request
            vb.Rpc(endpoints=[vb.require_allowed("https://5042.rpc.thirdweb.com")])


if __name__ == "__main__":
    unittest.main()
