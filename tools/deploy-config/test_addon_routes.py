"""Run D3 (T4): venues.py for the recorder and the Safe feed, price_pools.py's recorded and M1 routes, their refusals and
the add-on's gates in verify_batch.py. Offline: every chain read is a fake node."""
import contextlib
import copy
import io
import json
import os
import tempfile
import types
import unittest

import addon_batch as ab
import arc_constants as ac
import price_pools as pp
import rpc as rpc_mod
import venues
import verify_batch as vb
from test_addon_batch import HI_ASSET, NOW, PLAIN_HOOK, PREDICTED, PRICE, USDC, WETH, config, feed_block, key, predicted
from test_addon_batch import POST_DEPLOY_VENUE, signed_off_manifest

ZERO_KEY = {"currency0": vb.ZERO, "currency1": vb.ZERO, "fee": 0, "tickSpacing": 0, "hooks": vb.ZERO}
HAS_BUILD = os.path.isdir(vb.OUT) and os.path.isdir(ac.ADDON_OUT)
LINE_INDEX = {}


def rec(c):
    return ac.known_venue_by_key("RECORDER", c)


def fd(c):
    return ac.known_venue_by_key("SAFE_FEED", c)


def recorded(c, asset=WETH, window=600, floor="1000"):
    return {"venue": "V4_RECORDED_TWAP", "factory": rec(c)["factory"], "pool": asset, "v4Key": dict(ZERO_KEY),
            "twapWindow": window, "minLiquidity": floor}


def safe_price(c, asset=WETH, window=0, floor="1"):
    return {"venue": "SAFE_SET_PRICE", "factory": fd(c)["factory"], "pool": asset, "v4Key": dict(ZERO_KEY),
            "twapWindow": window, "minLiquidity": floor}


def route_config(*make, band=0, name="WETH"):
    c = config()
    pools = [m(c) for m in make]
    if name in c["quotes"]:
        c["quotes"][name].update(pricePools=pools, maxDeviationBps=band)
    else:
        c["addon"]["assets"][name].update(pricePools=pools, maxDeviationBps=band, decimals=18, minCrankRaw="1000", flags=0)
    return c


