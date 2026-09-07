// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

/// @notice MEASUREMENT ARTEFACT. Prices the DELEGATECALL boundary that lever B
///         adds to a launch carrying a dev buy.
///
/// @dev WHY A SYNTHETIC PAIR RATHER THAN THE REAL LAUNCH. Every dev buy test on
///      this branch forks Arc through `vm.envString("ARC_RPC_URL")`, and this
///      tree has only `.env.example`, so the real path cannot be run here. What
///      lever B actually adds is not launch-specific: two DELEGATECALLs and the
///      arguments that replace immutables the library cannot read. That is
///      exactly what these two pairs isolate, with identical bodies on both
///      sides so the delta IS the boundary.
///
///      The two shapes mirror the two real call sites: `devBuy` takes five
///      words and returns nothing, `unlockBody` takes a `bytes calldata` plus
///      three words and returns `bytes memory`.
library CostLib {
    function five(address a, address b, uint256 c, address d, uint16 e)
        external
        pure
        returns (uint256)
    {
        return uint256(keccak256(abi.encode(a, b, c, d, e)));
    }

    function callback(bytes calldata data, address a, address b, address c)
        external
        pure
        returns (bytes memory)
    {
        (address t, address h, uint256 o) = abi.decode(data, (address, address, uint256));
        return abi.encode(uint256(keccak256(abi.encode(t, h, o, a, b, c))));
    }
}

/// @dev The baseline shape: the values are immutables and the body is inlined,
///      which is what the Portal does today.
contract Inlined {
    address private immutable a;
    address private immutable b;
    address private immutable d;
    uint16 private immutable e;

    constructor(address a_, address b_, address d_, uint16 e_) {
        a = a_;
        b = b_;
        d = d_;
        e = e_;
    }

    function five(uint256 c) external view returns (uint256) {
        return uint256(keccak256(abi.encode(a, b, c, d, e)));
    }

    function callback(bytes calldata data) external view returns (bytes memory) {
        (address t, address h, uint256 o) = abi.decode(data, (address, address, uint256));
        return abi.encode(uint256(keccak256(abi.encode(t, h, o, a, b, d))));
    }
}

/// @dev Lever B's shape: same immutables, but they are read out and PASSED, and
///      the body runs behind a DELEGATECALL.
contract Delegated {
    address private immutable a;
    address private immutable b;
    address private immutable d;
    uint16 private immutable e;

    constructor(address a_, address b_, address d_, uint16 e_) {
        a = a_;
        b = b_;
        d = d_;
        e = e_;
    }

    function five(uint256 c) external view returns (uint256) {
        return CostLib.five(a, b, c, d, e);
    }

    function callback(bytes calldata data) external view returns (bytes memory) {
        return CostLib.callback(data, a, b, d);
    }
}

contract ArgusV4DevBuyLibraryCostTest is Test {
    Inlined private inlined;
    Delegated private delegated;

    function setUp() public {
        inlined = new Inlined(address(0xA), address(0xB), address(0xD), 1_000);
        delegated = new Delegated(address(0xA), address(0xB), address(0xD), 1_000);
    }

    /// @dev COLD ON THE FIRST TOUCH, which is the honest reading: a launch pays
    ///      EIP-2929's 2,600 for the library address once, then 100 for the
    ///      second call. Both are charged inside one transaction, so they are
    ///      measured inside one test rather than two.
    function test_delegatecallOverheadAcrossBothCallSites() public {
        bytes memory data = abi.encode(address(0x1), address(0x2), uint256(3));

        uint256 g0 = gasleft();
        inlined.five(7);
        inlined.callback(data);
        uint256 inlineCost = g0 - gasleft();

        uint256 g1 = gasleft();
        delegated.five(7);
        delegated.callback(data);
        uint256 delegateCost = g1 - gasleft();

        emit log_named_uint("inlined  (both call sites)", inlineCost);
        emit log_named_uint("delegated (both call sites)", delegateCost);
        emit log_named_uint("overhead for a launch WITH a dev buy", delegateCost - inlineCost);

        assertGt(delegateCost, inlineCost, "the boundary is not free");
    }

    /// @dev The first call site on its own, so the cold 2,600 is attributable.
    function test_firstCallSiteAlone() public {
        uint256 g0 = gasleft();
        inlined.five(7);
        uint256 inlineCost = g0 - gasleft();

        uint256 g1 = gasleft();
        delegated.five(7);
        uint256 delegateCost = g1 - gasleft();

        emit log_named_uint("first call site overhead (cold library)", delegateCost - inlineCost);
    }
}
