"""tools/check-reqs: what counts as a citation (M, 2026-10-12, the 10-08 review's "check-reqs counts any text mention").

A requirement is cited only in a test function's name or in the comment block immediately above that test function
(no blank line between). A mention anywhere else in a test file no longer counts. Stdlib only, offline.
"""
import importlib.machinery
import os
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
cr = importlib.machinery.SourceFileLoader("check_reqs", os.path.join(HERE, "..", "check-reqs")).load_module()


def cites(src):
    return cr.file_citations(src)


class Counts(unittest.TestCase):
    def test_a_test_function_name_cites(self):
        self.assertEqual(cites("contract T {\n    function test_R_POR_8_isReserved() public {}\n}\n"), {"R-POR-8"})

    def test_fuzz_and_invariant_names_cite(self):
        src = "function testFuzz_R_HOOK_2b_x(uint256 a) public {}\nfunction invariant_R_ESC_1() public {}\n"
        self.assertEqual(cites(src), {"R-HOOK-2b", "R-ESC-1"})

    def test_the_adjacent_comment_block_cites(self):
        src = ("contract T {\n"
               "    /// @notice R-VV-3: the vault refuses a second lock.\n"
               "    /// Also R-POR-8 (reserved).\n"
               "    function test_secondLockRefused() public {}\n"
               "}\n")
        self.assertEqual(cites(src), {"R-VV-3", "R-POR-8"})

    def test_a_block_comment_directly_above_cites(self):
        src = "/**\n * R-CR-2: the bind.\n */\nfunction test_bind() public {}\n"
        self.assertEqual(cites(src), {"R-CR-2"})

    def test_a_forge_config_line_in_the_block_keeps_it_adjacent(self):
        src = "// R-ESC-9\n/// forge-config: default.fuzz.runs = 1000\nfunction testFuzz_x(uint256) public {}\n"
        self.assertEqual(cites(src), {"R-ESC-9"})

    def test_exact_matching_is_kept(self):
        self.assertEqual(cites("function test_R_HOOK_2b() public {}\n"), {"R-HOOK-2b"})
        self.assertEqual(cites("function test_R_HOOK_2_x() public {}\n"), {"R-HOOK-2"})


class StrayMentionsDoNotCount(unittest.TestCase):
    def test_a_mention_in_the_function_body(self):
        src = "function test_x() public {\n    // R-POR-8: checked here\n    assertTrue(true, \"R-POR-9\");\n}\n"
        self.assertEqual(cites(src), set())

    def test_a_comment_a_blank_line_away(self):
        src = "/// R-POR-8\n\nfunction test_x() public {}\n"
        self.assertEqual(cites(src), set())

    def test_the_contract_header(self):
        src = "/// @title R-POR-8 suite\ncontract T {\n    function test_x() public {}\n}\n"
        self.assertEqual(cites(src), set())

    def test_a_comment_above_a_helper_or_setup(self):
        src = "/// R-POR-8\nfunction _launch() internal {}\n/// R-CR-2\nfunction setUp() public {}\n"
        self.assertEqual(cites(src), set())

    def test_a_block_cut_by_code(self):
        src = "/// R-POR-8\nuint256 constant X = 1;\nfunction test_x() public {}\n"
        self.assertEqual(cites(src), set())

    def test_the_previous_functions_closing_brace_ends_the_block(self):
        src = "function test_a() public {\n    // R-POR-8\n}\nfunction test_b() public {}\n"
        self.assertEqual(cites(src), set())


class OverATree(unittest.TestCase):
    def test_only_t_sol_files_and_only_citing_text(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, "p1"))
            with open(os.path.join(d, "p1", "A.t.sol"), "w") as f:
                f.write("/// R-POR-8\nfunction test_a() public {}\n// R-CR-2 stray\nfunction _h() internal {}\n")
            with open(os.path.join(d, "p1", "Helper.sol"), "w") as f:
                f.write("/// R-CR-3\nfunction test_inAHelperFile() public {}\n")
            got = cr.citations([d])
        self.assertEqual(set(got), {"R-POR-8"})


if __name__ == "__main__":
    unittest.main()
