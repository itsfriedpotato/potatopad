"""tools/portal9-deploy's standard-JSON generation (`etherscan`; R17 3e, DEC-6; 10-08 implementation review, item 10:
publishing the standard JSON for the audited commit). Offline, stdlib, no forge run, no solc, no network.

The final inputs are NOT generated here: they are generated once, at the audited commit, from a clean checkout, by
`python3 tools/portal9-deploy etherscan --verify` (runbook §3 step 3; `make stdjson`). These tests pin what that command
writes: `standard_json` (exactly the metadata's sources, each checked against its keccak-256, and its settings, with
the library entry in standard-JSON form) and `cmd_etherscan` (one input per published contract, the Portal's from the
linked build, the predicted constructor args, and the refusal of a predicted file from another LaunchMath).
"""
import contextlib
import io
import json
import os
import shutil
import tempfile
import unittest

from test_portal9_deploy import Exits, frozen_meta, pd

LIB = "0x" + "a1" * 20
SOURCES = ("src/ArgusV6VestingVault.sol", "src/libraries/ArgusV6Fees.sol")  # two real sources of this checkout


def source_bytes(path):
    with open(os.path.join(pd.PROJ, path), "rb") as f:
        return f.read()


def meta_for(target, sources=SOURCES, libraries=None):
    """A build metadata of the frozen shape (test_portal9_deploy.frozen_meta) naming `sources` with their real hashes."""
    m = frozen_meta()
    m["language"] = "Solidity"
    m["sources"] = {p: {"keccak256": "0x" + pd.keccak256(source_bytes(p)).hex(), "urls": ["dweb:/ipfs/x"]}
                    for p in sources}
    m["settings"]["compilationTarget"] = {target[0]: target[1]}
    m["settings"]["libraries"] = libraries if libraries is not None else {}
    return m


class StandardJson(Exits):
    def test_item10_inputs_are_exactly_the_metadata_sources_and_settings(self):
        meta = meta_for(("src/ArgusV6VestingVault.sol", "ArgusV6VestingVault"))
        inp = pd.standard_json(meta)
        self.assertEqual(inp["language"], "Solidity")
        self.assertEqual(sorted(inp["sources"]), sorted(SOURCES))
        for p in SOURCES:
            self.assertEqual(inp["sources"][p], {"content": source_bytes(p).decode()})
        st = inp["settings"]
        self.assertNotIn("compilationTarget", st)  # solc's standard JSON has no such key
        for k in ("evmVersion", "viaIR", "optimizer", "metadata", "remappings"):
            self.assertEqual(st[k], meta["settings"][k], k)
        self.assertEqual(st["libraries"], {})
        self.assertEqual(st["outputSelection"],
                         {"*": {"*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object", "metadata"]}})
        self.assertIn("compilationTarget", meta["settings"], "the caller's metadata is not modified")

    def test_item10_the_library_entry_takes_the_standard_json_form(self):
        meta = meta_for(("src/ArgusV6VestingVault.sol", "ArgusV6VestingVault"), libraries={pd.LIB_ID: LIB})
        lib_path, lib_name = pd.LIB_ID.rsplit(":", 1)
        self.assertEqual(pd.standard_json(meta)["settings"]["libraries"], {lib_path: {lib_name: LIB}})

    def test_item10_a_source_that_differs_from_the_build_is_refused(self):
        meta = meta_for(("src/ArgusV6VestingVault.sol", "ArgusV6VestingVault"))
        meta["sources"]["src/libraries/ArgusV6Fees.sol"]["keccak256"] = "0x" + "00" * 32
        self.refused(pd.standard_json, meta, want="src/libraries/ArgusV6Fees.sol differs from the build's metadata")


