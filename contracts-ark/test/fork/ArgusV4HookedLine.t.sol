// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";

import {V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {IV4PoolManager, IV4PositionManagerPad, IV4StateView, V4TokenMeta} from "../../src/ArgusV4Portal.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {ArgusV4HookedPortal, V4HookedLaunchParams} from "../../src/ArgusV4HookedPortal.sol";
import {ArgusV4HookedSplitter, SplitterConfig} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4HookedSplitterHarness} from "../utils/ArgusV4HookedPortalHarness.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "../../src/ArgusV4TaxHook.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusV4Liquidity} from "../../src/libraries/ArgusV4Liquidity.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcV4, DeltaLib, IPoolManagerMin, IStateViewMin, ModifyLiquidityParams, PoolKey, SwapParams, V4Actions}
    from "../utils/ArcV4.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";
import {ArgusV4Curve} from "../../src/libraries/ArgusV4Curve.sol";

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

    /// @dev The bond milestone every ordinary launch in this file opens with:
    ///      $100,000 against a $2,500 open, i.e. 40x. Far enough above {FDV}
    ///      that the two land on different multiples of the 200 tick spacing
    ///      with about 36,900 ticks between them, so no suite here bonds by
    ///      accident and the crossing tests have somewhere to walk to.
    uint256 internal constant BOND_FDV = 100_000e6;

    /// @dev 1000 = 10%, the treasury cut this line ships with.
    uint16 internal constant TREASURY_BPS = 1_000;

    /// @dev MEASURED, NOT CHOSEN - see the readout in {test_D1}. The treasury is
    ///      now paid out of the REALISED quote pot, so its cut carries the
    ///      netting swap's cost on whatever fraction of its 10% had to be
    ///      converted: the pool's own 1% fee plus price impact, on at most the
    ///      token half of the cut. It is a band because it is a real cost, and
    ///      THE BOUND IS DERIVED, THE MEASUREMENTS ARE RECORDED, and they are
    ///      not the same number on purpose. Deriving it: the cut is short by the
    ///      netting cost on whatever fraction of it had to be converted, and
    ///      that cost is the pool's own 1% fee plus the swap's price impact - so
    ///      1% is the floor of the worst case and the impact is what puts it
    ///      above. 2% is that, with room for a fixture whose crank is larger
    ///      relative to depth than any here.
    ///
    ///      Measured at the pin, for the reader who wants the real headroom
    ///      rather than the guarantee: 0.49% / 0.54% / 0.68% across {test_Q3}'s
    ///      three allocations and 0.62% in {test_D1}. Fitting the constant to
    ///      those would make it a record of one afternoon's fixtures rather than
    ///      a statement about the mechanism, and a regression that doubled the
    ///      conversion cost would still have to pass it.
    uint256 internal constant TREASURY_CUT_TOLERANCE = 2e16;

    /// @dev UNCAPPED. Every suite in this file predates the opening buy and
    ///      launches with no value at all, so a ceiling here would change
    ///      nothing except by accident. A suite about the ceiling builds its own
    ///      Portal with a real one.
    uint16 internal constant DEV_BUY_MAX_BPS = 10_000;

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

    /// @dev THE NETTING SWAP'S OWN REPORT, decoded. Lives on the BASE rather
    ///      than on `HookedNettingTest` because it is the only reading of a
    ///      crank that is upstream of every payout bucket - which is exactly
    ///      what a test needs when the bucket it used to read has stopped
    ///      moving. `AuditV4TaxHookAntiSnipe.test_A3` is the caller that forced
    ///      the move.
    function _readNetted(Vm.Log[] memory logs, address splitter)
        internal
        pure
        returns (bool found, bool selling, uint256 amountIn, uint256 amountOut)
    {
        (found, selling, amountIn, amountOut,) = _nettedFull(logs, splitter);
    }

    function _nettedFull(Vm.Log[] memory logs, address splitter)
        internal
        pure
        returns (bool found, bool selling, uint256 amountIn, uint256 amountOut, bool capped)
    {
        bytes32 sig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != splitter || logs[i].topics[0] != sig) continue;
            (selling, amountIn, amountOut,, capped) =
                abi.decode(logs[i].data, (bool, uint256, uint256, uint160, bool));
            found = true;
        }
    }

    /// @notice What a named recipient REALLY got, under CLAIM-ONLY: their
    ///         accrual is claimed by them and the balance delta is returned,
    ///         in 6dp quote units.
    ///
    /// @dev 🔴 THIS DELIBERATELY DOES NOT JUST READ {claimableQuote6} BACK.
    ///      Every caller of this helper used to measure MONEY THAT MOVED - a
    ///      `balance` delta after a push. `_accrueQuote` is an unconditional
    ///      `SSTORE` that cannot fail, so a test that swapped the balance delta
    ///      for a mapping read would still pass against a splitter whose
    ///      {claim} reverts, whose `accountedQuote6` underflows, or which
    ///      credits an address nobody can call from. That is the difference
    ///      between updating an expectation and keeping a probe, and it is the
    ///      whole reason this helper goes through {claim} instead.
    ///
    ///      Returns 0 WITHOUT calling {claim} when there is nothing to claim:
    ///      {claim} reverts `NothingToClaim` on an empty account, and several
    ///      callers assert precisely that the recipient got nothing.
    function _claimed6(address splitter, address who) internal returns (uint256 usdc6) {
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(splitter));
        if (sp.claimableQuote6(who) == 0) return 0;
        uint256 b0 = who.balance;
        // `claim(address)`, and the prank is KEPT even though the function is
        // permissionless: these callers are asserting what a RECIPIENT ends up
        // holding, and pranking as the recipient keeps that reading true if the
        // payout destination ever stops being the argument.
        vm.prank(who);
        sp.claim(who);
        return (who.balance - b0) / ArgusUnits.SCALE;
    }

    /// @notice {_claimed6} for this fixture's `creator`.
    function _creatorClaimed6(address splitter) internal returns (uint256 usdc6) {
        return _claimed6(splitter, creator);
    }

    /// @notice Crank, then let the creator collect. The claim-only replacement
    ///         for "call {distribute} and read the creator's balance delta".
    function _crankAndClaim6(address splitter) internal returns (uint256 usdc6) {
        ArgusV4HookedSplitter(payable(splitter)).distribute();
        return _creatorClaimed6(splitter);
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
            TREASURY_BPS,
            DEV_BUY_MAX_BPS,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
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
    /// @dev 🔴 `try`, BECAUSE {predictToken} NOW REFUSES AN UNUSABLE SALT RATHER
    ///      THAN SKIPPING TO ONE {launch} COULD NEVER PRODUCE. F-4. Before the
    ///      remediation the Portal's grind advanced to the next candidate when the
    ///      predicted address was occupied, so this scan silently walked past a
    ///      consumed salt and got an answer; the answer was an address no launch
    ///      would ever mint. It now reverts {LaunchGriefed}, the view agrees with
    ///      the launch, and a scanner does what a scanner does - moves to the next
    ///      salt itself.
    function _saltFor(address who, bool wantTokenIs0) internal view returns (bytes32) {
        for (uint256 i; i < 8192; ++i) {
            bytes32 s = bytes32(i);
            try portal.predictToken(who, s, address(0xFFFF)) returns (address p) {
                if ((uint160(p) < uint160(ArgusUnits.USDC)) == wantTokenIs0) return s;
            } catch {
                continue;
            }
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
        return _mineHook(who, tokenSalt, taxBps, _sellFor(taxBps));
    }

    /// @dev 🔴 BOTH RATES ENTER THE HOOK'S INIT CODE, so both enter the
    ///      address. Mining against one rate and launching with another mines
    ///      for a hook the launch will never deploy, and the only symptom on
    ///      chain is a bare `HookDeployFailed()`.
    function _mineHook(address who, bytes32 tokenSalt, uint16 buyBps, uint16 sellBps)
        internal
        view
        returns (bytes32 hookSalt, address predicted, uint256 tries)
    {
        bytes32 initHash =
            portal.hookInitCodeHash(portal.predictSplitter(who, tokenSalt), buyBps, sellBps);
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

    /// @dev The one-rate form, kept as a WRAPPER rather than removed. Every
    ///      suite written before the buy and sell legs were separated measures
    ///      an economics where the two are equal, and routing them through here
    ///      keeps each of those tests measuring exactly what it was written for
    ///      instead of silently acquiring a second rate.
    function _params(uint16 taxBps, uint16[4] memory alloc)
        internal
        pure
        returns (V4HookedLaunchParams memory)
    {
        return _params(taxBps, _sellFor(taxBps), alloc);
    }

    /// @dev 🔴 ZERO MEANS A ZERO BUY LEG, BECAUSE A ZERO PAIR NO LONGER
    ///      EXISTS. The pad refuses a launch that taxes neither side, and a
    ///      great many suites here launch at `0` to measure a baseline with no
    ///      creator tax in the way. Every one of those measures a BUY - the
    ///      opening tax, the dev buy, the splitter's intake - so putting the
    ///      single basis point on the SELL leg keeps all of them exact rather
    ///      than moving every number by 0.01%.
    ///
    ///      It lives in one place, and both `_params` and `_mineHook` read it,
    ///      because the two must agree: the rates enter the hook's init code, so
    ///      a mismatch here mines an address the launch would never deploy and
    ///      the only symptom is a bare `HookDeployFailed()`.
    function _sellFor(uint16 taxBps) internal pure returns (uint16) {
        return taxBps == 0 ? 1 : taxBps;
    }

    function _params(uint16 buyBps, uint16 sellBps, uint16[4] memory alloc)
        internal
        pure
        returns (V4HookedLaunchParams memory)
    {
        return V4HookedLaunchParams({
            name: "Argus Hooked",
            symbol: "ARGH",
            totalSupply: SUPPLY,
            startFdvUsdc6: FDV,
            bondFdvUsdc6: BOND_FDV,
            buyTaxBps: buyBps,
            sellTaxBps: sellBps,
            creatorBps: alloc[0],
            burnBps: alloc[1],
            dividendBps: alloc[2],
            liquidityBps: alloc[3]
        });
    }

    /// @dev 🔴 THE BOND FDV IS AN ARGUMENT HERE AND A CONSTANT IN {_params}, AND
    ///      THE ASYMMETRY IS NOT LAZINESS. Every caller of this overload probes a
    ///      BOUNDARY - `SupplyTooLarge`, `PriceOutOfRange`, `TickRangeInvalid`,
    ///      `LiquidityOverflow` - and each pins the exact error its input
    ///      produces. A milestone DERIVED from `fdv` (`2 * fdv`, say) is outside
    ///      v4's representable range at precisely the inputs those tests use, so
    ///      the derived leg would revert first and the tests would go green for
    ///      the wrong reason. Measured rather than feared: at `test_I4`'s FDV,
    ///      twice it fails the ratio guard inside
    ///      {ArgusV4Curve-sqrtPriceX96FromFdv}.
    ///
    ///      So the milestone is chosen per case, and the choice is part of what
    ///      each of those tests asserts.
    function _paramsFull(
        uint256 supply,
        uint256 fdv,
        uint256 bondFdv,
        uint16 taxBps,
        uint16[4] memory alloc
    ) internal pure returns (V4HookedLaunchParams memory) {
        return V4HookedLaunchParams({
            name: "Argus Hooked",
            symbol: "ARGH",
            totalSupply: supply,
            startFdvUsdc6: fdv,
            bondFdvUsdc6: bondFdv,
            buyTaxBps: taxBps, sellTaxBps: taxBps,
            creatorBps: alloc[0],
            burnBps: alloc[1],
            dividendBps: alloc[2],
            liquidityBps: alloc[3]
        });
    }

    function _meta() internal pure returns (V4TokenMeta memory) {
        return V4TokenMeta({
            imageURI: "ipfs://argus-hooked",
            website: "",
            twitter: "",
            telegram: "",
            description: "A hooked launch."
        });
    }

    /// @notice The standard launch used by most suites: 5% tax, an even-ish
    ///         four-way slider, token as currency0.
    /// @dev 🔴 THE DEFAULT ALLOCATION CARRIES NO DIVIDEND, AND THE NUMBERS DID
    ///      NOT MOVE. It was `[3000, 2000, 3000, 2000]`, and almost every test
    ///      using it runs under `RewardMode.NONE`, where the splitter folded the
    ///      3000 into liquidity and distributed against an EFFECTIVE
    ///      `[3000, 2000, 0, 5000]`. That is what is written here now, so every
    ///      amount, weight and gas figure this fixture produces is unchanged -
    ///      what changed is that the fixture no longer asks the Portal for a
    ///      dividend it has just been taught to refuse (F-1).
    ///
    ///      The dividend bucket is still exercised: by `_launchWith` in every
    ///      test that sets a PAYABLE reward mode first, which is the only state
    ///      in which a launch may now carry one.
    function _launch(uint16 taxBps) internal returns (Launched memory L) {
        return _launchWith(taxBps, [uint16(3000), 2000, 0, 5000], true);
    }

    /// @dev A launch, PLUS A WARP PAST THE ANTI-SNIPE WINDOW, and the warp is
    ///      why this wrapper exists.
    ///
    ///      🔴 EVERY SUITE BELOW MEASURES STEADY-STATE ECONOMICS - what a swap
    ///      costs, where the fee lands, how the splitter divides it. All of them
    ///      swapped in the launch's own block, which was invisible until the
    ///      opening tax existed and then made fifteen of them fail at once, all
    ///      of them correctly: at `elapsed == 0` an ordinary trader pays 99%.
    ///      Warping here keeps every one of those tests measuring the thing it
    ///      was written to measure.
    ///
    ///      A test ABOUT the window calls {_launchInsideTheSnipeWindow} instead
    ///      and gets the un-warped launch.
    function _launchWith(uint16 taxBps, uint16[4] memory alloc, bool tokenIs0)
        internal
        returns (Launched memory L)
    {
        L = _launchInsideTheSnipeWindow(taxBps, alloc, tokenIs0);
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);
    }

    /// @dev The launch itself, with the clock left where the launch put it.
    uint256 internal constant SNIPE_WINDOW_SECONDS = 3;

    function _launchInsideTheSnipeWindow(uint16 taxBps, uint16[4] memory alloc, bool tokenIs0)
        internal
        returns (Launched memory L)
    {
        return _launchLegsInsideTheSnipeWindow(taxBps, _sellFor(taxBps), alloc, tokenIs0);
    }

    /// @dev A launch with the two legs set independently. Everything above goes
    ///      through here with both equal.
    function _launchLegsWith(uint16 buyBps, uint16 sellBps, uint16[4] memory alloc, bool tokenIs0)
        internal
        returns (Launched memory L)
    {
        L = _launchLegsInsideTheSnipeWindow(buyBps, sellBps, alloc, tokenIs0);
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);
    }

    function _launchLegs(uint16 buyBps, uint16 sellBps) internal returns (Launched memory L) {
        L = _launchLegsInsideTheSnipeWindow(buyBps, sellBps, [uint16(3000), 2000, 0, 5000], true);
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);
    }

    function _launchLegsInsideTheSnipeWindow(
        uint16 buyBps,
        uint16 sellBps,
        uint16[4] memory alloc,
        bool tokenIs0
    ) internal returns (Launched memory L) {
        bytes32 s = _saltFor(creator, tokenIs0);
        (bytes32 hookSalt, address predictedHook,) = _mineHook(creator, s, buyBps, sellBps);

        // THE CROSS-CHECK ON THE MINER. See {_mineHook}.
        (address fromPortal,, bool valid) =
            portal.predictHook(creator, s, hookSalt, buyBps, sellBps);
        assertEq(fromPortal, predictedHook, "the test's miner and the Portal disagree on the address");
        assertTrue(valid, "the Portal does not consider the mined address valid");

        vm.prank(creator);
        L.token = portal.launch(_params(buyBps, sellBps, alloc), _meta(), s, hookSalt);

        (, int24 tickStart, bool t0, address locker, address hook, address splitter,,, uint256 posId,) =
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
        (, int24 tickStart, bool t0, address locker, address hook, address splitter,,, uint256 posId,) =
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
        assertEq(ArgusV4TaxHook(L.hook).buyTaxBps(), 500, "tax");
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

        // The published total fee is the pool's 1% plus the tax, from the chain,
        // and it is now published PER LEG. Both are asserted: a getter that
        // returned the buy figure for both would otherwise pass here.
        (uint256 padBuy, uint256 padSell) = portal.totalFeeBpsOf(L.token);
        assertEq(padBuy, 100 + 500, "totalFeeBps buy");
        assertEq(padSell, 100 + 500, "totalFeeBps sell");
        (uint256 hookBuy, uint256 hookSell) = ArgusV4TaxHook(L.hook).totalFeeBps();
        assertEq(hookBuy, 100 + 500, "hook totalFeeBps buy");
        assertEq(hookSell, 100 + 500, "hook totalFeeBps sell");
    }

    /// @notice A REAL taxed swap, both directions, with the fee measured at the
    ///         splitter rather than inferred from the hook's own report.
    ///
    /// @dev THE ALLOCATION IS SPELLED OUT RATHER THAN TAKEN FROM `_launch`, AND
    ///      ONLY BECAUSE OF THIS SUITE'S `setUp`. That `setUp` sets
    ///      `RewardMode.QUOTE` for `test_L1`, so every launch in this contract
    ///      gets a tracker - and the Portal now refuses a launch that clones a
    ///      tracker while allocating the dividend bucket nothing (F-11).
    ///      `_launch`'s default is `[3000, 2000, 0, 5000]`, which is exactly that
    ///      shape. The weight this test measures is the TAX, taken by the hook
    ///      before any split, so the four-way slider is not part of what it
    ///      asserts and the numbers below do not move.
    function test_L2_aRealSwapPaysTheTaxToTheSplitter() public {
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 3000, 2000], true);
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
        Launched memory L = _launchLegs(0, 1);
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
        // Dividend folded into liquidity EXPLICITLY: this fixture runs under
        // `RewardMode.NONE`, where the splitter folded it anyway, so the effective
        // weights are unchanged and the Portal's F-1 refusal is not tripped.
        Launched memory M = _launchWith(500, [uint16(3000), 2000, 0, 5000], true);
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
        // Dividend folded into liquidity EXPLICITLY: this fixture runs under
        // `RewardMode.NONE`, where the splitter folded it anyway, so the effective
        // weights are unchanged and the Portal's F-1 refusal is not tripped.
        S.L = _launchWith(taxBps, [uint16(3000), 2000, 0, 5000], true);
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
        // Dividend folded into liquidity EXPLICITLY: this fixture runs under
        // `RewardMode.NONE`, where the splitter folded it anyway, so the effective
        // weights are unchanged and the Portal's F-1 refusal is not tripped.
        Launched memory bare = _launchWith(900, [uint16(3000), 2000, 0, 5000], true);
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
    D - THE FOUR BUCKETS, EACH PAID IN THE CURRENCY IT REQUIRES

    The slider allocates a share of the fee's TOTAL VALUE and every bucket is
    paid in the currency it needs: the creator in quote, always; burn in the
    launched token, always; dividends in whatever the tracker can pay;
    liquidity in both, as principal.

    D1 is the shape of the whole model in one test. D2 answers the client's
    standing "confirm, do not assume" on tracker funding, with the control
    (D3) that makes it mean something.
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

    function _dead() internal pure returns (address) {
        return 0x000000000000000000000000000000000000dEaD;
    }

    /// @notice THE TREASURY'S 10% IS EXACT IN BOTH CURRENCIES, AND THE CREATOR
    ///         IS PAID IN QUOTE AND NOTHING ELSE.
    ///
    /// @dev The treasury cut is taken IN KIND before the netting swap, so it is
    ///      the one figure in the whole model that is exact in both currencies
    ///      AND in value regardless of price - which is why it is asserted to the
    ///      wei here while the creator's share is asserted as a proportion of the
    ///      realised pot in `HookedNettingTest`.
    function test_D1_theTreasuryTakesTenPercentInKindAndTheCreatorIsPaidInQuote() public {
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
        uint256 deadBefore = IERC20(L.token).balanceOf(_dead());

        (uint256 q, uint256 t) = sp.distribute();
        assertEq(q, quoteIn, "the crank did not process everything that had arrived (quote)");
        assertEq(t, tokenIn, "the crank did not process everything that had arrived (token)");

        // 🔴 TREASURY: 10% OF TOTAL VALUE, ENTIRELY IN QUOTE, AND ZERO TOKENS.
        //
        // This assertion is the inverse of the one it replaces. It used to read
        // "10% of each leg, off the top, in kind" - and the platform ended up
        // holding 21.6M tokens across thirteen launches against 578 USDC of
        // realised revenue, because the token half of every cut was never sold.
        //
        // THE VALUE TAKEN IS UNCHANGED. Only its denomination is. The old cut
        // was `quoteIn/10` of quote PLUS `tokenIn/10` of token; the new one is
        // that same total, converted, which is what the equality below asserts
        // against a figure computed from the arrivals and the spot price rather
        // than from the contract.
        (uint160 sqrtNowD,,,) = SV.getSlot0(_poolId(L));
        uint256 arrivedValue = quoteIn
            + (
                L.tokenIsToken0
                    ? ArgusV4Liquidity.valueIn1(tokenIn, sqrtNowD)
                    : ArgusV4Liquidity.valueIn0(tokenIn, sqrtNowD)
            );
        uint256 tookQuote = (treasury.balance - treasuryQuoteBefore) / ArgusUnits.SCALE;

        assertEq(
            IERC20(L.token).balanceOf(treasury),
            0,
            "THE TREASURY WAS PAID IN THE LAUNCHED TOKEN"
        );
        assertApproxEqRel(
            tookQuote,
            arrivedValue / 10,
            TREASURY_CUT_TOLERANCE,
            "the treasury's quote cut is not 10% of the value that arrived"
        );

        // CREATOR: paid in QUOTE, and holding ZERO of the launched token. That
        // second assertion is the whole point of the rework - under the per-leg
        // model the creator was handed a pile of tokens to sell themselves.
        // CLAIM-ONLY: the share is accrued on the crank and collected here, so
        // this is still a balance delta and not a mapping read.
        assertGt(_creatorClaimed6(address(sp)), 0, "the creator was paid nothing in quote");
        assertEq(IERC20(L.token).balanceOf(creator), 0, "the creator was paid in TOKENS");

        // BURN: real, and in the launched token.
        assertGt(IERC20(L.token).balanceOf(_dead()) - deadBefore, 0, "nothing reached 0x...dEaD");

        // NOTHING IS LEFT UNACCOUNTED BEYOND WHAT IS OWED. `>=` rather than `==`
        // because the principal add HARVESTS the position first and forwards that
        // harvest here as revenue for the NEXT crank - which is the accounting
        // decision {ArgusV4HookedLocker-addLiquidity} exists to make explicit.
        assertGe(
            IERC20(ArgusUnits.USDC).balanceOf(L.splitter),
            sp.accountedQuote6(),
            "quote left the accounting"
        );
        assertGe(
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

        uint256 before = address(holder).balance;
        vm.prank(address(holder));
        T.withdraw();
        assertGt(address(holder).balance, before, "the holder could not actually withdraw");
    }

    /// @notice THE CONTROL FOR D2. Same token, same tracker, same real revenue,
    ///         dividend allocation ZERO - and the tracker is never funded.
    ///
    /// @dev 🔴 THIS TEST NO LONGER LAUNCHES ITS SUBJECT THROUGH THE PORTAL, FOR
    ///      THE SAME REASON `test_D4` DOES NOT, AND IT IS THE MIRROR OF THAT
    ///      REASON. It used to launch under `RewardMode.QUOTE` with
    ///      `dividendBps = 0`, which clones a tracker and then allocates it
    ///      nothing. The Portal now REFUSES that launch (F-11): a launch may not
    ///      clone a reward tracker it has already decided never to fund.
    ///
    ///      So, exactly as with F-1 and `test_D4`, the configuration has moved
    ///      from "the behaviour of a legal launch" to "defence in depth against a
    ///      configuration this Portal cannot produce" - and it is NOT deleted,
    ///      because the splitter is `initialize`-permissionless and this Portal is
    ///      not the only contract that may ever drive it.
    ///
    ///      WHAT IS PRESERVED, AND IT IS THE WHOLE POINT OF THE CONTROL: this is
    ///      still a MONEY test. D2 showed a holder's claimable rising out of real
    ///      tax revenue at `dividendBps = 6000`; without a control at zero, that
    ///      is equally consistent with `distribute()` funding the tracker
    ///      unconditionally. The token is real and really has a tracker, the
    ///      revenue is real token-leg revenue taken by the hook out of a real
    ///      swap and handed to this splitter, and `distribute()` really runs. The
    ///      only synthetic part is the caller that initialized the splitter.
    ///
    ///      WHAT IS LOST, STATED PLAINLY: the quote leg. The hook pays the tax to
    ///      the splitter NAMED IN THE POOL, which is the launch's own, so a second
    ///      splitter over the same launch can only be given the token leg - by
    ///      transfer, from the swapper that just bought it. The claim being
    ///      controlled is "nothing reaches the tracker", and one leg reaching it
    ///      would falsify that as surely as two.
    function test_D3_control_atZeroDividendAllocationTheTrackerIsNeverFunded() public {
        _setMode(RewardMode.QUOTE, 0);

        // A LEGAL launch: the tracker is allocated something, so the Portal
        // permits it. The zero-allocation splitter is built beside it.
        Launched memory L = _launchWith(500, [uint16(4000), 2000, 3000, 1000], true);
        address tracker = ArgusV4LaunchToken(L.token).rewardTracker();
        assertTrue(tracker != address(0), "fixture: no tracker, so there is nothing to leave unfunded");
        ArgusV4RewardTracker T = ArgusV4RewardTracker(payable(tracker));

        ArgusV4HookedSplitterHarness sp =
            ArgusV4HookedSplitterHarness(payable(Clones.clone(address(new ArgusV4HookedSplitterHarness()))));
        sp.initialize(
            SplitterConfig({
                token: L.token,
                hook: L.hook,
                locker: L.locker,
                poolManager: ArcV4.POOL_MANAGER,
                stateView: ArcV4.STATE_VIEW,
                quoteAsset: ArgusUnits.USDC,
                treasury: treasury,
                creator: creator,
                poolFee: 10_000,
                tickSpacing: ArcV4.SPACING_1PCT,
                quoteIsToken0: !L.tokenIsToken0,
                treasuryBps: TREASURY_BPS,
                allocation: [uint16(5000), 2500, 0, 2500]
            })
        );
        assertEq(sp.dividendBps(), 0, "the control splitter took a dividend weight");
        assertEq(sp.rewardTracker(), tracker, "the control splitter did not find the token's tracker");

        (int24 lo, int24 hi) =
            L.tokenIsToken0 ? (L.tickStart, int24(887_200)) : (int24(-887_200), L.tickStart);
        sp.bindRange(lo, hi);

        // REAL revenue, moved to the control splitter by the swapper that just
        // bought it out of a real taxed swap.
        HookedSwapper s = _tradeBothWays(L);
        uint256 held = IERC20(L.token).balanceOf(address(s));
        assertGt(held, 0, "the swapper holds no token to fund the control splitter with");
        vm.prank(address(s));
        IERC20(L.token).transfer(address(sp), held);
        assertGt(IERC20(L.token).balanceOf(address(sp)), 0, "the control splitter has no revenue");

        uint256 depositedBefore = T.totalDeposited();
        (, uint256 tokenMoved) = sp.distribute();

        // 🔴 THE POSITIVE CONTROL, WITHOUT WHICH THIS TEST CANNOT FAIL. A
        // `distribute()` that moved nothing at all would leave the tracker at
        // zero for a reason that has nothing to do with the dividend weight, and
        // the assertion below would pass over a dead instrument.
        assertGt(tokenMoved, 0, "CONTROL: distribute() moved nothing, so the tracker check is vacuous");

        assertEq(
            T.totalDeposited(), depositedBefore, "a zero dividend allocation still funded the tracker"
        );
    }

    /// @notice F-11 IN THE DISTRIBUTION SUITE. THE LAUNCH `test_D3_control` USED
    ///         TO MAKE IS NOW REFUSED AT THE PORTAL.
    /// @dev Without this, D3's move to a harness splitter is indistinguishable
    ///      from a test that was quietly weakened. This is the assertion that the
    ///      Portal really is what closed the path.
    function test_D3b_thePortalRefusesTheLaunchD3ControlUsedToMake() public {
        _setMode(RewardMode.QUOTE, 0);
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.RewardTrackerWithoutDividend.selector);
        portal.launch(_params(500, [uint16(5000), 2500, 0, 2500]), _meta(), s, hs);
    }

    /// @notice A launch with NO tracker still distributes; the dividend
    ///         allocation folds into liquidity and the fold is disclosed.
    /// @notice The splitter's no-tracker fold still folds, and still says so.
    ///
    /// @dev 🔴 THIS TEST NO LONGER GOES THROUGH THE PORTAL, AND THAT IS THE
    ///      REMEDIATION SHOWING UP IN THE TEST TREE. It used to launch under
    ///      `RewardMode.NONE` with `dividendBps = 3000` and watch the splitter
    ///      fold it. The Portal now REFUSES that launch (F-1): a launch may not
    ///      sell a dividend against a token with no reward tracker.
    ///
    ///      So the state this test is about is no longer constructible through
    ///      `ArgusV4HookedPortal` AT ALL, and the splitter's fold has moved from
    ///      "the behaviour of a legal launch" to "defence in depth against a
    ///      configuration this Portal cannot produce" - exactly the standing of
    ///      {ArgusV4HookedPortal-HookSaltInvalid}. It is NOT deleted, because the
    ///      splitter is `initialize`-permissionless and this is not the only
    ///      contract that may ever drive it.
    ///
    ///      It is therefore exercised where it is implemented: a splitter cloned
    ///      and initialized BY THIS TEST (which makes the test its `portal`, see
    ///      `ArgusV4HookedSplitter:554`), carrying a real launched token whose
    ///      `rewardTracker()` really is `address(0)`, a real range, and a real
    ///      spot price read off the live pool. Nothing here is a mock except the
    ///      caller.
    ///
    ///      WHAT IS LOST, STATED PLAINLY: the fold is no longer measured through
    ///      a `distribute()` that moves money, so the `DividendRerouted` EVENT is
    ///      no longer asserted - only the `reason` that event carries, returned by
    ///      the function that decides it. That is one layer down from where it
    ///      was, and it is the deepest layer still reachable.
    function test_D4_underRewardModeNoneTheDividendAllocationFoldsAndSaysSo() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 0, 5000], true);
        assertEq(ArgusV4LaunchToken(L.token).rewardTracker(), address(0), "a tracker was created");

        // A SECOND splitter over the same launch, configured with the dividend
        // the Portal would now refuse.
        // A CLONE, because the implementation locks itself in its constructor -
        // the same reason the Portal clones it.
        ArgusV4HookedSplitterHarness sp =
            ArgusV4HookedSplitterHarness(payable(Clones.clone(address(new ArgusV4HookedSplitterHarness()))));
        sp.initialize(
            SplitterConfig({
                token: L.token,
                hook: L.hook,
                locker: L.locker,
                poolManager: ArcV4.POOL_MANAGER,
                stateView: ArcV4.STATE_VIEW,
                quoteAsset: ArgusUnits.USDC,
                treasury: treasury,
                creator: creator,
                poolFee: 10_000,
                tickSpacing: ArcV4.SPACING_1PCT,
                quoteIsToken0: !L.tokenIsToken0,
                treasuryBps: TREASURY_BPS,
                allocation: [uint16(3000), 2000, 3000, 2000]
            })
        );
        assertEq(sp.dividendBps(), 3000, "the dividend weight was not taken");
        assertEq(sp.rewardTracker(), address(0), "a tracker was found where the token has none");

        (int24 lo, int24 hi) =
            L.tokenIsToken0 ? (L.tickStart, int24(887_200)) : (int24(-887_200), L.tickStart);
        sp.bindRange(lo, hi);

        (uint160 sqrtNow,,,) = SV.getSlot0(_poolId(L));
        (uint16 wQuote, uint16 wToken,, uint16 divTokenBps, bytes32 reason) = sp.weightsOf(sqrtNow);

        assertEq(reason, bytes32("NO_REWARD_TRACKER"), "the dividend allocation was folded without disclosing it");
        assertEq(divTokenBps, 0, "a dividend weight survived with no tracker to pay it");
        // CONTROL: the fold did not just delete the 3000 - the two weights still
        // account for the whole allocation.
        assertEq(uint256(wQuote) + wToken, 10_000, "the folded weights do not sum to BPS");
    }

    /// @notice IN_KIND pays the tracker in the LAUNCHED TOKEN, and QUOTE pays it
    ///         in quote. The dividend bucket follows the tracker, and under the
    ///         value model neither mode strands anything.
    /// @dev Under the per-leg design one of the two legs was always stranded and
    ///      rerouted; this test is what shows that cell of the grid no longer
    ///      exists. The control is the OTHER mode in the same test.
    function test_D5_theDividendBucketFollowsTheTrackersPayoutAssetInBothModes() public {
        _setMode(RewardMode.IN_KIND, 0);
        Launched memory L = _launchWith(500, [uint16(0), 0, 10_000, 0], true);
        address tracker = ArgusV4LaunchToken(L.token).rewardTracker();
        assertEq(
            ArgusV4RewardTracker(payable(tracker)).payoutAsset(), L.token, "IN_KIND pays the token"
        );

        _tradeBothWays(L);
        uint256 trackerTokenBefore = IERC20(L.token).balanceOf(tracker);
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();

        assertGt(
            IERC20(L.token).balanceOf(tracker) - trackerTokenBefore,
            0,
            "under IN_KIND the tracker was not paid in the launched token"
        );
        assertGt(
            ArgusV4RewardTracker(payable(tracker)).totalDeposited(), 0, "nothing was deposited"
        );
    }

    /// @notice Cranking an idle splitter succeeds and does nothing.
    function test_D6_anIdleCrankSucceedsAndMovesNothing() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launch(500);
        (uint256 q, uint256 t) = ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        assertEq(q, 0, "quote");
        assertEq(t, 0, "token");
    }

    /// @notice The LP-fee stream reaches the splitter through the locker and is
    ///         governed by the SAME slider.
    function test_D7_theLpFeeStreamTravelsTheSameSplit() public {
        _setMode(RewardMode.NONE, 0);
        // Dividend folded into liquidity EXPLICITLY: this fixture runs under
        // `RewardMode.NONE`, where the splitter folded it anyway, so the effective
        // weights are unchanged and the Portal's F-1 refusal is not tripped.
        // 🔴 THE MINIMUM SITS ON THE BUY LEG HERE, AND EVERYWHERE ELSE IN
        // THIS FILE IT SITS ON THE SELL. That is not an inconsistency, it is
        // what keeps this measurement exact. A zero pair no longer exists, so
        // one leg must carry a basis point, and the fee is taken on the swap's
        // UNSPECIFIED currency: on an exact-input BUY the trader specifies the
        // quote, so the fee comes out in the TOKEN, while on a SELL it comes out
        // in the QUOTE. This test asserts the splitter has received no QUOTE
        // before the locker forwards any, so the one leg that must not carry the
        // minimum is the sell.
        Launched memory L = _launchLegsWith(1, 0, [uint16(4000), 2000, 0, 4000], true);

        // NO TAX REACHES THE QUOTE SIDE. Everything in USDC the splitter ever
        // sees therefore came from the locker, which is what lets the assertion
        // below separate the LP-fee stream from a mixture.
        _tradeBothWays(L);
        assertEq(IERC20(ArgusUnits.USDC).balanceOf(L.splitter), 0, "tax leaked into a zero-tax launch");

        (uint256 a0, uint256 a1) = ArgusV4HookedLocker(L.locker).collect();
        assertGt(a0 + a1, 0, "the locked position harvested nothing");

        uint256 arrived = IERC20(ArgusUnits.USDC).balanceOf(L.splitter);
        assertGt(arrived, 0, "the locker did not forward the quote leg to the splitter");
        assertEq(IERC20(ArgusUnits.USDC).balanceOf(L.locker), 0, "the locker kept quote");
        assertEq(IERC20(L.token).balanceOf(L.locker), 0, "the locker kept token");

        // The locker forwards BOTH legs, so `arrived` is only the quote half of
        // what the crank is about to process. The cut is 10% of the pair's value.
        uint256 arrivedToken = IERC20(L.token).balanceOf(L.splitter);
        (uint160 sqrtD7,,,) = SV.getSlot0(_poolId(L));
        uint256 arrivedValue7 = arrived
            + (
                L.tokenIsToken0
                    ? ArgusV4Liquidity.valueIn1(arrivedToken, sqrtD7)
                    : ArgusV4Liquidity.valueIn0(arrivedToken, sqrtD7)
            );

        uint256 treasuryBefore = treasury.balance;
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();

        assertEq(
            IERC20(L.token).balanceOf(treasury),
            0,
            "THE TREASURY WAS PAID IN THE LAUNCHED TOKEN out of the LP-fee stream"
        );
        assertApproxEqRel(
            (treasury.balance - treasuryBefore) / ArgusUnits.SCALE,
            arrivedValue7 / 10,
            TREASURY_CUT_TOLERANCE,
            "the LP-fee stream did not take the same 10%-of-value treasury cut"
        );
    }

    /// @notice 🔴 D-8. THE HEADLINE GUARANTEE, SWEPT RATHER THAN SAMPLED.
    ///         THE TREASURY IS NEVER PAID IN THE LAUNCHED TOKEN.
    ///
    /// @dev Every other test in this file asserts this at ONE allocation, which
    ///      is how the previous design's inverse survived: each test agreed with
    ///      the fixture it was written against. The guarantee is unconditional -
    ///      "no matter what, treasury takes USDC" - so it is swept across the
    ///      corners that actually change the netting's behaviour:
    ///
    ///        - `wQuote == 0` (all burn), where the treasury is the quote pot's
    ///          ONLY claimant and a naive proportional payout hands it the whole
    ///          unconverted leg;
    ///        - `wToken == 0` (all creator), where the crank sells everything;
    ///        - a mixed allocation with a QUOTE tracker, where the dividend
    ///          bucket competes with the treasury for the same currency;
    ///        - a mixed allocation with a TOKEN tracker, where it does not.
    ///
    ///      A launch that produced no revenue would satisfy the token assertion
    ///      vacuously, so each case also requires that the treasury was actually
    ///      PAID something - which is the control that stops this passing on a
    ///      splitter that simply never distributes.
    function test_D8_theTreasuryIsNeverPaidInTheLaunchedTokenAtAnyAllocation() public {
        uint16[4][4] memory allocs = [
            [uint16(0), 10_000, 0, 0],
            [uint16(10_000), 0, 0, 0],
            [uint16(3000), 2000, 3000, 2000],
            [uint16(3000), 2000, 3000, 2000]
        ];

        for (uint256 i; i < allocs.length; ++i) {
            // 🔴 THE MODE HAS TO MATCH THE ALLOCATION, and the Portal enforces
            // it: a tracker beside a zero dividend is refused by the F-11 guard
            // {RewardTrackerWithoutDividend}, and a dividend with no tracker by
            // its mirror. So the two zero-dividend corners run under NONE, and
            // only the two mixed cases carry a tracker. The last of those runs
            // it IN_KIND, which puts the dividend bucket on the other side of
            // the netting from the treasury - the case where they do not compete
            // for the same currency.
            _setMode(
                allocs[i][2] == 0
                    ? RewardMode.NONE
                    : (i == 3 ? RewardMode.IN_KIND : RewardMode.QUOTE),
                0
            );

            Launched memory L = _launchWith(500, allocs[i], true);
            _tradeBothWays(L);

            uint256 treasuryQuoteBefore = treasury.balance;
            ArgusV4HookedSplitter(payable(L.splitter)).distribute();

            assertEq(
                IERC20(L.token).balanceOf(treasury),
                0,
                "THE TREASURY WAS PAID IN THE LAUNCHED TOKEN"
            );
            assertGt(
                treasury.balance,
                treasuryQuoteBefore,
                "CONTROL: the treasury was paid nothing, so the token assertion is vacuous"
            );
        }
    }

    /// @notice 🔴 D-9. THE ABSORPTION THAT A QUOTE-ONLY TREASURY MAKES POSSIBLE,
    ///         AND THE CARRY THAT BOUNDS IT.
    ///
    /// @dev THIS IS THE DEFECT THE REWRITE COULD HAVE SHIPPED, and it is not the
    ///      one the per-leg design had. On `[0, 10000, 0, 0]` the allocation
    ///      wants no quote at all, so `wQuoteAll == treasuryBps` and the
    ///      treasury's weight WITHIN the quote pot is `t / t` - all of it. A
    ///      netting buy that fills short leaves unconverted quote in that pot,
    ///      and a payout that is purely proportional hands the treasury every
    ///      unit of it: not the old geometric bleed but a single total
    ///      absorption, and larger.
    ///
    ///      {ArgusV4HookedSplitter-_carryUnclaimedQuote} is what stops it, by
    ///      shrinking the leg to what the crank actually converted before the
    ///      pot is formed. The assertion is therefore a CEILING on the cumulative
    ///      take across many cranks rather than an equality on one: what must
    ///      hold is that the platform cannot collect more than its share no
    ///      matter how the swaps land, which is the property a creator is owed.
    function test_D9_aBurnOnlyLaunchCannotHaveItsQuoteLegAbsorbedByTheTreasury()
        public
    {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(500, [uint16(0), 10_000, 0, 0], true);

        uint256 paidTotal;

        for (uint256 i; i < 4; ++i) {
            _tradeBothWays(L);

            uint256 before = treasury.balance;
            vm.roll(block.number + 8);

            // 🔴 AGAINST WHAT THE CRANK PROCESSED, NOT WHAT ARRIVED, and that is
            // what makes this tight enough to be worth running. A cumulative
            // ceiling against everything that ever arrived counts a carried
            // residue again on the crank that finally converts it, so it
            // over-counts the denominator and a total absorption fits under it
            // comfortably - which is exactly how the first version of this test
            // passed against a splitter with the carry deleted.
            (uint256 pq, uint256 pt) =
                ArgusV4HookedSplitter(payable(L.splitter)).distribute();
            (uint160 spD9,,,) = SV.getSlot0(_poolId(L));
            uint256 processedValue = pq
                + (
                    L.tokenIsToken0
                        ? ArgusV4Liquidity.valueIn1(pt, spD9)
                        : ArgusV4Liquidity.valueIn0(pt, spD9)
                );
            uint256 took = (treasury.balance - before) / ArgusUnits.SCALE;
            paidTotal += took;

            assertEq(
                IERC20(L.token).balanceOf(treasury),
                0,
                "THE TREASURY WAS PAID IN THE LAUNCHED TOKEN"
            );
            if (processedValue != 0) {
                assertApproxEqRel(
                    took,
                    processedValue / 10,
                    TREASURY_CUT_TOLERANCE,
                    "the treasury did not take a tenth of what this crank processed"
                );
            }
        }

        assertGt(paidTotal, 0, "CONTROL: the treasury was never paid, so the ceiling is vacuous");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    V - THE NETTING, AND THE PROPERTY THE WHOLE MODEL RESTS ON

    The slider allocates VALUE. Fees arrive as two legs of roughly half the
    value each, so any allocation skewed past that mix needs a swap, and the
    swap has to be sized from a price. That price is spot, read off the pool,
    with no oracle and no TWAP - which is only safe because of the ORDER OF
    OPERATIONS:

        spot decides HOW BIG the swap is;
        every bucket is then paid a PROPORTION OF THE REALISED BALANCE.

    V4 is the proof and V5 is its control. V5 is not decoration: without it,
    "the buckets got their proportions" and "the manipulation was too small
    to move anything" produce the same green.
//////////////////////////////////////////////////////////////////////////*/
contract HookedNettingTest is HookedLineBase {
    function setUp() public {
        _fork();
    }

    function _prime(Launched memory L) internal returns (HookedSwapper s) {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        s = _newSwapper(L, 400_000_000, 0);
        s.swap(k, z, -int256(300_000_000), _limit(z));
    }

    function _tradeBothWays(Launched memory L) internal {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 60_000_000, 0);
        s.swap(k, z, -int256(50_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(k, !z, -int256(bal / 3), _limit(!z));
    }

    function _spot(Launched memory L) internal view returns (uint160 sp) {
        (sp,,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(_poolId(L));
    }

    /// @notice A CREATOR-HEAVY LAUNCH SELLS THE TOKEN LEG.
    function test_V1_aCreatorHeavyLaunchSellsAndThePayoutIsAllQuote() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(500, [uint16(10_000), 0, 0, 0], true);
        _prime(L);
        _tradeBothWays(L);

        uint256 tokenIn = IERC20(L.token).balanceOf(L.splitter);
        assertGt(tokenIn, 0, "no token-leg revenue to net away");

        vm.recordLogs();
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        (bool netted, bool selling,,) = _readNetted(vm.getRecordedLogs(), L.splitter);

        assertTrue(netted, "no netting swap happened on a 100% creator launch");
        assertTrue(selling, "a 100% creator launch should SELL the token leg");
        assertGt(_creatorClaimed6(L.splitter), 0, "the creator got no quote");
        assertEq(IERC20(L.token).balanceOf(creator), 0, "the creator was handed tokens to sell");
    }

    /// @notice A BURN-HEAVY LAUNCH BUYS THE TOKEN BACK WITH THE QUOTE LEG - so
    ///         the burn EXCEEDS the token leg that arrived.
    /// @dev This is the half of the model that cannot be faked by a per-leg
    ///      split: under the old design "100% burn" burned the token leg and
    ///      rerouted the quote leg to liquidity, because burning USDC has no
    ///      meaning. Here the quote leg BUYS the token and burns that too, which
    ///      is what a creator who picked "burn" was asking for.
    function test_V2_aBurnHeavyLaunchBurnsMoreThanArrivedAndSellsOnlyTheTreasurysCut() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(500, [uint16(0), 10_000, 0, 0], true);
        _prime(L);
        _tradeBothWays(L);

        uint256 tokenIn = IERC20(L.token).balanceOf(L.splitter);
        uint256 quoteIn = IERC20(ArgusUnits.USDC).balanceOf(L.splitter);
        assertGt(quoteIn, 0, "no quote leg to convert");
        uint256 deadBefore = IERC20(L.token).balanceOf(address(0xdEaD));

        vm.recordLogs();
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        (bool netted, bool selling,,) = _readNetted(vm.getRecordedLogs(), L.splitter);

        assertTrue(netted, "no netting swap on a 100% burn launch");

        // 🔴 THE DIRECTION IS NO LONGER UNCONDITIONAL, AND THAT IS THE PRICE OF
        // A QUOTE-ONLY TREASURY, PAID EXACTLY WHERE IT WAS PREDICTED.
        //
        // Under the per-leg model `wQuote == 0` meant the crank had NOTHING to
        // do with the quote leg but convert it, so it always bought. The
        // treasury is now a quote claimant even here - `wQuoteAll == t` - so the
        // crank buys only while the quote leg exceeds the treasury's 10% of
        // value, and sells the shortfall when it does not. On an all-burn launch
        // whose tax arrives overwhelmingly in the token, that is a sale on a
        // launch whose creator asked for no selling.
        //
        // WHAT BOUNDS IT is the reason this is acceptable rather than a defect:
        // the treasury can never want more than `t` of value, so a burn-only
        // launch can never sell more than 10% of what arrived, and it sells
        // nothing at all whenever the quote leg already covers the cut. The
        // alternative was not "no sale" - it was the same tokens sold later, off
        // chain, at a discretionary size nobody had bounded.
        assertEq(
            IERC20(L.token).balanceOf(treasury),
            0,
            "THE TREASURY WAS PAID IN THE LAUNCHED TOKEN on a 100% burn launch"
        );

        uint256 burned = IERC20(L.token).balanceOf(address(0xdEaD)) - deadBefore;

        // 🔴 MORE OF THE TOKEN LEG IS BURNED THAN BEFORE, NOT LESS, AND THE
        // ASSERTION IS THE ORIGINAL ONE RATHER THAN A WEAKENED VERSION.
        // The treasury no longer skims 10% of the token leg in kind, so the burn
        // starts from the WHOLE leg; the sale that funds the treasury's quote
        // takes back less than that skim did. Measured on this fixture: 6.4% of
        // the token leg sold, against the 10% the old design removed outright.
        assertGt(burned, tokenIn * 9 / 10, "the quote leg was not converted into a burn");

        // AND THE SALE IS BOUNDED. The treasury can never want more than `t` of
        // total value, and it already holds the whole quote leg here, so what it
        // can convert is bounded by `t` of the token leg. This is the assertion
        // that would fire if a future edit let a quote-only treasury sell into a
        // burn-only launch without limit.
        assertLe(
            tokenIn - burned,
            tokenIn / 10,
            "a burn-only launch sold more than the treasury's 10% ceiling"
        );
    }

    /// @notice ONE SWAP, NEVER TWO.
    function test_V3_oneCrankMakesAtMostOneNettingSwap() public {
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L = _launchWith(500, [uint16(4000), 3000, 2000, 1000], true);
        _prime(L);
        _tradeBothWays(L);

        vm.recordLogs();
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        Vm.Log[] memory logs = vm.getRecordedLogs();

        bytes32 sig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        uint256 n;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == L.splitter && logs[i].topics[0] == sig) n++;
        }
        assertEq(n, 1, "a crank made more than one netting swap");
    }

    /// @notice 🔴 THE PROOF: A HARD PRICE MOVE IMMEDIATELY BEFORE A CRANK CANNOT
    ///         MOVE VALUE BETWEEN BUCKETS.
    ///
    /// @dev 🔴 THIS TEST WAS REWRITTEN BECAUSE IT COULD NOT FAIL.
    ///      `AUDIT_V4_HOOKED_SPLIT_LOCKER.md` F-4 found two independent defects
    ///      in the version this replaces, and it was the test the previous
    ///      report leaned on as "THE PROOF":
    ///
    ///        (a) THE ALLOCATION WAS DEGENERATE. It ran `[5000, 5000, 0, 0]`
    ///            under `RewardMode.NONE`, so `wQuote == creatorBps` and
    ///            `wToken == burnBps` EXACTLY, each pot had exactly one
    ///            claimant, and `_shares(pot, w, 0, w)` returns `pot * w / w`.
    ///            The assertion `creatorGot == potQuote` was `pot == pot`, which
    ///            holds for ANY weight - including a wrong one.
    ///        (b) THE POT WAS RECONSTRUCTED FROM THE SPLITTER'S OWN EVENTS,
    ///            using the contract's own arithmetic re-implemented in the
    ///            test. So it compared payouts against numbers the contract
    ///            reported rather than against balances, and could not detect a
    ///            defect in `_net` - the one function the spot price enters, and
    ///            the one this test exists to clear. That is the C-2 rule
    ///            (a delta is an instruction, only a balance is a receipt)
    ///            broken inside a test.
    ///
    ///      WHAT IT DOES NOW. A NON-DEGENERATE allocation with a live tracker:
    ///      creator 3000, burn 2000, dividend 1500, liquidity 3500, so every pot
    ///      has several claimants and no division cancels. Every number is a
    ///      BALANCE DELTA. Two things are asserted, and they fail on different
    ///      errors:
    ///
    ///        1. THE RATIO, which tests the NUMERATORS. Creator and dividend are
    ///           both quote-side claimants at 3000 and 1500, so the creator must
    ///           receive EXACTLY twice the tracker, to the wei, clean AND
    ///           manipulated. A wrong bucket weight breaks this.
    ///        2. THE ABSOLUTE SHARE ON A CLEAN CRANK, which tests the
    ///           DENOMINATOR - the half a ratio cannot see, because `wQuote`
    ///           cancels out of it. The creator's realised quote must be
    ///           `creatorBps / BPS` of the post-treasury value the crank
    ///           processed, within the netting swap's own 1% pool fee.
    function test_V4_aHardPriceMoveBeforeACrankDoesNotMisallocate() public {
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 1500, 3500], true);
        _prime(L);
        _tradeBothWays(L);
        address tracker = ArgusV4LaunchToken(L.token).rewardTracker();
        assertTrue(tracker != address(0), "CONTROL: no tracker, so the dividend bucket is inert");

        // ---- CLEAN CRANK, from a snapshot, measured against balances --------
        uint256 snap = vm.snapshotState();
        (uint256 cleanCreator, uint256 cleanDiv) = _creatorAndDividend(L, tracker);
        assertGt(cleanCreator, 0, "CONTROL: the clean crank paid the creator nothing");
        // 1 - THE RATIO. 3000:1500 is exactly 2:1; the two truncating divisions
        //     share a denominator, so they cannot drift by more than a wei.
        assertApproxEqAbs(cleanCreator, cleanDiv * 2, 2, "clean: creator is not exactly 2x the dividend");
        vm.revertToState(snap);

        // 2 - THE ABSOLUTE SHARE, which the ratio cannot test. Measured against
        //     the value the crank actually processed, at ONE reference spot.
        _assertCreatorGetsItsWholeShareOfValue(L, tracker);
        vm.revertToState(snap);

        // ---- THE SAME CRANK, PRICE MOVED HARD IN THE SAME BLOCK -------------
        uint160 before = _spot(L);
        {
            bool z = _buyIsZeroForOne(L);
            HookedSwapper atk = _newSwapper(L, 250_000_000, 0);
            atk.swap(_key(L), z, -int256(200_000_000), _limit(z));
        }
        uint160 moved = _spot(L);
        assertGt(moved, before * 105 / 100, "CONTROL: the manipulation did not move the price 5%");

        (uint256 mCreator, uint256 mDiv) = _creatorAndDividend(L, tracker);
        // THE PROPERTY: the within-pot split is untouched by the manipulated
        // spot, because `_allocate` divides a balance that already exists.
        assertApproxEqAbs(mCreator, mDiv * 2, 2, "manipulated: creator is not exactly 2x the dividend");

        // CONTROL: the manipulation really did change something, or the two
        // assertions above are being made about a crank nothing happened to.
        assertTrue(mCreator != cleanCreator, "CONTROL FAILED: the manipulation changed nothing at all");

        // 🔴 AND THIS IS F-3: THE RATIO HELD AND THE ABSOLUTE AMOUNT DID NOT.
        //
        // ⚠️ THE NUMBER BELOW IS CONFOUNDED AND MUST NOT BE QUOTED AS F-3's
        // MAGNITUDE. This launch has `taxBps = 500`, so the attacker's own
        // displacing buy is TAXED and that tax arrives at the splitter as fresh
        // revenue before the crank - part of the shift is the pot growing, not
        // the conversion price moving. It is kept because it is the control for
        // the two ratio assertions above ("the manipulation changed something"),
        // which is all this test needs it for. The de-confounded curve - no tax,
        // a pot placed by hand, both directions - is `test_M8` in
        // `ReworkV4Splitter2Measure.t.sol`, and it is the one
        // `ARGUS_V4_HOOKED_SPLITTER_REWORK_2.md` §F-3 quotes. The audit's own
        // 35.0% figure is confounded the same way, for the same reason.
        emit log_named_uint("clean creator quote6      ", cleanCreator);
        emit log_named_uint("manipulated creator quote6", mCreator);
        emit log_named_uint(
            "creator shift, ppm (CONFOUNDED - see test_M8)",
            mCreator > cleanCreator
                ? (mCreator - cleanCreator) * 1_000_000 / cleanCreator
                : (cleanCreator - mCreator) * 1_000_000 / cleanCreator
        );
    }

    /// @dev One crank, and what the two quote-side named claimants received,
    ///      measured as BALANCE DELTAS and nothing else.
    function _creatorAndDividend(Launched memory L, address tracker)
        internal
        returns (uint256 creatorGot6, uint256 dividendGot6)
    {
        uint256 t0 = IERC20(ArgusUnits.USDC).balanceOf(tracker);
        creatorGot6 = _crankAndClaim6(L.splitter);
        dividendGot6 = IERC20(ArgusUnits.USDC).balanceOf(tracker) - t0;
    }

    /// @dev THE DENOMINATOR TEST. `wQuote` cancels out of any ratio between two
    ///      claimants of the same pot, so a ratio cannot see a wrong total
    ///      weight at all. This values BOTH legs the crank processed at one
    ///      reference spot and asserts the creator received `creatorBps / BPS`
    ///      of it, less the netting swap's own 1% pool fee.
    function _assertCreatorGetsItsWholeShareOfValue(Launched memory L, address tracker) internal {
        uint256 qIn = IERC20(ArgusUnits.USDC).balanceOf(L.splitter);
        uint256 tIn = IERC20(L.token).balanceOf(L.splitter);
        uint160 ref = _spot(L);
        uint256 valueIn = qIn + _valueOfToken(L, tIn, ref);

        (uint256 processedQ, uint256 processedT) =
            ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        uint256 got = _creatorClaimed6(L.splitter);

        // Against what was PROCESSED, not what arrived - the swap window can
        // scale a crank down and the creator's share is of the crank.
        uint256 valueProcessed = processedQ + _valueOfToken(L, processedT, ref);
        assertGt(valueProcessed, 0, "CONTROL: the crank processed nothing");
        assertLe(valueProcessed, valueIn + 1, "processed more value than arrived");

        // post-treasury, times creatorBps
        uint256 expected = valueProcessed * (10_000 - 1000) / 10_000 * 3000 / 10_000;
        emit log_named_uint("creator expected value6", expected);
        emit log_named_uint("creator realised value6", got);
        // 3% band: the netting swap pays this pool's own 1% fee on the leg it
        // converts, and the two legs are valued at one spot rather than at the
        // price each actually executed at.
        assertApproxEqRel(got, expected, 0.03e18, "the creator did not receive its share of VALUE");
    }

    /// @notice 🔴 THE CONTROL FOR V4, AND IT FIRES.
    ///
    /// @dev V4 on its own cannot distinguish "the allocation is immune to the
    ///      price" from "the manipulation was too small to move anything". This
    ///      runs the SAME launch and the SAME trades TWICE - once clean, once
    ///      manipulated - and asserts that the manipulation really did change
    ///      what a spot-derived allocation WOULD have paid, by a wide margin,
    ///      while the realised proportions in V4 held exactly.
    ///
    ///      The quantity compared is the one a naive design would have used: the
    ///      creator's share of TOTAL VALUE priced at the spot the crank saw.
    function test_V5_control_theManipulationReallyDoesMoveTheQUOTEDNumber() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(500, [uint16(5000), 5000, 0, 0], true);
        _prime(L);
        _tradeBothWays(L);

        uint256 tokenIn = IERC20(L.token).balanceOf(L.splitter);
        uint256 quoteIn = IERC20(ArgusUnits.USDC).balanceOf(L.splitter);

        uint160 clean = _spot(L);
        uint256 valueClean = quoteIn + _valueOfToken(L, tokenIn, clean);

        uint256 snap = vm.snapshotState();
        {
            bool z = _buyIsZeroForOne(L);
            HookedSwapper atk = _newSwapper(L, 250_000_000, 0);
            atk.swap(_key(L), z, -int256(200_000_000), _limit(z));
        }
        uint160 moved = _spot(L);
        uint256 valueMoved = quoteIn + _valueOfToken(L, tokenIn, moved);
        vm.revertToState(snap);

        emit log_named_uint("value at clean spot ", valueClean);
        emit log_named_uint("value at moved spot ", valueMoved);
        emit log_named_uint(
            "shift in ppm        ", (valueMoved - valueClean) * 1_000_000 / valueClean
        );

        // If a design had allocated off the quoted number, the creator's 50%
        // would have moved by this much. It is large, which is what makes V4's
        // exact-proportion result a measurement rather than a coincidence.
        assertGt(
            (valueMoved - valueClean) * 1_000_000 / valueClean,
            50_000,
            "CONTROL FAILED: the manipulation moved the quoted value by under 5%, so V4 proves nothing"
        );
    }

    /// @notice 🔴 THE NETTING SWAP IS TAX-NEUTRAL AT THE SPLITTER'S OWN BALANCE.
    ///
    /// @dev The splitter's swap runs this launch's own hook, which takes
    ///      `taxBps` of the unspecified leg - the OUTPUT, on an exact-input swap
    ///      - and `take`s it straight back to the splitter. So the delta v4
    ///      returns says `output - tax` and the BALANCE moves by `output`.
    ///
    ///      MEASURED AGAINST A STRANGER MAKING THE IDENTICAL SWAP FROM THE
    ///      IDENTICAL POOL STATE. The crank runs, its `Netted` event gives the
    ///      exact input it used, the fork state is reverted, and a swapper who is
    ///      NOT the tax recipient swaps that same amount. At 900 bps the splitter
    ///      must come out about 1/(1-0.09) = 9.9% ahead; at 0 bps the two must
    ///      agree, which is the control that says the gap is the tax and not a
    ///      difference between the two swappers.
    ///
    ///      🔴 THE FIRST VERSION OF THIS TEST WAS A DEAD INSTRUMENT AND ITS OWN
    ///      LOG SAID SO. It compared `amountOut * 1e18 / amountIn` across two
    ///      SEPARATE launches; on this pool that ratio is about 2.6, so integer
    ///      division reduced both runs to the literal `3` and the comparison was
    ///      between two identical constants. It passed, and it would have passed
    ///      with the property broken - the mutation harness is what said so. Two
    ///      separate launches were never comparable either: a 900 bps launch
    ///      earns nine times the revenue and therefore makes a bigger swap with
    ///      more slippage.
    function test_V6_theNettingSwapIsTaxNeutralAtThisAddress() public {
        (uint256 selfOut, uint256 strangerOut) = _selfVsStranger(900);
        emit log_named_uint("900 bps: splitter realised", selfOut);
        emit log_named_uint("900 bps: stranger realised", strangerOut);
        assertGt(strangerOut, 0, "the stranger's control swap returned nothing");
        assertGt(
            selfOut,
            strangerOut * 10_500 / 10_000,
            "the netting swap lost the tax instead of receiving it back"
        );

        // THE CONTROL, at zero tax: there is nothing to hand back, so the two
        // swappers must agree.
        (uint256 selfZero, uint256 strangerZero) = _selfVsStranger(0);
        emit log_named_uint("0 bps  : splitter realised", selfZero);
        emit log_named_uint("0 bps  : stranger realised", strangerZero);
        assertGt(strangerZero, 0, "CONTROL FAILED: no swap happened at zero tax");
        assertApproxEqRel(
            selfZero,
            strangerZero,
            1e15,
            "CONTROL FAILED: the two swappers differ at ZERO tax, so the gap above is not the tax"
        );
    }

    /// @dev One launch at `taxBps`. Runs the crank, reads the exact swap it made
    ///      off its own `Netted` event, reverts the fork state, and replays that
    ///      same swap from a plain swapper. Returns both realised outputs.
    function _selfVsStranger(uint16 taxBps)
        internal
        returns (uint256 selfOut, uint256 strangerOut)
    {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(taxBps, [uint16(10_000), 0, 0, 0], true);
        _prime(L);
        _tradeBothWays(L);
        // At zero tax the only revenue is the LP fee, so it has to be harvested.
        if (taxBps == 0) ArgusV4HookedLocker(L.locker).collect();

        uint256 snap = vm.snapshotState();
        vm.recordLogs();
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        bool netted;
        bool selling;
        uint256 amountIn;
        (netted, selling, amountIn, selfOut) = _readNetted(vm.getRecordedLogs(), L.splitter);
        assertTrue(netted && amountIn != 0, "no netting swap to measure");
        vm.revertToState(snap);

        strangerOut = _strangerSwap(L, selling, amountIn);
    }

    /// @dev Split out for the 0.8.24 stack limit.
    function _strangerSwap(Launched memory L, bool selling, uint256 amountIn)
        internal
        returns (uint256)
    {
        bool z = selling ? !_buyIsZeroForOne(L) : _buyIsZeroForOne(L);
        address outAsset = selling ? ArgusUnits.USDC : L.token;
        HookedSwapper s = _newSwapper(L, selling ? 0 : amountIn, selling ? amountIn : 0);
        uint256 before = IERC20(outAsset).balanceOf(address(s));
        s.swap(_key(L), z, -int256(amountIn), _limit(z));
        return IERC20(outAsset).balanceOf(address(s)) - before;
    }

    /// @notice 🔴 THE SANDWICH CAP BINDS, CARRIES, AND IS SHARED BY EVERY CALL
    ///         IN A BLOCK.
    ///
    /// @dev Three properties in one test, because they are one mechanism:
    ///
    ///        1. IT BINDS on a real crank at this fixture's revenue-to-depth
    ///           ratio - the token leg alone is 6,944 ppm of the token-side depth
    ///           against a 5,000 ppm budget - so this is not a branch reached
    ///           only by a contrived input.
    ///        2. WHAT IS NOT PROCESSED IS CARRIED, not lost: the crank reports it
    ///           and the next block's crank picks it up as ordinary revenue.
    ///        3. THE BUDGET IS PER WINDOW, NOT PER CALL AND NOT PER BLOCK. A
    ///           second crank in the SAME block finds the budget spent and does
    ///           no further swap - which is the difference from a per-call cap,
    ///           where a displaced price is drained by calling repeatedly - AND
    ///           so does a crank in the NEXT block, which is the difference from
    ///           the per-block cap this test used to pin.
    ///
    ///      🔴 THE LAST CLAUSE INVERTED WITH THE F-2 FIX, DELIBERATELY. It read:
    ///
    ///          vm.roll(block.number + 1);
    ///          assertEq(sp.swapBudgetRemainingPpm(), 5_000, "the budget did not refill on a new block");
    ///
    ///      i.e. it PINNED the refill that `AUDIT_V4_HOOKED_SPLIT_LOCKER.md` F-2
    ///      showed is the defect: a budget that refills every block does not
    ///      bound cumulative volume against one displacement, which is the only
    ///      axis the multi-block campaign rides. The budget now refills once per
    ///      {ArgusV4HookedSplitter-SWAP_WINDOW_BLOCKS}, and both halves of that
    ///      are asserted below - it does NOT refill at block+1, and it DOES at
    ///      block+8. Asserting only the second half would pass on the old
    ///      per-block code.
    function test_V7_theSwapCapBindsCarriesAndIsSpentPerWindowNotPerBlock() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(500, [uint16(10_000), 0, 0, 0], true);
        _prime(L);
        _tradeBothWays(L);

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        uint256 quoteIn = IERC20(ArgusUnits.USDC).balanceOf(L.splitter);
        assertEq(sp.swapBudgetRemainingPpm(), 5_000, "the budget did not start full");

        vm.recordLogs();
        (uint256 q1,) = sp.distribute();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        (uint256 carriedQ,) = _carried(logs, L.splitter);

        // 1 - IT BOUND.
        assertLt(q1, quoteIn, "the cap did not bind on a crank that should have hit it");
        assertEq(sp.swapBudgetRemainingPpm(), 0, "the budget was not spent");
        (,,,, bool capped) = _nettedFull(logs, L.splitter);
        assertTrue(capped, "the crank did not report that it had been capped");

        // 2 - AND IT CARRIED, exactly what was not processed.
        assertEq(carriedQ, quoteIn - q1, "the carried amount does not reconcile");

        // 3 - A SECOND CRANK IN THE SAME BLOCK GETS NO FURTHER SWAP.
        vm.recordLogs();
        sp.distribute();
        (bool nettedAgain,,,) = _readNetted(vm.getRecordedLogs(), L.splitter);
        assertFalse(nettedAgain, "a second crank in the same block swapped again");

        // 4 - AND NEITHER DOES THE NEXT BLOCK. This is the F-2 bound: the
        //     window is anchored on the SPEND, so an attacker who displaced the
        //     price cannot collect a second capped fill by simply waiting one
        //     block. Without this the whole multi-block campaign is available.
        vm.roll(block.number + 1);
        assertEq(sp.swapBudgetRemainingPpm(), 0, "the budget refilled after ONE block");
        vm.recordLogs();
        sp.distribute();
        (bool nettedNextBlock,,,) = _readNetted(vm.getRecordedLogs(), L.splitter);
        assertFalse(nettedNextBlock, "a crank one block later swapped again");

        // 5 - IT REFILLS WHEN THE WINDOW ROLLS, AND THE CARRIED REVENUE IS
        //     PROCESSED. The window is anchored on the spend in the block the
        //     crank at the top of this test ran in, so rolling to that block
        //     plus the window length is the first block that may swap again.
        (uint64 openedAt,) = sp.swapWindow();
        vm.roll(uint256(openedAt) + 8);
        assertEq(sp.swapBudgetRemainingPpm(), 5_000, "the budget did not refill when the window rolled");
        vm.recordLogs();
        (uint256 q2,) = sp.distribute();
        (bool nettedNext,,,) = _readNetted(vm.getRecordedLogs(), L.splitter);
        assertTrue(nettedNext, "the crank after the window rolled did not net");
        assertGt(q2, 0, "the carried revenue was never processed");
    }

    /// @notice CAPPING SCALES THE WHOLE CRANK, so every proportion stays exact.
    /// @dev Capping the SWAP alone would skew the two pots against each other by
    ///      an amount nothing bounds. The two legs must be scaled by the same
    ///      factor, and the treasury's in-kind 10% of the SCALED arrivals is the
    ///      cheapest place to observe it.
    function test_V8_aCappedCrankScalesBothLegsByTheSameFactor() public {
        // 🔴 A TOKEN-SIDE CLAIMANT, AND THE REASON IS THAT THE OLD ALLOCATION
        // MADE THIS TEST BLIND. It ran `[10000, 0, 0, 0]`, where `wToken == 0` -
        // so `_carryUnclaimedLeg` (the F-1 fix) rewrites the token leg to
        // exactly what the swap engaged, whatever the cap scaled it to. The
        // reported token leg came out right even when the cap had scaled only
        // ONE leg, and mutant `MS10` - "the cap scales one leg instead of both"
        // - SURVIVED. A 1000 bps burn bucket gives the token pot a claimant, so
        // nothing repairs that leg and the skew is observable again; the split
        // stays lopsided so the netting swap is still large enough for the cap
        // to bind, which the control below checks rather than assumes.
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(500, [uint16(9000), 1000, 0, 0], true);
        _prime(L);
        _tradeBothWays(L);

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        uint256 quoteIn = IERC20(ArgusUnits.USDC).balanceOf(L.splitter);
        uint256 tokenIn = IERC20(L.token).balanceOf(L.splitter);

        (uint256 q, uint256 t) = sp.distribute();
        assertLt(q, quoteIn, "CONTROL: the cap did not bind, so this test measures nothing");

        // Same factor on both legs, to within one part in 1e6 of integer
        // rounding on two independent `mulDiv`s.
        uint256 fq = q * 1_000_000 / quoteIn;
        uint256 ft = t * 1_000_000 / tokenIn;
        emit log_named_uint("quote leg scaled to ppm", fq);
        emit log_named_uint("token leg scaled to ppm", ft);
        assertApproxEqAbs(fq, ft, 2, "the cap scaled the two legs by different factors");
    }

    /*//////////////////////////////////////////////////////////////
                            HELPERS
    //////////////////////////////////////////////////////////////*/

    function _carried(Vm.Log[] memory logs, address splitter)
        internal
        pure
        returns (uint256 cq, uint256 ct)
    {
        bytes32 sig = keccak256("Distributed(uint256,uint256,uint256,uint256)");
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != splitter || logs[i].topics[0] != sig) continue;
            (,, cq, ct) = abi.decode(logs[i].data, (uint256, uint256, uint256, uint256));
        }
    }

    /// @dev Reconstruct the two realised pots from the crank's own logs, so the
    ///      assertion compares against what the contract MEASURED rather than
    ///      against a number the test recomputed. `Distributed` carries the
    ///      processed arrivals; the treasury takes `treasuryBps` in kind; the
    ///      netting swap moves the rest.
    function _potsFrom(Vm.Log[] memory logs, Launched memory L)
        internal
        pure
        returns (uint256 potQuote, uint256 potToken)
    {
        bytes32 dSig = keccak256("Distributed(uint256,uint256,uint256,uint256)");
        uint256 q;
        uint256 t;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != L.splitter || logs[i].topics[0] != dSig) continue;
            (q, t,,) = abi.decode(logs[i].data, (uint256, uint256, uint256, uint256));
        }
        potQuote = q - q * TREASURY_BPS / 10_000;
        potToken = t - t * TREASURY_BPS / 10_000;

        (bool found, bool selling, uint256 amountIn, uint256 amountOut) =
            _readNetted(logs, L.splitter);
        if (!found) return (potQuote, potToken);
        if (selling) {
            potToken -= amountIn;
            potQuote += amountOut;
        } else {
            potQuote -= amountIn;
            potToken += amountOut;
        }
    }

    function _valueOfToken(Launched memory L, uint256 amount18, uint160 sqrtP)
        internal
        pure
        returns (uint256)
    {
        return L.tokenIsToken0
            ? ArgusV4Liquidity.valueIn1(amount18, sqrtP)
            : ArgusV4Liquidity.valueIn0(amount18, sqrtP);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    Q - THE LIQUIDITY BUCKET AS PRINCIPAL, AND THE RECURSION THAT IS GONE

    The bucket used to be paid by `PoolManager.donate`, which credits FEE
    GROWTH - so the locked position harvested it back, a `(1-t)*L` fraction
    returned to the splitter, and the treasury's EFFECTIVE cut became
    `t / (1 - (1-t)L)`, reaching 100% at a 100% liquidity allocation. It was
    measured at exactly 0.900 per pass and referred to the client, who ruled:
    add it to the locked position as PRINCIPAL.

    Q1 shows the principal really lands. Q2 is the measurement the ruling has
    to be judged on: the re-arrival ratio, at every allocation.
//////////////////////////////////////////////////////////////////////////*/
contract HookedLiquidityBucketTest is HookedLineBase {
    function setUp() public {
        _fork();
    }

    function _prime(Launched memory L) internal {
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 400_000_000, 0);
        s.swap(_key(L), z, -int256(300_000_000), _limit(z));
    }

    function _trade(Launched memory L) internal {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 60_000_000, 0);
        s.swap(k, z, -int256(50_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(k, !z, -int256(bal / 3), _limit(!z));
    }

    function _liq(Launched memory L) internal view returns (uint128) {
        return IPositionManagerMin(ArcV4.POSITION_MANAGER).getPositionLiquidity(L.positionId);
    }

    /// @notice THE PRINCIPAL REALLY LANDS IN THE LOCKED POSITION, and the NFT
    ///         does not move.
    function test_Q1_theLiquidityBucketBecomesPrincipalInTheLockedPosition() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(500, [uint16(2000), 0, 0, 8000], true);
        _prime(L);
        _trade(L);

        uint128 before = _liq(L);
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        vm.recordLogs();
        sp.distribute();
        Vm.Log[] memory logs = vm.getRecordedLogs();

        uint128 aft = _liq(L);
        emit log_named_uint("position liquidity before", before);
        emit log_named_uint("position liquidity after ", aft);
        assertGt(aft, before, "the liquidity bucket did not become principal");
        assertEq(
            IPositionManagerMin(ArcV4.POSITION_MANAGER).ownerOf(L.positionId),
            L.locker,
            "the NFT moved"
        );

        bytes32 sig = keccak256("PrincipalAdded(uint128,uint128,uint256,uint256)");
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == L.locker && logs[i].topics[0] == sig) found = true;
        }
        assertTrue(found, "the locker did not report a principal add");
    }

    /// @notice 🔴 THE MEASUREMENT THE CLIENT'S RULING TURNS ON: what fraction of
    ///         a crank's revenue comes BACK to be split again, at each liquidity
    ///         allocation.
    ///
    /// @dev Under the donate design this ratio was `(1-t)*L` - measured at
    ///      exactly 0.900 for `t=10%`, `L=100%`, six figures - and the treasury's
    ///      effective cut diverged to 100%. Here nothing that enters the
    ///      liquidity bucket ever returns, so what is left is the netting swap's
    ///      own 1% pool fee, which is a cost of the currency model rather than a
    ///      recursion in the allocation. The table is PRINTED; the assertion is
    ///      the one that separates the two designs.
    function test_Q2_theLiquidityRecursionIsGoneAtEveryAllocation() public {
        uint16[5] memory allocs = [uint16(0), 2500, 5000, 7500, 10_000];
        emit log_string("liqBps  gen1Value  gen2Value  ratio(ppm)  treasuryValue  cut(ppm)");
        for (uint256 i; i < allocs.length; ++i) {
            _oneAllocation(allocs[i]);
        }
    }

    /// @dev Split out for the 0.8.24 stack limit. One launch, one revenue event,
    ///      then cranks with NOTHING TRADED in between - so anything that arrives
    ///      after the first GENERATION came back from the split itself.
    ///
    ///      🔴 "GENERATION", NOT "PASS", AND THE DISTINCTION IS AN INSTRUMENT
    ///      CORRECTION THIS RUN MADE ON ITSELF. The first version measured
    ///      `pass2 / pass1` and read 188,299 ppm - which looked like recirculation
    ///      and was not: the per-block swap cap had bound, so pass 1 processed
    ///      80% of the arrivals and pass 2 processed the CARRIED remainder of the
    ///      same money. Carry-forward and recirculation are opposite things and
    ///      the ratio could not tell them apart. The loop below drains the carry
    ///      first, using the crank's own `Distributed` event, and only then takes
    ///      the ratio.

    /// @dev Everything sitting at the splitter that is NOT already owed to
    ///      somebody, valued in quote units. This is the crank's own definition
    ///      of an arrival (`balance - accounted`), read from outside.
    function _unaccountedValue(Launched memory L, ArgusV4HookedSplitter sp)
        internal
        view
        returns (uint256)
    {
        uint256 q = IERC20(ArgusUnits.USDC).balanceOf(L.splitter) - sp.accountedQuote6();
        uint256 t = IERC20(L.token).balanceOf(L.splitter) - sp.accountedToken18();
        return q + _valueOf(L, t);
    }

    function _oneAllocation(uint16 liqBps) internal {
        _setMode(RewardMode.NONE, 0);
        uint16 creatorBps = 10_000 - liqBps;
        Launched memory L = _launchWith(500, [creatorBps, 0, 0, liqBps], true);
        _prime(L);
        _trade(L);

        // 🔴 HARVEST FIRST, SO EVERY ALLOCATION IS MEASURED THE SAME WAY. The
        // priming trades accrue LP fees to the locked position, and a launch
        // with a liquidity bucket harvests them as a side effect of its principal
        // add while a launch with `liqBps = 0` never does. Without this line the
        // ratio reads 188,299 ppm at a 25% allocation and 0 at 0% - and neither
        // number is recirculation. It is the SECOND instrument defect this test
        // found in itself.
        ArgusV4HookedLocker(L.locker).collect();

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        uint256 treasuryStart = treasury.balance;
        uint256 treasuryTokenStart = IERC20(L.token).balanceOf(treasury);

        // GENERATION 1: crank until the swap cap has stopped carrying.
        uint256 gen1;
        bool drained;
        for (uint256 p; p < 12; ++p) {
            // 🔴 A WINDOW, NOT A BLOCK. The swap budget is cumulative over
            // `SWAP_WINDOW_BLOCKS` (the F-2 bound), so rolling one block does
            // not refill it and a carried backlog would never drain inside this
            // loop - which is a property of the instrument, not of recursion.
            vm.roll(block.number + 8);
            vm.recordLogs();
            (uint256 q, uint256 t) = sp.distribute();
            (uint256 cq, uint256 ct) = _carriedFrom(vm.getRecordedLogs(), L.splitter);
            gen1 += q + _valueOf(L, t);
            // 🔴 TWO WAYS TO BE DONE, AND THE SECOND IS NEW. Either the carry
            // emptied, or the crank has nothing left it CAN process: a launch
            // with `wToken == 0` carries an unsellable token residue on every
            // crank by design (`_carryUnclaimedLeg`), so "carry == 0" alone is a
            // condition that allocation can never reach. A crank that processed
            // nothing on a fresh budget is quiescent whether or not dust is
            // still carried.
            if ((cq == 0 && ct == 0) || (q == 0 && t == 0)) {
                drained = true;
                break;
            }
        }
        // A POSITIVE CONTROL ON THE INSTRUMENT. If the carry never drained, the
        // ratio below is measuring the cap and not the recursion, which is
        // exactly the defect this loop was written to fix.
        assertTrue(drained, "the carry never drained, so the ratio would measure the cap");

        // GENERATION 2: nothing has traded, so whatever arrives now came back
        // from generation 1 itself - which on this design is the netting swap's
        // own 1% pool fee, credited to the locked position and harvested here.
        //
        // 🔴 MEASURED AS WHAT THE HARVEST BROUGHT IN, NOT AS WHAT A CRANK
        // PROCESSED, AND THAT IS AN INSTRUMENT CORRECTION - THE THIRD THIS TEST
        // HAS MADE ON ITSELF. It read:
        //
        //     vm.roll(block.number + 8); // a fresh swap-budget window
        //     ArgusV4HookedLocker(L.locker).collect();
        //     (uint256 q2, uint256 t2) = sp.distribute();
        //     uint256 gen2 = q2 + _valueOf(L, t2);
        //
        // A crank processes whatever is UNACCOUNTED, which is generation 2's
        // arrival PLUS anything generation 1 left carried. So the numerator
        // silently included generation-1 principal, and the ratio could not
        // tell recursion from carry-forward - the exact confusion this test's
        // own header records having had once, surviving in the other half of
        // the fraction. It stayed hidden because the `vm.roll(+8)` above
        // usually refilled the budget enough to drain the carry first; a round
        // that removed the timed refill made it visible at once, at 39,144 ppm
        // against a 10,000 ppm bar.
        //
        // The arrival is the honest numerator on any budget design, and it
        // removes the swap cap from the measurement rather than arranging for
        // it not to bind. `tools/hooked-splitter/prove-q2-numerator.sh` shows
        // the verdict unchanged.
        vm.roll(block.number + 8);
        uint256 beforeHarvest = _unaccountedValue(L, sp);
        ArgusV4HookedLocker(L.locker).collect();
        uint256 gen2 = _unaccountedValue(L, sp) - beforeHarvest;

        uint256 treasuryTook = (treasury.balance - treasuryStart) / ArgusUnits.SCALE
            + _valueOf(L, IERC20(L.token).balanceOf(treasury) - treasuryTokenStart);
        emit log_named_string(
            string.concat("  liqBps ", vm.toString(liqBps)),
            string.concat(
                "gen1 ",
                vm.toString(gen1),
                "  gen2 ",
                vm.toString(gen2),
                "  ratio ppm ",
                vm.toString(gen1 == 0 ? 0 : gen2 * 1_000_000 / gen1),
                "  treasury ",
                vm.toString(treasuryTook),
                "  cut ppm ",
                vm.toString(gen1 == 0 ? 0 : treasuryTook * 1_000_000 / gen1)
            )
        );

        // 🔴 THE TWO ASSERTIONS THAT SEPARATE THE DESIGNS, AND THE SECOND IS
        // THE ONE THE CLIENT ASKED FOR.
        //
        // Under `donate` the next generation was `(1-t)*L` of the previous one -
        // 900,000 ppm at a 100% liquidity allocation, 0.900 to six figures at
        // every pass after it - and the treasury's effective cut was
        // `t / (1 - (1-t)L)`, which is 100% at L = 100%.
        //
        // Principal is never harvested, so the liquidity recursion does not
        // exist. What remains is the NETTING SWAP's own 1% pool fee, credited to
        // the locked position and harvested back - and it runs the OTHER WAY,
        // shrinking as the liquidity allocation RISES, because a liquidity-heavy
        // allocation wants both legs in roughly the mix they arrive in and
        // therefore needs a smaller swap.
        //
        // 1% is a bound with a factor of ten of room against the measured
        // 0.07%-0.74%, and it is 90x below the donate design's value at the
        // allocation where that design was worst.
        if (gen1 != 0) {
            assertLt(
                gen2 * 1_000_000 / gen1,
                10_000,
                "revenue is recirculating at more than 1% per generation"
            );
            // 10.0% +/- 0.1 percentage points, at EVERY allocation. Not "exactly
            // 10.00%" - that would be false, and the residual above is exactly
            // why. Asserted as a band, with the band's width chosen from the
            // mechanism rather than from the observed numbers.
            uint256 cutPpm = treasuryTook * 1_000_000 / gen1;
            assertGe(cutPpm, 99_000, "the effective treasury cut fell below 9.9%");
            assertLe(cutPpm, 101_000, "the effective treasury cut exceeded 10.1%");
        }
    }

    function _carriedFrom(Vm.Log[] memory logs, address splitter)
        internal
        pure
        returns (uint256 cq, uint256 ct)
    {
        bytes32 sig = keccak256("Distributed(uint256,uint256,uint256,uint256)");
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != splitter || logs[i].topics[0] != sig) continue;
            (,, cq, ct) = abi.decode(logs[i].data, (uint256, uint256, uint256, uint256));
        }
    }

    function _valueOf(Launched memory L, uint256 amount18) internal view returns (uint256) {
        if (amount18 == 0) return 0;
        (uint160 sp,,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(_poolId(L));
        return L.tokenIsToken0
            ? ArgusV4Liquidity.valueIn1(amount18, sp)
            : ArgusV4Liquidity.valueIn0(amount18, sp);
    }

    /// @notice 🔴 EVERY UNIT THAT ARRIVES IS TAXED EXACTLY 10.00%, at every
    ///         liquidity allocation including 0% and 100%.
    ///
    /// @dev The recursion question and the cut question are DIFFERENT questions
    ///      and the previous design confused them. This one is exact and is
    ///      asserted to the wei on both legs: the treasury's share is taken in
    ///      kind, off the top, before a price is used for anything.
    function test_Q3_theTreasuryCutIsTenPercentOfVALUEAndAllQuoteAtEveryAllocation() public {
        uint16[3] memory allocs = [uint16(0), 5000, 10_000];
        for (uint256 i; i < allocs.length; ++i) {
            _cutAt(allocs[i]);
        }
    }

    function _cutAt(uint16 liqBps) internal {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(500, [uint16(10_000 - liqBps), 0, 0, liqBps], true);
        _prime(L);
        _trade(L);

        uint256 tQuoteBefore = treasury.balance;
        uint256 tTokenBefore = IERC20(L.token).balanceOf(treasury);

        // 🔴 AGAINST WHAT WAS PROCESSED, NOT WHAT ARRIVED. The per-block swap cap
        // can scale a crank down - it does at this fixture's revenue-to-depth
        // ratio - and the treasury's cut is 10% of the crank, not of an amount
        // the crank deliberately left for later. Asserting against the arrivals
        // is how the first version of this test read 62,823 against 78,535 and
        // called a correct cap a broken cut.
        (uint256 processedQuote, uint256 processedToken) =
            ArgusV4HookedSplitter(payable(L.splitter)).distribute();

        // 🔴 TEN PERCENT OF THE PROCESSED VALUE, ALL OF IT IN QUOTE.
        //
        // The token half of the assertion is now `== 0` rather than `== 10%`,
        // and that is the entire point of the change: at NO allocation, in NO
        // price regime, is the treasury handed the launched token.
        assertEq(
            IERC20(L.token).balanceOf(treasury) - tTokenBefore,
            0,
            "THE TREASURY WAS PAID IN THE LAUNCHED TOKEN"
        );

        uint256 processedValue = processedQuote + _valueOf(L, processedToken);
        uint256 tookQuote = (treasury.balance - tQuoteBefore) / ArgusUnits.SCALE;
        assertApproxEqRel(
            tookQuote,
            processedValue / 10,
            TREASURY_CUT_TOLERANCE,
            "the treasury's quote cut is not 10% of the processed value"
        );
    }

    /// @notice AN UNUSED RESIDUE IS PARKED AS PRINCIPAL, NEVER RE-SPLIT.
    /// @dev This is the mechanism that keeps the cut at exactly 10.00%: if the
    ///      residue re-entered the revenue stream it would be taxed a second
    ///      time and the effective cut would drift with the allocation - which is
    ///      the defect this rework exists to remove.
    function test_Q4_anUnusedPrincipalResidueIsParkedAndRetried() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(500, [uint16(0), 0, 0, 10_000], true);
        _prime(L);
        _trade(L);

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        sp.distribute();

        uint256 pq = sp.pendingPrincipalQuote6();
        uint256 pt = sp.pendingPrincipalToken18();
        emit log_named_uint("parked principal quote6 ", pq);
        emit log_named_uint("parked principal token18", pt);

        // THERE REALLY IS A RESIDUE HERE, and asserting it is what makes the two
        // assertions below mean something. `liquidityForAmounts` takes the
        // MINIMUM of the two sides, so one side is consumed exactly and the
        // other is left over by the ratio error; at a 100% liquidity allocation
        // against a real price that is never zero. A run where it were zero
        // would pass the accounting assertions vacuously.
        assertGt(pq + pt, 0, "the residue was not parked, so this test measures nothing");

        // Whatever is parked is ALSO accounted, so a later crank cannot mistake
        // it for new revenue - which is the mechanism that keeps the effective
        // treasury cut off the allocation. Re-splitting it would tax it twice.
        assertGe(sp.accountedQuote6(), pq, "parked principal is not accounted");
        assertGe(sp.accountedToken18(), pt, "parked principal is not accounted");

        // And a retry does not revert.
        sp.distribute();
    }
}

