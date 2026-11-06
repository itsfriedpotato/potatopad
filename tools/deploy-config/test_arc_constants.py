"""arc_constants.py (2026-10-06 (i), pre-handoff Lows 11 and 13): the known Arc values equal their sources, and both
committed configs hold them. Offline, stdlib only."""
import contextlib
import io
import json
import os
import re
import tempfile
import unittest
from unittest import mock

import arc_constants as ac
import measure

HERE = os.path.dirname(os.path.abspath(__file__))
DEPLOY = os.path.join(os.path.dirname(os.path.dirname(HERE)), "docs", "portal9", "deploy")


def load(name):
    with open(os.path.join(DEPLOY, name)) as f:
        return json.load(f)


class Sources(unittest.TestCase):
    def test_each_constant_is_the_spec_headers_value(self):
        with open(ac.SPEC) as f:
            chain = next(line for line in f if line.startswith("| **Chain** |"))
        for name, want in (("PoolManager", ac.POOL_MANAGER), ("PositionManager", ac.POSITION_MANAGER),
                           ("Permit2", ac.PERMIT2), ("Universal Router", ac.UNIVERSAL_ROUTER)):
            m = re.search(re.escape(name) + r" `(0x[0-9a-fA-F]{40})`", chain)
            self.assertIsNotNone(m, name)
            self.assertEqual(m.group(1).lower(), want.lower(), name)

    def test_usdc_and_create2_are_the_specs_values(self):
        with open(ac.SPEC) as f:
            spec = f.read()
        self.assertIn(f"- **Quote:** the asset a launch trades against: USDC `{ac.USDC}`", spec)
        self.assertIn(f"`{ac.CREATE2_DEPLOYER}` (present on Arc)", spec)

    def test_measure_writes_the_same_values(self):
        self.assertEqual(measure.POOL_MANAGER, ac.POOL_MANAGER)
        self.assertEqual(measure.USDC, ac.USDC)
        with open(measure.__file__) as f:
            src = f.read()
        for v in (ac.POSITION_MANAGER, ac.UNIVERSAL_ROUTER, ac.CREATE2_DEPLOYER):
            self.assertIn(f'"{v}"', src)

    def test_every_mixed_case_constant_is_eip55(self):
        for v in (ac.POOL_MANAGER, ac.POSITION_MANAGER, ac.PERMIT2, ac.UNIVERSAL_ROUTER, measure.ARGUS_TOKEN,
                  measure.UNI_V3_FACTORY, measure.AERO_LITE_FACTORY, *measure.QUOTES.values()):
            self.assertEqual(ac.eip55(v), v, v)

    def test_the_canary_script_compiles_in_arcs_permit2(self):
        self.assertEqual(ac.permit2_in_script(), ac.PERMIT2)


