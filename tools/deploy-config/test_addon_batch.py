"""Run D3 (T3): addon_batch.py and verify_batch.py's `addon-<op>` kinds: every rule refused in the tool first, every batch
re-derived, anchored and bound to its config, and nothing before 12.11b. Offline: every chain read is a fake node."""
import contextlib
import copy
import io
import json
import shutil
import os
import tempfile
import types
import unittest

import addon_batch as ab
import arc_constants as ac
import rpc as rpc_mod
import verify_batch as vb

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
DEPLOY = os.path.join(REPO, "docs", "portal9", "deploy")
PREDICTED = os.path.join(DEPLOY, "portal9-predicted-addresses.anvil.json")
HAS_BUILD = os.path.isdir(vb.OUT) and os.path.isdir(ac.ADDON_OUT)
USDC = ac.USDC.lower()
WETH = "0x128cc466b61f542da60c70e3aa11c10e19b84edb"
NEW = "0x3f675e9e318ee1aa75bee5e306b2eeb4ba02d777"  # above USDC? it sorts below: see key()
HI_ASSET = "0x7777777777777777777777777777777777777777"  # above USDC
P8_HOOK, P7_HOOK = "0xc3d66c7099fc9f12fdb918950a97a6f45c1920cc", "0xfda9f51656633d93055047c3cf91e43e5e572044"
# Round 8 (C4): a nameable hook has no swap callback; 0x2800 is BEFORE_INITIALIZE | BEFORE_ADD_LIQUIDITY.
PLAIN_HOOK = "0x" + "bb" * 18 + "2800"
GATE_HOOK = "0xbb4938c7a7091889dec5e6ead7b65c8fc00560c0"  # the real hook, bits 0x20c0: both swap callbacks
TAX_HOOK = "0x" + "ab" * 18 + "e8ec"  # bits 0x28ec
DELTA_HOOK = "0x" + "ab" * 18 + "0008"
NOW = 1_800_000_000
PRICE = 2_000 * 10 ** 18


def read(path):
    with open(path) as f:
        return f.read()


def key(asset=WETH, hooks=vb.ZERO, fee=2500, spacing=25):
    c0, c1 = sorted([asset, USDC], key=lambda a: int(a, 16))
    return {"currency0": c0, "currency1": c1, "fee": fee, "tickSpacing": spacing, "hooks": hooks}


def feed_block(**kw):
    f = {"key": key(), "minSpacing": ab.DEFAULT_MIN_SPACING_S, "maxAge": ab.DEFAULT_MAX_AGE_S,
         "minSamples": ab.DEFAULT_MIN_SAMPLES, "minLiquidity": "1000"}
    f.update(kw)
    return f


def config():
    with open(os.path.join(DEPLOY, "portal9-deploy-config.anvil.json")) as f:
        c = json.load(f)
    with open(PREDICTED) as f:
        c["addresses"]["safe"] = json.load(f)["safe"]
    c["addresses"]["safeOwners"] = ["0x" + "a1" * 20, "0x" + "a2" * 20]
    c["addresses"]["safeThreshold"] = 2
    c["addon"] = {
        "keeper": c["addresses"]["keeper"],
        "keepers": {c["addresses"]["keeper"]: True, "0x" + "e1" * 20: True, "0x" + "e2" * 20: False},
        "namedHooks": {PLAIN_HOOK: True, P8_HOOK: True, P7_HOOK: False, DELTA_HOOK: True, TAX_HOOK: True, GATE_HOOK: True},
        "assets": {"WETH": {"feed": feed_block(), "band": {"lo": PRICE, "hi": PRICE * ab.BAND_CEILING_HOOKLESS}},
                   "NEW": {"address": HI_ASSET, "price": {"priceUsd1e18": str(PRICE), "expiry": NOW + 86_400}}},
    }
    return c


def predicted():
    with open(PREDICTED) as f:
        return json.load(f)


POST_DEPLOY_VENUE = "0x7f83235643181e440433400a027618cd50879751"


def signed_off_manifest(path, cfg, nonce_after=15, record=True):
    """Round 8 (T9, T11): a canary manifest of this deploy (the config's chain and Safe, 12.11b's pinned venue) and, with
    `record`, the 12.13 sign-off beside it, as every add-on gate now requires."""
    import acceptance  # noqa: E402
    man = {"chainId": cfg["chainId"], "safe": cfg["addresses"]["safe"], "skipped": [], "dropped": [],
           "priceVenue": {"nonceAfter": nonce_after, "safeTxNonce": nonce_after - 1,
                          "factory": "0x7F83235643181E440433400a027618Cd50879751", "venueKind": "AERO_LITE_TWAP"}}
    with open(path, "w") as f:
        json.dump(man, f)
    if record:
        with open(acceptance.record_path(path), "w") as f:
            json.dump(acceptance.make_record(man, path, nonce_after, 1, "test", "test", today="2026-11-06"), f)
    return man


LINE_INDEX = {}
HEAD = 30_000_000  # the fake chain's head block


