// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {console2} from "forge-std/console2.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {ArgusFeeLocker} from "../../src/ArgusFeeLocker.sol";
import {ArgusPortal, LaunchParams, TokenMeta} from "../../src/ArgusPortal.sol";
import {ArgusTaxProcessor} from "../../src/ArgusTaxProcessor.sol";
import {ArgusTaxToken} from "../../src/ArgusTaxToken.sol";
import {
    INonfungiblePositionManager,
    IUniswapV3Factory,
    IUniswapV3Pool
} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusConstants, TaxConfig} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {RawPoolSwapper} from "../utils/Fixtures.sol";

/// @title ArgusShadowAcquire
/// @notice A rehearsal of the acquisition the operator is about to pay for:
///         launch at a $3,000 FDV on a 1,000,000,000 supply with 1%/1% taxes,
///         then have ten separate funded addresses buy 3% of supply each, in
///         sequence, through the real SwapRouter02 on forked Arc mainnet.
///
/// @dev WHY THIS FILE EXISTS. `tools/wallets.mjs --plan-fdv 3000 --target 30
///      --max-share 3` prints a total of $1,298.701299 and a per-wallet cost
///      curve rising from $0.000003124 to $0.000005930 per token. That number
///      is produced by an OFF-CHAIN model that has never been checked against
///      the contracts it claims to predict, and it is about to size a real
///      ~$1,300 purchase. This file makes the claim falsifiable.
///
///      THE MODEL, STATED AS A FORMULA so it can be attacked rather than
///      admired. Buying a fraction `f` of the supply off a single-sided v3
///      range that holds the WHOLE supply and zero quote costs
///
///          cost = FDV_open * f/(1-f) / (1 - poolFee)
///
///      because the range's virtual token reserve is the supply itself, so
///      removing `f` of it moves `sqrtP` by exactly `1/(1-f)`. At f = 0.30 and
///      a 1% pool that is 3000 * 0.428571 / 0.99 = $1,298.701299 - the
///      planner's figure to the last printed digit. The model therefore has
///      exactly ONE free parameter, `FDV_open`, and this whole exercise
///      reduces to: does the Portal open where the planner assumes it does?
///
///      WHAT IS MEASURED AND WHAT IS ASSUMED. Nothing here re-implements
///      Uniswap. The USDC needed for a given token amount is read out of the
///      deployed pool itself, by running a real exact-OUTPUT swap inside a
///      state snapshot and reading the input leg the pool charged, then
///      rolling the snapshot back. The leg that is kept is then an
///      exact-INPUT swap through SwapRouter02 for that amount, which is the
///      call `tools/supply-buy.mjs` actually sends. That mirrors
///      `supply-buy.mjs`'s own `solveUsdcIn` - a closed-form inverse followed
///      by a forward-quote nudge - except every number comes from the pool.
///
///      WHAT THIS CANNOT PROVE, as prominently as what it can:
///
///        1. USDC MOVES THROUGH A SHIM. Arc's USDC mutating paths are node
///           precompiles whose on-chain code is a single `0xef` byte; revm
///           cannot execute them. See the real/emulated table on
///           {ArcPoolFixture}. Every dollar figure below is a shim's
///           bookkeeping of a real Uniswap swap, not a real USDC transfer.
///        2. GAS IS NOT CHARGED. Foundry does not deduct gas from the caller
///           in a test, and on Arc gas and quote are the same balance. So the
///           planner's $0.25-per-wallet buffer, its $0.18 burn estimate and
///           its claim that a wallet cannot spend its whole balance are all
///           UNTESTED here. This measures pool cost only.
///        3. IT IS NOT THE DEPLOYED PORTAL. The live Portal landed at block
///           18,298,472 and {ArcPoolFixture-FORK_BLOCK} is 18,050,000, so it
///           does not exist in this fork. A fresh Portal is deployed with the
///           same immutables DEPLOYED.md records for the live one. Same
///           configuration, different address.
///        4. NOBODY ELSE TRADES. The planner says this too and it is the
///           assumption most likely to be false in production: a launch is
///           public the moment it lands.
///
///      WHAT SURVIVES THE SHIM ANYWAY, because listing only (1) undersells this
///      file. The shim makes a USDC `transfer` move a balance; it computes
///      nothing. The pool's `amountIn` is real Uniswap arithmetic, and the pool
///      would revert on its own balance check if the shim under-credited it. So:
///
///        - The dollar TOTAL is corroborated by a quantity the shim never
///          touches. {_assertClosedForm} checks it against `launchFdv()`, which
///          is pure tick arithmetic over ordinary pool storage, and they agree to
///          1e-6 in every mode and both orderings.
///        - The price ratios (2.0408x, 2.0586x, the 2.0200% ordering spread) come
///          from `slot0`.
///        - The 29.70% and 30.00% landings and the tax pot are {ArgusTaxToken}
///          storage.
///
///      What genuinely rests on the shim is the wallet-balance bookkeeping:
///      `usdcSpent6` read off `.balance`, and the gas-buffer assertion, which
///      item (2) already says proves nothing.
///
///      THE TOOL MOVED UNDER THIS FILE, TWICE, 2026-08-30. `wallets.mjs` was
///      patched to snap its constructed pool to a tick (22ea7d4), and then again
///      to port {ArgusPortal-_alignToSpacing} exactly and to price off the COMMON
///      leg rather than the lucky one (20437f9). As of 20437f9 the same command
///      prints $1,314.475598, not the $1,298.701313 frozen below. The constants
///      below are still the ORIGINAL claim, on purpose: they are the figure the
///      acquisition was actually sized against, and freezing them is what keeps
///      this file a record rather than a mirror of whatever the tool says today.
///
///      NEITHER PATCH CLOSES THE GAP, AND THE SIGN HAS FLIPPED. The tool now
///      prices the token1 leg, which this file measures at $1,311.669853, so its
///      $1,314.475598 is 0.214% DEAR where the earlier version was light. The
///      cause did not move: `const L` is computed from the UNSNAPPED `Pa` while
///      `sqrtP` is built from the snapped one. A constant-liquidity range holds
///      `L/sqrt(P)` tokens, so mixing the two makes its virtual token reserve
///      `sqrt(3000/3029.957) = 0.99504` times the supply it claims to hold, and
///      a pool holding half a percent LESS token than it says is 0.21% too dear
///      to buy. Moving the `const L` line below the snap and feeding it the
///      snapped price is the whole fix: worked through off-tool as plain
///      arithmetic it yields $1,311.669843 against the $1,311.669853 measured
///      here, agreement to one part in 1e8. This file does not apply that fix -
///      `wallets.mjs` is not its to edit - it is the reference showing what
///      applying it should produce. {_assertClosedForm} is that reference.
contract ArgusShadowAcquireTest is ArcPoolFixture {
    /*//////////////////////////////////////////////////////////////
                        THE OPERATOR'S LAUNCH
    //////////////////////////////////////////////////////////////*/

    uint256 internal constant SUPPLY = 1_000_000_000e18;

    /// @dev The number handed to `--plan-fdv`. What the operator ASKS for; not,
    ///      as the rest of this file shows, what the Portal opens at.
    uint256 internal constant START_FDV = 3_000e6;
    uint256 internal constant BOND_FDV = 69_000e6;

    uint16 internal constant BUY_TAX_BPS = 100; // 1%
    uint16 internal constant SELL_TAX_BPS = 100; // 1%

    /// @dev Ten wallets, 3% of supply each, per `--target 30 --max-share 3`.
    uint256 internal constant WALLETS = 10;
    uint256 internal constant SHARE_BPS = 300; // 3.00% of supply per wallet

    /*//////////////////////////////////////////////////////////////
                    THE PLANNER'S CLAIM, COPIED VERBATIM
    //////////////////////////////////////////////////////////////*/

    /// @dev Copied from the tool's own stdout, not re-derived here. The run was
    ///        node tools/wallets.mjs --plan-fdv 3000 --target 30 --max-share 3
    ///      and its "WHAT THE SPLIT COSTS" block prints both of these to six
    ///      decimal places. The 10-wallet figure is 14 units higher purely
    ///      because each wallet's slice rounds independently.
    uint256 internal constant PLANNED_TOTAL_ONE_WALLET_6 = 1_298_701_299;
    uint256 internal constant PLANNED_TOTAL_TEN_WALLETS_6 = 1_298_701_313;

    /// @dev The planner's per-wallet "buy" column, in 6dp USDC units. Copied
    ///      from its FUNDING table, which prints to the cent; the WHAT IT COSTS
    ///      table above it rounds to whole dollars and is useless for this.
    function _plannedWalletUsdc6() internal pure returns (uint256[10] memory p) {
        p = [
            uint256(93_720_000),
            99_700_000,
            106_270_000,
            113_520_000,
            121_530_000,
            130_420_000,
            140_330_000,
            151_410_000,
            163_850_000,
            177_900_000
        ];
    }

    /// @dev The planner's opening spot price in {ArcPoolFixture-usdc6PerToken18X18}
    ///      units: $0.000003000 per token is 3 USDC 6dp-units per whole token,
    ///      scaled by 1e18. It is the single parameter its cost model rests on.
    ///
    ///      THE ORIGINAL ASSUMPTION, and it must stay that. This is the exact
    ///      $3,000 the tool was asked for, which the tool used AS the opening
    ///      price. At 20437f9 it prints $0.000003029 instead, having learnt both
    ///      about the snap and that the dearer leg is the common one. This
    ///      constant pairs with the frozen totals above and the two only mean
    ///      anything together, so refreshing this one against a current run
    ///      would silently turn the rescale below into nonsense.
    uint256 internal constant PLANNER_SPOT_X18 = 3e18;

    /*//////////////////////////////////////////////////////////////
                                 STATE
    //////////////////////////////////////////////////////////////*/

    ArgusPortal internal portal;

    address internal tokenImpl;
    address internal processorImpl;
    address internal trackerImpl;
    address internal lockerImpl;

    address internal creator;
    address internal treasury;

    RawPoolSwapper internal probe;

    function setUp() public {
        setUpArcFork();

        tokenImpl = address(new ArgusTaxToken());
        processorImpl = address(new ArgusTaxProcessor());
        trackerImpl = address(new ArgusDividendTracker());
        lockerImpl = address(new ArgusFeeLocker());

        creator = makeAddr("ark shadow creator");
        treasury = makeAddr("ark shadow treasury");

        // The immutables DEPLOYED.md records for the live Portal at
        // 0x31198FF00ADE358Ce533e8eA728e25E4810d5756. Mirrored, not reachable:
        // that Portal is deployed 248,472 blocks after this fork.
        portal = new ArgusPortal(
            IUniswapV3Factory(Arc.V3_FACTORY),
            INonfungiblePositionManager(Arc.NPM),
            tokenImpl,
            processorImpl,
            trackerImpl,
            lockerImpl,
            treasury,
            100, // argusFeeBps: 1% of the tax stream
            1_000, // lockerTreasuryBps: 10% of LP fees
            10_000 // devBuyMaxBps: no cap
        );

        probe = new RawPoolSwapper();
    }

    /*//////////////////////////////////////////////////////////////
                                LAUNCH
    //////////////////////////////////////////////////////////////*/

    function _cfg() internal view returns (TaxConfig memory) {
        return TaxConfig({
            buyTaxBps: BUY_TAX_BPS,
            sellTaxBps: SELL_TAX_BPS,
            creatorBps: 3_000,
            burnBps: 2_000,
            dividendBps: 5_000,
            creatorWallet: creator,
            taxDuration: 0,
            minimumShareBalance: 0
        });
    }

    function _params() internal view returns (LaunchParams memory) {
        return _paramsAt(START_FDV);
    }

    function _paramsAt(uint256 startFdvUsdc6) internal view returns (LaunchParams memory) {
        return LaunchParams({
            name: "Argus Shadow",
            symbol: "ARKS",
            totalSupply: SUPPLY,
            startFdvUsdc6: startFdvUsdc6,
            bondFdvUsdc6: BOND_FDV,
            tax: _cfg()
        });
    }

    function _meta() internal pure returns (TokenMeta memory) {
        return TokenMeta({imageURI: "ipfs://shadow", website: "", twitter: "", telegram: ""});
    }

    /// @dev A user salt landing the requested side of `0x3600`. Mirrors
    ///      {ArgusPortalLaunchTest-_saltFor}: `_grindSalt`'s first candidate is the
    ///      one it returns on a fresh fork, so this can be computed locally
    ///      instead of paying for a few thousand `getPool` calls over RPC.
    ///
    ///      Both orderings are run because the operator does not get to choose:
    ///      the address is ground at launch and roughly one token in five sorts
    ///      below USDC.
    ///
    ///      THE `code.length` CHECK IS LOAD-BEARING and is the one line that
    ///      differs from {ArgusPortalLaunchTest-_saltFor}. Tests here launch TWICE
    ///      from the same creator, and without it the second call hands back a
    ///      salt whose address is already occupied by the first token. The
    ///      Portal then grinds past it to `tries == 1`, which lands wherever it
    ///      lands - and the assertion in {_launch} fires on an ordering nobody
    ///      chose. Skipping occupied candidates keeps `tries == 0` the answer,
    ///      which is what makes this shortcut legitimate at all.
    function _saltFor(bool wantTokenIsToken0) internal view returns (bytes32) {
        for (uint256 i; i < 4_000; ++i) {
            bytes32 userSalt = bytes32(i);
            bytes32 tokenSalt = bytes32(uint256(keccak256(abi.encode(creator, userSalt))));
            address predicted = Clones.predictDeterministicAddress(tokenImpl, tokenSalt, address(portal));
            if (predicted.code.length != 0) continue;
            if ((uint160(predicted) < uint160(Arc.USDC)) == wantTokenIsToken0) return userSalt;
        }
        revert("no salt lands that ordering");
    }

    function _launch(bool tokenIsToken0) internal returns (address token, address pool) {
        return _launchAt(tokenIsToken0, START_FDV);
    }

    function _launchAt(bool tokenIsToken0, uint256 startFdvUsdc6)
        internal
        returns (address token, address pool)
    {
        bytes32 salt = _saltFor(tokenIsToken0);

        // THE ORDERING IS KNOWABLE BEFORE COMMITTING, and that is the practical
        // answer to the 2.02% coin flip measured below: {ArgusPortal-predictToken}
        // returns the address the grind will hand this salt, and the address IS
        // the leg. An operator can read it, and re-roll the salt, without
        // launching anything.
        //
        // ONLY BEFOREHAND. `predictToken` returns the next FREE address, so once
        // the launch has taken that slot the same call answers with a different
        // one. Asking after the fact is not a way to check what happened - this
        // assertion was written that way first and failed exactly like that.
        address predicted = portal.predictToken(creator, salt);
        assertEq(
            uint160(predicted) < uint160(Arc.USDC),
            tokenIsToken0,
            "predictToken disagrees with where the launch will land"
        );

        vm.prank(creator);
        token = portal.launch(_paramsAt(startFdvUsdc6), _meta(), salt);
        (,,,,, pool,,,,) = portal.launches(token);
        assertEq(token, predicted, "the launch did not land where predictToken said it would");
        assertEq(uint160(token) < uint160(Arc.USDC), tokenIsToken0, "launch landed the wrong side of USDC");
    }

    /*//////////////////////////////////////////////////////////////
             LANDMARK - WHERE THE PORTAL ACTUALLY OPENS
    //////////////////////////////////////////////////////////////*/

    /// @notice The one parameter the planner's cost model rests on, measured.
    ///
    /// @dev Read this before reading anything else in the file. The planner
    ///      prices the FDV it was ASKED for. {ArgusPortal-_tickForFdv} snaps the
    ///      opening tick to the 1% tier's spacing of 200, so the Portal opens at
    ///      a valuation up to ~1% away from the request, and the Portal's own
    ///      {ArgusPortal-launchFdv} says so in its NatSpec. Everything the model
    ///      gets wrong is downstream of this number.
    function test_Landmark_WhereTheLaunchActuallyOpens() public {
        _landmark(true);
        _landmark(false);
    }

    function _landmark(bool tokenIsToken0) internal {
        (address token, address pool) = _launch(tokenIsToken0);
        (, int24 tickStart,,,,,,,,) = portal.launches(token);
        (uint160 sqrtP, int24 tick,,,,,) = IUniswapV3Pool(pool).slot0();
        (uint256 openFdv6, uint256 bondFdv6) = portal.launchFdv(token);

        uint256 spotX18 = usdc6PerToken18X18(pool);
        uint256 poolTokens = IERC20(token).balanceOf(pool);
        uint256 deadTokens = IERC20(token).balanceOf(ArgusConstants.DEAD);

        console2.log(tokenIsToken0 ? "--- ordering: token is token0" : "--- ordering: token is token1");
        console2.log("  tickStart              ", tickStart);
        console2.log("  slot0 tick             ", tick);
        console2.log("  slot0 sqrtPriceX96     ", uint256(sqrtP));
        console2.log("  FDV asked   (usdc6)    ", START_FDV);
        console2.log("  FDV opened  (usdc6)    ", openFdv6);
        console2.log("  FDV bond    (usdc6)    ", bondFdv6);
        console2.log("  spot X18 measured      ", spotX18);
        console2.log("  spot X18 planner       ", PLANNER_SPOT_X18);
        console2.log("  spot ratio x 1e6       ", (spotX18 * 1e6) / PLANNER_SPOT_X18);
        console2.log("  pool token balance     ", poolTokens);
        console2.log("  residue burned to DEAD ", deadTokens);
        console2.log("  supply                 ", IERC20(token).totalSupply());

        // The Portal opens at a snapped tick, never at the requested FDV. Both
        // orderings land within one spacing step, which is ~2.02% wide.
        assertTrue(openFdv6 != START_FDV, "the Portal opened at exactly the requested FDV: the snap is gone");
        assertApproxEqRel(openFdv6, START_FDV, 2.02e16, "the opening FDV is more than one spacing step away");

        // The residue burn is dust, and that matters: the whole cost model
        // treats the pool's virtual token reserve as the supply, and the residue
        // is the difference. Measured rather than assumed, because
        // {ArgusPortal-_mintCurve} would accept up to supply/1000.
        assertEq(poolTokens + deadTokens, SUPPLY, "supply is unaccounted for after the launch");
        assertLt(deadTokens, SUPPLY / 1e12, "the residue is large enough to move the cost model");
    }

    /// @notice The Portal snaps to the NEAREST multiple of 200, not downward.
    ///
    /// @dev The $3,000 case cannot tell the two apart, and that is exactly why
    ///      this test exists. Its exact tick lands on -403499.x, so
    ///      `getTickAtSqrtRatio` floors it to -403500 and that is EXACTLY the tie
    ///      point of {ArgusPortal-_alignToSpacing} (`r <= -100`), where round-to-
    ///      nearest-ties-away and round-down give the same answer. A planner that
    ///      modelled the snap as `floor(tick/200)*200` would agree at $3,000 and
    ///      be a full spacing step - 2.02% - wrong at half of all other inputs.
    ///
    ///      $3,015 is one of those inputs: 10000.5 ticks per unit of log price
    ///      puts its exact tick near -403449, which rounds UP to -403400 and
    ///      floors DOWN to -403600. So the assertion is `openFdv > requested`,
    ///      which a downward model can never produce.
    ///
    ///      Both legs land on the same valuation here, unlike at $3,000. The
    ///      2.02% ordering spread is a property of WHERE the request falls
    ///      against the tick grid, not a standing feature of the Portal.
    function test_Landmark_ThePortalSnapsToTheNearestTick() public {
        uint256 midSpacingFdv = 3_015e6;

        (address t0,) = _launchAt(true, midSpacingFdv);
        (address t1,) = _launchAt(false, midSpacingFdv);
        (, int24 tick0,,,,,,,,) = portal.launches(t0);
        (, int24 tick1,,,,,,,,) = portal.launches(t1);
        (uint256 fdv0,) = portal.launchFdv(t0);
        (uint256 fdv1,) = portal.launchFdv(t1);

        console2.log("--- a request that lands mid-spacing");
        console2.log("  FDV asked   (usdc6)    ", midSpacingFdv);
        console2.log("  token0 tickStart       ", tick0);
        console2.log("  token0 FDV opened      ", fdv0);
        console2.log("  token1 tickStart       ", tick1);
        console2.log("  token1 FDV opened      ", fdv1);

        assertEq(tick0, -403_400, "token0 did not snap to the nearest multiple of 200");
        assertEq(tick1, 403_400, "token1 did not snap to the nearest multiple of 200");
        assertGt(fdv0, midSpacingFdv, "the Portal rounded the opening valuation DOWN");
        assertGt(fdv1, midSpacingFdv, "the Portal rounded the reversed leg's valuation DOWN");
        assertEq(fdv0, fdv1, "the two legs opened at different valuations for this request");
    }

    /*//////////////////////////////////////////////////////////////
                     MEASURING, NOT MODELLING

        Everything below reads its numbers out of the deployed pool. There
        is no second copy of Uniswap's arithmetic in this file, deliberately:
        a model checked against a re-implementation of the thing it models
        confirms self-consistency and nothing else.
    //////////////////////////////////////////////////////////////*/

    /// @dev Everything a probe must put back. A struct rather than three locals
    ///      because the alternative is stack-too-deep in the caller.
    struct PoolState {
        uint160 sqrtPriceX96;
        uint256 tokenBalance;
        uint256 usdcBalance;
    }

    function _poolState(address pool, address token) internal view returns (PoolState memory s) {
        (s.sqrtPriceX96,,,,,,) = IUniswapV3Pool(pool).slot0();
        s.tokenBalance = IERC20(token).balanceOf(pool);
        s.usdcBalance = IERC20(Arc.USDC).balanceOf(pool);
    }

    /// @dev The USDC the pool charges for exactly `wantGross` tokens, obtained by
    ///      RUNNING an exact-output swap against it and rolling the state back.
    ///
    ///      Exact-output is the pool's own inverse, which is why it is used here
    ///      rather than a closed form: `tools/supply-buy.mjs` solves the same
    ///      inverse in JavaScript, and re-deriving it in Solidity would compare
    ///      the model against a sibling of itself.
    ///
    ///      THE ROLLBACK IS CHECKED, not trusted. {ArcPoolFixture}'s HAZARD note
    ///      says a shim USDC move can outlive a reverting frame because `vm.deal`
    ///      is not journaled; snapshots are supposed to be the complete fix. If
    ///      they ever are not, every figure this file prints is nonsense and the
    ///      test would still be green, so the price and both pool balances are
    ///      asserted back to where they started.
    function _usdcInFor(address pool, address token, uint256 wantGross) internal returns (uint256 amountIn) {
        PoolState memory before = _poolState(pool, token);

        uint256 snap = vm.snapshotState();
        // Far more than any row needs, so the probe never runs out mid-swap and
        // reports a partial fill as a price.
        fundUsdc6(address(probe), 10_000_000e6);
        amountIn = _exactOutLeg(pool, token, wantGross);
        vm.revertToState(snap);

        PoolState memory restored = _poolState(pool, token);
        assertEq(restored.sqrtPriceX96, before.sqrtPriceX96, "the probe's price move survived the rollback");
        assertEq(restored.tokenBalance, before.tokenBalance, "the probe's token move survived the rollback");
        assertEq(restored.usdcBalance, before.usdcBalance, "the probe's USDC move survived the rollback");

        // The forward nudge, mirroring `supply-buy.mjs`'s `solveUsdcIn`: the
        // inverse rounds the input up, and this proves the forward direction
        // really clears the target rather than assuming the two agree. A
        // disagreement here would be a rounding bug in Uniswap, not in the plan,
        // so it is worth one extra probe to know.
        for (uint256 i; i < 8; ++i) {
            if (_tokensOutFor(pool, token, amountIn) >= wantGross) return amountIn;
            amountIn += 1; // one 6dp unit: $0.000001
        }
        revert("the forward quote never cleared the exact-output solve");
    }

    /// @dev Split out only because the two halves together are stack-too-deep.
    ///      Runs INSIDE the caller's snapshot, so it leaves the pool moved.
    function _exactOutLeg(address pool, address token, uint256 wantGross) private returns (uint256) {
        bool zeroForOne = usdcIsToken0(token);
        // Negative `amountSpecified` is v3's exact-OUTPUT mode. casting to
        // 'int256' is safe because wantGross is at most the supply, 1e27, some
        // 50 orders of magnitude below 2**255.
        // forge-lint: disable-next-line(unsafe-typecast)
        int256 exactOut = -int256(wantGross);
        (int256 amount0, int256 amount1) =
            probe.swap(pool, zeroForOne, exactOut, _limitFor(zeroForOne), address(probe));
        int256 usdcLeg = zeroForOne ? amount0 : amount1;
        int256 tokenLeg = zeroForOne ? amount1 : amount0;
        // Signs first, casts second. A pool that returned a nonsensical delta
        // would otherwise become a balance-sized uint and be reported as a price.
        require(usdcLeg > 0 && tokenLeg < 0, "probe: deltas came back with the wrong signs");
        // casting to 'uint256' is safe because the line above just proved both
        // of these are strictly positive.
        // forge-lint: disable-next-line(unsafe-typecast)
        require(uint256(-tokenLeg) == wantGross, "probe: the pool could not fill the exact output");
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint256(usdcLeg);
    }

    /// @dev The gross tokens `amountIn` buys, measured and rolled back.
    function _tokensOutFor(address pool, address token, uint256 amountIn) internal returns (uint256 out) {
        uint256 snap = vm.snapshotState();
        fundUsdc6(address(probe), amountIn);
        out = buyViaRawPool(pool, token, probe, amountIn, address(probe));
        vm.revertToState(snap);
    }

    /*//////////////////////////////////////////////////////////////
                             THE CAMPAIGN
    //////////////////////////////////////////////////////////////*/

    struct WalletRun {
        address wallet;
        uint256 usdcSpent6;
        uint256 tokensGross;
        uint256 tokensNet;
        uint256 spotBeforeX18;
        uint256 spotAfterX18;
        uint256 avgPaidX18;
        uint256 cumNet;
        uint256 cumUsdc6;
    }

    struct Campaign {
        address token;
        address pool;
        bool tokenIsToken0;
        bool grossedUpForTax;
        uint256 openFdv6;
        uint256 openSpotX18;
        uint256 endSpotX18;
        uint256 totalUsdc6;
        uint256 totalGross;
        uint256 totalNet;
        uint256 taxPot;
        WalletRun[10] rows;
    }

    /// @dev The gas buffer `wallets.mjs` puts in every wallet. Present so the
    ///      funding mirrors the plan's shape; it proves NOTHING, because Foundry
    ///      does not charge a test's gas to the caller and on Arc gas and quote
    ///      are one balance. The one real consequence of that rule - a wallet
    ///      cannot spend down to zero - is therefore untested here.
    uint256 internal constant GAS_BUFFER_6 = 250_000; // $0.25

    /// @notice Ten wallets buying 3% of supply each, in sequence, through the
    ///         real SwapRouter02.
    ///
    /// @param grossUpForTax  false replays the planner's rows literally: it asks
    ///        the pool for 3% and lets the 1% buy tax take its cut, which is
    ///        what `--plan-fdv` prices because it cannot read `currentTaxes()`
    ///        off a token that does not exist yet. true is what a real
    ///        `supply-buy.mjs` run against THIS token does, because the token
    ///        does expose `currentTaxes()` and `sizeBuy` then grosses the ask up
    ///        by `10000/(10000-100)`.
    function _runCampaign(bool tokenIsToken0, bool grossUpForTax) internal returns (Campaign memory c) {
        (c.token, c.pool) = _launch(tokenIsToken0);
        c.tokenIsToken0 = tokenIsToken0;
        c.grossedUpForTax = grossUpForTax;
        (c.openFdv6,) = portal.launchFdv(c.token);
        c.openSpotX18 = usdc6PerToken18X18(c.pool);

        uint256 wantNet = (SUPPLY * SHARE_BPS) / ArgusConstants.BPS;
        uint256 wantGross = grossUpForTax
            ? ((wantNet * ArgusConstants.BPS) + (ArgusConstants.BPS - BUY_TAX_BPS) - 1)
                / (ArgusConstants.BPS - BUY_TAX_BPS)
            : wantNet;

        for (uint256 i; i < WALLETS; ++i) {
            WalletRun memory r;
            r.wallet = makeAddr(string.concat("shadow w", vm.toString(i + 1)));
            r.spotBeforeX18 = usdc6PerToken18X18(c.pool);

            uint256 amountIn = _usdcInFor(c.pool, c.token, wantGross);

            // Funded just-in-time at the MEASURED need, not at the plan's
            // figure. Whether the plan's figure would have covered it is a
            // separate question, asked separately below, and mixing the two
            // would make a funding shortfall look like a pricing error.
            fundUsdc6(r.wallet, amountIn + GAS_BUFFER_6);
            uint256 balBefore = r.wallet.balance;

            // The 5% floor is `supply-buy.mjs`'s default `--slippage-bps 500`,
            // checked against the pool's GROSS delta because that is what the
            // router sees; the tax is skimmed after the router has counted.
            r.tokensGross = buyViaRouter02(
                c.token, r.wallet, amountIn, (wantGross * (ArgusConstants.BPS - 500)) / ArgusConstants.BPS
            );
            r.tokensNet = IERC20(c.token).balanceOf(r.wallet);
            r.spotAfterX18 = usdc6PerToken18X18(c.pool);

            // What left the wallet, read off the balance rather than taken from
            // the argument, so a router that overcharged would show up.
            r.usdcSpent6 = (balBefore - r.wallet.balance) / 1e12;
            assertEq(r.usdcSpent6, amountIn, "the wallet spent something other than the amount it sent");
            assertEq(r.wallet.balance / 1e12, GAS_BUFFER_6, "the gas buffer did not survive the buy");
            assertGe(r.tokensGross, wantGross, "the pool delivered less gross than the row asked for");

            // Per GROSS token, which is `buildPlan`'s own convention (it divides
            // `amountIn` by `gross`, not by `net`). Comparing this against the
            // planner's column per token LANDED would flatter the tax by 1%.
            r.avgPaidX18 = (r.usdcSpent6 * 1e18 * 1e18) / r.tokensGross;

            c.totalUsdc6 += r.usdcSpent6;
            c.totalGross += r.tokensGross;
            c.totalNet += r.tokensNet;
            r.cumNet = c.totalNet;
            r.cumUsdc6 = c.totalUsdc6;
            c.rows[i] = r;
        }

        c.endSpotX18 = usdc6PerToken18X18(c.pool);
        c.taxPot = IERC20(c.token).balanceOf(c.token);
        _assertUninterrupted(c);
    }

    /// @notice The cost model itself, asserted against the pool rather than
    ///         against any tool's copy of it:
    ///
    ///             cost = FDV_open * f/(1-f) / (1 - poolFee)
    ///
    ///         where `f` is the fraction of the range's virtual token reserve
    ///         being bought and `FDV_open` is the valuation the Portal ACTUALLY
    ///         opened at. This is the form a planner should implement, and it is
    ///         the reference any planner figure should be checked against.
    ///
    /// @param num  numerator of f/(1-f). 3/7 for f = 30%, 10/23 for f = 10/33.
    /// @param den  denominator of the same.
    ///
    /// @dev `* 100 / 99` is `/(1 - 0.01)`, the 1% tier's fee. The fee never
    ///      touches the PRICE - v3 removes it from the input before the price
    ///      step - which is why it appears here as a flat divisor and nowhere in
    ///      the 2.0408x expectation.
    ///
    ///      1e-6 is the stated tolerance and it is not slack: the residual is the
    ///      dust burned at `_mintCurve` plus the few parts per billion by which
    ///      an exact-input leg overshoots the exact-output solve it was sized
    ///      from. Both are measured elsewhere in this file.
    function _assertClosedForm(Campaign memory c, uint256 num, uint256 den) internal pure {
        assertApproxEqRel(
            c.totalUsdc6,
            (c.openFdv6 * num * 100) / (den * 99),
            1e12,
            "the campaign did not cost FDV_open * f/(1-f) / (1 - poolFee)"
        );
    }

    /// @dev The ten buys are ONE unbroken sequence against one pool: each wallet
    ///      opens at the price the last one left.
    ///
    ///      This is a check on the INSTRUMENT, not on the plan. Between every
    ///      pair of rows sit two or three probe swaps that are supposed to have
    ///      been rolled back. If a rollback ever leaked - which {ArcPoolFixture}'s
    ///      HAZARD note says is exactly what an un-journaled `vm.deal` would do
    ///      without snapshots - the price would jump here, every cost below it
    ///      would be measured against a pool nobody bought from, and the suite
    ///      would stay green. So it is asserted rather than assumed.
    function _assertUninterrupted(Campaign memory c) internal pure {
        assertEq(
            c.rows[0].spotBeforeX18, c.openSpotX18, "the first wallet did not start at the opening price"
        );
        for (uint256 i = 1; i < WALLETS; ++i) {
            assertEq(
                c.rows[i].spotBeforeX18,
                c.rows[i - 1].spotAfterX18,
                "something moved the pool between two wallets"
            );
        }
        assertEq(
            c.rows[WALLETS - 1].spotAfterX18, c.endSpotX18, "the pool moved after the last wallet bought"
        );
    }

    /*//////////////////////////////////////////////////////////////
                              REPORTING
    //////////////////////////////////////////////////////////////*/

    function _report(Campaign memory c) internal pure {
        console2.log("");
        console2.log(
            c.tokenIsToken0 ? "=== token is token0" : "=== token is token1",
            c.grossedUpForTax ? "| rows grossed up for the 1% buy tax" : "| the planner's rows, literally"
        );
        console2.log("  opening FDV (usdc6)    ", c.openFdv6, " asked ", START_FDV);
        console2.log("  opening spot X18       ", c.openSpotX18);
        console2.log("");
        console2.log(
            "  w | usdc6 spent | planner usdc6 | avg paid X18 | spot before X18 | spot after X18 | cum pctsup x1e4"
        );
        uint256[10] memory planned = _plannedWalletUsdc6();
        for (uint256 i; i < WALLETS; ++i) {
            console2.log(
                string.concat(
                    "  ",
                    vm.toString(i + 1),
                    " | ",
                    vm.toString(c.rows[i].usdcSpent6),
                    " | ",
                    vm.toString(planned[i]),
                    " | ",
                    vm.toString(c.rows[i].avgPaidX18),
                    " | ",
                    vm.toString(c.rows[i].spotBeforeX18),
                    " | ",
                    vm.toString(c.rows[i].spotAfterX18),
                    " | ",
                    vm.toString((c.rows[i].cumNet * 1_000_000) / SUPPLY)
                )
            );
        }
        console2.log("");
        console2.log("  TOTAL usdc6 measured   ", c.totalUsdc6);
        console2.log("  TOTAL usdc6 planned    ", PLANNED_TOTAL_TEN_WALLETS_6);
        console2.log("  gross tokens bought    ", c.totalGross);
        console2.log("  net  tokens landed     ", c.totalNet);
        console2.log("  net pct supply x 1e4   ", (c.totalNet * 1_000_000) / SUPPLY);
        console2.log("  tax pot held at token  ", c.taxPot);
        console2.log("  end spot X18           ", c.endSpotX18);
        console2.log("  end/open x 1e6         ", (c.endSpotX18 * 1e6) / c.openSpotX18);
    }

    /*//////////////////////////////////////////////////////////////
                THE PLANNER'S ROWS, RUN AGAINST THE POOL
    //////////////////////////////////////////////////////////////*/

    function test_ShadowAcquire_PlannerRows_TokenIsToken0() public {
        Campaign memory c = _runCampaign(true, false);
        _report(c);
        _assertPlannerRows(c);

        // token0's exact tick floors onto the tie point of
        // {ArgusPortal-_alignToSpacing} and aligns away from zero, so the pool
        // opens HALF a spacing step - 1.0013% measured - cheaper than the
        // request, and the frozen plan OVERSTATES. Its funding column therefore
        // covers every row with change to spare.
        //
        // Read this next to the odds, not on its own: this is the ~21% leg. The
        // reassuring case is the rare one. See the note on
        // {test_ShadowAcquire_TheOrderingDecidesTheBill}.
        assertLt(c.totalUsdc6, PLANNED_TOTAL_TEN_WALLETS_6, "token0 did not come in under the plan");
        uint256[10] memory planned = _plannedWalletUsdc6();
        for (uint256 i; i < WALLETS; ++i) {
            assertGt(planned[i], c.rows[i].usdcSpent6, "a token0 row cost more than the plan funded");
        }
    }

    function test_ShadowAcquire_PlannerRows_TokenIsToken1() public {
        Campaign memory c = _runCampaign(false, false);
        _report(c);
        _assertPlannerRows(c);

        // token1's mirror-image tick aligns the other way, so the pool opens
        // HALF a spacing step - 0.9986% measured - DEARER than the request and
        // the frozen plan UNDERSTATES, not by a rounding amount. The two legs
        // are therefore a FULL step apart from each other while each sits half a
        // step from the request. And this is the COMMON leg, roughly 4 launches
        // in 5.
        //
        // WHAT THAT DOES TO FUNDING, in two regimes, because the answer changed
        // when the tool did. `supply-buy.mjs` re-quotes each wallet and then
        // refuses any that holds less than the fresh quote plus the gas buffer
        // (`execute`: the `bal6 < solved.amountIn + gasBuffer6` throw). Against
        // the FROZEN table below, whose SEND column is buy+$0.25 off a $3,000
        // opening price, every row is short and the campaign stops at wallet 1.
        // Against the tool at 20437f9, which prices this leg, the untaxed rows
        // clear by about a cent - w01 sends $94.92 against the $94.91 measured
        // here - so a run would proceed. It still stops at wallet 1 once the
        // buy tax is grossed up, because that row needs $95.89. See
        // {test_ShadowAcquire_TheWorstCaseBill}.
        assertGt(c.totalUsdc6, PLANNED_TOTAL_TEN_WALLETS_6, "token1 did not come in over the plan");
        uint256[10] memory planned = _plannedWalletUsdc6();
        for (uint256 i; i < WALLETS; ++i) {
            assertLt(planned[i], c.rows[i].usdcSpent6, "a token1 row was covered by the plan's funding");
        }
    }

    /// @dev Shared body. Stated as four separate claims because they fail for
    ///      four different reasons and a caller reading a failure needs to know
    ///      which one broke.
    function _assertPlannerRows(Campaign memory c) internal pure {
        uint256 wantGross = (SUPPLY * SHARE_BPS) / ArgusConstants.BPS;

        // CLAIM 1 - the 1% buy tax leaves every wallet short of its row, and the
        // shortfall is not a rounding artefact: it is 1% of every row, held at
        // the token contract's own address until someone calls `swapBack()`.
        for (uint256 i; i < WALLETS; ++i) {
            uint256 gross = c.rows[i].tokensGross;
            assertEq(
                c.rows[i].tokensNet,
                gross - (gross * BUY_TAX_BPS) / ArgusConstants.BPS,
                "a wallet netted something other than its gross less the buy tax"
            );
            assertLt(c.rows[i].tokensNet, wantGross, "a wallet landed its full 3% despite the buy tax");
        }
        assertApproxEqRel(
            c.totalNet, (SUPPLY * 2_970) / ArgusConstants.BPS, 1e12, "the fleet did not land 29.7%"
        );
        assertEq(c.taxPot, c.totalGross - c.totalNet, "the missing tokens are not in the tax pot");
        assertApproxEqRel(
            c.taxPot, (SUPPLY * 30) / ArgusConstants.BPS, 1e12, "the tax pot is not 0.3% of supply"
        );

        // CLAIM 2 - the cost model is EXACT except for its one free parameter.
        // Scaling the planner's total by the ratio of the measured opening price
        // to the $0.000003000 it assumed reproduces the measured total to within
        // 0.01%, in both orderings. That is the finding: the shape of the model
        // is right and its base price is wrong.
        _assertClosedForm(c, 3, 7);
        uint256 rescaled = (PLANNED_TOTAL_TEN_WALLETS_6 * c.openSpotX18) / PLANNER_SPOT_X18;
        assertApproxEqRel(c.totalUsdc6, rescaled, 1e14, "the planner is wrong by more than its opening price");

        // ...and the figure the acquisition was sized against is off by about a
        // percent - measured, 1.0013% on token0 and 0.9986% on token1 - which is
        // half a tick-spacing step and nothing else.
        //
        // THE UPPER BOUND IS DELIBERATELY INERT AS A PRECISION CHECK, and saying
        // so is more honest than pretending it is tight. 2.02e16 is a FULL
        // spacing step and the measured deviation is half of one, so this would
        // still pass if the snap went twice as far as it does. It is a coarse
        // both-directions sanity rail, nothing more. What actually pins the
        // magnitude is {_assertClosedForm} two lines up, at 1e-6 against a
        // quantity the shim never touches; what pins the DIRECTION is the strict
        // inequality in each of the two callers, which perturbing the request to
        // a mid-spacing FDV really does break.
        //
        // The lower bound holds the FROZEN constant at arm's length: the gap must
        // stay above 0.1%. That is a claim about the CONTRACTS, not about the
        // tool - `wallets.mjs` can be fixed all it likes without touching this,
        // which is the point of freezing. What would legitimately break it is the
        // Portal ceasing to snap, or the 1% tier's spacing changing, and either
        // of those should stop the suite and be re-measured.
        assertApproxEqRel(
            c.totalUsdc6, PLANNED_TOTAL_TEN_WALLETS_6, 2.02e16, "off by more than one spacing step"
        );
        uint256 gap = c.totalUsdc6 > PLANNED_TOTAL_TEN_WALLETS_6
            ? c.totalUsdc6 - PLANNED_TOTAL_TEN_WALLETS_6
            : PLANNED_TOTAL_TEN_WALLETS_6 - c.totalUsdc6;
        assertGt(
            gap * 1_000,
            PLANNED_TOTAL_TEN_WALLETS_6,
            "the planner now agrees to within 0.1%: re-read this file"
        );

        // CLAIM 3 - the price ends at 1/(1-0.3)^2 = 2.0408x. Buying 30% of a
        // single-sided range's only reserve moves sqrtP by exactly 1/0.7, and
        // the fee never enters: v3 takes it off the input before the price step.
        assertApproxEqRel(c.endSpotX18, (c.openSpotX18 * 100) / 49, 1e14, "the price did not end at 2.0408x");

        // CLAIM 4 - each wallet pays more than the last, and the escalation is
        // the planner's, rescaled by the same single factor as the total.
        uint256[10] memory plannedAvg = _plannedAvgX18();
        uint256[10] memory planned = _plannedWalletUsdc6();
        for (uint256 i; i < WALLETS; ++i) {
            if (i > 0) {
                assertGt(
                    c.rows[i].avgPaidX18,
                    c.rows[i - 1].avgPaidX18,
                    "a wallet paid no more per token than the last"
                );
            }
            assertApproxEqRel(
                c.rows[i].avgPaidX18,
                (plannedAvg[i] * c.openSpotX18) / PLANNER_SPOT_X18,
                1e15,
                "a wallet's average price is not the planner's, rescaled"
            );
            assertApproxEqRel(
                c.rows[i].usdcSpent6,
                (planned[i] * c.openSpotX18) / PLANNER_SPOT_X18,
                1e15,
                "a wallet's cost is not the planner's, rescaled"
            );
        }
    }

    /// @dev The planner's `avg $/token` column, in the same 1e18-scaled
    ///      USDC-6dp-per-whole-token unit {ArcPoolFixture-usdc6PerToken18X18}
    ///      uses. $0.000003124 per token is 3.124 6dp-units per token, so
    ///      3.124e18. Four significant figures is all the tool prints, which is
    ///      why the assertions above allow 0.1%.
    function _plannedAvgX18() internal pure returns (uint256[10] memory p) {
        p = [
            uint256(3.124e18),
            3.323e18,
            3.542e18,
            3.784e18,
            4.051e18,
            4.347e18,
            4.677e18,
            5.047e18,
            5.461e18,
            5.93e18
        ];
    }

    /*//////////////////////////////////////////////////////////////
          THE COST IS NOT ORDERING-INDEPENDENT, WHICH THE PLAN SAYS
    //////////////////////////////////////////////////////////////*/

    /// @notice `wallets.mjs` states, in a comment beside the pool it constructs,
    ///         that "the COST of buying a share of supply off a single-sided
    ///         range is identical either way, only the internal algebra
    ///         differs", and so it picks one orientation. The algebra claim is
    ///         true. The COST claim is not, and this is the number.
    ///
    /// @dev The cause is not in the quote maths at all, which is why the tool
    ///      could not see it until it was told. At 20437f9 `wallets.mjs` does
    ///      disclose both legs and deliberately prices the dearer one - but the
    ///      comment quoted above still stands beside its constructed pool, a few
    ///      lines from the disclosure that contradicts it.
    ///
    ///      THE MECHANISM, which is NOT "one snaps and the other does not".
    ///      {ArgusPortal-_tickForFdv} takes `getTickAtSqrtRatio` of the requested
    ///      price and then {ArgusPortal-_alignToSpacing} rounds that to the 1%
    ///      tier's spacing of 200. The two orderings' EXACT ticks really are
    ///      mirror images, -403499.36 and +403499.36. `getTickAtSqrtRatio`
    ///      FLOORS, and flooring is not symmetric about zero: the first becomes
    ///      -403500 and the second +403499, which are no longer mirrors. -403500
    ///      has remainder -100, exactly the tie {ArgusPortal-_alignToSpacing}
    ///      rounds AWAY from zero, and lands on -403600. +403499 has remainder
    ///      +99 and rounds toward zero, landing on +403400. Each moved about half
    ///      a step in tick and both moved DOWN, but the token1 pair quotes the
    ///      price inverted, so the two dollar valuations move in opposite
    ///      directions and the legs end up a FULL spacing apart. One spacing step
    ///      is 1.0001^200: 2.0200% of price and therefore 2.0200% of the bill.
    ///      Measured here, $25.971514 on $1,285.698339, which is 2.0200%.
    ///
    ///      THE DEAR LEG IS THE COMMON ONE, and an earlier version of this
    ///      comment said the reverse. `0x3600...0000` sits about 21% up the
    ///      address space, so roughly FOUR launches in five sort ABOVE USDC -
    ///      that is the token1 ordering, which is the leg measured dearer here.
    ///      One in five sorts BELOW and gets the cheap leg. {_saltFor} states
    ///      the same fact the right way round, as does {ArgusPortal-_tickForFdv}'s
    ///      own NatSpec and `wallets.mjs`, which prices this leg for exactly
    ///      that reason. Getting it backwards frames the expensive outcome as a
    ///      tail when it is the mode, on a decision worth $1,300.
    ///
    ///      IT IS A COIN FLIP BUT NOT A FORCED ONE. Which side a launch lands on
    ///      is decided by {ArgusPortal-_grindSalt}, from a hash of the creator's
    ///      address and salt, and {ArgusPortal-predictToken} is an external view
    ///      that returns that address - and therefore that leg - before anything
    ///      is committed. {_launchAt} asserts precisely this. An operator who
    ///      cares can re-roll the salt off-chain until `predictToken` answers
    ///      below `0x3600`, at an expected cost of about five reads.
    function test_ShadowAcquire_TheOrderingDecidesTheBill() public {
        Campaign memory zero = _runCampaign(true, false);
        Campaign memory one = _runCampaign(false, false);

        console2.log("");
        console2.log("=== the same campaign, both orderings");
        console2.log("  token0 opening FDV     ", zero.openFdv6);
        console2.log("  token1 opening FDV     ", one.openFdv6);
        console2.log("  token0 total usdc6     ", zero.totalUsdc6);
        console2.log("  token1 total usdc6     ", one.totalUsdc6);
        console2.log("  planner total usdc6    ", PLANNED_TOTAL_TEN_WALLETS_6);
        console2.log("  spread usdc6           ", one.totalUsdc6 - zero.totalUsdc6);
        console2.log(
            "  spread x 1e6 of token0 ", ((one.totalUsdc6 - zero.totalUsdc6) * 1e6) / zero.totalUsdc6
        );

        // The same token count either way, so what follows is a PRICE difference
        // and nothing else. Not exactly equal: the exact-input leg overshoots the
        // exact-output solve by a few parts per billion and the two orderings
        // round differently, which is 8 orders of magnitude below the spread
        // being measured.
        assertApproxEqRel(
            zero.totalGross, one.totalGross, 1e10, "the two orderings bought different token counts"
        );
        assertApproxEqRel(
            zero.totalNet, one.totalNet, 1e10, "the two orderings landed different token counts"
        );

        // One full spacing step apart, ~2.02%, and the planner's single figure
        // sits between them so it can never be the answer for either.
        assertGt(one.totalUsdc6, zero.totalUsdc6, "the reversed ordering was not the dearer one");
        assertApproxEqRel(
            one.totalUsdc6,
            (zero.totalUsdc6 * 10202) / 10_000,
            1e15,
            "the spread is not one tick-spacing step"
        );
        assertLt(zero.totalUsdc6, PLANNED_TOTAL_TEN_WALLETS_6, "the plan is not above the cheap ordering");
        assertGt(one.totalUsdc6, PLANNED_TOTAL_TEN_WALLETS_6, "the plan is not below the dear ordering");
    }

    /*//////////////////////////////////////////////////////////////
        WHAT IT COSTS TO ACTUALLY HOLD 30%, WHICH IS NOT WHAT WAS QUOTED
    //////////////////////////////////////////////////////////////*/

    /// @notice The planner cannot read `currentTaxes()` off a token that does not
    ///         exist yet, so `--plan-fdv` prices the untaxed rows and warns that
    ///         the fleet will land short. A real `supply-buy.mjs` run against the
    ///         launched token DOES read it, grosses every ask up by
    ///         10000/9900, and lands the full 30% - for more money than was
    ///         quoted, on top of whatever the snap does.
    ///
    /// @dev Both runs are executed here rather than one being modelled, because
    ///      the difference between them is the number the operator is being
    ///      asked to spend and it should not come out of an equation.
    function test_ShadowAcquire_HoldingThirtyPercentCostsMoreThanQuoted() public {
        Campaign memory asPlanned = _runCampaign(true, false);
        Campaign memory asExecuted = _runCampaign(true, true);
        _report(asExecuted);

        console2.log("");
        console2.log("=== what the tax costs on top");
        console2.log("  planner rows  usdc6    ", asPlanned.totalUsdc6, " landed ", asPlanned.totalNet);
        console2.log("  grossed up    usdc6    ", asExecuted.totalUsdc6, " landed ", asExecuted.totalNet);
        console2.log("  extra usdc6            ", asExecuted.totalUsdc6 - asPlanned.totalUsdc6);
        console2.log("  quoted  usdc6          ", PLANNED_TOTAL_TEN_WALLETS_6);

        // The grossed-up rows land the target the operator actually asked for.
        assertApproxEqRel(
            asExecuted.totalNet,
            (SUPPLY * 3_000) / ArgusConstants.BPS,
            1e12,
            "the grossed-up fleet did not land 30%"
        );
        for (uint256 i; i < WALLETS; ++i) {
            assertGe(
                asExecuted.rows[i].tokensNet,
                (SUPPLY * SHARE_BPS) / ArgusConstants.BPS,
                "a grossed-up wallet still landed under its 3% row"
            );
        }

        // And they cost more, because 30.303% of the range is dearer than 30%.
        assertGt(asExecuted.totalUsdc6, asPlanned.totalUsdc6, "grossing up for the tax was free");
        _assertClosedForm(asPlanned, 3, 7);
        _assertClosedForm(asExecuted, 10, 23);

        // The price ends at 1/(1-10/33)^2 = (33/23)^2 = 2.0586x, not 2.0408x.
        // Claim 3 of the brief is therefore mode-dependent, and the mode that
        // actually runs is this one.
        assertApproxEqRel(
            asExecuted.endSpotX18,
            (asExecuted.openSpotX18 * 1089) / 529,
            1e14,
            "the grossed-up campaign did not end at 2.0586x"
        );
        assertApproxEqRel(
            asPlanned.endSpotX18,
            (asPlanned.openSpotX18 * 100) / 49,
            1e14,
            "the planner's rows did not end at 2.0408x"
        );
    }

    /// @notice The bill on the bad side of both coin flips: the dear ordering,
    ///         with the rows grossed up so the fleet really holds 30%. This is
    ///         the number to budget against, and it is also the LIKELY one - the
    ///         dear leg is roughly 4 launches in 5, and `supply-buy.mjs` grosses
    ///         up every non-exempt wallet on any token that answers
    ///         `currentTaxes()`, which an Argus token does.
    ///
    /// @dev "Neither variable is one the operator controls" is what this comment
    ///      used to say, and it is wrong on both counts. Both are knowable BEFORE
    ///      committing: the leg from {ArgusPortal-predictToken} (see {_launchAt}),
    ///      and the tax by passing `--buy-tax-bps 100` to `wallets.mjs`, which it
    ///      accepts. What the operator does not get is either of them by default
    ///      - `--plan-fdv` alone prices the untaxed rows and says so.
    function test_ShadowAcquire_TheWorstCaseBill() public {
        Campaign memory c = _runCampaign(false, true);
        _report(c);

        console2.log("");
        console2.log("=== worst case against the quote");
        console2.log("  measured usdc6         ", c.totalUsdc6);
        console2.log("  quoted   usdc6         ", PLANNED_TOTAL_TEN_WALLETS_6);
        console2.log("  over by  usdc6         ", c.totalUsdc6 - PLANNED_TOTAL_TEN_WALLETS_6);
        console2.log(
            "  over by  x 1e6         ",
            ((c.totalUsdc6 - PLANNED_TOTAL_TEN_WALLETS_6) * 1e6) / PLANNED_TOTAL_TEN_WALLETS_6
        );

        assertApproxEqRel(c.totalNet, (SUPPLY * 3_000) / ArgusConstants.BPS, 1e12, "the fleet did not land 30%");
        _assertClosedForm(c, 10, 23);
        assertGt(c.totalUsdc6, PLANNED_TOTAL_TEN_WALLETS_6, "the worst case came in under the quote");
        // Both effects compound: one spacing step up (~2.02% over the cheap
        // ordering, ~1.00% over the quote) and the tax gross-up (~1.45%).
        assertGt(
            c.totalUsdc6 * 100, PLANNED_TOTAL_TEN_WALLETS_6 * 102, "the worst case is under 2% over the quote"
        );
        assertLt(
            c.totalUsdc6 * 100, PLANNED_TOTAL_TEN_WALLETS_6 * 103, "the worst case is over 3% over the quote"
        );
    }

    /*//////////////////////////////////////////////////////////////
              THE ONE HEADLINE CLAIM THAT SURVIVES
    //////////////////////////////////////////////////////////////*/

    /// @notice `wallets.mjs` opens with "THE THING MOST PEOPLE GET WRONG": more
    ///         wallets does not cost more USDC for the same number of tokens,
    ///         because the pool charges for SIZE, not for how many addresses the
    ///         size arrives from. That one is TRUE, and it is worth saying so as
    ///         clearly as the parts that are not.
    ///
    /// @dev Measured against two separate launches of the same shape rather than
    ///      against the tool's own second simulation, which is the same code
    ///      priced twice and therefore cannot disagree with itself.
    ///
    ///      The residual gap is the ten independent roundings, which the tool
    ///      prices for itself: $0.000014 in the frozen run, $0.000013 at
    ///      20437f9, $0.000012 measured here. Right to within two 6dp units in
    ///      both versions, which is the whole point - it is the one number the
    ///      tool has never needed a contract to check.
    function test_ShadowAcquire_SplittingAcrossTenWalletsCostsNothingExtra() public {
        Campaign memory ten = _runCampaign(true, false);

        (address token, address pool) = _launch(true);
        uint256 wantGross = (SUPPLY * 3_000) / ArgusConstants.BPS;
        uint256 oneShot = _usdcInFor(pool, token, wantGross);

        address whale = makeAddr("shadow whale");
        fundUsdc6(whale, oneShot + GAS_BUFFER_6);
        uint256 gross = buyViaRouter02(token, whale, oneShot, 0);

        console2.log("");
        console2.log("=== one wallet against ten, same 30% of supply");
        console2.log("  ten wallets usdc6      ", ten.totalUsdc6);
        console2.log("  one wallet  usdc6      ", oneShot);
        console2.log("  ten wallets planned    ", PLANNED_TOTAL_TEN_WALLETS_6);
        console2.log("  one wallet  planned    ", PLANNED_TOTAL_ONE_WALLET_6);

        assertApproxEqRel(gross, wantGross, 1e10, "the single buy did not take the same 30%");
        assertApproxEqRel(
            oneShot, ten.totalUsdc6, 1e12, "splitting the buy across ten wallets changed the price"
        );
        // The tool predicts the split costs FRACTIONALLY more, from rounding each
        // slice independently. Directionally true here too.
        assertGe(ten.totalUsdc6, oneShot, "the split came in cheaper than the single buy");
    }
}
