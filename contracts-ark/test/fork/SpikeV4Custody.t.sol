// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {Arc} from "../utils/Arc.sol";
import {
    ArcV4,
    DeltaLib,
    IPermit2Min,
    IPoolManagerMin,
    IPositionManagerMin,
    IStateViewMin,
    ModifyLiquidityParams,
    PoolKey,
    SwapParams,
    V4Actions
} from "../utils/ArcV4.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcPrecompiles, MockToken} from "../utils/Fixtures.sol";

/*//////////////////////////////////////////////////////////////////////////
                        THE TWO CUSTODY MODELS UNDER TEST

    Both are written as SMALL AS THE PROTOCOL ALLOWS, because the entire
    output of this spike is "what does the custody contract have to expose".
    A convenience function added here would silently inflate the answer, so
    there are none: every external function below is either forced by the
    protocol or is the one entry point the test needs to drive it.
//////////////////////////////////////////////////////////////////////////*/

/// @notice Q1. Owns a v4 position DIRECTLY in the PoolManager. No ERC-721
///         anything - not a receiver, not a holder, no token id.
///
/// @dev The whole model rests on one property of v4-core: `modifyLiquidity`
///      credits the position to `msg.sender`. So the custody contract IS the
///      position owner, and there is no transferable object representing it.
///
///      FORCED SURFACE: `unlockCallback(bytes)`. v4 inverts v3's control flow -
///      you cannot call `modifyLiquidity` directly, you call `unlock` and the
///      PoolManager calls you back. That callback MUST be external and MUST be
///      callable by the PoolManager.
contract DirectCustody {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    error NotPoolManager();

    /// @dev Set once by the test before use. A real locker would take these at
    ///      initialize; the spike is not modelling the lifecycle.
    PoolKey private _key;
    int24 private _tickLower;
    int24 private _tickUpper;

    function configure(PoolKey calldata key, int24 tickLower, int24 tickUpper) external {
        _key = key;
        _tickLower = tickLower;
        _tickUpper = tickUpper;
    }

    /// @notice Open (or add to) the position.
    function open(int256 liquidityDelta) external returns (int128 fees0, int128 fees1) {
        return abi.decode(PM.unlock(abi.encode(liquidityDelta)), (int128, int128));
    }

    /// @notice Harvest fees. In v4 this is `modifyLiquidity` with a ZERO
    ///         liquidity delta: it settles the position's fee growth and hands
    ///         the accrued amounts back as a credit, without touching principal.
    ///         There is no separate `collect` entry point in v4-core.
    ///
    /// @dev RETURNS the fees rather than STORING them, and that is a measurement
    ///      decision, not a style one. An earlier revision of this spike cached
    ///      them in two `int128` storage slots so the test could assert on what
    ///      the callback saw. Those two pack into ONE slot, which goes zero ->
    ///      non-zero exactly once - on the collect - for **22,100 gas**. That
    ///      landed inside the measured window and made Q1's collect look like
    ///      63,597 against Q2's 55,685, i.e. it INVERTED the comparison this
    ///      whole spike exists to make. The probe was the expensive thing, not
    ///      the model. Returning through `unlock`'s own return channel costs no
    ///      storage and preserves the assertion.
    function collect() external returns (int128 fees0, int128 fees1) {
        return abi.decode(PM.unlock(abi.encode(int256(0))), (int128, int128));
    }

    /// @dev THE ONE FORCED FUNCTION. Anyone may call it; the guard is that only
    ///      the PoolManager can be inside an unlock, so a stray call has no lock
    ///      to act under and `modifyLiquidity` reverts for that reason anyway.
    ///      The explicit check is still here because a locker would want the
    ///      revert to name the reason.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(PM)) revert NotPoolManager();

        int256 liquidityDelta = abi.decode(data, (int256));

        (int256 callerDelta, int256 feesAccrued) = PM.modifyLiquidity(
            _key,
            ModifyLiquidityParams({
                tickLower: _tickLower, tickUpper: _tickUpper, liquidityDelta: liquidityDelta, salt: bytes32(0)
            }),
            ""
        );

        _resolve(_key.currency0, DeltaLib.amount0(callerDelta));
        _resolve(_key.currency1, DeltaLib.amount1(callerDelta));

        return abi.encode(DeltaLib.amount0(feesAccrued), DeltaLib.amount1(feesAccrued));
    }

    /// @dev Negative delta = we owe the pool. v4 settles a debt by
    ///      sync -> transfer -> settle, which means the custody contract pays
    ///      the PoolManager DIRECTLY out of its own balance. No approval to
    ///      anyone, and no `transferFrom` - which on Arc also keeps it off the
    ///      contract-level blocklist path entirely (see {RawPoolSwapper}).
    function _resolve(address currency, int128 delta) private {
        if (delta < 0) {
            PM.sync(currency);
            IERC20(currency).transfer(address(PM), uint256(uint128(-delta)));
            PM.settle();
        } else if (delta > 0) {
            PM.take(currency, address(this), uint256(uint128(delta)));
        }
    }

    /// @dev On Arc the quote asset IS the native balance, so taking USDC out
    ///      lands here. Present for the same reason ArgusFeeLocker has one.
    receive() external payable {}
}

