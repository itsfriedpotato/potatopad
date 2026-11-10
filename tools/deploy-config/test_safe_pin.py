"""Round 10 (owner ruling 2026-11-09): the config's `safePin` (safe_pin.py) and the tools that honour it. Offline, stdlib
only, no network: every live read is a stub of the chain (`PinChain`). One test per pinned dimension that must refuse on
drift, the controls that pass, and the fresh-Safe paths unchanged. `CommittedPinLive` alone reads Arc (read-only, only
with ARC_RPC_URL set): the committed pin against the real ops Safe."""
import contextlib
import copy
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader

import arc_constants as ac
import measure
import preflight as pf
import remeasure as rm
import safe_creation
import safe_pin as sp
import test_preflight as tp
from rpc import RpcError, keccak256, selector, topic

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)

RULED = ac.PINNED_OPS_SAFE
ZERO = "0x" + "00" * 20
SINGLETON = "0x29fcB43b46531BcA003ddC8FCB67FFE91900C762"  # canonical v1.4.1 SafeL2 (measure.py SAFE_SINGLETONS)
SINGLETON_150 = "0xEdd160fEBBD92E350D4D398fb636302fccd67C7e"  # canonical v1.5.0 SafeL2
HANDLER = "0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99"  # canonical v1.4.1 CompatibilityFallbackHandler
HANDLER_150 = "0x3EfCBb83A4A7AfcB4F68D501E2c2203a38be77f4"
SENTINEL = "0x" + "00" * 19 + "01"
HEAD = tp.STUB_HEAD
# Arc's real v1.4.1 SafeProxy runtime (test/ia/IA3DeployChecks.t.sol PROXY_141; code hash 0xd7d408eb...fb4c).
PROXY_141 = ("0x608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e0000000000000000000000000000000000"
             "000000000000000000000060003514156050578060005260206000f35b3660008037600080366000845af43d6000803e6000"
             "8114156070573d6000fd5b3d6000f3fea264697066735822122003d1488ee65e08fa41e58e888a9865554c535f2c77126a82"
             "cb4c0f917f31441364736f6c63430007060033")
MOD1, MOD2, MOD3 = tp.addr("module1"), tp.addr("module2"), tp.addr("module3")
MOD_CODE = {MOD1: "0x6001", MOD2: "0x6002", MOD3: "0x6003"}


def code_hash(code):
    return "0x" + keccak256(bytes.fromhex(code[2:])).hex()


def has(problems, text):
    return any(text in p for p in problems)


DENIED = "0xC50503470292657e3ADE6692e5CAe25f980e2968"  # a leaked module key the pin denies (the attest signer's)
ROTATED = tp.addr("a fresh key")


def pinned(modules=(MOD1, MOD2), keys=True):
    """A filled config whose Safe is the owner-ruled one, pinned: 2-of-3 with buybackWallet an owner, modules pinned with
    their code hashes and (keys=True) their denied key (signer() must not be DENIED unless paused()), live nonce 16
    (transactions 0..15 reviewed), logs reviewed through 100 blocks below the stub's head. keys=False: no key check (the
    committed pin's shape, owner ruling 2026-11-10)."""
    c = tp.filled()
    a = c["addresses"]
    a["safe"] = RULED
    owners = [a["buybackWallet"], tp.addr("owner1"), tp.addr("owner2")]
    a["safeOwners"], a["safeThreshold"] = list(owners), 2
    c["safePin"] = {"_comment": "test", "ruling": "test", "safe": RULED, "singleton": SINGLETON, "version": "1.4.1",
                    "owners": list(owners), "threshold": 2, "fallbackHandler": HANDLER, "modules": list(modules),
                    "moduleCodeHashes": [code_hash(MOD_CODE[m]) for m in modules],
                    "moduleKeyGetters": ["signer()"] * len(modules), "moduleDeniedKeys": [DENIED] * len(modules),
                    "moduleOffGetters": ["paused()"] * len(modules), "expectedLiveNonce": 16,
                    "reviewedThroughBlock": HEAD - 100}
    if not keys:
        for k in sp.KEY_CHECKS:
            del c["safePin"][k]
    return c


def word(n):
    return n.to_bytes(32, "big").hex()


def word_addr(a):
    return "0x" + a[2:].lower().rjust(64, "0")


def log(t0, block, tx="0x" + "ab" * 32):
    return {"blockNumber": hex(block), "logIndex": "0x0", "topics": [t0], "transactionHash": tx, "data": "0x"}


class PinChain:
    """The chain as the pinned Safe answers it (eth_call, eth_getStorageAt, eth_getCode, logs); overrides are drift."""

    def __init__(self, cfg, **o):
        pin = cfg["safePin"]
        self.safe = pin["safe"].lower()
        self.owners = list(o.get("owners", pin["owners"]))
        self.threshold = o.get("threshold", pin["threshold"])
        self.nonce = o.get("nonce", pin["expectedLiveNonce"])
        self.modules = list(o.get("modules", pin["modules"]))
        self.codes = dict(MOD_CODE)
        self.codes.update(o.get("codes", {}))
        self.slots = {0: word_addr(o.get("singleton", pin["singleton"])),
                      int(sp.GUARD_SLOT, 16): word_addr(o.get("guard", "0x" + "00" * 20)),
                      int(sp.MODULE_GUARD_SLOT, 16): word_addr(o.get("moduleGuard", "0x" + "00" * 20)),
                      int(sp.HANDLER_SLOT, 16): word_addr(o.get("handler", pin["fallbackHandler"]))}
        self.logs_ = list(o.get("logs", []))
        self.log_answer = o.get("logAnswer")  # "null": every eth_getLogs answers null (a malformed answer)
        self.head = o.get("head", HEAD)
        self.version = o.get("version", "1.4.1")
        self.next_ = o.get("next")
        # each module's (key, off): signer() and paused(); a module absent here answers nothing
        self.keys = {m.lower(): (ROTATED, False) for m in MOD_CODE}
        self.keys.update({m.lower(): v for m, v in o.get("keys", {}).items()})
        self.signed = {h.lower(): v for h, v in o.get("signed", {}).items()}  # signedMessages(hash); "revert" reverts
        self.seen = []
        self.log_ranges = []

    def call(self, method, params, cache=True):
        self.seen.append(method)
        if method == "eth_chainId":
            return hex(5042)
        if method == "eth_blockNumber":
            return hex(self.head)
        if method == "eth_getCode":
            a = params[0].lower()
            return PROXY_141 if a == self.safe else self.codes.get(a, "0x")
        if method == "eth_getStorageAt":
            return self.slots.get(int(params[1], 16), "0x" + "00" * 32)
        if method == "eth_getLogs":
            q = params[0]
            frm, to = int(q["fromBlock"], 16), int(q["toBlock"], 16)
            self.log_ranges.append((frm, to))
            if self.log_answer == "null":
                return None
            return [lg for lg in self.logs_ if frm <= int(lg["blockNumber"], 16) <= to]
        if method == "eth_call":
            data = params[0]["data"]
            sel = data[:10]
            to = params[0]["to"].lower()
            if to != self.safe:
                if to not in self.keys:
                    raise RpcError("stub: execution reverted")
                key, off = self.keys[to]
                if sel == selector("signer()"):
                    return word_addr(key)
                if sel == selector("paused()"):
                    return "0x" + word(1 if off else 0)
                raise RpcError("stub: execution reverted")
            if sel == selector("signedMessages(bytes32)"):
                v = self.signed.get("0x" + data[10:74].lower(), 0)
                if v == "revert":
                    raise RpcError("stub: execution reverted")
                return "0x" if v is None else "0x" + word(v)
            if sel == selector("getModulesPaginated(address,uint256)"):
                page = int(data[10 + 64:10 + 128], 16)
                got = self.modules[:page]
                nxt = SENTINEL if len(self.modules) <= page else got[-1]
                return "0x" + safe_creation.encode(["address[]", "address"], [got, self.next_ or nxt]).hex()
            v = self.version.encode()
            return {
                selector("VERSION()"): "0x" + word(32) + word(len(v)) + v.hex().ljust(64, "0"),
                selector("getThreshold()"): "0x" + word(self.threshold),
                selector("getOwners()"): "0x" + word(32) + word(len(self.owners))
                                         + "".join(x[2:].lower().rjust(64, "0") for x in self.owners),
                selector("nonce()"): "0x" + word(self.nonce),
            }[sel]
        raise RpcError(f"stub: {method}")

    def logs(self, address, topics, frm, to):
        return [lg for lg in self.logs_ if frm <= int(lg["blockNumber"], 16) <= to]


