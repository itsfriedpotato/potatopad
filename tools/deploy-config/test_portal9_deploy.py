"""tools/portal9-deploy's gates (pre-handoff review 2026-10-06 (h)): offline, stdlib, no forge run, no network.

PH-1  the frozen compiler settings: a resolved forge config or an artifact built with any other setting is refused.
PH-2  the audit binding: the production config builds only from a checkout equal to $AUDIT.
PH-I1 the gates are explicit exits, not asserts (an assert vanishes under python3 -O).
"""
import contextlib
import copy
import io
import json
import re
import os
import subprocess
import sys
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(os.path.dirname(HERE), "portal9-deploy")


def load_tool():
    loader = SourceFileLoader("portal9_deploy", TOOL)
    mod = module_from_spec(spec_from_loader("portal9_deploy", loader))
    loader.exec_module(mod)
    return mod


pd = load_tool()

# What `forge config --json` resolves for this project with a clean environment (forge 1.7.1, measured 2026-10-06 (h)).
# Round-2 N4: the fixture is a captured `forge config --json` (forge 1.7.1, clean environment, 2026-10-06 (h)), not a
# copy of the pin, so a key dropped from FROZEN_BUILD is noticed (BYTECODE_KEYS is listed independently).
with open(os.path.join(HERE, "fixtures", "forge-config-1.7.1.json")) as _f:
    RESOLVED = json.load(_f)
BYTECODE_KEYS = {"solc", "auto_detect_solc", "evm_version", "optimizer", "optimizer_runs", "optimizer_details", "via_ir",
                 "bytecode_hash", "cbor_metadata", "libraries", "model_checker", "revert_strings", "use_literal_content",
                 "compilation_restrictions", "additional_compiler_profiles", "out", "src", "libs"}


def frozen_meta():
    """An artifact's metadata as the frozen build writes it (shape of out/ArgusV6FeeRouter.sol/ArgusV6FeeRouter.json)."""
    return {"compiler": {"version": pd.SOLC_LONG},
            "settings": {"evmVersion": "cancun", "viaIR": True, "optimizer": {"enabled": True, "runs": 200},
                         "metadata": {"bytecodeHash": "ipfs"}, "remappings": [":" + r for r in pd.FROZEN_REMAPPINGS]}}


class Exits(unittest.TestCase):
    def refused(self, fn, *args, want=""):
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(SystemExit) as cm:
            fn(*args)
        self.assertNotIn(cm.exception.code, (0, None))
        self.assertIn(want, str(cm.exception.code) + err.getvalue())
        return str(cm.exception.code)


class BuildSettings(Exits):
    def test_PH1_clean_resolution_passes(self):
        self.assertEqual(pd.build_settings_problems(RESOLVED, pd.declared_remappings()), [])

    def test_N4_every_bytecode_key_is_pinned_to_the_captured_value(self):
        self.assertLessEqual(BYTECODE_KEYS, set(pd.FROZEN_BUILD))
        for k in BYTECODE_KEYS:
            self.assertEqual(pd.FROZEN_BUILD[k], RESOLVED[k], k)
        self.assertEqual(sorted(RESOLVED["remappings"]), pd.FROZEN_REMAPPINGS)
        self.assertIs(RESOLVED["auto_detect_remappings"], False)

    def test_PH1_each_env_override_is_refused(self):
        # Each value below is what forge 1.7.1 resolved with the named variable exported (measured, 2026-10-06 (h)).
        for key, val in [("via_ir", False), ("optimizer_runs", 201), ("evm_version", "paris"),
                         ("bytecode_hash", "none"), ("out", "out2"), ("solc", "/tmp/other-solc"),
                         ("auto_detect_solc", True), ("optimizer", False), ("cbor_metadata", False),
                         ("libraries", ["src/X.sol:X:0x0000000000000000000000000000000000000001"]),
                         ("optimizer_details", {"yul": False})]:
            cfg = dict(RESOLVED, **{key: val})
            bad = pd.build_settings_problems(cfg, pd.declared_remappings())
            self.assertTrue(any(b.startswith(key + " = ") for b in bad), (key, bad))

    def test_PH1_an_absent_key_is_refused(self):
        cfg = dict(RESOLVED)
        del cfg["via_ir"]
        self.assertTrue(pd.build_settings_problems(cfg, pd.declared_remappings()))

    def test_PH1_foundry_toml_remappings_are_pinned(self):
        self.assertEqual(pd.declared_remappings(), pd.FROZEN_REMAPPINGS)  # the committed file is the frozen one
        edited = sorted(pd.FROZEN_REMAPPINGS[1:] + ["forge-std/=lib/other/"])
        self.assertTrue(pd.build_settings_problems(RESOLVED, edited))

    def test_PH1_require_build_settings_exits_on_a_resolved_override(self):
        real = subprocess.run

        def fake(cmd, **kw):
            if cmd[:3] == ["forge", "config", "--json"]:
                return subprocess.CompletedProcess(cmd, 0, json.dumps(dict(RESOLVED, via_ir=False)), "")
            return real(cmd, **kw)
        pd.subprocess.run = fake
        try:
            self.refused(pd.require_build_settings, want="via_ir = false")
        finally:
            pd.subprocess.run = real

    def _resolved(self, cfg):
        real = subprocess.run

        def fake(cmd, **kw):
            if cmd[:3] == ["forge", "config", "--json"]:
                return subprocess.CompletedProcess(cmd, 0, json.dumps(cfg), "")
            return real(cmd, **kw)
        pd.subprocess.run = fake
        return real

    def test_IAF3_auto_detect_and_extra_remappings_are_refused(self):
        # The IA-F3 checks (IA3_003_build_env.sh case E), in-process: auto-detection on, an extra resolved remapping.
        for cfg, want in [(dict(RESOLVED, auto_detect_remappings=True), "auto_detect_remappings = true"),
                          (dict(RESOLVED, remappings=list(pd.FROZEN_REMAPPINGS) + ["x/=lib/x/"]),
                           "remappings, not exactly foundry.toml")]:
            real = self._resolved(cfg)
            try:
                self.refused(pd.require_build_settings, want=want)
            finally:
                pd.subprocess.run = real

    def test_IAF3_control_the_clean_resolution_passes(self):
        real = self._resolved(RESOLVED)
        try:
            pd.require_build_settings()
        finally:
            pd.subprocess.run = real

    def test_PH1_artifact_metadata_is_pinned(self):
        pd.require_frozen_metadata(frozen_meta(), "control")  # control: the frozen build passes
        for path, val in [(("compiler", "version"), "0.8.27+commit.40a35a09"), (("settings", "evmVersion"), "paris"),
                          (("settings", "viaIR"), False), (("settings", "optimizer"), {"enabled": True, "runs": 1}),
                          (("settings", "metadata"), {"bytecodeHash": "none"}),
                          (("settings", "remappings"), list(pd.FROZEN_REMAPPINGS) + ["x/=lib/x/"])]:
            m = copy.deepcopy(frozen_meta())
            m[path[0]][path[1]] = val
            self.refused(pd.require_frozen_metadata, m, "t", want="frozen settings")

    def test_I9c_portal_storage_layout(self):
        """Tooling D1 I9c: Portal9PortalStage._portalHoldsWiring reads the Portal's `_w` from slots 0-9 (PortalWiring's
        field order) and `wired` from slot 10; the build's storageLayout must say so."""
        art = os.path.join(pd.PROJ, "out", "ArgusV6Portal.sol", "ArgusV6Portal.json")
        if not os.path.exists(art):
            self.skipTest("no build in contracts-portal9/out")
        with open(art) as f:
            st = {x["label"]: x for x in json.load(f)["storageLayout"]["storage"]}
        self.assertEqual((st["_w"]["slot"], st["_w"]["offset"]), ("0", 0))
        self.assertIn("PortalWiring", st["_w"]["type"])
        self.assertEqual((st["wired"]["slot"], st["wired"]["offset"]), ("10", 0))
        with open(os.path.join(pd.PROJ, "src", "interfaces", "IArgusV6Portal.sol")) as f:
            body = re.search(r"struct PortalWiring \{(.*?)\}", f.read(), re.S).group(1)
        # Slot 7 is `vestingVault` since V2 (81ff841 renamed `lockVault`; this literal was stale until V5), the slot
        # CheckPortal9 `_checkVault` reads to pin the stage-A vault.
        self.assertEqual(re.findall(r"address (\w+);", body),
                         ["tokenFactory", "partsFactory", "hookFactory", "laneExecutor", "creatorRegistry",
                          "takeoverDesk", "identityClaims", "vestingVault", "basketFactory", "zap"])

    def test_PH1_the_committed_build_artifacts_are_frozen(self):
        art = os.path.join(pd.PROJ, "out", "ArgusV6FeeRouter.sol", "ArgusV6FeeRouter.json")
        if not os.path.exists(art):
            self.skipTest("no build in contracts-portal9/out")
        pd.artifact("ArgusV6FeeRouter", "src/ArgusV6FeeRouter.sol")  # exits if not frozen