interface IPositionManagerMin {
    function getPositionLiquidity(uint256 tokenId) external view returns (uint128);
    function ownerOf(uint256 tokenId) external view returns (address);
}

/*//////////////////////////////////////////////////////////////////////////
        B - THE BOND MILESTONE: LATCHED IN THE HOOK, ON THE SWAP THAT CROSSES

    TWO GUARANTEES ARE UNDER TEST HERE AND THEY ARE DIFFERENT CLAIMS.

      NEVER UN-BONDS.   Once latched the flag is never cleared. `test_B6` sells
                        the price back below the milestone and asserts it holds.

      NEVER MISSES.     A crossing that begins AND ENDS INSIDE ONE BLOCK is
                        still recorded. `test_B5` is that test, and it is the
                        one a crank-based design cannot pass: it buys through
                        the target and sells back out in the same block, with no
                        crank anywhere, and the flag is set at the end of it.

    WHAT IS BEING TESTED IS A SIGNAL, NOT A MIGRATION. Nothing below asserts
    liquidity moved, because nothing moves: the position is locked, the pool has
    been the venue since the launch block, and the latch is one bit and one log.

    🔴 EVERY REFUSAL CARRIES ITS CONTROL IN THE SAME TEST, per
    `test_E1_taxCeilingIsExactlyOneThousand`, and every directional claim is
    made in BOTH orientations - two Arc pools in five sort the token as
    currency1, where a higher valuation is a LOWER tick.
//////////////////////////////////////////////////////////////////////////*/
contract HookedBondTest is HookedLineBase {
    event Bonded(bytes32 indexed poolId, int24 tick);

    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    // ------------------------------------------------------------- helpers --

    /// @dev The milestone as the PORTAL recorded it: word 9 of `launches`.
    function _portalBondTick(Launched memory L) internal view returns (int24 t) {
        (,,,,,,,,, t) = portal.launches(L.token);
    }

    function _tickNow(Launched memory L) internal view returns (int24 tick) {
        (, tick,,) = SV.getSlot0(_poolId(L));
    }

    /// @notice Buy until the price sits exactly ON the bond tick, either way up.
    ///
    /// @dev THE PRICE LIMIT IS THE INSTRUMENT, NOT THE INPUT SIZE. An exact-in
    ///      swap with an oversized input and `sqrtPriceLimitX96` at the bond
    ///      tick's own sqrt price stops AT that price and leaves the rest
    ///      unconsumed, so the pool lands on `tickBond` EXACTLY - which is what
    ///      makes `>=` distinguishable from `>`. Sizing measured, not guessed:
    ///      $2,500 to $100,000 against this curve takes about $13,300, so most
    ///      of the 50,000e6 funded here is never spent.
    ///
    ///      ORIENTATION-AGNOSTIC AND NOT BY LUCK: a buy is `!tokenIsToken0` in
    ///      `zeroForOne` terms, so it walks the tick UP for a currency0 token and
    ///      DOWN for a currency1 one - and the milestone sits above the start in
    ///      the first case and below it in the second. A hook that put the
    ///      milestone on the wrong side would make this helper walk away from it.
    function _buyToTheBondTick(Launched memory L) internal returns (HookedSwapper s) {
        s = _newSwapper(L, 50_000_000_000, 0);
        bool z4o = _buyIsZeroForOne(L);
        vm.prank(address(s));
        s.swap(_key(L), z4o, -int256(uint256(50_000_000_000)), TickMath.getSqrtRatioAtTick(_portalBondTick(L)));
    }

    // ---------------------------------------------------------------- tests --

    /// @notice B1. A FRESH LAUNCH IS NOT BONDED, THE HOOK AGREES WITH THE PORTAL
    ///         ABOUT THE MILESTONE, AND IT SITS ON THE CORRECT SIDE - BOTH WAYS.
    ///
    /// @dev 🔴 THE TEST THE DIRECTION BUG WOULD FAIL. The hook decides which way
    ///      a crossing runs from `quoteIsToken0`, which it learned from the bound
    ///      key. Hard-code that direction and three-fifths of launches bond in
    ///      their own block while the other two-fifths never bond at all. The
    ///      `assertFalse` below is made on BOTH pairs so a one-sided fix cannot
    ///      pass it.
    ///
    ///      IT ALSO PINS THE ONE DUPLICATED NUMBER IN THIS DESIGN. `tickBond`
    ///      lives on the Portal (for readers) and on the hook (for the latch).
    ///      They cannot drift - the Portal computes it once and hands it over in
    ///      the same transaction - and this asserts it rather than trusting it.
    function test_B1_aFreshLaunchIsUnbondedAndTheMilestoneIsOnTheRightSide() public {
        _assertFreshLaunch(true);
        _assertFreshLaunch(false);
    }

    function _assertFreshLaunch(bool tokenIs0) private {
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 0, 5000], tokenIs0);
        ArgusV4TaxHook h = ArgusV4TaxHook(L.hook);

        assertTrue(h.bondBound(), "the Portal did not bind the milestone into the hook");
        assertEq(h.bondTick(), _portalBondTick(L), "the hook and the Portal disagree about the milestone");

        // A higher VALUATION is a higher tick for a currency0 token and a lower
        // one for a currency1 token.
        if (tokenIs0) {
            assertGt(h.bondTick(), L.tickStart, "tickBond must sit above tickStart when the token is currency0");
        } else {
            assertLt(h.bondTick(), L.tickStart, "tickBond must sit below tickStart when the token is currency1");
        }

        assertEq(_tickNow(L), L.tickStart, "fixture: the pool did not open at tickStart");
        assertFalse(h.bonded(), "a launch is born bonded");

        // 🔴 AND NOW A REAL SWAP, BECAUSE WITHOUT ONE THIS TEST ASSERTS NOTHING.
        // The latch lives in `afterSwap`, so a launch that has never traded is
        // unbonded whatever the hook believes about direction - the mutation
        // harness caught exactly that: MN3 (the orientation dropped from the
        // latch) SURVIVED the first version of this test.
        //
        // One spacing TOWARD the milestone, which is upward for a currency0
        // token and downward for a currency1 one, and the milestone is about
        // 36,900 ticks away - so this cannot reach it in either pair. A hook
        // comparing `nowTick >= bondTick` without asking the orientation bonds
        // the reversed pair right here, because its opening tick is already
        // above a milestone that sits BELOW it.
        int24 stopShort = tokenIs0 ? L.tickStart + 200 : L.tickStart - 200;
        HookedSwapper s = _newSwapper(L, 5_000_000, 0);
        bool z4o = _buyIsZeroForOne(L);
        vm.prank(address(s));
        s.swap(_key(L), z4o, -int256(uint256(5_000_000)), TickMath.getSqrtRatioAtTick(stopShort));

        assertTrue(_tickNow(L) != L.tickStart, "fixture: the swap did not move the price at all");
        assertFalse(h.bonded(), "a swap nowhere near the milestone bonded the launch");
    }

    /// @notice B2. THE SLOT AND THE SIGN THE WHOLE LATCH RESTS ON.
    ///
    /// @dev 🔴 THE HOOK LEARNS THE PRICE BY READING THE POOL MANAGER'S RAW
    ///      STORAGE, AND BOTH HALVES OF THAT READ FAIL SILENTLY. `_pools` is slot
    ///      6 and the tick is the 24 bits above `sqrtPriceX96`. A wrong slot
    ///      reads zero; a wrong sign cast turns -399,112 into 16,378,104. Neither
    ///      reverts, neither logs, and both produce a hook that mis-bonds every
    ///      launch it ever serves.
    ///
    ///      THIS PINS THE ARITHMETIC AGAINST AN INDEPENDENT IMPLEMENTATION -
    ///      `StateView.getSlot0`, a different contract by different authors - at
    ///      a REAL NEGATIVE TICK on a live pool, which is the case a positive-only
    ///      test would miss entirely.
    ///
    ///      🔴 AND THE HOOK'S OWN USE OF IT IS PINNED BY BEHAVIOUR, not by this
    ///      test, because `_poolTick` is `private` and the hook cannot be
    ///      subclassed for a harness - its constructor asserts its own CREATE2
    ///      address carries the 0x2044 mask, so an arbitrarily-placed subclass
    ///      cannot be deployed at all. The two defects are caught anyway, each by
    ///      a different test, and it is worth saying which:
    ///
    ///        WRONG SLOT -> every read is 0, so nothing ever crosses.
    ///                      `test_B7`'s control goes red.
    ///        WRONG SIGN -> -399,112 reads as 16,378,104, which is above every
    ///                      milestone, so the FIRST swap of every launch bonds.
    ///                      `test_B1` goes red.
    function test_B2_theExtsloadSlotAndSignAgreeWithStateView() public {
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 0, 5000], true);
        bytes32 id = _poolId(L);

        (, int24 fromStateView,,) = SV.getSlot0(id);
        assertLt(fromStateView, int24(0), "fixture: this pool should sit at a large NEGATIVE tick");
        assertEq(_tickByExtsload(id), fromStateView, "slot 6 / sign cast disagrees with StateView");

        // Again after a real swap has moved the price, so this is not one point.
        _buyToTheBondTick(L);
        (, fromStateView,,) = SV.getSlot0(id);
        assertEq(_tickByExtsload(id), fromStateView, "the two readers diverge once the price moves");
    }

    /// @dev The same read `ArgusV4TaxHook._poolTick` performs, spelled out here so
    ///      the constant and the cast are asserted rather than assumed.
    function _tickByExtsload(bytes32 id) private view returns (int24) {
        (bool ok, bytes memory ret) = ArcV4.POOL_MANAGER.staticcall(
            abi.encodeWithSignature("extsload(bytes32)", keccak256(abi.encodePacked(id, uint256(6))))
        );
        assertTrue(ok, "extsload reverted");
        return int24(uint24(abi.decode(ret, (uint256)) >> 160));
    }

    /// @notice B3. A MILESTONE AT OR BELOW THE OPENING VALUATION IS REFUSED, AND
    ///         AN ORDINARY ONE IS ACCEPTED.
    function test_B3_aBondFdvAtOrBelowTheStartIsRefusedAndALegalOneIsAccepted() public {
        _expectInvalidConfig(FDV);
        _expectInvalidConfig(FDV - 1);
        _expectInvalidConfig(0);

        // THE CONTROL. Three refusals alone are equally consistent with `launch`
        // being broken for every input.
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        address t = portal.launch(
            _paramsFull(SUPPLY, FDV, BOND_FDV, 500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs
        );
        assertTrue(t != address(0), "the legal milestone did not launch");
    }

    function _expectInvalidConfig(uint256 bondFdv) private {
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        portal.launch(
            _paramsFull(SUPPLY, FDV, bondFdv, 500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs
        );
    }

    /// @notice B4. A MILESTONE THAT IS STRICTLY HIGHER AND STILL SNAPS ONTO THE
    ///         OPENING TICK IS REFUSED - AND ONE SPACING FURTHER IS ACCEPTED.
    ///
    /// @dev 🔴 THE GAP THE FDV CHECK CANNOT SEE, REACHABLE FROM INPUT IT HAS
    ///      ALREADY ADMITTED. `bondFdv > startFdv` passes at +0.1%, and then
    ///      {ArgusV4Curve-tickForFdv} snaps both to the same multiple of 200 -
    ///      about 2% - so `_openPool` gets `tickBond == tickStart`. That launch
    ///      would hand the hook a milestone the pool is already sitting on, and
    ///      the first swap of its life would bond it.
    function test_B4_aBondFdvInsideOneSpacingIsRefusedAndOneOutsideIsAccepted() public {
        // 🔴 THE COLLAPSING FDV IS SEARCHED FOR, NOT GUESSED, AND THE FIRST
        // VERSION OF THIS TEST GUESSED IT WRONG. It used `FDV * 1001 / 1000`:
        // +0.1%, about 10 ticks against a spacing of 200, on the reasoning that
        // 10 is comfortably inside 200 so both valuations snap to one tick.
        // That is true of the GAP and false of the SNAP.
        // {ArgusV4Curve-alignToSpacing} rounds to the NEAREST multiple, so the
        // question is not how wide the gap is but how close the opening tick
        // sits to a rounding boundary - and when it sits within 10 ticks of one,
        // a +0.1% bump crosses it and the two land a full spacing apart. At this
        // FDV it does. The launch was accepted, the test went red, and THE GUARD
        // IT WAS ACCUSING IS CORRECT: `ArgusV4HookedPortal:1244` refuses equal
        // ticks exactly as written.
        //
        // So the input is now derived by asking the same library the Portal
        // asks, rather than by arithmetic that happens to hold at some FDVs. The
        // search is over a fine grid because the collapsing window can be
        // narrow: it runs from the start valuation up to whatever price still
        // rounds down to `tStart`, which is at most half a spacing and can be a
        // fraction of that.
        int24 tStart = ArgusV4Curve.tickForFdv(true, SUPPLY, FDV, 200);
        uint256 collapsing;
        for (uint256 bump = 1; bump <= 2000; ++bump) {
            uint256 cand = FDV + (FDV * bump) / 1_000_000;
            if (cand > FDV && ArgusV4Curve.tickForFdv(true, SUPPLY, cand, 200) == tStart) {
                collapsing = cand;
                break;
            }
        }
        // Not an assumption: if no valuation above the start snaps back onto the
        // start tick then this refusal is unreachable and the test is vacuous,
        // which is worth failing loudly rather than passing quietly.
        assertGt(collapsing, FDV, "no FDV above the start snaps to the start tick - this case is vacuous");

        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.TickRangeInvalid.selector);
        portal.launch(
            _paramsFull(SUPPLY, FDV, collapsing, 500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs
        );

        // THE CONTROL, +5%: clear of one spacing, so the two ticks differ.
        bytes32 s2 = _saltFor(creator, true);
        (bytes32 hs2,,) = _mineHook(creator, s2, 500);
        vm.prank(creator);
        address t = portal.launch(
            _paramsFull(SUPPLY, FDV, FDV * 105 / 100, 500, [uint16(3000), 2000, 0, 5000]), _meta(), s2, hs2
        );
        (, int24 tickStart,,,,,,,, int24 tickBond) = portal.launches(t);
        assertGt(tickBond, tickStart, "the accepted milestone did not land above the opening tick");
    }

    /// @notice 🔴 B5. THE CROSSING IS RECORDED EVEN THOUGH IT BEGINS AND ENDS
    ///         INSIDE ONE BLOCK, WITH NOBODY WATCHING.
    ///
    /// @dev THIS IS THE TEST A CRANK CANNOT PASS, and it is the reason the latch
    ///      is in the hook rather than on a permissionless `bond()`. The buy and
    ///      the sell happen at the same `block.number` and the same
    ///      `block.timestamp`; no crank is called at any point; and by the end of
    ///      the block the price is back BELOW the milestone. An observer polling
    ///      once per block - or once per swap, from outside - sees a price that
    ///      never reached the target. The flag is set anyway, because the hook
    ///      ran INSIDE the buy.
    ///
    ///      THE THREE ASSERTIONS ARE THREE DIFFERENT CLAIMS: the price really did
    ///      come back (so the window really did close), an outside observer
    ///      really would have missed it (so the test is not vacuous), and the
    ///      flag is set regardless.
    ///
    ///      Both orientations, because the crossing runs the other way in a
    ///      reversed pair and a hook that only latched upward crossings would
    ///      pass this on one of them.
    function test_B5_aCrossingInsideOneBlockIsNotMissed() public {
        _assertSameBlockCrossingLatches(true);
        _assertSameBlockCrossingLatches(false);
    }

    function _assertSameBlockCrossingLatches(bool tokenIs0) private {
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 0, 5000], tokenIs0);
        ArgusV4TaxHook h = ArgusV4TaxHook(L.hook);
        uint256 blockAtStart = block.number;

        HookedSwapper s = _buyToTheBondTick(L);
        assertTrue(h.bonded(), "the crossing swap did not latch the milestone");

        // Straight back out, same block, no warp, no crank.
        vm.prank(address(s));
        s.swap(
            _key(L),
            !_buyIsZeroForOne(L),
            -int256(IERC20(L.token).balanceOf(address(s))),
            TickMath.getSqrtRatioAtTick(L.tickStart)
        );

        assertEq(block.number, blockAtStart, "fixture: the two swaps were not in the same block");

        // AN OUTSIDE OBSERVER WOULD SEE NOTHING. This is the assertion that makes
        // the test about the hook rather than about the swap: at the end of the
        // block the price is back on the wrong side of the milestone, so any
        // reader comparing the CURRENT tick to the target answers "not reached".
        int24 endTick = _tickNow(L);
        if (tokenIs0) {
            assertLt(endTick, h.bondTick(), "the price did not retrace, so nothing was missed to begin with");
        } else {
            assertGt(endTick, h.bondTick(), "the price did not retrace, so nothing was missed to begin with");
        }

        assertTrue(h.bonded(), "the launch un-bonded when the price retraced inside the same block");
    }

    /// @notice B6. IT LATCHES ONCE, EMITS ONCE, AND NEVER UN-BONDS.
    ///
    /// @dev THE FIRST GUARANTEE, ISOLATED. `recordLogs` is what separates "the
    ///      flag is still true" from "the flag is being re-set on every swap":
    ///      an indexer must see exactly ONE `Bonded` for the life of the pool, or
    ///      "when did it bond" stops having an answer. Twelve further swaps run
    ///      after the latch, in both directions, across a warp.
    function test_B6_theLatchIsOneShotAndSurvivesAPriceCollapse() public {
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 0, 5000], true);
        ArgusV4TaxHook h = ArgusV4TaxHook(L.hook);

        vm.recordLogs();
        HookedSwapper s = _buyToTheBondTick(L);
        assertTrue(h.bonded(), "the crossing did not latch");
        assertEq(_countBonded(L), 1, "the crossing swap did not emit exactly one Bonded");

        // 🔴 SELL BACK BELOW THE MILESTONE AND THEN CROSS IT AGAIN. The second
        // crossing is the whole test and the first version of it was missing:
        // the mutation harness caught MN6 (the `!bonded` guard removed)
        // SURVIVING, because trading that never re-reaches the target cannot
        // tell a one-shot latch from one that fires every time it is satisfied.
        vm.recordLogs();
        vm.prank(address(s));
        s.swap(
            _key(L),
            !_buyIsZeroForOne(L),
            -int256(IERC20(L.token).balanceOf(address(s))),
            TickMath.getSqrtRatioAtTick(L.tickStart)
        );
        assertLt(_tickNow(L), h.bondTick(), "the sell did not put the price back below the milestone");

        vm.warp(block.timestamp + 7 days);

        // ALL THE WAY BACK UP THROUGH THE TARGET, twice, so the condition the
        // latch tests is satisfied again on a swap that a re-latching hook would
        // emit on.
        _buyToTheBondTick(L);
        assertGe(_tickNow(L), h.bondTick(), "fixture: the price did not re-cross the milestone");

        // And one more swap that carries the price FURTHER past the target, on an
        // open limit. A re-latching hook emits on both of the last two swaps; the
        // second buy cannot reuse the bond tick as its limit, because the price
        // is already sitting on it and v4 refuses a limit it has reached
        // (`PriceLimitAlreadyExceeded`).
        HookedSwapper t = _newSwapper(L, 2_000_000_000, 0);
        vm.prank(address(t));
        t.swap(_key(L), _buyIsZeroForOne(L), -int256(uint256(2_000_000_000)), _limit(_buyIsZeroForOne(L)));
        assertGt(_tickNow(L), h.bondTick(), "fixture: the last buy did not carry past the milestone");

        assertTrue(h.bonded(), "the launch un-bonded");
        // Both post-latch swaps above CROSS the milestone, so the latch's own
        // condition is satisfied on a swap a re-latching hook would emit on -
        // which is the only thing that tests the `!bonded` conjunct. An earlier
        // draft of this test traded only BELOW the target, where "emitted once"
        // was true for a reason unrelated to the one-shot: measured, removing
        // `!bonded` from `if (bondBound && !bonded)` left all ten bond tests
        // green. The count runs from the `recordLogs` before the sell, so it
        // spans both crossings rather than only the last.
        assertEq(_countBonded(L), 0, "Bonded was emitted again on a SECOND crossing");
    }

    /// @dev How many `Bonded` logs this pool's hook emitted since `recordLogs`.
    function _countBonded(Launched memory L) private returns (uint256 n) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 sig = keccak256("Bonded(bytes32,int24)");
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == L.hook && logs[i].topics[0] == sig) ++n;
        }
    }

    /// @notice B7. A SWAP THAT STOPS SHORT DOES NOT LATCH - AND ONE TICK FURTHER
    ///         DOES.
    ///
    /// @dev THE BOUNDARY, BOTH SIDES, IN ONE TEST. Without the second half this
    ///      passes against a hook whose latch never fires at all. The two swaps
    ///      differ by ONE TICK SPACING at the limit, which is the smallest step
    ///      the pool can be stopped on either side of the target.
    ///      🔴 BOTH ORIENTATIONS, AND THE SECOND ONE IS THE WHOLE REASON THIS
    ///      TEST WAS RE-WRITTEN. Until the blob-extraction remediation this ran
    ///      the currency0 case ONLY, and on that pair `quoteIsToken0` is false,
    ///      so the hook's `quoteIsToken0 ? nowTick <= bondTick : nowTick >=
    ///      bondTick` reduces to the second arm and a mutant that DELETES THE
    ///      ORIENTATION ENTIRELY is a no-op here. Measured: hard-coding
    ///      `nowTick >= bondTick` left all ten bond tests green - the direction
    ///      bug on the READ side, which `B2`'s own natspec says `B1` catches,
    ///      was caught by nothing. `B1` cannot catch it: a fresh launch performs
    ///      no swap, so `afterSwap` never runs and `bonded` is false whichever
    ///      way the comparison points.
    ///
    ///      ON THE REVERSED PAIR THE CROSSING RUNS DOWNWARD - a higher valuation
    ///      is a LOWER tick when the token is currency1 - so "one spacing short"
    ///      is one spacing ABOVE the target and every inequality flips with it.
    ///      Nothing here may assume a direction; it is read off `tokenIsToken0`.
    function test_B7_stoppingOneSpacingShortDoesNotLatchAndReachingItDoes() public {
        _assertShortDoesNotLatchAndReachingDoes(true);
        _assertShortDoesNotLatchAndReachingDoes(false);
    }

    function _assertShortDoesNotLatchAndReachingDoes(bool tokenIs0) private {
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 0, 5000], tokenIs0);
        ArgusV4TaxHook h = ArgusV4TaxHook(L.hook);
        int24 target = h.bondTick();

        // The crossing runs UP for a currency0 token and DOWN for a currency1
        // one, so "one spacing short" is on the near side of the target either
        // way. `int24(200)` is the pool's spacing.
        int24 short_ = tokenIs0 ? target - 200 : target + 200;

        // SHORT: stop one spacing short of the milestone.
        HookedSwapper s = _newSwapper(L, 50_000_000_000, 0);
        bool z4o = _buyIsZeroForOne(L);
        vm.prank(address(s));
        s.swap(_key(L), z4o, -int256(uint256(50_000_000_000)), TickMath.getSqrtRatioAtTick(short_));
        if (tokenIs0) {
            assertLt(_tickNow(L), target, "fixture: the short swap did not stop short");
        } else {
            assertGt(_tickNow(L), target, "fixture: the short swap did not stop short");
        }
        assertFalse(h.bonded(), "a swap that stopped short of the milestone latched it");

        // THE CONTROL: the same shape, one spacing further, latches.
        HookedSwapper s2 = _newSwapper(L, 50_000_000_000, 0);
        vm.prank(address(s2));
        s2.swap(_key(L), z4o, -int256(uint256(50_000_000_000)), TickMath.getSqrtRatioAtTick(target));
        if (tokenIs0) {
            assertGe(_tickNow(L), target, "fixture: the second swap did not reach the milestone");
        } else {
            assertLe(_tickNow(L), target, "fixture: the second swap did not reach the milestone");
        }
        assertTrue(h.bonded(), "the milestone was reached and the hook did not latch");
    }

    /// @notice B8. THE MILESTONE IS BOUND ONCE, BY THE PORTAL, AND BY NOBODY ELSE.
    ///
    /// @dev TWO REFUSALS AND A CONTROL. A stranger cannot bind one, and the
    ///      Portal cannot bind a second - so the target a launch published in its
    ///      own transaction is the target it keeps. Without the control, a hook
    ///      whose `bindBond` always reverted would pass both halves.
    function test_B8_bindBondIsPortalOnlyAndOneShot() public {
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 0, 5000], true);
        ArgusV4TaxHook h = ArgusV4TaxHook(L.hook);
        int24 bound = h.bondTick();

        vm.prank(stranger);
        vm.expectRevert(ArgusV4TaxHook.NotPortal.selector);
        h.bindBond(bound + 200);

        vm.prank(address(portal));
        vm.expectRevert(ArgusV4TaxHook.BondAlreadyBound.selector);
        h.bindBond(bound + 200);

        // THE CONTROL: the binding that DID happen is intact and is the Portal's.
        assertEq(h.bondTick(), bound, "the milestone moved");
        assertTrue(h.bondBound(), "the milestone is not bound at all");
    }

    /// @notice B9. THE PORTAL PUBLISHES ITS STRUCT WIDTH, AND IT IS THE TRUTH.
    ///
    /// @dev 🔴 THE DISCRIMINATOR TWO LIVE HOOKED PORTALS MAKE NECESSARY. The
    ///      older hooked Portal `0x7A17Ab01…`, which has `JOAN` on it, answers
    ///      `launches()` in 288 bytes - nine words - and REVERTS on
    ///      `LAUNCH_STRUCT_WORDS()`; measured by `cast call`, not read off its
    ///      source. A keeper or a front end therefore asks this first and learns
    ///      the shape before decoding anything.
    ///
    ///      ASSERTED AGAINST THE COMPILED ABI rather than against a literal, so
    ///      the constant cannot drift from the struct it describes: the day
    ///      somebody adds a field and forgets this number, this test says so.
    function test_B9_theLaunchStructWidthIsPublishedAndCorrect() public {
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 0, 5000], true);

        (bool ok, bytes memory ret) =
            address(portal).staticcall(abi.encodeWithSignature("launches(address)", L.token));
        assertTrue(ok, "launches() reverted");
        assertEq(ret.length % 32, 0, "launches() did not return whole words");
        assertEq(
            ret.length / 32,
            uint256(portal.LAUNCH_STRUCT_WORDS()),
            "LAUNCH_STRUCT_WORDS does not match what launches() actually returns"
        );
        assertEq(uint256(portal.LAUNCH_STRUCT_WORDS()), 10, "the published width is not ten");
    }

    /// @notice B11. WHAT THE LATCH COSTS A TRADER, ON BOTH SIDES OF IT.
    ///
    /// @dev 🔴 THE QUESTION THAT DECIDES WHETHER THIS BELONGS IN `afterSwap` AT
    ///      ALL: the latch runs on EVERY swap for the life of the pool, so its
    ///      steady-state cost is paid forever by everyone. It is measured here
    ///      rather than argued from the opcode list.
    ///
    ///      THREE SWAPS, SAME POOL, SAME SIZE, ADJACENT PRICES:
    ///        1. UNBONDED  - the expensive branch: a warm SLOAD, the `extsload`
    ///                       staticcall into the PoolManager, and a comparison.
    ///        2. CROSSING  - the once-ever swap: all of the above plus one
    ///                       SSTORE and one log.
    ///        3. BONDED    - the steady state, and the only one that matters for
    ///                       the life of the token: `bondBound && !bonded` is
    ///                       false on a slot `_snipeTaxBps` already loaded, so
    ///                       this is one branch and nothing else.
    ///
    ///      WHAT THIS IS NOT: an isolate. The three swaps sit at different points
    ///      on the curve, so each figure carries real tick-crossing cost that has
    ///      nothing to do with the latch. That makes the 3-vs-1 difference an
    ///      UPPER BOUND on what the latch adds before bonding, and the assertion
    ///      below is the one claim the confound cannot manufacture: the steady
    ///      state is CHEAPER than the pre-bond state, because it skips the
    ///      `extsload` entirely.
    function test_B11_theLatchCostsOnTheHotPath() public {
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 0, 5000], true);
        ArgusV4TaxHook h = ArgusV4TaxHook(L.hook);
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);

        HookedSwapper s = _newSwapper(L, 60_000_000_000, 0);
        // A warm-up, so none of the three below pays first-touch storage costs.
        vm.prank(address(s));
        s.swap(k, z, -int256(uint256(1_000_000)), _limit(z));

        uint256 g = gasleft();
        vm.prank(address(s));
        s.swap(k, z, -int256(uint256(7_000_000_000)), _limit(z));
        uint256 unbonded = g - gasleft();
        assertFalse(h.bonded(), "fixture: the first measured swap already bonded it");

        g = gasleft();
        vm.prank(address(s));
        s.swap(k, z, -int256(uint256(7_000_000_000)), _limit(z));
        uint256 crossing = g - gasleft();
        assertTrue(h.bonded(), "fixture: the second measured swap did not cross the milestone");

        g = gasleft();
        vm.prank(address(s));
        s.swap(k, z, -int256(uint256(7_000_000_000)), _limit(z));
        uint256 bonded = g - gasleft();

        console2.log("--- bond latch, gas per swap (SHIM-CONDITIONED, not Arc's real swap gas) ---");
        console2.log("unbonded (extsload + compare)", unbonded);
        console2.log("crossing (+ SSTORE + log)    ", crossing);
        console2.log("bonded   (one branch)        ", bonded);

        // THE CLAIM THE CONFOUND CANNOT MANUFACTURE. Every later swap in this
        // token's life takes the cheap branch, and it is cheaper than the branch
        // it replaces rather than merely comparable.
        assertLt(bonded, unbonded, "the steady state is not cheaper than the pre-bond state");
    }

    /// @notice B10. THE FLAG IS REACHABLE FROM ONE CALL A READER ALREADY MAKES.
    ///
    /// @dev THE ARGUMENT FOR PUTTING `bonded` ON THE HOOK RATHER THAN MIRRORING
    ///      IT INTO THE PORTAL'S STRUCT, made as a measurement instead of a
    ///      claim. Word 4 of `launches` is the hook, and every reader that wants
    ///      the flag is already decoding it - `board.ts` needs it for `poolIdFor`
    ///      and the keeper's table has `hookWord: 4`. So the flag costs no extra
    ///      round trip, which is what made a 270-byte read-through on the Portal
    ///      not worth its EIP-170 margin.
    function test_B10_theFlagIsReachableFromTheLaunchRecordAlone() public {
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 0, 5000], true);
        _buyToTheBondTick(L);

        // Exactly what an integrator holding only the token address does.
        (,,,, address hook,,,,, int24 tickBond) = portal.launches(L.token);
        assertTrue(ArgusV4TaxHook(hook).bonded(), "the flag is not reachable from the launch record");
        assertEq(tickBond, ArgusV4TaxHook(hook).bondTick(), "the two copies of the milestone disagree");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    N - THE PORTAL'S NONCE LEDGER, MEASURED ON A REAL LAUNCH.

    AUDIT F-3. `EXTRACTION_REPORT.md` §2.2 and `test_J`'s natspec both said the
    hook-code store puts the first locker at the Portal's NONCE 2, "where before
    this change it would have landed at nonce 1". Both numbers were wrong, and
    they were wrong for a reason that had never been run: CREATE2 CONSUMES THE
    CREATOR'S NONCE. `_deployParts` performs two CREATE2s - the splitter's
    `cloneDeterministic` and the hook's raw `create2` - before the locker's plain
    CREATE, so the locker lands at nonce 4 on this branch and 3 on `arc-chain`.

    🔴 THE +1 SHIFT - THE SUBSTANTIVE CLAIM - IS UNAFFECTED AND STILL TRUE. The
    store takes nonce 1, so every plain CREATE this Portal will ever make moves
    up by exactly one. Only the slot named was wrong.

    THIS IS THE PART A UNIT TEST CANNOT DO. `PortalHookBlobIdentity.t.sol` can
    assert the store's nonce and the arithmetic, because it can deploy a Portal
    with two stubs. It cannot LAUNCH: that needs a real v4 PoolManager, a real
    position manager and a real quote asset. So the number is DERIVED there and
    OCCUPIED here - the locker address is computed from the nonce and then
    checked against the address the Portal actually recorded, on a launch that
    really happened, with code really at it.
