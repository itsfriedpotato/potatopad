"""venues.py and verify_batch.py's "price venue" kind (run A18, M's brief 2026-10-27; runbook 6.7): the Safe batch that
approves a known POST-DEPLOY price venue (Aero's full-launch CL factory 0x7F83) after the deploy, or withdraws a known
venue no live route uses; the on-chain venue check of a price-pools batch. Stdlib only, offline: every chain read is a
fake node."""
import contextlib
import io
import json
import os
import tempfile
import unittest

import arc_constants as ac
import measure
import price_pools
import rpc as rpc_mod
import venues
import verify_batch as vb

HERE = os.path.dirname(os.path.abspath(__file__))
DEPLOY = os.path.join(os.path.dirname(os.path.dirname(HERE)), "docs", "portal9", "deploy")
PREDICTED = os.path.join(DEPLOY, "portal9-predicted-addresses.anvil.json")
HAS_BUILD = os.path.isdir(vb.OUT) and any(n.startswith("ArgusV6") for n in os.listdir(vb.OUT))
NEW = measure.AERO_CL_FACTORY
NEW_EURC = "0x6f57b4c22155cef09f17184c954f227ff0493742"


def cfg():
    with open(os.path.join(DEPLOY, "portal9-deploy-config.json")) as f:
        c = json.load(f)
    c["addresses"]["safe"] = "0x" + "5a" * 20
    return c


def pred():
    with open(PREDICTED) as f:
        return json.load(f)


def sel(sig):
    return rpc_mod.selector(sig)



def cfg_file(c):
    """Run A21 (T2): a config written to a file (a price-pools batch names the sha256 of the file it was built from)."""
    import tempfile
    p = os.path.join(tempfile.mkdtemp(), "portal9-deploy-config.temp.json")
    with open(p, "w") as f:
        json.dump(c, f)
    return p

class FakeNode:
    """A fake Arc node for the registry reads: admitted / pricePools / priceVenues, each route pool's factory(), the
    venue's code and pins, and the post-check's eth_call from the Safe."""
    def __init__(self, predicted, routes=None, approved=None, codes=None, impl=None, spacings=None, simulate_ok=True,
                 admitted=None):
        self.qr = vb.lo(predicted["line"]["QuoteRegistry"])
        # run A21 (T4): the admitted quotes (default: those with a route)
        self.admitted = None if admitted is None else {vb.lo(a) for a in admitted}
        # routes: quote address -> [(pool, factory, currentPriceOnly)]
        self.routes, self.approved = routes or {}, {vb.lo(k): v for k, v in (approved or {}).items()}
        self.codes, self.impl, self.spacings, self.simulate_ok = codes or {}, impl, spacings, simulate_ok
        self.calls = []

    def call(self, method, params, cache=True):
        self.calls.append((method, params))
        if method == "eth_getCode":
            return self.codes.get(vb.lo(params[0]), "0x")
        assert method == "eth_call", method
        to, data = vb.lo(params[0]["to"]), params[0]["data"]
        s, arg = data[:10], data[10:]
        if to == self.qr and s == sel("admitted(address)"):
            a = "0x" + arg[24:64]
            return "0x" + format(1 if (a in self.routes if self.admitted is None else a in self.admitted) else 0, "064x")
        if to == self.qr and s == sel("pricePools(address)"):
            a = "0x" + arg[24:64]
            pools = [{"reader": "0x" + "0e" * 20, "currentPriceOnly": cpo, "kind": "0x" + "00" * 32, "pool": p,
                      "poolId": "0x" + "00" * 32, "quoteIsToken0": True, "usdDecimals": 6, "twapWindow": 900,
                      "minLiquidity": 1} for p, _, cpo in self.routes.get(a, [])]
            return "0x" + vb.abicodec.encode([("array", venues.POOL_TYPE, None), ("elem", "uint16")], [pools, 0]).hex()
        if to == self.qr and s == sel("priceVenues(address)"):
            f = "0x" + arg[24:64]
            kind = self.approved.get(f)
            return "0x" + format(1 if kind else 0, "064x") + (vb.b32(kind)[2:] if kind else "00" * 32)
        if to == self.qr and s == vb.selector(vb.PPS_SIG):
            if params[0].get("from") is None or not self.simulate_ok:
                raise rpc_mod.RpcError('{"code": 3, "message": "execution reverted"}')
            return "0x"
        if s == sel("factory()"):
            for pools in self.routes.values():
                for p, f, _ in pools:
                    if vb.lo(p) == to:
                        return "0x" + "00" * 12 + vb.lo(f)[2:]
            return "0x"
        if s == sel("poolImplementation()") and self.impl:
            return "0x" + "00" * 12 + vb.lo(self.impl)[2:]
        if s == sel("tickSpacings()") and self.spacings is not None:
            return "0x" + vb.abicodec.encode([("array", ("elem", "int24"), None)], [self.spacings]).hex()
        return "0x"


