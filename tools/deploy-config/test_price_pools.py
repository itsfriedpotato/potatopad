"""price_pools.py and verify_batch.py's "price pools" kind (run A12, M 2026-10-25): the Safe batch that admits a quote
later (runbook 6.4, WETH) or changes a quote's pools (runbook 6.5), built offline from a config and bound to the
registry's rules; the canary manifest's skipped / dropped canaries in verify_batch. Stdlib only, offline."""
import contextlib
import io
import json
import os
import tempfile
import unittest

import price_pools as pp
import verify_batch as vb

HERE = os.path.dirname(os.path.abspath(__file__))
DEPLOY = os.path.join(os.path.dirname(os.path.dirname(HERE)), "docs", "portal9", "deploy")
PREDICTED = os.path.join(DEPLOY, "portal9-predicted-addresses.anvil.json")
HAS_BUILD = os.path.isdir(vb.OUT) and any(n.startswith("ArgusV6") for n in os.listdir(vb.OUT))


def cfg():
    with open(os.path.join(DEPLOY, "portal9-deploy-config.json")) as f:
        c = json.load(f)
    with open(os.path.join(DEPLOY, "portal9-deploy-config.anvil.json")) as f:
        c["addresses"] = json.load(f)["addresses"]
    c["addresses"]["safe"] = "0x" + "5a" * 20
    c["quotes"]["WETH"]["admitAtDeploy"] = False  # run A12's committed state, pinned here whatever the file says
    return c



def cfg_file(c):
    """Run A21 (T2): a config written to a file (a price-pools batch names the sha256 of the file it was built from)."""
    import tempfile
    p = os.path.join(tempfile.mkdtemp(), "portal9-deploy-config.temp.json")
    with open(p, "w") as f:
        json.dump(c, f)
    return p

def load_anvil_like():
    with open(os.path.join(os.path.dirname(os.path.dirname(HERE)), "docs", "portal9", "deploy",
                           "portal9-deploy-config.anvil.json")) as f:
        c = json.load(f)
    a = c["addresses"]
    for k in ("buybackWallet", "teamWallet"):
        a[k] = a[k] or "0x" + "3" * 40
    return c