class AuditBinding(Exits):
    def setUp(self):
        self.audit = os.environ.get("AUDIT")

    def tearDown(self):
        os.environ.pop("AUDIT", None) if self.audit is None else os.environ.__setitem__("AUDIT", self.audit)

    def test_PH2_production_config_without_AUDIT_is_refused(self):
        os.environ.pop("AUDIT", None)
        self.refused(pd.require_audit_binding, {"chainId": 5042}, want="AUDIT is not set")

    def test_PH2_a_rehearsal_config_without_AUDIT_only_warns(self):
        os.environ.pop("AUDIT", None)
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            pd.require_audit_binding({"chainId": 5042, "_standIns": {}})
        self.assertIn("rehearsal config", err.getvalue())

    def test_N2_a_renamed_copy_of_the_real_config_is_not_a_rehearsal(self):
        # Round-2 N2: the decision is the content, not the file name.
        real = load_json(os.path.join(pd.DEPLOY, "portal9-deploy-config.json"))
        anvil = load_json(os.path.join(pd.DEPLOY, "portal9-deploy-config.anvil.json"))
        self.assertFalse(pd.is_rehearsal(real))
        self.assertTrue(pd.is_rehearsal(anvil))
        os.environ.pop("AUDIT", None)
        self.refused(pd.require_audit_binding, real, want="AUDIT is not set")

    def test_PH2_an_unknown_commit_is_refused(self):
        self.assertTrue(any("is not a commit" in b for b in pd.audit_problems("0" * 40)))

    def test_N3_a_moving_ref_is_refused(self):
        for ref in ("HEAD", "@", "arc-chain", pd.git("rev-parse", "--short", "HEAD").stdout.strip()):
            self.assertTrue(any("full 40-hex-digit" in b for b in pd.audit_problems(ref)), ref)

    def test_PH2_a_commit_that_differs_in_the_audited_paths_is_refused(self):
        # The root commit has none of contracts-portal9/: every audited path differs from it.
        root = pd.git("rev-list", "--max-parents=0", "HEAD").stdout.split()[0]
        self.assertTrue(any("differs from AUDIT" in b for b in pd.audit_problems(root)))

    def test_PH2_the_audited_paths_include_foundry_toml_from_the_repo_root(self):
        # The runbook's cwd-relative `git diff -- foundry.toml` named no file from the root; the tool's paths do.
        self.assertIn("contracts-portal9/foundry.toml", pd.AUDITED_PATHS)
        out = pd.git("ls-files", "--", "contracts-portal9/foundry.toml").stdout.strip()
        self.assertEqual(out, "contracts-portal9/foundry.toml")


class AuditedBroadcaster(Exits):
    """Audit round 2 R2-T-6: tools/portal9-broadcast (it sends and signs) is bound to $AUDIT like the rest."""

    def test_R2_T_6_the_broadcaster_is_an_audited_path(self):
        self.assertIn("tools/portal9-broadcast", pd.AUDITED_PATHS)
        out = pd.git("ls-files", "--", "tools/portal9-broadcast").stdout.strip()
        self.assertEqual(out, "tools/portal9-broadcast")  # the path names the tracked file, from the repo root

    def test_R2_T_6_an_edited_broadcaster_is_refused(self):
        import shutil
        import tempfile
        top = tempfile.mkdtemp(prefix="r2-t6-")
        try:
            sh(top, "git", "init", "-q")
            os.makedirs(os.path.join(top, "tools"))
            os.makedirs(os.path.join(top, "contracts-portal9", "src"))
            put(os.path.join(top, "contracts-portal9", "src", "A.sol"), "// a\n")
            put(os.path.join(top, "tools", "portal9-broadcast"), "#!/usr/bin/env python3\n")
            sh(top, "git", "add", "-A")
            sh(top, "git", "commit", "-qm", "top")
            commit = sh(top, "git", "rev-parse", "HEAD")
            clean = pd.audit_problems(commit, repo=top)  # (no lib/ submodule in this scratch repo: that line only)
            self.assertFalse(any("differs from AUDIT" in b or "untracked or modified" in b for b in clean), clean)
            put(os.path.join(top, "tools", "portal9-broadcast"), "#!/usr/bin/env python3\nprint('edited')\n")
            bad = pd.audit_problems(commit, repo=top)
            self.assertTrue(any("differs from AUDIT" in b for b in bad), bad)
            self.assertTrue(any("tools/portal9-broadcast" in b for b in bad), bad)
        finally:
            shutil.rmtree(top, ignore_errors=True)


class AuditedEventscan(Exits):
    """Re-audit RA-T-9: tools/portal9-eventscan (its CLEAN gates the final unpause) is bound to $AUDIT like the rest."""

    def test_RA_T_9_the_eventscan_is_an_audited_path(self):
        self.assertIn("tools/portal9-eventscan", pd.AUDITED_PATHS)
        out = pd.git("ls-files", "--", "tools/portal9-eventscan/eventscan.py").stdout.strip()
        self.assertEqual(out, "tools/portal9-eventscan/eventscan.py")  # tracked, from the repo root

    def test_RA_T_9_an_edited_eventscan_is_refused(self):
        import shutil
        import tempfile
        top = tempfile.mkdtemp(prefix="ra-t9-")
        try:
            sh(top, "git", "init", "-q")
            os.makedirs(os.path.join(top, "tools", "portal9-eventscan"))
            os.makedirs(os.path.join(top, "contracts-portal9", "src"))
            put(os.path.join(top, "contracts-portal9", "src", "A.sol"), "// a\n")
            put(os.path.join(top, "tools", "portal9-eventscan", "scan.py"), "# scan\n")
            sh(top, "git", "add", "-A")
            sh(top, "git", "commit", "-qm", "top")
            commit = sh(top, "git", "rev-parse", "HEAD")
            clean = pd.audit_problems(commit, repo=top)
            self.assertFalse(any("differs from AUDIT" in b or "untracked or modified" in b for b in clean), clean)
            put(os.path.join(top, "tools", "portal9-eventscan", "scan.py"), "# scan, edited\n")
            bad = pd.audit_problems(commit, repo=top)
            self.assertTrue(any("differs from AUDIT" in b and "tools/portal9-eventscan" in b for b in bad), bad)
            sh(top, "git", "checkout", "--", ".")
            put(os.path.join(top, "tools", "portal9-eventscan", "planted.py"), "# new\n")
            bad = pd.audit_problems(commit, repo=top)
            self.assertTrue(any("untracked or modified" in b and "planted.py" in b for b in bad), bad)
        finally:
            shutil.rmtree(top, ignore_errors=True)


def load_json(path):
    with open(path) as f:
        return json.load(f)


def put(path, text):
    with open(path, "w") as f:
        f.write(text)


def sh(cwd, *cmd):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t", GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@t",
               GIT_CONFIG_NOSYSTEM="1", HOME=cwd)
    return subprocess.run(list(cmd), cwd=cwd, env=env, capture_output=True, text=True, check=True).stdout.strip()


class SubmoduleBinding(Exits):
    """Round-2 N1: a scratch repository with a submodule at contracts-portal9/lib/dep (all in a temp dir)."""

    @classmethod
    def setUpClass(cls):
        import tempfile
        cls.tmp = tempfile.mkdtemp(prefix="ph-n1-")
        child, dep, top = (os.path.join(cls.tmp, n) for n in ("child", "dep", "top"))
        for d in (child, dep, top):
            os.makedirs(d)
        # Round 3: a NESTED submodule (dep/lib/child), as the real lib/ has (v4-core/lib/solmate).
        sh(child, "git", "init", "-q")
        put(os.path.join(child, "Child.sol"), "// c1\n")
        sh(child, "git", "add", "-A")
        sh(child, "git", "commit", "-qm", "child")
        sh(dep, "git", "init", "-q")
        put(os.path.join(dep, "Lib.sol"), "// v1\n")
        sh(dep, "git", "-c", "protocol.file.allow=always", "submodule", "add", "-q", child, "lib/child")
        sh(dep, "git", "add", "-A")
        sh(dep, "git", "commit", "-qm", "dep")
        sh(top, "git", "init", "-q")
        os.makedirs(os.path.join(top, "contracts-portal9", "src"))
        put(os.path.join(top, "contracts-portal9", "foundry.toml"), "x\n")
        put(os.path.join(top, "contracts-portal9", "src", "A.sol"), "// a\n")
        sh(top, "git", "-c", "protocol.file.allow=always", "submodule", "add", "-q", dep, "contracts-portal9/lib/dep")
        sh(top, "git", "-c", "protocol.file.allow=always", "submodule", "update", "-q", "--init", "--recursive")
        sh(top, "git", "add", "-A")
        sh(top, "git", "commit", "-qm", "top")
        cls.top, cls.commit = top, sh(top, "git", "rev-parse", "HEAD")
        cls.depdir = os.path.join(top, "contracts-portal9", "lib", "dep")
        cls.lib = os.path.join(cls.depdir, "Lib.sol")
        cls.child = os.path.join(cls.depdir, "lib", "child", "Child.sol")

    @classmethod
    def tearDownClass(cls):
        import shutil
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def problems(self):
        return pd.audit_problems(self.commit, repo=self.top)

    def test_N1_control_the_clean_checkout_passes(self):
        self.assertEqual(self.problems(), [])

    def test_N1_an_edited_submodule_source_is_refused_even_when_git_config_ignores_submodules(self):
        put(self.lib, "// EDITED\n")
        try:
            for key, val in [("diff.ignoreSubmodules", "all"), ("diff.ignoreSubmodules", "dirty"),
                             ("submodule.contracts-portal9/lib/dep.ignore", "all")]:
                sh(self.top, "git", "config", key, val)
                try:
                    self.assertTrue(self.problems(), (key, val))
                finally:
                    sh(self.top, "git", "config", "--unset", key)
            os.environ["GIT_CONFIG_COUNT"], os.environ["GIT_CONFIG_KEY_0"] = "1", "diff.ignoreSubmodules"
            os.environ["GIT_CONFIG_VALUE_0"] = "all"
            try:
                self.assertTrue(self.problems(), "GIT_CONFIG_* in the environment")
            finally:
                for k in ("GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0"):
                    os.environ.pop(k)
        finally:
            put(self.lib, "// v1\n")
        self.assertEqual(self.problems(), [])

    def test_R3_a_nested_submodule_edit_is_refused_even_when_its_parent_ignores_it(self):
        # Kills D14: only the per-submodule foreach sees this (the parent's own config ignores its child).
        self.assertTrue(os.path.exists(self.child))
        put(self.child, "// EDITED\n")
        sh(self.depdir, "git", "config", "submodule.lib/child.ignore", "all")
        try:
            self.assertTrue(any("submodule has modified" in b for b in self.problems()), self.problems())
        finally:
            sh(self.depdir, "git", "config", "--unset", "submodule.lib/child.ignore")
            put(self.child, "// c1\n")
        self.assertEqual(self.problems(), [])

    def test_R3_assume_unchanged_and_skip_worktree_bits_are_refused(self):
        src = os.path.join(self.top, "contracts-portal9", "src", "A.sol")
        for bit in ("--assume-unchanged", "--skip-worktree"):
            sh(self.top, "git", "update-index", bit, "contracts-portal9/src/A.sol")
            put(src, "// EDITED\n")
            try:
                self.assertTrue(any("told not to check" in b for b in self.problems()), (bit, self.problems()))
            finally:
                sh(self.top, "git", "update-index", bit.replace("--", "--no-"), "contracts-portal9/src/A.sol")
                put(src, "// a\n")
        self.assertEqual(self.problems(), [])

    def test_N1_an_untracked_file_under_src_is_refused(self):
        extra = os.path.join(self.top, "contracts-portal9", "src", "Extra.sol")
        put(extra, "// new\n")
        try:
            self.assertTrue(any("untracked or modified" in b for b in self.problems()))
        finally:
            os.remove(extra)

    def test_N1_GIT_DIR_cannot_repoint_the_check(self):
        os.environ["GIT_DIR"] = os.path.join(self.tmp, "dep", ".git")
        try:
            self.assertEqual(self.problems(), [])  # still the scratch top repo, not dep
            self.assertTrue(pd.audit_problems("0" * 40, repo=self.top))
        finally:
            os.environ.pop("GIT_DIR")