def live(cfg, chain, safe_nonce=None):
    """preflight.live_problems as main runs it: the expected nonce from expected_safe_nonce with the config's base."""
    want, _ = pf.expected_safe_nonce(safe_nonce, None, sp.nonce_base(cfg))
    return pf.live_problems(cfg, chain, "https://rpc.mainnet.arc.io", None, version=lambda u: "", safe_nonce=want)


def only_creation(problems):
    """The stub serves no creation transaction: that one refusal is expected on every live run (never skipped)."""
    return [p for p in problems if "creation transaction" not in p]


# ======================================================================================================== offline
class Offline(unittest.TestCase):
    def test_a_valid_pin_passes_offline_with_buybackWallet_an_owner(self):
        c = pinned()
        self.assertEqual(sp.problems(c), [])
        self.assertTrue(sp.honoured(c))
        self.assertEqual(sp.nonce_base(c), 16)
        self.assertTrue(sp.buyback_owner_exempt(c))
        self.assertEqual(pf.offline_problems(c), [])

    def test_an_empty_module_set_is_valid(self):
        c = pinned(modules=())
        self.assertEqual(sp.problems(c), [])
        self.assertEqual(pf.offline_problems(c), [])

    def test_no_pin_is_a_fresh_safe(self):
        c = tp.filled()
        self.assertNotIn("safePin", c)
        self.assertEqual((sp.problems(c), sp.honoured(c), sp.nonce_base(c), sp.buyback_owner_exempt(c)), ([], False, 0, False))
        self.assertEqual(pf.offline_problems(c), [])
        c["addresses"]["safeOwners"][0] = c["addresses"]["buybackWallet"]  # no pin: buybackWallet still refused
        self.assertTrue(has(pf.offline_problems(c), "an operational key"))

    def test_a_pin_of_another_safe_is_refused_and_exempts_nothing(self):
        """A pin of the config's Safe that is not the owner-ruled one is refused by name; either way nothing is exempt."""
        c = pinned()
        other = tp.addr("another safe")
        c["safePin"]["safe"] = c["addresses"]["safe"] = other
        p = pf.offline_problems(c)
        self.assertTrue(has(p, "is not the owner-ruled Safe"), p)
        self.assertFalse(sp.honoured(c))
        self.assertEqual(sp.nonce_base(c), 0)
        self.assertFalse(sp.buyback_owner_exempt(c))
        self.assertTrue(has(p, "an operational key"), p)  # buybackWallet as an owner: refused again

    def test_a_stale_pin_is_inert(self):
        """A pin naming another Safe than addresses.safe applies to nothing: the config's Safe gets every fresh-Safe
        check (as the forge gate's `_pinApplies`), so buybackWallet is an operational key again and the base is 0."""
        for edit in ("addresses", "pin"):
            c = pinned()
            if edit == "addresses":
                c["addresses"]["safe"] = tp.addr("a new safe")
            else:
                c["safePin"]["safe"] = tp.addr("a new safe")
            self.assertFalse(sp.applies(c))
            self.assertEqual((sp.problems(c), sp.honoured(c), sp.nonce_base(c), sp.buyback_owner_exempt(c)),
                             ([], False, 0, False))
            self.assertTrue(has(pf.offline_problems(c), "an operational key"), edit)
        c = pinned()
        c["safePin"]["safe"] = "0x12"
        self.assertTrue(has(sp.problems(c), "safePin.safe '0x12' is not a 20-byte hex address"))

    def test_owners_and_threshold_must_be_the_configs(self):
        c = pinned()
        c["safePin"]["owners"][2] = tp.addr("someone else")
        self.assertTrue(has(sp.problems(c), "are not addresses.safeOwners / safeThreshold"))
        c = pinned()
        c["safePin"]["threshold"] = 3
        self.assertTrue(has(sp.problems(c), "are not addresses.safeOwners / safeThreshold"))
        for owners, t in (([], 2), ([RULED, RULED], 2), (["0x12", RULED], 2)):
            c = pinned()
            c["safePin"]["owners"], c["safePin"]["threshold"] = owners, t
            self.assertTrue(has(sp.problems(c), "is not a non-empty list of distinct addresses"), owners)
        for t in (1, 4, "2", True):
            c = pinned()
            c["safePin"]["threshold"] = t
            self.assertTrue(has(sp.problems(c), "is not an integer in [2, 3]"), t)

    def test_singleton_version_and_handler(self):
        c = pinned()
        c["safePin"]["singleton"] = SINGLETON_150
        self.assertTrue(has(sp.problems(c), "is not a canonical v1.4.1 singleton"))
        c = pinned()
        c["safePin"]["version"] = "1.5.0"
        self.assertTrue(has(sp.problems(c), "version is '1.5.0'"))
        for h in (HANDLER_150, tp.addr("handler"), "0x12"):
            c = pinned()
            c["safePin"]["fallbackHandler"] = h
            self.assertTrue(has(sp.problems(c), "fallbackHandler"), h)
        c = pinned()
        c["safePin"]["fallbackHandler"] = "0x" + "00" * 20
        self.assertEqual(sp.problems(c), [])  # no handler is allowed (a fresh Safe's rule)

    def test_modules_and_their_code_hashes(self):
        for mods in ([MOD1, MOD1], [MOD1, "0x" + "00" * 20], [SENTINEL], [MOD1, "0x12"], "x"):
            c = pinned()
            c["safePin"]["modules"] = mods
            c["safePin"]["moduleCodeHashes"] = [code_hash("0x6001")] * (len(mods) if isinstance(mods, list) else 1)
            self.assertTrue(has(sp.problems(c), "safePin.modules"), mods)
        for hashes in ([code_hash("0x6001")], ["0x" + "00" * 32, code_hash("0x6002")], [sp.EMPTY_CODE_HASH] * 2,
                       ["0x1234", code_hash("0x6002")]):
            c = pinned()
            c["safePin"]["moduleCodeHashes"] = hashes
            self.assertTrue(has(sp.problems(c), "moduleCodeHashes"), hashes)

    def test_the_key_checks_are_optional_and_well_formed_when_present(self):
        self.assertEqual(sp.problems(pinned(keys=False)), [])  # the committed pin's shape: no key check
        self.assertEqual(pf.offline_problems(pinned(keys=False)), [])
        for k, v in (("moduleKeyGetters", ["signer()"]), ("moduleDeniedKeys", [DENIED]), ("moduleOffGetters", None),
                     ("moduleOffGetters", ["paused()"])):
            c = pinned()
            c["safePin"][k] = v
            self.assertTrue(has(sp.problems(c), "are not one entry each per module"), (k, v))
        for k, v in (("moduleKeyGetters", ["signer", "signer()"]), ("moduleKeyGetters", ["signer(address)", "signer()"]),
                     ("moduleDeniedKeys", ["0x" + "00" * 20, DENIED]), ("moduleDeniedKeys", ["0x12", DENIED]),
                     ("moduleOffGetters", ["paused", ""])):
            c = pinned()
            c["safePin"][k] = v
            self.assertTrue(has(sp.problems(c), "safePin module 0: key getter"), (k, v))
        c = pinned()
        del c["safePin"]["moduleDeniedKeys"]
        self.assertTrue(has(sp.problems(c), "the key checks go together"))
        c = pinned()
        c["safePin"]["moduleOffGetters"] = ["", "halted()"]  # no off switch for one: valid
        self.assertEqual(sp.problems(c), [])
        c = pinned()  # module 0 unchecked: getter "", denied key zero, off ""
        c["safePin"]["moduleKeyGetters"][0], c["safePin"]["moduleDeniedKeys"][0] = "", ZERO
        c["safePin"]["moduleOffGetters"][0] = ""
        self.assertEqual(sp.problems(c), [])
        for d, o in ((DENIED, ""), (ZERO, "paused()")):
            c = pinned()
            c["safePin"]["moduleKeyGetters"][0], c["safePin"]["moduleDeniedKeys"][0] = "", d
            c["safePin"]["moduleOffGetters"][0] = o
            self.assertTrue(has(sp.problems(c), "module 0: no key getter"), (d, o))
        c = pinned(modules=())
        self.assertEqual((c["safePin"]["moduleKeyGetters"], sp.problems(c)), ([], []))

    def test_the_reviewed_nonce_and_block(self):
        for k in ("expectedLiveNonce", "reviewedThroughBlock"):
            for v in (-1, "16", True, 1.5, None):
                c = pinned()
                c["safePin"][k] = v
                self.assertTrue(has(sp.problems(c), f"safePin.{k}"), (k, v))
                self.assertEqual(sp.nonce_base(c), 0)  # a pin with a problem moves no base
            c = pinned()
            del c["safePin"][k]
            self.assertTrue(has(sp.problems(c), "lacks"), k)

    def test_unknown_keys_and_shape(self):
        c = pinned()
        c["safePin"]["exemptions"] = ["deployer"]
        self.assertTrue(has(sp.problems(c), "unknown keys ['exemptions']"))
        c = pinned()
        c["safePin"] = [RULED]
        self.assertTrue(has(sp.problems(c), "is not an object"))
        self.assertTrue(has(pf.offline_problems(c), "is not an object"))

    def test_buybackWallet_is_exempt_only_when_the_pin_lists_it(self):
        c = pinned()
        others = [tp.addr("owner1"), tp.addr("owner2"), tp.addr("owner3")]
        c["addresses"]["safeOwners"] = list(others)
        c["safePin"]["owners"] = list(others)
        self.assertTrue(sp.honoured(c))
        self.assertFalse(sp.buyback_owner_exempt(c))
        self.assertEqual(pf.offline_problems(c), [])

    def test_only_buybackWallet_is_exempt(self):
        """Every other operational key is still refused as an owner of the pinned Safe (offline)."""
        c0 = pinned()
        a0 = c0["addresses"]
        for k in ("deployer", "pauser", "canaryTrader", "keeper", pf.COLD_SIGNER, "hotKey"):
            c = copy.deepcopy(c0)
            key = a0["hotKeys"][0] if k == "hotKey" else a0[k]
            c["addresses"]["safeOwners"][1] = key
            c["safePin"]["owners"][1] = key
            self.assertTrue(has(pf.offline_problems(c), "an operational key"), k)

    def test_the_pin_survives_a_re_measure(self):
        """measure.py --write keeps the pin exactly (keep_inputs); without it, step 1's re-measure would drop it."""
        old = pinned()
        new = copy.deepcopy(old)
        del new["safePin"]
        self.assertEqual(measure.keep_inputs(copy.deepcopy(new), old)["safePin"], old["safePin"])
        self.assertNotIn("safePin", measure.keep_inputs(copy.deepcopy(new), tp.filled()))

    def test_constants_agree(self):
        self.assertEqual(RULED, "0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB")
        self.assertEqual(ac.eip55(RULED), RULED)
        self.assertEqual(sp.PIN_VERSION, safe_creation.DEPLOY_SAFE_VERSION)
        self.assertEqual(measure.SAFE_PIN, sp.PIN_KEY)
        self.assertIn(f"address internal constant PINNED_OPS_SAFE = {RULED};", ac.solidity())
        self.assertEqual(code_hash(PROXY_141), safe_creation.CANONICAL_PROXY_CODE_HASHES["1.4.1"])
        self.assertEqual(sp.EMPTY_CODE_HASH, "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470")
        base = os.path.join(TOOLS, "..", "contracts-portal9", "script", "Portal9DeployBase.sol")
        with open(base, encoding="utf-8") as f:
            src = f.read()
        for name, slot in (("SAFE_GUARD_SLOT", sp.GUARD_SLOT), ("SAFE_MODULE_GUARD_SLOT", sp.MODULE_GUARD_SLOT),
                           ("SAFE_FALLBACK_HANDLER_SLOT", sp.HANDLER_SLOT)):
            i = src.index(f"bytes32 internal constant {name} =")
            self.assertIn(slot, src[i:i + 140], name)


