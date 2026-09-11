// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Vm} from "forge-std/Vm.sol";

import {IV4PoolManager, IV4PositionManagerPad, IV4StateView, V4TokenMeta} from "../../src/ArgusV4Portal.sol";
import {ArgusV4Portal6, V4HookedLaunchParams} from "../../src/ArgusV4Portal6.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken6} from "../../src/ArgusV4LaunchToken6.sol";
import {ArgusV4RewardTracker6} from "../../src/ArgusV4RewardTracker6.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {ArgusV4HookedSplitter6} from "../../src/ArgusV4HookedSplitter6.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "../../src/ArgusV4TaxHook.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";
import {ArcV4, IStateViewMin, PoolKey} from "../utils/ArcV4.sol";
import {HookedSwapper} from "./ArgusV4HookedLine.t.sol";

/*//////////////////////////////////////////////////////////////////////////
        PORTAL #6, END TO END, ON AN ARC MAINNET FORK

    WHY THIS FILE EXISTS. `ArgusV4Portal6Admission.t.sol` drives the
    allowlist against stubs, and its deepest launch stops at `_deployHook`.
    Nothing before this file ran a Portal #6 launch through a real
    PoolManager, a real PositionManager, a real per-launch hook, the
    nine-argument `ArgusV4LaunchToken6.initialize` and a QUOTE-mode
    `ArgusV4RewardTracker6`. Every test here does.

    WHAT IS UNDER TEST, NAMED BECAUSE IT DECIDES WHAT THE RESULTS MEAN:
      tokenImpl    ArgusV4LaunchToken6   (creates ArgusV4RewardTracker6)
      lockerImpl   ArgusV4HookedLocker   (the deployed locker, unchanged)
      splitterImpl ArgusV4HookedSplitter6 (ERC-20 quote payouts)
    NOT #5's `ArgusV4HookedSplitter`, whose quote leg is a native send.
    `_fork` asserts the Portal holds exactly these three.

    PIN: 19,370,000, `ArgusV4HookedLine.t.sol`'s. Every `0x3600` figure
    moves through the `ArcNativeUsdcShim`, so USDC gas is shim gas.

      S   the smoke launch and the wiring read-back
      E   price units: what `startFdvUsdc6` / `bondFdvUsdc6` mean under a
          quote that is not 6-decimal USDC
      C   an approved mock quote at 18 and at 6 decimals, end to end
      A   the default USDC quote, end to end
      D   revoke: new launches stop, the old launch keeps paying
      B   admission refusals, each paired with its control
      G   launch gas, USDC against a mock quote
//////////////////////////////////////////////////////////////////////////*/