/// @notice Q2. Holds the position as an ERC-721 minted by the v4
///         PositionManager. Deliberately has NO `onERC721Received` - whether
///         one is required is a measurement, not an assumption.
contract PosmCustody {
    IPositionManagerMin private constant POSM = IPositionManagerMin(ArcV4.POSITION_MANAGER);

    /// @notice Approve the token to Permit2, then Permit2 to POSM.
    ///
    /// @dev TWO approvals, and they are the finding rather than boilerplate.
    ///      POSM settles a debt owed by a caller other than itself with
    ///      `permit2.transferFrom(payer, poolManager, amount, token)`, so the
    ///      custody contract must stand behind an allowance held by a third
    ///      contract. The direct model needs neither approval.
    function armApprovals(address token, uint256 amount) external {
        IERC20(token).approve(ArcV4.PERMIT2, amount);
        IPermit2Min(ArcV4.PERMIT2).approve(token, ArcV4.POSITION_MANAGER, uint160(amount), type(uint48).max);
    }

    function mint(bytes calldata unlockData, uint256 deadline) external {
        POSM.modifyLiquidities(unlockData, deadline);
    }

    function collect(bytes calldata unlockData, uint256 deadline) external {
        POSM.modifyLiquidities(unlockData, deadline);
    }

    receive() external payable {}
}

/// @notice Minimal v4 swap router. Exists only to move the price into the
///         range; not part of either custody model.
contract V4Swapper {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    function swap(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, uint160 limit)
        external
        returns (int256)
    {
        bytes memory ret = PM.unlock(abi.encode(key, zeroForOne, amountSpecified, limit));
        return abi.decode(ret, (int256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (PoolKey memory key, bool zeroForOne, int256 amountSpecified, uint160 limit) =
            abi.decode(data, (PoolKey, bool, int256, uint160));

        int256 delta = PM.swap(
            key,
            SwapParams({zeroForOne: zeroForOne, amountSpecified: amountSpecified, sqrtPriceLimitX96: limit}),
            ""
        );

        _resolve(key.currency0, DeltaLib.amount0(delta));
        _resolve(key.currency1, DeltaLib.amount1(delta));
        return abi.encode(delta);
    }

    function _resolve(address currency, int128 delta) private {
        if (delta < 0) {
            PM.sync(currency);
            IERC20(currency).transfer(address(PM), uint256(uint128(-delta)));
            PM.settle();
        } else if (delta > 0) {
            PM.take(currency, address(this), uint256(uint128(delta)));
        }
    }

    receive() external payable {}
}

/*//////////////////////////////////////////////////////////////////////////
                                 THE SPIKE

    Q1  can a plain contract own a v4 position directly in the PoolManager,
        and collect fees from it?
    Q2  the same thing via the PositionManager ERC-721, for comparison.
    Q3  what each costs and what each forces the custody contract to expose.

    COMPARABILITY. Foundry runs `setUp()` before EVERY test function, so each
    test gets a byte-identical freshly-initialized pool at the same fork
    block, the same MockToken at the same deterministic address, the same
    tick range and the same swap. The two models are therefore measured
    against the same world rather than against a world the other one already
    moved. They are NOT run into a shared pool - that would make whichever
    ran second face a different liquidity distribution.
//////////////////////////////////////////////////////////////////////////*/
abstract contract SpikeV4Base is ArcPoolFixture {
    IPoolManagerMin internal constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);
    IStateViewMin internal constant SV = IStateViewMin(ArcV4.STATE_VIEW);

    /// @dev Chosen so the whole spike sits inside the shape the chain already
    ///      uses: six of the eleven pools initialized in the measured window are
    ///      `(0x3600, token, 10000, 200, hooks=0)`.
    uint24 internal constant FEE = ArcV4.FEE_1PCT;
    int24 internal constant SPACING = ArcV4.SPACING_1PCT;

    /// @dev ~100k tokens across the range at the launch price below. Named
    ///      rather than derived because v4 takes LIQUIDITY, not amounts - the
    ///      caller does no liquidity math at all, which is itself a Q3 finding.
    int256 internal constant LIQUIDITY = 5e15;

    /// @dev 1e18 token wei quoted at 100 USDC units, i.e. 0.0001 USDC/token.
    uint256 internal constant PRICE_TOKENS18 = 1e18;
    uint256 internal constant PRICE_USDC6 = 100;

    /// @dev 5 USDC of buying. At the 1% tier that is ~0.05 USDC of fees, which
    ///      is far enough above zero that a fee assertion is not measuring dust.
    uint256 internal constant SWAP_USDC6 = 5_000_000;

    MockToken internal token;
    PoolKey internal key;
    bytes32 internal poolId;
    int24 internal tickLower;
    int24 internal tickUpper;
    int24 internal startTick;
    V4Swapper internal swapper;

    function setUp() public virtual {
        setUpArcFork();

        // BELOW USDC on purpose, so the launched token is `currency0`. A range
        // ABOVE the current price then holds 100% currency0 - i.e. 100% of the
        // LAUNCHED TOKEN and no quote - which is the Argus single-sided shape.
        // Had the token sorted above USDC, "above the price" would have meant
        // single-sided in the QUOTE asset, which is the opposite launch.
        token = deployMockTokenBelowUsdc("SpikeTok", "SPK", 1e27);
        require(!usdcIsToken0(address(token)), "token must be currency0");

        key = PoolKey({
            currency0: address(token), currency1: Arc.USDC, fee: FEE, tickSpacing: SPACING, hooks: address(0)
        });
        poolId = keccak256(abi.encode(key));

        uint160 sqrtP = sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6);
        startTick = PM.initialize(key, sqrtP);

        // Strictly above the current tick, aligned to spacing. `/` truncates
        // toward zero, so `+1` is above for both signs; asserted, not trusted.
        tickLower = ((startTick / SPACING) + 1) * SPACING;
        tickUpper = tickLower + SPACING * 20;
        require(tickLower > startTick, "range must start above spot");
        require(tickLower % SPACING == 0 && tickUpper % SPACING == 0, "unaligned");

        swapper = new V4Swapper();

        vm.label(ArcV4.POOL_MANAGER, "v4PoolManager");
        vm.label(ArcV4.POSITION_MANAGER, "v4PositionManager");
        vm.label(ArcV4.PERMIT2, "Permit2");
    }

    /// @dev Buy the launched token with USDC, which moves the tick UP into the
    ///      range. `zeroForOne = false` is currency1 -> currency0.
    ///      NEGATIVE `amountSpecified` is exact-input in v4 - the OPPOSITE of
    ///      v3's convention. Proven by execution: the assertions below check the
    ///      swapper spent exactly `SWAP_USDC6` and received token, which would
    ///      both fail if the sign convention were the other way round.
    function _buyIntoRange() internal returns (uint256 usdcSpent6, uint256 tokensOut18) {
        fundUsdc6(address(swapper), SWAP_USDC6 * 2);

        uint256 usdcBefore = IERC20(Arc.USDC).balanceOf(address(swapper));
        uint256 tokBefore = token.balanceOf(address(swapper));

        swapper.swap(key, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1);

        usdcSpent6 = usdcBefore - IERC20(Arc.USDC).balanceOf(address(swapper));
        tokensOut18 = token.balanceOf(address(swapper)) - tokBefore;
    }

    function _currentTick() internal view returns (int24 tick) {
        (, tick,,) = SV.getSlot0(poolId);
    }
}

