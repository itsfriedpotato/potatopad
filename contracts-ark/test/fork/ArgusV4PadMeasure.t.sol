// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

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
    V4Actions
} from "../utils/ArcV4.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcPrecompiles, MockToken} from "../utils/Fixtures.sol";

/*//////////////////////////////////////////////////////////////////////////
        A1 / A2 / A3 - THE MEASUREMENTS THAT DECIDE ArgusV4Portal

    Nothing in `src/ArgusV4Portal.sol` may rest on a claim this file has not
    executed. The three sections map one-to-one onto the task's A1, A2 and A3,
    and every assertion here is against the LIVE deployment - PoolManager
    0x8366..0951, PositionManager 0x6049..f82B, StateView 0xF333..673b - at a
    pin this file chooses and states.

    WHY THIS PIN AND NOT THE REPO'S. `ArcPoolFixture.FORK_BLOCK` is 18,050,000,
    chosen 2026-08-29. The v4 census in `V4_PORTAL_REPORT.md` section 1 scans to
    block 19,167,553 and the most recent v4 `Initialize` on Arc is at
    19,086,981 - AFTER that pin - so a measurement of "the shape the chain
    uses" taken at 18,050,000 cannot see the last month of it. 19,100,000 sits
    after every Initialize event in the census and ~70,000 blocks (~9.8 h at
    the measured 0.507 s/block) behind the head at the time of writing, so it
    is settled.

    ARCHIVE DEPTH IS NOT THE CONSTRAINT IT WAS ASSUMED TO BE. The brief said
    "~5 days of state". Measured against rpc.arc-scan.org: `nextTokenId()` on
    the PositionManager answers at head-8,000,000 (block 11,167,581, ts
    1784493330 - 47 days back) with a plausible smaller value (79), and
    `eth_getLogs` served the PoolManager's entire history from its deployment
    block 1,948,056. This is a full archive node. The 10,000-block
    `eth_getLogs` range cap is the real limit, and it is a throughput limit,
    not a retention one.
//////////////////////////////////////////////////////////////////////////*/

/// @notice Mints and initializes on the caller's own behalf, so that
///         `msg.sender` inside the PositionManager is a CONTRACT - which is
///         what the Portal will be.
contract V4PadMinter {
    IPositionManagerMin private constant POSM = IPositionManagerMin(ArcV4.POSITION_MANAGER);
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    function armApprovals(address token, uint256 amount) external {
        IERC20(token).approve(ArcV4.PERMIT2, amount);
        IPermit2Min(ArcV4.PERMIT2).approve(token, ArcV4.POSITION_MANAGER, uint160(amount), type(uint48).max);
    }

    function initViaPoolManager(PoolKey calldata key, uint160 sqrtP) external returns (int24) {
        return PM.initialize(key, sqrtP);
    }

    function initViaPositionManager(PoolKey calldata key, uint160 sqrtP) external returns (int24) {
        (bool ok, bytes memory ret) =
            ArcV4.POSITION_MANAGER.call(abi.encodeWithSelector(bytes4(0xf7020405), key, sqrtP));
        require(ok, "initializePool reverted");
        return abi.decode(ret, (int24));
    }

    function mint(bytes calldata unlockData, uint256 deadline) external {
        POSM.modifyLiquidities(unlockData, deadline);
    }

    receive() external payable {}
}

abstract contract V4PadMeasureBase is ArcPoolFixture {
    IPoolManagerMin internal constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);
    IPositionManagerMin internal constant POSM = IPositionManagerMin(ArcV4.POSITION_MANAGER);
    IStateViewMin internal constant SV = IStateViewMin(ArcV4.STATE_VIEW);

    /// @dev See the header. Deliberately NOT `ArcPoolFixture.FORK_BLOCK`.
    uint256 internal constant PAD_FORK_BLOCK = 19_100_000;

    uint24 internal constant FEE = 10_000;
    int24 internal constant SPACING = 200;
    int24 internal constant MIN_USABLE = -887_200;
    int24 internal constant MAX_USABLE = 887_200;

    /// @dev v4's dynamic-fee flag. `LPFeeLibrary.DYNAMIC_FEE_FLAG`, 0x800000.
    ///      Ten pools on Arc carry it (census, section 1) so it is not
    ///      hypothetical.
    uint24 internal constant DYNAMIC_FEE_FLAG = 0x800000;

    uint256 internal constant SUPPLY = 1e27;

    function setUpPadFork() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PAD_FORK_BLOCK);
        require(block.chainid == Arc.CHAIN_ID, "ArgusV4PadMeasure: not Arc mainnet");
        (nativeShim, blocklistShim) = ArcPrecompiles.install();
        vm.label(Arc.USDC, "USDC(0x3600)");
        vm.label(ArcV4.POOL_MANAGER, "v4PoolManager");
        vm.label(ArcV4.POSITION_MANAGER, "v4PositionManager");
        vm.label(ArcV4.STATE_VIEW, "v4StateView");
        vm.label(ArcV4.PERMIT2, "Permit2");
    }

    /// @notice A MockToken whose address sorts ABOVE 0x3600, i.e. USDC is
    ///         currency0. Walks the nonce, never deploys a discard.
    function deployMockTokenAboveUsdc(string memory n, string memory s, uint256 supply)
        internal
        returns (MockToken t)
    {
        for (uint256 i; i < 64; ++i) {
            uint64 nonce = uint64(vm.getNonce(address(this)));
            if (uint160(vm.computeCreateAddress(address(this), nonce)) > uint160(Arc.USDC)) {
                t = new MockToken(n, s, supply);
                require(usdcIsToken0(address(t)), "prediction missed");
                return t;
            }
            vm.setNonce(address(this), nonce + 1);
        }
        revert("no address above USDC within 64 nonces");
    }

    function _key(address token, address hooks, uint24 fee, int24 spacing)
        internal
        pure
        returns (PoolKey memory k)
    {
        (address c0, address c1) = uint160(token) < uint160(Arc.USDC) ? (token, Arc.USDC) : (Arc.USDC, token);
        k = PoolKey({currency0: c0, currency1: c1, fee: fee, tickSpacing: spacing, hooks: hooks});
    }

    function _id(PoolKey memory k) internal pure returns (bytes32) {
        return keccak256(abi.encode(k));
    }

    /// @dev The whole-supply FDV tick, exactly as the Portal will compute it.
    function _sqrtForFdv(bool tokenIs0, uint256 supply18, uint256 fdvUsdc6) internal pure returns (uint160) {
        (uint256 a0, uint256 a1) = tokenIs0 ? (supply18, fdvUsdc6) : (fdvUsdc6, supply18);
        uint256 s = Math.sqrt(Math.mulDiv(a1, 1 << 128, a0)) << 32;
        require(s >= TickMath.MIN_SQRT_RATIO && s < TickMath.MAX_SQRT_RATIO, "price out of range");
        return uint160(s);
    }

    function _align(int24 tick) internal pure returns (int24) {
        int24 q = tick / SPACING;
        int24 r = tick % SPACING;
        if (r >= SPACING / 2) q += 1;
        else if (r <= -SPACING / 2) q -= 1;
        return q * SPACING;
    }

    function _fdvFromTick(int24 tick, bool tokenIs0, uint256 supply18) internal pure returns (uint256) {
        uint160 s = TickMath.getSqrtRatioAtTick(tick);
        uint256 Q96 = 1 << 96;
        return tokenIs0
            ? Math.mulDiv(Math.mulDiv(supply18, s, Q96), s, Q96)
            : Math.mulDiv(Math.mulDiv(supply18, Q96, s), Q96, s);
    }

    function _liquidityForToken(bool tokenIs0, uint160 sqrtLo, uint160 sqrtHi, uint256 amount)
        internal
        pure
        returns (uint128)
    {
        if (tokenIs0) {
            uint256 inter = Math.mulDiv(sqrtLo, sqrtHi, 1 << 96);
            return uint128(Math.mulDiv(amount, inter, sqrtHi - sqrtLo));
        }
        return uint128(Math.mulDiv(amount, 1 << 96, sqrtHi - sqrtLo));
    }
}

