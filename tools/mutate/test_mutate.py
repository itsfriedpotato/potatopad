"""Unit tests for tools/mutate/mutate.py's --no-fork mode (AF-123, run A7). No forge run: run_tests is replaced.

    python3 -m unittest discover -s tools/mutate -p 'test_*.py'
"""
import argparse, io, json, os, subprocess, sys, tempfile, unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mutate  # noqa: E402

SPEC = {"key": "portal", "contract": "Portal", "file": "src/A.sol",
        "tests": ["test/p1d/A.t.sol", "test/p1d/fork/AFork.t.sol", "test/x/B.t.sol"],
        "mutants": [{"id": "M1", "desc": "one", "find": "x", "replace": "y"},
                    {"id": "M2", "desc": "two", "find": "x", "replace": "z"},
                    {"id": "M3", "desc": "three", "find": "x", "replace": "w", "equivalent": "why"}]}
FORK_ONLY = dict(SPEC, key="forkonly", tests=["test/p1d/fork/AFork.t.sol"])
KILL_OUT = "[FAIL: boom] test_kills() (gas: 1)\n"


def args(no_fork):
    return argparse.Namespace(no_fork=no_fork, invariant_runs=32, invariant_depth=100, timeout=60)


class FakeForge:
    """Stands in for run_tests: the baseline passes; a mutant fails (killed) when its `replace` is in `kills`."""

    def __init__(self, proj, kills):
        self.proj, self.kills, self.globs = proj, kills, []

    def __call__(self, proj, glob, a, log):
        self.globs.append(glob)
        with open(os.path.join(proj, "src", "A.sol")) as f:
            text = f.read()
        return (1, KILL_OUT, 0.0) if any(k in text for k in self.kills) else (0, "", 0.0)


class AddonProject(unittest.TestCase):
    """Run D2: --project addon points the runner elsewhere; without it the line's defaults stand."""

    def tearDown(self):
        mutate.use_project("line")
        mutate.PROJ = os.path.join(mutate.REPO, "contracts-portal9")
        mutate.LISTS = os.path.join(mutate.HERE, "mutants")

    def test_D2_default_is_the_line(self):
        self.assertTrue(mutate.PROJ.endswith("contracts-portal9"))
        self.assertTrue(mutate.LISTS.endswith("mutants"))

    def test_D2_addon_points_at_the_addon_project_and_lists(self):
        mutate.use_project("addon")
        self.assertTrue(mutate.PROJ.endswith("contracts-portal9-addon"))
        self.assertTrue(mutate.LISTS.endswith("mutants-addon"))
        with tempfile.TemporaryDirectory() as t:
            proj = mutate.make_workdir(t, 0)
            self.assertEqual(os.path.basename(proj), "contracts-portal9-addon")
            sib = os.path.join(os.path.dirname(proj), "contracts-portal9")
            self.assertTrue(os.path.islink(sib), "the frozen line is linked, never copied into the mutated tree")
            self.assertTrue(os.path.isfile(os.path.join(proj, "foundry.toml")))
            self.assertFalse(os.path.islink(os.path.join(proj, "src")))


