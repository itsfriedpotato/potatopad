// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {DeployArgusV4} from "../../script/DeployArgusV4.s.sol";
import {ArgusV4FeeLocker} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {
    ArgusV4Portal,
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView,
    V4LaunchParams,
    V4TokenMeta
} from "../../src/ArgusV4Portal.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusConstants} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";

/*//////////////////////////////////////////////////////////////////////////
    REHEARSAL FOR `script/DeployArgusV4.s.sol` AGAINST REAL ARC MAINNET STATE

    PIN 19,370,000 - the same block the v4 launch-token fork suite and the
    deployment-gap document both use, so a result that depends on one block's
    state shows up as a DISAGREEMENT with those files rather than as agreement
    by construction.

    WHY A FORK TEST FOR FIVE `new` EXPRESSIONS. Because `ArgusV4Portal`'s
    constructor calls `stateView.poolManager()` and reverts unless it equals the
    PoolManager it was handed, so there is no chain without a real Uniswap v4
    deployment on which this script can be exercised at all - and because the
    thing actually worth rehearsing is not the deploy. It is the LAUNCH through
    the Portal the script produced, and the three fields on the resulting
    tracker. Three of the launch token's four permanent immutables are SILENT
    when miswired; all three become visible there and nowhere else.

    NOTHING HERE BROADCASTS AND NOTHING HERE IS DEPLOYED TO ARC. Every contract
    below is created on the fork.
//////////////////////////////////////////////////////////////////////////*/

/// @dev Exposes the script's internals so the tests drive the REAL script -
///      `_preflight`, `_deploy`, `_postflight`, `_report` - rather than a copy
///      of them. Same shape as {DeployArgusInfraHarness}.
contract DeployArgusV4Harness is DeployArgusV4 {
    function deploy(Config memory c) external returns (Deployed memory) {
        return _deploy(c);
    }

    function preflight(Config memory c) external view {
        _preflight(c);
    }

    function postflight(Deployed memory d, Config memory c) external view {
        _postflight(d, c);
    }

    function readConfig() external view returns (Config memory) {
        return _readConfig();
    }

    function checkBps(string memory key, uint256 raw, uint256 max) external pure returns (uint16) {
        return _checkBps(key, raw, max);
    }

    /// @dev Exposed so the report is EXECUTED by the suite rather than merely
    ///      compiled. It reads the eleven immutable getters off two live contracts and
    ///      builds the paste block by string concatenation, and it is the one
    ///      thing here whose output a human copies into a config file and into
    ///      `DEPLOYED.md`.
    function report(Deployed memory d) external view {
        _report(d);
    }

    /// @dev Exposed so a test can show that the BEHAVIOURAL half of §4 item 6
    ///      passes on an impostor while the IDENTITY half refuses it. Without
    ///      this the claim "a length check alone is weaker than it looks" would
    ///      be an assertion in a comment.
    function answersWith32Bytes(address target, string memory signature) external view returns (bool) {
        return _answersWith32Bytes(target, signature);
    }

    function poolManagerConst() external pure returns (address) {
        return POOL_MANAGER;
    }

    function positionManagerConst() external pure returns (address) {
        return POSITION_MANAGER;
    }

    function stateViewConst() external pure returns (address) {
        return STATE_VIEW;
    }

    function quoteAssetConst() external pure returns (address) {
        return QUOTE_ASSET;
    }
}

/*//////////////////////////////////////////////////////////////////////////
    THE DEFEATS - one impostor per silent case, each a real contract
//////////////////////////////////////////////////////////////////////////*/

/// @dev An arbitrary live 18-decimal ERC-20, standing in for the case §3.3
///      measured: a `QUOTE`-mode launch wired to a foreign asset initializes
///      cleanly, wires a tracker, and reports that foreign address from
///      `quoteAsset()` and `payoutAsset()` while the Portal pools the same token
///      against `0x3600...0000`.
///
///      18 decimals ON PURPOSE. The tracker refuses more than 18 and refuses an
///      asset that cannot answer `decimals()` at all, so those two shapes are
///      already loud; 18 is inside the accepted band and is therefore the shape
///      a preflight has to catch.
contract ForeignQuoteAsset is ERC20 {
    constructor() ERC20("Foreign Quote", "FQ") {
        _mint(msg.sender, 1e24);
    }
}

/// @dev A tracker implementation that is NOT this repository's tracker but
///      passes everything except an identity check: it has code, it answers
///      `payoutAsset()` with 32 bytes, and its `initialize` has the same
///      selector and returns nothing.
///
///      THIS CONTRACT IS THE ARGUMENT FOR THE `extcodehash` CHECK. The gap doc
///      says "a length check alone is weaker than it looks; the dead-proxy
///      failure is a length-0 target, but an impostor WITH code passes a length
///      check". This is that impostor, and `test_C6` shows both weaker checks
///      passing on it in the same run.
contract TrackerImpostor {
    address public payoutAsset;
    address public venue;
    uint8 public payoutDecimals;

    function initialize(address, address payoutAsset_, address venue_, uint8, uint96, address[] calldata)
        external
    {
        payoutAsset = payoutAsset_;
        venue = venue_;
        payoutDecimals = 6;
    }

    function isExcluded(address) external pure returns (bool) {
        return true;
    }

    function setShare(address, uint256) external {}
}

/// @dev A contract with code that cannot answer `configFor(address)`. Separates
///      §4 item 7's two halves: "has code" and "answers".
contract MuteRegistry {
    uint256 public somethingElse = 1;
}

/// @dev A StateView that answers `poolManager()` with the REAL PoolManager.
///
///      🔴 IT HAS TO ANSWER CORRECTLY OR THE DEFEAT CANNOT BE BUILT AT ALL.
///      `ArgusV4Portal`'s constructor reverts `InvalidConfig()` unless the
///      StateView it is handed names the PoolManager it is handed
///      (`ArgusV4Portal.sol:511`), so a StateView naming anything else cannot
///      reach a deployed Portal through any path. The only StateView defect the
///      postflight can still be shown to catch is therefore an HONEST view onto
///      the RIGHT venue that is simply NOT THE PINNED ONE - which is exactly
///      what `portal.stateView() == STATE_VIEW` asserts and nothing else does.
contract ForeignStateView {
    address public immutable poolManager;

    constructor(address poolManager_) {
        poolManager = poolManager_;
    }
}

/*//////////////////////////////////////////////////////////////////////////
    BASE
//////////////////////////////////////////////////////////////////////////*/