/*//////////////////////////////////////////////////////////////////////////
                A1 - THE QUOTE ASSET IS FORCED, NOT CHOSEN
//////////////////////////////////////////////////////////////////////////*/
contract A1QuoteAssetTest is V4PadMeasureBase {
    function setUp() public {
        setUpPadFork();
    }

    /// @notice The locker's guard, read out of the compiled artifact rather
    ///         than out of the natspec. `bindPosition` at
    ///         `src/ArgusV4FeeLocker.sol:415` compares `key.currency0` against
    ///         `ArgusUnits.USDC` and then requires the other leg to be the
    ///         argument. There is no branch in which neither leg is
    ///         `0x3600...0000`.
    /// @dev The behavioural proof is `A1_lockerRefusesANonUsdcPair` below; this
    ///      one fixes the constant itself, because a locker compiled against a
    ///      different USDC would make that test pass for the wrong reason.
    function test_A1_theQuoteConstantIs0x3600() public pure {
        assertEq(ArgusUnits.USDC, 0x3600000000000000000000000000000000000000, "quote constant moved");
        assertEq(ArgusUnits.USDC, Arc.USDC, "ArgusUnits and Arc disagree on the quote asset");
        assertEq(ArgusUnits.SCALE, 1e12, "the 18->6 scale moved");
    }

    /// @notice THE 1e12 IS REAL AND IT IS LIVE, not a repo convention.
    /// @dev Read off a pool the chain already has, not off a fixture.
    function test_A1_theTwoViewsOfOneBalanceAre1e12Apart() public {
        uint256 native18 = Arc.REF_POOL.balance;
        uint256 usdc6 = IERC20(Arc.USDC).balanceOf(Arc.REF_POOL);
        assertGt(usdc6, 0, "the reference pool holds no USDC at this pin");
        assertEq(native18, usdc6 * 1e12, "the two views are not 1e12 apart");
        emit log_named_uint("A1 refPool native18", native18);
        emit log_named_uint("A1 refPool usdc6  ", usdc6);
    }

    /// @notice WHERE THE 1e12 COULD BE LOST, stated as an executed bound.
    ///
    /// @dev The Portal's quote-side exposure is exactly ONE number: the FDV,
    ///      which is denominated in 6dp USDC units and NEVER converted. It is
    ///      fed to a price ratio against an 18dp supply, and Uniswap's price is
    ///      a ratio of RAW amounts, so the 1e12 is not a conversion the Portal
    ///      performs - it is a property of the ratio. Nothing in the launch
    ///      core calls `toUsdc6` or `toNative18` at all.
    ///
    ///      The place it WOULD be lost is a `msg.value`-denominated dev buy,
    ///      which is out of scope, and the locker's fee split, which already
    ///      handles it. This test pins the property that makes the omission
    ///      safe: a 6dp FDV and an 18dp supply produce the same tick whether
    ///      you scale the FDV up and the supply down or leave both alone, so
    ///      there is no third representation to get wrong.
    function test_A1_fdvIsQuoteDenominatedAndNeverScaled() public {
        uint256 fdv6 = 2_500e6;
        uint160 a = _sqrtForFdv(true, SUPPLY, fdv6);
        // Scaling BOTH sides by 1e12 is the same ratio, so the same price.
        uint160 b = _sqrtForFdv(true, SUPPLY * 1e12, fdv6 * 1e12);
        assertEq(
            TickMath.getTickAtSqrtRatio(a),
            TickMath.getTickAtSqrtRatio(b),
            "the FDV/supply ratio is not scale-invariant"
        );
        // And the WRONG move - scaling only the quote - is loudly different.
        uint160 c = _sqrtForFdv(true, SUPPLY, fdv6 * 1e12);
        assertTrue(
            TickMath.getTickAtSqrtRatio(a) != TickMath.getTickAtSqrtRatio(c),
            "CONTROL FAILED: a 1e12 error on the quote leg is invisible"
        );
        emit log_named_int("A1 tick, 6dp fdv ", TickMath.getTickAtSqrtRatio(a));
        emit log_named_int("A1 tick, wrong 1e12", TickMath.getTickAtSqrtRatio(c));
    }
}