class Rules(unittest.TestCase):
    def two(self):
        return [{"venue": "AERO_LITE_TWAP", "twapWindow": 600, "minLiquidity": "5", "pool": "0x" + "0a" * 20},
                {"venue": "UNI_V3_TWAP", "twapWindow": 960, "minLiquidity": "7", "pool": "0x" + "0b" * 20}]

    def test_the_registrys_rules(self):
        P = self.two()
        v4 = {"venue": "UNI_V4_SPOT", "twapWindow": 0, "minLiquidity": "1", "pool": "0x" + "00" * 20, "poolId": "0x" + "1" * 64}
        self.assertEqual(vb.pool_rule_problems(P, 25), [])
        self.assertEqual(vb.pool_rule_problems([P[0]], 0), [])
        self.assertEqual(vb.pool_rule_problems([P[0], v4], 25), [])  # TWAP + v4: allowed (R-QR-3)
        self.assertIn("not 1 to 3", vb.pool_rule_problems([], 0)[0])
        self.assertIn("not 1 to 3", vb.pool_rule_problems(P + P, 25)[0])
        self.assertIn("PrimaryMustBeTwap", vb.pool_rule_problems([v4, P[0]], 25)[0])
        self.assertIn("TooManyCurrentPricePools", vb.pool_rule_problems([P[0], v4, dict(v4, poolId="0x" + "2" * 64)], 25)[0])
        self.assertIn("v4 pool next to two TWAPs", vb.pool_rule_problems(P + [v4], 25)[0])
        self.assertIn("under 600 s", vb.pool_rule_problems([dict(P[0], twapWindow=599)], 0)[0])
        self.assertIn("not > 0", vb.pool_rule_problems([dict(P[0], minLiquidity="0")], 0)[0])
        self.assertIn("DuplicatePool", vb.pool_rule_problems([P[0], dict(P[0])], 25)[0])
        self.assertIn("BadMaxDeviation", vb.pool_rule_problems([P[0]], 25)[0])
        self.assertIn("BadMaxDeviation", vb.pool_rule_problems(P, 0)[0])
        self.assertIn("BadMaxDeviation", vb.pool_rule_problems(P, 10_001)[0])

    def test_the_committed_routes_pass_the_rules(self):
        c = cfg()
        for name, q in c["quotes"].items():
            if q["isUsd"]:
                continue
            self.assertEqual(vb.pool_rule_problems(q["pricePools"], q["maxDeviationBps"]), [], name)

    def test_check_refuses_the_wrong_admission_state_and_bad_pools(self):
        c = cfg()
        self.assertFalse(c["quotes"]["WETH"]["admitAtDeploy"])
        pp.check(c, "WETH", admit=True)  # 6.4: admitted later
        pp.check(c, "EURC", admit=False)  # 6.5: pools of an admitted quote
        with self.assertRaisesRegex(vb.Refused, "pass --admit"):
            pp.check(c, "WETH", admit=False)
        with self.assertRaisesRegex(vb.Refused, "EURC is admitted \\(the config"):  # run A21 (T4): the source named
            pp.check(c, "EURC", admit=True)
        with self.assertRaisesRegex(vb.Refused, "USD quote"):
            pp.check(c, "USDC", admit=False)
        with self.assertRaisesRegex(vb.Refused, "no quote"):
            pp.check(c, "GOLD", admit=False)
        c["quotes"]["EURC"]["maxDeviationBps"] = 20_000  # above 10,000 (two pools), or non-zero (one pool): either way refused
        with self.assertRaisesRegex(vb.Refused, "BadMaxDeviation"):
            pp.check(c, "EURC", admit=False)

    def test_A18_pools_on_known_venues_only_a_post_deploy_one_allowed(self):
        """Run A18 item 2: a price-pools batch runs after the deploy, so a pool on Aero's 0x7F83 (POST-DEPLOY, after
        runbook 6.7) passes the offline check; an unknown factory, or a known one under another kind, is refused."""
        new = {"venue": "AERO_LITE_TWAP", "factory": "0x7F83235643181E440433400a027618Cd50879751", "pool": "0x6f57b4c22155cef09f17184c954f227ff0493742",
               "twapWindow": 900, "minLiquidity": "5"}
        c = cfg()
        c["quotes"]["EURC"]["pricePools"].append(dict(c["quotes"]["EURC"]["pricePools"][0], **new))
        c["quotes"]["EURC"]["maxDeviationBps"] = 25
        self.assertEqual(vb.pool_venue_problems(c["quotes"]["EURC"]["pricePools"]), [])
        pp.check(c, "EURC", admit=False)
        bad = json.loads(json.dumps(c))
        bad["quotes"]["EURC"]["pricePools"][1]["factory"] = "0x" + "7f" * 20
        with self.assertRaisesRegex(vb.Refused, "not a known price venue"):
            pp.check(bad, "EURC", admit=False)
        bad["quotes"]["EURC"]["pricePools"][1].update(factory=new["factory"], venue="UNI_V3_TWAP")
        with self.assertRaisesRegex(vb.Refused, "not a 'UNI_V3_TWAP' venue"):
            pp.check(bad, "EURC", admit=False)
        with self.assertRaisesRegex(vb.Refused, "not on a known price venue"):
            vb.expected_pricepools(bad, {"line": {"QuoteRegistry": "0x" + "9" * 40}}, {}, "EURC", False)

    def test_batch_kind_names_the_two_procedures(self):
        self.assertEqual(vb.batch_kind({"meta": {"name": "Portal 9 price pools WETH (runbook 6.4)"}}), ("pricepools-admit", "WETH"))
        self.assertEqual(vb.batch_kind({"meta": {"name": "Portal 9 price pools EURC (runbook 6.5)"}}), ("pricepools", "EURC"))
        with self.assertRaises(vb.Refused):
            vb.batch_kind({"meta": {"name": "Portal 9 price pools EURC (runbook 6.6)"}})


