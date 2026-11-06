"""measure.py, run A12 (M, 2026-10-25): WETH out at deploy, EURC's second TWAP pool, the 10,000-block log chunk, the
cardinality guard, the factory enumeration (Uniswap v3 fee tiers, Aero Lite tick spacings, the v4 Initialize index with
its cursor) and the per-quote admission table. Offline, stdlib only: every chain read is a stub."""
import contextlib
import io
import json
import os
import tempfile
import unittest

import measure as m

AERO_EURC = "0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa"
V3_EURC = "0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1"
USDC = m.USDC.lower()


def w(x):
    return int(x) % (1 << 256)


class Rulings(unittest.TestCase):
    def test_log_chunk_is_the_hosts_10000_blocks(self):
        self.assertEqual(m.LOG_CHUNK, 10_000)

    def test_weth_is_not_at_deploy_with_its_reason(self):
        self.assertIn("WETH", m.NOT_AT_DEPLOY)  # run A17: GBPA too (the next test)
        self.assertIn("0x6F302dECb49fB30B2D2c609BDD16e04e7Dd096FC", m.NOT_AT_DEPLOY["WETH"])
        self.assertIn("runbook 6.4", m.NOT_AT_DEPLOY["WETH"])
        self.assertIn("WETH", m.ROUTES)  # its route is still measured

    def test_gbpa_is_not_at_deploy_with_its_reason(self):
        """Run A17 (M, 2026-10-27): GBPA out at deploy, as WETH; its Aero Lite route pool drained (run A16b)."""
        self.assertEqual(list(m.NOT_AT_DEPLOY), ["WETH", "GBPA"])
        self.assertIn("0x5e9331bf2731887556F7064CEBCA00BA6d0b02AE", m.NOT_AT_DEPLOY["GBPA"])
        self.assertIn("0xF343caBe8bF938a7E413824CAea37bFD7aFA9708", m.NOT_AT_DEPLOY["GBPA"])
        self.assertIn("runbook 6.4", m.NOT_AT_DEPLOY["GBPA"])
        self.assertIn("7 days", m.NOT_AT_DEPLOY["GBPA"])
        self.assertIn("GBPA", m.ROUTES)  # its route is still measured
        self.assertFalse(any("GBPA" in cs for _, _, cs in m.STANDARD_BASKETS))  # no basket waits on it

    def test_eurc_prices_from_two_twap_pools_aero_primary(self):
        # Run A17 (M, 2026-10-27): the v3 fee-500 pool alone, band 0; the Aero Lite pool is no longer a route pool.
        self.assertEqual(m.ROUTES["EURC"], {"pools": [("V3", V3_EURC)], "maxDeviationBps": 0})
        self.assertNotIn(AERO_EURC, [a for _, a in m.ROUTES["EURC"]["pools"]])
        self.assertEqual(m.route_key("EURC", "V3", V3_EURC), V3_EURC.lower())

    def test_no_route_has_a_v4_pool_next_to_two_twaps(self):
        for q, r in m.ROUTES.items():
            venues = [v for v, _ in r["pools"]]
            self.assertFalse("V4" in venues and venues.count("V3") + venues.count("AERO") >= 2, q)
            self.assertNotEqual(venues[0], "V4", q)
            self.assertLessEqual(len(venues), 3, q)


class CardinalityGuard(unittest.TestCase):
    def pool(self, card=1000, age=5000, init=True, liq=10, med=10):
        return {"venue": "UNI_V3_TWAP", "cardinality": card, "oldestObservationAgeS": age, "observationInitialized": init,
                "liquidity": liq, "liquidity7d": {"median": med}}

    def test_twap_readable_needs_cardinality_over_one_and_a_600s_ceiling(self):
        self.assertTrue(m.twap_readable(self.pool()))
        self.assertFalse(m.twap_readable(self.pool(card=1)))
        self.assertFalse(m.twap_readable(self.pool(card=0)))
        self.assertFalse(m.twap_readable(self.pool(init=False)))
        self.assertFalse(m.twap_readable(self.pool(age=599)))  # the ceiling rounds down to 540 s < 600
        self.assertTrue(m.twap_readable(self.pool(card=601, age=600)))
        self.assertFalse(m.twap_readable(self.pool(card=600, age=600)))  # card - 1 = 599

    def test_eligibility_reasons(self):
        self.assertEqual(m.eligibility(self.pool(), {"poolTvlUsd": 76_000}), (True, []))
        ok, why = m.eligibility(self.pool(card=1), {"poolTvlUsd": 76_000})
        self.assertFalse(ok)
        self.assertEqual(why, ["cardinality 1 <= 1: no observation history"])
        ok, why = m.eligibility(self.pool(liq=0, med=0), {"poolTvlUsd": 1_000})
        self.assertFalse(ok)
        self.assertEqual(why, ["liquidity 0 now", "7-day median L is 0", "pool balances $1,000 under R-QR-4's $30,000"])
        ok, why = m.eligibility({"venue": "UNI_V4_SPOT", "liquidity": 5, "liquidity7d": {"median": 5}}, {})
        self.assertFalse(ok)
        self.assertIn("cross-check only", why[0])

    def test_headroom_with_a_zero_floor_never_divides(self):
        self.assertEqual(m.headroom(5, None, 0)["min"], float("inf"))
        self.assertEqual(m.headroom(5, 4, 2), {"lNowOverFloor": 2.5, "harmonicOverFloor": 2.0, "min": 2.0})

    def test_propose_marks_a_cardinality_one_candidate_not_eligible_instead_of_dividing_by_zero(self):
        """Run A11's crash: a cardinality-1 pool. The route pool beside it is still proposed."""
        route = {"quote": "EURC", "index": 0, "route": True, "venue": "AERO_LITE_TWAP", "pool": AERO_EURC,
                 "quoteIsToken0": False, "feePpm": 500, "tickSpacing": 10, "sqrtPriceX96": int(1.06 * 2 ** 96),
                 "cardinality": 1000, "cardinalityNext": 1000, "oldestObservationAgeS": 999, "observationInitialized": True,
                 "liquidity": 10 ** 14, "balance0": 40_000 * 10 ** 6, "balance1": 36_000 * 10 ** 6,
                 "liquidity7d": {"min": 10 ** 13, "p5": 5 * 10 ** 13, "median": 10 ** 14, "max": 2 * 10 ** 14,
                                 "blocks": 100, "blocksBelow10pctOfMedian": 0},
                 "_segs": [(10 ** 14, 1_200_000)], "reconstructedEndL": 10 ** 14, "reconstructionMatches": True,
                 "swaps7d": 100, "swapBlocks7d": 100, "liquidityEvents7d": 0}
        dead = dict(route, index=None, route=False, venue="UNI_V3_TWAP", pool="0x" + "ab" * 20, cardinality=1,
                    cardinalityNext=1, oldestObservationAgeS=0, liquidity=5, balance0=1, balance1=1,
                    liquidity7d={"min": 0, "p5": 0, "median": 0, "max": 5, "blocks": 100, "blocksBelow10pctOfMedian": 0})
        meas = {"block": 1, "timestamp": 1_790_000_000, "historyBlocks": 1_200_000, "blockTimeS": 0.5,
                "quotes": {"EURC": {"decimals": 6}}, "pools": {AERO_EURC.lower(): route, dead["pool"]: dead}}

        class Ch:
            def twap(self, pool, window, block):
                self.called = (pool, window)
                return 600, 9 * 10 ** 13
        ch = Ch()
        pools, flags = m.propose(meas, ch)
        self.assertEqual(ch.called[0], AERO_EURC)  # never the dead pool: no division by its zero window
        d = pools[dead["pool"]]
        self.assertFalse(d["eligible"])
        self.assertIsNone(d["twapWindow"])
        self.assertIn("cardinality 1 <= 1", d["reason"])
        self.assertTrue(pools[AERO_EURC.lower()]["eligible"])
        self.assertGreaterEqual(pools[AERO_EURC.lower()]["twapWindow"], m.WINDOW_FLOOR_S)
        self.assertFalse(any("ROUTE POOL NOT ELIGIBLE" in f for f in flags))  # a candidate: a table row, not a flag
        adm = m.admission(meas, pools)["EURC"]
        self.assertEqual(adm["routes"], [AERO_EURC.lower()])
        self.assertEqual(adm["winner"], AERO_EURC.lower())
        self.assertFalse(adm["winnerOutsideRoutes"])
        self.assertEqual([c["eligible"] for c in adm["candidates"]], [True, False])
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            m.print_admission("test", {"EURC": adm})
            m.summarize("t", meas, pools)
        self.assertIn("not eligible: cardinality 1 <= 1", buf.getvalue())

    def test_a_route_pool_that_is_not_eligible_is_flagged(self):
        route = {"quote": "WETH", "index": 0, "route": True, "venue": "AERO_LITE_TWAP", "pool": "0x" + "cd" * 20,
                 "quoteIsToken0": False, "feePpm": 500, "tickSpacing": 10, "sqrtPriceX96": 2 ** 96, "cardinality": 1,
                 "cardinalityNext": 1, "oldestObservationAgeS": 0, "observationInitialized": True, "liquidity": 5,
                 "balance0": 1, "balance1": 1, "liquidity7d": {"min": 0, "p5": 0, "median": 0, "max": 5, "blocks": 1,
                                                                "blocksBelow10pctOfMedian": 0}, "_segs": [(5, 1)],
                 "reconstructedEndL": 5, "reconstructionMatches": True, "swaps7d": 0, "swapBlocks7d": 0,
                 "liquidityEvents7d": 0}
        meas = {"block": 1, "historyBlocks": 10, "blockTimeS": 0.5, "quotes": {"WETH": {"decimals": 18}},
                "pools": {route["pool"]: route}}
        pools, flags = m.propose(meas, None)  # ch is never used for a pool without a readable window
        self.assertTrue(any("ROUTE POOL NOT ELIGIBLE" in f for f in flags), flags)
        self.assertFalse(pools[route["pool"]]["eligible"])


