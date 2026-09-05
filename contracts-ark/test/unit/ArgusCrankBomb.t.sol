// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {IArgusDividendTracker} from "../../src/interfaces/IArgusDividendTracker.sol";

/// @dev The token's seat: the only address allowed to move shares.
contract ShareCaller {
    address public mainPool;
    uint256 public totalSupply = 1_000_000_000e18;

    function pushShare(address tracker, address user, uint256 balance) external {
        IArgusDividendTracker(tracker).setShare(user, balance);
    }
}

/// @dev The attack, in eleven lines.
///
///      A holder that reverts with a very large return payload. The 30k stipend
///      bounds what THIS contract may spend, and copying ~3,000 words of revert
///      data costs about 26.6k, so it fits inside the stipend comfortably. The
///      cost lands on the CALLER: under the old high-level `.call`, the tracker
///      allocated fresh memory for return data it then discarded, never rewound
///      the free-memory pointer between holders in a batch, and paid `n^2/512`
///      for the total.
///
///      Nothing here is exotic. It is the cheapest contract in this file.
contract ReturnDataBomb {
    receive() external payable {
        assembly {
            // ~96KB of revert payload. The size is what matters, not the bytes:
            // `revert` returns whatever region is named, and memory a contract
            // has never written is zeroes it still pays to expand into.
            revert(0, 98304)
        }
    }
}

/// @dev The control. Fails the same way and returns nothing, so the difference
///      between the two columns is the return data and nothing else.
contract QuietRejector {
    receive() external payable {
        revert();
    }
}

