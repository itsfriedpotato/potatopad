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


with open(os.path.join(HERE, "fixtures", "multisend-call-only-1.4.1.json")) as _f:
    MULTISEND_CODE = json.load(_f)["code"]  # R2-T-7: the canonical MultiSendCallOnly's runtime, read from Arc



def arc(url="https://rpc.mainnet.arc.io"):
    """AF-13: the tools take `--rpc-url arc` (ARC_RPC_URL from the environment), never a URL."""
    os.environ["ARC_RPC_URL"] = url
    return "arc"

class StubRpc:
    """The Safe's owners / threshold / nonce; code at every address (the real MultiSendCallOnly's at its address);
    R2-T-7: `baskets` answer the BasketFactory's isBasket, `escrows` {escrow: token} answer token() and the Portal's
    launches(token)."""

    def __init__(self, owners=OWNERS, threshold=2, nonce=0, chain=5042, baskets=(), escrows=None, codeless=(),
                 multisend_code=MULTISEND_CODE, portal=None, basket_factory=None):
        self.owners, self.threshold, self.nonce, self.chain = owners, threshold, nonce, chain
        self.baskets, self.escrows, self.codeless = {vb.lo(b) for b in baskets}, {vb.lo(k): v for k, v in
                                                                                 (escrows or {}).items()}, codeless
        self.multisend_code, self.portal, self.basket_factory = multisend_code, vb.lo(portal), vb.lo(basket_factory)

    def call(self, method, params, cache=True):
        if method == "eth_chainId":
            return hex(self.chain)
        if method == "eth_getCode":
            a = vb.lo(params[0])
            if a == vb.lo(vb.multisend_call_only()):
                return self.multisend_code
            return "0x" if a in {vb.lo(c) for c in self.codeless} else "0x6080"
        to, sel = vb.lo(params[0]["to"]), params[0]["data"]
        if sel.startswith(vb.selector("isBasket(address)")):
            assert to == self.basket_factory, to
            return "0x" + vb.word(1 if "0x" + sel[-40:] in self.baskets else 0).hex()
        if sel == vb.selector("token()"):
            if to not in self.escrows:
                raise vb.RpcError("execution reverted")
            return "0x" + vb.word(self.escrows[to]).hex()
        if sel.startswith(vb.selector("launches(address)")):
            assert to == self.portal, to
            esc = [e for e, t in self.escrows.items() if vb.lo(t) == "0x" + sel[-40:]]
            return "0x" + (vb.word(0) + vb.word(esc[0] if esc else 0) + vb.word(0) * 7).hex()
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
        # bundle 1: 5 admitQuote + 4 setPricePools since run A17 (WETH and GBPA admitted later; 29 calls in run A12,
        # 31 before it)
        self.assertEqual(len(lines), 27)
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

    def setUp_rpc(self, **kw):
        saved = vb.make_rpc
        vb.make_rpc = lambda url, rehearsal=False: StubRpc(portal=load(PREDICTED)["portal"]["address"],
                                          basket_factory=load(PREDICTED)["line"]["BasketFactory"], **kw)
        self.addCleanup(setattr, vb, "make_rpc", saved)

    def test_anchors_then_verify_end_to_end(self):
        saved = vb.make_rpc
        chain = ChainStub()
        vb.make_rpc = lambda url, rehearsal=False: chain  # RA-T-2: a canary bundle's arguments are read on chain
        self.addCleanup(setattr, vb, "make_rpc", saved)
        d = tempfile.mkdtemp()
        cp, sheet = os.path.join(d, "config.json"), os.path.join(d, "anchors.json")
        with open(cp, "w") as f:
            json.dump(cfg(), f)
        canary = os.path.join(d, os.path.basename(CANARY))
        with open(canary, "w") as f:
            json.dump(with_fixture_salt(load(CANARY)), f)
        CANARY_ = canary
        code, out = self.run_main("anchors", "--bundle", CONFIGURE, "--bundle", CANARY_, "--nonce", "0", "--config", cp,
                                  "--predicted", PREDICTED, "--out", sheet, "--rpc-url", arc())
        self.assertEqual(code, 0, out)
        rows = load(sheet)["anchors"]
        self.assertEqual([r["nonce"] for r in rows], [0, 1])
        code, out = self.run_main("verify", "--bundle", CANARY_, "--nonce", "1", "--config", cp, "--predicted",
                                  PREDICTED, "--anchors", sheet, "--rpc-url", arc())
        self.assertEqual(code, 0, out)
        self.assertIn("Portal9 verify-batch PASSED", out)
        code, out = self.run_main("verify", "--bundle", CANARY_, "--nonce", "2", "--config", cp, "--predicted",
                                  PREDICTED, "--anchors", sheet, "--rpc-url", arc())  # no anchor
        self.assertEqual(code, 1)
        self.assertIn("0 entries", out)
        tampered = load(sheet)
        tampered["anchors"][1]["safeTxHash"] = "0x" + "00" * 32
        with open(sheet, "w") as f:
            json.dump(tampered, f)
        code, out = self.run_main("verify", "--bundle", CANARY_, "--nonce", "1", "--config", cp, "--predicted",
                                  PREDICTED, "--anchors", sheet, "--rpc-url", arc())
        self.assertEqual(code, 1)
        self.assertIn("anchor sheet's SafeTx hash", out)

    def test_R2_T_7_verify_refuses_without_rpc_url(self):
        """Decision (R2-T-7): verify without --rpc-url refuses; it never prints PASSED offline."""
        d = tempfile.mkdtemp()
        cp, sheet = os.path.join(d, "config.json"), os.path.join(d, "anchors.json")
        with open(cp, "w") as f:
            json.dump(cfg(), f)
        self.assertEqual(self.run_main("anchors", "--bundle", CONFIGURE, "--nonce", "0", "--config", cp, "--predicted",
                                       PREDICTED, "--out", sheet)[0], 0)
        code, out = self.run_main("verify", "--bundle", CONFIGURE, "--nonce", "0", "--config", cp, "--predicted",
                                  PREDICTED, "--anchors", sheet)
        self.assertEqual(code, 1)
        self.assertIn("verify needs --rpc-url", out)
        self.assertNotIn("PASSED", out)

    def test_R2_T_7_every_target_is_known(self):
        c, pred = cfg(), load(PREDICTED)
        vb.check_targets(load(CONFIGURE), c, pred)  # control: bundle 1 calls only the line and the quotes
        vb.check_targets(load(CANARY), c, pred)
        for to in ("0x" + "33" * 20, "0x000000000022D473030F116dDEE9F6B43aC78BA3"):  # unknown; Permit2 (not a target)
            b = load(CANARY)
            b["transactions"][0]["to"] = to  # e.g. approve(...) on another token: the selector still decodes
            with self.assertRaisesRegex(vb.Refused, "not in the predicted file or the config"):
                vb.check_targets(b, c, pred)
            with self.assertRaisesRegex(vb.Refused, "not the predicted line, the config, a basket"):
                vb.check_targets(b, c, pred, StubRpc(portal=pred["portal"]["address"],
                                                     basket_factory=pred["line"]["BasketFactory"]))

    def test_R2_T_7_basket_and_escrow_targets_are_read_on_chain(self):
        c, pred = cfg(), load(PREDICTED)
        kw = dict(portal=pred["portal"]["address"], basket_factory=pred["line"]["BasketFactory"])
        bb = load(os.path.join(DEPLOY, "portal9-safe-bundle-canary-bUSDC-EURC.anvil.json"))
        claims = load(os.path.join(DEPLOY, "portal9-safe-bundle-canary-claims.anvil.json"))
        basket = next(t["to"] for t in bb["transactions"] if vb.lo(t["to"]) not in vb.static_targets(c, pred))
        escrows = {t["to"]: "0x" + "%02x" % i * 20 for i, t in enumerate(claims["transactions"])}
        for b in (bb, claims):
            with self.assertRaisesRegex(vb.Refused, "identified on chain only"):
                vb.check_targets(b, c, pred)  # offline: refused
        vb.check_targets(bb, c, pred, StubRpc(baskets=[basket], **kw))
        vb.check_targets(claims, c, pred, StubRpc(escrows=escrows, **kw))
        with self.assertRaisesRegex(vb.Refused, "not the predicted line"):
            vb.check_targets(bb, c, pred, StubRpc(**kw))  # not a basket of the line's factory
        one = dict(list(escrows.items())[:1])  # one escrow known: the others' token() reverts
        with self.assertRaisesRegex(vb.Refused, "not the predicted line"):
            vb.check_targets(claims, c, pred, StubRpc(escrows=one, **kw))
        rpc = StubRpc(escrows=escrows, **kw)  # token() answers, but the Portal's record names no escrow
        rpc.call_real = rpc.call

        def lying(method, params, cache=True):
            if method == "eth_call" and params[0]["data"].startswith(vb.selector("launches(address)")):
                return "0x" + (vb.word(0) * 9).hex()
            return rpc.call_real(method, params, cache)
        rpc.call = lying
        with self.assertRaisesRegex(vb.Refused, "not the predicted line"):
            vb.check_targets(claims, c, pred, rpc)

    def test_RA_T_5_escrow_identity_is_exact(self):
        """Re-audit RA-T-5: `dynamic_target`'s escrow rule. A contract whose token() names a real launch is an escrow only
        when the Portal's record for that token names IT (not another escrow), and both answers are clean addresses
        (no dirty upper bits in token() or in the record's escrow word)."""
        c, pred = cfg(), load(PREDICTED)
        kw = dict(portal=pred["portal"]["address"], basket_factory=pred["line"]["BasketFactory"])
        claims = load(os.path.join(DEPLOY, "portal9-safe-bundle-canary-claims.anvil.json"))
        e0 = vb.lo(claims["transactions"][0]["to"])
        token = "0x" + "77" * 20
        rpc = StubRpc(escrows={e0: token}, **kw)
        self.assertEqual(vb.dynamic_target(rpc, pred, e0), "escrow")  # control
        real = rpc.call

        def answer(record=None, tok=None):
            def call(method, params, cache=True):
                if method == "eth_call" and record and params[0]["data"].startswith(vb.selector("launches(address)")):
                    return "0x" + record.hex()
                if method == "eth_call" and tok and params[0]["data"] == vb.selector("token()"):
                    return "0x" + tok.hex()
                return real(method, params, cache)
            rpc.call = call
        other = "0x" + "e5" * 20  # the record names ANOTHER non-zero escrow: the attack shape
        answer(record=vb.word(0) + vb.word(other) + vb.word(0) * 7)
        self.assertIsNone(vb.dynamic_target(rpc, pred, e0))
        dirty = bytearray(vb.word(e0))
        dirty[0] = 1  # the record's escrow word with dirty upper bits
        answer(record=vb.word(0) + bytes(dirty) + vb.word(0) * 7)
        self.assertIsNone(vb.dynamic_target(rpc, pred, e0))
        dirty_tok = bytearray(vb.word(token))
        dirty_tok[11] = 1  # token() with dirty upper bits
        answer(tok=bytes(dirty_tok))
        self.assertIsNone(vb.dynamic_target(rpc, pred, e0))
        answer()
        self.assertEqual(vb.dynamic_target(rpc, pred, e0), "escrow")

    def test_R2_T_7_value_must_be_zero_and_targets_need_code(self):
        c, pred = cfg(), load(PREDICTED)
        b = load(CANARY)
        b["transactions"][2]["value"] = "1"
        with self.assertRaisesRegex(vb.Refused, "sends value 1"):
            vb.check_targets(b, c, pred)
        b = load(CANARY)
        with self.assertRaisesRegex(vb.Refused, "has no code on chain"):
            vb.check_targets(b, c, pred, StubRpc(codeless=[b["transactions"][1]["to"]]))

    def test_R2_T_7_the_multisend_is_pinned(self):
        vb.check_multisend(vb.multisend_call_only())
        vb.check_multisend(vb.multisend_call_only(), StubRpc())
        with self.assertRaisesRegex(vb.Refused, "is not the canonical MultiSendCallOnly"):
            vb.check_multisend("0x" + "40" * 20)
        with self.assertRaisesRegex(vb.Refused, "code hash on chain"):
            vb.check_multisend(vb.multisend_call_only(), StubRpc(multisend_code=MULTISEND_CODE[:-2] + "00"))
        code, out = self.run_main("anchors", "--bundle", CANARY, "--nonce", "0", "--out", os.devnull,
                                  "--multisend", "0x" + "40" * 20)
        self.assertEqual(code, 1)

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


