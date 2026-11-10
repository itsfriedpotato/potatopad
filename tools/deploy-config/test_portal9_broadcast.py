"""tools/portal9-broadcast (Tooling D1 DEPLOY-10..15). Offline: the command is built, never run."""
import argparse
import contextlib
import hashlib
import io
import json
import os
import shutil
import subprocess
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
             account=None, safe_nonce=None, simulate=False)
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
        with self.assertRaisesRegex(pb.Refused, "cannot read it"):  # AF-86 item 1: a bare hash, which forge refuses
            pb.require_approved(cp, ap)
        with open(ap, "w") as f:
            json.dump({"sha256": "0x" + hashlib.sha256(b'{"chainId": 5042}\n').hexdigest()}, f)
        pb.require_approved(cp, ap)
        with open(cp, "a") as f:
            f.write(" ")
        with self.assertRaisesRegex(pb.Refused, "a changed config never broadcasts"):
            pb.require_approved(cp, ap)
        self.assertIsNone(pb.approved_sha256())  # committed: null until M approves
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(pb.main(["approve-hash"]), 0)
        self.assertEqual(out.getvalue().strip(), "0x" + pb.config_sha256())  # AF-86 item 1: the approval's form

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
        """AF-10 (`R2 J4`): step 12.7 runs from the keeper's driver; the forge crank is refused. DEPLOY-14's
        --keeper-stopped flag, retired with it, is removed (AF-86 item 11): argparse refuses it."""
        a = args("canary-crank", sender=A["keeper"], safe_nonce=13)
        with self.assertRaisesRegex(pb.Refused, "keeper's driver, not forge.*AF-10"):
            pb.build_command(a, cfg(), {})
        for step in ("canary-crank", "canary-trade"):
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as cm:
                pb.main([step, "--rpc-url", arc(), "--sender", A["keeper"], "--ledger", "--keeper-stopped"])
            self.assertEqual(cm.exception.code, 2)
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
        with open(pb.pd.CONFIG) as f:  # round 10: the default is the config's nonce base (0 for a fresh Safe)
            base = pb.pd.safe_pin.nonce_base(json.load(f))
        self.assertEqual(nonces, [base, 1])

    def test_R2_T_5_forge_output_is_scrubbed(self):
        key = "https://paid.example/v2/SECRETKEY?apikey=SECRET2"
        out = io.StringIO()
        code = pb.stream(["/bin/sh", "-c", f"echo 'Error: failed to get chain id from {key}'; echo '{key}' >&2; "
                                           "exit 3"], dict(os.environ), out)
        self.assertEqual(code, 3)
        for secret in ("SECRETKEY", "SECRET2", "/v2"):
            self.assertNotIn(secret, out.getvalue())
        self.assertIn("https://paid.example/…", out.getvalue())



# AF-18 (M, 2026-10-17): canary-trade-usdc. A fake node answers `cast` the way Arc's node would for the canary line
# (seven quotes, three baskets of which two hold USDC) and records every command line; nothing reaches a network.
USDC = "0x3600000000000000000000000000000000000000"
EURC, ARGUS = "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1", "0xeCe5cA8bf9220718E5727754026757512212cb3c"
PORTAL, BF, REG = "0x" + "a1" * 20, "0x" + "a2" * 20, "0x" + "a3" * 20
BASKETS = [("0x" + "b1" * 20, "bUSDC-EURC", [USDC, EURC]), ("0x" + "b2" * 20, "bEURC-ARGUS", [EURC, ARGUS]),
           ("0x" + "b3" * 20, "bUSDC-ARGUS", [USDC, ARGUS])]
FILL = 9_876_543_210


def hexw(*vals):
    return "0x" + "".join(pb._w(v).hex() for v in vals)


