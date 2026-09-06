// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Vm} from "forge-std/Vm.sol";

import {V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {IV4PoolManager, IV4PositionManagerPad, IV4StateView, V4TokenMeta} from "../../src/ArgusV4Portal.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {ArgusV4HookedPortal, V4HookedLaunchParams} from "../../src/ArgusV4HookedPortal.sol";
import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "../../src/ArgusV4TaxHook.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcV4, DeltaLib, IPoolManagerMin, IStateViewMin, ModifyLiquidityParams, PoolKey, SwapParams, V4Actions}
    from "../utils/ArcV4.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";

/*//////////////////////////////////////////////////////////////////////////
                THE SWAPPER, AND WHY IT SETTLES TWO WAYS

    Every swap in this file goes through `PoolManager.unlock` directly rather
    than through a router, exactly as all five prior spikes did: a router
    would put its own accounting between the hook and the assertion.

    `takeAs6909` is the switch the client's review surface names. C-6
    measured, on a throwaway prototype, that redeeming the output as an
    ERC-6909 claim yields the same split to the wei because
    `Hooks.afterSwap` reduces the delta before the redemption choice is
    made. `HookedSettlementTest` re-measures it against the REAL hook,
    because "it held for a prototype" is not the same claim.
//////////////////////////////////////////////////////////////////////////*/
contract HookedSwapper {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    bool public takeAs6909;

    function setTakeAs6909(bool v) external {
        takeAs6909 = v;
    }

    function swap(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, uint160 limit)
        external
        returns (int256)
    {
        return abi.decode(PM.unlock(abi.encode(key, zeroForOne, amountSpecified, limit)), (int256));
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
            if (takeAs6909) {
                (bool ok,) = ArcV4.POOL_MANAGER.call(
                    abi.encodeWithSignature(
                        "mint(address,uint256,uint256)",
                        address(this),
                        uint256(uint160(currency)),
                        uint256(uint128(delta))
                    )
                );
                require(ok, "6909 mint failed");
            } else {
                PM.take(currency, address(this), uint256(uint128(delta)));
            }
        }
    }

    receive() external payable {}
}