class Manifest(unittest.TestCase):
    def test_manifest_for_follows_the_config_variant(self):
        self.assertEqual(os.path.basename(vb.manifest_for("/d/portal9-deploy-config.json")), "portal9-canary-manifest.json")
        self.assertEqual(os.path.basename(vb.manifest_for("/d/portal9-deploy-config.anvil.json")), "portal9-canary-manifest.anvil.json")
        self.assertIsNone(vb.manifest_for("/d/other.json"))

    def test_load_manifest_and_use_manifest(self):
        d = tempfile.mkdtemp()
        p = os.path.join(d, "portal9-canary-manifest.json")
        with open(p, "w") as f:
            json.dump({"skipped": [{"name": "WETH"}], "dropped": [{"name": "GBPA"}]}, f)
        self.assertEqual(vb.load_manifest(p), ({"WETH"}, {"GBPA"}))
        self.assertEqual(vb.load_manifest(os.path.join(d, "none.json")), (set(), set()))
        with open(p, "w") as f:
            json.dump({"skipped": "x"}, f)
        with self.assertRaises(vb.Refused):
            vb.load_manifest(p)
        try:
            vb.use_manifest(os.path.join(d, "none.json"))
            self.assertEqual(vb._MANIFEST["path"], None)
        finally:
            vb.use_manifest(None)

    def test_a_skipped_or_dropped_canary_batch_is_refused(self):
        d = tempfile.mkdtemp()
        p = os.path.join(d, "portal9-canary-manifest.json")
        with open(p, "w") as f:
            json.dump({"skipped": [{"name": "XAUM"}], "dropped": []}, f)
        try:
            vb.use_manifest(p)
            with self.assertRaisesRegex(vb.Refused, "XAUM is skipped"):
                vb.check_arguments({"meta": {"name": "Portal 9 canary XAUM (10 step 6)"}, "transactions": []}, cfg(), {}, {}, rpc=None)
        finally:
            vb.use_manifest(None)


