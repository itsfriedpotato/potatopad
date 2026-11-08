"""tools/deploy-config/remeasure.py: AF-11 (the freshness extension) and AF-91 (bounds on re-measured values), and the
deploy's own freshness test (AF-15). P9 audit final changes, 2026-10-16. Stdlib only, offline."""
import contextlib
import copy
import io
import json
import os
import shutil
import tempfile
import unittest

import preflight as pf
import remeasure as rm
from test_preflight import STUB2, StubRpc, filled, has

COMMITTED = rm.load(rm.CONFIG)

# AF-107 (M, 2026-10-16): dRPC is retired, so the second, independent RPC (--rpc-url-2) is the paid node, pinned by the
# config's rpc.paidNodeHosts and passed as ARC_RPC_URL_2 (the first may be the official rpc.mainnet.arc.io). These tests
# pin a stand-in host for the whole module.
SECOND = "https://paid.example/v2/KEY2"
_PINNED = {}


def setUpModule():
    import rpc as _rpc
    _PINNED["hosts"], _PINNED["env"] = _rpc.paid_hosts, os.environ.get("ARC_RPC_URL_2")
    _rpc.paid_hosts = lambda path=None: {"paid.example"}
    os.environ["ARC_RPC_URL_2"] = SECOND


def tearDownModule():
    import rpc as _rpc
    _rpc.paid_hosts = _PINNED["hosts"]
    if _PINNED["env"] is None:
        os.environ.pop("ARC_RPC_URL_2", None)
    else:
        os.environ["ARC_RPC_URL_2"] = _PINNED["env"]


def write(d, name, obj):
    p = os.path.join(d, name)
    with open(p, "w") as f:
        json.dump(obj, f, indent=2)
    return p