class GeneratedSolidity(unittest.TestCase):
    """(j) M's ruling 1: ONE source of truth. The forge gate's pins (script/Portal9ArcConstants.sol) are generated from
    this module; a hand edit there, or a change here without `--write-sol`, fails `make ci` here."""

    def test_the_committed_solidity_is_what_the_generator_writes(self):
        with open(ac.SOL_PATH, encoding="utf-8") as f:
            got = f.read()
        self.assertEqual(got, ac.solidity(), "run: python3 tools/deploy-config/arc_constants.py --write-sol")
        self.assertEqual(ac.main(["--check-sol"]), 0)

    def test_check_sol_fails_on_drift(self):
        real = ac.SOL_PATH
        with tempfile.NamedTemporaryFile("w", suffix=".sol", delete=False) as f:
            f.write(ac.solidity().replace(ac.eip55(ac.POOL_MANAGER), ac.eip55("0x" + "8" * 40)))
        try:
            ac.SOL_PATH = f.name
            self.assertEqual(ac.main(["--check-sol"]), 1)
        finally:
            ac.SOL_PATH = real
            os.remove(f.name)

    def test_a_renamed_basket_is_refused(self):
        """(j) round-2 verification: the basket names go on chain (BasketFactory.create, immutable)."""
        c = load("portal9-deploy-config.json")
        self.assertEqual(ac.infra_problems(c), [])
        c["baskets"][1]["name"] = "USDC/ARGUS 60/40"
        self.assertTrue(any("baskets' names are" in p for p in ac.infra_problems(c)))

    def test_the_measured_tables_are_in_the_solidity(self):
        """Round 2: `_requireMeasuredPins`' tables are measure.py's values, through the same helpers infra_problems uses."""
        sol = ac.solidity()
        for i, s in enumerate(measure.QUOTE_ORDER):
            f = ac.quote_fields(s)
            self.assertIn(f'q[{i}] = Quote("{s}", {ac.eip55(measure.QUOTES[s])}, {str(f["isUsd"]).lower()}, '
                          f'{str(f["admitAtDeploy"]).lower()}, {f["flags"]}, {f["maxDeviationBps"]});', sol)
        self.assertEqual(sol.count("PricePool("), sum(len(ac.expected_pools(s)) for s in measure.QUOTE_ORDER) + 0)
        for z in ac.expected_zap():
            self.assertIn(ac.eip55(z), sol)
        c = load("portal9-deploy-config.json")
        self.assertEqual(c["zapPoolWhitelist"], ac.expected_zap())
        self.assertEqual(c["quoteOrder"], measure.QUOTE_ORDER)

    def test_every_pin_and_canonical_row_is_in_the_solidity(self):
        sol = ac.solidity()
        self.assertIn(f"uint256 internal constant CHAIN_ID = {measure.CHAIN_ID};", sol)
        self.assertEqual(measure.CHAIN_ID, 5042)
        for name, v, _ in ac.sol_pins():
            self.assertEqual(ac._constant_in(ac.SOL_PATH, name), ac.eip55(v), name)
        # the six config paths the gate compares, each pinned to the value the Python check uses
        by_path = {".addresses.poolManager": "POOL_MANAGER", ".addresses.positionManager": "POSITION_MANAGER",
                   ".addresses.universalRouter": "UNIVERSAL_ROUTER", ".deploy.usdc": "USDC",
                   ".addresses.create2Deployer": "CREATE2_DEPLOYER",
                   ".addresses.argusFeeOnTransferException": "ARGUS_TOKEN"}
        self.assertEqual(set(by_path), set(ac.FIXED))
        pins = {n: v for n, v, _ in ac.sol_pins()}
        for path, name in by_path.items():
            self.assertEqual(pins[name].lower(), ac.FIXED[path][0].lower(), path)
        singletons, handlers, proxies = ac._safe_rows()
        self.assertEqual(len(singletons), 4)
        self.assertEqual(len(handlers), 2)
        self.assertEqual(len(proxies), 2)
        for a, v, h in singletons + handlers:
            self.assertIn(f'({ac.eip55(a)}, "{v}", {h.lower()})', sol)
        for v, h in proxies:
            self.assertIn(f'("{v}", {h.lower()})', sol)

    def test_no_script_repeats_a_pinned_literal(self):
        """Round 1 L1: every script/*.sol but the generated file uses the generated constants, never a second copy of a
        pinned address or code hash."""
        script = os.path.dirname(ac.SOL_PATH)
        singletons, handlers, proxies = ac._safe_rows()
        values = {v.lower()[2:] for _, v, _ in ac.sol_pins()}
        values |= {a.lower()[2:] for a, _, _ in singletons + handlers}
        values |= {h.lower()[2:] for _, _, h in singletons + handlers} | {h.lower()[2:] for _, h in proxies}
        # round 2: the measured addresses the bundles send (quotes, pools, factories); the zero address excluded
        values |= {a.lower()[2:] for a in measure.QUOTES.values()} | {z.lower()[2:] for z in ac.expected_zap()}
        values |= {p[k].lower()[2:] for s in measure.QUOTE_ORDER for p in ac.expected_pools(s) for k in ("factory", "pool")}
        values |= {f.lower()[2:] for f in ac.DEX_FACTORY.values()}
        values.discard("0" * 40)
        names = sorted(n for n in os.listdir(script) if n.endswith(".sol") and n != os.path.basename(ac.SOL_PATH))
        self.assertIn("Portal9DeployBase.sol", names)
        for name in names:
            with open(os.path.join(script, name), encoding="utf-8") as f:
                src = f.read().lower()
            self.assertEqual({v for v in values if v in src}, set(), name)

    def test_no_script_overrides_the_canonical_safe_rows(self):
        """Round 1 L3: `_safeCanon` is virtual only for the offline gate tests; no script may override it."""
        script = os.path.dirname(ac.SOL_PATH)
        for name in os.listdir(script):
            if name.endswith(".sol") and name != "Portal9DeployBase.sol":
                with open(os.path.join(script, name), encoding="utf-8") as f:
                    self.assertNotIn("_safeCanon", f.read(), name)

    def test_the_canary_permit2_resolves_through_the_generated_file(self):
        self.assertEqual(ac._constant_in(ac.CANARY_SCRIPT, "PERMIT2"), "Portal9ArcConstants.PERMIT2")
        with tempfile.NamedTemporaryFile("w", suffix=".sol", delete=False) as f:
            f.write(ac.solidity().replace(ac.PERMIT2, "0x000000000022D473030F116dDEE9F6B43aC78BA4"))
        try:
            # a generated file holding another Permit2 is what the canary compiles in: the check sees it
            self.assertEqual(ac.permit2_in_script(sol=f.name), "0x000000000022D473030F116dDEE9F6B43aC78BA4")
        finally:
            os.remove(f.name)
        with tempfile.NamedTemporaryFile("w", suffix=".sol", delete=False) as f:
            f.write("    address internal constant PERMIT2 = Portal9ArcConstants.PERMIT2;\n")
        try:
            self.assertEqual(ac.permit2_in_script(f.name), ac.PERMIT2)
            self.assertIsNone(ac.permit2_in_script(f.name, sol="/nonexistent.sol"))
        finally:
            os.remove(f.name)


