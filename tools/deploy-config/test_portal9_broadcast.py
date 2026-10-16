"""tools/portal9-broadcast (Tooling D1 DEPLOY-10..15). Offline: the command is built, never run."""
import argparse
import contextlib
import hashlib
import io
import json
import os
import tempfile
import sys
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(os.path.dirname(HERE), "portal9-broadcast")
_l = SourceFileLoader("portal9_broadcast", TOOL)
pb = module_from_spec(spec_from_loader("portal9_broadcast", _l))
_l.exec_module(pb)

A = {k: "0x" + c * 40 for k, c in (("safe", "5"), ("deployer", "d"), ("canaryTrader", "7"), ("keeper", "e"))}


def cfg():
    with open(pb.pd.CONFIG) as f:
        c = json.load(f)
    c["addresses"].update(A)
    return c


def arc(url="https://rpc.mainnet.arc.io"):
    """AF-13: the tools take `--rpc-url arc` (ARC_RPC_URL from the environment), never a URL."""
    os.environ["ARC_RPC_URL"] = url
    return "arc"


def args(step, **kw):
    d = dict(step=step, rpc_url=pb.pd.rpc_mod.rpc_arg(arc()), sender=A["deployer"], ledger=True, trezor=False,
             account=None, safe_nonce=None, keeper_stopped=False, simulate=False)
    d.update(kw)
    return argparse.Namespace(**d)


