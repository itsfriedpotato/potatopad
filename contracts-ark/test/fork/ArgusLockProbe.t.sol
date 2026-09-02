// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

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
import {TaxConfig} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";

/// @dev The NPM's own immutable. Never read anywhere in `src/`, `script/` or the
///      rest of `test/`, which is the point of reading it here.
interface INpmFactory {
    function factory() external view returns (address);
}

/// @dev The ERC-721 half of the real position manager. Declared in the test for
///      the same reason `ArgusPortalLifecycle.t.sol` declares it: these are the
///      functions `src/` must never be able to call.
interface INpmErc721 {
    function transferFrom(address from, address to, uint256 tokenId) external;
    function safeTransferFrom(address from, address to, uint256 tokenId) external;
    function ownerOf(uint256 tokenId) external view returns (address);
}

/// @notice Two probes on the LP lock that the existing suite does not make.
///
/// @dev NEITHER IS AN ESCAPE FROM THE LOCK. `ArgusPortalLifecycle._probeEscape`
///      already proves the position cannot leave. These cover the two claims
///      beside it that nothing checks:
///
///      1. `ArgusPortal` takes `v3Factory` and `positionManager` as two separate,
///         unvalidated immutables, and `ArgusFeeLocker.bindPosition` identifies a
///         pool by `(token0, token1, fee)` alone. A v3 pool is actually
///         identified by `(factory, token0, token1, fee)`. Both are only sound
///         while the NPM's own `factory()` is the factory the Portal was given,
///         and nothing anywhere asserts that. So assert it.
///
///      2. `ArgusFeeLocker.onERC721Received` is documented as closing the gap of
///         "a stranger `safeTransferFrom`-ing an unrelated position into an
///         unbound locker". It closes the `safeTransferFrom` door only. Plain
///         `transferFrom` never invokes the hook, so a stranger can strand any
///         position in any locker, bound or not. What matters is what that does
///         to the locker, and the answer is nothing - which is what this proves.
contract ArgusLockProbeTest is ArcPoolFixture {
    uint256 internal constant SUPPLY = 1_000_000_000e18;
    uint256 internal constant START_FDV = 2_500e6;
    uint256 internal constant BOND_FDV = 69_000e6;

    uint16 internal constant ARK_FEE_BPS = 100;
    uint16 internal constant LOCKER_TREASURY_BPS = 3_000;
    uint16 internal constant DEV_BUY_MAX_BPS = 200;

    ArgusPortal internal portal;
    address internal tokenImpl;
    address internal processorImpl;
    address internal trackerImpl;
    address internal lockerImpl;

    address internal creator;
    address internal creatorWallet;
    address internal treasury;
    address internal attacker;
    address internal buyer;

    function setUp() public {
        setUpArcFork();

        tokenImpl = address(new ArgusTaxToken());
        processorImpl = address(new ArgusTaxProcessor());
        trackerImpl = address(new ArgusDividendTracker());
        lockerImpl = address(new ArgusFeeLocker());

        creator = makeAddr("probeCreator");
        creatorWallet = makeAddr("probeCreatorWallet");
        treasury = makeAddr("probeTreasury");
        attacker = makeAddr("probeAttacker");
        buyer = makeAddr("probeBuyer");

        portal = new ArgusPortal(
            IUniswapV3Factory(Arc.V3_FACTORY),
            INonfungiblePositionManager(Arc.NPM),
            tokenImpl,
            processorImpl,
            trackerImpl,
            lockerImpl,
            treasury,
            ARK_FEE_BPS,
            LOCKER_TREASURY_BPS,
            DEV_BUY_MAX_BPS
        );
    }

    /*//////////////////////////////////////////////////////////////
              1 - THE UNCHECKED COUPLING BETWEEN THE TWO IMMUTABLES
    //////////////////////////////////////////////////////////////*/

    /// @dev `ArgusPortal` creates the pool through `v3Factory` and then mints into
    ///      it through `positionManager`, which resolves the pool by CREATE2
    ///      from ITS OWN `factory` immutable. If the two ever disagree the
    ///      Portal's `createPool` and the NPM's `pool.mint` address different
    ///      contracts. Nothing in the constructor, the deploy scripts or the
    ///      sanity suite ties them together, so this is the assertion that would
    ///      catch a Portal wired to a stale or forked NPM.
    function test_positionManagerAgreesWithThePortalsFactory() public view {
        assertEq(
            INpmFactory(Arc.NPM).factory(),
            Arc.V3_FACTORY,
            "the NPM resolves pools from a different factory than ArgusPortal creates them on"
        );
        assertEq(
            INpmFactory(address(portal.positionManager())).factory(),
            address(portal.v3Factory()),
            "ArgusPortal's two Uniswap immutables point at different deployments"
        );
    }

    /*//////////////////////////////////////////////////////////////
              2 - A FOREIGN POSITION CAN BE PUSHED INTO A BOUND LOCKER
    //////////////////////////////////////////////////////////////*/

    /// @dev The sequence, in full:
    ///
    ///        creator: portal.launch(...)                -> locker owns id L
    ///        buyer:   SwapRouter02 buy                  -> price leaves tickStart
    ///        attacker: NPM.mint(same pool, same range)  -> attacker owns id A
    ///        attacker: NPM.safeTransferFrom(A -> locker) -> REVERTS (the hook)
    ///        attacker: NPM.transferFrom(A -> locker)     -> SUCCEEDS
    ///        buyer:   another buy                        -> both positions earn
    ///        anyone:  locker.collect()                   -> still works
    ///
    ///      The attacker ends up holding NOTHING: they have given away their own
    ///      NFT and the liquidity behind it, into a contract with no function
    ///      that can ever reach it. That is the whole reason this is a comment
    ///      accuracy item and not an attack.
    ///
    ///      The range is deliberately IDENTICAL to the locked position's, which
    ///      is the worst case for the locker's accounting: both tokenIds then
    ///      share ONE pool-level position, so a naive `collect` could drain the
    ///      other's fees or find its own already spent. Neither happens - the
    ///      NPM meters each tokenId against its own `feeGrowthInsideLast`.
    function test_aStrangerCanStrandAForeignPositionInABoundLocker() public {
        // --- the launch -------------------------------------------------
        fundUsdc6(creator, 1_000e6);
        vm.prank(creator);
        address token = portal.launch{value: 0}(_params(), _meta(), _saltForToken0());

        (, int24 tickStart,, bool tokenIsToken0,, address pool,,, address locker, uint256 lockedId) =
            portal.launches(token);
        assertTrue(tokenIsToken0, "salt grind landed the wrong ordering");
        assertEq(INpmErc721(Arc.NPM).ownerOf(lockedId), locker, "the launch did not lock the position");

        int24 tickUpper = portal.MAX_USABLE_TICK();

        // --- move the price so the locked range is in range ---------------
        fundUsdc6(buyer, 5_000e6);
        buyViaRouter02(token, buyer, 2_000e6, 0);

        // --- the attacker builds a position in the SAME pool, SAME range ---
        fundUsdc6(attacker, 5_000e6);
        buyViaRouter02(token, attacker, 1_000e6, 0);
        uint256 attackerTokens18 = IERC20(token).balanceOf(attacker);
        assertGt(attackerTokens18, 0, "the attacker bought nothing to LP with");

        vm.startPrank(attacker);
        IERC20(token).approve(Arc.NPM, attackerTokens18);
        IERC20(Arc.USDC).approve(Arc.NPM, 1_000e6);
        (uint256 foreignId, uint128 foreignLiquidity,,) = INonfungiblePositionManager(Arc.NPM)
            .mint(
                INonfungiblePositionManager.MintParams({
                    token0: token,
                    token1: Arc.USDC,
                    fee: Arc.FEE_1PCT,
                    tickLower: tickStart,
                    tickUpper: tickUpper,
                    amount0Desired: attackerTokens18,
                    amount1Desired: 1_000e6,
                    amount0Min: 0,
                    amount1Min: 0,
                    recipient: attacker,
                    deadline: block.timestamp
                })
            );
        vm.stopPrank();
        assertGt(foreignLiquidity, 0, "the attacker minted an empty position");
        assertTrue(foreignId != lockedId, "the attacker somehow got the locked id");

        // --- door one: the documented one, and it is shut -----------------
        vm.expectRevert(ArgusFeeLocker.WrongPosition.selector);
        vm.prank(attacker);
        INpmErc721(Arc.NPM).safeTransferFrom(attacker, locker, foreignId);
        assertEq(INpmErc721(Arc.NPM).ownerOf(foreignId), attacker, "safeTransferFrom moved it anyway");

        // --- door two: not documented, and wide open ----------------------
        vm.prank(attacker);
        INpmErc721(Arc.NPM).transferFrom(attacker, locker, foreignId);
        assertEq(
            INpmErc721(Arc.NPM).ownerOf(foreignId),
            locker,
            "plain transferFrom is refused after all - then the hook comment is right"
        );

        // --- and it changes nothing about the lock ------------------------
        ArgusFeeLocker lock = ArgusFeeLocker(payable(locker));
        assertEq(lock.positionId(), lockedId, "the donation re-pointed the locker");
        assertEq(INpmErc721(Arc.NPM).ownerOf(lockedId), locker, "the locked position moved");

        // Rebinding onto the donated position is refused, so a stranger cannot
        // even offer the locker a position it might prefer.
        vm.expectRevert(ArgusFeeLocker.PositionAlreadyBound.selector);
        vm.prank(address(portal));
        lock.bindPosition(foreignId, token, pool);

        // --- the shared pool-level position does not cross-contaminate ----
        buyViaRouter02(token, buyer, 2_000e6, 0);

        (,,,,,,,,,, uint128 foreignOwed0Before, uint128 foreignOwed1Before) =
            INonfungiblePositionManager(Arc.NPM).positions(foreignId);

        vm.prank(makeAddr("anyCranker"));
        (uint256 amount0, uint256 amount1) = lock.collect();
        assertTrue(amount0 != 0 || amount1 != 0, "the locked position earned nothing to prove this with");

        // The donated position's OWN accrual is untouched by the locker's
        // collect, and its principal is untouched: the NPM meters both tokenIds
        // separately even though they share one pool position.
        (,,,,,,, uint128 foreignLiqAfter,,, uint128 foreignOwed0After, uint128 foreignOwed1After) =
            INonfungiblePositionManager(Arc.NPM).positions(foreignId);
        assertEq(foreignLiqAfter, foreignLiquidity, "the locker's collect moved the donated principal");
        assertEq(foreignOwed0After, foreignOwed0Before, "the locker's collect took the donated fees");
        assertEq(foreignOwed1After, foreignOwed1Before, "the locker's collect took the donated fees");

        // And what the attacker ends up holding: nothing. They cannot collect
        // the position they gave away, and the locker has no function that can.
        vm.expectRevert();
        vm.prank(attacker);
        INonfungiblePositionManager(Arc.NPM)
            .collect(
                INonfungiblePositionManager.CollectParams({
                    tokenId: foreignId,
                    recipient: attacker,
                    amount0Max: type(uint128).max,
                    amount1Max: type(uint128).max
                })
            );
        assertEq(INpmErc721(Arc.NPM).ownerOf(foreignId), locker, "the donated position is stranded, as expected");
    }

    /*//////////////////////////////////////////////////////////////
                                 HELPERS
    //////////////////////////////////////////////////////////////*/

    function _params() internal view returns (LaunchParams memory) {
        return LaunchParams({
            name: "Argus Lock Probe",
            symbol: "ARKLP",
            totalSupply: SUPPLY,
            startFdvUsdc6: START_FDV,
            bondFdvUsdc6: BOND_FDV,
            tax: TaxConfig({
                buyTaxBps: 500,
                sellTaxBps: 500,
                creatorBps: 3_000,
                burnBps: 2_000,
                dividendBps: 5_000,
                creatorWallet: creatorWallet,
                taxDuration: 0,
                minimumShareBalance: 1e18
            })
        });
    }

    function _meta() internal pure returns (TokenMeta memory) {
        return TokenMeta({imageURI: "", website: "", twitter: "", telegram: ""});
    }

    /// @dev Mirrors {ArgusPortal-_grindSalt} at `tries == 0`, like the other fork
    ///      files do, so the launch lands above `0x3600` and the token is token0.
    function _saltForToken0() internal view returns (bytes32) {
        for (uint256 i; i < 4_000; ++i) {
            bytes32 userSalt = bytes32(i);
            bytes32 tokenSalt = bytes32(uint256(keccak256(abi.encode(creator, userSalt))));
            address predicted = Clones.predictDeterministicAddress(tokenImpl, tokenSalt, address(portal));
            if (uint160(predicted) < uint160(Arc.USDC)) return userSalt;
        }
        revert("no salt lands token0");
    }
}