class Wiring(Exits):
    """Round-2 N4: main() runs both gates before any subcommand; artifact() runs the metadata pin."""

    def test_N4_main_runs_both_gates_before_the_subcommand(self):
        import sys as _sys
        calls = []
        saved = (pd.require_build_settings, pd.require_audit_binding, pd.require_known_arc, pd.require_arc_rpc,
                 pd.cmd_launchmath, pd.cmd_safe_creation, _sys.argv)
        pd.require_build_settings = lambda: calls.append("build")
        pd.require_audit_binding = lambda: calls.append("audit")
        pd.require_known_arc = lambda: calls.append("arc")  # (i) Lows 11, 13
        pd.require_arc_rpc = lambda u: calls.append("rpc " + u)  # (i) Low 12
        pd.cmd_launchmath = lambda a: calls.append("cmd")
        pd.cmd_safe_creation = lambda a: calls.append("cmd")
        try:
            with contextlib.redirect_stderr(io.StringIO()):
                _sys.argv = ["portal9-deploy", "launchmath"]
                pd.main()
                self.assertEqual(calls, ["build", "audit", "arc", "cmd"])
                calls.clear()
                os.environ["ARC_RPC_URL"] = "https://x"  # AF-13: --rpc-url takes the alias
                _sys.argv = ["portal9-deploy", "safe-creation", "--rpc-url", "arc"]
                pd.main()
                self.assertEqual(calls, ["build", "audit", "arc", "rpc https://x", "cmd"])
        finally:
            (pd.require_build_settings, pd.require_audit_binding, pd.require_known_arc, pd.require_arc_rpc,
             pd.cmd_launchmath, pd.cmd_safe_creation, _sys.argv) = saved

    def test_N4_artifact_refuses_a_non_frozen_artifact(self):
        import tempfile
        d = tempfile.mkdtemp(prefix="ph-n4-")
        os.makedirs(os.path.join(d, "out", "X.sol"))
        meta = frozen_meta()
        meta["settings"]["viaIR"] = False
        put(os.path.join(d, "out", "X.sol", "X.json"), json.dumps({"rawMetadata": json.dumps(meta)}))
        saved, pd.PROJ = pd.PROJ, d
        try:
            self.refused(pd.artifact, "X", "src/X.sol", want="frozen settings")
        finally:
            pd.PROJ = saved


class NoAsserts(Exits):
    def test_PHI1_run_refuses_a_broadcast_flag_without_assert(self):
        self.refused(pd.run, ["forge", "script", "x", "--broadcast"], want="refusing")

    def test_PHI1_write_bundle_refuses_a_note_count_mismatch(self):
        batch = {"chainId": "5042", "meta": {"name": "t", "description": "", "createdFromSafeAddress": "0x0"},
                 "transactions": [{"to": "0x1", "value": "0", "data": "0x"}] * 2}
        import tempfile
        real, pd.DEPLOY = pd.DEPLOY, tempfile.mkdtemp(prefix="ph-i1-")  # a mutant that writes, writes here
        try:
            self.refused(pd.write_bundle, "never-written", batch, ["one note"], want="1 notes for 2 transactions")
        finally:
            pd.DEPLOY = real

    def test_AF_93_write_bundle_names_its_predicted_file(self):
        """AF-93 (PRE_HANDOFF_DELTA §3 Low 5): every bundle file carries the sha256 of the predicted file it was built
        from, inside `meta` (so the Transaction Builder's checksum covers it); verify_batch compares it."""
        import hashlib
        import tempfile
        batch = {"chainId": "5042", "meta": {"name": "t", "description": "", "createdFromSafeAddress": "0x0"},
                 "transactions": [{"to": "0x1", "value": "0", "data": "0x"}]}
        d = tempfile.mkdtemp(prefix="af93-")
        pred = os.path.join(d, "pred.json")
        with open(pred, "w") as f:
            f.write('{"line": {}}\n')
        real = pd.DEPLOY, pd.PREDICTED
        pd.DEPLOY, pd.PREDICTED = d, pred
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                pd.write_bundle("af93", batch, ["one note"])
            with open(os.path.join(d, f"af93{pd.VARIANT}.json")) as f:
                written = json.load(f)
        finally:
            pd.DEPLOY, pd.PREDICTED = real
        with open(pred, "rb") as f:
            want = hashlib.sha256(f.read()).hexdigest()
        self.assertEqual(written["meta"]["portal9PredictedSha256"], want)
        self.assertEqual(written["meta"]["checksum"], pd.tx_builder_checksum(written))

    def test_PHI1_no_assert_statement_gates_anything(self):
        import ast
        with open(TOOL) as f:
            tree = ast.parse(f.read())
        self.assertEqual([n.lineno for n in ast.walk(tree) if isinstance(n, ast.Assert)], [])

    def test_L17_no_deploy_config_module_gates_on_an_assert(self):
        """(i) Low 17: measure.py (it writes the mainnet config) and every module the gates import: explicit exits."""
        import ast
        names = sorted(f for f in os.listdir(HERE) if f.endswith(".py") and not f.startswith("test_"))
        self.assertIn("measure.py", names)
        for name in names:
            with open(os.path.join(HERE, name)) as f:
                tree = ast.parse(f.read())
            self.assertEqual([n.lineno for n in ast.walk(tree) if isinstance(n, ast.Assert)], [], name)