class Broadcast(unittest.TestCase):
    def test_stage_a_command_uses_the_hardware_wallet_and_broadcasts(self):
        cmd, env = pb.build_command(args("stage-a"), cfg(), {"PATH": "/bin"})
        self.assertEqual(cmd[:3], ["forge", "script", "script/DeployPortal9Line.s.sol:DeployPortal9Line"])
        self.assertIn("--broadcast", cmd)
        self.assertIn("--ledger", cmd)
        self.assertNotIn("CANARY_CREATOR", env)
        cmd, _ = pb.build_command(args("stage-a", ledger=False, account="deployer-ks"), cfg(), {})
        self.assertEqual(cmd[-2:], ["--account", "deployer-ks"])
        cmd, _ = pb.build_command(args("stage-a", simulate=True), cfg(), {})
        self.assertNotIn("--broadcast", cmd)

    def test_DEPLOY13_raw_keys_refused(self):
        for k in ("ETH_PRIVATE_KEY", "PRIVATE_KEY", "ETH_MNEMONIC", "DEPLOYER_PRIVATE_KEY"):
            with self.assertRaisesRegex(pb.Refused, "raw key material"):
                pb.build_command(args("stage-a"), cfg(), {k: "0xabc"})
        for kw in (dict(ledger=False), dict(ledger=True, trezor=True), dict(ledger=True, account="ks")):
            with self.assertRaisesRegex(pb.Refused, "exactly one of --ledger, --trezor or --account"):
                pb.build_command(args("stage-a", **kw), cfg(), {})
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(SystemExit) as cm:
            pb.main(["stage-a", "--rpc-url", arc(), "--sender", A["deployer"],
                     "--private-key", "0x01"])
        self.assertEqual(cm.exception.code, 2)  # no such flag: argparse refuses it

    def test_DEPLOY15_approved_config_hash(self):
        d = tempfile.mkdtemp()
        cp, ap = os.path.join(d, "c.json"), os.path.join(d, "a.json")
        with open(cp, "w") as f:
            f.write('{"chainId": 5042}\n')
        with open(ap, "w") as f:
            json.dump({"sha256": None}, f)
        with self.assertRaisesRegex(pb.Refused, "sha256 is null"):
            pb.require_approved(cp, ap)
        with open(ap, "w") as f:
            json.dump({"sha256": hashlib.sha256(b'{"chainId": 5042}\n').hexdigest()}, f)
        pb.require_approved(cp, ap)
        with open(cp, "a") as f:
            f.write(" ")
        with self.assertRaisesRegex(pb.Refused, "a changed config never broadcasts"):
            pb.require_approved(cp, ap)
        self.assertIsNone(pb.approved_sha256())  # committed: null until M approves

    def test_DEPLOY12_rehearsal_config_and_overrides_refused(self):
        c = cfg()
        c["_standIns"] = {}
        with self.assertRaisesRegex(pb.Refused, "rehearsal config"):
            pb.build_command(args("stage-a"), c, {})
        with self.assertRaisesRegex(pb.Refused, "no CANARY_\\* override"):
            pb.build_command(args("canary-trade", sender=A["canaryTrader"], safe_nonce=13), cfg(),
                             {"CANARY_BUY_USD": "500"})
        cmd, env = pb.build_command(args("canary-trade", sender=A["canaryTrader"], safe_nonce=13), cfg(),
                                    {"CANARY_CREATOR": "0x" + "b" * 40, "PORTAL9_SAFE_NONCE": "1"})
        self.assertEqual((env["CANARY_CREATOR"], env["PORTAL9_SAFE_NONCE"]), (A["safe"], "13"))

    def test_sender_is_the_steps_role(self):
        with self.assertRaisesRegex(pb.Refused, "not addresses.deployer"):
            pb.build_command(args("stage-a", sender=A["keeper"]), cfg(), {})
        with self.assertRaisesRegex(pb.Refused, "not addresses.canaryTrader"):
            pb.build_command(args("canary-trade", sender=A["deployer"], safe_nonce=13), cfg(), {})
        with self.assertRaisesRegex(pb.Refused, "needs --safe-nonce"):
            pb.build_command(args("canary-claim", sender=A["deployer"]), cfg(), {})

    def test_AF_10_canary_crank_runs_from_the_keepers_driver(self):
        """AF-10 (`R2 J4`): step 12.7 runs from the keeper's driver; the forge crank is refused, --keeper-stopped or
        not (DEPLOY-14's flag is retired with it)."""
        for stopped in (False, True):
            a = args("canary-crank", sender=A["keeper"], safe_nonce=13, keeper_stopped=stopped)
            with self.assertRaisesRegex(pb.Refused, "keeper's driver, not forge.*AF-10"):
                pb.build_command(a, cfg(), {})
        cmd, _ = pb.build_command(args("canary-trade", sender=A["canaryTrader"], safe_nonce=13), cfg(), {})
        self.assertIn("script/CanaryPortal9.s.sol:CanaryPortal9Trade", cmd)  # the trade step stays (non-USDC canaries)

    def test_AF_13_forge_gets_the_alias_and_argv_takes_no_url(self):
        """AF-13: the forge command line carries `--rpc-url arc`, never ARC_RPC_URL's value; a URL given to the
        broadcaster's --rpc-url is refused by argparse (exit 2) with its host only."""
        arc("https://rpc.mainnet.arc.io/v2/SECRETKEY321")
        cmd, _ = pb.build_command(args("stage-a"), cfg(), {})
        self.assertEqual(cmd[cmd.index("--rpc-url") + 1], "arc")
        self.assertNotIn("SECRETKEY321", " ".join(cmd))
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(SystemExit) as cm:
            pb.main(["stage-a", "--rpc-url", "https://rpc.mainnet.arc.io/v2/SECRETKEY321", "--sender", A["deployer"],
                     "--ledger"])
        self.assertEqual(cm.exception.code, 2)
        self.assertIn("AF-13", err.getvalue())
        self.assertNotIn("SECRETKEY321", err.getvalue())
        arc()

    def test_stage_b_links_the_predicted_launchmath(self):
        d = tempfile.mkdtemp()
        p = os.path.join(d, "pred.json")
        with open(p, "w") as f:
            json.dump({"line": {"LaunchMath": "0x" + "4" * 40}}, f)
        real, pb.pd.PREDICTED = pb.pd.PREDICTED, p
        try:
            cmd, _ = pb.build_command(args("stage-b"), cfg(), {})
        finally:
            pb.pd.PREDICTED = real
        self.assertIn(f"{pb.pd.LIB_ID}:0x{'4' * 40}", cmd)
        self.assertIn("out/linked", cmd)


