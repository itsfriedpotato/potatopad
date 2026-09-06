// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcV4} from "../utils/ArcV4.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";
import {V4LockerForkBase} from "./ArgusV4FeeLockerFork.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    KEEPER ECONOMICS - THE MEASUREMENTS THE KEEPER'S DESIGN RESTS ON

    Every number `tools/keeper/` and `contracts-ark/KEEPER.md` quote for the v4
    line is produced here. Nothing in this file asserts a behaviour that is
    already covered elsewhere; it exists to turn three design questions into
    numbers:

      Q1  what batch size actually fits, contract constant vs chain limit
      Q2  what a holder must accrue before paying them is worth the gas
      Q3  what an unproductive crank costs, so a trigger can be priced

    THE SHIM IS DISCLOSED, NOT HIDDEN. Arc's USDC mutating paths are node
    precompiles revm cannot execute, so every fork test in this repo - these
    included - runs them through `ArcNativeUsdcShim`. The shim does the same
    accounting the real precompile does but is NOT gas-faithful: it is Solidity
    plus a `vm.deal` cheatcode where the real one is native code below the EVM.
    So `test_C1_theShimIsNotTheChain` measures the shim's own `transfer` cost in
    exactly the shape the tracker uses it, and the report composes the real
    per-holder figure from THAT correction plus a live `eth_estimateGas` against
    `0x3600` on mainnet. A fork figure quoted raw as a production cost would be
    wrong, and the direction of the error is not obvious in advance, which is
    why it is measured rather than argued.
//////////////////////////////////////////////////////////////////////////*/

/// @dev A recipient with no code. Cheapest possible ERC-20 destination, and the
///      shape the overwhelming majority of holders have.
library KeeperHolders {
    function at(uint256 i) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked("keeper.holder", i)))));
    }
}

abstract contract KeeperForkBase is Test {
    /// @dev The same pin `V4LaunchForkBase` uses, so the two share an RPC cache.
    uint256 internal constant PIN = 19_370_000;
    uint256 internal constant SUPPLY = 1e27;

    ArgusV4LaunchConfig internal cfgReg;
    ArgusV4RewardTracker internal trackerImpl;
    ArgusV4LaunchToken internal tokenImpl;

    address internal creator = makeAddr("keeperCreator");
    address internal portalStub = makeAddr("keeperPortalStub");

    function _forkArc() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc");
        ArcPrecompiles.install();
        cfgReg = new ArgusV4LaunchConfig();
        trackerImpl = new ArgusV4RewardTracker();
        tokenImpl =
            new ArgusV4LaunchToken(address(trackerImpl), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfgReg);
    }

    /// @dev A launch WITHOUT the Portal. The Portal is exercised end to end in
    ///      `ArgusV4LaunchTokenFork.t.sol`; what is under measurement here is the
    ///      tracker's payout loop, and putting the whole supply into a v4
    ///      position first would mean the only way to create a holder is a swap.
    ///      The token and the tracker are the real, unmodified contracts and the
    ///      quote asset is the real `0x3600`.
    function _launchDirect(RewardMode m, uint96 minShare)
        internal
        returns (ArgusV4LaunchToken token, ArgusV4RewardTracker tracker)
    {
        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: m, minimumShareBalance: minShare}));

        token = ArgusV4LaunchToken(Clones.clone(address(tokenImpl)));
        address[] memory extra = new address[](0);
        token.initialize("Keeper", "KEEP", "", SUPPLY, address(this), creator, portalStub, extra);

        tracker = ArgusV4RewardTracker(payable(token.rewardTracker()));
        require(address(tracker) != address(0), "no tracker cloned");
    }

    /// @dev Give `n` fresh EOAs a share and return them. Each transfer runs the
    ///      token's `_update` and the tracker's `setShare`, so the shares are
    ///      created the way a real holder's is rather than poked in.
    function _makeHolders(ArgusV4LaunchToken token, uint256 n, uint256 each)
        internal
        returns (address[] memory users)
    {
        users = new address[](n);
        for (uint256 i; i < n; ++i) {
            users[i] = KeeperHolders.at(i);
            token.transfer(users[i], each);
        }
    }

    /// @dev Fund the tracker with quote and account it. `vm.deal` is how this
    ///      repo funds USDC - the ERC-20 view IS the native balance - and
    ///      `syncDeposit` is the entry point that exists precisely because a
    ///      native arrival makes no ERC-20 call to observe.
    function _fundQuote(ArgusV4RewardTracker tracker, uint256 amountUsdc6) internal {
        vm.deal(address(tracker), address(tracker).balance + ArgusUnits.toNative18(amountUsdc6));
        tracker.syncDeposit();
    }
}