class FakeCast:
    """A node for `cast`. AF-86 items 4 and 5: the trader's nonce counts the mined sends; a basket's balance follows
    its mints and swaps (`held` presets it); `fail_send` = (n, mined, stdout) makes the n-th send (1-based) exit 1
    (or print `stdout` when it is set: a JSON decode error) after it was mined or not; `head_fail_after` = n makes
    `cast block` print garbage once n sends were made. Run A4 item 1: `mined` = "pending" broadcasts the n-th send
    without mining it (the pending nonce moves, the latest does not); `safe_moves_after` = n makes the Safe's nonce()
    14 once n sends were made; `estimate_fail` = n fails the n-th `cast estimate` (after `other_tx` other sends)."""

    def __init__(self, fill=FILL, revert_after=None, fill_error=None, fail_send=None, head_fail_after=None, held=None,
                 safe_moves_after=None, estimate_fail=None, other_tx=0):
        self.block, self.ts, self.argv, self.sends, self.tokens = 1_000, 1_800_000_000, [], [], {}
        self.fill, self.revert_after, self.fill_error = fill, revert_after, fill_error
        self.fail_send, self.head_fail_after, self.nonce, self.tries = fail_send, head_fail_after, 0, 0
        self.bal, self.p2, self.pending = dict(held or {}), None, 0
        self.safe_moves_after, self.estimate_fail, self.other_tx, self.estimates = safe_moves_after, estimate_fail, \
            other_tx, 0
        self.ovr, self.overridden = {}, []

    def sleep(self, s):
        self.block += 1
        self.ts += 1

    def __call__(self, cmd, cwd=None, env=None, capture_output=True, text=True):
        self.argv.append(cmd)
        verb, to = cmd[1], (cmd[2] if len(cmd) > 2 else None)
        ok = lambda out: argparse.Namespace(returncode=0, stdout=out, stderr="")  # noqa: E731
        if verb == "block":
            if self.head_fail_after is not None and len(self.sends) >= self.head_fail_after:
                return ok("<html>502 Bad Gateway</html>")
            return ok(json.dumps({"number": hex(self.block), "timestamp": hex(self.ts)}))
        if verb == "nonce":
            pending = cmd[2:4] == ["--block", "pending"]
            return ok(f"{self.nonce + (self.pending if pending else 0)}\n")
        data = bytes.fromhex(cmd[3][2:])
        self.ovr = {}  # AF-109: --override-state-diff address:slot:value,...
        if "--override-state-diff" in cmd:
            for e in cmd[cmd.index("--override-state-diff") + 1].split(","):
                a, sl, v = e.split(":")
                self.ovr[(a.lower(), int(sl, 16))] = int(v, 16)
            self.overridden.append((verb, to.lower(), data[:4].hex(), dict(self.ovr)))
        if verb == "estimate":
            self.estimates += 1
            if self.estimate_fail == self.estimates:
                self.pending += self.other_tx  # another transaction from the trader, broadcast meanwhile
                return argparse.Namespace(returncode=1, stdout="", stderr="Error: execution reverted")
            return ok("100000\n")
        if verb == "send":
            self.tries += 1
            if self.fail_send and self.fail_send[0] == self.tries:
                n, mined, stdout = self.fail_send
                if mined == "pending":  # broadcast, in the mempool, not mined: only the pending nonce moves
                    self.pending += 1
                elif mined:
                    self.mined(to.lower(), data)
                if stdout is not None:
                    return ok(stdout)
                return argparse.Namespace(returncode=1, stdout="", stderr="Error: request timed out")
            self.mined(to.lower(), data)
            status = "0x0" if self.revert_after is not None and len(self.sends) > self.revert_after else "0x1"
            return ok(json.dumps({"status": status, "blockNumber": hex(self.block),
                                  "transactionHash": "0x" + "%064x" % len(self.sends)}))
        return self.answer(to.lower(), data[:4].hex(), [int.from_bytes(data[4 + i:36 + i], "big")
                                                        for i in range(0, len(data) - 4, 32)])

    def mined(self, to, data):
        self.sends.append((to, data))
        self.nonce += 1
        s = lambda sig: pb.pd.rpc_mod.selector(sig)[2:]  # noqa: E731
        w = [int.from_bytes(data[4 + i:36 + i], "big") for i in range(0, len(data) - 4, 32)]
        if data[:4].hex() == s("mint(uint256,address)"):
            self.bal[to] = self.bal.get(to, 0) + w[0]
        elif to == pb.pd.arc_constants.PERMIT2.lower():
            self.p2 = ("0x" + w[0].to_bytes(32, "big")[12:].hex(), w[2])
        elif data[:4].hex() == s("execute(bytes,bytes[],uint256)") and self.p2 and self.p2[0] in self.bal:
            self.bal[self.p2[0]] -= self.p2[1]

    def answer(self, to, sel, w):
        s = lambda sig: pb.pd.rpc_mod.selector(sig)[2:]  # noqa: E731
        ok = lambda out: argparse.Namespace(returncode=0, stdout=out + "\n", stderr="")  # noqa: E731
        addr = lambda x: "0x" + x.to_bytes(32, "big")[12:].hex()  # noqa: E731
        bask = {b.lower(): (sym, cs) for b, sym, cs in BASKETS}
        if sel == s("basketCount()"):
            return ok(hexw(len(BASKETS)))
        if sel == s("basketAt(uint256)"):
            return ok(hexw(BASKETS[w[0]][0]))
        if sel == s("symbol()"):
            b = bask[to][0].encode()
            return ok("0x" + (pb._w(32) + pb._dyn(b)).hex())
        if sel == s("constituents()"):
            return ok("0x" + (pb._w(32) + pb._w(len(bask[to][1])) + b"".join(pb._w(c) for c in bask[to][1])).hex())
        if sel == s("predictToken(address,bytes32,string,string)"):
            token = "0x" + w[1].to_bytes(32, "big")[-20:].hex()
            self.tokens[token] = w[1]
            return ok(hexw(token))
        if sel == s("isPortal9Launch(address)"):
            return ok(hexw(1))
        if sel == s("launches(address)"):
            quote = next(q for q in [USDC] + [b for b, _, _ in BASKETS] + list(QUOTES.values())
                         if pb.canary_salt(q) == self.tokens[addr(w[0])].to_bytes(32, "big"))
            return ok(hexw("0x" + "c0" * 20, 0, 0, quote, 0, 0, -1000, 1000, 1))
        if sel == s("priceUsd(address)"):
            return ok(hexw(10 ** 18 if addr(w[0]) == USDC else 2 * 10 ** 18, self.ts, 1))
        if sel == s("decimals(address)"):
            return ok(hexw(6 if addr(w[0]) == USDC else 18))
        if sel == s("amountsFor(uint256,bool)"):
            return ok("0x" + (pb._w(32) + pb._w(2) + pb._w(w[0] // 2 + 1) + pb._w(w[0] * 3)).hex())
        if sel == s("balanceOf(address)"):
            return ok(hexw(self.bal.get(to, 0) if to in bask else 10 ** 30))
        if sel == s("nonce()"):
            moved = self.safe_moves_after is not None and len(self.sends) >= self.safe_moves_after
            return ok(hexw(12 if moved else 11))  # run A17: nonce() 11 at 12.5 (seven canaries; 12 in run A12)
        if sel == s("allowance(address,address)"):  # AF-109: a plain mapping at ALLOWANCE_BASE[token], if any
            base = ALLOWANCE_BASE.get(to)
            slot = None if base is None else pb._slot(addr(w[1]), pb._slot(addr(w[0]), base))
            return ok(hexw(self.ovr.get((to, slot), 0)))
        if sel == s("mint(uint256,address)"):  # AF-109: the dry run's eth_call, only under the allowance overrides
            n_, need = w[0] // 2 + 1, w[0] * 3
            for cst, x in zip(bask[to][1], (n_, need)):
                slot = pb._slot(to, pb._slot(addr(w[1]), ALLOWANCE_BASE[cst.lower()]))
                if self.ovr.get((cst.lower(), slot), 0) < x:
                    return argparse.Namespace(returncode=1, stdout="", stderr="Error: transfer amount exceeds allowance")
            return ok("0x")
        if sel == s("execute(bytes,bytes[],uint256)"):
            if self.fill_error:
                return argparse.Namespace(returncode=1, stdout="", stderr=self.fill_error)
            data = "0x" + (bytes.fromhex(pb.TOO_LITTLE[2:]) + pb._w(pb.MAX_U128) + pb._w(self.fill)).hex()
            return argparse.Namespace(returncode=1, stdout="", stderr=f'Error: execution reverted: custom error '
                                                                      f'0x8b063d73: , data: "{data}"')
        raise AssertionError(f"unexpected call {sel} to {to}")


QUOTES = {"EURC": EURC, "ARGUS": ARGUS}
# AF-109: each constituent's `allowance` mapping slot in the fake (ARGUS: not a plain mapping, so the probe finds none).
ALLOWANCE_BASE = {USDC.lower(): 3, EURC.lower(): 9}


class AF18UsdcCanaryBuys(unittest.TestCase):
    """AF-18: `canary-trade-usdc` buys exactly the three USDC-moving canaries with cast, 8 rounds one block apart, the
    router's fill less 1% as the minimum, the trader's wallet flag, `--rpc-url arc`, an explicit gas limit."""

    def setUp(self):
        d = tempfile.mkdtemp()
        self.pred = os.path.join(d, "pred.json")
        with open(self.pred, "w") as f:
            json.dump({"portal": {"address": PORTAL}, "line": {"BasketFactory": BF, "QuoteRegistry": REG}}, f)
        self.cfg = cfg()

    def ua(self, **kw):
        d = dict(step=pb.USDC_STEP, rpc_url=pb.pd.rpc_mod.rpc_arg(arc()), sender=A["canaryTrader"], ledger=True,
                 trezor=False, account=None, simulate=False, start_round=1, start_at=None, safe_nonce=None)
        d.update(kw)
        return argparse.Namespace(**d)

    def run_buys(self, fake, **kw):
        a = self.ua(**kw)
        node = pb.Node(a.rpc_url, a.sender, pb.usdc_checks(a, self.cfg, {}), {}, run=fake)
        out = io.StringIO()
        code = pb.run_usdc_buys(a, self.cfg, node, out, sleep=fake.sleep, predicted=self.pred)
        return code, out.getvalue()

    def swaps(self, fake):
        ur = self.cfg["addresses"]["universalRouter"].lower()
        return [d for to, d in fake.sends if to == ur]

    def test_AF_18_buys_exactly_the_three_usdc_canaries_8_rounds_one_block_apart(self):
        fake = FakeCast()
        code, out = self.run_buys(fake)
        self.assertEqual(code, 0, out)
        buys = [ln.split() for ln in out.splitlines() if ln.startswith("PORTAL9_CANARY_USDC_BUY ")]
        self.assertEqual([(int(b[2]), b[3]) for b in buys],
                         [(r, n) for r in range(1, 9) for n in ("USDC", "bUSDC-EURC", "bUSDC-ARGUS")])
        self.assertEqual(len(self.swaps(fake)), 24)
        blocks = [[int(b[-1]) for b in buys if int(b[2]) == r] for r in range(1, 9)]
        for prev, nxt in zip(blocks, blocks[1:]):
            self.assertGreater(min(nxt), max(prev))  # one block apart, at least
        # Nothing is ever bought or approved for a canary whose buy moves no Arc USDC (forge's canary-trade buys it).
        touched = {to for to, _ in fake.sends}
        self.assertNotIn(BASKETS[1][0].lower(), touched)
        token = {b[3]: b[4] for b in buys}
        self.assertEqual(set(token), {"USDC", "bUSDC-EURC", "bUSDC-ARGUS"})
        self.assertIn("24 buys, every receipt status 1", out)

    def test_AF_18_min_out_is_the_fill_less_1pct_on_the_swap_and_take_all(self):
        fake = FakeCast()
        self.assertEqual(self.run_buys(fake)[0], 0)
        want = FILL * 99 // 100
        for d in self.swaps(fake):
            self.assertIn(pb._w(want), d)
            self.assertNotIn(pb._w(pb.MAX_U128), d)  # the impossible minimum only in the fill read (cast call)
            self.assertEqual(d.count(pb._w(want)), 2)  # amountOutMinimum and TAKE_ALL's minimum

    def test_AF_18_every_cast_command_carries_the_alias_the_wallet_and_a_gas_limit(self):
        fake = FakeCast()
        arc("https://paid-node.example.com/v2/SECRETKEY")
        self.assertEqual(self.run_buys(fake)[0], 0)
        arc()
        for cmd in fake.argv:
            self.assertEqual(cmd[0], "cast")
            self.assertEqual(cmd[cmd.index("--rpc-url") + 1], "arc")
            self.assertNotIn("SECRETKEY", " ".join(cmd))
            self.assertFalse(any("://" in x for x in cmd), cmd)
        sends = [c for c in fake.argv if c[1] == "send"]
        self.assertEqual(len(sends), 8 * (3 + 6 + 6))  # USDC: 2 approvals + swap; a basket adds 2 approvals + mint
        for c in sends:
            self.assertIn("--ledger", c)
            self.assertEqual(c[c.index("--from") + 1], A["canaryTrader"])
            self.assertEqual(c[c.index("--gas-limit") + 1], str(100000 * 130 // 100 + 25000))  # DEPLOY-10
        a = self.ua(ledger=False, account="trader-ks")
        self.assertEqual(pb.usdc_checks(a, self.cfg, {}), ["--account", "trader-ks"])

    def test_AF_18_a_basket_is_minted_before_its_approvals_and_swap(self):
        fake = FakeCast()
        self.assertEqual(self.run_buys(fake)[0], 0)
        mint = pb.pd.rpc_mod.selector("mint(uint256,address)")[2:]
        b1 = BASKETS[0][0].lower()
        seq = [(to, d[:4].hex()) for to, d in fake.sends][:9]  # round 1: USDC (3 sends), then bUSDC-EURC (6)
        self.assertEqual([to for to, _ in seq[3:5]], [USDC, EURC.lower()])  # each constituent approved to the basket
        self.assertEqual(seq[5], (b1, mint))
        self.assertEqual(seq[8][0], self.cfg["addresses"]["universalRouter"].lower())

    def test_AF_18_refusals_before_any_chain_access(self):
        c = cfg()
        c["_standIns"] = {}
        with self.assertRaisesRegex(pb.Refused, "rehearsal config"):
            pb.usdc_checks(self.ua(), c, {})
        with self.assertRaisesRegex(pb.Refused, "raw key material"):
            pb.usdc_checks(self.ua(), self.cfg, {"ETH_PRIVATE_KEY": "0x01"})
        for kw in (dict(ledger=False), dict(trezor=True), dict(account="ks")):
            with self.assertRaisesRegex(pb.Refused, "exactly one of --ledger"):
                pb.usdc_checks(self.ua(**kw), self.cfg, {})
        with self.assertRaisesRegex(pb.Refused, "not addresses.canaryTrader"):
            pb.usdc_checks(self.ua(sender=A["deployer"]), self.cfg, {})
        with self.assertRaisesRegex(pb.Refused, "no CANARY_\\* override"):
            pb.usdc_checks(self.ua(), self.cfg, {"CANARY_BUY_USD": "500"})
        for r in (0, 9):
            with self.assertRaisesRegex(pb.Refused, "--start-round"):
                pb.usdc_checks(self.ua(start_round=r), self.cfg, {})
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(SystemExit) as cm:
            pb.main([pb.USDC_STEP, "--rpc-url", "https://rpc.mainnet.arc.io/KEY9", "--sender", A["canaryTrader"],
                     "--ledger"])
        self.assertEqual(cm.exception.code, 2)  # AF-13: a URL on argv is refused by argparse
        self.assertNotIn("KEY9", err.getvalue())
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as cm:
            pb.main([pb.USDC_STEP, "--rpc-url", arc(), "--sender", A["canaryTrader"], "--ledger", "--private-key", "1"])
        self.assertEqual(cm.exception.code, 2)

    def test_AF_18_main_runs_every_gate_before_cast(self):
        """Every gate the forge trade path runs, before the first send (AF-86 item 6: the offline problems, stand-ins
        included, the measurement's freshness and the Safe's nonce, in Python)."""
        calls = []
        names = ("require_build_settings", "require_audit_binding", "require_known_arc", "require_arc_rpc",
                 "require_predictions_current")
        local = ("require_offline_clean", "require_fresh", "require_safe_nonce")
        saved = {n: getattr(pb.pd, n) for n in names}
        saved_pb = (pb.require_approved, pb.run_usdc_buys, *(getattr(pb, n) for n in local))
        for n in names:
            setattr(pb.pd, n, lambda *a, n=n, **k: calls.append(n))
        for n in local:
            setattr(pb, n, lambda *a, n=n, **k: calls.append(n))
        pb.run_usdc_buys = lambda a, c, node, out, sleep=None, progress=None: calls.append("cast") or 0
        try:
            pb.require_approved = lambda *a, **k: calls.append("require_approved")
            self.assertEqual(pb.usdc_main(self.ua(), self.cfg, {}, node=object()), 0)
            self.assertEqual(calls, ["require_approved", *names, *local, "cast"])
            calls.clear()

            def refuse(*a, **k):
                raise pb.Refused("no approved config hash")
            pb.require_approved = refuse
            with self.assertRaisesRegex(pb.Refused, "no approved config hash"):
                pb.usdc_main(self.ua(), self.cfg, {})
            self.assertEqual(calls, [])  # DEPLOY-15 refuses before any gate or cast
        finally:
            for n, f in saved.items():
                setattr(pb.pd, n, f)
            pb.require_approved, pb.run_usdc_buys = saved_pb[:2]
            for n, f in zip(local, saved_pb[2:]):
                setattr(pb, n, f)

    def test_AF_86_item6_the_python_gates_refuse(self):
        """AF-11: the head over max_measure_age(cfg) above measuredAtBlock, or below it; AF-93: an offline problem
        (a stand-in); the Safe's nonce() not 11 (or --safe-nonce; run A17)."""
        a = self.ua()
        node = pb.Node(a.rpc_url, a.sender, ["--ledger"], {}, run=FakeCast())  # head 1,000; Safe nonce 11 (run A17)
        c = dict(self.cfg, measuredAtBlock=1_000 - pb.pd.preflight.max_measure_age(self.cfg))
        pb.require_fresh(c, node)
        with self.assertRaisesRegex(pb.Refused, "over the limit"):
            pb.require_fresh(dict(c, measuredAtBlock=c["measuredAtBlock"] - 1), node)
        with self.assertRaisesRegex(pb.Refused, "above the head"):
            pb.require_fresh(dict(c, measuredAtBlock=1_001), node)
        pb.require_safe_nonce(self.cfg, node, 11)
        with self.assertRaisesRegex(pb.Refused, "nonce\\(\\) is 11, not 12"):
            pb.require_safe_nonce(self.cfg, node, 12)
        bad = cfg()
        bad["addresses"]["deployer"] = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"  # anvil account 1
        self.assertTrue(pb.pd.preflight.offline_problems(bad))
        with self.assertRaisesRegex(pb.Refused, "offline problem"):
            pb.require_offline_clean(bad)
        # usdc_main refuses before cast sends anything, with a stand-in in the config
        saved = (pb.require_approved, pb.pd.require_build_settings, pb.pd.require_audit_binding,
                 pb.pd.require_known_arc, pb.pd.require_arc_rpc, pb.pd.require_predictions_current)
        noop = lambda *x, **k: None  # noqa: E731
        (pb.require_approved, pb.pd.require_build_settings, pb.pd.require_audit_binding, pb.pd.require_known_arc,
         pb.pd.require_arc_rpc, pb.pd.require_predictions_current) = (noop,) * 6
        try:
            fake = FakeCast()
            with self.assertRaisesRegex(pb.Refused, "offline problem"):
                pb.usdc_main(a, bad, {}, node=pb.Node(a.rpc_url, a.sender, ["--ledger"], {}, run=fake))
            self.assertEqual(fake.argv, [])
            saved_clean, pb.require_offline_clean = pb.require_offline_clean, noop
            try:
                for kw, msg in ((dict(), "Safe's nonce\\(\\) is 11, not 14"),
                                (dict(measuredAtBlock=1_001), "above the head")):
                    with self.assertRaisesRegex(pb.Refused, msg):
                        pb.usdc_main(self.ua(safe_nonce=14), dict(c, **kw), {},
                                     node=pb.Node(a.rpc_url, a.sender, ["--ledger"], {}, run=fake), out=io.StringIO())
            finally:
                pb.require_offline_clean = saved_clean
            self.assertEqual(fake.sends, [])
        finally:
            (pb.require_approved, pb.pd.require_build_settings, pb.pd.require_audit_binding, pb.pd.require_known_arc,
             pb.pd.require_arc_rpc, pb.pd.require_predictions_current) = saved

    def test_AF_86_item4_a_stop_waiting_for_a_block_after_round_1_keeps_its_resume_point(self):
        fake = FakeCast(head_fail_after=15)  # round 1 is 15 sends; then `cast block` prints garbage
        code, out = self.run_buys(fake)
        self.assertEqual(code, 1)
        self.assertIn("STOP in round 2 at USDC after 3 buys: JSONDecodeError", out)
        self.assertIn("--start-round 2 --start-at USDC", out)
        self.assertEqual(len(fake.sends), 15)

    def test_AF_86_item4_a_decode_error_after_a_send_reads_the_nonce_and_moves_past_a_mined_swap(self):
        # round 1: USDC sends 1-3 (3 is its swap); the swap mined, then cast's output is not JSON
        fake = FakeCast(fail_send=(3, True, "not json"))
        code, out = self.run_buys(fake)
        self.assertEqual(code, 1)
        self.assertIn("STOP in round 1 at USDC after 0 buys: cast send to", out)
        self.assertIn("JSONDecodeError", out)
        self.assertIn("nonce moved 2 -> 3, so this transaction MAY BE MINED", out)
        self.assertIn("--start-round 1 --start-at bUSDC-EURC", out)  # the next canary
        nonces = [i for i, c in enumerate(fake.argv) if c[1] == "nonce"]
        sends = [i for i, c in enumerate(fake.argv) if c[1] == "send"]
        self.assertEqual(len(nonces), 4)  # before each of the 3 sends, and again on the failure
        self.assertTrue(all(any(n < s for n in nonces) for s in sends))
        # the last canary of the last round: no resume, check the receipt
        fake = FakeCast(fail_send=(15, True, None))
        code, out = self.run_buys(fake, start_round=8)
        self.assertIn("the step is done", out)
        self.assertNotIn("Resume (after", out)
        # a send that failed before it was mined (nonce unchanged): resume at the same canary
        fake = FakeCast(fail_send=(2, False, None))
        code, out = self.run_buys(fake)
        self.assertEqual(code, 1)
        self.assertIn("the trader's pending nonce is still 1: not sent", out)
        self.assertIn("--start-round 1 --start-at USDC", out)
        # a mined approval (not the swap): resume at the same canary
        fake = FakeCast(fail_send=(2, True, None))
        code, out = self.run_buys(fake)
        self.assertIn("MAY BE MINED", out)
        self.assertIn("--start-round 1 --start-at USDC", out)

    def test_AF_86_A4_item1_a_broadcast_unmined_send_is_never_reported_not_sent(self):
        """Run A4 item 1: the trader's nonce is read with `--block pending` before each send and on any failure, so a
        send in the mempool (broadcast, not mined: the latest nonce has not moved) says MAY BE MINED, never "not
        sent", and its STOP line gives the resume point past it."""
        # the USDC swap (send 3) broadcast, cast timed out waiting for its receipt
        fake = FakeCast(fail_send=(3, "pending", None))
        code, out = self.run_buys(fake)
        self.assertEqual(code, 1)
        self.assertNotIn("not sent", out)
        self.assertIn("pending nonce moved 2 -> 3, so this transaction MAY BE MINED", out)
        self.assertIn("The USDC swap may be mined", out)
        self.assertIn("--start-round 1 --start-at bUSDC-EURC", out)  # past it: the next canary
        reads = [c for c in fake.argv if c[1] == "nonce"]
        self.assertEqual(len(reads), 4)  # before each of the 3 sends, and again on the failure
        for c in reads:
            self.assertEqual(c[2:5], ["--block", "pending", A["canaryTrader"]])
        # a broadcast, unmined approval (send 2): the STOP line names it and says to wait before resuming
        fake = FakeCast(fail_send=(2, "pending", None))
        code, out = self.run_buys(fake)
        self.assertEqual(code, 1)
        self.assertNotIn("not sent", out)
        self.assertIn("MAY BE MINED", out)
        self.assertIn("The USDC send `Permit2 approve(USDC's quote, Universal Router, ", out)
        self.assertIn("wait until the explorer shows it mined or dropped, then resume at USDC", out)
        self.assertIn("--start-round 1 --start-at USDC", out)
        # an estimate that fails while another transaction from the trader moved the pending nonce: not ours, said so
        fake = FakeCast(estimate_fail=2, other_tx=1)
        code, out = self.run_buys(fake)
        self.assertEqual(code, 1)
        self.assertIn("nothing sent for it", out)
        self.assertIn("pending nonce moved 1 -> 2: another transaction from the trader may be mined", out)
        self.assertEqual(len(fake.sends), 1)
        self.assertEqual(len([c for c in fake.argv if c[1] == "nonce"]), 3)  # before sends 1 and 2, after the failure
        fake = FakeCast(estimate_fail=2)
        code, out = self.run_buys(fake)
        self.assertNotIn("may be mined", out)

    def test_AF_86_A4_item1_the_safe_nonce_is_read_before_every_round(self):
        """Run A4 item 1: the Safe's nonce() before every round, not only round 1: a Safe transaction executed
        mid-step stops the run before the next round, with its resume point."""
        safe = self.cfg["addresses"]["safe"].lower()
        nonce = pb.pd.rpc_mod.selector("nonce()")
        fake = FakeCast()
        self.assertEqual(self.run_buys(fake)[0], 0)
        reads = [c for c in fake.argv if c[1] == "call" and c[2].lower() == safe and c[3] == nonce]
        self.assertEqual(len(reads), 8)
        fake = FakeCast(safe_moves_after=15)  # round 1 is 15 sends; the Safe executes something before round 2
        code, out = self.run_buys(fake)
        self.assertEqual(code, 1)
        self.assertIn("STOP in round 2 at USDC after 3 buys: the Safe's nonce() is 12, not 11", out)
        self.assertIn("--start-round 2 --start-at USDC", out)
        self.assertEqual(len(fake.sends), 15)
        fake = FakeCast(safe_moves_after=15)
        self.assertEqual(self.run_buys(fake, safe_nonce=14, start_round=2)[0], 1)  # 13 at round 2's start: refused
        self.assertEqual(fake.sends, [])

    def test_AF_86_item5_a_resumed_basket_canary_mints_only_the_shortfall(self):
        b1 = BASKETS[0][0].lower()
        mint = pb.pd.rpc_mod.selector("mint(uint256,address)")[2:]
        amounts = pb.pd.rpc_mod.selector("amountsFor(uint256,bool)")[2:]
        fake = FakeCast()
        self.assertEqual(self.run_buys(fake, start_round=8, start_at="bUSDC-EURC")[0], 0)
        full = next(int.from_bytes(d[4:36], "big") for to, d in fake.sends if to == b1 and d[:4].hex() == mint)
        for held, want in ((full, None), (full // 3, full - full // 3)):
            fake = FakeCast(held={b1: held})
            code, out = self.run_buys(fake, start_round=8, start_at="bUSDC-EURC")
            self.assertEqual(code, 0, out)
            mints = [int.from_bytes(d[4:36], "big") for to, d in fake.sends if to == b1 and d[:4].hex() == mint]
            self.assertEqual(mints, [want] if want else [])
            reads = [int(c[3][10:74], 16) for c in fake.argv if c[1] == "call" and c[3][2:10] == amounts
                     and c[2].lower() == b1]
            self.assertEqual(reads, [want] if want else [])  # amountsFor(shortfall, true): the approvals' amounts
            if not want:
                self.assertIn("no mint", out)

    def test_AF_86_item12_every_send_is_announced(self):
        fake = FakeCast()
        code, out = self.run_buys(fake, start_round=8)
        self.assertEqual(code, 0)
        lines = out.splitlines()
        announced = [ln for ln in lines if ": sending " in ln]
        self.assertEqual(len(announced), len(fake.sends))
        for ln, (to, _) in zip(announced, fake.sends):
            self.assertTrue(ln.lower().endswith(f" to {to}"), ln)
        self.assertTrue(any("sending the swap" in ln for ln in announced))

    def test_AF_18_a_reverted_receipt_stops_and_names_the_resume_point(self):
        fake = FakeCast(revert_after=4)  # round 1: USDC's 3 sends, then bUSDC-EURC's first approval; its 2nd reverts
        code, out = self.run_buys(fake)
        self.assertEqual(code, 1)
        self.assertIn("STOP in round 1 at bUSDC-EURC after 1 buys", out)
        self.assertIn("--start-round 1 --start-at bUSDC-EURC", out)
        self.assertEqual(len(fake.sends), 5)  # nothing after the failed receipt

    def test_AF_18_a_fill_read_without_V4TooLittleReceived_never_swaps(self):
        for err in ("Error: execution reverted: TRANSFER_FROM_FAILED", 'Error: data: "0xdeadbeef"'):
            fake = FakeCast(fill_error=err)
            code, out = self.run_buys(fake)
            self.assertEqual(code, 1)
            self.assertIn("did not revert with V4TooLittleReceived", out)
            self.assertEqual(self.swaps(fake), [])
        fake = FakeCast(fill=50)  # 50 * 99 // 100 = 49 > 0; 1 token would round the minimum to zero
        self.assertEqual(self.run_buys(fake)[0], 0)
        fake = FakeCast(fill=1)
        code, out = self.run_buys(fake)
        self.assertEqual(code, 1)
        self.assertIn("refusing a zero minimum", out)
        self.assertEqual(self.swaps(fake), [])

    def test_AF_18_resume_from_a_round_and_a_canary(self):
        fake = FakeCast()
        code, out = self.run_buys(fake, start_round=7, start_at="bUSDC-ARGUS")
        self.assertEqual(code, 0, out)
        buys = [ln.split() for ln in out.splitlines() if ln.startswith("PORTAL9_CANARY_USDC_BUY ")]
        self.assertEqual([(int(b[2]), b[3]) for b in buys],
                         [(7, "bUSDC-ARGUS"), (8, "USDC"), (8, "bUSDC-EURC"), (8, "bUSDC-ARGUS")])
        with self.assertRaisesRegex(pb.Refused, "--start-at 'WETH'"):
            self.run_buys(FakeCast(), start_at="WETH")

    def test_AF_18_simulate_sends_nothing(self):
        fake = FakeCast()
        code, out = self.run_buys(fake, simulate=True)
        self.assertEqual(code, 0)
        self.assertEqual(fake.sends, [])
        self.assertEqual(len([ln for ln in out.splitlines() if ln.startswith("PORTAL9_CANARY_USDC_PLAN ")]), 3)
        self.assertIn("PORTAL9_CANARY_USDC_PLAN USDC", out)
        self.assertIn(" buy raw 50000000", out)  # $50 at $1, 6 decimals

    def test_AF_109_the_dry_run_reads_a_whole_round_and_sends_nothing(self):
        """AF-109 (R3): `--simulate` is the deploy-day mainnet dry run: per canary the live price, the balances, a cast
        estimate of every approval, each basket's mint as an eth_call under the trader's constituent allowances
        (overridden: the slot probed), and the fill read under the trader's Permit2 allowance (overridden at Permit2's
        slot 1 mapping, amount and expiration); nothing is sent, no `cast send` runs."""
        fake = FakeCast()
        code, out = self.run_buys(fake, simulate=True)
        self.assertEqual(code, 0, out)
        self.assertEqual(fake.sends, [])
        self.assertFalse([c for c in fake.argv if c[1] == "send"], "no cast send")
        self.assertTrue(all(c[-2:] == ["--rpc-url", "arc"] for c in fake.argv), "the alias on every command line")
        dry = {ln.split()[1]: ln for ln in out.splitlines() if ln.startswith("PORTAL9_CANARY_USDC_DRYRUN ")}
        self.assertEqual(sorted(dry), ["USDC", "bUSDC-ARGUS", "bUSDC-EURC"])
        for ln in dry.values():
            self.assertIn(f" fill {FILL} min out {FILL * 99 // 100} ", ln)
        self.assertIn(" price 1000000000000000000 buy raw 50000000 fill", dry["USDC"])
        self.assertRegex(dry["bUSDC-EURC"], r" mint \d+ ok ")
        self.assertIn("SKIPPED", dry["bUSDC-ARGUS"])  # ARGUS's allowance is not a plain mapping in the fake
        self.assertIn("1 mint(s) SKIPPED", out)
        self.assertEqual(fake.estimates, 1 + 3 + 3, "approve(Permit2) each; two constituent approvals per basket")
        trader, ur, p2 = A["canaryTrader"].lower(), self.cfg["addresses"]["universalRouter"], pb.pd.arc_constants.PERMIT2
        fills = [o for verb, to, sel, o in fake.overridden if sel == pb.pd.rpc_mod.selector("execute(bytes,bytes[],uint256)")[2:]]
        self.assertEqual(len(fills), 3)
        for o, quote in zip(fills, [USDC, "0x" + "b1" * 20, "0x" + "b3" * 20]):
            slot = pb.permit2_allowance_slot(trader, quote, ur)
            v = o[(p2.lower(), slot)]
            self.assertEqual(v & (2 ** 160 - 1), 50_000_000 if quote == USDC else 25 * 10 ** 18)
            self.assertEqual(v >> 160, fake.ts + pb.DEADLINE_SECONDS, "expiration: the deadline")
        mints = [(to, o) for verb, to, sel, o in fake.overridden if sel == pb.pd.rpc_mod.selector("mint(uint256,address)")[2:]]
        self.assertEqual([to for to, _ in mints], ["0x" + "b1" * 20], "only the basket whose allowances were found")

    def test_AF_109_the_dry_run_stops_without_sending(self):
        fake = FakeCast(fill_error="Error: execution reverted: custom error 0xdeadbeef")
        code, out = self.run_buys(fake, simulate=True)
        self.assertEqual(code, 1)
        self.assertIn("--simulate: STOP: the USDC dry-run fill read did not revert with V4TooLittleReceived", out)
        self.assertIn("(nothing was sent)", out)
        self.assertEqual(fake.sends, [])
        self.assertFalse([c for c in fake.argv if c[1] == "send"])

    def test_AF_18_a_canary_set_that_is_not_the_configs_is_refused(self):
        c = cfg()
        c["baskets"] = c["baskets"][:1]  # the config names one USDC basket; the chain has two
        a = self.ua()
        node = pb.Node(a.rpc_url, a.sender, ["--ledger"], {}, run=FakeCast())
        with self.assertRaisesRegex(pb.Refused, "are not the config's"):
            pb.usdc_canaries(c, node, self.pred)

    def test_T1_a_dropped_canary_is_not_expected_after_a_drop(self):
        """Run A21 (T1, Andrew's round 7: "portal9-broadcast:448 ... refuse after a drop"): the canary manifest's dropped
        (and skipped) names are left out of the USDC-moving set; a dropped canary was never launched."""
        class Dropped(FakeCast):
            def answer(self, to, sel, w):
                if sel == pb.pd.rpc_mod.selector("isPortal9Launch(address)")[2:]:
                    token = "0x" + w[0].to_bytes(32, "big")[12:].hex()
                    if self.tokens.get(token, 0).to_bytes(32, "big") == pb.canary_salt(BASKETS[0][0]):
                        return argparse.Namespace(returncode=0, stdout=hexw(0) + "\n", stderr="")
                return super().answer(to, sel, w)
        a = self.ua()
        node = pb.Node(a.rpc_url, a.sender, ["--ledger"], {}, run=Dropped())
        with self.assertRaisesRegex(pb.Refused, "bUSDC-EURC canary .* is not launched"):  # the manifest not read
            pb.usdc_canaries(self.cfg, node, self.pred)
        man = os.path.join(tempfile.mkdtemp(), "m.json")
        with open(man, "w") as f:
            json.dump({"skipped": [], "dropped": [{"name": "bUSDC-EURC", "reason": "drained"}]}, f)
        got = pb.usdc_canaries(self.cfg, node, self.pred, man)
        self.assertEqual([c.name for c in got], ["USDC", "bUSDC-ARGUS"])
        self.assertEqual(pb.manifest_excluded(man), {"bUSDC-EURC"})
        self.assertEqual(pb.manifest_excluded(os.path.join(tempfile.mkdtemp(), "none.json")), set())

    def test_AF_18_constants_are_the_forge_scripts(self):
        """Every value the cast path mirrors is read back from the forge scripts, so the two paths cannot drift."""
        sdir = os.path.join(pb.pd.PROJ, "script")
        with open(os.path.join(sdir, "CanaryPortal9.s.sol")) as f:
            canary = f.read()
        with open(os.path.join(sdir, "Portal9DeployBase.sol")) as f:
            base = f.read()
        self.assertIn(f"uint256 internal constant CANARY_BUYS = {pb.CANARY_BUYS};", canary)
        self.assertIn(f'string internal constant NAME = "{pb.CANARY_NAME}";', canary)
        self.assertIn(f'string internal constant SYMBOL = "{pb.CANARY_SYMBOL}";', canary)
        self.assertIn(f'keccak256(abi.encode("{pb.CANARY_SALT_NS}", tag, quote))', canary)
        self.assertIn(f'vm.envOr("CANARY_BUY_USD", uint256({pb.CANARY_BUY_USD}))', canary)
        self.assertEqual(canary.count("block.timestamp + 1 hours"), 2)
        self.assertEqual(pb.DEADLINE_SECONDS, 3600)
        self.assertIn("abi.encodePacked(uint8(0x06), uint8(0x0c), uint8(0x0f))", canary)
        self.assertIn("bytes1 internal constant V4_SWAP = 0x10;", canary)
        self.assertIn("LPFeeLibrary.DYNAMIC_FEE_FLAG,\n            200,", canary)
        self.assertEqual(pb.DYNAMIC_FEE, 0x800000)
        self.assertIn(f"uint256 internal constant CANARY_SLIPPAGE_BPS = {pb.CANARY_SLIPPAGE_BPS};", base)
        self.assertIn(f"uint256 internal constant GAS_HEADROOM_PCT = {pb.GAS_HEADROOM_PCT};", base)
        self.assertIn(f"uint256 internal constant GAS_HEADROOM_FLAT = {pb.GAS_HEADROOM_FLAT:_};", base)
        self.assertEqual(pb.TOO_LITTLE, "0x8b063d73")

    @unittest.skipUnless(shutil.which("cast"), "cast not installed")
    def test_AF_18_calldata_equals_cast_abi_encoding(self):
        """The hand-rolled encoder against cast's own (offline commands): the swap as runbook §6.1 B builds it, the
        canary salt and predictToken."""
        def cast(*args):
            return subprocess.run(["cast", *args], capture_output=True, text=True, check=True).stdout.strip()
        token, hook, amt, mn, dl = "0x" + "12" * 20, "0x" + "c0" * 20, 50_000_000, 123_456, 1_800_003_600
        for t0 in (True, False):
            key = f"({token},{USDC},8388608,200,{hook})" if t0 else f"({USDC},{token},8388608,200,{hook})"
            swap = cast("abi-encode", "f(((address,address,uint24,int24,address),bool,uint128,uint128,uint256,bytes))",
                        f"({key},{str(not t0).lower()},{amt},{mn},0,0x)")
            settle = cast("abi-encode", "f(address,uint256)", USDC, str(amt))
            take = cast("abi-encode", "f(address,uint256)", token, str(mn))
            inner = cast("abi-encode", "f(bytes,bytes[])", "0x060c0f", f"[{swap},{settle},{take}]")
            want = cast("calldata", "execute(bytes,bytes[],uint256)", "0x10", f"[{inner}]", str(dl))
            self.assertEqual("0x" + pb.swap_calldata(USDC, token, hook, t0, amt, mn, dl).hex(), want.lower())
        enc = cast("abi-encode", "f(string,string,address)", "argus.portal9.canary.v1", "token", USDC)
        salt = cast("keccak", enc)
        self.assertEqual("0x" + pb.canary_salt(USDC).hex(), salt)
        want = cast("calldata", "predictToken(address,bytes32,string,string)", A["safe"], salt, "Portal9 Canary", "CNRY")
        got = pb.calldata("predictToken(address,bytes32,string,string)", pb.S(A["safe"]), ("s", pb.canary_salt(USDC)),
                          pb.D(pb._dyn(b"Portal9 Canary")), pb.D(pb._dyn(b"CNRY")))
        self.assertEqual("0x" + got.hex(), want)


if __name__ == "__main__":
    unittest.main()
