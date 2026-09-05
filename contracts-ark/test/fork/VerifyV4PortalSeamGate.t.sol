// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4Portal} from "../../src/ArgusV4Portal.sol";
import {ArcV4} from "../utils/ArcV4.sol";
import {
    AuditSeamBase,
    BaseLaunchToken,
    BlocksDeadAddressToken,
    FeeOnTransferToken,
    HiddenPremintToken,
    MaxWalletToken,
    NoReturnDataToken,
    RebaseToken,
    SixDecimalToken
} from "./AuditV4PortalTokenSeam.t.sol";

/*//////////////////////////////////////////////////////////////////////////
        THE AUDIT'S COMPATIBILITY MATRIX, TURNED INTO A GATE

    `V4_PORTAL_REMEDIATION.md` 1.5(a) counts SEVEN audit-owned tests whose
    failure is swallowed by a low-level `.call` and only logged - S3, S4, S5,
    S6, S7, S8, S10 - and says "if those seven are ever cited as a regression
    gate, they are not one". Reproduced here: all seven contain zero
    assertions of any kind. It then leaves them as they are, on the grounds
    that they are the auditor's instruments.

    THE PROBLEM WITH LEAVING THEM IS NOT HYPOTHETICAL, AND THE REMEDIATION
    NAMES HALF OF IT. `test_S8` still passes while its own log now reads
    `hiddenPremint: REVERT 0xb077f844` - the opposite of the test's own name.
    The other half is that FOUR of those rows - fee-on-transfer, rebase,
    max-wallet and blocks-DEAD - are the SOLE evidence for a load-bearing
    sentence in the audit's verdict: "every hostile shape fails LOUDLY and
    ATOMICALLY. There is no silent-success class here." A conclusion resting
    on four tests that cannot go red has to be re-established, not re-cited.

    This contract re-establishes it. Same mocks, same base, same pin - the
    audit's instruments, unmodified and imported rather than copied - but the
    outcome of every row is ASSERTED, against the exact revert selector, and
    the row that changed is asserted at its NEW value so it can never go stale
    silently again. The positive control launches in the same suite.
//////////////////////////////////////////////////////////////////////////*/
contract VerifyV4PortalSeamGateTest is AuditSeamBase {
    bytes4 private constant CURRENCY_NOT_SETTLED = 0x5212cba1; // v4-core
    bytes4 private constant DEAD_BLOCKED = 0x6a6de555; // BlocksDeadAddressToken
    bytes4 private constant SUPPLY_NOT_ANCHORED = 0xb077f844; // ArgusV4Portal

    function setUp() public {
        _fork();
    }

    function _run(address impl, uint256 sup) private returns (bool ok, bytes memory ret, address token) {
        return _tryLaunch(_portalFor(impl), true, sup);
    }

    function _sel(bytes memory ret) private pure returns (bytes4) {
        return ret.length >= 4 ? bytes4(ret) : bytes4(0);
    }

    function _errString(bytes memory ret) private pure returns (string memory) {
        require(_sel(ret) == 0x08c379a0, "not Error(string)");
        bytes memory body = new bytes(ret.length - 4);
        for (uint256 i = 4; i < ret.length; ++i) {
            body[i - 4] = ret[i];
        }
        return abi.decode(body, (string));
    }

    /// @notice POSITIVE CONTROL. Without it every refusal below is also
    ///         satisfied by a mock that cannot launch at all.
    function test_W0_control_theAuditsOwnBaseTokenLaunches() public {
        (bool ok,, address t) = _run(address(new BaseLaunchToken()), SUPPLY);
        assertTrue(ok, "CONTROL FAILED: the audit's honest base token does not launch");
        assertEq(IERC20(t).balanceOf(ArcV4.POOL_MANAGER), 999_999_999_999_999_999_745_830_432);
    }

    /// @notice A4 of the audit's matrix - fee on transfer. ASSERTED.
    function test_W1_feeOnTransferIsRefusedByV4sOwnSettleAccounting() public {
        (bool ok, bytes memory r,) = _run(address(new FeeOnTransferToken()), SUPPLY);
        assertFalse(ok, "a fee-on-transfer token must not launch");
        assertEq(_sel(r), CURRENCY_NOT_SETTLED, "refused, but not by v4's settle accounting");
        assertEq(r.length, 4, "CurrencyNotSettled carries no arguments");
    }

    /// @notice A5 - a rebasing balanceOf. ASSERTED.
    function test_W2_aRebasingTokenIsRefused() public {
        (bool ok, bytes memory r,) = _run(address(new RebaseToken()), SUPPLY);
        assertFalse(ok, "a rebasing token must not launch");
        assertEq(_sel(r), CURRENCY_NOT_SETTLED, "refused, but not by v4's settle accounting");
    }

    /// @notice A6 - a max-wallet cap the venue would breach. ASSERTED.
    function test_W3_aMaxWalletCapIsRefusedAtPermit2() public {
        (bool ok, bytes memory r,) = _run(address(new MaxWalletToken()), SUPPLY);
        assertFalse(ok, "a max-wallet token must not launch");
        assertEq(_errString(r), "TRANSFER_FROM_FAILED", "refused, but not at Permit2");
    }

    /// @notice A10 - a token that blocks the residue burn. ASSERTED.
    function test_W4_aTokenThatBlocksTheResidueBurnIsRefusedWithItsOwnError() public {
        (bool ok, bytes memory r,) = _run(address(new BlocksDeadAddressToken()), SUPPLY);
        assertFalse(ok, "a token that blocks the DEAD transfer must not launch");
        assertEq(_sel(r), DEAD_BLOCKED, "refused, but not by the token's own error");
    }

    /// @notice A3 - the USDT shape. A COMPATIBILITY claim, so it is asserted
    ///         positively: this one must keep launching.
    function test_W5_aNoReturnDataTokenStillLaunches() public {
        (bool ok,,) = _run(address(new NoReturnDataToken()), SUPPLY);
        assertTrue(ok, "the USDT shape must keep launching - this is a compatibility guarantee");
    }

    /// @notice A7 - six decimals, and the number the audit published with it.
    function test_W6_sixDecimalsLaunchesAtTheFdvTheAuditPublished() public {
        ArgusV4Portal p = _portalFor(address(new SixDecimalToken()));
        (bool ok,, address t) = _tryLaunch(p, true, 1e15);
        assertTrue(ok, "a six-decimal token must launch");
        assertEq(p.launchFdv(t), 2_499_661_980, "the six-decimal launchFdv moved");
    }

    /// @notice THE ROW THAT CHANGED. The audit published this as LAUNCHES at
    ///         909 bps; against the fixed Portal it is refused. `test_S8` still
    ///         passes either way. This asserts the CURRENT truth, so the next
    ///         change to it is a failure rather than a log line nobody reads.
    function test_W7_theHiddenPremintRowIsNowARefusalAndItIsAsserted() public {
        (bool ok, bytes memory r,) = _run(address(new HiddenPremintToken()), SUPPLY);
        assertFalse(ok, "the hidden premint must be refused now that the anchor exists");
        assertEq(_sel(r), SUPPLY_NOT_ANCHORED, "refused, but not by SupplyNotAnchored");
    }
}
