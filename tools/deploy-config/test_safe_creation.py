"""IA-F3b: unit tests of safe_creation.py (offline; fixtures in tools/deploy-config/fixtures/).

    python3 -m unittest discover -s tools/deploy-config -p 'test_*.py' -v

The clean cases are REAL Arc creations (measure.py's SAFE_PROXY_SAMPLES, read 2026-10-05); the PoC is
SafeSetupDelegatecallFork.t.sol's backdoored Safe (it passes every on-chain check of the gate); every other refusal is
one of the clean creations with exactly one thing changed. The code hashes are the committed config's (= safe-deployments'
canonical ones), standing in for the live eth_getCode reads.
"""
import copy
import io
import json
import os
import re
import sys
import tempfile
import unittest
from contextlib import redirect_stderr

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import safe_creation as sc_mod  # noqa: E402
from rpc import selector  # noqa: E402
from safe_creation import (CREATE_TYPES, SETUP, SETUP_TO_L2, SETUP_TYPES, T_SAFE_SETUP, Refused, decode,  # noqa: E402
                           encode, verify, word)

CONFIG = json.load(open(os.path.join(os.path.dirname(os.path.dirname(HERE)), "docs", "portal9", "deploy",
                                     "portal9-deploy-config.json")))
SC = CONFIG["safeChecks"]
CANON = {a.lower(): h.lower() for a, h in zip(SC["proxyFactories"] + SC["toL2Setups"],
                                              SC["proxyFactoryCodeHashes"] + SC["toL2SetupCodeHashes"])}
V130_FACTORY = "0xa6b71e26c5e0845f74c812102ca7114b6a896ab2"  # Safe v1.3.0's SafeProxyFactory on Arc
V150_SAFE_L2 = "0xedd160febbd92e350d4d398fb636302fccd67c7e"
V141_SAFE = "0x41675c099f32341bf84bfc5382af534df5c7461a"
V141_SAFE_L2 = "0x29fcb43b46531bca003ddc8fcb67ffe91900c762"
V150_HANDLER = "0x3efcbb83a4a7afcb4f68d501e2c2203a38be77f4"
V150_TO_L2 = "0x900c7589200010d6c6ecaae5b06ebe653bc2d82a"


def fixture(name):
    with open(os.path.join(HERE, "fixtures", name + ".json")) as f:
        return json.load(f)


PLAIN = fixture("arc-v141-plain-0x544ebf74")
TO_L2_150 = fixture("arc-v150-tol2-0x72bb8416")
TO_L2_141 = fixture("arc-v141-tol2-0x602b3617")
SUFFIX = fixture("arc-v141-suffix-0x3c84978a")
POC = fixture("poc-hidden-module-v141")


def run(f, safe=None, sc=None, code_hash=None):
    return verify(safe or f["safe"], f["tx"], f["receipt"], sc or SC, 5042, code_hash or CANON.get)


def rewrite(f, singleton=None, tail=None, **setup):
    """A copy of fixture `f` whose createProxyWithNonce calldata has `singleton` and/or setup's arguments changed
    (by name), canonically re-encoded; `tail` replaces the bytes after the call's arguments."""
    f = copy.deepcopy(f)
    inp = bytes.fromhex(f["tx"]["input"][2:])
    (s, init, salt), old_tail = decode(CREATE_TYPES, inp[4:], suffix=True)
    args = decode(SETUP_TYPES, init[4:])
    names = ["owners", "threshold", "to", "data", "fallbackHandler", "paymentToken", "payment", "paymentReceiver"]
    for k, v in setup.items():
        args[names.index(k)] = v
    init = bytes.fromhex(SETUP[2:]) + encode(SETUP_TYPES, args)
    body = encode(CREATE_TYPES, [singleton or s, init, salt])
    f["tx"]["input"] = "0x" + (inp[:4] + body + (old_tail if tail is None else tail)).hex()
    return f


