// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ArgusKeeperForwarder} from "../../src/ArgusKeeperForwarder.sol";
import {ArgusErrors} from "../../src/types/ArgusTypes.sol";

/// @dev A crank that records who called it with what, and can refuse with a
///      custom error so the forwarder's bubbling is observable.
contract RecordingSplitter {
    address public lastCaller;
    uint256 public lastIn;
    uint256 public lastMin;
    bool public refuse;

    error Refused(uint256 code);

    function setRefuse(bool r) external {
        refuse = r;
    }

    function convert(uint256 amountIn, uint256 minOut) external returns (uint256, uint256) {
        if (refuse) revert Refused(7);
        lastCaller = msg.sender;
        lastIn = amountIn;
        lastMin = minOut;
        return (amountIn + 1, minOut + 2);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    THE KEEPER FORWARDER (SPEC_PORTAL7.md §3.5)

    The rotation cases that matter run against a real Splitter7 in
    `ArgusV4HookedSplitter7.t.sol` K5 and K6. These are the forwarder's own:
    who may write, who may call, and that a call is passed through intact.
//////////////////////////////////////////////////////////////////////////*/

contract ArgusKeeperForwarderTest is Test {
    ArgusKeeperForwarder internal fwd;
    RecordingSplitter internal sp;

    address internal constant SAFE = address(0x5AFE);
    address internal constant KEY = address(0x4EE9);
    address internal constant STRANGER = address(0x57AA);

    event KeeperSet(address indexed key, bool allowed);

    function setUp() public {
        fwd = new ArgusKeeperForwarder(SAFE);
        sp = new RecordingSplitter();
    }

    /// @notice W1. The admin is the Safe, fixed: the constructor refuses zero,
    ///     and the compiled ABI has no transfer, renounce, admin setter or
    ///     upgrade, nor a payable entry point.
    function test_W1_theAdminIsFixedAndNothingIsPayable() public {
        assertEq(fwd.admin(), SAFE, "admin");
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusKeeperForwarder(address(0));

        string memory json = vm.readFile("out/ArgusKeeperForwarder.sol/ArgusKeeperForwarder.json");
        string[] memory fns = vm.parseJsonKeys(json, ".methodIdentifiers");
        assertEq(fns.length, 4, "the ABI is not admin, isKeeper, setKeeper and convert");
        for (uint256 i; i < fns.length; ++i) {
            bytes memory f = bytes(fns[i]);
            assertFalse(_startsWith(f, "transfer"), "a transfer function exists");
            assertFalse(_startsWith(f, "renounce"), "a renounce function exists");
            assertFalse(_startsWith(f, "setAdmin"), "an admin setter exists");
            assertFalse(_startsWith(f, "upgrade"), "an upgrade function exists");
        }
        vm.deal(address(this), 1 ether);
        (bool sent,) = address(fwd).call{value: 1}("");
        assertFalse(sent, "the forwarder accepted ether");
    }

    /// @notice W2. Only the Safe sets keys; a key is never zero; a write that
    ///     changes nothing is refused; more than one key may be accepted at
    ///     once, so a rotation never leaves a gap.
    function test_W2_onlyTheSafeSetsKeys() public {
        vm.expectRevert(ArgusKeeperForwarder.NotAdmin.selector);
        vm.prank(STRANGER);
        fwd.setKeeper(KEY, true);
        vm.expectRevert(ArgusKeeperForwarder.NotAdmin.selector);
        vm.prank(KEY);
        fwd.setKeeper(KEY, true);

        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        vm.prank(SAFE);
        fwd.setKeeper(address(0), true);

        vm.expectEmit(address(fwd));
        emit KeeperSet(KEY, true);
        vm.prank(SAFE);
        fwd.setKeeper(KEY, true);
        assertTrue(fwd.isKeeper(KEY), "not instant");

        vm.expectRevert(ArgusKeeperForwarder.Unchanged.selector);
        vm.prank(SAFE);
        fwd.setKeeper(KEY, true);

        vm.prank(SAFE);
        fwd.setKeeper(STRANGER, true);
        assertTrue(fwd.isKeeper(KEY) && fwd.isKeeper(STRANGER), "two keys cannot be accepted at once");

        vm.prank(SAFE);
        fwd.setKeeper(KEY, false);
        assertFalse(fwd.isKeeper(KEY), "the refusal did not land");
        assertTrue(fwd.isKeeper(STRANGER), "refusing one key refused another");
    }

    /// @notice W3. Only an accepted key may call through, and the Safe is not
    ///     one unless it accepts itself.
    function test_W3_onlyAnAcceptedKeyCalls() public {
        vm.expectRevert(ArgusKeeperForwarder.NotKeeper.selector);
        vm.prank(STRANGER);
        fwd.convert(address(sp), 1, 0);
        vm.expectRevert(ArgusKeeperForwarder.NotKeeper.selector);
        vm.prank(SAFE);
        fwd.convert(address(sp), 1, 0);
        assertEq(sp.lastCaller(), address(0), "a refused call reached the splitter");
    }

    /// @notice W4. A call is passed through intact: the splitter sees the
    ///     FORWARDER as its caller (the address it froze), the arguments
    ///     unchanged, its return values come back, and its revert comes back
    ///     byte for byte.
    function test_W4_aCallIsPassedThroughIntact() public {
        vm.prank(SAFE);
        fwd.setKeeper(KEY, true);

        vm.prank(KEY);
        (uint256 a, uint256 b) = fwd.convert(address(sp), 123, 456);
        assertEq(sp.lastCaller(), address(fwd), "the splitter did not see the forwarder");
        assertEq(sp.lastIn(), 123, "amountIn changed");
        assertEq(sp.lastMin(), 456, "minOut changed");
        assertEq(a, 124, "quoteSpent did not come back");
        assertEq(b, 458, "usdcOut did not come back");

        sp.setRefuse(true);
        vm.expectRevert(abi.encodeWithSelector(RecordingSplitter.Refused.selector, uint256(7)));
        vm.prank(KEY);
        fwd.convert(address(sp), 1, 0);
    }

    function _startsWith(bytes memory s, bytes memory p) internal pure returns (bool) {
        if (s.length < p.length) return false;
        for (uint256 i; i < p.length; ++i) {
            if (s[i] != p[i]) return false;
        }
        return true;
    }
}