class Node:
    def __init__(self, c, nonce=20, admitted=(), feed=None, chain_key=None, price=(0, 0), approved=None, routes=None,
                 decimals=18, reverts=None, code=True, read_price=PRICE):
        self.c, self.nonce, self.admitted, self.feed, self.chain_key = c, nonce, {vb.lo(a) for a in admitted}, feed, chain_key
        self.price, self.approved, self.routes = price, approved if approved is not None else {}, routes or {}
        self.approved.setdefault(POST_DEPLOY_VENUE, "AERO_LITE_TWAP")  # round 8 (T9): 12.11b executed
        self.decimals, self.reverts, self.code, self.read_price = decimals, reverts or [], code, read_price
        self.qr = vb.lo(predicted()["line"]["QuoteRegistry"])
        self.seen = []

    def call(self, method, params, cache=True):
        if method == "eth_chainId":
            return hex(5042)
        if method == "eth_getBlockByNumber":
            return {"timestamp": hex(NOW), "number": hex(30_000_000)}
        if method == "eth_getCode":
            a = vb.lo(params[0])
            if a == vb.lo(vb.multisend_call_only()):
                return "0x00"
            for v in ac.addon_venues(self.c):
                if a == vb.lo(v["factory"]):
                    return "0x" + getattr(self, "venue_code", {}).get(a, "60")
            return "0x60" if self.code else "0x"
        p = params[0]
        to, s, arg = vb.lo(p["to"]), p["data"][:10], p["data"][10:]
        self.seen.append((to, s, p.get("from")))
        if s in self.reverts:
            raise rpc_mod.RpcError('{"code": 3, "message": "execution reverted"}')
        w = lambda *v: "0x" + "".join(format(int(x, 16) if isinstance(x, str) else int(x), "064x") for x in v)  # noqa: E731
        sel = vb.selector
        if p.get("from"):
            return "0x"
        if s == sel("nonce()"):
            return w(self.nonce)
        if s == sel("getThreshold()"):
            return w(2)
        if s == sel("getOwners()"):
            return "0x" + vb.abicodec.encode([("array", ("elem", "address"), None)], [self.c["addresses"]["safeOwners"]]).hex()
        if s == sel("launchesPaused()"):
            return w(0)
        if s == sel("admitted(address)"):
            return w(1 if "0x" + arg[24:64] in self.admitted else 0)
        if s == sel("priceVenues(address)"):
            f = "0x" + arg[24:64]
            k = self.approved.get(f)
            return "0x" + format(1 if k else 0, "064x") + (vb.b32(k)[2:] if k else "00" * 32)
        if s == sel("pricePools(address)"):
            pools = [{"reader": "0x" + "0e" * 20, "currentPriceOnly": False, "kind": vb.b32(k), "pool": po,
                      "poolId": "0x" + "00" * 32, "quoteIsToken0": True, "usdDecimals": 6, "twapWindow": 600, "minLiquidity": 1}
                     for po, k in self.routes.get("0x" + arg[24:64], [])]
            return "0x" + vb.abicodec.encode([("array", venues.POOL_TYPE, None), ("elem", "uint16")], [pools, 0]).hex()
        if s == sel("decimals()"):
            return w(self.decimals)
        if s == sel("feed(address)"):
            f = self.feed or {}
            return w(*[f.get(k, 0) for k in ab.FEED_FIELDS])
        if s == sel("keyOf(address)"):
            k = self.chain_key
            return w(k["currency0"], k["currency1"], k["fee"], k["tickSpacing"], k["hooks"]) if k else w(0, 0, 0, 0, 0)
        if s == sel("priceOf(address)"):
            return w(*self.price)
        if s == sel("baselineOf(address)"):  # round 8 (C2): the last price set, kept through clearPrice
            return w(*getattr(self, "baseline", (self.price[0], 29_999_990 if self.price[0] else 0)))
        if s == sel("consult(address,uint32)"):
            return w(0, 1000, 1000, 1, 2, 0)
        if s.startswith("0x") and s in getattr(self, "reader_sels", ()):
            return w(self.read_price)
        if s == sel("safe()"):
            return w(self.c["addresses"]["safe"])
        if s == sel("usdc()"):
            return w(ac.USDC)
        if s == sel("portal()"):
            return w(predicted()["portal"]["address"])
        if s == sel("poolManager()"):
            return w(ac.POOL_MANAGER)
        if s == sel("venueKind()"):
            for v in ac.addon_venues(self.c):
                if to == vb.lo(v["readerAddress"]):
                    return vb.b32("UNI_V3_TWAP" if getattr(self, "wrong_kind", False) else v["kind"])
        if s == sel("currentPriceOnly()"):
            return w(0)
        return w(self.read_price)


