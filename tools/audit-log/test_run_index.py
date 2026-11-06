"""The audit runner must never turn empty or skipped execution into evidence."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('runner', Path(__file__).with_name('run_index.py'))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class EvidenceParsing(unittest.TestCase):
    def test_zero_test_success_is_not_execution(self):
        self.assertEqual(runner.executed_count('No tests found in project!\n'), 0)

    def test_summary_cannot_inflate_count(self):
        output = '[PASS] test_example() (gas: 42)\nSuite result: ok. 1 passed; 0 failed\n'
        self.assertEqual(runner.executed_count(output), 1)

    def test_failure_still_counts_selected_test(self):
        self.assertEqual(runner.executed_count('[FAIL: assertion failed] test_bad() (gas: 1)\n'), 1)

    def test_failure_recap_does_not_double_count(self):
        line = "[FAIL: assertion failed] test_bad() (gas: 1)\n"
        self.assertEqual(runner.executed_count(line + "\nFailing tests:\n" + line), 1)

    def test_skip_reason_is_not_hidden(self):
        self.assertEqual(runner.executed_count("[SKIP: disabled] test_skip()\n"), 1)

    def test_duplicate_commands_retain_all_row_provenance(self):
        row = "| V-A-01 | `test/x.t.sol::test_x` | regression | `forge test --match-test '^test_x\\('` | base | head |\n"
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'index.md'
            p.write_text(row + row)
            parsed = runner.commands(p, 'V-A-01')
        self.assertEqual(len(parsed), 1)
        self.assertEqual(len(parsed[0]['rows']), 2)

    def test_arbitrary_command_is_refused(self):
        with self.assertRaises(ValueError):
            runner.invocation('bash anything.sh')

    def test_pipe_alternation_is_not_a_table_column(self):
        row = "| V-A-01 | `test/x.t.sol::test_x` | regression | `forge test --match-test 'test_(x|y)'` | base | head |\n"
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'index.md'
            p.write_text(row)
            parsed = runner.commands(p, 'V-A-01')
        self.assertEqual(parsed[0]['command'], "forge test --match-test 'test_(x|y)'")

    def test_malformed_selected_row_refuses_partial_selection(self):
        valid = "| V-A-01 | `test/x.t.sol::test_x` | regression | `forge test --match-test test_x` | base | head |\n"
        for broken in [valid.replace('test_x` | base', 'test_x | base'),
                       valid.replace('`forge test --match-test test_x`', 'forge test --match-test test_x')]:
            with self.subTest(row=broken), tempfile.TemporaryDirectory() as d:
                p = Path(d) / 'index.md'
                p.write_text(valid + broken)
                with self.assertRaises(ValueError):
                    runner.commands(p, 'V-A-01')

    def test_existing_evidence_is_preserved(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            evidence = p / 'results.json'
            evidence.write_text('original evidence')
            with self.assertRaises(ValueError):
                runner.prepare_output(p)
            self.assertEqual(evidence.read_text(), 'original evidence')

    def test_empty_output_directory_is_usable(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'fresh'
            runner.prepare_output(p)
            self.assertTrue(p.is_dir())


if __name__ == '__main__':
    unittest.main()
