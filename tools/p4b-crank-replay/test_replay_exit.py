"""replay_v213.py's exit status (10-08 implementation review, item 6): a FAILed skip ceiling exits non-zero.

Offline, stdlib only, no Portal 8 logs: `load`, `replay` and `keeper_sim` are replaced by stubs that return the counts
each case needs, so the ceiling's three limits (all skips <= 12%, DUST + RATE + BUCKET <= 1%, launches with a wait
over 10 minutes <= 5% of launches with lane income) are each failed alone.

    python3 -m unittest discover -s tools/p4b-crank-replay -p 'test_*.py'
"""
import ast
import contextlib
import io
import os
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(HERE, "replay_v213.py")


def load_tool():
    loader = SourceFileLoader("replay_v213", TOOL)
    mod = module_from_spec(spec_from_loader("replay_v213", loader))
    loader.exec_module(mod)
    return mod


rp = load_tool()
TEN_MIN_BLOCKS = int(10 * 60 / rp.BLOCK_S) + 1  # the first wait longer than 10 minutes


def replay_result(skips):
    """`replay`'s result for 1,000 cranks with the given skip counts per reason."""
    return {"n": 1_000, "launches": 100, "unpriced": 0, "by_group": {"BUY": 600, "LIQ": 400},
            "skip": {k: skips.get(k, 0) for k in rp.REASONS},
            "exec_group": {"BUY": 500, "LIQ": 300},
            "skip_group": {(g, k): 0 for g in ("BUY", "LIQ") for k in rp.REASONS},
            "bucket_skips_by_tax": {}}


def sim_result(slow_launches):
    """`keeper_sim`'s result: 100 launches with lane income, `slow_launches` of them with a wait over 10 minutes."""
    waits = [(TEN_MIN_BLOCKS, "0x%040x" % i, "BUY") for i in range(slow_launches)] + [(10, "0x" + "f" * 40, "LIQ")]
    return {"launches": 100, "slowed": slow_launches, "execs": {"BUY": 1, "LIQ": 1},
            "bucket_bound_calls": {"BUY": 0, "LIQ": 0}, "starved": {"BUY": 0, "LIQ": 0},
            "longest": max(waits), "waits": waits}


class ExitStatus(unittest.TestCase):
    def run_main(self, skips, slow_launches, sim=True):
        saved = (rp.load, rp.replay, rp.keeper_sim)
        rp.load = lambda datadir, pin=None: (None,) * 7
        rp.replay = lambda *a: replay_result(skips)
        rp.keeper_sim = lambda *a: sim_result(slow_launches)
        out = io.StringIO()
        try:
            with contextlib.redirect_stdout(out):
                code = rp.main(["unused-datadir"] + (["--sim"] if sim else []))
        finally:
            rp.load, rp.replay, rp.keeper_sim = saved
        return code, out.getvalue()

    def test_item6_a_passing_ceiling_exits_zero(self):
        code, out = self.run_main({"ROOM": 100, "DUST": 10}, 5)  # 11.0%, 1.0%, 5.0%: each limit met exactly
        self.assertIn("| PASS", out)
        self.assertEqual(code, 0)

    def test_item6_all_skips_over_12_percent_exits_one(self):
        code, out = self.run_main({"ROOM": 121}, 0)  # 12.1%
        self.assertIn("| FAIL", out)
        self.assertEqual(code, 1)

    def test_item6_dust_rate_bucket_over_1_percent_exits_one(self):
        for reason in ("DUST", "RATE", "BUCKET"):
            code, out = self.run_main({reason: 11}, 0)  # 1.1%
            self.assertIn("| FAIL", out, reason)
            self.assertEqual(code, 1, reason)

    def test_item6_slow_launches_over_5_percent_exits_one(self):
        code, out = self.run_main({}, 6)  # 6 of 100 launches wait more than 10 minutes
        self.assertIn("| FAIL", out)
        self.assertEqual(code, 1)

    def test_item6_without_sim_there_is_no_ceiling_and_the_exit_is_zero(self):
        code, out = self.run_main({"ROOM": 900}, 50, sim=False)
        self.assertNotIn("CEILING|", out)
        self.assertEqual(code, 0)

    def test_item6_the_script_exits_with_mains_status(self):
        """The `__main__` guard passes main()'s return value to sys.exit (a bare `main()` would always exit 0)."""
        tree = ast.parse(open(TOOL).read())
        guards = [n for n in tree.body if isinstance(n, ast.If) and "__main__" in ast.unparse(n.test)]
        self.assertEqual(len(guards), 1)
        self.assertEqual([ast.unparse(s) for s in guards[0].body], ["sys.exit(main())"])


if __name__ == "__main__":
    unittest.main()