class Configs(unittest.TestCase):
    def test_both_committed_configs_hold_the_known_values(self):
        for name in ("portal9-deploy-config.json", "portal9-deploy-config.anvil.json"):
            c = load(name)
            self.assertEqual(ac.infra_problems(c), [], name)
            self.assertEqual(ac.eip55_problems(c)[0], [], name)

    def test_a_different_permit2_in_the_script_or_no_script_is_refused(self):
        c = load("portal9-deploy-config.json")
        with tempfile.NamedTemporaryFile("w", suffix=".sol", delete=False) as f:
            f.write("    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA4;\n")
        try:
            self.assertTrue(any("PERMIT2 is '0x000000000022D473030F116dDEE9F6B43aC78BA4'" in p
                                for p in ac.infra_problems(c, script=f.name)))
        finally:
            os.remove(f.name)
        self.assertTrue(any("PERMIT2 is None" in p for p in ac.infra_problems(c, script="/nonexistent.sol")))

    # ---------------------------------------------------------------- run A18 item 2: the known venues
    def test_A18_known_venues_are_measure_pys_venues_by_stage(self):
        """KNOWN_VENUES' DEPLOY rows are measure.py VENUE in order (bundle 1's priceVenues, one factory per kind), its
        POST-DEPLOY rows POST_DEPLOY_VENUE; every row names its kind's reader; Aero's 0x7F83 is POST-DEPLOY."""
        self.assertEqual([(v["key"], v["kind"], v["factory"]) for v in ac.deploy_venues()],
                         [(k, kind, f) for k, (kind, f) in measure.VENUE.items()])
        self.assertEqual([(v["key"], v["kind"], v["factory"]) for v in ac.post_deploy_venues()],
                         [("AERO_CL", "AERO_LITE_TWAP", "0x7F83235643181E440433400a027618Cd50879751")])
        self.assertEqual(ac.VENUE_FACTORY, {v["kind"]: v["factory"] for v in ac.deploy_venues()})
        for v in ac.KNOWN_VENUES:
            self.assertEqual(v["reader"], {"UNI_V3_TWAP": "ArgusV6UniV3TwapReader", "AERO_LITE_TWAP": "ArgusV6AeroLiteTwapReader",
                                           "UNI_V4_SPOT": "ArgusV6UniV4SpotReader",
                                           "V4_RECORDED_TWAP": "ArgusV6V4RecordedTwapReader",
                                           "SAFE_SET_PRICE": "ArgusV6SafePriceReader"}[v["kind"]], v["key"])
        self.assertEqual([v["key"] for v in ac.venues_of_kind("AERO_LITE_TWAP")], ["AERO", "AERO_CL"])
        self.assertEqual(ac.route_problems(), [])

    def test_D3_the_addons_rows_are_post_deploy_and_their_pins_are_the_predicted_files(self):
        """Run D3 (T2): one row per venue, POST_DEPLOY, every pin read from the predicted file: nothing written twice."""
        rehearsal = {"_standIns": {}}
        rows = ac.addon_venues(rehearsal)
        self.assertEqual([(v["key"], v["kind"], v["stage"], v["addon"]) for v in rows],
                         [("RECORDER", "V4_RECORDED_TWAP", ac.POST_DEPLOY, "anvil"),
                          ("SAFE_FEED", "SAFE_SET_PRICE", ac.POST_DEPLOY, "anvil")])
        with open(ac.ADDON_PREDICTED_FILES["anvil"]) as f:
            c = json.load(f)["contracts"]
        for v, venue, reader in zip(rows, ("ArgusV6V4PriceRecorder", "ArgusV6SafePriceFeed"),
                                    ("ArgusV6V4RecordedTwapReader", "ArgusV6SafePriceReader")):
            self.assertEqual((v["factory"], v["factoryCodeHash"], v["reader"], v["readerAddress"], v["readerCodeHash"]),
                             (c[venue]["address"], c[venue]["runtimeCodeHash"], reader, c[reader]["address"],
                              c[reader]["runtimeCodeHash"]))
        src = open(os.path.join(HERE, "arc_constants.py")).read()
        for v in rows:  # not hard-coded twice
            self.assertNotIn(v["factory"], src)
            self.assertNotIn(v["factoryCodeHash"], src)
        self.assertEqual(ac.addon_rows("anvil", "/nonexistent"), [])

    def test_D3_nothing_on_the_deploy_path_reads_the_addons_rows(self):
        self.assertEqual([v["key"] for v in ac.post_deploy_venues()], ["AERO_CL"])
        self.assertEqual(ac.route_problems(), [])
        self.assertEqual(ac.known_venue_by_key("AERO_CL")["key"], "AERO_CL")
        with self.assertRaises(KeyError):
            ac.known_venue_by_key("RECORDER")  # an add-on key names a row per kind of config
        self.assertEqual(ac.known_venue_by_key("RECORDER", {"_standIns": {}})["addon"], "anvil")

    def test_D3_an_addon_venue_is_known_to_its_own_kind_of_config_only(self):
        rec = ac.known_venue_by_key("RECORDER", {"_standIns": {}})
        self.assertIsNone(ac.pool_venue_problem("V4_RECORDED_TWAP", rec["factory"], {"_standIns": {}}))
        self.assertIn("not this config's", ac.pool_venue_problem("V4_RECORDED_TWAP", rec["factory"], {}))
        self.assertIn("not this config's", ac.pool_venue_problem("V4_RECORDED_TWAP", rec["factory"]))
        self.assertIn("not a 'SAFE_SET_PRICE' venue", ac.pool_venue_problem("SAFE_SET_PRICE", rec["factory"], {"_standIns": {}}))

    def test_D3_the_addons_kinds_and_venues_are_refused_at_deploy(self):
        """The preflight's and tools/portal9-deploy's check: named, by kind and by factory, as 0x7F83 is."""
        rec = ac.known_venue_by_key("RECORDER", {"_standIns": {}})
        c = load("portal9-deploy-config.json")
        c["priceVenues"].append({"kind": "V4_RECORDED_TWAP", "factory": rec["factory"], "reader": rec["reader"]})
        p = ac.infra_problems(c)
        self.assertTrue(any(".priceVenues[3] is the add-on's kind V4_RECORDED_TWAP" in x for x in p), p)
        self.assertTrue(any(".priceVenues[3] is the POST-DEPLOY venue RECORDER" in x for x in p), p)
        c = load("portal9-deploy-config.json")
        c["priceVenues"][1]["factory"] = rec["factory"]  # under an existing kind
        self.assertTrue(any(".priceVenues[1] is the POST-DEPLOY venue RECORDER" in x for x in ac.infra_problems(c)))
        c = load("portal9-deploy-config.json")
        c["quotes"]["cirBTC"]["pricePools"][1]["venue"] = "SAFE_SET_PRICE"
        p = ac.infra_problems(c)
        self.assertTrue(any(".quotes.cirBTC.pricePools[1].venue is the add-on's SAFE_SET_PRICE" in x for x in p), p)
        c = load("portal9-deploy-config.json")
        c["quotes"]["cirBTC"]["pricePools"][1]["factory"] = rec["factory"]
        self.assertTrue(any(".pricePools[1].factory is the POST-DEPLOY venue RECORDER" in x for x in ac.infra_problems(c)))
        bad = dict(measure.ROUTES, EURC={"pools": [("RECORDER", "0x" + "86" * 20)], "maxDeviationBps": 0})
        with mock.patch.object(measure, "ROUTES", bad):
            self.assertIn("add-on's venue RECORDER", ac.infra_problems(load("portal9-deploy-config.json"))[0])
        self.assertEqual(ac.TWAP_KINDS, ("UNI_V3_TWAP", "AERO_LITE_TWAP"))  # the deploy's floors take no add-on kind

    def test_D3_the_generated_library_names_the_kinds_and_keeps_the_lines_post_deploy_venue(self):
        sol = ac.solidity()
        self.assertIn('k[0] = "V4_RECORDED_TWAP";', sol)
        self.assertIn('k[1] = "SAFE_SET_PRICE";', sol)
        body = sol.split("function postDeployVenues() internal pure returns (KnownVenue[] memory v) {\n", 1)[1].split("    }\n", 1)[0]
        self.assertIn("v = new KnownVenue[](1);", body)

    def test_A18_each_cl_venues_pool_code_is_the_clone_of_its_pinned_implementation(self):
        """The pinned poolCodeHash of an Aero CL factory is keccak256 of the EIP-1167 clone of its pinned
        implementation (what every pool it creates holds); 0x7F83's pins as measured at PIN_VENUES_BLOCK."""
        for v in ac.KNOWN_VENUES:
            if v["poolImplementation"] is None:
                self.assertIsNone(v["poolCodeHash"], v["key"])
                continue
            clone = bytes.fromhex("363d3d373d3d3d363d73" + v["poolImplementation"][2:].lower() + "5af43d82803e903d91602b57fd5bf3")
            self.assertEqual(v["poolCodeHash"], "0x" + ac.keccak256(clone).hex(), v["key"])
            self.assertEqual(v["poolImplementation"], ac.eip55(v["poolImplementation"]), v["key"])
        cl = ac.known_venue_by_key("AERO_CL")
        self.assertEqual((cl["poolImplementation"], cl["tiers"], cl["stage"]),
                         ("0x1642634C8CB1C9f1B84c9a1a08534F8c3F4E89f8", [1, 10, 50, 100, 150, 200, 250], ac.POST_DEPLOY))
        self.assertEqual(ac.known_venue_by_key("V3")["poolInitCodeHash"],
                         "0xe34f199b19b2b4f47f68442619d555527d244f78a3297ea89325f843f87b8b54")
        with self.assertRaises(KeyError):
            ac.known_venue_by_key("AERO2")

    def test_A18_an_unknown_factory_or_a_kind_mismatch_is_refused_a_known_one_accepted(self):
        self.assertIsNone(ac.pool_venue_problem("AERO_LITE_TWAP", "0x7f83235643181e440433400a027618cd50879751"))
        self.assertIsNone(ac.pool_venue_problem("UNI_V3_TWAP", measure.UNI_V3_FACTORY))
        self.assertIn("not a known price venue", ac.pool_venue_problem("AERO_LITE_TWAP", "0x" + "7f" * 20))
        self.assertIn("not a 'UNI_V3_TWAP' venue", ac.pool_venue_problem("UNI_V3_TWAP", measure.AERO_CL_FACTORY))
        self.assertIn("not a known price venue", ac.pool_venue_problem("AERO_LITE_TWAP", None))

    def test_A18_the_deploy_config_refuses_the_post_deploy_venue_by_name(self):
        """infra_problems (preflight, tools/portal9-deploy) refuses 0x7F83 in priceVenues and in a route pool by name."""
        c = load("portal9-deploy-config.json")
        c["priceVenues"][1]["factory"] = measure.AERO_CL_FACTORY  # in place of Aero Lite
        p = ac.infra_problems(c)
        self.assertTrue(any(".priceVenues[1] is the POST-DEPLOY venue AERO_CL" in x for x in p), p)
        c = load("portal9-deploy-config.json")
        c["priceVenues"].append({"kind": "AERO_LITE_TWAP", "factory": measure.AERO_CL_FACTORY,
                                 "reader": "ArgusV6AeroLiteTwapReader"})  # a fourth venue
        p = ac.infra_problems(c)
        self.assertTrue(any(".priceVenues[3] is the POST-DEPLOY venue AERO_CL" in x for x in p), p)
        self.assertTrue(any("priceVenues does not list exactly" in x for x in p), p)
        c = load("portal9-deploy-config.json")
        c["quotes"]["cirBTC"]["pricePools"][1]["factory"] = measure.AERO_CL_FACTORY
        p = ac.infra_problems(c)
        self.assertTrue(any(".quotes.cirBTC.pricePools[1].factory is the POST-DEPLOY venue AERO_CL" in x for x in p), p)
        c = load("portal9-deploy-config.json")
        c["quotes"]["cirBTC"]["pricePools"][1]["factory"] = "0x" + "7f" * 20  # unknown: refused as before
        self.assertTrue(any(".quotes.cirBTC.pricePools[1].factory is" in x and "measure.py VENUE" in x
                            for x in ac.infra_problems(c)))

    def test_A18_routes_on_a_post_deploy_venue_refuse_every_config(self):
        bad = dict(measure.ROUTES, cirBTC={"pools": [measure.ROUTES["cirBTC"]["pools"][0], ("AERO_CL", "0x" + "86" * 20)],
                                           "maxDeviationBps": 25})
        with mock.patch.object(measure, "ROUTES", bad):
            p = ac.infra_problems(load("portal9-deploy-config.json"))
        self.assertEqual(len(p), 1)
        self.assertIn("POST-DEPLOY venue AERO_CL", p[0])
        with mock.patch.dict(measure.VENUE, {"AERO_CL": ("AERO_LITE_TWAP", measure.AERO_CL_FACTORY)}):
            self.assertTrue(any("is not KNOWN_VENUES' DEPLOY rows" in x for x in ac.route_problems()))

    def test_A18_the_generated_deploy_venues_are_unchanged_and_the_post_deploy_ones_apart(self):
        """priceVenues() (bundle 1, `_requireMeasuredPins`) returns exactly the three deploy venues, as before run A18;
        postDeployVenues() is a new function that nothing on the deploy path reads."""
        sol = ac.solidity()
        body = sol.split("function priceVenues() internal pure returns (Venue[] memory v) {\n", 1)[1].split("    }\n", 1)[0]
        self.assertEqual(body, "        v = new Venue[](3);\n"
                               "        v[0] = Venue(\"UNI_V3_TWAP\", 0xf0db7b58379503491d857dB50AC9ece64c653918);\n"
                               "        v[1] = Venue(\"AERO_LITE_TWAP\", 0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03);\n"
                               "        v[2] = Venue(\"UNI_V4_SPOT\", 0x8366a39CC670B4001A1121B8F6A443A643e40951);\n")
        self.assertIn("function postDeployVenues() internal pure returns (KnownVenue[] memory v) {", sol)
        self.assertIn('v[0] = KnownVenue("AERO_LITE_TWAP", 0x7F83235643181E440433400a027618Cd50879751, '
                      "0x1642634C8CB1C9f1B84c9a1a08534F8c3F4E89f8, ", sol)
        scripts = os.path.join(os.path.dirname(os.path.dirname(HERE)), "contracts-portal9", "script")
        for n in os.listdir(scripts):
            if n != "Portal9ArcConstants.sol":
                with open(os.path.join(scripts, n)) as f:
                    src = f.read()
                if n == "CheckPortal9.s.sol":  # run A21 (T6): read in the post-unpause stage only, after the deploy
                    src = "\n".join(ln for ln in src.splitlines() if not ln.lstrip().startswith("//"))  # code only
                    body = src.split("function _checkPostUnpause(", 1)[1].split("\n    }\n", 1)[0]
                    self.assertEqual(src.count("postDeployVenues"), body.count("postDeployVenues"), n)
                    self.assertEqual(src.count("_checkPostUnpause("), 2, n)  # its definition and one call
                    self.assertIn("if (post == 0) {\n            _ok(ArgusV6LineControl(expected.lineControl).launchesPaused()",
                                  src, n)  # the deploy stage (post 0) never reaches it
                    continue
                self.assertNotIn("postDeployVenues", src, n)  # not on the deploy path

    def test_an_unknown_quote_a_missing_pool_or_venue_is_refused(self):
        c = load("portal9-deploy-config.json")
        c["quotes"]["DOGE"] = {"address": "0x" + "1" * 40}
        c["quotes"]["cirBTC"]["pricePools"].pop()
        c["priceVenues"].pop()
        c["line"]["dexFactories"].pop()
        c["quotes"]["ARGUS"]["pricePools"].append(dict(c["quotes"]["ARGUS"]["pricePools"][0], poolId="0x" + "2" * 64))
        p = ac.infra_problems(c)
        for want in ("quotes.DOGE is not a quote", ".quotes.cirBTC.pricePools has 1 pool(s)", "priceVenues does not list",
                     "line.dexFactories does not list", ".quotes.ARGUS.pricePools has 2 pool(s)"):
            self.assertTrue(any(want in x for x in p), (want, p))
        c = load("portal9-deploy-config.json")
        del c["addresses"]["universalRouter"]
        self.assertTrue(any(".addresses.universalRouter is None" in x for x in ac.infra_problems(c)))

    def test_a_v4_route_pins_its_pool_id(self):
        """L11 (pymutate I5, which survived the regeneration window's full run): no route has a v4 pool since Tooling D1
        PRICE-1, so the v4 pool-id check is dormant. With EURC's pre-PRICE-1 v4 route put back ((500, 10), whose id is
        SPEC_V4_IDS["EURC"]), the right pool passes and a wrong pool id is refused."""
        n = len(measure.ROUTES["EURC"]["pools"])  # the route's TWAP pools (two in run A12, one since run A17); v4 after them
        route = dict(measure.ROUTES["EURC"], pools=[*measure.ROUTES["EURC"]["pools"], ("V4", (500, 10))])
        with mock.patch.dict(measure.ROUTES, {"EURC": route}):
            exp = ac.expected_pools("EURC")[n]
            self.assertEqual(exp["poolId"], measure.SPEC_V4_IDS["EURC"])
            c = load("portal9-deploy-config.json")
            pools = c["quotes"]["EURC"]["pricePools"]
            pool = dict(pools[0], venue=exp["kind"], factory=exp["factory"], pool=ac.ZERO, poolId=exp["poolId"],
                        v4Key=exp["v4Key"])
            pools.append(pool)
            at = f".quotes.EURC.pricePools[{n}].poolId"
            self.assertEqual([x for x in ac.infra_problems(c) if at in x], [])
            self.assertFalse(any("shape" in x for x in ac.infra_problems(c)), ac.infra_problems(c))
            pool["poolId"] = "0x" + "2" * 64
            self.assertTrue(any(at in x for x in ac.infra_problems(c)), ac.infra_problems(c))

    def test_all_one_case_is_a_note_not_a_problem(self):
        c = load("portal9-deploy-config.json")
        c["addresses"]["universalRouter"] = ac.UNIVERSAL_ROUTER.upper().replace("0X", "0x")
        problems, notes = ac.eip55_problems(c)
        self.assertEqual(problems, [])
        self.assertIn(".addresses.universalRouter", notes)
        self.assertNotIn(".deploy.usdc", notes)  # no letters: nothing to checksum


    def test_price1_eurc_and_argus_are_twap_only(self):
        """Tooling D1 PRICE-1 (M, 2026-10-08): EURC and ARGUS had one TWAP pool each and band 0. Run A12 (M,
        2026-10-25) reversed it for EURC only (two TWAP pools, the Aero Lite pool primary, band 25 bps). Run A17 (M,
        2026-10-27): EURC is TWAP-only again, on the Uniswap v3 fee-500 pool 0x6fd5F2fb... alone, band 0 (the Aero Lite
        pool drained, run A16b); ARGUS stays TWAP-only. No route anywhere puts a v4 spot pool next to two TWAPs; the
        committed configs agree. (The function keeps its indexed name.)"""
        self.assertEqual([v for v, _ in measure.ROUTES["ARGUS"]["pools"]], ["V3"])
        self.assertEqual(measure.ROUTES["ARGUS"]["maxDeviationBps"], 0)
        eurc = measure.ROUTES["EURC"]
        self.assertEqual([v for v, _ in eurc["pools"]], ["V3"])
        self.assertEqual(eurc["pools"][0][1], "0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1")
        self.assertEqual(eurc["maxDeviationBps"], 0)
        for sym, r in measure.ROUTES.items():
            venues = [v for v, _ in r["pools"]]
            self.assertFalse("V4" in venues and venues.count("V3") + venues.count("AERO") >= 2, sym)
            self.assertIn(venues[0], ("V3", "AERO"), sym)  # the primary is a TWAP
            self.assertEqual(r["maxDeviationBps"] == 0, len(venues) == 1, sym)  # band 0 iff one pool
        for name in ("portal9-deploy-config.json", "portal9-deploy-config.anvil.json"):
            c = load(name)
            self.assertEqual(c["quotes"]["ARGUS"]["maxDeviationBps"], 0, name)
            self.assertEqual([p["venue"] for p in c["quotes"]["ARGUS"]["pricePools"]], ["UNI_V3_TWAP"], name)
            self.assertEqual(c["quotes"]["EURC"]["maxDeviationBps"], 0, name)
            self.assertEqual([p["venue"] for p in c["quotes"]["EURC"]["pricePools"]], ["UNI_V3_TWAP"], name)
            self.assertEqual([p["pool"] for p in c["quotes"]["EURC"]["pricePools"]], [eurc["pools"][0][1]], name)
            self.assertEqual(c["zapPoolWhitelist"][0], eurc["pools"][0][1], name)  # the basket constituent's primary
            self.assertEqual(ac.infra_problems(c), [], name)


    def test_i2_all_seven_quotes_admitted_at_deploy(self):
        """Tooling D1 I2 (M, 2026-10-07): every quote was admitAtDeploy. Run A12 (M, 2026-10-25) reverses it for WETH
        and run A17 (M, 2026-10-27) for GBPA: each is a known, not-admitted quote (admitAtDeploy false, a
        notAdmittedReason naming its reading, its one pool still measured) in the generator, the generated Solidity and
        both committed configs; the other five are admitted with no reason. (The function keeps its indexed name; the
        count it pins is five.)"""
        self.assertEqual(list(measure.NOT_AT_DEPLOY), ["WETH", "GBPA"])
        self.assertIn("0.743x", measure.NOT_AT_DEPLOY["WETH"])
        self.assertIn("27,832,504", measure.NOT_AT_DEPLOY["WETH"])
        self.assertIn("0.000263x", measure.NOT_AT_DEPLOY["GBPA"])
        self.assertIn("28,070,266", measure.NOT_AT_DEPLOY["GBPA"])
        self.assertIn("0x7F83235643181E440433400a027618Cd50879751", measure.NOT_AT_DEPLOY["GBPA"])
        admitted = [q for q in measure.QUOTE_ORDER if q not in ("WETH", "GBPA")]
        self.assertEqual(admitted, ["USDC", "EURC", "cirBTC", "XAUM", "ARGUS"])
        self.assertEqual([q for q in measure.QUOTE_ORDER if ac.quote_fields(q)["admitAtDeploy"]], admitted)
        self.assertFalse(ac.quote_fields("WETH")["admitAtDeploy"])
        self.assertFalse(ac.quote_fields("GBPA")["admitAtDeploy"])
        with open(ac.SOL_PATH) as f:
            sol = f.read()
        self.assertEqual(sol.count(", false, true, "), 4)  # four non-USD quotes admitted
        self.assertEqual(sol.count(", false, false, "), 2)  # WETH and GBPA: not admitted at deploy
        self.assertIn('Quote("WETH", 0x128cC466B61f542da60c70e3aA11c10e19B84EDB, false, false, 0, 0);', sol)
        self.assertIn('Quote("GBPA", 0xbBe6aAB0Ed76e90AeA0d1cd978EC231c8AdCDF8b, false, false, 0, 0);', sol)
        for name in ("portal9-deploy-config.json", "portal9-deploy-config.anvil.json"):
            c = load(name)
            self.assertEqual([q for q in c["quoteOrder"] if c["quotes"][q]["admitAtDeploy"] is True], admitted, name)
            for q in ("WETH", "GBPA"):
                self.assertIs(c["quotes"][q]["admitAtDeploy"], False, (name, q))
                self.assertEqual(c["quotes"][q]["notAdmittedReason"], measure.NOT_AT_DEPLOY[q], (name, q))
                self.assertEqual(len(c["quotes"][q]["pricePools"]), 1, (name, q))  # its route is still measured
            self.assertEqual([q for q, v in c["quotes"].items() if "notAdmittedReason" in v], ["WETH", "GBPA"], name)


    def test_i5_gas_cap_and_twap_window_floors(self):
        """Tooling D1 I5 / DEPLOY-17: priceReadGasCap >= 150,000; every price pool a TWAP with twapWindow >= 600 s."""
        self.assertEqual((ac.MIN_PRICE_READ_GAS_CAP, ac.MIN_TWAP_WINDOW_S), (150_000, 600))
        for name in ("portal9-deploy-config.json", "portal9-deploy-config.anvil.json"):
            self.assertEqual(ac.floor_problems(load(name)), [], name)
        c = load("portal9-deploy-config.json")
        c["priceReadGasCap"] = 149_999
        self.assertTrue(any(".priceReadGasCap is 149999, below the floor 150,000" in x for x in ac.infra_problems(c)))
        c = load("portal9-deploy-config.json")
        c["priceReadGasCap"] = "150000"  # a string is not the integer
        self.assertTrue(any(".priceReadGasCap is '150000'" in x for x in ac.floor_problems(c)))
        c = load("portal9-deploy-config.json")
        c["quotes"]["GBPA"]["pricePools"][0]["twapWindow"] = 599
        self.assertEqual(ac.floor_problems(c), [".quotes.GBPA.pricePools[0].twapWindow is 599, below the floor 600 s "
                                                "(Tooling D1 I5 / DEPLOY-17)"])
        c["quotes"]["GBPA"]["pricePools"][0]["twapWindow"] = 600  # the floor itself passes
        self.assertEqual(ac.floor_problems(c), [])
        c["quotes"]["EURC"]["pricePools"].append(dict(c["quotes"]["EURC"]["pricePools"][0], venue="UNI_V4_SPOT",
                                                      twapWindow=0))
        i = len(c["quotes"]["EURC"]["pricePools"]) - 1  # 1 since run A17 (EURC on its v3 pool alone; 2 in run A12)
        self.assertTrue(any(f".quotes.EURC.pricePools[{i}].venue is 'UNI_V4_SPOT', not a TWAP" in x
                            for x in ac.floor_problems(c)))
        with open(ac.SOL_PATH) as f:
            sol = f.read()
        self.assertIn("uint256 internal constant MIN_PRICE_READ_GAS_CAP = 150000;", sol)
        self.assertIn("uint256 internal constant MIN_TWAP_WINDOW_S = 600;", sol)


    def test_i6_gate_and_safe_creation_trust_the_same_rows(self):
        """Tooling D1 I6: the forge gate's factory and SafeToL2Setup rows (generated) are measure.py's, which
        safe_creation.canonical_problems trusts too; the committed safeChecks rows are canonical."""
        import safe_creation
        with open(ac.SOL_PATH) as f:
            sol = f.read()
        for v, a, h in measure.SAFE_PROXY_FACTORIES + measure.SAFE_TO_L2_SETUPS:
            self.assertIn(f'= ({ac.eip55(a)}, "{v}", {h.lower()});', sol)
        self.assertEqual(safe_creation.canonical_problems(load("portal9-deploy-config.json")["safeChecks"]), [])