def keccak_hex(code):
    return "0x" + rpc_mod.keccak256(bytes.fromhex(code[2:])).hex()


class Rules(unittest.TestCase):
    def test_approve_a_known_post_deploy_venue_only(self):
        v = venues.venue_for(NEW, venues.APPROVE)
        self.assertEqual((v["key"], v["kind"], v["stage"]), ("AERO_CL", "AERO_LITE_TWAP", ac.POST_DEPLOY))
        self.assertEqual(venues.venue_for(NEW.lower(), venues.APPROVE)["key"], "AERO_CL")  # any case
        for f in (measure.AERO_LITE_FACTORY, measure.UNI_V3_FACTORY, measure.POOL_MANAGER):
            with self.assertRaisesRegex(vb.Refused, "is a DEPLOY venue .* known POST-DEPLOY venue only"):
                venues.venue_for(f, venues.APPROVE)
        for f in ("0x" + "7f" * 20, None, ""):
            with self.assertRaisesRegex(vb.Refused, "not a known price venue"):
                venues.venue_for(f, venues.APPROVE)
        with self.assertRaisesRegex(vb.Refused, "unknown action"):
            venues.venue_for(NEW, "enable")

    def test_a_withdrawal_reads_the_live_routes_and_refuses_a_venue_a_route_uses(self):
        c, p = cfg(), pred()
        with self.assertRaisesRegex(vb.Refused, "pass --rpc-url arc"):
            venues.check(c, p, measure.AERO_LITE_FACTORY, venues.WITHDRAW)
        cirbtc, eurc = vb.lo(c["quotes"]["cirBTC"]["address"]), vb.lo(c["quotes"]["EURC"]["address"])
        node = FakeNode(p, routes={cirbtc: [("0x" + "82" * 20, measure.UNI_V3_FACTORY, False),
                                            ("0x" + "d9" * 20, measure.AERO_LITE_FACTORY, False)],
                                   eurc: [("0x" + "6f" * 20, measure.UNI_V3_FACTORY, False),
                                          (measure.POOL_MANAGER, measure.POOL_MANAGER, True)]})
        with self.assertRaisesRegex(vb.Refused, r"AERO .* is used by a live route: cirBTC pool 0x(d9){20}"):
            venues.check(c, p, measure.AERO_LITE_FACTORY, venues.WITHDRAW, node)
        with self.assertRaisesRegex(vb.Refused, r"V4 .* live route: EURC pool"):  # a v4 entry's venue is its manager
            venues.check(c, p, measure.POOL_MANAGER, venues.WITHDRAW, node)
        self.assertEqual(venues.check(c, p, NEW, venues.WITHDRAW, node)["key"], "AERO_CL")  # no route on 0x7F83
        # only admitted quotes are read (WETH and GBPA are not admitted here, so their pools are never asked)
        asked = {pp[0]["data"][34:74] for m, pp in node.calls if m == "eth_call" and pp[0]["data"].startswith(sel("pricePools(address)"))}
        self.assertEqual(asked, {cirbtc[2:], eurc[2:]})
        with self.assertRaisesRegex(vb.Refused, "no line.QuoteRegistry"):
            venues.check(c, {}, NEW, venues.WITHDRAW, node)
        class NoFactory(FakeNode):  # a route pool that answers no factory(): its venue cannot be told
            def call(self, method, params, cache=True):
                if method == "eth_call" and params[0]["data"] == sel("factory()"):
                    return "0x"
                return super().call(method, params, cache)
        broken = NoFactory(p, routes={cirbtc: [("0x" + "d9" * 20, measure.AERO_LITE_FACTORY, False)]})
        with self.assertRaisesRegex(vb.Refused, "answers no factory"):
            venues.check(c, p, NEW, venues.WITHDRAW, broken)

    def test_evidence_reads_every_pin_and_names_a_difference(self):
        fac, impl = "0x" + "60" * 40, "0x" + "61" * 300
        v = dict(ac.known_venue(NEW), factory="0x" + "a1" * 20, poolImplementation="0x" + "a2" * 20,
                 factoryCodeHash=keccak_hex(fac), poolImplementationCodeHash=keccak_hex(impl), tiers=[1, 10, 50])
        v["poolCodeHash"] = keccak_hex(venues.EIP1167.format("a2" * 20))
        node = FakeNode(pred(), codes={v["factory"]: fac, v["poolImplementation"]: impl}, impl=v["poolImplementation"],
                        spacings=[1, 10, 50])
        lines, bad = venues.evidence(node, v)
        self.assertEqual(bad, [])
        self.assertEqual(len(lines), 5)
        node.spacings = [1, 10, 50, 100]
        node.codes[v["poolImplementation"]] = "0x" + "62" * 300  # another implementation's code
        _, bad = venues.evidence(node, v)
        self.assertEqual(len(bad), 2)
        self.assertTrue(any("pool implementation runtime code hash" in x for x in bad))
        self.assertTrue(any("tickSpacings()" in x for x in bad))
        node.impl = "0x" + "a3" * 20  # a factory that now clones another implementation
        _, bad = venues.evidence(node, v)
        self.assertTrue(any("poolImplementation()" in x for x in bad))

    def test_post_check_needs_the_approval_and_a_passing_set_price_pools_simulation(self):
        c, p = cfg(), pred()
        sig = {vb.PPS_SIG: [{"name": "quote", "type": "address"},
                            {"name": "specs", "type": "tuple[]", "components": [
                                {"name": "factory", "type": "address"}, {"name": "pool", "type": "address"},
                                {"name": "v4Key", "type": "tuple", "components": [
                                    {"name": "currency0", "type": "address"}, {"name": "currency1", "type": "address"},
                                    {"name": "fee", "type": "uint24"}, {"name": "tickSpacing", "type": "int24"},
                                    {"name": "hooks", "type": "address"}]},
                                {"name": "twapWindow", "type": "uint32"}, {"name": "minLiquidity", "type": "uint128"}]},
                            {"name": "maxDeviationBps", "type": "uint16"}]}
        v = ac.known_venue(NEW)
        node = FakeNode(p, approved={NEW: "AERO_LITE_TWAP"})
        self.assertEqual(venues.post_check(node, c, p, v, "EURC", NEW_EURC, 960, 1, sig)[0], True)
        call = [pp for m, pp in node.calls if pp[0].get("data", "").startswith(vb.selector(vb.PPS_SIG))][0]
        self.assertEqual(call[0]["from"], c["addresses"]["safe"])  # simulated from the Safe, never sent
        with self.assertRaisesRegex(vb.Refused, "not \\(true, bytes32"):
            venues.post_check(FakeNode(p), c, p, v, "EURC", NEW_EURC, 960, 1, sig)
        with self.assertRaisesRegex(vb.Refused, "not \\(true, bytes32"):  # approved with another kind
            venues.post_check(FakeNode(p, approved={NEW: "UNI_V3_TWAP"}), c, p, v, "EURC", NEW_EURC, 960, 1, sig)
        with self.assertRaisesRegex(vb.Refused, "does not pass in an eth_call from the Safe"):
            venues.post_check(FakeNode(p, approved={NEW: "AERO_LITE_TWAP"}, simulate_ok=False), c, p, v, "EURC",
                              NEW_EURC, 960, 1, sig)

    def test_a_price_pools_batch_needs_every_pools_venue_approved_on_chain(self):
        p = pred()
        pools = [{"venue": "UNI_V3_TWAP", "factory": measure.UNI_V3_FACTORY},
                 {"venue": "AERO_LITE_TWAP", "factory": NEW}]
        node = FakeNode(p, approved={measure.UNI_V3_FACTORY: "UNI_V3_TWAP"})
        bad = vb.venue_approval_problems(node, p, pools)
        self.assertEqual(len(bad), 1)
        self.assertIn("pools[1]: the registry does not approve 0x7F83", bad[0])
        self.assertIn("runbook 6.7", bad[0])
        node.approved[NEW.lower()] = "AERO_LITE_TWAP"
        self.assertEqual(vb.venue_approval_problems(node, p, pools), [])
        node.approved[NEW.lower()] = "UNI_V3_TWAP"  # approved under another kind
        self.assertEqual(len(vb.venue_approval_problems(node, p, pools)), 1)

    def test_the_batch_kind_is_read_from_its_name(self):
        self.assertEqual(vb.batch_kind({"meta": {"name": "Portal 9 price venue approve AERO_CL (runbook 6.7)"}}),
                         ("venue-approve", "AERO_CL"))
        self.assertEqual(vb.batch_kind({"meta": {"name": "Portal 9 price venue withdraw AERO (runbook 6.7)"}}),
                         ("venue-withdraw", "AERO"))
        for bad in ("Portal 9 price venue enable AERO_CL (runbook 6.7)", "Portal 9 price venue approve AERO_CL (runbook 6.5)",
                    "Portal 9 price venue approve  (runbook 6.7)"):
            with self.assertRaises(vb.Refused):
                vb.batch_kind({"meta": {"name": bad}})


