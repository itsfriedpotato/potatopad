"""arc_constants.py (2026-10-06 (i), pre-handoff Lows 11 and 13): the known Arc values equal their sources, and both
committed configs hold them. Offline, stdlib only."""
import json
import os
import re
import tempfile
import unittest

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

    def test_an_unknown_quote_a_missing_pool_or_venue_is_refused(self):
        c = load("portal9-deploy-config.json")
        c["quotes"]["DOGE"] = {"address": "0x" + "1" * 40}
        c["quotes"]["EURC"]["pricePools"].pop()
        c["priceVenues"].pop()
        c["line"]["dexFactories"].pop()
        c["quotes"]["ARGUS"]["pricePools"][1]["poolId"] = "0x" + "2" * 64
        p = ac.infra_problems(c)
        for want in ("quotes.DOGE is not a quote", ".quotes.EURC.pricePools has 1 pool(s)", "priceVenues does not list",
                     "line.dexFactories does not list", ".quotes.ARGUS.pricePools[1].poolId is"):
            self.assertTrue(any(want in x for x in p), (want, p))
        c = load("portal9-deploy-config.json")
        del c["addresses"]["universalRouter"]
        self.assertTrue(any(".addresses.universalRouter is None" in x for x in ac.infra_problems(c)))

    def test_all_one_case_is_a_note_not_a_problem(self):
        c = load("portal9-deploy-config.json")
        c["addresses"]["universalRouter"] = ac.UNIVERSAL_ROUTER.upper().replace("0X", "0x")
        problems, notes = ac.eip55_problems(c)
        self.assertEqual(problems, [])
        self.assertIn(".addresses.universalRouter", notes)
        self.assertNotIn(".deploy.usdc", notes)  # no letters: nothing to checksum


if __name__ == "__main__":
    unittest.main()