class FakeChain:
    """call_words for the known TWAP factories: enabled fee tiers, getPool answers, tickSpacings. Run A18: per CL
    factory (Aero Lite `aero`, Aero's full-launch factory `aero_cl` with its own spacings); `no_code` lists factories
    with no code at the block (0x7F83 at the pin)."""
    def __init__(self, v3=None, aero=None, spacings=(1, 50, 100, 200, 2000, 10), tiers=(1, 10, 60, 200), aero_cl=None,
                 cl_spacings=(1, 10, 50, 100, 150, 200, 250), no_code=()):
        self.v3, self.aero, self.spacings, self.tiers = v3 or {}, aero or {}, spacings, tiers
        self.aero_cl, self.cl_spacings, self.no_code = aero_cl or {}, cl_spacings, {a.lower() for a in no_code}
        self.calls = []

    def has_code(self, address, block):
        return address.lower() not in self.no_code

    def call_words(self, to, data, block):
        self.calls.append((to, data[:10]))
        sel, cl = data[:10], to.lower() == m.AERO_CL_FACTORY.lower()
        if sel == m.SEL["feeAmountTickSpacing"]:
            fee = int(data[10:], 16)
            return [w(dict(zip(m.V3_FEE_TIERS, self.tiers)).get(fee, 0))]
        if sel == m.SEL["getPoolV3"]:
            fee = int(data[10 + 128:], 16)
            return [int(self.v3.get(fee, "0x0"), 16)]
        if sel == m.SEL["tickSpacings"]:
            sps = self.cl_spacings if cl else self.spacings
            return [32, len(sps)] + [w(x) for x in sps]
        if sel == m.SEL["getPoolAero"]:
            sp = m.signed(int(data[10 + 128:], 16), 256)
            return [int((self.aero_cl if cl else self.aero).get(sp, "0x0"), 16)]
        raise AssertionError(data)


