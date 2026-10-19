"""AF-120 (A5 finding 1; spec v2.32 R-POR-10): `tools/mine-hook-salt` keys the hook's init code on the launcher alone,
as the Portal does: the caller of `launch` (an EOA or a contract, whatever its payout wallet) or the permit signer. The
AF-101 flags that resolved a contract launcher's payout wallet as the key are refused, so a stale caller cannot mine
for a wallet's addresses. `--creator` stays as the old name of `--launcher`."""
import contextlib
import io
import os
import sys
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader

TOOL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "mine-hook-salt")
_l = SourceFileLoader("mine_hook_salt", TOOL)
mhs = module_from_spec(spec_from_loader("mine_hook_salt", _l))
_l.exec_module(mhs)

L = "0x" + "11" * 20
W = "0x" + "22" * 20


def run_main(argv):
    """Runs the CLI with `argv`; returns the SystemExit code (None when main() returned)."""
    old = sys.argv
    sys.argv = ["mine-hook-salt"] + argv
    try:
        with contextlib.redirect_stderr(io.StringIO()), contextlib.redirect_stdout(io.StringIO()):
            mhs.main()
    except SystemExit as e:
        return e.code
    finally:
        sys.argv = old
    return None


class AF120AddressKey(unittest.TestCase):
    def test_the_key_is_the_launcher(self):
        self.assertEqual(mhs.address_key(L), L)

    def test_a_bad_launcher_is_refused(self):
        for bad in (None, "", "0x12", W + "00"):
            with self.assertRaises(ValueError):
                mhs.address_key(bad)

    def test_af101_wallet_resolution_is_gone(self):
        self.assertFalse(hasattr(mhs, "creator_of_record"))

    def test_cli_refuses_the_af101_flags(self):
        for argv in (["--launcher", L, "--contract-launcher"],
                     ["--launcher", L, "--payout-mode", "WALLET", "--payout-wallet", W],
                     ["--launcher", L, "--payout-wallet", W]):
            code = run_main(argv)
            self.assertIn("AF-120", str(code))

    def test_cli_refuses_two_different_keys(self):
        self.assertIn("old name of --launcher", str(run_main(["--creator", W, "--launcher", L])))

    def test_cli_needs_a_launcher(self):
        line = ["--" + k for k in ("portal", "hook-factory", "parts-factory", "pool-manager", "position-manager",
                                   "fee-router", "lane-executor", "quote-registry")]
        argv = [x for k in line for x in (k, L)] + ["--parts-salt", "0x" + "00" * 32, "--quote", W, "--buy", "300",
                                                     "--sell", "300"]
        self.assertIn("--launcher must be", str(run_main(argv)))


if __name__ == "__main__":
    unittest.main()