/*//////////////////////////////////////////////////////////////////////////
    B - THE BATCH. What `distribute` costs, and where it stops fitting.
//////////////////////////////////////////////////////////////////////////*/

contract KeeperBatchGasTest is KeeperForkBase {
    /// @dev Arc's block gas limit, read live at head 19,480,858 and confirmed
    ///      identical across twenty blocks sampled every 100. Asserted against
    ///      the fork's own header in `test_B0`, so a chain that changes it turns
    ///      this file red instead of leaving a stale constant behind.
    uint256 internal constant ARC_BLOCK_GAS_LIMIT = 30_000_000;

    ArgusV4LaunchToken internal token;
    ArgusV4RewardTracker internal tracker;

    function setUp() public {
        _forkArc();
        (token, tracker) = _launchDirect(RewardMode.QUOTE, 0);
    }

    /// @notice The chain constant this whole question is asked against.
    function test_B0_theBlockGasLimitIsWhatThisFileThinksItIs() public view {
        assertEq(block.gaslimit, ARC_BLOCK_GAS_LIMIT, "Arc's block gas limit moved");
    }

    /// @notice `distribute` at every size a keeper would plausibly send.
    ///
    /// @dev Cold EOA recipients: the CHEAPEST shape, which is the right one for
    ///      sizing a batch that must fit, because a cheaper per-holder cost
    ///      means a larger batch passes the fit test. The expensive shapes are
    ///      measured in `test_B2`.
    function test_B1_distributeAcrossBatchSizes() public {
        uint256[6] memory sizes = [uint256(1), 10, 25, 50, 100, 200];
        for (uint256 s; s < sizes.length; ++s) {
            uint256 n = sizes[s];
            // A fresh launch per size, so no holder is ever warm from a prior
            // measurement in the same run.
            (ArgusV4LaunchToken t, ArgusV4RewardTracker tr) = _launchDirect(RewardMode.QUOTE, 0);
            address[] memory users = _makeHolders(t, n, SUPPLY / (n * 4));
            _fundQuote(tr, 1_000e6);

            uint256 g = gasleft();
            uint256 paid = tr.distribute(users);
            uint256 used = g - gasleft();

            assertEq(paid, n, "not every holder was paid");
            emit log_named_uint(string.concat("QUOTE distribute(", vm.toString(n), ") gas"), used);
            emit log_named_uint("  per holder", used / n);
            emit log_named_uint("  pct of a 30M block x1000", (used * 100_000) / ARC_BLOCK_GAS_LIMIT);
        }
    }

    /// @notice The same sizes in `IN_KIND`, where every payout is a transfer of
    ///         the launched token and therefore runs TWO gas-capped `setShare`
    ///         calls inside the payout.
    /// @dev This is the mode P-5 records as the reason the payout stipend was
    ///      deleted, so it is the one whose per-holder cost cannot be assumed
    ///      from the quote-mode figure.
    function test_B2_distributeInKindAcrossBatchSizes() public {
        uint256[5] memory sizes = [uint256(1), 10, 50, 100, 200];
        for (uint256 s; s < sizes.length; ++s) {
            uint256 n = sizes[s];
            (ArgusV4LaunchToken t, ArgusV4RewardTracker tr) = _launchDirect(RewardMode.IN_KIND, 0);
            address[] memory users = _makeHolders(t, n, SUPPLY / (n * 4));
            // IN_KIND: the payout asset is the token itself.
            t.transfer(address(tr), SUPPLY / 8);
            tr.syncDeposit();

            uint256 g = gasleft();
            uint256 paid = tr.distribute(users);
            uint256 used = g - gasleft();

            assertEq(paid, n, "not every holder was paid");
            emit log_named_uint(string.concat("IN_KIND distribute(", vm.toString(n), ") gas"), used);
            emit log_named_uint("  per holder", used / n);
            emit log_named_uint("  pct of a 30M block x1000", (used * 100_000) / ARC_BLOCK_GAS_LIMIT);
        }
    }

    /// @notice A full 200 batch fits in an Arc block, with the margin printed.
    /// @dev THE ANSWER TO Q1 IN ONE ASSERTION. `MAX_BATCH` is 200 and this is
    ///      what decides whether that constant or the chain binds first.
    function test_B3_theFullBatchFitsInABlock() public {
        (ArgusV4LaunchToken t, ArgusV4RewardTracker tr) = _launchDirect(RewardMode.QUOTE, 0);
        address[] memory users = _makeHolders(t, 200, SUPPLY / 800);
        _fundQuote(tr, 10_000e6);

        uint256 g = gasleft();
        tr.distribute(users);
        uint256 used = g - gasleft();

        emit log_named_uint("QUOTE distribute(200) gas", used);
        emit log_named_uint("  block gas limit", ARC_BLOCK_GAS_LIMIT);
        emit log_named_uint("  margin x1000 (limit/used)", (ARC_BLOCK_GAS_LIMIT * 1000) / used);
        assertLt(used, ARC_BLOCK_GAS_LIMIT, "a full MAX_BATCH does not fit in an Arc block");
    }

    /// @notice `withdrawFor` on one holder - the single-holder keeper path.
    function test_B4_withdrawForOneHolder() public {
        (ArgusV4LaunchToken t, ArgusV4RewardTracker tr) = _launchDirect(RewardMode.QUOTE, 0);
        address[] memory users = _makeHolders(t, 4, SUPPLY / 16);
        _fundQuote(tr, 1_000e6);

        uint256 g = gasleft();
        uint256 amount = tr.withdrawFor(users[0]);
        uint256 used = g - gasleft();

        assertGt(amount, 0, "nothing paid");
        emit log_named_uint("withdrawFor(1) gas", used);

        // A second call to the SAME holder pays nothing and must still be cheap:
        // this is what an idempotent keeper re-run costs when it races itself.
        uint256 g2 = gasleft();
        uint256 again = tr.withdrawFor(users[0]);
        uint256 usedAgain = g2 - gasleft();
        assertEq(again, 0, "a re-run paid twice");
        emit log_named_uint("withdrawFor(1) on an already-paid holder", usedAgain);
    }

    /// @notice What a batch of holders who are owed NOTHING costs.
    /// @dev The price of a wasted crank, and the reason the trigger in §3 of the
    ///      report is a value test rather than a clock.
    function test_B5_anEmptyBatchIsNotFree() public {
        (ArgusV4LaunchToken t, ArgusV4RewardTracker tr) = _launchDirect(RewardMode.QUOTE, 0);
        address[] memory users = _makeHolders(t, 200, SUPPLY / 800);
        // No deposit at all: every holder is owed zero.
        uint256 g = gasleft();
        uint256 paid = tr.distribute(users);
        uint256 used = g - gasleft();
        assertEq(paid, 0, "something was paid out of an unfunded tracker");
        emit log_named_uint("distribute(200) with nothing owed", used);
        emit log_named_uint("  per holder", used / 200);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    C - THE INSTRUMENT'S OWN ERROR. What the shim costs vs the chain.
//////////////////////////////////////////////////////////////////////////*/

contract KeeperShimControlTest is KeeperForkBase {
    /// @dev Live `eth_estimateGas` against `0x3600.transfer(cold, 1)` from a
    ///      funded EOA at head 19,481,0xx, minus the 21,000 intrinsic and the
    ///      572 of calldata that an `eth_estimateGas` includes and an internal
    ///      CALL does not. Three cold recipients returned 74,790 / 74,802 /
    ///      74,802 and three warm ones 49,314 each.
    uint256 internal constant LIVE_TRANSFER_COLD_TOTAL = 74_802;
    uint256 internal constant LIVE_TRANSFER_WARM_TOTAL = 49_314;
    uint256 internal constant TX_OVERHEAD = 21_572;

    function setUp() public {
        _forkArc();
    }

    /// @notice The shim is not the chain, and this is by how much.
    ///
    /// @dev Measured in the shape the tracker uses: an internal CALL to
    ///      `0x3600` with `transfer(address,uint256)`, to a cold EOA, from a
    ///      contract that holds a balance. No `eth_estimateGas` overhead is in
    ///      this number, which is why the live figures above are quoted net of
    ///      it rather than raw.
    function test_C1_theShimIsNotTheChain() public {
        vm.deal(address(this), 1_000e18);
        address cold = KeeperHolders.at(9_999);

        uint256 g = gasleft();
        bool ok = IERC20(ArgusUnits.USDC).transfer(cold, 1e6);
        uint256 used = g - gasleft();
        assertTrue(ok, "the shimmed transfer failed");
        assertEq(IERC20(ArgusUnits.USDC).balanceOf(cold), 1e6, "nothing arrived");

        emit log_named_uint("FORK  0x3600.transfer -> cold EOA, internal CALL", used);
        emit log_named_uint("LIVE  same, net of tx overhead", LIVE_TRANSFER_COLD_TOTAL - TX_OVERHEAD);
        emit log_named_uint("LIVE  warm, net of tx overhead", LIVE_TRANSFER_WARM_TOTAL - TX_OVERHEAD);

        // A second transfer to the same address: warm.
        uint256 g2 = gasleft();
        IERC20(ArgusUnits.USDC).transfer(cold, 1e6);
        uint256 usedWarm = g2 - gasleft();
        emit log_named_uint("FORK  0x3600.transfer -> warm EOA, internal CALL", usedWarm);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    A - THE HARVEST. What a v4 `collect()` costs on a real position.
//////////////////////////////////////////////////////////////////////////*/

contract KeeperCollectGasTest is V4LockerForkBase {
    /// @notice The three states a harvest can be in, priced.
    ///
    /// @dev The empty case is the one that decides the trigger: `collect()` on a
    ///      position with nothing accrued SUCCEEDS (F4), so a keeper that cranks
    ///      on a clock rather than on value pays this every tick forever.
    function test_A1_collectGasInItsThreeStates() public {
        uint256 g0 = gasleft();
        (uint256 z0, uint256 z1) = locker.collect();
        uint256 emptyGas = g0 - gasleft();
        assertEq(z0 + z1, 0, "the position had accrued something already");
        emit log_named_uint("v4 collect() with NOTHING accrued", emptyGas);

        (, uint256 tokensOut) = _buyIntoRange();
        _sellFromRange(tokensOut / 2);

        uint256 g1 = gasleft();
        (uint256 a0, uint256 a1) = locker.collect();
        uint256 firstGas = g1 - gasleft();
        assertGt(a0 + a1, 0, "no fees accrued after a round trip");
        emit log_named_uint("v4 collect() FIRST harvest, both legs", firstGas);

        (, uint256 tokensOut2) = _buyIntoRange();
        _sellFromRange(tokensOut2 / 2);

        uint256 g2 = gasleft();
        (uint256 b0, uint256 b1) = locker.collect();
        uint256 warmGas = g2 - gasleft();
        assertGt(b0 + b1, 0, "no fees accrued on the second round trip");
        emit log_named_uint("v4 collect() SECOND harvest, warm slots", warmGas);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    D - THE PIECES A COMPOSED FIGURE IS BUILT FROM.
//////////////////////////////////////////////////////////////////////////*/

contract KeeperPartsGasTest is KeeperForkBase {
    function setUp() public {
        _forkArc();
    }

    /// @notice What the reward tracker costs a plain transfer of the token.
    ///
    /// @dev NEEDED BECAUSE THE v4 COLLECT FIGURE IN `KeeperCollectGasTest` IS
    ///      MEASURED AGAINST A `MockToken`. `V4LockerForkBase` predates the
    ///      launch token and locks a position on a boring ERC-20, so its
    ///      `_burnTokenSide` transfer runs no `setShare` at all. On a real
    ///      launch the locker burns an `ArgusV4LaunchToken`, whose `_update`
    ///      calls the tracker twice. The difference measured here is the
    ///      correction the report adds, rather than a v4 collect cost quoted
    ///      from a token that is not the one that ships.
    ///
    ///      The burn shape specifically: BOTH parties are excluded, so each
    ///      `setShare` takes the `newShare == oldShare` early-out. That is the
    ///      cheap end, and it is the right end, because it is the shape the
    ///      locker actually produces.
    function test_D1_theTrackerSTaxOnATransfer() public {
        (ArgusV4LaunchToken withTracker,) = _launchDirect(RewardMode.QUOTE, 0);
        address dead = 0x000000000000000000000000000000000000dEaD;

        // Warm both accounts first, so the figure is the tracker's cost and not
        // a cold-SSTORE difference between the two runs.
        withTracker.transfer(dead, 1e18);

        uint256 g = gasleft();
        withTracker.transfer(dead, 1e18);
        uint256 withGas = g - gasleft();

        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: RewardMode.NONE, minimumShareBalance: 0}));
        ArgusV4LaunchToken plain = ArgusV4LaunchToken(Clones.clone(address(tokenImpl)));
        address[] memory extra = new address[](0);
        plain.initialize("Plain", "PLN", "", SUPPLY, address(this), creator, portalStub, extra);
        assertEq(plain.rewardTracker(), address(0), "the NONE launch cloned a tracker");
        plain.transfer(dead, 1e18);

        uint256 g2 = gasleft();
        plain.transfer(dead, 1e18);
        uint256 plainGas = g2 - gasleft();

        emit log_named_uint("transfer WITH a tracker (burn shape, both excluded)", withGas);
        emit log_named_uint("transfer with NO tracker (RewardMode.NONE)", plainGas);
        emit log_named_uint("  the tracker's tax on one burn-shaped transfer", withGas - plainGas);
        assertGt(withGas, plainGas, "the tracker costs nothing, which cannot be right");
    }

    /// @notice The two accounting cranks a keeper may have to send.
    ///
    /// @dev The banking half needs a launch with NOBODY eligible, so the supply
    ///      goes to `portalStub` - which `initialize` puts in the exempt list
    ///      itself, as `exempt[0] = portal_`. Minting to the test contract
    ///      instead would give it the whole supply as a share and the deposit
    ///      would distribute rather than bank, which is what the first version
    ///      of this test did and why it went red.
    function test_D2_syncDepositAndFlushBankCost() public {
        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: RewardMode.QUOTE, minimumShareBalance: 0}));
        ArgusV4LaunchToken t = ArgusV4LaunchToken(Clones.clone(address(tokenImpl)));
        address[] memory extra = new address[](0);
        t.initialize("Keeper", "KEEP", "", SUPPLY, portalStub, creator, portalStub, extra);
        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(t.rewardTracker()));
        assertEq(tr.totalShares(), 0, "the supply recipient was not exempt");

        vm.deal(address(tr), ArgusUnits.toNative18(100e6));
        uint256 g = gasleft();
        uint256 amount = tr.syncDeposit();
        uint256 syncGas = g - gasleft();
        // 6dp, NOT native 18dp. The tracker denominates everything in the payout
        // asset's OWN units (P-2), and the quote asset's ERC-20 view is 6dp,
        // while the fee locker's `claimableNative18` on the very same value is
        // 18dp. A keeper that compares one against the other without the 1e12 is
        // wrong by twelve orders of magnitude in whichever direction it slipped;
        // this assertion is where that is pinned.
        assertEq(amount, 100e6, "sync accounted the wrong figure");
        assertGt(tr.heldPayout(), 0, "the deposit did not bank");
        emit log_named_uint("syncDeposit() with nobody eligible (banks)", syncGas);

        // Now give the bank somebody to release to. 0.1% of supply is the floor
        // {HELD_FLUSH_MIN_SHARE_BPS} sets, so this is comfortably over it.
        vm.prank(portalStub);
        t.transfer(KeeperHolders.at(1), SUPPLY / 2);

        uint256 g2 = gasleft();
        uint256 released = tr.flushBank();
        uint256 flushGas = g2 - gasleft();
        assertGt(released, 0, "nothing was released");
        emit log_named_uint("flushBank() releasing a banked deposit", flushGas);

        // And a sync with holders already present: the ordinary path.
        vm.deal(address(tr), address(tr).balance + ArgusUnits.toNative18(50e6));
        uint256 g3 = gasleft();
        tr.syncDeposit();
        uint256 syncGas2 = g3 - gasleft();
        assertEq(tr.heldPayout(), 0, "an ordinary sync banked");
        emit log_named_uint("syncDeposit() with holders present (distributes)", syncGas2);
    }
}