class Node:
    """The reads an add-on batch makes."""

    def __init__(self, cfg, nonce=20, paused=False, price=(0, 0), named=(), launch_hook=None, chain_key=None, reverts=False,
                 baseline=None, head=HEAD):
        self.cfg, self.nonce, self.paused, self.price, self.named = cfg, nonce, paused, price, {vb.lo(x) for x in named}
        # round 8 (C2): the feed's baseline, the last price set; by default the live price, set before the head's block
        self.baseline, self.head = baseline if baseline is not None else (price[0], head - 10 if price[0] else 0), head
        self.launch_hook, self.chain_key, self.reverts = launch_hook, chain_key, reverts
        self.calls = []
        self.line = predicted()["line"]

    def call(self, method, params, cache=True):
        self.calls.append((method, params))
        if method == "eth_chainId":
            return hex(5042)
        if method == "eth_getBlockByNumber":
            return {"timestamp": hex(NOW), "number": hex(self.head)}
        if method == "eth_getCode":
            if vb.lo(params[0]) == vb.lo(vb.multisend_call_only()):
                return "0x" + "00"
            return "0x60"
        assert method == "eth_call", method
        p = params[0]
        s, arg = p["data"][:10], p["data"][10:]
        if p.get("from"):
            if self.reverts:
                raise rpc_mod.RpcError('{"code": 3, "message": "execution reverted"}')
            return "0x"
        w = lambda *v: "0x" + "".join(format(int(x, 16) if isinstance(x, str) else int(x), "064x") for x in v)  # noqa: E731
        if s == vb.selector("nonce()"):
            return w(self.nonce)
        if s == vb.selector("getThreshold()"):
            return w(2)
        if s == vb.selector("getOwners()"):
            return "0x" + vb.abicodec.encode([("array", ("elem", "address"), None)],
                                             [self.cfg["addresses"]["safeOwners"]]).hex()
        if s == vb.selector("launchesPaused()"):
            return w(1 if self.paused else 0)
        if s == vb.selector("priceVenues(address)"):  # round 8 (T9): 12.11b approved the post-deploy venue
            ok = "0x" + arg[24:64] == POST_DEPLOY_VENUE and not getattr(self, "venue_rejected", False)
            return "0x" + format(1 if ok else 0, "064x") + (vb.b32("AERO_LITE_TWAP")[2:] if ok else "00" * 32)
        if s == vb.selector("priceOf(address)"):
            return w(*self.price)
        if s == vb.selector("baselineOf(address)"):
            return w(*self.baseline)
        if s == vb.selector("maxExpirySpan()"):
            return w(604_800)
        if s == vb.selector("isNamedHook(address)"):
            return w(1 if "0x" + arg[24:64] in self.named else 0)
        if s == vb.selector("launches(address)"):
            return w(self.launch_hook or 0, 0, 0, 0, 0, 0, 0, 0, 0)
        if s == vb.selector("keyOf(address)"):
            k = self.chain_key
            if not k:
                return w(0, 0, 0, 0, 0)
            return w(k["currency0"], k["currency1"], k["fee"], k["tickSpacing"], k["hooks"])
        raise AssertionError(f"unexpected read {s}")


@unittest.skipUnless(HAS_BUILD, "needs both forge builds")
class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sigs = vb.sig_index(ab.abi_index())

    def derive(self, op, subject, cfg=None, rpc=None):
        return ab.expected_call(cfg or config(), predicted(), self.sigs, op, subject, rpc, out=io.StringIO())

    def refused(self, want, op, subject, cfg=None, rpc=None):
        with self.assertRaisesRegex(vb.Refused, want):
            self.derive(op, subject, cfg, rpc)


class Constants(Base):
    def test_the_proposed_defaults_and_the_ceilings_are_visible(self):
        self.assertEqual((ab.DEFAULT_MIN_SPACING_S, ab.DEFAULT_MAX_AGE_S, ab.DEFAULT_MIN_SAMPLES, ab.DEFAULT_WINDOW_S),
                         (30, 150, 15, 600))
        self.assertEqual(ab.feed_param_problems(feed_block()), [])
        src = read(os.path.join(HERE, "addon_batch.py"))
        self.assertIn("M DECIDED THESE, 2026-11-02", src)
        # M, 2026-11-02 (DR-C-115): hi / lo at most 4 on a hookless key and 2 on a hooked one, as exact values: a test built
        # from the constants alone would pass at any ceiling.
        self.assertEqual((ab.BAND_CEILING_HOOKLESS, ab.BAND_CEILING_HOOKED), (4, 2))

    def test_the_tools_bounds_are_the_recorders(self):
        src = read(os.path.join(REPO, "contracts-portal9-addon", "src", "ArgusV6V4PriceRecorder.sol"))
        self.assertIn(f"MAX_MIN_SPACING = {ab.MAX_MIN_SPACING_S:_}", src)
        self.assertIn(f"MAX_AGE_SPACINGS = {ab.MAX_AGE_SPACINGS}", src)
        self.assertIn(f"CARDINALITY = {ab.MAX_MIN_SAMPLES + 1}", src)
        src = read(os.path.join(REPO, "contracts-portal9-addon", "src", "ArgusV6V4RecordedTwapReader.sol"))
        self.assertIn(f"MIN_WINDOW = {ab.MIN_WINDOW_S}", src)
        src = read(os.path.join(REPO, "contracts-portal9-addon", "src", "ArgusV6SafePriceFeed.sol"))
        self.assertIn(f"MAX_CHANGE_BPS = {ab.MAX_CHANGE_BPS:_}", src)

    def test_the_hook_bits_are_the_lines(self):
        src = read(os.path.join(REPO, "contracts-portal9", "script", "HookSaltMiner.sol"))
        self.assertIn(hex(ab.TAX_HOOK_BITS).upper().replace("0X", "0x"), src.replace("0x28ec", "0x28EC"))


class Reader(Base):
    def test_the_two_new_kinds_only(self):
        c = config()
        for kind, key_ in (("V4_RECORDED_TWAP", "RECORDER"), ("SAFE_SET_PRICE", "SAFE_FEED")):
            to, data = self.derive("set-reader", kind, c)
            self.assertEqual(to, predicted()["line"]["QuoteRegistry"])
            want = vb.calldata(self.sigs, "setPriceReader(bytes32,address)",
                               [vb.b32(kind), vb.lo(ac.known_venue_by_key(key_, c)["readerAddress"])])
            self.assertEqual(data, want)
        self.refused("the add-on's two kinds only", "set-reader", "UNI_V3_TWAP")
        self.refused("the add-on's two kinds only", "set-reader", "AERO_LITE_TWAP")