@unittest.skipUnless(HAS_BUILD, "needs both forge builds")
class RouteRules(unittest.TestCase):
    def problems(self, c, name="WETH"):
        q = vb.quote_block(c, name)
        return vb.pool_rule_problems(q["pricePools"], q["maxDeviationBps"], q["address"])

    def test_a_recorded_or_an_m1_route_alone(self):
        self.assertEqual(self.problems(route_config(recorded)), [])
        self.assertEqual(self.problems(route_config(safe_price)), [])

    def test_beside_a_twap_or_each_other(self):
        c = config()
        base = c["quotes"]["WETH"]["pricePools"][0]
        for make in (recorded, safe_price):
            d = config()
            d["quotes"]["WETH"].update(pricePools=[make(d), base], maxDeviationBps=500)
            self.assertEqual(self.problems(d), [])
            d["quotes"]["WETH"].update(pricePools=[base, make(d)], maxDeviationBps=500)
            self.assertEqual(self.problems(d), [])
        d = route_config(recorded, safe_price, band=500)
        self.assertEqual(self.problems(d), [])

    def test_the_existing_rules_still_apply(self):
        c = route_config(recorded, band=1)
        self.assertTrue(any("not 0 (BadMaxDeviation)" in x for x in self.problems(c)))
        c = route_config(recorded, safe_price, band=0)
        self.assertTrue(any("not in (0, 10000]" in x for x in self.problems(c)))
        c = route_config(recorded, safe_price, recorded, safe_price, band=5)
        self.assertTrue(any("4 pools, not 1 to 3" in x for x in self.problems(c)))
        c = route_config(recorded, recorded, band=5)
        self.assertTrue(any("listed twice" in x for x in self.problems(c)))
        c = route_config(lambda c: recorded(c, floor="0"))
        self.assertTrue(any("is not > 0" in x for x in self.problems(c)))

    def test_a_v4_spot_is_still_never_primary_or_next_to_two(self):
        v4 = {"venue": "UNI_V4_SPOT", "factory": ac.POOL_MANAGER, "pool": vb.ZERO, "poolId": "0x" + "11" * 32,
              "v4Key": key(), "twapWindow": 0, "minLiquidity": "1"}
        c = route_config(recorded, band=5)
        c["quotes"]["WETH"]["pricePools"] = [v4, recorded(c)]
        self.assertTrue(any("PrimaryMustBeTwap" in x for x in self.problems(c)))
        c["quotes"]["WETH"]["pricePools"] = [recorded(c), safe_price(c), v4]
        self.assertTrue(any("next to two TWAPs" in x for x in self.problems(c)))
        c["quotes"]["WETH"]["pricePools"] = [recorded(c), v4]
        self.assertEqual(self.problems(c), [])

    def test_the_recorded_window_floor_and_edge(self):
        self.assertEqual(self.problems(route_config(lambda c: recorded(c, window=600))), [])
        self.assertTrue(any("under 600 s" in x for x in self.problems(route_config(lambda c: recorded(c, window=599)))))
        self.assertTrue(any("under 600 s" in x for x in self.problems(route_config(lambda c: recorded(c, window="600")))))

    def test_the_m1_window_is_exactly_zero(self):
        self.assertTrue(any("exactly 0" in x for x in self.problems(route_config(lambda c: safe_price(c, window=600)))))
        self.assertTrue(any("exactly 0" in x for x in self.problems(route_config(lambda c: safe_price(c, window=None)))))

    def test_the_spec_shape(self):
        c = route_config(lambda c: recorded(c, asset=HI_ASSET))
        self.assertTrue(any("is not the asset" in x for x in self.problems(c)))
        for field, val in (("currency0", USDC), ("currency1", USDC), ("hooks", PLAIN_HOOK), ("fee", 1), ("tickSpacing", 1)):
            for make in (recorded, safe_price):
                c = route_config(make)
                c["quotes"]["WETH"]["pricePools"][0]["v4Key"][field] = val
                self.assertTrue(any("v4Key is not empty" in x for x in self.problems(c)), (make, field))

    def test_venues_are_this_configs(self):
        c = route_config(recorded)
        self.assertEqual(vb.pool_venue_problems(c["quotes"]["WETH"]["pricePools"], c), [])
        self.assertTrue(vb.pool_venue_problems(c["quotes"]["WETH"]["pricePools"]))  # no config: unknown for a production read
        c["quotes"]["WETH"]["pricePools"][0]["factory"] = "0x" + "12" * 20
        self.assertTrue(any("not a known price venue" in x for x in vb.pool_venue_problems(c["quotes"]["WETH"]["pricePools"], c)))