@unittest.skipUnless(HAS_BUILD, "no build in contracts-portal9/out (forge build script)")
class Bundle(unittest.TestCase):
    def test_bundle_builds_the_admission_and_verify_batch_rederives_it(self):
        c = cfg()
        with open(PREDICTED) as f:
            pred = json.load(f)
        batch, notes = pp.build(c, pred, "WETH", True, PREDICTED, cfg_file(c))
        self.assertEqual(len(batch["transactions"]), 2)
        self.assertEqual(batch["meta"]["name"], "Portal 9 price pools WETH (runbook 6.4)")
        self.assertTrue(all(t["to"] == pred["line"]["QuoteRegistry"] for t in batch["transactions"]))
        self.assertEqual(batch["transactions"][0]["data"][:10], vb.selector("admitQuote(address,uint8,bool,uint256,uint8)"))
        self.assertEqual(batch["transactions"][1]["data"][:10], vb.selector(vb.PPS_SIG))
        self.assertEqual(batch["meta"]["checksum"], pp.deploy_tool().tx_builder_checksum(batch))
        idx = vb.abi_index()
        self.assertEqual(vb.check_arguments(batch, c, pred, idx), "pricepools-admit")
        lines, tx = vb.check_batch(batch, c, idx, vb.names(c, pred), vb.multisend_call_only())
        self.assertEqual(len(lines), 2)
        # a changed pool, band or admission argument is refused
        bad = json.loads(json.dumps(batch))
        bad["transactions"] = bad["transactions"][1:]
        with self.assertRaises(vb.Refused):
            vb.check_arguments(bad, c, pred, idx)
        c2 = json.loads(json.dumps(c))
        c2["quotes"]["WETH"]["pricePools"][0]["twapWindow"] = 660
        with self.assertRaises(vb.Refused):
            vb.check_arguments(batch, c2, pred, idx)
        # 6.5: setPricePools only, EURC's pools (its v3 pool alone since run A17)
        b5, _ = pp.build(c, pred, "EURC", False, PREDICTED, cfg_file(c))
        self.assertEqual((len(b5["transactions"]), b5["meta"]["name"]), (1, "Portal 9 price pools EURC (runbook 6.5)"))
        self.assertEqual(vb.check_arguments(b5, c, pred, idx), "pricepools")

    def test_D3_bundle_1_refuses_the_addon(self):
        """Run D3 (T2): verify_batch's bundle-1 check, in priceVenues and in a route, by the known list and by kind."""
        import arc_constants as ac
        c = load_anvil_like()
        rec = ac.known_venue_by_key("RECORDER", {"_standIns": {}})
        sigs = vb.sig_index(vb.abi_index())
        pred = {"line": {k: "0x" + "1" * 40 for k in ("QuoteRegistry", "LineControl", "FeeRouter", "UniV3TwapReader",
                                                      "AeroLiteTwapReader", "UniV4SpotReader", "BasketFactory", "Zap")}}
        bad = json.loads(json.dumps(c))
        bad["priceVenues"].append({"kind": "V4_RECORDED_TWAP", "factory": rec["factory"], "reader": rec["reader"]})
        with self.assertRaisesRegex(vb.Refused, "kind 'V4_RECORDED_TWAP' has no reader"):
            vb.expected_configure(bad, pred, sigs)
        bad = json.loads(json.dumps(c))
        bad["priceVenues"][0]["factory"] = rec["factory"]
        with self.assertRaisesRegex(vb.Refused, "not a DEPLOY venue of that kind"):
            vb.expected_configure(bad, pred, sigs)
        for venue, factory in (("SAFE_SET_PRICE", "0x" + "2" * 40), ("AERO_LITE_TWAP", rec["factory"])):
            bad = json.loads(json.dumps(c))
            bad["quotes"]["EURC"]["pricePools"][0].update(venue=venue, factory=factory)
            with self.assertRaisesRegex(vb.Refused, "never a deploy route"):
                vb.expected_configure(bad, pred, sigs)

    def test_A18_bundle_1_never_approves_a_post_deploy_venue(self):
        """Run A18 item 2: the configure bundle's re-derivation refuses a config whose priceVenues names 0x7F83 (in
        place of Aero Lite, or beside it): a post-deploy venue has its own batch (runbook 6.7)."""
        with open(PREDICTED) as f:
            pred = json.load(f)
        sigs = vb.sig_index(vb.abi_index())
        c = cfg()
        c["addresses"].update(buybackWallet="0x" + "b1" * 20, teamWallet="0x" + "b2" * 20)
        vb.expected_configure(c, pred, sigs)  # the committed venues: fine
        for change in ("replace", "add"):
            c2 = json.loads(json.dumps(c))
            new = {"kind": "AERO_LITE_TWAP", "factory": "0x7F83235643181E440433400a027618Cd50879751",
                   "reader": "ArgusV6AeroLiteTwapReader"}
            if change == "replace":
                c2["priceVenues"][1] = new
            else:
                c2["priceVenues"].append(new)
            with self.assertRaisesRegex(vb.Refused, "not a DEPLOY venue of that kind.*AERO_CL, POST_DEPLOY"):
                vb.expected_configure(c2, pred, sigs)
        c2 = json.loads(json.dumps(c))
        c2["priceVenues"][0]["factory"] = "0x" + "7f" * 20
        with self.assertRaisesRegex(vb.Refused, "not a DEPLOY venue"):
            vb.expected_configure(c2, pred, sigs)

    def test_cli_check_and_bundle(self):
        d = tempfile.mkdtemp()
        cp = os.path.join(d, "portal9-deploy-config.json")
        with open(cp, "w") as f:
            json.dump(cfg(), f)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(pp.main(["check", "--config", cp, "--quote", "WETH", "--admit"]), 0)
            self.assertEqual(pp.main(["check", "--config", cp, "--quote", "WETH"]), 1)
            self.assertEqual(pp.main(["bundle", "--config", cp, "--quote", "WETH", "--admit", "--predicted", PREDICTED,
                                      "--out", os.path.join(d, "b.json")]), 0)
        self.assertIn("every registry rule holds", out.getvalue())
        self.assertIn("REFUSED", out.getvalue())
        with open(os.path.join(d, "b.json")) as f:
            b = json.load(f)
        self.assertEqual(len(b["transactions"]), 2)
        self.assertTrue(os.path.exists(os.path.join(d, "b.md")))