class Keeper(Base):
    def test_a_dedicated_keeper_is_what_production_switches_on(self):
        """M, 2026-11-02 (DR-C-115): the feeding key is dedicated. D3's rule accepted only addresses.keeper, the crank wallet."""
        c = config()
        dedicated = "0x" + "e1" * 20
        c["addon"]["keeper"] = dedicated
        self.assertEqual(self.derive("keeper", dedicated, c)[1], vb.calldata(self.sigs, ab.ADDON_SIGS["keeper"], [dedicated, True]))
        del c["_standIns"]  # production's shape: the rule alone, since no production predicted file exists to derive from
        self.assertIsNone(ab.addon_keeper_problem(c, dedicated, dedicated))
        crank = vb.lo(c["addresses"]["keeper"])
        c["addon"]["keeper"] = crank
        self.assertIn("is the crank wallet", ab.addon_keeper_problem(c, crank, crank))
        for role in ("safe", "deployer", "canaryTrader"):
            actor = vb.lo(c["addresses"][role])
            c["addon"]["keeper"] = actor
            self.assertIn(f"addon.keeper is addresses.{role}", ab.addon_keeper_problem(c, actor, actor))
        c["addon"].pop("keeper")
        self.assertIn("the add-on's keeper is addon.keeper", ab.addon_keeper_problem(c, dedicated, dedicated))

    def test_a_rehearsal_may_name_its_one_stand_in(self):
        c = config()
        self.assertIn("_standIns", c)
        crank = c["addresses"]["keeper"]
        self.assertEqual(self.derive("keeper", crank, c)[1], vb.calldata(self.sigs, ab.ADDON_SIGS["keeper"], [vb.lo(crank), True]))

    def test_on_only_for_the_configs_keeper_off_for_any(self):
        c = config()
        k = c["addresses"]["keeper"]
        self.assertEqual(self.derive("keeper", k, c)[1], vb.calldata(self.sigs, ab.ADDON_SIGS["keeper"], [vb.lo(k), True]))
        self.refused("the add-on's keeper is addon.keeper", "keeper", "0x" + "e1" * 20, c)
        self.assertEqual(self.derive("keeper", "0x" + "e2" * 20, c)[1],
                         vb.calldata(self.sigs, ab.ADDON_SIGS["keeper"], ["0x" + "e2" * 20, False]))
        self.refused("no true / false", "keeper", "0x" + "e3" * 20, c)
        c["addon"]["keepers"][k] = 1
        self.refused("no true / false", "keeper", k, c)


class NamedHook(Base):
    def test_a_plain_hook_may_be_named(self):
        with contextlib.redirect_stdout(io.StringIO()):
            to = self.derive("named-hook", PLAIN_HOOK, None, Node(config()))[0]
        self.assertEqual(to, ac.known_venue_by_key("RECORDER", config())["factory"])

    def test_R8_C4_a_swap_callback_or_no_code_is_never_named(self):
        self.refused("swap callback", "named-hook", GATE_HOOK, None, Node(config()))
        for bits in ("0080", "0040"):  # BEFORE_SWAP alone, AFTER_SWAP alone
            h = "0x" + "bb" * 18 + bits
            c = config()
            c["addon"]["namedHooks"][h] = True
            self.refused("HookGatesSwaps", "named-hook", h, c, Node(c))
        self.refused("pass --rpc-url", "named-hook", PLAIN_HOOK)
        n = Node(config())
        real = n.call
        n.call = lambda m, p, cache=True: "0x" if m == "eth_getCode" else real(m, p, cache)
        self.refused("HookHasNoCode", "named-hook", PLAIN_HOOK, None, n)
        c = config()
        c["addon"]["namedHooks"][GATE_HOOK] = False
        self.derive("named-hook", GATE_HOOK, c)  # un-naming needs neither

    def test_portal_7_and_8_are_m1_only_and_no_return_delta_hook_is_named(self):
        self.refused("Portal 8 tokens are M1 only", "named-hook", P8_HOOK)
        self.refused("return-delta flag", "named-hook", DELTA_HOOK)
        self.refused("a Portal 9 TaxHook is never named", "named-hook", TAX_HOOK)

    def test_un_naming_is_always_allowed(self):
        self.derive("named-hook", P7_HOOK)  # false in the config
        self.refused("no true / false", "named-hook", "0x" + "cc" * 20)


class FeedParams(Base):
    def bad(self, want, **kw):
        c = config()
        c["addon"]["assets"]["WETH"]["feed"].update(kw)
        for op in ("add-feed", "set-feed-params"):
            self.refused(want, op, "WETH", c)

    def good(self, **kw):
        c = config()
        c["addon"]["assets"]["WETH"]["feed"].update(kw)
        self.derive("add-feed", "WETH", c)
        self.derive("set-feed-params", "WETH", c)

    def test_each_bound_and_its_edge(self):
        self.bad("minSpacing 0 is not in", minSpacing=0, maxAge=0)
        self.good(minSpacing=3600, maxAge=3600, minSamples=1)
        self.bad("minSpacing 3601 is not in", minSpacing=3601, maxAge=3601)
        self.bad("maxAge 29 is not in", maxAge=29)
        self.good(maxAge=30)
        self.good(maxAge=300)
        self.bad("maxAge 301 is not in", maxAge=301)
        self.bad("minSamples 0 is not in", minSamples=0)
        self.good(minSamples=255)
        self.bad("minSamples 256 is not in", minSamples=256)
        self.bad("minLiquidity is 0", minLiquidity=0)
        self.bad("is not a uint128", minLiquidity=1 << 128)
        self.bad("is not a uint32", minSpacing="x")
        self.bad("is not a uint32", minSpacing=True)

    def test_window_too_thin_and_its_edge(self):
        self.good(minSpacing=30, minSamples=10)  # exactly 600
        self.bad("WindowTooThin; design §6.5: at least 10 samples", minSamples=9)
        self.bad("WindowTooThin; design §6.5: at least 25 samples", minSpacing=12, maxAge=60)  # D1's proof settings
        self.good(minSpacing=12, maxAge=60, minSamples=25)
        self.assertIn("under 600 s", ab.feed_param_problems(feed_block(), window=599)[0])
        self.assertEqual(ab.feed_param_problems(feed_block(), window=600), [])
        self.assertEqual(ab.feed_param_problems(feed_block(), window=900), [])  # the default 15 x 2 x 30 = 900
        self.assertTrue(ab.feed_param_problems(feed_block(), window=901))


