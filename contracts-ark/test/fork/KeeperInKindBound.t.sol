// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcV4} from "../utils/ArcV4.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";

/*//////////////////////////////////////////////////////////////////////////
    F-9 - THE IN_KIND PER-HOLDER BOUND, DERIVED RATHER THAN ASSERTED

    `ARC_KEEPER_REPORT.md` §3 said the per-holder cost of a payout is "genuinely
    bounded, which is why 200 is safe rather than merely observed-safe", on the
    grounds that "an ERC-20 `transfer` runs no recipient hook ... nothing
    attacker-controlled on the payout path".

    THAT ARGUMENT IS CORRECT FOR `QUOTE` AND WRONG FOR `IN_KIND`, and the
    distinction is the one the same report insists on everywhere else.

      QUOTE    `payoutAsset` is `0x3600`, a node precompile, fixed at
               `initialize` and never attacker-chosen. It runs no user code.
               `ArgusV4LaunchToken:324` settles it - `payoutAsset = m == IN_KIND
               ? address(this) : quoteAsset` - and `quoteAsset` is a constructor
               immutable, so the brief's hypothetical hostile payout asset is not
               expressible through the launch path at all.

      IN_KIND  `payoutAsset` IS THE LAUNCH TOKEN. Every payout is a transfer of
               it, from the tracker to the holder, both non-zero - so
               `ArgusV4LaunchToken._update` runs `_trySetShare` TWICE, each
               forwarding at most `SHARE_SYNC_GAS` (120,000,
               `src/ArgusV4LaunchToken.sol:110`). The payout runs code, and the
               structural ceiling is not the observed cost.

    So this file does three things the build did not:

      1. reproduces the observed IN_KIND per-holder figure;
      2. measures the two share-sync calls' ACTUAL cost, by differencing the same
         payout-shaped transfer against a `RewardMode.NONE` token that has no
         tracker at all;
      3. PROVES the ceiling empirically rather than reading the constant - by
         standing up a token whose tracker implementation burns every drop of gas
         it is given, and measuring what the transfer then costs. That is the
         bound, and it includes the CALL overhead a hand-derivation forgets.

    The bound is then `P_max = P_observed - S_observed + S_max`, and the batch
    size that fits under it is the one `tools/keeper/lib/economics.mjs` sizes
    IN_KIND batches with. 200 is NOT that number.

    NOTHING IS BROADCAST. This is a fork.
//////////////////////////////////////////////////////////////////////////*/

/// @dev A tracker implementation whose `setShare` consumes everything it is
///      given. It is the positive control for the gas cap: if `SHARE_SYNC_GAS`
///      did not bind, a transfer into this thing would consume the whole
///      transaction and the measurement below would not terminate at a bound.
///
///      It implements exactly the two entry points `ArgusV4LaunchToken` uses on
///      a tracker - `initialize` at launch and `setShare` on every transfer -
///      and nothing else. It is never asked to pay anybody.
contract GasBurningTracker {
    uint256 public sink;

    function initialize(address, address, address, RewardMode, uint96, address[] calldata) external {}

    function setShare(address, uint256) external {
        // Burn until the forwarded gas is gone. `gasleft()` here is the CHILD's
        // allowance, which is what `SHARE_SYNC_GAS` caps, so this terminates at
        // the cap rather than at the transaction's limit - and the token's
        // `try/catch` swallows the resulting out-of-gas exactly as it is
        // designed to.
        while (gasleft() > 1_000) sink += 1;
    }
}