abstract contract DeployV4ForkBase is Test {
    /// @dev Same pin as `test/fork/ArgusV4LaunchTokenFork.t.sol` and as the
    ///      deployment-gap document's probes.
    uint256 internal constant PIN = 19_370_000;

    /// @dev 🔴 THE SECOND POOLMANAGER-SHAPED CONTRACT ON ARC, and it is a REAL
    ///      LIVE ADDRESS rather than a synthetic one. 24,009 bytes - the
    ///      canonical PoolManager's exact runtime size - deployed by an EOA on
    ///      2026-07-30, ownership renounced, ONE pool ever initialized on it,
    ///      $0.000832 of quote inventory.
    ///
    ///      It is used here as the wrong-but-live venue in the negative
    ///      controls, because a synthetic impostor would prove that the check
    ///      catches something the tester invented. This one is the thing an
    ///      operator could actually paste by mistake: every ERC-6909 census in
    ///      this engagement hardcoded the other address and could not have seen
    ///      this one, and the two differ by twenty bytes.
    address internal constant SECOND_POOL_MANAGER = 0x5C72fBE6DBbbC4fd8f98d754dB8720FeB7A83fA8;

    /// @dev The canonical Uniswap v4 PoolManager on ETHEREUM mainnet. Empty
    ///      bytecode on Arc, and used as the negative control for "has code":
    ///      without it, `assertGt(code.length, 0)` on five addresses is a
    ///      tautology about a chain rather than a measurement.
    address internal constant ETHEREUM_POOL_MANAGER = 0x000000000004444c5dc75cB358380D2e3dE08A90;

    uint256 internal constant SUPPLY = 1e27;
    uint256 internal constant FDV = 2_500e6;

    DeployArgusV4Harness internal harness;
    address internal treasuryAddr;
    address internal creatorAddr;
    address internal deployerAddr;

    function _fork() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc mainnet");
        ArcPrecompiles.install();

        harness = new DeployArgusV4Harness();
        vm.label(address(harness), "DeployArgusV4Harness");
        treasuryAddr = makeAddr("treasury");
        creatorAddr = makeAddr("creator");
        deployerAddr = makeAddr("deployer");
        vm.deal(deployerAddr, 10e18);
    }

    /// @dev Deliberately not a round number, and different from the v3 line's
    ///      4200, so an assertion that passes because every value in the repo is
    ///      the same number proves the argument arrived rather than that it
    ///      arrived in the right slot.
    function _config() internal view returns (DeployArgusV4.Config memory c) {
        c.treasury = treasuryAddr;
        c.lockerTreasuryBps = 2_750;
        // Uncapped here: these suites are about wiring, not the dev-buy ceiling.
        c.devBuyMaxBps = 10_000;
    }

    function _deployed() internal returns (DeployArgusV4.Deployed memory) {
        return harness.deploy(_config());
    }

    /*//////////////////////////////////////////////////////////////
                       BUILDING A MISWIRED SET
    //////////////////////////////////////////////////////////////*/

    /// @dev A complete, deployable set with ONE immutable replaced. Every
    ///      negative control below is one call to this followed by one call to
    ///      `postflight`.
    ///
    ///      🔴 EVERY CONSTRUCTION HAPPENS HERE AND NOT INSIDE AN ARMED
    ///      `vm.expectRevert`. That is not tidiness. This codebase has recorded
    ///      the same trap three times: `vm.expectRevert` armed on a helper whose
    ///      first statement is `new ArgusV4LaunchToken(...)` catches the CONTRACT
    ///      CREATION and reports "next call did not revert as expected" about a
    ///      constructor that was never meant to. The tests arm on the
    ///      `postflight` call and on nothing else.
    function _miswired(address trackerImpl, address poolManager, address quoteAsset, address launchConfig)
        internal
        returns (DeployArgusV4.Deployed memory d)
    {
        d.launchConfig = ArgusV4LaunchConfig(launchConfig);
        d.trackerImpl = trackerImpl;
        d.tokenImpl = address(
            new ArgusV4LaunchToken(trackerImpl, poolManager, quoteAsset, ArgusV4LaunchConfig(launchConfig))
        );
        d.lockerImpl = address(new ArgusV4FeeLocker());

        // The PORTAL is always correct. That is the point: the whole class of
        // failure is the token and the Portal naming DIFFERENT deployments, and
        // a test that miswired both would be testing nothing.
        d.portal = new ArgusV4Portal(
            IV4PoolManager(harness.poolManagerConst()),
            IV4PositionManagerPad(harness.positionManagerConst()),
            IV4StateView(harness.stateViewConst()),
            d.tokenImpl,
            d.lockerImpl,
            treasuryAddr,
            2_750,
            10_000
        );
    }

    /// @dev The correctly wired set, expressed through the same helper, so the
    ///      difference between a control and its defeat is exactly one argument.
    function _goodParts() internal returns (address trackerImpl, address launchConfig) {
        trackerImpl = address(new ArgusV4RewardTracker());
        launchConfig = address(new ArgusV4LaunchConfig());
    }

    /*//////////////////////////////////////////////////////////////
                                LAUNCHING
    //////////////////////////////////////////////////////////////*/

    function _params() internal pure returns (V4LaunchParams memory) {
        return V4LaunchParams({
            name: "Argus V4 Deploy Rehearsal", symbol: "ARGV4R", totalSupply: SUPPLY, startFdvUsdc6: FDV
        });
    }

    function _meta() internal pure returns (V4TokenMeta memory) {
        return V4TokenMeta({imageURI: "ipfs://rehearsal", website: "", twitter: "", telegram: "", description: ""});
    }

    /// @dev Writes the creator's reward mode BEFORE the launch, which is the
    ///      only order in which it can be written at all - see
    ///      {ArgusV4LaunchConfig}. `QUOTE` rather than `IN_KIND` deliberately:
    ///      under `IN_KIND` the payout asset is the token itself, so
    ///      `tracker.payoutAsset() == 0x3600...0000` would be false on a
    ///      CORRECTLY wired deployment and the §4 item 8 assertion would be
    ///      meaningless. The rehearsal only measures what it is meant to measure
    ///      in QUOTE mode, and `DEPLOY_V4.md` says so in the runbook step.
    function _configureQuoteMode(address registry, address creator) internal {
        vm.prank(creator);
        ArgusV4LaunchConfig(registry)
            .setConfig(RewardConfig({mode: RewardMode.QUOTE, minimumShareBalance: 0}));
    }

    function _launch(ArgusV4Portal p, address creator) internal returns (address) {
        vm.prank(creator);
        return p.launch(_params(), _meta(), bytes32(0));
    }
}

/*//////////////////////////////////////////////////////////////////////////
    A - THE SCRIPT DEPLOYS THE SET IT SAYS IT DEPLOYS
//////////////////////////////////////////////////////////////////////////*/

contract DeployArgusV4ScriptTest is DeployV4ForkBase {
    function setUp() public {
        _fork();
    }

    /// @dev The address set the whole script rests on, re-verified at the pin.
    ///      An address registry is a hypothesis about a chain until something
    ///      calls it.
    ///
    ///      🔴 THE LAST TWO ASSERTIONS ARE THE RESOLUTION OF THE TWO-POOLMANAGER
    ///      QUESTION, WRITTEN DOWN AS A TEST. The second venue is live and has
    ///      the canonical PoolManager's exact runtime SIZE; what distinguishes
    ///      them is that the StateView names one of them and not the other. If
    ///      that ever stops being true, this test is where it surfaces.
    function test_A1_theV4StackIsWhatItClaimsToBe() public view {
        assertGt(harness.poolManagerConst().code.length, 0, "PoolManager has no code");
        assertGt(harness.positionManagerConst().code.length, 0, "PositionManager has no code");
        assertGt(harness.stateViewConst().code.length, 0, "StateView has no code");
        assertGt(harness.quoteAssetConst().code.length, 0, "quote asset has no code");

        // NEGATIVE CONTROL. Ethereum's canonical v4 PoolManager address is EMPTY
        // on Arc, so "has code" above is a measurement and not a tautology.
        assertEq(ETHEREUM_POOL_MANAGER.code.length, 0, "control failed: the ETH PoolManager has code here");

        assertEq(
            IV4StateView(harness.stateViewConst()).poolManager(),
            harness.poolManagerConst(),
            "StateView names a different PoolManager"
        );

        // THE SECOND VENUE IS REAL, AND IT IS NOT THE ONE. Both halves matter:
        // the first says the impostor used by the negative controls below is a
        // live contract rather than a fiction, the second says the resolution
        // holds at this pin.
        assertEq(SECOND_POOL_MANAGER.code.length, 24_009, "the second venue is not 24,009 bytes");
        assertTrue(SECOND_POOL_MANAGER != harness.poolManagerConst(), "the two venues are the same address");
        assertTrue(
            IV4StateView(harness.stateViewConst()).poolManager() != SECOND_POOL_MANAGER,
            "the StateView names the SECOND venue"
        );
    }

    /// @dev All five contracts, every constructor argument, read back off the
    ///      deployed contracts rather than compared against the locals the
    ///      script passed in.
    function test_A2_deployWiresEveryImmutable() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        ArgusV4LaunchToken t = ArgusV4LaunchToken(d.tokenImpl);
        ArgusV4Portal p = d.portal;

        // THE TOKEN'S FOUR PERMANENT IMMUTABLES.
        assertEq(t.trackerImpl(), d.trackerImpl, "token.trackerImpl is not the tracker deployed");
        assertEq(t.poolManager(), harness.poolManagerConst(), "token.poolManager is not the pinned venue");
        assertEq(t.quoteAsset(), ArgusUnits.USDC, "token.quoteAsset is not 0x3600...0000");
        assertEq(address(t.launchConfig()), address(d.launchConfig), "token.launchConfig is not the registry");

        // THE PORTAL'S SEVEN.
        assertEq(address(p.poolManager()), harness.poolManagerConst(), "portal.poolManager");
        assertEq(address(p.positionManager()), harness.positionManagerConst(), "portal.positionManager");
        assertEq(address(p.stateView()), harness.stateViewConst(), "portal.stateView");
        assertEq(p.tokenImpl(), d.tokenImpl, "portal.tokenImpl");
        assertEq(p.feeLockerImpl(), d.lockerImpl, "portal.feeLockerImpl");
        assertEq(p.treasury(), c.treasury, "portal.treasury");
        assertEq(uint256(p.lockerTreasuryBps()), uint256(c.lockerTreasuryBps), "portal.lockerTreasuryBps");

        // §4 item 4, stated here as an assertion as well as a `require`, because
        // this is the sentence the gap document calls the single highest-value
        // one in the list.
        assertEq(t.poolManager(), address(p.poolManager()), "token and Portal name different venues");

        // Five distinct addresses with code.
        assertGt(address(d.launchConfig).code.length, 0, "launchConfig has no code");
        assertGt(d.trackerImpl.code.length, 0, "trackerImpl has no code");
        assertGt(d.tokenImpl.code.length, 0, "tokenImpl has no code");
        assertGt(d.lockerImpl.code.length, 0, "lockerImpl has no code");
        assertGt(address(p).code.length, 0, "portal has no code");

        // §4 item 6(a)'s premise: the locally compiled runtime really is what a
        // `new ArgusV4RewardTracker()` puts on chain. If this ever stops holding
        // - a metadata setting, an immutable added to the tracker - the identity
        // check would start refusing correct deployments, and this is where that
        // shows up rather than during a broadcast.
        assertEq(
            d.trackerImpl.codehash,
            keccak256(type(ArgusV4RewardTracker).runtimeCode),
            "the deployed tracker is not the locally compiled one"
        );

        // Run the report. It has no assertable output, and that is exactly why
        // it is called here: it is otherwise the only code in the script the
        // suite compiles and never executes, and it is the part a human copies
        // into `.env` and into `DEPLOYED.md`. Read it once with -vv.
        harness.report(d);
    }

    /// @dev THE NARROWING TEST. Every refusal below passes trivially if
    ///      `_postflight` refuses everything, so the green case has to be
    ///      asserted or the negative controls measure nothing.
    function test_A3_postflightAcceptsWhatTheScriptDeployed() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);
        harness.postflight(d, c);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    B - PREFLIGHT REFUSALS (gap doc §4 group A)