class R8F6Workdir(unittest.TestCase):
    """Round 8 leftovers (F6): the scratch clone COPIES docs/portal9 (forge resolves a symlink, so a linked docs/ put the
    add-on's read-write path outside its fs_permissions). Symlinks and the out/ clone are stubbed, so this runs on any
    box (no symlink right needed on Windows)."""

    def tearDown(self):
        mutate.use_project("line")
        mutate.PROJ = os.path.join(mutate.REPO, "contracts-portal9")
        mutate.LISTS = os.path.join(mutate.HERE, "mutants")

    def test_R8_F6_docs_portal9_is_copied_not_linked(self):
        links = []
        mutate.use_project("addon")
        with tempfile.TemporaryDirectory() as t, \
                mock.patch.object(mutate.os, "symlink", lambda src, dst: links.append((src, dst))), \
                mock.patch.object(mutate.subprocess, "run", lambda *a, **k: subprocess.CompletedProcess(a, 0)):
            proj = mutate.make_workdir(t, 0)
            docs = os.path.join(os.path.dirname(proj), "docs")
            self.assertTrue(os.path.isdir(os.path.join(docs, "portal9", "addon")), "docs/portal9 is in the clone")
            self.assertFalse(os.path.islink(docs) or os.path.islink(os.path.join(docs, "portal9")))
            self.assertTrue(os.path.isfile(os.path.join(docs, "portal9", "addon", "addon-predicted-addresses.anvil.json")))
            # the add-on's read-write path, resolved from its project, is inside the clone
            rw = os.path.realpath(os.path.join(proj, "..", "docs", "portal9", "addon"))
            self.assertTrue(rw.startswith(os.path.realpath(t)), "resolves inside the scratch clone")
        self.assertFalse(any(os.path.basename(dst) == "docs" or "docs" in os.path.relpath(dst, t).split(os.sep)
                             for _, dst in links), links)
        self.assertEqual([os.path.basename(d) for _, d in links], ["contracts-portal9"], "only the frozen line is linked")