class KnownArc(Exits):
    """2026-10-06 (i): the tool's own gates for Lows 11-13 (the forge gate reads these values from the config)."""

    def cfg(self, name="portal9-deploy-config.json"):
        with open(os.path.join(os.path.dirname(os.path.dirname(HERE)), "docs", "portal9", "deploy", name)) as f:
            return json.load(f)

    def test_L11_committed_and_rehearsal_configs_pass(self):
        for name in ("portal9-deploy-config.json", "portal9-deploy-config.anvil.json"):
            with contextlib.redirect_stderr(io.StringIO()):
                pd.require_known_arc(self.cfg(name))

    def test_L11_another_router_pool_manager_or_usdc_is_refused(self):
        for path in (("addresses", "universalRouter"), ("addresses", "poolManager"), ("deploy", "usdc"),
                     ("quotes", "USDC", "address")):
            c = self.cfg()
            o = c
            for k in path[:-1]:
                o = o[k]
            o[path[-1]] = "0x" + "ab" * 20
            self.refused(pd.require_known_arc, c, want="." + ".".join(path) + " is ")
        c = self.cfg("portal9-deploy-config.anvil.json")  # the rehearsal is not exempt
        c["addresses"]["universalRouter"] = "0x" + "ab" * 20
        self.refused(pd.require_known_arc, c, want="universalRouter")

    def test_L13_a_bad_checksum_is_refused(self):
        c = self.cfg()
        c["addresses"]["universalRouter"] = "0x4FcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1"  # one letter's case flipped
        self.refused(pd.require_known_arc, c, want="fails its EIP-55 checksum")

    def stub(self, chain=5042, fail=False):
        def chain_id(u):
            if fail:
                raise OSError("connection refused")
            return chain
        return chain_id

    def test_L12_production_rpc_must_be_remote_arc(self):
        c = self.cfg()
        pd.require_arc_rpc("https://rpc.mainnet.arc.io", c, lambda u: "", self.stub())  # control: passes
        # Tooling D1 I9a: a third-party endpoint is refused for the production config, host only in the message
        msg = self.refused(pd.require_arc_rpc, "https://5042.rpc.thirdweb.com/KEY9", c, lambda u: "", self.stub(),
                           want="is not ARC_RPC_URL or an official Arc endpoint")
        self.assertNotIn("KEY9", msg)
        self.refused(pd.require_arc_rpc, "http://127.0.0.1:8545", c, lambda u: "", self.stub(), want="loopback")
        self.refused(pd.require_arc_rpc, "http://127.1:8545", c, lambda u: "", self.stub(), want="loopback")
        self.refused(pd.require_arc_rpc, "https://n.lan", c, lambda u: "anvil/v1.7.1", self.stub(), want="local node")
        self.refused(pd.require_arc_rpc, "https://n.lan", c, lambda u: "", self.stub(chain=1), want="chain id 1")
        self.refused(pd.require_arc_rpc, "https://n.lan", c, lambda u: "", self.stub(fail=True),
                     want="did not answer eth_chainId")

    def test_RA_T_3_production_refuses_loopback_even_as_arc_rpc_url(self):
        """Re-audit RA-T-3: rpc.endpoint_allowed no longer admits a loopback node, so require_arc_rpc refuses it for the
        production config on that rule too (also when ARC_RPC_URL itself names the loopback node), and the tool's own
        RPC clients (etherscan-launch, safe-creation) refuse one unless the config is a rehearsal's."""
        c = self.cfg()
        old = os.environ.get("ARC_RPC_URL")
        os.environ["ARC_RPC_URL"] = "http://127.0.0.1:8545"
        try:
            msg = self.refused(pd.require_arc_rpc, "http://127.0.0.1:8545", c, lambda u: "", self.stub(),
                               want="is not ARC_RPC_URL or an official Arc endpoint")
            self.assertIn("loopback", msg)
        finally:
            if old is None:
                os.environ.pop("ARC_RPC_URL", None)
            else:
                os.environ["ARC_RPC_URL"] = old
        with self.assertRaisesRegex(pd.rpc_mod.RpcError, "_standIns"):
            pd.Rpc(endpoints=["http://127.0.0.1:8545"], rehearsal=pd.is_rehearsal(c))
        pd.Rpc(endpoints=["http://127.0.0.1:8545"], rehearsal=pd.is_rehearsal(self.cfg("portal9-deploy-config.anvil.json")))
        # the two call sites, with the production config (pd.CONFIG): refused when the client is built
        saved = (pd.safe_creation.verify_config, pd.run, pd.PREDICTED)
        reached = []
        pd.safe_creation.verify_config = lambda cfg, rpc: reached.append("verify") or {}
        pd.run = lambda *a, **k: ""
        pd.PREDICTED = os.path.join(pd.DEPLOY, "portal9-predicted-addresses.anvil.json")
        import urllib.error
        net = (pd.rpc_mod.urllib.request.urlopen, pd.rpc_mod.time.sleep)
        pd.rpc_mod.urllib.request.urlopen = lambda *a, **k: (_ for _ in ()).throw(urllib.error.URLError("no network"))
        pd.rpc_mod.time.sleep = lambda s: None
        try:
            with self.assertRaisesRegex(pd.rpc_mod.RpcError, "_standIns"):
                pd.require_safe_creation("http://127.0.0.1:8545")
            with self.assertRaisesRegex(pd.rpc_mod.RpcError, "_standIns"):
                pd.cmd_etherscan_launch(type("A", (), {"rpc_url": "http://127.0.0.1:8545", "token": [], "from_block": 1,
                                                       "verify": False})())
        finally:
            pd.safe_creation.verify_config, pd.run, pd.PREDICTED = saved
            pd.rpc_mod.urllib.request.urlopen, pd.rpc_mod.time.sleep = net
        self.assertEqual(reached, [])

    def test_L12_messages_never_show_the_endpoints_path_or_key(self):
        msg = self.refused(pd.require_arc_rpc, "https://user:pw@n.example/v2/SECRETKEY?k=SECRET2", self.cfg(),
                           lambda u: "", self.stub(chain=1), want="chain id 1")
        for secret in ("SECRETKEY", "SECRET2", "pw"):
            self.assertNotIn(secret, msg)

    def test_L12_the_rehearsal_reads_its_loopback_fork(self):
        c = self.cfg("portal9-deploy-config.anvil.json")
        pd.require_arc_rpc("http://127.0.0.1:8545", c, lambda u: "anvil/v1.7.1", self.stub(chain=1))

    def test_I2_a_duplicated_json_key_is_refused(self):
        import tempfile
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            f.write('{"chainId": 5042, "chainId": 1}')
        real, pd.CONFIG = pd.CONFIG, f.name
        try:
            self.refused(pd.require_known_arc, want="duplicate JSON key")
        finally:
            pd.CONFIG = real
            os.remove(f.name)

class PredictionsCurrent(Exits):
    """(i) review round 2: `bundle` refuses a predicted file that differs from the predictions recomputed now."""

    LINE = {"chainId": 5042, "deployer": "0x" + "d" * 40, "line": {"LaunchMath": "0x" + "1" * 40,
                                                                    "BasketFactory": "0x" + "2" * 40}}
    PORTAL = {"address": "0x" + "3" * 40, "constructorArgs": "0x00"}

    def run_with(self, have):
        import tempfile
        saved = (pd.PREDICTED, pd.predict_line, pd.predict_portal)
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump(have, f)
        pd.PREDICTED = f.name
        pd.predict_line = lambda: copy.deepcopy(self.LINE)
        pd.predict_portal = lambda lib: copy.deepcopy(self.PORTAL)
        try:
            with contextlib.redirect_stderr(io.StringIO()):
                return pd.require_predictions_current()
        finally:
            pd.PREDICTED, pd.predict_line, pd.predict_portal = saved
            os.remove(f.name)

    def good(self):
        return dict(copy.deepcopy(self.LINE), portal=copy.deepcopy(self.PORTAL), _comment="any")

    def test_R2_the_recomputed_file_passes(self):
        self.run_with(self.good())

    def test_R2_an_edited_line_address_is_refused(self):
        have = self.good()
        have["line"]["BasketFactory"] = "0x" + "e" * 40
        self.refused(self.run_with, have, want="differs from the predictions recomputed now in ['line']")

    def test_R2_an_edited_portal_or_a_missing_file_is_refused(self):
        have = self.good()
        have["portal"]["address"] = "0x" + "e" * 40
        self.refused(self.run_with, have, want="in ['portal']")
        self.refused(self.run_with, [], want="not a JSON object")

    def test_R2_bundle_runs_the_check_before_any_forge_script(self):
        calls = []
        saved = (pd.require_predictions_current, pd.run)
        pd.require_predictions_current = lambda: calls.append("check") or sys.exit("stop")
        pd.run = lambda *a, **k: calls.append("forge")
        try:
            with self.assertRaises(SystemExit):
                pd.cmd_bundle(type("A", (), {"rpc_url": None})())
        finally:
            pd.require_predictions_current, pd.run = saved
        self.assertEqual(calls, ["check"])

    def test_R2_T_3_prewire_recomputes_the_predictions_then_runs_the_plain_build_check(self):
        calls = []
        saved = (pd.require_predictions_current, pd.run)
        pd.require_predictions_current = lambda: calls.append("predictions")
        pd.run = lambda cmd, rpc=None: calls.append((cmd[-1], rpc)) or "Portal9 pre-wire check passed (plain build)"
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                pd.require_prewire("https://rpc.mainnet.arc.io")
            self.assertEqual(calls, ["predictions", ("build", None),
                                     ("script/CheckPortal9.s.sol:CheckPortal9PreWire", "https://rpc.mainnet.arc.io")])
            pd.run = lambda cmd, rpc=None: "  MISMATCH: VestingVault: predicted file vs this build's prediction"
            with contextlib.redirect_stdout(io.StringIO()):
                self.refused(pd.require_prewire, "https://rpc.mainnet.arc.io", want="the pre-wire check did not pass")
            # a tampered predicted file stops it before any forge script (the line, then the Portal)
            pd.require_predictions_current, pd.run = saved
            self.refused(PredictionsCurrent.run_with, PredictionsCurrent("test_R2_the_recomputed_file_passes"),
                         dict(PredictionsCurrent.LINE, line=dict(PredictionsCurrent.LINE["line"],
                                                                 VestingVault="0x" + "e" * 40),
                              portal=PredictionsCurrent.PORTAL), want="in ['line']")
        finally:
            pd.require_predictions_current, pd.run = saved

    def test_RA_T_11_prewire_takes_the_expected_safe_nonce(self):
        """Re-audit RA-T-11: the pre-wire check's expected Safe nonce comes from --safe-nonce (default 0), passed to forge
        as PORTAL9_SAFE_NONCE like `check`; the global is restored after the run."""
        seen = []
        saved = (pd.require_predictions_current, subprocess.run, pd.SAFE_NONCE)
        pd.require_predictions_current = lambda: None

        def fake(cmd, **k):
            seen.append((cmd[-1] if "--rpc-url" not in cmd else cmd[2], (k.get("env") or {}).get("PORTAL9_SAFE_NONCE")))
            return subprocess.CompletedProcess(cmd, 0, stdout="Portal9 pre-wire check passed (plain build)\n", stderr="")
        subprocess.run = fake
        try:
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                pd.require_prewire("https://rpc.mainnet.arc.io")
                pd.require_prewire("https://rpc.mainnet.arc.io", 2)
                pd.cmd_prewire(type("A", (), {"rpc_url": "https://rpc.mainnet.arc.io", "safe_nonce": None})())
                pd.cmd_prewire(type("A", (), {"rpc_url": "https://rpc.mainnet.arc.io", "safe_nonce": 3})())
        finally:
            pd.require_predictions_current, subprocess.run, pd.SAFE_NONCE = saved
        script = [x for x in seen if x[0] == "script/CheckPortal9.s.sol:CheckPortal9PreWire"]
        # round 10: prewire's default is the committed config's nonce base (the pinned Safe's reviewedThroughNonce;
        # 0 for a fresh Safe); test_safe_pin.Tools covers both with temp configs
        self.assertEqual([n for _, n in script], ["0", "2", str(pd.safe_nonce_base()), "3"], seen)
        self.assertIsNone(pd.SAFE_NONCE)
        with open(os.path.join(pd.PROJ, "script", "CheckPortal9.s.sol")) as f:
            src = f.read()
        pre = src[src.index("contract CheckPortal9PreWire"):]
        self.assertIn("vm.envOr(SAFE_NONCE_ENV, uint256(0))", pre[:pre.index("function run()")])

    def test_RA_T_6_bracketed_ipv6_urls_are_redacted(self):
        for raw, shown in (("rpc http://[::1]:8545/SECRETKEY123 failed", "rpc http://[::1]:8545/… failed"),
                           ("x https://[2001:db8::1]:443/v2/K?apikey=SECRET9 y", "x https://[2001:db8::1]:443/… y"),
                           ("(http://[::1]/KEY)", "(http://[::1]/…)"),
                           ("url=https://arc.example.com/KEY", "url=https://arc.example.com/…")):
            self.assertEqual(pd.scrub(raw), shown)
            for secret in ("SECRETKEY123", "KEY", "apikey", "/v2"):
                if secret in raw.split("://")[1].split("/", 1)[-1]:
                    self.assertNotIn(secret, pd.scrub(raw))

    def test_R2_T_5_a_failed_forge_step_never_prints_the_rpc_path_or_query(self):
        """Audit round 2 R2-T-5: `run` printed the whole command (and forge's output) with the keyed --rpc-url."""
        key = "https://paid.example/v2/SECRETKEY?apikey=SECRET2"
        fake = subprocess.CompletedProcess([], 1, stdout=f"Error: failed to fetch from {key} (HTTP 401)\n",
                                           stderr=f"  url: {key}\n")
        saved = subprocess.run
        subprocess.run = lambda *a, **k: fake
        err = io.StringIO()
        try:
            with contextlib.redirect_stderr(err), self.assertRaises(SystemExit) as cm:
                pd.run(["forge", "script", "script/CheckPortal9.s.sol:CheckPortal9"], rpc=key)
        finally:
            subprocess.run = saved
        shown = str(cm.exception.code) + err.getvalue()
        for secret in ("SECRETKEY", "SECRET2", "/v2", "apikey"):
            self.assertNotIn(secret, shown)
        self.assertIn("https://paid.example/…", shown)
        self.assertIn("failed (exit 1)", shown)

    def test_R2_T_5_every_exit_and_error_is_scrubbed(self):
        key = "https://u:p@paid.example:8443/v2/SECRETKEY?k=SECRET2"
        for exc in (SystemExit(f"portal9-deploy: refused {key}"), RuntimeError(f"boom at {key}")):
            def boom(e=exc):
                raise e
            with self.assertRaises(SystemExit) as cm:
                pd.guarded(boom)
            for secret in ("SECRETKEY", "SECRET2", "u:p"):
                self.assertNotIn(secret, str(cm.exception.code))
        self.assertEqual(pd.scrub(f"a {key}, b http://127.0.0.1:8545/x"), "a https://paid.example:8443/…, b http://127.0.0.1:8545/…")
        with self.assertRaises(SystemExit) as cm:
            pd.guarded(lambda: sys.exit(3))
        self.assertEqual(cm.exception.code, 3)

    def test_R2_redact_never_shows_userinfo_path_or_query(self):
        for url in ("https://user:pa/ss@host.example/x", "https://u:p@host.example:8443/v2/KEY?k=KEY2#f"):
            r = pd.redact(url)
            for secret in ("pa/ss", "user", "KEY", "u:p", "#f"):
                self.assertNotIn(secret, r, url)
        self.assertEqual(pd.redact("http://[::1]:8545"), "http://[::1]:8545/…")