class AddFeed(Base):
    def cfg(self, **kw):
        c = config()
        c["addon"]["assets"]["WETH"]["feed"]["key"].update(kw)
        return c

    def test_a_hookless_key_needs_no_chain_and_is_derived_exactly(self):
        c = config()
        to, data = self.derive("add-feed", "WETH", c)
        self.assertEqual(to, ac.known_venue_by_key("RECORDER", c)["factory"])
        self.assertEqual(data, vb.calldata(self.sigs, ab.ADDON_SIGS["add-feed"], [key(), WETH, 30, 150, 15, 1000]))

    def test_the_counter_and_the_order(self):
        self.refused("is not a currency of the key", "add-feed", "WETH", self.cfg(currency0="0x" + "11" * 20))
        self.refused("neither USDC nor native", "add-feed", "WETH",
                     self.cfg(currency0=WETH, currency1="0x" + "99" * 20))
        self.refused("not below", "add-feed", "WETH", self.cfg(currency0=USDC, currency1=WETH))
        self.derive("add-feed", "WETH", self.cfg(currency0=vb.ZERO, currency1=WETH))  # native counter

    def test_the_tick_spacing(self):
        self.refused("is not in \\[1, 32767\\]", "add-feed", "WETH", self.cfg(tickSpacing=0))
        self.refused("is not in \\[1, 32767\\]", "add-feed", "WETH", self.cfg(tickSpacing=32768))

    def test_portal_7_and_8_hooks_are_m1_only_even_with_the_chain(self):
        self.refused("Portal 8 tokens are M1 only", "add-feed", "WETH", self.cfg(hooks=P8_HOOK), Node(config()))
        self.refused("Portal 7 tokens are M1 only", "add-feed", "WETH", self.cfg(hooks=P7_HOOK), Node(config()))
        self.refused("return-delta flag", "add-feed", "WETH", self.cfg(hooks=DELTA_HOOK), Node(config()))

    def test_R8_C4_a_named_hook_on_a_dynamic_fee_key_or_with_a_swap_callback(self):
        c = self.cfg(hooks=PLAIN_HOOK)
        c["addon"]["assets"]["WETH"]["feed"]["key"]["fee"] = ab.DYNAMIC_FEE_FLAG
        self.refused("NamedHookDynamicFee", "add-feed", "WETH", c, Node(c, named=[PLAIN_HOOK]))
        self.refused("swap callback", "add-feed", "WETH", self.cfg(hooks=GATE_HOOK), Node(config(), named=[GATE_HOOK]))

    def test_a_hooked_key_reads_the_allowlist_on_chain(self):
        c = self.cfg(hooks=PLAIN_HOOK)
        self.refused("read on chain: pass --rpc-url", "add-feed", "WETH", c)
        self.refused("is not named on the recorder", "add-feed", "WETH", c, Node(c))
        self.derive("add-feed", "WETH", c, Node(c, named=[PLAIN_HOOK]))

    def test_a_tax_hook_must_be_the_launchs_own(self):
        c = self.cfg(hooks=TAX_HOOK)
        self.refused("is not the launch's own", "add-feed", "WETH", c, Node(c))
        self.refused("is not the launch's own", "add-feed", "WETH", c, Node(c, launch_hook="0x" + "ee" * 20, named=[TAX_HOOK]))
        self.derive("add-feed", "WETH", c, Node(c, launch_hook=TAX_HOOK))

    def test_the_asset_is_no_usdc_no_other_quotes_address(self):
        c = config()
        c["addon"]["assets"]["BAD"] = {"address": ac.USDC, "feed": feed_block()}
        self.refused("USDC and native are no asset", "add-feed", "BAD", c)
        c["addon"]["assets"]["BAD"]["address"] = vb.ZERO
        self.refused("USDC and native are no asset", "add-feed", "BAD", c)
        c["addon"]["assets"]["BAD"]["address"] = WETH
        self.refused("is the committed quote WETH", "add-feed", "BAD", c)
        c["addon"]["assets"]["BAD"]["address"] = "nope"
        self.refused("is not an address", "add-feed", "BAD", c)
        self.refused("addon.assets has no 'NONE'", "add-feed", "NONE", c)
        c["addon"]["assets"]["WETH"]["address"] = HI_ASSET
        self.refused("is not the committed quote's", "add-feed", "WETH", c)


class Band(Base):
    def cfg(self, lo, hi, hooks=vb.ZERO):
        c = config()
        c["addon"]["assets"]["WETH"]["band"] = {"lo": lo, "hi": hi}
        c["addon"]["assets"]["WETH"]["feed"]["key"]["hooks"] = hooks
        return c

    def test_the_hookless_ceiling_at_its_edge(self):
        n = ab.BAND_CEILING_HOOKLESS
        self.derive("set-band", "WETH", self.cfg(1000, 1000 * n))
        self.refused("above the hookless ceiling", "set-band", "WETH", self.cfg(1000, 1000 * n + 1))

    def test_the_hooked_ceiling_at_its_edge(self):
        n = ab.BAND_CEILING_HOOKED
        self.derive("set-band", "WETH", self.cfg(1000, 1000 * n, PLAIN_HOOK))
        self.refused("above the hooked ceiling", "set-band", "WETH", self.cfg(1000, 1000 * n + 1, PLAIN_HOOK))
        # What run D3 had proposed, and M did not take: a 3x band on a hooked key is refused, on a hookless key accepted.
        self.refused("above the hooked ceiling", "set-band", "WETH", self.cfg(1000, 3000, PLAIN_HOOK))
        self.derive("set-band", "WETH", self.cfg(1000, 3000))

    def test_setband_rules(self):
        self.refused("not 0 < lo < hi", "set-band", "WETH", self.cfg(0, 5))
        self.refused("not 0 < lo < hi", "set-band", "WETH", self.cfg(5, 5))
        self.refused("not 0 < lo < hi", "set-band", "WETH", self.cfg(6, 5))
        self.refused("is not a uint128", "set-band", "WETH", self.cfg(5, 1 << 128))

    def test_meaningless_band_is_refused(self):
        self.refused("above the hookless ceiling", "set-band", "WETH", self.cfg(1, (1 << 128) - 1))

    def test_the_ceiling_goes_by_the_chains_key(self):
        """A config that calls a hooked feed hookless, for the wider ceiling, is refused once the feed exists."""
        c = self.cfg(1000, 1000 * ab.BAND_CEILING_HOOKLESS)
        self.refused("the recorder's key", "set-band", "WETH", c, Node(c, chain_key=key(hooks=PLAIN_HOOK)))
        self.derive("set-band", "WETH", c, Node(c, chain_key=key()))
        self.derive("set-band", "WETH", c, Node(c))  # no feed yet: queued behind its add-feed

    def test_a_band_needs_its_feeds_key(self):
        c = config()
        del c["addon"]["assets"]["WETH"]["feed"]
        self.refused("are needed", "set-band", "WETH", c)
        c = self.cfg(1, 2)
        del c["addon"]["assets"]["WETH"]["feed"]["key"]
        self.refused("feed.key is missing", "set-band", "WETH", c)


