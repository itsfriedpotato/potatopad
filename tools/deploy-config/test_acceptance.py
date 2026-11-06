#!/usr/bin/env python3
"""Round 8 (T9): the add-on's "never on deploy day", enforced (acceptance.py). Offline: a stub chain, temp files.

Andrew's case: on both rehearsal forks a Safe Reject at nonce 14 in place of 12.11b let all seven add-on steps pass
`verify --rpc-url` and execute. Here the same chain (nonce() 15, launches unpaused, priceVenues of 0x7F83 never set) is
refused by the verify gate (addon_batch.after_12_11b_problem) and by `portal9-broadcast addon-deploy`, and so is a chain
where 12.11b executed but no 12.13 record exists."""
import contextlib
import copy
import io
import json
import os
import shutil
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import acceptance  # noqa: E402
import addon_batch as ab  # noqa: E402
from rpc import selector  # noqa: E402

DEPLOY = os.path.join(os.path.dirname(os.path.dirname(HERE)), "docs", "portal9", "deploy")
MAN = os.path.join(DEPLOY, "portal9-canary-manifest.anvil.json")
PRED = os.path.join(DEPLOY, "portal9-predicted-addresses.anvil.json")
VENUE = "0x7F83235643181E440433400a027618Cd50879751"


def word(n):
    return n.to_bytes(32, "big")


class Chain:
    """nonce(), launchesPaused(), priceVenues(address) of a deployed line."""

    def __init__(self, nonce=15, paused=False, venue=(True, "AERO_LITE_TWAP")):
        self.nonce, self.paused, self.venue, self.seen = nonce, paused, venue, []

    def __call__(self, to, data):
        self.seen.append((to, data[:10]))
        if data == selector("nonce()"):
            return word(self.nonce)
        if data == selector("launchesPaused()"):
            return word(1 if self.paused else 0)
        if data.startswith(selector("priceVenues(address)")):
            assert data[10:].lower().endswith(VENUE[2:].lower()), data
            ok, kind = self.venue
            return word(1 if ok else 0) + kind.encode().ljust(32, b"\0")
        raise AssertionError(data)


class Base(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="r8-t9-")
        self.addCleanup(shutil.rmtree, self.d)
        self.man_path = os.path.join(self.d, "portal9-canary-manifest.anvil.json")
        shutil.copy(MAN, self.man_path)
        with open(self.man_path) as f:
            self.man = json.load(f)
        with open(PRED) as f:
            self.pred = json.load(f)
        self.safe = self.man["safe"]

    def sign_off(self, **over):
        rec = acceptance.make_record(self.man, self.man_path, 15, 1_000, "Potato", "session log 2026-11-06",
                                     today="2026-11-06")
        rec.update(over)
        with open(acceptance.record_path(self.man_path), "w") as f:
            json.dump(rec, f)
        return rec

    def gate(self, chain, nonce=15):
        return ab.after_12_11b_problem(self.man, nonce, None if chain is None else Rpc(chain), self.pred, self.safe,
                                       self.man_path)


class Rpc:
    """verify_batch.eth_call's interface over a Chain."""

    def __init__(self, chain):
        self.chain = chain

    def call(self, method, params, cache=True):
        assert method == "eth_call"
        return "0x" + self.chain(params[0]["to"], params[0]["data"]).hex()