class R8F6BaselineFails(unittest.TestCase):
    """Round 8 leftovers (F6): a list whose unmutated baseline fails runs none of its mutants and fails the run, named;
    it never drops silently out of the score."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.proj = self.tmp.name
        os.makedirs(os.path.join(self.proj, "src"))
        with open(os.path.join(self.proj, "src", "A.sol"), "w") as f:
            f.write("x\n")

    def tearDown(self):
        self.tmp.cleanup()

    def test_R8_F6_a_failing_baseline_runs_no_mutant_and_names_the_list(self):
        calls = []

        def red(proj, glob, a, log):
            calls.append(glob)
            return 1, "[FAIL: not allowed to be accessed for write operations] test_check() (gas: 1)\n", 0.0
        with mock.patch.object(mutate, "run_tests", red), mock.patch("builtins.print"):
            r = mutate.run_target(dict(SPEC, key="deployscript"), self.proj, args(False), io.StringIO(), None)
        self.assertEqual(len(calls), 1, "only the baseline ran")
        self.assertEqual(r["results"], [])
        self.assertIn("BASELINE FAILED", r["error"])
        self.assertIn("none of its 3 mutants ran", r["error"])
        with mock.patch.object(mutate, "run_tests", red), mock.patch("builtins.print") as p:
            mutate.run_target(dict(SPEC, key="deployscript"), self.proj, args(False), io.StringIO(), {"M1"})
        said = " ".join(str(c) for c in p.call_args_list)
        self.assertIn("[deployscript] BASELINE FAILED", said)
        self.assertIn("none of its 1 mutants ran", said)


class NoForkMode(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.proj = self.tmp.name
        os.makedirs(os.path.join(self.proj, "src"))
        with open(os.path.join(self.proj, "src", "A.sol"), "w") as f:
            f.write("x\n")

    def tearDown(self):
        self.tmp.cleanup()

    def run_target(self, spec, no_fork, kills=("y",)):
        fake = FakeForge(self.proj, kills)
        with mock.patch.object(mutate, "run_tests", fake), mock.patch("builtins.print"):
            r = mutate.run_target(spec, self.proj, args(no_fork), io.StringIO(), None)
        return r, fake.globs

    def test_AF_123_no_fork_runs_the_non_fork_suites_only(self):
        glob, skipped = mutate.test_glob(SPEC, no_fork=True)
        self.assertEqual(glob, "{test/p1d/A.t.sol,test/x/B.t.sol}")
        self.assertEqual(skipped, ["test/p1d/fork/AFork.t.sol"])
        self.assertEqual(mutate.test_glob(dict(SPEC, tests=SPEC["tests"][:2]), True)[0], "test/p1d/A.t.sol")

    def test_AF_123_without_no_fork_the_glob_is_unchanged(self):
        self.assertEqual(mutate.test_glob(SPEC), ("{" + ",".join(SPEC["tests"]) + "}", []))
        self.assertEqual(mutate.test_glob(dict(SPEC, tests="test/p1d/*.t.sol")), ("test/p1d/*.t.sol", []))

    def test_AF_123_a_mutant_only_the_skipped_suites_could_kill_is_undecided(self):
        r, globs = self.run_target(SPEC, no_fork=True)
        v = {x["id"]: x["verdict"] for x in r["results"]}
        self.assertEqual(v, {"M1": "KILLED", "M2": "UNDECIDED", "M3": "EQUIVALENT"})
        self.assertEqual(r["skippedForkSuites"], ["test/p1d/fork/AFork.t.sol"])
        self.assertTrue(all("fork" not in g for g in globs), globs)
        n, c, d = mutate.score(r["results"])
        self.assertEqual((n, c["SURVIVED"], c["UNDECIDED"], d), (3, 0, 1, 1))

    def test_AF_123_without_no_fork_a_passing_mutant_still_survives(self):
        r, globs = self.run_target(SPEC, no_fork=False)
        v = {x["id"]: x["verdict"] for x in r["results"]}
        self.assertEqual(v, {"M1": "KILLED", "M2": "SURVIVED", "M3": "EQUIVALENT"})
        self.assertNotIn("skippedForkSuites", r)
        self.assertEqual(set(globs), {"{" + ",".join(SPEC["tests"]) + "}"})

    def test_AF_123_a_list_with_no_fork_suite_still_survives_under_no_fork(self):
        r, _ = self.run_target(dict(SPEC, tests=["test/p1d/A.t.sol"]), no_fork=True)
        self.assertEqual(r["results"][1]["verdict"], "SURVIVED")
        self.assertNotIn("skippedForkSuites", r)

    def test_AF_123_a_list_of_fork_suites_only_is_not_run(self):
        r, globs = self.run_target(FORK_ONLY, no_fork=True)
        self.assertEqual(globs, [])
        self.assertIn("every suite of its test set is a fork suite", r["error"])
        self.assertEqual(r["skippedForkSuites"], ["test/p1d/fork/AFork.t.sol"])

    def test_AF_123_no_fork_removes_ARC_RPC_URL_from_forge_s_environment(self):
        seen = {}

        def fake_run(cmd, cwd, env, **kw):
            seen.update(env)
            return subprocess.CompletedProcess(cmd, 0, "", "")
        with mock.patch.dict(os.environ, {"ARC_RPC_URL": "https://rpc.mainnet.arc.io"}), \
                mock.patch.object(mutate.subprocess, "run", fake_run):
            mutate.run_tests(self.proj, "g", args(True), io.StringIO())
            self.assertNotIn("ARC_RPC_URL", seen)
            mutate.run_tests(self.proj, "g", args(False), io.StringIO())
            self.assertEqual(seen["ARC_RPC_URL"], "https://rpc.mainnet.arc.io")

    def test_AF_123_the_summary_names_the_skipped_suites(self):
        r, _ = self.run_target(SPEC, no_fork=True)
        nr, _ = self.run_target(FORK_ONLY, no_fork=True)
        out = os.path.join(self.proj, "S.md")
        mutate.write_summary(out, [SPEC, FORK_ONLY], [r, nr], args(True), self.proj)
        with open(out) as f:
            s = f.read()
        self.assertIn("`--no-fork` run (AF-123)", s)
        self.assertIn("Fork suites skipped (`--no-fork`): `test/p1d/fork/AFork.t.sol`", s)
        self.assertIn("| M2 | two (`A.sol`) | UNDECIDED |", s)
        self.assertIn("1/1 (1 undecided: fork suites skipped)", s)
        self.assertIn("not run: --no-fork", s)

    def test_AF_123_the_default_summary_text_is_unchanged(self):
        r, _ = self.run_target(SPEC, no_fork=False)
        out = os.path.join(self.proj, "S.md")
        mutate.write_summary(out, [SPEC], [r], args(False), self.proj)
        with open(out) as f:
            s = f.read()
        self.assertIn("Score = killed / (generated - stillborn - equivalent). TIMEOUT counts as killed.", s)
        self.assertNotIn("undecided", s.lower())
        self.assertNotIn("--no-fork", s)


class Cli(unittest.TestCase):
    """main(): the ARC_RPC_URL refusal stands without --no-fork; --no-fork lifts it, and its exit code counts
    UNDECIDED as not passed."""

    def main(self, argv, env, reports=None, printed=None):
        environ = {k: v for k, v in os.environ.items() if k != "ARC_RPC_URL"}
        environ.update(env)
        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ, dict(environ, TMPDIR=tmp), clear=True), \
                mock.patch.object(sys, "argv", ["mutate.py"] + argv), \
                mock.patch.object(mutate, "load_lists", lambda names: [json.loads(json.dumps(SPEC))]), \
                mock.patch.object(mutate, "check", lambda s: []), \
                mock.patch.object(mutate, "make_workdir", lambda base, i: tmp), \
                mock.patch.object(mutate, "run_target", lambda s, p, a, log, only: reports.pop(0)), \
                mock.patch("builtins.print") as p:
            with self.assertRaises(SystemExit) as e:
                mutate.main()
        if printed is not None:
            printed.extend(" ".join(str(x) for x in c.args) for c in p.call_args_list)
        return e.exception.code

    def test_R8_F6_a_list_whose_baseline_failed_fails_the_run_by_name(self):
        """Round 8 leftovers (F6): the run exits 1 and its last line names the list that ran no mutant."""
        failed = {"key": "portal", "error": "BASELINE FAILED: the unmutated test set is not green (rc=1), so none of "
                                            "its 3 mutants ran", "results": []}
        printed = []
        self.assertEqual(self.main(["--target", "portal"], {"ARC_RPC_URL": "https://x"}, [failed], printed), 1)
        self.assertIn("mutate: portal: BASELINE FAILED", " ".join(printed))
        self.assertEqual(printed[-1], "mutate: FAILED: 1 list(s) ran no mutant: portal")

    def test_AF_123_without_no_fork_a_fork_list_still_needs_ARC_RPC_URL(self):
        code = self.main(["--target", "portal"], {})
        self.assertIn("ARC_RPC_URL is not set", str(code))
        self.assertIn("--no-fork", str(code))

    def test_AF_123_no_fork_needs_no_ARC_RPC_URL_and_undecided_is_not_a_pass(self):
        undecided = {"key": "portal", "skippedForkSuites": ["f"], "results": [
            {"id": "M1", "desc": "", "file": "src/A.sol", "verdict": "UNDECIDED", "killedBy": [], "equivalent": ""}]}
        killed = {"key": "portal", "skippedForkSuites": ["f"], "results": [
            {"id": "M1", "desc": "", "file": "src/A.sol", "verdict": "KILLED", "killedBy": ["t"], "equivalent": ""}]}
        self.assertEqual(self.main(["--target", "portal", "--no-fork"], {}, [undecided]), 1)
        self.assertEqual(self.main(["--target", "portal", "--no-fork"], {}, [killed]), 0)

    def test_AF_123_with_ARC_RPC_URL_the_full_run_proceeds_as_before(self):
        killed = {"key": "portal", "results": [
            {"id": "M1", "desc": "", "file": "src/A.sol", "verdict": "KILLED", "killedBy": ["t"], "equivalent": ""}]}
        survived = {"key": "portal", "results": [
            {"id": "M1", "desc": "", "file": "src/A.sol", "verdict": "SURVIVED", "killedBy": [], "equivalent": ""}]}
        self.assertEqual(self.main(["--target", "portal"], {"ARC_RPC_URL": "https://x"}, [killed]), 0)
        self.assertEqual(self.main(["--target", "portal"], {"ARC_RPC_URL": "https://x"}, [survived]), 1)


if __name__ == "__main__":
    unittest.main()
