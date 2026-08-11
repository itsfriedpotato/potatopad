// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice AUDIT-ONLY wiring stubs, so a test can drive {HigherCurvePad} and
///         {PotatoCurvePad} constructors over thousands of FDV pairs without
///         deploying a real token factory for each one.
///
///         The pad's constructor does its ENTIRE tick-band derivation (align,
///         range check, actualStartFdv / actualTopFdv) BEFORE it verifies the
///         token factory wiring, so a stub that satisfies `pad()` / `locker()` is
///         enough to observe the band the pad would have launched with. Nothing
///         here is used by production code.

/// @dev A CLFactory whose spacing->fee table AGREES with the pad (2000 -> 1%),
///      so the constructor's {WrongFeeTier} guard passes and the tick math runs.
///      The mirror image of {MockCLFactoryWrongTier}.
contract MockCLFactoryRightTier {
    function tickSpacingToFee(int24 spacing) external pure returns (uint24) {
        return spacing == 2000 ? 10_000 : 3000;
    }

    function getPool(address, address, int24) external pure returns (address) {
        return address(0);
    }
}

/// @dev A position manager that returns a CHOSEN value in the tuple slot where
///      Uniswap V3 declares `uint24 fee` and Slipstream declares `int24
///      tickSpacing`. {PotatoFeeLocker} is typed against the Uniswap interface and
///      skips that slot, and the port's safety argument rests on that skip being
///      harmless. This lets a test drive the REAL locker's REAL decode over
///      values the live venue does and does not produce, instead of restating the
///      destructure in a probe and testing the restatement.
contract MockSpacingPositionManager {
    int24 public spacing;
    address public immutable t0;
    address public immutable t1;

    constructor(address token0_, address token1_) {
        t0 = token0_;
        t1 = token1_;
    }

    function setSpacing(int24 spacing_) external {
        spacing = spacing_;
    }

    /// @dev Declared with `int24` in slot 4, exactly as Slipstream declares it, so
    ///      a negative value is ABI-encoded sign-extended — the only way the
    ///      Uniswap-typed `uint24` decode on the other side could ever object.
    function positions(uint256)
        external
        view
        returns (uint96, address, address, address, int24, int24, int24, uint128, uint256, uint256, uint128, uint128)
    {
        return (0, address(0), t0, t1, spacing, -2000, 2000, 0, 0, 0, 0, 0);
    }

    struct CollectParams {
        uint256 tokenId;
        address recipient;
        uint128 amount0Max;
        uint128 amount1Max;
    }

    function collect(CollectParams calldata) external pure returns (uint256, uint256) {
        return (0, 0);
    }
}

/// @dev Satisfies the pad's `tokenFactory.pad() == address(this)` and
///      `tokenFactory.locker() == address(locker)` checks. The pad address is not
///      known until it is deployed, so the test predicts it and calls {set}
///      immediately before each deploy.
contract MockPadWiringStub {
    address public pad;
    address public locker;

    function set(address pad_, address locker_) external {
        pad = pad_;
        locker = locker_;
    }
}