/*//////////////////////////////////////////////////////////////////////////
                    Q1 - DIRECT CUSTODY, NO NFT ANYWHERE
//////////////////////////////////////////////////////////////////////////*/
contract SpikeV4DirectCustodyTest is SpikeV4Base {
    DirectCustody internal custody;

    /// @notice Gas, published for the Q3 table.
    uint256 public gasOpen;
    uint256 public gasCollect;

    function setUp() public override {
        super.setUp();
        custody = new DirectCustody();
        custody.configure(key, tickLower, tickUpper);
        token.transfer(address(custody), 1e26);
        _forkNextId = IPositionManagerMin(ArcV4.POSITION_MANAGER).nextTokenId();
    }

    /// @notice THE Q1 ANSWER.
    function test_Q1_bareContractOwnsPositionAndCollectsFees() public {
        // ---- the pool is real and freshly ours -------------------------------
        assertEq(block.chainid, Arc.CHAIN_ID, "not Arc mainnet");
        assertGt(ArcV4.POOL_MANAGER.code.length, 0, "PoolManager has no code");
        assertEq(_currentTick(), startTick, "StateView disagrees with initialize");

        // POSITIVE CONTROL for the position read: before opening, the exact
        // position slot this test will later assert on must be EMPTY. Without
        // this, a non-zero liquidity later could be somebody else's position or
        // a mis-keyed read that happens to land somewhere populated.
        (uint128 preLiq,,) = SV.getPositionInfo(poolId, address(custody), tickLower, tickUpper, bytes32(0));
        assertEq(preLiq, 0, "position slot was not empty before the open");

        // ---- open, single-sided, entirely above spot -------------------------
        uint256 usdcBefore = IERC20(Arc.USDC).balanceOf(address(custody));
        uint256 tokBefore = token.balanceOf(address(custody));

        uint256 g = gasleft();
        custody.open(LIQUIDITY);
        gasOpen = g - gasleft();

        uint256 tokenSpent = tokBefore - token.balanceOf(address(custody));
        assertGt(tokenSpent, 0, "the open cost no token at all");
        assertEq(
            IERC20(Arc.USDC).balanceOf(address(custody)),
            usdcBefore,
            "SINGLE-SIDED VIOLATED: the open consumed quote"
        );

        // THE CLAIM ITSELF: the PoolManager records a BARE CONTRACT as owner.
        (uint128 liq,,) = SV.getPositionInfo(poolId, address(custody), tickLower, tickUpper, bytes32(0));
        assertEq(liq, uint128(uint256(LIQUIDITY)), "PoolManager did not credit the position to the contract");

        // NEGATIVE CONTROL for the same read: the identical query against an
        // address that never opened anything must be zero. This is what makes
        // the assertion above mean "owned by the custody contract" rather than
        // "some position exists in this pool".
        (uint128 strangerLiq,,) =
            SV.getPositionInfo(poolId, address(0xBEEF), tickLower, tickUpper, bytes32(0));
        assertEq(strangerLiq, 0, "the owner key is not discriminating");

        // And no ERC-721 was involved anywhere.
        assertEq(
            IPositionManagerMin(ArcV4.POSITION_MANAGER).nextTokenId(),
            _posmNextIdAtFork(),
            "an NFT was minted by a model that is supposed to have none"
        );

        // ---- a real swap moves price into the range --------------------------
        assertLt(_currentTick(), tickLower, "price should start below the range");
        (uint256 spent6, uint256 out18) = _buyIntoRange();
        assertEq(spent6, SWAP_USDC6, "exact-input sign convention is not what the test assumed");
        assertGt(out18, 0, "the swap bought no token");
        assertGe(_currentTick(), tickLower, "the swap never entered the range");

        // ---- collect ---------------------------------------------------------
        uint256 usdcPre = IERC20(Arc.USDC).balanceOf(address(custody));
        uint256 tokPre = token.balanceOf(address(custody));

        g = gasleft();
        (int128 fees0, int128 fees1) = custody.collect();
        gasCollect = g - gasleft();

        uint256 usdcFees6 = IERC20(Arc.USDC).balanceOf(address(custody)) - usdcPre;
        uint256 tokFees18 = token.balanceOf(address(custody)) - tokPre;

        assertGt(usdcFees6, 0, "NO FEES COLLECTED - Q1 fails here");
        assertEq(uint256(uint128(fees1)), usdcFees6, "callback and balance disagree on quote fees");
        assertEq(uint256(uint128(fees0)), tokFees18, "callback and balance disagree on token fees");

        // The fee is 1% of the input, and the position is the only liquidity in
        // range, so it earns all of it. Bounded rather than exact: the swap
        // starts outside the range and traverses empty space first.
        assertApproxEqRel(usdcFees6, SWAP_USDC6 / 100, 0.02e18, "fee is not ~1% of input");

        // PRINCIPAL UNTOUCHED - the property the whole locker exists for.
        (uint128 liqAfter,,) = SV.getPositionInfo(poolId, address(custody), tickLower, tickUpper, bytes32(0));
        assertEq(liqAfter, uint128(uint256(LIQUIDITY)), "collect moved principal");

        emit log_named_uint("Q1 gas open   ", gasOpen);
        emit log_named_uint("Q1 gas collect", gasCollect);
        emit log_named_uint("Q1 token spent to open (18dp)", tokenSpent);
        emit log_named_uint("Q1 usdc fees collected (6dp)  ", usdcFees6);
        emit log_named_uint("Q1 token fees collected (18dp)", tokFees18);
        emit log_named_int("Q1 start tick", startTick);
        emit log_named_int("Q1 tickLower ", tickLower);
        emit log_named_int("Q1 tick after swap", _currentTick());
    }

    /// @dev POSM's next id READ AT THE FORK BLOCK IN setUp, so the "no NFT was
    ///      minted" assertion compares against a measured baseline rather than a
    ///      hardcoded number that would rot the moment the pin moved.
    uint256 private _forkNextId;

    function _posmNextIdAtFork() internal view returns (uint256) {
        return _forkNextId;
    }
}