NEW = "0x7F83235643181E440433400a027618Cd50879751"  # Aero's full-launch CL factory, a POST-DEPLOY venue (runbook 6.7)


def new_pool(pool, window=900, floor="1000000"):
    """A temp-config row on the post-deploy venue, as runbook 6.5's planned changes write it (the table row's values)."""
    zero = "0x" + "00" * 20
    return {"venue": "AERO_LITE_TWAP", "factory": NEW, "twapWindow": window, "minLiquidity": floor, "pool": pool,
            "poolId": "0x" + "00" * 32,
            "v4Key": {"currency0": zero, "currency1": zero, "fee": 0, "tickSpacing": 0, "hooks": zero}}


@unittest.skipUnless(HAS_BUILD, "no build in contracts-portal9/out (forge build script)")
class A18PlannedRoutes(unittest.TestCase):
    """Run A18 item 6 (runbook 6.5, "After 6.7"): price_pools.py builds each planned change from a temp config whose
    pools sit on Aero's 0x7F83, and verify_batch.py re-derives it offline and, on chain, only once the venue is approved."""
    EURC_NEW = "0x6f57b4c22155cef09f17184c954f227ff0493742"
    CIRBTC_NEW = "0x86a68d86465bcf19779454e1b4d31368740503c7"
    WETH_NEW = "0xad5eea00214715cce97cdc4d0d13e9ee2b57eace"
    GBPA_NEW = "0xf343cabe8bf938a7e413824caea37bfd7afa9708"

    def plan(self):
        """The four planned temp configs: (quote, admit, config)."""
        out = []
        c = cfg()  # 1. EURC [v3 primary, 0x7F83's EURC pool], band 25
        c["quotes"]["EURC"]["pricePools"].append(new_pool(self.EURC_NEW, 960, "40000000000"))
        c["quotes"]["EURC"]["maxDeviationBps"] = 25
        out.append(("EURC", False, c))
        c = cfg()  # 2. cirBTC: the Aero Lite second pool replaced by 0x7F83's, band 25
        c["quotes"]["cirBTC"]["pricePools"][1] = new_pool(self.CIRBTC_NEW, 600, "50000000000")
        out.append(("cirBTC", False, c))
        c = cfg()  # 3. WETH admitted on 0x7F83's pool alone, band 0
        c["quotes"]["WETH"]["pricePools"] = [new_pool(self.WETH_NEW, 840, "40000000000000000")]
        out.append(("WETH", True, c))
        c = cfg()  # 4. GBPA admitted on its 0x7F83 pool alone, band 0 (once it passes run A18's rules)
        c["quotes"]["GBPA"]["admitAtDeploy"] = False
        c["quotes"]["GBPA"]["pricePools"] = [new_pool(self.GBPA_NEW, 840, "3989017985911")]
        out.append(("GBPA", True, c))
        return out

    def test_each_planned_change_builds_and_rederives(self):
        import test_venues
        with open(PREDICTED) as f:
            pred = json.load(f)
        idx = vb.abi_index()
        for quote, admit, c in self.plan():
            pp.check(c, quote, admit)
            batch, notes = pp.build(c, pred, quote, admit, PREDICTED, cfg_file(c))
            self.assertEqual(len(batch["transactions"]), 2 if admit else 1, quote)
            self.assertEqual(batch["meta"]["name"], f"Portal 9 price pools {quote} (runbook {'6.4' if admit else '6.5'})")
            sig, args = vb.decode_call(batch["transactions"][-1]["data"], idx)
            self.assertEqual(sig, vb.PPS_SIG)
            specs, band = args["specs"], args["maxDeviationBps"]
            self.assertIn(NEW.lower(), [s["factory"] for s in specs], quote)  # a pool on the post-deploy venue
            if quote in ("EURC", "cirBTC"):  # the v3 pool stays primary (the bond rule), band 25
                self.assertEqual((specs[0]["factory"], specs[1]["factory"], band),
                                 ("0xf0db7b58379503491d857db50ac9ece64c653918", NEW.lower(), 25), quote)
            else:  # a one-pool admission on the new venue, band 0
                self.assertEqual((len(specs), band), (1, 0), quote)
            self.assertEqual(vb.check_arguments(batch, c, pred, idx), "pricepools-admit" if admit else "pricepools")
            q = c["quotes"][quote]
            approved = {s["factory"]: s["venue"] for s in q["pricePools"]}
            adm = [] if admit else [q["address"]]  # run A21 (T4): the registry's admitted(), read on chain
            node = test_venues.FakeNode(pred, approved={k: v for k, v in approved.items() if k.lower() != NEW.lower()},
                                        admitted=adm)
            with self.assertRaisesRegex(vb.Refused, "does not approve 0x7F83"):  # the 6.7 batch not executed yet
                vb.check_arguments(batch, c, pred, idx, rpc=node)
            node = test_venues.FakeNode(pred, approved=approved, admitted=adm)
            self.assertEqual(vb.check_arguments(batch, c, pred, idx, rpc=node), "pricepools-admit" if admit else "pricepools")
            # a planned change cannot slip a pool onto an unknown factory or under another kind
            bad = json.loads(json.dumps(c))
            bad["quotes"][quote]["pricePools"][-1]["factory"] = "0x" + "7f" * 20
            with self.assertRaisesRegex(vb.Refused, "not a known price venue"):
                pp.check(bad, quote, admit)