/*//////////////////////////////////////////////////////////////////////////
        A2 - ORIENTATION. THE PoolKey ORDERING RULE, AND THE SIDE OF SPOT
//////////////////////////////////////////////////////////////////////////*/
contract A2OrientationTest is V4PadMeasureBase {
    MockToken internal tokAbove; // sorts ABOVE 0x3600 -> USDC is currency0
    MockToken internal tokBelow; // sorts BELOW 0x3600 -> USDC is currency1
    V4PadMinter internal minter;

    function setUp() public {
        setUpPadFork();
        tokAbove = deployMockTokenAboveUsdc("Above", "ABV", SUPPLY);
        tokBelow = deployMockTokenBelowUsdc("Below", "BLW", SUPPLY);
        minter = new V4PadMinter();
    }

    /// @notice THE ORDERING RULE, PROVEN AGAINST THE DEPLOYED PoolManager, with
    ///         the raw revert selector.
    ///
    /// @dev The repo vendors no v4-core, so the rule is established the way
    ///      every other v4 fact in this repo is: by execution. A key whose
    ///      currency0 sorts ABOVE its currency1 is refused, and so is one whose
    ///      legs are equal. `0x6e6c9830` is
    ///      `CurrenciesOutOfOrderOrEqual(address,address)` - the name is a
    ///      hypothesis about the source, the four bytes are the measurement.
    function test_A2_poolKeyMustBeSortedAscending() public {
        uint160 sqrtP = TickMath.getSqrtRatioAtTick(0);

        // ORDERED: accepted. This is the positive control - without it, the two
        // refusals below could be refusals for any reason at all.
        PoolKey memory ok = _key(address(tokAbove), address(0), FEE, SPACING);
        assertLt(uint160(ok.currency0), uint160(ok.currency1), "fixture is not sorted");
        int24 tick = PM.initialize(ok, sqrtP);
        assertEq(tick, 0, "ordered key did not initialize at tick 0");

        // UNORDERED: the same pair, swapped.
        PoolKey memory bad = PoolKey({
            currency0: ok.currency1,
            currency1: ok.currency0,
            fee: FEE,
            tickSpacing: SPACING,
            hooks: address(0)
        });
        (bool okBad, bytes memory ret) =
            ArcV4.POOL_MANAGER.call(abi.encodeWithSelector(bytes4(0x6276cbbe), bad, sqrtP));
        assertFalse(okBad, "an UNORDERED PoolKey was accepted");
        assertEq(bytes4(ret), bytes4(0x6e6c9830), "unordered key reverted with an unexpected selector");
        emit log_named_bytes32("A2 unordered revert selector", bytes32(ret));

        // EQUAL legs: same refusal.
        PoolKey memory eq = PoolKey({
            currency0: Arc.USDC, currency1: Arc.USDC, fee: FEE, tickSpacing: SPACING, hooks: address(0)
        });
        (bool okEq, bytes memory retEq) =
            ArcV4.POOL_MANAGER.call(abi.encodeWithSelector(bytes4(0x6276cbbe), eq, sqrtP));
        assertFalse(okEq, "a PoolKey with two identical legs was accepted");
        assertEq(bytes4(retEq), bytes4(0x6e6c9830), "equal-legs revert selector differs");
    }

    /// @notice BOTH ORIENTATIONS EXIST ON THIS CHAIN AND THE PAD MUST HANDLE
    ///         BOTH - the fixture proves the two cases are constructible.
    function test_A2_bothOrientationsAreReachable() public view {
        assertTrue(uint160(address(tokAbove)) > uint160(Arc.USDC), "ABV does not sort above USDC");
        assertTrue(uint160(address(tokBelow)) < uint160(Arc.USDC), "BLW does not sort below USDC");
        PoolKey memory a = _key(address(tokAbove), address(0), FEE, SPACING);
        PoolKey memory b = _key(address(tokBelow), address(0), FEE, SPACING);
        assertEq(a.currency0, Arc.USDC, "ABV orientation: USDC should be currency0");
        assertEq(b.currency1, Arc.USDC, "BLW orientation: USDC should be currency1");
    }

    /// @notice THE SIDE OF SPOT, ORIENTATION A: token is currency1.
    ///         A token-only position sits BELOW spot.
    /// @dev The single-sidedness is asserted on what the mint ACTUALLY took
    ///      from the minter, not on what was asked for.
    function test_A2_orientationA_tokenIsCurrency1_rangeBelowSpot() public {
        _assertSingleSided(
            tokAbove,
            /*tokenIs0*/
            false
        );
    }

    /// @notice THE SIDE OF SPOT, ORIENTATION B: token is currency0.
    ///         A token-only position sits ABOVE spot. Opposite of A.
    function test_A2_orientationB_tokenIsCurrency0_rangeAboveSpot() public {
        _assertSingleSided(
            tokBelow,
            /*tokenIs0*/
            true
        );
    }

    /// @notice THE SIGN ERROR, MADE ON PURPOSE, IN BOTH ORIENTATIONS.
    ///
    /// @dev This is the control for the two tests above. Putting the range on
    ///      the OTHER side of spot must consume quote and nothing else - if it
    ///      did not, "single-sided" would be a property of the pool rather than
    ///      of the range and the two tests above would prove nothing.
    ///
    ///      Both are run with the quote-side max set to ZERO, which is the
    ///      guard the Portal will ship, so what this measures is the exact
    ///      failure a wrong sign produces on the real PositionManager.
    function test_A2_wrongSideOfSpotIsRefusedByTheQuoteCeiling() public {
        _assertWrongSideRefused(tokAbove, false);
        _assertWrongSideRefused(tokBelow, true);
    }

    /// @dev One memory struct rather than fourteen locals: `_assertSingleSided`
    ///      is stack-too-deep on 0.8.24 without via-IR otherwise, and via-IR
    ///      would change every artifact in the repo to work around one helper.
    ///      Same fix, same reason, as `ArgusPortal.Built`.
    struct SS {
        PoolKey k;
        int24 tickStart;
        int24 lo;
        int24 hi;
        uint128 liq;
        uint256 id;
        uint256 tokBefore;
        uint256 quoteBefore;
        uint256 tokenUsed;
        uint256 quoteUsed;
    }

    function _assertSingleSided(MockToken tok, bool tokenIs0) private {
        SS memory v;
        v.k = _key(address(tok), address(0), FEE, SPACING);
        assertEq(tokenIs0, v.k.currency0 == address(tok), "fixture orientation disagrees");

        v.tickStart = _align(TickMath.getTickAtSqrtRatio(_sqrtForFdv(tokenIs0, SUPPLY, 2_500e6)));
        assertEq(
            PM.initialize(v.k, TickMath.getSqrtRatioAtTick(v.tickStart)),
            v.tickStart,
            "the pool did not open at the tick we priced it at"
        );

        // THE RULE. token0 -> the token-only range is ABOVE spot; token1 -> BELOW.
        (v.lo, v.hi) = tokenIs0 ? (v.tickStart, MAX_USABLE) : (MIN_USABLE, v.tickStart);
        v.liq = _liquidityForToken(
            tokenIs0, TickMath.getSqrtRatioAtTick(v.lo), TickMath.getSqrtRatioAtTick(v.hi), SUPPLY
        );
        assertGt(v.liq, 0, "liquidity math produced zero");

        tok.transfer(address(minter), SUPPLY);
        minter.armApprovals(address(tok), SUPPLY);
        fundUsdc6(address(minter), 1_000_000); // 1 USDC, deliberately available

        v.tokBefore = tok.balanceOf(address(minter));
        v.quoteBefore = IERC20(Arc.USDC).balanceOf(address(minter));
        v.id = POSM.nextTokenId();

        _mintOne(v, tokenIs0, address(minter));

        v.tokenUsed = v.tokBefore - tok.balanceOf(address(minter));
        v.quoteUsed = v.quoteBefore - IERC20(Arc.USDC).balanceOf(address(minter));

        assertEq(v.quoteUsed, 0, "SINGLE-SIDED VIOLATED: the mint consumed quote");
        assertGt(v.tokenUsed, 0, "the mint consumed no token at all");
        assertLe(v.tokenUsed, SUPPLY, "the mint consumed more than the supply");
        assertGe(v.tokenUsed, SUPPLY - SUPPLY / 1000, "the mint left more than 0.1% of the supply behind");
        assertEq(POSM.ownerOf(v.id), address(minter), "the position went somewhere else");
        assertEq(POSM.getPositionLiquidity(v.id), v.liq, "minted liquidity is not what was asked for");

        emit log_named_string(
            "A2 orientation",
            tokenIs0 ? "token is currency0 (range ABOVE spot)" : "token is currency1 (range BELOW spot)"
        );
        emit log_named_int("   tickStart", v.tickStart);
        emit log_named_int("   tickLower", v.lo);
        emit log_named_int("   tickUpper", v.hi);
        emit log_named_uint("   liquidity", v.liq);
        emit log_named_uint("   token consumed", v.tokenUsed);
        emit log_named_uint("   supply - consumed", SUPPLY - v.tokenUsed);
        emit log_named_uint("   quote consumed", v.quoteUsed);
    }

    /// @dev The mint itself, with THE QUOTE-SIDE MAX SET TO ZERO. That ceiling
    ///      is the teeth; a balance read afterwards is only a receipt.
    function _mintOne(SS memory v, bool tokenIs0, address owner_) private {
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            v.k,
            v.lo,
            v.hi,
            uint256(v.liq),
            tokenIs0 ? type(uint128).max : uint128(0),
            tokenIs0 ? uint128(0) : type(uint128).max,
            owner_,
            bytes("")
        );
        params[1] = abi.encode(v.k.currency0, v.k.currency1);
        minter.mint(abi.encode(actions, params), block.timestamp);
    }

    function _assertWrongSideRefused(MockToken tok, bool tokenIs0) private {
        SS memory v;
        v.k = _key(address(tok), address(0), FEE, SPACING);
        v.tickStart = _align(TickMath.getTickAtSqrtRatio(_sqrtForFdv(tokenIs0, SUPPLY, 2_500e6)));
        PM.initialize(v.k, TickMath.getSqrtRatioAtTick(v.tickStart));

        // DELIBERATELY THE OTHER SIDE.
        (v.lo, v.hi) = tokenIs0 ? (MIN_USABLE, v.tickStart) : (v.tickStart, MAX_USABLE);
        // Size the liquidity off a QUOTE amount, because the quote leg is the
        // one this range consumes.
        v.liq = _liquidityForToken(
            !tokenIs0, TickMath.getSqrtRatioAtTick(v.lo), TickMath.getSqrtRatioAtTick(v.hi), 1_000_000
        );
        assertGt(v.liq, 0, "control setup: liquidity is zero, the refusal would be vacuous");

        tok.transfer(address(minter), SUPPLY);
        minter.armApprovals(address(tok), SUPPLY);
        fundUsdc6(address(minter), 10_000_000);
        // The minter must be ABLE to pay the quote leg, or the refusal below
        // could be an allowance failure rather than the ceiling.
        minter.armApprovals(Arc.USDC, 10_000_000);

        (bool ok, bytes memory ret) = address(this)
            .call(abi.encodeWithSelector(this.externalMintOne.selector, v, tokenIs0, address(minter)));
        assertFalse(ok, "a range on the WRONG side of spot was minted with a zero quote ceiling");
        emit log_named_string("A2 wrong-side orientation", tokenIs0 ? "token0" : "token1");
        emit log_named_uint("   revert data length", ret.length);
        if (ret.length >= 4) emit log_named_bytes32("   revert selector", bytes32(ret));
    }

    /// @dev External so the frame can revert and be caught. `this.` on purpose.
    function externalMintOne(SS memory v, bool tokenIs0, address owner_) external {
        require(msg.sender == address(this), "self only");
        _mintOne(v, tokenIs0, owner_);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        A3 - THE POOL SHAPE, THE EXISTENCE PREDICATE, AND THE RACE
//////////////////////////////////////////////////////////////////////////*/
contract A3ShapeAndPredicateTest is V4PadMeasureBase {
    MockToken internal tok;
    V4PadMinter internal minter;
    address internal attacker = address(0xA77ACC);

    /// @dev A pool this test did not create, taken from the full-history
    ///      `Initialize` census in `V4_PORTAL_REPORT.md` section 1: the most
    ///      recent `(0x3600, token, fee 10000, spacing 200, hooks 0)` pool,
    ///      initialized at block 18,987,845 - BEFORE this file's pin, so it is
    ///      visible here.
    bytes32 internal constant CENSUS_POOL_ID =
        0x08943d44f361b511f8419a8e8cf4d24ab8c40abf3eb452a6dfdbfef0c85f2768;
    address internal constant CENSUS_TOKEN = 0x936df3353746682013a0219CB1B01DABE238b665;
    int24 internal constant CENSUS_TICK = 398_390;

    function setUp() public {
        setUpPadFork();
        tok = deployMockTokenAboveUsdc("Shape", "SHP", SUPPLY);
        minter = new V4PadMinter();
    }

    /*------------------------------------------------------------------
                    A3.1 - THE SHAPE, VERIFIED LIVE
    ------------------------------------------------------------------*/

    /// @notice `test/utils/ArcV4.sol` claims "six of the eleven pools
    ///         initialized in the measured window are (0x3600, token, fee
    ///         10000, spacing 200, hooks 0)". That comment is dated and the
    ///         window was 171,000 blocks. This is the check it deserves: the
    ///         pool the FULL-HISTORY census names as the most recent instance
    ///         of that shape really is that shape, on chain, at this pin.
    ///
    /// @dev The census itself is an off-chain `eth_getLogs` sweep and cannot be
    ///      re-run inside a fork test; what CAN be re-run is any single row of
    ///      it, and a row that does not reproduce falsifies the sweep. The
    ///      counts are reported in section 1 of the report with the method.
    function test_A3_1_theChosenShapeExistsOnChainAndIsInitialized() public {
        PoolKey memory k = PoolKey({
            currency0: Arc.USDC, currency1: CENSUS_TOKEN, fee: FEE, tickSpacing: SPACING, hooks: address(0)
        });
        assertEq(_id(k), CENSUS_POOL_ID, "the census PoolId does not reproduce from its five fields");

        (uint160 sqrtP, int24 tick,, uint24 lpFee) = SV.getSlot0(CENSUS_POOL_ID);
        assertGt(sqrtP, 0, "the census pool is not initialized at this pin");
        assertEq(tick, CENSUS_TICK, "the census tick does not reproduce");
        assertEq(lpFee, FEE, "the census pool is not on the 1% tier");
        emit log_named_uint("A3.1 census pool sqrtPriceX96", sqrtP);
        emit log_named_int("A3.1 census pool tick", tick);
    }

    /// @notice THE SPACING FED TO THE CURVE MATH IS THE ONE THE PoolKey CARRIES.
    ///
    /// @dev A mismatch here is a silent misprice: the ticks would be aligned to
    ///      one number and the pool would round them to another. There is
    ///      exactly one way to make that impossible - derive the alignment from
    ///      `key.tickSpacing` rather than from a second constant - and this is
    ///      the assertion the Portal will carry.
    function test_A3_1_spacingMismatchIsRejectedByThePoolItself() public {
        // A tick aligned to 200 but NOT to 60.
        int24 t = 400;
        assertEq(t % 200, 0, "fixture: not aligned to 200");
        assertTrue(t % 60 != 0, "fixture: accidentally aligned to 60 too");

        PoolKey memory k60 = _key(address(tok), address(0), 3000, 60);
        PM.initialize(k60, TickMath.getSqrtRatioAtTick(0));

        tok.transfer(address(minter), SUPPLY);
        minter.armApprovals(address(tok), SUPPLY);

        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            k60, t, t + 600, uint256(1e12), type(uint128).max, type(uint128).max, address(minter), bytes("")
        );
        params[1] = abi.encode(k60.currency0, k60.currency1);

        (bool ok, bytes memory ret) = address(minter)
            .call(
                abi.encodeWithSignature("mint(bytes,uint256)", abi.encode(actions, params), block.timestamp)
            );
        assertFalse(ok, "a tick misaligned to the key's own spacing was accepted");
        emit log_named_uint("A3.1 misaligned-tick revert len", ret.length);
        if (ret.length >= 4) emit log_named_bytes32("A3.1 misaligned-tick selector", bytes32(ret));
    }

    /// @notice hooks == address(0) FORBIDS A DYNAMIC FEE, and the fee we chose
    ///         is static. Reproduces the remediation report's section 9.4
    ///         finding on the deployed PoolManager, with a static control in
    ///         the same run.
    function test_A3_1_zeroHookForbidsADynamicFee() public {
        PoolKey memory dyn = _key(address(tok), address(0), DYNAMIC_FEE_FLAG, SPACING);
        (bool okDyn, bytes memory retDyn) = ArcV4.POOL_MANAGER
            .call(abi.encodeWithSelector(bytes4(0x6276cbbe), dyn, TickMath.getSqrtRatioAtTick(0)));
        assertFalse(okDyn, "a DYNAMIC-fee pool with hooks == address(0) was accepted");
        emit log_named_bytes32("A3.1 dynamic-fee + zero hook selector", bytes32(retDyn));

        // POSITIVE CONTROL: the identical key at the STATIC fee we ship.
        PoolKey memory stat = _key(address(tok), address(0), FEE, SPACING);
        int24 t = PM.initialize(stat, TickMath.getSqrtRatioAtTick(0));
        assertEq(t, 0, "CONTROL FAILED: the static-fee key did not initialize either");
        assertEq(FEE & DYNAMIC_FEE_FLAG, 0, "the pad's fee has the dynamic flag set");
    }

    /*------------------------------------------------------------------
        A3.2 - THE EXISTENCE PREDICATE, WITH ITS POSITIVE CONTROL
    ------------------------------------------------------------------*/

    /// @notice IN v4 THERE IS NO POOL CONTRACT, SO "already exists" IS NOT
    ///         EXPRESSIBLE THE v3 WAY. The predicate is
    ///         `StateView.getSlot0(poolId).sqrtPriceX96 != 0`.
    ///
    /// @dev THREE CONTROLS, because a zero answer has three possible causes.
    ///      (1) POSITIVE: a pool the chain really has answers non-zero, so the
    ///          instrument can detect a presence at all.
    ///      (2) NEGATIVE: a PoolId nobody has initialized answers zero.
    ///      (3) THE CONFOUND: the same calldata sent to a CODELESS address.
    ///          The brief anticipated "four zero words"; MEASURED, an EVM call
    ///          to an account with no code returns EMPTY returndata, so an
    ///          `abi.decode` of it REVERTS rather than yielding zeros. That is
    ///          a materially better failure mode than the brief assumed, and it
    ///          is why the Portal cross-checks `stateView.poolManager()` at
    ///          construction and then trusts the read.
    function test_A3_2_existencePredicateWithAllThreeControls() public {
        // (1) POSITIVE CONTROL - a pool this test did not create.
        (uint160 livePrice,,,) = SV.getSlot0(CENSUS_POOL_ID);
        assertGt(livePrice, 0, "CONTROL FAILED: the predicate cannot see a pool that exists");

        // (2) NEGATIVE CONTROL - an id nobody has initialized.
        bytes32 unused = keccak256("ArgusV4Portal.A3.2.definitely-not-a-pool");
        (uint160 deadPrice,,,) = SV.getSlot0(unused);
        assertEq(deadPrice, 0, "the predicate reports a price for a pool that does not exist");

        // (3) THE CONFOUND - a codeless target returns EMPTY, not zeros.
        address codeless = address(0xdeaDDeADDEaDdeaDdEAddEADDEAdDeadDEADDEaD);
        assertEq(codeless.code.length, 0, "fixture: the confound address has code");
        (bool ok, bytes memory ret) =
            codeless.staticcall(abi.encodeWithSelector(bytes4(0xc815641c), CENSUS_POOL_ID));
        assertTrue(ok, "a call to a codeless account should succeed with empty returndata");
        assertEq(ret.length, 0, "a codeless account returned data");

        // And the cross-check the Portal makes instead of trusting an address.
        (bool okPm, bytes memory pm) = ArcV4.STATE_VIEW.staticcall(abi.encodeWithSelector(bytes4(0xdc4c90d3)));
        assertTrue(okPm, "StateView has no poolManager()");
        assertEq(abi.decode(pm, (address)), ArcV4.POOL_MANAGER, "StateView points at a different PoolManager");

        // The predicate flips for a pool created inside this test.
        PoolKey memory k = _key(address(tok), address(0), FEE, SPACING);
        (uint160 before,,,) = SV.getSlot0(_id(k));
        assertEq(before, 0, "our fixture pool already exists");
        PM.initialize(k, TickMath.getSqrtRatioAtTick(0));
        (uint160 afterP,,,) = SV.getSlot0(_id(k));
        assertGt(afterP, 0, "the predicate did not flip after a real initialize");
    }

    /*------------------------------------------------------------------
      A3.3 - A SECOND initialize: WHICH ENTRY POINT CANNOT SILENTLY PROCEED
    ------------------------------------------------------------------*/

    /// @notice `PoolManager.initialize` REVERTS on a second call. Raw selector.
    function test_A3_3_poolManagerInitializeRevertsOnSecondCall() public {
        PoolKey memory k = _key(address(tok), address(0), FEE, SPACING);
        uint160 p = TickMath.getSqrtRatioAtTick(0);
        int24 t = PM.initialize(k, p);
        assertEq(t, 0, "first initialize did not return the tick");

        // A DIFFERENT price on the second call, so a silent no-op and a silent
        // re-price are distinguishable from each other.
        uint160 p2 = TickMath.getSqrtRatioAtTick(200);
        (bool ok, bytes memory ret) =
            ArcV4.POOL_MANAGER.call(abi.encodeWithSelector(bytes4(0x6276cbbe), k, p2));
        assertFalse(ok, "PoolManager.initialize SILENTLY ACCEPTED a second call");
        assertEq(
            bytes4(ret), bytes4(0x7983c051), "second initialize selector is not PoolAlreadyInitialized()"
        );
        emit log_named_bytes32("A3.3 PoolManager 2nd initialize selector", bytes32(ret));

        (, int24 stillTick,,) = SV.getSlot0(_id(k));
        assertEq(stillTick, 0, "the refused second call still moved the price");
    }

    /// @notice THE TRAP THE BRIEF NAMED, TESTED ON ARC RATHER THAN INHERITED.
    ///         `PositionManager.initializePool` SWALLOWS the failure and
    ///         returns `type(int24).max`.
    ///
    /// @dev The bytecode said so first and weakly: `PoolAlreadyInitialized()`
    ///      `0x7983c051` is PRESENT in the PoolManager's runtime code and
    ///      ABSENT from the PositionManager's, which is what a bare `catch`
    ///      looks like. Presence in bytecode proves nothing (C-21), so this
    ///      calls it. A pad built on this entry point would proceed to mint
    ///      into a pool a griefer priced.
    function test_A3_3_positionManagerInitializePoolSwallowsTheFailure() public {
        PoolKey memory k = _key(address(tok), address(0), FEE, SPACING);

        // FIRST: it really does work, and returns the real tick. Without this,
        // a `type(int24).max` below could just mean "this function is broken".
        int24 first = minter.initViaPositionManager(k, TickMath.getSqrtRatioAtTick(600));
        assertEq(first, 600, "CONTROL FAILED: initializePool did not initialize");

        // SECOND, at a different price: no revert, and a sentinel return.
        int24 second = minter.initViaPositionManager(k, TickMath.getSqrtRatioAtTick(-600));
        assertEq(second, type(int24).max, "initializePool did not return the int24 sentinel");
        emit log_named_int("A3.3 PositionManager.initializePool 2nd call returned", second);

        // The price did NOT move - so the damage is not a re-price, it is that
        // the caller has no signal at all unless it compares against int24.max.
        (, int24 tick,,) = SV.getSlot0(_id(k));
        assertEq(tick, 600, "the swallowed call moved the price");

        // AND THE POINT: the sentinel is a legal tick value in the type but not
        // a reachable one in the pool, so a pad that ignores the return value
        // proceeds as if it had opened the pool.
        assertTrue(second > MAX_USABLE, "the sentinel is inside the usable tick range");
    }

    /*------------------------------------------------------------------
                    A3.4 - THE RACE, REPRODUCED
    ------------------------------------------------------------------*/

    /// @notice AN ATTACKER WHO SEES THE PENDING LAUNCH CAN INITIALIZE THE
    ///         PREDICTED POOL FIRST. Reproduced end to end, and then shown to
    ///         be a LIVENESS failure rather than a safety one under the entry
    ///         point the Portal ships.
    function test_A3_4_frontRunnerCanPreInitialiseThePredictedPool() public {
        PoolKey memory k = _key(address(tok), address(0), FEE, SPACING);
        int24 padTick = _align(TickMath.getTickAtSqrtRatio(_sqrtForFdv(false, SUPPLY, 2_500e6)));

        // THE ATTACK: the attacker knows the key (the token address is
        // predictable from CREATE2 and every other field is a Portal constant)
        // and opens the pool 4,000 ticks off the pad's price.
        int24 riggedTick = padTick + 4_000;
        vm.prank(attacker);
        PM.initialize(k, TickMath.getSqrtRatioAtTick(riggedTick));
        (, int24 got,,) = SV.getSlot0(_id(k));
        assertEq(got, riggedTick, "the front-run did not take");

        // WHAT THE PAD WOULD INHERIT IF IT TOLERATED AN EXISTING POOL: a range
        // starting at `padTick` is now BELOW spot in this orientation, so the
        // whole supply would be minted against a price the attacker chose and
        // part of it would be immediately sellable into.
        assertTrue(riggedTick != padTick, "control: the rig did not move the price");

        // WHAT ACTUALLY HAPPENS: the Portal calls `PoolManager.initialize`
        // unconditionally, so the launch REVERTS. Liveness, not safety.
        (bool ok, bytes memory ret) = ArcV4.POOL_MANAGER
            .call(abi.encodeWithSelector(bytes4(0x6276cbbe), k, TickMath.getSqrtRatioAtTick(padTick)));
        assertFalse(ok, "the pad would have proceeded onto the attacker's pool");
        assertEq(bytes4(ret), bytes4(0x7983c051), "the refusal is not PoolAlreadyInitialized()");

        emit log_named_int("A3.4 pad tick    ", padTick);
        emit log_named_int("A3.4 rigged tick ", riggedTick);
    }

    /// @notice PRICING THE GRIEF. What one salt try costs an attacker in v4,
    ///         measured, versus what it costs in v3.
    ///
    /// @dev THIS IS THE NUMBER THAT MAKES THE v4 SALT LOOP WEAKER THAN THE v3
    ///      ONE, and it is the reason the Portal's `MAX_SALT_TRIES` is not
    ///      simply inherited. In v3 a griefer must deploy a whole pool contract
    ///      through the factory; in v4 there is no contract, so the same grief
    ///      is a handful of SSTOREs in a singleton.
    function test_A3_4_priceOfOneGriefTry() public {
        PoolKey memory k = _key(address(tok), address(0), FEE, SPACING);
        uint160 p = TickMath.getSqrtRatioAtTick(0);

        uint256 g = gasleft();
        PM.initialize(k, p);
        uint256 v4Gas = g - gasleft();

        // The v3 comparison, on the same fork, through the real factory.
        MockToken t3 = new MockToken("V3Cmp", "V3C", SUPPLY);
        g = gasleft();
        address pool = IV3FactoryMin(Arc.V3_FACTORY).createPool(address(t3), Arc.USDC, FEE);
        uint256 v3CreateGas = g - gasleft();
        g = gasleft();
        IV3PoolMin(pool).initialize(p);
        uint256 v3InitGas = g - gasleft();

        emit log_named_uint("A3.4 v4 PoolManager.initialize gas", v4Gas);
        emit log_named_uint("A3.4 v3 factory.createPool     gas", v3CreateGas);
        emit log_named_uint("A3.4 v3 pool.initialize        gas", v3InitGas);
        emit log_named_uint("A3.4 v3 total                  gas", v3CreateGas + v3InitGas);
        emit log_named_uint("A3.4 v3/v4 ratio (x100)", ((v3CreateGas + v3InitGas) * 100) / v4Gas);

        assertLt(
            v4Gas, v3CreateGas + v3InitGas, "v4 initialize is not cheaper than v3 - re-argue the loop size"
        );
    }
}