# ======================================================================================================== live
class Live(unittest.TestCase):
    def test_a_matching_pinned_safe_passes(self):
        c = pinned()
        chain = PinChain(c)
        self.assertEqual(sp.live_problems(c, chain), [])
        p = live(c, chain)
        self.assertEqual(only_creation(p), [], p)
        self.assertEqual(len(p), 1, p)  # the creation transaction: the stub cannot serve it, refused, never skipped

    def test_an_empty_pinned_set_passes_with_no_module(self):
        c = pinned(modules=())
        self.assertEqual(only_creation(live(c, PinChain(c))), [])
        p = sp.live_problems(c, PinChain(c, modules=[MOD1]))
        self.assertTrue(has(p, "are not exactly the pinned []"), p)

    def test_owner_drift_is_refused(self):
        c = pinned()
        o = c["safePin"]["owners"]
        for owners in ([o[0], o[1], tp.addr("x")], o + [tp.addr("extra")], o[:2], [o[0], o[1], o[1]]):
            p = live(c, PinChain(c, owners=owners))
            self.assertTrue(has(p, "are not exactly the pinned"), (owners, p))
            # the pin does not hold, so buybackWallet as an owner is refused again
            self.assertTrue(has(p, "addresses.buybackWallet"), p)

    def test_threshold_drift_is_refused(self):
        c = pinned()
        p = live(c, PinChain(c, threshold=3))
        self.assertTrue(has(p, "threshold on chain is 3, not the pinned 2"), p)
        self.assertTrue(has(p, "addresses.buybackWallet"), p)

    def test_guard_and_module_guard_are_refused(self):
        c = pinned()
        p = sp.live_problems(c, PinChain(c, guard=tp.addr("guard")))
        self.assertTrue(has(p, "has a guard set"), p)
        p = sp.live_problems(c, PinChain(c, moduleGuard=tp.addr("guard")))
        self.assertTrue(has(p, "has a module guard set"), p)

    def test_singleton_and_handler_drift(self):
        c = pinned()
        self.assertTrue(has(sp.live_problems(c, PinChain(c, singleton=SINGLETON_150)), "singleton (slot 0)"))
        self.assertTrue(has(sp.live_problems(c, PinChain(c, handler="0x" + "00" * 20)), "fallback handler"))
        self.assertTrue(has(sp.live_problems(c, PinChain(c, handler=HANDLER_150)), "fallback handler"))

    def test_module_drift_is_refused(self):
        c = pinned()
        for mods in ([MOD1, MOD2, MOD3], [MOD1], [MOD2, MOD1], [MOD1, MOD3], []):
            p = sp.live_problems(c, PinChain(c, modules=mods))
            self.assertTrue(has(p, "are not exactly the pinned"), (mods, p))
        p = sp.live_problems(c, PinChain(c, next=MOD2))  # the list does not end at the sentinel
        self.assertTrue(has(p, "are not exactly the pinned"), p)
        p = sp.live_problems(c, PinChain(c, codes={MOD2: "0x6009"}))
        self.assertTrue(has(p, f"module {MOD2}'s runtime code hash"), p)
        p = sp.live_problems(c, PinChain(c, codes={MOD1: "0x"}))  # a module whose code is gone
        self.assertTrue(has(p, f"module {MOD1}'s runtime code hash"), p)

    def test_a_live_nonce_above_the_reviewed_nonce_is_refused(self):
        c = pinned()
        p = live(c, PinChain(c, nonce=17))
        self.assertTrue(has(p, "nonce() is 17, not 16"), p)
        self.assertTrue(has(p, "nobody reviewed"), p)
        self.assertEqual(only_creation(live(c, PinChain(c, nonce=16))), [])

    def test_the_extension_after_bundle_1_still_needs_its_approval(self):
        """--safe-nonce above the base needs the extension approval, exactly as above 0 for a fresh Safe."""
        self.assertEqual(pf.expected_safe_nonce(None, None, 16), (16, []))
        self.assertEqual(pf.expected_safe_nonce(16, None, 16), (16, []))
        n, p = pf.expected_safe_nonce(17, {"sha256": "0x00", "extension": None}, 16)
        self.assertEqual(n, 16)
        self.assertTrue(has(p, "--safe-nonce 17 above 16 is accepted only after bundle 1"), p)
        self.assertEqual(pf.expected_safe_nonce(17, {"extension": {"measuredAtBlock": 1}}, 16), (17, []))
        n, p = pf.expected_safe_nonce(15, {"extension": {"measuredAtBlock": 1}}, 16)
        self.assertEqual(n, 16)
        self.assertTrue(has(p, "below the pinned Safe's nonce base 16"), p)
        # base 0 (a fresh Safe): the answers and messages before round 10
        self.assertEqual(pf.expected_safe_nonce(None, None), (0, []))
        self.assertEqual(pf.expected_safe_nonce(0, None), (0, []))
        n, p = pf.expected_safe_nonce(2, None)
        self.assertEqual(n, 0)
        self.assertTrue(has(p, "--safe-nonce 2 above 0 is accepted only after bundle 1"), p)
        self.assertTrue(has(p, "keeps expecting nonce() 0"), p)

    def test_a_log_after_the_reviewed_block_is_refused_before_bundle_1(self):
        """Before bundle 1 the Safe's only log after reviewedThroughBlock may be SafeReceived: a module execution, an
        owner transaction, an approveHash, a configuration change or any unknown log is refused."""
        c = pinned()
        rtb = c["safePin"]["reviewedThroughBlock"]
        for name, sig in (("ExecutionFromModuleSuccess", "ExecutionFromModuleSuccess(address)"),
                          ("SafeModuleTransaction", "SafeModuleTransaction(address,address,uint256,bytes,uint8)"),
                          ("ExecutionSuccess", "ExecutionSuccess(bytes32,uint256)"),
                          ("ApproveHash", "ApproveHash(bytes32,address)"), ("SignMsg", "SignMsg(bytes32)"),
                          ("EnabledModule", "EnabledModule(address)"), ("DisabledModule", "DisabledModule(address)"),
                          ("AddedOwner", "AddedOwner(address)"), ("ChangedThreshold", "ChangedThreshold(uint256)"),
                          ("ChangedGuard", "ChangedGuard(address)"),
                          ("ChangedFallbackHandler", "ChangedFallbackHandler(address)")):
            p = sp.live_problems(c, PinChain(c, logs=[log(topic(sig), rtb + 1)]))
            self.assertTrue(has(p, f"emitted {name}"), (name, p))
            # after bundle 1 the deploy's own transactions emit logs: the scan does not run there
            self.assertEqual(sp.live_problems(c, PinChain(c, logs=[log(topic(sig), rtb + 1)]), before_bundle1=False), [])
        p = sp.live_problems(c, PinChain(c, logs=[log("0x" + "77" * 32, rtb + 5)]))
        self.assertTrue(has(p, "an unknown log"), p)
        # at or before the reviewed block: reviewed
        self.assertEqual(sp.live_problems(c, PinChain(c, logs=[log(topic("ExecutionFromModuleSuccess(address)"), rtb)])), [])
        # value sent to the Safe is all that may follow
        self.assertEqual(list(sp.ALLOWED_LOGS.values()), ["SafeReceived"])
        self.assertEqual(sp.live_problems(c, PinChain(c, logs=[log(topic("SafeReceived(address,uint256)"), rtb + 1)])), [])
        p = sp.live_problems(c, PinChain(c, head=rtb - 1))
        self.assertTrue(has(p, "is above the head"), p)

    def test_a_pinned_modules_own_executions_are_admitted(self):
        """Owner ruling 2026-11-10 (modules kept): a site claim makes the attest module execute from the Safe. In one
        transaction SafeModuleTransaction (data word 0 the module) and ExecutionFromModuleSuccess / Failure (topics[1]
        the module) naming a PINNED module are admitted, and SignMsg beside them; the same from an unpinned module, a
        SignMsg alone, or anything else in the transaction is refused."""
        c = pinned(keys=False)
        rtb = c["safePin"]["reviewedThroughBlock"]
        t_tx, t_ok, t_fail, t_sig = (topic(s) for s in (
            "SafeModuleTransaction(address,address,uint256,bytes,uint8)", "ExecutionFromModuleSuccess(address)",
            "ExecutionFromModuleFailure(address)", "SignMsg(bytes32)"))

        def claim(module, tx, block=rtb + 1, extra=()):
            mod = word_addr(module)
            return [dict(log(t_tx, block, tx), data=mod + "00" * 32), dict(log(t_ok, block, tx), topics=[t_ok, mod]),
                    dict(log(t_sig, block, tx), topics=[t_sig, "0x" + "5a" * 32]),
                    dict(log(t_tx, block, tx), data=mod + "00" * 32), dict(log(t_fail, block, tx), topics=[t_fail, mod])
                    ] + list(extra)
        ok = claim(MOD1, "0x" + "01" * 32) + claim(MOD2, "0x" + "02" * 32, rtb + 7)
        self.assertEqual(sp.live_problems(c, PinChain(c, logs=ok)), [])
        stranger = tp.addr("not a pinned module")
        p = sp.live_problems(c, PinChain(c, logs=claim(stranger, "0x" + "03" * 32)))
        self.assertTrue(has(p, f"by {stranger.lower()}, not a pinned module"), p)
        self.assertTrue(has(p, "SignMsg without a pinned module's execution"), p)
        p = sp.live_problems(c, PinChain(c, logs=[dict(log(t_sig, rtb + 1), topics=[t_sig, "0x" + "5a" * 32])]))
        self.assertTrue(has(p, "SignMsg without a pinned module's execution"), p)
        for sig in ("AddedOwner(address)", "ChangedThreshold(uint256)", "EnabledModule(address)",
                    "ChangedGuard(address)", "ExecutionSuccess(bytes32,uint256)"):
            bad = claim(MOD1, "0x" + "04" * 32, extra=[log(topic(sig), rtb + 1, "0x" + "04" * 32)])
            p = sp.live_problems(c, PinChain(c, logs=bad))
            self.assertEqual(len(p), 1, (sig, p))
            self.assertTrue(has(p, "emitted " + sig.split("(")[0]), (sig, p))
        # a module removed from the pin: its executions are refused again
        c2 = pinned(modules=(MOD2,), keys=False)
        p = sp.live_problems(c2, PinChain(c2, logs=claim(MOD1, "0x" + "05" * 32)))
        self.assertTrue(has(p, "not a pinned module"), p)

    def test_an_admitted_signmsg_must_leave_no_standing_signed_message(self):
        """A SignMsg the scan admits (beside a pinned module's execution) is refused when the Safe's signedMessages(hash)
        is not 0 at the head (the module's in-transaction clear did not hold: a standing EIP-1271 signature), and when it
        cannot be read (a revert or an empty answer): fail closed."""
        c = pinned(keys=False)
        rtb = c["safePin"]["reviewedThroughBlock"]
        mod, h = word_addr(MOD1), "0x" + "5a" * 32
        t_tx, t_fail, t_sig = (topic(s) for s in ("SafeModuleTransaction(address,address,uint256,bytes,uint8)",
                                                   "ExecutionFromModuleFailure(address)", "SignMsg(bytes32)"))
        logs = [dict(log(t_tx, rtb + 1), data=mod + "00" * 32), dict(log(t_sig, rtb + 1), topics=[t_sig, h]),
                dict(log(t_fail, rtb + 1), topics=[t_fail, mod])]
        self.assertEqual(sp.live_problems(c, PinChain(c, logs=logs)), [])
        for v, want in ((1, "is 1, not 0"), ("revert", "is unreadable"), (None, "is unreadable")):
            p = sp.live_problems(c, PinChain(c, logs=logs, signed={h: v}))
            self.assertEqual(len(p), 1, (v, p))
            self.assertTrue(has(p, f"signedMessages({h}) {want}") and has(p, "standing signed message"), (v, p))
        self.assertEqual(sp.log_problems(logs, [MOD1.lower()], lambda x: 0), [])
        self.assertTrue(has(sp.log_problems(logs, [MOD1.lower()], lambda x: 7), "is 7, not 0"))

    def test_the_ops_safes_real_logs_are_its_pinned_modules_executions(self):
        """The ops Safe's 35 real logs after its last owner transaction (seven site claims through the attest module,
        p9-opsafe-review's read-only scan; fixtures/r10-ops-safe-logs-after-nonce15.json): all admitted with the
        committed pin's modules, all refused with the attest module out of the pin."""
        with open(os.path.join(HERE, "fixtures", "r10-ops-safe-logs-after-nonce15.json"), encoding="utf-8") as f:
            fx = json.load(f)
        self.assertEqual(len(fx["logs"]), 35)
        cfg = ac.load_config(os.path.join(HERE, "..", "..", "docs", "portal9", "deploy", "portal9-deploy-config.json"))
        mods = [m.lower() for m in cfg["safePin"]["modules"]]
        self.assertEqual(sp.log_problems(fx["logs"], mods), [])
        self.assertEqual(sp.log_problems(fx["logs"], mods, lambda h: 0), [])  # every message cleared (the review)
        self.assertEqual(len(sp.log_problems(fx["logs"], mods, lambda h: 1)), 7)  # one per claim's SignMsg
        p = sp.log_problems(fx["logs"], [m for m in mods if m != "0xb4f1f596eba7014634de2cd2581175d46f28204b"])
        self.assertEqual(len(p), 35, p)

    def test_the_log_scan_is_bounded_and_fails_closed(self):
        c = pinned()
        rtb = HEAD - 4_500
        c["safePin"]["reviewedThroughBlock"] = rtb
        chain = PinChain(c, logs=[log(topic("SignMsg(bytes32)"), HEAD - 1)])
        p = sp.live_problems(c, chain)
        self.assertTrue(has(p, "emitted SignMsg"), p)
        self.assertEqual(chain.log_ranges, [(rtb + 1, rtb + 2_000), (rtb + 2_001, rtb + 4_000), (rtb + 4_001, HEAD)])
        p = sp.live_problems(c, PinChain(c, logAnswer="null"))
        self.assertTrue(has(p, "could not read the chain") and has(p, "not a list"), p)
        # preflight: before bundle 1 (expected nonce() = the base) the scan runs; with the extension's N it does not
        bad = PinChain(c, logs=[log(topic("ExecutionFromModuleSuccess(address)"), HEAD - 1)])
        self.assertTrue(has(live(c, bad), "emitted ExecutionFromModuleSuccess"))
        bad.nonce = 17
        p = pf.live_problems(c, bad, "https://rpc.mainnet.arc.io", None, version=lambda u: "", safe_nonce=17)
        self.assertFalse(has(p, "emitted"), p)

    def test_a_kept_modules_denied_key_must_be_off(self):
        """A code hash pins a module's code, not the key in its storage: a kept module whose key getter answers the
        denied (leaked) key is refused unless its off getter answers true."""
        c = pinned()
        p = sp.live_problems(c, PinChain(c, keys={MOD2: (DENIED, False)}))
        self.assertTrue(has(p, f"module {MOD2.lower()}'s signer() is {DENIED.lower()}"), p)
        self.assertTrue(has(live(c, PinChain(c, keys={MOD2: (DENIED, False)})), "addresses.buybackWallet"))
        self.assertEqual(sp.live_problems(c, PinChain(c, keys={MOD2: (DENIED, True)})), [])  # paused
        self.assertEqual(sp.live_problems(c, PinChain(c, keys={MOD2: (ROTATED, False)})), [])  # rotated
        c["safePin"]["moduleOffGetters"] = ["paused()", ""]
        p = sp.live_problems(c, PinChain(c, keys={MOD2: (DENIED, True)}))
        self.assertTrue(has(p, "no off switch pinned"), p)  # paused, but no off switch is pinned
        c = pinned()
        c["safePin"]["moduleKeyGetters"] = ["signer()", "keeper()"]  # the stub module has no keeper()
        p = sp.live_problems(c, PinChain(c))
        self.assertTrue(has(p, "keeper() is no answer"), p)
        self.assertEqual(sp.live_problems(c, PinChain(c, keys={MOD2: (ROTATED, True)})), [])  # unreadable, but off

    def test_a_kept_module_with_no_key_check_passes_with_its_key_live(self):
        """Owner ruling 2026-11-10: both modules kept with their current keys. With no key check pinned (the committed
        pin's shape) a module answering the denied key, not paused, passes; an entry with getter "" skips that module
        only."""
        live_keys = {MOD1: (DENIED, False), MOD2: (DENIED, False)}
        c = pinned(keys=False)
        self.assertEqual(sp.live_problems(c, PinChain(c, keys=live_keys)), [])
        self.assertEqual(only_creation(live(c, PinChain(c, keys=live_keys))), [])
        c = pinned()
        c["safePin"]["moduleKeyGetters"][0], c["safePin"]["moduleDeniedKeys"][0] = "", ZERO
        c["safePin"]["moduleOffGetters"][0] = ""
        p = sp.live_problems(c, PinChain(c, keys=live_keys))
        self.assertEqual(len(p), 1, p)
        self.assertTrue(has(p, f"module {MOD2.lower()}'s signer()"), p)

    def test_expected_live_nonce_is_the_live_nonce_and_bundle_1s_nonce(self):
        """expectedLiveNonce 16: transactions 0..15 were reviewed, nonce() reads 16 before bundle 1, and bundle 1 signs
        at Safe tx nonce 16 (nonce() 17 after it). 15 and 17 are refused; the base is 16, not 15 or 17."""
        c = pinned()
        self.assertEqual(sp.nonce_base(c), c["safePin"]["expectedLiveNonce"])
        self.assertEqual(only_creation(live(c, PinChain(c, nonce=16))), [])
        for n in (15, 17):
            self.assertTrue(has(live(c, PinChain(c, nonce=n)), f"nonce() is {n}, not 16"), n)
        # after bundle 1, with the extension approval: --safe-nonce 17 = base + 1
        self.assertEqual(pf.expected_safe_nonce(17, {"extension": {"measuredAtBlock": 1}}, sp.nonce_base(c)), (17, []))

    def test_the_exemption_needs_the_live_pin(self):
        """buybackWallet as an owner is accepted only while the pinned facts hold live; any drift refuses it too."""
        c = pinned()
        self.assertFalse(has(live(c, PinChain(c)), "addresses.buybackWallet"))
        p = live(c, PinChain(c, modules=[MOD1]))
        self.assertTrue(has(p, "addresses.buybackWallet"), p)

    def test_no_exemption_for_any_other_safe(self):
        """The same chain without a pin, or with a pin of another Safe: buybackWallet is an operational key again, and
        the Safe's used nonce is refused (0 expected)."""
        c = pinned()
        for edit in ("drop", "inert", "other"):
            d = copy.deepcopy(c)
            if edit == "drop":
                del d["safePin"]
                chain = PinChain(c)  # the ops Safe itself, its pin gone
            elif edit == "inert":
                d["safePin"]["safe"] = tp.addr("another safe")
                chain = PinChain(c)  # the ops Safe, its pin naming another Safe
            else:
                d["safePin"]["safe"] = d["addresses"]["safe"] = tp.addr("another safe")
                chain = PinChain(d)  # another Safe with the same facts, pinned
            p = live(d, chain)
            self.assertTrue(has(p, "addresses.buybackWallet"), (edit, p))
            self.assertTrue(has(p, "nonce() is 16, not 0"), (edit, p))
            self.assertTrue(has(p, "it has executed a transaction before bundle 1 (gate check 15)"), (edit, p))

    def test_only_buybackWallet_is_exempt_live(self):
        c0 = pinned()
        for k in ("deployer", "pauser", "canaryTrader", "keeper"):
            c = copy.deepcopy(c0)
            key = c["addresses"][k]
            c["addresses"]["safeOwners"][1] = c["safePin"]["owners"][1] = key
            p = live(c, PinChain(c))
            self.assertTrue(has(p, f"addresses.{k} {key.lower()} is a Safe owner"), (k, p))
            self.assertFalse(has(p, "addresses.buybackWallet"), (k, p))

    def test_a_pin_with_a_problem_reads_nothing_live(self):
        c = pinned()
        c["safePin"]["version"] = "1.3.0"
        chain = PinChain(c)
        p = sp.live_problems(c, chain)
        self.assertEqual(len(p), 1, p)
        self.assertTrue(has(p, "is not honoured"), p)
        self.assertEqual(chain.seen, [])
        self.assertEqual(sp.live_problems(tp.filled(), chain), [])  # no pin: nothing

    def test_an_unreadable_chain_is_a_problem_not_a_pass(self):
        c = pinned()

        class Dead(PinChain):
            def call(self, method, params, cache=True):
                raise RpcError("stub: down")
        p = sp.live_problems(c, Dead(c))
        self.assertTrue(has(p, "could not read the chain"), p)


