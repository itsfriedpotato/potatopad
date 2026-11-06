"""The deploy runbook's own tests (AF-15, P9 audit final changes, 2026-10-16): docs/portal9/deploy/DEPLOY_RUNBOOK.md.

- AF-13: no runbook command carries a URL (every RPC is the `arc` / `arc2` alias; the URLs live in the environment).
  The procedure is checked: §9, the dry-run evidence, records past runs as they happened and is not a command list.
- AF-12: §6.3's canary-rebuild script, extracted from the runbook as written, runs on the committed rehearsal batches
  (the USDC canary, the EURC dev-lock canary, a basket canary): it reads each, and a rebuild changes exactly the price
  words. Stdlib only, offline."""
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
DEPLOY = os.path.join(REPO, "docs", "portal9", "deploy")
RUNBOOK = os.path.join(DEPLOY, "DEPLOY_RUNBOOK.md")
COMMAND = re.compile(r"^\s*(tools/|python3 |cast |forge |node |git |jq |anvil |\$\(|[A-Z_]+=)")


def text():
    with open(RUNBOOK, encoding="utf-8") as f:
        return f.read()


def procedure():
    """The runbook without §9 (the dry-run evidence: a record of past runs, not commands to run)."""
    s = text()
    i = s.index("\n## 9. ")
    j = s.index("\n## 10. ", i)
    return s[:i] + s[j:]


def commands(s):
    """Every line of a fenced code block, and every inline code span that starts like a command."""
    out = []
    for block in re.findall(r"```[a-z]*\n(.*?)```", s, re.S):
        out += [ln for ln in block.splitlines() if ln.strip() and not ln.strip().startswith("#")]
    for span in re.findall(r"`([^`\n]+)`", re.sub(r"```.*?```", "", s, flags=re.S)):
        if COMMAND.match(span):
            out.append(span)
    return out


class NoUrlInAnyCommand(unittest.TestCase):
    def test_AF_13_no_runbook_command_contains_http(self):
        cmds = commands(procedure())
        self.assertGreater(len(cmds), 100, "the extraction found the runbook's commands")
        bad = [c for c in cmds if "http" in c.lower()]
        self.assertEqual(bad, [], "a runbook command carries a URL (AF-13: --rpc-url arc, the URL in the environment)")

    def test_AF_13_every_rpc_flag_names_an_alias(self):
        flags = re.findall(r"--rpc-url(?:-2)?[ =]+(\S+)", procedure())
        self.assertGreater(len(flags), 20)
        # a flag list such as `bundle [--rpc-url --safe-nonce]` names no value
        bad = sorted({f for f in flags if not f.startswith("--") and f.strip("`\"');,.") not in ("arc", "arc2")})
        self.assertEqual(bad, [], "an --rpc-url that is not the arc / arc2 alias")

    def test_AF_13_the_shell_setup_keeps_the_urls_out_of_argv(self):
        s = procedure()
        self.assertIn("read -rs ARC_RPC_URL && export ARC_RPC_URL", s)
        self.assertIn('export FOUNDRY_CONFIG="$PWD/contracts-portal9/foundry.toml"', s)


# The EURC dev-lock canary's opening buy in the committed rehearsal batch (`openingBuyQuote`; run A6 regenerated the
# .anvil set at 45f3f996's build, 2026-10-19; it was 44,435,065 before; run A12's 44,421,737; run A17's regeneration,
# EURC on its v3 pool alone: 44,412,854).
EURC_OPENING = 44412854