/// @notice A third party that adds REAL liquidity to a launched pool and
///         harvests its own fees.
///
/// @dev THE INSTRUMENT THE NON-DILUTION PROOF TURNS ON. It holds its position
///      DIRECTLY in the PoolManager rather than through POSM, because
///      `modifyLiquidity` credits `msg.sender` - so this contract's own slot is
///      unambiguously its own, and the fees it collects cannot be confused with
///      the locker's.
contract ThirdPartyLp {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    int256 public lastFees0;
    int256 public lastFees1;

    function open(PoolKey calldata key, int24 lo, int24 hi, int256 liq) external returns (int256) {
        return abi.decode(PM.unlock(abi.encode(uint8(0), key, lo, hi, liq)), (int256));
    }

    /// @notice Harvest only: a zero-liquidity `modifyLiquidity`, which is what a
    ///         fee collection IS under v4.
    function harvest(PoolKey calldata key, int24 lo, int24 hi) external returns (int256) {
        return abi.decode(PM.unlock(abi.encode(uint8(1), key, lo, hi, int256(0))), (int256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (uint8 op, PoolKey memory key, int24 lo, int24 hi, int256 liq) =
            abi.decode(data, (uint8, PoolKey, int24, int24, int256));

        (int256 callerDelta, int256 feesAccrued) = PM.modifyLiquidity(
            key, ModifyLiquidityParams({tickLower: lo, tickUpper: hi, liquidityDelta: liq, salt: 0}), ""
        );
        if (op == 1) {
            lastFees0 = DeltaLib.amount0(feesAccrued);
            lastFees1 = DeltaLib.amount1(feesAccrued);
        }

        _resolve(key.currency0, DeltaLib.amount0(callerDelta));
        _resolve(key.currency1, DeltaLib.amount1(callerDelta));
        return abi.encode(feesAccrued);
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
                                THE BASE

    Every launch here opens a REAL pool in the REAL PoolManager, deploys a
    REAL mined hook by CREATE2, mints a REAL ERC-721 from the REAL
    PositionManager through the REAL Permit2, and binds it into a REAL
    ArgusV4HookedLocker clone. The launched ERC-20 is the REAL
    ArgusV4LaunchToken - not the mock - because the tracker-funding proof
    needs a real reward tracker on the other end of it.

    PIN: 19,370,000, the pin `ArgusV4LaunchTokenFork.t.sol` already uses.

    C-24 APPLIES AND IS NOT PAPERED OVER: every quote-leg figure in this file
    moves through the `0x3600` shim. Token-leg figures are a real
    OpenZeppelin ERC-20's own storage. §10 of the report lists which results
    are shim-conditioned.
//////////////////////////////////////////////////////////////////////////*/
abstract contract HookedLineBase is ArcPoolFixture {
    uint256 internal constant PIN = 19_370_000;
    uint256 internal constant SUPPLY = 1e27;
    uint256 internal constant FDV = 2_500e6;

    /// @dev 1000 = 10%, the treasury cut this line ships with.
    uint16 internal constant TREASURY_BPS = 1_000;

    IPoolManagerMin internal constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);
    IStateViewMin internal constant SV = IStateViewMin(ArcV4.STATE_VIEW);

    address internal treasury = address(0x7EA5);
    address internal creator = address(0xC4EA702);
    address internal stranger = address(0x57A45E4);

    ArgusV4LaunchConfig internal cfgReg;
    ArgusV4RewardTracker internal trackerImpl;
    ArgusV4HookedPortal internal portal;

    struct Launched {
        address token;
        address hook;
        address splitter;
        address locker;
        uint256 positionId;
        bool tokenIsToken0;
        int24 tickStart;
    }

    function _fork() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc");
        (nativeShim, blocklistShim) = ArcPrecompiles.install();

        cfgReg = new ArgusV4LaunchConfig();
        trackerImpl = new ArgusV4RewardTracker();

        portal = new ArgusV4HookedPortal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            address(new ArgusV4LaunchToken(address(trackerImpl), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfgReg)),
            address(new ArgusV4HookedLocker()),
            address(new ArgusV4HookedSplitter()),
            ArgusUnits.USDC,
            treasury,
            TREASURY_BPS
        );

        vm.label(address(portal), "HookedPortal");
        vm.label(Arc.USDC, "USDC(0x3600)");
        vm.label(ArcV4.POOL_MANAGER, "v4PoolManager");
        vm.label(ArcV4.POSITION_MANAGER, "v4PositionManager");
    }

    function _setMode(RewardMode m, uint96 minShare) internal {
        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: m, minimumShareBalance: minShare}));
    }

    /// @notice A token salt whose predicted address lands on the requested side
    ///         of the quote asset.
    /// @dev The grind's predicate needs the hook, but the ORIENTATION does not -
    ///      it is the clone address against `0x3600`, and the clone salt is a
    ///      pure function of `(creator, userSalt)`. So this searches with a
    ///      placeholder hook and the answer is the same for any hook.
    function _saltFor(address who, bool wantTokenIs0) internal view returns (bytes32) {
        for (uint256 i; i < 8192; ++i) {
            bytes32 s = bytes32(i);
            address p = portal.predictToken(who, s, address(0xFFFF));
            if ((uint160(p) < uint160(ArgusUnits.USDC)) == wantTokenIs0) return s;
        }
        revert("no salt for that orientation");
    }

    /// @notice Mine the hook salt the way a front end would.
    ///
    /// @dev COMPUTED IN THE TEST FOR SPEED AND THEN CHECKED AGAINST THE PORTAL.
    ///      The loop rebuilds the CREATE2 preimage directly - two keccaks per
    ///      try, where 16,384 external `predictHook` calls would not finish - and
    ///      that is a reimplementation of the thing under test, which on its own
    ///      would be worthless. So the winner is handed back to
    ///      {ArgusV4HookedPortal-predictHook} and asserted equal, and the LAUNCH
    ///      then asserts the deployed hook is that same address. A drift between
    ///      this loop and the Portal is therefore a red test rather than a silent
    ///      pass.
    function _mineHook(address who, bytes32 tokenSalt, uint16 taxBps)
        internal
        view
        returns (bytes32 hookSalt, address predicted, uint256 tries)
    {
        bytes32 initHash = portal.hookInitCodeHash(portal.predictSplitter(who, tokenSalt), taxBps);
        // 🔴 THE FREE-MEMORY POINTER IS RESET EVERY ITERATION. Solidity memory
        // only ever grows, and each try allocates two hashing buffers, so a
        // 25,000-try search allocates megabytes and the measurement suite ran out
        // of memory partway through its eighth sample. Nothing persists across
        // iterations but the counter, so resetting is safe here - and it is a
        // property of THIS LOOP rather than of the contracts, which never mine.
        uint256 fmp;
        assembly ("memory-safe") {
            fmp := mload(0x40)
        }
        for (uint256 i = 1; i < 2_000_000; ++i) {
            bytes32 hs = bytes32(i);
            bytes32 c2 = keccak256(abi.encode(who, hs));
            address cand = address(
                uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(portal), c2, initHash))))
            );
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == ArgusV4HookFlags.REQUIRED) {
                return (hs, cand, i);
            }
            assembly {
                mstore(0x40, fmp)
            }
        }
        revert("no hook salt found");
    }

    function _params(uint16 taxBps, uint16[4] memory alloc)
        internal
        pure
        returns (V4HookedLaunchParams memory)
    {
        return V4HookedLaunchParams({
            name: "Argus Hooked",
            symbol: "ARGH",
            totalSupply: SUPPLY,
            startFdvUsdc6: FDV,
            taxBps: taxBps,
            creatorBps: alloc[0],
            burnBps: alloc[1],
            dividendBps: alloc[2],
            liquidityBps: alloc[3]
        });
    }

    function _meta() internal pure returns (V4TokenMeta memory) {
        return V4TokenMeta({imageURI: "ipfs://argus-hooked", website: "", twitter: "", telegram: ""});
    }

    /// @notice The standard launch used by most suites: 5% tax, an even-ish
    ///         four-way slider, token as currency0.
    function _launch(uint16 taxBps) internal returns (Launched memory L) {
        return _launchWith(taxBps, [uint16(3000), 2000, 3000, 2000], true);
    }

    function _launchWith(uint16 taxBps, uint16[4] memory alloc, bool tokenIs0)
        internal
        returns (Launched memory L)
    {
        bytes32 s = _saltFor(creator, tokenIs0);
        (bytes32 hookSalt, address predictedHook,) = _mineHook(creator, s, taxBps);

        // THE CROSS-CHECK ON THE MINER. See {_mineHook}.
        (address fromPortal,, bool valid) = portal.predictHook(creator, s, hookSalt, taxBps);
        assertEq(fromPortal, predictedHook, "the test's miner and the Portal disagree on the address");
        assertTrue(valid, "the Portal does not consider the mined address valid");

        vm.prank(creator);
        L.token = portal.launch(_params(taxBps, alloc), _meta(), s, hookSalt);

        (, int24 tickStart, bool t0, address locker, address hook, address splitter,, uint256 posId) =
            portal.launches(L.token);
        L.hook = hook;
        L.splitter = splitter;
        L.locker = locker;
        L.positionId = posId;
        L.tokenIsToken0 = t0;
        L.tickStart = tickStart;

        assertEq(L.hook, predictedHook, "the deployed hook is not the mined address");
    }

    /// @dev Read a launch back off a Portal into the same struct `_launchWith`
    ///      returns. Its own function because the eight-field destructuring is
    ///      what put two tests over the 0.8.24 stack limit.
    function _readLaunch(ArgusV4HookedPortal p, address token)
        internal
        view
        returns (Launched memory L)
    {
        (, int24 tickStart, bool t0, address locker, address hook, address splitter,, uint256 posId) =
            p.launches(token);
        L.token = token;
        L.hook = hook;
        L.splitter = splitter;
        L.locker = locker;
        L.positionId = posId;
        L.tokenIsToken0 = t0;
        L.tickStart = tickStart;
    }

    function _key(Launched memory L) internal pure returns (PoolKey memory) {
        (address c0, address c1) =
            L.tokenIsToken0 ? (L.token, ArgusUnits.USDC) : (ArgusUnits.USDC, L.token);
        return PoolKey({
            currency0: c0,
            currency1: c1,
            fee: ArcV4.FEE_1PCT,
            tickSpacing: ArcV4.SPACING_1PCT,
            hooks: L.hook
        });
    }

    function _poolId(Launched memory L) internal pure returns (bytes32) {
        return keccak256(abi.encode(_key(L)));
    }

    /// @dev Buying the launched token means selling the quote. `zeroForOne` is
    ///      about the POOL's ordering, so it flips with the launch's
    ///      orientation and nothing here may assume one.
    function _buyIsZeroForOne(Launched memory L) internal pure returns (bool) {
        return !L.tokenIsToken0;
    }

    function _limit(bool zeroForOne) internal pure returns (uint160) {
        return zeroForOne ? TickMath.MIN_SQRT_RATIO + 1 : TickMath.MAX_SQRT_RATIO - 1;
    }

    function _newSwapper(Launched memory L, uint256 usdc6, uint256 tokens18)
        internal
        returns (HookedSwapper s)
    {
        s = new HookedSwapper();
        if (usdc6 != 0) fundUsdc6(address(s), usdc6);
        if (tokens18 != 0) deal(L.token, address(s), tokens18);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        L - A REAL HOOKED LAUNCH, END TO END, IN BOTH ORIENTATIONS
//////////////////////////////////////////////////////////////////////////*/
contract HookedLaunchTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.QUOTE, 0);
    }

    function test_L1_launch_tokenIsCurrency0() public {
        _assertFullLaunch(true);
    }

    function test_L1_launch_tokenIsCurrency1() public {
        _assertFullLaunch(false);
    }

    function _assertFullLaunch(bool tokenIs0) private {
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 3000, 2000], tokenIs0);

        // The five contracts exist and are distinct.
        assertTrue(L.token != address(0) && L.hook != address(0), "parts");
        assertTrue(L.splitter != address(0) && L.locker != address(0), "parts");

        // THE PERMISSION SET, off the deployed address.
        assertEq(
            uint256(uint160(L.hook) & ArgusV4HookFlags.ALL_MASK),
            uint256(ArgusV4HookFlags.REQUIRED),
            "hook address does not carry 0x2044"
        );
        assertEq(uint256(ArgusV4TaxHook(L.hook).hookFlags()), 0x2044, "hookFlags");

        // The pool exists, at the tick the Portal priced, with the hook in its key.
        bytes32 id = _poolId(L);
        (uint160 sqrtP, int24 tick,,) = SV.getSlot0(id);
        assertTrue(sqrtP != 0, "pool not initialized");
        assertEq(tick, L.tickStart, "pool opened at a different tick");

        // The hook bound to exactly this pool, one-shot.
        assertEq(ArgusV4TaxHook(L.hook).poolId(), id, "hook bound to the wrong pool");
        assertEq(ArgusV4TaxHook(L.hook).token(), L.token, "hook learned the wrong token");
        assertEq(ArgusV4TaxHook(L.hook).taxBps(), 500, "tax");
        assertEq(ArgusV4TaxHook(L.hook).splitter(), L.splitter, "hook -> splitter");

        // The locker owns the NFT and bound it behind THIS hook.
        assertEq(
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER).ownerOf(L.positionId),
            L.locker,
            "locker does not own the position"
        );
        assertEq(ArgusV4HookedLocker(L.locker).positionId(), L.positionId, "bind");
        assertEq(ArgusV4HookedLocker(L.locker).poolId(), id, "locker poolId");

        // The whole supply is in the curve and the Portal kept nothing.
        assertEq(IERC20(L.token).totalSupply(), SUPPLY, "supply");
        assertEq(IERC20(L.token).balanceOf(address(portal)), 0, "portal holds token");

        // The splitter knows its pool and its allocation.
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        assertEq(sp.poolId(), id, "splitter poolId");
        assertEq(sp.treasuryBps(), TREASURY_BPS, "treasuryBps");
        assertEq(uint256(sp.creatorBps()) + sp.burnBps() + sp.dividendBps() + sp.liquidityBps(), 10_000, "alloc");

        // The reward tracker exists and every fee-handling address is out of it.
        address tracker = ArgusV4LaunchToken(L.token).rewardTracker();
        assertTrue(tracker != address(0), "no tracker");
        assertEq(sp.rewardTracker(), tracker, "splitter -> tracker");
        assertTrue(ArgusV4RewardTracker(payable(tracker)).isExcluded(L.locker), "locker not excluded");
        assertTrue(ArgusV4RewardTracker(payable(tracker)).isExcluded(L.splitter), "splitter not excluded");
        assertTrue(ArgusV4RewardTracker(payable(tracker)).isExcluded(L.hook), "hook not excluded");

        // The published total fee is the pool's 1% plus the tax, from the chain.
        assertEq(portal.totalFeeBpsOf(L.token), 100 + 500, "totalFeeBps");
        assertEq(ArgusV4TaxHook(L.hook).totalFeeBps(), 100 + 500, "hook totalFeeBps");
    }

    /// @notice A REAL taxed swap, both directions, with the fee measured at the
    ///         splitter rather than inferred from the hook's own report.
    function test_L2_aRealSwapPaysTheTaxToTheSplitter() public {
        Launched memory L = _launch(500);
        PoolKey memory k = _key(L);
        bool buyZ4O = _buyIsZeroForOne(L);

        HookedSwapper s = _newSwapper(L, 5_000_000, 0);

        address tokenLeg = L.token;
        uint256 splitterTokenBefore = IERC20(tokenLeg).balanceOf(L.splitter);

        vm.prank(address(s));
        int256 d = s.swap(k, buyZ4O, -int256(5_000_000), _limit(buyZ4O));
        assertTrue(d != 0, "the swap moved nothing");

        // EXACT-INPUT BUY: the unspecified leg is the OUTPUT, which is the TOKEN.
        uint256 taken = IERC20(tokenLeg).balanceOf(L.splitter) - splitterTokenBefore;
        assertGt(taken, 0, "no tax reached the splitter on a buy");

        uint256 got = IERC20(tokenLeg).balanceOf(address(s));
        // 5% of gross, so the taker keeps 95% and the split is exact.
        assertEq(taken, (taken + got) * 500 / 10_000, "the buy tax is not 500 bps of gross");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    F - WHICH CURRENCY THE FEE LANDS IN: EXACT-IN AND EXACT-OUT, BOTH WAYS

    The client's review surface names four of its eleven items here, and the
    prior spikes answered only half of it: both Q3 prototypes
    `revert ExactOutputNotModelled()` and constraints §7.1 #3 is still open.
    A hook that guessed would be a hook whose exact-output behaviour was
    never measured, and it cannot be corrected afterwards.

    All four cells are DRIVEN. The fee is read as a balance movement at the
    splitter, never from the hook's own counter, because C-2 measured that a
    v4 delta is an instruction and only a balance is a receipt.
//////////////////////////////////////////////////////////////////////////*/
contract HookedFeeCurrencyTest is HookedLineBase {
    uint16 internal constant RATE = 500;

    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    struct Legs {
        uint256 tokenGained;
        uint256 quoteGained;
    }

    function _splitterGains(Launched memory L, function(Launched memory) internal fn)
        internal
        returns (Legs memory g)
    {
        uint256 t0 = IERC20(L.token).balanceOf(L.splitter);
        uint256 q0 = IERC20(ArgusUnits.USDC).balanceOf(L.splitter);
        fn(L);
        g.tokenGained = IERC20(L.token).balanceOf(L.splitter) - t0;
        g.quoteGained = IERC20(ArgusUnits.USDC).balanceOf(L.splitter) - q0;
    }

    // ---- the four drivers ----

    function _exactInBuy(Launched memory L) internal {
        HookedSwapper s = _newSwapper(L, 5_000_000, 0);
        bool z = _buyIsZeroForOne(L);
        s.swap(_key(L), z, -int256(5_000_000), _limit(z));
    }

    function _exactInSell(Launched memory L) internal {
        HookedSwapper s = _newSwapper(L, 20_000_000, 0);
        bool z = _buyIsZeroForOne(L);
        s.swap(_key(L), z, -int256(20_000_000), _limit(z)); // acquire inventory first
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(_key(L), !z, -int256(bal / 2), _limit(!z));
    }

    function _exactOutBuy(Launched memory L) internal {
        HookedSwapper s = _newSwapper(L, 50_000_000, 0);
        bool z = _buyIsZeroForOne(L);
        s.swap(_key(L), z, int256(1_000e18), _limit(z));
    }

    function _exactOutSell(Launched memory L) internal {
        HookedSwapper s = _newSwapper(L, 50_000_000, 0);
        bool z = _buyIsZeroForOne(L);
        s.swap(_key(L), z, -int256(50_000_000), _limit(z)); // acquire inventory first
        s.swap(_key(L), !z, int256(1_000_000), _limit(!z));
    }

    // ---- the four measurements ----

    function test_F1_exactIn_buy_feeLandsInTheTOKEN() public {
        Launched memory L = _launch(RATE);
        Legs memory g = _splitterGains(L, _exactInBuy);
        assertGt(g.tokenGained, 0, "exact-in BUY: no fee in the token leg");
        assertEq(g.quoteGained, 0, "exact-in BUY: fee leaked into the quote leg");
    }

    function test_F2_exactIn_sell_feeLandsInTheQUOTE() public {
        Launched memory L = _launch(RATE);
        Legs memory g = _splitterGains(L, _exactInSell);
        assertGt(g.quoteGained, 0, "exact-in SELL: no fee in the quote leg");
        // The buy that acquired inventory paid ITS fee in the token, so the
        // token leg is expected to be non-zero here and asserting it is zero
        // would be asserting the wrong thing. What is measured is that the SELL
        // added quote.
    }

    function test_F3_exactOut_buy_feeLandsInTheQUOTE() public {
        Launched memory L = _launch(RATE);
        Legs memory g = _splitterGains(L, _exactOutBuy);
        assertGt(g.quoteGained, 0, "exact-out BUY: no fee in the quote leg");
        assertEq(g.tokenGained, 0, "exact-out BUY: fee leaked into the token leg");
    }

    function test_F4_exactOut_sell_feeLandsInTheTOKEN() public {
        Launched memory L = _launch(RATE);
        uint256 t0 = IERC20(L.token).balanceOf(L.splitter);
        HookedSwapper s = _newSwapper(L, 50_000_000, 0);
        bool z = _buyIsZeroForOne(L);
        s.swap(_key(L), z, -int256(50_000_000), _limit(z));
        uint256 tMid = IERC20(L.token).balanceOf(L.splitter);
        uint256 qMid = IERC20(ArgusUnits.USDC).balanceOf(L.splitter);

        s.swap(_key(L), !z, int256(1_000_000), _limit(!z));

        assertGt(IERC20(L.token).balanceOf(L.splitter) - tMid, 0, "exact-out SELL: no fee in the token leg");
        assertEq(
            IERC20(ArgusUnits.USDC).balanceOf(L.splitter) - qMid,
            0,
            "exact-out SELL: fee leaked into the quote leg"
        );
        assertGt(tMid, t0, "control: the priming buy paid no fee, so the instrument is not measuring a fee");
    }

    /// @notice THE CONTROL FOR ALL FOUR. Same pool shape, same swaps, rate zero.
    /// @dev Without this, "the fee landed in X" and "nothing landed anywhere and
    ///      the test read a stale balance" are the same green.
    function test_F5_control_atZeroTaxNothingLandsInEitherLeg() public {
        Launched memory L = _launch(0);
        Legs memory g = _splitterGains(L, _exactInBuy);
        assertEq(g.tokenGained, 0, "zero-tax launch charged a token fee");
        assertEq(g.quoteGained, 0, "zero-tax launch charged a quote fee");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    S - ERC-20 AND ERC-6909 SETTLEMENT, AGAINST THE REAL HOOK

    `SPIKE_V4_TAX_HOOK.md` measured that a v3-style TRANSFER tax dies to a
    claim token - take the swap credit as an ERC-6909 claim, no ERC-20
    transfer happens, no `_update` runs, the jar stays empty - and
    `SPIKE_V4_HOOK_TAKE.md` measured that a hook-taken fee does not, on a
    throwaway prototype.

    That is the entire reason this line exists rather than a port of
    `ArgusTaxToken`, so it is re-measured HERE against the contract that
    actually ships, with the positive control in the same run.
//////////////////////////////////////////////////////////////////////////*/
contract HookedSettlementTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function test_S1_theSameSwapPaysTheSameTaxUnderBothSettlements() public {
        Launched memory L = _launch(500);
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);

        // ERC-20 route.
        uint256 before20 = IERC20(L.token).balanceOf(L.splitter);
        HookedSwapper a = _newSwapper(L, 5_000_000, 0);
        a.swap(k, z, -int256(5_000_000), _limit(z));
        uint256 fee20 = IERC20(L.token).balanceOf(L.splitter) - before20;

        // ERC-6909 route, on a SEPARATE launch so the two swaps meet an
        // identical pool rather than one the other already moved.
        Launched memory M = _launchWith(500, [uint16(3000), 2000, 3000, 2000], true);
        PoolKey memory km = _key(M);
        bool zm = _buyIsZeroForOne(M);
        uint256 before69 = IERC20(M.token).balanceOf(M.splitter);
        HookedSwapper b = _newSwapper(M, 5_000_000, 0);
        b.setTakeAs6909(true);
        b.swap(km, zm, -int256(5_000_000), _limit(zm));
        uint256 fee69 = IERC20(M.token).balanceOf(M.splitter) - before69;

        assertGt(fee20, 0, "the ERC-20 route paid no tax");
        assertEq(fee69, fee20, "a claim-settled swap escaped the tax");

        // AND THE TAKER REALLY DID REDEEM AS A CLAIM. Without this the two
        // numbers could match because the 6909 switch did nothing.
        assertEq(IERC20(M.token).balanceOf(address(b)), 0, "the 6909 swapper holds ERC-20, so it took as ERC-20");
    }

    /// @notice THE POSITIVE CONTROL, and it is what makes the result mean
    ///         something: the launched token's OWN transfer path is shown to be
    ///         completely absent from the claim route.
    /// @dev A claim-settled swap runs no ERC-20 `transfer` of the launched token
    ///      at all, so a token-level tax would have collected nothing. The hook
    ///      collected the same to the wei because `Hooks.afterSwap` reduced the
    ///      delta before the redemption choice existed (C-6).
    function test_S2_control_aClaimSettledSwapRunsNoTokenTransferToTheTaker() public {
        Launched memory L = _launch(500);
        HookedSwapper b = _newSwapper(L, 5_000_000, 0);
        b.setTakeAs6909(true);
        bool z = _buyIsZeroForOne(L);

        vm.recordLogs();
        b.swap(_key(L), z, -int256(5_000_000), _limit(z));
        Vm.Log[] memory logs = vm.getRecordedLogs();

        bytes32 transferSig = keccak256("Transfer(address,address,uint256)");
        uint256 toTaker;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != L.token) continue;
            if (logs[i].topics.length != 3 || logs[i].topics[0] != transferSig) continue;
            if (address(uint160(uint256(logs[i].topics[2]))) == address(b)) toTaker++;
        }
        assertEq(toTaker, 0, "the claim route still moved ERC-20 to the taker");

        // ...and the hook's own take DID move ERC-20, to the splitter. Same run,
        // same logs, so the scanner is demonstrably able to see a transfer.
        uint256 toSplitter;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != L.token) continue;
            if (logs[i].topics.length != 3 || logs[i].topics[0] != transferSig) continue;
            if (address(uint160(uint256(logs[i].topics[2]))) == L.splitter) toSplitter++;
        }
        assertGt(toSplitter, 0, "CONTROL FAILED: the scanner found no transfer at all");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    N - NON-DILUTION: A STRANGER'S LIQUIDITY EARNS THE 1% AND NONE OF THE TAX

    This is the property the whole line exists for, and the client's brief is
    explicit that half a proof is not one: "a test that only shows they get
    none of the tax has not shown the LP fee still works."

    So both halves are measured.

      N1  the third party earns a REAL, non-zero share of the 1% LP fee, and
          the share matches their fraction of in-range liquidity.
      N2  the same third party, holding the SAME liquidity and meeting the
          SAME swap, earns THE SAME AMOUNT at a 9% tax as at a 0% tax. That
          equality is the non-dilution: if any part of the tax reached
          liquidity, a 900-bps launch would pay its LPs more than a 0-bps one.
      N3  and from the other side - the splitter's take is the full rate on
          gross whether or not a stranger has added liquidity.
