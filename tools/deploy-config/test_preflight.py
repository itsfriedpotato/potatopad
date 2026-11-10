"""preflight.py: offline, stdlib only. The committed config and the anvil config must refuse; a filled config passes
the offline checks; the live checks refuse a wrong chain, a local node and a malformed Safe (stub RPC, no network)."""
import contextlib
import copy
import io
import json
import os
import unittest

import arc_constants as ac
import preflight as pf
from rpc import RpcError, keccak256, selector

HERE = os.path.dirname(os.path.abspath(__file__))
DEPLOY = os.path.join(os.path.dirname(os.path.dirname(HERE)), "docs", "portal9", "deploy")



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


def load(name):
    with open(os.path.join(DEPLOY, name)) as f:
        return json.load(f)


def addr(tag):
    """A realistic (non-placeholder) address, deterministic per tag."""
    return "0x" + keccak256(tag.encode()).hex()[-40:]


def filled():
    c = load("portal9-deploy-config.json")
    c.pop("safePin", None)  # round 10: a fresh Safe's config (test_safe_pin.py builds the pinned one)
    a = c["addresses"]
    for k in pf.REQUIRED_ADDRESSES:
        a[k] = addr(k)
    a["safeCreationTx"] = "0x" + keccak256(b"creation").hex()
    a["hotKeys"] = [addr("hot1")]
    # (j) ruling 3: 1,000 blocks below StubRpc's default head, inside the live freshness limit
    c["measuredAtBlock"] = STUB_HEAD - 1000
    c["line"]["identitySigners"]["signers"] = sorted((addr(f"signer{i}") for i in range(3)), key=lambda s: int(s, 16))
    a[pf.COLD_SIGNER] = c["line"]["identitySigners"]["signers"][1]  # (j) ruling 4: the cold third key
    a[pf.SAFE_OWNERS], a[pf.SAFE_THRESHOLD] = [addr("owner1"), addr("owner2")], 2  # Tooling D1 DEPLOY-1..4
    return c


STUB_HEAD = pf.R12B_PIN + 10 ** 6


def has(problems, text):
    return any(text in p for p in problems)


def unfilled():
    """Round 10 (F1): the committed config as measure.py writes it before the team fills it, every input null. The
    committed file itself is filled since 2026-11-09 (3624e381 and later), so the null-input tests start from this."""
    c = load("portal9-deploy-config.json")
    c.pop("safePin", None)
    for k in pf.REQUIRED_ADDRESSES + ["safeCreationTx", pf.COLD_SIGNER, pf.SAFE_OWNERS, pf.SAFE_THRESHOLD]:
        c["addresses"][k] = None
    c["line"]["identitySigners"]["signers"] = []
    c["measuredAtBlock"] = pf.R12B_PIN
    return c


class Offline(unittest.TestCase):
    def test_committed_config_refuses_every_null_input(self):
        """Name kept for the audit index. Since the team filled the committed file (2026-11-09), the null inputs are
        those of `unfilled()`, the file before the fill (round 10, F1)."""
        p = pf.offline_problems(unfilled())
        for k in ["safe", "safeCreationTx", "pauser", "deployer", "buybackWallet", "teamWallet",
                  "canaryTrader", "keeper", pf.COLD_SIGNER]:
            self.assertTrue(has(p, f".addresses.{k} is null"), k)
        self.assertTrue(has(p, "identitySigners.signers has 0"))
        self.assertTrue(has(p, "R12b pin"))
        # The v4 cross-check pools' measured nulls are by design, never reported.
        self.assertFalse(has(p, "pricePools[1].measured"))
        self.assertFalse(has(p, "headroomOfPinFloors"))
        # (j): + identityColdSigner; Tooling D1: + safeOwners, safeThreshold; Vesting vault V5: - lockVault (no input)
        self.assertEqual(len(p), 13, p)
        self.assertFalse(has(p, "lockVault"), p)

    def test_filled_config_passes_offline(self):
        self.assertEqual(pf.offline_problems(filled()), [])

    def test_anvil_config_refuses(self):
        # tools/portal9-rehearsal rewrites safe / signers in this file while it runs; every assertion
        # below holds both for the committed file and mid-rehearsal.
        p = pf.offline_problems(load("portal9-deploy-config.anvil.json"))
        self.assertTrue(has(p, "_standIns block"))
        self.assertTrue(has(p, "STAND-IN"))
        self.assertTrue(has(p, "LOCAL ANVIL"))
        self.assertTrue(has(p, "addresses.keeper 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266 is an anvil default"))
        for k in ["buybackWallet", "teamWallet", "deployer", "pauser", "canaryTrader"]:
            self.assertTrue(has(p, f"addresses.{k} 0x"), k)
        c = load("portal9-deploy-config.anvil.json")
        c["addresses"].update(safe="0x0000000000000000000000000000000000000001")  # the committed value
        p = pf.offline_problems(c)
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


class A18PostDeployVenue(unittest.TestCase):
    def test_the_preflight_refuses_the_post_deploy_venue_in_the_deploy_config(self):
        """Run A18 item 2: the preflight's offline problems name Aero's 0x7F83 as a POST-DEPLOY venue when the deploy
        config lists it as a price venue or uses it in a route pool (arc_constants.infra_problems)."""
        c = filled()
        c["priceVenues"][1]["factory"] = "0x7F83235643181E440433400a027618Cd50879751"
        self.assertTrue(has(pf.offline_problems(c), ".priceVenues[1] is the POST-DEPLOY venue AERO_CL"))
        c = filled()
        c["quotes"]["cirBTC"]["pricePools"][1]["factory"] = "0x7F83235643181E440433400a027618Cd50879751"
        self.assertTrue(has(pf.offline_problems(c), "is the POST-DEPLOY venue AERO_CL"))
        self.assertEqual(pf.offline_problems(filled()), [])


