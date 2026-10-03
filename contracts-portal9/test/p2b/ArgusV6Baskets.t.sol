// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {ArgusV6Basket} from "../../src/ArgusV6Basket.sol";
import {ArgusV6SafeOwned} from "../../src/base/ArgusV6SafeOwned.sol";
import {IArgusV6Basket, IArgusV6BasketFactory} from "../../src/interfaces/IArgusV6Baskets.sol";
import {IArgusV6QuoteRegistry} from "../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {QuoteKind, PricePoolSpec} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {MockUniV3Pool} from "../p1a/mocks/PriceVenueMocks.sol";
import {MockFotToken} from "./mocks/MockFotToken.sol";
import {MockReentrantToken} from "./mocks/MockReentrantToken.sol";
import {P2bBasketsBase} from "./P2bBasketsBase.sol";

/// @notice P2b unit tests: ArgusV6Basket (R-BSK-1), ArgusV6BasketFactory (R-BSK-2), the QuoteRegistry's basket
///         admission and pricing (R-QR-1 kind BASKET, R-BSK-3, R-QR-7 composition, R-POR-4 hashes).
contract ArgusV6BasketsTest is P2bBasketsBase {
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);

    // ================================================================ R-BSK-1 basket
    /// @notice R-BSK-1: 18 decimals; immutable constituents and unit amounts as created; the factory and composition
    ///         hash recorded; nothing to own, pause or upgrade (no such function exists in the ABI).
    function test_R_BSK_1_shape() public {
        ArgusV6Basket b = _usdcA();
        assertEq(b.decimals(), 18);
        assertEq(b.factory(), address(factory));
        assertEq(b.constituentCount(), 2);
        address[] memory cs = b.constituents();
        uint256[] memory us = b.unitAmounts();
        assertEq(cs[0], USDC);
        assertEq(cs[1], address(a18));
        assertEq(us[0], 0.5e6);
        assertEq(us[1], 0.00025e18);
        assertEq(b.compositionHash(), keccak256(abi.encode(cs, us)));
        assertEq(b.totalSupply(), 0);
        // No owner / pause / upgrade / fee surface.
        bytes4[5] memory absent = [bytes4(keccak256("owner()")), bytes4(keccak256("pause()")),
            bytes4(keccak256("upgradeTo(address)")), bytes4(keccak256("setFee(uint256)")), bytes4(keccak256("safe()"))];
        for (uint256 i; i < absent.length; ++i) {
            (bool ok,) = address(b).call(abi.encodeWithSelector(absent[i]));
            assertFalse(ok);
        }
    }

    /// @notice R-BSK-1: mint pulls exactly ceil(u * amount / 1e18) of each from the caller and mints to `to`; redeem
    ///         burns from the caller and returns exactly floor(u * amount / 1e18) to `to`. Supply = mints - redeems.
    function testFuzz_R_BSK_1_mintRoundsUpRedeemRoundsDown(uint256 amount, uint256 back) public {
        (address[] memory cs, uint256[] memory us) = _three(USDC, 333_333, address(b8), 7, address(a18), 1e15 + 1);
        ArgusV6Basket b = _create(cs, us);
        amount = bound(amount, 1, 1e30);
        back = bound(back, 1, amount);
        uint256[] memory need = new uint256[](3);
        for (uint256 i; i < 3; ++i) {
            need[i] = Math.mulDiv(us[i], amount, 1e18, Math.Rounding.Ceil);
            MockERC20D(cs[i]).mint(ALICE, need[i]);
            vm.prank(ALICE);
            IERC20(cs[i]).approve(address(b), need[i]);
        }
        vm.prank(ALICE);
        b.mint(amount, BOB);
        assertEq(b.balanceOf(BOB), amount);
        assertEq(b.totalSupply(), amount);
        for (uint256 i; i < 3; ++i) {
            assertEq(IERC20(cs[i]).balanceOf(ALICE), 0, "pulled exactly the rounded-up amount");
            assertEq(IERC20(cs[i]).balanceOf(address(b)), need[i]);
        }
        vm.prank(BOB);
        b.redeem(back, ALICE);
        assertEq(b.totalSupply(), amount - back);
        for (uint256 i; i < 3; ++i) {
            assertEq(IERC20(cs[i]).balanceOf(ALICE), Math.mulDiv(us[i], back, 1e18), "returned rounded down");
            assertGe(IERC20(cs[i]).balanceOf(address(b)), Math.mulDiv(us[i], amount - back, 1e18), "backing");
        }
    }

    /// @notice R-BSK-1: 1 wei of basket costs at least 1 raw unit of every constituent (rounded up) and redeems to 0 of a
    ///         constituent whose share rounds down: dust always stays on the backing side.
    function test_R_BSK_1_dustRoundsAgainstTheUser() public {
        ArgusV6Basket b = _usdcA();
        _mintTo(b, ALICE, 1);
        assertEq(IERC20(USDC).balanceOf(address(b)), 1);
        assertEq(IERC20(address(a18)).balanceOf(address(b)), 1);
        vm.prank(ALICE);
        b.redeem(1, ALICE);
        assertEq(IERC20(USDC).balanceOf(ALICE), 0);
        assertEq(IERC20(address(a18)).balanceOf(ALICE), 0);
    }

    function test_R_BSK_1_zeroAmountAndRedeemMoreThanHeld() public {
        ArgusV6Basket b = _usdcA();
        vm.expectRevert(IArgusV6Basket.ZeroAmount.selector);
        b.mint(0, ALICE);
        vm.expectRevert(IArgusV6Basket.ZeroAmount.selector);
        b.redeem(0, ALICE);
        _mintTo(b, ALICE, 1e18);
        vm.prank(BOB);
        vm.expectRevert();
        b.redeem(1, BOB);
    }

    /// @notice R-BSK-1 nonReentrant: a constituent that calls back into mint or redeem from inside a transfer is refused.
    function test_R_BSK_1_nonReentrant() public {
        MockReentrantToken r = new MockReentrantToken();
        MockERC20D x = new MockERC20D("X", "X", 18);
        address[] memory cs = new address[](2);
        uint256[] memory us = new uint256[](2);
        (cs[0], us[0], cs[1], us[1]) = (address(r), 1e18, address(x), 1e18);
        ArgusV6Basket b = new ArgusV6Basket(cs, us, "R", "R");
        r.mint(ALICE, 10e18);
        x.mint(ALICE, 10e18);
        vm.startPrank(ALICE);
        r.approve(address(b), type(uint256).max);
        x.approve(address(b), type(uint256).max);
        vm.stopPrank();
        bytes4 guard = ReentrancyGuardTransient.ReentrancyGuardReentrantCall.selector;
        r.arm(address(b), abi.encodeCall(IArgusV6Basket.mint, (1, ALICE)));
        vm.prank(ALICE);
        b.mint(1e18, ALICE);
        assertFalse(r.lastOk());
        assertEq(bytes4(r.lastRet()), guard);
        r.arm(address(b), abi.encodeCall(IArgusV6Basket.redeem, (1, ALICE)));
        vm.prank(ALICE);
        b.redeem(1e18, ALICE);
        assertFalse(r.lastOk());
        assertEq(bytes4(r.lastRet()), guard);
    }

    /// @notice R-BSK-1 / I-14: a constituent that starts charging a fee on transfer AFTER creation cannot under-back the
    ///         supply: mint re-checks the live balance and reverts `Undercollateralised`.
    function test_R_BSK_1_mintRefusesShortArrival() public {
        MockFotToken f = new MockFotToken(18);
        MockERC20D x = new MockERC20D("X", "X", 18);
        address[] memory cs = new address[](2);
        uint256[] memory us = new uint256[](2);
        (cs[0], us[0], cs[1], us[1]) = (address(x), 1e18, address(f), 1e18);
        ArgusV6Basket b = new ArgusV6Basket(cs, us, "F", "F");
        f.mint(ALICE, 10e18);
        x.mint(ALICE, 10e18);
        vm.startPrank(ALICE);
        f.approve(address(b), type(uint256).max);
        x.approve(address(b), type(uint256).max);
        b.mint(1e18, ALICE);
        vm.stopPrank();
        f.setFeeBps(10);
        vm.prank(ALICE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6Basket.Undercollateralised.selector, address(f)));
        b.mint(1e18, ALICE);
    }

    /// @notice R-BSK-1 shape the contract itself refuses (the factory refuses more, below).
    function test_R_BSK_1_constructorRefusesBadShape() public {
        address[] memory cs = new address[](1);
        uint256[] memory us = new uint256[](1);
        (cs[0], us[0]) = (USDC, 1);
        vm.expectRevert(IArgusV6Basket.BadComposition.selector);
        new ArgusV6Basket(cs, us, "B", "B");
        cs = new address[](5);
        us = new uint256[](5);
        vm.expectRevert(IArgusV6Basket.BadComposition.selector);
        new ArgusV6Basket(cs, us, "B", "B");
        (cs, us) = _two(USDC, 0, address(a18), 1);
        vm.expectRevert(IArgusV6Basket.BadComposition.selector);
        new ArgusV6Basket(cs, us, "B", "B");
    }

    /// @notice R-BSK-7: an issuer blocklisting the basket freezes mint and redeem; basket transfers keep working.
    function test_R_BSK_7_blocklistFreezesMintRedeemOnly() public {
        // Circle's blocklist (AR-5 class), modelled by the P1a blocklist token, as a $1 constituent.
        deployCodeTo("MockTokens.sol:MockBlocklistToken", "", address(0xB10C));
        address[] memory cs;
        uint256[] memory us;
        MockERC20D blk = MockERC20D(address(0xB10C));
        vm.prank(SAFE);
        reg.admitQuote(address(blk), QuoteKind.TOKEN, true, 1, 0);
        (cs, us) = _two(address(blk), 1e6, address(a18), 1e15);
        ArgusV6Basket bb = _create(cs, us);
        _mintTo(bb, ALICE, 3e18);
        (bool ok,) = address(blk).call(abi.encodeWithSignature("setBlocked(address,bool)", address(bb), true));
        assertTrue(ok);
        vm.startPrank(ALICE);
        vm.expectRevert(bytes("blocklisted"));
        bb.redeem(1e18, ALICE);
        IERC20(address(blk)).approve(address(bb), type(uint256).max);
        a18.approve(address(bb), type(uint256).max);
        vm.expectRevert(bytes("blocklisted"));
        bb.mint(1e18, ALICE);
        assertTrue(bb.transfer(BOB, 1e18), "the basket itself still moves");
        vm.stopPrank();
        assertEq(bb.balanceOf(BOB), 1e18);
    }

    // ================================================================ R-BSK-2 factory
    /// @notice R-BSK-2: Safe-only.
    function test_R_BSK_2_safeOnly() public {
        (address[] memory cs, uint256[] memory us) = _two(USDC, 1e6, address(a18), 1e15);
        vm.prank(EVE);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        factory.create(cs, us, "B", "B");
    }

    /// @notice R-BSK-2: a created basket is admitted as kind BASKET with its composition hash, decimals 18, its symbol,
    ///         `minCrankRaw` = $1 of basket (rounded up); `isBasket` is true for it (and never for zero); the Safe's test
    ///         tokens came back in full; `BasketCreated` / `BasketAdmitted` emitted.
    function test_R_BSK_2_createAdmitsAsBasket() public {
        assertFalse(factory.isBasket(address(0)));
        (address[] memory cs, uint256[] memory us) = _two(USDC, 0.5e6, address(a18), 0.00025e18);
        _fundSafe(USDC, us[0]);
        _fundSafe(address(a18), us[1]);
        bytes32 h = keccak256(abi.encode(cs, us));
        vm.recordLogs();
        vm.prank(SAFE);
        address b = factory.create(cs, us, "USDC/A18", "UA");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool created;
        bool admitted;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == IArgusV6BasketFactory.BasketCreated.selector) created = true;
            if (logs[i].topics[0] == IArgusV6QuoteRegistry.BasketAdmitted.selector) admitted = true;
        }
        assertTrue(created && admitted);
        assertTrue(factory.isBasket(b));
        assertEq(factory.basketCount(), 1);
        assertEq(factory.basketAt(0), b);
        assertTrue(reg.admitted(b));
        assertFalse(reg.revoked(b));
        assertEq(uint8(reg.kind(b)), uint8(QuoteKind.BASKET));
        assertEq(reg.decimals(b), 18);
        assertFalse(reg.isUsd(b));
        assertEq(reg.flags(b), 0);
        assertEq(reg.symbolHash(b), keccak256("UA"));
        assertTrue(reg.isQuoteSymbol(keccak256("UA")));
        assertEq(reg.basketCompositionHash(b), h);
        assertEq(reg.basketCompositionHash(USDC), bytes32(0), "0 for a TOKEN quote");
        (address[] memory rc, uint256[] memory ru) = reg.basketParts(b);
        assertEq(keccak256(abi.encode(rc, ru)), h);
        // $1.00 per basket -> minCrankRaw = 1e18.
        assertEq(reg.minCrankRaw(b), 1e18);
        assertEq(IERC20(USDC).balanceOf(SAFE), us[0], "test transfer returned");
        assertEq(IERC20(address(a18)).balanceOf(SAFE), us[1]);
        assertEq(IERC20(USDC).balanceOf(address(factory)), 0);
    }

    /// @notice R-BSK-2 / R-QR-7: a basket's `minCrankRaw` is $1 of basket ROUNDED UP, at a price that does not divide
    ///         1e36: the smallest raw amount worth at least $1 (R16a, mutant Q13).
    function test_R_BSK_2_minCrankRawRoundsUpAtAnIndivisiblePrice() public {
        // 0.5 USDC + 0.0002500007 A18 at $2,000 = $1.0000014 per basket.
        (address[] memory cs, uint256[] memory us) = _two(USDC, 0.5e6, address(a18), 0.0002500007e18);
        _fundSafe(USDC, us[0]);
        _fundSafe(address(a18), us[1]);
        vm.prank(SAFE);
        address b = factory.create(cs, us, "USDC/A18 odd", "UAO");
        (uint256 price,, bool ok) = reg.priceUsd(b);
        assertTrue(ok);
        assertEq(price, 1.0000014e18);
        assertTrue(1e36 % price != 0, "precondition: the price does not divide 1e36");
        uint256 m = reg.minCrankRaw(b);
        assertGe(m * price, 1e36, "worth at least $1");
        assertLt((m - 1) * price, 1e36, "the smallest such amount");
    }

    /// @notice R-BSK-2 shape checks: 2..MAX_CONSTITUENTS, equal lengths, non-zero unit amounts that fit 96 bits, no
    ///         zero address, no duplicate, no nested basket.
    function test_R_BSK_2_shapeRefusals() public {
        uint256 max = factory.MAX_CONSTITUENTS();
        // R16a (mutant BF3): the cap is the measured value, 3 (BSK-3, §0.3 #14), not just whatever the factory says.
        assertEq(max, 3, "MAX_CONSTITUENTS is 3");
        address[] memory cs = new address[](1);
        uint256[] memory us = new uint256[](1);
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6BasketFactory.BadConstituentCount.selector, 1));
        factory.create(cs, us, "B", "B");
        cs = new address[](max + 1);
        us = new uint256[](max + 1);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6BasketFactory.BadConstituentCount.selector, max + 1));
        factory.create(cs, us, "B", "B");
        (cs, us) = _two(USDC, 1, address(a18), 1);
        uint256[] memory three = new uint256[](3);
        vm.expectRevert(IArgusV6BasketFactory.LengthMismatch.selector);
        factory.create(cs, three, "B", "B");
        (cs, us) = _two(USDC, 1, address(0), 1);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        factory.create(cs, us, "B", "B");
        (cs, us) = _two(USDC, 1, address(a18), 0);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6BasketFactory.ZeroUnitAmount.selector, address(a18)));
        factory.create(cs, us, "B", "B");
        (cs, us) = _two(USDC, 1, address(a18), uint256(type(uint96).max) + 1);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6BasketFactory.UnitAmountTooLarge.selector, address(a18)));
        factory.create(cs, us, "B", "B");
        vm.stopPrank();
        _fundSafe(USDC, 2);
        (cs, us) = _two(USDC, 1, USDC, 1);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6BasketFactory.DuplicateConstituent.selector, USDC));
        factory.create(cs, us, "B", "B");
        ArgusV6Basket b = _usdcA();
        (cs, us) = _two(USDC, 1, address(b), 1);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6BasketFactory.NestedBasket.selector, address(b)));
        factory.create(cs, us, "B", "B");
    }

    /// @notice R-BSK-2: each constituent must be an admitted, unrevoked TOKEN quote whose price reads now.
    function test_R_BSK_2_constituentMustBeAdmittedPricedUnrevoked() public {
        MockERC20D stranger = new MockERC20D("S", "S", 18);
        (address[] memory cs, uint256[] memory us) = _two(USDC, 1e6, address(stranger), 1e18);
        _fundSafe(USDC, 1e6);
        _fundSafe(address(stranger), 1e18);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.BadConstituent.selector, address(stranger)));
        factory.create(cs, us, "B", "B");
        // Revoked.
        vm.prank(SAFE);
        reg.setRevoked(address(a18), true);
        (cs, us) = _two(USDC, 1e6, address(a18), 1e15);
        _fundSafe(address(a18), 1e15);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.BadConstituent.selector, address(a18)));
        factory.create(cs, us, "B", "B");
        vm.prank(SAFE);
        reg.setRevoked(address(a18), false);
        // No live price.
        _setPrice(address(a18), 0);
        vm.prank(SAFE);
        vm.expectRevert(); // BadConstituent(basket): the basket address is only known inside the call
        factory.create(cs, us, "B", "B");
        _setPrice(address(a18), 2_000e18);
        vm.prank(SAFE);
        factory.create(cs, us, "B", "B");
    }

    /// @notice R-BSK-2: the fee-on-transfer test transfer (Safe -> factory -> Safe, exact both ways).
    function test_R_BSK_2_feeOnTransferRefusedByTestTransfer() public {
        MockFotToken f = new MockFotToken(18);
        _admitPriced(address(f), 1e18);
        f.setFeeBps(1);
        (address[] memory cs, uint256[] memory us) = _two(USDC, 1e6, address(f), 1e18);
        _fundSafe(USDC, 1e6);
        f.mint(SAFE, 2e18);
        vm.prank(SAFE);
        f.approve(address(factory), type(uint256).max);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6BasketFactory.TransferTestFailed.selector, address(f)));
        factory.create(cs, us, "B", "B");
        f.setFeeBps(0);
        vm.prank(SAFE);
        factory.create(cs, us, "B", "B");
    }

    /// @notice R-QR-1 kind BASKET / R-BSK-2 registry side: `admitBasket` only from the wired factory; the factory is
    ///         wired once by the Safe; a created basket can never be admitted as a TOKEN; a basket has no price pools.
    function test_R_BSK_2_registryWiring() public {
        vm.expectRevert(IArgusV6QuoteRegistry.NotBasketFactory.selector);
        reg.admitBasket(address(0x1234));
        vm.prank(EVE);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        reg.setBasketFactory(address(0xF));
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6QuoteRegistry.BasketFactoryAlreadySet.selector);
        reg.setBasketFactory(address(0xF));
        ArgusV6Basket b = _usdcA();
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.BasketHasNoPools.selector, address(b)));
        reg.setPricePools(address(b), new PricePoolSpec[](1), 0);
        vm.stopPrank();
        // A fresh registry whose factory created the basket elsewhere: admitQuote(TOKEN) of a basket is refused.
        ArgusV6Basket b2 = new ArgusV6Basket(b.constituents(), b.unitAmounts(), "x", "x");
        vm.mockCall(address(factory), abi.encodeCall(factory.isBasket, (address(b2))), abi.encode(true));
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.IsABasket.selector, address(b2)));
        reg.admitQuote(address(b2), QuoteKind.TOKEN, false, 1, 0);
    }

    // ================================================================ R-BSK-3 pricing (Portal path)
    /// @notice R-BSK-3: priceUsd(basket) = sum of unitAmounts_i x priceUsd(constituent_i) over 6/8/18 decimals, each term
    ///         rounded down; `updatedAt` = this block.
    function test_R_BSK_3_priceIsTheSum() public {
        (address[] memory cs, uint256[] memory us) =
            _three(address(c6), 1_234_567, address(b8), 12_345, address(a18), 0.000333e18);
        ArgusV6Basket b = _create(cs, us);
        (uint256 p, uint256 at, bool ok) = reg.priceUsd(address(b));
        assertTrue(ok);
        assertEq(at, block.number);
        uint256 want = Math.mulDiv(1_234_567, 1.1e18, 1e6) + Math.mulDiv(12_345, 60_000e18, 1e8)
            + Math.mulDiv(0.000333e18, 2_000e18, 1e18);
        assertEq(p, want);
        // Rounding against the user: each term floors (a 1-raw-unit term below one wei of USD contributes 0).
        _setPrice(address(a18), 1); // 1e-18 USD per whole token
        (p,, ok) = reg.priceUsd(address(b));
        assertEq(p, Math.mulDiv(1_234_567, 1.1e18, 1e6) + Math.mulDiv(12_345, 60_000e18, 1e8));
    }

    /// @notice R-BSK-3: ok = false if ANY constituent's price fails; P2b's conservative reading (asked in the report):
    ///         also when a constituent is revoked (new basket launches stop with it). A $1 constituent never fails.
    function test_R_BSK_3_anyFailureFails() public {
        ArgusV6Basket b = _usdcA();
        (, , bool ok) = reg.priceUsd(address(b));
        assertTrue(ok);
        _setPrice(address(a18), 0);
        (uint256 p, uint256 at, bool ok2) = reg.priceUsd(address(b));
        assertFalse(ok2);
        assertEq(p, 0);
        assertEq(at, 0);
        _setPrice(address(a18), 2_000e18);
        vm.prank(SAFE);
        reg.setRevoked(address(a18), true);
        (,, ok2) = reg.priceUsd(address(b));
        assertFalse(ok2);
    }

    /// @notice R-POR-4: a basket's `priceSourceHash` covers its composition and every constituent's price source, so
    ///         re-pointing a constituent's pools changes it (and with it every basket launch's terms hash).
    function test_R_POR_4_basketPriceSourceHashIsLive() public {
        ArgusV6Basket b = _usdcA();
        bytes32 h0 = reg.priceSourceHash(address(b));
        bytes32[] memory hs = new bytes32[](2);
        hs[0] = reg.priceSourceHash(USDC);
        hs[1] = reg.priceSourceHash(address(a18));
        assertEq(h0, keccak256(abi.encode(reg.basketCompositionHash(address(b)), hs)));
        MockUniV3Pool pool = new MockUniV3Pool(address(a18), USDC, 3_000);
        reader.setConfirmed(VENUE, address(pool), true);
        reader.setPrice(address(pool), 2_000e18);
        PricePoolSpec[] memory s = new PricePoolSpec[](1);
        (s[0].factory, s[0].pool, s[0].twapWindow, s[0].minLiquidity) = (VENUE, address(pool), 900, 1);
        vm.prank(SAFE);
        reg.setPricePools(address(a18), s, 0);
        assertTrue(reg.priceSourceHash(address(b)) != h0);
    }

    // ================================================================ R-QR-7 composition (bond path)
    /// @notice R-QR-7 baskets: the shared bond price is composed from the constituents' shared prices. First call reads
    ///         every non-$1 constituent (one `BondPriceUpdated` each); within `maxAge` nothing is read; one stale
    ///         constituent -> exactly one read. The basket stores no price of its own.
    function test_R_QR_7_basketBondComposed() public {
        (address[] memory cs, uint256[] memory us) =
            _three(USDC, 0.5e6, address(a18), 0.00025e18, address(b8), 1_000);
        ArgusV6Basket b = _create(cs, us);
        uint256 want = 0.5e18 + 0.5e18 + Math.mulDiv(1_000, 60_000e18, 1e8);
        vm.recordLogs();
        (uint256 p, bool ok) = reg.bondPriceUsd(address(b), 119);
        assertTrue(ok);
        assertEq(p, want);
        assertEq(_bondReads(vm.getRecordedLogs()), 2, "a18 and b8 read; USDC is $1");
        vm.roll(block.number + 100);
        vm.recordLogs();
        (p, ok) = reg.bondPriceUsd(address(b), 119);
        assertEq(_bondReads(vm.getRecordedLogs()), 0, "both fresh");
        // a18 refreshed by someone else (a keeper, or a launch on a18): only b8 is stale 50 blocks later.
        reg.refreshBondPrice(address(a18));
        vm.roll(block.number + 50);
        _setPrice(address(b8), 70_000e18);
        vm.recordLogs();
        (p, ok) = reg.bondPriceUsd(address(b), 119);
        assertEq(_bondReads(vm.getRecordedLogs()), 1, "only the stale constituent");
        assertEq(p, 0.5e18 + 0.5e18 + Math.mulDiv(1_000, 70_000e18, 1e8));
        (uint256 stored, uint256 updatedAt) = reg.bondPrice(address(b));
        assertEq(stored, p);
        assertEq(updatedAt, block.number - 50, "the oldest constituent's block");
    }

    /// @notice R-QR-7: a failing constituent makes the basket's bond read `ok = false` and writes nothing for it; the
    ///         constituents refreshed before it keep their new shared price (progress for the next swap).
    function test_R_QR_7_basketBondFailureKeepsProgress() public {
        (address[] memory cs, uint256[] memory us) = _two(address(a18), 0.00025e18, address(b8), 1_000);
        ArgusV6Basket b = _create(cs, us);
        (uint256 s0, uint256 at0) = reg.bondPrice(address(b));
        assertEq(s0, 0);
        assertEq(at0, 0);
        _setPrice(address(b8), 0);
        (uint256 p, bool ok) = reg.bondPriceUsd(address(b), 119);
        assertFalse(ok);
        assertEq(p, 0);
        (uint256 a, uint256 aAt) = reg.bondPrice(address(a18));
        assertEq(a, 2_000e18);
        assertEq(aAt, block.number);
        (, uint256 bAt) = reg.bondPrice(address(b8));
        assertEq(bAt, 0);
        (s0,) = reg.bondPrice(address(b));
        assertEq(s0, 0, "composed view: none while any constituent has none");
        _setPrice(address(b8), 60_000e18);
        (p, ok) = reg.bondPriceUsd(address(b), 119);
        assertTrue(ok);
    }

    /// @notice R-QR-7: `refreshBondPrice(basket)` re-reads every non-$1 constituent regardless of age.
    function test_R_QR_7_refreshBasketReadsAll() public {
        (address[] memory cs, uint256[] memory us) = _two(address(a18), 0.00025e18, address(b8), 1_000);
        ArgusV6Basket b = _create(cs, us);
        reg.bondPriceUsd(address(b), 119);
        vm.recordLogs();
        (, bool ok) = reg.refreshBondPrice(address(b));
        assertTrue(ok);
        assertEq(_bondReads(vm.getRecordedLogs()), 2);
    }

    function _bondReads(Vm.Log[] memory logs) internal pure returns (uint256 n) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == IArgusV6QuoteRegistry.BondPriceUpdated.selector) ++n;
        }
    }
}