class CanaryRebuild(unittest.TestCase):
    """AF-12: runbook §6.3's script on the committed rehearsal batches (the same calls a mainnet batch has)."""

    @classmethod
    def setUpClass(cls):
        s = text()
        i = s.index("### 6.3 ")
        block = re.search(r"```python\n(.*?)```", s[i:], re.S).group(1)
        cls.d = tempfile.mkdtemp(prefix="af12-")
        cls.script = os.path.join(cls.d, "rebuild-canary.py")
        with open(cls.script, "w") as f:
            f.write(block)

    def run_script(self, name, **new):
        env = dict(os.environ, B=os.path.join(DEPLOY, f"portal9-safe-bundle-canary-{name}.anvil.json"))
        for k in ("NEW", "NEW_MAX", "NEW_NEEDS", "NEW_DEADLINE"):
            env.pop(k, None)
        env.update({k: str(v) for k, v in new.items()})
        p = subprocess.run([sys.executable, self.script], cwd=REPO, env=env, capture_output=True, text=True, timeout=60)
        return p.returncode, p.stdout + p.stderr

    def fields(self, out):
        return dict(re.findall(r"(\w+)=(\S+)", out.splitlines()[0]))

    def words(self, path):
        with open(path) as f:
            tx = json.load(f)["transactions"]
        return [[t["data"][10 + 64 * i:74 + 64 * i] for i in range((len(t["data"]) - 10) // 64)] for t in tx]

    def rebuild(self, name, new_max, **extra):
        out_path = os.path.join(self.d, f"{name}.rebuilt.json")
        code, out = self.run_script(name, NEW=out_path, NEW_MAX=new_max, **extra)
        self.assertEqual(code, 0, out)
        old = self.words(os.path.join(DEPLOY, f"portal9-safe-bundle-canary-{name}.anvil.json"))
        new = self.words(out_path)
        changed = [(i, j) for i, (a, b) in enumerate(zip(old, new)) for j, (x, y) in enumerate(zip(a, b)) if x != y]
        with open(out_path) as f:
            meta = json.load(f)["meta"]
        return changed, new, meta

    def test_AF_12_reads_the_current_launch_and_the_dev_lock(self):
        code, out = self.run_script("USDC")
        self.assertEqual(code, 0, out)
        f = self.fields(out)
        self.assertEqual(set(f), {"QUOTE", "OLD_MAX", "TERMS", "DEADLINE"})
        code, out = self.run_script("EURC")
        self.assertEqual(code, 0, out)  # the pre-AF-12 script stopped here: approve = maxSeedQuote + openingBuyQuote
        f = self.fields(out)
        self.assertEqual(int(f["OPENING"]), EURC_OPENING)
        self.assertGreater(int(f["MIN_OUT"]), 0)
        code, out = self.run_script("bUSDC-EURC")
        self.assertEqual(code, 0, out)
        self.assertEqual(len(self.fields(out)["OLD_NEEDS"].split(",")), 2)

    def test_AF_12_a_rebuild_changes_exactly_the_price_words(self):
        changed, new, _ = self.rebuild("USDC", 10_000)
        self.assertEqual(changed, [(0, 1), (2, 22)])  # approve(Portal) amount, launch.maxSeedQuote
        self.assertEqual(int(new[2][22], 16), 10_000)
        changed, new, meta = self.rebuild("EURC", 9_999, NEW_DEADLINE=2_000_000_000)
        self.assertEqual(changed, [(0, 1), (2, 22), (2, 24)])
        self.assertEqual(int(new[0][1], 16), 9_999 + EURC_OPENING, "EURC: approve = NEW_MAX + the opening buy")
        self.assertTrue(meta["name"].endswith("(rebuilt, runbook 6.3)"))
        changed, new, _ = self.rebuild("bUSDC-EURC", 10 ** 18, NEW_NEEDS="500000,444217")
        self.assertEqual(sorted({i for i, _ in changed}), [0, 1, 2, 3, 5])  # 2 constituent approves, mint, approve, launch
        code, out = self.run_script("USDC", NEW=os.path.join(self.d, "x.json"), NEW_MAX=1, NEW_NEEDS="1")
        self.assertNotEqual(code, 0)
        self.assertIn("basket canary only", out)

    def test_AF_111_new_words_are_bounded_and_the_deadline_is_future(self):
        """AF-111 (R3): the rebuild refuses NEW_MAX or a NEW_NEEDS amount outside (0, 2**256) (zero, negative or too
        wide: `format(v, "064x")` would write a longer word or a minus sign and shift every word after it), and a
        NEW_DEADLINE that is not in the future; nothing is written."""
        out_path = os.path.join(self.d, "af111.json")
        bad = [("USDC", {"NEW_MAX": 0}, "NEW_MAX must be"), ("USDC", {"NEW_MAX": -5}, "NEW_MAX must be"),
               ("USDC", {"NEW_MAX": 2 ** 256}, "NEW_MAX must be"),
               ("EURC", {"NEW_MAX": 2 ** 256 - EURC_OPENING}, "NEW_MAX must be"),  # NEW_MAX + the opening buy overflows
               ("bUSDC-EURC", {"NEW_MAX": 10 ** 18, "NEW_NEEDS": "500000,0"}, "NEW_NEEDS amount"),
               ("bUSDC-EURC", {"NEW_MAX": 10 ** 18, "NEW_NEEDS": f"500000,{2 ** 256}"}, "NEW_NEEDS amount"),
               ("bUSDC-EURC", {"NEW_MAX": 10 ** 18, "NEW_NEEDS": "-1,444217"}, "NEW_NEEDS amount"),
               ("USDC", {"NEW_MAX": 10_000, "NEW_DEADLINE": int(time.time()) - 60}, "NEW_DEADLINE must be"),
               ("USDC", {"NEW_MAX": 10_000, "NEW_DEADLINE": 0}, "NEW_DEADLINE must be")]
        for name, new, msg in bad:
            if os.path.exists(out_path):
                os.remove(out_path)
            code, out = self.run_script(name, NEW=out_path, **new)
            self.assertNotEqual(code, 0, (name, new, out))
            self.assertIn(msg, out, (name, new))
            self.assertFalse(os.path.exists(out_path), "nothing written")
        # The largest valid words pass: 2**256 - 1 and a deadline a minute ahead.
        changed, new, _ = self.rebuild("USDC", 2 ** 256 - 1, NEW_DEADLINE=int(time.time()) + 60)
        self.assertEqual(int(new[2][22], 16), 2 ** 256 - 1)


class R8T11AddonCommandsRun(unittest.TestCase):
    """Round 8 (T11; Andrew: "four §6.8 commands cannot run as written"): every command of §6.8 is parsed by its own tool's
    argument parser (placeholders filled; nothing runs past the parse, nothing reads the chain), and the rules a parser
    cannot see hold: a verify_batch.py or eventscan.py line with a temp config names the canary manifest, every `bundle`
    writes a file, and an op that reads the chain passes --rpc-url."""

    PLACEHOLDERS = (("(--ledger | --trezor | --account NAME)", "--ledger"), ("<nonce() now>", "15"), ("--nonce N", "--nonce 15"),
                    ("<stage A's block>", "1"), ("<now>", "2"), ("<n>", "1"), ("<the Safe UI's JSON>", "S.json"))

    def section(self):
        s = text()
        i = s.index("### 6.8 Adding a v4 quote")
        return s[i:s.index("\n## 7. ", i)]

    def commands(self):
        sec = self.section()
        out = []
        for b in re.findall(r"```[a-z]*\n(.*?)```", sec, re.S):
            out += [ln.split("  #")[0].strip() for ln in b.splitlines() if ln.strip() and not ln.strip().startswith("#")]
        for span in re.findall(r"`([^`\n]+)`", re.sub(r"```.*?```", "", sec, flags=re.S)):
            if re.match(r"^(python3 tools/|tools/portal9|[a-z_]+\.py (bundle|check|evidence|post-check) )", span) \
                    and "…" not in span and span.split()[-1] not in ("bundle", "addon-deploy"):
                out.append(span)
        return out

    def fill(self, cmd):
        for a, b in self.PLACEHOLDERS:
            cmd = cmd.replace(a, b)
        cmd = re.sub(r"<[^>]+>", "0x" + "11" * 20, cmd)
        argv = cmd.split()
        if argv[0] == "python3":
            argv = argv[1:]
        if not argv[0].startswith("tools/"):
            argv[0] = "tools/deploy-config/" + argv[0]
        return argv

    def parse(self, argv):
        """argv's tool, its main() run until its parser returns: Parsed(namespace), or SystemExit from the parser."""
        import argparse
        import importlib.machinery
        import importlib.util

        class Parsed(Exception):
            pass
        real = argparse.ArgumentParser.parse_args

        def stop(self, args=None, namespace=None):
            raise Parsed(real(self, args, namespace))
        path = os.path.join(REPO, argv[0])
        name = "r8_" + re.sub(r"\W", "_", argv[0])
        ld = importlib.machinery.SourceFileLoader(name, path)
        mod = importlib.util.module_from_spec(importlib.util.spec_from_loader(name, ld))
        saved_argv, saved_env = sys.argv, dict(os.environ)
        os.environ.setdefault("ARC_RPC_URL", "https://rpc.mainnet.arc.io")
        sys.argv = argv
        argparse.ArgumentParser.parse_args = stop
        try:
            sys.path.insert(0, HERE)
            ld.exec_module(mod)
            import io as _io
            import contextlib as _cl
            with _cl.redirect_stderr(_io.StringIO()), _cl.redirect_stdout(_io.StringIO()):
                if argv[0].endswith("measure.py"):
                    mod.recorded_main(argv[1:])
                elif argv[0].endswith((".py",)):
                    mod.main(argv[1:])
                else:
                    mod.main() if "argv" not in mod.main.__code__.co_varnames else mod.main(argv[1:])
        except Parsed as e:
            return e.args[0]
        finally:
            argparse.ArgumentParser.parse_args = real
            sys.argv = saved_argv
            os.environ.clear()
            os.environ.update(saved_env)
        self.fail(f"{argv[0]} ran past its parser")

    def test_R8_T11_every_68_command_parses(self):
        cmds = self.commands()
        self.assertGreaterEqual(len(cmds), 24, cmds)
        for cmd in cmds:
            argv = self.fill(cmd)
            if argv[0].startswith("tools/portal9-addon-deploy"):
                continue  # predict reads no flag beyond --production (its parser is checked by its own tests)
            try:
                ns = self.parse(argv)
            except SystemExit as e:
                self.fail(f"§6.8 command does not parse ({e.code}): {cmd}")
            self.assertIsNotNone(ns, cmd)

    def test_R8_T11_the_rules_a_parser_cannot_see(self):
        for cmd in self.commands():
            if ("verify_batch.py" in cmd or "eventscan.py" in cmd) and "--config C" in cmd:
                self.assertIn("--canary-manifest docs/portal9/deploy/portal9-canary-manifest.json", cmd, cmd)
            if " bundle " in f" {cmd} " and cmd.split()[0].endswith(".py") or "addon_batch.py bundle" in cmd:
                self.assertIn("--out ", cmd, cmd)
            if re.search(r"--op (set-price|add-feed) ", cmd):
                self.assertIn("--rpc-url arc", cmd, cmd)


if __name__ == "__main__":
    unittest.main()


class R4PricePoolsSignature(unittest.TestCase):
    """Run A21 (R4, Andrew's round 7): runbook §6.4 step 3 read `pricePools(address)` with its struct fields in the wrong
    order. Every `pricePools(address)(...)` signature in the runbook must be the view's ABI output, read from the
    build (QuoteRegistry.pricePools returns PricePool[] and the band; PricePoolSpec is setPricePools' input)."""

    def abi_output(self):
        art = os.path.join(REPO, "contracts-portal9", "out", "ArgusV6QuoteRegistry.sol", "ArgusV6QuoteRegistry.json")
        if not os.path.exists(art):
            self.skipTest("no build (cd contracts-portal9 && forge build)")
        with open(art) as f:
            fn = next(x for x in json.load(f)["abi"] if x.get("name") == "pricePools")

        def canon(i):
            t = i["type"]
            return "(" + ",".join(canon(c) for c in i["components"]) + ")" + t[5:] if t.startswith("tuple") else t
        return "(" + ",".join(canon(o) for o in fn["outputs"]) + ")"

    def test_R4_every_pricePools_signature_is_the_views_abi(self):
        want = self.abi_output()
        self.assertEqual(want, "((address,bool,bytes32,address,bytes32,bool,uint8,uint32,uint128)[],uint16)")
        sigs = re.findall(r'"pricePools\(address\)(\(.*?\)\[\],uint16\))"', procedure())
        self.assertGreaterEqual(len(sigs), 2)
        self.assertEqual(sorted(set(sigs)), [want])
        self.assertNotIn("(bytes32,address,address,bytes32,uint32,uint128,bool,bool,uint8)", procedure())

    def test_R4_a_round_trip_through_the_runbook_signature(self):
        """An encoded PricePool[] and band decode through the runbook's type string field by field (the minimal ABI
        codec, as cast abi-decode would; §9 (A21) records the cast call on the rehearsal fork)."""
        want = self.abi_output()
        sys.path.insert(0, os.path.join(REPO, "tools", "portal9-eventscan"))
        import abi as codec
        types = re.findall(r"[a-z0-9]+", want[2:want.index(")")])
        tree = [("array", ("tuple", [(f"f{i}", ("elem", t)) for i, t in enumerate(types)]), None), ("elem", "uint16")]
        entry = {"f0": "0x" + "0e" * 20, "f1": False, "f2": "0x" + b"AERO_LITE_TWAP".hex().ljust(64, "0"),
                 "f3": "0x" + "ad" * 20, "f4": "0x" + "00" * 32, "f5": True, "f6": 6, "f7": 960, "f8": 123456789}
        raw = codec.encode(tree, [[entry], 0])
        pools, band = codec.decode(tree, raw)
        got = {k: ("0x" + bytes(v).hex() if isinstance(v, (bytes, bytearray)) else v) for k, v in pools[0].items()}
        self.assertEqual({k: (v.lower() if isinstance(v, str) else v) for k, v in got.items()},
                         {k: (v.lower() if isinstance(v, str) else v) for k, v in entry.items()})
        self.assertEqual(band, 0)
        self.assertEqual(types, ["address", "bool", "bytes32", "address", "bytes32", "bool", "uint8", "uint32", "uint128"])