class Price(Base):
    def cfg(self, **kw):
        c = config()
        c["addon"]["assets"]["NEW"]["price"].update(kw)
        return c

    def test_needs_the_chain(self):
        self.refused("read on chain: pass --rpc-url", "set-price", "NEW")

    def test_the_expiry_and_its_edges(self):
        for e, ok in ((NOW, False), (NOW + 1, True), (NOW + 604_800, True), (NOW + 604_801, False)):
            c = self.cfg(expiry=e)
            if ok:
                self.derive("set-price", "NEW", c, Node(c))
            else:
                self.refused("BadExpiry", "set-price", "NEW", c, Node(c))

    def test_the_price_bounds(self):
        c = self.cfg(priceUsd1e18=0)
        self.refused("BadPrice", "set-price", "NEW", c, Node(c))
        c = self.cfg(priceUsd1e18=1 << 192)
        self.refused("is not a uint192", "set-price", "NEW", c, Node(c))
        c = self.cfg(priceUsd1e18=(1 << 192) - 1)
        self.derive("set-price", "NEW", c, Node(c))

    def test_the_change_limit_and_its_edge(self):
        c = self.cfg(priceUsd1e18=1500)
        self.derive("set-price", "NEW", c, Node(c, price=(1000, 0)))  # exactly 50%
        c = self.cfg(priceUsd1e18=1501)
        self.refused("ChangeTooLarge", "set-price", "NEW", c, Node(c, price=(1000, 0)))
        c = self.cfg(priceUsd1e18=500)
        self.derive("set-price", "NEW", c, Node(c, price=(1000, 0)))
        c = self.cfg(priceUsd1e18=499)
        self.refused("ChangeTooLarge", "set-price", "NEW", c, Node(c, price=(1000, 0)))
        c = self.cfg(priceUsd1e18=10 ** 30)
        self.derive("set-price", "NEW", c, Node(c))  # a first price has no limit

    def test_R8_C2_the_limit_reads_the_baseline_kept_through_a_stop(self):
        """After stop-price (or clear-price) priceOf is 0, but the feed compares with baselineOf, which clearPrice keeps:
        the next correction is limited against the stopped price, never read as a first price."""
        stopped = dict(price=(0, 0), baseline=(1000, HEAD - 10))
        c = self.cfg(priceUsd1e18=9000)
        self.refused("ChangeTooLarge", "set-price", "NEW", c, Node(c, **stopped))
        c = self.cfg(priceUsd1e18=1500)
        self.derive("set-price", "NEW", c, Node(c, **stopped))
        c = self.cfg(priceUsd1e18=9000, overrideMaxChange=True)
        with contextlib.redirect_stdout(io.StringIO()):
            self.derive("set-price", "NEW", c, Node(c, **stopped))
        c = self.cfg(priceUsd1e18=10 ** 30)
        self.derive("set-price", "NEW", c, Node(c, price=(0, 0), baseline=(0, 0)))  # never priced: a first price

    def test_R8_C2_one_unflagged_change_per_block(self):
        """The feed refuses a second, different unflagged price in its baseline's block: a baseline set in the head block
        is refused here (wait one block); the same price, the flag, or an older baseline pass."""
        c = self.cfg(priceUsd1e18=1200)
        self.refused("OneChangePerBlock", "set-price", "NEW", c, Node(c, price=(1000, 0), baseline=(1000, HEAD)))
        self.derive("set-price", "NEW", c, Node(c, price=(1000, 0), baseline=(1000, HEAD - 1)))
        c = self.cfg(priceUsd1e18=1000)
        self.derive("set-price", "NEW", c, Node(c, price=(1000, 0), baseline=(1000, HEAD)))  # a new expiry only
        c = self.cfg(priceUsd1e18=1200, overrideMaxChange=True)
        with contextlib.redirect_stdout(io.StringIO()):
            self.derive("set-price", "NEW", c, Node(c, price=(1000, 0), baseline=(1000, HEAD)))

    def test_R8_C2_a_batch_holds_one_unflagged_change_per_asset(self):
        sig = ab.ADDON_SIGS["set-price"]
        feed = "0x" + "fe" * 20
        unflagged = (feed, vb.calldata(self.sigs, sig, [HI_ASSET, 1000, NOW + 60, False]))
        flagged = (feed, vb.calldata(self.sigs, sig, [HI_ASSET, 1200, NOW + 60, True]))
        other = (feed, vb.calldata(self.sigs, sig, [WETH, 1200, NOW + 60, False]))
        clear = (feed, vb.calldata(self.sigs, ab.ADDON_SIGS["clear-price"], [HI_ASSET]))
        self.assertIn("OneChangePerBlock", ab.batch_price_problem([unflagged, clear, unflagged], self.sigs))
        for ok in ([unflagged], [unflagged, flagged], [unflagged, other], [clear, unflagged], [flagged, flagged]):
            self.assertIsNone(ab.batch_price_problem(ok, self.sigs))

    def test_R8_C2_a_feed_without_baselineOf_is_refused(self):
        c = self.cfg(priceUsd1e18=1000)
        n = Node(c, price=(1000, 0))
        real = n.call

        def call(method, params, cache=True):
            if method == "eth_call" and params[0]["data"][:10] == vb.selector("baselineOf(address)"):
                return "0x"
            return real(method, params, cache)
        n.call = call
        self.refused("not the round 8 feed", "set-price", "NEW", c, n)

    def test_the_override_is_explicit_warned_and_in_the_calldata(self):
        c = self.cfg(priceUsd1e18=9000, overrideMaxChange=True)
        out = io.StringIO()
        to, data = ab.expected_call(c, predicted(), self.sigs, "set-price", "NEW", Node(c, price=(1000, 0)), out=out)
        self.assertIn("WARNING: set-price NEW carries overrideMaxChange", out.getvalue())
        self.assertIn("ChangeTooLarge", out.getvalue())
        self.assertEqual(data, vb.calldata(self.sigs, ab.ADDON_SIGS["set-price"], [HI_ASSET, 9000, NOW + 86_400, True]))
        self.assertEqual(to, ac.known_venue_by_key("SAFE_FEED", c)["factory"])
        c = self.cfg(overrideMaxChange="yes")
        self.refused("is not true / false", "set-price", "NEW", c, Node(c))
        c = self.cfg()
        out = io.StringIO()
        ab.expected_call(c, predicted(), self.sigs, "set-price", "NEW", Node(c), out=out)
        self.assertEqual(out.getvalue(), "")

    def test_clear_and_remove_are_named_in_the_config(self):
        self.refused("clearPrice is not true", "clear-price", "NEW")
        self.refused("removeFeed is not true", "remove-feed", "WETH")
        c = config()
        c["addon"]["assets"]["NEW"]["clearPrice"] = True
        c["addon"]["assets"]["WETH"]["removeFeed"] = True
        self.assertEqual(self.derive("clear-price", "NEW", c)[1], vb.calldata(self.sigs, ab.ADDON_SIGS["clear-price"], [HI_ASSET]))
        self.assertEqual(self.derive("remove-feed", "WETH", c)[1], vb.calldata(self.sigs, ab.ADDON_SIGS["remove-feed"], [WETH]))