class Enumeration(unittest.TestCase):
    def test_v3_and_aero_pools_at_every_enabled_tier_and_spacing(self):
        ch = FakeChain(v3={500: V3_EURC, 3000: "0x" + "11" * 20}, aero={1: AERO_EURC, 2000: "0x" + "22" * 20},
                       tiers=(0, 10, 60, 200))  # fee 100 disabled
        got = m.enumerate_factory_pools(ch, m.QUOTES["EURC"], 1)
        self.assertEqual(got, [("V3", V3_EURC.lower(), 500), ("V3", "0x" + "11" * 20, 3000),
                               ("AERO", AERO_EURC.lower(), 1), ("AERO", "0x" + "22" * 20, 2000)])
        self.assertEqual(sum(1 for _, s in ch.calls if s == m.SEL["getPoolV3"]), 3)  # not the disabled tier
        aero = [t for t, s in ch.calls if s == m.SEL["getPoolAero"]]
        self.assertEqual(aero.count(m.AERO_LITE_FACTORY), 6)
        self.assertEqual(aero.count(m.AERO_CL_FACTORY), 7)  # run A18: 0x7F83 at its seven spacings, no pool here

    def test_A18_every_known_factory_of_a_kind_is_enumerated_post_deploy_marked(self):
        """Run A18 item 2: Aero's full-launch factory 0x7F83 is enumerated at every one of its spacings (1, 10, 50,
        100, 150, 200, 250), its pools keyed AERO_CL (a POST-DEPLOY venue); a factory with no code at the block (0x7F83 at
        the pin) is skipped without a call."""
        new_eurc = "0x6f57b4c22155cef09f17184c954f227ff0493742"
        ch = FakeChain(v3={500: V3_EURC}, aero={1: AERO_EURC}, aero_cl={1: new_eurc, 250: "0x" + "33" * 20})
        got = m.enumerate_factory_pools(ch, m.QUOTES["EURC"], 28_173_121)
        self.assertEqual(got[-2:], [("AERO_CL", new_eurc, 1), ("AERO_CL", "0x" + "33" * 20, 250)])
        self.assertEqual([k for k, _, _ in got], ["V3", "AERO", "AERO_CL", "AERO_CL"])
        ch = FakeChain(v3={500: V3_EURC}, aero={1: AERO_EURC}, aero_cl={1: new_eurc}, no_code=[m.AERO_CL_FACTORY])
        got = m.enumerate_factory_pools(ch, m.QUOTES["EURC"], m.PIN_BLOCK)
        self.assertNotIn("AERO_CL", [k for k, _, _ in got])
        self.assertFalse([t for t, _ in ch.calls if t == m.AERO_CL_FACTORY])  # no call to a factory without code
        self.assertEqual(m.ALL_VENUES["AERO_CL"], ("AERO_LITE_TWAP", m.AERO_CL_FACTORY))
        self.assertNotIn("AERO_CL", m.VENUE)  # never a deploy venue

    def test_A18_a_post_deploy_venue_pool_is_never_a_deploy_route(self):
        """Run A18 item 2: ROUTES may name DEPLOY venues only; measure() refuses before any request otherwise."""
        self.assertEqual(m.route_venue_problems(), [])
        bad = dict(m.ROUTES, EURC={"pools": [("V3", V3_EURC), ("AERO_CL", "0x6f57b4c22155cef09f17184c954f227ff0493742")],
                                   "maxDeviationBps": 25})
        p = m.route_venue_problems(bad)
        self.assertEqual(len(p), 1)
        self.assertIn("POST-DEPLOY venue AERO_CL", p[0])
        self.assertIn("runbook 6.7", p[0])
        self.assertIn("unknown venue 'AERO2'", m.route_venue_problems({"X": {"pools": [("AERO2", "0x" + "1" * 40)]}})[0])
        saved = m.ROUTES
        try:
            m.ROUTES = bad

            class NoRpc:
                def __getattr__(self, name):
                    raise AssertionError("no request before the route check")
            with self.assertRaises(SystemExit) as e:
                m.measure(NoRpc(), 28_173_121)
            self.assertIn("POST-DEPLOY venue AERO_CL", str(e.exception))
        finally:
            m.ROUTES = saved

    def init_log(self, c0, c1, fee, spacing, hooks, block, pid=None):
        pid = pid or m.v4_pool_id(c1 if c0 == USDC else c0, fee, spacing)[0]
        pad = lambda a: "0x" + "00" * 12 + a[2:].lower()  # noqa: E731
        data = "0x" + "".join(format(w(x), "064x") for x in (fee, spacing, int(hooks, 16), 2 ** 96, 0))
        return {"topics": [m.T_INIT4, pid, pad(c0), pad(c1)], "data": data, "blockNumber": hex(block),
                "logIndex": "0x0", "address": m.POOL_MANAGER}

    def test_v4_index_scans_from_the_cursor_and_keeps_hookless_known_pairs_only(self):
        eurc = m.QUOTES["EURC"].lower()
        logs = [self.init_log(USDC, eurc, 500, 10, "0x" + "00" * 20, 2_000_100),
                self.init_log(USDC, eurc, 3000, 60, "0x" + "ab" * 20, 2_000_200),  # hooked: not a candidate
                self.init_log(USDC, "0x" + "99" * 20, 500, 10, "0x" + "00" * 20, 2_000_300),  # not a known quote
                self.init_log("0x" + "12" * 20, "0x" + "13" * 20, 500, 10, "0x" + "00" * 20, 2_000_400),  # no USDC
                self.init_log(m.QUOTES["WETH"].lower(), USDC, 100, 1, "0x" + "00" * 20, 2_050_000)]

        class Rpc:
            requests = cache_hits = 0
            ranges = []

            def logs(self, address, topics, frm, to):
                self.ranges.append((frm, to))
                return [lg for lg in logs if frm <= int(lg["blockNumber"], 16) <= to]
        rpc = Rpc()
        idx = m.load_v4_index(os.path.join(tempfile.mkdtemp(), "none.json"))
        self.assertEqual(idx["cursorBlock"], m.POOL_MANAGER_FROM_BLOCK - 1)
        idx, n = m.scan_v4_pools(rpc, 2_060_000, idx)
        self.assertEqual(n, 2_060_000 - m.POOL_MANAGER_FROM_BLOCK + 1)
        self.assertEqual(rpc.ranges[0][0], (m.POOL_MANAGER_FROM_BLOCK // m.LOG_CHUNK) * m.LOG_CHUNK)
        self.assertEqual(idx["cursorBlock"], 2_060_000)
        self.assertEqual(idx["initializeLogsSeen"], 5)
        self.assertEqual(sorted(p["quote"] for p in idx["pools"].values()), ["EURC", "WETH"])
        # a re-run at a block below the cursor scans nothing; above it, only the new blocks
        rpc.ranges.clear()
        idx, n = m.scan_v4_pools(rpc, 2_059_000, idx)
        self.assertEqual((n, rpc.ranges), (0, []))
        idx, n = m.scan_v4_pools(rpc, 2_070_000, idx)
        self.assertEqual((n, rpc.ranges[0][0]), (10_000, 2_060_000))
        # the pin filter: a pool initialised after the measuring block is not a candidate there
        self.assertEqual([p[0] for p in m.enumerate_v4_pools(idx, "WETH", 2_040_000)], [])
        self.assertEqual(len(m.enumerate_v4_pools(idx, "WETH", 2_050_000)), 1)
        self.assertEqual(m.enumerate_v4_pools(idx, "EURC", 2_070_000), [(m.v4_pool_id(eurc, 500, 10)[0], 500, 10)])
        d = tempfile.mkdtemp()
        m.save_v4_index(idx, os.path.join(d, "i.json"))
        back = m.load_v4_index(os.path.join(d, "i.json"))
        self.assertEqual((back["cursorBlock"], sorted(back["pools"])), (2_070_000, sorted(idx["pools"])))

    def test_a_bad_index_file_is_refused(self):
        d = tempfile.mkdtemp()
        with open(os.path.join(d, "i.json"), "w") as f:
            json.dump({"pools": []}, f)
        with self.assertRaises(SystemExit):
            m.load_v4_index(os.path.join(d, "i.json"))

    def test_candidates_cover_every_quote_and_a_missing_route_pool_refuses(self):
        v3 = {q: {} for q in m.QUOTES}
        ch = FakeChain(v3={500: V3_EURC}, aero={1: AERO_EURC})  # every quote answers these two (a stub)
        idx = {"cursorBlock": 10, "pools": {}}
        with self.assertRaises(SystemExit) as e:
            m.enumerate_candidates(ch, 1, idx)
        self.assertIn("ROUTES pool(s) not among the factories' live QUOTE/USDC pools", str(e.exception))
        self.assertIn("cirBTC", str(e.exception))

        class Every(FakeChain):  # every ROUTES pool answered by its factory
            def call_words(self, to, data, block):
                sel = data[:10]
                if sel in (m.SEL["getPoolV3"], m.SEL["getPoolAero"]):
                    quote = "0x" + data[10 + 24:10 + 64]
                    q = next(s for s, a in m.QUOTES.items() if a.lower() == quote)
                    kind = "V3" if sel == m.SEL["getPoolV3"] else ("AERO" if to == m.AERO_LITE_FACTORY else "AERO_CL")
                    key = int(data[10 + 128:], 16)
                    key = m.signed(key, 256) if kind == "AERO" else key
                    for k, ref in m.ROUTES.get(q, {"pools": []})["pools"]:
                        if k == kind and ((kind == "V3" and key == 500) or (kind == "AERO" and key == 1)):
                            return [int(ref, 16)]
                    return [0]
                return super().call_words(to, data, block)
        cands = m.enumerate_candidates(Every(), 1, idx)
        for q, r in m.ROUTES.items():
            for kind, ref in r["pools"]:
                self.assertIn(m.route_key(q, kind, ref), cands)
        self.assertEqual(cands[V3_EURC.lower()][:3], ("EURC", "V3", V3_EURC.lower()))


class PostDeployAdmission(unittest.TestCase):
    """Run A18 item 2: the admission table marks each candidate's venue and whether bundle 1 approves it; a pool on a
    post-deploy venue is never `winner` (runbook 6.7 first), only `postDeployWinner`."""
    def pool(self, q, key, venue_key, tvl, cost, route=False, index=None):
        venue, factory = m.ALL_VENUES[venue_key]
        return key, {"quote": q, "route": route, "index": index, "venue": venue, "factory": factory, "venueKey": venue_key,
                     "approvedAtDeploy": venue_key in m.VENUE, "feePpm": 500, "tickSpacing": 1, "liquidity": 10,
                     "liquidity7d": {"median": 10}, "swapBlocks7d": 5, "cardinality": 900, "oldestObservationAgeS": 9000}, \
            {"venue": venue, "eligible": True, "notEligible": [], "poolTvlUsd": tvl, "twapWindow": 900,
             "minLiquidity": 5, "costAtWindowUsd": cost, "feasible": True, "headroom": {"min": 2.0}}

    def test_winner_is_on_a_deploy_venue_and_the_post_deploy_best_is_named_apart(self):
        rows = [self.pool("EURC", V3_EURC.lower(), "V3", 97_000, 1_000, route=True, index=0),
                self.pool("EURC", "0x6f57b4c22155cef09f17184c954f227ff0493742", "AERO_CL", 426_000, 50_000),
                self.pool("EURC", AERO_EURC.lower(), "AERO", 31_000, 500)]
        meas = {"pools": {k: p for k, p, _ in rows}}
        adm = m.admission(meas, {k: r for k, _, r in rows})["EURC"]
        self.assertEqual(adm["winner"], V3_EURC.lower())  # not the deeper 0x7F83 pool
        self.assertFalse(adm["winnerOutsideRoutes"])
        self.assertEqual(adm["postDeployWinner"], "0x6f57b4c22155cef09f17184c954f227ff0493742")
        c = {x["key"]: x for x in adm["candidates"]}["0x6f57b4c22155cef09f17184c954f227ff0493742"]
        self.assertEqual((c["venueKey"], c["factory"], c["approvedAtDeploy"]), ("AERO_CL", m.AERO_CL_FACTORY, False))
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            m.print_admission("test", {"EURC": adm})
        self.assertIn("AERO_CL*", out.getvalue())
        self.assertIn("runbook 6.7 first", out.getvalue())
        self.assertIn("vkey", out.getvalue())

    def test_a_cl_pool_that_is_not_the_pinned_clone_is_not_eligible(self):
        p = {"venue": "AERO_LITE_TWAP", "cardinality": 900, "oldestObservationAgeS": 9000, "observationInitialized": True,
             "liquidity": 10, "liquidity7d": {"median": 10}, "poolCodeOk": False, "poolCodeHash": "0x" + "ab" * 32}
        ok, why = m.eligibility(p, {"poolTvlUsd": 400_000})
        self.assertFalse(ok)
        self.assertIn("not the pinned clone", why[0])
        self.assertEqual(m.eligibility(dict(p, poolCodeOk=True), {"poolTvlUsd": 400_000}), (True, []))


class A18ConcentrationRules(unittest.TestCase):
    """Run A18 item 4: history, the 7-day harmonic minimum against the floor, and the largest position's share, on
    fixtures shaped like run A16b's pools: GBPA's on 0x7F83 (one manager position burned and re-minted every few blocks,
    dust before it started) and EURC's v3 pool (resting liquidity minted before the window, several positions)."""
    MGR = "0x" + "a1" * 20

    def gbpa_like(self, frm=1_000, to=2_000):
        """Dust until block 1,500, then one position re-minted at a new range every 5 blocks (burn, then mint)."""
        evs, lo = [], -10
        for b in range(1_500, to, 5):  # each re-mint at a new range around the price (tick 0)
            if b > 1_500:
                evs.append({"block": b, "key": (b, 0), "type": "mod", "lower": lo, "upper": lo + 20, "delta": -10 ** 9,
                            "owner": self.MGR})
                lo = -11 if lo == -10 else -10
            evs.append({"block": b, "key": (b, 1), "type": "mod", "lower": lo, "upper": lo + 20, "delta": 10 ** 9,
                        "owner": self.MGR})
        return 1_000, 0, evs, frm, to  # start L: dust, tick 0

    def eurc_like(self, frm=1_000, to=2_000):
        """5e12 resting liquidity minted before the window; two LPs add 1e12 and 0.5e12 inside it; swaps."""
        evs = [{"block": 1_200, "key": (1_200, 0), "type": "mod", "lower": -100, "upper": 100, "delta": 10 ** 12,
                "owner": "0x" + "b1" * 20},
               {"block": 1_400, "key": (1_400, 0), "type": "mod", "lower": -50, "upper": 50, "delta": 5 * 10 ** 11,
                "owner": "0x" + "b2" * 20},
               {"block": 1_600, "key": (1_600, 0), "type": "swap", "liquidity": 65 * 10 ** 11, "tick": 3}]
        return 5 * 10 ** 12, 0, evs, frm, to

    def test_one_cycled_position_is_concentrated_and_resting_liquidity_is_not(self):
        g = m.position_concentration(*self.gbpa_like())
        self.assertGreater(g["largestShareMean"], 0.95)  # the dust weighs nothing; the one position is ~all the rest
        self.assertGreater(g["attributedMean"], 0.95)  # and the window's own logs explain it: a reliable reading
        self.assertGreater(g["liquidityEvents"], 150)  # burned and re-minted every 5 blocks
        self.assertGreater(g["blocksLargestOver90pct"], 450)
        e = m.position_concentration(*self.eurc_like())
        self.assertLess(e["largestShareMean"], 0.2)  # the largest in-window LP holds ~1/6 at most
        self.assertLess(e["attributedMean"], 0.25)  # most liquidity predates the window: a lower bound only
        self.assertIsNone(m.position_concentration(0, 0, [], 1, 10))  # never any liquidity: no reading

    def row(self, floor, hmin):
        return {"minLiquidity": floor, "harmonicMinAtWindow7d": hmin}

    def test_the_three_rules_and_their_defaults(self):
        self.assertEqual((m.A18_HARMONIC_MIN_OVER_FLOOR, m.A18_MAX_POSITION_SHARE), (0.25, 0.80))  # AF-315: M's rule
        conc = m.position_concentration(*self.gbpa_like())
        gbpa = {"codeAtHistoryStart": True, "positions7d": conc}
        r = m.a18_rules(gbpa, self.row(3_989_017_985_911, 25_469_788_285))  # A16b: 0.0064x its floor
        self.assertFalse(r["pass"])
        self.assertTrue(any(f.startswith("(b)") for f in r["fails"]) and any(f.startswith("(c)") for f in r["fails"]))
        r = m.a18_rules(dict(gbpa, codeAtHistoryStart=False), self.row(10, 20))
        self.assertTrue(any(f.startswith("(a)") for f in r["fails"]))
        eurc = {"codeAtHistoryStart": True, "positions7d": m.position_concentration(*self.eurc_like())}
        self.assertTrue(m.a18_rules(eurc, self.row(100, 150))["pass"])
        r = m.a18_rules(eurc, self.row(517_077_775_894, 248_148_882_455))  # EURC's v3 pool at the pin: 0.48x, passes M's rule
        self.assertEqual((r["pass"], r["harmonicMinOverFloor"]), (True, 0.4799))
        r = m.a18_rules(eurc, self.row(100, 24))
        self.assertEqual((r["pass"], r["harmonicMinOverFloor"]), (False, 0.24))
        self.assertTrue(m.a18_rules(eurc, self.row(100, 25))["pass"])  # at 0.25: passes
        self.assertIn("(b) no 7-day harmonic minimum", m.a18_rules(eurc, self.row(None, None))["fails"][0])

    def test_the_rules_are_advisory_columns_never_eligibility(self):
        p = {"venue": "AERO_LITE_TWAP", "cardinality": 900, "oldestObservationAgeS": 9000, "observationInitialized": True,
             "liquidity": 10, "liquidity7d": {"median": 10}, "codeAtHistoryStart": False}
        self.assertEqual(m.eligibility(p, {"poolTvlUsd": 400_000}), (True, []))  # (a) failing changes no verdict
        a = {"pass": False, "fails": ["(b) x"], "historyAtStart": True, "harmonicMinOverFloor": 0.0064,
             "largestPositionShare": 0.8997, "attributedShare": 0.9}
        self.assertEqual(m.a18_cols(a).split(), ["yes", "0.0064", "0.8997", "FAIL"])  # run A21 (T5): 4 dp, not 90%
        self.assertEqual(m.a18_cols(None).split(), ["-", "-", "-", "-"])


class KeepInputs(unittest.TestCase):
    def test_a_rehearsal_config_keeps_its_header_and_the_generated_comment_moves_aside(self):
        new = {"_comment": "generated", "status": "APPROVED", "addresses": {"safe": None}, "x": 1}
        old = {"_comment": "LOCAL ANVIL ONLY", "_standIns": {"safe": "stand-in"}, "_committedComment": "old",
               "status": "R18 rehearsal", "addresses": {"safe": "0x" + "01" * 20}}
        out = m.keep_inputs(json.loads(json.dumps(new)), old)
        self.assertEqual(list(out)[:3], ["_comment", "_standIns", "_committedComment"])
        self.assertEqual((out["_comment"], out["_committedComment"], out["status"]), ("LOCAL ANVIL ONLY", "generated", "R18 rehearsal"))
        self.assertEqual(out["addresses"]["safe"], "0x" + "01" * 20)
        self.assertEqual(out["x"], 1)
        plain = m.keep_inputs(json.loads(json.dumps(new)), {"addresses": {}})
        self.assertNotIn("_standIns", plain)


class CommittedConfigs(unittest.TestCase):
    def test_both_configs_carry_weth_not_admitted_and_eurc_on_two_pools(self):
        for name in ("portal9-deploy-config.json", "portal9-deploy-config.anvil.json"):
            with open(os.path.join(m.REPO, "docs", "portal9", "deploy", name)) as f:
                c = json.load(f)
            self.assertIs(c["quotes"]["WETH"]["admitAtDeploy"], False, name)
            self.assertEqual(c["quotes"]["WETH"]["notAdmittedReason"], m.NOT_AT_DEPLOY["WETH"], name)
            self.assertEqual([p["pool"] for p in c["quotes"]["EURC"]["pricePools"]], [V3_EURC], name)  # run A17
            self.assertEqual(c["quotes"]["EURC"]["maxDeviationBps"], 0, name)
            self.assertIs(c["quotes"]["GBPA"]["admitAtDeploy"], False, name)  # run A17
            self.assertEqual(c["quotes"]["GBPA"]["notAdmittedReason"], m.NOT_AT_DEPLOY["GBPA"], name)
            self.assertEqual(sum(1 for q in c["quoteOrder"] if c["quotes"][q]["admitAtDeploy"]), 5, name)
            self.assertIn("Five quotes", c["_committedComment" if "_standIns" in c else "_comment"], name)

    def test_the_v4_pool_index_is_committed_with_its_cursor(self):
        idx = m.load_v4_index()
        self.assertGreaterEqual(idx["cursorBlock"], 24_004_120)  # the fixed head of the committed measurement
        for p in idx["pools"].values():
            self.assertEqual(int(p["hooks"], 16), 0)
            self.assertIn(m.USDC.lower(), (p["currency0"], p["currency1"]))
            self.assertIn(p["quote"], m.QUOTES)


class D3AF315AF329(unittest.TestCase):
    """Run D3 (T5): M's thresholds in the tool; no PoolManager logs when no v4 pool is measured."""

    def test_AF_315_the_column_now_passes_what_m_passes(self):
        p = {"codeAtHistoryStart": True, "positions7d": {"largestShareMean": 0.8, "largestShareExact": 0.8, "attributedMean": 1.0}}
        self.assertTrue(m.a18_rules(p, {"minLiquidity": 100, "harmonicMinAtWindow7d": 25})["pass"])
        p["positions7d"].update(largestShareExact=0.80001, largestShareMean=0.8001)
        self.assertFalse(m.a18_rules(p, {"minLiquidity": 100, "harmonicMinAtWindow7d": 25})["pass"])

    def test_AF_329_no_query_without_a_v4_pool(self):
        class R:
            requests, cache_hits = 0, 0

            def __init__(self):
                self.seen = []

            def logs(self, address, topics, a, b):
                self.seen.append((address, topics, a, b))
                return []
        r = R()
        self.assertEqual(m.v4_history_logs(r, [], 1, 50_000), [])
        self.assertEqual(r.seen, [])
        self.assertEqual(m.v4_history_logs(r, ["0xid"], 1, 5), [])
        self.assertEqual(r.seen[0][1], [[m.T_SWAP4, m.T_MODLIQ], ["0xid"]])


def sampled(block, tick, liq, n):
    def w(v):
        return format(v % (1 << 256), "064x")
    return {"blockNumber": hex(block), "logIndex": "0x0", "data": "0x" + w(tick) + w(liq) + w(n),
            "topics": [m.T_SAMPLED, "0x" + "00" * 32]}


class D3RecordedRoute(unittest.TestCase):
    DAY = 86_400

    def series(self, days=7.0, step=30, liq=1000):
        """One sample every `step` seconds for `days`, ending at t = 0: (samples, times, now)."""
        n = int(days * self.DAY / step)
        samples = [(i + 1, 5, liq, i + 1) for i in range(n + 1)]
        times = {i + 1: -days * self.DAY + i * step for i in range(n + 1)}
        return samples, times, times[n + 1]

    def test_decode_and_the_current_run(self):
        s = m.decode_sampled([sampled(20, -7, 300, 2), sampled(10, 5, 200, 1)])
        self.assertEqual(s, [(10, 5, 200, 1), (20, -7, 300, 2)])
        self.assertEqual(m.current_run([(1, 0, 0, 8), (2, 0, 0, 1), (3, 0, 0, 2)]), [(2, 0, 0, 1), (3, 0, 0, 2)])
        self.assertEqual(m.current_run([(1, 0, 0, 8), (2, 0, 0, 9)]), [(1, 0, 0, 8), (2, 0, 0, 9)])
        twice = [(1, 0, 0, 1), (2, 0, 0, 2), (3, 0, 0, 1), (4, 0, 0, 2), (5, 0, 0, 1), (6, 0, 0, 2)]  # removed and re-added twice
        self.assertEqual(m.current_run(twice), twice[4:])
        self.assertEqual(m.current_run([]), [])

    def test_a_seven_days_of_samples(self):
        s, t, now = self.series(7.0)
        self.assertTrue(m.recorded_history(s, t, now, t[1])["pass"])
        s, t, now = self.series(6.9)
        self.assertFalse(m.recorded_history(s, t, now, t[1])["pass"])
        self.assertEqual(m.recorded_history([], {}, 0, 0), {"samples": 0, "ageS": 0, "maxGapS": None, "coversScan": False,
                                                            "pass": False})

    def test_a_older_than_the_scan_counts_from_the_scan(self):
        s, t, now = self.series(7.0)
        older = [(b, tk, l, n + 5) for b, tk, l, n in s]  # no n = 1 inside the scan
        r = m.recorded_history(older, t, now, now - 8 * self.DAY)
        self.assertEqual((r["coversScan"], r["ageS"]), (True, 8 * self.DAY))

    def test_a_a_gap_fails_and_the_gap_to_now_counts(self):
        s, t, now = self.series(7.0)
        self.assertEqual(m.recorded_history(s, t, now, t[1])["maxGapS"], 30)
        r = m.recorded_history(s, t, now + m.RECORDED_MAX_GAP_S, t[1])
        self.assertTrue(r["pass"])
        r = m.recorded_history(s, t, now + m.RECORDED_MAX_GAP_S + 1, t[1])
        self.assertFalse(r["pass"])
        t2 = dict(t)
        for b in t2:
            if b > len(s) // 2:
                t2[b] += m.RECORDED_MAX_GAP_S
        self.assertFalse(m.recorded_history(s, t2, t2[len(s)], t2[1])["pass"])

    def test_b_the_harmonic_minimum_against_the_floor(self):
        s, t, now = self.series(1.0, liq=1000)
        r = m.recorded_harmonic(s, t, now, 600, 3999)
        self.assertEqual((r["harmonicMin"], r["harmonicMinOverFloor"], r["pass"]), (1000, 0.25, True))
        r = m.recorded_harmonic(s, t, now, 600, 4001)
        self.assertEqual((r["harmonicMinOverFloor"], r["pass"]), (0.2499, False))

    def test_b_a_thin_spell_lowers_it_and_zero_is_zero(self):
        s, t, now = self.series(1.0, liq=1000)
        thin = [(b, tk, 10 if 100 <= b < 130 else l, n) for b, tk, l, n in s]
        r = m.recorded_harmonic(thin, t, now, 600, 100)
        self.assertLess(r["harmonicMin"], 40)
        zero = [(b, tk, 0 if b == 100 else l, n) for b, tk, l, n in s]
        r = m.recorded_harmonic(zero, t, now, 600, 100)
        self.assertEqual((r["harmonicMin"], r["pass"]), (0, False))
        r = m.recorded_harmonic(s[:2], t, t[2], 600, 100)  # the history is shorter than the window
        self.assertEqual((r["harmonicMin"], r["pass"]), (None, False))

    def test_b_the_last_samples_liquidity_holds_up_to_now(self):
        """A thin latest sample counts from its own time to now, as the recorder's mean does."""
        s = [(1, 5, 1000, 1), (2, 5, 10, 2)]
        r = m.recorded_harmonic(s, {1: 0, 2: 1000}, 2000, 600, 100)
        self.assertEqual((r["harmonicMin"], r["pass"]), (10, False))

    def test_sample_times_read_few_and_interpolate_many(self):
        class R:
            def __init__(self):
                self.reads = []

            def block(self, n):
                self.reads.append(n)
                return {"timestamp": hex(1000 + 2 * n)}
        r = R()
        blocks = list(range(10, 20))
        got = m.sample_times(r, blocks)
        self.assertEqual(sorted(r.reads), blocks)
        self.assertEqual(got[15], 1030)
        r = R()
        blocks = list(range(0, 5000))
        got = m.sample_times(r, blocks)
        self.assertLessEqual(len(r.reads), m.RECORDED_SAMPLE_TIMES + 1)
        self.assertIn(4999, r.reads)
        self.assertEqual(got[1234], 1000 + 2 * 1234)
        self.assertEqual(m.sample_times(r, []), {})

    def test_the_no_arbitrage_push_cost_is_design_5_2s(self):
        """The table of §5.2: y_v $50,000 at 1% / 1%: $25 for 5%, $414 for 2x; $1,000,000: $494 and $8,284."""
        self.assertEqual(round(m.no_arbitrage_push_cost_usd(50_000, 0.05, 100, 100)), 25)
        self.assertEqual(round(m.no_arbitrage_push_cost_usd(50_000, 1.0, 100, 100)), 414)
        self.assertEqual(round(m.no_arbitrage_push_cost_usd(1_000_000, 0.05, 100, 100)), 494)
        self.assertEqual(round(m.no_arbitrage_push_cost_usd(1_000_000, 1.0, 100, 100)), 8284)
        self.assertEqual(round(m.no_arbitrage_push_cost_usd(250_000, 1.0, 300, 500)), 8284)

    def test_the_depth(self):
        self.assertAlmostEqual(m.usdc_depth_usd(10 ** 12, 0, True, 6), 1_000_000, delta=1)
        self.assertAlmostEqual(m.usdc_depth_usd(10 ** 12, 0, False, 6), 1_000_000, delta=1)
        up = m.usdc_depth_usd(10 ** 12, 13_863, False, 6)  # tick 13,863 is about price 4: sqrt 2
        self.assertAlmostEqual(up / 1_000_000, 2, delta=0.01)
        self.assertAlmostEqual(m.usdc_depth_usd(10 ** 12, 13_863, True, 6) / 1_000_000, 0.5, delta=0.01)
        self.assertAlmostEqual(m.usdc_depth_usd(10 ** 24, 0, True, 18), 1_000_000, delta=1)

    def mod(self, block, lower, upper, delta, sender="aa", salt="01", index=0):
        def w(v):
            return format(v % (1 << 256), "064x")
        return {"blockNumber": hex(block), "logIndex": hex(index), "data": "0x" + w(lower) + w(upper) + w(delta) + salt.rjust(64, "0"),
                "topics": [m.T_MODLIQ, "0x" + "11" * 32, "0x" + "00" * 12 + sender * 20]}

    def test_c_a_lockers_pool_is_exempt(self):
        r = m.recorded_concentration(100, 0, [], 1, 10, True)
        self.assertTrue(r["exempt"] and r["pass"])
        self.assertIn("locker", r["why"])

    def test_c_everything_else_keeps_the_rule(self):
        logs = [self.mod(2, -10, 10, 100, "aa", "01")]
        r = m.recorded_concentration(0, 0, logs, 1, 100, False)
        self.assertEqual((r["exempt"], r["largestPositionShare"], r["pass"]), (False, 1.0, False))
        self.assertIsNone(m.recorded_concentration(0, 0, [], 1, 10, False)["largestPositionShare"])
        self.assertFalse(m.recorded_concentration(0, 0, [], 1, 10, False)["pass"])

    def test_c_tells_a_position_managers_tokens_apart_by_salt(self):
        logs = [self.mod(2, -10, 10, 50, "aa", "01", 0), self.mod(2, -10, 10, 50, "aa", "02", 1)]
        r = m.recorded_concentration(0, 0, logs, 1, 100, False)
        self.assertEqual((r["largestPositionShare"], r["pass"]), (0.5, True))


class FakeRouteNode:
    """The reads measure_recorded_route makes, at one block, with `days` of hourly samples."""
    RECORDER, PORTAL, ASSET, HOOK = "0x" + "c1" * 20, "0x" + "c2" * 20, "0x" + "d1" * 20, "0x" + "ab" * 18 + "28ec"
    USDC = "0x3600000000000000000000000000000000000000"
    NOW = 2_000_000_000

    def __init__(self, days=7.1, hooked=False, liq=1000, launch=True, floor=1000, taxes=(100, 300)):
        self.n = int(days * 24)
        self.hooked, self.liq, self.launch, self.floor, self.taxes = hooked, liq, launch, floor, taxes
        self.requests, self.cache_hits, self.logs_asked = 0, 0, []

    def w(self, *v):
        return "0x" + "".join(format(int(x, 16) if isinstance(x, str) else int(x) % (1 << 256), "064x") for x in v)

    def eth_call(self, to, data, block):
        s = data[:10]
        if s == m.selector("feed(address)"):
            return self.w(7, 30, 150, 10, 0, 0, 5, 0, self.floor, 10, 30)
        if s == m.selector("keyOf(address)"):
            return self.w(self.USDC, self.ASSET, 2500, 25, self.HOOK if self.hooked else 0)
        if s == m.selector("launches(address)"):
            return self.w(self.HOOK if self.launch else 0, 1, 2, 3, 4, 5, 6, 7, 8) if self.launch else "0x"
        if s == m.selector("buyTaxBps()"):
            if self.taxes is None:
                raise m.RpcError("execution reverted")
            return self.w(self.taxes[0])
        if s == m.selector("sellTaxBps()"):
            return self.w(self.taxes[1])
        raise AssertionError(s)

    def block(self, n):
        return {"timestamp": hex(self.NOW - (self.n - n) * 3600 if n <= self.n else self.NOW)}

    def logs(self, address, topics, a, b):
        self.logs_asked.append((address, topics))
        if address == self.RECORDER:
            assert topics[0] == m.T_SAMPLED and topics[1] == "0x" + "00" * 12 + self.ASSET[2:]
            return [sampled(i, 5, self.liq, i) for i in range(1, self.n + 1) if a <= i <= b]
        return []


class D3MeasureRecordedRoute(unittest.TestCase):
    def run_it(self, node, **kw):
        return m.measure_recorded_route(node, node.RECORDER, node.PORTAL, node.USDC, node.ASSET, node.n, **kw)

    def test_a_hookless_route_with_a_week_of_samples(self):
        n = FakeRouteNode()
        with contextlib.redirect_stdout(io.StringIO()):
            r = self.run_it(n)
        self.assertTrue(r["a"]["pass"] and r["b"]["pass"])
        self.assertEqual(r["a"]["samples"], n.n)
        self.assertEqual(r["b"]["harmonicMin"], 1000)
        self.assertFalse(r["c"]["exempt"])
        self.assertNotIn("noArbitrage", r)
        self.assertEqual(r["feed"]["minLiquidity"], 1000)
        self.assertTrue(any(a == m.POOL_MANAGER for a, _ in n.logs_asked), "the pool's logs, for (c)")

    def test_a_short_history_fails(self):
        with contextlib.redirect_stdout(io.StringIO()):
            r = self.run_it(FakeRouteNode(days=6.9))
        self.assertFalse(r["a"]["pass"] or r["pass"])

    def test_a_lockers_pool_is_exempt_and_gets_the_push_cost(self):
        n = FakeRouteNode(hooked=True)
        with contextlib.redirect_stdout(io.StringIO()):
            r = self.run_it(n)
        self.assertTrue(r["c"]["exempt"])
        self.assertFalse(any(a == m.POOL_MANAGER for a, _ in n.logs_asked), "exempt: no pool logs")
        na = r["noArbitrage"]
        self.assertEqual((na["buyTaxBps"], na["sellTaxBps"]), (100, 300))
        self.assertIn("TaxHook", na["taxSource"])
        self.assertAlmostEqual(na["push100pctUsd"], na["usdcDepthUsd"] * (2 ** 0.5 - 1) * 0.04, delta=0.01)

    def test_a_named_hook_keeps_c_and_prices_with_its_lp_fee(self):
        n = FakeRouteNode(hooked=True, launch=False, taxes=None)
        with contextlib.redirect_stdout(io.StringIO()):
            r = self.run_it(n)
        self.assertFalse(r["c"]["exempt"])
        self.assertEqual((r["noArbitrage"]["buyTaxBps"], r["noArbitrage"]["sellTaxBps"]), (25, 25))
        self.assertIn("LP fee", r["noArbitrage"]["taxSource"])

    def test_the_floor_can_be_proposed(self):
        with contextlib.redirect_stdout(io.StringIO()):
            r = self.run_it(FakeRouteNode(), floor=4001)
        self.assertFalse(r["b"]["pass"])

    def test_no_feed_stops(self):
        n = FakeRouteNode()
        n.eth_call = lambda to, data, block: "0x" + "00" * 32 * 11
        with self.assertRaises(SystemExit):
            self.run_it(n)

    def test_the_report_and_its_verdict(self):
        n = FakeRouteNode(hooked=True)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            m.print_recorded(self.run_it(n))
        for want in ("(a) ", "(b) ", "(c) exempt", "no-arbitrage push cost", "DR-C-110: "):
            self.assertIn(want, out.getvalue())


if __name__ == "__main__":
    unittest.main()


class T5ConcentrationRule(unittest.TestCase):
    """Run A21 (T5, Andrew's round 7): rule (c) under-read a position live at the week's start (measure.py:658-660), and
    the table rounded 0.2496 to 0.25, showing a fail as a pass for (b). Now a position the window's own burns show was
    live at its start counts from its first block, and the rules compare unrounded and print 4 decimals rounded toward
    the failing side."""
    LP = "0x" + "c1" * 20

    def rebalanced(self, frm=1_000, to=2_000):
        """All in-range liquidity (1e12) is ONE position minted before the window; at block 1,500 its owner burns it and
        re-mints the same amount at a new range (a rebalance)."""
        evs = [{"block": 1_500, "type": "mod", "lower": -10, "upper": 10, "delta": -10 ** 12, "owner": self.LP},
               {"block": 1_500, "type": "mod", "lower": -11, "upper": 9, "delta": 10 ** 12, "owner": self.LP}]
        return 10 ** 12, 0, evs, frm, to

    def test_T5_a_position_live_at_the_window_start_is_counted(self):
        c = m.position_concentration(*self.rebalanced())
        self.assertEqual(c["seededAtStart"], 1)
        self.assertGreater(c["largestShareMean"], 0.999)  # one position the whole week (before run A21: 0.5)
        self.assertGreater(c["attributedMean"], 0.999)  # before run A21: 0.5
        r = m.a18_rules({"codeAtHistoryStart": True, "positions7d": c}, {"minLiquidity": 10, "harmonicMinAtWindow7d": 20})
        self.assertTrue(any(f.startswith("(c)") for f in r["fails"]))  # 1.0 > 0.5: one position held it all
        # a position minted before the window and never touched in it stays unattributed (the lower bound)
        resting = m.position_concentration(10 ** 12, 0, [], 1_000, 2_000)
        self.assertEqual((resting["largestShareMean"], resting["attributedMean"], resting["seededAtStart"]), (0, 0, 0))
        # a burn of part of a pre-window position seeds only what the window shows (here 4e11 of it)
        part = m.position_concentration(10 ** 12, 0, [{"block": 1_500, "type": "mod", "lower": -10, "upper": 10,
                                                        "delta": -4 * 10 ** 11, "owner": self.LP}], 1_000, 2_000)
        self.assertAlmostEqual(part["largestShareExact"], (0.4 * 500 + 0) / (500 + 0.6 * 501), places=6)

    def test_T5_compared_unrounded_and_printed_toward_the_fail(self):
        saved = (m.A18_HARMONIC_MIN_OVER_FLOOR, m.A18_MAX_POSITION_SHARE)
        m.A18_HARMONIC_MIN_OVER_FLOOR, m.A18_MAX_POSITION_SHARE = 0.25, 0.80  # M's rule (DR-C-110)
        try:
            p = {"codeAtHistoryStart": True,
                 "positions7d": {"largestShareMean": m.ceil4(0.80004), "largestShareExact": 0.80004, "attributedMean": 1}}
            r = m.a18_rules(p, {"minLiquidity": 100_000, "harmonicMinAtWindow7d": 24_996})  # 0.24996x the floor
            self.assertFalse(r["pass"])
            self.assertEqual((r["harmonicMinOverFloor"], r["largestPositionShare"]), (0.2499, 0.8001))
            self.assertTrue(any(f.startswith("(b)") and "0.2499x" in f for f in r["fails"]), r["fails"])
            self.assertTrue(any(f.startswith("(c)") and "0.8001" in f for f in r["fails"]), r["fails"])
            self.assertEqual(m.a18_cols(r).split(), ["yes", "0.2499", "0.8001", "FAIL"])  # was "0.25" and "80%"
            ok = m.a18_rules({"codeAtHistoryStart": True, "positions7d": {"largestShareMean": 0.8, "largestShareExact": 0.8,
                                                                         "attributedMean": 1}},
                             {"minLiquidity": 4, "harmonicMinAtWindow7d": 1})  # exactly at both thresholds: passes
            self.assertTrue(ok["pass"], ok["fails"])
            self.assertEqual(m.a18_cols(ok).split()[1:3], ["0.2500", "0.8000"])
        finally:
            m.A18_HARMONIC_MIN_OVER_FLOOR, m.A18_MAX_POSITION_SHARE = saved
        self.assertEqual((m.floor4(0.24996), m.ceil4(0.80001), m.floor4(0.4799067)), (0.2499, 0.8001, 0.4799))


class R8T12RebalancedPosition(unittest.TestCase):
    """Round 8 (T12): rule (c) under-read a position live at the window's start and rebalanced in part: only the part
    its burns revealed was counted. Now each touched position is seeded with its liquidity read at the start."""
    LP = "0x" + "c1" * 20

    def partial(self):
        """1e12 in-range liquidity, ONE position before the window; at block 1,500 its owner moves 4e11 of it to a new
        range (burn 4e11, mint 4e11): it holds all of the pool's liquidity the whole window."""
        return [{"block": 1_500, "type": "mod", "lower": -10, "upper": 10, "delta": -4 * 10 ** 11, "owner": self.LP},
                {"block": 1_500, "type": "mod", "lower": -11, "upper": 9, "delta": 4 * 10 ** 11, "owner": self.LP}]

    def test_R8_T12_a_partly_rebalanced_position_counts_whole(self):
        evs = self.partial()
        old = m.position_concentration(10 ** 12, 0, evs, 1_000, 2_000)
        self.assertLess(old["largestShareExact"], 0.41)  # the window alone: 4e11 seeded, so 0.4 throughout
        start = m.start_positions_v3(lambda k: 10 ** 12 if k == m.v3_position_key(self.LP, -10, 10) else 0, evs)
        new = m.position_concentration(10 ** 12, 0, evs, 1_000, 2_000, start)
        self.assertEqual(new["seededFrom"], "chain")
        # read at the start: 1.0 until the move, then the old range's 6e11 of 1e12: about 0.8 over the window
        self.assertAlmostEqual(new["largestShareExact"], (1.0 * 500 + 0.6 * 501) / 1001, places=6)

    def test_R8_T12_the_burns_still_bound_it_from_below(self):
        evs = [{"block": 1_500, "type": "mod", "lower": -10, "upper": 10, "delta": -10 ** 12, "owner": self.LP}]
        c = m.position_concentration(10 ** 12, 0, evs, 1_000, 2_000, {(self.LP, -10, 10): 5})  # a read below the burn
        self.assertGreater(c["largestShareMean"], 0.999)

    def test_R8_T12_position_keys(self):
        k = m.v3_position_key(self.LP, -10, 10)
        self.assertEqual(k, m.keccak256(bytes.fromhex("c1" * 20) + bytes.fromhex("fffff6") + bytes.fromhex("00000a")))
        salt = "00" * 31 + "07"
        k4 = m.v4_position_key("0x" + "00" * 12 + "c1" * 20, -10, 10, salt)
        self.assertEqual(k4, m.keccak256(bytes.fromhex("c1" * 20 + "fffff6" + "00000a" + salt)))
        pid = "0x" + "ab" * 32
        base = int.from_bytes(m.keccak256(bytes.fromhex("ab" * 32) + m.enc_uint(6)), "big")
        self.assertEqual(m.v4_position_slot(pid, k4), int.from_bytes(m.keccak256(k4 + m.enc_uint(base + 6)), "big"))

    def test_R8_T12_the_recorded_route_reads_the_start(self):
        """recorded_concentration with a storage reader: the v4 position of (sender, salt, range) seeded from it."""
        sender = "0x" + "00" * 12 + "c1" * 20
        salt = "00" * 32

        def mod(block, lower, upper, delta):
            d = "".join(format(x % (1 << 256), "064x") for x in (lower, upper, delta)) + salt
            return {"blockNumber": hex(block), "logIndex": "0x0", "topics": [m.T_MODLIQ, "0x" + "ab" * 32, sender],
                    "data": "0x" + d}
        logs = [mod(1_500, -10, 10, -4 * 10 ** 11), mod(1_500, -11, 9, 4 * 10 ** 11)]
        key = m.v4_position_key(sender, -10, 10, salt)
        slot = m.v4_position_slot("0x" + "ab" * 32, key)
        reads = []

        def read(s):
            reads.append(s)
            return 10 ** 12 if s == slot else 0
        c = m.recorded_concentration(10 ** 12, 0, logs, 1_000, 2_000, False, read, "0x" + "ab" * 32)
        self.assertIn(slot, reads)
        self.assertGreater(c["largestPositionShare"], 0.79)
        c0 = m.recorded_concentration(10 ** 12, 0, logs, 1_000, 2_000, False)  # no reader: the window alone, as before
        self.assertLess(c0["largestPositionShare"], c["largestPositionShare"])