class Admitted(unittest.TestCase):
    def test_cleanPlainSetup(self):
        r = run(PLAIN)
        self.assertEqual((r["version"], r["setupMode"], r["singleton"]), ("1.4.1", "none", V141_SAFE_L2))
        self.assertEqual((len(r["owners"]), r["threshold"], r["payment"]), (3, 2, 0))

    def test_cleanSafeToL2Setup_v150(self):
        r = run(TO_L2_150)
        self.assertEqual((r["version"], r["setupMode"], r["finalSingleton"]), ("1.5.0", "SafeToL2Setup", V150_SAFE_L2))
        self.assertEqual(r["paymentReceiver"], "0x5afe7a11e7000000000000000000000000000000")  # inert: payment 0

    def test_cleanSafeToL2Setup_v141(self):
        r = run(TO_L2_141)
        self.assertEqual((r["version"], r["setupMode"], r["finalSingleton"]), ("1.4.1", "SafeToL2Setup", V141_SAFE_L2))

    def test_safeWalletIdentifierSuffix(self):
        r = run(SUFFIX)
        self.assertTrue(r["calldataSuffix"].startswith("0x5afe00"))
        self.assertEqual(len(bytes.fromhex(r["calldataSuffix"][2:])), 32)

    def test_rewriteIsIdentityWithNoChange(self):
        """The mutation helper alone changes nothing (so each refusal below is its one change)."""
        for f in (PLAIN, TO_L2_150, TO_L2_141, SUFFIX):
            self.assertEqual(rewrite(f)["tx"]["input"], f["tx"]["input"])
            run(rewrite(f))


