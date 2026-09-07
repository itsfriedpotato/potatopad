// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {TickMath} from "./TickMath.sol";

/// @title ArgusV4Curve
/// @notice The two pieces of opening-curve arithmetic `ArgusV4HookedPortal`
///         needs, held OUTSIDE the Portal's own runtime.
///
/// @dev 🔴 THIS LIBRARY EXISTS FOR EIP-170, NOT FOR TIDINESS, AND IT IS THE
///      SECOND TIME. `ArgusV4DevBuy` was split out for the same reason and by
///      the same mechanism; separating the buy and sell tax legs then cost the
///      Portal 810 bytes and put it 360 OVER the 24,576 limit, at which point
///      `forge build --sizes` exits 1 and there is nothing to deploy.
///
///      WHY THESE TWO. They are the largest pure functions on the launch path:
///      they touch no storage, read no immutable, and care about neither
///      `msg.sender` nor `address(this)`, so moving them across a DELEGATECALL
///      boundary cannot change their behaviour. Everything else of comparable
///      size either writes state or reads an immutable that only exists in the
///      Portal.
///
///      PUBLIC, NOT INTERNAL, AND THAT IS THE WHOLE POINT. An `internal`
///      library function is INLINED into its caller and would save nothing; a
///      `public` one is reached by delegatecall from a separately deployed
///      library, which is what takes the bytes out of the Portal. The cost is
///      one delegatecall per launch for each, on the heaviest transaction this
///      pad sends.
///
///      🔴 THE ERRORS ARE RE-DECLARED HERE ON PURPOSE. A custom error's
///      selector is `keccak(name(argtypes))[0:4]`, so `PriceOutOfRange()`
///      declared here and `PriceOutOfRange()` declared on the Portal are the
///      SAME four bytes. A revert raised inside this library therefore reaches
///      a caller as the error it has always been, and every existing
///      `vm.expectRevert(ArgusV4HookedPortal.PriceOutOfRange.selector)` keeps
///      matching without being touched. Renaming either copy silently breaks
///      that, which is why they are named identically rather than shortened.
library ArgusV4Curve {
    /// @dev The opening price would land outside v4's representable range.
    error PriceOutOfRange();

    /// @dev The position's liquidity does not fit `uint128`.
    error LiquidityOverflow();

    uint256 private constant Q96 = 1 << 96;

    /// @notice The opening `sqrtPriceX96` implied by a fully-diluted valuation.
    ///
    /// @dev Moved verbatim from the Portal. The ratio guard below is NOT
    ///      defensive padding - it was put there by a failing test.
    ///      `Math.mulDiv` PANICS (0x11) rather than reverting when its result
    ///      would pass `2**256`, and the sweep in
    ///      `test_U2_theMulDivPanicIsUnreachableFromLaunchsOwnBounds` found 253
    ///      input pairs that reach it from the bounds `launch` actually admits:
    ///      a small supply against a large FDV. That test's first version
    ///      asserted the panic was unreachable and went RED.
    ///
    ///      The bound is EXACT, not conservative. `mulDiv` overflows exactly
    ///      when `amount1 / amount0 >= 2**128`, and
    ///      `sqrtPriceX96 = sqrt(ratioX128) << 32` is under `MAX_SQRT_RATIO`
    ///      exactly when `ratioX128 < 2**256`. So every input this line rejects
    ///      is one the range check below would have rejected anyway - what
    ///      changes is which error comes out, not which launches succeed.
    function sqrtPriceX96FromFdv(bool tokenIsToken0, uint256 supply, uint256 fdvUsdc6)
        public
        pure
        returns (uint160)
    {
        (uint256 amount0, uint256 amount1) =
            tokenIsToken0 ? (supply, fdvUsdc6) : (fdvUsdc6, supply);

        if (amount0 == 0 || amount1 / amount0 >= (1 << 128)) revert PriceOutOfRange();

        uint256 sqrtPriceX96 = Math.sqrt(Math.mulDiv(amount1, 1 << 128, amount0)) << 32;
        if (sqrtPriceX96 < TickMath.MIN_SQRT_RATIO || sqrtPriceX96 >= TickMath.MAX_SQRT_RATIO) {
            revert PriceOutOfRange();
        }
        // casting to 'uint160' is safe because the range check above is tighter
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint160(sqrtPriceX96);
    }

    /// @notice Liquidity for a single-sided range holding the WHOLE supply.
    ///
    /// @dev Which branch applies is decided by orientation, not assumed: when
    ///      the token is `currency0` the range sits entirely ABOVE spot and
    ///      holds only `currency0`; when it is `currency1` the range sits
    ///      entirely BELOW spot and holds only `currency1`. Roughly two Arc
    ///      pools in five sort the second way, so this is a live branch rather
    ///      than an edge case.
    function liquidityForWholeSupply(
        bool tokenIs0,
        uint160 sqrtLower,
        uint160 sqrtUpper,
        uint256 supply
    ) public pure returns (uint128) {
        uint256 liq;
        if (tokenIs0) {
            // Range entirely ABOVE spot, holding only currency0.
            uint256 intermediate = Math.mulDiv(sqrtLower, sqrtUpper, Q96);
            liq = Math.mulDiv(supply, intermediate, sqrtUpper - sqrtLower);
        } else {
            // Range entirely BELOW spot, holding only currency1.
            liq = Math.mulDiv(supply, Q96, sqrtUpper - sqrtLower);
        }
        if (liq > type(uint128).max) revert LiquidityOverflow();
        return uint128(liq);
    }
}