/// @notice A plain mintable ERC-20 with chosen decimals. No transfer hooks,
///         no fee, no pause - the shape the allowlist is meant to admit.
contract Portal6ForkQuote is ERC20 {
    uint8 private immutable DEC;

    constructor(string memory name_, uint8 dec_) ERC20(name_, name_) {
        DEC = dec_;
    }

    function decimals() public view override returns (uint8) {
        return DEC;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

abstract contract Portal6ForkBase is ArcPoolFixture {
    uint256 internal constant PIN = 19_370_000;
    uint256 internal constant SUPPLY = 1e27;

    /// @dev What the site sends for every launch, as raw `...Usdc6` values.
    uint256 internal constant SITE_START_FDV = 2_500e6;
    uint256 internal constant SITE_BOND_FDV = 45_000e6;

    uint16 internal constant TREASURY_BPS = 1_000;
    /// @dev UNCAPPED, as in `ArgusV4HookedLine.t.sol`. E4 reports what the
    ///      opening buy takes with no ceiling in the way.
    uint16 internal constant DEV_BUY_MAX_BPS = 10_000;
    uint16 internal constant TAX_BPS = 500;
    uint256 internal constant SNIPE_WINDOW_SECONDS = 3;

    /// @dev `log_1.0001(1e12)`, the tick distance of twelve decimal places.
    int256 internal constant TWELVE_DECIMALS_IN_TICKS = 276_324;

    IStateViewMin internal constant SV = IStateViewMin(ArcV4.STATE_VIEW);
    address internal constant USDC = ArgusUnits.USDC;

    address internal treasury = address(0x7EA5);
    address internal admin = address(0xADA11);
    address internal creator = address(0xC4EA706);
    address internal holder = address(0x401DE2);
    address internal stranger = address(0x57A45E4);

    ArgusV4LaunchConfig internal cfgReg;
    ArgusV4LaunchToken6 internal tokenImpl;
    ArgusV4HookedLocker internal lockerImpl;
    ArgusV4HookedSplitter6 internal splitterImpl;
    ArgusV4Portal6 internal portal;

    /// @dev creator, burn, dividend, liquidity. Every bucket non-zero, so one
    ///      crank exercises every payout path. The dividend is non-zero on
    ///      EVERY launch here because `_fork` puts the creator in QUOTE mode
    ///      and that config persists: a zero dividend would be refused
    ///      `RewardTrackerWithoutDividend`.
    uint16[4] internal ALLOC = [uint16(4000), 1000, 3000, 2000];

    uint256 internal lastLaunchGas;

    struct Launched {
        address token;
        address quote;
        address hook;
        address splitter;
        address locker;
        uint256 positionId;
        bool tokenIsToken0;
        int24 tickStart;
        int24 tickBond;
    }

    /// @dev What each named recipient actually received, measured as a
    ///      balance delta in the launch's quote.
    struct Paid {
        uint256 treasury;
        uint256 creator;
        uint256 holder;
    }

    function _fork() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc");
        (nativeShim, blocklistShim) = ArcPrecompiles.install();

        cfgReg = new ArgusV4LaunchConfig();
        tokenImpl = new ArgusV4LaunchToken6(ArcV4.POOL_MANAGER, USDC, cfgReg);
        lockerImpl = new ArgusV4HookedLocker();
        splitterImpl = new ArgusV4HookedSplitter6();

        portal = new ArgusV4Portal6(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            address(tokenImpl),
            address(lockerImpl),
            address(splitterImpl),
            USDC,
            treasury,
            TREASURY_BPS,
            DEV_BUY_MAX_BPS,
            admin
        );

        // THE THREE IMPLEMENTATIONS ARE #6's. A fixture that passed #5's
        // splitter here would pay a mock quote's creator in the gas token
        // and read as a Portal #6 bug.
        assertEq(portal.tokenImpl(), address(tokenImpl), "tokenImpl");
        assertEq(portal.lockerImpl(), address(lockerImpl), "lockerImpl");
        assertEq(portal.splitterImpl(), address(splitterImpl), "splitterImpl is not ArgusV4HookedSplitter6");
        assertTrue(portal.quoteApproved(USDC), "the default quote is not approved at deploy");

        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: RewardMode.QUOTE, minimumShareBalance: 0}));

        vm.label(address(portal), "Portal6");
        vm.label(USDC, "USDC(0x3600)");
        vm.label(ArcV4.POOL_MANAGER, "v4PoolManager");
        vm.label(ArcV4.POSITION_MANAGER, "v4PositionManager");
    }

    // ---------------------------------------------------------- quotes --

    /// @dev CREATE2 into the middle of the address space, so either
    ///      orientation is one or two salts away. A CREATE address could land
    ///      at `0x00..`, where a token-is-currency0 salt is a long search.
    function _newQuote(string memory name_, uint8 dec) internal returns (Portal6ForkQuote q) {
        bytes32 initHash = keccak256(abi.encodePacked(type(Portal6ForkQuote).creationCode, abi.encode(name_, dec)));
        for (uint256 i; i < 1024; ++i) {
            address a = vm.computeCreate2Address(bytes32(i), initHash, address(this));
            uint8 top = uint8(uint160(a) >> 152);
            if (top >= 0x40 && top < 0xC0 && a.code.length == 0) {
                q = new Portal6ForkQuote{salt: bytes32(i)}(name_, dec);
                require(address(q) == a, "quote landed elsewhere");
                vm.label(a, name_);
                return q;
            }
        }
        revert("no quote address in band");
    }

    function _approveQuote(address q) internal {
        vm.prank(admin);
        portal.approveQuote(q);
    }

    function _fund(address q, address who, uint256 amount) internal {
        if (q == USDC) vm.deal(who, who.balance + ArgusUnits.toNative18(amount));
        else Portal6ForkQuote(q).mint(who, amount);
    }

    // ---------------------------------------------------------- salts --

    /// @dev The predicted token address is a function of `(creator, salt)`
    ///      only; the quote enters through the orientation and the pool
    ///      check. `try` because {predictToken} refuses a consumed salt.
    function _saltFor(address q, bool wantTokenIs0) internal view returns (bytes32) {
        for (uint256 i; i < 8192; ++i) {
            bytes32 s = bytes32(i);
            try portal.predictToken(creator, s, address(0xFFFF), q) returns (address p) {
                if ((uint160(p) < uint160(q)) == wantTokenIs0) return s;
            } catch {
                continue;
            }
        }
        revert("no salt for that orientation");
    }

    /// @dev `ArgusV4HookedLine.t.sol`'s miner with the quote added: the
    ///      quote is a hook constructor argument, so it is in the init code
    ///      and a salt mined for one quote is useless for another.
    function _mineHook(bytes32 tokenSalt, address q) internal view returns (bytes32 hookSalt, address predicted) {
        bytes32 initHash = portal.hookInitCodeHash(portal.predictSplitter(creator, tokenSalt), TAX_BPS, TAX_BPS, q);
        address p = address(portal);
        address who = creator;
        uint256 fmp;
        assembly ("memory-safe") {
            fmp := mload(0x40)
        }
        for (uint256 i = 1; i < 2_000_000; ++i) {
            bytes32 hs = bytes32(i);
            bytes32 c2 = keccak256(abi.encode(who, hs));
            address cand = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), p, c2, initHash)))));
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == ArgusV4HookFlags.REQUIRED) return (hs, cand);
            assembly {
                mstore(0x40, fmp)
            }
        }
        revert("no hook salt found");
    }

    /// @dev Mine, then hand the winner back to the Portal. A drift between
    ///      the loop above and {ArgusV4Portal6-predictHook} is a red test.
    function _prepare(address q, bool tokenIs0) internal view returns (bytes32 s, bytes32 hookSalt) {
        s = _saltFor(q, tokenIs0);
        address predicted;
        (hookSalt, predicted) = _mineHook(s, q);
        (address fromPortal,, bool valid) = portal.predictHook(creator, s, hookSalt, TAX_BPS, TAX_BPS, q);
        assertEq(fromPortal, predicted, "the test's miner and the Portal disagree on the hook address");
        assertTrue(valid, "the Portal does not consider the mined hook address valid");
    }

    // ---------------------------------------------------------- launch --

    function _params(address q, uint256 startFdv, uint256 bondFdv, uint256 devBuy)
        internal
        view
        returns (V4HookedLaunchParams memory)
    {
        return V4HookedLaunchParams({
            name: "Portal Six",
            symbol: "SIX",
            totalSupply: SUPPLY,
            startFdvUsdc6: startFdv,
            bondFdvUsdc6: bondFdv,
            buyTaxBps: TAX_BPS,
            sellTaxBps: TAX_BPS,
            creatorBps: ALLOC[0],
            burnBps: ALLOC[1],
            dividendBps: ALLOC[2],
            liquidityBps: ALLOC[3],
            devBuyQuote: devBuy,
            quoteAsset: q
        });
    }

    function _meta() internal pure returns (V4TokenMeta memory) {
        return V4TokenMeta({
            imageURI: "ipfs://portal6-fork", website: "", twitter: "", telegram: "", description: "Portal #6 fork."
        });
    }

    /// @dev Funds and approves the creator's dev buy, mines, launches, and
    ///      reads the launch back. Gas lands in {lastLaunchGas}; the miner's
    ///      view calls warm the Portal first, so it is NOT a cold figure -
    ///      see the G suite for that.
    function _launch(address q, bool tokenIs0, uint256 startFdv, uint256 bondFdv, uint256 devBuy)
        internal
        returns (Launched memory L)
    {
        (bytes32 s, bytes32 hookSalt) = _prepare(q, tokenIs0);
        if (devBuy != 0) {
            _fund(q, creator, devBuy);
            vm.prank(creator);
            IERC20(q).approve(address(portal), devBuy);
        }
        V4HookedLaunchParams memory p = _params(q, startFdv, bondFdv, devBuy);
        V4TokenMeta memory m = _meta();

        vm.prank(creator);
        uint256 g = gasleft();
        address token = portal.launch(p, m, s, hookSalt);
        lastLaunchGas = g - gasleft();

        L = _read(token);
        assertEq(L.tokenIsToken0, tokenIs0, "the salt did not produce the requested orientation");
        assertEq(L.quote, q, "the launch record names another quote");
    }

    /// @dev Two reads of the eleven-word getter, for the 0.8.24 stack.
    function _read(address token) internal view returns (Launched memory L) {
        L.token = token;
        (, L.tickStart, L.tokenIsToken0, L.locker, L.hook, L.splitter,,,,,) = portal.launches(token);
        (,,,,,,,, L.positionId, L.tickBond, L.quote) = portal.launches(token);
    }

    function _key(Launched memory L) internal pure returns (PoolKey memory) {
        (address c0, address c1) = L.tokenIsToken0 ? (L.token, L.quote) : (L.quote, L.token);
        return PoolKey({
            currency0: c0, currency1: c1, fee: ArcV4.FEE_1PCT, tickSpacing: ArcV4.SPACING_1PCT, hooks: L.hook
        });
    }

    function _poolId(Launched memory L) internal pure returns (bytes32) {
        return keccak256(abi.encode(_key(L)));
    }

    function _tracker(Launched memory L) internal view returns (ArgusV4RewardTracker6) {
        return ArgusV4RewardTracker6(payable(ArgusV4LaunchToken6(L.token).rewardTracker()));
    }

    /// @dev The implementation an EIP-1167 clone delegates to, read out of
    ///      its own 45 bytes.
    function _cloneTarget(address clone) internal view returns (address impl) {
        bytes memory code = clone.code;
        require(code.length == 45, "not an EIP-1167 clone");
        assembly ("memory-safe") {
            impl := shr(96, mload(add(code, 0x2a)))
        }
    }

    /// @dev Portal #6 casts the splitter to #5's type and passes #5's
    ///      `SplitterConfig`. The structs are the same, so this is the check
    ///      that the decode on the #6 side put every field where it belongs.
    function _assertSplitterWiring(Launched memory L) internal view {
        ArgusV4HookedSplitter6 sp = ArgusV4HookedSplitter6(L.splitter);
        assertEq(_cloneTarget(L.splitter), address(splitterImpl), "the splitter is not a #6 clone");
        assertEq(sp.portal(), address(portal), "splitter.portal");
        assertEq(sp.token(), L.token, "splitter.token");
        assertEq(sp.hook(), L.hook, "splitter.hook");
        assertEq(sp.locker(), L.locker, "splitter.locker");
        assertEq(sp.poolManager(), ArcV4.POOL_MANAGER, "splitter.poolManager");
        assertEq(sp.stateView(), ArcV4.STATE_VIEW, "splitter.stateView");
        assertEq(sp.quoteAsset(), L.quote, "splitter.quoteAsset");
        assertEq(sp.treasury(), treasury, "splitter.treasury");
        assertEq(sp.creator(), creator, "splitter.creator");
        assertEq(uint256(sp.poolFee()), uint256(ArcV4.FEE_1PCT), "splitter.poolFee");
        assertEq(int256(sp.tickSpacing()), int256(ArcV4.SPACING_1PCT), "splitter.tickSpacing");
        assertEq(sp.quoteIsToken0(), !L.tokenIsToken0, "splitter.quoteIsToken0");
        assertEq(uint256(sp.treasuryBps()), uint256(TREASURY_BPS), "splitter.treasuryBps");
        assertEq(uint256(sp.creatorBps()), uint256(ALLOC[0]), "splitter.creatorBps");
        assertEq(uint256(sp.burnBps()), uint256(ALLOC[1]), "splitter.burnBps");
        assertEq(uint256(sp.dividendBps()), uint256(ALLOC[2]), "splitter.dividendBps");
        assertEq(uint256(sp.liquidityBps()), uint256(ALLOC[3]), "splitter.liquidityBps");
        assertEq(sp.rewardTracker(), ArgusV4LaunchToken6(L.token).rewardTracker(), "splitter.rewardTracker");
        assertEq(sp.trackerPayoutAsset(), L.quote, "splitter.trackerPayoutAsset");
        assertTrue(sp.rangeBound(), "splitter range not bound");
    }

    /// @dev Every contract the launch built names the launch's quote.
    function _assertQuoteEverywhere(Launched memory L, uint8 dec) internal view {
        assertEq(ArgusV4LaunchToken6(L.token).quoteAsset(), L.quote, "token.quoteAsset");
        assertEq(ArgusV4TaxHook(L.hook).quoteAsset(), L.quote, "hook.quoteAsset");
        assertEq(ArgusV4HookedLocker(L.locker).quoteAsset(), L.quote, "locker.quoteAsset");
        ArgusV4RewardTracker6 tr = _tracker(L);
        assertTrue(address(tr) != address(0), "no reward tracker");
        assertEq(tr.payoutAsset(), L.quote, "tracker.payoutAsset");
        assertEq(uint256(tr.payoutDecimals()), uint256(dec), "tracker.payoutDecimals");
        assertEq(uint256(uint8(tr.mode())), uint256(uint8(RewardMode.QUOTE)), "tracker.mode");
        _assertSplitterWiring(L);
    }

    // ---------------------------------------------------------- trading --

    function _buy(Launched memory L, uint256 amount) internal returns (HookedSwapper s, uint256 tokensOut) {
        s = new HookedSwapper();
        _fund(L.quote, address(s), amount);
        bool z4o = !L.tokenIsToken0;
        s.swap(_key(L), z4o, -int256(amount), _limitFor(z4o));
        tokensOut = IERC20(L.token).balanceOf(address(s));
    }

    function _sell(Launched memory L, HookedSwapper s, uint256 tokens) internal returns (uint256 quoteOut) {
        uint256 before = IERC20(L.quote).balanceOf(address(s));
        bool z4o = L.tokenIsToken0;
        s.swap(_key(L), z4o, -int256(tokens), _limitFor(z4o));
        quoteOut = IERC20(L.quote).balanceOf(address(s)) - before;
    }

    /// @dev Out of the opening window, one buy, a partial sell back, the
    ///      rest handed to `holder` so they hold before the crank, then the
    ///      LP harvest and the crank, then each of the three recipients
    ///      takes what they are owed. Every figure is a balance delta in the
    ///      launch's quote, checked against what the contracts said was owed.
    function _tradeCrankAndPay(Launched memory L, uint256 buyAmount) internal returns (Paid memory P) {
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);
        assertEq(ArgusV4TaxHook(L.hook).currentSnipeTaxBps(), 0, "still inside the opening window");

        (HookedSwapper s, uint256 got) = _buy(L, buyAmount);
        assertGt(got, 0, "the buy returned no tokens");
        assertGt(_sell(L, s, got / 4), 0, "the sell returned no quote");

        uint256 rest = IERC20(L.token).balanceOf(address(s));
        vm.prank(address(s));
        IERC20(L.token).transfer(holder, rest);
        assertGt(_tracker(L).shareOf(holder), 0, "the holder has no dividend share");

        uint256 t0 = IERC20(L.quote).balanceOf(treasury);

        // THE UNCHANGED LOCKER DELIVERS THIS QUOTE. The buy paid the pool's 1%
        // in the quote, the locked position is the only LP, so the harvest
        // must forward a quote leg to the splitter as an ERC-20.
        uint256 sq0 = IERC20(L.quote).balanceOf(L.splitter);
        ArgusV4HookedLocker(L.locker).collect();
        uint256 lpQuote = IERC20(L.quote).balanceOf(L.splitter) - sq0;
        assertGt(lpQuote, 0, "the locker forwarded no quote-leg LP fee");
        emit log_named_uint("  locker forwarded, raw quote-leg LP fee", lpQuote);

        // AND THE PRINCIPAL ADD LANDS. The locker's `addLiquidity` parks on a
        // failed PositionManager call instead of reverting, so a crank passes
        // whether or not the liquidity bucket reached the position. The
        // position's own liquidity is what tells the two apart.
        uint128 liq0 = portal.positionManager().getPositionLiquidity(L.positionId);
        ArgusV4HookedSplitter6(L.splitter).distribute();
        uint128 liq1 = portal.positionManager().getPositionLiquidity(L.positionId);
        assertGt(uint256(liq1), uint256(liq0), "the liquidity bucket did not reach the locked position");
        emit log_named_uint("  locked position liquidity added by the crank", uint256(liq1 - liq0));
        P.treasury = IERC20(L.quote).balanceOf(treasury) - t0;

        P.creator = _claimCreator(L);
        P.holder = _claimHolder(L);
    }

    function _claimCreator(Launched memory L) internal returns (uint256 got) {
        uint256 owed = ArgusV4HookedSplitter6(L.splitter).claimableQuote6(creator);
        assertGt(owed, 0, "nothing accrued to the creator");
        uint256 c0 = IERC20(L.quote).balanceOf(creator);
        // Permissionless, so a stranger settles it; the money goes to `creator`.
        vm.prank(stranger);
        ArgusV4HookedSplitter6(L.splitter).claim(creator);
        got = IERC20(L.quote).balanceOf(creator) - c0;
        assertEq(got, owed, "the creator received other than what was accrued");
    }

    function _claimHolder(Launched memory L) internal returns (uint256 got) {
        ArgusV4RewardTracker6 tr = _tracker(L);
        uint256 due = tr.withdrawableOf(holder);
        assertGt(due, 0, "nothing withdrawable for the holder");
        uint256 h0 = IERC20(L.quote).balanceOf(holder);
        vm.prank(holder);
        tr.claim();
        got = IERC20(L.quote).balanceOf(holder) - h0;
        assertEq(got, due, "the holder received other than what was withdrawable");
    }

    function _logPaid(string memory label, Paid memory P, uint8 dec) internal {
        emit log_string(label);
        emit log_named_decimal_uint("  treasury paid", P.treasury, dec);
        emit log_named_decimal_uint("  creator claimed", P.creator, dec);
        emit log_named_decimal_uint("  holder claimed", P.holder, dec);
    }

    // ---------------------------------------------------------- price units --

    /// @dev What the whole supply is worth, in RAW quote units, at `sqrtP`.
    ///      Orientation-aware: in a reversed pair the pool price is token per
    ///      quote and has to be inverted.
    function _fdvRawAt(bool tokenIs0, uint160 sqrtP) internal pure returns (uint256) {
        uint256 q96 = 1 << 96;
        return tokenIs0
            ? Math.mulDiv(Math.mulDiv(SUPPLY, sqrtP, q96), sqrtP, q96)
            : Math.mulDiv(Math.mulDiv(SUPPLY, q96, sqrtP), q96, sqrtP);
    }

    /// @return openRaw the valuation the pool ACTUALLY opened at, off slot0
    /// @return bondRaw the valuation at the hook's bond tick
    function _fdvs(Launched memory L) internal view returns (uint256 openRaw, uint256 bondRaw) {
        (uint160 sqrtP, int24 tick,,) = SV.getSlot0(_poolId(L));
        assertEq(int256(tick), int256(L.tickStart), "the pool is not at the Portal's tickStart");
        assertEq(int256(ArgusV4TaxHook(L.hook).bondTick()), int256(L.tickBond), "hook.bondTick != launch record");
        openRaw = _fdvRawAt(L.tokenIsToken0, sqrtP);
        bondRaw = _fdvRawAt(L.tokenIsToken0, TickMath.getSqrtRatioAtTick(L.tickBond));
    }

    /// @dev Snapping to the 200 spacing moves the price by at most 100
    ///      ticks, about 1%, plus one tick of floor. 2% covers it.
    function _assertOpensAt(Launched memory L, uint256 startRaw, uint256 bondRaw_) internal view {
        (uint256 openRaw, uint256 bondRaw) = _fdvs(L);
        assertApproxEqRel(openRaw, startRaw, 2e16, "the pool did not open at the raw startFdv");
        assertApproxEqRel(bondRaw, bondRaw_, 2e16, "the bond tick is not at the raw bondFdv");
    }

    function _report(string memory label, Launched memory L, uint8 dec) internal {
        (uint256 openRaw, uint256 bondRaw) = _fdvs(L);
        emit log_string(label);
        emit log_named_int("  tickStart", L.tickStart);
        emit log_named_int("  tickBond", L.tickBond);
        emit log_named_uint("  opening FDV, raw quote units", openRaw);
        emit log_named_decimal_uint("  opening FDV, whole quote tokens", openRaw, dec);
        emit log_named_uint("  bond FDV, raw quote units", bondRaw);
        emit log_named_decimal_uint("  bond FDV, whole quote tokens", bondRaw, dec);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        S - THE FIRST PORTAL #6 LAUNCH THAT EVER REACHED A POOL
//////////////////////////////////////////////////////////////////////////*/
contract Portal6ForkSmokeTest is Portal6ForkBase {
    function setUp() public {
        _fork();
    }

    function test_S0_aUsdcLaunchCompletesAndEveryPartIsWired() public {
        Launched memory L = _launch(USDC, true, SITE_START_FDV, SITE_BOND_FDV, 0);

        assertTrue(L.token.code.length != 0, "no token");
        assertTrue(L.hook.code.length != 0, "no hook");
        assertTrue(L.splitter.code.length != 0, "no splitter");
        assertTrue(L.locker.code.length != 0, "no locker");
        assertEq(_cloneTarget(L.token), address(tokenImpl), "the token is not a #6 clone");
        assertEq(_cloneTarget(L.locker), address(lockerImpl), "the locker is not a clone of lockerImpl");

        (uint160 sqrtP, int24 tick,,) = SV.getSlot0(_poolId(L));
        assertTrue(sqrtP != 0, "pool not initialized");
        assertEq(int256(tick), int256(L.tickStart), "pool opened at a different tick");

        assertEq(
            uint256(uint160(L.hook) & ArgusV4HookFlags.ALL_MASK),
            uint256(ArgusV4HookFlags.REQUIRED),
            "hook address does not carry the permission bits"
        );
        assertEq(ArgusV4TaxHook(L.hook).poolId(), _poolId(L), "the hook is bound to another pool");
        assertTrue(ArgusV4TaxHook(L.hook).bondBound(), "bond not bound");
        assertEq(int256(ArgusV4TaxHook(L.hook).bondTick()), int256(L.tickBond), "bond tick");
        assertFalse(ArgusV4TaxHook(L.hook).bonded(), "bonded at launch");

        // THE NINE-ARGUMENT `initialize` REALLY RAN: the whole supply exists,
        // and it went to the curve, not to anybody.
        assertEq(IERC20(L.token).totalSupply(), SUPPLY, "supply");
        assertEq(IERC20(L.token).balanceOf(address(portal)), 0, "the Portal kept tokens");
        assertEq(ArgusV4LaunchToken6(L.token).portal(), address(portal), "token.portal");
        assertEq(ArgusV4LaunchToken6(L.token).owner(), creator, "token.owner");

        _assertQuoteEverywhere(L, 6);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        E - PRICE UNITS UNDER A QUOTE THAT IS NOT 6-DECIMAL USDC

    `startFdvUsdc6` and `bondFdvUsdc6` reach `ArgusV4Curve.tickForFdv` as
    RAW quote amounts. The curve is a ratio of raw units and never reads a
    decimals value, and Portal #6 passes the numbers through unchanged. So
    the site's `2_500e6` means 2,500,000,000 raw units of WHATEVER the quote
    is. These tests measure what that does.
//////////////////////////////////////////////////////////////////////////*/
contract Portal6ForkPriceUnitsTest is Portal6ForkBase {
    Portal6ForkQuote internal q6;
    Portal6ForkQuote internal q18;

    function setUp() public {
        _fork();
        q6 = _newQuote("MOCK6", 6);
        q18 = _newQuote("MOCK18", 18);
        _approveQuote(address(q6));
        _approveQuote(address(q18));
    }

    /// THE OPENING TICK DOES NOT READ THE QUOTE'S DECIMALS. Three launches
    /// with the site's numbers, one orientation: the same tick, the same
    /// bond tick, the same raw valuation, whatever the quote.
    function test_E1_theSiteNumbersOpenAtTheSameTickUnderEveryQuote() public {
        Launched memory U = _launch(USDC, true, SITE_START_FDV, SITE_BOND_FDV, 0);
        Launched memory A = _launch(address(q6), true, SITE_START_FDV, SITE_BOND_FDV, 0);
        Launched memory B = _launch(address(q18), true, SITE_START_FDV, SITE_BOND_FDV, 0);

        assertEq(int256(A.tickStart), int256(U.tickStart), "6dp mock opened at another tick");
        assertEq(int256(B.tickStart), int256(U.tickStart), "18dp mock opened at another tick");
        assertEq(int256(A.tickBond), int256(U.tickBond), "6dp mock bonds at another tick");
        assertEq(int256(B.tickBond), int256(U.tickBond), "18dp mock bonds at another tick");

        _assertOpensAt(U, SITE_START_FDV, SITE_BOND_FDV);
        _assertOpensAt(A, SITE_START_FDV, SITE_BOND_FDV);
        _assertOpensAt(B, SITE_START_FDV, SITE_BOND_FDV);

        // IN WHOLE TOKENS: under 18 decimals the whole supply opens worth
        // less than 1e-8 of one quote token, and bonds at under 1e-7.
        (uint256 open18, uint256 bond18) = _fdvs(B);
        assertLt(open18, 1e10, "18dp: the opening FDV is not below 1e-8 of a token");
        assertLt(bond18, 1e11, "18dp: the bond FDV is not below 1e-7 of a token");

        _report("E1 USDC (6dp), site numbers", U, 6);
        _report("E1 MOCK6 (6dp), site numbers", A, 6);
        _report("E1 MOCK18 (18dp), site numbers", B, 18);
    }

    /// THE REVERSED PAIR IS NO DIFFERENT. Token as currency1 under the 18dp
    /// quote: the ticks are mirrored, the raw valuation is the same.
    function test_E2_theReversedPairOpensAtTheSameRawValuation() public {
        Launched memory B = _launch(address(q18), false, SITE_START_FDV, SITE_BOND_FDV, 0);
        _assertOpensAt(B, SITE_START_FDV, SITE_BOND_FDV);
        _report("E2 MOCK18 (18dp), token is currency1, site numbers", B, 18);
    }

    /// WHERE THE BOND MILESTONE LANDS, MEASURED AS MONEY. A buy with its
    /// price limit AT the bond price, so the quote it consumes is the cost
    /// of bonding. The same RAW amount bonds all three launches, which
    /// under 18 decimals is dust.
    function test_E3_theSameRawQuoteBondsEveryQuote() public {
        Launched memory U = _launch(USDC, true, SITE_START_FDV, SITE_BOND_FDV, 0);
        Launched memory A = _launch(address(q6), true, SITE_START_FDV, SITE_BOND_FDV, 0);
        Launched memory B = _launch(address(q18), true, SITE_START_FDV, SITE_BOND_FDV, 0);
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);

        uint256 costU = _costToBond(U, 50_000e6);
        uint256 costA = _costToBond(A, 50_000e6);
        // OFFERED 50,000 WHOLE TOKENS, so a small spend is the pool's choice.
        uint256 costB = _costToBond(B, 50_000e18);

        assertEq(costA, costU, "6dp mock and USDC bond at different raw costs");
        assertEq(costB, costU, "18dp mock and USDC bond at different raw costs");
        assertGt(costU, 5_000e6, "USDC bonded for under 5,000");
        assertLt(costB, 1e10, "18dp: bonding cost more than 1e-8 of a token");

        emit log_string("E3 quote consumed to reach the bond price (site numbers)");
        emit log_named_decimal_uint("  USDC   (whole USDC)", costU, 6);
        emit log_named_decimal_uint("  MOCK6  (whole MOCK6)", costA, 6);
        emit log_named_decimal_uint("  MOCK18 (whole MOCK18)", costB, 18);
        emit log_named_uint("  raw units, all three", costU);
    }

    function _costToBond(Launched memory L, uint256 budget) internal returns (uint256 spent) {
        HookedSwapper s = new HookedSwapper();
        _fund(L.quote, address(s), budget);
        bool z4o = !L.tokenIsToken0;
        s.swap(_key(L), z4o, -int256(budget), TickMath.getSqrtRatioAtTick(L.tickBond));
        spent = budget - IERC20(L.quote).balanceOf(address(s));
        assertTrue(ArgusV4TaxHook(L.hook).bonded(), "the buy to the bond price did not bond");
        assertLt(spent, budget, "the budget ran out before the bond price, so this measured nothing");
    }

    /// WHAT THE CREATOR'S OPENING BUY DOES AT THE SITE'S NUMBERS UNDER AN
    /// 18dp QUOTE. They offer 100 whole tokens. The buy walks to the 4x
    /// price ceiling for a few billion raw units, takes about half the
    /// supply, and refunds the rest.
    function test_E4_anOpeningBuyUnderAn18dpQuoteTakesHalfTheSupplyForDust() public {
        uint256 offer = 100e18;
        Launched memory B = _launch(address(q18), true, SITE_START_FDV, SITE_BOND_FDV, offer);
        uint256 spent = offer - q18.balanceOf(creator);
        uint256 got = IERC20(B.token).balanceOf(creator);

        assertLt(spent, 1e10, "the opening buy spent more than 1e-8 of a token");
        assertGt(got, SUPPLY * 40 / 100, "the opening buy took less than 40% of supply");

        emit log_string("E4 MOCK18, site numbers, creator offers 100 whole tokens");
        emit log_named_decimal_uint("  quote spent (whole tokens)", spent, 18);
        emit log_named_decimal_uint("  quote refunded (whole tokens)", q18.balanceOf(creator), 18);
        emit log_named_decimal_uint("  share of supply bought (%)", got * 100, 27);

        // CONTROL: the same offer at a correctly scaled valuation buys an
        // ordinary slice, so the half above is the unit and not the buy.
        Launched memory C = _launch(address(q18), true, 2_500e18, 45_000e18, offer);
        uint256 gotC = IERC20(C.token).balanceOf(creator);
        assertLt(gotC, SUPPLY * 5 / 100, "CONTROL: 100 tokens at a 2,500-token FDV bought 5% or more");
        assertGt(gotC, SUPPLY * 3 / 100, "CONTROL: 100 tokens at a 2,500-token FDV bought under 3%");
        emit log_named_decimal_uint("  CONTROL at 2_500e18: share of supply bought (%)", gotC * 100, 27);
    }

    /// WHAT A CALLER WOULD HAVE TO SEND. Scaling both numbers to the quote's
    /// own decimals opens the 18dp launch at 2,500 whole tokens and moves the
    /// tick by twelve decimal places, about 276,324 ticks.
    function test_E5_theCorrectUnitIsTwelveDecimalsAway() public {
        Launched memory site = _launch(address(q18), true, SITE_START_FDV, SITE_BOND_FDV, 0);
        Launched memory fixed_ = _launch(address(q18), true, 2_500e18, 45_000e18, 0);

        _assertOpensAt(fixed_, 2_500e18, 45_000e18);
        int256 moved = int256(fixed_.tickStart) - int256(site.tickStart);
        assertApproxEqAbs(moved, TWELVE_DECIMALS_IN_TICKS, 200, "the correction is not twelve decimals of price");

        emit log_named_int("E5 tickStart, 18dp at the site's 2_500e6", site.tickStart);
        emit log_named_int("E5 tickStart, 18dp at 2_500e18", fixed_.tickStart);
        _report("E5 MOCK18 (18dp), 2_500e18 / 45_000e18", fixed_, 18);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        C - AN APPROVED NON-USDC QUOTE, END TO END
//////////////////////////////////////////////////////////////////////////*/
contract Portal6ForkMockQuoteTest is Portal6ForkBase {
    function setUp() public {
        _fork();
    }

    /// Token as currency0.
    function test_C1_an18DecimalQuoteLaunchesTradesAndPaysInItself() public {
        _runC("MOCK18", 18, true);
    }

    /// Token as currency1, so both orientations of the ERC-20 quote path run.
    function test_C2_a6DecimalQuoteLaunchesTradesAndPaysInItself() public {
        _runC("MOCK6", 6, false);
    }

    /// @dev The valuations are scaled to the quote's decimals (2,500 and
    ///      45,000 WHOLE tokens), so the economics match the USDC run. What
    ///      the site's raw numbers do is E's subject, not this one's.
    function _runC(string memory name_, uint8 dec, bool tokenIs0) internal {
        Portal6ForkQuote q = _newQuote(name_, dec);
        uint256 unit = 10 ** uint256(dec);
        _approveQuote(address(q));

        uint256[4] memory usdc0 = _usdcSnapshot();
        vm.recordLogs();

        Launched memory L = _launch(address(q), tokenIs0, 2_500 * unit, 45_000 * unit, 100 * unit);
        _assertQuoteEverywhere(L, dec);
        uint256 spent = _assertDevBuyPulledTheMock(L, q, 100 * unit);

        Paid memory P = _tradeCrankAndPay(L, 500 * unit);
        assertGt(P.treasury, 0, "the treasury was not paid in the mock");
        assertGt(P.creator, 0, "the creator was not paid in the mock");
        assertGt(P.holder, 0, "the holder was not paid in the mock");

        _assertNoUsdcMoved(L, usdc0);

        _logPaid(string.concat("C ", name_, " payouts, in the mock"), P, dec);
        emit log_named_decimal_uint("  dev buy spent", spent, dec);
    }

    function _usdcSnapshot() internal view returns (uint256[4] memory b) {
        b[0] = IERC20(USDC).balanceOf(ArcV4.POOL_MANAGER);
        b[1] = IERC20(USDC).balanceOf(treasury);
        b[2] = IERC20(USDC).balanceOf(creator);
        b[3] = IERC20(USDC).balanceOf(holder);
    }

    /// @dev THE POOL IS TOKEN/MOCK, and the dev buy's whole spend is in it:
    ///      the PoolManager held none of this mock before the launch.
    function _assertDevBuyPulledTheMock(Launched memory L, Portal6ForkQuote q, uint256 offer)
        internal
        view
        returns (uint256 spent)
    {
        PoolKey memory k = _key(L);
        assertTrue(k.currency0 == address(q) || k.currency1 == address(q), "the pool does not pair the mock");
        (uint160 sqrtP,,,) = SV.getSlot0(_poolId(L));
        assertTrue(sqrtP != 0, "the TOKEN/mock pool is not initialized");

        spent = offer - q.balanceOf(creator);
        assertGt(spent, 0, "the dev buy spent nothing");
        assertGt(IERC20(L.token).balanceOf(creator), 0, "the dev buy delivered no tokens");
        assertEq(q.balanceOf(address(portal)), 0, "the Portal kept mock");
        assertEq(q.balanceOf(ArcV4.POOL_MANAGER), spent, "the PoolManager does not hold exactly the dev buy");
    }

    /// @dev ZERO USDC MOVED: no balance changed, and `0x3600` emitted nothing
    ///      from the launch through the last claim.
    function _assertNoUsdcMoved(Launched memory L, uint256[4] memory usdc0) internal view {
        uint256[4] memory usdc1 = _usdcSnapshot();
        assertEq(usdc1[0], usdc0[0], "USDC moved at the PoolManager");
        assertEq(usdc1[1], usdc0[1], "USDC reached the treasury");
        assertEq(usdc1[2], usdc0[2], "USDC reached the creator");
        assertEq(usdc1[3], usdc0[3], "USDC reached the holder");
        assertEq(IERC20(USDC).balanceOf(L.splitter), 0, "the splitter holds USDC");
        assertEq(IERC20(USDC).balanceOf(address(_tracker(L))), 0, "the tracker holds USDC");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            assertTrue(logs[i].emitter != USDC, "0x3600 emitted a log during a mock-quote launch");
        }
    }
}

/*//////////////////////////////////////////////////////////////////////////
        A - THE DEFAULT USDC QUOTE, END TO END
//////////////////////////////////////////////////////////////////////////*/
contract Portal6ForkUsdcTest is Portal6ForkBase {
    function setUp() public {
        _fork();
    }

    function test_A_theDefaultQuoteDevBuysTradesAndPaysInUsdc() public {
        uint256 offer = 100e6;
        uint256 usdcBefore = IERC20(USDC).balanceOf(creator);
        Launched memory L = _launch(USDC, true, SITE_START_FDV, SITE_BOND_FDV, offer);
        _assertQuoteEverywhere(L, 6);

        // THE DEV BUY WAS PULLED AS AN ERC-20 FROM `0x3600`, not sent as value.
        uint256 spent = usdcBefore + offer - IERC20(USDC).balanceOf(creator);
        assertGt(spent, 0, "the dev buy spent nothing");
        assertLe(spent, offer, "the dev buy spent more than was offered");
        assertGt(IERC20(L.token).balanceOf(creator), 0, "the dev buy delivered no tokens");
        assertEq(IERC20(USDC).balanceOf(address(portal)), 0, "the Portal kept USDC");
        assertEq(address(portal).balance, 0, "the Portal holds native");

        Paid memory P = _tradeCrankAndPay(L, 500e6);
        assertGt(P.treasury, 0, "the treasury was not paid in USDC");
        assertGt(P.creator, 0, "the creator was not paid in USDC");
        assertGt(P.holder, 0, "the holder was not paid in USDC");

        _logPaid("A USDC payouts", P, 6);
        emit log_named_decimal_uint("  dev buy spent", spent, 6);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        D - REVOKE STOPS THE NEXT LAUNCH AND NOTHING ELSE
//////////////////////////////////////////////////////////////////////////*/
contract Portal6ForkRevokeTest is Portal6ForkBase {
    function setUp() public {
        _fork();
    }

    function test_D_aRevokedQuoteStopsNewLaunchesAndTheOldLaunchKeepsPaying() public {
        Portal6ForkQuote q = _newQuote("MOCK18", 18);
        _approveQuote(address(q));
        Launched memory older = _launch(address(q), true, 2_500e18, 45_000e18, 100e18);

        vm.prank(admin);
        portal.revokeQuote(address(q));
        assertFalse(portal.quoteApproved(address(q)), "still approved after the revoke");
        assertTrue(portal.quoteApproved(USDC), "the revoke touched the default quote");

        // THE NEXT LAUNCH IS REFUSED. Mined first, so the expectation arms
        // against `launch` and nothing else.
        (bytes32 s, bytes32 hookSalt) = _prepare(address(q), true);
        V4HookedLaunchParams memory p = _params(address(q), 2_500e18, 45_000e18, 0);
        V4TokenMeta memory m = _meta();
        vm.expectRevert(ArgusV4Portal6.QuoteNotApproved.selector);
        vm.prank(creator);
        portal.launch(p, m, s, hookSalt);

        // THE LAUNCH FROM BEFORE THE REVOKE keeps trading and paying, in the mock.
        Paid memory P = _tradeCrankAndPay(older, 500e18);
        assertGt(P.treasury, 0, "the treasury was not paid after the revoke");
        assertGt(P.creator, 0, "the creator was not paid after the revoke");
        assertGt(P.holder, 0, "the holder was not paid after the revoke");
        assertEq(_read(older.token).quote, address(q), "the launch record lost its quote");

        _logPaid("D pre-revoke launch, payouts after the revoke", P, 18);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        B - ADMISSION, EACH REFUSAL PAIRED WITH ITS CONTROL
//////////////////////////////////////////////////////////////////////////*/
contract Portal6ForkAdmissionTest is Portal6ForkBase {
    function setUp() public {
        _fork();
    }

    function test_B1_anUnapprovedQuoteCannotLaunch_andTheSameLaunchClearsOnceApproved() public {
        Portal6ForkQuote q = _newQuote("MOCK18", 18);
        assertFalse(portal.quoteApproved(address(q)), "approved without an approval");

        (bytes32 s, bytes32 hookSalt) = _prepare(address(q), true);
        V4HookedLaunchParams memory p = _params(address(q), 2_500e18, 45_000e18, 0);
        V4TokenMeta memory m = _meta();

        vm.expectRevert(ArgusV4Portal6.QuoteNotApproved.selector);
        vm.prank(creator);
        portal.launch(p, m, s, hookSalt);

        // THE ADMIN IS NOT AN EXCEPTION.
        vm.expectRevert(ArgusV4Portal6.QuoteNotApproved.selector);
        vm.prank(admin);
        portal.launch(p, m, s, hookSalt);

        // CONTROL: the identical call clears once the quote is approved, so
        // the refusal above was the allowlist and not a broken launch.
        _approveQuote(address(q));
        vm.prank(creator);
        address token = portal.launch(p, m, s, hookSalt);
        assertEq(_read(token).quote, address(q), "the control launch names another quote");
    }

    function test_B2_approveQuoteFromANonAdminReverts() public {
        Portal6ForkQuote q = _newQuote("MOCK18", 18);
        address[3] memory notAdmin = [stranger, creator, treasury];
        for (uint256 i; i < notAdmin.length; ++i) {
            vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
            vm.prank(notAdmin[i]);
            portal.approveQuote(address(q));
        }
        assertFalse(portal.quoteApproved(address(q)), "a non-admin approval landed");

        vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
        vm.prank(stranger);
        portal.revokeQuote(USDC);

        // CONTROL
        vm.prank(admin);
        portal.approveQuote(address(q));
        assertTrue(portal.quoteApproved(address(q)), "the admin could not approve");
    }
}

/*//////////////////////////////////////////////////////////////////////////
        G - LAUNCH GAS, USDC AGAINST A MOCK QUOTE

    Everything but the launch happens in `setUp`, a separate transaction,
    so `launch` is the first external call of the test body and its access
    list starts cold. Same orientation, same allocation, same tax, and the
    valuations and dev buy are the same number of WHOLE tokens.

    ⚠️ FORK GAS. Every `0x3600` balance move runs through the etched
    `ArcNativeUsdcShim`, which this repo records as value-honest and not
    gas-honest. The USDC figures are the shim's, not Arc's.
//////////////////////////////////////////////////////////////////////////*/
contract Portal6ForkGasTest is Portal6ForkBase {
    Portal6ForkQuote internal q6;
    Portal6ForkQuote internal q18;

    bytes32 internal sU;
    bytes32 internal hU;
    bytes32 internal s6;
    bytes32 internal h6;
    bytes32 internal s18;
    bytes32 internal h18;

    function setUp() public {
        _fork();
        q6 = _newQuote("MOCK6", 6);
        q18 = _newQuote("MOCK18", 18);
        _approveQuote(address(q6));
        _approveQuote(address(q18));

        _fund(USDC, creator, 100e6);
        _fund(address(q6), creator, 100e6);
        _fund(address(q18), creator, 100e18);
        vm.startPrank(creator);
        IERC20(USDC).approve(address(portal), 100e6);
        q6.approve(address(portal), 100e6);
        q18.approve(address(portal), 100e18);
        vm.stopPrank();

        (sU, hU) = _prepare(USDC, true);
        (s6, h6) = _prepare(address(q6), true);
        (s18, h18) = _prepare(address(q18), true);
    }

    function test_G1_usdc_noDevBuy() public {
        _measure("G1 USDC   no dev buy", USDC, sU, hU, 1e6, 0);
    }

    function test_G2_mock6_noDevBuy() public {
        _measure("G2 MOCK6  no dev buy", address(q6), s6, h6, 1e6, 0);
    }

    function test_G3_mock18_noDevBuy() public {
        _measure("G3 MOCK18 no dev buy", address(q18), s18, h18, 1e18, 0);
    }

    function test_G4_usdc_devBuy() public {
        _measure("G4 USDC   dev buy 100", USDC, sU, hU, 1e6, 100e6);
    }

    function test_G5_mock6_devBuy() public {
        _measure("G5 MOCK6  dev buy 100", address(q6), s6, h6, 1e6, 100e6);
    }

    function test_G6_mock18_devBuy() public {
        _measure("G6 MOCK18 dev buy 100", address(q18), s18, h18, 1e18, 100e18);
    }

    function _measure(
        string memory label,
        address q,
        bytes32 s,
        bytes32 hookSalt,
        uint256 unit,
        uint256 devBuy
    ) internal {
        V4HookedLaunchParams memory p = _params(q, 2_500 * unit, 45_000 * unit, devBuy);
        V4TokenMeta memory m = _meta();
        vm.prank(creator);
        uint256 g = gasleft();
        address token = portal.launch(p, m, s, hookSalt);
        uint256 used = g - gasleft();
        assertEq(_read(token).quote, q, "launched under another quote");
        if (devBuy != 0) assertGt(IERC20(token).balanceOf(creator), 0, "the dev buy did not execute");
        emit log_named_uint(label, used);
    }
}
