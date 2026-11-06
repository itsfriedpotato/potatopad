#!/usr/bin/env python3
"""Run D3 (T1): the add-on in $AUDIT's binding, and `tools/portal9-broadcast addon-deploy` under stage A's gates. Offline."""
import contextlib
import copy
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import arc_constants as ac  # noqa: E402


def load_tool(name):
    ld = SourceFileLoader(name.replace("-", "_"), os.path.join(REPO, "tools", name))
    m = module_from_spec(spec_from_loader(name.replace("-", "_"), ld))
    ld.exec_module(m)
    return m


pb = load_tool("portal9-broadcast")
pa = load_tool("portal9-addon-deploy")
A = {k: "0x" + c * 40 for k, c in (("safe", "5"), ("deployer", "d"), ("canaryTrader", "7"), ("keeper", "e"))}
ANVIL = os.path.join(REPO, "docs", "portal9", "deploy", "portal9-deploy-config.anvil.json")


def cfg():
    return {"chainId": 5042, "addresses": dict(A), "deploy": {"usdc": ac.USDC}}


def arc():
    e = pb.pd.rpc_mod.Endpoint("https://rpc.mainnet.arc.io")
    e.alias = "arc"
    return e


class Args:
    def __init__(self, **kw):
        self.ledger, self.trezor, self.account, self.simulate = True, False, None, False
        self.sender, self.rpc_url = A["deployer"], arc()
        self.__dict__.update(kw)


class AuditedPaths(unittest.TestCase):
    def test_the_addon_is_in_the_audit_binding(self):
        for p in ("contracts-portal9-addon/foundry.toml", "contracts-portal9-addon/src", "contracts-portal9-addon/script",
                  "contracts-portal9-addon/lib", "contracts-portal9-addon/remappings.txt", "tools/portal9-addon-deploy"):
            self.assertIn(p, pb.pd.AUDITED_PATHS)

    def test_a_change_to_the_addon_breaks_the_binding(self):
        """A real repository: a commit, then an edit of the add-on's source and an untracked file beside it."""
        d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, d)

        def git(*a):
            return subprocess.run(["git", "-c", "user.email=t@t", "-c", "user.name=t", "-C", d, *a], check=True,
                                  capture_output=True, text=True).stdout.strip()
        git("init", "-q")
        src = os.path.join(d, "contracts-portal9-addon", "src")
        os.makedirs(src)
        with open(os.path.join(src, "A.sol"), "w") as f:
            f.write("// a\n")
        git("add", ".")
        git("commit", "-qm", "x")
        head = git("rev-parse", "HEAD")
        clean = pb.pd.audit_problems(head, repo=d)  # this repository has no lib/ submodule: that line is expected
        self.assertFalse(any("differs from AUDIT" in x or "untracked" in x for x in clean), clean)
        with open(os.path.join(src, "A.sol"), "a") as f:
            f.write("// b\n")
        self.assertTrue(any("differs from AUDIT" in x for x in pb.pd.audit_problems(head, repo=d)))
        git("checkout", "--", ".")
        with open(os.path.join(d, "contracts-portal9-addon", "remappings.txt"), "w") as f:
            f.write("x/=y/\n")
        self.assertTrue(any("untracked" in x for x in pb.pd.audit_problems(head, repo=d)))


class AddonBuildSettings(unittest.TestCase):
    def good(self):
        return dict(pb.pd.FROZEN_ADDON_BUILD, auto_detect_remappings=False, remappings=list(pb.pd.FROZEN_ADDON_REMAPPINGS))

    def test_the_addons_frozen_settings(self):
        self.assertEqual(pb.pd.addon_build_settings_problems(self.good()), [])
        for k, v in (("via_ir", False), ("optimizer_runs", 999), ("evm_version", "paris"), ("solc", "0.8.27"),
                     ("libs", ["lib"])):
            self.assertTrue(pb.pd.addon_build_settings_problems(dict(self.good(), **{k: v})), k)
        self.assertTrue(pb.pd.addon_build_settings_problems(dict(self.good(), auto_detect_remappings=True)))
        self.assertTrue(pb.pd.addon_build_settings_problems(dict(self.good(), remappings=["a/=b/"])))

    def test_the_committed_foundry_toml_resolves_to_them(self):
        p = subprocess.run(["forge", "config", "--json"], cwd=pb.pd.ADDON_PROJ, capture_output=True, text=True,
                           env={k: v for k, v in os.environ.items() if not k.startswith("FOUNDRY_")})
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(pb.pd.addon_build_settings_problems(json.loads(p.stdout)), [])


