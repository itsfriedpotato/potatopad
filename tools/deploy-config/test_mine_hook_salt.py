"""AF-101 (J11; spec v2.32 R-CR-1b): `tools/mine-hook-salt` resolves the creator plain `launch` keys the predicted
addresses on, as the Portal does: the launcher for an EOA or an IDENTITY launch, the payout wallet for a contract
launcher's WALLET launch, and a refusal for a contract launcher's SPLIT launch or zero wallet."""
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
Z = "0x" + "00" * 20


class AF101CreatorOfRecord(unittest.TestCase):
    def test_eoa_launcher_is_the_creator(self):
        for mode in ("WALLET", "SPLIT", "IDENTITY"):
            self.assertEqual(mhs.creator_of_record(L, False, mode, W), L)

    def test_contract_launcher_wallet_launch_names_the_payout_wallet(self):
        self.assertEqual(mhs.creator_of_record(L, True, "WALLET", W), W)
        self.assertEqual(mhs.creator_of_record(L, True, "wallet", W), W)

    def test_contract_launcher_identity_launch_keeps_the_launcher(self):
        self.assertEqual(mhs.creator_of_record(L, True, "IDENTITY"), L)

    def test_contract_launcher_split_or_zero_wallet_refused(self):
        for mode, wallet in (("SPLIT", None), ("SPLIT", W), ("WALLET", None), ("WALLET", Z)):
            with self.assertRaisesRegex(ValueError, "ContractLauncherWithoutWallet"):
                mhs.creator_of_record(L, True, mode, wallet)

    def test_bad_mode_refused(self):
        with self.assertRaises(ValueError):
            mhs.creator_of_record(L, False, "LOCK")

    def test_cli_refuses_creator_with_launcher_and_split_contract_launch(self):
        cases = [
            ["--creator", L, "--launcher", L, "--payout-mode", "WALLET"],
            ["--launcher", L, "--contract-launcher", "--payout-mode", "SPLIT"],
            ["--contract-launcher", "--payout-mode", "WALLET", "--payout-wallet", W],
        ]
        for argv in cases:
            old = sys.argv
            sys.argv = ["mine-hook-salt"] + argv
            try:
                with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as cm:
                    mhs.main()
                self.assertIn("mine-hook-salt:", str(cm.exception.code))
            finally:
                sys.argv = old


if __name__ == "__main__":
    unittest.main()
