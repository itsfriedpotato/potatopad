// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {IArgusDividendTracker} from "../../src/interfaces/IArgusDividendTracker.sol";

contract ShareCaller3 {
    address public mainPool;
    uint256 public totalSupply = 1_000_000_000e18;
    function pushShare(address t, address u, uint256 b) external {
        IArgusDividendTracker(t).setShare(u, b);
    }
}

/// MEASUREMENT SUPPORT. Turns {ArgusDividendTracker-MAX_BATCH}'s "~85k gas per
/// holder, ~17M for 200" from a source comment into a number, so that the cost
/// of adding a `strandedSince` read to {_withdrawFor} can be stated as a share
/// of something measured rather than of something quoted.
contract ArgusBatchGasProbeTest is Test {
    ArgusDividendTracker internal tracker;
    ShareCaller3 internal token;
    address internal processor = address(0xBEEF);

    function setUp() public {
        token = new ShareCaller3();
        tracker = ArgusDividendTracker(payable(Clones.clone(address(new ArgusDividendTracker()))));
        tracker.initialize(address(token), processor, 0);
    }

    function test_measure_fullBatchOf200ColdHolders() public {
        address[] memory users = new address[](200);
        for (uint256 i; i < 200; ++i) {
            users[i] = address(uint160(0x100000 + i));
            token.pushShare(address(tracker), users[i], 1_000_000e18);
        }
        vm.deal(processor, 200 ether);
        vm.prank(processor);
        tracker.deposit{value: 200 ether}();

        uint256 g = gasleft();
        (uint256 paid, uint256 skipped) = tracker.distributeDividend(users);
        uint256 used = g - gasleft();

        emit log_named_uint("MEASURED distributeDividend(200) gas", used);
        emit log_named_uint("  per holder", used / 200);
        emit log_named_uint("  paid wei", paid);
        emit log_named_uint("  skipped", skipped);
        // A cold SLOAD is 2100 gas (EIP-2929). One per holder is the cheapest a
        // `strandedSince` check in _withdrawFor can be.
        emit log_named_uint("ARITHMETIC +200 cold SLOADs", 200 * 2100);
        emit log_named_uint("  resulting total", used + 200 * 2100);
        emit log_named_uint("  pct increase x100", ((200 * 2100) * 10000) / used);
        assertEq(skipped, 0, "premise: every holder was paid");
    }
}