@unittest.skipUnless(HAS_BUILD, "needs both forge builds")
class PricePoolsTool(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.sigs = vb.sig_index(ab.abi_index())

    def path(self, c):
        p = os.path.join(self.d, "c.json")
        with open(p, "w") as f:
            json.dump(c, f)
        return p

    def test_a_new_asset_admits_then_sets_its_route(self):
        c = route_config(lambda c: safe_price(c, asset=HI_ASSET), name="NEW")
        q = pp.check(c, "NEW", True)
        self.assertEqual(q["address"], HI_ASSET)
        b, notes = pp.build(c, predicted(), "NEW", True, PREDICTED, self.path(c))
        qr = predicted()["line"]["QuoteRegistry"]
        self.assertEqual([t["to"] for t in b["transactions"]], [qr, qr])
        self.assertEqual(b["transactions"][0]["data"], vb.calldata(self.sigs, "admitQuote(address,uint8,bool,uint256,uint8)",
                                                                   [HI_ASSET, 0, False, 1000, 0]))
        self.assertEqual(b["meta"]["name"], "Portal 9 price pools NEW (runbook 6.4)")
        self.assertEqual(b["meta"]["portal9AddonPredictedSha256"], vb.file_sha256(ac.addon_predicted_path(c)))

    def test_admitted_is_read_on_chain(self):
        c = route_config(lambda c: safe_price(c, asset=HI_ASSET), name="NEW")
        n = Node(c, admitted=[HI_ASSET])
        state = pp.admitted_state(c, predicted(), "NEW", n)
        self.assertEqual(state[0], True)
        with self.assertRaisesRegex(vb.Refused, "is admitted"):
            pp.check(c, "NEW", True, state)
        pp.check(c, "NEW", False, state)
        n = Node(c)
        state = pp.admitted_state(c, predicted(), "NEW", n)
        with self.assertRaisesRegex(vb.Refused, "is not admitted"):
            pp.check(c, "NEW", False, state)

    def test_a_new_asset_is_refused_as_usdc_or_a_committed_quote(self):
        c = route_config(lambda c: safe_price(c, asset=HI_ASSET), name="NEW")
        c["addon"]["assets"]["NEW"]["address"] = WETH
        with self.assertRaisesRegex(vb.Refused, "is the committed quote WETH"):
            pp.check(c, "NEW", True)
        c["addon"]["assets"]["NEW"]["address"] = ac.USDC
        with self.assertRaisesRegex(vb.Refused, "USDC and native"):
            pp.check(c, "NEW", True)

    def test_a_new_assets_fields_are_required(self):
        for k in ("minCrankRaw", "flags", "decimals"):
            c = route_config(lambda c: safe_price(c, asset=HI_ASSET), name="NEW")
            del c["addon"]["assets"]["NEW"][k]
            with self.assertRaisesRegex(vb.Refused, f"quotes.NEW.{k} is missing"):
                pp.check(c, "NEW", True)

    def test_an_existing_quotes_batch_is_unchanged(self):
        c = config()
        b, _ = pp.build(c, predicted(), "WETH", True, PREDICTED, self.path(c))
        self.assertNotIn("portal9AddonPredictedSha256", b["meta"])

    def test_the_rule_is_applied_with_the_asset(self):
        c = route_config(lambda c: recorded(c, asset=HI_ASSET))
        with self.assertRaisesRegex(vb.Refused, "is not the asset"):
            pp.check(c, "WETH", True)
        with self.assertRaisesRegex(vb.Refused, "is not the asset"):
            vb.expected_pricepools(c, predicted(), self.sigs, "WETH", True)

    def test_verify_rederives_a_new_assets_address_rules_too(self):
        c = route_config(lambda c: safe_price(c, asset=HI_ASSET), name="NEW")
        c["addon"]["assets"]["NEW"]["address"] = WETH
        for p in c["addon"]["assets"]["NEW"]["pricePools"]:
            p["pool"] = WETH
        with self.assertRaisesRegex(vb.Refused, "is the committed quote WETH"):
            vb.expected_pricepools(c, predicted(), self.sigs, "NEW", True)

    def test_a_tampered_predicted_file_builds_nothing(self):
        saved = ac.addon_predicted_problems
        ac.addon_predicted_problems = lambda cfg: ["tampered"]
        self.addCleanup(setattr, ac, "addon_predicted_problems", saved)
        c = route_config(lambda c: safe_price(c, asset=HI_ASSET), name="NEW")
        with self.assertRaisesRegex(vb.Refused, "is not this build's: tampered"):
            pp.build(c, predicted(), "NEW", True, PREDICTED, self.path(c))

    def test_the_cli(self):
        c = route_config(lambda c: safe_price(c, asset=HI_ASSET), name="NEW")
        p = self.path(c)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(pp.main(["check", "--config", p, "--quote", "NEW", "--admit"]), 0)
            self.assertEqual(pp.main(["bundle", "--config", p, "--quote", "NEW", "--admit", "--predicted", PREDICTED,
                                      "--out", os.path.join(self.d, "b.json")]), 0)
        self.assertIn("every registry rule holds", out.getvalue())


@unittest.skipUnless(HAS_BUILD, "needs both forge builds")
class RouteOnChain(unittest.TestCase):
    FEED = {"poolId": 7, "minSpacing": 30, "maxAge": 150, "minSamples": 10, "minLiquidity": 1000, "bandLo": 1000, "bandHi": 3000}

    def test_a_route_with_no_addon_pool_reads_nothing(self):
        c = config()
        n = Node(c)
        self.assertEqual(ab.route_chain_problems(n, c, "EURC"), [])
        self.assertEqual(n.seen, [])

    def test_recorded_refusals(self):
        c = route_config(recorded)
        self.assertIn("no feed", ab.route_chain_problems(Node(c), c, "WETH")[0])
        self.assertIn("no band", ab.route_chain_problems(Node(c, feed=dict(self.FEED, bandHi=0)), c, "WETH")[0])
        self.assertEqual(ab.route_chain_problems(Node(c, feed=self.FEED, chain_key=key()), c, "WETH"), [])
        bad = dict(self.FEED, bandHi=1000 * ab.BAND_CEILING_HOOKLESS + 1)
        self.assertIn("ceiling", ab.route_chain_problems(Node(c, feed=bad, chain_key=key()), c, "WETH")[0])
        hooked = key(hooks=PLAIN_HOOK)
        bad = dict(self.FEED, bandHi=1000 * ab.BAND_CEILING_HOOKED + 1)
        self.assertIn("hooked ceiling", ab.route_chain_problems(Node(c, feed=bad, chain_key=hooked), c, "WETH")[0])
        thin = dict(self.FEED, minSamples=9)
        self.assertIn("WindowTooThin", ab.route_chain_problems(Node(c, feed=thin, chain_key=key()), c, "WETH")[0])
        c = route_config(lambda c: recorded(c, window=601))
        self.assertIn("WindowTooThin", ab.route_chain_problems(Node(c, feed=self.FEED, chain_key=key()), c, "WETH")[0])

    def test_m1_refusals(self):
        c = route_config(safe_price)
        self.assertIn("no price", ab.route_chain_problems(Node(c), c, "WETH")[0])
        self.assertIn("expired", ab.route_chain_problems(Node(c, price=(5, NOW - 1)), c, "WETH")[0])
        self.assertEqual(ab.route_chain_problems(Node(c, price=(5, NOW)), c, "WETH"), [])

    def test_a_new_assets_code_and_decimals(self):
        c = route_config(lambda c: safe_price(c, asset=HI_ASSET), name="NEW")
        self.assertEqual(ab.route_chain_problems(Node(c, price=(5, NOW)), c, "NEW"), [])
        self.assertIn("no code", ab.route_chain_problems(Node(c, price=(5, NOW), code=False), c, "NEW")[0])
        self.assertIn("decimals", ab.route_chain_problems(Node(c, price=(5, NOW), decimals=6), c, "NEW")[0])

    def test_venue_approval_is_checked_on_the_addon_too(self):
        c = route_config(recorded)
        pools = c["quotes"]["WETH"]["pricePools"]
        self.assertTrue(vb.venue_approval_problems(Node(c), predicted(), pools))
        n = Node(c, approved={vb.lo(rec(c)["factory"]): "V4_RECORDED_TWAP"})
        self.assertEqual(vb.venue_approval_problems(n, predicted(), pools), [])


@unittest.skipUnless(HAS_BUILD, "needs both forge builds")
class Venues(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.sigs = vb.sig_index(ab.abi_index())

    def path(self, c):
        p = os.path.join(self.d, "c.json")
        with open(p, "w") as f:
            json.dump(c, f)
        return p

    def test_approve_the_recorder_and_the_feed(self):
        c = config()
        for v in (rec(c), fd(c)):
            self.assertIs(venues.check(c, predicted(), v["factory"], venues.APPROVE), v)
            to, data = venues.expected_call(predicted(), self.sigs, v, venues.APPROVE)
            self.assertEqual(data, vb.calldata(self.sigs, venues.SPV_SIG, [vb.lo(v["factory"]), vb.b32(v["kind"]), True]))
            b, notes = venues.build(c, predicted(), v["factory"], venues.APPROVE, PREDICTED, None, self.path(c))
            self.assertEqual(b["meta"]["name"], f"Portal 9 price venue approve {v['key']} (runbook 6.7)")
            self.assertEqual(b["meta"]["portal9ConfigSha256"], vb.file_sha256(self.path(c)))
            self.assertEqual(b["meta"]["portal9AddonPredictedSha256"], vb.file_sha256(ac.addon_predicted_path(c)))

    def test_an_addon_venue_needs_its_kind_of_config_and_a_config_file(self):
        c = config()
        prod = copy.deepcopy(c)
        del prod["_standIns"]
        with self.assertRaisesRegex(vb.Refused, "not this config's"):
            venues.venue_for(rec(c)["factory"], venues.APPROVE, prod)
        with self.assertRaisesRegex(vb.Refused, "not this config's"):
            venues.venue_for(rec(c)["factory"], venues.APPROVE)
        with self.assertRaisesRegex(vb.Refused, "pass --config"):
            venues.build(c, predicted(), rec(c)["factory"], venues.APPROVE, PREDICTED)

    def test_12_11b_batch_stays_as_it_was(self):
        c = config()
        b, _ = venues.build(c, predicted(), ac.known_venue_by_key("AERO_CL")["factory"], venues.APPROVE, PREDICTED)
        self.assertNotIn("portal9AddonPredictedSha256", b["meta"])
        self.assertNotIn("portal9ConfigSha256", b["meta"])

    def test_withdraw_refused_while_a_route_uses_it_found_by_kind_not_factory(self):
        c = config()
        c["addon"]["assets"]["NEW"].update(decimals=18)
        r = rec(c)["factory"]
        n = Node(c, admitted=[WETH], routes={WETH: [(r, "V4_RECORDED_TWAP")]})
        with self.assertRaisesRegex(vb.Refused, "used by a live route: WETH"):
            venues.check(c, predicted(), r, venues.WITHDRAW, n)
        n = Node(c, admitted=[HI_ASSET], routes={HI_ASSET: [(fd(c)["factory"], "SAFE_SET_PRICE")]})
        with self.assertRaisesRegex(vb.Refused, "used by a live route: NEW"):
            venues.check(c, predicted(), fd(c)["factory"], venues.WITHDRAW, n)
        venues.check(c, predicted(), r, venues.WITHDRAW, n)  # the recorder is free
        with self.assertRaisesRegex(vb.Refused, "--rpc-url"):
            venues.check(c, predicted(), r, venues.WITHDRAW)

    def test_a_line_venues_withdrawal_reads_past_an_addon_route(self):
        """A route on the recorder answers no factory(): the kind says where its venue is, for any venue's withdrawal."""
        c = config()
        aero = ac.known_venue_by_key("AERO_CL")["factory"]
        n = Node(c, admitted=[WETH], routes={WETH: [(rec(c)["factory"], "V4_RECORDED_TWAP")]})
        self.assertEqual(venues.live_routes_on(n, c, predicted(), aero), [])

    def evidence_node(self, c):
        n = Node(c, feed={"poolId": 7, "minSpacing": 30, "maxAge": 150, "minSamples": ab.DEFAULT_MIN_SAMPLES, "minLiquidity": 1000},
                 chain_key=key(), price=(PRICE, NOW + 5))
        return n

    def pins(self, n, c):
        """Make the venue and reader code hash to their pins: patch the row, not the fake's code."""
        rows = ac.addon_venues(c)
        saved = [dict(v) for v in rows]

        def restore():
            for v, s in zip(rows, saved):
                v.update(s)
        self.addCleanup(restore)
        h = vb.keccak256(bytes.fromhex("60"))
        for v in rows:
            v["factoryCodeHash"] = v["readerCodeHash"] = "0x" + h.hex()
        return rows

    def test_evidence_reads_each_pin(self):
        c = config()
        n = self.evidence_node(c)
        rows = self.pins(n, c)
        n.venue_code = {}
        for v in rows:
            lines, bad = venues.evidence(n, v, c, predicted())
            self.assertEqual(bad, [], v["key"])
        self.assertTrue(any("WETH's minLiquidity" in x for x in venues.evidence(n, rows[0], c, predicted())[0]))
        self.assertTrue(any(f"NEW's price {PRICE}" in x for x in venues.evidence(n, rows[1], c, predicted())[0]))
        n.price = (0, 0)  # a price the config plans, not set yet: found by the fork rehearsal
        self.assertEqual(venues.evidence(n, rows[1], c, predicted())[1], [])

    def test_evidence_refuses_a_wrong_hash_owner_kind_or_feed(self):
        c = config()
        n = self.evidence_node(c)
        rows = self.pins(n, c)
        v = rows[0]
        saved = v["factoryCodeHash"]
        v["factoryCodeHash"] = "0x" + "11" * 32
        self.assertTrue(venues.evidence(n, v, c, predicted())[1])
        v["factoryCodeHash"] = saved
        n.wrong_kind = True
        self.assertTrue(any("venueKind" in x for x in venues.evidence(n, v, c, predicted())[1]))
        n.wrong_kind = False
        d = copy.deepcopy(c)
        d["addresses"]["safe"] = "0x" + "99" * 20
        self.assertTrue(any("safe()" in x for x in venues.evidence(n, v, d, predicted())[1]))
        d = copy.deepcopy(c)
        d["addon"]["assets"]["WETH"]["feed"]["minLiquidity"] = "999"
        self.assertTrue(any("minLiquidity" in x for x in venues.evidence(n, v, d, predicted())[1]))
        d = copy.deepcopy(c)
        d["addon"]["assets"]["WETH"]["feed"]["key"]["fee"] = 1
        self.assertTrue(any("WETH's key" in x for x in venues.evidence(n, v, d, predicted())[1]))
        n.feed = None
        self.assertEqual(venues.evidence(n, v, c, predicted())[1], [])  # no feed yet: nothing to compare

    def test_post_check_on_the_addon(self):
        c = route_config(recorded)
        v = rec(c)
        n = Node(c, approved={vb.lo(v["factory"]): v["kind"]}, feed={"poolId": 7}, chain_key=key(), admitted=[WETH])
        got = venues.post_check(n, c, predicted(), v, "WETH", WETH, 600, 1000, self.sigs)
        self.assertEqual(got[2], PRICE)
        self.assertIn((vb.lo(v["factory"]), vb.selector("consult(address,uint32)"), None), n.seen)
        qr = vb.lo(predicted()["line"]["QuoteRegistry"])
        self.assertIn((qr, vb.selector(vb.PPS_SIG), c["addresses"]["safe"]), n.seen)
        n.reverts = [vb.selector("consult(address,uint32)")]
        with self.assertRaisesRegex(vb.Refused, "does not pass"):
            venues.post_check(n, c, predicted(), v, "WETH", WETH, 600, 1000, self.sigs)

    def test_post_check_of_an_asset_not_admitted_is_the_readers_confirm(self):
        c = route_config(lambda c: safe_price(c, asset=HI_ASSET), name="NEW")
        v = fd(c)
        n = Node(c, approved={vb.lo(v["factory"]): v["kind"]})
        got = venues.post_check(n, c, predicted(), v, "NEW", HI_ASSET, 0, 1, self.sigs)
        self.assertEqual(got[2], PRICE)
        qr = vb.lo(predicted()["line"]["QuoteRegistry"])
        self.assertNotIn((qr, vb.selector(vb.PPS_SIG), c["addresses"]["safe"]), n.seen)
        self.assertTrue(any(to == vb.lo(v["readerAddress"]) for to, _, _ in n.seen))

    def test_post_check_needs_the_approval(self):
        c = route_config(recorded)
        with self.assertRaisesRegex(vb.Refused, "not \\(true"):
            venues.post_check(Node(c), c, predicted(), rec(c), "WETH", WETH, 600, 1000, self.sigs)


@unittest.skipUnless(HAS_BUILD, "needs both forge builds")
class Verify(unittest.TestCase):
    """anchors and verify, end to end, for the add-on's venue batch and an M1 admission."""

    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.man = os.path.join(self.d, "m.json")
        signed_off_manifest(self.man, config())  # round 8 (T9, T11)
        line = LINE_INDEX.setdefault("idx", vb.abi_index())
        for mod, name, val in ((vb, "abi_index", lambda out=vb.OUT: line), (vb, "make_rpc", lambda url, rehearsal=False: self.node),
                               (vb, "check_multisend", lambda m, rpc=None: None)):
            self.addCleanup(setattr, mod, name, getattr(mod, name))
            setattr(mod, name, val)
        self.addCleanup(vb.use_manifest, None)

    def args(self, cfg_path, path, nonce=15):
        vb.use_manifest(self.man)
        return types.SimpleNamespace(config=cfg_path, predicted=PREDICTED, bundle=[path], nonce=nonce, multisend=vb.multisend_call_only(),
                                     rpc_url="http://127.0.0.1:1", out=os.path.join(self.d, "s.json"),
                                     anchors=os.path.join(self.d, "s.json"), safe_tx=None)

    def write(self, name, obj):
        p = os.path.join(self.d, name)
        with open(p, "w") as f:
            json.dump(obj, f)
        return p

    def pins(self, c):
        rows = ac.addon_venues(c)
        saved = [dict(v) for v in rows]

        def restore():
            for v, s in zip(rows, saved):
                v.update(s)
        self.addCleanup(restore)
        h = "0x" + vb.keccak256(bytes.fromhex("60")).hex()
        for v in rows:
            v["factoryCodeHash"] = v["readerCodeHash"] = h

    def run_both(self, c, path, cp, nonce=15):
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(vb.anchors(self.args(cp, path, nonce)), 0)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(vb.verify(self.args(cp, path, nonce)), 0)
        return out.getvalue()

    def test_the_addons_venue_batch(self):
        c = config()
        self.pins(c)
        cp = self.write("c.json", c)
        self.node = Node(c, nonce=15)
        b, _ = venues.build(c, predicted(), rec(c)["factory"], venues.APPROVE, PREDICTED, None, cp)
        out = self.run_both(c, self.write("b.json", b), cp)
        self.assertIn("of the venue-approve bundle", out)
        self.assertIn("simulated from the Safe", out)
        with self.assertRaisesRegex(vb.Refused, "inside the deploy's plan"), contextlib.redirect_stdout(io.StringIO()):
            vb.anchors(self.args(cp, self.write("b.json", b), 14))

    def test_a_venue_batch_with_a_bad_pin_is_refused(self):
        c = config()
        self.pins(c)
        cp = self.write("c.json", c)
        self.node = Node(c, nonce=15)
        b, _ = venues.build(c, predicted(), rec(c)["factory"], venues.APPROVE, PREDICTED, None, cp)
        p = self.write("b.json", b)
        with contextlib.redirect_stdout(io.StringIO()):
            vb.anchors(self.args(cp, p))
        rec(c)["readerCodeHash"] = "0x" + "11" * 32
        with self.assertRaisesRegex(vb.Refused, "not the pinned one"), contextlib.redirect_stdout(io.StringIO()):
            vb.verify(self.args(cp, p))

    def test_an_m1_admission(self):
        c = route_config(lambda c: safe_price(c, asset=HI_ASSET), name="NEW")
        cp = self.write("c.json", c)
        self.node = Node(c, nonce=15, approved={vb.lo(fd(c)["factory"]): "SAFE_SET_PRICE"}, price=(PRICE, NOW + 5))
        b, _ = pp.build(c, predicted(), "NEW", True, PREDICTED, cp)
        out = self.run_both(c, self.write("b.json", b), cp)
        self.assertIn("of the pricepools-admit bundle", out)
        self.assertNotIn("simulated from the Safe", out)  # two calls: post-check after it executes
        self.node.price = (0, 0)
        with self.assertRaisesRegex(vb.Refused, "no price"), contextlib.redirect_stdout(io.StringIO()):
            vb.verify(self.args(cp, self.write("b.json", b)))

    def test_a_route_change_is_simulated(self):
        c = route_config(lambda c: safe_price(c, asset=HI_ASSET), name="NEW")
        cp = self.write("c.json", c)
        self.node = Node(c, nonce=15, approved={vb.lo(fd(c)["factory"]): "SAFE_SET_PRICE"}, price=(PRICE, NOW + 5),
                         admitted=[HI_ASSET])
        b, _ = pp.build(c, predicted(), "NEW", False, PREDICTED, cp, self.node)
        out = self.run_both(c, self.write("b.json", b), cp)
        self.assertIn("simulated from the Safe", out)

    def test_a_route_without_the_venue_approved_is_refused(self):
        c = route_config(lambda c: safe_price(c, asset=HI_ASSET), name="NEW")
        cp = self.write("c.json", c)
        self.node = Node(c, nonce=15, price=(PRICE, NOW + 5))
        b, _ = pp.build(c, predicted(), "NEW", True, PREDICTED, cp)
        p = self.write("b.json", b)
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(vb.Refused, "does not approve"):
            vb.anchors(self.args(cp, p))


if __name__ == "__main__":
    unittest.main()