/*//////////////////////////////////////////////////////////////////////////
              Q2 - THE SAME POSITION, HELD AS A POSITIONMANAGER NFT

    Same pool, same range, same liquidity, same swap - see the comparability
    note on {SpikeV4Base}.

    The action bytes below cannot be verified by grep (`modifyLiquidities`
    takes one opaque `bytes`), so they are verified the only way available:
    by executing them and asserting that a position with a SPECIFIC owner and
    a SPECIFIC liquidity came into existence, and that a specific amount of
    fees came back out. A wrong action byte reverts or does nothing, and
    either way these assertions fail.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeV4PosmCustodyTest is SpikeV4Base {
    IPositionManagerMin internal constant POSM = IPositionManagerMin(ArcV4.POSITION_MANAGER);

    PosmCustody internal custody;

    uint256 public gasArm;
    uint256 public gasMint;
    uint256 public gasCollect;

    uint256 internal tokenId;
    uint256 internal tokenSpentToMint;
    uint256 internal usdcFeesCollected;

    function setUp() public override {
        super.setUp();
        custody = new PosmCustody();
        token.transfer(address(custody), 1e26);
    }

    /// @notice THE Q2 ANSWER.
    ///
    /// @dev Split across helpers purely because the one-function version hit
    ///      solc's "stack too deep" - `via_ir` is NOT enabled in this repo's
    ///      `foundry.toml` and this spike does not get to change it. The split
    ///      is mechanical; the sequence and the assertions are unchanged.
    function test_Q2_posmNftHeldByBareContractCollectsFees() public {
        tokenId = POSM.nextTokenId();
        assertGt(tokenId, 0, "POSM ids start at 1; a zero here means the read is wrong");

        _armAndAssertApprovals();
        _mintAndAssert();
        _swapAndAssert();
        _collectAndAssert();

        emit log_named_uint("Q2 gas arm approvals", gasArm);
        emit log_named_uint("Q2 gas mint         ", gasMint);
        emit log_named_uint("Q2 gas collect      ", gasCollect);
        emit log_named_uint("Q2 token spent to mint (18dp)", tokenSpentToMint);
        emit log_named_uint("Q2 usdc fees collected (6dp) ", usdcFeesCollected);
        emit log_named_uint("Q2 tokenId", tokenId);
    }

    /// @dev The two approvals the direct model does not need.
    function _armAndAssertApprovals() private {
        uint256 g = gasleft();
        custody.armApprovals(address(token), type(uint128).max);
        gasArm = g - gasleft();

        (uint160 allowed,,) =
            IPermit2Min(ArcV4.PERMIT2).allowance(address(custody), address(token), ArcV4.POSITION_MANAGER);
        assertEq(allowed, uint160(type(uint128).max), "permit2 allowance did not stick");

        // NEGATIVE CONTROL: an address that armed nothing has no allowance, so
        // the read above is discriminating rather than always-true.
        (uint160 strangerAllowed,,) =
            IPermit2Min(ArcV4.PERMIT2).allowance(address(0xBEEF), address(token), ArcV4.POSITION_MANAGER);
        assertEq(strangerAllowed, 0, "permit2 allowance read is not discriminating");
    }

    function _mintAndAssert() private {
        uint256 usdcBefore = IERC20(Arc.USDC).balanceOf(address(custody));
        uint256 tokBefore = token.balanceOf(address(custody));

        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            key,
            tickLower,
            tickUpper,
            uint256(uint256(LIQUIDITY)),
            type(uint128).max, // amount0Max
            type(uint128).max, // amount1Max
            address(custody), // owner of the NFT
            bytes("")
        );
        params[1] = abi.encode(key.currency0, key.currency1);

        uint256 g = gasleft();
        custody.mint(abi.encode(actions, params), block.timestamp);
        gasMint = g - gasleft();

        // THE CLAIM: a bare contract with NO onERC721Received holds the NFT.
        assertEq(POSM.nextTokenId(), tokenId + 1, "no NFT was minted");
        assertEq(POSM.ownerOf(tokenId), address(custody), "NFT did not land on the custody contract");
        assertEq(POSM.getPositionLiquidity(tokenId), uint128(uint256(LIQUIDITY)), "wrong liquidity");

        tokenSpentToMint = tokBefore - token.balanceOf(address(custody));
        assertGt(tokenSpentToMint, 0, "the mint cost no token at all");
        assertEq(
            IERC20(Arc.USDC).balanceOf(address(custody)),
            usdcBefore,
            "SINGLE-SIDED VIOLATED: the mint consumed quote"
        );

        _assertPositionSitsUnderPosmNotCustody();
    }

    /// @dev The structural difference between the two models, asserted rather
    ///      than described: the PoolManager credits the position to POSM under a
    ///      salt of the token id, and the custody contract owns NOTHING in the
    ///      PoolManager. The NFT is the only thing tying the two together.
    function _assertPositionSitsUnderPosmNotCustody() private view {
        (uint128 liqUnderPosm,,) =
            SV.getPositionInfo(poolId, ArcV4.POSITION_MANAGER, tickLower, tickUpper, _posmSalt(tokenId));
        assertEq(liqUnderPosm, uint128(uint256(LIQUIDITY)), "PoolManager does not hold it under POSM");

        (uint128 liqUnderCustody,,) =
            SV.getPositionInfo(poolId, address(custody), tickLower, tickUpper, bytes32(0));
        assertEq(liqUnderCustody, 0, "the custody contract is NOT a PoolManager position owner here");
    }

    function _swapAndAssert() private {
        assertLt(_currentTick(), tickLower, "price should start below the range");
        (uint256 spent6, uint256 out18) = _buyIntoRange();
        assertEq(spent6, SWAP_USDC6, "exact-input sign convention changed");
        assertGt(out18, 0, "the swap bought no token");
        assertGe(_currentTick(), tickLower, "the swap never entered the range");
    }

    function _collectAndAssert() private {
        uint256 usdcPre = IERC20(Arc.USDC).balanceOf(address(custody));

        bytes memory cActions = abi.encodePacked(V4Actions.DECREASE_LIQUIDITY, V4Actions.TAKE_PAIR);
        bytes[] memory cParams = new bytes[](2);
        // liquidity 0 = fees only. This is v4's `collect`; there is no other.
        cParams[0] = abi.encode(tokenId, uint256(0), uint128(0), uint128(0), bytes(""));
        cParams[1] = abi.encode(key.currency0, key.currency1, address(custody));

        uint256 g = gasleft();
        custody.collect(abi.encode(cActions, cParams), block.timestamp);
        gasCollect = g - gasleft();

        usdcFeesCollected = IERC20(Arc.USDC).balanceOf(address(custody)) - usdcPre;
        assertGt(usdcFeesCollected, 0, "NO FEES COLLECTED - Q2 fails here");
        assertApproxEqRel(usdcFeesCollected, SWAP_USDC6 / 100, 0.02e18, "fee is not ~1% of input");

        // PRINCIPAL UNTOUCHED.
        assertEq(POSM.getPositionLiquidity(tokenId), uint128(uint256(LIQUIDITY)), "collect moved principal");
        assertEq(POSM.ownerOf(tokenId), address(custody), "collect moved the NFT");
    }

    /// @dev v4 POSM uses the token id as the position salt.
    ///      ASSERTED, NOT ASSUMED: if this were wrong, the `liqUnderPosm` check
    ///      above would read an empty slot and fail.
    function _posmSalt(uint256 id) internal pure returns (bytes32) {
        return bytes32(id);
    }
}

/*//////////////////////////////////////////////////////////////////////////
                        Q3 - SURFACE, NOT JUST COST

    `ArgusFeeLocker`'s entire security argument is the functions it does NOT
    have, and `test/unit/ArgusFeeLocker.t.sol` freezes that by asserting the
    compiled ABI against a hardcoded 15-entry list plus "exactly one receive,
    zero fallback". So the useful output of this spike is not a gas number -
    it is the exact set of entries that list would have to GAIN.

    These tests enumerate the two custody contracts' compiled ABIs out of the
    artifacts, the same way the locker's own test does, so the answer is read
    off the compiler rather than off my recollection of what I wrote.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeV4SurfaceTest is SpikeV4Base {
    DirectCustody internal direct;
    PosmCustody internal posm;

    function setUp() public override {
        super.setUp();
        direct = new DirectCustody();
        posm = new PosmCustody();
    }

    /// @notice NEITHER model needs an ERC-721 receiver - and for Q2 that is a
    ///         real measurement, not a default.
    ///
    /// @dev The Q2 test mints an NFT straight onto `PosmCustody`, which has no
    ///      `onERC721Received` and no `fallback`. If v4's PositionManager used
    ///      `_safeMint`, that mint would have reverted. It does not, so it uses
    ///      `_mint` - the same as v3, and the same as the note already in
    ///      `ArgusFeeLocker.onERC721Received`.
    ///
    ///      This test PROVES the contract genuinely lacks the function, so that
    ///      the Q2 mint succeeding means what it looks like it means. The
    ///      positive control is in the same run: a selector the contract DOES
    ///      have must succeed against the identical call mechanism.
    function test_Q3_neitherCustodyContractHasAnErc721Receiver() public {
        bytes memory hook = abi.encodeWithSignature(
            "onERC721Received(address,address,uint256,bytes)", address(0), address(0), uint256(1), ""
        );

        (bool okDirect,) = address(direct).call(hook);
        assertFalse(okDirect, "DirectCustody unexpectedly answers onERC721Received");

        (bool okPosm,) = address(posm).call(hook);
        assertFalse(okPosm, "PosmCustody unexpectedly answers onERC721Received - Q2's mint proves nothing");

        // POSITIVE CONTROLS, same mechanism, same run: a function each contract
        // really does have must succeed. Without these, a reverting RPC or a
        // bad address would make the two assertions above pass for free.
        (bool okDirectReal,) = address(direct)
            .call(
                abi.encodeWithSignature(
                    "configure((address,address,uint24,int24,address),int24,int24)", key, tickLower, tickUpper
                )
            );
        assertTrue(okDirectReal, "positive control failed: DirectCustody.configure");

        (bool okPosmReal,) = address(posm)
            .call(abi.encodeWithSignature("armApprovals(address,uint256)", address(token), uint256(1)));
        assertTrue(okPosmReal, "positive control failed: PosmCustody.armApprovals");

        // And neither has a fallback, which is the other half of the locker's
        // ERC-1271 argument. A contract WITH a fallback would have answered the
        // unknown selector above, so `okDirect == false` is already the proof.
    }

    /// @notice Enumerate what each model forces onto the ABI. Read from the
    ///         artifact, not from the source.
    function test_Q3_printCompiledSurfaces() public {
        _dump("DirectCustody");
        _dump("PosmCustody");
    }

    function _dump(string memory name) private {
        string memory json = vm.readFile(string.concat("out/SpikeV4Custody.t.sol/", name, ".json"));
        string[] memory sigs = vm.parseJsonKeys(json, ".methodIdentifiers");

        emit log_string(string.concat("---- ", name, " external surface ----"));
        for (uint256 i; i < sigs.length; ++i) {
            emit log_string(string.concat("  ", sigs[i]));
        }

        uint256 functions;
        uint256 receives;
        uint256 fallbacks;
        for (uint256 i; i < 256; ++i) {
            string memory k = string.concat(".abi[", vm.toString(i), "]");
            if (!vm.keyExistsJson(json, k)) break;
            bytes32 kind = keccak256(bytes(vm.parseJsonString(json, string.concat(k, ".type"))));
            if (kind == keccak256(bytes("function"))) ++functions;
            else if (kind == keccak256(bytes("receive"))) ++receives;
            else if (kind == keccak256(bytes("fallback"))) ++fallbacks;
        }
        emit log_named_uint(string.concat(name, " functions"), functions);
        emit log_named_uint(string.concat(name, " receives "), receives);
        emit log_named_uint(string.concat(name, " fallbacks"), fallbacks);
    }
}

