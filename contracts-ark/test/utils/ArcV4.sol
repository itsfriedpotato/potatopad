// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title ArcV4
/// @notice Live Arc mainnet Uniswap **v4** addresses and the MINIMAL interfaces
///         this spike calls, hand-declared rather than imported.
///
/// @dev SPIKE SUPPORT ONLY. Nothing in `src/` uses this and nothing should
///      until the locker PR decides what to build.
///
///      WHY THESE ARE HAND-DECLARED INSTEAD OF `forge install`-ing v4-core.
///
///      Importing `v4-core` would let a test call
///      `poolManager.modifyLiquidity(...)` against a signature nobody ever
///      checked against the deployment at {POOL_MANAGER}. The interface would
///      typecheck against the npm package and the package would be the only
///      evidence. That is precisely the failure this spike was told to avoid:
///      an earlier run in this engagement invented a selector that could never
///      have matched anything.
///
///      So every signature below was verified TWICE, by two methods that fail
///      differently:
///
///        1. SELECTOR PRESENT IN THE DEPLOYED RUNTIME CODE. Fetched with
///           `cast code` and grepped for the 4 bytes. Negative control in the
///           same run: `thisFunctionCannotExist(uint256)` = `0x3b6f2457` is
///           ABSENT from all three contracts.
///
///        2. PROVEN BY EXECUTION in the fork tests. This is the one that
///           actually settles it, because method 1 is WEAKER THAN IT LOOKS and
///           this spike caught it being wrong: `isValidSignature(bytes32,bytes)`
///           = `0x1626ba7e` IS present in the PositionManager's bytecode and
///           yet CALLING it reverts. Those 4 bytes are the ERC-1271 magic
///           RETURN value the contract compares against, not a dispatch entry.
///           A selector in bytecode is evidence of a constant, not proof of a
///           function. Only calling it distinguishes the two.
///
///      MEASURED 2026-09-03, all at block 18,050,000 unless noted.
library ArcV4 {
    /// @dev 24,009 bytes. `Uniswap v4 Positions NFT`'s `poolManager()` points
    ///      here, which is the cross-link that makes the address set one
    ///      deployment rather than three plausible addresses.
    address internal constant POOL_MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;

    /// @dev 23,877 bytes. `name()` = "Uniswap v4 Positions NFT", `symbol()` =
    ///      "UNI-V4-POSM", `nextTokenId()` = 167 at head - so 166 v4 positions
    ///      have been minted on Arc, which is a good deal more use than the
    ///      171,000-block window suggests.
    address internal constant POSITION_MANAGER = 0x6049c9a0e26405C0985f9E3685C87d0aE917f82B;

    /// @dev 3,531 bytes. Read-only view onto PoolManager's `extsload`.
    address internal constant STATE_VIEW = 0xF3334192D15450CdD385c8B70e03f9A6bD9E673b;

    /// @dev 9,152 bytes. Same LENGTH as 4663's Permit2 but NOT the same bytes -
    ///      it caches its chain id as an immutable, so the deployments differ by
    ///      exactly that word. `PositionManager.permit2()` returns this address.
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;

    /// @dev The 1% shape. SIX of the eleven pools initialized in the measured
    ///      window are `(0x3600, token, fee 10000, spacing 200, hooks 0)`, which
    ///      is the same economic shape the Argus v3 launches already use. This
    ///      spike deliberately uses it rather than inventing a fee tier.
    uint24 internal constant FEE_1PCT = 10_000;
    int24 internal constant SPACING_1PCT = 200;
}

/// @dev v4's pool identity. Hashed to a `PoolId`; five fields, in this order.
///      Proven by execution: `initialize` accepts this encoding and the pool it
///      creates is then found by `modifyLiquidity` and `swap` with the same
///      struct.
struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

/// @dev NOTE `liquidityDelta`, not amounts. This is the single biggest
///      mechanical difference from v3's position manager, and it removes the
///      need for any liquidity math on the caller's side: you name the liquidity
///      and the pool tells you what you owe. `salt` lets ONE owner hold several
///      distinct positions over the same tick range.
struct ModifyLiquidityParams {
    int24 tickLower;
    int24 tickUpper;
    int256 liquidityDelta;
    bytes32 salt;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

/// @notice Only what this spike calls. Every selector below is present in the
///         runtime code at {ArcV4.POOL_MANAGER} and is additionally exercised.
interface IPoolManagerMin {
    /// @dev `0x48c89491`. Calls `msg.sender.unlockCallback(data)` and requires
    ///      every currency delta to be zero by the time that returns.
    function unlock(bytes calldata data) external returns (bytes memory);

    /// @dev `0x6276cbbe`. Permissionless.
    function initialize(PoolKey memory key, uint160 sqrtPriceX96) external returns (int24 tick);