if __name__ == "__main__":
    unittest.main()


class CanaryManifest(Exits):
    """Run A12 (M, 2026-10-25): the canary manifest `bundle --rpc-url` writes, --skip-unpriced, the nonce plan and
    `canary-manifest --drop` (runbook §6.3's shifted-nonce path)."""

    SAFE = "0x" + "5a" * 20

    def cfg(self, chain_id=5042, safe=SAFE):
        return {"chainId": chain_id, "addresses": {"safe": safe},
                "quoteOrder": ["USDC", "EURC", "WETH", "GBPA"],
                "quotes": {"USDC": {"admitAtDeploy": True}, "EURC": {"admitAtDeploy": True},
                           "WETH": {"admitAtDeploy": False}, "GBPA": {"admitAtDeploy": True}}}

    def batch(self, chain_id="5042", safe=SAFE, name="Portal 9 canary USDC"):
        return {"chainId": chain_id, "meta": {"name": name, "createdFromSafeAddress": safe},
                "transactions": [{"to": "0x" + "e1" * 20, "value": "0", "data": "0x" + "ab" * 4}]}

    def set(self):
        return {"block": 100, "canaries": [
            {"name": "USDC", "quote": "0x" + "01" * 20, "token": "0x" + "a1" * 20, "file": "canary-USDC"},
            {"name": "EURC", "quote": "0x" + "02" * 20, "token": "0x" + "a2" * 20, "file": "canary-EURC"},
            {"name": "bUSDC-EURC", "quote": "0x" + "03" * 20, "token": "0x" + "a3" * 20, "file": "canary-bUSDC-EURC"}],
            "skipped": [{"name": "GBPA", "quote": "0x" + "04" * 20, "reason": "priceUsd not ok at block 100"}]}

    def test_the_nonce_plan_follows_the_set_from_the_build_nonce(self):
        man = pd.canary_manifest(self.set(), 3, self.cfg(), ("GBPA",))
        self.assertEqual([c["safeTxNonce"] for c in man["canaries"]], [3, 4, 5])
        self.assertEqual([c["kind"] for c in man["canaries"]], ["quote", "quote", "basket"])
        self.assertEqual((man["fund"]["safeTxNonce"], man["fund"]["nonceAfter"]), (6, 7))
        self.assertEqual((man["claims"]["safeTxNonce"], man["claims"]["nonceAfter"]), (7, 8))
        self.assertEqual((man["unpause"]["safeTxNonce"], man["unpause"]["nonceAfter"]), (8, 9))
        self.assertEqual(man["counts"], {"canaries": 3, "quotes": 2, "baskets": 1, "skipped": 1, "dropped": 0,
                                         "admittedQuotesInConfig": 3})
        self.assertEqual(man["steps"]["12.6 PORTAL9_CANARY_CONVERGED"], "3/3")
        self.assertEqual(man["steps"]["12.11 check --safe-nonce (nonce() after the claims)"], 8)
        self.assertEqual(man["skipped"][0]["name"], "GBPA")
        self.assertIn("--skip-unpriced GBPA", man["generatedBy"])
        self.assertTrue(man["canaries"][0]["file"].endswith(f"portal9-safe-bundle-canary-USDC{pd.VARIANT}.json"))

    def test_the_committed_set_gives_eight_canaries_and_nonces_3_to_10(self):
        """The runbook's plan since run A17 (M, 2026-10-27; GBPA admitted later): seven canaries at Safe tx nonces 3-9,
        the fund at 10, the claims at 11, the unpause at 12 (nonce() 13 after). Run A12's was eight at 3-10, the fund
        11, the claims 12, the unpause 13. (The function keeps its indexed name.)"""
        names = ["USDC", "EURC", "cirBTC", "XAUM", "ARGUS", "bUSDC-EURC", "bUSDC-ARGUS"]
        s = {"block": 1, "canaries": [{"name": n, "quote": "0x" + "00" * 20, "token": "0x" + "00" * 20, "file": f"canary-{n}"}
                                      for n in names], "skipped": []}
        c = {"chainId": 5042, "addresses": {"safe": self.SAFE},
             "quoteOrder": ["USDC", "EURC", "cirBTC", "XAUM", "WETH", "ARGUS", "GBPA"],
             "quotes": {q: {"admitAtDeploy": q not in ("WETH", "GBPA")}
                        for q in ["USDC", "EURC", "cirBTC", "XAUM", "WETH", "ARGUS", "GBPA"]}}
        man = pd.canary_manifest(s, 3, c)
        self.assertEqual([x["safeTxNonce"] for x in man["canaries"]], list(range(3, 10)))
        self.assertEqual((man["fund"]["safeTxNonce"], man["claims"]["safeTxNonce"], man["unpause"]["safeTxNonce"]), (10, 11, 12))
        self.assertEqual(man["unpause"]["nonceAfter"], 13)
        self.assertEqual(man["counts"]["canaries"], 7)
        self.assertEqual(man["steps"]["12.5 canary-trade --safe-nonce (nonce() after the fund)"], 11)

    def test_a_stale_skip_flag_is_refused(self):
        s = self.set()
        s["skipped"] = []
        self.refused(pd.canary_manifest, s, 3, self.cfg(), ("GBPA",), want="named no skipped canary")
        self.refused(pd.canary_manifest, {"canaries": "x"}, 3, self.cfg(), want="not what this tool reads")

    def claims(self, n=3):
        return {"chainId": "5042", "meta": {"name": "Portal 9 canary claims (10 step 6)", "description": "",
                                             "createdFromSafeAddress": self.SAFE, "checksum": "0x0"},
                "transactions": [{"to": "0x" + f"e{i}" * 20, "value": "0", "data": "0x" + "ab" * 4} for i in range(1, n + 1)]}

    def drop(self, man, name, live=None, claims=None):
        """canary-manifest --drop's core, the Safe's nonce() read live = the dropped canary's own (its batch reverted)."""
        g = next(c for c in man["canaries"] if c["name"] == name)
        return pd.drop_canary(man, name, f"priceUsd({name}) not ok at block 200; M dropped it",
                              claims or self.claims(len(man["canaries"])), g["safeTxNonce"] if live is None else live,
                              "c1" * 32, self.SAFE, "d2" * 32)

    def test_T1_drop_moves_no_nonce_and_a_rejection_takes_the_dropped_ones(self):
        """Run A21 (T1, Andrew's round 7): a drop never shifts a safeTxNonce / nonceAfter. The dropped canary's nonce is a
        Safe rejection (to the Safe, value 0, empty data); the claims batch is rebuilt at its SAME nonce and the old
        file is superseded by sha256; 12.11a and 12.11b keep their nonces."""
        man = pd.canary_manifest(self.set(), 3, self.cfg(), ("GBPA",))
        claims = self.claims()
        out, rebuilt, rej = self.drop(man, "EURC", claims=claims)
        self.assertEqual([c["name"] for c in out["canaries"]], ["USDC", "bUSDC-EURC"])
        self.assertEqual([c["safeTxNonce"] for c in out["canaries"]], [3, 5])  # bUSDC-EURC keeps 5
        for k in ("fund", "claims", "unpause", "dexFactory", "priceVenue"):
            self.assertEqual((out[k]["safeTxNonce"], out[k]["nonceAfter"]), (man[k]["safeTxNonce"], man[k]["nonceAfter"]), k)
        self.assertEqual(out["rejections"], [{"name": "EURC", "safeTxNonce": 4, "nonceAfter": 5,
                                              "file": f"portal9-safe-tx-rejection-EURC{pd.VARIANT}.json"}])
        self.assertEqual(out["dropped"][0]["name"], "EURC")
        self.assertEqual(out["dropped"][0]["droppedSafeTxNonce"], 4)  # the keeper's rehearse-p9 reads it
        self.assertEqual(out["dropped"][0]["rejectionFile"], out["rejections"][0]["file"])
        self.assertEqual(out["superseded"], [{"file": man["claims"]["file"], "sha256": "c1" * 32,
                                              "supersededBy": out["claims"]["file"],
                                              "reason": "the claims batch without EURC's escrow (canary-manifest --drop "
                                                        "EURC), at the same nonce 7"}])
        self.assertEqual(out["counts"], {"canaries": 2, "quotes": 1, "baskets": 1, "skipped": 1, "dropped": 1,
                                         "admittedQuotesInConfig": 3})
        self.assertEqual(out["steps"]["12.3 rejection Safe tx nonces (dropped canaries)"], [4])
        self.assertEqual(out["steps"]["12.6 PORTAL9_CANARY_CONVERGED"], "2/2")
        self.assertTrue(out["claims"]["file"].endswith(f"portal9-safe-bundle-canary-claims.rebuilt{pd.VARIANT}.json"))
        self.assertEqual([t["to"] for t in rebuilt["transactions"]], [claims["transactions"][0]["to"], claims["transactions"][2]["to"]])
        self.assertEqual(rebuilt["meta"]["name"], "Portal 9 canary claims (10 step 6) (rebuilt, runbook 6.3)")
        self.assertEqual(rebuilt["meta"]["checksum"], pd.tx_builder_checksum(rebuilt))
        self.assertEqual(claims["meta"]["checksum"], "0x0")  # the input is not changed in place
        self.assertEqual(rej["transactions"], [{"to": self.SAFE, "value": "0", "data": "0x"}])
        self.assertEqual(rej["meta"]["name"], "Portal 9 rejection of canary EURC at Safe tx nonce 4 (runbook 6.3)")
        self.assertEqual((rej["chainId"], rej["meta"]["createdFromSafeAddress"], rej["meta"]["portal9PredictedSha256"]),
                         ("5042", self.SAFE, "d2" * 32))
        self.assertEqual(rej["meta"]["checksum"], pd.tx_builder_checksum(rej))

    def test_T1_drop_at_every_canary_position(self):
        """Run A21 (T1): the committed seven-canary plan, each canary dropped in turn: every other nonce unchanged, the
        rejection at the dropped one's nonce, the rebuilt claims at 11 without that escrow, 12.11a 13 and 12.11b 14."""
        names = ["USDC", "EURC", "cirBTC", "XAUM", "ARGUS", "bUSDC-EURC", "bUSDC-ARGUS"]
        s = {"block": 1, "canaries": [{"name": n, "quote": "0x" + "%02x" % i * 20, "token": "0x" + "%02x" % (i + 16) * 20,
                                       "file": f"canary-{n}"} for i, n in enumerate(names)], "skipped": []}
        c = {"chainId": 5042, "addresses": {"safe": self.SAFE}, "quoteOrder": names[:5],
             "quotes": {q: {"admitAtDeploy": True} for q in names[:5]}}
        man = pd.canary_manifest(s, 3, c)
        claims = self.claims(7)
        for i, n in enumerate(names):
            out, rebuilt, rej = self.drop(man, n, claims=claims)
            self.assertEqual({x["name"]: x["safeTxNonce"] for x in out["canaries"]},
                             {m: 3 + j for j, m in enumerate(names) if m != n}, n)
            self.assertEqual([r["safeTxNonce"] for r in out["rejections"]], [3 + i], n)
            self.assertEqual((out["fund"]["safeTxNonce"], out["claims"]["safeTxNonce"], out["unpause"]["safeTxNonce"],
                              out["dexFactory"]["safeTxNonce"], out["priceVenue"]["safeTxNonce"],
                              out["priceVenue"]["nonceAfter"]), (10, 11, 12, 13, 14, 15), n)
            self.assertEqual(len(rebuilt["transactions"]), 6, n)
            self.assertNotIn(claims["transactions"][i], rebuilt["transactions"], n)
            self.assertIn(f"nonce {3 + i} ", rej["meta"]["name"], n)
        # a second drop after the first: the first rejection stays, the rebuilt claims is superseded in turn
        out, rebuilt, _ = self.drop(man, "EURC", claims=claims)
        out2, rebuilt2, _ = pd.drop_canary(out, "XAUM", "r", rebuilt, 6, "e3" * 32, self.SAFE, "d2" * 32)
        self.assertEqual([r["safeTxNonce"] for r in out2["rejections"]], [4, 6])
        self.assertEqual([x["sha256"] for x in out2["superseded"]], ["c1" * 32, "e3" * 32])
        self.assertEqual(len(rebuilt2["transactions"]), 5)
        self.assertEqual(out2["claims"]["safeTxNonce"], 11)

    def test_T1_a_drop_is_refused_for_a_canary_whose_nonce_executed(self):
        man = pd.canary_manifest(self.set(), 3, self.cfg(), ("GBPA",))
        self.refused(self.drop, man, "EURC", 5, want="its Safe tx nonce 4 has already executed (the Safe's nonce() is 5)")
        self.refused(self.drop, man, "USDC", 4, want="has already executed")
        out, _, _ = self.drop(man, "bUSDC-EURC", 4)  # a later canary may be dropped before its turn (nonce() 4 < 5)
        self.assertEqual(out["rejections"][0]["safeTxNonce"], 5)
        self.refused(self.drop, man, "EURC", -1, want="is not a nonce")
        self.refused(pd.drop_canary, man, "XAUM", "r", self.claims(), 3, "c1" * 32, self.SAFE, "d2" * 32,
                     want="is not a canary of the manifest")
        self.refused(pd.drop_canary, man, "EURC", "r", self.claims(2), 4, "c1" * 32, self.SAFE, "d2" * 32,
                     want="calls, the manifest")
        one = pd.canary_manifest({"block": 1, "canaries": self.set()["canaries"][:1], "skipped": []}, 3, self.cfg())
        self.refused(pd.drop_canary, one, "USDC", "r", self.claims(1), 3, "c1" * 32, self.SAFE, "d2" * 32,
                     want="the last canary")

    def test_T1_drop_needs_the_live_nonce(self):
        """main(): canary-manifest --drop without --rpc-url is refused before anything is written."""
        real, saved = sys.argv, pd.load_manifest
        pd.load_manifest = lambda *a, **k: {"canaries": []}
        try:
            sys.argv = ["x", "canary-manifest", "--drop", "EURC", "--reason", "r"]
            for f in ("require_build_settings", "require_audit_binding", "require_known_arc"):
                setattr(self, "_" + f, getattr(pd, f))
                setattr(pd, f, lambda *a, **k: None)
            self.refused(pd.main, want="needs --rpc-url arc")
        finally:
            sys.argv, pd.load_manifest = real, saved
            for f in ("require_build_settings", "require_audit_binding", "require_known_arc"):
                setattr(pd, f, getattr(self, "_" + f))

    def test_R1_12_11a_and_12_11b_are_in_the_nonce_plan(self):
        """Run A21 (R1, M 2026-10-30; DR-C-113): the manifest plans 12.11a (addDexFactory, by hand) at the unpause's
        nonceAfter and 12.11b (setPriceVenue, the venue batch) right after it; their factory and kinds come from
        arc_constants, never a constant."""
        man = pd.canary_manifest(self.set(), 3, self.cfg(), ("GBPA",))
        v = pd.arc_constants.post_deploy_venues()[0]
        self.assertEqual(man["dexFactory"], {
            "step": "12.11a", "safeTxNonce": 9, "nonceAfter": 10, "to": "line.LineControl",
            "signature": "addDexFactory(address,uint8)", "factory": v["factory"], "kind": 2, "kindName": "CL_TICKSPACING",
            "how": man["dexFactory"]["how"]})
        self.assertEqual((man["priceVenue"]["step"], man["priceVenue"]["safeTxNonce"], man["priceVenue"]["nonceAfter"]),
                         ("12.11b", 10, 11))
        self.assertEqual((man["priceVenue"]["factory"], man["priceVenue"]["venueKind"], man["priceVenue"]["venueKey"],
                          man["priceVenue"]["approved"], man["priceVenue"]["signature"]),
                         ("0x7F83235643181E440433400a027618Cd50879751", "AERO_LITE_TWAP", "AERO_CL", True,
                          "setPriceVenue(address,bytes32,bool)"))
        self.assertEqual(man["priceVenue"]["file"], f"portal9-safe-bundle-price-venue-AERO_CL{pd.VARIANT}.json")
        self.assertEqual(man["steps"]["12.11a addDexFactory Safe tx nonce"], 9)
        self.assertEqual(man["steps"]["12.11b nonce() after (12.12, 12.13)"], 11)
        saved = pd.arc_constants.post_deploy_venues
        pd.arc_constants.post_deploy_venues = lambda: []
        try:
            self.refused(pd.post_unpause_steps, 9, want="0 POST_DEPLOY venues")
        finally:
            pd.arc_constants.post_deploy_venues = saved

    def test_R1_the_committed_anvil_plan_ends_at_nonce_15(self):
        """The rehearsal's plan (run A21): seven canaries 3-9, fund 10, claims 11, unpause 12, 12.11a 13, 12.11b 14,
        nonce() 15 for 12.12 and 12.13; load_manifest refuses a manifest without the two steps."""
        man = json.load(open(os.path.join(pd.DEPLOY, "portal9-canary-manifest.anvil.json")))
        self.assertEqual((man["dexFactory"]["safeTxNonce"], man["dexFactory"]["nonceAfter"],
                          man["priceVenue"]["safeTxNonce"], man["priceVenue"]["nonceAfter"]), (13, 14, 14, 15))
        import tempfile
        p = os.path.join(tempfile.mkdtemp(), "m.json")
        old = pd.canary_manifest(self.set(), 3, self.cfg(), ("GBPA",))
        del old["priceVenue"]
        with open(p, "w") as f:
            json.dump(old, f)
        self.refused(pd.load_manifest, p, self.cfg(), want="has no `priceVenue`")

    def test_skip_unpriced_needs_rpc_and_distinct_symbols(self):
        """main(): --skip-unpriced applies to the canary bundles (--rpc-url); a repeated or malformed name is refused."""
        import sys
        real = sys.argv
        try:
            for argv, want in ((["x", "bundle", "--skip-unpriced", "WETH"], "pass --rpc-url"),
                               (["x", "bundle", "--rpc-url", "http://127.0.0.1:8545", "--safe-nonce", "3",
                                 "--skip-unpriced", "WETH", "--skip-unpriced", "WETH"], "distinct quote")):
                sys.argv = argv
                self.refused(pd.main, want=want)
        finally:
            sys.argv = real

    def test_the_tool_passes_the_manifest_and_skip_list_to_forge(self):
        """run(): PORTAL9_CANARY_MANIFEST always; PORTAL9_CANARY_SKIP_UNPRICED only from --skip-unpriced (a shell
        variable of that name is dropped)."""
        seen = {}
        real_run = pd.subprocess.run

        def fake(cmd, cwd=None, env=None, capture_output=None, text=None):
            seen.update(env)
            return pd.subprocess.CompletedProcess(cmd, 0, "", "")
        saved = pd.SKIP_UNPRICED
        pd.subprocess.run = fake
        try:
            os.environ[pd.SKIP_UNPRICED_ENV] = "stale"
            pd.run(["forge", "build"])
            self.assertNotIn(pd.SKIP_UNPRICED_ENV, seen)
            self.assertEqual(seen["PORTAL9_CANARY_MANIFEST"], os.path.abspath(pd.MANIFEST))
            pd.SKIP_UNPRICED = ("WETH", "GBPA")
            pd.run(["forge", "build"])
            self.assertEqual(seen[pd.SKIP_UNPRICED_ENV], "WETH,GBPA")
        finally:
            pd.subprocess.run = real_run
            pd.SKIP_UNPRICED = saved
            os.environ.pop(pd.SKIP_UNPRICED_ENV, None)

    def test_load_manifest_refuses_a_missing_or_short_file(self):
        import tempfile
        d = tempfile.mkdtemp()
        self.refused(pd.load_manifest, os.path.join(d, "none.json"), self.cfg(), want="run `bundle")
        p = os.path.join(d, "m.json")
        with open(p, "w") as f:
            json.dump({"canaries": []}, f)
        self.refused(pd.load_manifest, p, self.cfg(), want="has no `skipped`")
        man = pd.canary_manifest(self.set(), 3, self.cfg(), ("GBPA",))
        del man["chainId"]
        with open(p, "w") as f:
            json.dump(man, f)
        self.refused(pd.load_manifest, p, self.cfg(), want="has no `chainId`")  # run A13: an A12 manifest is refused

    # ---- run A13 (keeper run B12 found #7): the manifest names its chain and Safe

    def test_A13_the_manifest_names_the_configs_chain_and_safe(self):
        man = pd.canary_manifest(self.set(), 3, self.cfg(), ("GBPA",))
        self.assertEqual((man["chainId"], man["safe"]), (5042, self.SAFE))
        self.assertIn("`chainId` and `safe`", man["_comment"])
        self.assertEqual(pd.manifest_identity(self.cfg(chain_id=1, safe="0x" + "0b" * 20)), (1, "0x" + "0b" * 20))
        # never typed, never defaulted: a config without them (the production config before the Safe exists) refuses
        self.refused(pd.canary_manifest, self.set(), 3, self.cfg(safe=None), want="addresses.safe is None, not an address")
        self.refused(pd.canary_manifest, self.set(), 3, self.cfg(safe="0x" + "00" * 20), want="not an address")
        self.refused(pd.canary_manifest, self.set(), 3, self.cfg(safe="5a" * 20), want="not an address")
        self.refused(pd.canary_manifest, self.set(), 3, self.cfg(chain_id=None), want="chainId is None, not a chain id")
        self.refused(pd.canary_manifest, self.set(), 3, self.cfg(chain_id="5042"), want="not a chain id")
        self.refused(pd.canary_manifest, self.set(), 3, self.cfg(chain_id=True), want="not a chain id")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            pd.print_plan(man)
        self.assertIn(f"chain 5042, Safe {self.SAFE}", out.getvalue())

    def test_A13_the_build_checks_the_chain_and_every_canary_batch_against_the_manifest(self):
        man = pd.canary_manifest(self.set(), 3, self.cfg(), ("GBPA",))
        checksummed = "0x" + "5A" * 20  # the forge script writes a checksummed address; the config may be lower-case
        self.assertEqual(pd.manifest_identity_problems(man, 5042, [self.batch(), self.batch(safe=checksummed)]), [])
        self.assertEqual(pd.manifest_identity_problems(man, 5042, []), [])
        self.assertEqual(pd.manifest_identity_problems(man, 1, [self.batch()]),
                         ["the RPC answers chain id 1, the manifest (the config) names 5042"])
        bad = pd.manifest_identity_problems(man, 5042, [self.batch(chain_id="1"), self.batch(safe="0x" + "0b" * 20),
                                                        self.batch(safe=None, name="EURC")])
        self.assertEqual(len(bad), 3)
        self.assertIn("'Portal 9 canary USDC' is for chain 1, the manifest names 5042", bad[0])
        self.assertIn(f"was created from Safe 0x{'0b' * 20}, the manifest names {self.SAFE}", bad[1])
        self.assertIn("'EURC' was created from Safe None", bad[2])
        # a manifest without the fields (A12's) never passes the build check either
        self.assertEqual(len(pd.manifest_identity_problems({"canaries": []}, 5042, [self.batch()])), 3)

    def test_A13_load_manifest_refuses_another_chain_or_safe_and_drop_keeps_them(self):
        import tempfile
        d = tempfile.mkdtemp()
        p = os.path.join(d, "m.json")
        man = pd.canary_manifest(self.set(), 3, self.cfg(), ("GBPA",))
        with open(p, "w") as f:
            json.dump(man, f)
        self.assertEqual(pd.load_manifest(p, self.cfg())["safe"], self.SAFE)
        self.assertEqual(pd.load_manifest(p, self.cfg(safe="0x" + "5A" * 20))["safe"], self.SAFE)  # case-insensitive
        self.refused(pd.load_manifest, p, self.cfg(chain_id=1), want="is for chain 5042, the config's is 1")
        self.refused(pd.load_manifest, p, self.cfg(safe="0x" + "0b" * 20),
                     want=f"is for Safe {self.SAFE}, the config's is 0x{'0b' * 20}")
        self.refused(pd.load_manifest, p, self.cfg(safe=None), want="not an address")  # the config's Safe is gone
        bad = dict(man, safe=5)
        with open(p, "w") as f:
            json.dump(bad, f)
        self.refused(pd.load_manifest, p, self.cfg(), want="is for Safe 5")
        # canary-manifest --drop keeps both fields (dict(man) copies every key; pinned here)
        out, _, _ = self.drop(man, "EURC")
        self.assertEqual((out["chainId"], out["safe"]), (5042, self.SAFE))
        with open(p, "w") as f:
            json.dump(out, f)
        self.assertEqual(pd.load_manifest(p, self.cfg())["counts"]["dropped"], 1)
    def test_A13_the_committed_anvil_manifest_names_the_rehearsal_chain_and_its_predicted_safe(self):
        """The committed `.anvil` manifest (regenerated in run A13) carries both fields: chain 5042 and the rehearsal's
        Safe, the one the predicted file names (the committed anvil config keeps its placeholder; the rehearsal writes
        the created Safe into the config before `bundle --rpc-url`)."""
        man = json.load(open(os.path.join(pd.DEPLOY, "portal9-canary-manifest.anvil.json")))
        pred = json.load(open(os.path.join(pd.DEPLOY, "portal9-predicted-addresses.anvil.json")))
        self.assertEqual(man["chainId"], 5042)
        self.assertEqual(man["safe"].lower(), pred["safe"].lower())
        self.assertEqual(pd.manifest_identity_problems(man, 5042, [
            json.load(open(os.path.join(pd.DEPLOY, c["file"]))) for c in man["canaries"]]), [])
        anvil = json.load(open(os.path.join(pd.DEPLOY, "portal9-deploy-config.anvil.json")))
        self.assertEqual(pd.load_manifest(os.path.join(pd.DEPLOY, "portal9-canary-manifest.anvil.json"),
                                          dict(anvil, addresses=dict(anvil["addresses"], safe=pred["safe"])))["counts"]["canaries"], 7)  # run A17 (8 in run A13)
        self.refused(pd.load_manifest, os.path.join(pd.DEPLOY, "portal9-canary-manifest.anvil.json"), anvil,
                     want="is for Safe")  # the placeholder Safe is not the manifest's