@unittest.skipUnless(HAS_BUILD, "no build in contracts-portal9/out (forge build script)")
class Bundle(unittest.TestCase):
    def test_the_approval_bundle_is_one_call_and_verify_batch_rederives_it(self):
        c, p = cfg(), pred()
        batch, notes = venues.build(c, p, NEW, venues.APPROVE, PREDICTED)
        self.assertEqual(batch["meta"]["name"], "Portal 9 price venue approve AERO_CL (runbook 6.7)")
        self.assertEqual(len(batch["transactions"]), 1)
        t = batch["transactions"][0]
        self.assertEqual((t["to"], t["value"]), (p["line"]["QuoteRegistry"], "0"))
        idx = vb.abi_index()
        sig, args = vb.decode_call(t["data"], idx)
        self.assertEqual(sig, "setPriceVenue(address,bytes32,bool)")
        self.assertEqual(list(args.values()), [NEW.lower(), vb.b32("AERO_LITE_TWAP"), True])
        self.assertEqual(batch["meta"]["checksum"], price_pools.deploy_tool().tx_builder_checksum(batch))
        self.assertEqual(vb.check_arguments(batch, c, p, idx), "venue-approve")
        lines, tx = vb.check_batch(batch, c, idx, vb.names(c, p), vb.multisend_call_only())
        self.assertEqual((len(lines), tx["operation"], vb.lo(tx["to"])), (1, vb.CALL, vb.lo(p["line"]["QuoteRegistry"])))
        sigs = vb.sig_index(idx)

        def tampered(**kw):
            b = json.loads(json.dumps(batch))
            b["transactions"][0].update(kw)
            return b
        for b in (tampered(data=vb.calldata(sigs, venues.SPV_SIG, ["0x" + "7f" * 20, vb.b32("AERO_LITE_TWAP"), True])),
                  tampered(data=vb.calldata(sigs, venues.SPV_SIG, [NEW.lower(), vb.b32("UNI_V3_TWAP"), True])),
                  tampered(data=vb.calldata(sigs, venues.SPV_SIG, [NEW.lower(), vb.b32("AERO_LITE_TWAP"), False])),
                  tampered(to=p["line"]["LineControl"])):
            with self.assertRaises(vb.Refused):
                vb.check_arguments(b, c, p, idx)
        two = json.loads(json.dumps(batch))
        two["transactions"].append(dict(two["transactions"][0]))
        with self.assertRaisesRegex(vb.Refused, "2 calls"):
            vb.check_arguments(two, c, p, idx)
        for name in ("Portal 9 price venue approve AERO (runbook 6.7)", "Portal 9 price venue approve AERO2 (runbook 6.7)"):
            b = json.loads(json.dumps(batch))
            b["meta"]["name"] = name
            with self.assertRaises(vb.Refused):
                vb.check_arguments(b, c, p, idx)
        # the signer's verify re-reads the venue's pins: a factory whose code is not the pinned one is refused
        node = FakeNode(p, codes={NEW.lower(): "0x" + "60" * 40})
        with self.assertRaisesRegex(vb.Refused, "not the pinned one"):
            vb.check_arguments(batch, c, p, idx, rpc=node)
        for kind in (venues.APPROVE,):
            with self.assertRaisesRegex(vb.Refused, "DEPLOY venue"):
                venues.build(c, p, measure.AERO_LITE_FACTORY, kind, PREDICTED)

    def test_the_withdrawal_bundle_reads_the_live_routes_at_anchors_and_verify(self):
        c, p = cfg(), pred()
        node = FakeNode(p, routes={vb.lo(c["quotes"]["XAUM"]["address"]): [("0x" + "5e" * 20, measure.UNI_V3_FACTORY, False)]})
        batch, _ = venues.build(c, p, NEW, venues.WITHDRAW, PREDICTED, node)
        self.assertEqual(batch["meta"]["name"], "Portal 9 price venue withdraw AERO_CL (runbook 6.7)")
        idx = vb.abi_index()
        _, args = vb.decode_call(batch["transactions"][0]["data"], idx)
        self.assertEqual(list(args.values()), [NEW.lower(), vb.b32("AERO_LITE_TWAP"), False])
        self.assertEqual(vb.check_arguments(batch, c, p, idx, rpc=node), "venue-withdraw")
        with self.assertRaisesRegex(vb.Refused, "pass --rpc-url arc"):
            vb.check_arguments(batch, c, p, idx)
        node.routes[vb.lo(c["quotes"]["EURC"]["address"])] = [("0x" + "6f" * 20, NEW, False)]  # a route moved onto it
        with self.assertRaisesRegex(vb.Refused, "used by a live route: EURC"):
            vb.check_arguments(batch, c, p, idx, rpc=node)

    def test_a_route_change_onto_the_new_venue_needs_its_approval_executed_first(self):
        """Run A18: a price-pools batch (runbook 6.5) moving EURC onto [v3, 0x7F83] passes offline, and at the signer's
        verify (on chain) only once the registry approves 0x7F83 with its kind (the runbook 6.7 batch executed)."""
        c, p = cfg(), pred()
        q = c["quotes"]["EURC"]
        q["pricePools"].append(dict(q["pricePools"][0], venue="AERO_LITE_TWAP", factory=NEW, pool=NEW_EURC,
                                    twapWindow=960, minLiquidity="1000"))
        q["maxDeviationBps"] = 25
        batch, _ = price_pools.build(c, p, "EURC", False, PREDICTED, cfg_file(c))
        idx = vb.abi_index()
        self.assertEqual(vb.check_arguments(batch, c, p, idx), "pricepools")  # offline (anchors): the known list
        node = FakeNode(p, approved={measure.UNI_V3_FACTORY: "UNI_V3_TWAP"}, admitted=[q["address"]])
        with self.assertRaisesRegex(vb.Refused, "does not approve 0x7F83.*runbook 6.7"):
            vb.check_arguments(batch, c, p, idx, rpc=node)
        node.approved[NEW.lower()] = "AERO_LITE_TWAP"
        self.assertEqual(vb.check_arguments(batch, c, p, idx, rpc=node), "pricepools")

    def test_cli(self):
        d = tempfile.mkdtemp()
        cp = os.path.join(d, "portal9-deploy-config.json")
        with open(cp, "w") as f:
            json.dump(cfg(), f)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(venues.main(["check", "--config", cp, "--factory", NEW, "--predicted", PREDICTED]), 0)
            self.assertEqual(venues.main(["check", "--config", cp, "--factory", measure.AERO_LITE_FACTORY]), 1)
            self.assertEqual(venues.main(["check", "--config", cp, "--factory", NEW, "--withdraw"]), 1)
            self.assertEqual(venues.main(["bundle", "--config", cp, "--factory", NEW, "--predicted", PREDICTED,
                                          "--out", os.path.join(d, "v.json")]), 0)
            self.assertEqual(venues.main(["evidence", "--config", cp, "--factory", NEW]), 1)  # needs the chain
        o = out.getvalue()
        self.assertIn("every rule holds (a known post-deploy venue)", o)
        self.assertIn("price-venue REFUSED", o)
        with open(os.path.join(d, "v.json")) as f:
            self.assertEqual(len(json.load(f)["transactions"]), 1)
        self.assertTrue(os.path.exists(os.path.join(d, "v.md")))


if __name__ == "__main__":
    unittest.main()