class RoundOne(unittest.TestCase):
    """2026-10-06 (i) review round 1: M1, M2, L1, L2, I1, I2."""

    def problems(self, mutate):
        c = load("portal9-deploy-config.json")
        mutate(c)
        return ac.infra_problems(c) + ac.eip55_problems(c)[0]

    def test_M1_each_v4_key_field_is_pinned(self):
        # Tooling D1 (PRICE-1): no route has a v4 pool any more, so every price pool's v4Key is pinned to zero.
        for sym in ("EURC", "ARGUS", "cirBTC"):
            for k, v in (("fee", 3000), ("tickSpacing", 60), ("hooks", "0x" + "11" * 20),
                         ("currency0", "0x" + "22" * 20), ("currency1", "0x" + "33" * 20)):
                p = self.problems(lambda c: c["quotes"][sym]["pricePools"][0]["v4Key"].__setitem__(k, v))
                self.assertTrue(any(f".quotes.{sym}.pricePools[0].v4Key.{k} is" in x for x in p), (sym, k, p))
        p = self.problems(lambda c: c["quotes"]["EURC"]["pricePools"][0]["v4Key"].__setitem__("fee", False))
        self.assertTrue(any("v4Key.fee is False" in x for x in p), p)  # pymutate I33: a bool is not the integer 0
        p = self.problems(lambda c: c["quotes"]["EURC"]["pricePools"][0]["v4Key"].__setitem__("fee", 500))
        self.assertTrue(any(".quotes.EURC.pricePools[0].v4Key.fee is 500" in x for x in p), p)  # TWAP: zero key
        p = self.problems(lambda c: c["quotes"]["EURC"]["pricePools"][0].__setitem__("pool", "0x" + "44" * 20))
        self.assertTrue(any(".quotes.EURC.pricePools[0].pool is" in x for x in p), p)

    def test_M2_dex_kind_ids_baskets_and_zap_whitelist_are_pinned(self):
        p = self.problems(lambda c: c["line"]["dexFactories"][0].__setitem__("kindId", 99))
        self.assertTrue(any(".line.dexFactories[0].kindId is 99" in x for x in p), p)
        p = self.problems(lambda c: c["baskets"][1]["constituentAddresses"].__setitem__(1, "0x" + "55" * 20))
        self.assertTrue(any(".baskets[1].constituentAddresses is" in x for x in p), p)
        p = self.problems(lambda c: c["baskets"].pop())
        self.assertTrue(any("baskets are" in x for x in p), p)
        p = self.problems(lambda c: c["zapPoolWhitelist"].append("0x000000000000000000000000000000000000dEaD"))
        self.assertTrue(any("zapPoolWhitelist is" in x for x in p), p)
        p = self.problems(lambda c: c["zapPoolWhitelist"].__setitem__(0, "0x" + "66" * 20))
        self.assertTrue(any("zapPoolWhitelist is" in x for x in p), p)
        p = self.problems(lambda c: c["quotes"].pop("GBPA"))
        self.assertTrue(any("quotes has" in x for x in p), p)

    def test_L1_malformed_shapes_are_problems_not_tracebacks(self):
        for mutate in (lambda c: c["priceVenues"][0].__setitem__("kind", []),
                       lambda c: c["line"]["dexFactories"][0].__setitem__("kind", []),
                       lambda c: c["quotes"]["EURC"].__setitem__("pricePools", None),
                       lambda c: c["quotes"].__setitem__("EURC", None),
                       lambda c: c.__setitem__("line", []),
                       lambda c: c["baskets"].__setitem__(0, None)):
            p = self.problems(mutate)
            self.assertTrue(p, mutate)

    def test_L2_an_uppercase_0X_prefix_is_refused(self):
        p = self.problems(lambda c: c["addresses"].__setitem__("safe", "0XaBcdef0000000000000000000000000000000001"))
        self.assertTrue(any("uppercase 0X prefix" in x for x in p), p)

    def test_I1_a_commented_out_or_second_permit2_declaration_is_not_read(self):
        decl = "address internal constant PERMIT2 = {};\n"
        other = "0x000000000022D473030F116dDEE9F6B43aC78BA4"
        for text in ("// " + decl.format(ac.PERMIT2), "/* " + decl.format(ac.PERMIT2) + " */",  # pymutate I38
                     "// " + decl.format(ac.PERMIT2) + "    " + decl.format(other),
                     "/* " + decl.format(ac.PERMIT2) + " */ " + decl.format(other),
                     decl.format(ac.PERMIT2) + decl.format(other)):
            with tempfile.NamedTemporaryFile("w", suffix=".sol", delete=False) as f:
                f.write(text)
            try:
                self.assertNotEqual(ac.permit2_in_script(f.name), ac.PERMIT2, text)
            finally:
                os.remove(f.name)

    def test_I2_a_duplicated_json_key_is_refused(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            f.write('{"addresses": {"universalRouter": "0x1", "universalRouter": "0x2"}}')
        try:
            with self.assertRaises(ac.DuplicateKey):
                ac.load_config(f.name)
        finally:
            os.remove(f.name)
        self.assertEqual(ac.load_config(os.path.join(DEPLOY, "portal9-deploy-config.json"))["chainId"], 5042)


class RoundTwo(unittest.TestCase):
    """2026-10-06 (i) review round 2: the admission fields, the order, duplicate entries, load errors."""

    def problems(self, mutate):
        c = load("portal9-deploy-config.json")
        mutate(c)
        return ac.infra_problems(c)

    def test_R2_admission_fields_and_quote_order_are_pinned(self):
        for sym, k, v in (("EURC", "isUsd", True), ("USDC", "isUsd", False), ("XAUM", "admitAtDeploy", False),
                          ("EURC", "admitAtDeploy", False), ("ARGUS", "flags", 0), ("EURC", "flags", 2),
                          ("EURC", "maxDeviationBps", 500), ("ARGUS", "maxDeviationBps", 25), ("EURC", "kind", "BASKET"),
                          ("EURC", "isUsd", 0)):
            p = self.problems(lambda c: c["quotes"][sym].__setitem__(k, v))
            self.assertTrue(any(f".quotes.{sym}.{k} is" in x for x in p), (sym, k, v, p))
        p = self.problems(lambda c: c["quoteOrder"].remove("WETH"))
        self.assertTrue(any("quoteOrder is" in x for x in p), p)
        p = self.problems(lambda c: c["quoteOrder"].reverse())
        self.assertTrue(any("quoteOrder is" in x for x in p), p)

    def test_R2_a_duplicated_venue_or_dex_entry_is_refused(self):
        p = self.problems(lambda c: c["priceVenues"].append(dict(c["priceVenues"][0])))
        self.assertTrue(any("priceVenues does not list" in x for x in p), p)
        p = self.problems(lambda c: c["line"]["dexFactories"].append(dict(c["line"]["dexFactories"][0])))
        self.assertTrue(any("line.dexFactories does not list" in x for x in p), p)

    def test_R2_a_file_that_does_not_load_is_a_refusal(self):
        for raw in (b"\xff\xfe{", b"{not json", b"[" * 100000 + b"]" * 100000):
            with tempfile.NamedTemporaryFile("wb", suffix=".json", delete=False) as f:
                f.write(raw)
            try:
                with self.assertRaises(ac.ConfigLoadError):
                    ac.load_config(f.name)
            finally:
                os.remove(f.name)


class R8T10EconomicPin(unittest.TestCase):
    """Round 8 (T10): a post-deploy temp config's minCrankRaw, windows and floors stay within AF-91's bands of the
    committed config's; Andrew's example (minCrankRaw x 1,000 and a 1,000,000 s window) is refused by every tool's check."""

    def cfg(self):
        return load("portal9-deploy-config.json")

    def test_R8_T10_the_committed_configs_pass(self):
        self.assertEqual(ac.economic_pin_problems(self.cfg()), [])
        self.assertEqual(ac.economic_pin_problems(load("portal9-deploy-config.anvil.json")), [])

    def test_R8_T10_andrews_example_is_refused(self):
        c = self.cfg()
        c["quotes"]["EURC"]["minCrankRaw"] = int(c["quotes"]["EURC"]["minCrankRaw"]) * 1000
        c["quotes"]["EURC"]["pricePools"][0]["twapWindow"] = 1_000_000
        bad = " ".join(ac.economic_pin_problems(c, out=io.StringIO()))
        self.assertIn("quotes.EURC.minCrankRaw 888258000 is not within 2x", bad)
        self.assertIn("quotes.EURC.pricePools[0].twapWindow 1000000 is not within 2x of the committed 960", bad)
        import verify_batch as vb
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump(c, f)
        self.addCleanup(os.remove, f.name)
        with self.assertRaisesRegex(vb.Refused, "round 8, T10"), contextlib.redirect_stdout(io.StringIO()):
            vb.config_identity(c, f.name)

    def test_R8_T10_a_remeasure_inside_the_bands_passes(self):
        c = self.cfg()
        q = c["quotes"]["XAUM"]
        q["minCrankRaw"] = int(q["minCrankRaw"]) * 3 // 2
        q["pricePools"][0]["twapWindow"] = 1_200
        q["pricePools"][0]["minLiquidity"] = str(int(q["pricePools"][0]["minLiquidity"]) * 3)
        self.assertEqual(ac.economic_pin_problems(c), [])
        q["pricePools"][0]["minLiquidity"] = str(int(q["pricePools"][0]["minLiquidity"]) * 2)  # now 6x: out
        self.assertTrue(any("minLiquidity" in b for b in ac.economic_pin_problems(c)))

    def test_R8_T10_a_new_pool_is_banded_by_the_primary_window(self):
        c = self.cfg()
        new = dict(c["quotes"]["WETH"]["pricePools"][0], pool="0xad5eea00214715cce97cdc4d0d13e9ee2b57eace",
                   factory="0x7F83235643181E440433400a027618Cd50879751", minLiquidity="1")
        c["quotes"]["WETH"]["pricePools"] = [dict(new, twapWindow=1_200)]  # 2x the committed 600: in
        self.assertEqual(ac.economic_pin_problems(c), [])
        c["quotes"]["WETH"]["pricePools"] = [dict(new, twapWindow=1_260)]
        self.assertTrue(any("pricePools[0].twapWindow 1260" in b for b in ac.economic_pin_problems(c)))

    def test_R8_T10_exact_fields(self):
        c = self.cfg()
        c["quotes"]["ARGUS"]["flags"] = 0
        c["quotes"]["WETH"]["admitAtDeploy"] = True
        bad = " ".join(ac.economic_pin_problems(c))
        self.assertIn("quotes.ARGUS.flags 0 is not the committed 2", bad)
        self.assertIn("quotes.WETH.admitAtDeploy True", bad)

    def test_R8_T10_an_out_of_band_value_needs_an_explicit_named_acceptance(self):
        c = self.cfg()
        c["quotes"]["WETH"]["minCrankRaw"] = int(c["quotes"]["WETH"]["minCrankRaw"]) * 3
        self.assertEqual(len(ac.economic_pin_problems(c)), 1)
        c[ac.ACCEPT_OUT_OF_BAND] = ["quotes.WETH.minCrankRaw"]
        out = io.StringIO()
        self.assertEqual(ac.economic_pin_problems(c, out=out), [])
        self.assertIn("WARNING: quotes.WETH.minCrankRaw", out.getvalue())
        c[ac.ACCEPT_OUT_OF_BAND] = ["quotes.WETH.minCrankRaw", "quotes.EURC.minCrankRaw"]  # EURC is in band
        self.assertTrue(any("names quotes.EURC.minCrankRaw" in b for b in ac.economic_pin_problems(c, out=io.StringIO())))
        c[ac.ACCEPT_OUT_OF_BAND] = "all"
        self.assertTrue(ac.economic_pin_problems(c))


if __name__ == "__main__":
    unittest.main()