class R2SafeTxHash(Exits):
    """Run A21 (R2, Andrew's round 7): `portal9-deploy safe-tx-hash --step 12.11a|12.11b` computes the step's SafeTx hash
    from the Safe's live domain and checks it against the Safe's own getTransactionHash; the nonce is the canary
    manifest's. Andrew's test vector: on the rehearsal Safe at nonce 13, 12.11a's hash is 0x94d557be…694f."""

    ANDREW = "0x94d557bee896155c8037f948860b1203db23faf9945fa023353cd86f2857694f"

    def setUp(self):
        sys.path.insert(0, HERE)
        import verify_batch
        self.vb = verify_batch
        self.man = json.load(open(os.path.join(pd.DEPLOY, "portal9-canary-manifest.anvil.json")))
        self.pred = json.load(open(os.path.join(pd.DEPLOY, "portal9-predicted-addresses.anvil.json")))

    def safe(self, domain=None, theirs=None):
        """A fake Safe: domainSeparator() (Safe >= 1.3.0's), getTransactionHash() as verify_batch computes it (pinned
        to a real Arc Safe's in test_verify_batch), nonce() 13."""
        vb, safe = self.vb, self.man["safe"]
        seen = []

        def call(to, data):
            seen.append(data[:10])
            self.assertEqual(to.lower(), safe.lower())
            if data == pd.rpc_mod.selector("domainSeparator()"):
                return domain or vb.keccak256(vb.DOMAIN_TYPEHASH + vb.word(5042) + vb.word(safe))
            if data.startswith(pd.rpc_mod.selector(pd.GET_TX_HASH)):
                if theirs:
                    return bytes.fromhex(theirs[2:])
                vals = vb.abicodec.decode([("elem", "address"), ("elem", "uint256"), ("elem", "bytes"), ("elem", "uint8")]
                                          + [("elem", "uint256")] * 3 + [("elem", "address")] * 2 + [("elem", "uint256")],
                                          bytes.fromhex(data[10:]))
                d = vals[2] if isinstance(vals[2], str) else "0x" + bytes(vals[2]).hex()
                tx = dict(to=vals[0], value=vals[1], data=d, operation=vals[3], safeTxGas=vals[4], baseGas=vals[5],
                          gasPrice=vals[6], gasToken=vals[7], refundReceiver=vals[8])
                return bytes.fromhex(vb.safe_tx_hash(tx, vals[9], safe, 5042)[2:])
            if data == pd.rpc_mod.selector("nonce()"):
                return vb.word(13)
            raise AssertionError(data)
        call.seen = seen
        return call

    def test_R2_andrews_vector_on_the_rehearsal_safe_at_nonce_13(self):
        h, to, data, nonce, live = pd.safe_tx_hash_for("12.11a", self.man, self.pred, 5042, self.safe())
        self.assertEqual(h, self.ANDREW)
        self.assertEqual((to, nonce, live), (self.pred["line"]["LineControl"], 13, 13))
        self.assertEqual(data, "0x21a8c1cc0000000000000000000000007f83235643181e440433400a027618cd50879751"
                               "0000000000000000000000000000000000000000000000000000000000000002")

    def test_R2_12_11b_at_nonce_14(self):
        h, to, data, nonce, _ = pd.safe_tx_hash_for("12.11b", self.man, self.pred, 5042, self.safe())
        self.assertEqual((to, nonce), (self.pred["line"]["QuoteRegistry"], 14))
        self.assertEqual(data[:10], pd.rpc_mod.selector("setPriceVenue(address,bytes32,bool)"))
        self.assertIn("4145524f5f4c4954455f54574150", data)  # bytes32("AERO_LITE_TWAP")
        self.assertTrue(data.endswith("0" * 63 + "1"))
        tx = dict(to=to, value=0, data=data, operation=0, safeTxGas=0, baseGas=0, gasPrice=0, gasToken=self.vb.ZERO,
                  refundReceiver=self.vb.ZERO)
        self.assertEqual(h, self.vb.safe_tx_hash(tx, 14, self.man["safe"], 5042))

    def test_R2_refused_unless_the_safe_agrees(self):
        self.refused(pd.safe_tx_hash_for, "12.11a", self.man, self.pred, 5042, self.safe(theirs="0x" + "11" * 32),
                     want="getTransactionHash is 0x1111")
        self.refused(pd.safe_tx_hash_for, "12.11a", self.man, self.pred, 5042, self.safe(domain=b"\x22" * 32),
                     want="is not the EIP-712 domain")
        self.refused(pd.safe_tx_hash_for, "12.11a", self.man, self.pred, 1, self.safe(), want="is not the EIP-712 domain")
        bad = copy.deepcopy(self.man)
        bad["dexFactory"]["signature"] = "transfer(address,uint256)"
        self.refused(pd.safe_tx_hash_for, "12.11a", bad, self.pred, 5042, self.safe(), want="is not this step's call")
        self.refused(pd.post_unpause_call, self.man, self.pred, "12.11c", want="12.11a or 12.11b")

    def test_R8_T12_the_factory_is_pinned_not_the_manifests(self):
        """Round 8 (T12): a manifest naming another factory, kind or venue for 12.11a / 12.11b is refused before any
        hash is computed; the factory is arc_constants.post_deploy_venues()'s 0x7F83235643181E440433400a027618Cd50879751."""
        other = "0x" + "ab" * 20
        for step, key, field, value, want in (
                ("12.11a", "dexFactory", "factory", other, "is not 0x7F83"),
                ("12.11a", "dexFactory", "kind", 1, "is not CL_TICKSPACING"),
                ("12.11b", "priceVenue", "factory", other, "is not 0x7F83"),
                ("12.11b", "priceVenue", "venueKind", "UNI_V3_TWAP", "is not AERO_LITE_TWAP"),
                ("12.11b", "priceVenue", "approved", False, "approved is not true")):
            bad = copy.deepcopy(self.man)
            bad[key][field] = value
            self.refused(pd.post_unpause_call, bad, self.pred, step, want=want)
            self.refused(pd.safe_tx_hash_for, step, bad, self.pred, 5042, self.safe(), want="post-deploy venue")
        self.assertEqual(pd.post_unpause_pin_problems(self.man, "12.11a") + pd.post_unpause_pin_problems(self.man, "12.11b"),
                         [])

    def test_R2_the_venue_batch_must_be_the_manifests_call(self):
        import tempfile
        d = tempfile.mkdtemp()
        saved = pd.DEPLOY
        pd.DEPLOY = d
        self.addCleanup(setattr, pd, "DEPLOY", saved)
        to, data, _ = pd.post_unpause_call(self.man, self.pred, "12.11b")
        with open(os.path.join(d, self.man["priceVenue"]["file"]), "w") as f:
            json.dump({"transactions": [{"to": to, "value": "0", "data": data}]}, f)
        self.assertEqual(pd.post_unpause_call(self.man, self.pred, "12.11b")[1], data)
        with open(os.path.join(d, self.man["priceVenue"]["file"]), "w") as f:
            json.dump({"transactions": [{"to": to, "value": "0", "data": data[:-1] + "0"}]}, f)
        self.refused(pd.post_unpause_call, self.man, self.pred, "12.11b", want="is not the manifest's 12.11b call")