    /// @dev `0x5a6bcfda`. Returns TWO packed deltas: `(callerDelta, feesAccrued)`.
    ///      THE OWNER OF THE RESULTING POSITION IS `msg.sender`. That single
    ///      fact is what Q1 turns on, and it is proven by execution rather than
    ///      by reading it here.
    function modifyLiquidity(PoolKey memory key, ModifyLiquidityParams memory params, bytes calldata hookData)
        external
        returns (int256 callerDelta, int256 feesAccrued);

    /// @dev `0xf3cd914c`.
    function swap(PoolKey memory key, SwapParams memory params, bytes calldata hookData)
        external
        returns (int256 swapDelta);

    /// @dev `0xa5841194`. Snapshots the PoolManager's balance of `currency` so
    ///      that {settle} can price the difference.
    function sync(address currency) external;

    /// @dev `0x11da60b4`. Payable on chain; called here with no value because
    ///      the spike settles the `0x3600` ERC-20 view, not v4 native currency.
    function settle() external payable returns (uint256 paid);

    /// @dev `0x0b0d9c09`.
    function take(address currency, address to, uint256 amount) external;

    /// @dev `0x1e2eaeaf`.
    function extsload(bytes32 slot) external view returns (bytes32);
}

/// @notice Only what this spike calls on the v4 PositionManager.
///
/// @dev `modifyLiquidities` takes an OPAQUE `bytes` - an action bytestring plus
///      one `bytes` of params per action. So the "signature" being verified is
///      only half the story; the ACTION BYTES are the other half and they cannot
///      be verified by grep at all. They are verified the only way they can be:
///      by executing them and asserting on what changed on chain. If
///      `MINT_POSITION` were not `0x02`, the call would revert or mint nothing,
///      and the test asserts a position with a specific owner and a specific
///      liquidity actually came into existence.
interface IPositionManagerMin {
    /// @dev `0xdd46508f`.
    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable;

    /// @dev `0x6352211e`.
    function ownerOf(uint256 tokenId) external view returns (address);

    /// @dev `0x75794a3c`. Next id to be issued; ids start at 1.
    function nextTokenId() external view returns (uint256);

    /// @dev `0x1efeed33`.
    function getPositionLiquidity(uint256 tokenId) external view returns (uint128 liquidity);

    /// @dev `0x081812fc`.
    function getApproved(uint256 tokenId) external view returns (address);

    /// @dev `0x0f5730f1`. v4's `ERC721Permit_v4`. Against a CONTRACT owner it
    ///      resolves the owner's signature through Permit2's
    ///      `SignatureVerification`, which calls
    ///      `IERC1271(owner).isValidSignature`. This is the exact mechanism
    ///      `ArgusFeeLocker`'s natspec names as the only route by which a third
    ///      party could ever hold an approval on the locked position. The spike
    ///      tests it on v4 rather than assuming it carried over.
    function permit(
        address spender,
        uint256 tokenId,
        uint256 deadline,
        uint256 nonce,
        bytes calldata signature
    ) external payable;
}

/// @dev Permit2's allowance-transfer half. `PositionManager.permit2()` returns
///      {ArcV4.PERMIT2}, and POSM settles a debt owed by a caller other than
///      itself by calling `permit2.transferFrom` - which is why a POSM-custody
///      contract needs an approval HERE as well as on the token. Q3 counts it.
interface IPermit2Min {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;

    function allowance(address user, address token, address spender)
        external
        view
        returns (uint160 amount, uint48 expiration, uint48 nonce);
}

/// @dev Read-only mirror of PoolManager state.
interface IStateViewMin {
    function getSlot0(bytes32 poolId)
        external
        view
        returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee);

    function getLiquidity(bytes32 poolId) external view returns (uint128 liquidity);

    /// @dev `positionId = keccak256(abi.encodePacked(owner, tickLower, tickUpper, salt))`.
    ///      Asserting this directly is how Q1 proves the PoolManager really does
    ///      record a BARE CONTRACT as a position owner, rather than inferring it
    ///      from a balance that moved.
    function getPositionInfo(bytes32 poolId, address owner, int24 tickLower, int24 tickUpper, bytes32 salt)
        external
        view
        returns (uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128);
}

/// @notice Unpack v4's `BalanceDelta`: two int128 in one int256.
/// @dev Copied semantics, verified by execution - the amounts the tests decode
///      with this reconcile against real balance movements to the wei.
library DeltaLib {
    function amount0(int256 delta) internal pure returns (int128 a0) {
        assembly ("memory-safe") {
            a0 := sar(128, delta)
        }
    }

    function amount1(int256 delta) internal pure returns (int128 a1) {
        assembly ("memory-safe") {
            a1 := signextend(15, delta)
        }
    }
}

/// @notice v4-periphery action bytes used here.
/// @dev NOT verifiable by grep - see {IPositionManagerMin}. Verified by
///      execution only.
library V4Actions {
    uint8 internal constant DECREASE_LIQUIDITY = 0x01;
    uint8 internal constant MINT_POSITION = 0x02;
    uint8 internal constant SETTLE_PAIR = 0x0d;
    uint8 internal constant TAKE_PAIR = 0x11;
}