/// @notice A custody contract IDENTICAL to {PosmCustody} except that it answers
///         ERC-1271. It exists to be the POSITIVE CONTROL for the approval test
///         below - without it, "permit reverted" would be indistinguishable
///         from "permit is broken on Arc" or "my calldata was wrong".
contract PosmCustodyWithErc1271 {
    IPositionManagerMin private constant POSM = IPositionManagerMin(ArcV4.POSITION_MANAGER);

    function armApprovals(address token, uint256 amount) external {
        IERC20(token).approve(ArcV4.PERMIT2, amount);
        IPermit2Min(ArcV4.PERMIT2).approve(token, ArcV4.POSITION_MANAGER, uint160(amount), type(uint48).max);
    }

    function mint(bytes calldata unlockData, uint256 deadline) external {
        POSM.modifyLiquidities(unlockData, deadline);
    }

    /// @dev The obliging return value the locker's natspec warns about. This is
    ///      what "a `fallback()` added for some innocent forwarding purpose"
    ///      would amount to.
    function isValidSignature(bytes32, bytes calldata) external pure returns (bytes4) {
        return 0x1626ba7e;
    }

    receive() external payable {}
}

/*//////////////////////////////////////////////////////////////////////////
        Q3 - THE ERC-1271 APPROVAL ROUTE, TESTED ON v4 RATHER THAN ASSUMED

    ArgusFeeLocker's natspec says the ONLY way a third party can ever hold an
    approval on the locked position is `permit` resolving a CONTRACT owner's
    signature through `IERC1271(owner).isValidSignature`, and that it is
    unsatisfiable only because the locker has no such entry point and no
    fallback to stand in for one. That was written about Uniswap v3.

    This asks whether it is still true of v4's PositionManager on Arc. It is
    not a question that can be answered by reading the ABI: `isValidSignature`
    IS in POSM's bytecode, and calling it reverts (see ArcV4 for that
    correction). Only executing the attack settles it.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeV4PermitRouteTest is SpikeV4Base {
    IPositionManagerMin internal constant POSM = IPositionManagerMin(ArcV4.POSITION_MANAGER);

    address internal attacker = address(0xA77ACC);

    function _mintTo(address who) private returns (uint256 id) {
        id = POSM.nextTokenId();
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            key,
            tickLower,
            tickUpper,
            uint256(uint256(LIQUIDITY)),
            type(uint128).max,
            type(uint128).max,
            who,
            bytes("")
        );
        params[1] = abi.encode(key.currency0, key.currency1);
        (bool ok,) = who.call(
            abi.encodeWithSignature("mint(bytes,uint256)", abi.encode(actions, params), block.timestamp)
        );
        require(ok, "mint failed");
    }

    /// @notice THE POSITIVE CONTROL. An otherwise-identical custody contract
    ///         that answers ERC-1271 CAN have an approval planted on its locked
    ///         position by a stranger, with a signature that is pure garbage.
    function test_Q3_permitPlantsApprovalWhenOwnerAnswersErc1271() public {
        PosmCustodyWithErc1271 obliging = new PosmCustodyWithErc1271();
        token.transfer(address(obliging), 1e26);
        obliging.armApprovals(address(token), type(uint128).max);
        uint256 id = _mintTo(address(obliging));

        assertEq(POSM.ownerOf(id), address(obliging), "setup: NFT not owned by the obliging contract");
        assertEq(POSM.getApproved(id), address(0), "setup: an approval already existed");

        // 65 bytes of nothing. The contract path never inspects it.
        bytes memory garbage = new bytes(65);

        vm.prank(attacker);
        POSM.permit(attacker, id, block.timestamp + 1 days, 0, garbage);

        assertEq(
            POSM.getApproved(id),
            attacker,
            "the ERC-1271 route did NOT plant an approval - the control does not fire"
        );
        emit log_string("Q3: ERC-1271 owner => stranger holds an approval on the locked position");
    }

    /// @notice THE ACTUAL RESULT. The same attack against a custody contract
    ///         with no `isValidSignature` and no `fallback` fails.
    function test_Q3_permitCannotReachAPositionOwnedByASurfacelessContract() public {
        PosmCustody bare = new PosmCustody();
        token.transfer(address(bare), 1e26);
        bare.armApprovals(address(token), type(uint128).max);
        uint256 id = _mintTo(address(bare));

        assertEq(POSM.ownerOf(id), address(bare), "setup: NFT not owned by the bare contract");

        bytes memory garbage = new bytes(65);

        // Expected to fail, so it goes through the fixture's snapshot path -
        // the shim moves USDC with `vm.deal`, which Foundry does not journal.
        (bool ok,) = callAndRollBack(
            ArcV4.POSITION_MANAGER,
            abi.encodeWithSignature(
                "permit(address,uint256,uint256,uint256,bytes)",
                attacker,
                id,
                block.timestamp + 1 days,
                uint256(0),
                garbage
            )
        );

        assertFalse(ok, "permit SUCCEEDED against a contract with no isValidSignature");
        assertEq(POSM.getApproved(id), address(0), "an approval exists on the locked position");
    }

    /// @notice And the direct model has no such route at all: there is no NFT,
    ///         so there is no `permit`, no `approve`, no operator, and nothing
    ///         for an ERC-1271 answer to be asked about.
    function test_Q3_directModelHasNoApprovalConceptAtAll() public {
        uint256 idBefore = POSM.nextTokenId();

        DirectCustody d = new DirectCustody();
        d.configure(key, tickLower, tickUpper);
        token.transfer(address(d), 1e26);
        d.open(LIQUIDITY);

        // The position exists...
        (uint128 liq,,) = SV.getPositionInfo(poolId, address(d), tickLower, tickUpper, bytes32(0));
        assertEq(liq, uint128(uint256(LIQUIDITY)), "no position to talk about");

        // ...and POSM's id counter did not move, so there is NO NFT for
        // `permit` / `getApproved` / `approve` / `setApprovalForAll` to act on.
        // The ERC-1271 route proven live in the test above has no subject here.
        assertEq(POSM.nextTokenId(), idBefore, "the direct model minted an NFT");

        // POSITIVE CONTROL for that counter, in the same run and the same pool:
        // a POSM mint DOES move it. Without this, "the counter did not move"
        // could just mean the counter is stuck.
        PosmCustody p = new PosmCustody();
        token.transfer(address(p), 1e26);
        p.armApprovals(address(token), type(uint128).max);
        _mintTo(address(p));
        assertEq(POSM.nextTokenId(), idBefore + 1, "control failed: POSM mint did not move the counter");
    }
}

/*//////////////////////////////////////////////////////////////////////////
        Q3 / §7 - WHICH HALF OF EACH RESULT DEPENDS ON THE USDC SHIM

    The report has to say which results would NOT be proven against real Arc
    USDC. Reasoning about that from the call graph is exactly the kind of
    claim this engagement keeps getting wrong, so it is MEASURED instead:
    `0xef` - the real on-chain byte at the precompile, which revm cannot
    execute - is etched back over the shim, and the same operations are run
    again. Whatever still works did not depend on the shim.

    `vm.etch(NATIVE, hex"ef")` restores the ACTUAL deployed condition rather
    than removing the code, so a call into it dies the way it dies on a real
    `forge test` without the fixture.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeV4ShimDependenceTest is SpikeV4Base {
    IPositionManagerMin internal constant POSM = IPositionManagerMin(ArcV4.POSITION_MANAGER);

    /// @dev The single byte actually deployed at `0x1800…0000` on Arc.
    bytes internal constant EF_MARKER = hex"ef";

    address internal constant NATIVE_PRECOMPILE = 0x1800000000000000000000000000000000000000;

    function _unshim() private {
        vm.etch(NATIVE_PRECOMPILE, EF_MARKER);
    }

    function _reshim() private {
        ArcPrecompiles.install();
    }

    /// @notice OPENING a single-sided position above spot does NOT depend on the
    ///         shim, in either model. It costs only the launched token, which is
    ///         an ordinary ERC-20 with ordinary storage.
    function test_Q3_openingIsIndependentOfTheUsdcShim() public {
        _unshim();

        // --- direct model ---
        DirectCustody d = new DirectCustody();
        d.configure(key, tickLower, tickUpper);
        token.transfer(address(d), 1e26);
        d.open(LIQUIDITY);
        (uint128 liq,,) = SV.getPositionInfo(poolId, address(d), tickLower, tickUpper, bytes32(0));
        assertEq(liq, uint128(uint256(LIQUIDITY)), "direct open failed without the shim");

        // --- POSM model ---
        PosmCustody p = new PosmCustody();
        token.transfer(address(p), 1e26);
        p.armApprovals(address(token), type(uint128).max);
        uint256 id = POSM.nextTokenId();
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            key,
            tickLower,
            tickUpper,
            uint256(uint256(LIQUIDITY)),
            type(uint128).max,
            type(uint128).max,
            address(p),
            bytes("")
        );
        params[1] = abi.encode(key.currency0, key.currency1);
        p.mint(abi.encode(actions, params), block.timestamp);
        assertEq(POSM.ownerOf(id), address(p), "POSM mint failed without the shim");

        emit log_string("Q3: BOTH opens succeed with the precompile un-shimmed");
    }

    /// @notice NEGATIVE CONTROL for the test above, and the finding for §7: a
    ///         USDC movement really does fail without the shim. Without this,
    ///         "the open worked un-shimmed" could mean the un-shim did nothing.
    function test_Q3_negativeControl_usdcMovementFailsWithoutTheShim() public {
        fundUsdc6(address(this), 1_000_000);
        _unshim();

        (bool ok,) = callAndRollBack(
            Arc.USDC, abi.encodeWithSignature("transfer(address,uint256)", address(0xBEEF), uint256(1))
        );
        assertFalse(ok, "a USDC transfer SUCCEEDED with the precompile un-shimmed - the un-shim is inert");

        // POSITIVE CONTROL: re-install and the identical transfer works.
        _reshim();
        (bool ok2,) =
            Arc.USDC.call(abi.encodeWithSignature("transfer(address,uint256)", address(0xBEEF), uint256(1)));
        assertTrue(ok2, "the shim did not restore USDC movement");
    }

    /// @notice COLLECTING fees DOES depend on the shim, in both models, because
    ///         the fees arrive as USDC and taking them out is a USDC movement.
    ///         Everything this spike says about a COLLECT is therefore proven
    ///         against the emulation, not against real Arc USDC.
    function test_Q3_collectingDependsOnTheUsdcShim() public {
        DirectCustody d = new DirectCustody();
        d.configure(key, tickLower, tickUpper);
        token.transfer(address(d), 1e26);
        d.open(LIQUIDITY);
        _buyIntoRange();

        _unshim();
        (bool ok,) = callAndRollBack(address(d), abi.encodeWithSignature("collect()"));
        assertFalse(ok, "collect SUCCEEDED un-shimmed - then the fees are not moving USDC");

        // POSITIVE CONTROL: with the shim back, the identical call works and
        // really does pay fees.
        _reshim();
        uint256 pre = IERC20(Arc.USDC).balanceOf(address(d));
        d.collect();
        assertGt(IERC20(Arc.USDC).balanceOf(address(d)) - pre, 0, "control failed: no fees with the shim on");

        emit log_string("Q3: collect is shim-DEPENDENT in the direct model");
    }
}