class T6CheckStage(Exits):
    """Run A21 (T6): `check --stage post-unpause --after <step>` reaches CheckPortal9 as PORTAL9_CHECK_STAGE /
    PORTAL9_CHECK_AFTER; a stale shell variable never does; --after only with the post-unpause stage."""

    def test_T6_the_stage_reaches_forge_and_only_from_the_flag(self):
        seen = {}
        real_run = pd.subprocess.run

        def fake(cmd, cwd=None, env=None, capture_output=None, text=None):
            seen.clear()
            seen.update(env)
            return pd.subprocess.CompletedProcess(cmd, 0, "", "")
        saved = pd.CHECK_AFTER
        pd.subprocess.run = fake
        try:
            os.environ["PORTAL9_CHECK_STAGE"], os.environ["PORTAL9_CHECK_AFTER"] = "post-unpause", "12.11b"
            pd.run(["forge", "build"])
            self.assertNotIn("PORTAL9_CHECK_STAGE", seen)
            self.assertNotIn("PORTAL9_CHECK_AFTER", seen)
            pd.CHECK_AFTER = "12.11a"
            pd.run(["forge", "build"])
            self.assertEqual((seen["PORTAL9_CHECK_STAGE"], seen["PORTAL9_CHECK_AFTER"]), ("post-unpause", "12.11a"))
        finally:
            pd.subprocess.run = real_run
            pd.CHECK_AFTER = saved
            os.environ.pop("PORTAL9_CHECK_STAGE", None)
            os.environ.pop("PORTAL9_CHECK_AFTER", None)

    def test_D3_after_addon_names_the_addons_predicted_file_and_only_then(self):
        """Run D3 (T6): `--after addon` reaches forge with the predicted file of this kind of config; a stale shell variable
        never does."""
        seen = {}
        real_run = pd.subprocess.run

        def fake(cmd, cwd=None, env=None, capture_output=None, text=None):
            seen.clear()
            seen.update(env)
            return pd.subprocess.CompletedProcess(cmd, 0, "", "")
        saved = pd.CHECK_AFTER
        pd.subprocess.run = fake
        try:
            os.environ["PORTAL9_ADDON_PREDICTED"] = "/stale"
            pd.run(["forge", "build"])
            self.assertNotIn("PORTAL9_ADDON_PREDICTED", seen)
            pd.CHECK_AFTER = "12.11b"
            pd.run(["forge", "build"])
            self.assertNotIn("PORTAL9_ADDON_PREDICTED", seen)
            pd.CHECK_AFTER = "addon"
            pd.run(["forge", "build"])
            self.assertEqual(seen["PORTAL9_CHECK_AFTER"], "addon")
            with open(pd.CONFIG) as f:
                self.assertEqual(seen["PORTAL9_ADDON_PREDICTED"], pd.arc_constants.addon_predicted_path(json.load(f)))
        finally:
            pd.subprocess.run = real_run
            pd.CHECK_AFTER = saved
            os.environ.pop("PORTAL9_ADDON_PREDICTED", None)

    def test_T6_after_goes_with_the_post_unpause_stage(self):
        real = sys.argv
        try:
            for argv in (["x", "check", "--rpc-url", "http://127.0.0.1:8545", "--safe-nonce", "13", "--stage",
                          "post-unpause"],
                         ["x", "check", "--rpc-url", "http://127.0.0.1:8545", "--safe-nonce", "13", "--after", "12.11a"]):
                sys.argv = argv
                self.refused(pd.main, want="--after is required with --stage post-unpause, and only with it")
        finally:
            sys.argv = real