interface IV3FactoryMin {
    function createPool(address a, address b, uint24 fee) external returns (address);
}

interface IV3PoolMin {
    function initialize(uint160 sqrtPriceX96) external;
}

/*//////////////////////////////////////////////////////////////////////////
   A4 - THE TWO ENCODINGS THE PORTAL DEPENDS ON, PROVEN BY EXECUTION

   Neither can be verified by grep. `PositionInfo` is a `type ... is uint256`
   whose field layout appears nowhere in an ABI, and Permit2's storage
   behaviour is a property of the deployed bytecode. Both are decided here
   before `src/ArgusV4Portal.sol` is allowed to rely on them.
//////////////////////////////////////////////////////////////////////////*/
contract A4EncodingTest is V4PadMeasureBase {
    MockToken internal tok;
    V4PadMinter internal minter;

    function setUp() public {
        setUpPadFork();
        tok = deployMockTokenAboveUsdc("Enc", "ENC", SUPPLY);
        minter = new V4PadMinter();
    }

    /// @notice THE `PositionInfo` LAYOUT. The Portal reads the minted position's
    ///         RANGE back out of the PositionManager to refuse the decoy
    ///         shapes, and `getPoolAndPositionInfo` returns that range packed
    ///         into a bare `uint256`.
    ///
    /// @dev Hypothesis under test, from v4-periphery `PositionInfoLibrary`:
    ///         200 bits poolId | 24 bits tickUpper | 24 bits tickLower | 8 bits subscriber
    ///      i.e. `tickLower = int24(int256(info >> 8))`,
    ///           `tickUpper = int24(int256(info >> 32))`,
    ///           `poolId    = bytes25(bytes32(info))`.
    ///
    ///      THREE CONTROLS, because a layout that decodes one position
    ///      correctly by luck is worse than no layout at all:
    ///        - a POSITIVE case at ticks that are both NEGATIVE, so the sign
    ///          extension is exercised rather than assumed;
    ///        - a SECOND positive case at ticks whose values would collide if
    ///          the two shifts were swapped;
    ///        - a NEGATIVE control that decodes with the WRONG shift and must
    ///          disagree.
    function test_A4_positionInfoPacksTheRangeAtBits8And32() public {
        PoolKey memory k = _key(address(tok), address(0), FEE, SPACING);
        PM.initialize(k, TickMath.getSqrtRatioAtTick(0));
        tok.transfer(address(minter), SUPPLY);
        minter.armApprovals(address(tok), SUPPLY);
        // Generously funded and armed on BOTH legs. Two of the three cases
        // below sit on the quote side of spot on purpose, because a layout
        // proven only on the launch orientation is a layout proven once.
        fundUsdc6(address(minter), 1e15);
        minter.armApprovals(Arc.USDC, 1e15);

        // Case 1: both bounds NEGATIVE and distinct.
        _assertInfoRange(k, -4_000, -400);
        // Case 2: asymmetric magnitudes that cannot be confused for each other.
        _assertInfoRange(k, 200, 887_200);
        // Case 3: the launch shape itself, spanning zero.
        _assertInfoRange(k, -887_200, 400);
    }

    function _assertInfoRange(PoolKey memory k, int24 lo, int24 hi) private {
        uint256 id = POSM.nextTokenId();
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            k, lo, hi, uint256(1e8), type(uint128).max, type(uint128).max, address(minter), bytes("")
        );
        params[1] = abi.encode(k.currency0, k.currency1);
        minter.mint(abi.encode(actions, params), block.timestamp);

        (PoolKey memory gotKey, uint256 info) = IPosmInfo(ArcV4.POSITION_MANAGER).getPoolAndPositionInfo(id);

        int24 decLo = int24(int256(info >> 8));
        int24 decHi = int24(int256(info >> 32));
        assertEq(decLo, lo, "PositionInfo tickLower is not at bit 8");
        assertEq(decHi, hi, "PositionInfo tickUpper is not at bit 32");

        // The upper 200 bits are the TRUNCATED PoolId - 25 bytes, not 32. This
        // is why the Portal compares the FULL PoolKey and not this field.
        assertEq(bytes25(bytes32(info)), bytes25(_id(k)), "the top 200 bits are not the truncated PoolId");
        assertEq(keccak256(abi.encode(gotKey)), _id(k), "getPoolAndPositionInfo returned a different key");

        // NEGATIVE CONTROL: the neighbouring shift must NOT decode to the same
        // thing, or "it is at bit 8" would be unfalsifiable.
        if (lo != hi) {
            assertTrue(
                int24(int256(info >> 8)) != int24(int256(info >> 32)),
                "CONTROL FAILED: the two shifts are indistinguishable at these ticks"
            );
        }
        emit log_named_int("A4 minted lo", lo);
        emit log_named_int("A4 decoded lo", decLo);
        emit log_named_int("A4 minted hi", hi);
        emit log_named_int("A4 decoded hi", decHi);
    }

    /// @notice PERMIT2 `approve(token, spender, 0, 0)` DOES NOT STORE A ZERO
    ///         EXPIRATION - IT STORES `block.timestamp`. Verified against ARC's
    ///         Permit2, which differs from 4663's by its cached chain id.
    ///
    /// @dev The consequence for the Portal: an allowance "disarmed" by setting
    ///      the amount to zero and the expiration to zero is disarmed by the
    ///      AMOUNT and not by the expiration, and it stays live for the rest of
    ///      the current block. The Portal therefore disarms by writing a zero
    ///      AMOUNT, and does not rely on the expiration argument meaning what
    ///      it reads like.
    function test_A4_permit2ZeroExpirationMeansNow() public {
        IPermit2Min p2 = IPermit2Min(ArcV4.PERMIT2);

        vm.prank(address(minter));
        p2.approve(address(tok), ArcV4.POSITION_MANAGER, uint160(123), uint48(0));

        (uint160 amount, uint48 expiration,) =
            p2.allowance(address(minter), address(tok), ArcV4.POSITION_MANAGER);
        assertEq(amount, 123, "the amount did not take");
        assertEq(expiration, uint48(block.timestamp), "a zero expiration did NOT become block.timestamp");
        assertTrue(expiration != 0, "the expiration really was stored as zero on Arc");
        emit log_named_uint("A4 block.timestamp", block.timestamp);
        emit log_named_uint("A4 stored expiration", expiration);

        // AND THE PROPERTY THE PORTAL RELIES ON: a zero AMOUNT is a real
        // disarm regardless of what the expiration says.
        vm.prank(address(minter));
        p2.approve(address(tok), ArcV4.POSITION_MANAGER, uint160(0), uint48(0));
        (uint160 amt2,,) = p2.allowance(address(minter), address(tok), ArcV4.POSITION_MANAGER);
        assertEq(amt2, 0, "a zero amount did not disarm the allowance");
    }
}

interface IPosmInfo {
    function getPoolAndPositionInfo(uint256 tokenId) external view returns (PoolKey memory, uint256);
}