class EtherscanCommand(Exits):
    """`cmd_etherscan` with its forge build, artifacts and LaunchMath address stubbed; outputs go to a temporary dir."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.saved = (pd.ETHERSCAN, pd.PREDICTED, pd.run, pd.artifact, pd.launchmath_address)
        pd.ETHERSCAN = os.path.join(self.tmp, "etherscan")
        pd.PREDICTED = os.path.join(self.tmp, "absent.json")
        self.runs, self.reads = [], []
        pd.run = lambda cmd, rpc=None: self.runs.append(cmd)
        pd.launchmath_address = lambda: LIB

        def artifact(cname, sol, out="out"):
            self.reads.append((cname, out))
            meta = meta_for((sol, cname), libraries={pd.LIB_ID: LIB} if out == "out/linked" else {})
            return {"rawMetadata": json.dumps(meta), "bytecode": {"object": "0x6001" + cname.encode().hex()}}

        pd.artifact = artifact

    def tearDown(self):
        pd.ETHERSCAN, pd.PREDICTED, pd.run, pd.artifact, pd.launchmath_address = self.saved
        shutil.rmtree(self.tmp)

    def etherscan(self):
        with contextlib.redirect_stdout(io.StringIO()):
            pd.cmd_etherscan(type("A", (), {"verify": False})())
        with open(os.path.join(pd.ETHERSCAN, "index.json")) as f:
            return json.load(f)

    def predicted(self, lib):
        names = [n for n, _, _ in pd.CONTRACTS if n != "Portal"]
        pred = {"line": {"LaunchMath": lib},
                "constructorArgs": {n: "0x%02x" % i for i, n in enumerate(names)},
                "portal": {"constructorArgs": "0xp0"}}
        with open(pd.PREDICTED, "w") as f:
            json.dump(pred, f)
        return pred

    def test_item10_one_input_per_published_contract_including_the_vault(self):
        index = self.etherscan()
        names = [n for n, _, _ in pd.CONTRACTS]
        self.assertIn("VestingVault", names, "V5: the stage-A vault is published like every line contract")
        self.assertEqual(sorted(index["contracts"]), sorted(names))
        self.assertEqual(index["launchMath"], LIB)
        self.assertEqual(index["compiler"], "v0.8.26+commit.8a97fa7a")
        self.assertEqual(self.runs, [["forge", "build", "--libraries", f"{pd.LIB_ID}:{LIB}", *pd.LINKED]])
        for name, sol, cname in pd.CONTRACTS:
            e = index["contracts"][name]
            self.assertEqual(e["contract"], f"{sol}:{cname}")
            self.assertIsNone(e["constructorArgs"], "no predicted file: args are null")
            self.assertNotIn("recompiledEqual", e, "only --verify recompiles")
            with open(os.path.join(pd.ETHERSCAN, e["input"])) as f:
                inp = json.load(f)
            self.assertEqual(sorted(inp["sources"]), sorted(SOURCES))
            linked = name == "Portal"
            self.assertEqual(e["build"], "linked" if linked else "plain")
            self.assertEqual(inp["settings"]["libraries"],
                             {pd.LIB_ID.rsplit(":", 1)[0]: {"ArgusV6LaunchMath": LIB}} if linked else {})
        self.assertEqual(self.reads, [(c, "out/linked" if n == "Portal" else "out") for n, _, c in pd.CONTRACTS])

    def test_item10_constructor_args_come_from_the_predicted_file(self):
        pred = self.predicted(LIB.upper().replace("0X", "0x"))  # the address comparison ignores case
        index = self.etherscan()
        for name, _, _ in pd.CONTRACTS:
            want = pred["portal"]["constructorArgs"] if name == "Portal" else pred["constructorArgs"][name]
            self.assertEqual(index["contracts"][name]["constructorArgs"], want, name)

    def test_item10_a_predicted_file_from_another_launchmath_is_refused(self):
        self.predicted("0x" + "b2" * 20)
        self.refused(self.etherscan, want="the predicted file's LaunchMath differs from this build's")
        self.assertFalse(os.path.exists(os.path.join(pd.ETHERSCAN, "index.json")))


class SolcPath(Exits):
    """AF-86 item 2: solc is PORTAL9_SOLC, else the first existing svm path (Linux, then macOS), and only
    0.8.26+commit.8a97fa7a; it was the macOS path alone, which the Linux `stdjson` job does not have."""

    LINUX = "Version: 0.8.26+commit.8a97fa7a.Linux.g++"

    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="af86-solc-")
        self.linux = os.path.join(self.d, "svm-linux", "solc-0.8.26")
        self.mac = os.path.join(self.d, "svm-mac", "solc-0.8.26")
        for p in (self.linux, self.mac):
            os.makedirs(os.path.dirname(p))

    def touch(self, p):
        open(p, "w").close()

    def test_AF_86_env_wins_then_the_first_existing_candidate(self):
        ver = lambda b: self.LINUX  # noqa: E731
        cands = (self.linux, self.mac)
        self.assertEqual(pd.solc_path({"PORTAL9_SOLC": "/opt/solc"}, cands, ver), "/opt/solc")
        self.refused(pd.solc_path, {}, cands, ver, want="set PORTAL9_SOLC")
        self.touch(self.mac)
        self.assertEqual(pd.solc_path({}, cands, ver), self.mac)
        self.touch(self.linux)
        self.assertEqual(pd.solc_path({}, cands, ver), self.linux)
        self.assertEqual(pd.SOLC_CANDIDATES[0], "~/.svm/0.8.26/solc-0.8.26")  # svm's Linux path first

    def test_AF_86_any_other_solc_is_refused(self):
        self.touch(self.linux)
        cands = (self.linux,)
        for out in ("Version: 0.8.26+commit.8a97fa7a.Darwin.appleclang\n", self.LINUX):
            self.assertEqual(pd.solc_path({}, cands, lambda b: out), self.linux)
        for out in ("Version: 0.8.27+commit.40a35a09.Linux.g++", "Version: 0.8.26+commit.00000000", "", None):
            self.refused(pd.solc_path, {}, cands, lambda b, o=out: o, want="is not 0.8.26+commit.8a97fa7a")
        self.refused(pd.solc_path, {"PORTAL9_SOLC": os.path.join(self.d, "absent")}, cands, None, want="does not run")



class AF108WorkflowExportsAudit(unittest.TestCase):
    """AF-108 (R3): the `stdjson` job's `make stdjson-bundle` runs tools/portal9-deploy on the production config, which
    refuses unless AUDIT is a full commit hash equal to the checkout (PH-2). The step exports AUDIT as the dispatched
    commit's full hash (`github.sha`), so the job can pass on GitHub; and that hash form is the one PH-2 accepts."""
    WORKFLOW = os.path.join(pd.REPO, ".github", "workflows", "portal9.yml")

    def _job(self, name):
        lines = open(self.WORKFLOW, encoding="utf-8").read().split("\n")
        start = lines.index(f"  {name}:")
        end = next((i for i in range(start + 1, len(lines)) if lines[i][:3].strip() and not lines[i].startswith("   ")
                    and lines[i].startswith("  ") and lines[i].rstrip().endswith(":")), len(lines))
        return lines[start:end]

    def test_stdjson_bundle_step_exports_audit_as_the_dispatched_commit(self):
        job = self._job("stdjson")
        run = next(i for i, ln in enumerate(job) if ln.strip() == "run: make stdjson-bundle")
        step = next(i for i in range(run, -1, -1) if job[i].lstrip().startswith("- "))
        body = job[step:run + 1]
        self.assertIn("env:", [ln.strip() for ln in body], body)
        self.assertIn("AUDIT: ${{ github.sha }}", [ln.strip() for ln in body], body)
        self.assertIn("github.event_name == 'workflow_dispatch'", "\n".join(job), "never on a pull request")

    def test_a_full_commit_hash_passes_ph2_and_a_short_one_does_not(self):
        head = pd.git("rev-parse", "HEAD").stdout.strip()
        self.assertRegex(head, r"^[0-9a-f]{40}$")
        self.assertNotIn("not a full 40-hex-digit commit hash", " ".join(pd.audit_problems(head)))
        self.assertIn("not a full 40-hex-digit commit hash", " ".join(pd.audit_problems(head[:12])))
        self.assertIn("not a full 40-hex-digit commit hash", " ".join(pd.audit_problems("HEAD")))

if __name__ == "__main__":
    unittest.main()
