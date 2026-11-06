"""Run D3 (T6): the event scan's `--after addon`: the add-on's readers, venues, routes and own events expected, EXTRA and
MISSING still reported; every other stage reads no add-on contract. No network: a fake transport serves fixture logs."""
import copy
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import test_eventscan as te  # noqa: E402
from test_eventscan import a, eventscan, k32, kecc  # noqa: E402

ROLES = {"V4PriceRecorder": a("c1"), "V4RecordedTwapReader": a("c2"), "SafePriceFeed": a("c3"), "SafePriceReader": a("c4")}
ASSET_M3, ASSET_M1 = a("d1"), a("d2")
KEY = {"currency0": te.USDC, "currency1": ASSET_M3, "fee": 2500, "tickSpacing": 25, "hooks": te.ZERO}
KEEPER, HOOK = a("e1"), a("e2")
REC, SAFE_K = k32("V4_RECORDED_TWAP"), k32("SAFE_SET_PRICE")
Z = te.Z32


def pool_id():
    return eventscan.addon_plan({"quotes": {}, "addon": {"assets": {"M3": {"address": ASSET_M3, "feed": feed()}}}},
                                dict(ROLES))["feeds"][ASSET_M3]["poolId"]


def feed():
    return {"key": KEY, "minSpacing": 30, "maxAge": 150, "minSamples": 10, "minLiquidity": "1000"}


def config():
    with open(te.CONFIG) as f:
        c = json.load(f)
    c["addon"] = {"keepers": {KEEPER: True}, "namedHooks": {HOOK: True},
                  "assets": {"M3": {"address": ASSET_M3, "decimals": 18, "minCrankRaw": "7", "flags": 0, "maxDeviationBps": 0,
                                    "feed": feed(), "band": {"lo": "10", "hi": "30"},
                                    "pricePools": [{"venue": "V4_RECORDED_TWAP", "factory": ROLES["V4PriceRecorder"],
                                                    "pool": ASSET_M3, "twapWindow": 600, "minLiquidity": "1000"}]},
                             "M1": {"address": ASSET_M1, "decimals": 6, "minCrankRaw": "9", "flags": 0, "maxDeviationBps": 0,
                                    "symbol": "MONE", "price": {"priceUsd1e18": "5", "expiry": 1},
                                    "pricePools": [{"venue": "SAFE_SET_PRICE", "factory": ROLES["SafePriceFeed"],
                                                    "pool": ASSET_M1, "twapWindow": 0, "minLiquidity": "1"}]}}}
    return c


def addon_events():
    """Written by hand from ADDON_CONTRACTS.md §5's steps, not derived from `addon_plan`."""
    r, f = ROLES["V4PriceRecorder"], ROLES["SafePriceFeed"]
    rr, sr = ROLES["V4RecordedTwapReader"], ROLES["SafePriceReader"]
    pid = pool_id()
    return [
        (500, "QuoteRegistry", "PriceReaderSet", {"kind": REC, "oldReader": te.ZERO, "newReader": rr, "currentPriceOnly": False}),
        (501, "QuoteRegistry", "PriceVenueSet", {"factory": r, "oldApproved": False, "oldKind": Z, "newApproved": True, "newKind": REC}),
        (502, "QuoteRegistry", "PriceReaderSet", {"kind": SAFE_K, "oldReader": te.ZERO, "newReader": sr, "currentPriceOnly": False}),
        (503, "QuoteRegistry", "PriceVenueSet", {"factory": f, "oldApproved": False, "oldKind": Z, "newApproved": True, "newKind": SAFE_K}),
        (504, "V4PriceRecorder", "KeeperSet", {"keeper": KEEPER, "oldOn": False, "on": True}),
        (505, "V4PriceRecorder", "NamedHookSet", {"hook": HOOK, "oldOn": False, "on": True}),
        (506, "V4PriceRecorder", "FeedAdded", {"asset": ASSET_M3, "poolId": pid, "hooks": te.ZERO, "nativeCounter": False,
                                               "minSpacing": 30, "maxAge": 150, "minSamples": 10, "minLiquidity": 1000}),
        (506, "V4PriceRecorder", "Sampled", {"asset": ASSET_M3, "tick": 5, "liquidity": 2000, "n": 1}),
        (507, "V4PriceRecorder", "Sampled", {"asset": ASSET_M3, "tick": 6, "liquidity": 2000, "n": 2}),
        (508, "V4PriceRecorder", "BandSet", {"asset": ASSET_M3, "oldLo": 0, "oldHi": 0, "lo": 10, "hi": 30}),
        te.admit(509, ASSET_M3, False, 18, "M3", 7, 0),
        te.pools_set(510, ASSET_M3, [te.pool(rr, False, REC, r, pid, False, 600, 1000)], 0),
        (511, "SafePriceFeed", "PriceSet", {"asset": ASSET_M1, "oldPrice": 0, "oldExpiry": 0, "price": 5, "expiry": 1,
                                            "overrideUsed": False}),
        te.admit(512, ASSET_M1, False, 6, "MONE", 9, 0),
        te.pools_set(513, ASSET_M1, [te.pool(sr, False, SAFE_K, f, "0x" + ASSET_M1[2:].rjust(64, "0"), False, 0, 1)], 0),
    ]