class AddonDeployRefusals(unittest.TestCase):
    def test_signing_rules(self):
        with self.assertRaisesRegex(pb.Refused, "exactly one of --ledger, --trezor or --account"):
            pb.addon_commands(Args(ledger=False), cfg(), {})
        with self.assertRaisesRegex(pb.Refused, "raw key material"):
            pb.addon_commands(Args(), cfg(), {"PRIVATE_KEY": "0xabc"})
        with self.assertRaisesRegex(pb.Refused, "not addresses.deployer"):
            pb.addon_commands(Args(sender=A["keeper"]), cfg(), {})
        c = cfg()
        c["_standIns"] = {}
        with self.assertRaisesRegex(pb.Refused, "rehearsal config"):
            pb.addon_commands(Args(), c, {})

    def test_no_url_on_the_command_line_and_the_production_files(self):
        sim, cast, env = pb.addon_commands(Args(ledger=False, account="ks"), cfg(), {"FOO": "1"})
        self.assertEqual(sim[sim.index("--rpc-url") + 1], "arc")
        self.assertNotIn("--broadcast", sim)
        self.assertEqual(cast[len(sim):], ["--broadcast", "--slow", "--account", "ks"])
        self.assertTrue(env["ADDON_PREDICTED"].endswith("addon-predicted-addresses.json"))
        self.assertTrue(env["ADDON_CONFIG"].endswith("addon-config.json"))
        self.assertEqual(env["FOO"], "1")

    def test_simulate_has_no_broadcast_command(self):
        self.assertIsNone(pb.addon_commands(Args(simulate=True), cfg(), {})[1])

    def test_private_key_flag_does_not_exist(self):
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as cm:
            pb.main(["addon-deploy", "--rpc-url", "arc", "--sender", A["deployer"], "--private-key", "0x01"])
        self.assertEqual(cm.exception.code, 2)

    def test_refused_before_stage_b(self):
        pred = {"portal": {"address": "0x" + "a" * 40}, "line": {"QuoteRegistry": "0x" + "b" * 40}}
        with self.assertRaisesRegex(pb.Refused, "stage B has not run"):  # no code: eth_call answers empty
            pb.require_stage_b("u", pred, call=lambda u, t, d: b"")
        with self.assertRaisesRegex(pb.Refused, "stage B has not run"):  # another registry
            pb.require_stage_b("u", pred, call=lambda u, t, d: b"\0" * 12 + b"\xcc" * 20)
        seen = []
        pb.require_stage_b("u", pred, call=lambda u, t, d: seen.append((t, d)) or b"\0" * 12 + b"\xbb" * 20)
        self.assertEqual(seen, [(pred["portal"]["address"], pb.pd.rpc_mod.selector("quoteRegistry()"))])


class AddonPredictedGate(unittest.TestCase):
    def test_a_predicted_file_that_is_not_this_build_refuses(self):
        saved = pb.pd.arc_constants.addon_predicted_problems
        self.addCleanup(setattr, pb.pd.arc_constants, "addon_predicted_problems", saved)
        pb.pd.arc_constants.addon_predicted_problems = lambda c: ["tampered"]
        with self.assertRaisesRegex(pb.Refused, "not this build's .*tampered"):
            pb.require_addon_predicted(cfg())
        pb.pd.arc_constants.addon_predicted_problems = lambda c: []
        pb.require_addon_predicted(cfg())


class SimulateFirst(unittest.TestCase):
    """The order and the stop: every gate, then the simulation, then the broadcast; a failed simulation sends nothing."""

    def setUp(self):
        self.calls = []
        names = {pb: ["require_approved", "require_addon_predicted", "require_stage_b", "require_after_12_13"],
                 pb.pd: ["require_build_settings", "require_addon_build_settings", "require_audit_binding",
                         "require_known_arc", "require_arc_rpc", "require_safe_creation", "require_predictions_current"]}
        for mod, ns in names.items():
            for n in ns:
                self.patch(mod, n, lambda *a, n=n, **k: self.calls.append(n))
        self.rc = [0, 0]
        self.patch(pb, "stream", lambda cmd, env, cwd=None: (self.calls.append(("forge", "--broadcast" in cmd, cwd)),
                                                             self.rc.pop(0))[1])
        self.pred = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
        json.dump({}, self.pred)
        self.pred.close()
        self.patch(pb.pd, "PREDICTED", self.pred.name)
        self.addCleanup(os.unlink, self.pred.name)

    def patch(self, mod, name, val):
        old = getattr(mod, name)
        setattr(mod, name, val)
        self.addCleanup(setattr, mod, name, old)

    def run_it(self, **kw):
        with contextlib.redirect_stderr(io.StringIO()):
            return pb.addon_main(Args(**kw), cfg(), {})

    def test_every_gate_then_the_simulation_then_the_broadcast(self):
        self.assertEqual(self.run_it(), 0)
        gates = [c for c in self.calls if isinstance(c, str)]
        self.assertEqual(gates, ["require_approved", "require_build_settings", "require_addon_build_settings",
                                 "require_audit_binding", "require_known_arc", "require_arc_rpc",
                                 "require_safe_creation", "require_predictions_current", "require_addon_predicted",
                                 "require_stage_b", "require_after_12_13"])
        self.assertEqual(self.calls[-2:], [("forge", False, pb.pd.ADDON_PROJ), ("forge", True, pb.pd.ADDON_PROJ)])

    def test_a_failed_simulation_sends_nothing(self):
        self.rc = [1]
        self.assertEqual(self.run_it(), 1)
        self.assertEqual([c for c in self.calls if isinstance(c, tuple)], [("forge", False, pb.pd.ADDON_PROJ)])

    def test_simulate_stops_after_the_simulation(self):
        self.assertEqual(self.run_it(simulate=True), 0)
        self.assertEqual([c for c in self.calls if isinstance(c, tuple)], [("forge", False, pb.pd.ADDON_PROJ)])

    def test_main_refuses_a_refused_gate(self):
        def no(*a, **k):
            raise pb.Refused("no approved config hash")
        self.patch(pb, "require_approved", no)
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            rc = pb.main(["addon-deploy", "--rpc-url", "http://127.0.0.1:1", "--sender", A["deployer"], "--ledger"])
        self.assertEqual(rc, 1)
        self.assertIn("REFUSED", err.getvalue())