class RefusedCases(unittest.TestCase):
    def refused(self, f, needle, **kw):
        with self.assertRaises(Refused) as e:
            run(f, **kw)
        self.assertTrue(any(needle in m for m in e.exception.failures), e.exception.failures)
        return e.exception.failures

    # -- the PoC: the hole the on-chain gate cannot see
    def test_pocHiddenModuleCalldata(self):
        fails = self.refused(POC, "DELEGATECALLs 0x00000000000000000000000000000000f3b0f3b0 with 36 bytes")
        self.assertEqual(len(fails), 1, fails)  # a real proxy, real factory, real singleton: only (to, data) is wrong

    def test_hiddenOwnerThroughSetupDelegatecall(self):
        # IA-F3b Q6 (M's answer, IA-M2): the owner variant of the PoC. setup's (to, data) delegatecalls a writer that
        # stores owners[X] != 0 without linking X from the sentinel: getOwners() never lists X, checkSignatures accepts
        # it. A clean creation with only (to, data) changed; the logs still show the clean setup, so they fail too.
        owner_writer = "0x00000000000000000000000000000000f3b0f3b1"
        data = bytes.fromhex(selector("writeOwner(address)")[2:]) + word("0x" + "0b" * 20)
        fails = self.refused(rewrite(PLAIN, to=owner_writer, data=data),
                             f"DELEGATECALLs {owner_writer} with 36 bytes")
        self.assertTrue(any("SafeSetup" in m for m in fails), fails)

    def test_pocDataWithZeroTo(self):
        _, init, _ = decode(CREATE_TYPES, bytes.fromhex(POC["tx"]["input"][10:]))
        self.refused(rewrite(PLAIN, data=decode(SETUP_TYPES, init[4:])[3]), "setup's to is zero but its data is 36")

    # -- the factory
    def test_wrongFactory(self):
        f = copy.deepcopy(PLAIN)
        f["tx"]["to"] = V130_FACTORY
        self.refused(f, "is not a config safeChecks.proxyFactories entry")

    def test_contractCreationNotACall(self):
        f = copy.deepcopy(PLAIN)
        f["tx"]["to"] = None
        self.refused(f, "(none: a contract creation)")

    def test_factoryCodeHashDiffers(self):
        ch = dict(CANON, **{PLAIN["tx"]["to"].lower(): "0x" + "11" * 32})
        self.refused(PLAIN, "SafeProxyFactory", code_hash=ch.get)

    def test_otherFactoryCall(self):
        f = copy.deepcopy(PLAIN)
        f["tx"]["input"] = "0xd18af54d" + f["tx"]["input"][10:]  # createProxyWithCallback's selector
        self.refused(f, "not createProxyWithNonce / createChainSpecificProxyWithNonce")

    # -- the singleton
    def test_wrongVersionSingleton(self):
        self.refused(rewrite(PLAIN, singleton=V150_SAFE_L2), "not a config safeChecks.singletons entry of v1.4.1")

    def test_unlistedSingleton(self):
        fails = self.refused(rewrite(PLAIN, singleton="0x" + "ab" * 20), "not a config safeChecks.singletons entry")
        self.assertTrue(any("ProxyCreation" in m for m in fails), fails)  # the log names the real singleton

    def test_PH_S3_creationSendsValue(self):
        # Pre-handoff mutation run (S3 survived): the outer transaction's value.
        f = copy.deepcopy(PLAIN)
        f["tx"]["value"] = "0x1"
        self.refused(f, "the transaction sends value")

    def test_PH7_verifyConfigRefusesNonCanonicalSafeChecksBeforeAnyRead(self):
        # Pre-handoff mutation run (S2 survived): verify_config's own pin, not only the preflight's.
        import safe_creation

        class NoRpc:
            def call(self, *a, **k):
                raise AssertionError("verify_config read the chain before refusing a non-canonical config")
        cfg = copy.deepcopy(CONFIG)
        cfg["safeChecks"]["proxyFactoryCodeHashes"][0] = "0x" + "ee" * 32
        with self.assertRaises(Refused) as e:
            safe_creation.verify_config(cfg, NoRpc())
        self.assertTrue(any("not a canonical Safe deployment" in m for m in e.exception.failures), e.exception.failures)

    # -- setup's arguments
    def test_nonZeroPayment(self):
        self.refused(rewrite(PLAIN, payment=1), "setup's payment is 1, not 0")

    def test_nonZeroPaymentToken(self):
        self.refused(rewrite(PLAIN, paymentToken="0x3600000000000000000000000000000000000000"), "paymentToken")

    def test_otherVersionsFallbackHandler(self):
        self.refused(rewrite(PLAIN, fallbackHandler=V150_HANDLER), "fallbackHandler")

    def test_toL2SetupWithAnotherTarget(self):
        bad = bytes.fromhex(SETUP_TO_L2[2:]) + word(V141_SAFE)
        self.refused(rewrite(TO_L2_141, data=bad), "not exactly setupToL2(" + V141_SAFE_L2)

    def test_toL2SetupWithTrailingData(self):
        _, init, _ = decode(CREATE_TYPES, bytes.fromhex(TO_L2_141["tx"]["input"][10:]))
        data = decode(SETUP_TYPES, init[4:])[3]
        self.refused(rewrite(TO_L2_141, data=data + b"\x00" * 32), "not exactly setupToL2(")

    def test_otherVersionsToL2Setup(self):
        self.refused(rewrite(TO_L2_141, to=V150_TO_L2), "neither none (to = 0, empty data) nor the v1.4.1 SafeToL2Setup")

    def test_toL2SetupCodeHashDiffers(self):
        ch = dict(CANON, **{V150_TO_L2: "0x" + "22" * 32})
        self.refused(TO_L2_150, "SafeToL2Setup 0x900c7589200010d6c6ecaae5b06ebe653bc2d82a's code hash", code_hash=ch.get)

    def test_toL2SetupOnTheL2Singleton(self):
        self.refused(rewrite(TO_L2_141, singleton=V141_SAFE_L2), "SafeToL2Setup on the singleton")

    # -- encoding
    def test_suffixNotASafeIdentifier(self):
        self.refused(rewrite(PLAIN, tail=b"\x01" * 32), "not a Safe{Wallet} on-chain identifier")

    def test_nonCanonicalInitializer(self):
        f = copy.deepcopy(PLAIN)
        inp = bytes.fromhex(f["tx"]["input"][2:])
        s, init, salt = decode(CREATE_TYPES, inp[4:])
        dirty = bytearray(init)
        dirty[4 + 32 * 2] = 0xFF  # setup's `to`: a dirty high byte, still address 0 to the EVM
        f["tx"]["input"] = "0x" + (inp[:4] + encode(CREATE_TYPES, [s, bytes(dirty), salt])).hex()
        self.refused(f, "setup's arguments do not decode (not the canonical ABI encoding)")

    # -- the receipt
    def test_extraSafeLog(self):
        f = copy.deepcopy(PLAIN)
        f["receipt"]["logs"].append({"address": f["safe"], "data": "0x" + word("0x" + "ee" * 20).hex(),
                                     "topics": ["0xecdf3a3effea5783a3c4c2140e677577666428d44ed9d474a0b3a4c9943f8440"]})
        self.refused(f, "the Safe emitted 1 other log(s)")  # EnabledModule(address)

    def test_secondSafeSetup(self):
        f = copy.deepcopy(PLAIN)
        f["receipt"]["logs"].append(copy.deepcopy(f["receipt"]["logs"][0]))
        self.assertEqual(f["receipt"]["logs"][0]["topics"][0], T_SAFE_SETUP)
        self.refused(f, "exactly one SafeSetup")

    def test_missingChangedMasterCopy(self):
        f = copy.deepcopy(TO_L2_150)
        f["receipt"]["logs"] = [lg for lg in f["receipt"]["logs"] if lg["topics"][0] != sc_mod.T_CHANGED_MASTER_COPY]
        self.refused(f, "ChangedMasterCopy logs are not exactly 1")

    def test_logFromAnotherContract(self):
        f = copy.deepcopy(PLAIN)
        f["receipt"]["logs"].append({"address": "0x3600000000000000000000000000000000000000", "data": "0x",
                                     "topics": ["0x" + "33" * 32]})
        self.refused(f, "logs from other contracts")

    def test_otherSafeAddress(self):
        self.refused(PLAIN, "ProxyCreation(", safe=TO_L2_150["safe"])

    def test_failedReceipt(self):
        f = copy.deepcopy(PLAIN)
        f["receipt"]["status"] = "0x0"
        self.refused(f, "status is 0x0")

    def test_otherChain(self):
        f = copy.deepcopy(PLAIN)
        f["tx"]["chainId"] = "0x1"
        self.refused(f, "chainId is 1, not 5042")

    def test_notFound(self):
        with self.assertRaises(Refused):
            verify(PLAIN["safe"], PLAIN["tx"], None, SC, 5042, CANON.get)

    def test_configWithoutToL2Setups(self):
        sc = {k: v for k, v in SC.items() if not k.startswith("toL2Setup")}
        self.refused(PLAIN, "config safeChecks has no toL2Setups", sc=sc)