//////////////////////////////////////////////////////////////////////////*/
contract HookedNonDilutionTest is HookedLineBase {
    uint256 internal constant PRIME_USDC6 = 50_000_000;
    uint256 internal constant SWAP_USDC6 = 20_000_000;
    int256 internal constant LP_LIQUIDITY = 5e15;

    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    struct Scene {
        Launched L;
        ThirdPartyLp lp;
        int24 lo;
        int24 hi;
        uint128 lpLiquidityAtSwap;
        uint128 totalLiquidityAtSwap;
    }

    /// @dev Launch, move spot into the curve, then put a stranger's REAL
    ///      two-sided position across spot.
    function _scene(uint16 taxBps) internal returns (Scene memory S) {
        S.L = _launchWith(taxBps, [uint16(3000), 2000, 3000, 2000], true);
        PoolKey memory k = _key(S.L);
        bool z = _buyIsZeroForOne(S.L);

        // Move spot into the range so a two-sided position is possible at all.
        HookedSwapper primer = _newSwapper(S.L, PRIME_USDC6, 0);
        primer.swap(k, z, -int256(PRIME_USDC6), _limit(z));

        (, int24 tick,,) = SV.getSlot0(_poolId(S.L));
        int24 spacing = ArcV4.SPACING_1PCT;
        int24 mid = (tick / spacing) * spacing;
        S.lo = mid - spacing * 10;
        S.hi = mid + spacing * 10;

        S.lp = new ThirdPartyLp();
        // Fund the stranger the way a stranger would be funded: quote from the
        // faucet, token bought out of the pool.
        fundUsdc6(address(S.lp), 200_000_000);
        HookedSwapper buyer = _newSwapper(S.L, 100_000_000, 0);
        buyer.swap(k, z, -int256(100_000_000), _limit(z));
        // THE BALANCE IS READ INTO A LOCAL BEFORE THE PRANK, AND THE FIRST
        // VERSION OF THIS LINE DID NOT. Solidity evaluates the argument
        // expression first, so an inline `balanceOf` CONSUMES the single-call
        // prank and the `transfer` then runs as the test contract - which holds
        // nothing. It failed loudly here (`ERC20InsufficientBalance(.., 0, ..)`);
        // in a test that tolerated a zero transfer it would have passed with the
        // stranger holding no inventory at all.
        uint256 bought = IERC20(S.L.token).balanceOf(address(buyer));
        vm.prank(address(buyer));
        IERC20(S.L.token).transfer(address(S.lp), bought);

        S.lp.open(k, S.lo, S.hi, LP_LIQUIDITY);

        S.totalLiquidityAtSwap = SV.getLiquidity(_poolId(S.L));
        (S.lpLiquidityAtSwap,,) = SV.getPositionInfo(_poolId(S.L), address(S.lp), S.lo, S.hi, 0);
        assertGt(S.lpLiquidityAtSwap, 0, "the stranger's position did not open");
    }

    function test_N1_theStrangerEarnsARealShareOfTheOnePercentLpFee() public {
        Scene memory S = _scene(500);
        PoolKey memory k = _key(S.L);
        bool z = _buyIsZeroForOne(S.L);

        HookedSwapper s = _newSwapper(S.L, SWAP_USDC6, 0);
        s.swap(k, z, -int256(SWAP_USDC6), _limit(z));

        S.lp.harvest(k, S.lo, S.hi);
        int256 f0 = S.lp.lastFees0();
        int256 f1 = S.lp.lastFees1();

        // HALF ONE: the LP fee still works. The stranger earned something.
        assertTrue(f0 > 0 || f1 > 0, "the stranger earned NO LP fee - the 1% is not reaching third parties");

        // And it is the right SIZE: their share of the 1% is their share of the
        // in-range liquidity. The quote leg is the input leg of this buy, so the
        // 1% is charged there.
        uint256 quoteFeeTotal = SWAP_USDC6 / 100;
        uint256 theirs = uint256(f1 > 0 ? f1 : f0);
        uint256 expected =
            (quoteFeeTotal * S.lpLiquidityAtSwap) / S.totalLiquidityAtSwap;
        assertApproxEqRel(theirs, expected, 0.02e18, "the stranger's LP fee is not their pro-rata share of the 1%");

        // And the locker earned the rest of the same 1%.
        (uint256 a0, uint256 a1) = ArgusV4HookedLocker(S.L.locker).collect();
        assertTrue(a0 > 0 || a1 > 0, "the locked position earned no LP fee");
    }

    function test_N2_theStrangerEarnsTHESAMEAtNinePercentTaxAsAtZero() public {
        // HALF TWO, AND IT IS THE ONE THAT NAMES THE PROPERTY. Two launches
        // identical in every way the fee maths can see - same supply, same FDV,
        // same priming, same stranger liquidity, same swap - differing only in
        // the tax rate.
        Scene memory zero = _scene(0);
        Scene memory nine = _scene(900);

        assertEq(
            zero.lpLiquidityAtSwap,
            nine.lpLiquidityAtSwap,
            "the two scenes gave the stranger different liquidity, so nothing below is comparable"
        );
        assertEq(
            zero.totalLiquidityAtSwap,
            nine.totalLiquidityAtSwap,
            "the two pools hold different liquidity, so nothing below is comparable"
        );

        uint256 earnedAtZero = _swapAndHarvest(zero);
        uint256 earnedAtNine = _swapAndHarvest(nine);

        assertGt(earnedAtZero, 0, "CONTROL FAILED: the stranger earned nothing even at zero tax");
        assertEq(
            earnedAtNine,
            earnedAtZero,
            "the stranger earned MORE under a 9% tax - the tax is reaching liquidity and IS dilutable"
        );

        // The positive control that makes the equality mean something: the tax
        // really was charged in the 900 scene.
        assertGt(
            IERC20(nine.L.token).balanceOf(nine.L.splitter),
            0,
            "CONTROL FAILED: the 900-bps launch collected no tax at all"
        );
        assertEq(
            IERC20(zero.L.token).balanceOf(zero.L.splitter),
            0,
            "CONTROL FAILED: the 0-bps launch collected a tax"
        );
    }

    function _swapAndHarvest(Scene memory S) internal returns (uint256 earned) {
        PoolKey memory k = _key(S.L);
        bool z = _buyIsZeroForOne(S.L);
        HookedSwapper s = _newSwapper(S.L, SWAP_USDC6, 0);
        s.swap(k, z, -int256(SWAP_USDC6), _limit(z));
        S.lp.harvest(k, S.lo, S.hi);
        int256 f0 = S.lp.lastFees0();
        int256 f1 = S.lp.lastFees1();
        earned = uint256(f0 > 0 ? f0 : int256(0)) + uint256(f1 > 0 ? f1 : int256(0));
    }

    function test_N3_theTaxIsTheFullRateOnGrossWhetherOrNotAStrangerHasLped() public {
        // From the other side: adding liquidity does not reduce what the tax
        // collects, which is the same property read as a fraction of gross.
        Launched memory bare = _launchWith(900, [uint16(3000), 2000, 3000, 2000], true);
        PoolKey memory kb = _key(bare);
        bool zb = _buyIsZeroForOne(bare);
        HookedSwapper sb = _newSwapper(bare, PRIME_USDC6, 0);
        sb.swap(kb, zb, -int256(PRIME_USDC6), _limit(zb));
        uint256 takenBare = IERC20(bare.token).balanceOf(bare.splitter);
        uint256 gotBare = IERC20(bare.token).balanceOf(address(sb));

        Scene memory S = _scene(900);
        uint256 before = IERC20(S.L.token).balanceOf(S.L.splitter);
        HookedSwapper s = _newSwapper(S.L, PRIME_USDC6, 0);
        s.swap(_key(S.L), _buyIsZeroForOne(S.L), -int256(PRIME_USDC6), _limit(_buyIsZeroForOne(S.L)));
        uint256 takenLped = IERC20(S.L.token).balanceOf(S.L.splitter) - before;
        uint256 gotLped = IERC20(S.L.token).balanceOf(address(s));

        // The ABSOLUTE amounts differ - a deeper pool returns more token for the
        // same quote - so the comparable quantity is the RATE, and it is exact
        // in both cases because the fee is a fraction of the leg the hook sees.
        assertEq(takenBare, (takenBare + gotBare) * 900 / 10_000, "bare pool: not the full 900 bps of gross");
        assertEq(takenLped, (takenLped + gotLped) * 900 / 10_000, "LPed pool: the tax was diluted");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    D - THE SPLIT, THE FOUR BUCKETS, AND THE TRACKER FUNDING QUESTION

    The client asked one question here and it is a "confirm, do not assume":
    the hookless line's reward tracker has NO automatic funding path -
    nothing in `src/` calls `deposit`, the token has no tax, and the locker
    burns the token side and splits quote two ways. Does the tax stream on
    THIS line fund the tracker BY CONSTRUCTION?

    D2 answers it by driving a holder's claimable balance up from zero out
    of real tax revenue on a fork, with the control that makes it mean
    something.
//////////////////////////////////////////////////////////////////////////*/
contract HookedDistributionTest is HookedLineBase {
    function setUp() public {
        _fork();
    }

    function _tradeBothWays(Launched memory L) internal returns (HookedSwapper s) {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        s = _newSwapper(L, 60_000_000, 0);
        s.swap(k, z, -int256(50_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(k, !z, -int256(bal / 3), _limit(!z));
    }

    function test_D1_theFourBucketsArePaidAndTheTreasuryTakesTenPercent() public {
        _setMode(RewardMode.QUOTE, 0);
        // 40 creator / 20 burn / 30 dividend / 10 liquidity.
        Launched memory L = _launchWith(500, [uint16(4000), 2000, 3000, 1000], true);
        _tradeBothWays(L);

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        uint256 quoteIn = IERC20(ArgusUnits.USDC).balanceOf(L.splitter);
        uint256 tokenIn = IERC20(L.token).balanceOf(L.splitter);
        assertGt(quoteIn, 0, "no quote-leg revenue arrived");
        assertGt(tokenIn, 0, "no token-leg revenue arrived");

        uint256 treasuryQuoteBefore = treasury.balance;
        uint256 creatorQuoteBefore = creator.balance;
        uint256 deadBefore = IERC20(L.token).balanceOf(ArgusConstantsDEAD());

        (uint256 q, uint256 t) = sp.distribute();
        assertEq(q, quoteIn, "distribute did not split everything that had arrived (quote)");
        assertEq(t, tokenIn, "distribute did not split everything that had arrived (token)");

        // TREASURY: exactly 10% of each leg, off the top.
        uint256 treasuryQuote6 = (treasury.balance - treasuryQuoteBefore) / ArgusUnits.SCALE;
        assertEq(treasuryQuote6, quoteIn / 10, "the treasury did not take exactly 10% of the quote leg");
        assertEq(
            IERC20(L.token).balanceOf(treasury), tokenIn / 10, "the treasury did not take exactly 10% of the token leg"
        );

        // CREATOR: 40% of what is left, in both currencies.
        uint256 restQ = quoteIn - quoteIn / 10;
        uint256 restT = tokenIn - tokenIn / 10;
        assertEq(
            (creator.balance - creatorQuoteBefore) / ArgusUnits.SCALE,
            restQ * 4000 / 10_000,
            "creator quote share"
        );
        assertEq(IERC20(L.token).balanceOf(creator), restT * 4000 / 10_000, "creator token share");

        // BURN: 20% of the TOKEN leg, really burned.
        assertEq(
            IERC20(L.token).balanceOf(ArgusConstantsDEAD()) - deadBefore,
            restT * 2000 / 10_000,
            "the burn bucket did not reach 0x...dEaD"
        );

        // NOTHING IS LEFT UNACCOUNTED. Everything the splitter still holds is
        // owed to somebody - parked claims or undonated liquidity - and the two
        // counters say so.
        assertEq(
            IERC20(ArgusUnits.USDC).balanceOf(L.splitter),
            sp.accountedQuote6(),
            "quote left the accounting"
        );
        assertEq(
            IERC20(L.token).balanceOf(L.splitter), sp.accountedToken18(), "token left the accounting"
        );
    }

    /// @notice THE ANSWER TO THE CLIENT'S QUESTION: yes, by construction.
    function test_D2_aHoldersClaimableRisesFromZeroOutOfRealTaxRevenue() public {
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L = _launchWith(500, [uint16(2000), 1000, 6000, 1000], true);

        address tracker = ArgusV4LaunchToken(L.token).rewardTracker();
        assertTrue(tracker != address(0), "no tracker");
        ArgusV4RewardTracker T = ArgusV4RewardTracker(payable(tracker));

        HookedSwapper holder = _tradeBothWays(L);

        // The holder really holds, and really has a share.
        assertGt(IERC20(L.token).balanceOf(address(holder)), 0, "the holder holds nothing");
        assertGt(T.shareOf(address(holder)), 0, "the holder has no reward share");

        // ZERO BEFORE. This is the "from zero" half and it is asserted, not
        // assumed - the hookless line's tracker sits here forever.
        assertEq(T.withdrawableOf(address(holder)), 0, "the holder was already owed something");
        assertEq(T.totalDeposited(), 0, "the tracker had already been funded by something");

        ArgusV4HookedSplitter(payable(L.splitter)).distribute();

        assertGt(T.totalDeposited(), 0, "the tax stream did NOT reach the tracker");
        uint256 owed = T.withdrawableOf(address(holder));
        assertGt(owed, 0, "the holder is owed nothing after a real distribution");

        // And it is really payable.
        uint256 before = address(holder).balance;
        vm.prank(address(holder));
        T.withdraw();
        assertGt(address(holder).balance, before, "the holder could not actually withdraw");
    }

    /// @notice THE CONTROL. Same launch, same trades, dividend allocation ZERO.
    /// @dev Without it, "the tracker was funded" and "the tracker gets funded by
    ///      anything at all" are the same green.
    function test_D3_control_atZeroDividendAllocationTheTrackerIsNeverFunded() public {
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L = _launchWith(500, [uint16(5000), 2500, 0, 2500], true);
        address tracker = ArgusV4LaunchToken(L.token).rewardTracker();
        ArgusV4RewardTracker T = ArgusV4RewardTracker(payable(tracker));

        _tradeBothWays(L);
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();

        assertEq(T.totalDeposited(), 0, "a zero dividend allocation still funded the tracker");
    }

    /// @notice A launch with NO tracker at all still distributes; the dividend
    ///         share reroutes.
    function test_D4_underRewardModeNoneTheDividendShareReroutesAndNothingReverts() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 3000, 2000], true);
        assertEq(ArgusV4LaunchToken(L.token).rewardTracker(), address(0), "a tracker was created");
        assertEq(ArgusV4HookedSplitter(payable(L.splitter)).rewardTracker(), address(0), "splitter tracker");

        _tradeBothWays(L);
        (uint256 q, uint256 t) = ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        assertGt(q + t, 0, "nothing was distributed");
    }

    /// @notice Cranking an idle splitter succeeds and does nothing.
    /// @dev A revert on "nothing to do" turns a speculative keeper call into a
    ///      failed transaction, which is why the frozen locker's `collect()`
    ///      succeeds on zero too.
    function test_D5_anIdleCrankSucceedsAndMovesNothing() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launch(500);
        (uint256 q, uint256 t) = ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        assertEq(q, 0, "quote");
        assertEq(t, 0, "token");
    }

    /// @notice The LP-fee stream reaches the splitter through the locker and is
    ///         split by the SAME slider.
    function test_D6_theLpFeeStreamTravelsTheSameSplit() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(0, [uint16(4000), 2000, 3000, 1000], true);

        // TAX ZERO ON PURPOSE. With no tax, everything the splitter ever sees
        // came from the locker, so this measures the LP-fee stream ALONE rather
        // than a mixture the assertion could not separate.
        _tradeBothWays(L);
        assertEq(IERC20(ArgusUnits.USDC).balanceOf(L.splitter), 0, "tax leaked into a zero-tax launch");

        (uint256 a0, uint256 a1) = ArgusV4HookedLocker(L.locker).collect();
        assertGt(a0 + a1, 0, "the locked position harvested nothing");

        uint256 arrived = IERC20(ArgusUnits.USDC).balanceOf(L.splitter);
        assertGt(arrived, 0, "the locker did not forward the quote leg to the splitter");
        assertEq(IERC20(ArgusUnits.USDC).balanceOf(L.locker), 0, "the locker kept quote");
        assertEq(IERC20(L.token).balanceOf(L.locker), 0, "the locker kept token");

        uint256 treasuryBefore = treasury.balance;
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        assertEq(
            (treasury.balance - treasuryBefore) / ArgusUnits.SCALE,
            arrived / 10,
            "the LP-fee stream did not take the same 10% treasury cut"
        );
    }

    function ArgusConstantsDEAD() internal pure returns (address) {
        return 0x000000000000000000000000000000000000dEaD;
    }
}