# ======================================================================================================== the tools
def _load(name, path):
    ld = SourceFileLoader(name, path)
    m = module_from_spec(spec_from_loader(name, ld))
    ld.exec_module(m)
    return m


class Tools(unittest.TestCase):
    """The nonce base where the tools defaulted to 0: remeasure's extension, portal9-deploy prewire, portal9-broadcast's
    stage B and its 12.5 fallback. Each with a temp pinned config, and with no pin (unchanged)."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.pinned_path = os.path.join(self.tmp, "portal9-deploy-config.pinned.json")
        self.fresh_path = os.path.join(self.tmp, "portal9-deploy-config.fresh.json")
        for path, c in ((self.pinned_path, pinned()), (self.fresh_path, tp.filled())):
            with open(path, "w", newline="") as f:
                json.dump(c, f, indent=2)
                f.write("\n")

    def tearDown(self):
        import shutil
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _nonce_rpc(self, nonce):
        class R:
            def call(self, method, params, cache=True):
                if method == "eth_call":
                    return "0x" + word(nonce)
                if method == "eth_blockNumber":
                    return hex(HEAD)
                raise RpcError(method)
        return R()

    def test_remeasure_extension_needs_bundle_1_above_the_base(self):
        with self.assertRaises(rm.Refused) as cm:
            rm.extend(self.pinned_path, self._nonce_rpc(16))
        self.assertIn("bundle 1 has not executed", str(cm.exception))
        self.assertIn("Safe tx nonce 16", str(cm.exception))
        old, new, n = rm.extend(self.pinned_path, self._nonce_rpc(17))
        self.assertEqual((new, n), (HEAD, 17))
        # a fresh Safe: nonce 0 refused, 1 accepted, the message as before
        with self.assertRaises(rm.Refused) as cm:
            rm.extend(self.fresh_path, self._nonce_rpc(0))
        self.assertNotIn("round 10", str(cm.exception))
        self.assertEqual(rm.extend(self.fresh_path, self._nonce_rpc(1))[2], 1)

    def test_portal9_deploy_prewire_defaults_to_the_base(self):
        pd = _load("portal9_deploy_r10", os.path.join(TOOLS, "portal9-deploy"))
        self.assertEqual(pd.safe_nonce_base(self.pinned_path), 16)
        self.assertEqual(pd.safe_nonce_base(self.fresh_path), 0)
        seen = []
        saved = (pd.require_predictions_current, subprocess.run, pd.SAFE_NONCE, pd.CONFIG)

        def fake(cmd, **k):
            seen.append((k.get("env") or {}).get("PORTAL9_SAFE_NONCE"))
            return subprocess.CompletedProcess(cmd, 0, stdout="Portal9 pre-wire check passed (plain build)\n", stderr="")
        pd.require_predictions_current = lambda: None
        subprocess.run = fake
        try:
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                for path in (self.pinned_path, self.fresh_path):
                    pd.CONFIG = path
                    pd.cmd_prewire(type("A", (), {"rpc_url": "https://rpc.mainnet.arc.io", "safe_nonce": None})())
                    pd.cmd_prewire(type("A", (), {"rpc_url": "https://rpc.mainnet.arc.io", "safe_nonce": 5})())
        finally:
            pd.require_predictions_current, subprocess.run, pd.SAFE_NONCE, pd.CONFIG = saved
        script = [n for n in seen if n is not None]
        self.assertEqual(script, ["16", "5", "0", "5"], seen)

    def test_portal9_broadcast_stage_b_and_the_usdc_fallback_use_the_base(self):
        pb = _load("portal9_broadcast_r10", os.path.join(TOOLS, "portal9-broadcast"))
        nonces = []
        names = ("require_build_settings", "require_audit_binding", "require_known_arc", "require_arc_rpc",
                 "require_safe_creation", "require_predictions_current")
        saved = {n: getattr(pb.pd, n) for n in names + ("require_prewire", "CONFIG", "MANIFEST")}
        saved_pb = (pb.require_approved, pb.build_command, pb.stream)
        for n in names:
            setattr(pb.pd, n, lambda *a, **k: None)
        pb.pd.require_prewire = lambda url, nonce=None: nonces.append(nonce)
        pb.require_approved = lambda *a, **k: None
        pb.build_command = lambda a, c, e: (["forge"], {})
        pb.stream = lambda cmd, env, out=None: 0
        os.environ["ARC_RPC_URL"] = "https://rpc.mainnet.arc.io"
        sender = tp.filled()["addresses"]["deployer"]
        fallback = []
        try:
            pb.pd.MANIFEST = os.path.join(self.tmp, "no-manifest.json")
            with contextlib.redirect_stderr(io.StringIO()):
                for path in (self.pinned_path, self.fresh_path):
                    pb.pd.CONFIG = path
                    pb.main(["stage-b", "--rpc-url", "arc", "--sender", sender, "--ledger"])
                    pb.main(["stage-b", "--rpc-url", "arc", "--sender", sender, "--ledger", "--safe-nonce", "4"])
                    fallback.append(pb.safe_nonce(type("A", (), {"safe_nonce": None})()))
        finally:
            for n, f in saved.items():
                setattr(pb.pd, n, f)
            pb.require_approved, pb.build_command, pb.stream = saved_pb
        self.assertEqual(nonces, [16, 4, 0, 4])
        self.assertEqual(fallback, [16 + pb.USDC_SAFE_NONCE, pb.USDC_SAFE_NONCE])
        # with the step's config (usdc_main passes it): that config's base, whatever the file says
        saved_manifest = pb.pd.MANIFEST
        pb.pd.MANIFEST = os.path.join(self.tmp, "no-manifest.json")
        try:
            a = type("A", (), {"safe_nonce": None})()
            self.assertEqual(pb.safe_nonce(a, pinned()), 16 + pb.USDC_SAFE_NONCE)
            self.assertEqual(pb.safe_nonce(a, tp.filled()), pb.USDC_SAFE_NONCE)
        finally:
            pb.pd.MANIFEST = saved_manifest


class SourcePins(unittest.TestCase):
    """The forge sides forge's own tests cannot reach (fs_permissions read only test/ and src/; a process-wide
    PORTAL9_SAFE_NONCE makes the pre-wire default untestable in one forge run): pinned by their text here."""

    def src(self, name):
        with open(os.path.join(TOOLS, "..", "contracts-portal9", "script", name), encoding="utf-8") as f:
            return f.read()

    def test_stage_b_and_the_pre_wire_check_expect_the_base(self):
        portal = self.src("DeployPortal9Portal.s.sol")
        body = portal[portal.index("contract DeployPortal9Portal"):]
        self.assertIn("return _safeNonceBaseOf(c) + _expectedSafeNonce();", body[:body.index("function run()")])
        line = self.src("DeployPortal9Line.s.sol")
        body = line[line.index("contract DeployPortal9Line"):]
        self.assertIn("return _safeNonceBaseOf(c) + _expectedSafeNonce();", body[:body.index("function run()")])
        check = self.src("CheckPortal9.s.sol")
        pre = check[check.index("contract CheckPortal9PreWire"):]
        self.assertIn("return vm.envOr(SAFE_NONCE_ENV, _safeNonceBaseOf(c));", pre[:pre.index("function run()")])
        self.assertIn("if (_bundle2Ran(c, _expectedSafeNonceOf(c))) {", check)
        base = self.src("Portal9DeployBase.sol")
        self.assertIn("abi.decode(r, (uint256)) == _expectedSafeNonceOf(c);", base)
        self.assertIn("_requirePinShape(c); // round 10", base)


class UserAgent(unittest.TestCase):
    """Round 10 (B7, p9-deploy-kit): the official Arc host answers urllib's default User-Agent with HTTP 403 (measured
    2026-11-10). Every JSON-RPC request the tools send carries a fixed agent: here a loopback fake node that refuses
    urllib's default (and a missing) agent answers each of tools/portal9-deploy's three requests and the preflight's
    client_version; and no urllib request in the deploy tools is built without one."""

    @classmethod
    def setUpClass(cls):
        import http.server
        import threading

        class Node(http.server.BaseHTTPRequestHandler):
            seen = []

            def do_POST(self):
                ua = self.headers.get("User-Agent") or ""
                Node.seen.append(ua)
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))
                if not ua or ua.startswith("Python-urllib"):
                    self.send_response(403)
                    self.end_headers()
                    return
                result = {"eth_chainId": "0x13b2", "web3_clientVersion": "fake/1"}.get(body["method"], "0x" + word(16))
                out = json.dumps({"jsonrpc": "2.0", "id": body["id"], "result": result}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)

            def log_message(self, *a):
                pass

        cls.Node = Node
        cls.server = http.server.HTTPServer(("127.0.0.1", 0), Node)
        cls.url = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def test_every_request_carries_the_fixed_agent(self):
        import rpc as rpc_mod
        import urllib.error
        import urllib.request
        pd = _load("portal9_deploy_ua", os.path.join(TOOLS, "portal9-deploy"))
        self.Node.seen.clear()
        self.assertEqual(pd.rpc_chain_id(self.url), 5042)
        self.assertEqual(pd.rpc_safe_nonce(self.url, RULED), 16)
        self.assertEqual(pd.rpc_eth_call(self.url, RULED, "0xaffed0e0"), (16).to_bytes(32, "big"))
        self.assertEqual(pf.client_version(self.url), "fake/1")
        self.assertEqual(self.Node.seen, [rpc_mod.USER_AGENT] * 4)
        # control: the fake node does refuse urllib's default agent, as the official host does
        req = urllib.request.Request(self.url, data=b'{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}',
                                     headers={"Content-Type": "application/json"})
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(req, timeout=10)
        self.assertEqual(cm.exception.code, 403)
        cm.exception.close()

    def test_no_request_in_the_deploy_tools_lacks_an_agent(self):
        import glob
        import re as _re
        files = [os.path.join(TOOLS, f) for f in ("portal9-deploy", "portal9-broadcast", "portal9-addon-deploy",
                                                   "portal9-rehearsal")]
        files += [f for f in glob.glob(os.path.join(HERE, "*.py")) if not os.path.basename(f).startswith("test_")]
        files += glob.glob(os.path.join(TOOLS, "portal9-eventscan", "*.py"))
        n = 0
        for f in files:
            if not os.path.isfile(f):
                continue
            src = open(f, encoding="utf-8").read()
            for m in _re.finditer(r"urllib\.request\.Request\(", src):
                n += 1
                call = src[m.start():src.index("\n\n", m.start()) if "\n\n" in src[m.start():] else len(src)]
                head = call[:call.index(")\n") + 1 if ")\n" in call else len(call)]
                self.assertTrue(_re.search(r"user-agent|User-Agent|RPC_HEADERS", head), f"{f}: {head[:160]}")
        self.assertGreaterEqual(n, 7)


# ======================================================================================================== Arc
@unittest.skipUnless(os.environ.get("ARC_RPC_URL"), "reads Arc: set ARC_RPC_URL (read-only)")
class CommittedPinLive(unittest.TestCase):
    """The committed config's pin against the real ops Safe on Arc (read-only). It fails on any drift on chain, which is
    the point: a module removed, a Safe transaction executed or a module execution after the reviewed block is a pin to
    review and move, not a test to loosen."""

    def test_the_committed_pin_matches_the_chain(self):
        import rpc as rpc_mod
        cfg = ac.load_config(os.path.join(HERE, "..", "..", "docs", "portal9", "deploy", "portal9-deploy-config.json"))
        if not sp.present(cfg):
            self.skipTest("the committed config has no safePin")
        self.assertEqual(sp.problems(cfg), [])
        r = rpc_mod.Rpc(endpoints=[os.environ["ARC_RPC_URL"]])
        self.assertEqual(sp.live_problems(cfg, r), [])
        pin = cfg["safePin"]
        n = int(r.call("eth_call", [{"to": pin["safe"], "data": selector("nonce()")}, "latest"], cache=False), 16)
        self.assertEqual(n, pin["expectedLiveNonce"])


if __name__ == "__main__":
    unittest.main()
