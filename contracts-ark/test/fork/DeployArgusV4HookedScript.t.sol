// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {DeployArgusV4Hooked} from "../../script/DeployArgusV4Hooked.s.sol";
import {IV4PositionManager} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {
    ArgusV4HookedPortal, V4HookedLaunchParams
} from "../../src/ArgusV4HookedPortal.sol";
import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {
    IV4PoolManager, IV4PositionManagerPad, IV4StateView, V4TokenMeta
} from "../../src/ArgusV4Portal.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "../../src/ArgusV4TaxHook.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";
import {ArgusV4HookedPortalUncheckedHookHarness} from "../utils/ArgusV4HookedPortalHarness.sol";

/*//////////////////////////////////////////////////////////////////////////
    REHEARSAL FOR `script/DeployArgusV4Hooked.s.sol` AGAINST REAL ARC STATE

    PIN 19,370,000 - the same block `HookedLineBase`, the v4 launch-token fork
    suite and the deployment-gap document all use, so a result that depends on
    one block's state shows up as a DISAGREEMENT with those files rather than as
    agreement by construction.

    WHY A FORK TEST FOR SIX `new` EXPRESSIONS. Because `ArgusV4HookedPortal`'s
    constructor calls `stateView.poolManager()` and reverts unless it equals the
    PoolManager it was handed, so there is no chain without a real Uniswap v4
    deployment on which this script can be exercised at all - and because the
    thing worth rehearsing is not the deploy. It is the LAUNCH: a mined hook
    salt, a CREATE2'd hook, a bound locker and a real position, none of which any
    unit test can produce.

    🔴 THIS FILE DELIBERATELY DOES NOT INHERIT FROM `HookedLineBase`.
    `test/fork/ArgusV4HookedLine.t.sol` is a live merge-conflict surface - a
    splitter rework is in flight against it in another clone - so this suite
    carries its own fork setup and its own miner rather than extending it. The
    cost is one duplicated 20-line mining loop; the duplication is not silent,
    because both loops are required to agree with
    {ArgusV4HookedPortal-predictHook}, which is the only authority either of them
    has.

    NOTHING HERE BROADCASTS AND NOTHING HERE IS DEPLOYED TO ARC. Every contract
    below is created on the fork.
//////////////////////////////////////////////////////////////////////////*/