class ConfigShape(Base):
    def test_no_addon_block(self):
        c = config()
        del c["addon"]
        self.refused("no `addon` block", "add-feed", "WETH", c)
        self.refused("no `addon` block", "keeper", "0x" + "e1" * 20, c)

    def test_an_unknown_op_is_refused(self):
        self.refused("unknown add-on op", "setOwner", "x")

    def test_missing_blocks(self):
        c = config()
        del c["addon"]["assets"]["WETH"]["feed"]
        self.refused("feed is missing", "add-feed", "WETH", c)
        del c["addon"]["assets"]["NEW"]["price"]
        self.refused("price is missing", "set-price", "NEW", c, Node(c))

    def test_a_config_for_a_kind_with_no_predicted_file(self):
        c = config()
        del c["_standIns"]
        if not os.path.exists(ac.ADDON_PREDICTED_FILES["production"]):
            self.refused("does not exist", "add-feed", "WETH", c)


class Gates(Base):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.d)
        self.man_path = os.path.join(self.d, "m.json")
        self.MAN = signed_off_manifest(self.man_path, config())

    def test_after_12_11b_offline(self):
        self.assertIn("no priceVenue.nonceAfter", ab.after_12_11b_problem(None, 99))
        self.assertIn("no priceVenue.nonceAfter", ab.after_12_11b_problem({"priceVenue": {}}, 99))
        self.assertIn("inside the deploy's plan", ab.after_12_11b_problem(self.MAN, 14, manifest_path=self.man_path))
        self.assertIsNone(ab.after_12_11b_problem(self.MAN, 15, manifest_path=self.man_path))
        self.assertIn("no 12.13 sign-off", ab.after_12_11b_problem(self.MAN, 15))  # round 8 (T9): no record, no add-on

    def test_after_12_11b_on_chain(self):
        c = config()
        p = predicted()
        safe = c["addresses"]["safe"]
        mp = self.man_path
        self.assertIn("12.11b has not executed", ab.after_12_11b_problem(self.MAN, 15, Node(c, nonce=14), p, safe, mp))
        self.assertIn("still paused", ab.after_12_11b_problem(self.MAN, 15, Node(c, nonce=15, paused=True), p, safe, mp))
        self.assertIsNone(ab.after_12_11b_problem(self.MAN, 15, Node(c, nonce=15), p, safe, mp))
        n = Node(c, nonce=15)
        n.venue_rejected = True  # round 8 (T9): a Safe Reject at 12.11b's nonce
        self.assertIn("priceVenues(", ab.after_12_11b_problem(self.MAN, 15, n, p, safe, mp))

    def test_uses_addon(self):
        c = config()
        self.assertTrue(ab.uses_addon("addon-keeper", "x", c))
        self.assertTrue(ab.uses_addon("venue-approve", "RECORDER", c))
        self.assertTrue(ab.uses_addon("venue-withdraw", "SAFE_FEED", c))
        self.assertFalse(ab.uses_addon("venue-approve", "AERO_CL", c))
        self.assertFalse(ab.uses_addon("configure", None, c))
        self.assertFalse(ab.uses_addon("pricepools", "EURC", c))
        c["quotes"]["EURC"]["pricePools"][0]["venue"] = "SAFE_SET_PRICE"
        self.assertTrue(ab.uses_addon("pricepools", "EURC", c))
        c["addon"]["assets"]["NEW"]["pricePools"] = [{"venue": "SAFE_SET_PRICE"}]
        self.assertTrue(ab.uses_addon("pricepools-admit", "NEW", c))

    def test_the_addons_abis_decode_an_addon_op_only(self):
        idx = vb.abi_index()
        self.assertNotIn(vb.selector(ab.ADDON_SIGS["set-price"]), idx)
        self.assertNotIn(vb.selector(ab.ADDON_SIGS["keeper"]), idx)
        self.assertIs(vb.index_for({"meta": {"name": "Portal 9 standard baskets"}}, idx), idx)
        self.assertIn(vb.selector(ab.ADDON_SIGS["set-price"]),
                      vb.index_for({"meta": {"name": ab.batch_name("set-price", "X")}}, idx))
        with self.assertRaisesRegex(vb.Refused, "is no add-on op"):
            vb.batch_kind({"meta": {"name": "Portal 9 addon drain X (ADDON_CONTRACTS 5)"}})

    def test_the_recorder_is_a_target_for_an_addon_op_only(self):
        c, p = config(), predicted()
        to = ac.known_venue_by_key("RECORDER", c)["factory"]
        batch = {"meta": {"name": "Portal 9 standard baskets"}, "transactions": [{"to": to, "value": "0", "data": "0x"}]}
        with self.assertRaisesRegex(vb.Refused, "not in the predicted file or the config"):
            vb.check_targets(batch, c, p)
        batch["meta"]["name"] = ab.batch_name("keeper", "0x" + "e1" * 20)
        vb.check_targets(batch, c, p)