class R8T9(Base):
    def test_R8_T9_the_record_sits_beside_its_manifest(self):
        self.assertEqual(os.path.basename(acceptance.record_path(self.man_path)), "portal9-acceptance-12.13.anvil.json")
        self.assertEqual(os.path.basename(acceptance.record_path("/x/portal9-canary-manifest.json")),
                         "portal9-acceptance-12.13.json")

    def test_R8_T9_andrews_case_a_rejection_at_12_11b(self):
        """nonce() 15 and launches unpaused (the old gate passed), but 12.11b approved nothing: refused, with or without a
        record."""
        rejected = Chain(venue=(False, ""))
        self.sign_off()
        why = self.gate(rejected)
        self.assertIn("priceVenues(0x7F83235643181E440433400a027618Cd50879751) is not (true, AERO_LITE_TWAP)", why)
        self.assertIn("never on deploy day", why)
        self.assertIsNone(self.gate(Chain()))  # 12.11b executed and 12.13 signed off
        self.assertIn("not (true, AERO_LITE_TWAP)", self.gate(Chain(venue=(True, "UNI_V3_TWAP"))))

    def test_R8_T9_no_record_no_addon(self):
        why = self.gate(Chain())
        self.assertIn("no 12.13 sign-off", why)
        self.assertIn("no 12.13 sign-off", self.gate(None))  # offline (anchors without an RPC): the record still binds

    def test_R8_T9_the_record_is_bound_to_this_deploy(self):
        for over, want in (({"chainId": 1}, "for chain 1"), ({"safe": "0x" + "11" * 20}, "for Safe"),
                           ({"canaryManifestSha256": "00" * 32}, "another canary manifest"),
                           ({"safeNonce": 14}, "below 12.11b's nonceAfter"), ({"passed": False}, "step 12.13 passed"),
                           ({"signedOffBy": " "}, "names no one"), ({"date": "6 Nov"}, "not YYYY-MM-DD"),
                           ({"priceVenue": {"factory": "0x" + "22" * 20, "venueKind": "AERO_LITE_TWAP"}},
                            "not the post-deploy venue")):
            self.sign_off(**over)
            self.assertIn(want, self.gate(Chain()) or "", over)
        self.sign_off()
        with open(self.man_path, "a") as f:
            f.write("\n")  # the manifest changed after the sign-off
        self.assertIn("another canary manifest", self.gate(Chain()))

    def test_R8_T9_a_tampered_manifest_venue_is_refused(self):
        self.sign_off()
        man = copy.deepcopy(self.man)
        man["priceVenue"]["factory"] = "0x" + "33" * 20
        self.assertIn("is not the post-deploy venue", " ".join(acceptance.manifest_venue_problems(man)))

    def test_R8_T9_record_refuses_to_write_before_12_11b(self):
        bad, nonce = acceptance.chain_problems(Chain(nonce=14, venue=(False, "")), self.man, self.pred, self.safe)
        self.assertEqual(nonce, 14)
        self.assertTrue(any("nonce() is 14" in b for b in bad), bad)
        self.assertTrue(any("priceVenues" in b for b in bad), bad)
        self.assertEqual(acceptance.chain_problems(Chain(), self.man, self.pred, self.safe), ([], 15))


class R8T9AddonDeploy(Base):
    """`tools/portal9-broadcast addon-deploy`: the same gate, before the simulation."""

    def setUp(self):
        super().setUp()
        import test_addon_deploy as tad
        self.pb, self.cfg = tad.pb, tad.cfg()
        self.cfg["addresses"]["safe"] = self.safe
        old = self.pb.pd.MANIFEST
        self.pb.pd.MANIFEST = self.man_path
        self.addCleanup(setattr, self.pb.pd, "MANIFEST", old)

    def run_gate(self, chain):
        self.pb.require_after_12_13(None, self.pred, self.cfg, call=chain)

    def test_R8_T9_addon_deploy_refuses_on_deploy_day(self):
        with self.assertRaisesRegex(self.pb.Refused, "never on deploy day.*no 12.13 sign-off"):
            self.run_gate(Chain())
        self.sign_off()
        with self.assertRaisesRegex(self.pb.Refused, "priceVenues"):
            self.run_gate(Chain(venue=(False, "")))
        with self.assertRaisesRegex(self.pb.Refused, "still paused"):
            self.run_gate(Chain(paused=True))
        self.run_gate(Chain())  # after 12.11b and 12.13: passes

    def test_R8_T9_addon_deploy_needs_this_deploys_manifest(self):
        self.cfg["addresses"]["safe"] = "0x" + "44" * 20
        with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
            self.run_gate(Chain())


class R8T11ManifestIdentity(unittest.TestCase):
    """Round 8 (T11): verify_batch holds the canary manifest in use to the config's chain and Safe (both required for an
    add-on batch), and records its sha256 in each anchor row."""

    def test_R8_T11_manifest_identity(self):
        import verify_batch as vb
        cfg = {"chainId": 5042, "addresses": {"safe": "0x" + "ab" * 20}}
        self.assertEqual(vb.manifest_identity_problems({"chainId": 5042, "safe": "0x" + "AB" * 20}, cfg), [])
        self.assertIn("chainId 1", " ".join(vb.manifest_identity_problems({"chainId": 1, "safe": "0x" + "ab" * 20}, cfg)))
        self.assertIn("safe 0x", " ".join(vb.manifest_identity_problems({"chainId": 5042, "safe": "0x" + "cd" * 20}, cfg)))
        self.assertEqual(vb.manifest_identity_problems({}, cfg), [])  # a deploy batch's minimal manifest: unchanged
        self.assertEqual(len(vb.manifest_identity_problems({}, cfg, required=True)), 2)
        d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, d)
        self.addCleanup(vb.use_manifest, None)
        p = os.path.join(d, "m.json")
        with open(p, "w") as f:
            json.dump({"skipped": [], "dropped": []}, f)
        vb.use_manifest(p)
        self.assertEqual(vb.manifest_sha256(), vb.file_sha256(p))
        vb.use_manifest(None)
        self.assertIsNone(vb.manifest_sha256())


if __name__ == "__main__":
    unittest.main()