//////////////////////////////////////////////////////////////////////////*/

contract DeployArgusV4PreflightTest is DeployV4ForkBase {
    function setUp() public {
        _fork();
    }

    /// @dev Every call is pranked as {deployerAddr} and that is not decoration.
    ///      `_preflight` reads `msg.sender.balance`, because under `forge script`
    ///      msg.sender IS the broadcasting account - the script contract never
    ///      holds the gas. Calling the harness unpranked would measure this test
    ///      contract's balance instead, and a `vm.deal(harness, 0)` would then
    ///      prove nothing. On the v3 line that is exactly how the underfunded
    ///      case first passed for the wrong reason.
    function _preflightAs(address who, DeployArgusV4.Config memory c) internal {
        vm.prank(who);
        harness.preflight(c);
    }

    /// @dev The narrowing test for this group.
    function test_B1_preflightAcceptsAGoodConfig() public {
        _preflightAs(deployerAddr, _config());
    }

    function test_B2_preflightRefusesTheWrongChain() public {
        DeployArgusV4.Config memory c = _config();
        vm.chainId(1);
        vm.expectRevert(bytes("wrong chain: expected Arc 5042"));
        _preflightAs(deployerAddr, c);
    }

    /// @dev §4 item 2. The check the token's `poolManager` immutable does not
    ///      have: its constructor tests non-zero and nothing else, so a codeless
    ///      venue launches cleanly and the tracker excludes an address that is
    ///      not a venue at all.
    function test_B3_preflightRefusesACodelessPoolManager() public {
        DeployArgusV4.Config memory c = _config();
        vm.etch(harness.poolManagerConst(), "");
        vm.expectRevert(bytes("no v4 PoolManager at the pinned address"));
        _preflightAs(deployerAddr, c);
    }

    function test_B4_preflightRefusesACodelessStateView() public {
        DeployArgusV4.Config memory c = _config();
        vm.etch(harness.stateViewConst(), "");
        vm.expectRevert(bytes("no v4 StateView at the pinned address"));
        _preflightAs(deployerAddr, c);
    }

    /// @dev 🔴 §4 item 3, DEFEATED WITH THE REAL SECOND VENUE. The Portal's
    ///      constructor makes this same check, and by then four contracts are
    ///      already deployed - including the token implementation whose
    ///      `poolManager` immutable can never be corrected.
    function test_B5_preflightRefusesAStateViewNamingAnotherPoolManager() public {
        DeployArgusV4.Config memory c = _config();
        vm.mockCall(
            harness.stateViewConst(),
            abi.encodeWithSignature("poolManager()"),
            abi.encode(SECOND_POOL_MANAGER)
        );
        vm.expectRevert(bytes("StateView names a different PoolManager: wrong venue?"));
        _preflightAs(deployerAddr, c);
    }

    function test_B6_preflightRefusesAPositionManagerNamingAnotherPoolManager() public {
        DeployArgusV4.Config memory c = _config();
        vm.mockCall(
            harness.positionManagerConst(),
            abi.encodeWithSignature("poolManager()"),
            abi.encode(SECOND_POOL_MANAGER)
        );
        vm.expectRevert(bytes("PositionManager names a different PoolManager: wrong venue?"));
        _preflightAs(deployerAddr, c);
    }

    /// @dev The Portal's constructor rejects this too, as an unnamed
    ///      `ZeroAddress` after four contracts have already been deployed.
    function test_B7_preflightRefusesAZeroTreasury() public {
        DeployArgusV4.Config memory c = _config();
        c.treasury = address(0);
        vm.expectRevert(bytes("ARGUS_V4_TREASURY is the zero address"));
        _preflightAs(deployerAddr, c);
    }

    /// @dev 🔴 THE ZERO THAT `_checkBps` CANNOT SEE, AND THE ASYMMETRY THAT MAKES
    ///      IT ITS OWN CHECK RATHER THAN A SHARED ONE.
    ///
    ///      `_checkBps` bounds from above only, which is correct for
    ///      `lockerTreasuryBps` because `0` is a legal split there - the treasury
    ///      takes nothing from LP fees. `devBuyMaxBps` runs through the same
    ///      helper and inherits the same missing floor, but `0` there refuses
    ///      every opening buy forever and the Portal's constructor rejects it.
    ///
    ///      Without this the rejection arrives mid-broadcast, after four
    ///      contracts are on chain, as a bare `InvalidConfig` the constructor
    ///      also uses for five other conditions. The POSITIVE CONTROL is that
    ///      `_config()`'s own value passes, so this is about the zero rather than
    ///      about the call.
    function test_B7a_preflightRefusesAZeroDevBuyCeiling() public {
        DeployArgusV4.Config memory c = _config();
        c.devBuyMaxBps = 0;
        vm.expectRevert(bytes("ARGUS_V4_DEV_BUY_MAX_BPS is zero: the Portal refuses that"));
        _preflightAs(deployerAddr, c);

        // And `0` is legal on the OTHER uint16, which is the whole reason the two
        // cannot share one guard.
        c = _config();
        c.lockerTreasuryBps = 0;
        _preflightAs(deployerAddr, c);
    }

    /// @dev Last check in `_preflight`, so this only means anything because the
    ///      six above pass with the same account funded.
    function test_B8_preflightRefusesAnUnfundedDeployer() public {
        vm.deal(deployerAddr, 0);
        vm.expectRevert(bytes("deployer underfunded for gas"));
        _preflightAs(deployerAddr, _config());
    }

    /// @dev The truncation guard, and the case that motivates it. 65536 is 0 in
    ///      uint16, and the Portal's own check is `> BPS`, which 0 passes. Left
    ///      unguarded this deploys a Portal whose treasury takes 0% of the LP fee
    ///      stream forever, silently, with no setter.
    function test_B9_checkBpsRefusesAValueThatWouldTruncateToZero() public {
        vm.expectRevert(bytes("ARGUS_V4_LOCKER_TREASURY_BPS is above its maximum of 10000"));
        harness.checkBps("ARGUS_V4_LOCKER_TREASURY_BPS", 65_536, ArgusConstants.BPS);
    }

    /// @dev In range, and narrowed without loss. The refusal above passes
    ///      trivially if `_checkBps` refuses everything.
    function test_B10_checkBpsAcceptsAValueInRange() public view {
        assertEq(uint256(harness.checkBps("ARGUS_V4_LOCKER_TREASURY_BPS", 2_750, 10_000)), 2_750);
        assertEq(uint256(harness.checkBps("ARGUS_V4_LOCKER_TREASURY_BPS", 10_000, 10_000)), 10_000);
    }

    /*//////////////////////////////////////////////////////////////
        THE TWO PREFLIGHT ASSERTIONS THE MUTATION SUITE DID NOT REACH

        B3 and B4 etch the PoolManager and the StateView. The `code.length`
        checks on the OTHER TWO pinned addresses had no case at all: deleting
        either turned nothing red, measured. They are here for the same reason
        B3 and B4 are, and the omission was coverage rather than reasoning -
        there is nothing weaker about these two.
    //////////////////////////////////////////////////////////////*/

    /// @dev The PositionManager is the contract that will custody every launch's
    ///      LP position. Note the ORDER this proves: the `code.length` check sits
    ///      BEFORE the `_poolManagerOf` cross-link, so a codeless PositionManager
    ///      refuses by its OWN name rather than as a cross-link mismatch - which
    ///      is what `_poolManagerOf` would report, since it returns `address(0)`
    ///      for a target that cannot answer.
    function test_B11_preflightRefusesACodelessPositionManager() public {
        DeployArgusV4.Config memory c = _config();
        vm.etch(harness.positionManagerConst(), "");
        vm.expectRevert(bytes("no v4 PositionManager at the pinned address"));
        _preflightAs(deployerAddr, c);
    }

    /// @dev The quote asset is `0x3600...0000`, Arc's ERC-20 view onto the native
    ///      balance. A codeless address there is the shape in which the postflight
    ///      `decimals()` probe returns `type(uint8).max` - so without this check
    ///      the first thing to notice would be an assertion about decimals rather
    ///      than about the asset, four contracts later.
    function test_B12_preflightRefusesACodelessQuoteAsset() public {
        DeployArgusV4.Config memory c = _config();
        vm.etch(harness.quoteAssetConst(), "");
        vm.expectRevert(bytes("no quote asset at the pinned address"));
        _preflightAs(deployerAddr, c);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    C - POSTFLIGHT REFUSALS: ONE PER SILENT CASE (gap doc §3 and §4 group B)

    Every test in this contract builds a set that DEPLOYS CLEANLY and LAUNCHES
    CLEANLY on chain - that is what "silent" means - and asserts that the
    postflight refuses to let it be broadcast.
//////////////////////////////////////////////////////////////////////////*/

contract DeployArgusV4PostflightTest is DeployV4ForkBase {
    function setUp() public {
        _fork();
    }

    /// @dev 🔴 §3.1 / §4 item 4. THE ONE THE VERIFICATION MEASURED.
    ///
    ///      A launch token wired to the second venue excludes the second venue
    ///      and leaves the venue the Portal actually pools on an ordinary
    ///      shareholder, permanently, with no setter. The launch is clean. The
    ///      token looks correct in a block explorer. Nothing announces it.
    function test_C1_postflightRefusesATokenWiredToTheOtherVenue() public {
        (address trackerImpl, address launchConfig) = _goodParts();
        DeployArgusV4.Deployed memory d =
            _miswired(trackerImpl, SECOND_POOL_MANAGER, ArgusUnits.USDC, launchConfig);
        DeployArgusV4.Config memory c = _config();

        // The defeat is REAL, not merely asserted: this set deploys, and the
        // token really does name the wrong venue.
        assertEq(ArgusV4LaunchToken(d.tokenImpl).poolManager(), SECOND_POOL_MANAGER, "setup failed");
        assertEq(address(d.portal.poolManager()), harness.poolManagerConst(), "setup failed");

        vm.expectRevert(
            bytes("token.poolManager() != portal.poolManager(): the token would exclude the wrong venue")
        );
        harness.postflight(d, c);
    }

    /// @dev §3.1, second shape. A `poolManager` with NO CODE AT ALL launches
    ///      cleanly - only `address(0)` is refused by the token's constructor.
    function test_C2_postflightRefusesATokenWiredToACodelessVenue() public {
        address codeless = address(0xDEAD01);
        assertEq(codeless.code.length, 0, "the codeless venue has code");

        (address trackerImpl, address launchConfig) = _goodParts();
        DeployArgusV4.Deployed memory d = _miswired(trackerImpl, codeless, ArgusUnits.USDC, launchConfig);
        DeployArgusV4.Config memory c = _config();

        vm.expectRevert(
            bytes("token.poolManager() != portal.poolManager(): the token would exclude the wrong venue")
        );
        harness.postflight(d, c);
    }

    /// @dev §3.3 / §4 item 5. A foreign 18-decimal ERC-20 is inside the band the
    ///      tracker accepts, so it initializes cleanly and is adopted as the
    ///      payout asset while the Portal pools against `0x3600...0000`.
    function test_C3_postflightRefusesAForeignQuoteAsset() public {
        address foreign = address(new ForeignQuoteAsset());
        (address trackerImpl, address launchConfig) = _goodParts();
        DeployArgusV4.Deployed memory d =
            _miswired(trackerImpl, harness.poolManagerConst(), foreign, launchConfig);
        DeployArgusV4.Config memory c = _config();

        assertEq(ArgusV4LaunchToken(d.tokenImpl).quoteAsset(), foreign, "setup failed");

        vm.expectRevert(bytes("token.quoteAsset() is not the asset the Portal pools against"));
        harness.postflight(d, c);
    }

    /// @dev §4 item 5, second half. Not redundant beside the address check: the
    ///      6 is the assumption every "on the intended deployment" statement in
    ///      the audit rests on, and it could not be read from this repository
    ///      before this script existed.
    function test_C4_postflightRefusesAQuoteAssetThatIsNotSixDecimals() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        vm.mockCall(ArgusUnits.USDC, abi.encodeWithSignature("decimals()"), abi.encode(uint8(18)));
        vm.expectRevert(bytes("quote asset does not report 6 decimals"));
        harness.postflight(d, c);
    }

    /// @dev 🔴 §3.2 / §4 item 6. THE FINDING THE GAP DOCUMENT ADDED, and the
    ///      worst of the six: a codeless `trackerImpl` launches cleanly and
    ///      installs a reward tracker that is DEAD.
    ///
    ///      `Clones.clone` of a codeless address produces a perfectly valid
    ///      EIP-1167 proxy - the proxy HAS code. A DELEGATECALL to a codeless
    ///      target SUCCEEDS, returning empty data. `initialize` returns no
    ///      values, so there is nothing to decode and nothing to fail on. The
    ///      token records a non-zero `rewardTracker` and pays nobody, forever.
    function test_C5_postflightRefusesACodelessTrackerImpl() public {
        address codeless = address(0xDEAD02);
        assertEq(codeless.code.length, 0, "the codeless tracker has code");

        (, address launchConfig) = _goodParts();
        DeployArgusV4.Deployed memory d =
            _miswired(codeless, harness.poolManagerConst(), ArgusUnits.USDC, launchConfig);
        DeployArgusV4.Config memory c = _config();

        vm.expectRevert(bytes("token.trackerImpl() has no code: a clone of it would be DEAD"));
        harness.postflight(d, c);
    }

    /// @dev 🔴 §4 item 6, AND THE REASON IT IS TWO CHECKS RATHER THAN ONE.
    ///
    ///      "A length check alone is weaker than it looks; the dead-proxy
    ///      failure is a length-0 target, but an impostor WITH code passes a
    ///      length check." This test constructs that impostor and shows BOTH
    ///      weaker checks passing on it in the same run, before the identity
    ///      check refuses it. Without the two `assertTrue`s below, the claim
    ///      would be a sentence in a comment.
    function test_C6_postflightRefusesATrackerImpostorThatPassesBothWeakerChecks() public {
        address impostor = address(new TrackerImpostor());
        (, address launchConfig) = _goodParts();
        DeployArgusV4.Deployed memory d =
            _miswired(impostor, harness.poolManagerConst(), ArgusUnits.USDC, launchConfig);
        DeployArgusV4.Config memory c = _config();

        // WEAKER CHECK 1 - a length check. PASSES on the impostor.
        assertGt(impostor.code.length, 0, "the impostor has no code: it is not an impostor");
        // WEAKER CHECK 2 - the behavioural probe. PASSES on the impostor.
        assertTrue(
            harness.answersWith32Bytes(impostor, "payoutAsset()"),
            "the impostor does not answer payoutAsset(): it would be caught by the weak check"
        );
        // AND IT IS NOT THIS REPOSITORY'S TRACKER.
        assertTrue(
            impostor.codehash != keccak256(type(ArgusV4RewardTracker).runtimeCode),
            "the impostor has the real tracker's codehash"
        );

        vm.expectRevert(bytes("token.trackerImpl() is not this repository's ArgusV4RewardTracker"));
        harness.postflight(d, c);
    }

    /// @dev §4 item 7, first half. This one is LOUD at launch - Solidity's
    ///      `extcodesize` check for a high-level call WITH return data sits
    ///      OUTSIDE the `try` in `_wireRewards`, so a codeless registry reverts
    ///      the launch. Checked anyway, because "loud" here means every launch
    ///      reverts forever on a pad that is already deployed and cannot be
    ///      corrected.
    function test_C7_postflightRefusesACodelessLaunchConfig() public {
        address codeless = address(0xDEAD03);
        assertEq(codeless.code.length, 0, "the codeless registry has code");

        (address trackerImpl,) = _goodParts();
        DeployArgusV4.Deployed memory d =
            _miswired(trackerImpl, harness.poolManagerConst(), ArgusUnits.USDC, codeless);
        DeployArgusV4.Config memory c = _config();

        vm.expectRevert(bytes("token.launchConfig() has no code"));
        harness.postflight(d, c);
    }

    /// @dev §4 item 7, second half, and the same shape as item 6: "has code" and
    ///      "answers" are different questions. A registry with code that cannot
    ///      answer `configFor` is a pad on which every launch reverts.
    function test_C8_postflightRefusesALaunchConfigThatCannotAnswer() public {
        address mute = address(new MuteRegistry());
        (address trackerImpl,) = _goodParts();
        DeployArgusV4.Deployed memory d =
            _miswired(trackerImpl, harness.poolManagerConst(), ArgusUnits.USDC, mute);
        DeployArgusV4.Config memory c = _config();

        assertGt(mute.code.length, 0, "the mute registry has no code: the wrong check would fire");

        vm.expectRevert(bytes("token.launchConfig() does not answer configFor(address)"));
        harness.postflight(d, c);
    }

    /// @dev Not a §3 silent case - it is a wiring error of the ordinary kind -
    ///      but it is the one that makes the deployed Portal clone an
    ///      implementation nobody looked at, and it costs one `eq`.
    function test_C9_postflightRefusesAPortalWiredToADifferentTokenImpl() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        // A second, perfectly valid token implementation. The Portal was built
        // from the first one; claim the second.
        (address trackerImpl, address launchConfig) = _goodParts();
        d.tokenImpl = address(
            new ArgusV4LaunchToken(
                trackerImpl, harness.poolManagerConst(), ArgusUnits.USDC, ArgusV4LaunchConfig(launchConfig)
            )
        );
        d.trackerImpl = trackerImpl;
        d.launchConfig = ArgusV4LaunchConfig(launchConfig);

        vm.expectRevert(bytes("portal.tokenImpl() is not the token this script deployed"));
        harness.postflight(d, c);
    }

    /// @dev The Portal is immutable with no owner. A wrong treasury is corrected
    ///      by deploying a second Portal, which leaves every token this one
    ///      launched pointing at this one.
    function test_C10_postflightRefusesAWrongTreasury() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        c.treasury = makeAddr("someone else");
        vm.expectRevert(bytes("portal.treasury() is not ARGUS_V4_TREASURY"));
        harness.postflight(d, c);
    }

    /*//////////////////////////////////////////////////////////////
        THE POSTFLIGHT ASSERTIONS THE MUTATION SUITE DID NOT REACH

        C1-C10 cover ten assertions. `_postflight` contains more than ten, and
        deleting any of the remainder turned NOTHING red - measured, one
        deletion at a time, over this whole file.

        🔴 EVERY DEFEAT BELOW IS BUILT FROM REAL, CORRECTLY COMPILED CONTRACTS,
        for the same reason C1 uses the real second venue rather than a
        synthetic one: each is a set that DEPLOYS CLEANLY and would LAUNCH
        CLEANLY, differing from the correct set in exactly one binding. A
        defeat that could not be constructed on chain proves the assertion
        catches something nobody could have done.

        The ordering matters and is asserted by the messages themselves. Each
        test arms the EXACT message of the assertion under test, so a defeat
        caught earlier by a different check fails the test rather than passing
        it - which is how a test can be wrong about which assertion it proves.
    //////////////////////////////////////////////////////////////*/

    /// @dev `token.poolManager() has no code`, which is NOT the item-4 identity
    ///      check beside it. C2 wires the token to a codeless venue while the
    ///      Portal keeps the real one, so the IDENTITY check refuses first and
    ///      this one never runs. The only way to reach it is for both sides to
    ///      agree on an address that has no code - so both keep the pinned
    ///      constant and the constant is emptied underneath them.
    function test_C11_postflightRefusesAVenueThatBothSidesAgreeOnAndThatHasNoCode() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        // AFTER the deploy, so the Portal's constructor cross-check has already
        // run against the real venue. This is the state a preflight exists to
        // make unreachable; the postflight refuses it anyway.
        vm.etch(harness.poolManagerConst(), "");
        vm.expectRevert(bytes("token.poolManager() has no code"));
        harness.postflight(d, c);
    }

    /// @dev A SECOND, PERFECTLY REAL tracker implementation. It passes the code
    ///      check, passes the `extcodehash` identity check (it is byte-identical
    ///      to the first) and answers `payoutAsset()`. Only the binding is wrong:
    ///      the token was built from the first tracker and the script believes it
    ///      deployed the second. Nothing weaker than this assertion sees it.
    function test_C12_postflightRefusesATokenBoundToATrackerThisRunDidNotDeploy() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        d.trackerImpl = address(new ArgusV4RewardTracker());
        vm.expectRevert(bytes("token.trackerImpl() is not the tracker this script deployed"));
        harness.postflight(d, c);
    }

    /// @dev The same shape on the registry. A second real `ArgusV4LaunchConfig`
    ///      has code and answers `configFor(address)`, so both of item 7's other
    ///      halves pass; the token is bound to the first one.
    function test_C13_postflightRefusesATokenBoundToARegistryThisRunDidNotDeploy() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        d.launchConfig = new ArgusV4LaunchConfig();
        vm.expectRevert(bytes("token.launchConfig() is not the registry this script deployed"));
        harness.postflight(d, c);
    }

    /// @dev And on the locker. The Portal was built from the locker the script
    ///      deployed; the script is handed a different real one. Every clone the
    ///      Portal ever makes comes from the Portal's, so a `DEPLOYED.md` naming
    ///      the other one records a contract no launch will ever use.
    function test_C14_postflightRefusesAPortalWiredToADifferentLockerImpl() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        d.lockerImpl = address(new ArgusV4FeeLocker());
        vm.expectRevert(bytes("portal.feeLockerImpl() is not the locker this script deployed"));
        harness.postflight(d, c);
    }

    /// @dev 🔴 THE ONE THAT MATTERS. `lockerTreasuryBps` is the ONLY permanent
    ///      value on the deployed set that a human chooses and for which ZERO IS
    ///      LEGAL - the treasury takes nothing from LP fees, forever, with no
    ///      setter and no error at any point. Every address immutable on both
    ///      contracts is refused at zero by its own constructor; this one is not,
    ///      and cannot be, because 0 is a valid split.
    ///
    ///      It had no firing case and `DEPLOY_V4.md` §6's eye-check omitted it,
    ///      so BOTH instruments missed the same permanent value. This is the
    ///      first half of that fix; the fifth eye-check is the second.
    ///
    ///      `1` rather than a round number, and `_config()` uses 2,750: the
    ///      defeat is one basis point away from correct, because a check that
    ///      only catches a wildly wrong split is not the check being claimed.
    function test_C15_postflightRefusesAConfiguredSplitThePortalDidNotTake() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        c.lockerTreasuryBps = c.lockerTreasuryBps - 1;

        // Uncapped here: these suites are about wiring, not the dev-buy ceiling.

        c.devBuyMaxBps = 10_000;
        vm.expectRevert(bytes("portal.lockerTreasuryBps() is not the configured split"));
        harness.postflight(d, c);
    }

    /// @dev 🔴 THE OTHER `uint16`, WHICH HAD NO READ-BACK AND THEREFORE NO
    ///      FIRING CASE. `devBuyMaxBps` arrived with the dev buy and its
    ///      read-back did not arrive with it, so of the constructor's two
    ///      adjacent `uint16`s one was verified after deployment and one was
    ///      not. This is that assertion shown to fire.
    ///
    ///      `10_000 - 1` rather than a round number, for the same reason
    ///      `test_C15` uses one basis point: a check that only catches a wildly
    ///      wrong ceiling is not the check being claimed.
    function test_C15a_postflightRefusesADevBuyCeilingThePortalDidNotTake() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        c.devBuyMaxBps = c.devBuyMaxBps - 1;
        vm.expectRevert(bytes("portal.devBuyMaxBps() is not the configured dev-buy ceiling"));
        harness.postflight(d, c);
    }

    /// @dev 🔴 THE TRANSPOSITION, BUILT AND REFUSED. Shape A on the contract
    ///      note: the call site passing the constructor's last two arguments in
    ///      the wrong order.
    ///
    ///      They are two adjacent bare `uint16`s, so the swap typechecks, and at
    ///      the suite's configured values it also CONSTRUCTS: `lockerTreasuryBps`
    ///      is bounded `[0, 10000]` and `devBuyMaxBps` `[1, 10000]`, and 2,750
    ///      and 10,000 are legal on both sides of the swap. Nothing on chain
    ///      objects. What is deployed takes the dev-buy number as its permanent
    ///      cut of every LP fee stream it ever earns, with no setter.
    ///
    ///      NOT VACUOUS, and the assertion below is where that is established:
    ///      the swapped Portal is first shown to have been built and to report
    ///      the two values in the wrong slots. A test that watched `postflight`
    ///      revert on a Portal that had failed to construct would be measuring
    ///      the constructor.
    ///
    ///      🔴 IT IS CAUGHT ONLY BECAUSE THE TWO CONFIGURED VALUES DIFFER. If
    ///      `_config` ever set them equal, the swap would be invisible to every
    ///      assertion in the script and this test would pass on a swapped
    ///      deployment. The first line asserts they differ, so that stays a
    ///      failing test rather than a silent hole.
    ///
    ///      AND IT ONLY COVERS SHAPE A. A swap in `.env` - the same two numbers
    ///      typed into each other's variables - leaves the Portal and the config
    ///      agreeing, so every assertion here passes. That shape is not
    ///      catchable by this script and is what `DEPLOY_V4.md` §6 items 5 and 6
    ///      exist for.
    function test_C15b_postflightRefusesTheTransposedUint16Pair() public {
        DeployArgusV4.Config memory c = _config();
        assertTrue(
            c.lockerTreasuryBps != c.devBuyMaxBps,
            "the two configured uint16s must differ or no control here sees a swap"
        );
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        d.portal = new ArgusV4Portal(
            IV4PoolManager(harness.poolManagerConst()),
            IV4PositionManagerPad(harness.positionManagerConst()),
            IV4StateView(harness.stateViewConst()),
            d.tokenImpl,
            d.lockerImpl,
            c.treasury,
            c.devBuyMaxBps, // <- the two arguments, swapped
            c.lockerTreasuryBps
        );
        assertEq(
            uint256(d.portal.lockerTreasuryBps()),
            uint256(c.devBuyMaxBps),
            "the swap did not construct"
        );
        assertEq(
            uint256(d.portal.devBuyMaxBps()),
            uint256(c.lockerTreasuryBps),
            "the swap did not construct"
        );

        vm.expectRevert(bytes("portal.lockerTreasuryBps() is not the configured split"));
        harness.postflight(d, c);
    }

    /// @dev 🔴 AND THE ZERO CASE EXPLICITLY, because zero is the value the whole
    ///      finding is about. A Portal built at 0 against a config asking for
    ///      2,750 is the exact deployment `DEPLOY_V4.md` §3 warns of, and it is
    ///      caught here. Note this is the direction that MATTERS: the operator
    ///      asked for a split and got none.
    function test_C16_postflightRefusesAPortalThatTookZeroWhenASplitWasConfigured() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        // A real Portal, built from the same implementations, taking 0 bps.
        d.portal = new ArgusV4Portal(
            IV4PoolManager(harness.poolManagerConst()),
            IV4PositionManagerPad(harness.positionManagerConst()),
            IV4StateView(harness.stateViewConst()),
            d.tokenImpl,
            d.lockerImpl,
            c.treasury,
            0,
            10_000
        );
        assertEq(uint256(d.portal.lockerTreasuryBps()), 0, "setup failed: the Portal did not take 0");

        vm.expectRevert(bytes("portal.lockerTreasuryBps() is not the configured split"));
        harness.postflight(d, c);
    }

    /// @dev An HONEST StateView onto the RIGHT venue that is not the pinned one.
    ///      See {ForeignStateView} for why the defeat has to be shaped this way:
    ///      the Portal's own constructor already refuses a StateView naming a
    ///      different PoolManager, so this assertion is the only thing standing
    ///      between the deployment and a Portal reading pool state through a view
    ///      contract nobody pinned.
    function test_C17_postflightRefusesAPortalWiredToAnUnpinnedStateView() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        ForeignStateView sv = new ForeignStateView(harness.poolManagerConst());
        d.portal = new ArgusV4Portal(
            IV4PoolManager(harness.poolManagerConst()),
            IV4PositionManagerPad(harness.positionManagerConst()),
            IV4StateView(address(sv)),
            d.tokenImpl,
            d.lockerImpl,
            c.treasury,
            c.lockerTreasuryBps,
            10_000
        );
        assertTrue(address(d.portal.stateView()) != harness.stateViewConst(), "setup failed");

        vm.expectRevert(bytes("portal.stateView() is not the pinned StateView"));
        harness.postflight(d, c);
    }

    /// @dev The PositionManager, and this is the WEAKEST-GUARDED of the Portal's
    ///      seven: its constructor checks only that the address is non-zero - no
    ///      code check and no cross-link, unlike the StateView. A Portal wired to
    ///      an arbitrary address here constructs cleanly, and nothing before this
    ///      assertion looks at it.
    function test_C18_postflightRefusesAPortalWiredToAnUnpinnedPositionManager() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        d.portal = new ArgusV4Portal(
            IV4PoolManager(harness.poolManagerConst()),
            IV4PositionManagerPad(SECOND_POOL_MANAGER),
            IV4StateView(harness.stateViewConst()),
            d.tokenImpl,
            d.lockerImpl,
            c.treasury,
            c.lockerTreasuryBps,
            10_000
        );

        vm.expectRevert(bytes("portal.positionManager() is not the pinned PositionManager"));
        harness.postflight(d, c);
    }

    /// @dev The collision checks, reached rather than reasoned about. Getting
    ///      here at all requires a Portal whose `feeLockerImpl` IS the token
    ///      implementation - which its constructor permits, because it checks
    ///      only for the zero address - so the set passes every identity check
    ///      above and fails on the collision itself.
    function test_C19_postflightRefusesATokenAndLockerImplementationThatCollide() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        d.lockerImpl = d.tokenImpl;
        d.portal = new ArgusV4Portal(
            IV4PoolManager(harness.poolManagerConst()),
            IV4PositionManagerPad(harness.positionManagerConst()),
            IV4StateView(harness.stateViewConst()),
            d.tokenImpl,
            d.tokenImpl,
            c.treasury,
            c.lockerTreasuryBps,
            10_000
        );

        vm.expectRevert(bytes("token and locker implementations collide"));
        harness.postflight(d, c);
    }

    /// @dev Same, one slot over. The tracker implementation claimed as the locker
    ///      implementation, with a Portal that agrees - so `feeLockerImpl` passes
    ///      and the token/locker collision above does not fire.
    function test_C20_postflightRefusesATrackerAndLockerImplementationThatCollide() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        d.lockerImpl = d.trackerImpl;
        d.portal = new ArgusV4Portal(
            IV4PoolManager(harness.poolManagerConst()),
            IV4PositionManagerPad(harness.positionManagerConst()),
            IV4StateView(harness.stateViewConst()),
            d.tokenImpl,
            d.trackerImpl,
            c.treasury,
            c.lockerTreasuryBps,
            10_000
        );

        vm.expectRevert(bytes("tracker and locker implementations collide"));
        harness.postflight(d, c);
    }

    /*//////////////////////////////////////////////////////////////
        THE TWO THAT CANNOT BE REACHED, MEASURED RATHER THAN ARGUED

        Two collision checks remain with no firing case, and the reason is not
        coverage: no set exists that reaches them. Both tests below CONSTRUCT
        the collision and record which assertion actually refuses it - so
        "unreachable" is a measurement, and reordering the checks in a way that
        made either reachable would turn these red rather than pass silently.

        An assertion that cannot be shown to fire is not evidence. These two are
        disclosed as such in the remediation record; they are kept because they
        are cheap and because reachability is a property of the ORDER of the
        checks around them, which a later edit can change.
    //////////////////////////////////////////////////////////////*/

    /// @dev `tracker and token implementations collide` cannot fire. To reach it
    ///      the token implementation must BE the tracker implementation - the
    ///      `extcodehash` check pins `d.trackerImpl` to a byte-identical
    ///      `ArgusV4RewardTracker` - and `ArgusV4RewardTracker` exposes no
    ///      `poolManager()` (measured: it is absent from the compiled
    ///      `methodIdentifiers`). So item 4's read reverts on the missing
    ///      function ~100 lines before the collision check is reached.
    function test_C21_theTrackerTokenCollisionIsRefusedBeforeItsOwnCheckIsReached() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        d.tokenImpl = d.trackerImpl;

        // NOT the collision message. The read of `token.poolManager()` on a
        // contract that has no such function reverts with empty returndata.
        vm.expectRevert();
        harness.postflight(d, c);
    }

    /// @dev `launch config and tracker collide` cannot fire either, and this one
    ///      lands on a NAMED message rather than an empty revert. Reaching it
    ///      needs `d.launchConfig == d.trackerImpl`, which the codehash check
    ///      pins to a real `ArgusV4RewardTracker`; the tracker exposes no
    ///      `configFor(address)` (measured, same source), so item 7's probe
    ///      refuses first.
    function test_C22_theRegistryTrackerCollisionIsRefusedByTheConfigForProbe() public {
        DeployArgusV4.Config memory c = _config();
        DeployArgusV4.Deployed memory d = harness.deploy(c);

        // A token whose registry IS the tracker implementation, so item 7's
        // identity check agrees and only the behavioural probe can object.
        d.tokenImpl = address(
            new ArgusV4LaunchToken(
                d.trackerImpl,
                harness.poolManagerConst(),
                ArgusUnits.USDC,
                ArgusV4LaunchConfig(d.trackerImpl)
            )
        );
        d.launchConfig = ArgusV4LaunchConfig(d.trackerImpl);
        d.portal = new ArgusV4Portal(
            IV4PoolManager(harness.poolManagerConst()),
            IV4PositionManagerPad(harness.positionManagerConst()),
            IV4StateView(harness.stateViewConst()),
            d.tokenImpl,
            d.lockerImpl,
            c.treasury,
            c.lockerTreasuryBps,
            10_000
        );

        vm.expectRevert(bytes("token.launchConfig() does not answer configFor(address)"));
        harness.postflight(d, c);
    }

    /// @dev 🔴 WHY §4 ITEM 6's BEHAVIOURAL PROBE HAS NO FIRING CASE, AND WHY THAT
    ///      IS A PROPERTY RATHER THAN A GAP. For the probe to be the assertion
    ///      that refuses, its target must pass the `extcodehash` identity check
    ///      and still fail to answer `payoutAsset()` with 32 bytes. The identity
    ///      check admits exactly one runtime - a byte-identical
    ///      `ArgusV4RewardTracker` - and that runtime answers. The two halves are
    ///      therefore not independent: while (a) stands, (b) is unreachable.
    ///
    ///      That is NOT an argument for deleting (b), and the prover's W1 case is
    ///      the measurement of why: weaken (a) to a bare length check and the
    ///      dead-tracker refusal survives on (b) alone. (b) is the half that does
    ///      not depend on a metadata hash. It is redundant against (a) and it is
    ///      the reason W1's asymmetry has a floor.
    function test_C23_theBehaviouralProbeCannotFailWhileTheIdentityCheckStands() public {
        (address trackerImpl,) = _goodParts();

        // Anything with the tracker's codehash answers. Both halves true.
        assertEq(
            trackerImpl.codehash,
            keccak256(type(ArgusV4RewardTracker).runtimeCode),
            "setup failed: not a byte-identical tracker"
        );
        assertTrue(harness.answersWith32Bytes(trackerImpl, "payoutAsset()"), "identity holds but probe fails");

        // The converse is where they separate, and it is what makes (a) the
        // strong half: the impostor ANSWERS and is still refused.
        address impostor = address(new TrackerImpostor());
        assertTrue(harness.answersWith32Bytes(impostor, "payoutAsset()"), "the impostor should answer");
        assertTrue(
            impostor.codehash != keccak256(type(ArgusV4RewardTracker).runtimeCode),
            "the impostor should not be byte-identical"
        );
    }
}