contract KeeperInKindBoundTest is Test {
    uint256 internal constant PIN = 19_370_000;
    uint256 internal constant SUPPLY = 1e27;
    uint256 internal constant ARC_BLOCK_GAS_LIMIT = 30_000_000;

    /// @dev `src/ArgusV4LaunchToken.sol:110`. Not readable from outside - it is a
    ///      `private constant` - so it is cited here and then PROVEN by
    ///      `test_F9_2`, which measures the ceiling instead of trusting it.
    uint256 internal constant SHARE_SYNC_GAS = 120_000;

    /// @dev `ArgusV4RewardTracker.MAX_BATCH`.
    uint256 internal constant MAX_BATCH = 200;

    /// @dev `GAS.v4.distributeFixedFork` in `lib/economics.mjs`.
    uint256 internal constant FIXED_GAS = 29_560;

    ArgusV4LaunchConfig internal cfgReg;
    ArgusV4RewardTracker internal trackerImpl;
    ArgusV4LaunchToken internal tokenImpl;
    address internal creator = makeAddr("boundCreator");
    address internal portalStub = makeAddr("boundPortalStub");

    function setUp() public {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc");
        ArcPrecompiles.install();
        cfgReg = new ArgusV4LaunchConfig();
        trackerImpl = new ArgusV4RewardTracker();
        tokenImpl = new ArgusV4LaunchToken(address(trackerImpl), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfgReg);
    }

    function _holder(uint256 i) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked("bound.holder", i)))));
    }

    function _launch(RewardMode m, address impl)
        internal
        returns (ArgusV4LaunchToken token, address tracker)
    {
        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: m, minimumShareBalance: 0}));
        token = ArgusV4LaunchToken(Clones.clone(impl));
        address[] memory extra = new address[](0);
        token.initialize("Bound", "BND", "", SUPPLY, address(this), creator, portalStub, extra);
        tracker = token.rewardTracker();
    }

    /// @dev The payout shape, measured once: a transfer between two non-zero,
    ///      non-exempt, already-warm accounts. Factored out so each measurement
    ///      costs one local instead of three - the first version of this file
    ///      would not compile for stack depth, which is its own small argument
    ///      for keeping the shape in one place.
    function _payoutShapedTransferGas(ArgusV4LaunchToken token, address dest) internal returns (uint256) {
        token.transfer(dest, 1e18);
        uint256 g = gasleft();
        token.transfer(dest, 1e18);
        return g - gasleft();
    }

    /// @dev A launch whose tracker implementation burns every drop of gas it is
    ///      forwarded. The ceiling's positive control.
    function _hostileLaunch() internal returns (ArgusV4LaunchToken token) {
        GasBurningTracker burner = new GasBurningTracker();
        ArgusV4LaunchToken impl =
            new ArgusV4LaunchToken(address(burner), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfgReg);
        (token,) = _launch(RewardMode.IN_KIND, address(impl));
        require(token.rewardTracker() != address(0), "the hostile launch cloned no tracker");
    }

    /// @dev `distribute` of a full `MAX_BATCH` in IN_KIND, per holder.
    function _observedInKindPerHolder() internal returns (uint256) {
        (ArgusV4LaunchToken t, address tr) = _launch(RewardMode.IN_KIND, address(tokenImpl));
        address[] memory users = new address[](MAX_BATCH);
        for (uint256 i; i < MAX_BATCH; ++i) {
            users[i] = _holder(i);
            t.transfer(users[i], SUPPLY / (MAX_BATCH * 4));
        }
        t.transfer(tr, SUPPLY / 8);
        ArgusV4RewardTracker(payable(tr)).syncDeposit();
        uint256 g = gasleft();
        uint256 paid = ArgusV4RewardTracker(payable(tr)).distribute(users);
        uint256 used = g - gasleft();
        require(paid == MAX_BATCH, "not every holder was paid");
        return used / MAX_BATCH;
    }

    // ---------------------------------------------------------------------
    // 1. What an IN_KIND payout costs today.
    // ---------------------------------------------------------------------

    /// @notice The observed per-holder cost, at the batch size the keeper plans.
    /// @dev Reproduces `GAS.v4.distributePerHolderInKind`. This is the number the
    ///      report has; the point of this file is that it is not the bound.
    function test_F9_1_observedInKindPerHolder() public {
        uint256 perHolder = _observedInKindPerHolder();
        emit log_named_uint("IN_KIND observed per holder      ", perHolder);
        emit log_named_uint("  200 x observed + fixed         ", FIXED_GAS + perHolder * MAX_BATCH);
        emit log_named_uint("  Arc block gas limit            ", ARC_BLOCK_GAS_LIMIT);
        assertLt(
            FIXED_GAS + perHolder * MAX_BATCH,
            ARC_BLOCK_GAS_LIMIT,
            "the OBSERVED 200-batch does not even fit"
        );
    }

    // ---------------------------------------------------------------------
    // 2. The ceiling, proven rather than read.
    // ---------------------------------------------------------------------

    /// @notice What the two share syncs can cost AT WORST, measured against a
    ///         tracker that burns everything it is handed.
    ///
    /// @dev THE THREE MEASUREMENTS ARE ALL IN ONE SHAPE - a transfer from a
    ///      non-zero sender to a non-zero, non-exempt, ALREADY-WARM recipient,
    ///      which is exactly the shape an in-kind payout produces. Warming first
    ///      matters: a cold recipient's SSTORE would land in all three figures
    ///      and cancel, but it would also inflate the ceiling with a cost that
    ///      is not the share sync's.
    ///
    ///      `plain` has NO tracker (`RewardMode.NONE` clones none), so it is the
    ///      share-sync-free floor. The difference between the other two and it is
    ///      the share syncs and only the share syncs.
    function test_F9_2_theShareSyncCeilingIsProvenNotAssumed() public {
        address dest = _holder(9_001);

        (ArgusV4LaunchToken plain,) = _launch(RewardMode.NONE, address(tokenImpl));
        assertEq(plain.rewardTracker(), address(0), "the NONE launch cloned a tracker");
        uint256 plainGas = _payoutShapedTransferGas(plain, dest);

        (ArgusV4LaunchToken real,) = _launch(RewardMode.IN_KIND, address(tokenImpl));
        uint256 sObserved = _payoutShapedTransferGas(real, dest) - plainGas;

        ArgusV4LaunchToken hostile = _hostileLaunch();
        uint256 sMax = _payoutShapedTransferGas(hostile, dest) - plainGas;

        emit log_named_uint("payout-shaped transfer, NO tracker    ", plainGas);
        emit log_named_uint("  S_observed (two real share syncs)   ", sObserved);
        emit log_named_uint("  S_max      (two capped share syncs) ", sMax);
        emit log_named_uint("  2 x SHARE_SYNC_GAS                  ", 2 * SHARE_SYNC_GAS);

        // THE CAP BINDS. A burner that consumed the transaction rather than its
        // stipend would show here as a figure far above 2 x SHARE_SYNC_GAS, or as
        // a revert. The headroom below the 5% ceiling is the two CALLs, the two
        // catches and EIP-150's retained 1/64 - none of which the constant covers,
        // which is why this is measured rather than derived.
        assertGt(sMax, sObserved, "an unbounded tracker cost no more than the real one");
        assertGt(sMax, 2 * SHARE_SYNC_GAS - 20_000, "the burner did not reach the cap: it is not a ceiling");
        assertLt(sMax, (2 * SHARE_SYNC_GAS * 105) / 100, "the share-sync cap did NOT bind");

        // The token survived it. `_trySetShare` exists for this property, and the
        // bound is only interesting if the worst case is a cost rather than a brick.
        assertEq(hostile.balanceOf(dest), 2e18, "a burning tracker broke the transfer");
    }

    // ---------------------------------------------------------------------
    // 3. The bound, and the batch size that survives it.
    // ---------------------------------------------------------------------

    /// @notice 🔴 200 IN_KIND PAYOUTS DO NOT FIT IN AN ARC BLOCK UNDER THE BOUND.
    ///
    /// @dev `P_max = P_observed - S_observed + S_max`. Every term is measured in
    ///      this file. The batch size the keeper may send is then the largest N
    ///      with `FIXED_GAS + N * P_max < block gas limit`, and
    ///      `lib/economics.mjs` sizes IN_KIND batches on exactly this number.
    ///
    ///      200 remains SAFE IN PRACTICE, because `setShare`'s work is fixed and
    ///      no holder can inflate it. It is observed-safe, not bound-safe, and
    ///      the whole of this engagement turns on not printing those two the
    ///      same way.
    function test_F9_3_theBoundAndTheBatchSizeThatSurvivesIt() public {
        uint256 pObserved = _observedInKindPerHolder();

        address dest = _holder(9_002);
        (ArgusV4LaunchToken plain,) = _launch(RewardMode.NONE, address(tokenImpl));
        uint256 plainGas = _payoutShapedTransferGas(plain, dest);
        (ArgusV4LaunchToken real,) = _launch(RewardMode.IN_KIND, address(tokenImpl));
        uint256 sObserved = _payoutShapedTransferGas(real, dest) - plainGas;
        uint256 sMax = _payoutShapedTransferGas(_hostileLaunch(), dest) - plainGas;

        uint256 pMax = pObserved - sObserved + sMax;

        emit log_named_uint("P_observed per holder (IN_KIND)  ", pObserved);
        emit log_named_uint("S_observed                       ", sObserved);
        emit log_named_uint("S_max                            ", sMax);
        emit log_named_uint("P_max = P_obs - S_obs + S_max    ", pMax);
        emit log_named_uint("200 x P_max + fixed              ", FIXED_GAS + MAX_BATCH * pMax);
        emit log_named_uint("Arc block gas limit              ", ARC_BLOCK_GAS_LIMIT);
        emit log_named_uint("largest N that fits the CHAIN    ", (ARC_BLOCK_GAS_LIMIT - FIXED_GAS) / pMax);
        emit log_named_uint(
            "largest N under the 60% courtesy ", ((ARC_BLOCK_GAS_LIMIT * 6_000) / 10_000 - FIXED_GAS) / pMax
        );

        assertGt(pMax, pObserved, "the bound is not above the observation");
        assertGt(
            FIXED_GAS + MAX_BATCH * pMax,
            ARC_BLOCK_GAS_LIMIT,
            "200 IN_KIND payouts DO fit under the bound: F-9 is refuted"
        );
        assertLt((ARC_BLOCK_GAS_LIMIT - FIXED_GAS) / pMax, MAX_BATCH, "the chain-bound batch is not below MAX_BATCH");
        assertGt((ARC_BLOCK_GAS_LIMIT - FIXED_GAS) / pMax, 0, "nothing fits at all, which cannot be right");
    }

    /// @notice The same question for `QUOTE`, which is the control.
    ///
    /// @dev THE ARGUMENT THE REPORT MADE IS TRUE HERE. `payoutAsset` is `0x3600`
    ///      and a transfer of it runs no launch-token code, so there is no
    ///      share-sync term and the observed cost IS the bound. If this test ever
    ///      goes red the QUOTE half of §3 has stopped holding too.
    function test_F9_4_quoteRunsNoLaunchTokenCodeOnThePayoutPath() public {
        (ArgusV4LaunchToken t, address tr) = _launch(RewardMode.QUOTE, address(tokenImpl));
        assertEq(
            ArgusV4RewardTracker(payable(tr)).payoutAsset(),
            ArgusUnits.USDC,
            "a QUOTE tracker's payout asset is not the quote asset"
        );
        assertTrue(
            ArgusV4RewardTracker(payable(tr)).payoutAsset() != address(t),
            "a QUOTE payout transfers the launch token, which would run its _update"
        );
    }
}