def moved(cfg, factor_num=11, factor_den=10):
    """A re-measured config: every pinned value moved by 10% (ordinary market movement), the block later."""
    c = copy.deepcopy(cfg)
    for q in c["quotes"].values():
        if q.get("admitAtDeploy"):
            q["minCrankRaw"] = str(int(q["minCrankRaw"]) * factor_num // factor_den)
            for pp in q.get("pricePools") or []:
                pp["minLiquidity"] = str(int(pp["minLiquidity"]) * factor_num // factor_den)
    for b in c["baskets"]:
        b["unitAmounts"] = [str(int(u) * factor_num // factor_den) for u in b["unitAmounts"]]
    return c


class Bands(unittest.TestCase):
    def test_pinned_values_cover_every_measured_pin(self):
        v = rm.pinned_values(COMMITTED)
        self.assertEqual(v["priceReadGasCap"], 150_000)
        admitted = [n for n, q in COMMITTED["quotes"].items() if q.get("admitAtDeploy")]
        self.assertEqual(len(admitted), 5)  # run A12: WETH, run A17: GBPA are admitted later (not bundle 1's pins)
        self.assertNotIn("quotes.WETH.minCrankRaw", v)
        self.assertNotIn("quotes.GBPA.minCrankRaw", v)
        self.assertNotIn("quotes.GBPA.pricePools[0].minLiquidity", v)
        self.assertNotIn("quotes.EURC.pricePools[1].twapWindow", v)  # run A17: EURC on one pool (two in run A12)
        self.assertIn("quotes.cirBTC.pricePools[1].twapWindow", v)  # cirBTC's second pool
        for n in admitted:
            self.assertIn(f"quotes.{n}.minCrankRaw", v)
        self.assertIn("quotes.EURC.pricePools[0].twapWindow", v)
        self.assertIn("quotes.EURC.pricePools[0].minLiquidity", v)
        self.assertIn("baskets.bUSDC-ARGUS.unitAmounts[1]", v)
        self.assertEqual(rm.band_of("quotes.EURC.pricePools[0].minLiquidity"), 4)
        self.assertEqual(rm.band_of("baskets.bUSDC-ARGUS.unitAmounts[1]"), 2)

    def test_a_decimal_slip_fails_every_band_and_market_movement_passes(self):
        prev = rm.pinned_values(COMMITTED)
        self.assertEqual(rm.band_problems(prev, rm.pinned_values(moved(COMMITTED))), [])  # 10%: in band
        for k, old in prev.items():
            for slip in (old * 10, old // 10):
                out = rm.band_problems({k: old}, {k: slip})
                self.assertEqual(len(out), 1, (k, old, slip))
        self.assertEqual(len(rm.band_problems({"priceReadGasCap": 150_000}, {"priceReadGasCap": 150_001})), 1)
        self.assertEqual(rm.band_problems({"x.twapWindow": 600}, {"x.twapWindow": 600}, ()), [])
        self.assertEqual(len(rm.band_problems({}, {"x.twapWindow": 600})), 1, "a new pinned value")
        self.assertEqual(rm.band_problems({"x.twapWindow": 600}, {"x.twapWindow": 6000}, {"x.twapWindow"}), [])


class Approve(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="af91-")
        self.base = write(self.d, "before.json", COMMITTED)
        self.approval = write(self.d, "approval.json", {"sha256": None, "approvedBy": None, "approvedAt": None})

    def test_first_approval_needs_the_baseline_and_rotates_after(self):
        cfg = write(self.d, "c.json", moved(COMMITTED))
        with self.assertRaisesRegex(rm.Refused, "--baseline"):
            rm.approve(cfg, self.approval, "M")
        rec = rm.approve(cfg, self.approval, "M", baseline_path=self.base, now="2026-10-16T00:00:00Z")
        self.assertEqual(rec["sha256"], "0x" + rm.file_sha256(cfg))  # AF-86 item 1: the form forge reads
        self.assertEqual(rec["values"], rm.pinned_values(rm.load(cfg)))
        self.assertEqual(rec["previous"]["sha256"], "0x" + rm.file_sha256(self.base))
        self.assertEqual(rm.approval_problems(rm.load(cfg), rm.load(self.approval)), [])
        again = write(self.d, "c2.json", moved(rm.load(cfg)))
        rec2 = rm.approve(again, self.approval, "M", now="2026-10-17T00:00:00Z")  # the previous approval is the base
        self.assertEqual(rec2["previous"]["sha256"], rec["sha256"])
        self.assertEqual(rec2["previous"]["values"], rec["values"])

    def test_out_of_band_needs_m_to_accept_each_change(self):
        c = moved(COMMITTED)
        c["quotes"]["EURC"]["minCrankRaw"] = str(int(COMMITTED["quotes"]["EURC"]["minCrankRaw"]) * 10)  # a slip
        cfg = write(self.d, "c.json", c)
        with self.assertRaisesRegex(rm.Refused, "quotes.EURC.minCrankRaw"):
            rm.approve(cfg, self.approval, "M", baseline_path=self.base)
        rec = rm.approve(cfg, self.approval, "M", accept=["quotes.EURC.minCrankRaw"], baseline_path=self.base)
        self.assertEqual(list(rec["outOfBand"]), ["quotes.EURC.minCrankRaw"])
        self.assertEqual(rm.approval_problems(rm.load(cfg), rm.load(self.approval)), [])
        a = rm.load(self.approval)  # an approval edited by hand to drop M's acceptance: refused
        a["outOfBand"] = {}
        self.assertTrue(any("quotes.EURC.minCrankRaw" in x for x in rm.approval_problems(rm.load(cfg), a)))

    def test_a_re_measure_after_the_approval_is_refused_until_approved(self):
        cfg = write(self.d, "c.json", moved(COMMITTED))
        rm.approve(cfg, self.approval, "M", baseline_path=self.base)
        later = moved(rm.load(cfg))
        self.assertTrue(any("not this config's" in x for x in rm.approval_problems(later, rm.load(self.approval))))
        self.assertEqual(rm.approval_problems(COMMITTED, {"sha256": None}), [], "nothing approved: DEPLOY-15 refuses")
        self.assertTrue(rm.approval_problems(COMMITTED, {"sha256": "ab" * 32}), "an approval with no values")

    def test_a_rehearsal_config_is_never_approved(self):
        c = dict(COMMITTED, _standIns={})
        with self.assertRaisesRegex(rm.Refused, "rehearsal"):
            rm.approve(write(self.d, "r.json", c), self.approval, "M", baseline_path=self.base)

    def test_diff_lists_every_change_and_the_band_verdicts(self):
        c = moved(COMMITTED)
        c["measuredAtBlock"] = COMMITTED["measuredAtBlock"] + 5
        c["baskets"][0]["unitAmounts"][0] = "1"
        changed, bands = rm.diff(COMMITTED, c)
        self.assertIn("measuredAtBlock", [k for k, _, _ in changed])
        self.assertEqual([k for k, _ in bands], ["baskets.bUSDC-EURC.unitAmounts[0]"])
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(rm.main(["diff", "--against", self.base, "--config", write(self.d, "c.json", c)]), 0)
        self.assertIn("OUT OF BAND: baskets.bUSDC-EURC.unitAmounts[0]", out.getvalue())


class ApprovalHashForm(unittest.TestCase):
    """AF-86 item 1: the approval's sha256 is "0x" + 64 hex digits, the only form forge's `_requireApprovedConfig`
    reads (`_hash(json, ".sha256")`: vm.parseJson decodes a 0x-prefixed hex string as 32 bytes, a bare one as a
    string). The forge side: test/deploy/AuditFinalGates.t.sol test_AF_86_remeasureApprovalPassesTheForgeGate, which
    loads FORGE_FIXTURE (written by remeasure.approve; the test below proves it still is)."""

    FIXTURE = os.path.join(rm.REPO, "contracts-portal9", "test", "deploy", "fixtures", "af86-approval")

    def test_AF_86_approve_writes_the_0x_form_and_check_refuses_a_bare_hash(self):
        d = tempfile.mkdtemp(prefix="af86-")
        cfg = write(d, "c.json", COMMITTED)
        approval = write(d, "a.json", {"sha256": None})
        rec = rm.approve(cfg, approval, "M", baseline_path=cfg)
        for h in (rec["sha256"], rec["previous"]["sha256"]):
            self.assertRegex(h, r"^0x[0-9a-f]{64}$")
        self.assertEqual(rm.approval_problems(COMMITTED, rm.load(approval)), [])
        bare = dict(rm.load(approval), sha256=rec["sha256"][2:])
        self.assertTrue(any("cannot read it" in x for x in rm.approval_problems(COMMITTED, bare)))

    def test_AF_86_the_forge_fixture_is_remeasure_approve_output(self):
        cfg = os.path.join(self.FIXTURE, "portal9-deploy-config.json")
        d = tempfile.mkdtemp(prefix="af86-")
        approval = write(d, "a.json", {"sha256": None})
        rm.approve(cfg, approval, "M", baseline_path=cfg, now="2026-10-17T00:00:00Z")
        with open(approval) as f, open(os.path.join(self.FIXTURE, "portal9-deploy-config.approval.json")) as g:
            self.assertEqual(json.load(g), json.load(f), "regenerate: see the fixture's README")
        self.assertEqual(rm.approval_problems(rm.load(cfg), rm.load(approval)), [])


class ApprovalBesideTheConfig(unittest.TestCase):
    """AF-86 item 10: the preflight (and remeasure's own commands) read the approval that goes with --config."""

    def test_AF_86_the_preflight_reads_the_approval_beside_its_config(self):
        self.assertEqual(rm.approval_for(rm.CONFIG), rm.APPROVAL)
        self.assertEqual(rm.approval_for(pf.CONFIG), rm.APPROVAL)
        d = tempfile.mkdtemp(prefix="af86-")
        cfg = write(d, "portal9-deploy-config.json", COMMITTED)
        self.assertEqual(rm.approval_for(cfg), os.path.join(d, "portal9-deploy-config.approval.json"))

        def run(*argv):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                pf.main(["--config", cfg, *argv])
            return out.getvalue()
        self.assertIn("no approval file portal9-deploy-config.approval.json beside the config", run())
        rm.approve(cfg, write(d, "portal9-deploy-config.approval.json", {"sha256": None}), "M", baseline_path=cfg)
        out = run()
        self.assertNotIn("no approval file", out)
        self.assertNotIn("approval's values are not this config's", out)
        later = write(d, "portal9-deploy-config.json", moved(COMMITTED))  # re-measured after the approval
        self.assertEqual(later, cfg)
        self.assertIn("approval's values are not this config's", run())  # this approval, not the committed null one
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(rm.main(["check", "--config", cfg]), 1)
            self.assertEqual(rm.main(["approve", "--by", "M", "--config", cfg]), 0)
            self.assertEqual(rm.main(["check", "--config", cfg]), 0)
        self.assertIsNone(rm.load(rm.APPROVAL)["sha256"], "the committed approval is untouched")


class ApprovalHash(unittest.TestCase):
    """AF-86 run A4 item 2: for a production config, the preflight reports an offline problem when the approval's
    sha256 is not the config file's (the 0x form forge and the broadcaster check, DEPLOY-15), null included."""

    def test_AF_86_A4_item2_the_preflight_refuses_an_approval_of_another_file(self):
        d = tempfile.mkdtemp(prefix="af86-a4-")
        cfg = write(d, "portal9-deploy-config.json", COMMITTED)
        approval = write(d, "portal9-deploy-config.approval.json", {"sha256": None})

        def run():
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                pf.main(["--config", cfg])
            return out.getvalue()
        self.assertIn("approval's sha256 None is not the config's 0x", run())
        self.assertIn("nothing is approved yet", run())
        rm.approve(cfg, approval, "M", baseline_path=cfg)
        self.assertNotIn("approval's sha256", run())
        # the same values, other bytes (a key reordered, whitespace): approval_problems passes, the hash does not
        with open(cfg, "a") as f:
            f.write("\n")
        self.assertEqual(rm.approval_problems(rm.load(cfg), rm.load(approval)), [])
        out = run()
        self.assertIn(f"approval's sha256 {rm.load(approval)['sha256']} is not the config's "
                      f"{rm.approval_sha256(cfg)}", out)
        self.assertIn("the config changed since M approved it", out)
        # a rehearsal config has no approval and no hash problem
        reh = dict(COMMITTED, _standIns={})
        write(d, "portal9-deploy-config.json", reh)
        self.assertNotIn("approval's sha256", run())


class FreshnessExtension(unittest.TestCase):
    """AF-15 (the deploy's own tests for AF-11): the freshness gate refuses at 170,001 blocks and passes after the
    extension procedure (re-measure at the head, M's approval of the new config, the preflight again)."""

    def test_AF_15_refuses_at_170001_and_passes_after_an_extension(self):
        c = filled()
        mab = c["measuredAtBlock"]
        head = mab + 170_001
        age, limit, left = rm.freshness(c, head)
        self.assertEqual((age, limit, left), (170_001, 170_000, -1))
        live = pf.live_problems(c, StubRpc(head=head), "https://rpc.mainnet.arc.io", SECOND,
                                version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(live, "170,001 blocks below the RPC's head"), live)
        # the extension: re-measured at the head (values moved by ordinary market movement), approved by M
        d = tempfile.mkdtemp(prefix="af11-")
        before = write(d, "before.json", c)
        ext = moved(c)
        ext["measuredAtBlock"] = head
        cfg = write(d, "after.json", ext)
        approval = write(d, "approval.json", {"sha256": None})
        rm.approve(cfg, approval, "M", baseline_path=before)
        self.assertEqual(rm.freshness(ext, head)[2], 170_000)
        live = pf.live_problems(ext, StubRpc(head=head), "https://rpc.mainnet.arc.io", SECOND,
                                version=lambda u: "", rpc2=STUB2)
        self.assertFalse(has(live, "blocks below the RPC's head"), live)
        self.assertEqual(rm.approval_problems(ext, rm.load(approval)), [])
        self.assertEqual(rm.load(approval)["sha256"], "0x" + rm.file_sha256(cfg), "the new hash is the approved one")

    def test_the_committed_approval_has_the_new_shape_and_nothing_approved(self):
        a = rm.load(rm.APPROVAL)
        self.assertIsNone(a["sha256"])
        self.assertIsNone(a["values"])
        self.assertIsNone(a["previous"])
        self.assertEqual(a["outOfBand"], {})


if __name__ == "__main__":
    unittest.main()


class AF110ExtensionAfterBundle1(unittest.TestCase):
    """AF-110 (R3): after bundle 1 (the Safe's nonce() >= 1) the measured values are on chain, so the freshness
    extension moves only measuredAtBlock (byte for byte the only change), and M's approval of the new hash keeps every
    pinned value exactly; the preflight refuses an extension approval whose values moved."""

    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="af110-")
        self.cfg = filled()
        self.path = write(self.d, "config.json", self.cfg)
        self.approval = write(self.d, "approval.json", {"sha256": None})
        self.base = write(self.d, "base.json", self.cfg)
        rm.approve(self.path, self.approval, "M", baseline_path=self.base)  # the approval bundle 1 was built from

    def stub(self, nonce, head=None):
        from test_preflight import STUB_HEAD, safe_calls
        return StubRpc(calls=safe_calls([], nonce=nonce), head=STUB_HEAD if head is None else head)

    def test_refused_before_bundle_1(self):
        with self.assertRaises(rm.Refused) as cm:
            rm.extend(self.path, self.stub(0))
        self.assertIn("re-measure in full", str(cm.exception))
        self.assertEqual(rm.load(self.path), self.cfg, "nothing written")

    def test_moves_only_measured_at_block(self):
        before = open(self.path).read()
        old, new, nonce = rm.extend(self.path, self.stub(4))
        after = open(self.path).read()
        self.assertEqual((old, nonce), (self.cfg["measuredAtBlock"], 4))
        from test_preflight import STUB_HEAD
        self.assertEqual(new, STUB_HEAD)
        diff = [(a, b) for a, b in zip(before.splitlines(), after.splitlines()) if a != b]
        self.assertEqual(len(before.splitlines()), len(after.splitlines()))
        self.assertEqual(diff, [(f'  "measuredAtBlock": {old},', f'  "measuredAtBlock": {new},')])
        c = rm.load(self.path)
        self.assertEqual(c["safeChecks"]["measuredAtBlock"], self.cfg["safeChecks"]["measuredAtBlock"], "not moved")
        self.assertEqual(rm.pinned_values(c), rm.pinned_values(self.cfg), "the values bundle 1 wrote stay")
        with self.assertRaises(rm.Refused):  # nothing to extend twice at the same head
            rm.extend(self.path, self.stub(4))
        with self.assertRaises(rm.Refused):  # never above the head
            rm.extend(self.path, self.stub(4), block=new + 10 ** 9)

    def test_approval_of_the_extension_keeps_the_values_exactly(self):
        from test_preflight import STUB_HEAD
        c0 = rm.load(self.path)
        head = c0["measuredAtBlock"] + 170_001
        live = pf.live_problems(c0, StubRpc(head=head), "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "",
                                rpc2=STUB2)
        self.assertTrue(has(live, "170,001 blocks below the RPC's head"), live)
        rm.extend(self.path, self.stub(1, head=head))
        with self.assertRaises(rm.Refused):  # an extension takes no --accept
            rm.approve(self.path, self.approval, "M", accept=["priceReadGasCap"], extension=True)
        rec = rm.approve(self.path, self.approval, "M", extension=True)
        self.assertEqual(rec["extension"]["measuredAtBlock"], head)
        self.assertEqual(rec["values"], rec["previous"]["values"])
        c = rm.load(self.path)
        self.assertEqual(rm.approval_problems(c, rm.load(self.approval)), [])
        live = pf.live_problems(c, StubRpc(head=head), "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "",
                                rpc2=STUB2)
        self.assertFalse(has(live, "blocks below the RPC's head"), live)
        # A full re-measure after bundle 1 (the values moved) cannot be approved as an extension ...
        write(self.d, "config.json", moved(c))
        with self.assertRaises(rm.Refused) as cm:
            rm.approve(self.path, self.approval, "M", extension=True)
        self.assertIn("keeps every value bundle 1 wrote", str(cm.exception))
        # ... and an approval file marked as an extension whose values moved is refused by the preflight's check.
        bad = rm.load(self.approval)
        bad["values"] = rm.pinned_values(moved(c))
        self.assertTrue(any("extension after bundle 1" in p for p in rm.approval_problems(moved(c), bad)))


class A14PreflightSafeNonce(unittest.TestCase):
    """Run A14 (AF-202): the preflight after bundle 1. Until run A14 `preflight.py` refused any Safe whose nonce() was
    not 0, so runbook §3.2's extension (`extend`, `approve --extension`, then the preflight) could never pass it.
    `--safe-nonce N` (default 0) is accepted above 0 only when the approval beside the config is an extension approval;
    the live nonce() must then equal N exactly; a normal approval, no approval or a rehearsal config keeps expecting 0;
    nonce-0 behaviour is unchanged."""

    ARC = "https://rpc.mainnet.arc.io"
    CODE = "0x60016002"

    def setUp(self):
        from test_preflight import addr
        self.d = tempfile.mkdtemp(prefix="af202-")
        self.cfg = filled()  # the committed safeChecks (canonical, PH-7): the stub's code is hashed to its 1.4.1 entry
        self.owners = [addr("owner1"), addr("owner2")]  # addresses.safeOwners of filled()
        self.path = write(self.d, "config.json", self.cfg)
        self.approval = write(self.d, "config.approval.json", {"sha256": None})  # remeasure.approval_for(config)
        self.base = write(self.d, "base.json", self.cfg)
        rm.approve(self.path, self.approval, "M", baseline_path=self.base)  # the approval bundle 1 was built from

    def stub(self, nonce, head=None):
        from test_preflight import STUB_HEAD, safe_calls
        return StubRpc(code=self.CODE, calls=safe_calls(self.owners, nonce=nonce),
                       head=STUB_HEAD if head is None else head)

    @contextlib.contextmanager
    def canonical_stub_code(self):
        """The stub's eth_getCode answer hashes to the committed SafeProxy 1.4.1 runtime hash (every other input is
        hashed for real), so the config's canonical safeChecks stay as committed and the live code-hash check passes."""
        real = pf.keccak256
        canon = bytes.fromhex(self.cfg["safeChecks"]["proxyCodeHashes"][0][2:])
        pf.keccak256 = lambda b: canon if b == bytes.fromhex(self.CODE[2:]) else real(b)
        try:
            yield
        finally:
            pf.keccak256 = real

    def live(self, nonce, **kw):
        with self.canonical_stub_code():
            return pf.live_problems(rm.load(self.path), self.stub(nonce), self.ARC, SECOND, version=lambda u: "",
                                    rpc2=STUB2, **kw)

    def main(self, argv, nonce):
        """pf.main with its live reads answered by the stub (the network is never touched); returns (exit, output)."""
        real, old_env = pf.live_problems, os.environ.get("ARC_RPC_URL")
        pf.live_problems = lambda cfg, rpc, url, url2, **kw: real(cfg, self.stub(nonce), url, url2,
                                                                  version=lambda u: "", rpc2=STUB2, **kw)
        os.environ["ARC_RPC_URL"] = self.ARC  # AF-13: the aliases on the command line, the URLs in the environment
        out = io.StringIO()
        try:
            with contextlib.redirect_stdout(out), self.canonical_stub_code():
                code = pf.main(["--config", self.path, "--rpc-url", "arc", "--rpc-url-2", "arc2"] + argv)
        finally:
            pf.live_problems = real
            os.environ.pop("ARC_RPC_URL") if old_env is None else os.environ.__setitem__("ARC_RPC_URL", old_env)
        return code, out.getvalue()

    def extend(self, nonce):
        from test_preflight import STUB_HEAD
        rm.extend(self.path, self.stub(nonce, head=STUB_HEAD))
        return rm.approve(self.path, self.approval, "M", extension=True)

    def refusals(self, out):
        return [ln.strip()[len("REFUSED: "):] for ln in out.splitlines() if ln.strip().startswith("REFUSED: ")]

    def test_A14_the_extension_passes_the_live_check_at_the_safes_nonce(self):
        rec = self.extend(4)
        self.assertIsNotNone(rec.get("extension"))
        self.assertEqual(pf.expected_safe_nonce(4, rec), (4, []))
        p = self.live(4, safe_nonce=4)
        self.assertFalse(has(p, "nonce()"), p)
        code, out = self.main(["--safe-nonce", "4"], nonce=4)
        r = self.refusals(out)
        self.assertFalse(any("nonce()" in x or "--safe-nonce" in x or "extension" in x for x in r), r)
        # the stub cannot serve the creation transaction: that one refusal is the whole list (as in test_preflight's
        # test_good_safe_still_needs_its_creation_tx), so nothing else loosened or tightened
        self.assertEqual(len(r), 1, r)
        self.assertIn("creation transaction", r[0])
        self.assertEqual(code, 1)

    def test_A14_a_normal_approval_refuses_safe_nonce_above_0_and_keeps_expecting_0(self):
        rec = rm.load(self.approval)
        self.assertIsNone(rec.get("extension"))
        expected, p = pf.expected_safe_nonce(3, rec)
        self.assertEqual(expected, 0)
        self.assertTrue(has(p, "--safe-nonce 3 above 0 is accepted only after bundle 1"), p)
        self.assertTrue(has(p, "not an extension approval"), p)
        code, out = self.main(["--safe-nonce", "3"], nonce=3)
        self.assertEqual(code, 1)
        r = self.refusals(out)
        self.assertTrue(has(r, "--safe-nonce 3 above 0 is accepted only"), r)
        self.assertTrue(has(r, "the Safe's nonce() is 3, not 0: it has executed a transaction before bundle 1"), r)

    def test_A14_the_live_nonce_must_equal_N_exactly(self):
        self.extend(4)
        for live_nonce in (3, 5, 0):
            p = self.live(live_nonce, safe_nonce=4)
            self.assertTrue(has(p, f"the Safe's nonce() is {live_nonce}, not 4: a Safe transaction executed since"), p)
            code, out = self.main(["--safe-nonce", "4"], nonce=live_nonce)
            self.assertEqual(code, 1)
            self.assertIn(f"the Safe's nonce() is {live_nonce}, not 4", out)
        self.assertFalse(has(self.live(4, safe_nonce=4), "nonce()"))

    def test_A14_nonce_0_behaviour_is_unchanged(self):
        self.assertEqual(pf.expected_safe_nonce(0, rm.load(self.approval)), (0, []))
        p = self.live(2)  # no safe_nonce: the default
        self.assertTrue(has(p, "the Safe's nonce() is 2, not 0: it has executed a transaction before bundle 1 (gate check 15)"), p)
        self.assertFalse(has(self.live(0), "nonce()"))
        code, out = self.main([], nonce=2)  # no --safe-nonce on the command line
        self.assertIn("nonce() is 2, not 0", out)
        code, out = self.main([], nonce=0)
        self.assertNotIn("nonce()", out)
        # an extension approval with --safe-nonce left at 0 (or 0 given) still expects 0: nothing is implied
        self.extend(4)
        self.assertEqual(pf.expected_safe_nonce(0, rm.load(self.approval)), (0, []))
        for argv in ([], ["--safe-nonce", "0"]):
            code, out = self.main(argv, nonce=4)
            self.assertIn("the Safe's nonce() is 4, not 0", out)
        # a negative value is refused by name and expects 0
        expected, p = pf.expected_safe_nonce(-1, rm.load(self.approval))
        self.assertEqual(expected, 0)
        self.assertTrue(has(p, "--safe-nonce -1 is not a whole number"), p)
        code, out = self.main(["--safe-nonce", "-1"], nonce=4)
        self.assertIn("--safe-nonce -1 is not a whole number", out)
        self.assertIn("the Safe's nonce() is 4, not 0", out)

    def test_A14_no_approval_or_a_rehearsal_config_refuses_safe_nonce_above_0(self):
        expected, p = pf.expected_safe_nonce(2, None)
        self.assertEqual(expected, 0)
        self.assertTrue(has(p, "absent, unreadable or a rehearsal config's"), p)
        self.assertEqual(pf.expected_safe_nonce(2, {"sha256": None, "extension": None})[0], 0)  # null: no extension
        # a rehearsal config: DEPLOY-15 skips the approval, so there is never an extension approval to accept N
        anvil = os.path.join(pf.REPO, "docs", "portal9", "deploy", "portal9-deploy-config.anvil.json")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(pf.main(["--config", anvil, "--safe-nonce", "2"]), 1)
        self.assertIn("REFUSED: --safe-nonce 2 above 0 is accepted only after bundle 1", out.getvalue())
        self.assertIn("absent, unreadable or a rehearsal config's", out.getvalue())
        # an unreadable approval file (AF-91's shape check raises) refuses it too
        write(self.d, "config.approval.json", {"sha256": "0x" + "ab" * 32, "values": "not a dict"})
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(pf.main(["--config", self.path, "--safe-nonce", "2"]), 1)
        self.assertIn("--safe-nonce 2 above 0 is accepted only", out.getvalue())


def relay(upstream):
    """Round 8 (T18): a JSON-RPC relay on 127.0.0.1, in a daemon thread of this process, forwarding each POST body to
    `upstream` (from the environment). Returns (the server, its loopback URL); `shutdown()` stops it. Round 8
    leftovers (F3): it sends rpc.py's User-Agent (the official host answers 403 to urllib's default, so anvil never
    started and the fork test skipped), and the server keeps the upstream's status codes in `upstream_codes`."""
    import http.server
    import sys
    import threading
    import urllib.error
    import urllib.request
    import rpc as _rpc
    codes = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            req = urllib.request.Request(upstream, body, {"Content-Type": "application/json",
                                                          "User-Agent": _rpc.USER_AGENT})
            try:
                with urllib.request.urlopen(req, timeout=60) as r:
                    data, code = r.read(), r.status
            except urllib.error.HTTPError as e:
                data, code = e.read(), e.code
            except OSError:
                data, code = b"", 502
            codes.append(code)
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *a):  # quiet
            pass

    class Server(http.server.ThreadingHTTPServer):
        def handle_error(self, request, client_address):  # anvil dropping a connection at kill: not a test failure
            if not isinstance(sys.exc_info()[1], ConnectionError):
                super().handle_error(request, client_address)

    srv = Server(("127.0.0.1", 0), Handler)
    srv.upstream_codes = codes
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"


# Round 8 leftovers (F3): the shell's ARC_RPC_URL, read once at import. unittest discover imports every module before it
# runs any test, and other suites set ARC_RPC_URL without restoring it (e.g. test_portal9_deploy's "https://x"), so the
# value at test time is not the operator's; the fork test decides and forks from this one.
SHELL_ARC_RPC_URL = os.environ.get("ARC_RPC_URL")


class ForkDidNotStart(Exception):
    """Round 8 leftovers (F3): the relay or anvil did not come up. The message names the upstream's host and its answers
    to the relay, never the URL."""


def start_fork(upstream, block, anvil="anvil", tries=120):
    """Round 8 (T18), leftovers (F3): the relay to `upstream`, then anvil forking the relay at `block` on a free
    loopback port. Returns (relay server, anvil process, anvil's URL). Raises ForkDidNotStart, both stopped, when anvil
    cannot run, exits, or does not answer eth_chainId within `tries` half-seconds. The upstream is on no command line."""
    import socket
    import subprocess
    import time
    import urllib.parse
    import urllib.request
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    srv, relay_url = relay(upstream)
    argv = [anvil, "--fork-url", relay_url, "--fork-block-number", str(block), "--port", str(port),
            "--chain-id", "5042", "--silent"]
    assert upstream not in " ".join(argv)  # round 8 (T18): never on a command line

    def stop_relay():
        srv.shutdown()
        srv.server_close()

    host = urllib.parse.urlsplit(upstream).hostname
    try:
        proc = subprocess.Popen(argv, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError as e:
        stop_relay()
        raise ForkDidNotStart(f"anvil could not be run ({type(e).__name__})") from None
    for _ in range(tries):
        if proc.poll() is not None:
            break
        try:
            body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "eth_chainId", "params": []}).encode()
            urllib.request.urlopen(urllib.request.Request(url, body, {"Content-Type": "application/json"}),
                                   timeout=2).read()
            return srv, proc, url
        except OSError:
            time.sleep(0.5)
    if proc.poll() is None:
        proc.kill()
    proc.wait()
    stop_relay()
    raise ForkDidNotStart(f"anvil did not answer on its loopback port (exit code {proc.returncode}); the upstream "
                          f"host {host} answered the relay {srv.upstream_codes[-5:] or 'nothing'}")


class R8T18Relay(unittest.TestCase):
    """Round 8 (T18): the relay forwards a body to its upstream and back, answers 502 for a dead upstream, and stops
    when asked (offline: the upstream is a second loopback server)."""

    def test_R8_T18_the_relay_forwards_and_stops(self):
        import http.server
        import threading
        import urllib.error
        import urllib.request
        dead, dead_url = relay("http://127.0.0.1:9")
        try:
            with self.assertRaises(urllib.error.HTTPError) as e:
                urllib.request.urlopen(urllib.request.Request(dead_url, b"{}", {"Content-Type": "application/json"}),
                                       timeout=30)
            self.assertEqual(e.exception.code, 502)
        finally:
            dead.shutdown()
            dead.server_close()

        class Echo(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                b = self.rfile.read(int(self.headers["Content-Length"]))
                self.send_response(200)
                self.send_header("Content-Length", str(len(b)))
                self.end_headers()
                self.wfile.write(b)

            def log_message(self, *a):
                pass
        echo = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Echo)
        threading.Thread(target=echo.serve_forever, daemon=True).start()
        srv, url = relay(f"http://127.0.0.1:{echo.server_address[1]}")
        try:
            body = json.dumps({"jsonrpc": "2.0", "id": 7, "method": "eth_chainId"}).encode()
            got = urllib.request.urlopen(urllib.request.Request(url, body, {"Content-Type": "application/json"}),
                                         timeout=30).read()
            self.assertEqual(got, body)
        finally:
            srv.shutdown()
            srv.server_close()
            echo.shutdown()
            echo.server_close()

    def test_R8_F3_the_relay_sends_rpc_pys_user_agent(self):
        """Round 8 leftovers (F3): the official host answers 403 to urllib's default User-Agent; the relay sends rpc.py's,
        and keeps the upstream's status codes for the fork test's failure message."""
        import http.server
        import threading
        import urllib.request
        import rpc as _rpc
        seen = []

        class Agent(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                self.rfile.read(int(self.headers["Content-Length"]))
                seen.append(self.headers.get("User-Agent"))
                self.send_response(403 if self.headers.get("User-Agent", "").startswith("Python-urllib") else 200)
                self.send_header("Content-Length", "2")
                self.end_headers()
                self.wfile.write(b"{}")

            def log_message(self, *a):
                pass
        up = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Agent)
        threading.Thread(target=up.serve_forever, daemon=True).start()
        srv, url = relay(f"http://127.0.0.1:{up.server_address[1]}")
        try:
            got = urllib.request.urlopen(urllib.request.Request(url, b"{}", {"Content-Type": "application/json"}),
                                         timeout=30)
            self.assertEqual(got.status, 200)
            self.assertEqual(seen, [_rpc.USER_AGENT])
            self.assertEqual(_rpc.USER_AGENT, "portal9-deploy-config/1")
            self.assertEqual(srv.upstream_codes, [200])
        finally:
            srv.shutdown()
            srv.server_close()
            up.shutdown()
            up.server_close()

    def test_R8_F3_a_fork_that_cannot_start_raises_with_the_reason(self):
        """start_fork never returns a dead fork: no anvil binary is ForkDidNotStart, with the relay stopped."""
        with self.assertRaises(ForkDidNotStart) as e:
            start_fork("http://127.0.0.1:9", 1, anvil="no-such-anvil-r8f3", tries=2)
        self.assertIn("anvil could not be run", str(e.exception))

    @unittest.skipUnless(shutil.which("anvil"), "needs anvil")
    def test_R8_F3_anvil_on_a_dead_upstream_raises_with_the_upstreams_answers(self):
        with self.assertRaises(ForkDidNotStart) as e:
            start_fork("http://127.0.0.1:9", 1, tries=60)
        msg = str(e.exception)
        self.assertIn("anvil did not answer", msg)
        self.assertIn("502", msg)  # the relay could not reach the upstream

    def test_R8_F3_with_ARC_RPC_URL_set_the_fork_test_fails_never_skips(self):
        """AF110RehearsalFork skips only without ARC_RPC_URL. With it set, no anvil or a fork that does not start fails
        its setUp (a failure, not a skip), naming the reason."""
        import unittest.mock as mock
        t = AF110RehearsalFork("test_extension_on_the_rehearsal_fork")

        def outcome():
            """What setUp raised: a skip or a failure, caught here so a skip cannot pass for this test's own skip."""
            try:
                t.setUp()
            except (unittest.SkipTest, AssertionError) as e:
                return e
            return None
        with mock.patch(f"{__name__}.SHELL_ARC_RPC_URL", None), mock.patch("shutil.which", return_value=None), \
                mock.patch.dict(os.environ, {"ARC_RPC_URL": "https://" + "leaked.example" + "/v2/x"}):
            # unset in the shell: the one skip, whatever another suite left in os.environ
            self.assertIsInstance(outcome(), unittest.SkipTest, "unset: the one skip")
        with mock.patch(f"{__name__}.SHELL_ARC_RPC_URL", "https://" + "upstream.example" + "/v2/x"):
            with mock.patch("shutil.which", return_value=None):
                e = outcome()
            self.assertIsInstance(e, AssertionError, "no anvil: a failure, not a skip")
            self.assertIn("anvil is not on PATH", str(e))
            asked = []

            def dead(upstream, block):
                asked.append(upstream)
                raise ForkDidNotStart("the upstream host answered [403]")
            with mock.patch("shutil.which", return_value="anvil"), mock.patch(f"{__name__}.start_fork", dead), \
                    mock.patch.dict(os.environ, {"ARC_RPC_URL": "https://" + "leaked.example" + "/v2/x"}):
                e = outcome()
            self.assertIsInstance(e, AssertionError, "a fork that did not start: a failure, not a skip")
            self.assertIn("the fork did not start: the upstream host answered [403]", str(e))
            self.assertEqual(asked, ["https://" + "upstream.example" + "/v2/x"], "the shell's URL, not a leaked one")
        self.assertFalse(getattr(AF110RehearsalFork, "__unittest_skip__", False), "no class-level skip: setUp decides")


class AF110RehearsalFork(unittest.TestCase):
    """AF-110 on a loopback anvil fork of Arc at the rehearsal block (23,926,200): a Safe whose nonce() is 1 (a stub
    at the rehearsal config's Safe address: bundle 1 executed) lets `remeasure.py extend` move measuredAtBlock to the
    fork's head and nothing else; at nonce() 0 it refuses. anvil reads no fork URL from the environment (anvil 1.7.1,
    keeper run B4 measured; 1.5.1 has no env for it either), so before round 8 this test put ARC_RPC_URL on anvil's
    argv, where `ps` shows it to every user of the machine (T18). Now anvil forks a relay on 127.0.0.1 that this process
    runs in a thread (`relay`): the relay forwards each JSON-RPC body to ARC_RPC_URL, read from the environment, and the
    paid URL is on no command line. The thread stops in tearDown, so no relay outlives the test (the T13 lesson).
    Round 8 leftovers (F3): it skips only when ARC_RPC_URL is unset. With ARC_RPC_URL set, no anvil, or a relay or anvil
    that does not come up, FAILS with the reason (it skipped before, so a 403 from the official host to the relay's
    urllib User-Agent looked like a pass)."""
    BLOCK = 23_926_200
    NONCE1 = "0x600160005260206000f3"  # returns uint256(1) for any call
    NONCE0 = "0x600060005260206000f3"

    def setUp(self):
        if not SHELL_ARC_RPC_URL:
            self.skipTest("AF-110 rehearsal-fork test: needs ARC_RPC_URL (Andrew's round 4 when unset here)")
        if not shutil.which("anvil"):
            self.fail("ARC_RPC_URL is set but anvil is not on PATH: the AF-110 fork test cannot run")
        try:
            self.relay, self.anvil, self.url = start_fork(SHELL_ARC_RPC_URL, self.BLOCK)
        except ForkDidNotStart as e:
            self.fail(f"ARC_RPC_URL is set but the fork did not start: {e}")

    def tearDown(self):
        self.anvil.kill()
        self.anvil.wait()
        self.relay.shutdown()
        self.relay.server_close()

    def rpc(self, method, params):
        import urllib.request
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
        r = json.loads(urllib.request.urlopen(urllib.request.Request(self.url, body, {"Content-Type":
                                                                                      "application/json"})).read())
        return r["result"]

    def test_extension_on_the_rehearsal_fork(self):
        safe = "0x00000000000000000000000000000000005afe10"
        d = tempfile.mkdtemp(prefix="af110-fork-")
        cfg = rm.load(os.path.join(rm.DEPLOY, "portal9-deploy-config.anvil.json"))
        cfg["addresses"]["safe"] = safe
        path = write(d, "portal9-deploy-config.anvil.json", cfg)
        self.rpc("anvil_mine", ["0x5"])
        head = int(self.rpc("eth_blockNumber", []), 16)
        self.rpc("anvil_setCode", [safe, self.NONCE0])
        out = io.StringIO()
        with contextlib.redirect_stderr(out):
            self.assertEqual(rm.main(["extend", "--rpc-url", self.url, "--config", path]), 1)
        self.assertIn("re-measure in full", out.getvalue())
        self.rpc("anvil_setCode", [safe, self.NONCE1])
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(rm.main(["extend", "--rpc-url", self.url, "--config", path]), 0)
        after = rm.load(path)
        self.assertEqual(after["measuredAtBlock"], head)
        cfg["measuredAtBlock"] = head
        self.assertEqual(after, cfg, "only measuredAtBlock moved")


class RoutesWarning(unittest.TestCase):
    """Run A12: `remeasure.py routes` compares the committed routes with the enumerated winners; a warning only."""

    def test_A18_a_better_pool_on_a_post_deploy_venue_is_a_note_never_a_warning(self):
        """Run A18 item 2: measure.py names the best eligible pool on a post-deploy venue (`postDeployWinner`, Aero's
        0x7F83) apart from `winner`; `routes` prints it as a NOTE (runbook 6.7 first), and it is never a warning."""
        new = "0x6f57b4c22155cef09f17184c954f227ff0493742"
        adm = {"EURC": {"routes": ["0x6fd5"], "winner": "0x6fd5", "winnerOutsideRoutes": False, "postDeployWinner": new,
                        "candidates": [{"key": "0x6fd5", "venue": "UNI_V3_TWAP", "route": True, "eligible": True},
                                       {"key": new, "venue": "AERO_LITE_TWAP", "venueKey": "AERO_CL",
                                        "factory": "0x7F83235643181E440433400a027618Cd50879751", "approvedAtDeploy": False,
                                        "route": False, "eligible": True, "feeOrTickSpacing": 1, "poolTvlUsd": 426_000,
                                        "costAtWindowUsd": 50_000, "headroom": 3.2}]}}
        self.assertEqual(rm.route_warnings({"admission": adm}), [])
        n = rm.post_deploy_notes({"admission": adm})
        self.assertEqual(len(n), 1)
        self.assertIn("NOTE EURC", n[0])
        self.assertIn("POST-DEPLOY venue AERO_CL 0x7F83235643181E440433400a027618Cd50879751", n[0])
        self.assertIn("runbook 6.7", n[0])
        self.assertEqual(rm.post_deploy_notes({}), [])
        d = tempfile.mkdtemp()
        p = os.path.join(d, "m.json")
        with open(p, "w") as f:
            json.dump({"admission": adm}, f)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(rm.main(["routes", "--measurements", p]), 0)
        self.assertIn("0 warning(s), 1 post-deploy-venue note(s)", out.getvalue())

    def test_route_warnings_name_a_better_pool_and_an_ineligible_route_pool(self):
        adm = {"EURC": {"routes": ["0xa"], "winner": "0xb", "winnerOutsideRoutes": True, "candidates": [
            {"key": "0xb", "venue": "UNI_V3_TWAP", "feeOrTickSpacing": 500, "costAtWindowUsd": 12_000.4,
             "poolTvlUsd": 76_000, "headroom": 2.1, "route": False, "eligible": True, "notEligible": []},
            {"key": "0xa", "venue": "AERO_LITE_TWAP", "route": True, "eligible": False, "notEligible": ["liquidity 0 now"]}]},
            "ARGUS": {"routes": ["0xc"], "winner": "0xc", "winnerOutsideRoutes": False, "candidates": [
                {"key": "0xc", "venue": "UNI_V3_TWAP", "route": True, "eligible": True, "notEligible": []}]}}
        w = rm.route_warnings({"admission": adm})
        self.assertEqual(len(w), 2)
        self.assertIn("EURC: a better-qualifying pool exists outside the committed route", w[0])
        self.assertIn("the operator brings it to M (runbook 6.5)", w[0])
        self.assertIn("EURC: the committed route pool AERO_LITE_TWAP 0xa is not eligible: liquidity 0 now", w[1])
        self.assertEqual(rm.route_warnings({"admission": {"ARGUS": adm["ARGUS"]}}), [])
        self.assertEqual(rm.route_warnings({}), [])

    def test_routes_cli_is_a_warning_only(self):
        d = tempfile.mkdtemp()
        p = os.path.join(d, "m.json")
        with open(p, "w") as f:
            json.dump({"admission": {"EURC": {"routes": ["0xa"], "winner": "0xb", "winnerOutsideRoutes": True,
                                               "candidates": [{"key": "0xb", "venue": "UNI_V3_TWAP", "route": False,
                                                               "eligible": True, "notEligible": []}]}}}, f)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(rm.main(["routes", "--measurements", p]), 0)  # never a refusal
        self.assertIn("WARNING EURC", out.getvalue())
        self.assertIn("1 warning(s), 0 post-deploy-venue note(s); the committed routes are unchanged", out.getvalue())
        with open(p, "w") as f:
            json.dump({"proposal": {}}, f)
        with contextlib.redirect_stdout(out):
            self.assertEqual(rm.main(["routes", "--measurements", p]), 0)
        self.assertIn("no admission table", out.getvalue())


class T2RemeasurePinned(unittest.TestCase):
    """Run A21 (T2, Andrew's round 7): remeasure's approve and diff refuse a --config whose quote address or decimals
    differ from the committed config's; approve records the config's sha256 (as since DEPLOY-15)."""

    def test_T2_approve_and_diff(self):
        d = tempfile.mkdtemp(prefix="t2-")
        base = write(d, "base.json", COMMITTED)
        for q, k, v in (("XAUM", "address", "0x" + "a7" * 20), ("ARGUS", "decimals", 6)):
            c = copy.deepcopy(COMMITTED)
            c["quotes"][q][k] = v
            p = write(d, f"c-{q}.json", c)
            with self.assertRaisesRegex(rm.Refused, f"quotes.{q}.{k}"):
                rm.approve(p, write(d, "a.json", {"sha256": None}), "M", baseline_path=base)
            err = io.StringIO()
            with contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(rm.main(["diff", "--against", base, "--config", p]), 1)
            self.assertIn("its quotes are not the committed deploy config's", err.getvalue())
        p = write(d, "ok.json", moved(COMMITTED))
        rec = rm.approve(p, write(d, "a2.json", {"sha256": None}), "M", baseline_path=base)
        self.assertEqual(rec["sha256"], rm.approval_sha256(p))
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(rm.main(["diff", "--against", base, "--config", p]), 0)
        self.assertIn(f"--config sha256 {rm.approval_sha256(p)}", out.getvalue())