/*//////////////////////////////////////////////////////////////////////////
    D - THE REHEARSAL LAUNCH (gap doc §4 item 8)

    "Launch a throwaway token through the real Portal and assert
     tracker.isExcluded(portal.poolManager()) == true,
     tracker.payoutAsset() == 0x3600...0000 and
     tracker.payoutDecimals() == 6. THIS ONE ASSERTION CATCHES EVERY SILENT CASE
     IN §3 AT ONCE, because all three miswirings are visible in the wired
     tracker's own state."

    That claim is VERIFIED here rather than trusted: each of the three
    miswirings is constructed, launched, and shown being caught.
//////////////////////////////////////////////////////////////////////////*/

contract DeployArgusV4RehearsalTest is DeployV4ForkBase {
    function setUp() public {
        _fork();
    }

    /// @dev The three fields, on a correctly deployed set. This is the assertion
    ///      the runbook's step 7 makes a human perform on chain, and it is the
    ///      narrowing test for the three defeats below.
    function test_D1_rehearsalOnACorrectDeploymentPassesAllThreeFields() public {
        DeployArgusV4.Deployed memory d = _deployed();
        _configureQuoteMode(address(d.launchConfig), creatorAddr);

        address token = _launch(d.portal, creatorAddr);
        address tracker = ArgusV4LaunchToken(payable(token)).rewardTracker();
        assertTrue(tracker != address(0), "no tracker was wired: is the creator's mode QUOTE?");

        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(tracker));

        assertTrue(tr.isExcluded(address(d.portal.poolManager())), "the venue is NOT excluded");
        assertEq(tr.payoutAsset(), ArgusUnits.USDC, "payoutAsset is not 0x3600...0000");
        assertEq(uint256(tr.payoutDecimals()), 6, "payoutDecimals is not 6");

        console2.log("");
        console2.log("=== REHEARSAL LAUNCH - the three fields of gap doc s4 item 8 ===");
        console2.log("token                              ", token);
        console2.log("tracker                            ", tracker);
        console2.log("isExcluded(portal.poolManager())   ", tr.isExcluded(address(d.portal.poolManager())));
        console2.log("payoutAsset()                      ", tr.payoutAsset());
        console2.log("payoutDecimals()                   ", uint256(tr.payoutDecimals()));
    }

    /// @dev MISWIRING 1 OF 3 - the wrong venue. Caught by field 1.
    ///
    ///      Both halves are asserted, because "the wrong venue is excluded" is
    ///      the part a reader would otherwise have to take on trust: the tracker
    ///      excludes the address the TOKEN names, and leaves the address the
    ///      PORTAL pools on as an ordinary shareholder.
    function test_D2_rehearsalCatchesTheWrongVenue() public {
        (address trackerImpl, address launchConfig) = _goodParts();
        DeployArgusV4.Deployed memory d =
            _miswired(trackerImpl, SECOND_POOL_MANAGER, ArgusUnits.USDC, launchConfig);
        _configureQuoteMode(launchConfig, creatorAddr);

        address token = _launch(d.portal, creatorAddr);
        ArgusV4RewardTracker tr =
            ArgusV4RewardTracker(payable(ArgusV4LaunchToken(payable(token)).rewardTracker()));

        // FIELD 1 IS FALSE. This is the assertion the runbook makes.
        assertFalse(
            tr.isExcluded(address(d.portal.poolManager())),
            "the real venue is excluded: the defeat did not take"
        );
        // AND THE WRONG ONE IS EXCLUDED INSTEAD.
        assertTrue(tr.isExcluded(SECOND_POOL_MANAGER), "the wrong venue is not excluded either");

        // The other two fields are UNAFFECTED, which is why one field is not
        // enough and the runbook asks for all three.
        assertEq(tr.payoutAsset(), ArgusUnits.USDC, "payoutAsset moved: the case is not isolated");
        assertEq(uint256(tr.payoutDecimals()), 6, "payoutDecimals moved: the case is not isolated");
    }

    /// @dev MISWIRING 2 OF 3 - the foreign quote asset. Caught by field 2.
    function test_D3_rehearsalCatchesAForeignQuoteAsset() public {
        address foreign = address(new ForeignQuoteAsset());
        (address trackerImpl, address launchConfig) = _goodParts();
        DeployArgusV4.Deployed memory d =
            _miswired(trackerImpl, harness.poolManagerConst(), foreign, launchConfig);
        _configureQuoteMode(launchConfig, creatorAddr);

        address token = _launch(d.portal, creatorAddr);
        ArgusV4RewardTracker tr =
            ArgusV4RewardTracker(payable(ArgusV4LaunchToken(payable(token)).rewardTracker()));

        // FIELD 2 IS WRONG, and FIELD 3 moves with it - a foreign 18-decimal
        // asset reports 18 rather than 6, so this miswiring is caught twice.
        assertEq(tr.payoutAsset(), foreign, "the defeat did not take");
        assertTrue(tr.payoutAsset() != ArgusUnits.USDC, "payoutAsset is still the intended asset");
        assertEq(uint256(tr.payoutDecimals()), 18, "payoutDecimals did not follow the foreign asset");

        // FIELD 1 is unaffected: the venue is still right.
        assertTrue(
            tr.isExcluded(address(d.portal.poolManager())), "the venue moved: the case is not isolated"
        );
    }

    /// @dev MISWIRING 3 OF 3 - the DEAD tracker. Caught by fields 2 and 3, and
    ///      it is caught DIFFERENTLY from the other two: the fields do not hold
    ///      wrong values, THE TRACKER CANNOT ANSWER AT ALL.
    ///
    ///      That distinction is the whole of §3.2 and it is why the runbook step
    ///      says to read the three fields with `cast call` and treat an empty
    ///      answer as a failure rather than as a zero. A raw call to the dead
    ///      proxy SUCCEEDS and returns nothing; a typed call reverts on the
    ///      decode. Both are asserted below.
    function test_D4_rehearsalCatchesADeadTracker() public {
        address codeless = address(0xDEAD04);
        (, address launchConfig) = _goodParts();
        DeployArgusV4.Deployed memory d =
            _miswired(codeless, harness.poolManagerConst(), ArgusUnits.USDC, launchConfig);
        _configureQuoteMode(launchConfig, creatorAddr);

        address token = _launch(d.portal, creatorAddr);
        address tracker = ArgusV4LaunchToken(payable(token)).rewardTracker();

        // The launch SUCCEEDED and the token records a plausible tracker.
        assertTrue(tracker != address(0), "no tracker: the defeat did not take");
        assertEq(ArgusV4LaunchToken(payable(token)).totalSupply(), SUPPLY, "the launch did not complete");
        // A live EIP-1167 proxy: 45 bytes of code, pointing at nothing.
        assertEq(tracker.code.length, 45, "the tracker is not a minimal proxy");

        // THE RAW CALL SUCCEEDS AND RETURNS NOTHING. This is the shape that
        // makes it silent.
        (bool ok, bytes memory ret) = tracker.staticcall(abi.encodeWithSignature("payoutAsset()"));
        assertTrue(ok, "the raw call to a dead proxy failed: the mechanism has changed");
        assertEq(ret.length, 0, "the dead proxy returned data");

        // 🔴 AND THE FAILURE LANDS IN THE CALLER, NOT IN THE CALLEE. That is
        // the mechanism, and this test found it by going red on its first run.
        //
        // `vm.expectRevert()` armed on `tracker.payoutAsset()` reports "next
        // call did not revert as expected", because THE CALL DOES NOT REVERT -
        // it returns cleanly with zero bytes. What fails is the ABI decode, and
        // that runs in the frame of whoever made the call. So the signal is
        // invisible to any instrument that watches the callee, and it surfaces
        // as an error inside the front end, the indexer or the keeper rather
        // than as a failed transaction.
        //
        // Measured through a low-level call to this contract's own wrapper, so
        // the result is a boolean rather than a cheatcode's opinion about where
        // a revert happened.
        (bool typedRead,) =
            address(this).staticcall(abi.encodeWithSignature("readPayoutAsset(address)", tracker));
        assertFalse(typedRead, "a typed read of the DEAD tracker succeeded");

        // POSITIVE CONTROL, same wrapper, same run: against a REAL tracker the
        // identical read succeeds. Without this, `assertFalse` above would pass
        // for a wrapper that is simply broken.
        DeployArgusV4.Deployed memory good = _deployed();
        _configureQuoteMode(address(good.launchConfig), makeAddr("control creator"));
        address goodToken = _launch(good.portal, makeAddr("control creator"));
        address goodTracker = ArgusV4LaunchToken(payable(goodToken)).rewardTracker();
        (bool controlRead, bytes memory controlRet) =
            address(this).staticcall(abi.encodeWithSignature("readPayoutAsset(address)", goodTracker));
        assertTrue(controlRead, "control failed: the wrapper cannot read a live tracker");
        assertEq(abi.decode(controlRet, (address)), ArgusUnits.USDC, "control read the wrong asset");
    }

    /// @dev External so the decode happens in a frame a low-level call can
    ///      observe, and because the RETURN is what makes the decode happen at
    ///      all. See {test_D4_rehearsalCatchesADeadTracker}.
    function readPayoutAsset(address tracker) external view returns (address) {
        return ArgusV4RewardTracker(payable(tracker)).payoutAsset();
    }
}