@contextlib.contextmanager
def no_network():
    """Every request fails at once (no retry wait): a test that must refuse before any request fails fast, not by a
    timeout, when a mutant lets the request through."""
    import urllib.error
    import rpc as rpc_mod
    saved = (rpc_mod.urllib.request.urlopen, rpc_mod.time.sleep)

    def refuse(*a, **k):
        raise urllib.error.URLError("no network in this test")
    rpc_mod.urllib.request.urlopen, rpc_mod.time.sleep = refuse, lambda s: None
    try:
        yield
    finally:
        rpc_mod.urllib.request.urlopen, rpc_mod.time.sleep = saved


# ---------------------------------------------------------------- re-audit RA-T-2: every argument bound
# keccak256(b"verify_batch test stub hook init code 31"): its first hook salt under the .anvil HookFactory is 166 (run A6
# regenerated the .anvil set at 45f3f996's build; the earlier stub hash 0x8376fcdf…5c56 gave 101 under the old factory
# and 10,764 under this one)
FIX_INIT_HASH = "0x657b9640c3fde5f66c02c3fa8261ad6e67766c4e9584adf1eaa5c911d4e147fc"
ATTACKER = "0x" + "a7" * 20


def bundle(name):
    return load(os.path.join(DEPLOY, f"portal9-safe-bundle-{name}.anvil.json"))


