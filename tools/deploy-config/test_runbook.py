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


if __name__ == "__main__":
    unittest.main()