/*//////////////////////////////////////////////////////////////////////////
    E - WHAT THE CLIENT'S FRONT END HAS TO DO, MEASURED RATHER THAN ASSUMED

    These are the measurements behind DEPLOY_V4.md's "What your front end must
    do before the first launch". They are tests rather than prose because the
    load-bearing claim - that a skipped reward config is INDISTINGUISHABLE on
    chain from a deliberate one - is the kind of claim that should be able to
    go red.
//////////////////////////////////////////////////////////////////////////*/

contract DeployArgusV4FrontEndContractTest is DeployV4ForkBase {
    function setUp() public {
        _fork();
    }

    /// @dev A creator who has never written a config launches with
    ///      `RewardMode.NONE`: no tracker is cloned, no `RewardTrackerCreated`
    ///      is emitted, and NOTHING REVERTS.
    function test_E1_anUnconfiguredCreatorGetsNoTrackerAndNoRevert() public {
        DeployArgusV4.Deployed memory d = _deployed();

        // The registry has never been written by this creator.
        (RewardMode m, uint96 minShare) = d.launchConfig.configFor(creatorAddr);
        assertEq(uint256(m), uint256(RewardMode.NONE), "an unwritten config is not NONE");
        assertEq(uint256(minShare), 0, "an unwritten config has a share floor");

        address token = _launch(d.portal, creatorAddr);
        ArgusV4LaunchToken t = ArgusV4LaunchToken(payable(token));

        assertEq(t.rewardTracker(), address(0), "a tracker was wired without a config");
        assertEq(uint256(t.rewardMode()), uint256(RewardMode.NONE), "the mode is not NONE");
        // The launch itself is completely normal.
        assertEq(t.totalSupply(), SUPPLY, "the launch did not complete");
    }

    /// @dev 🔴 THE SENTENCE THE DEPLOY GUIDE TURNS ON, AS AN ASSERTION.
    ///
    ///      A launch by a creator who FORGOT to set a reward mode and a launch by
    ///      a creator who DELIBERATELY chose NONE produce identical state on the
    ///      launched token: same `rewardTracker` (zero), same `rewardMode`
    ///      (NONE), same events, same everything. There is no field on the token
    ///      that separates them.
    ///
    ///      The only place a difference exists at all is the REGISTRY, and only
    ///      when the deliberate choice carried a non-zero `minimumShareBalance`
    ///      or emitted a `ConfigSet` - which is an event, not state. A creator
    ///      who deliberately writes `{NONE, 0}` leaves `configOf` bit-identical
    ///      to a creator who wrote nothing; both halves are asserted here.
    function test_E2_aSkippedConfigIsIndistinguishableFromADeliberateNone() public {
        DeployArgusV4.Deployed memory d = _deployed();
        address forgot = makeAddr("creator who forgot");
        address chose = makeAddr("creator who chose NONE");

        vm.prank(chose);
        d.launchConfig.setConfig(RewardConfig({mode: RewardMode.NONE, minimumShareBalance: 0}));

        // ON THE REGISTRY: identical.
        (RewardMode mF, uint96 sF) = d.launchConfig.configFor(forgot);
        (RewardMode mC, uint96 sC) = d.launchConfig.configFor(chose);
        assertEq(uint256(mF), uint256(mC), "the two configs differ in mode");
        assertEq(uint256(sF), uint256(sC), "the two configs differ in share floor");

        // ON THE TOKEN: identical.
        address tokenF = _launch(d.portal, forgot);
        address tokenC = _launch(d.portal, chose);

        assertEq(
            ArgusV4LaunchToken(payable(tokenF)).rewardTracker(),
            ArgusV4LaunchToken(payable(tokenC)).rewardTracker(),
            "the two launches differ in rewardTracker"
        );
        assertEq(
            uint256(ArgusV4LaunchToken(payable(tokenF)).rewardMode()),
            uint256(ArgusV4LaunchToken(payable(tokenC)).rewardMode()),
            "the two launches differ in rewardMode"
        );
        assertEq(ArgusV4LaunchToken(payable(tokenF)).rewardTracker(), address(0), "a tracker exists");
    }

    /// @dev The ORDER, which is the other half of the front end's obligation.
    ///      Writing the config AFTER the launch changes nothing about the token
    ///      that was already launched - the read happens once, inside
    ///      `initialize`, and there is no setter to apply it afterwards.
    ///
    ///      The config PERSISTS, so the late write does take effect on the NEXT
    ///      launch. That is the behaviour a front end that retries will see, and
    ///      it is why the guide says the call must be a precondition of the
    ///      launch button rather than a step beside it.
    function test_E3_aConfigWrittenAfterTheLaunchDoesNothingToThatLaunch() public {
        DeployArgusV4.Deployed memory d = _deployed();

        address first = _launch(d.portal, creatorAddr);
        assertEq(ArgusV4LaunchToken(payable(first)).rewardTracker(), address(0), "setup failed");

        _configureQuoteMode(address(d.launchConfig), creatorAddr);

        // The already-launched token is untouched.
        assertEq(
            ArgusV4LaunchToken(payable(first)).rewardTracker(),
            address(0),
            "the late config reached the launched token"
        );
        assertEq(
            uint256(ArgusV4LaunchToken(payable(first)).rewardMode()),
            uint256(RewardMode.NONE),
            "the late config changed the launched token's mode"
        );

        // The NEXT launch by the same creator picks it up, with no second write.
        address second = _launch(d.portal, creatorAddr);
        assertTrue(
            ArgusV4LaunchToken(payable(second)).rewardTracker() != address(0),
            "the persisted config did not reach the next launch"
        );
        assertEq(
            uint256(ArgusV4LaunchToken(payable(second)).rewardMode()),
            uint256(RewardMode.QUOTE),
            "the next launch is not in QUOTE mode"
        );
    }

    /// @dev The KEY is the creator's own address, and that is a property of the
    ///      mapping rather than of a check. A config written by A cannot reach a
    ///      launch signed by B, so a front end that writes the config from a
    ///      relayer or from a different connected account produces a launch with
    ///      no rewards and no error.
    function test_E4_theConfigIsKeyedOnTheAddressThatSignsTheLaunch() public {
        DeployArgusV4.Deployed memory d = _deployed();
        address relayer = makeAddr("relayer");

        _configureQuoteMode(address(d.launchConfig), relayer);

        address token = _launch(d.portal, creatorAddr);
        assertEq(
            ArgusV4LaunchToken(payable(token)).rewardTracker(),
            address(0),
            "another address's config reached this launch"
        );
    }
}
