// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {ArgusV6FeeRouter} from "../../src/ArgusV6FeeRouter.sol";
import {IArgusV6FeeRouter} from "../../src/interfaces/IArgusV6FeeRouter.sol";
import {ArgusV6SafeOwned} from "../../src/base/ArgusV6SafeOwned.sol";
import {RouterLeg} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D, MockBlocklistToken, MockArcUsdc} from "./mocks/MockTokens.sol";

/// @notice Mints ERC-6909 claims to a recipient the way the hook will book fees (6909 mint): settle the ERC-20 into the
///         PoolManager, then `mint` the claim.
contract ClaimsMinter is IUnlockCallback {
    IPoolManager immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function mintClaims(MockERC20D token, address to, uint256 amount) external {
        pm.unlock(abi.encode(token, to, amount));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (MockERC20D token, address to, uint256 amount) = abi.decode(data, (MockERC20D, address, uint256));
        Currency c = Currency.wrap(address(token));
        pm.sync(c);
        token.mint(address(pm), amount);
        pm.settle();
        pm.mint(to, c.toId(), amount);
        return "";
    }
}

contract RejectsNative {
    receive() external payable {
        revert("no");
    }
}

/// @notice R-FR-1 ... R-FR-4 (PRD §6.12), invariant I-5.
contract ArgusV6FeeRouterTest is Test {
    address constant SAFE = address(0x5AFE);
    address constant EVE = address(0xE7E);
    address constant BUYBACK = address(0xB0B);
    address constant TEAM = address(0x7EA);

    PoolManager pm;
    ArgusV6FeeRouter router;
    ClaimsMinter minter;
    MockERC20D quote;

    function setUp() public {
        pm = new PoolManager(address(this));
        router = new ArgusV6FeeRouter(SAFE, pm, BUYBACK, TEAM);
        minter = new ClaimsMinter(pm);
        quote = new MockERC20D("Quote", "Q", 6);
    }

    function test_constructorDefaultsAndZeroChecks() public {
        assertEq(router.buybackBps(), 8_000);
        assertEq(router.buybackWallet(), BUYBACK);
        assertEq(router.teamWallet(), TEAM);
        assertEq(address(router.poolManager()), address(pm));
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        new ArgusV6FeeRouter(SAFE, pm, address(0), TEAM);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        new ArgusV6FeeRouter(SAFE, IPoolManager(address(0)), BUYBACK, TEAM);
    }

    // ---------------------------------------------------------------- R-FR-1 receipt
    /// @notice R-FR-1 / R-FR-2: 6909 claims arrive (as the hook and escrow book them); `redeem` burns them into ERC-20
    ///         (permissionless); R-FR-4 event.
    function test_R_FR_1_receives6909AndRedeems() public {
        minter.mintClaims(quote, address(router), 1_234e6);
        uint256 id = Currency.wrap(address(quote)).toId();
        assertEq(pm.balanceOf(address(router), id), 1_234e6);
        vm.expectEmit(address(router));
        emit IArgusV6FeeRouter.Redeemed(address(quote), 1_234e6);
        vm.prank(EVE);
        router.redeem(address(quote));
        assertEq(pm.balanceOf(address(router), id), 0);
        assertEq(quote.balanceOf(address(router)), 1_234e6);
    }

    /// @notice R-FR-2 (R15b, kills mutant R13): a single wei of 6909 is redeemed too. Flooring dust (the hook's
    ///         reclassified slice can be 1 wei) must never be stranded as claims the router cannot distribute.
    function test_R_FR_2_redeemsOneWei() public {
        minter.mintClaims(quote, address(router), 1);
        uint256 id = Currency.wrap(address(quote)).toId();
        vm.expectEmit(address(router));
        emit IArgusV6FeeRouter.Redeemed(address(quote), 1);
        router.redeem(address(quote));
        assertEq(pm.balanceOf(address(router), id), 0);
        assertEq(quote.balanceOf(address(router)), 1);
    }

    /// @notice R-FR-2: redeeming with no claims is a no-op (no unlock) that still reports the zero amount.
    function test_R_FR_2_redeemNothing() public {
        vm.expectEmit(address(router));
        emit IArgusV6FeeRouter.Redeemed(address(quote), 0);
        router.redeem(address(quote));
    }

    /// @notice Only the PoolManager may call back into the router.
    function test_R_FR_2_unlockCallbackOnlyPoolManager() public {
        vm.expectRevert(IArgusV6FeeRouter.NotPoolManager.selector);
        vm.prank(EVE);
        router.unlockCallback(abi.encode(address(quote), uint256(1)));
    }

    /// @notice R-FR-1: plain ERC-20 receipts (CTO fees, Portal 1-8 forwarding, anything else) are split too.
    function test_R_FR_1_receivesErc20() public {
        quote.mint(address(router), 100e6);
        router.distribute(address(quote));
        assertEq(router.pending(RouterLeg.BUYBACK, address(quote)), 80e6);
        assertEq(router.pending(RouterLeg.TEAM, address(quote)), 20e6);
    }

    /// @notice R-FR-1: on Arc native USDC and the `0x3600` ERC-20 are one balance. Native value arriving is counted
    ///         through the ERC-20 view; `distribute(NATIVE)` is a no-op alias.
    function test_R_FR_1_nativeCountedThroughUsdcView() public {
        MockArcUsdc usdc = new MockArcUsdc();
        vm.deal(EVE, 10e18);
        vm.prank(EVE);
        (bool ok,) = address(router).call{value: 5e18}("");
        assertTrue(ok, "native USDC can arrive");
        assertEq(usdc.balanceOf(address(router)), 5e6);

        // v2.24 IA2-008: a no-op still emits, with zero amounts (R-FR-4, as `pushTreasury`).
        vm.expectEmit(address(router));
        emit IArgusV6FeeRouter.Distributed(address(0), 0, 0, 0, 8_000);
        vm.recordLogs();
        router.distribute(router.NATIVE());
        assertEq(vm.getRecordedLogs().length, 1, "distribute(native) is a no-op: one zero-amount event");
        assertEq(router.pending(RouterLeg.BUYBACK, address(0)), 0);

        router.distribute(address(usdc));
        assertEq(router.pending(RouterLeg.BUYBACK, address(usdc)), 4e6);
        assertEq(router.pending(RouterLeg.TEAM, address(usdc)), 1e6);
        router.withdraw(RouterLeg.TEAM, address(usdc));
        assertEq(TEAM.balance, 1e18);
        assertEq(usdc.balanceOf(address(router)), 4e6);
    }

    /// @notice R-FR-1: sub-1e12 native dust (invisible to the 6-decimal view) is swept into the same split; the ERC-20
    ///         view of the balance is unchanged; a wallet that refuses native value keeps only its own dust.
    function test_R_FR_1_sweepNativeDust() public {
        MockArcUsdc usdc = new MockArcUsdc();
        vm.deal(address(router), 3e12 + 7e11);
        assertEq(usdc.balanceOf(address(router)), 3);
        vm.expectEmit(address(router));
        emit IArgusV6FeeRouter.NativeDustSwept(7e11, 5.6e11, true, 1.4e11, true);
        vm.prank(EVE);
        router.sweepNativeDust();
        assertEq(address(router).balance, 3e12);
        assertEq(usdc.balanceOf(address(router)), 3);
        assertEq(BUYBACK.balance, 5.6e11);
        assertEq(TEAM.balance, 1.4e11);

        RejectsNative rejecter = new RejectsNative();
        vm.prank(SAFE);
        router.setWallets(address(rejecter), TEAM);
        vm.deal(address(router), 3e12 + 1e11);
        router.sweepNativeDust();
        assertEq(address(router).balance, 3e12 + 0.8e11, "the refused leg keeps its dust; the other leg is paid");
        assertEq(TEAM.balance, 1.4e11 + 0.2e11);
    }

    // ---------------------------------------------------------------- R-FR-2 split and withdraw
    /// @notice R-FR-2: the whole unallocated balance splits 80/20 into per-leg ledgers; nothing is split twice; the
    ///         legs sum to the amount exactly (team takes the rounding).
    function test_R_FR_2_distributeSplits() public {
        quote.mint(address(router), 1_001);
        vm.expectEmit(address(router));
        emit IArgusV6FeeRouter.Distributed(address(quote), 1_001, 800, 201, 8_000);
        vm.prank(EVE);
        router.distribute(address(quote));
        assertEq(router.allocated(address(quote)), 1_001);

        // v2.24 IA2-008: nothing to split, but the call still emits a zero-amount `Distributed`.
        vm.expectEmit(address(router));
        emit IArgusV6FeeRouter.Distributed(address(quote), 0, 0, 0, 8_000);
        vm.recordLogs();
        router.distribute(address(quote));
        assertEq(vm.getRecordedLogs().length, 1, "no unallocated balance, nothing to split: one zero-amount event");

        quote.mint(address(router), 500);
        router.distribute(address(quote));
        assertEq(router.pending(RouterLeg.BUYBACK, address(quote)), 800 + 400);
        assertEq(router.pending(RouterLeg.TEAM, address(quote)), 201 + 100);
    }

    /// @notice R-FR-2 / I-5: withdraw pays the leg's wallet; a blocked wallet stalls only its own leg; the owed amount
    ///         survives the failure and is paid once unblocked. R-FR-4 event.
    function test_R_FR_2_legsIndependent() public {
        MockBlocklistToken blk = new MockBlocklistToken();
        blk.mint(address(router), 1_000e6);
        router.distribute(address(blk));
        blk.setBlocked(BUYBACK, true);

        vm.expectRevert(bytes("blocklisted"));
        router.withdraw(RouterLeg.BUYBACK, address(blk));
        assertEq(router.pending(RouterLeg.BUYBACK, address(blk)), 800e6);

        vm.expectEmit(address(router));
        emit IArgusV6FeeRouter.Withdrawn(RouterLeg.TEAM, address(blk), TEAM, 200e6);
        vm.prank(EVE);
        router.withdraw(RouterLeg.TEAM, address(blk));
        assertEq(blk.balanceOf(TEAM), 200e6);

        blk.setBlocked(BUYBACK, false);
        router.withdraw(RouterLeg.BUYBACK, address(blk));
        assertEq(blk.balanceOf(BUYBACK), 800e6);
        assertEq(router.allocated(address(blk)), 0);
        router.withdraw(RouterLeg.BUYBACK, address(blk)); // nothing owed: no-op
    }

    // ---------------------------------------------------------------- R-FR-3 Safe config
    /// @notice R-FR-3: `setWallets` is Safe-only, instant, non-zero, old/new event; owed balances belong to the LEG and
    ///         are paid to its current wallet.
    ///         Cites R-FR-3 as amended in spec v2.29 (§0.21 item 7: a balance already owed to a leg is paid to
    ///         its new wallet).
    function test_R_FR_3_setWallets() public {
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        vm.prank(EVE);
        router.setWallets(EVE, EVE);
        vm.startPrank(SAFE);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        router.setWallets(address(0), TEAM);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        router.setWallets(BUYBACK, address(0));
        vm.stopPrank();

        quote.mint(address(router), 100);
        router.distribute(address(quote));
        address nb = address(0xB0B2);
        vm.expectEmit(address(router));
        emit IArgusV6FeeRouter.WalletsSet(BUYBACK, TEAM, nb, TEAM);
        vm.prank(SAFE);
        router.setWallets(nb, TEAM);
        router.withdraw(RouterLeg.BUYBACK, address(quote));
        assertEq(quote.balanceOf(nb), 80);
    }

    /// @notice R-FR-3 / X1 / §0 item 10: `buybackBps` in 0-10,000 (not narrowed), Safe-only, old/new event; the ratio
    ///         applies at `distribute` time.
    function test_R_FR_3_setBuybackBps() public {
        assertEq(router.MAX_BUYBACK_BPS(), 10_000);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        vm.prank(EVE);
        router.setBuybackBps(5_000);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6FeeRouter.BuybackBpsAboveMax.selector, uint16(10_001)));
        vm.prank(SAFE);
        router.setBuybackBps(10_001);

        quote.mint(address(router), 1_000);
        router.distribute(address(quote)); // at 8,000
        vm.expectEmit(address(router));
        emit IArgusV6FeeRouter.BuybackBpsSet(8_000, 10_000);
        vm.prank(SAFE);
        router.setBuybackBps(10_000);
        quote.mint(address(router), 1_000);
        router.distribute(address(quote)); // at 10,000
        vm.prank(SAFE);
        router.setBuybackBps(0);
        quote.mint(address(router), 1_000);
        router.distribute(address(quote)); // at 0
        assertEq(router.pending(RouterLeg.BUYBACK, address(quote)), 800 + 1_000 + 0);
        assertEq(router.pending(RouterLeg.TEAM, address(quote)), 200 + 0 + 1_000);
    }

    // ---------------------------------------------------------------- R-FR-4 events and pending
    /// @notice R-FR-4: every redeem, distribute, withdraw and config change emits; `pending(leg, token)` is exact.
    function test_R_FR_4_eventsAndPending() public {
        minter.mintClaims(quote, address(router), 10e6);
        vm.recordLogs();
        router.redeem(address(quote));
        router.distribute(address(quote));
        router.withdraw(RouterLeg.BUYBACK, address(quote));
        vm.startPrank(SAFE);
        router.setBuybackBps(7_000);
        router.setWallets(BUYBACK, TEAM);
        vm.stopPrank();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 mine;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(router)) ++mine;
        }
        assertEq(mine, 5);
        assertEq(router.pending(RouterLeg.BUYBACK, address(quote)), 0);
        assertEq(router.pending(RouterLeg.TEAM, address(quote)), 2e6);
    }

    /// @notice I-5 fuzz: over any sequence of receipts, ratio changes and withdrawals, sum withdrawn per leg equals sum
    ///         distributed to it minus what is still pending, never more; the router stays solvent per token.
    function testFuzz_R_FR_2_I5_legAccounting(uint96[6] memory amounts, uint16[6] memory bps, uint8 withdrawMask)
        public
    {
        uint256 toB;
        uint256 toT;
        for (uint256 i; i < 6; ++i) {
            uint16 x = uint16(bound(bps[i], 0, 10_000));
            vm.prank(SAFE);
            router.setBuybackBps(x);
            quote.mint(address(router), amounts[i]);
            uint256 b = uint256(amounts[i]) * x / 10_000;
            toB += b;
            toT += uint256(amounts[i]) - b;
            router.distribute(address(quote));
            if ((withdrawMask >> i) & 1 != 0) router.withdraw(RouterLeg.BUYBACK, address(quote));
            if ((withdrawMask >> ((i + 3) % 8)) & 1 != 0) router.withdraw(RouterLeg.TEAM, address(quote));
            assertEq(
                router.allocated(address(quote)),
                router.pending(RouterLeg.BUYBACK, address(quote)) + router.pending(RouterLeg.TEAM, address(quote))
            );
            assertGe(quote.balanceOf(address(router)), router.allocated(address(quote)));
        }
        assertEq(quote.balanceOf(BUYBACK) + router.pending(RouterLeg.BUYBACK, address(quote)), toB);
        assertEq(quote.balanceOf(TEAM) + router.pending(RouterLeg.TEAM, address(quote)), toT);
    }
}