class ConfigInputs(unittest.TestCase):
    def test_committedConfigRecordsNullCreationTx(self):
        """Name kept for the audit index. Round 10 (F1): the committed config records the Safe's creation transaction
        since the team filled it (2026-11-09); a config whose safeCreationTx is null is refused, as before."""
        self.assertIn("safeCreationTx", CONFIG["addresses"])
        txh = CONFIG["addresses"]["safeCreationTx"]
        self.assertTrue(txh is None or re.fullmatch(r"0x[0-9a-fA-F]{64}", txh), txh)
        cfg = copy.deepcopy(CONFIG)
        cfg["addresses"]["safeCreationTx"] = None
        with self.assertRaises(Refused) as e:
            sc_mod.config_inputs(cfg)
        self.assertTrue(any("safeCreationTx is null" in m for m in e.exception.failures))

    def test_malformedHash(self):
        cfg = {"addresses": {"safe": PLAIN["safe"], "safeCreationTx": "0x1234"}}
        with self.assertRaises(Refused):
            sc_mod.config_inputs(cfg)

    def test_mainFailsClosedWhileNull(self):
        """The CLI (and tools/portal9-deploy, which calls it) exits 1 on a null safeCreationTx, before any RPC read."""
        cfg = copy.deepcopy(CONFIG)
        cfg["addresses"]["safe"] = PLAIN["safe"]
        cfg["addresses"]["safeCreationTx"] = None  # round 10 (F1): the committed file is filled since 2026-11-09
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as t:
            json.dump(cfg, t)
        try:
            err = io.StringIO()
            with redirect_stderr(err):
                rc = sc_mod.main(["--config", t.name, "--rpc-url", "http://127.0.0.1:9"])
            self.assertEqual(rc, 1)
            self.assertIn("safeCreationTx is null", err.getvalue())
        finally:
            os.unlink(t.name)


    def test_RA_T_3_main_refuses_a_loopback_rpc_for_the_production_config(self):
        """Re-audit RA-T-3: with a production config (no `_standIns`) the CLI refuses a loopback --rpc-url before any
        request; a rehearsal config (`_standIns`) may read its local fork."""
        cfg = copy.deepcopy(CONFIG)
        cfg["addresses"]["safe"], cfg["addresses"]["safeCreationTx"] = PLAIN["safe"], "0x" + "12" * 32
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as t:
            json.dump(cfg, t)
        try:
            import urllib.error
            import rpc as rpc_mod
            saved = (rpc_mod.urllib.request.urlopen, rpc_mod.time.sleep)
            rpc_mod.urllib.request.urlopen = lambda *a, **k: (_ for _ in ()).throw(urllib.error.URLError("no network"))
            rpc_mod.time.sleep = lambda s: None
            err = io.StringIO()
            try:
                with redirect_stderr(err):
                    rc = sc_mod.main(["--config", t.name, "--rpc-url", "http://127.0.0.1:9"])
            finally:
                rpc_mod.urllib.request.urlopen, rpc_mod.time.sleep = saved
            self.assertEqual(rc, 1)
            self.assertIn("_standIns", err.getvalue())
        finally:
            os.unlink(t.name)