class AddonScan(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        te.C.update(ROLES)
        te.TABLE.update(eventscan.addon_event_table())
        d = tempfile.mkdtemp()
        cls.d = d
        cls.pred = os.path.join(d, "addon-predicted.json")
        names = eventscan.ADDON_ROLES
        with open(cls.pred, "w") as f:
            json.dump({"contracts": {names[r]: {"address": x} for r, x in ROLES.items()}}, f)
        te.setUpModule()

    @classmethod
    def tearDownClass(cls):
        te.tearDownModule()
        for r in ROLES:
            te.C.pop(r, None)
            te.TABLE.pop(r, None)

    def scan(self, events=None, cfg=None, after="addon"):
        cfg = cfg or config()
        p = os.path.join(self.d, "portal9-deploy-config.json")
        with open(p, "w") as f:
            json.dump(cfg, f)
        report = os.path.join(self.d, "r.json")
        logs = te.to_logs(sorted(te.post_events() + (addon_events() if events is None else events), key=lambda e: e[0]))
        args = eventscan.parse_args(["--from-block", "1", "--to-block", "1000", "--stage", "post-unpause", "--after", after,
                                     "--config", p, "--predicted", te.PREDICTED, *te.rpc_argv("https://rpc.mainnet.arc.io"),
                                     "--chunk", "1000", "--report", report, "--canary-manifest", te.post_manifest(),
                                     "--addon-predicted", self.pred])
        lines = []
        code = eventscan.run(args, transport=te.FakeChain(logs), sleep=lambda s: None, log=lines.append)
        with open(report) as f:
            return code, json.load(f), lines

    def test_clean_after_the_addons_steps(self):
        code, rep, lines = self.scan()
        self.assertEqual((code, rep["differences"]), (0, []))
        self.assertIn("Portal9 eventscan CLEAN", lines)
        self.assertTrue(any(x.startswith("  addon ") and x.endswith("ok") for x in lines), lines)
        self.assertEqual(rep["state"]["activity"]["V4PriceRecorder.Sampled"], 2)

    def test_12_11b_flags_them_all(self):
        """Today's stage is unchanged: the add-on's registry events are EXTRA there, and its contracts are not scanned."""
        code, rep, lines = self.scan(after="12.11b")
        self.assertEqual(code, 1)
        extras = {(d["kind"], d["registry"]) for d in rep["differences"]}
        self.assertIn(("EXTRA", "priceReaders"), extras)
        self.assertIn(("EXTRA", "priceVenues"), extras)
        self.assertIn(("EXTRA", "quotes"), extras)
        self.assertIn(("EXTRA", "pricePools"), extras)
        self.assertNotIn(ROLES["V4PriceRecorder"], rep["contracts"].values())
        self.assertNotIn("addon", rep["expected"])
        self.assertFalse(any(x.startswith("  addon ") for x in lines))

    def drop(self, *names):
        return [e for e in addon_events() if not (e[2] in names)]

    def kinds(self, rep):
        return sorted((d["kind"], d["registry"], d["key"]) for d in rep["differences"])

    def test_each_missing_step_is_reported(self):
        for name, reg in (("KeeperSet", "addon"), ("NamedHookSet", "addon"), ("BandSet", "addon"), ("FeedAdded", "addon"),
                          ("PriceReaderSet", "priceReaders"), ("PriceVenueSet", "priceVenues"), ("PricePoolsSet", "pricePools"),
                          ("QuoteAdmitted", "quotes")):
            code, rep, _ = self.scan(self.drop(name))
            self.assertEqual(code, 1, name)
            self.assertTrue(any(d["kind"] == "MISSING" and d["registry"] == reg for d in rep["differences"]), name)

    def test_an_extra_keeper_hook_feed_band_or_price_is_reported(self):
        r = "V4PriceRecorder"
        other = a("99")
        for ev, key in (
                ((600, r, "KeeperSet", {"keeper": other, "oldOn": False, "on": True}), f"keepers.{other}"),
                ((600, r, "NamedHookSet", {"hook": other, "oldOn": False, "on": True}), f"namedHooks.{other}"),
                ((600, r, "FeedAdded", {"asset": other, "poolId": a("77").ljust(66, "0"), "hooks": te.ZERO, "nativeCounter": False,
                                        "minSpacing": 30, "maxAge": 150, "minSamples": 10, "minLiquidity": 1}), f"feeds.{other}"),
                ((600, r, "BandSet", {"asset": other, "oldLo": 0, "oldHi": 0, "lo": 1, "hi": 2}), f"bands.{other}"),
                ((600, "SafePriceFeed", "PriceSet", {"asset": other, "oldPrice": 0, "oldExpiry": 0, "price": 1, "expiry": 2,
                                                     "overrideUsed": False}), f"prices.{other}"),
                ((600, "SafePriceFeed", "PriceCleared", {"asset": other, "oldPrice": 0, "oldExpiry": 0}), f"prices.{other}")):
            code, rep, _ = self.scan(addon_events() + [ev])
            self.assertEqual(code, 1, key)
            self.assertIn(("EXTRA", "addon", key), self.kinds(rep))

    def test_a_revoked_keeper_is_gone(self):
        ev = (600, "V4PriceRecorder", "KeeperSet", {"keeper": KEEPER, "oldOn": True, "on": False})
        code, rep, _ = self.scan(addon_events() + [ev])
        self.assertIn(("MISSING", "addon", f"keepers.{KEEPER}"), self.kinds(rep))

    def test_a_moved_band_or_params_are_changed(self):
        ev = (600, "V4PriceRecorder", "BandSet", {"asset": ASSET_M3, "oldLo": 10, "oldHi": 30, "lo": 10, "hi": 31})
        code, rep, _ = self.scan(addon_events() + [ev])
        self.assertIn(("CHANGED", "addon", f"bands.{ASSET_M3}.hi"), self.kinds(rep))
        ev = (600, "V4PriceRecorder", "FeedParamsSet", {
            "asset": ASSET_M3, "oldMinSpacing": 30, "oldMaxAge": 150, "oldMinSamples": 10, "oldMinLiquidity": 1000,
            "minSpacing": 31, "maxAge": 150, "minSamples": 10, "minLiquidity": 1000})
        code, rep, _ = self.scan(addon_events() + [ev])
        self.assertIn(("CHANGED", "addon", f"feeds.{ASSET_M3}.minSpacing"), self.kinds(rep))

    def test_another_pool_id_or_hook_is_changed(self):
        evs = addon_events()
        for i, e in enumerate(evs):
            if e[2] == "FeedAdded":
                evs[i] = (e[0], e[1], e[2], dict(e[3], hooks=HOOK))
        code, rep, _ = self.scan(evs)
        self.assertIn(("CHANGED", "addon", f"feeds.{ASSET_M3}.hooks"), self.kinds(rep))

    def test_a_removed_feed_when_planned(self):
        c = config()
        c["addon"]["assets"]["M3"]["removeFeed"] = True
        del c["addon"]["assets"]["M3"]["pricePools"]
        evs = [e for e in addon_events() if e[0] not in (509, 510)]
        evs.append((600, "V4PriceRecorder", "FeedRemoved", {"asset": ASSET_M3, "poolId": pool_id()}))
        code, rep, _ = self.scan(evs, c)
        self.assertEqual(self.kinds(rep), [("EXTRA", "addon", f"bands.{ASSET_M3}")])  # its band event remains in history

    def test_a_price_override_is_shown_not_a_difference(self):
        ev = (600, "SafePriceFeed", "PriceSet", {"asset": ASSET_M1, "oldPrice": 5, "oldExpiry": 1, "price": 50, "expiry": 2,
                                                 "overrideUsed": True})
        c = config()  # round 8 (T11): the override batch's config names the new price and expiry
        c["addon"]["assets"]["M1"]["price"] = {"priceUsd1e18": "50", "expiry": 2, "overrideMaxChange": True}
        code, rep, lines = self.scan(addon_events() + [ev], c)
        self.assertEqual(code, 0)
        self.assertTrue(any(x.startswith("price override: ") for x in lines), lines)

    def test_R8_T11_the_safe_price_and_expiry_are_the_configs(self):
        """Round 8 (T11): the scan compares the asset's last PriceSet with addon.assets.<a>.price (price and expiry), and
        a PriceCleared with clearPrice; before round 8 any price passed."""
        for price, expiry, key in ((6, 1, "price"), (5, 9, "expiry")):
            ev = (600, "SafePriceFeed", "PriceSet", {"asset": ASSET_M1, "oldPrice": 5, "oldExpiry": 1, "price": price,
                                                     "expiry": expiry, "overrideUsed": False})
            code, rep, _ = self.scan(addon_events() + [ev])
            self.assertEqual(code, 1, key)
            self.assertIn(("CHANGED", "addon", f"prices.{ASSET_M1}.{key}"), self.kinds(rep))
        cleared = (600, "SafePriceFeed", "PriceCleared", {"asset": ASSET_M1, "oldPrice": 5, "oldExpiry": 1})
        code, rep, _ = self.scan(addon_events() + [cleared])
        self.assertIn(("CHANGED", "addon", f"prices.{ASSET_M1}.cleared"), self.kinds(rep))
        c = config()
        c["addon"]["assets"]["M1"]["clearPrice"] = True
        code, rep, _ = self.scan(addon_events() + [cleared], c)
        self.assertNotIn(("CHANGED", "addon", f"prices.{ASSET_M1}.cleared"), self.kinds(rep))
        code, rep, _ = self.scan([e for e in addon_events() if e[2] != "PriceSet"])
        self.assertIn(("MISSING", "addon", f"prices.{ASSET_M1}"), self.kinds(rep))

    def test_needs_the_addon_block_and_the_predicted_file(self):
        c = config()
        del c["addon"]
        with self.assertRaisesRegex(eventscan.InputError, "`addon` block"):
            self.scan(cfg=c)
        with self.assertRaisesRegex(eventscan.InputError, "does not exist"):
            eventscan.addon_contracts("/nonexistent/x.json")

    def test_the_scan_refuses_an_event_it_does_not_classify(self):
        saved = copy.deepcopy(eventscan.ADDON_CLASSES)
        self.addCleanup(eventscan.ADDON_CLASSES.update, saved)
        del eventscan.ADDON_CLASSES["SafePriceFeed"]["PriceCleared"]
        with self.assertRaisesRegex(eventscan.SolParseError, "classifies"):
            eventscan.addon_event_table()


if __name__ == "__main__":
    unittest.main()