class R2Gates(unittest.TestCase):
    """Audit round 2: R2-T-3 (stage B runs the pre-wire check, every canary step the predictions check, before forge)
    and R2-T-5 (forge's output reaches the terminal with every URL redacted)."""

    def run_main(self, argv):
        calls = []
        names = ("require_approved", "require_build_settings", "require_audit_binding", "require_known_arc",
                 "require_arc_rpc", "require_safe_creation", "require_prewire", "require_predictions_current")
        saved = {n: getattr(pb.pd, n) for n in names if n != "require_approved"}
        saved_pb = (pb.require_approved, pb.build_command, pb.stream)
        for n in saved:
            setattr(pb.pd, n, lambda *a, n=n, **k: calls.append(n))
        pb.require_approved = lambda *a, **k: calls.append("require_approved")
        pb.build_command = lambda a, c, e: (["forge", "script", "x", "--rpc-url", a.rpc_url], {})
        pb.stream = lambda cmd, env, out=None: calls.append("forge") or 0
        try:
            with contextlib.redirect_stderr(io.StringIO()):
                code = pb.main(argv)
        finally:
            for n, f in saved.items():
                setattr(pb.pd, n, f)
            pb.require_approved, pb.build_command, pb.stream = saved_pb
        return code, calls

    def test_R2_T_3_stage_b_runs_the_prewire_check_before_forge(self):
        code, calls = self.run_main(["stage-b", "--rpc-url", arc(), "--sender", A["deployer"],
                                     "--ledger"])
        self.assertEqual(code, 0)
        self.assertIn("require_prewire", calls)
        self.assertLess(calls.index("require_prewire"), calls.index("forge"))
        self.assertLess(calls.index("require_safe_creation"), calls.index("require_prewire"))

    def test_R2_T_3_every_canary_step_recomputes_the_predictions(self):
        for step, sender in (("canary-trade", A["canaryTrader"]), ("canary-claim", A["deployer"])):
            code, calls = self.run_main([step, "--rpc-url", arc(), "--sender", sender,
                                         "--ledger", "--safe-nonce", "13"])
            self.assertEqual(code, 0)
            self.assertLess(calls.index("require_predictions_current"), calls.index("forge"), step)
            self.assertNotIn("require_prewire", calls)
        code, calls = self.run_main(["stage-a", "--rpc-url", arc(), "--sender", A["deployer"],
                                     "--ledger"])
        self.assertNotIn("require_prewire", calls)  # stage A predates the line: nothing to re-derive yet
        self.assertNotIn("require_predictions_current", calls)

    def test_RA_T_3_a_loopback_rpc_is_refused_before_forge(self):
        """Re-audit RA-T-3: the broadcaster takes the production config only, and its RPC check (portal9-deploy's
        require_arc_rpc, the real one; the node's version and chain id stubbed as Arc's) refuses a loopback node:
        forge never starts."""
        calls = []
        real = pb.pd.require_arc_rpc
        saved = (pb.require_approved, pb.build_command, pb.pd.require_build_settings, pb.pd.require_audit_binding,
                 pb.pd.require_known_arc, pb.pd.require_arc_rpc, pb.stream)
        pb.require_approved = lambda *a, **k: None
        pb.build_command = lambda a, c, e: (["forge", "script", "x", "--rpc-url", a.rpc_url], {})
        pb.pd.require_build_settings = pb.pd.require_audit_binding = pb.pd.require_known_arc = lambda *a, **k: None
        pb.pd.require_arc_rpc = lambda u, c: real(u, c, lambda x: "", lambda x: 5042)
        pb.stream = lambda cmd, env, out=None: calls.append("forge") or 0
        try:
            for u in ("http://127.0.0.1:8545", "http://[::1]:8545"):
                with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as cm:
                    pb.main(["stage-a", "--rpc-url", u, "--sender", A["deployer"], "--ledger"])
                self.assertIn("is not ARC_RPC_URL or an official Arc endpoint", str(cm.exception.code))
                self.assertIn("loopback", str(cm.exception.code))
        finally:
            (pb.require_approved, pb.build_command, pb.pd.require_build_settings, pb.pd.require_audit_binding,
             pb.pd.require_known_arc, pb.pd.require_arc_rpc, pb.stream) = saved
        self.assertEqual(calls, [])

    def test_RA_T_5_uncaught_errors_and_the_command_echo_are_scrubbed(self):
        """Re-audit RA-T-5: the broadcaster runs under `pd.guarded` (an uncaught error's message reaches the terminal
        with every URL redacted) and echoes its forge command scrubbed. The CLI is run for real: a config path that
        holds a keyed URL makes `open` fail uncaught."""
        import subprocess
        import tempfile
        tool = os.path.join(pb.pd.REPO, "tools", "portal9-broadcast")
        d = tempfile.mkdtemp()
        missing = d + "/https://paid.example/v2/SECRETKEY123/portal9-deploy-config.json"  # a keyed URL inside the path
        env = dict(os.environ, PORTAL9_CONFIG=missing, ARC_RPC_URL="https://paid.example/v2/SECRETKEY456")  # AF-13
        p = subprocess.run([sys.executable, tool, "stage-a", "--rpc-url", "arc",
                            "--sender", A["deployer"], "--ledger"], capture_output=True, text=True, env=env, timeout=60)
        self.assertNotEqual(p.returncode, 0)
        self.assertNotIn("Traceback", p.stderr)
        self.assertIn("https://paid.example/…", p.stderr)
        for secret in ("SECRETKEY123", "SECRETKEY456"):
            self.assertNotIn(secret, p.stdout + p.stderr)
        echo = []
        saved = (pb.require_approved, pb.build_command, pb.stream)
        names = ("require_build_settings", "require_audit_binding", "require_known_arc", "require_arc_rpc",
                 "require_safe_creation")
        saved_pd = {n: getattr(pb.pd, n) for n in names}
        for n in names:
            setattr(pb.pd, n, lambda *a, **k: None)
        pb.require_approved = lambda *a, **k: None
        pb.build_command = lambda a, c, e: (["forge", "script", "x", "--rpc-url", a.rpc_url], {})
        pb.stream = lambda cmd, env, out=None: echo.append(cmd) or 0
        err = io.StringIO()
        try:
            with contextlib.redirect_stderr(err):
                pb.main(["stage-a", "--rpc-url", arc("https://paid.example/v2/SECRETKEY789"), "--sender", A["deployer"],
                         "--ledger"])
        finally:
            pb.require_approved, pb.build_command, pb.stream = saved
            for n, f in saved_pd.items():
                setattr(pb.pd, n, f)
        self.assertIn("portal9-broadcast: forge script x --rpc-url https://paid.example/…", err.getvalue())
        self.assertNotIn("SECRETKEY789", err.getvalue())
        arc()

    def test_RA_T_10_undecodable_output_never_closes_the_pipe(self):
        """Re-audit RA-T-10: forge output that is not UTF-8 is passed through with replacement characters; the loop never
        raises, so the child keeps its stdout to the end and its exit code comes back (a raise would close the pipe
        under a running broadcast)."""
        out = io.StringIO()
        script = ("printf 'ok \\377\\376 bad bytes\\n'; printf '\\200\\201\\n'; sleep 0.2; "
                  "echo 'still running https://paid.example/v2/SECRETKEY'; exit 7")
        code = pb.stream(["/bin/sh", "-c", script], dict(os.environ), out)
        self.assertEqual(code, 7)
        self.assertIn("ok \ufffd\ufffd bad bytes", out.getvalue())
        self.assertIn("still running https://paid.example/…", out.getvalue())
        self.assertNotIn("SECRETKEY", out.getvalue())

    def test_RA_T_11_stage_b_passes_the_safe_nonce_to_the_prewire_check(self):
        nonces = []
        names = ("require_build_settings", "require_audit_binding", "require_known_arc", "require_arc_rpc",
                 "require_safe_creation", "require_predictions_current")
        saved = {n: getattr(pb.pd, n) for n in names + ("require_prewire",)}
        saved_pb = (pb.require_approved, pb.build_command, pb.stream)
        for n in names:
            setattr(pb.pd, n, lambda *a, **k: None)
        pb.pd.require_prewire = lambda url, nonce=None: nonces.append(nonce)
        pb.require_approved = lambda *a, **k: None
        pb.build_command = lambda a, c, e: (["forge"], {})
        pb.stream = lambda cmd, env, out=None: 0
        try:
            with contextlib.redirect_stderr(io.StringIO()):
                pb.main(["stage-b", "--rpc-url", arc(), "--sender", A["deployer"], "--ledger"])
                pb.main(["stage-b", "--rpc-url", arc(), "--sender", A["deployer"], "--ledger",
                         "--safe-nonce", "1"])
        finally:
            for n, f in saved.items():
                setattr(pb.pd, n, f)
            pb.require_approved, pb.build_command, pb.stream = saved_pb
        self.assertEqual(nonces, [0, 1])

    def test_R2_T_5_forge_output_is_scrubbed(self):
        key = "https://paid.example/v2/SECRETKEY?apikey=SECRET2"
        out = io.StringIO()
        code = pb.stream(["/bin/sh", "-c", f"echo 'Error: failed to get chain id from {key}'; echo '{key}' >&2; "
                                           "exit 3"], dict(os.environ), out)
        self.assertEqual(code, 3)
        for secret in ("SECRETKEY", "SECRET2", "/v2"):
            self.assertNotIn(secret, out.getvalue())
        self.assertIn("https://paid.example/…", out.getvalue())


if __name__ == "__main__":
    unittest.main()