/// H-2: the dividend crank's gas must not grow quadratically with hostile holders.
///
/// Audit finding H-2, 2026-09-03. `_withdrawFor` used
/// `(bool ok,) = user.call{value: ..., gas: STIPEND}("")`. Solidity's high-level
/// call copies the callee's return data into memory even when the `bytes` half
/// is discarded. Forty return-data bombs took a batch from ~2.5M gas to ~33.7M,
/// past Arc's 30M block limit, so roughly forty minimal contracts costing under
/// $0.10 in total made every keeper batch permanently unmineable. No funds were
/// at risk - dividends stay individually claimable - but the automatic payout,
/// which is the product promise, stopped working, and it failed as an
/// out-of-gas rather than as an attack.
///
/// The fix discards return data at the call site. These tests are what keep it
/// discarded: reverting to the high-level form makes them fail.
contract ArgusCrankBombTest is Test {
    ArgusDividendTracker internal implementation;
    ArgusDividendTracker internal tracker;
    ShareCaller internal token;
    address internal processor = address(0xBEEF);

    function setUp() public {
        implementation = new ArgusDividendTracker();
        token = new ShareCaller();
        tracker = ArgusDividendTracker(payable(Clones.clone(address(implementation))));
        tracker.initialize(address(token), processor, 0);
    }

    function _deposit(uint256 amountNative18) internal {
        vm.deal(processor, processor.balance + amountNative18);
        vm.prank(processor);
        tracker.deposit{value: amountNative18}();
    }

    /// @dev `n` holders of the given kind, each given an equal share, then one
    ///      deposit so every one of them is owed something.
    function _fill(uint256 n, bool bomb) internal returns (address[] memory users) {
        users = new address[](n);
        for (uint256 i = 0; i < n; i++) {
            users[i] = bomb ? address(new ReturnDataBomb()) : address(new QuietRejector());
            token.pushShare(address(tracker), users[i], 1_000e18);
        }
        _deposit(10 ether);
    }

    function _gasToDistribute(uint256 n, bool bomb) internal returns (uint256 used) {
        address[] memory users = _fill(n, bomb);
        uint256 before = gasleft();
        tracker.distributeDividend(users);
        used = before - gasleft();
    }

    /// THE REGRESSION GUARD. Per-holder cost must not grow with the batch.
    ///
    /// Asserted as a RATIO between two batch sizes rather than against an
    /// absolute gas number, because an absolute figure is a hostage to every
    /// future compiler and optimiser change and would be relaxed until it meant
    /// nothing. Quadratic growth showed 490,935 gas per holder at 20 and 842,088
    /// at 40 - a ratio of 1.72. Linear cost holds the ratio at essentially 1.0.
    /// The 1.25 ceiling is far below the defect and far above the noise.
    function test_crankGasIsLinearInHostileHolders() public {
        uint256 g20 = _gasToDistribute(20, true);
        setUp();
        uint256 g40 = _gasToDistribute(40, true);

        uint256 per20 = g20 / 20;
        uint256 per40 = g40 / 40;
        emit log_named_uint("gas per holder at 20", per20);
        emit log_named_uint("gas per holder at 40", per40);

        assertLt(per40 * 100, per20 * 125, "per-holder cost grew with the batch: return data is being copied again");
    }

    /// A full 200-holder batch of bombs must fit in an Arc block.
    ///
    /// This is the finding stated as the thing that actually matters: MAX_BATCH
    /// is 200, Arc's limit is 30M, and before the fix forty bombs already
    /// exceeded it.
    function test_fullHostileBatchFitsInAnArcBlock() public {
        uint256 used = _gasToDistribute(200, true);
        emit log_named_uint("gas for 200 bombs", used);
        assertLt(used, 30_000_000, "a full hostile batch does not fit in an Arc block");
    }

    /// The bombs are the variable. Without this, the test above could pass
    /// because the payout path got cheap for some unrelated reason rather than
    /// because return data stopped being copied.
    function test_control_bombsCostWhatQuietRejectorsCost() public {
        uint256 bombs = _gasToDistribute(40, true);
        setUp();
        uint256 quiet = _gasToDistribute(40, false);
        emit log_named_uint("40 bombs", bombs);
        emit log_named_uint("40 quiet", quiet);

        assertLt(bombs * 100, quiet * 130, "return data still costs the caller");
    }

    /// SEMANTICS, unchanged by the fix and asserted separately because the gas
    /// tests above would pass a call that silently paid nobody.
    ///
    /// A failed payout must be skipped rather than reverting the batch, and the
    /// amount must be credited back so the holder can still claim it.
    function test_failedPayoutIsStillCreditedBack() public {
        address[] memory users = _fill(3, true);
        tracker.distributeDividend(users);
        for (uint256 i = 0; i < users.length; i++) {
            assertGt(tracker.withdrawableDividendOf(users[i]), 0, "a failed payout was not credited back");
        }
        assertEq(tracker.totalPaidNative18(), 0, "a failed payout was counted as paid");
    }

    /// THE ONE THAT DISCRIMINATES A WRONG ASSEMBLY CALL.
    ///
    /// `call` takes (gas, address, value, inOffset, inSize, outOffset, outSize).
    /// Transposing `value` sends nothing while still returning ok == true, which
    /// marks a holder paid and pays them nothing - the worst failure this
    /// function has, and every gas assertion above would stay green through it.
    /// So: assert the RECIPIENT'S BALANCE moved, by the exact amount.
    function test_payoutActuallyMovesTheMoney() public {
        address alice = address(0xA11CE);
        token.pushShare(address(tracker), alice, 1_000e18);
        _deposit(10 ether);

        address[] memory users = new address[](1);
        users[0] = alice;

        uint256 before = alice.balance;
        tracker.distributeDividend(users);

        // ONE WEI SHORT OF THE DEPOSIT, and that is correct rather than a
        // rounding bug to paper over: `_deposit` divides the amount by the share
        // supply into an X128 accumulator, the division truncates, and the lost
        // wei deliberately STAYS in the contract instead of being promised to
        // somebody. Asserting the exact deposit would be asserting that the
        // accumulator is exact, which it is documented not to be. So: the money
        // moved, and it moved by all but the dust.
        uint256 paid = alice.balance - before;
        assertGe(paid, 10 ether - 1, "the payout did not move the money");
        assertLe(paid, 10 ether, "the payout moved more than was deposited");
        assertEq(tracker.withdrawableDividendOf(alice), 0, "paid and still pending");
        assertEq(tracker.totalPaidNative18(), paid, "paid but not counted");
    }
}