//////////////////////////////////////////////////////////////////////////*/
contract HookedNonceLedgerTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    /// @notice The first locker of a fresh Portal lands at nonce 4, and a
    ///         contract is there.
    ///
    /// @dev THE LEDGER, IN ORDER, EACH STEP ASSERTED RATHER THAN COUNTED:
    ///
    ///        nonce 1  the hook-code store        plain CREATE, in the ctor
    ///        nonce 2  the splitter               CREATE2 (cloneDeterministic)
    ///        nonce 3  the hook                   CREATE2 (raw)
    ///        nonce 4  THE LOCKER                 plain CREATE  <- the claim
    ///        nonce 5  the token                  CREATE2 (cloneDeterministic)
    ///
    ///      🔴 AND THE NEGATIVE HALF IS THE ONE `test_J` GOT WRONG. Nothing a
    ///      CREATE2 deploys is addressable from a nonce, so the addresses
    ///      DERIVED from nonces 2 and 3 will never hold anything, on either
    ///      branch - which is exactly why `test_J`'s old second assertion, that
    ///      nonce 2's derived address is empty, could not fail. Both are
    ///      asserted here as what they are: slots that are CONSUMED but whose
    ///      derived addresses stay empty forever. The splitter and the hook are
    ///      asserted to be somewhere else entirely, which is the assertion that
    ///      makes the emptiness mean something.
    function test_N1_theFirstLockerLandsAtNonceFourAndSomethingIsThere() public {
        assertEq(vm.getNonce(address(portal)), 2, "a fresh Portal is not at nonce 2 - the store did not take nonce 1");

        address storeAddr = vm.computeCreateAddress(address(portal), 1);
        assertEq(
            storeAddr.code.length,
            type(ArgusV4TaxHook).creationCode.length + 1,
            "nonce 1 does not hold STOP ++ the hook's creation code"
        );

        Launched memory L = _launchWith(500, [uint16(3000), 2000, 0, 5000], true);

        assertEq(vm.getNonce(address(portal)), 6, "the launch did not consume exactly four nonces");

        // THE CLAIM: the locker is at nonce 4, and it is a contract.
        address derived = vm.computeCreateAddress(address(portal), 4);
        assertEq(L.locker, derived, "the first locker is not at nonce 4");
        assertGt(L.locker.code.length, 0, "nothing is deployed at the address the nonce derives");
        assertEq(
            ArgusV4HookedLocker(L.locker).poolId(),
            _poolId(L),
            "CONTROL: the contract at nonce 4 is not this launch's locker"
        );

        // THE TWO CREATE2 SLOTS. Consumed, and their derived addresses empty.
        assertEq(vm.computeCreateAddress(address(portal), 2).code.length, 0, "a CREATE2 slot's derived address is occupied");
        assertEq(vm.computeCreateAddress(address(portal), 3).code.length, 0, "a CREATE2 slot's derived address is occupied");
        assertTrue(L.splitter != vm.computeCreateAddress(address(portal), 2), "the splitter is nonce-derived after all");
        assertTrue(L.hook != vm.computeCreateAddress(address(portal), 3), "the hook is nonce-derived after all");

        // AND THE SLOT THE REPORT USED TO NAME. `arc-chain`'s locker would be at
        // 3 and this branch's at 4; NOTHING is ever at the derived address for
        // 2, which is what the old pin asserted and could not fail.
        assertEq(vm.computeCreateAddress(address(portal), 5).code.length, 0, "the token is nonce-derived after all");
    }

    /// @notice 🔴 THE CONTROL: the derivation is not a function that returns the
    ///         locker whatever you hand it.
    ///
    /// @dev Without this, {test_N1}'s equality would pass against a
    ///      `computeCreateAddress` that ignored its nonce argument. The
    ///      neighbouring nonces must derive DIFFERENT addresses, and a second
    ///      launch's locker must land at the next plain-CREATE slot rather than
    ///      at the first one - which also pins the four-per-launch step.
    function test_N1_control_theDerivationDependsOnTheNonce() public {
        address a4 = vm.computeCreateAddress(address(portal), 4);
        assertTrue(a4 != vm.computeCreateAddress(address(portal), 3), "CONTROL: the nonce does not move the address");
        assertTrue(a4 != vm.computeCreateAddress(address(portal), 5), "CONTROL: the nonce does not move the address");

        Launched memory first = _launchWith(500, [uint16(3000), 2000, 0, 5000], true);
        Launched memory second = _launchWith(500, [uint16(3000), 2000, 0, 5000], true);

        assertEq(first.locker, vm.computeCreateAddress(address(portal), 4), "first locker moved");
        assertEq(second.locker, vm.computeCreateAddress(address(portal), 8), "the step between launches is not four nonces");
        assertTrue(first.locker != second.locker, "CONTROL: two launches produced one locker");
    }
}