/// @dev Exposes the script's internals so the tests drive the REAL script -
///      `_preflight`, `_deploy`, `_postflight`, `_report` - rather than a copy of
///      them.
///
///      The five postflight halves are exposed SEPARATELY as well as through
///      `postflight`. That is not convenience: two assertions in
///      `_assertTokenImplementation` cannot be reached through `postflight` at
///      all, because a Portal miswired in the way they catch will not construct.
///      `test_C22` and `test_C23` record which two and why, and reach them
///      through the halves so the refusals are shown to fire rather than
///      asserted to exist.
contract DeployArgusV4HookedHarness is DeployArgusV4Hooked {
    function deploy(Config memory c) external returns (Deployed memory) {
        return _deploy(c);
    }

    function preflight(Config memory c) external view {
        _preflight(c);
    }

    function postflight(Deployed memory d, Config memory c) external view {
        _postflight(d, c);
    }

    function assertPortalArguments(Deployed memory d, Config memory c) external view {
        _assertPortalArguments(d, c);
    }

    function assertTokenImplementation(Deployed memory d) external view {
        _assertTokenImplementation(d);
    }

    function assertImplementations(Deployed memory d) external view {
        _assertImplementations(d);
    }

    function assertHookProvenance(Deployed memory d) external view {
        _assertHookProvenance(d);
    }

    function assertHookPredicate(Deployed memory d) external view {
        _assertHookPredicate(d);
    }

    function readConfig() external view returns (Config memory) {
        return _readConfig();
    }

    function checkBps(string memory key, uint256 raw, uint256 max) external pure returns (uint16) {
        return _checkBps(key, raw, max);
    }

    /// @dev Exposed so the report is EXECUTED by the suite rather than merely
    ///      compiled. It reads nineteen immutable getters off two live contracts,
    ///      hashes the hook's creation code, and builds the paste block by string
    ///      concatenation - and it is the one thing here whose output a human
    ///      copies into `DEPLOYED.md`.
    function report(Deployed memory d) external view {
        _report(d);
    }

    /// @dev Exposed so a test can show that the BEHAVIOURAL half of the
    ///      implementation check passes on an impostor while the IDENTITY half
    ///      refuses it. Without this, "a length check alone is weaker than it
    ///      looks" would be an assertion in a comment.
    function answersWith32Bytes(address target, string memory signature) external view returns (bool) {
        return _answersWith32Bytes(target, signature);
    }

    /// @dev Exposed for the same reason, one layer down: the registry probe
    ///      checks for SIXTY-FOUR bytes rather than thirty-two, and a probe that
    ///      cannot tell a good registry from an impostor would pass on both.
    function configForAnswers(address registry) external view returns (bool) {
        return _configForAnswers(registry);
    }

    /// @dev 🔴 EXPOSED BECAUSE IT IS OTHERWISE UNREACHABLE, AND THAT IS A
    ///      FINDING RATHER THAN A CONVENIENCE. Every implementation slot above
    ///      `_assertDistinct` carries an `extcodehash` identity check, so any set
    ///      in which two of them collide fails one of THOSE first. See
    ///      `test_C20` for the full argument and for what it means for the
    ///      distinctness check to be kept anyway.
    function assertDistinct(Deployed memory d) external pure {
        _assertDistinct(d);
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

    function intendedTreasuryBps() external pure returns (uint16) {
        return INTENDED_TREASURY_BPS;
    }

    function hookFlagsRequired() external pure returns (uint160) {
        return HOOK_FLAGS_REQUIRED;
    }

    function treasuryBpsCeiling() external pure returns (uint256) {
        return TREASURY_BPS_CEILING;
    }

    /// @dev EXPOSED RATHER THAN RETYPED, like the two beside it, so the fixture
    ///      cannot hold a second opinion about the address the preflight pins.
    function intendedAdmin() external pure returns (address) {
        return INTENDED_ADMIN;
    }

    function intendedDevBuyMaxBps() external pure returns (uint16) {
        return INTENDED_DEV_BUY_MAX_BPS;
    }

    /// @dev Exposed so a test can show it is NOT {TREASURY_BPS_CEILING}. Sharing
    ///      one ceiling between the two adjacent `uint16`s would refuse a legal
    ///      dev-buy setting, and the two constants are three-and-a-bit times
    ///      apart, so the mistake is silent on any value below 3000.
    function devBuyMaxBpsCeiling() external pure returns (uint256) {
        return DEV_BUY_MAX_BPS_CEILING;
    }

    function minDeployerBalance() external pure returns (uint256) {
        return MIN_DEPLOYER_BALANCE;
    }

    function solcVersion() external pure returns (string memory) {
        return SOLC_VERSION;
    }

    function evmVersion() external pure returns (string memory) {
        return EVM_VERSION;
    }

    function optimizerRuns() external pure returns (uint256) {
        return OPTIMIZER_RUNS;
    }
}

/*//////////////////////////////////////////////////////////////////////////
    THE DEFEATS - one impostor per silent case, each a real contract
//////////////////////////////////////////////////////////////////////////*/

/// @dev A tracker implementation that is NOT this repository's tracker but
///      passes everything except an identity check: it has code and it answers
///      `payoutAsset()` with 32 bytes.
contract TrackerImpostor {
    address public payoutAsset;
}

/// @dev A locker implementation that is NOT this repository's locker but has
///      code and answers `portal()` with 32 bytes.
///
///      🔴 THIS IS THE ARGUMENT FOR THE `extcodehash` CHECK ON `lockerImpl`, and
///      on this line it is worth more than on the hookless one. The hooked
///      Portal's constructor was hardened to require `lockerImpl_.code.length >
///      0` after an audit measured a Portal with a CODELESS locker launching
///      green with the whole locked supply permanently unreachable. That fix
///      closes the length-0 case and does nothing at all about this one.
contract LockerImpostor {
    address public portal;
    address public quoteAsset;
}

/// @dev The same, for `splitterImpl` - the argument the hookless line does not
///      have at all.
contract SplitterImpostor {
    address public portal;
    address public quoteAsset;
}

/// @dev A registry with code that cannot answer `configFor(address)`. A pad on
///      which every launch reverts.
contract RegistryImpostor {
    address public anything;
}

/// @dev A StateView that names whatever it was told to name. Used to build a
///      Portal around a PoolManager that is not the pinned one, which the
///      Portal's own constructor would otherwise refuse.
contract StateViewLiar {
    address public poolManager;

    constructor(address pm) {
        poolManager = pm;
    }
}

/*//////////////////////////////////////////////////////////////////////////
    THE BASE
//////////////////////////////////////////////////////////////////////////*/

abstract contract DeployV4HookedForkBase is Test {
    uint256 internal constant PIN = 19_370_000;

    /// @dev The second contract on Arc carrying the PoolManager's exact
    ///      24,009-byte runtime. It is a REAL address rather than a synthetic
    ///      impostor, because it is the thing an operator could actually paste by
    ///      mistake: every ERC-6909 census in this engagement hardcoded the other
    ///      one and could not have seen this one, and the two differ by twenty
    ///      bytes.
    address internal constant SECOND_POOL_MANAGER = 0x5C72fBE6DBbbC4fd8f98d754dB8720FeB7A83fA8;

    /// @dev The canonical Uniswap v4 PoolManager on ETHEREUM mainnet. Empty
    ///      bytecode on Arc, and used as the negative control for "has code":
    ///      without it, `assertGt(code.length, 0)` on four addresses is a
    ///      tautology about a chain rather than a measurement.
    address internal constant ETHEREUM_POOL_MANAGER = 0x000000000004444c5dc75cB358380D2e3dE08A90;

    uint256 internal constant SUPPLY = 1e27;
    uint256 internal constant FDV = 2_500e6;

    /// @dev The rehearsal's bond milestone: $100,000 against a $2,500 open. The
    ///      script does not choose this - it is a LAUNCH parameter, not a deploy
    ///      parameter, so it carries no `INTENDED_` twin and no double-entry
    ///      check. Only the rehearsal launch below picks it.
    uint256 internal constant BOND_FDV = 100_000e6;
    uint16 internal constant TAX_BPS = 500;

    DeployArgusV4HookedHarness internal harness;
    address internal treasuryAddr;
    /// @dev The Portal's pointer admin. Permanent, no setter, no transfer.
    address internal adminConst;
    address internal creatorAddr;

    /// @dev 🔴 THE SCRIPT'S CONSTANTS ARE CACHED IN STORAGE AND NOT READ THROUGH
    ///      THE HARNESS AT USE SITES. That is not a convenience and it cost this
    ///      suite a full red run to learn.
    ///
    ///      `vm.expectRevert` arms on THE NEXT CALL, and Solidity evaluates an
    ///      argument expression BEFORE the call it is an argument to. So
    ///
    ///          vm.expectRevert("...");
    ///          harness.postflight(d, _config());
    ///
    ///      arms on `bpsConst` inside `_config()` - which
    ///      does not revert - and reports "next call did not revert as expected"
    ///      about a helper, while `postflight` is never even reached. Thirty-one
    ///      tests failed this way in one run and the three that passed were
    ///      exactly the three whose config was a LOCAL VARIABLE.
    ///
    ///      This codebase already had the rule one layer up - never construct
    ///      inside an armed `expectRevert` - and this is the same rule for
    ///      ARGUMENTS. Caching removes the external call rather than relying on
    ///      every future call site remembering.
    address internal pmConst;
    address internal posmConst;
    address internal svConst;
    address internal quoteConst;
    uint16 internal bpsConst;
    uint256 internal ceilingConst;
    uint16 internal devBuyConst;
    uint256 internal devBuyCeilingConst;

    function _fork() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc mainnet");
        ArcPrecompiles.install();

        harness = new DeployArgusV4HookedHarness();
        vm.label(address(harness), "DeployArgusV4HookedHarness");
        treasuryAddr = makeAddr("treasury");
        creatorAddr = makeAddr("creator");

        pmConst = harness.poolManagerConst();
        posmConst = harness.positionManagerConst();
        svConst = harness.stateViewConst();
        quoteConst = harness.quoteAssetConst();
        adminConst = harness.intendedAdmin();
        bpsConst = harness.intendedTreasuryBps();
        ceilingConst = harness.treasuryBpsCeiling();
        devBuyConst = harness.intendedDevBuyMaxBps();
        devBuyCeilingConst = harness.devBuyMaxBpsCeiling();

        // 🔴 THE WHOLE SUITE DEPENDS ON THESE TWO BEING DIFFERENT NUMBERS. They
        // are the constructor's two adjacent `uint16`s, so a transposed pair
        // typechecks; if the reviewed values ever coincide, every control below
        // that claims to catch a swap would pass on a swapped Portal.
        assertTrue(bpsConst != devBuyConst, "the two reviewed uint16s must differ or no control sees a swap");

        _installAdminSafe();

        // 🔴 THE HARNESS IS THE DEPLOYER, so it is the account `_preflight`
        // measures for gas money. `vm.deal` HERE IS SAFE AND IS NOT SAFE
        // EVERYWHERE ON THIS CHAIN: Arc's native balance and its USDC balance are
        // ONE balance behind the `0x3600` view, so dealing to an impersonated
        // live account overwrites the USDC it was about to spend. The harness is
        // a contract this test just created and holds no USDC, so there is
        // nothing to overwrite.
        vm.deal(address(harness), 10e18);
    }

    /// @dev The reviewed value and nothing else. `DEPLOY_V4.md` §2.1 makes the
    ///      preflight refuse anything but {INTENDED_TREASURY_BPS}, so unlike the
    ///      hookless line's suite this one CANNOT use an arbitrary number to
    ///      prove the argument landed in the right slot.
    ///
    ///      🔴 AND THE STRUCTURAL ARGUMENT THAT USED TO EXCUSE THAT HAS EXPIRED.
    ///      This comment previously read "`treasuryBps_` is the only non-address
    ///      argument in the constructor's nine, so there is no other slot it
    ///      could land in that would typecheck". The dev buy added
    ///      `devBuyMaxBps_`, a second `uint16` DIRECTLY BESIDE IT, so the
    ///      ambiguity the hookless suite guarded against by picking 2,750 now
    ///      exists here too.
    ///
    ///      What replaces the argument is that the two reviewed values are
    ///      different numbers - 1000 and 2000 - and `_fork` asserts they are. A
    ///      Portal built from a transposed pair therefore reports 2000 where the
    ///      suite expects 1000, and `postflight` names which one moved.
    /// @dev 🔴 EVERY FIELD IS ASSIGNED, AND THE STRUCT LITERAL IS DELIBERATE.
    ///      This helper used to assign three fields by name and leave the rest at
    ///      their zero value. When `admin` became the eleventh constructor
    ///      argument the compiler had nothing to complain about here, so the
    ///      whole suite quietly began building configs with `admin ==
    ///      address(0)` - which the Portal refuses with `ZeroAddress()` and the
    ///      preflight refuses with a message about the Safe. That was 23 red
    ///      tests whose failure text pointed at the admin check rather than at
    ///      this line.
    ///
    ///      A LITERAL, NOT FIELD ASSIGNMENT, so the next field to arrive breaks
    ///      the build here instead of the assertions three files away.
    /// @dev THE ADMIN SAFE POSTDATES THE PIN, SO THE FORK HAS TO BE TOLD ABOUT IT.
    ///
    ///      `_preflight` requires `INTENDED_ADMIN.code.length > 0`. The Safe at
    ///      `0xf5A088fd…` was deployed at Arc block **19,870,284**; this suite
    ///      forks at **19,370,000**, half a million blocks earlier, so on the
    ///      pinned fork that address is an EOA and the preflight refuses before
    ///      it reaches any of the checks these tests are about. That is not a
    ///      defect in the guard: the guard is right, and on deploy day the Safe
    ///      will exist. It is a fixture that pins a block older than the subject.
    ///
    ///      🔴 THE REAL RUNTIME CODE, NOT A STUB. Read off Arc mainnet with
    ///      `eth_getCode`: 171 bytes, the Gnosis Safe proxy that forwards to the
    ///      singleton in slot 0. A one-byte stub would satisfy `code.length > 0`
    ///      just as well and would make this fixture agree with a deploy-day
    ///      state that does not exist. `test_B3b` below etches it back to empty
    ///      and requires the refusal, so the guard is exercised rather than
    ///      merely satisfied.
    ///
    ///      The alternative was advancing `PIN` past 19,870,284, which moves
    ///      every pool price and liquidity figure the rest of this file asserts
    ///      against. Etching one address is the smaller change.
    function _installAdminSafe() internal {
        vm.etch(adminConst, hex"608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e000000000000000000000000000000000000000000000000000060003514156050578060005260206000f35b3660008037600080366000845af43d6000803e60008114156070573d6000fd5b3d6000f3fea264697066735822122003d1488ee65e08fa41e58e888a9865554c535f2c77126a82cb4c0f917f31441364736f6c63430007060033");
        vm.label(adminConst, "ArgusAdminSafe");
    }

    function _config() internal view returns (DeployArgusV4Hooked.Config memory) {
        return DeployArgusV4Hooked.Config({
            treasury: treasuryAddr,
            treasuryBps: bpsConst,
            devBuyMaxBps: devBuyConst,
            admin: adminConst
        });
    }

    function _deployed() internal returns (DeployArgusV4Hooked.Deployed memory) {
        return harness.deploy(_config());
    }

    /*//////////////////////////////////////////////////////////////
                       BUILDING A MISWIRED SET
    //////////////////////////////////////////////////////////////*/

    /// @dev A complete, deployable set. Every negative control below takes one of
    ///      these and replaces exactly one field, or rebuilds the Portal with
    ///      exactly one argument changed.
    ///
    ///      🔴 EVERY CONSTRUCTION HAPPENS OUTSIDE AN ARMED `vm.expectRevert`.
    ///      That is not tidiness. This codebase has recorded the same trap three
    ///      times: `vm.expectRevert` armed on a helper whose first statement is a
    ///      `new` expression catches the CONTRACT CREATION and reports "next call
    ///      did not revert as expected" about a constructor that was never meant
    ///      to. The tests arm on the `postflight` call and on nothing else.
    function _goodParts()
        internal
        returns (ArgusV4LaunchConfig cfg, address trackerImpl, address lockerImpl, address splitterImpl)
    {
        cfg = new ArgusV4LaunchConfig();
        trackerImpl = address(new ArgusV4RewardTracker());
        lockerImpl = address(new ArgusV4HookedLocker());
        splitterImpl = address(new ArgusV4HookedSplitter());
    }

    /// @dev Build a Portal with the first NINE arguments given explicitly and the
    ///      tenth held at the reviewed value, so a control can change exactly one
    ///      of the nine and nothing else. {_portalWithDevBuy} is the same
    ///      function with the tenth opened up, for the controls that aim at it.
    function _portal(
        address pm,
        address posm,
        address sv,
        address tokenImpl,
        address lockerImpl,
        address splitterImpl,
        address quote,
        address treasury_,
        uint16 bps
    ) internal returns (ArgusV4HookedPortal) {
        return _portalWithDevBuy(pm, posm, sv, tokenImpl, lockerImpl, splitterImpl, quote, treasury_, bps, devBuyConst);
    }

    /// @dev THE TEN, in the constructor's declared order.
    ///
    ///      Stack-heavy on purpose rather than bundled into a struct: the whole
    ///      value of these controls is that each argument is passed positionally,
    ///      exactly as the script passes them, so a reordering in `src` shows up
    ///      here as a failing control rather than as a struct field that quietly
    ///      lands somewhere else.
    function _portalWithDevBuy(
        address pm,
        address posm,
        address sv,
        address tokenImpl,
        address lockerImpl,
        address splitterImpl,
        address quote,
        address treasury_,
        uint16 bps,
        uint16 devBuyBps
    ) internal returns (ArgusV4HookedPortal) {
        return new ArgusV4HookedPortal(
            IV4PoolManager(pm),
            IV4PositionManagerPad(posm),
            IV4StateView(sv),
            tokenImpl,
            lockerImpl,
            splitterImpl,
            quote,
            treasury_,
            bps,
            devBuyBps,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );
    }

    /*//////////////////////////////////////////////////////////////
                              THE LAUNCH
    //////////////////////////////////////////////////////////////*/

    function _params(uint16 taxBps) internal pure returns (V4HookedLaunchParams memory) {
        return V4HookedLaunchParams({
            name: "Argus Hooked Deploy Rehearsal",
            symbol: "ARGHR",
            totalSupply: SUPPLY,
            startFdvUsdc6: FDV,
            bondFdvUsdc6: BOND_FDV,
            buyTaxBps: taxBps, sellTaxBps: taxBps,
            creatorBps: 3_000,
            burnBps: 2_000,
            dividendBps: 0,
            liquidityBps: 5_000
        });
    }

    function _meta() internal pure returns (V4TokenMeta memory) {
        return V4TokenMeta({
            imageURI: "ipfs://rehearsal",
            website: "",
            twitter: "",
            telegram: "",
            description: ""
        });
    }

    /// @notice A token salt whose predicted address lands on the requested side
    ///         of the quote asset.
    /// @dev The grind's predicate needs a hook, but the ORIENTATION does not - it
    ///      is the clone address against `0x3600`, and the clone salt is a pure
    ///      function of `(creator, userSalt)`. `try`, because `predictToken` now
    ///      refuses an unusable salt rather than skipping to one `launch` could
    ///      never produce.
    function _saltFor(ArgusV4HookedPortal p, address who, bool wantTokenIs0)
        internal
        view
        returns (bytes32)
    {
        for (uint256 i; i < 8192; ++i) {
            bytes32 s = bytes32(i);
            try p.predictToken(who, s, address(0xFFFF)) returns (address pred) {
                if ((uint160(pred) < uint160(ArgusUnits.USDC)) == wantTokenIs0) return s;
            } catch {
                continue;
            }
        }
        revert("no salt for that orientation");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    A - THE SCRIPT DEPLOYS THE SET IT SAYS IT DEPLOYS
//////////////////////////////////////////////////////////////////////////*/

contract DeployV4HookedScriptTest is DeployV4HookedForkBase {
    function setUp() public {
        _fork();
    }

    /// @dev The address set the whole script rests on, re-verified at the pin. An
    ///      address registry is a hypothesis about a chain until something calls
    ///      it.
    ///
    ///      🔴 THE LAST THREE ASSERTIONS ARE THE RESOLUTION OF THE TWO-POOLMANAGER
    ///      QUESTION, WRITTEN DOWN AS A TEST, plus the control that stops the
    ///      four `code.length > 0` lines above from being a tautology.
    function test_A1_theV4StackIsWhatItClaimsToBe() public view {
        assertGt(pmConst.code.length, 0, "PoolManager has no code");
        assertGt(posmConst.code.length, 0, "PositionManager has no code");
        assertGt(svConst.code.length, 0, "StateView has no code");
        assertGt(quoteConst.code.length, 0, "quote asset has no code");

        assertEq(
            IV4StateView(svConst).poolManager(),
            pmConst,
            "StateView names a different PoolManager"
        );

        assertGt(SECOND_POOL_MANAGER.code.length, 0, "the second PoolManager is not live any more");
        assertEq(
            SECOND_POOL_MANAGER.code.length,
            pmConst.code.length,
            "the two PoolManagers no longer share a runtime size"
        );
        assertEq(ETHEREUM_POOL_MANAGER.code.length, 0, "the control address has code: the check is blind");
    }

    /// @dev ALL NINE, READ BACK OFF THE PORTAL. Not off the `Deployed` struct and
    ///      not off the script's constants - off the contract.
    function test_A2_deployWiresAllNineConstructorArguments() public {
        DeployArgusV4Hooked.Deployed memory d = _deployed();
        ArgusV4HookedPortal p = d.portal;

        assertEq(address(p.poolManager()), pmConst, "1 poolManager");
        assertEq(address(p.positionManager()), posmConst, "2 positionManager");
        assertEq(address(p.stateView()), svConst, "3 stateView");
        assertEq(p.tokenImpl(), d.tokenImpl, "4 tokenImpl");
        assertEq(p.lockerImpl(), d.lockerImpl, "5 lockerImpl");
        assertEq(p.splitterImpl(), d.splitterImpl, "6 splitterImpl");
        assertEq(p.quoteAsset(), quoteConst, "7 quoteAsset");
        assertEq(p.treasury(), treasuryAddr, "8 treasury");
        assertEq(uint256(p.treasuryBps()), uint256(bpsConst), "9 treasuryBps");

        // And the token implementation's own four, which no contract relates to
        // the Portal's except through this script.
        ArgusV4LaunchToken t = ArgusV4LaunchToken(d.tokenImpl);
        assertEq(t.trackerImpl(), d.trackerImpl, "token.trackerImpl");
        assertEq(t.poolManager(), pmConst, "token.poolManager");
        assertEq(t.quoteAsset(), quoteConst, "token.quoteAsset");
        assertEq(address(t.launchConfig()), address(d.launchConfig), "token.launchConfig");
    }

    function test_A3_postflightAcceptsWhatTheScriptDeployed() public {
        DeployArgusV4Hooked.Deployed memory d = _deployed();
        harness.postflight(d, _config());
        // Executed, not merely compiled. The report reads nineteen getters off
        // live contracts and hashes the hook's creation code.
        harness.report(d);
    }

    /// @dev SIX ADDRESSES, ALL DISTINCT, ALL WITH CODE. The hookless line has
    ///      five; `splitterImpl` is the new one and it is one of the two the
    ///      Portal's constructor never looks at again.
    function test_A4_sixDistinctAddressesAllWithCode() public {
        DeployArgusV4Hooked.Deployed memory d = _deployed();
        address[6] memory a = [
            address(d.launchConfig),
            d.trackerImpl,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            address(d.portal)
        ];
        for (uint256 i; i < 6; ++i) {
            assertGt(a[i].code.length, 0, "a deployed address has no code");
            for (uint256 j = i + 1; j < 6; ++j) {
                assertTrue(a[i] != a[j], "two of the six deployed addresses collide");
            }
        }
    }
}

/*//////////////////////////////////////////////////////////////////////////
    B - PREFLIGHT
//////////////////////////////////////////////////////////////////////////*/

contract DeployV4HookedPreflightTest is DeployV4HookedForkBase {
    function setUp() public {
        _fork();
    }

    function test_B1_preflightAcceptsAGoodConfig() public {
        vm.prank(address(harness));
        harness.preflight(_config());
    }

    function test_B2_preflightRefusesTheWrongChain() public {
        vm.chainId(1);
        vm.prank(address(harness));
        vm.expectRevert("wrong chain: expected Arc 5042");
        harness.preflight(_config());
    }

    function test_B3_preflightRefusesACodelessPoolManager() public {
        vm.etch(pmConst, "");
        vm.prank(address(harness));
        vm.expectRevert("no v4 PoolManager at the pinned address");
        harness.preflight(_config());
    }

    /// @dev THE CONTROL FOR `_installAdminSafe`. Without it that helper would be
    ///      a fixture that makes a guard pass and nothing that makes it fail, and
    ///      an etch nobody can see the absence of is indistinguishable from
    ///      deleting the check.
    ///
    ///      The admin is a Safe with no setter and no transfer on the Portal, so
    ///      deploying against an address that turns out to be an EOA is
    ///      permanent. This is the last place that can say so.
    function test_B3b_preflightRefusesACodelessAdmin() public {
        vm.etch(adminConst, "");
        vm.prank(address(harness));
        vm.expectRevert("the admin Safe has no code at the pinned address");
        harness.preflight(_config());
    }

    function test_B4_preflightRefusesACodelessPositionManager() public {
        vm.etch(posmConst, "");
        vm.prank(address(harness));
        vm.expectRevert("no v4 PositionManager at the pinned address");
        harness.preflight(_config());
    }

    function test_B5_preflightRefusesACodelessStateView() public {
        vm.etch(svConst, "");
        vm.prank(address(harness));
        vm.expectRevert("no v4 StateView at the pinned address");
        harness.preflight(_config());
    }

    function test_B6_preflightRefusesACodelessQuoteAsset() public {
        vm.etch(quoteConst, "");
        vm.prank(address(harness));
        vm.expectRevert("no quote asset at the pinned address");
        harness.preflight(_config());
    }

    function test_B7_preflightRefusesAStateViewNamingAnotherPoolManager() public {
        vm.mockCall(
            svConst,
            abi.encodeWithSignature("poolManager()"),
            abi.encode(SECOND_POOL_MANAGER)
        );
        vm.prank(address(harness));
        vm.expectRevert("StateView names a different PoolManager: wrong venue?");
        harness.preflight(_config());
    }

    /// @dev 🔴 THE CROSS-CHECK NOTHING ON CHAIN MAKES. The hooked Portal's
    ///      constructor cross-checks the StateView and NOT the PositionManager,
    ///      so this refusal exists in exactly one place in this repository.
    function test_B8_preflightRefusesAPositionManagerNamingAnotherPoolManager() public {
        vm.mockCall(
            posmConst,
            abi.encodeWithSignature("poolManager()"),
            abi.encode(SECOND_POOL_MANAGER)
        );
        vm.prank(address(harness));
        vm.expectRevert("PositionManager names a different PoolManager: wrong venue?");
        harness.preflight(_config());
    }

    function test_B9_preflightRefusesAZeroTreasury() public {
        DeployArgusV4Hooked.Config memory c = _config();
        c.treasury = address(0);
        vm.prank(address(harness));
        vm.expectRevert("ARGUS_V4_HOOKED_TREASURY is the zero address");
        harness.preflight(c);
    }

    function test_B10_preflightRefusesAnUnfundedDeployer() public {
        address broke = makeAddr("broke");
        vm.deal(broke, harness.minDeployerBalance() - 1);
        vm.prank(broke);
        vm.expectRevert("deployer underfunded for gas");
        harness.preflight(_config());
    }

    /// @dev 🔴 `DEPLOY_V4.md` §2.1, AND THE WHOLE REASON THIS SCRIPT'S PREFLIGHT
    ///      IS DIFFERENT FROM THE HOOKLESS ONE'S.
    ///
    ///      Every value below is INSIDE the constructor's `[1, 3000]` bound, so
    ///      every one of them deploys a Portal that never complains. `3000` is
    ///      the one that matters: it is one keystroke from `1000` and it takes
    ///      three times the intended share of every token this Portal ever
    ///      launches, permanently, with no setter. The constructor cannot tell an
    ///      intended 3000 from a mistyped one. This can.
    function test_B11_preflightRefusesEveryLegalValueThatIsNotTheReviewedOne() public {
        uint16[5] memory bad = [uint16(1), 999, 1_001, 2_000, 3_000];
        for (uint256 i; i < bad.length; ++i) {
            DeployArgusV4Hooked.Config memory c = _config();
            c.treasuryBps = bad[i];
            vm.prank(address(harness));
            vm.expectRevert("treasuryBps is not the value this deploy was reviewed for");
            harness.preflight(c);
        }
        // POSITIVE CONTROL in the same test: the reviewed value is accepted, so
        // the five refusals above are about the VALUE and not about the call.
        vm.prank(address(harness));
        harness.preflight(_config());
    }

    /// @dev THE TRUNCATION GUARD, and it is a `uint16` cast rather than a
    ///      cosmetic bound. `65536` casts to `0`, which the constructor happens to
    ///      refuse; `65537` casts to `1`, which the constructor ACCEPTS - a Portal
    ///      paying its treasury one basis point forever with every on-chain bound
    ///      satisfied. Checking the semantic bound BEFORE the cast is what catches
    ///      it.
    function test_B12_checkBpsRefusesEverythingAboveTheCeiling() public {
        uint256[4] memory bad = [uint256(3_001), 10_000, 65_536, 65_537];
        for (uint256 i; i < bad.length; ++i) {
            vm.expectRevert("K is above its maximum of 3000");
            harness.checkBps("K", bad[i], ceilingConst);
        }
    }

    function test_B13_checkBpsAcceptsTheCeilingAndTheReviewedValue() public view {
        assertEq(
            uint256(harness.checkBps("K", 1_000, ceilingConst)), 1_000, "1000 rejected"
        );
        assertEq(
            uint256(harness.checkBps("K", 3_000, ceilingConst)), 3_000, "3000 rejected"
        );
    }

    /// @dev 🔴 THE TENTH ARGUMENT, AND IT IS THE SAME RULE ON A DIFFERENT NUMBER.
    ///
    ///      `0` is in the list on purpose and it is not the same kind of wrong as
    ///      the others. The constructor DOES refuse it - but it refuses it
    ///      mid-broadcast, after five contracts are already on chain and paid
    ///      for, with an unnamed `InvalidConfig` and eight address arguments to
    ///      choose between. This refusal happens before any gas is spent and says
    ///      which value it is about.
    ///
    ///      `1000` is in the list for the transposition: it is what
    ///      `devBuyMaxBps` reads as when the two `uint16`s are swapped, and it is
    ///      inside every bound the contract enforces.
    ///
    ///      🔴 `2000` IS THE ONE THAT EARNS ITS PLACE NOW. It was the reviewed
    ///      value until the supply cap was deliberately disabled, so it is what a
    ///      stale `.env` still carries - the single most likely wrong number an
    ///      operator will present to this deploy. `10000` left this list in the
    ///      same change, because it is now the REVIEWED value and a list still
    ///      holding it would refuse the correct deploy. `9999` replaces it as the
    ///      near-miss, which is what catches a digit dropped from the reviewed
    ///      value rather than a wholly different intent.
    function test_B13a_preflightRefusesEveryDevBuyCeilingThatIsNotTheReviewedOne() public {
        uint16[5] memory bad = [uint16(0), 1, 1_000, 2_000, 9_999];
        for (uint256 i; i < bad.length; ++i) {
            DeployArgusV4Hooked.Config memory c = _config();
            c.devBuyMaxBps = bad[i];
            vm.prank(address(harness));
            vm.expectRevert("devBuyMaxBps is not the value this deploy was reviewed for");
            harness.preflight(c);
        }
        vm.prank(address(harness));
        harness.preflight(_config());
    }

    /// @dev 🔴 THE TWO CEILINGS ARE DIFFERENT NUMBERS AND SHARING ONE WOULD
    ///      REFUSE A LEGAL DEPLOY.
    ///
    ///      The failure this pins is the tempting one: `_readConfig` passing
    ///      {TREASURY_BPS_CEILING} to both calls. Every dev-buy setting a
    ///      deployment might actually want - 5000, or 10000 for uncapped - is
    ///      above 3000, so the shared-ceiling bug refuses all of them while
    ///      passing every value below 3000 silently.
    function test_B13b_theDevBuyCeilingIsNotTheTreasuryCeiling() public {
        assertTrue(devBuyCeilingConst != ceilingConst, "the two ceilings collapsed into one");
        assertEq(devBuyCeilingConst, 10_000, "the dev-buy ceiling is not the whole supply");
        assertEq(uint256(harness.checkBps("D", 10_000, devBuyCeilingConst)), 10_000, "uncapped rejected");
        assertEq(
            uint256(harness.checkBps("D", devBuyConst, devBuyCeilingConst)),
            uint256(devBuyConst),
            "the reviewed dev-buy ceiling rejected"
        );
        vm.expectRevert("D is above its maximum of 3000");
        harness.checkBps("D", 10_000, ceilingConst);

        vm.expectRevert("D is above its maximum of 10000");
        harness.checkBps("D", 10_001, devBuyCeilingConst);
        // And the truncation guard, on this ceiling too: `65536` casts to `0`,
        // which the constructor refuses; `75536` casts to `10000`, which it
        // accepts as UNCAPPED. Both are refused before the cast.
        vm.expectRevert("D is above its maximum of 10000");
        harness.checkBps("D", 65_536, devBuyCeilingConst);
        vm.expectRevert("D is above its maximum of 10000");
        harness.checkBps("D", 75_536, devBuyCeilingConst);
    }

    /// @dev The 14-bit target a human reviewed against the one three contracts
    ///      turn on. It cannot be made to fail at runtime - both sides are
    ///      compile-time constants - so it is made to fail by a MUTANT
    ///      (`tools/v4-hooked-deploy/mutants.json`, case MP11) that edits the
    ///      script's literal and watches this test go red.
    function test_B14_theReviewedHookPermissionSetIsTheOneTheContractsUse() public {
        assertEq(uint256(harness.hookFlagsRequired()), 0x2044, "the reviewed literal moved");
        assertEq(
            uint256(harness.hookFlagsRequired()),
            uint256(ArgusV4HookFlags.REQUIRED),
            "the script and the library disagree on the hook permission set"
        );
        assertEq(
            uint256(ArgusV4HookFlags.REQUIRED),
            uint256(
                ArgusV4HookFlags.BEFORE_INITIALIZE | ArgusV4HookFlags.AFTER_SWAP
                    | ArgusV4HookFlags.AFTER_SWAP_RETURNS_DELTA
            ),
            "REQUIRED is not the three named bits"
        );
        vm.prank(address(harness));
        harness.preflight(_config());
    }

    function test_B15_preflightRefusesAQuoteAssetThatIsNotSixDecimals() public {
        vm.mockCall(quoteConst, abi.encodeWithSignature("decimals()"), abi.encode(uint256(18)));
        vm.prank(address(harness));
        vm.expectRevert("quote asset does not report 6 decimals");
        harness.preflight(_config());
    }

    /// @dev THE PREFLIGHT RUNS BEFORE ANY BROADCAST AND THAT IS THE WHOLE
    ///      PROTECTION. Nothing here proves per-transaction atomicity and this
    ///      test does not claim it - it asserts the thing that IS true: a config
    ///      the preflight refuses never reaches `_deploy`, so no contract is
    ///      created. Measured by the deployer's nonce, which a `new` expression
    ///      moves and a reverted `require` does not.
    function test_B16_arefusedPreflightDeploysNothing() public {
        uint64 before = vm.getNonce(address(harness));
        DeployArgusV4Hooked.Config memory c = _config();
        c.treasuryBps = 3_000;
        vm.prank(address(harness));
        vm.expectRevert("treasuryBps is not the value this deploy was reviewed for");
        harness.preflight(c);
        assertEq(vm.getNonce(address(harness)), before, "a refused preflight created a contract");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    C - POSTFLIGHT: ONE NEGATIVE CONTROL PER ASSERTION

    Every test below builds a COMPLETE, DEPLOYABLE set with exactly one thing
    wrong, hands it to the REAL `_postflight`, and arms `vm.expectRevert` on the
    EXACT message of the assertion it is aimed at - so a defeat caught earlier by
    a different check fails the test rather than passing it.

    🔴 EVERY ONE OF THESE SETS CONSTRUCTS. That is the point and it is what makes
    them worth writing: `ArgusV4HookedPortal`'s constructor accepts all of them.
//////////////////////////////////////////////////////////////////////////*/

contract DeployV4HookedPostflightTest is DeployV4HookedForkBase {
    function setUp() public {
        _fork();
    }

    /// @dev A correctly wired set, built here rather than through `_deploy`, so a
    ///      control can replace one piece of it.
    function _set()
        internal
        returns (DeployArgusV4Hooked.Deployed memory d)
    {
        (ArgusV4LaunchConfig cfg, address tracker, address locker, address splitter) = _goodParts();
        d.launchConfig = cfg;
        d.trackerImpl = tracker;
        d.lockerImpl = locker;
        d.splitterImpl = splitter;
        d.tokenImpl = address(
            new ArgusV4LaunchToken(tracker, pmConst, quoteConst, cfg)
        );
        d.portal = _portal(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst
        );
    }

    function test_C0_theCorrectSetIsAccepted() public {
        harness.postflight(_set(), _config());
    }

    // ---------------------------------------------- the nine, argument by argument

    /// @dev 🔴 SILENT. The constructor checks `poolManager_` against the
    ///      StateView. Both are wrong here and they agree with each other, which
    ///      is what a copy-paste of the wrong deployment produces.
    function test_C1_refusesAPortalWiredToTheOtherPoolManager() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.portal = _portal(
            SECOND_POOL_MANAGER,
            posmConst,
            address(new StateViewLiar(SECOND_POOL_MANAGER)),
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst
        );
        vm.expectRevert("portal.poolManager() is not the pinned PoolManager");
        harness.postflight(d, _config());
    }

    /// @dev 🔴 SILENT, AND NOTHING ON CHAIN CHECKS IT. The hooked Portal
    ///      cross-checks the StateView against the PoolManager and does NOT
    ///      cross-check the PositionManager - which is the contract that mints
    ///      and holds every launch's LP position. `STATE_VIEW` is used as the
    ///      wrong value because it is a real, live, code-bearing address on this
    ///      chain: a plausible paste, not a synthetic one.
    function test_C2_refusesAPortalWiredToTheWrongPositionManager() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.portal = _portal(
            pmConst,
            svConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst
        );
        vm.expectRevert("portal.positionManager() is not the pinned PositionManager");
        harness.postflight(d, _config());
    }

    function test_C3_refusesAPortalWiredToAnUnpinnedStateView() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.portal = _portal(
            pmConst,
            posmConst,
            address(new StateViewLiar(pmConst)),
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst
        );
        vm.expectRevert("portal.stateView() is not the pinned StateView");
        harness.postflight(d, _config());
    }

    function test_C4_refusesAPortalWiredToADifferentTokenImpl() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        address other = address(
            new ArgusV4LaunchToken(
                d.trackerImpl, pmConst, quoteConst, d.launchConfig
            )
        );
        d.portal = _portal(
            pmConst,
            posmConst,
            svConst,
            other,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst
        );
        vm.expectRevert("portal.tokenImpl() is not the token this script deployed");
        harness.postflight(d, _config());
    }

    /// @dev 🔴 THE ONE PERMUTATION THE COMPILER CANNOT SEE AND THE CONSTRUCTOR
    ///      DOES NOT CATCH.
    ///
    ///      `tokenImpl_`, `lockerImpl_`, `splitterImpl_`, `quoteAsset_` and
    ///      `treasury_` are five consecutive bare `address` arguments, so every
    ///      permutation typechecks. Every permutation involving `tokenImpl_`
    ///      trips the constructor's `quoteAsset()` cross-check, because
    ///      `ArgusV4HookedLocker` and `ArgusV4HookedSplitter` both HAVE a
    ///      `quoteAsset()` getter and it answers `address(0)` on an
    ///      uninitialized implementation. This one does not trip anything: both
    ///      arguments have code, and neither is read again.
    ///
    ///      A Portal in this state launches. It clones a splitter where a locker
    ///      belongs, and the entire locked supply plus the whole LP fee stream
    ///      end up behind a contract that cannot reach them.
    function test_C5_refusesTheSilentLockerSplitterSwap() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.portal = _portal(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.splitterImpl, // <- swapped
            d.lockerImpl, // <- swapped
            quoteConst,
            treasuryAddr,
            bpsConst
        );
        vm.expectRevert("portal.lockerImpl() is not the locker this script deployed");
        harness.postflight(d, _config());
    }

    /// @dev The other half of the same swap, reached by moving only
    ///      `splitterImpl_`, so the `splitterImpl` assertion is shown to fire on
    ///      its own message rather than only behind the locker's.
    function test_C6_refusesAPortalWiredToADifferentSplitterImpl() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.portal = _portal(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            address(new ArgusV4HookedSplitter()),
            quoteConst,
            treasuryAddr,
            bpsConst
        );
        vm.expectRevert("portal.splitterImpl() is not the splitter this script deployed");
        harness.postflight(d, _config());
    }

    /// @dev 🔴 SILENT. Every protocol fee this line ever earns, and the
    ///      constructor checks only that it is non-zero.
    function test_C7_refusesAWrongTreasury() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.portal = _portal(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            makeAddr("not the treasury"),
            bpsConst
        );
        vm.expectRevert("portal.treasury() is not ARGUS_V4_HOOKED_TREASURY");
        harness.postflight(d, _config());
    }

    /// @dev The Portal took a split the config did not ask for. Inside `[1,
    ///      3000]`, so the constructor is silent.
    function test_C8_refusesASplitThePortalDidNotTake() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.portal = _portal(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            2_000
        );
        vm.expectRevert("portal.treasuryBps() is not the configured split");
        harness.postflight(d, _config());
    }

    /// @dev 🔴 THE SECOND HALF OF `DEPLOY_V4.md` §2.1, AND IT FAILS DIFFERENTLY
    ///      FROM THE PREFLIGHT'S.
    ///
    ///      Here the config and the Portal AGREE - on 3000, the one-keystroke
    ///      typo the widened `[1, 3000]` bound welcomes. The preflight would have
    ///      refused this run, so reaching it means the preflight was bypassed;
    ///      `--skip-simulation` and `--resume` are exactly that, and the runbook
    ///      forbids both. This is what stands if someone does it anyway.
    function test_C9_refusesAConsistentButUnreviewedSplit() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.portal = _portal(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            3_000
        );
        DeployArgusV4Hooked.Config memory c = _config();
        c.treasuryBps = 3_000;
        vm.expectRevert("portal.treasuryBps() is not the value this deploy was reviewed for");
        harness.postflight(d, c);
    }

    /// @dev The tenth argument, both halves, mirroring `test_C8` and `test_C9`.
    ///      A Portal that did not take the ceiling it was handed, then a Portal
    ///      and a config that agree on a ceiling nobody reviewed.
    ///
    ///      The unreviewed value in the second is 2000, and it is 2000 for the
    ///      same reason `test_B13a` rejects it: that was the reviewed ceiling
    ///      until the supply cap was deliberately disabled, so it is the value a
    ///      stale `.env` and a stale call site both still carry. It used to be
    ///      10000, which is now the reviewed value and would assert the opposite
    ///      of what this test means.
    function test_C9a_refusesADevBuyCeilingThePortalDidNotTake() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.portal = _portalWithDevBuy(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst,
            5_000
        );
        vm.expectRevert("portal.devBuyMaxBps() is not the configured dev-buy ceiling");
        harness.postflight(d, _config());
    }

    function test_C9b_refusesAConsistentButUnreviewedDevBuyCeiling() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.portal = _portalWithDevBuy(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst,
            2_000
        );
        DeployArgusV4Hooked.Config memory c = _config();
        c.devBuyMaxBps = 2_000;
        vm.expectRevert("portal.devBuyMaxBps() is not the value this deploy was reviewed for");
        harness.postflight(d, c);
    }

    /// @dev 🔴 THE TRANSPOSITION, AND IT NO LONGER CONSTRUCTS.
    ///
    ///      `treasuryBps` and `devBuyMaxBps` are two adjacent `uint16`s, so
    ///      swapping them at the call site typechecks. While the reviewed dev-buy
    ///      ceiling was 2000 the swap also DEPLOYED - 2000 is legal for the
    ///      treasury share and 1000 is legal for the dev-buy ceiling, so the
    ///      contract had no objection to make - and what shipped was a Portal
    ///      taking twice the intended protocol cut of every token it ever
    ///      launched, permanently. This test used to build that Portal and watch
    ///      the postflight refuse it.
    ///
    ///      DISABLING THE SUPPLY CAP CLOSED THAT HOLE ONE LEVEL LOWER, as a side
    ///      effect nobody was aiming at. The reviewed ceiling is now 10000 and
    ///      the Portal refuses any `treasuryBps` above 3000, so the transposed
    ///      pair now dies in the CONSTRUCTOR: on chain, in the contract, rather
    ///      than in a script somebody has to remember to run. That is a strictly
    ///      better place to catch it, so this test pins the constructor's refusal
    ///      instead of the postflight's.
    ///
    ///      The postflight assertion it used to exercise is NOT left uncovered.
    ///      `test_C8` fires exactly that message on a Portal that took a split
    ///      its config did not name.
    function test_C9c_theTransposedUint16PairNoLongerConstructs() public {
        DeployArgusV4Hooked.Deployed memory d = _set();

        // THE CONTROL, and it is what stops this passing for the wrong reason:
        // the SAME ten arguments the right way round construct without
        // complaint. Only the order of the last two differs below, so a revert
        // there cannot be blamed on anything else in the list.
        ArgusV4HookedPortal ok = _portalWithDevBuy(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst,
            devBuyConst
        );
        assertEq(uint256(ok.treasuryBps()), uint256(bpsConst), "the control did not construct");
        assertEq(uint256(ok.devBuyMaxBps()), uint256(devBuyConst), "the control did not construct");

        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        _portalWithDevBuy(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            devBuyConst, // <- the two arguments, swapped
            bpsConst
        );
    }

    // ----------------------------------------------- the token implementation

    /// @dev 🔴 THE HIGHEST-VALUE ASSERTION IN THE SCRIPT, SHOWN FIRING.
    ///
    ///      The token names the second live PoolManager and the Portal names the
    ///      real one. The launch is clean, the token looks correct in a block
    ///      explorer, and the reward tracker excludes a venue that is not the
    ///      venue - so every pool holding on the venue the Portal ACTUALLY uses
    ///      sits in the reward denominator as an ordinary shareholder, forever,
    ///      with no setter to fix it.
    function test_C10_refusesATokenWiredToTheOtherVenue() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.tokenImpl = address(
            new ArgusV4LaunchToken(
                d.trackerImpl, SECOND_POOL_MANAGER, quoteConst, d.launchConfig
            )
        );
        d.portal = _portal(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst
        );
        vm.expectRevert(
            "token.poolManager() != portal.poolManager(): the token would exclude the wrong venue"
        );
        harness.postflight(d, _config());
    }

    function test_C11_refusesATokenBoundToATrackerThisRunDidNotDeploy() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.trackerImpl = address(new ArgusV4RewardTracker());
        vm.expectRevert("token.trackerImpl() is not the tracker this script deployed");
        harness.postflight(d, _config());
    }

    function test_C12_refusesATokenBoundToARegistryThisRunDidNotDeploy() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.launchConfig = new ArgusV4LaunchConfig();
        vm.expectRevert("token.launchConfig() is not the registry this script deployed");
        harness.postflight(d, _config());
    }

    // -------------------------------------------- the four clone implementations

    /// @dev 🔴 THE ARGUMENT FOR THE `extcodehash` CHECK, MEASURED RATHER THAN
    ///      ASSERTED. Both weaker checks pass on this impostor in the same run.
    function test_C13_refusesATrackerImpostorThatPassesBothWeakerChecks() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        address impostor = address(new TrackerImpostor());
        d.trackerImpl = impostor;
        d.tokenImpl = address(
            new ArgusV4LaunchToken(impostor, pmConst, quoteConst, d.launchConfig)
        );
        d.portal = _portal(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst
        );

        assertGt(impostor.code.length, 0, "the length check would have caught it: not an impostor");
        assertTrue(
            harness.answersWith32Bytes(impostor, "payoutAsset()"),
            "the behavioural check would have caught it: not an impostor"
        );

        vm.expectRevert("trackerImpl is not this repository's ArgusV4RewardTracker");
        harness.postflight(d, _config());
    }

    function test_C14_refusesACodelessTrackerImpl() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.trackerImpl = ETHEREUM_POOL_MANAGER;
        d.tokenImpl = address(
            new ArgusV4LaunchToken(
                ETHEREUM_POOL_MANAGER, pmConst, quoteConst, d.launchConfig
            )
        );
        d.portal = _portal(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst
        );
        vm.expectRevert("trackerImpl has no code: a clone of it would be DEAD");
        harness.postflight(d, _config());
    }

    function test_C15_refusesARegistryImpostor() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        ArgusV4LaunchConfig impostor = ArgusV4LaunchConfig(address(new RegistryImpostor()));
        d.launchConfig = impostor;
        d.tokenImpl = address(
            new ArgusV4LaunchToken(
                d.trackerImpl, pmConst, quoteConst, impostor
            )
        );
        d.portal = _portal(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst
        );
        vm.expectRevert("launchConfig is not this repository's ArgusV4LaunchConfig");
        harness.postflight(d, _config());
    }

    /// @dev THE REGISTRY PROBE, SHOWN TO DISCRIMINATE.
    ///
    ///      🔴 AND THE DISCLOSURE THAT GOES WITH IT: `_configForAnswers` HAS n = 0
    ///      REACHABLE INSTANCES THROUGH `postflight`, because the identity check
    ///      above it fires first on any registry that cannot answer. It is kept
    ///      because it is the check that survives the identity check being
    ///      deleted - which is not hypothetical on this line, where an
    ///      independent audit deleted thirteen assertions on the hookless script
    ///      and none turned anything red. Mutant `MI5` deletes the identity check
    ///      and this suite's `test_C15` then reports the `configFor` message,
    ///      which is how both are shown to be load-bearing.
    function test_C16_theRegistryProbeCanTellTheTwoApart() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        assertTrue(harness.configForAnswers(address(d.launchConfig)), "the real registry cannot answer");
        assertFalse(
            harness.configForAnswers(address(new RegistryImpostor())), "the probe accepts an impostor"
        );
        assertFalse(harness.configForAnswers(ETHEREUM_POOL_MANAGER), "the probe accepts a codeless address");
    }

    /// @dev 🔴 THE HOOKED PORTAL'S OWN F-5 FIX CLOSES THE LENGTH-0 CASE AND
    ///      NOTHING ELSE. Its constructor was hardened to require
    ///      `lockerImpl_.code.length > 0` after an audit measured a Portal with a
    ///      codeless locker launching green, supply anchored, position delivered,
    ///      and the whole locked supply permanently unreachable. THIS IMPOSTOR
    ///      HAS CODE. The constructor accepts it and so would every check in this
    ///      script except the identity one.
    function test_C17_refusesALockerImpostorThatPassesBothWeakerChecks() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        address impostor = address(new LockerImpostor());
        d.lockerImpl = impostor;
        d.portal = _portal(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            impostor,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst
        );

        assertGt(impostor.code.length, 0, "the length check would have caught it");
        assertTrue(harness.answersWith32Bytes(impostor, "portal()"), "the behavioural check would have caught it");

        vm.expectRevert("lockerImpl is not this repository's ArgusV4HookedLocker");
        harness.postflight(d, _config());
    }

    /// @dev The same for the argument the hookless line does not have at all.
    function test_C18_refusesASplitterImpostorThatPassesBothWeakerChecks() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        address impostor = address(new SplitterImpostor());
        d.splitterImpl = impostor;
        d.portal = _portal(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            impostor,
            quoteConst,
            treasuryAddr,
            bpsConst
        );

        assertGt(impostor.code.length, 0, "the length check would have caught it");
        assertTrue(harness.answersWith32Bytes(impostor, "portal()"), "the behavioural check would have caught it");

        vm.expectRevert("splitterImpl is not this repository's ArgusV4HookedSplitter");
        harness.postflight(d, _config());
    }

    /// @dev 🔴 THIS TEST WAS WRITTEN WITH FOUR `new` EXPRESSIONS INSIDE THE ARMED
    ///      `expectRevert`, IN A FILE WHOSE OWN `_goodParts` COMMENT WARNS AGAINST
    ///      EXACTLY THAT, AND IT REPORTED "next call did not revert as expected"
    ///      ABOUT A CONSTRUCTOR THAT WAS NEVER MEANT TO REVERT. Fourth instance
    ///      recorded in this repository. Everything is built first; the arm sits
    ///      on the Portal construction and on nothing else.
    function test_C19_refusesACodelessSplitterImplByLength() public {
        DeployArgusV4Hooked.Deployed memory d = _set();

        // The Portal's own constructor refuses this, which is the point: the
        // refusal is asserted HERE so the script's check is shown to fire on the
        // shape the Portal already covers, rather than assumed to be redundant.
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        _portal(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            ETHEREUM_POOL_MANAGER,
            quoteConst,
            treasuryAddr,
            bpsConst
        );
    }

    /// @dev 🔴 THE DISTINCTNESS CHECK IS UNREACHABLE THROUGH `postflight`, AND
    ///      THAT IS RECORDED HERE RATHER THAN LEFT AS A GREEN LINE NOBODY CAN
    ///      REACH.
    ///
    ///      Every implementation slot above it carries an `extcodehash` identity
    ///      check, so a set in which two of them collide fails one of THOSE
    ///      first: two slots holding the same address means at least one of them
    ///      is holding the wrong kind of contract. The only collision the
    ///      identity checks cannot see is `tokenImpl` against another slot -
    ///      `ArgusV4LaunchToken` has immutables, so `type(...).runtimeCode` is
    ///      illegal for it and there is no identity check to make - and THAT
    ///      collision will not construct, because the Portal reads
    ///      `quoteAsset()` off `tokenImpl_` and a locker or splitter answers
    ///      `address(0)`.
    ///
    ///      So it is defence in depth against the identity checks being deleted,
    ///      and it is reached here through the exposed half. That is exactly the
    ///      circumstance an independent audit produced on the hookless script:
    ///      thirteen assertions deleted, nothing red, and the report's headline
    ///      said every assertion had been shown to fire.
    function test_C20_theDistinctnessCheckFiresAndIsOtherwiseUnreachable() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.splitterImpl = d.lockerImpl;
        vm.expectRevert("two of the six deployed addresses collide: slot 3 and slot 4");
        harness.assertDistinct(d);

        // Reached through `postflight`, the SAME set fails on the identity check
        // instead - which is the finding, stated as a measurement.
        d = _set();
        d.portal = _portal(
            pmConst,
            posmConst,
            svConst,
            d.tokenImpl,
            d.lockerImpl,
            d.lockerImpl,
            quoteConst,
            treasuryAddr,
            bpsConst
        );
        d.splitterImpl = d.lockerImpl;
        vm.expectRevert("splitterImpl is not this repository's ArgusV4HookedSplitter");
        harness.postflight(d, _config());
    }

    /// @dev 🔴 TWO ASSERTIONS IN `_assertTokenImplementation` CANNOT BE REACHED
    ///      THROUGH `postflight`, AND THE REASON IS THAT THE CONTRACT GOT BETTER.
    ///
    ///      `token.quoteAsset() != QUOTE_ASSET` is refused by the Portal's OWN
    ///      constructor - `IArgusV4LaunchTokenView(tokenImpl_).quoteAsset() !=
    ///      quoteAsset_` reverts `InvalidConfig` - and `quoteAsset_` is itself
    ///      pinned to `ArgusUnits.USDC`. So a Portal wired to a
    ///      foreign-quote token does not exist to be postflighted. Both halves
    ///      are asserted here directly, and both are kept in the script: they are
    ///      what stands if the pin is ever relaxed, and the pin lives in a
    ///      contract that is deployed once and never again.
    function test_C21_theQuoteAssetChecksAreUnreachableThroughAPortalThatConstructs() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        address foreignQuoteToken = address(
            new ArgusV4LaunchToken(d.trackerImpl, pmConst, Arc.REF_TOKEN, d.launchConfig)
        );

        // The Portal refuses to exist. THIS is why the script's check has n = 0.
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        _portal(
            pmConst,
            posmConst,
            svConst,
            foreignQuoteToken,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst
        );

        // And the script's own check, reached through the exposed half, fires.
        d.tokenImpl = foreignQuoteToken;
        vm.expectRevert("token.quoteAsset() is not the pinned quote asset");
        harness.assertTokenImplementation(d);
    }

    /// @dev The same disclosure for `token.poolManager() has no code`. Reaching
    ///      it needs a Portal whose OWN `poolManager` is codeless, which needs a
    ///      lying StateView - and such a Portal is refused three assertions
    ///      earlier, by `portal.poolManager() is not the pinned PoolManager`.
    function test_C22_theCodelessVenueCheckIsUnreachableThroughPostflight() public {
        DeployArgusV4Hooked.Deployed memory d = _set();
        d.tokenImpl = address(
            new ArgusV4LaunchToken(
                d.trackerImpl, ETHEREUM_POOL_MANAGER, quoteConst, d.launchConfig
            )
        );
        d.portal = _portal(
            ETHEREUM_POOL_MANAGER,
            posmConst,
            address(new StateViewLiar(ETHEREUM_POOL_MANAGER)),
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst
        );

        // Through `postflight`: caught earlier, by a different check.
        vm.expectRevert("portal.poolManager() is not the pinned PoolManager");
        harness.postflight(d, _config());

        // Through the half: the check itself fires, on its own message.
        vm.expectRevert("token.poolManager() has no code");
        harness.assertTokenImplementation(d);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    C (continued) - THE HOOK PREDICATE AND THE MINER'S OWN PROBE

    🔴 THESE FOUR REFUSALS HAVE NO NATURAL DEFEAT. `_assertHookPredicate` and
    `mineHookSalt` interrogate the DEPLOYED Portal, and a real Portal cannot be
    built that disagrees with itself - which would leave four `require`s that
    nobody has ever seen fire, in a file whose whole argument is that an
    assertion nobody proved can fail is decoration.

    So the Portal's answers are mocked, one at a time. That is weaker evidence
    than a real miswiring and it is labelled as such: it proves the SCRIPT
    reacts correctly to each answer, not that any Portal gives them.
//////////////////////////////////////////////////////////////////////////*/

contract DeployV4HookedPredicateControlTest is DeployV4HookedForkBase {
    DeployArgusV4Hooked.Deployed internal D;

    function setUp() public {
        _fork();
        D = _deployed();
    }

    /// @dev What `_assertHookPredicate` will mine for, computed the same way it
    ///      does: `msg.sender` inside the harness call is THIS contract.
    function _mined() internal view returns (address) {
        (, address predicted,) = harness.mineHookSalt(D.portal, address(this), bytes32(0), 500);
        return predicted;
    }

    function test_C23_refusesAPortalThatAcceptsEveryUnminedSalt() public {
        vm.mockCall(
            address(D.portal),
            abi.encodeWithSelector(ArgusV4HookedPortal.predictHook.selector),
            abi.encode(_mined(), uint160(0x2044), true)
        );
        vm.expectRevert("the Portal's hook predicate accepted eight unmined salts: it cannot refuse");
        harness.assertHookPredicate(D);
    }

    function test_C24_refusesAPortalThatRejectsTheAddressItWasMinedFor() public {
        vm.mockCall(
            address(D.portal),
            abi.encodeWithSelector(ArgusV4HookedPortal.predictHook.selector),
            abi.encode(_mined(), uint160(0x2044), false)
        );
        vm.expectRevert("the Portal refuses an address this script mined for it");
        harness.assertHookPredicate(D);
    }

    function test_C25_refusesAPortalWhoseAddressDisagreesWithTheMiner() public {
        vm.mockCall(
            address(D.portal),
            abi.encodeWithSelector(ArgusV4HookedPortal.predictHook.selector),
            abi.encode(address(0xDEAD), uint160(0x2044), true)
        );
        vm.expectRevert("the miner and the Portal disagree on the hook address");
        harness.assertHookPredicate(D);
    }

    /// @dev The mask is re-derived from the address by a reader that is NOT the
    ///      Portal, so a Portal claiming `valid` for the wrong mask is caught.
    function test_C26_refusesAPortalThatCallsTheWrongMaskValid() public {
        vm.mockCall(
            address(D.portal),
            abi.encodeWithSelector(ArgusV4HookedPortal.predictHook.selector),
            abi.encode(_mined(), uint160(0x2045), true)
        );
        vm.expectRevert("the mined mask is not the reviewed 0x2044");
        harness.assertHookPredicate(D);
    }

    /// @dev 🔴 THE MINER'S OWN PRE-LOOP PROBE. It exists so that a drifted salt
    ///      formula fails by NAME instead of after 16,384 fruitless tries with an
    ///      error about mining. Without a control it is a comment.
    function test_C27_theMinerRefusesAPortalWhoseSaltFormulaItDoesNotShare() public {
        vm.mockCall(
            address(D.portal),
            abi.encodeWithSelector(ArgusV4HookedPortal.hookCreate2Salt.selector),
            abi.encode(bytes32(uint256(0xBADF00D)))
        );
        vm.expectRevert("this miner and the Portal disagree on hookCreate2Salt");
        harness.mineHookSalt(D.portal, address(this), bytes32(0), 500);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    D - THE REHEARSAL LAUNCH

    THE PART THAT IS NOT A DEPLOY. Six `new` expressions can be eyeballed; a
    mined hook salt, a CREATE2'd hook that asserts its own address, a bound
    locker and a real v4 position cannot. Everything below runs against the line
    THE SCRIPT BUILT - `harness.deploy(...)` - and not against a hand-assembled
    one, so a defect in the script's wiring surfaces here as a failed launch.
//////////////////////////////////////////////////////////////////////////*/

abstract contract DeployV4HookedLaunchBase is DeployV4HookedForkBase {
    DeployArgusV4Hooked.Deployed internal D;

    function _standUp() internal {
        _fork();
        D = _deployed();
        harness.postflight(D, _config());
    }

    struct Launched {
        address token;
        address hook;
        address splitter;
        address locker;
        uint256 positionId;
        bytes32 hookSalt;
        bytes32 tokenSalt;
        uint256 tries;
    }

    /// @dev A launch with NO dividend bucket. Correct ONLY for a creator at
    ///      `RewardMode.NONE`, which is every creator on a freshly deployed
    ///      registry - F-11 (`ArgusV4HookedPortal:736`) refuses `dividendBps ==
    ///      0` against a token that cloned a tracker.
    function _launch(uint16 taxBps) internal returns (Launched memory) {
        return _launchP(taxBps, _params(taxBps));
    }

    /// @dev A launch WITH a dividend bucket. Correct only for a creator whose
    ///      reward mode is already set - F-1 (`:692`) refuses the mirror. The two
    ///      helpers exist because the Portal refuses BOTH directions of the
    ///      disagreement and a single helper would silently be wrong for half the
    ///      suite; `test_R2` and `test_R3` are the tests that measure each.
    function _launchRewarded(uint16 taxBps) internal returns (Launched memory) {
        V4HookedLaunchParams memory p = _params(taxBps);
        p.dividendBps = 3_000;
        p.liquidityBps = 2_000;
        return _launchP(taxBps, p);
    }

    /// @dev Mine through THE SCRIPT'S OWN MINER, cross-check the winner through
    ///      the Portal, then launch. If the script's miner and the Portal ever
    ///      disagree, this is red before anything is broadcast anywhere.
    function _launchP(uint16 taxBps, V4HookedLaunchParams memory p)
        internal
        returns (Launched memory L)
    {
        L.tokenSalt = _saltFor(D.portal, creatorAddr, true);
        address predicted;
        (L.hookSalt, predicted, L.tries) =
            harness.mineHookSalt(D.portal, creatorAddr, L.tokenSalt, taxBps);

        (address fromPortal, uint160 mask, bool valid) =
            D.portal.predictHook(creatorAddr, L.tokenSalt, L.hookSalt, taxBps, taxBps);
        assertEq(fromPortal, predicted, "the script's miner and the Portal disagree on the address");
        assertTrue(valid, "the Portal does not consider the mined address valid");
        assertEq(uint256(mask), 0x2044, "the mined mask is not 0x2044");

        vm.prank(creatorAddr);
        L.token = D.portal.launch(p, _meta(), L.tokenSalt, L.hookSalt);

        (, , , address locker, address hook, address splitter, , , uint256 posId, ) =
            D.portal.launches(L.token);
        L.locker = locker;
        L.hook = hook;
        L.splitter = splitter;
        L.positionId = posId;

        assertEq(L.hook, predicted, "the deployed hook is not the mined address");
    }
}

contract DeployV4HookedRehearsalTest is DeployV4HookedLaunchBase {
    function setUp() public {
        _standUp();
    }

    /// @dev THE WHOLE LINE, END TO END, THROUGH THE SCRIPT'S OWN PORTAL.
    function test_D1_theScriptsLineLaunchesATokenEndToEnd() public {
        vm.prank(creatorAddr);
        D.launchConfig.setConfig(RewardConfig({mode: RewardMode.QUOTE, minimumShareBalance: 0}));

        Launched memory L = _launchRewarded(TAX_BPS);

        assertGt(L.token.code.length, 0, "no token");
        assertGt(L.hook.code.length, 0, "no hook");
        assertGt(L.splitter.code.length, 0, "no splitter");
        assertGt(L.locker.code.length, 0, "no locker");
        assertTrue(L.positionId != 0, "no position");

        // The four clones came from the four implementations THIS SCRIPT
        // deployed, which is the thing no single contract checks.
        assertEq(
            ArgusV4LaunchToken(L.token).trackerImpl(), D.trackerImpl, "the token clone names another tracker"
        );
        assertEq(ArgusV4HookedLocker(L.locker).portal(), address(D.portal), "the locker names another portal");
        assertEq(
            ArgusV4HookedSplitter(payable(L.splitter)).portal(), address(D.portal), "the splitter names another portal"
        );
        assertEq(ArgusV4HookedSplitter(payable(L.splitter)).treasury(), treasuryAddr, "the splitter names another treasury");
        assertEq(
            uint256(ArgusV4HookedSplitter(payable(L.splitter)).treasuryBps()),
            uint256(bpsConst),
            "the reviewed split did not reach the splitter"
        );

        // The hook is wired to THIS Portal and THIS launch's splitter.
        assertEq(ArgusV4TaxHook(L.hook).portal(), address(D.portal), "the hook names another portal");
        assertEq(ArgusV4TaxHook(L.hook).splitter(), L.splitter, "the hook names another splitter");
        assertEq(uint256(ArgusV4TaxHook(L.hook).buyTaxBps()), uint256(TAX_BPS), "the hook took another tax");
        assertEq(
            ArgusV4TaxHook(L.hook).poolManager(), pmConst, "the hook names another venue"
        );

        // The pool exists, it is the one the Portal names, and the hook bound to
        // it. `poolId` on the hook is written by `beforeInitialize` and by
        // nothing else, so a non-zero value here is the PoolManager having
        // actually called it.
        assertEq(
            ArgusV4TaxHook(L.hook).poolId(),
            D.portal.poolIdFor(L.token, L.hook),
            "the hook did not bind to this launch's pool"
        );

        // The position is really held by the locker, on the real PositionManager.
        assertEq(
            IV4PositionManager(posmConst).ownerOf(L.positionId),
            L.locker,
            "the locker does not own the position"
        );
        assertEq(ArgusV4HookedLocker(L.locker).positionId(), L.positionId, "the locker did not bind");
        assertEq(ArgusV4HookedLocker(L.locker).hook(), L.hook, "the locker names another hook");
    }

    /// @dev 🔴 THE REWARD WIRING IS WHERE A MISWIRED VENUE BECOMES VISIBLE, AND
    ///      NOWHERE ELSE. The tracker excludes exactly one venue - the launch
    ///      token's `poolManager` immutable - so this is the field the whole
    ///      `token.poolManager() == portal.poolManager()` assertion exists to
    ///      protect, read off a REAL tracker that a real launch wired.
    function test_D2_theRewardTrackerExcludesTheVenueThePortalActuallyUses() public {
        vm.prank(creatorAddr);
        D.launchConfig.setConfig(RewardConfig({mode: RewardMode.QUOTE, minimumShareBalance: 0}));

        Launched memory L = _launchRewarded(TAX_BPS);
        address tracker = ArgusV4LaunchToken(L.token).rewardTracker();
        assertTrue(tracker != address(0), "no tracker was wired: the rehearsal measures nothing");

        assertEq(ArgusV4RewardTracker(payable(tracker)).venue(), pmConst, "wrong venue");
        assertEq(
            ArgusV4RewardTracker(payable(tracker)).payoutAsset(),
            quoteConst,
            "wrong payout asset"
        );
        assertTrue(
            ArgusV4RewardTracker(payable(tracker)).isExcluded(pmConst),
            "the real venue is NOT excluded: every pool holding dilutes every holder"
        );
        assertFalse(
            ArgusV4RewardTracker(payable(tracker)).isExcluded(SECOND_POOL_MANAGER),
            "the wrong venue is excluded: the control is blind"
        );
    }

    /// @dev A ZERO-TAX LAUNCH IS LEGAL AND STILL NEEDS A MINED HOOK. `taxBps = 0`
    ///      means the pool charges its 1% LP fee and no tax at all - the hook
    ///      still exists, still binds, and still has to be mined, because the
    ///      address IS the permission set whatever the tax is.
    function test_D3_aMinimalTaxLaunchStillMinesAndBindsAHook() public {
        // Was a ZERO-tax launch until the pad began refusing a launch that taxes
        // neither side. The property it protects is untouched and is not about
        // the rate: the hook still exists, still has to be mined, and still has
        // to bind, because THE ADDRESS IS THE PERMISSION SET whatever the tax
        // is. One basis point is now the smallest launch that exists.
        Launched memory L = _launch(1);
        assertEq(uint256(ArgusV4TaxHook(L.hook).buyTaxBps()), 1, "tax moved");
        assertEq(uint256(ArgusV4TaxHook(L.hook).hookFlags()), 0x2044, "a zero-tax hook is not on target");
        assertEq(
            ArgusV4TaxHook(L.hook).poolId(), D.portal.poolIdFor(L.token, L.hook), "a zero-tax hook did not bind"
        );
    }
}

/*//////////////////////////////////////////////////////////////////////////
    E - MINING, AND THE TWO WAYS IT FAILS LOUDLY
//////////////////////////////////////////////////////////////////////////*/

contract DeployV4HookedMiningTest is DeployV4HookedLaunchBase {
    function setUp() public {
        _standUp();
    }

    /// @dev THE MINER AGREES WITH THE PORTAL OVER A SPREAD OF INPUTS, not over
    ///      one. The init code depends on the SPLITTER CLONE ADDRESS and on
    ///      `taxBps`, and the salt depends on the CREATOR, so all four inputs are
    ///      varied.
    function test_E1_theMinerAndThePortalAgreeAcrossInputs() public view {
        address[2] memory who = [creatorAddr, address(0xC0FFEE)];
        uint16[3] memory taxes = [uint16(0), 500, 900];
        for (uint256 i; i < who.length; ++i) {
            for (uint256 j; j < taxes.length; ++j) {
                bytes32 ts = bytes32(uint256(i * 10 + j));
                (bytes32 hs, address predicted, uint256 tries) =
                    harness.mineHookSalt(D.portal, who[i], ts, taxes[j]);
                (address fromPortal, uint160 mask, bool valid) =
                    D.portal.predictHook(who[i], ts, hs, taxes[j], taxes[j]);
                assertEq(fromPortal, predicted, "miner and Portal disagree");
                assertTrue(valid, "the Portal refuses a mined salt");
                assertEq(uint256(mask), 0x2044, "off target");
                assertGt(tries, 0, "the miner returned a zero try count");
                assertLt(tries, 500_000, "the search ran far past its 1-in-16,384 expectation");
            }
        }
    }

    /// @dev THE SALT IS BOUND TO THE CREATOR AND TO THE TAX, so a salt mined for
    ///      one launch is worthless for another. Both are properties of the
    ///      Portal, measured here rather than read off its comments.
    function test_E2_aMinedSaltDoesNotTransferToAnotherCreatorOrAnotherTax() public view {
        bytes32 ts = bytes32(uint256(7));
        (bytes32 hs,,) = harness.mineHookSalt(D.portal, creatorAddr, ts, TAX_BPS);

        (,, bool sameEverything) = D.portal.predictHook(creatorAddr, ts, hs, TAX_BPS, TAX_BPS);
        assertTrue(sameEverything, "the control is blind: the mined salt is not even valid for itself");

        (,, bool otherCreator) = D.portal.predictHook(address(0xBEEF), ts, hs, TAX_BPS, TAX_BPS);
        assertFalse(otherCreator, "a salt mined for one creator is valid for another");

        (,, bool otherTax) = D.portal.predictHook(creatorAddr, ts, hs, TAX_BPS + 1, TAX_BPS + 1);
        assertFalse(otherTax, "a salt mined for one tax is valid for another");

        (,, bool otherTokenSalt) = D.portal.predictHook(creatorAddr, bytes32(uint256(8)), hs, TAX_BPS, TAX_BPS);
        assertFalse(otherTokenSalt, "a salt mined for one token salt is valid for another");
    }

    /// @dev 🔴 IT FAILS LOUDLY, AND THIS IS WHICH REFUSAL FIRES.
    ///
    ///      With the SHIPPED hook, an unmined salt never reaches the Portal's own
    ///      mask re-read: `ArgusV4TaxHook`'s constructor asserts its own address
    ///      (`:380`) and reverts, so the CREATE2 returns zero and the caller sees
    ///      `HookDeployFailed`. That is the reader at `ArgusV4TaxHook:380`
    ///      firing, in production, on the real path.
    function test_E3_anUnminedSaltRevertsTheLaunchInTheHooksOwnConstructor() public {
        bytes32 ts = _saltFor(D.portal, creatorAddr, true);

        // Find a salt the Portal itself calls invalid, so the test is aimed at a
        // known-bad input rather than at a hopeful one.
        bytes32 bad;
        for (uint256 i = 1; i <= 16; ++i) {
            (,, bool v) = D.portal.predictHook(creatorAddr, ts, bytes32(i), TAX_BPS, TAX_BPS);
            if (!v) {
                bad = bytes32(i);
                break;
            }
        }
        assertTrue(bad != bytes32(0), "could not find an off-target salt in sixteen tries");

        vm.prank(creatorAddr);
        vm.expectRevert(ArgusV4HookedPortal.HookDeployFailed.selector);
        D.portal.launch(_params(TAX_BPS), _meta(), ts, bad);
    }

    /// @dev THE SECOND REFUSAL, WHICH THE FIRST ONE HIDES. The Portal re-reads
    ///      the mask off the deployed address anyway (`:796`), and with the
    ///      shipped hook that check has n = 0 because the constructor gets there
    ///      first. `ArgusV4HookedPortalUncheckedHookHarness` is the same Portal
    ///      with the hook's init code replaced by one that does NOT check itself,
    ///      and it is the only way to reach the second refusal.
    ///
    ///      🔴 THIS IS ALSO THE ONLY THING STANDING BETWEEN A HOOK
    ///      IMPLEMENTATION THAT STOPS CHECKING ITSELF AND AN UNTAXED POOL.
    function test_E4_thePortalsOwnMaskReReadFiresAgainstAHookThatDoesNotSelfCheck() public {
        ArgusV4HookedPortalUncheckedHookHarness u = new ArgusV4HookedPortalUncheckedHookHarness(
            IV4PoolManager(pmConst),
            IV4PositionManagerPad(posmConst),
            IV4StateView(svConst),
            D.tokenImpl,
            D.lockerImpl,
            D.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst,
            devBuyConst,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );

        bytes32 ts = _saltFor(u, creatorAddr, true);
        (address predicted, uint160 mask, bool valid) = u.predictHook(creatorAddr, ts, bytes32(uint256(1)), TAX_BPS, TAX_BPS);
        assertFalse(valid, "salt 1 happens to be on target: pick another");

        vm.prank(creatorAddr);
        vm.expectRevert(
            abi.encodeWithSelector(ArgusV4HookedPortal.HookSaltInvalid.selector, predicted, mask)
        );
        u.launch(_params(TAX_BPS), _meta(), ts, bytes32(uint256(1)));
    }

    /// @dev THE MINER IS NOT A CACHE AND NOT A HARDCODED ANSWER. The init-code
    ///      hash it mines against is asked of the Portal, and a DIFFERENT Portal
    ///      with different hook init code produces a different answer for the
    ///      same four inputs. If the miner had a hardcoded hash, these two would
    ///      be equal.
    function test_E5_theMinerFollowsThePortalsInitCodeRatherThanACachedHash() public {
        ArgusV4HookedPortalUncheckedHookHarness u = new ArgusV4HookedPortalUncheckedHookHarness(
            IV4PoolManager(pmConst),
            IV4PositionManagerPad(posmConst),
            IV4StateView(svConst),
            D.tokenImpl,
            D.lockerImpl,
            D.splitterImpl,
            quoteConst,
            treasuryAddr,
            bpsConst,
            devBuyConst,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );

        address sp = D.portal.predictSplitter(creatorAddr, bytes32(0));
        assertTrue(
            D.portal.hookInitCodeHash(sp, TAX_BPS, TAX_BPS) != u.hookInitCodeHash(sp, TAX_BPS, TAX_BPS),
            "two Portals with different hook init code agree: the control is blind"
        );

        (bytes32 a,,) = harness.mineHookSalt(D.portal, creatorAddr, bytes32(0), TAX_BPS);
        (bytes32 b,,) = harness.mineHookSalt(u, creatorAddr, bytes32(0), TAX_BPS);
        assertTrue(a != b, "the miner produced the same salt for two different hooks");

        (,, bool crossValid) = D.portal.predictHook(creatorAddr, bytes32(0), b, TAX_BPS, TAX_BPS);
        assertFalse(crossValid, "a salt mined against another Portal's hook is accepted by this one");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    R - THE REGISTRY DECISION, MEASURED RATHER THAN ARGUED

    🔴 NO FILE ON ANY BRANCH RECORDED WHETHER THE HOOKED LINE REUSES THE
    HOOKLESS LINE'S `ArgusV4LaunchConfig` OR GETS ITS OWN. The script settles it
    - its own, deployed fresh, with no environment variable and no reuse path -
    and this section is why. `test_R2` builds the shared-registry world and
    measures what it does to a creator who has done nothing wrong.
//////////////////////////////////////////////////////////////////////////*/

contract DeployV4HookedRegistryDecisionTest is DeployV4HookedLaunchBase {
    function setUp() public {
        _standUp();
    }

    /// @dev THE DECISION, AS A PROPERTY: the registry this script deployed reads
    ///      `NONE` for a creator who has never touched it, so a launch at
    ///      `dividendBps == 0` - the default shape - works on day one.
    function test_R1_ownRegistryMeansDividendZeroLaunchesWorkOnDayOne() public {
        (RewardMode mode, uint96 minShare) = D.launchConfig.configFor(creatorAddr);
        assertEq(uint256(mode), uint256(RewardMode.NONE), "day-one population is not zero");
        assertEq(uint256(minShare), 0, "day-one minimum share is not zero");

        Launched memory L = _launch(TAX_BPS);
        assertEq(
            ArgusV4LaunchToken(L.token).rewardTracker(),
            address(0),
            "a tracker was cloned for a creator who configured nothing"
        );
    }

    /// @dev 🔴 THE COST OF THE OTHER CHOICE, MEASURED.
    ///
    ///      A creator who set `QUOTE` once on a SHARED registry - on the hookless
    ///      line, months ago, for a different token - launches here at
    ///      `dividendBps == 0` and is refused by F-11. They did not do anything
    ///      wrong.
    ///
    ///      🔴 AND HALF OF WHAT THIS TEST ORIGINALLY MEASURED HAS SINCE BEEN
    ///      FIXED UNDERNEATH IT, TWICE, WHICH IS WORTH RECORDING RATHER THAN
    ///      QUIETLY RESTATING. It was written expecting `InvalidConfig()`, and
    ///      its argument had two limbs: the launch is refused, and the refusal
    ///      is a bare selector shared with the OPPOSITE misconfiguration, so
    ///      nothing in the transaction tells the creator what to fix.
    ///
    ///      PR #15 named this side {TrackerStranded}. A later round renamed it
    ///      again to {RewardTrackerWithoutDividend} AND named the other side
    ///      {DividendWithoutRewardTracker}, so the two are now a matched pair
    ///      whose names say which remedy each needs. The second limb is
    ///      therefore fully gone: a front end can tell this creator to call
    ///      `setConfig(RewardMode.NONE)` or allocate one basis point.
    ///
    ///      The first limb is untouched and is the one the registry decision
    ///      rests on. A creator who has done nothing wrong still cannot make the
    ///      default launch, still discovers it only after paying to mine a hook,
    ///      and a better error message is not a launch. The expectation below is
    ///      corrected to the error the contract actually throws; the finding is
    ///      not weakened, it is narrowed to the half that is still true.
    function test_R2_aSharedRegistryBricksTheDefaultLaunchForEveryPriorCreator() public {
        // The world the shared choice produces: this registry already carries the
        // creator's mode, exactly as the hookless line's would.
        vm.prank(creatorAddr);
        D.launchConfig.setConfig(RewardConfig({mode: RewardMode.QUOTE, minimumShareBalance: 0}));

        bytes32 ts = _saltFor(D.portal, creatorAddr, true);
        (bytes32 hs,,) = harness.mineHookSalt(D.portal, creatorAddr, ts, TAX_BPS);

        vm.prank(creatorAddr);
        vm.expectRevert(ArgusV4HookedPortal.RewardTrackerWithoutDividend.selector);
        D.portal.launch(_params(TAX_BPS), _meta(), ts, hs);
    }

    /// @dev THE MIRROR, and it is the failure the runbook is written for: a
    ///      creator at `NONE` who asks for a dividend is refused until they make
    ///      the one `setConfig` transaction.
    ///
    ///      🔴 IT IS NO LONGER THE SAME ERROR, AND THIS COMMENT USED TO SAY IT
    ///      WAS. This one is {DividendWithoutRewardTracker} and `test_R2`'s is
    ///      {RewardTrackerWithoutDividend}, because the two guards refuse
    ///      opposite misconfigurations and need opposite fixes: raise the
    ///      dividend here, clear the reward config there. Both were
    ///      `InvalidConfig` when this file was written and neither is now. The
    ///      pairing is asserted rather than described - the two `expectRevert`s
    ///      below and in `test_R2` are different selectors, so folding them back
    ///      together turns one of these tests red.
    ///
    ///      Item 4 of the script's by-hand list still stands, because a named
    ///      error is only useful to a front end that reads it.
    function test_R3_theFreshRegistryStillRefusesADividendNobodyConfigured() public {
        bytes32 ts = _saltFor(D.portal, creatorAddr, true);
        (bytes32 hs,,) = harness.mineHookSalt(D.portal, creatorAddr, ts, TAX_BPS);

        V4HookedLaunchParams memory p = _params(TAX_BPS);
        p.dividendBps = 3_000;
        p.liquidityBps = 2_000;

        vm.prank(creatorAddr);
        vm.expectRevert(ArgusV4HookedPortal.DividendWithoutRewardTracker.selector);
        D.portal.launch(p, _meta(), ts, hs);

        // POSITIVE CONTROL: with the one transaction made, the same launch works.
        vm.prank(creatorAddr);
        D.launchConfig.setConfig(RewardConfig({mode: RewardMode.QUOTE, minimumShareBalance: 0}));
        vm.prank(creatorAddr);
        address token = D.portal.launch(p, _meta(), ts, hs);
        assertTrue(
            ArgusV4LaunchToken(token).rewardTracker() != address(0), "no tracker after a configured launch"
        );
    }

    /// @dev THE SCRIPT'S OWN SMOKE CHECK, SHOWN TO FIRE. It samples the deployer
    ///      and the treasury, which are the two addresses a handed-over registry
    ///      would most likely already carry. This test covers the DEPLOYER slot;
    ///      `test_R5` covers the other one, separately and for a reason.
    ///
    ///      🔴 AND ITS LIMIT, STATED: `ArgusV4LaunchConfig` has no enumeration, so
    ///      NOTHING can ask it how many creators it carries. This check cannot
    ///      prove population zero and the script does not say it does. The
    ///      guarantee is the absent environment variable; this is what notices if
    ///      one is ever added.
    function test_R4_theRegistryFreshnessCheckFires() public {
        DeployArgusV4Hooked.Deployed memory d = _deployed();

        // Pre-load the registry against the address the postflight will see as
        // `msg.sender` - this test contract, because it is what calls the harness.
        ArgusV4LaunchConfig(address(d.launchConfig)).setConfig(
            RewardConfig({mode: RewardMode.IN_KIND, minimumShareBalance: 1})
        );

        vm.expectRevert("the launch registry already carries a reward config: is it the hookless line's?");
        harness.postflight(d, _config());
    }

    /// @dev THE SECOND SLOT, PROVEN ON ITS OWN. `test_R4` pre-loads against
    ///      `msg.sender`, so it passes just as well against a loop that only ever
    ///      reads `sample[0]` - and that is not a hypothetical. The second slot
    ///      held `address(this)`, the script's own ephemeral address, which is the
    ///      one address a handed-over registry can never carry. It was a slot that
    ///      could not fire, for the entire life of that version, with a green test
    ///      beside it. `forge script` then refused to run the script at all for
    ///      reading its own address, which is how it was found: on live Arc, after
    ///      all seven contracts had constructed.
    ///
    ///      🔴 SO THIS TEST EXISTS TO MAKE SLOT 1 SPEAK. It loads the registry
    ///      against the TREASURY ONLY, leaving `msg.sender` clean, so the revert
    ///      below can come from nowhere else.
    function test_R5_theRegistryCheckAlsoSamplesTheTreasury() public {
        DeployArgusV4Hooked.Deployed memory d = _deployed();

        // THE CONTROL, and it is the half that makes the rest a measurement: the
        // same call on the same set passes right now. Without it, a `postflight`
        // that reverted for any of its other twenty-odd reasons would look like
        // this check firing.
        harness.postflight(d, _config());

        vm.prank(treasuryAddr);
        ArgusV4LaunchConfig(address(d.launchConfig)).setConfig(
            RewardConfig({mode: RewardMode.IN_KIND, minimumShareBalance: 1})
        );

        vm.expectRevert("the launch registry already carries a reward config: is it the hookless line's?");
        harness.postflight(d, _config());
    }
}

/*//////////////////////////////////////////////////////////////////////////
    H - THE THREE READERS OF `ArgusV4HookFlags.REQUIRED`

    They are deployed at different times and no single instrument sees all
    three, which is why they are asserted separately and why each is EXECUTED
    rather than read:

      ArgusV4TaxHook:239 / :380     the hook, per launch, CREATE2
      ArgusV4HookedLocker:310       the locker clone, at bindPosition
      ArgusV4HookedPortal:796/:1026 the Portal, once, at infrastructure deploy
//////////////////////////////////////////////////////////////////////////*/

contract DeployV4HookedThreeReadersTest is DeployV4HookedLaunchBase {
    function setUp() public {
        _standUp();
    }

    /// @dev READER 1, off a hook a real launch really CREATE2'd. `REQUIRED_FLAGS`
    ///      is what the hook CLAIMS it wanted; `hookFlags()` is what its DEPLOYED
    ///      ADDRESS actually carries. They are equal because the constructor
    ///      refuses otherwise - and asserting both is the point, because only the
    ///      second one is a measurement.
    function test_H1_readerOneTheDeployedHook() public {
        Launched memory L = _launch(TAX_BPS);
        assertEq(uint256(ArgusV4TaxHook(L.hook).REQUIRED_FLAGS()), 0x2044, "the hook claims another target");
        assertEq(uint256(ArgusV4TaxHook(L.hook).hookFlags()), 0x2044, "the hook's ADDRESS is off target");
        assertEq(
            uint160(uint256(uint160(L.hook))) & ArgusV4HookFlags.ALL_MASK,
            ArgusV4HookFlags.REQUIRED,
            "computed independently of the hook: off target"
        );
    }

    /// @dev READER 3, off the deployed Portal, both ways. Already asserted inside
    ///      the script's own postflight; asserted here too because a predicate
    ///      that only ever says yes is not a predicate, and this is the test that
    ///      would notice if the negative half stopped being reachable.
    function test_H2_readerThreeThePortalPredicateAnswersBothWays() public view {
        (bytes32 good,,) = harness.mineHookSalt(D.portal, creatorAddr, bytes32(0), TAX_BPS);
        (, uint160 goodMask, bool goodValid) = D.portal.predictHook(creatorAddr, bytes32(0), good, TAX_BPS, TAX_BPS);
        assertTrue(goodValid, "the Portal refuses a mined salt");
        assertEq(uint256(goodMask), 0x2044);

        uint256 refusals;
        for (uint256 i = 1; i <= 32; ++i) {
            (, uint160 m, bool v) = D.portal.predictHook(creatorAddr, bytes32(0), bytes32(i), TAX_BPS, TAX_BPS);
            if (!v) {
                assertTrue(m != ArgusV4HookFlags.REQUIRED, "the Portal refused an ON-TARGET address");
                refusals++;
            }
        }
        assertGt(refusals, 0, "the Portal accepted thirty-two unmined salts: it cannot refuse");
    }

    /// @dev READER 2, THE LOCKER, AND IT IS THE ONE THAT NEEDS A FIXTURE.
    ///
    ///      `bindPosition` orders the hook-mask check FIRST, before it reads the
    ///      position at all, which the contract's own comment says is deliberate
    ///      and "is also what makes it reachable by a test that does not have to
    ///      manufacture custody of an NFT to get to it". So: clone the
    ///      implementation THIS SCRIPT deployed, initialize it against a hook
    ///      address with the wrong low bits, and call `bindPosition`.
    function test_H3_readerTwoTheLockerRefusesAnOffTargetHook() public {
        address clone = Clones.clone(D.lockerImpl);
        address offTarget = address(0x1111111111111111111111111111111111112045);
        assertTrue(
            (uint160(offTarget) & ArgusV4HookFlags.ALL_MASK) != ArgusV4HookFlags.REQUIRED,
            "the control address is on target: the test measures nothing"
        );

        ArgusV4HookedLocker(clone).initialize(
            IV4PositionManager(posmConst),
            offTarget,
            D.splitterImpl,
            quoteConst
        );

        vm.expectRevert(
            abi.encodeWithSelector(
                ArgusV4HookedLocker.HookPermissionsRejected.selector,
                uint160(offTarget) & ArgusV4HookFlags.ALL_MASK
            )
        );
        ArgusV4HookedLocker(clone).bindPosition(1, address(0xBEEF));
    }

    /// @dev 🔴 THE POSITIVE CONTROL FOR H3, AND WITHOUT IT H3 PROVES NOTHING.
    ///
    ///      A gate that refuses everything is indistinguishable from a gate that
    ///      refuses correctly. This clone is initialized against an ON-TARGET hook
    ///      address and gets PAST the mask check - it fails at the NEXT check,
    ///      `NotPositionOwner`, which is exactly how far a caller with no NFT can
    ///      get. `ownerOf` is mocked rather than manufactured, so the test is
    ///      about the mask gate and not about custody.
    function test_H4_theLockersMaskGateIsPassableAndNotVacuous() public {
        address clone = Clones.clone(D.lockerImpl);
        address onTarget = address(0x1111111111111111111111111111111111112044);
        assertEq(
            uint160(onTarget) & ArgusV4HookFlags.ALL_MASK,
            ArgusV4HookFlags.REQUIRED,
            "the control address is off target"
        );

        ArgusV4HookedLocker(clone).initialize(
            IV4PositionManager(posmConst),
            onTarget,
            D.splitterImpl,
            quoteConst
        );

        vm.mockCall(
            posmConst,
            abi.encodeWithSignature("ownerOf(uint256)", uint256(1)),
            abi.encode(address(0))
        );
        vm.expectRevert(ArgusV4HookedLocker.NotPositionOwner.selector);
        ArgusV4HookedLocker(clone).bindPosition(1, address(0xBEEF));
    }

    /// @dev ALL THREE, ON ONE LINE, AGAINST THE NUMBER A HUMAN REVIEWED. This is
    ///      the assertion the brief asked for and it is worth exactly what its
    ///      three inputs are worth - which is why H1, H2, H3 and H4 execute each
    ///      reader separately first.
    function test_H5_allThreeReadersAgreeWithTheReviewedConstant() public {
        Launched memory L = _launch(TAX_BPS);

        uint256 fromScript = uint256(harness.hookFlagsRequired());
        uint256 fromLibrary = uint256(ArgusV4HookFlags.REQUIRED);
        uint256 fromHook = uint256(ArgusV4TaxHook(L.hook).REQUIRED_FLAGS());
        uint256 fromDeployedAddress = uint256(ArgusV4TaxHook(L.hook).hookFlags());

        assertEq(fromScript, 0x2044, "the reviewed literal moved");
        assertEq(fromLibrary, fromScript, "the library and the script disagree");
        assertEq(fromHook, fromScript, "the hook and the script disagree");
        assertEq(fromDeployedAddress, fromScript, "the deployed hook address and the script disagree");

        // The locker reads the SAME library constant, and the launch above is the
        // proof it agreed: `bindPosition` ran, and it would have reverted
        // `HookPermissionsRejected` on any other number.
        assertEq(
            ArgusV4HookedLocker(L.locker).positionId(),
            L.positionId,
            "the locker did not bind: its mask reader did not agree"
        );
    }
}

/*//////////////////////////////////////////////////////////////////////////
    F - PROVENANCE

    Arc cannot verify source. `DEPLOYED.md` records why: arc-scan verifies
    through Sourcify, and Sourcify lists Arc TESTNET and not mainnet. So the
    only provenance this deployment will ever have is what the deploy writes
    down, and these tests are what make the written record re-derivable.
//////////////////////////////////////////////////////////////////////////*/

contract DeployV4HookedProvenanceTest is DeployV4HookedForkBase {
    function setUp() public {
        _fork();
    }

    /// @dev THE PIN. The Portal carries the hook's creation code in its own
    ///      runtime, frozen at ITS compile time. This asserts the deployed
    ///      Portal's copy is byte-identical to the one the compiler gave this
    ///      run, and then shows the check is not vacuous by pointing it at a
    ///      Portal whose hook init code really is different.
    function test_F1_theDeployedPortalCarriesThisRepositorysHookCreationCode() public {
        DeployArgusV4Hooked.Deployed memory d = _deployed();
        harness.assertHookProvenance(d);

        // NEGATIVE CONTROL. The unchecked-hook harness is the same Portal with
        // `_hookInitCode` overridden, and nothing else changed.
        d.portal = ArgusV4HookedPortal(
            address(
                new ArgusV4HookedPortalUncheckedHookHarness(
                    IV4PoolManager(pmConst),
                    IV4PositionManagerPad(posmConst),
                    IV4StateView(svConst),
                    d.tokenImpl,
                    d.lockerImpl,
                    d.splitterImpl,
                    quoteConst,
                    treasuryAddr,
                    bpsConst,
                    devBuyConst,
                    0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
                )
            )
        );
        vm.expectRevert("the Portal's hook creation code is not this repository's ArgusV4TaxHook");
        harness.assertHookProvenance(d);
    }

    /// @dev 🔴 THE CROSS-LANGUAGE CHECK, AND IT IS THE ONE THAT RE-DERIVES THE
    ///      RECORDED INPUTS.
    ///
    ///      The script pins `solc 0.8.24`, `evm_version cancun` and
    ///      `optimizer runs 200` as constants that go into `DEPLOYED.md` as an
    ///      OUTPUT of the deploy. This reads them back out of the COMPILER'S OWN
    ///      METADATA in `out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json` - a
    ///      different artifact, produced by a different program - and requires
    ///      them to agree. A recompilation at different settings makes this red
    ///      before it makes a hook address wrong.
    ///
    ///      `fs_permissions` already grants read on `./out`; nothing here writes.
    function test_F2_theRecordedCompilerSettingsAreTheOnesTheArtifactWasBuiltWith() public view {
        string memory json = vm.readFile("out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json");

        string memory compiler = abi.decode(vm.parseJson(json, ".metadata.compiler.version"), (string));
        string memory evm = abi.decode(vm.parseJson(json, ".metadata.settings.evmVersion"), (string));
        bool optimizerOn = abi.decode(vm.parseJson(json, ".metadata.settings.optimizer.enabled"), (bool));
        uint256 runs = abi.decode(vm.parseJson(json, ".metadata.settings.optimizer.runs"), (uint256));

        // `compiler.version` carries a build suffix (`0.8.24+commit.<hash>`), so
        // the pinned version is required to be its PREFIX rather than its equal.
        // Compared as bytes, because Solidity has no `startsWith`.
        bytes memory want = bytes(harness.solcVersion());
        bytes memory got = bytes(compiler);
        assertGe(got.length, want.length, "the artifact reports a shorter compiler version than the pin");
        for (uint256 i; i < want.length; ++i) {
            assertEq(got[i], want[i], "the artifact was not built with the pinned solc");
        }

        assertEq(evm, harness.evmVersion(), "the artifact was not built at the pinned evm_version");
        assertTrue(optimizerOn, "the artifact was built with the optimizer OFF");
        assertEq(runs, harness.optimizerRuns(), "the artifact was not built at the pinned optimizer runs");
    }

    /// @dev THE THIRD SOURCE. The creation code the compiler handed this test,
    ///      the creation code on disk in the artifact, and the copy inside the
    ///      deployed Portal are three independently produced things, and all
    ///      three have to agree for the recorded hash to mean anything.
    ///
    ///      NOT COMPARED AGAINST A CHECKED-IN CONSTANT, DELIBERATELY. Creation
    ///      code carries the CBOR metadata trailer, which hashes every source in
    ///      the compilation unit - so a hardcoded hash would go red on any edit
    ///      to `ArgusV4TaxHook.sol` or anything it imports, including edits that
    ///      change nothing about the deployment. What is checked in is the
    ///      SETTINGS (`test_F2`); the HASH is an output the deploy writes down.
    function test_F3_threeIndependentSourcesAgreeOnTheHookCreationCode() public {
        string memory json = vm.readFile("out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json");
        bytes memory fromArtifact = abi.decode(vm.parseJson(json, ".bytecode.object"), (bytes));
        bytes memory fromCompiler = type(ArgusV4TaxHook).creationCode;

        assertEq(
            keccak256(fromArtifact),
            keccak256(fromCompiler),
            "the artifact on disk and the compiler disagree on the hook's creation code"
        );

        // And the third: the copy inside a freshly deployed Portal.
        DeployArgusV4Hooked.Deployed memory d = _deployed();
        address sp = d.portal.predictSplitter(address(this), bytes32(0));
        assertEq(
            d.portal.hookInitCodeHash(sp, 500, 500),
            keccak256(
                abi.encodePacked(
                    fromArtifact,
                    abi.encode(
                        pmConst,
                        address(d.portal),
                        sp,
                        d.portal.treasury(),
                        quoteConst,
                        d.portal.POOL_FEE(),
                        d.portal.TICK_SPACING(),
                        // Both legs. This is the THIRD independent source and it
                        // has to encode exactly what the other two do.
                        uint16(500),
                        uint16(500)
                    )
                )
            ),
            "the deployed Portal's hook init code is not the artifact's"
        );

        console2.log("hook creation code keccak256, for DEPLOYED.md:");
        console2.logBytes32(keccak256(fromCompiler));
    }
}