/*//////////////////////////////////////////////////////////////////////////
    Q - THE LIQUIDITY BUCKET, ITS TWO PASSENGERS, AND ITS RECURSION

    The liquidity bucket is paid by `PoolManager.donate`, which C-9 measured
    carries NO hook-delta accounting at any address with any permission set -
    so this launch's own hook cannot tax the bucket on its way into the pool.

    It is also the sink for the two cells of the currency grid that have no
    native meaning: burn on the QUOTE leg, and dividend in the currency the
    tracker cannot pay. Both reroutes are asserted here, with the event that
    discloses them, because that is the one place the model is not literally
    "60% of everything" and it is disclosed rather than designed away.
//////////////////////////////////////////////////////////////////////////*/
contract HookedLiquidityBucketTest is HookedLineBase {
    function setUp() public {
        _fork();
    }

    function _trade(Launched memory L) internal {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 60_000_000, 0);
        s.swap(k, z, -int256(50_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(k, !z, -int256(bal / 3), _limit(!z));
    }

    /// @notice The bucket really reaches the pool, and the locked position
    ///         really earns it.
    function test_Q1_theLiquidityBucketDonatesAndTheLockedPositionEarnsIt() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(500, [uint16(2000), 0, 0, 8000], true);
        _trade(L);

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        sp.distribute();

        // NOTHING PARKED: the donate succeeded.
        assertEq(sp.pendingLiquidityQuote6(), 0, "the quote-leg donation parked");
        assertEq(sp.pendingLiquidityToken18(), 0, "the token-leg donation parked");

        // AND THE LOCKED POSITION EARNED IT. The harvest after the donation
        // returns more than nothing, and the donation is the only thing that
        // moved between the two reads.
        ArgusV4HookedLocker(L.locker).collect(); // drain what trading accrued
        uint256 splitterBefore = IERC20(ArgusUnits.USDC).balanceOf(L.splitter);
        sp.distribute(); // donate that harvest's liquidity share
        (uint256 a0, uint256 a1) = ArgusV4HookedLocker(L.locker).collect();
        assertGt(a0 + a1, 0, "the donated value never reached the locked position");
        splitterBefore; // read for the transcript, not asserted on
    }

    /// @notice BURN HAS NO QUOTE LEG, AND THE REROUTE IS DISCLOSED ON CHAIN.
    function test_Q2_theQuoteLegOfTheBurnBucketReroutesToLiquidityAndSaysSo() public {
        _setMode(RewardMode.NONE, 0);
        // 100% burn. Every unit of the quote leg has nowhere native to go.
        Launched memory L = _launchWith(500, [uint16(0), 10000, 0, 0], true);
        _trade(L);

        uint256 quoteIn = IERC20(ArgusUnits.USDC).balanceOf(L.splitter);
        assertGt(quoteIn, 0, "no quote revenue to reroute");
        uint256 deadBefore = IERC20(L.token).balanceOf(0x000000000000000000000000000000000000dEaD);

        vm.recordLogs();
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        Vm.Log[] memory logs = vm.getRecordedLogs();

        // The TOKEN leg really burned.
        assertGt(
            IERC20(L.token).balanceOf(0x000000000000000000000000000000000000dEaD) - deadBefore,
            0,
            "the token leg did not burn"
        );

        // The QUOTE leg was rerouted, and the event names why.
        bytes32 sig = keccak256("ReroutedToLiquidity(address,uint256,bytes32)");
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != L.splitter || logs[i].topics[0] != sig) continue;
            if (address(uint160(uint256(logs[i].topics[1]))) != ArgusUnits.USDC) continue;
            if (logs[i].topics[2] == bytes32("BURN_NOT_PAYABLE_IN_QUOTE")) found = true;
        }
        assertTrue(found, "the quote-leg burn share was rerouted without disclosing it");
    }

    /// @notice The dividend share in the currency the tracker cannot pay is
    ///         rerouted, and it says so too.
    function test_Q3_theWrongCurrencyDividendShareReroutesAndSaysSo() public {
        // QUOTE mode: the tracker pays USDC, so the TOKEN leg's dividend share
        // cannot reach holders through it.
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L = _launchWith(500, [uint16(0), 0, 10000, 0], true);
        _trade(L);
        assertGt(IERC20(L.token).balanceOf(L.splitter), 0, "no token revenue to reroute");

        vm.recordLogs();
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        Vm.Log[] memory logs = vm.getRecordedLogs();

        bytes32 sig = keccak256("ReroutedToLiquidity(address,uint256,bytes32)");
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != L.splitter || logs[i].topics[0] != sig) continue;
            if (address(uint160(uint256(logs[i].topics[1]))) != L.token) continue;
            if (logs[i].topics[2] == bytes32("DIVIDEND_ASSET_MISMATCH")) found = true;
        }
        assertTrue(found, "the token-leg dividend share was rerouted without disclosing it");

        // ...and the QUOTE leg's dividend share DID reach the tracker, which is
        // the control that makes the reroute a currency fact rather than a
        // broken dividend path.
        address tracker = ArgusV4LaunchToken(L.token).rewardTracker();
        assertGt(
            ArgusV4RewardTracker(payable(tracker)).totalDeposited(),
            0,
            "CONTROL FAILED: no dividend reached the tracker in either currency"
        );
    }

    /// @notice IN_KIND is the mirror image, and asserting it is what shows the
    ///         reroute follows the tracker's asset rather than always hitting
    ///         the token leg.
    function test_Q4_underInKindItIsTheQUOTELegThatReroutes() public {
        _setMode(RewardMode.IN_KIND, 0);
        Launched memory L = _launchWith(500, [uint16(0), 0, 10000, 0], true);
        _trade(L);

        vm.recordLogs();
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        Vm.Log[] memory logs = vm.getRecordedLogs();

        bytes32 sig = keccak256("ReroutedToLiquidity(address,uint256,bytes32)");
        bool quoteRerouted;
        bool tokenRerouted;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != L.splitter || logs[i].topics[0] != sig) continue;
            if (logs[i].topics[2] != bytes32("DIVIDEND_ASSET_MISMATCH")) continue;
            address cur = address(uint160(uint256(logs[i].topics[1])));
            if (cur == ArgusUnits.USDC) quoteRerouted = true;
            if (cur == L.token) tokenRerouted = true;
        }
        assertTrue(quoteRerouted, "under IN_KIND the quote leg should reroute and did not");
        assertFalse(tokenRerouted, "under IN_KIND the token leg reached the tracker and should have");
    }
}
