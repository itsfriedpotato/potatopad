// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {ArgusV6LaneExecutor} from "../../src/ArgusV6LaneExecutor.sol";
import {ArgusV6BasketFactory} from "../../src/factories/ArgusV6BasketFactory.sol";
import {ArgusV6Basket} from "../../src/ArgusV6Basket.sol";
import {ArgusV6Zap} from "../../src/ArgusV6Zap.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6LaunchMath} from "../../src/libraries/ArgusV6LaunchMath.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";
import {IArgusV6TaxHook} from "../../src/interfaces/IArgusV6TaxHook.sol";
import {IArgusV6QuoteRegistry} from "../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {IArgusV6BasketFactory} from "../../src/interfaces/IArgusV6Baskets.sol";
import {LaunchParams, PermitData} from "../../src/types/ArgusV6Types.sol";
import {IntegrationBase} from "../integration/IntegrationBase.sol";

/// @notice R14 (P5a, the full line): the WHOLE line, real everywhere, the `ArgusV6VestingVault` included (Vesting
///         vault V3; a plain CREATE until the stage-A CREATE2 of V5).
///         Built on R11c's `IntegrationBase` (its §10 deploy, cross-check, launch, permit and identity-claim helpers),
///         with its deployment hooks overridden:
///         - every contract goes through the CREATE2 deployer `0x4e59…956c` (§10 step 2), in §10 step 3 order: LineControl,
///           QuoteRegistry, FeeRouter, [the REAL vesting vault, plain CREATE], the REAL `ArgusV6LaneExecutor` (explicit `deployer`, Q-D1),
///           IdentityClaims, CreatorRegistry, TakeoverDesk, the three factories, the REAL price reader(s), the REAL
///           `ArgusV6BasketFactory` and `ArgusV6Zap`, `ArgusV6LaunchMath`, then the Portal linked to it;
///         - the one-shot setters by the deploy key, the executor's `setPortal` included, then `portal.wire` (R-POR-11)
///           against the real counterparts, including the `isBasket(0)` probe against the REAL BasketFactory;
///         - §10 step 4 by the Safe: `setBasketFactory` on the QuoteRegistry and the FeeRouter (one-shot), launch fee 0,
///           `treasuryBps` 3000, the quotes and their routes, a REAL basket created through the factory (admitted as
///           `kind = BASKET`), every quote's `minCrankRaw` ~$1 (v2.17 R10c Q5), the 2-of-3 signer set, then unpause.
///         The environment (unit or Arc fork) supplies the v4 stack, the readers and the quotes.
abstract contract FullLineBase is IntegrationBase {
    using StateLibrary for IPoolManager;

    address constant KEEPER = address(0x4EE9E7);
    address constant TRADER = address(0x7AADE);

    /// @dev The basket quote this line launches on (created in `_configureQuotes`).
    ArgusV6Basket basket;
    uint256 p2nonce;

    // ================================================================ deployment hooks (IntegrationBase)
    function _create2All() internal pure virtual override returns (bool) {
        return true;
    }

    /// @dev §10 step 3 item 5: the REAL lane executor, CREATE2, the deploy key as its explicit `deployer` (Q-D1).
    function _deployExecutor(Line memory, bytes32 ns) internal virtual override returns (address) {
        return _c2(
            _salt("LaneExecutor", ns),
            abi.encodePacked(type(ArgusV6LaneExecutor).creationCode, abi.encode(pm, posm, DEPLOYER))
        );
    }

    /// @dev §10 step 2: the executor's one-shot `setPortal`, by the deploy key.
    function _wireExecutor(Line memory l) internal virtual override {
        vm.prank(DEPLOYER);
        ArgusV6LaneExecutor(l.executor).setPortal(address(l.portal));
    }

    /// @dev §10 step 3 item 10: the REAL BasketFactory (bound to the line's QuoteRegistry) and the REAL Zap.
    function _deployBaskets(Line memory l, bytes32 ns) internal virtual override {
        l.basketFactory = _c2(
            _salt("BasketFactory", ns),
            abi.encodePacked(
                type(ArgusV6BasketFactory).creationCode, abi.encode(SAFE, IArgusV6QuoteRegistry(address(l.reg)))
            )
        );
        l.zap = _c2(
            _salt("Zap", ns),
            abi.encodePacked(
                type(ArgusV6Zap).creationCode, abi.encode(SAFE, pm, IArgusV6BasketFactory(l.basketFactory))
            )
        );
    }

    // ================================================================ §10 step 4 (the line-wide part)
    /// @dev The Safe's line-wide configuration, before any quote: the two one-shot `setBasketFactory` calls, launch fee
    ///      0, `treasuryBps` 3000. The router's wallets were set at construction (BUYBACK, TEAM).
    function _configureLine() internal {
        vm.startPrank(SAFE);
        reg.setBasketFactory(basketFactory);
        router.setBasketFactory(basketFactory);
        lineControl.setLaunchFee(0);
        lineControl.setTreasuryBps(3_000);
        vm.stopPrank();
    }

    /// @dev R-BSK-2 through the real factory: the Safe holds and approves one basket's worth for the test transfer.
    function _createBasket(address[] memory cs, uint256[] memory us, string memory sym)
        internal
        returns (ArgusV6Basket)
    {
        for (uint256 i; i < cs.length; ++i) {
            _give(cs[i], SAFE, us[i]);
            vm.prank(SAFE);
            IERC20(cs[i]).approve(basketFactory, us[i]);
        }
        vm.prank(SAFE);
        return ArgusV6Basket(ArgusV6BasketFactory(basketFactory).create(cs, us, sym, sym));
    }

    /// @dev A basket is only ever minted for real (never `deal`t: that would break its backing, I-14).
    function _giveBasket(address who, uint256 amount) internal {
        uint256[] memory need = basket.amountsFor(amount, true);
        address[] memory cs = basket.constituents();
        for (uint256 i; i < cs.length; ++i) {
            _give(cs[i], who, need[i]);
            vm.prank(who);
            IERC20(cs[i]).approve(address(basket), need[i]);
        }
        vm.prank(who);
        basket.mint(amount, who);
    }

    function _ex() internal view returns (ArgusV6LaneExecutor) {
        return ArgusV6LaneExecutor(executor);
    }

    // ================================================================ launching on any quote
    /// @notice R-POR-13 on any quote: USDC by EIP-3009 (R11c's helper), every other quote (the basket included) by
    ///         one Permit2 witness transfer (a batch with the USDC fee when one is due). `signerPk` signs, RELAYER
    ///         submits. The seed bound is finite here (Permit2 signs `maxSeedQuote + openingBuyQuote`).
    function _launchWithPermit(LaunchParams memory p, uint256 signerPk) internal returns (address token, uint256 g) {
        if (p.quote == USDC) return _launchWithPermit3009(p, signerPk);
        address signer = vm.addr(signerPk);
        (, uint256 seed,, uint256 fee,) = portal.previewTerms(p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        p.maxSeedQuote = seed * 2;
        p.maxLaunchFee = fee;
        (bytes32 dg, uint256 total) = ArgusV6LaunchMath.launchDigest(p, address(portal), signer, seed, fee);
        assertEq(dg, _digestOf(p, address(portal), signer, total), "the R-POR-13 formula");
        _give(p.quote, signer, total);
        if (fee != 0) _give(USDC, signer, fee);
        vm.startPrank(signer);
        IERC20(p.quote).approve(PERMIT2, type(uint256).max);
        IERC20(USDC).approve(PERMIT2, type(uint256).max);
        vm.stopPrank();
        PermitData memory d;
        d.signer = signer;
        d.nonce = ++p2nonce;
        address[] memory t = new address[](fee == 0 ? 1 : 2);
        uint256[] memory a = new uint256[](t.length);
        (t[0], a[0]) = (p.quote, total);
        if (fee != 0) (t[1], a[1]) = (USDC, fee);
        d.signature =
            _signPermit2(signerPk, address(portal), t, a, d.nonce, p.deadline, _witness(dg), WITNESS_TYPE_STRING);
        vm.startPrank(RELAYER, RELAYER);
        uint256 g0 = gasleft();
        token = portal.launchWithPermit(p, d);
        g = g0 - gasleft();
        vm.stopPrank();
    }

    // ================================================================ blocks, trading and cranking
    /// @dev `blocks` blocks and about half a second each (Arc), read back through the cheatcode getters (via-IR).
    function _next(uint256 blocks) internal {
        vm.roll(vm.getBlockNumber() + blocks);
        vm.warp(vm.getBlockTimestamp() + (blocks + 1) / 2);
    }

    function _tick(address token) internal view returns (int24 t) {
        (, t,,) = pm.getSlot0(PoolId.wrap(portal.launches(token).poolId));
    }

    /// @notice `rounds` rounds of public trading by TRADER (two buys and a sell of `quoteIn`, R11c's `_trade`), one block
    ///         apart, then quiet blocks until the hook's reference has caught up with spot (R-HOOK-8, MAX_STEP per block).
    function _tradeRounds(address token, uint256 rounds, uint256 quoteIn) internal {
        for (uint256 i; i < rounds; ++i) {
            _trade(token, TRADER, quoteIn);
            _next(1);
        }
        _settleRef(token);
    }

    function _settleRef(address token) internal {
        IArgusV6TaxHook h = IArgusV6TaxHook(portal.launches(token).hook);
        for (uint256 i; i < 200 && h.effectiveRefTick() != _tick(token); ++i) {
            _next(250);
        }
        assertEq(h.effectiveRefTick(), _tick(token), "reference converged");
    }

    /// @notice The keeper cranks BUY, then LIQUIDITY K blocks later (one group per block, R-EX-2's shared anchor).
    ///         Reports which group executed (its `last*` block is this block) and the gas of each call.
    function _crankBoth(address token) internal returns (bool buyRan, bool liqRan, uint256 gBuy, uint256 gLiq) {
        ArgusV6LaneExecutor e = _ex();
        _next(ArgusV6Fees.K);
        vm.prank(KEEPER, KEEPER);
        uint256 g0 = gasleft();
        e.crankBuy(token);
        gBuy = g0 - gasleft();
        (,, uint32 lb,) = e.launchState(token);
        buyRan = lb == vm.getBlockNumber();
        _next(ArgusV6Fees.K);
        vm.prank(KEEPER, KEEPER);
        g0 = gasleft();
        e.crankLiquidity(token);
        gLiq = g0 - gasleft();
        (,,, uint32 ll) = e.launchState(token);
        liqRan = ll == vm.getBlockNumber();
    }
}