@unittest.skipUnless(os.path.exists(os.path.join(ac.ADDON_OUT, "ArgusV6SafePriceFeed.sol")), "needs the add-on's build")
class PredictedFile(unittest.TestCase):
    def setUp(self):
        with open(ANVIL) as f:
            self.cfg = json.load(f)
        self.doc = ac.load_addon_predicted(self.cfg)
        self.cfg["addresses"]["safe"] = self.doc["safe"]  # the rehearsal writes it at `standins`; committed: a placeholder
        d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, d)
        self.path = os.path.join(d, "p.json")

    def problems(self, doc):
        with open(self.path, "w") as f:
            json.dump(doc, f)
        return ac.addon_predicted_problems(self.cfg, self.path)

    def test_the_committed_file_is_this_build(self):
        self.assertEqual(ac.addon_predicted_problems(self.cfg), [])

    def test_every_tampered_field_is_refused(self):
        F = "ArgusV6SafePriceFeed"
        for field, want in (("address", "is not the CREATE2"), ("initCodeHash", "init code hash"), ("salt", "salt"),
                            ("runtimeCodeHash", "no runtimeCodeHash")):
            d = copy.deepcopy(self.doc)
            d["contracts"][F][field] = "0x12"
            self.assertTrue(any(want in x for x in self.problems(d)), field)
        d = copy.deepcopy(self.doc)
        d["contracts"][F]["constructorArgs"] += "00"
        self.assertTrue(any("init code hash" in x for x in self.problems(d)))
        d = copy.deepcopy(self.doc)
        del d["contracts"][F]
        self.assertTrue(any("has no ArgusV6SafePriceFeed" in x for x in self.problems(d)))
        self.assertTrue(any("names Safe" in x for x in self.problems(dict(self.doc, safe="0x" + "1" * 40))))
        self.assertTrue(any("names chain" in x for x in self.problems(dict(self.doc, chainId=1))))

    def test_a_missing_file_or_build_is_refused(self):
        self.assertIn("does not exist", ac.addon_predicted_problems(self.cfg, self.path + ".none")[0])
        self.assertTrue(any("no build of" in x for x in ac.addon_predicted_problems(self.cfg, out=self.path)))


class ProductionConfig(unittest.TestCase):
    PRED = {"safe": A["safe"], "portal": {"address": "0x" + "a" * 40}}

    def cfg(self):
        return dict(cfg(), addresses=dict(A, poolManager=ac.POOL_MANAGER))

    def test_derived_from_the_lines_files(self):
        d = pa.production_config(self.cfg(), self.PRED)
        self.assertEqual((d["safe"], d["portal"], d["poolManager"], d["usdc"], d["maxExpirySpan"], d["chainId"]),
                         (A["safe"], "0x" + "a" * 40, ac.POOL_MANAGER, ac.USDC, 604_800, 5042))

    def test_refusals(self):
        for c, p, want in ((dict(self.cfg(), _standIns={}), self.PRED, "rehearsal config"),
                           (dict(self.cfg(), addresses=dict(A, safe=None)), self.PRED, "addresses.safe is null"),
                           (self.cfg(), {"safe": A["safe"]}, "predict first"),
                           (self.cfg(), dict(self.PRED, safe="0x" + "9" * 40), "predict first")):
            with self.assertRaisesRegex(SystemExit, want):
                pa.production_config(c, p)


if __name__ == "__main__":
    unittest.main()