class R8T2OnlyV141(unittest.TestCase):
    """Round 8 (T2): verify_batch.py accepts only v1.4.1's MultiSendCallOnly, so the deploy check refuses a v1.5.0 Safe up
    front with the reason; the decoder (verify, --samples) still reads v1.5.0 creations."""

    class FixtureRpc:
        def __init__(self, f):
            self.f, self.methods = f, []

        def call(self, method, params, cache=True):
            self.methods.append(method)
            if method == "eth_chainId":
                return hex(5042)
            if method == "eth_getTransactionByHash":
                return self.f["tx"]
            if method == "eth_getTransactionReceipt":
                return self.f["receipt"]
            if method == "eth_getCode":
                raise AssertionError("the v1.5.0 refusal came after a code read: not up front")
            raise AssertionError(method)

    def cfg_for(self, f):
        cfg = copy.deepcopy(CONFIG)
        cfg["addresses"]["safe"], cfg["addresses"]["safeCreationTx"] = f["safe"], f["tx"]["hash"]
        return cfg

    def test_R8_T2_a_v150_safe_is_refused_before_any_code_read(self):
        import safe_creation
        rpc = self.FixtureRpc(TO_L2_150)
        with self.assertRaises(Refused) as e:
            safe_creation.verify_config(self.cfg_for(TO_L2_150), rpc)
        msg = " ".join(e.exception.failures)
        for want in ("v1.5.0", "v1.4.1 Safe only", "0x9641d764fc13c8B624c04430C7356C1C7C8102e2", "bundle 1"):
            self.assertIn(want, msg)
        self.assertNotIn("eth_getCode", rpc.methods)

    def test_R8_T2_the_decoder_still_reads_v150(self):
        self.assertEqual(run(TO_L2_150)["version"], "1.5.0")
        self.assertIsNone(sc_mod.version_problem("1.4.1"))
        self.assertIsNotNone(sc_mod.version_problem("1.5.0"))

    def test_R8_T2_the_pinned_multisend_is_verify_batchs(self):
        import verify_batch
        self.assertEqual(verify_batch.multisend_call_only().lower(), sc_mod.V141_MULTISEND_CALL_ONLY.lower())

    def test_R8_T2_the_forge_gate_holds_the_same_rule(self):
        """Round 8 leftovers (T2): the forge gate (Portal9DeployBase check 15 and `_verifySafeCreation`) admits this
        module's DEPLOY_SAFE_VERSION only, and its reason names the same MultiSendCallOnly. A change to either side
        without the other fails here."""
        import re
        path = os.path.join(os.path.dirname(os.path.dirname(HERE)), "contracts-portal9", "script",
                            "Portal9DeployBase.sol")
        with open(path, encoding="utf-8") as f:
            src = f.read()
        self.assertEqual(sc_mod.DEPLOY_SAFE_VERSION, "1.4.1")
        self.assertIn(f'string internal constant SAFE_V141 = "{sc_mod.DEPLOY_SAFE_VERSION}";', src)
        self.assertIn("string internal constant SAFE_DEPLOY_VERSION = SAFE_V141;", src)
        m = re.search(r'string internal constant SAFE_DEPLOY_VERSION_WHY =\s*"([^"]*)";', src)
        self.assertIsNotNone(m, "SAFE_DEPLOY_VERSION_WHY not found")
        self.assertIn(f"v{sc_mod.DEPLOY_SAFE_VERSION}'s MultiSendCallOnly {sc_mod.V141_MULTISEND_CALL_ONLY}", m.group(1))
        self.assertIn(f"v{sc_mod.DEPLOY_SAFE_VERSION} Safe only", m.group(1))

if __name__ == "__main__":
    unittest.main()