class StubRpc:
    """eth_* answers from a table; no network."""

    def __init__(self, chain=5042, code="0x6001", calls=None, head=STUB_HEAD):
        self.chain, self.code_, self.calls, self.head = chain, code, calls or {}, head

    def call(self, method, params, cache=True):
        if method == "eth_chainId":
            return hex(self.chain)
        if method == "eth_blockNumber":
            if self.head is None:
                raise RpcError("stub: no head")
            return hex(self.head)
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
        p = pf.live_problems(filled(), StubRpc(chain=1), "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, "chain id is 1"))

    def test_local_node_and_same_rpc(self):
        p = pf.live_problems(filled(), StubRpc(code="0x"), "http://127.0.0.1:8545", "http://127.0.0.1:8545/",
                             version=lambda u: "anvil/v1.7.1", rpc2=STUB2)
        self.assertTrue(has(p, "is a local node (anvil/v1.7.1)"))
        self.assertTrue(has(p, "same endpoint"))
        self.assertTrue(has(p, "has no code on chain"))  # V5: the Safe is the only input that must have code
        self.assertFalse(has(p, "lockVault"), p)

    def test_not_a_safe_proxy(self):
        p = pf.live_problems(filled(), StubRpc(code="0x6001"), "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, "not a listed SafeProxy runtime"))

    def test_safe_shape(self):
        code = "0x60016002"
        c = self.cfg(code)
        calls = safe_calls([c["addresses"]["deployer"], addr("owner2")], threshold=1, nonce=2, version="1.3.0")
        p = pf.live_problems(c, StubRpc(code=code, calls=calls), "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, "VERSION() is '1.3.0'"))
        self.assertTrue(has(p, "threshold is 1"))
        self.assertTrue(has(p, "addresses.deployer"))
        self.assertTrue(has(p, "is a Safe owner"))
        self.assertTrue(has(p, "nonce() is 2"))
        self.assertTrue(has(p, "creation transaction"))  # the stub cannot serve it: refused, never skipped


    def test_R8_T2_a_v150_safe_is_refused(self):
        """Round 8 (T2): VERSION() 1.5.0, and a v1.5.0 proxy's code hash up front, are refused with the reason."""
        code = "0x60016002"
        c = self.cfg(code)
        calls = safe_calls([addr("owner1"), addr("owner2")], version="1.5.0")
        p = pf.live_problems(c, StubRpc(code=code, calls=calls), "https://rpc.mainnet.arc.io", SECOND,
                             version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, "VERSION() is '1.5.0'"), p)
        self.assertTrue(has(p, "0x9641d764fc13c8B624c04430C7356C1C7C8102e2"), p)
        import safe_creation
        saved = dict(safe_creation.CANONICAL_PROXY_CODE_HASHES)
        safe_creation.CANONICAL_PROXY_CODE_HASHES["1.5.0"] = "0x" + keccak256(bytes.fromhex(code[2:])).hex()
        try:
            p = pf.live_problems(c, StubRpc(code=code, calls=calls), "https://rpc.mainnet.arc.io", SECOND,
                                 version=lambda u: "", rpc2=STUB2)
        finally:
            safe_creation.CANONICAL_PROXY_CODE_HASHES.clear()
            safe_creation.CANONICAL_PROXY_CODE_HASHES.update(saved)
        self.assertTrue(has(p, "runs the v1.5.0 SafeProxy"), p)
        self.assertFalse(has(p, "threshold"), p)  # up front: nothing else of the Safe is read
    def test_good_safe_still_needs_its_creation_tx(self):
        code = "0x60016002"
        c = self.cfg(code)
        calls = safe_calls([addr("owner1"), addr("owner2")])
        p = pf.live_problems(c, StubRpc(code=code, calls=calls), "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "", rpc2=STUB2)
        self.assertEqual(len(p), 1, p)
        self.assertTrue(has(p, "creation transaction"))

    def test_deploy1_4_live_owners_and_threshold_are_the_configs(self):
        """Tooling D1 DEPLOY-1..4: the Safe on chain has exactly addresses.safeOwners and addresses.safeThreshold."""
        code = "0x60016002"
        c = self.cfg(code)
        for owners, t in (([addr("owner1"), addr("owner3")], 2), ([addr("owner1"), addr("owner2"), addr("owner3")], 2)):
            p = pf.live_problems(c, StubRpc(code=code, calls=safe_calls(owners, threshold=t)),
                                 "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "",
                                 rpc2=STUB2)
            self.assertTrue(has(p, "are not addresses.safeOwners / safeThreshold"), p)
        c["addresses"]["safeThreshold"] = 3
        c["addresses"]["safeOwners"].append(addr("owner3"))
        p = pf.live_problems(c, StubRpc(code=code, calls=safe_calls([addr("owner1"), addr("owner2"), addr("owner3")])),
                             "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "",
                             rpc2=STUB2)
        self.assertTrue(has(p, "are not addresses.safeOwners / safeThreshold"), p)  # threshold 2 on chain, 3 expected

    def test_deploy1_4_offline_signer_set(self):
        self.assertEqual(pf.offline_problems(filled()), [])
        for owners, t in (([addr("owner1")], 2), ([addr("owner1"), addr("owner1")], 2), ([addr("owner1"), "0x12"], 2),
                          ([addr("owner1"), addr("owner2")], 1), ([addr("owner1"), addr("owner2")], "2")):
            c = filled()
            c["addresses"]["safeOwners"], c["addresses"]["safeThreshold"] = owners, t
            self.assertTrue(has(pf.offline_problems(c), "are not distinct addresses and an integer threshold"), owners)
        c = filled()
        c["addresses"]["safeOwners"][0] = c["addresses"]["deployer"]
        self.assertTrue(has(pf.offline_problems(c), "an operational key"))
        c = filled()
        del c["addresses"]["safeThreshold"]
        self.assertTrue(has(pf.offline_problems(c), "addresses.safeThreshold is absent"))


class TreasuryD58(unittest.TestCase):
    """Tooling D1 DEPLOY-5..8 (M, 2026-10-08)."""

    def test_the_portal8_treasury_safe_is_never_team_or_buyback(self):
        for k in ("teamWallet", "buybackWallet"):
            for spelling in (pf.arc_constants.PORTAL8_TREASURY_SAFE, pf.arc_constants.PORTAL8_TREASURY_SAFE.lower()):
                c = filled()
                c["addresses"][k] = spelling
                self.assertTrue(has(pf.offline_problems(c), f"addresses.{k} is the Portal 8 treasury Safe"), (k, spelling))
        self.assertEqual(pf.arc_constants.PORTAL8_TREASURY_SAFE, "0x1D79DF4e2e8BF1847e9a07bBAa9aEd67EA09767f")

    def test_the_treasury_add_on_field_is_null_and_pending(self):
        committed = load("portal9-deploy-config.json")
        self.assertIsNone(committed["addresses"]["treasuryAddOn"])
        self.assertFalse(has(pf.offline_problems(committed), "treasuryAddOn"))  # null by design until supplied
        c = filled()
        del c["addresses"]["treasuryAddOn"]
        self.assertTrue(has(pf.offline_problems(c), "addresses.treasuryAddOn is absent"))
        c = filled()
        c["addresses"]["treasuryAddOn"] = "0x2b02"
        self.assertTrue(has(pf.offline_problems(c), "treasuryAddOn '0x2b02' is not a 20-byte hex address"))


class PreHandoff(unittest.TestCase):
    """Pre-handoff review 2026-10-06 (h): PH-4 .. PH-7 and the preflight Lows. Offline stubs, no network."""

    def test_PH4_deleted_key_is_refused_offline_and_live(self):
        for k in pf.REQUIRED_ADDRESSES + ["safeCreationTx", "hotKeys"]:
            c = filled()
            del c["addresses"][k]
            self.assertTrue(has(pf.offline_problems(c), f"addresses.{k} is absent"), k)
        c = filled()
        del c["addresses"]["safe"]
        p = pf.live_problems(c, StubRpc(), "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, "live Safe checks and the creation check did not run"), p)
        c = filled()
        del c["measuredAtBlock"]
        self.assertTrue(has(pf.offline_problems(c), "measuredAtBlock is absent"))

    def test_PH4_main_refuses_a_deleted_safe(self):
        c = filled()
        for k in ("safe", "safeCreationTx"):
            del c["addresses"][k]
        path = os.path.join(os.environ.get("TMPDIR", "/tmp"), "ph4-preflight-config.json")
        with open(path, "w") as f:
            json.dump(c, f)
        try:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(pf.main(["--config", path]), 1)
            for k in ("safe", "safeCreationTx"):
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
        p = pf.live_problems(c, StubRpc(code=code, calls=calls), "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "",
                             rpc2=STUB2)
        self.assertTrue(has(p, "addresses.buybackWallet"), p)
        self.assertTrue(has(p, "is a Safe owner"), p)

    def test_PH6_buyback_wallet_as_the_safe_is_refused(self):
        # V5: the lockVault input is gone (the vault is a stage-A contract whose sweeper IS the Safe), so only the
        # buyback wallet is left of this pair (renamed in V6 from ..._buyback_wallet_or_lock_vault_...; index PH-6).
        for k in ("buybackWallet",):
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
        p = pf.live_problems(filled(), StubRpc(), "https://rpc.mainnet.arc.io", "http://localhost:8545", version=lambda u: "",
                             rpc2=STUB2)
        self.assertTrue(has(p, "is a loopback address"), p)
        p = pf.live_problems(filled(), StubRpc(), "https://rpc.mainnet.arc.io", "http://192.168.1.20:8545", version=lambda u: "",
                             rpc2=STUB2)
        self.assertFalse(has(p, "loopback"), p)  # a LAN node is not a loopback address, but (Tooling D1 I9a) it is
        self.assertTrue(has(p, "--rpc-url-2 (host 192.168.1.20) is not ARC_RPC_URL or an official Arc endpoint"), p)

    def test_I9a_official_endpoints_only(self):
        """Tooling D1 I9a (M, 2026-10-08): --rpc-url and --rpc-url-2 are ARC_RPC_URL or an official Arc endpoint;
        a third-party endpoint is refused (host only in the message) and main() sends it no request."""
        for u in ("https://5042.rpc.thirdweb.com", "https://arc.drpc.org", "https://rpc.arc-scan.org"):
            p = pf.live_problems(filled(), StubRpc(), u, SECOND, version=lambda u: "",
                                 rpc2=STUB2)
            self.assertTrue(has(p, "is not ARC_RPC_URL or an official Arc endpoint"), (u, p))
        p = pf.live_problems(filled(), StubRpc(), "https://rpc.mainnet.arc.io", SECOND,
                             version=lambda u: "", rpc2=STUB2)
        self.assertFalse(has(p, "official Arc endpoint"), p)
        # AF-107 (M, 2026-10-16): dRPC is retired; as either RPC it is refused like any third-party host.
        for u1, u2 in (("https://rpc.drpc.mainnet.arc.io", SECOND), ("https://rpc.mainnet.arc.io", "https://rpc.drpc.mainnet.arc.io")):
            p = pf.live_problems(filled(), StubRpc(), u1, u2, version=lambda u: "", rpc2=STUB2)
            self.assertTrue(has(p, "(host rpc.drpc.mainnet.arc.io) is not ARC_RPC_URL or an official Arc endpoint"), p)
        old = os.environ.get("ARC_RPC_URL")
        os.environ["ARC_RPC_URL"] = "https://paid.example/v2/SECRETKEY"
        real_hosts = pf.rpc_mod.paid_hosts
        try:
            pf.rpc_mod.paid_hosts = lambda path=None: {"paid.example"}  # AF-13: the config pins the paid node's host
            p = pf.live_problems(filled(), StubRpc(), "https://paid.example/v2/SECRETKEY", "https://rpc.mainnet.arc.io",
                                 version=lambda u: "", rpc2=STUB2)
            self.assertFalse(has(p, "official Arc endpoint"), p)  # ARC_RPC_URL on a pinned host is allowed
            pf.rpc_mod.paid_hosts = lambda path=None: set()
            p = pf.live_problems(filled(), StubRpc(), "https://paid.example/v2/SECRETKEY", "https://rpc.mainnet.arc.io",
                                 version=lambda u: "", rpc2=STUB2)
            self.assertTrue(has(p, "is not ARC_RPC_URL or an official Arc endpoint"), p)  # AF-13: unpinned host
            os.environ["ARC_RPC_URL"] = "https://arc.drpc.org/SECRET3"
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(pf.main(["--rpc-url", "arc"]), 1)
            self.assertIn("--rpc-url (host arc.drpc.org) is not ARC_RPC_URL", out.getvalue())
            self.assertNotIn("SECRET3", out.getvalue())
            err = io.StringIO()  # AF-13: a URL on the command line is refused by argparse, host only
            with contextlib.redirect_stderr(err), self.assertRaises(SystemExit) as cm:
                pf.main(["--rpc-url", "https://arc.drpc.org/SECRET3"])
            self.assertEqual(cm.exception.code, 2)
            self.assertIn("AF-13", err.getvalue())
            self.assertNotIn("SECRET3", err.getvalue())
        finally:
            pf.rpc_mod.paid_hosts = real_hosts
            if old is None:
                os.environ.pop("ARC_RPC_URL", None)
            else:
                os.environ["ARC_RPC_URL"] = old

    def test_N6_every_loopback_spelling_is_refused(self):
        for u in ("http://2130706433:8545", "http://0x7f000001:8545", "http://[::ffff:127.0.0.1]:8545",
                  "http://localhost.:8545", "http://foo.localhost:8545", "http://0:8545", "http://[::1]:8545",
                  "http://127.0.0.2:8545", "http://0.0.0.0:8545"):
            self.assertTrue(pf.is_local_host(u), u)
        for u in (SECOND, "http://192.168.1.20:8545", "http://10.0.0.5:8545",
                  "https://rpc.mainnet.arc.io"):
            self.assertFalse(pf.is_local_host(u), u)
        p = pf.live_problems(filled(), StubRpc(), "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "",
                             rpc2=lambda u: StubRpc(chain=1))
        self.assertTrue(has(p, "--rpc-url-2's chain id is 1"), p)

    def test_RA_T_3_main_refuses_a_loopback_rpc_before_any_request(self):
        """Re-audit RA-T-3: the preflight runs only on the production config, so a loopback --rpc-url is refused before
        any request (rpc.endpoint_allowed, no `_standIns`), and the live checks name it as well."""
        import urllib.request
        real = urllib.request.urlopen
        urllib.request.urlopen = lambda *a, **k: self.fail("no request may be made")
        try:
            for u in ("http://127.0.0.1:8545", "http://[::1]:8545/"):
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    self.assertEqual(pf.main(["--rpc-url", u]), 1)
                self.assertIn("is not ARC_RPC_URL or an official Arc endpoint", out.getvalue())
                self.assertIn("the live checks did not run", out.getvalue())
        finally:
            urllib.request.urlopen = real
        p = pf.live_problems(filled(), StubRpc(), "http://127.0.0.1:8545", SECOND,
                             version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, "--rpc-url (host 127.0.0.1) is not ARC_RPC_URL"), p)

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


class PreHandoffI(unittest.TestCase):
    """2026-10-06 (i): the pre-handoff Lows fixed in the preflight (11, 13, 14, 15, 20). Offline stubs, no network."""

    def test_L11_each_infrastructure_address_is_pinned(self):
        evil = addr("evil")
        for path in (("addresses", "universalRouter"), ("addresses", "poolManager"), ("addresses", "positionManager"),
                     ("deploy", "usdc"), ("addresses", "create2Deployer"), ("addresses", "argusFeeOnTransferException"),
                     ("quotes", "USDC", "address"), ("quotes", "EURC", "address")):
            c = filled()
            o = c
            for k in path[:-1]:
                o = o[k]
            o[path[-1]] = evil
            p = pf.offline_problems(c)
            self.assertTrue(has(p, "." + ".".join(path) + " is '" + evil + "', not "), (path, p))
        c = filled()
        c["quotes"]["cirBTC"]["pricePools"][0]["pool"] = evil
        self.assertTrue(has(pf.offline_problems(c), ".quotes.cirBTC.pricePools[0].pool is"))
        c = filled()
        c["priceVenues"][2]["factory"] = evil
        self.assertTrue(has(pf.offline_problems(c), ".priceVenues[2].factory is"))
        c = filled()  # pymutate I6 survived without this: a price pool's own factory
        c["quotes"]["EURC"]["pricePools"][0]["factory"] = evil
        self.assertTrue(has(pf.offline_problems(c), ".quotes.EURC.pricePools[0].factory is"))
        c = filled()  # pymutate I8 survived without this: the line's DEX factories
        c["line"]["dexFactories"][2]["factory"] = evil
        self.assertTrue(has(pf.offline_problems(c), ".line.dexFactories[2].factory is"))

    def test_L11_a_case_change_of_a_known_value_is_not_a_mismatch(self):
        c = filled()
        c["addresses"]["universalRouter"] = c["addresses"]["universalRouter"].lower()
        self.assertEqual(pf.offline_problems(c), [])

    def test_L13_a_mistyped_mixed_case_address_is_refused(self):
        def flip_one(a):  # one letter's case flipped: still mixed case, no longer the EIP-55 spelling
            i = next(i for i, ch in enumerate(a) if i >= 2 and ch.isalpha())
            return a[:i] + a[i].swapcase() + a[i + 1:]
        c = filled()
        c["quotes"]["WETH"]["address"] = flip_one(c["quotes"]["WETH"]["address"])
        p = pf.offline_problems(c)
        self.assertTrue(has(p, ".quotes.WETH.address 0x"), p)
        self.assertTrue(has(p, "fails its EIP-55 checksum"), p)
        c = filled()
        c["addresses"]["safe"] = pf.arc_constants.eip55(c["addresses"]["safe"])  # a valid checksum passes
        self.assertEqual(pf.offline_problems(c), [])
        c["addresses"]["safe"] = flip_one(c["addresses"]["safe"])
        self.assertTrue(has(pf.offline_problems(c), ".addresses.safe 0x"))
        # EIP-55's own test vectors
        for v in ("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
                  "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB", "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb"):
            self.assertEqual(pf.arc_constants.eip55(v.lower()), v)

    def test_L13_main_notes_lowercase_inputs_and_still_refuses_only_on_problems(self):
        c = filled()  # filled() addresses are all lowercase: notes, not problems
        path = os.path.join(os.environ.get("TMPDIR", "/tmp"), "i-preflight-config.json")
        with open(path, "w") as f:
            json.dump(c, f)
        try:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                pf.main(["--config", path])
            self.assertIn("NOTE: .addresses.safe is all one case", out.getvalue())
            self.assertIn("NOTE: .line.identitySigners.signers[0] is all one case", out.getvalue())
            self.assertNotIn("NOTE: .addresses.create2Deployer", out.getvalue())  # pinned by value instead
            self.assertNotIn("EIP-55", "".join(x for x in out.getvalue().splitlines() if "REFUSED" in x))
        finally:
            os.remove(path)

    def test_I2_main_refuses_a_duplicated_json_key(self):
        path = os.path.join(os.environ.get("TMPDIR", "/tmp"), "i-dup-config.json")
        with open(path, "w") as f:
            f.write('{"chainId": 5042, "chainId": 1}')
        try:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(pf.main(["--config", path]), 1)
            self.assertIn("REFUSED: duplicate JSON key", out.getvalue())
        finally:
            os.remove(path)

    def test_R2_odd_shapes_are_refusals_not_tracebacks(self):
        for mutate in (lambda c: c.__setitem__("line", None), lambda c: c.__setitem__("addresses", []),
                       lambda c: c.__setitem__("addresses", None), lambda c: c.__setitem__("safeChecks", None),
                       lambda c: c.__setitem__("quotes", None), lambda c: c["quotes"].__setitem__("USDC", None),
                       lambda c: c["quotes"]["EURC"].__setitem__("pricePools", None),
                       lambda c: c["line"]["identitySigners"].__setitem__("signers", 1)):
            c = filled()
            mutate(c)
            p = pf.offline_problems(c)
            self.assertTrue(p, mutate)
        self.assertTrue(pf.offline_problems(None))
        c = filled()
        c["addresses"] = []
        path = os.path.join(os.environ.get("TMPDIR", "/tmp"), "i-shape-config.json")
        with open(path, "w") as f:
            json.dump(c, f)
        try:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(pf.main(["--config", path]), 1)
            self.assertIn("REFUSED: the config's shape", out.getvalue())
        finally:
            os.remove(path)

    def test_L14_keeper_or_canary_trader_as_the_deploy_key_is_refused(self):
        for k in ("keeper", "canaryTrader"):
            c = filled()
            c["addresses"][k] = c["addresses"]["deployer"]
            self.assertTrue(has(pf.offline_problems(c), f"addresses.{k} equals the deployer"), k)

    def test_L15_head_check_that_does_not_hold_is_refused(self):
        c = filled()
        self.assertIs(c["headCheck"]["proposedValuesHold"], True)
        for bad in (False, None, "true", 1):
            c["headCheck"]["proposedValuesHold"] = bad
            self.assertTrue(has(pf.offline_problems(c), "proposedValuesHold"), bad)
        del c["headCheck"]["proposedValuesHold"]
        self.assertTrue(has(pf.offline_problems(c), "proposedValuesHold"))

    def test_L15_measured_at_block_above_the_head_is_refused(self):
        c = filled()
        p = pf.live_problems(c, StubRpc(head=c["measuredAtBlock"] - 1), "https://rpc.mainnet.arc.io", SECOND,
                             version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, "is above the RPC's head"), p)
        p = pf.live_problems(c, StubRpc(head=c["measuredAtBlock"]), "https://rpc.mainnet.arc.io", SECOND,
                             version=lambda u: "", rpc2=STUB2)
        self.assertFalse(has(p, "above the RPC's head"), p)
        p = pf.live_problems(c, StubRpc(head=None), "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, "did not answer eth_blockNumber"), p)
        stub = StubRpc()
        real = stub.call
        stub.call = lambda m, params, cache=True: None if m == "eth_blockNumber" else real(m, params, cache)
        p = pf.live_problems(c, stub, "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, "did not answer eth_blockNumber"), p)  # round-1 L6: a null result, not a traceback

    def test_L20_short_and_octal_loopback_forms_are_refused(self):
        for u in ("http://127.1:8545", "http://0177.0.0.1:8545", "http://0x7f.1:8545", "http://127.0.1:8545"):
            self.assertTrue(pf.is_local_host(u), u)
        for u in ("http://10.1:8545", SECOND):
            self.assertFalse(pf.is_local_host(u), u)

class RulingsJ(unittest.TestCase):
    """2026-10-06 (j), M's rulings 2-4: teamWallet may be the Safe; measuredAtBlock at most ~24 h old against the live
    head (the config may only lower the limit); the cold identity signer is never a role key or a Safe owner."""

    def test_ruling2_team_wallet_may_be_the_safe(self):
        c = filled()
        c["addresses"]["teamWallet"] = c["addresses"]["safe"]
        self.assertEqual(pf.offline_problems(c), [])
        code = "0x60016002"
        c["safeChecks"]["proxyCodeHashes"] = ["0x" + keccak256(bytes.fromhex(code[2:])).hex()]
        p = pf.live_problems(c, StubRpc(code=code, calls=safe_calls([addr("owner1"), addr("owner2")])), "https://rpc.mainnet.arc.io",
                             SECOND, version=lambda u: "", rpc2=STUB2)
        self.assertEqual(len(p), 1, p)  # only the stub's unreadable creation transaction
        self.assertTrue(has(p, "creation transaction"))

    def test_ruling3_the_limit_is_170000_blocks(self):
        self.assertEqual(pf.MAX_MEASURE_AGE_BLOCKS, 170_000)
        self.assertAlmostEqual(170_000 * 0.508 / 3600, 24.0, delta=0.05)

    def _live(self, c, head):
        return pf.live_problems(c, StubRpc(head=head), "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "", rpc2=STUB2)

    def test_ruling3_live_refuses_a_pin_older_than_the_limit(self):
        c = filled()
        mab = c["measuredAtBlock"]
        self.assertFalse(has(self._live(c, mab + 170_000), "blocks below the RPC's head"))  # exactly the limit: ok
        p = self._live(c, mab + 170_001)
        self.assertTrue(has(p, f"measuredAtBlock {mab:,} is 170,001 blocks below the RPC's head"), p)
        self.assertTrue(has(p, "more than the limit 170,000"), p)
        self.assertFalse(has(self._live(c, mab), "blocks below"))  # the head itself

    def test_ruling3_the_config_may_only_lower_the_limit(self):
        c = filled()
        mab = c["measuredAtBlock"]
        c[pf.MAX_AGE_KEY] = 1000
        self.assertEqual(pf.offline_problems(c), [])
        self.assertFalse(has(self._live(c, mab + 1000), "blocks below"))
        self.assertTrue(has(self._live(c, mab + 1001), "more than the limit 1,000"))
        for bad in (170_001, 10 ** 9, 0, -1, True, 1000.0, "1000", None):
            c[pf.MAX_AGE_KEY] = bad
            self.assertTrue(has(pf.offline_problems(c), "it may only lower the limit"), bad)
            # live: the ruled limit stands whatever the bad value says
            self.assertTrue(has(self._live(c, mab + 170_001), "more than the limit 170,000"), bad)
            self.assertFalse(has(self._live(c, mab + 170_000), "blocks below"), bad)
        c[pf.MAX_AGE_KEY] = 170_000
        self.assertEqual(pf.offline_problems(c), [])

    def test_ruling4_the_cold_signer_is_required_and_one_of_the_signers(self):
        c = filled()
        del c["addresses"][pf.COLD_SIGNER]
        self.assertTrue(has(pf.offline_problems(c), f"addresses.{pf.COLD_SIGNER} is absent"))
        c = filled()
        c["addresses"][pf.COLD_SIGNER] = None
        self.assertTrue(has(pf.offline_problems(c), f".addresses.{pf.COLD_SIGNER} is null"))
        c["addresses"][pf.COLD_SIGNER] = "0x1234"
        self.assertTrue(has(pf.offline_problems(c), "is not a 20-byte hex address"))
        c["addresses"][pf.COLD_SIGNER] = addr("not a signer")
        self.assertTrue(has(pf.offline_problems(c), "is not one of line.identitySigners.signers"))
        c["addresses"][pf.COLD_SIGNER] = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
        self.assertTrue(has(pf.offline_problems(c), "is an anvil default account"))
        for s in c["line"]["identitySigners"]["signers"]:  # any of the three, any case
            c["addresses"][pf.COLD_SIGNER] = s.upper().replace("0X", "0x")
            self.assertEqual([x for x in pf.offline_problems(c) if pf.COLD_SIGNER in x], [], s)

    def test_ruling4_the_cold_signer_is_no_role_key_or_hot_key(self):
        for k in pf.COLD_SIGNER_NOT:
            c = filled()
            c["addresses"][pf.COLD_SIGNER] = c["addresses"][k]
            self.assertTrue(has(pf.offline_problems(c), f"addresses.{pf.COLD_SIGNER} is addresses.{k}"), k)
        self.assertEqual(set(pf.COLD_SIGNER_NOT),
                         {"deployer", "pauser", "keeper", "canaryTrader", "buybackWallet", "teamWallet"})
        c = filled()
        c["addresses"]["hotKeys"] = [addr("hot1"), c["addresses"][pf.COLD_SIGNER]]
        self.assertTrue(has(pf.offline_problems(c), f"addresses.{pf.COLD_SIGNER} is addresses.hotKeys[1]"))

    def test_ruling4_live_refuses_a_cold_signer_that_owns_the_safe(self):
        code = "0x60016002"
        c = filled()
        c["safeChecks"]["proxyCodeHashes"] = ["0x" + keccak256(bytes.fromhex(code[2:])).hex()]
        cold = c["addresses"][pf.COLD_SIGNER]
        p = pf.live_problems(c, StubRpc(code=code, calls=safe_calls([addr("owner1"), cold])), "https://rpc.mainnet.arc.io",
                             SECOND, version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, f"addresses.{pf.COLD_SIGNER} {cold.lower()} is a Safe owner"), p)
        # round 1 L2: the config's EIP-55 (mixed-case) spelling of the same key is still caught
        c["addresses"][pf.COLD_SIGNER] = ac.eip55(cold)
        self.assertNotEqual(c["addresses"][pf.COLD_SIGNER], cold)
        p = pf.live_problems(c, StubRpc(code=code, calls=safe_calls([addr("owner1"), cold])), "https://rpc.mainnet.arc.io",
                             SECOND, version=lambda u: "", rpc2=STUB2)
        self.assertTrue(has(p, f"addresses.{pf.COLD_SIGNER} {cold.lower()} is a Safe owner"), p)
        p = pf.live_problems(c, StubRpc(code=code, calls=safe_calls([addr("owner1"), addr("owner2")])), "https://rpc.mainnet.arc.io",
                             SECOND, version=lambda u: "", rpc2=STUB2)
        self.assertFalse(has(p, pf.COLD_SIGNER), p)

    def test_measure_write_keeps_the_cold_signer_and_a_lowered_limit(self):
        """Round 1 L3: `measure.py --write` carries the filled inputs over (keep_inputs), (j)'s two included; the
        signer list is not kept (runbook §1 row 15)."""
        import measure
        old = filled()
        old[pf.MAX_AGE_KEY] = 1000
        fresh = load("portal9-deploy-config.json")
        fresh.pop(pf.MAX_AGE_KEY, None)
        out = measure.keep_inputs(copy.deepcopy(fresh), old)
        self.assertEqual(out["addresses"][pf.COLD_SIGNER], old["addresses"][pf.COLD_SIGNER])
        self.assertEqual(out[pf.MAX_AGE_KEY], 1000)
        for k in pf.REQUIRED_ADDRESSES + ["safeCreationTx", "hotKeys"]:
            self.assertEqual(out["addresses"][k], old["addresses"][k], k)
        self.assertEqual(out["line"]["identitySigners"]["signers"], [])
        self.assertNotIn(pf.MAX_AGE_KEY, measure.keep_inputs(copy.deepcopy(fresh), load("portal9-deploy-config.json")))
        self.assertEqual((pf.COLD_SIGNER, pf.MAX_AGE_KEY), (measure.COLD_SIGNER, measure.MAX_AGE_KEY))


class VestingVaultV5(unittest.TestCase):
    """Vesting vault V5 (design E15): the vault is a stage-A CREATE2 contract with constructor (Safe); the lockVault
    input is gone from the config, measure.py and the preflight."""

    def test_committed_configs_carry_the_vault_in_stage_a_and_no_input(self):
        import measure
        self.assertEqual(measure.DEPLOY_ORDER[:5], ["LineControl", "QuoteRegistry", "FeeRouter", "VestingVault",
                                                    "LaneExecutor"])  # spec §10 step 3: the vault is item 4
        self.assertNotIn("lockVault", measure.INPUT_ADDRESSES + pf.REQUIRED_ADDRESSES)
        for name in ("portal9-deploy-config.json", "portal9-deploy-config.anvil.json"):
            c = load(name)
            self.assertNotIn("lockVault", c["addresses"], name)
            d = c["deploy"]
            self.assertEqual(d["order"], measure.DEPLOY_ORDER, name)
            self.assertEqual(list(d["salts"]), measure.DEPLOY_ORDER, name)
            for n in d["order"]:  # salt = keccak256(saltNamespace ':' name), the vault's included
                self.assertEqual(d["salts"][n], "0x" + keccak256(f"{d['saltNamespace']}:{n}".encode()).hex(), n)
            self.assertEqual(d["requiredCode"], ["safe"], name)
            self.assertNotIn("lockVault", d["requiredAddresses"], name)
            self.assertNotIn("lockVault", json.dumps(d["_comment"]).replace("no lockVault input", ""), name)

    def test_AF_144_required_addresses_are_one_list(self):
        """AF-144 (run A8): deploy.requiredAddresses, as measure.py writes it and as both committed configs carry it, is
        the preflight's REQUIRED_ADDRESSES (the seven, canaryTrader and keeper included), from one list."""
        import inspect
        import measure
        seven = ["safe", "pauser", "deployer", "buybackWallet", "teamWallet", "canaryTrader", "keeper"]
        self.assertIs(pf.REQUIRED_ADDRESSES, measure.REQUIRED_ADDRESSES)
        self.assertEqual(pf.REQUIRED_ADDRESSES, seven)
        self.assertEqual(measure.REQUIRED_ADDRESSES, measure.INPUT_ADDRESSES + measure.CANARY_ADDRESSES)
        self.assertIn('"requiredAddresses": REQUIRED_ADDRESSES,', inspect.getsource(measure.build_config))
        for name in ("portal9-deploy-config.json", "portal9-deploy-config.anvil.json"):
            self.assertEqual(load(name)["deploy"]["requiredAddresses"], seven, name)
        old = {"addresses": {k: "0x" + f"{i + 1:040x}" for i, k in enumerate(seven)}}
        new = {"addresses": {}}
        measure.keep_inputs(new, old)  # --write keeps every required address it lists
        self.assertEqual({k: new["addresses"].get(k) for k in seven}, old["addresses"])

    def test_a_leftover_lock_vault_input_is_refused(self):
        c = filled()
        c["addresses"]["lockVault"] = addr("old-vault")
        self.assertTrue(has(pf.offline_problems(c), "addresses.lockVault is present"))
        c["addresses"]["lockVault"] = None  # null too: the key itself is stale
        self.assertTrue(has(pf.offline_problems(c), "addresses.lockVault is present"))

    def test_the_vault_salt_is_required(self):
        for change in ("order", "salt", "namespace"):
            c = filled()
            d = c["deploy"]
            if change == "order":
                d["order"].remove("VestingVault")
            elif change == "salt":
                d["salts"]["VestingVault"] = d["salts"]["FeeRouter"]
            else:
                d["saltNamespace"] = "argus.portal9.v0"
            self.assertTrue(has(pf.offline_problems(c), "no VestingVault with salt"), change)
        self.assertEqual(pf.offline_problems(filled()), [])

    def test_measure_writes_no_lock_vault_input(self):
        import measure
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "measure.py")) as f:
            src = f.read()
        self.assertNotIn('"lockVault": None', src)
        self.assertEqual(measure.DEPLOY_COMMENT, load("portal9-deploy-config.json")["deploy"]["_comment"])



class AF04SignerKeys(unittest.TestCase):
    """AF-04 (M, 2026-10-17; DR-D-08 over all three keys): none of the three identity signer keys is a Safe owner
    (offline from addresses.safeOwners, live from the Safe), the deployer, the pauser or another role address."""

    MSG = "(AF-04, DR-D-08: a signer key is never a Safe owner, the deployer, the pauser or another role address)"

    def test_AF_04_each_signer_against_every_role_offline(self):
        self.assertEqual([x for x in pf.offline_problems(filled()) if "AF-04" in x], [])
        roles = [(k, None) for k in ("safe", "deployer", "pauser", "keeper", "canaryTrader", "buybackWallet",
                                     "teamWallet")] + [("hotKeys", 0), (pf.SAFE_OWNERS, 0), (pf.SAFE_OWNERS, 1)]
        for i in range(3):
            for k, j in roles:
                c = filled()
                a, signers = c["addresses"], c["line"]["identitySigners"]["signers"]
                role = a[k] if j is None else a[k][j]
                if i == 1:  # the cold key: move identityColdSigner with it, so the rule under test is AF-04's
                    a[pf.COLD_SIGNER] = role
                signers[i] = role
                name = f"addresses.{k}" + ("" if j is None else f"[{j}]")
                self.assertTrue(has(pf.offline_problems(c), f"line.identitySigners signer {role} is {name} {self.MSG}"),
                                (i, name))
        c = filled()  # an address with no role is never matched by its case: EIP-55 against lower case
        c["addresses"]["pauser"] = c["line"]["identitySigners"]["signers"][2].lower()
        c["line"]["identitySigners"]["signers"][2] = ac.eip55(c["addresses"]["pauser"])
        self.assertTrue(has(pf.offline_problems(c), f"is addresses.pauser {self.MSG}"))

    def test_AF_04_the_safe_owners_on_chain_against_all_three_keys(self):
        code = "0x60016002"
        signers = filled()["line"]["identitySigners"]["signers"]
        cold = filled()["addresses"][pf.COLD_SIGNER]
        for s in signers:
            c = filled()
            c["safeChecks"]["proxyCodeHashes"] = ["0x" + keccak256(bytes.fromhex(code[2:])).hex()]
            p = pf.live_problems(c, StubRpc(code=code, calls=safe_calls([addr("owner1"), s])),
                                 "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "",
                                 rpc2=STUB2)
            if s == cold:  # (j) ruling 4's own message, once
                self.assertTrue(has(p, f"addresses.{pf.COLD_SIGNER} {cold.lower()} is a Safe owner"), p)
                self.assertFalse(has(p, "AF-04"), p)
            else:
                self.assertTrue(has(p, f"line.identitySigners signer {s.lower()} is a Safe owner on chain (AF-04"), p)
        c = filled()
        c["safeChecks"]["proxyCodeHashes"] = ["0x" + keccak256(bytes.fromhex(code[2:])).hex()]
        p = pf.live_problems(c, StubRpc(code=code, calls=safe_calls([addr("owner1"), addr("owner2")])),
                             "https://rpc.mainnet.arc.io", SECOND, version=lambda u: "",
                             rpc2=STUB2)
        self.assertFalse(has(p, "AF-04"), p)


if __name__ == "__main__":
    unittest.main()