class EndToEnd(Base):
    """`bundle`, `anchors`, `verify`, every refusal of the file around the call."""

    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.cfg = config()
        self.cfg_path = os.path.join(self.d, "portal9-deploy-config.temp.json")
        with open(self.cfg_path, "w") as f:
            json.dump(self.cfg, f)
        self.man = os.path.join(self.d, "m.json")
        signed_off_manifest(self.man, self.cfg)  # round 8 (T9, T11)
        self.node = Node(self.cfg, nonce=15)
        self.saved = vb.make_rpc
        vb.make_rpc = lambda url, rehearsal=False: self.node
        self.addCleanup(setattr, vb, "make_rpc", self.saved)
        line_index = LINE_INDEX.setdefault("idx", vb.abi_index())  # 1.3 s a read: once for this class
        real = vb.abi_index
        vb.abi_index = lambda out=vb.OUT: line_index
        self.addCleanup(setattr, vb, "abi_index", real)
        self.addCleanup(vb.use_manifest, None)

    def bundle(self, op="add-feed", subject="WETH", name="b.json", nonce=None):
        path = os.path.join(self.d, name)
        batch = ab.build(self.cfg, predicted(), op, subject, PREDICTED, self.cfg_path, self.node)
        with open(path, "w") as f:
            json.dump(batch, f)
        return path

    def args(self, path, nonce=15, **kw):
        a = types.SimpleNamespace(config=self.cfg_path, predicted=PREDICTED, bundle=[path], nonce=nonce, multisend=vb.multisend_call_only(),
                                  rpc_url="http://127.0.0.1:1", out=os.path.join(self.d, "sheet.json"),
                                  anchors=os.path.join(self.d, "sheet.json"), safe_tx=None)
        a.__dict__.update(kw)
        vb.use_manifest(self.man)
        return a

    def fix_multisend(self):
        self.addCleanup(setattr, vb, "check_multisend", vb.check_multisend)
        vb.check_multisend = lambda m, rpc=None: None

    def use_m1_route(self, c, op):
        """Round 8 (C3): NEW priced by the Safe feed, alone, and that route live on chain as the config names it; a stop
        names clearPrice, a correction does not. The baseline is the live price, set blocks before the head."""
        import test_addon_routes as tar
        blk = c["addon"]["assets"]["NEW"]
        blk.update(pricePools=[tar.safe_price(c, asset=HI_ASSET)], maxDeviationBps=0, decimals=18, minCrankRaw="1000",
                   flags=0)
        blk["clearPrice"] = op == "stop-price"
        with open(self.cfg_path, "w") as f:
            json.dump(c, f)
        fd = tar.fd(c)
        live = [{"reader": fd["readerAddress"], "currentPriceOnly": False, "kind": vb.b32(fd["kind"]), "pool": fd["factory"],
                 "poolId": "0x" + HI_ASSET[2:].rjust(64, "0"), "quoteIsToken0": True, "usdDecimals": 6, "twapWindow": 0,
                 "minLiquidity": 1}]
        n = tar.Node(c, nonce=15, admitted=[HI_ASSET], price=(PRICE, NOW + 5))
        real = n.call

        def call(method, params, cache=True):
            if method == "eth_call" and params[0]["data"][:10] == vb.selector("pricePools(address)"):
                return "0x" + vb.abicodec.encode([("array", tar.venues.POOL_TYPE, None), ("elem", "uint16")], [live, 0]).hex()
            return real(method, params, cache)
        n.call = call
        self.node = n

    def test_every_op_builds_anchors_and_verifies(self):
        self.fix_multisend()
        c = self.cfg
        c["addon"]["assets"]["WETH"]["removeFeed"] = True
        c["addon"]["assets"]["NEW"]["clearPrice"] = True
        with open(self.cfg_path, "w") as f:
            json.dump(c, f)
        self.node = Node(c, nonce=15)
        ops = [("set-reader", "V4_RECORDED_TWAP"), ("set-reader", "SAFE_SET_PRICE"), ("keeper", c["addresses"]["keeper"]),
               ("named-hook", PLAIN_HOOK), ("add-feed", "WETH"), ("set-band", "WETH"), ("set-feed-params", "WETH"),
               ("remove-feed", "WETH"), ("set-price", "NEW"), ("clear-price", "NEW"),
               ("stop-price", "NEW"), ("correct-price", "NEW")]
        self.assertEqual({o for o, _ in ops}, set(ab.OPS))
        for op, subject in ops:
            if op in ab.COMPOSITE_OPS:
                self.use_m1_route(c, op)
            path = self.bundle(op, subject, f"{op}.json")
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(vb.anchors(self.args(path)), 0, op)
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(vb.verify(self.args(path)), 0, op)
            self.assertIn("verify-batch PASSED", out.getvalue())
            self.assertIn("simulated from the Safe", out.getvalue())
            self.assertIn(f"of the addon-{op} bundle", out.getvalue())

    def sheet_for(self, path, nonce=15):
        self.fix_multisend()
        with contextlib.redirect_stdout(io.StringIO()):
            vb.anchors(self.args(path, nonce))

    def refuses(self, want, path, nonce=15):
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(vb.Refused, want):
            vb.verify(self.args(path, nonce))

    def edit(self, path, fn):
        b = vb.load(path)
        fn(b)
        with open(path, "w") as f:
            json.dump(b, f)

    def test_a_changed_call_is_refused(self):
        path = self.bundle()
        self.sheet_for(path)

        def bump(b):
            b["transactions"][0]["data"] = b["transactions"][0]["data"][:-1] + "2"
        self.edit(path, bump)
        self.refuses("not the re-derived call", path)

    def test_another_target_is_refused(self):
        path = self.bundle()
        self.sheet_for(path)
        self.edit(path, lambda b: b["transactions"][0].update(to=ac.known_venue_by_key("SAFE_FEED", self.cfg)["factory"]))
        self.refuses("not the re-derived call", path)

    def test_another_config_is_refused(self):
        path = self.bundle()
        self.sheet_for(path)
        self.edit(path, lambda b: b["meta"].update(portal9ConfigSha256="00" * 32))
        self.refuses("built from another config", path)
        self.edit(path, lambda b: b["meta"].pop("portal9ConfigSha256"))
        self.refuses("names no config", path)

    def test_another_predicted_file_is_refused(self):
        path = self.bundle()
        self.sheet_for(path)
        self.edit(path, lambda b: b["meta"].update(portal9AddonPredictedSha256="00" * 32))
        self.refuses("another add-on predicted file", path)
        self.edit(path, lambda b: b["meta"].pop("portal9AddonPredictedSha256"))
        self.refuses("names no add-on predicted file", path)

    def test_before_12_11b_is_refused_at_anchors_and_verify(self):
        path = self.bundle()
        self.fix_multisend()
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(vb.Refused, "inside the deploy's plan"):
            vb.anchors(self.args(path, 14))
        self.sheet_for(path)
        self.node.nonce = 13
        self.refuses("inside the deploy's plan", path, 14)
        self.node.nonce = 14
        self.refuses("12.11b has not executed", path)
        self.node.nonce = 15
        self.node.paused = True
        self.refuses("still paused", path)
        self.node.paused = False
        os.unlink(self.man)
        self.refuses("no priceVenue.nonceAfter", path)

    def test_a_revert_is_refused_only_for_the_next_transaction(self):
        path = self.bundle()
        self.sheet_for(path)
        self.node.reverts = True
        self.refuses("reverts in an eth_call from the Safe", path)
        self.sheet_for(path, 16)  # queued behind nonce 15: an earlier batch may be what it needs
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(vb.verify(self.args(path, 16)), 0)
        self.assertNotIn("simulated from the Safe", out.getvalue())

    def test_a_tampered_anchor_is_refused(self):
        path = self.bundle()
        self.sheet_for(path)
        a = self.args(path)
        s = vb.load(a.anchors)
        s["anchors"][0]["safeTxHash"] = "0x" + "11" * 32
        with open(a.anchors, "w") as f:
            json.dump(s, f)
        self.refuses("is not", path)

    def test_the_batch_shape(self):
        b = vb.load(self.bundle())
        self.assertEqual(b["meta"]["name"], "Portal 9 addon add-feed WETH (ADDON_CONTRACTS 5)")
        self.assertEqual(b["meta"]["portal9ConfigSha256"], vb.file_sha256(self.cfg_path))
        self.assertEqual(b["meta"]["portal9AddonPredictedSha256"], vb.file_sha256(ac.addon_predicted_path(self.cfg)))
        self.assertEqual(b["meta"]["portal9PredictedSha256"], vb.file_sha256(PREDICTED))
        self.assertEqual(len(b["transactions"]), 1)
        self.assertEqual(b["chainId"], "5042")

    def test_a_predicted_file_that_is_not_this_build_builds_nothing(self):
        saved = ac.addon_predicted_problems
        ac.addon_predicted_problems = lambda c: ["tampered"]
        self.addCleanup(setattr, ac, "addon_predicted_problems", saved)
        with self.assertRaisesRegex(vb.Refused, "is not this build's: tampered"):
            self.bundle()

    def test_the_cli(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(ab.main(["check", "--op", "add-feed", "--subject", "WETH", "--config", self.cfg_path,
                                      "--predicted", PREDICTED]), 0)
        self.assertIn("every rule holds", out.getvalue())
        out = io.StringIO()
        dest = os.path.join(self.d, "cli.json")
        with contextlib.redirect_stdout(out):
            self.assertEqual(ab.main(["bundle", "--op", "add-feed", "--subject", "WETH", "--config", self.cfg_path,
                                      "--predicted", PREDICTED, "--out", dest]), 0)
        self.assertEqual(vb.load(dest)["transactions"], vb.load(self.bundle())["transactions"])
        self.assertTrue(os.path.exists(os.path.join(self.d, "cli.md")))
        c = copy.deepcopy(self.cfg)
        c["addon"]["assets"]["WETH"]["feed"]["maxAge"] = 301
        bad = os.path.join(self.d, "bad.json")
        with open(bad, "w") as f:
            json.dump(c, f)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(ab.main(["check", "--op", "add-feed", "--subject", "WETH", "--config", bad, "--predicted",
                                      PREDICTED]), 1)
        self.assertIn("addon-batch REFUSED", out.getvalue())
        c = copy.deepcopy(self.cfg)
        c["quotes"]["WETH"]["address"] = HI_ASSET
        with open(bad, "w") as f:
            json.dump(c, f)
        with contextlib.redirect_stdout(out):
            self.assertEqual(ab.main(["check", "--op", "add-feed", "--subject", "WETH", "--config", bad, "--predicted",
                                      PREDICTED]), 1)
        self.assertIn("not the committed deploy config's", out.getvalue())


if __name__ == "__main__":
    unittest.main()