if __name__ == "__main__":
    unittest.main()


class T2PinnedToTheCommittedConfig(unittest.TestCase):
    """Run A21 (T2, Andrew's round 7): a --config's quotes are the committed deploy config's (each address and decimals),
    and a price-pools batch names the sha256 of the config file it was built from."""

    def test_T2_a_swapped_address_or_decimals_is_refused(self):
        c = cfg()
        pp.check(c, "WETH", True)
        bad = json.loads(json.dumps(c))
        bad["quotes"]["WETH"]["address"] = "0x" + "a7" * 20
        with self.assertRaisesRegex(vb.Refused, "quotes.WETH.address 0xa7a7.* is not the committed 0x128cC466"):
            pp.check(bad, "WETH", True)
        bad = json.loads(json.dumps(c))
        bad["quotes"]["EURC"]["decimals"] = 18  # another quote's decimals: every argument comes from --config
        with self.assertRaisesRegex(vb.Refused, "quotes.EURC.decimals 18 is not the committed 6"):
            pp.check(bad, "WETH", True)
        bad = json.loads(json.dumps(c))
        bad["quotes"]["FAKE"] = dict(c["quotes"]["WETH"])
        with self.assertRaisesRegex(vb.Refused, "quotes.FAKE is not a quote of the committed config"):
            pp.check(bad, "WETH", True)

    @unittest.skipUnless(HAS_BUILD, "no build in contracts-portal9/out (forge build script)")
    def test_T2_the_batch_names_its_config_and_verify_requires_it(self):
        c = cfg()
        with open(PREDICTED) as f:
            pred = json.load(f)
        path = cfg_file(c)
        batch, _ = pp.build(c, pred, "WETH", True, PREDICTED, path)
        self.assertEqual(batch["meta"]["portal9ConfigSha256"], vb.file_sha256(path))
        self.assertIn(f"file sha256 {vb.file_sha256(path)}", batch["meta"]["description"])
        vb.check_batch_config(batch, vb.file_sha256(path))
        with self.assertRaisesRegex(vb.Refused, "built from another config"):
            vb.check_batch_config(batch, "00" * 32)
        old = json.loads(json.dumps(batch))
        del old["meta"]["portal9ConfigSha256"]
        with self.assertRaisesRegex(vb.Refused, "names no config"):
            vb.check_batch_config(old, vb.file_sha256(path))
        vb.check_batch_config({"meta": {"name": "Portal 9 configure (10 step 4)"}}, "00" * 32)  # other kinds: no field