class ChainStub(StubRpc):
    """StubRpc plus the chain RA-T-2 reads, consistent with the committed anvil bundles and config: the two standard
    baskets (their addresses from the basket canaries), prices at the config's pin, the Portal's predictEscrow (the
    committed claims bundle's escrows), previewTerms (the bundles' terms hash; the seed = maxSeedQuote / 1.05),
    hookInitCodeHash (FIX_INIT_HASH) and the latest block (an hour before the canaries' deadline)."""

    def __init__(self, **kw):
        pred, c = load(PREDICTED), cfg()
        super().__init__(portal=pred["portal"]["address"], basket_factory=pred["line"]["BasketFactory"], **kw)
        self.c, self.pred, self.idx = c, pred, vb.abi_index()
        self.basket_list, self.units = [], {}
        for b in c["baskets"]:
            t = next(t["to"] for t in bundle(f"canary-{b['symbol']}")["transactions"]
                     if t["data"].startswith(vb.selector("mint(uint256,address)")))
            self.basket_list.append((vb.lo(t), b["symbol"]))
            self.units[vb.lo(t)] = ([vb.lo(x) for x in b["constituentAddresses"]], [int(u) for u in b["unitAmounts"]])
        self.baskets = {a for a, _ in self.basket_list}
        self.launch = {}
        for n in c["quoteOrder"] + [sym for _, sym in self.basket_list]:
            if n in c["quotes"] and not c["quotes"][n]["admitAtDeploy"]:
                continue
            p = self.launch_args(bundle(f"canary-{n}"))
            self.launch[vb.lo(p["quote"])] = p
        claims = bundle("canary-claims")["transactions"]
        self.escrow = {vb.canary_salt("parts", q): vb.lo(claims[i]["to"]) for i, q in enumerate(self.launch)}

    def launch_args(self, b):
        t = next(t for t in b["transactions"] if vb.lo(t["to"]) == vb.lo(self.pred["portal"]["address"]))
        return vb.decode_call(t["data"], self.idx)[1]["p"]

    def call(self, method, params, cache=True):
        if method == "eth_getBlockByNumber":
            return {"timestamp": hex(next(iter(self.launch.values()))["deadline"] - 3_600)}
        if method != "eth_call":
            return super().call(method, params, cache)
        to, data = vb.lo(params[0]["to"]), params[0]["data"]
        sel, arg = data[:10], bytes.fromhex(data[10:])
        enc = lambda types, vals: "0x" + vb.abicodec.encode(types, vals).hex()  # noqa: E731
        A, U, B = ("elem", "address"), ("elem", "uint256"), ("elem", "bytes32")
        if sel == vb.selector("basketCount()"):
            return enc([U], [len(self.basket_list)])
        if sel == vb.selector("basketAt(uint256)"):
            return enc([A], [self.basket_list[int.from_bytes(arg[:32], "big")][0]])
        if sel == vb.selector("symbol()"):
            return enc([("elem", "string")], [dict(self.basket_list)[to]])
        if sel == vb.selector("constituents()"):
            return enc([("array", A, None)], [self.units[to][0]])
        if sel == vb.selector("amountsFor(uint256,bool)"):
            x = int.from_bytes(arg[:32], "big")
            return enc([("array", U, None)], [[-(-x * u // 10 ** 18) for u in self.units[to][1]]])
        if sel in (vb.selector("priceUsd(address)"), vb.selector("decimals(address)")):
            q = "0x" + arg[12:32].hex()
            if q in self.units:
                price, dec = 10 ** 18, 18
            else:
                info = next(v for v in self.c["quotes"].values() if vb.lo(v["address"]) == q)
                price, dec = int(info["priceUsd1e18AtPin"]), int(info["decimals"])
            if sel == vb.selector("decimals(address)"):
                return enc([U], [dec])
            return enc([U, U, ("elem", "bool")], [price, 0, True])
        if sel == vb.selector("previewTerms(address,uint16,uint16,uint16[4])"):
            p = self.launch["0x" + arg[12:32].hex()]
            return enc([B, U, U, U, U], [p["expectedTermsHash"], p["maxSeedQuote"] * 100 // 105, 3_000, 0, 1])
        if sel == vb.selector("hookInitCodeHash(address,bytes32,address,uint16,uint16)"):
            return enc([B], [FIX_INIT_HASH])
        if sel == vb.selector("predictEscrow(address,bytes32)"):
            return enc([A], [self.escrow.get("0x" + arg[32:64].hex(), "0x" + "00" * 20)])
        return super().call(method, params, cache)


def with_fixture_salt(b, idx=None):
    """`b` with its launch's hookSalt replaced by the first salt for FIX_INIT_HASH (the stub's init code hash)."""
    idx = idx or vb.abi_index()
    b = copy.deepcopy(b)
    pred = load(PREDICTED)
    salt = vb.first_hook_salt(pred["line"]["HookFactory"], FIX_INIT_HASH, 200)
    for t in b["transactions"]:
        if vb.lo(t["to"]) == vb.lo(pred["portal"]["address"]):
            sig, args = vb.decode_call(t["data"], idx)
            args["p"]["hookSalt"] = "0x" + salt.to_bytes(32, "big").hex()
            t["data"] = vb.calldata(vb.sig_index(idx), sig, [args["p"]])
    return b


def with_launch(b, idx, **changes):
    """`b` with LaunchParams fields changed (nested: payout.wallet as ('payout', 'wallet'))."""
    b = copy.deepcopy(b)
    portal = vb.lo(load(PREDICTED)["portal"]["address"])
    for t in b["transactions"]:
        if vb.lo(t["to"]) == portal:
            sig, args = vb.decode_call(t["data"], idx)
            for k, v in changes.items():
                if "__" in k:
                    a, f = k.split("__")
                    args["p"][a][f] = v
                else:
                    args["p"][k] = v
            t["data"] = vb.calldata(vb.sig_index(idx), sig, [args["p"]])
    return b


@unittest.skipUnless(HAS_BUILD, "no build in contracts-portal9/out (forge build script)")
class ArgumentsBound(unittest.TestCase):
    """Re-audit RA-T-2: R2-T-7 bound every call's target and value, not its arguments, so a swapped bundle calling a
    known quote with `transfer(attacker, X)` got an anchor and `verify` PASSED."""

    @classmethod
    def setUpClass(cls):
        cls.idx = vb.abi_index()
        cls.chain = ChainStub()

    def args_ok(self, b, rpc="chain"):
        return vb.check_arguments(b, cfg(), load(PREDICTED), self.idx, self.chain if rpc == "chain" else rpc)

    def refused(self, b, want="RA-T-2", rpc="chain"):
        with self.assertRaisesRegex(vb.Refused, want):
            self.args_ok(b, rpc)

    def test_configure_and_baskets_are_re_derived_byte_for_byte(self):
        self.assertEqual(self.args_ok(load(CONFIGURE), rpc=None), "configure")
        self.assertEqual(self.args_ok(bundle("baskets"), rpc=None), "baskets")
        sigs = vb.sig_index(self.idx)
        b = load(CONFIGURE)  # one argument changed: minCrankRaw of the 10th call (EURC's admitQuote) + 1
        sig, a = vb.decode_call(b["transactions"][9]["data"], self.idx)
        b["transactions"][9]["data"] = vb.calldata(sigs, sig, [a["quote"], a["kind_"], a["isUsd_"], a["minCrankRaw_"] + 1,
                                                               a["flags_"]])
        self.refused(b, "transactions\\[9\\] is not the re-derived call", rpc=None)
        b = load(CONFIGURE)  # a reader swapped
        b["transactions"][1]["data"] = b["transactions"][1]["data"][:-40] + ATTACKER[2:]
        self.refused(b, "transactions\\[1\\]", rpc=None)
        b = load(CONFIGURE)  # two calls swapped
        b["transactions"][1], b["transactions"][3] = b["transactions"][3], b["transactions"][1]
        self.refused(b, rpc=None)
        b = bundle("baskets")  # the factory's approve to another spender
        b["transactions"][0]["data"] = vb.calldata(sigs, "approve(address,uint256)", [ATTACKER, 500_000])
        self.refused(b, "transactions\\[0\\]", rpc=None)
        b = bundle("baskets")
        b["transactions"].append(dict(b["transactions"][0]))
        self.refused(b, "7 calls, the re-derived bundle has 6", rpc=None)

    def test_the_reaudits_attack_an_extra_usdc_transfer_is_refused(self):
        """RA-T-2's proof shape: the canary bundle plus USDC.transfer(attacker, 1,000,000 USDC)."""
        b = with_fixture_salt(load(CANARY), self.idx)
        self.assertEqual(self.args_ok(b), "canary")  # control
        usdc = cfg()["quotes"]["USDC"]["address"]
        b["transactions"].append({"to": usdc, "value": "0",
                                  "data": vb.calldata(vb.sig_index(self.idx), "transfer(address,uint256)",
                                                      [ATTACKER, 10 ** 12])})
        self.refused(b, "canary USDC: 6 calls, the re-derived bundle has 5")
        for c in (bundle("canary-fund"), bundle("canary-claims")):  # nor in the claims or the fund bundle
            c["transactions"].append(b["transactions"][-1])
            self.refused(c)

    def test_canary_launch_arguments_each_bound(self):
        base = with_fixture_salt(load(CANARY), self.idx)
        safe = vb.lo(cfg()["addresses"]["safe"])
        p = self.chain.launch_args(base)
        for changes, want in (
                (dict(payout__wallet=ATTACKER), "payout is WALLET = the Safe"),
                (dict(openingBuyRecipient=ATTACKER), "no opening buy"),
                (dict(openingBuyQuote=1), "no opening buy"),
                (dict(name="Other"), "name / symbol"),
                (dict(tokenSalt="0x" + "11" * 32), "tokenSalt / partsSalt"),
                (dict(buyTaxBps=301), "taxes and alloc"),
                (dict(snipeList=[ATTACKER]), "no snipe list"),
                (dict(maxLaunchFee=1), "maxLaunchFee 0"),
                (dict(expectedTermsHash="0x" + "22" * 32), "expectedTermsHash"),
                (dict(maxSeedQuote=p["maxSeedQuote"] * 3), "maxSeedQuote in"),
                (dict(maxSeedQuote=0), "maxSeedQuote in"),
                (dict(deadline=p["deadline"] + 8 * 86_400), "the deadline in"),
                (dict(deadline=p["deadline"] - 7_200), "the deadline in"),
                (dict(hookSalt="0x" + (102).to_bytes(32, "big").hex()), "hookSalt is the first salt"),
                (dict(devLock={"lockBps": 1, "firstUnlockAfter": 0, "interval": 0, "count": 1}), "no dev lock"),
                (dict(quote=vb.lo(cfg()["quotes"]["EURC"]["address"])), "the quote is this canary's")):
            self.refused(with_launch(base, self.idx, **changes), want)
        self.assertEqual(vb.lo(p["payout"]["wallet"]), safe)
        sigs = vb.sig_index(self.idx)
        for i, data in ((0, vb.calldata(sigs, "approve(address,uint256)", [ATTACKER, p["maxSeedQuote"]])),
                        (0, vb.calldata(sigs, "approve(address,uint256)", [load(PREDICTED)["portal"]["address"],
                                                                           p["maxSeedQuote"] + 1])),
                        (4, vb.calldata(sigs, "approve(address,uint256)", [load(PREDICTED)["portal"]["address"], 1]))):
            b = copy.deepcopy(base)
            b["transactions"][i]["data"] = data
            self.refused(b, f"transactions\\[{i}\\] is not the re-derived call")
        b = copy.deepcopy(base)  # unpause and pause swapped
        b["transactions"][1], b["transactions"][3] = b["transactions"][3], b["transactions"][1]
        self.refused(b)
        sigs = vb.sig_index(self.idx)
        portal = load(PREDICTED)["portal"]["address"]
        launch_tx = next(t for t in base["transactions"] if vb.lo(t["to"]) == vb.lo(portal))
        lsig, la = vb.decode_call(launch_tx["data"], self.idx)
        b = copy.deepcopy(base)  # the same parameters through launchWithPermit (a relayer's entry point), not launch
        psig = next(s for s in sigs if s.startswith("launchWithPermit("))
        for t in b["transactions"]:
            if t is not None and vb.lo(t["to"]) == vb.lo(portal):
                t["data"] = vb.calldata(sigs, psig, [la["p"], {"signer": vb.lo(cfg()["addresses"]["safe"]), "nonce": 0,
                                                             "signature": "0x"}])
        self.refused(b, "not Portal.launch")
        b = copy.deepcopy(base)  # a second Portal call (the launch twice)
        b["transactions"].insert(3, copy.deepcopy(launch_tx))
        self.refused(b, "2 calls to the Portal, not one launch")

    def test_AF_16_timing_fields_within_1_10_of_the_live_value(self):
        """AF-16 (CONFIRMED 2026-10-16): maxSeedQuote at most 1.10 x the live seed (was 2 x), the dev-lock canary's
        opening buy at most 1.10 x $50 at the live price (was 1.5 x); the live values reach the caller (the anchor
        sheet's `liveValues`)."""
        base = with_fixture_salt(load(CANARY), self.idx)
        p = self.chain.launch_args(base)
        seed = p["maxSeedQuote"] * 100 // 105  # the stub's live seed
        cap = seed * 110 // 100
        self.refused(with_launch(base, self.idx, maxSeedQuote=cap + 1), "maxSeedQuote in")
        self.refused(with_launch(base, self.idx, maxSeedQuote=seed * 15 // 10), "1.10 x the live seed")  # 1.5 x: passed
        live = {}
        vb.check_arguments(base, cfg(), load(PREDICTED), self.idx, self.chain, live)
        self.assertEqual((live["liveSeed"], live["maxSeedQuoteCap"]), (seed, cap))
        eurc = with_fixture_salt(bundle("canary-EURC"), self.idx)
        q = self.chain.launch_args(eurc)
        live = {}
        vb.check_arguments(eurc, cfg(), load(PREDICTED), self.idx, self.chain, live)
        self.assertEqual(live["openingBuyCap"], live["liveOpeningBuy"] * 110 // 100)
        self.assertLessEqual(q["openingBuyQuote"], live["openingBuyCap"])
        self.refused(with_launch(eurc, self.idx, openingBuyQuote=live["openingBuyCap"] + 1), "the opening buy in")
        self.refused(with_launch(eurc, self.idx, openingBuyQuote=live["liveOpeningBuy"] * 14 // 10), "1.10 x")

    def test_AF_86_a_batch_rebuilt_by_runbook_6_3_keeps_its_kind_and_the_AF_16_checks(self):
        """AF-86 item 7: runbook §6.3's rebuild appends " (rebuilt, runbook 6.3)" to meta.name; NAME_RE refused it, so
        a rebuilt canary batch could not be verified at all. It keeps its kind, and AF-16's 1.10 x bound still holds."""
        base = with_fixture_salt(load(CANARY), self.idx)
        rebuilt = copy.deepcopy(base)
        rebuilt["meta"]["name"] += vb.REBUILT_SUFFIX
        self.assertEqual(vb.batch_kind(rebuilt), vb.batch_kind(base))
        vb.check_arguments(rebuilt, cfg(), load(PREDICTED), self.idx, self.chain, {})
        seed = self.chain.launch_args(base)["maxSeedQuote"] * 100 // 105
        bad = with_launch(base, self.idx, maxSeedQuote=seed * 110 // 100 + 1)
        bad["meta"]["name"] += vb.REBUILT_SUFFIX
        self.refused(bad, "maxSeedQuote in")
        for kind in (load(CONFIGURE), bundle("canary-fund")):
            k = copy.deepcopy(kind)
            k["meta"]["name"] += vb.REBUILT_SUFFIX
            self.assertEqual(vb.batch_kind(k), vb.batch_kind(kind))
        for suffix in (" (rebuilt)", " (rebuilt, runbook 6.3) (rebuilt, runbook 6.3)", " (rebuilt, runbook 6.4)"):
            b = copy.deepcopy(base)
            b["meta"]["name"] += suffix
            self.refused(b, "is not a bundle this deploy generates", rpc=None)

    def test_AF_93_a_bundle_is_bound_to_its_predicted_file(self):
        """AF-93 (DR-D-24, PRE_HANDOFF_DELTA §3 Low 5): `meta.portal9PredictedSha256` must be the predicted file read
        now; the production config refuses a bundle without it; a rehearsal one without it is only noted."""
        import tempfile
        b = load(CONFIGURE)
        self.assertIsNone(vb.check_predicted_binding(b, PREDICTED, rehearsal=True))  # the committed .anvil set is bound
        del b["meta"]["portal9PredictedSha256"]  # a bundle from before AF-93 (the .anvil set before run A6)
        self.assertIsNotNone(vb.check_predicted_binding(b, PREDICTED, rehearsal=True))
        with self.assertRaisesRegex(vb.Refused, "names no predicted file"):
            vb.check_predicted_binding(b, PREDICTED, rehearsal=False)
        b["meta"]["portal9PredictedSha256"] = vb.file_sha256(PREDICTED)
        for rehearsal in (False, True):
            self.assertIsNone(vb.check_predicted_binding(b, PREDICTED, rehearsal))
        d = tempfile.mkdtemp()
        other = os.path.join(d, "pred.json")
        with open(PREDICTED) as f, open(other, "w") as g:
            g.write(f.read() + " ")  # one byte more: another file
        with self.assertRaisesRegex(vb.Refused, "another predicted file"):
            vb.check_predicted_binding(b, other)
        with self.assertRaisesRegex(vb.Refused, "does not exist"):
            vb.check_predicted_binding(b, os.path.join(d, "missing.json"))

    def test_the_dev_lock_canary_and_a_basket_canary(self):
        eurc = with_fixture_salt(bundle("canary-EURC"), self.idx)
        self.assertEqual(self.args_ok(eurc), "canary")
        for changes, want in ((dict(devLock__count=8), "the dev lock is the canary's terms"),
                              (dict(devLock__lockBps=10_000), "the dev lock is the canary's terms"),
                              (dict(openingBuyRecipient=ATTACKER), "the opening-buy recipient is the Safe"),
                              (dict(minTokensOut=0), "minTokensOut > 0"),
                              (dict(openingBuyQuote=10 ** 12), "the opening buy in")):
            self.refused(with_launch(eurc, self.idx, **changes), want)
        bb = with_fixture_salt(bundle("canary-bUSDC-EURC"), self.idx)
        self.assertEqual(self.args_ok(bb), "canary")
        b = copy.deepcopy(bb)  # a constituent approved for more than the mint pulls
        sig, a = vb.decode_call(b["transactions"][0]["data"], self.idx)
        spender, amount = a.values()
        b["transactions"][0]["data"] = vb.calldata(vb.sig_index(self.idx), sig, [spender, amount + 1])
        self.refused(b, "transactions\\[0\\]")
        b = copy.deepcopy(bb)  # the mint to another recipient
        sig, a = vb.decode_call(b["transactions"][2]["data"], self.idx)
        b["transactions"][2]["data"] = vb.calldata(vb.sig_index(self.idx), sig, [a["amount"], ATTACKER])
        self.refused(b, "transactions\\[2\\]")

    def test_claims_and_fund(self):
        self.assertEqual(self.args_ok(bundle("canary-claims")), "claims")
        self.assertEqual(self.args_ok(bundle("canary-fund")), "fund")
        c = bundle("canary-claims")
        c["transactions"][0]["to"], c["transactions"][1]["to"] = c["transactions"][1]["to"], c["transactions"][0]["to"]
        self.refused(c, "claims: transactions\\[0\\]")
        sigs = vb.sig_index(self.idx)
        trader = cfg()["addresses"]["canaryTrader"]
        f = bundle("canary-fund")
        f["transactions"][0]["data"] = vb.calldata(sigs, "transfer(address,uint256)", [ATTACKER, 1])
        self.refused(f, "is not transfer\\(addresses.canaryTrader")
        f = bundle("canary-fund")
        sig, a = vb.decode_call(f["transactions"][2]["data"], self.idx)
        f["transactions"][2]["data"] = vb.calldata(sigs, sig, [trader, list(a.values())[1] * 2])
        self.refused(f, "outside \\(0, ")
        f = bundle("canary-fund")
        f["transactions"][0], f["transactions"][1] = f["transactions"][1], f["transactions"][0]
        self.refused(f, "in order")
        f = bundle("canary-fund")
        f["transactions"][0]["data"] = vb.calldata(sigs, "approve(address,uint256)", [trader, 1])
        self.refused(f, "is not transfer")

    def test_unknown_bundle_name_and_offline_reads_refused(self):
        b = load(CONFIGURE)
        b["meta"]["name"] = "Portal 9 something else"
        self.refused(b, "is not a bundle this deploy generates", rpc=None)
        for n in ("canary-USDC", "canary-fund", "canary-claims"):
            self.refused(bundle(n), "pass --rpc-url", rpc=None)

    def test_anchors_and_verify_refuse_the_attack_end_to_end(self):
        """The re-audit's run: anchors and verify on the swapped canary bundle both exit 1 now."""
        saved = vb.make_rpc
        vb.make_rpc = lambda url, rehearsal=False: self.chain
        self.addCleanup(setattr, vb, "make_rpc", saved)
        d = tempfile.mkdtemp()
        cp, sheet, good, bad = (os.path.join(d, n) for n in ("config.json", "anchors.json", "good.json", "bad.json"))
        with open(cp, "w") as f:
            json.dump(cfg(), f)
        b = with_fixture_salt(load(CANARY), self.idx)
        with open(good, "w") as f:
            json.dump(b, f)
        b["transactions"].append({"to": cfg()["quotes"]["USDC"]["address"], "value": "0",
                                  "data": vb.calldata(vb.sig_index(self.idx), "transfer(address,uint256)",
                                                      [ATTACKER, 10 ** 12])})
        with open(bad, "w") as f:
            json.dump(b, f)
        run = Checks.run_main
        code, out = run(self, "anchors", "--bundle", bad, "--nonce", "0", "--config", cp, "--predicted", PREDICTED,
                        "--out", sheet, "--rpc-url", arc())
        self.assertEqual(code, 1, out)
        self.assertIn("RA-T-2", out)
        code, out = run(self, "anchors", "--bundle", good, "--nonce", "0", "--config", cp, "--predicted", PREDICTED,
                        "--out", sheet, "--rpc-url", arc())
        self.assertEqual(code, 0, out)
        sha = vb.file_sha256(bad)  # an attacker's sheet entry for the swapped file does not help either
        sh = load(sheet)
        sh["anchors"].append(dict(sh["anchors"][0], bundleSha256=sha))
        with open(sheet, "w") as f:
            json.dump(sh, f)
        code, out = run(self, "verify", "--bundle", bad, "--nonce", "0", "--config", cp, "--predicted", PREDICTED,
                        "--anchors", sheet, "--rpc-url", arc())
        self.assertEqual(code, 1, out)
        self.assertIn("RA-T-2", out)
        self.assertNotIn("PASSED", out)
        code, out = run(self, "verify", "--bundle", good, "--nonce", "0", "--config", cp, "--predicted", PREDICTED,
                        "--anchors", sheet, "--rpc-url", arc())
        self.assertEqual(code, 0, out)
        self.assertIn("every argument of the canary bundle re-derived or inside its allowed set (RA-T-2)", out)


class UnpricedChain(ChainStub):
    """ChainStub with some quotes' QuoteRegistry.priceUsd not ok (a drained pool: the reason a canary is dropped)."""

    def __init__(self, unpriced=(), **kw):
        super().__init__(**kw)
        self.unpriced = {vb.lo(q) for q in unpriced}

    def call(self, method, params, cache=True):
        if method == "eth_call" and params[0]["data"].startswith(vb.selector("priceUsd(address)")) and \
                "0x" + params[0]["data"][-40:] in self.unpriced:
            return "0x" + vb.abicodec.encode([("elem", "uint256")] * 2 + [("elem", "bool")], [0, 0, False]).hex()
        return super().call(method, params, cache)


def deploy_tool():
    from importlib.machinery import SourceFileLoader
    from importlib.util import module_from_spec, spec_from_loader
    ld = SourceFileLoader("p9d_vb", os.path.join(os.path.dirname(os.path.dirname(HERE)), "tools", "portal9-deploy"))
    m = module_from_spec(spec_from_loader("p9d_vb", ld))
    ld.exec_module(m)
    return m


@unittest.skipUnless(HAS_BUILD, "no build in contracts-portal9/out (forge build script)")
class T1DropWithoutShift(unittest.TestCase):
    """Run A21 (T1, Andrew's round 7): after `canary-manifest --drop`, no batch's nonce moves; the dropped canary's
    nonce is a Safe rejection that anchors and verifies; the superseded claims file verifies at NO nonce; the fund
    batch verifies at its own nonce only, and still does when the dropped quote has no live price (before run A21
    `check_fund` refused after a drop); the rebuilt claims verifies at the claims nonce."""

    @classmethod
    def setUpClass(cls):
        cls.pd = deploy_tool()
        cls.idx = vb.abi_index()
        cls.man0 = load(os.path.join(DEPLOY, "portal9-canary-manifest.anvil.json"))

    def setUp(self):
        self.addCleanup(vb.use_manifest, None)

    def dropped(self, name):
        """A temp deploy folder: the anvil config (as the rehearsal fills it), the committed canary, fund and claims
        batches, and the manifest after `--drop name` with its rebuilt claims and rejection files."""
        d = tempfile.mkdtemp()
        cp = os.path.join(d, "portal9-deploy-config.anvil.json")
        with open(cp, "w") as f:
            json.dump(cfg(), f)
        for c in self.man0["canaries"] + [self.man0["fund"], self.man0["claims"]]:
            with open(os.path.join(DEPLOY, c["file"]), "rb") as f, open(os.path.join(d, c["file"]), "wb") as g:
                g.write(f.read())
        claims_path = os.path.join(d, self.man0["claims"]["file"])
        g = next(c for c in self.man0["canaries"] if c["name"] == name)
        out, rebuilt, rej = self.pd.drop_canary(self.man0, name, "priceUsd not ok; M dropped it", load(claims_path),
                                                g["safeTxNonce"], vb.file_sha256(claims_path), cfg()["addresses"]["safe"],
                                                vb.file_sha256(PREDICTED))
        for fn, obj in ((out["claims"]["file"], rebuilt), (out["rejections"][-1]["file"], rej),
                        ("portal9-canary-manifest.anvil.json", out)):
            with open(os.path.join(d, fn), "w") as f:
                json.dump(obj, f, indent=2)
        vb.use_manifest(os.path.join(d, "portal9-canary-manifest.anvil.json"))
        return d, cp, out, claims_path

    def test_T1_every_position(self):
        names = [c["name"] for c in self.man0["canaries"]]
        self.assertEqual(len(names), 7)
        for name in names:
            d, cp, man, old_claims = self.dropped(name)
            rej = os.path.join(d, man["rejections"][-1]["file"])
            nonce = man["rejections"][-1]["safeTxNonce"]
            self.assertEqual(nonce, next(c["safeTxNonce"] for c in self.man0["canaries"] if c["name"] == name))
            fund = os.path.join(d, man["fund"]["file"])
            for n in range(0, 21):  # the old claims file at no nonce; the fund at its own only; the rejection likewise
                with self.assertRaisesRegex(vb.Refused, "SUPERSEDED"):
                    vb.require_manifest_nonce(old_claims, load(old_claims), n)
                if n != man["fund"]["safeTxNonce"]:
                    with self.assertRaisesRegex(vb.Refused, "verifies only at its own nonce"):
                        vb.require_manifest_nonce(fund, load(fund), n)
                if n != nonce:
                    with self.assertRaisesRegex(vb.Refused, "verifies only at its own nonce"):
                        vb.require_manifest_nonce(rej, load(rej), n)
            self.assertEqual(vb.require_manifest_nonce(fund, load(fund), 10), 10)
            self.assertEqual(man["fund"]["safeTxNonce"], 10)
            self.assertEqual((man["dexFactory"]["safeTxNonce"], man["priceVenue"]["safeTxNonce"]), (13, 14))
            # the rebuilt claims (at 11) and the fund (with the dropped quote's price gone) pass their checks
            quote = next(c["quote"] for c in self.man0["canaries"] if c["name"] == name)
            chain = UnpricedChain(unpriced=[quote])
            rebuilt = os.path.join(d, man["claims"]["file"])
            self.assertEqual(vb.require_manifest_nonce(rebuilt, load(rebuilt), 11), 11)
            self.assertEqual(vb.check_arguments(load(rebuilt), cfg(), load(PREDICTED), self.idx, chain), "claims")
            vb.require_manifest_nonce(fund, load(fund), 10)
            self.assertEqual(vb.check_arguments(load(fund), cfg(), load(PREDICTED), self.idx, chain), "fund", name)
            self.assertEqual(vb.check_arguments(load(rej), cfg(), load(PREDICTED), self.idx, None), "rejection")
            with self.assertRaisesRegex(vb.Refused, "dropped in the canary manifest"):
                vb.check_arguments(load(os.path.join(DEPLOY, g_file(self.man0, name))), cfg(), load(PREDICTED),
                                   self.idx, chain)

    def test_T1_the_rejection_and_the_fund_anchor_and_verify_end_to_end(self):
        d, cp, man, old_claims = self.dropped("EURC")
        chain = UnpricedChain(unpriced=[cfg()["quotes"]["EURC"]["address"]], nonce=4)
        saved = vb.make_rpc
        vb.make_rpc = lambda url, rehearsal=False: chain
        self.addCleanup(setattr, vb, "make_rpc", saved)
        rej, fund, sheet = (os.path.join(d, man["rejections"][0]["file"]), os.path.join(d, man["fund"]["file"]),
                            os.path.join(d, "anchors.json"))
        run = Checks.run_main
        code, out = run(self, "anchors", "--bundle", rej, "--nonce", "4", "--config", cp, "--predicted", PREDICTED,
                        "--out", sheet, "--rpc-url", arc())
        self.assertEqual(code, 0, out)
        row = load(sheet)["anchors"][0]
        safe = cfg()["addresses"]["safe"]
        want = vb.safe_tx_hash(dict(to=safe, value=0, data="0x", operation=0, safeTxGas=0, baseGas=0, gasPrice=0,
                                    gasToken=vb.ZERO, refundReceiver=vb.ZERO), 4, safe, 5042)
        self.assertEqual((row["to"].lower(), row["operation"], row["safeTxHash"]), (safe.lower(), 0, want))
        proposed = os.path.join(d, "proposed.json")  # what the Safe UI's Reject proposes at nonce 4
        with open(proposed, "w") as f:
            json.dump({"to": safe, "value": "0", "data": "0x", "operation": 0, "safeTxGas": "0", "baseGas": "0",
                       "gasPrice": "0", "gasToken": vb.ZERO, "refundReceiver": vb.ZERO, "nonce": 4, "safeTxHash": want}, f)
        code, out = run(self, "verify", "--bundle", rej, "--nonce", "4", "--config", cp, "--predicted", PREDICTED,
                        "--anchors", sheet, "--safe-tx", proposed, "--rpc-url", arc())
        self.assertEqual(code, 0, out)
        self.assertIn("Portal9 verify-batch PASSED", out)
        code, out = run(self, "verify", "--bundle", rej, "--nonce", "5", "--config", cp, "--predicted", PREDICTED,
                        "--anchors", sheet, "--rpc-url", arc())
        self.assertEqual(code, 1, out)
        code, out = run(self, "anchors", "--bundle", fund, "--nonce", "10", "--config", cp, "--predicted", PREDICTED,
                        "--out", sheet, "--rpc-url", arc())
        self.assertEqual(code, 0, out)
        self.assertIn("not bounded live", out)
        code, out = run(self, "verify", "--bundle", fund, "--nonce", "10", "--config", cp, "--predicted", PREDICTED,
                        "--anchors", sheet, "--rpc-url", arc())
        self.assertEqual(code, 0, out)
        for n in ("9", "11"):  # the old fund batch can never execute at the claims nonce (Andrew's case)
            code, out = run(self, "verify", "--bundle", fund, "--nonce", n, "--config", cp, "--predicted", PREDICTED,
                            "--anchors", sheet, "--rpc-url", arc())
            self.assertEqual(code, 1, out)
            self.assertIn("verifies only at its own nonce", out)
        code, out = run(self, "verify", "--bundle", old_claims, "--nonce", "11", "--config", cp, "--predicted",
                        PREDICTED, "--anchors", sheet, "--rpc-url", arc())
        self.assertEqual(code, 1, out)
        self.assertIn("SUPERSEDED", out)
        f = load(fund)  # a fund batch that is not the build's: the dropped share cannot be bounded
        f["transactions"][1]["data"] = f["transactions"][1]["data"][:-2] + "ff"
        with open(fund, "w") as g:
            json.dump(f, g)
        code, out = run(self, "anchors", "--bundle", fund, "--nonce", "10", "--config", cp, "--predicted", PREDICTED,
                        "--out", sheet, "--rpc-url", arc())
        self.assertEqual(code, 1, out)
        self.assertIn("not the one the build wrote", out)

    def test_T1_a_rejection_is_exactly_the_safe_uis_reject(self):
        d, cp, man, _ = self.dropped("XAUM")
        rej = load(os.path.join(d, man["rejections"][0]["file"]))
        for bad in ({"value": "1"}, {"data": "0x00"}, {"to": "0x" + "11" * 20}):
            b = copy.deepcopy(rej)
            b["transactions"][0].update(bad)
            with self.assertRaisesRegex(vb.Refused, "exactly one transaction to the Safe itself"):
                vb.check_arguments(b, cfg(), load(PREDICTED), self.idx, None)
        b = copy.deepcopy(rej)
        b["transactions"].append(dict(rej["transactions"][0]))
        with self.assertRaisesRegex(vb.Refused, "exactly one transaction"):
            vb.check_targets(b, cfg(), load(PREDICTED))
        b = copy.deepcopy(rej)
        b["meta"]["name"] = b["meta"]["name"].replace("nonce 6", "nonce 7")
        with self.assertRaisesRegex(vb.Refused, "not the manifest's rejection nonce"):
            vb.check_arguments(b, cfg(), load(PREDICTED), self.idx, None)
        b["meta"]["name"] = b["meta"]["name"].replace("XAUM", "USDC")
        with self.assertRaisesRegex(vb.Refused, "does not list USDC as dropped"):
            vb.check_arguments(b, cfg(), load(PREDICTED), self.idx, None)
        lines, tx = vb.check_batch(rej, cfg(), self.idx, {}, vb.multisend_call_only())
        self.assertEqual((tx["to"], tx["data"], tx["operation"]), (rej["transactions"][0]["to"], "0x", 0))


@unittest.skipUnless(HAS_BUILD, "no build in contracts-portal9/out (forge build script)")
class R1VenueStepNonce(unittest.TestCase):
    """Run A21 (R1): 12.11b's venue batch is planned in the canary manifest (`priceVenue`): with the manifest beside the
    config, it anchors and verifies at `priceVenue.safeTxNonce` only; without a manifest (a later, unplanned venue
    batch, runbook 6.7 after deploy) any nonce, as before."""

    def test_R1_the_venue_batch_at_the_manifests_nonce_only(self):
        import venues
        self.addCleanup(vb.use_manifest, None)
        man = load(os.path.join(DEPLOY, "portal9-canary-manifest.anvil.json"))
        d = tempfile.mkdtemp()
        path = os.path.join(d, man["priceVenue"]["file"])
        b, _ = venues.build(cfg(), load(PREDICTED), man["priceVenue"]["factory"], venues.APPROVE, PREDICTED)
        with open(path, "w") as f:
            json.dump(b, f)
        with open(os.path.join(d, "portal9-canary-manifest.anvil.json"), "w") as f:
            json.dump(man, f)
        self.assertIsNone(vb.require_manifest_nonce(path, b, 3))  # no manifest in use: unplanned
        vb.use_manifest(os.path.join(d, "portal9-canary-manifest.anvil.json"))
        self.assertEqual(man["priceVenue"]["safeTxNonce"], 14)
        self.assertEqual(vb.require_manifest_nonce(path, b, 14), 14)
        for n in (13, 15):
            with self.assertRaisesRegex(vb.Refused, "planned at Safe tx nonce 14"):
                vb.require_manifest_nonce(path, b, n)


def g_file(man, name):
    return next(c["file"] for c in man["canaries"] if c["name"] == name)


class Loopback(unittest.TestCase):
    """Re-audit RA-T-3: verify_batch reads the chain from a loopback node only with a rehearsal config."""

    def test_RA_T_3_loopback_only_with_standins(self):
        with self.assertRaisesRegex(vb.RpcError, "_standIns"):
            vb.make_rpc("http://127.0.0.1:8545")
        prod = cfg()
        del prod["_standIns"]
        with self.assertRaisesRegex(vb.RpcError, "_standIns"):
            vb.make_rpc("http://127.0.0.1:8545", vb.is_rehearsal(prod))
        self.assertTrue(vb.is_rehearsal(cfg()))
        vb.make_rpc("http://127.0.0.1:8545", vb.is_rehearsal(cfg()))  # the rehearsal reads its fork
        d = tempfile.mkdtemp()
        cp = os.path.join(d, "config.json")
        with open(cp, "w") as f:
            json.dump(prod, f)
        out = io.StringIO()
        with contextlib.redirect_stdout(out), no_network():
            code = vb.main(["verify", "--bundle", CANARY, "--nonce", "0", "--config", cp, "--predicted", PREDICTED,
                            "--anchors", CANARY, "--rpc-url", "http://127.0.0.1:8545"])
        self.assertEqual(code, 1)
        self.assertIn("_standIns", out.getvalue())


def unfilled_signers():
    """Round 10 (F1): the committed config with its Safe owners and threshold null, as before the team filled them
    (2026-11-09, 3624e381); the committed file itself now names them."""
    c = load(os.path.join(DEPLOY, "portal9-deploy-config.json"))
    c["addresses"]["safeOwners"] = c["addresses"]["safeThreshold"] = None
    return c


class Signers(unittest.TestCase):
    def test_refuses_while_owners_or_threshold_are_null(self):
        committed = unfilled_signers()  # name kept for the audit index; round 10 (F1)
        self.assertIsNone(committed["addresses"]["safeOwners"])
        self.assertIsNone(committed["addresses"]["safeThreshold"])
        with self.assertRaisesRegex(vb.Refused, "are null"):
            vb.expected_signers(committed)
        for owners, t in ((OWNERS, 1), (OWNERS, 3), ([OWNERS[0], OWNERS[0]], 2), (["0x12"], 2), ([], 2)):
            with self.assertRaises(vb.Refused):
                vb.expected_signers(cfg(owners, t))
        self.assertEqual(vb.expected_signers(cfg()), (sorted(OWNERS), 2))

    def test_main_refuses_on_the_committed_config(self):
        """Name kept for the audit index. Round 10 (F1): the committed config names its owners since 2026-11-09, so the
        null case runs on `unfilled_signers()`, passed as --config."""
        d = tempfile.mkdtemp()
        path = os.path.join(d, "portal9-deploy-config.json")
        with open(path, "w", newline="") as f:
            json.dump(unfilled_signers(), f, indent=2)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(vb.main(["verify", "--bundle", CANARY, "--nonce", "0", "--anchors", CANARY,
                                      "--config", path]), 1)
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


class T2ConfigPinned(unittest.TestCase):
    """Run A21 (T2, Andrew's round 7): anchors and verify take every argument from --config, so a --config whose quote
    address or decimals differ from the committed config's is refused, and each anchor row records the config's
    sha256, which every signer's verify must reproduce."""

    def write(self, c):
        d = tempfile.mkdtemp()
        p = os.path.join(d, "config.json")
        with open(p, "w") as f:
            json.dump(c, f)
        return p

    def test_T2_swapped_address_or_decimals(self):
        self.assertEqual(vb.config_identity(cfg(), self.write(cfg())), vb.file_sha256(self.write(cfg())))
        for q, k, v, want in (("EURC", "address", "0x" + "a7" * 20, "quotes.EURC.address 0xa7"),
                              ("cirBTC", "decimals", 18, "quotes.cirBTC.decimals 18 is not the committed 8"),
                              ("USDC", "decimals", "6", "quotes.USDC.decimals '6' is not the committed 6")):
            c = cfg()
            c["quotes"][q][k] = v
            with self.assertRaisesRegex(vb.Refused, want):
                vb.config_identity(c, self.write(c))
            code, out = Checks.run_main(self, "anchors", "--bundle", CONFIGURE, "--nonce", "0", "--config",
                                        self.write(c), "--predicted", PREDICTED, "--out",
                                        os.path.join(tempfile.mkdtemp(), "s.json"))
            self.assertEqual(code, 1, out)
            self.assertIn("its quotes are not the committed deploy config's", out)

    def test_T2_the_anchor_row_records_the_config_and_verify_reproduces_it(self):
        saved = vb.make_rpc
        chain = ChainStub()
        vb.make_rpc = lambda url, rehearsal=False: chain
        self.addCleanup(setattr, vb, "make_rpc", saved)
        cp = self.write(cfg())
        sheet = os.path.join(tempfile.mkdtemp(), "anchors.json")
        code, out = Checks.run_main(self, "anchors", "--bundle", CONFIGURE, "--nonce", "0", "--config", cp,
                                    "--predicted", PREDICTED, "--out", sheet)
        self.assertEqual(code, 0, out)
        self.assertEqual(load(sheet)["anchors"][0]["configSha256"], vb.file_sha256(cp))
        code, out = Checks.run_main(self, "verify", "--bundle", CONFIGURE, "--nonce", "0", "--config", cp,
                                    "--predicted", PREDICTED, "--anchors", sheet, "--rpc-url", arc())
        self.assertEqual(code, 0, out)
        self.assertIn(f"--config sha256 {vb.file_sha256(cp)}", out)
        other = cfg()
        other["measuredAtBlock"] += 1  # the same quotes, another file: not the config the sheet was made from
        code, out = Checks.run_main(self, "verify", "--bundle", CONFIGURE, "--nonce", "0", "--config", self.write(other),
                                    "--predicted", PREDICTED, "--anchors", sheet, "--rpc-url", arc())
        self.assertEqual(code, 1, out)
        self.assertIn("the anchor sheet's row was made from another config", out)