@unittest.skipUnless(HAS_BUILD, "no build in contracts-portal9/out (forge build script)")
class T4AdmittedFromTheChain(unittest.TestCase):
    """Run A21 (T4, Andrew's round 7): "After WETH or GBPA is admitted, no tool can replace its pool: price_pools.py:58-59
    decides 'admitted' from the config." With an RPC the registry's admitted() decides, and the tools say which source
    won; offline, the config's admitAtDeploy."""

    def setUp(self):
        import test_venues
        self.FakeNode = test_venues.FakeNode
        with open(PREDICTED) as f:
            self.pred = json.load(f)
        self.c = cfg()
        self.weth = self.c["quotes"]["WETH"]["address"]

    def test_T4_weth_admitted_after_the_deploy_gets_a_6_5_replacement(self):
        c, pred = self.c, self.pred
        self.assertFalse(c["quotes"]["WETH"]["admitAtDeploy"])
        node = self.FakeNode(pred, admitted=[self.weth], approved={s["factory"]: s["venue"]
                                                                    for s in c["quotes"]["WETH"]["pricePools"]})
        state = pp.admitted_state(c, pred, "WETH", node)
        self.assertEqual(state, (True, "the chain (QuoteRegistry.admitted at latest)"))
        with self.assertRaisesRegex(vb.Refused, "pass --admit"):  # offline, the config would refuse it (before run A21)
            pp.check(c, "WETH", False)
        pp.check(c, "WETH", False, state)  # on chain it is admitted: 6.5
        with self.assertRaisesRegex(vb.Refused, r"WETH is admitted \(the chain"):
            pp.check(c, "WETH", True, state)  # never admitted twice
        batch, _ = pp.build(c, pred, "WETH", False, PREDICTED, cfg_file(c), rpc=node)
        self.assertEqual(batch["meta"]["name"], "Portal 9 price pools WETH (runbook 6.5)")
        idx = vb.abi_index()
        self.assertEqual(vb.check_arguments(batch, c, pred, idx, rpc=node), "pricepools")
        with self.assertRaisesRegex(vb.Refused, r"admitted\(WETH\) is false on chain"):
            vb.check_arguments(batch, c, pred, idx, rpc=self.FakeNode(pred, admitted=[]))

    def test_T4_not_admitted_on_chain(self):
        c, pred = self.c, self.pred
        node = self.FakeNode(pred, admitted=[])
        state = pp.admitted_state(c, pred, "WETH", node)
        self.assertEqual(state[0], False)
        pp.check(c, "WETH", True, state)  # 6.4: the admission
        approved = {s["factory"]: s["venue"] for s in c["quotes"]["WETH"]["pricePools"]}
        batch, _ = pp.build(c, pred, "WETH", True, PREDICTED, cfg_file(c), rpc=self.FakeNode(pred, admitted=[]))
        self.assertEqual(vb.check_arguments(batch, c, pred, vb.abi_index(),
                                            rpc=self.FakeNode(pred, admitted=[], approved=approved)), "pricepools-admit")
        with self.assertRaisesRegex(vb.Refused, r"admitted\(WETH\) is true on chain: it is admitted already"):
            vb.check_arguments(batch, c, pred, vb.abi_index(), rpc=self.FakeNode(pred, admitted=[self.weth]))
        # EURC (admitAtDeploy true) found not admitted on chain: a 6.5 change is refused with the chain named
        with self.assertRaisesRegex(vb.Refused, r"EURC is not admitted \(the chain"):
            pp.check(c, "EURC", False, pp.admitted_state(c, pred, "EURC", node))
        self.assertEqual(pp.admitted_state(c, pred, "EURC")[1].split(" (")[0], "the config")
        # offline (anchors) the config still decides: an admission of an admitAtDeploy quote is refused
        with self.assertRaisesRegex(vb.Refused, "the config says admitAtDeploy true, so bundle 1 admitted it"):
            vb.expected_pricepools(c, pred, {}, "EURC", True)

    def test_T4_the_cli_names_the_source(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(pp.main(["check", "--config", cfg_file(self.c), "--quote", "WETH", "--admit"]), 0)
        self.assertIn("price pools WETH: not admitted, from the config (admitAtDeploy; offline", out.getvalue())
