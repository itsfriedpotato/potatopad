// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";

import {ArgusDividendTracker} from "../src/ArgusDividendTracker.sol";
import {ArgusFeeLocker} from "../src/ArgusFeeLocker.sol";
import {ArgusPortal} from "../src/ArgusPortal.sol";
import {ArgusTaxProcessor} from "../src/ArgusTaxProcessor.sol";
import {ArgusTaxToken} from "../src/ArgusTaxToken.sol";
import {INonfungiblePositionManager, IUniswapV3Factory} from "../src/interfaces/IUniswapV3.sol";
import {ArgusConstants} from "../src/types/ArgusTypes.sol";

/// @title DeployArgusInfra
/// @notice The one-time infrastructure deploy for the Argus launchpad: four clone
///         implementations and the {ArgusPortal} that mints from them.
///
/// @dev THIS IS THE PRODUCT'S DEPLOY PATH. `script/DeployArgus.s.sol` is the other
///      one, and they are two different artifacts with two different guarantee
///      sets:
///
///        - `DeployArgus` launches ONE token by hand. The LP position is minted to
///          the deploying EOA and is withdrawable at any time, `portal` on the
///          token is that same EOA, and there is no {ArgusFeeLocker} anywhere.
///        - This script deploys the Portal ONCE. Every token launched through
///          `ArgusPortal.launch()` afterwards mints its position straight into a
///          fresh locker clone that has no withdraw, no rescue and no sweep.
///
///      Run this one if you are launching the launchpad. Run it ONCE per chain:
///      the Portal is not upgradeable and has no owner, so a second Portal is a
///      second launchpad rather than a replacement, and tokens launched from the
///      first one keep pointing at the first one forever.
///
///      NOTHING HERE MOVES USDC OR ANY TOKEN. Five `new` expressions and two
///      factory view calls - one in {_preflight} and one the Portal's own
///      constructor makes; no `transferFrom`, no pool, no mint. So the `0xef`
///      precompile problem that forces `ARK_SKIP_LP_MINT=true` on `DeployArgus`
///      does not exist on this script, and it can simulate and broadcast in one
///      go.
///
///      THE SAME IS TRUE OF A LAUNCH, WITH ONE EXCEPTION, and it was measured
///      rather than argued - see {ArgusPortalPrecompileProbe} in
///      `test/fork/DeployArgusInfraScript.t.sol`, which forks Arc with the
///      precompile LEFT RAW. `ArgusPortal.launch()` with no dev buy SUCCEEDS
///      there: the curve mint is single-sided, so the position manager has no
///      quote to pull and no USDC mutating path is reached. `launch()` WITH a
///      dev buy FAILS there, because the swap callback pays the pool in USDC.
///      So a Portal launch broadcasts through `forge` like any other
///      transaction, and only a dev buy has to go straight at the node.
///
///      Rehearse with the fork test rather than with anvil. NOT because anvil
///      cannot run this script: it can, and by the paragraph above there is
///      nothing here for the precompile to break. Because the fork test also
///      LAUNCHES a token through the Portal it just built, which is the part
///      worth rehearsing, and a dev buy inside that launch is the one step
///      anvil cannot execute:
///
///        forge test --match-path 'test/fork/DeployArgusInfraScript.t.sol' -vv
///
///      Then broadcast:
///
///        forge script script/DeployArgusInfra.s.sol --rpc-url $ARC_RPC_URL \
///          --broadcast --private-key $ARK_DEPLOYER_KEY
///
///      CONFIG COMES FROM ENV AND HAS NO DEFAULTS. `DeployArgus` reads its config
///      through `vm.envOr` with test defaults, so an omitted variable there does
///      not fail, it silently launches a different token. Every value this script
///      hands the constructor is permanent, so `vm.envAddress` / `vm.envUint` are
///      used bare: a missing variable reverts and names itself.
contract DeployArgusInfra is Script {
    /// @dev Arc mainnet. Hardcoded rather than read from env for the same reason
    ///      `DeployArgus` hardcodes it: this script publishes a permanent public
    ///      contract, so pointing it at the wrong chain by typo is not an
    ///      acceptable failure mode. A fork reports the forked chain's id, so a
    ///      rehearsal satisfies the check for free.
    uint256 internal constant ARC_CHAIN_ID = 5042;

    /// @dev Also hardcoded, and deliberately NOT env-driven even though they are
    ///      constructor arguments. Both are Uniswap deployments that exist at one
    ///      address on this chain and nowhere else; there is no correct value to
    ///      choose, only a correct value to copy. The Portal's constructor
    ///      independently verifies the factory by reading its 1% tick spacing,
    ///      so a wrong factory fails at deployment rather than at the first
    ///      launch.
    address internal constant V3_FACTORY = 0xf0db7b58379503491d857dB50AC9ece64c653918;
    address internal constant NPM = 0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377;

    uint24 internal constant FEE_1PCT = 10_000;
    int24 internal constant SPACING_1PCT = 200;

    /// @dev A HAND COPY of `ArgusPortal.MAX_ARK_FEE_BPS`, which is `private` and so
    ///      cannot be read from here. It is checked again by the constructor, so
    ///      the consequence of drift is a confusing failure at the `new`, never a
    ///      Portal deployed above the ceiling. If you change it there, change it
    ///      here; the compiler will not tell you.
    uint256 internal constant MAX_ARK_FEE_BPS = 1_000;

    /// @dev Floor on the deployer's balance, in native 18dp wei. Arc's native
    ///      asset IS USDC, so 1e18 wei reads as $1.
    ///
    ///      MEASURED, and the intuition it replaces was wrong in the direction
    ///      that costs money. "Five deploys and no pool creation, so cheaper
    ///      than `DeployArgus`" is false: a dry run of this script against Arc
    ///      reports 13,371,640 gas across its five transactions, with
    ///      `ArgusPortal` alone at 4,593,436 - about what `createPool` costs -
    ///      against the 11,000,175 the audit clocked for the whole fifteen-
    ///      transaction `DeployArgus` sequence. A Portal is simply a large
    ///      contract. forge priced that same run at 60 gwei and asked for
    ///      0.802e18, so 1e18 was a prediction with 25% of margin on top, not a
    ///      floor.
    ///
    ///      3e18 because the failure this guards is asymmetric: preflight
    ///      passes, three implementations deploy, the fourth runs out of gas
    ///      money, and the operator is left holding orphans and no Portal. $3 is
    ///      not a real constraint on anyone deploying a launchpad.
    uint256 internal constant MIN_DEPLOYER_BALANCE = 3e18;

    /// @dev The four values that are frozen into the Portal at construction.
    ///      There is no setter for any of them, on the Portal or anywhere else:
    ///      changing one means deploying a new Portal, which leaves every token
    ///      the old one launched pointing at the old one.
    struct Config {
        address treasury;
        uint16 argusFeeBps;
        uint16 lockerTreasuryBps;
        uint16 devBuyMaxBps;
    }

    struct Deployed {
        address tokenImpl;
        address processorImpl;
        address trackerImpl;
        address lockerImpl;
        ArgusPortal portal;
    }

    function run() external {
        Config memory c = _readConfig();
        _preflight(c);

        vm.startBroadcast();
        Deployed memory d = _deploy(c);
        vm.stopBroadcast();

        _report(d);
    }

    /*//////////////////////////////////////////////////////////////
                                  CONFIG
    //////////////////////////////////////////////////////////////*/

    /// @dev `ARK_PORTAL_`-prefixed and not sharing a single name with
    ///      `DeployArgus`. That script already reads `ARK_TREASURY` and
    ///      `ARK_FEE_BPS`, forge auto-loads `.env`, and an operator who has
    ///      configured a token launch would otherwise have that configuration
    ///      silently supplied to a set of forever-immutables belonging to a
    ///      different contract.
    function _readConfig() internal view returns (Config memory c) {
        c.treasury = vm.envAddress("ARK_PORTAL_TREASURY");
        c.argusFeeBps = _bps("ARK_PORTAL_FEE_BPS", MAX_ARK_FEE_BPS);
        c.lockerTreasuryBps = _bps("ARK_PORTAL_LOCKER_TREASURY_BPS", ArgusConstants.BPS);
        c.devBuyMaxBps = _bps("ARK_PORTAL_DEV_BUY_MAX_BPS", ArgusConstants.BPS);
    }

    function _bps(string memory key, uint256 max) internal view returns (uint16) {
        return _checkBps(key, vm.envUint(key), max);
    }

    /// @dev Bound the value, THEN narrow it. The order is the whole point and the
    ///      bound is doing two jobs.
    ///
    ///      `vm.envUint` returns a uint256 and the constructor takes uint16, so
    ///      an unchecked cast truncates modulo 65536 in silence. That is not a
    ///      theoretical hazard for one of these three:
    ///      `ARK_PORTAL_LOCKER_TREASURY_BPS=65536` casts to 0, and the
    ///      constructor's own guard is `> BPS`, which 0 passes. The Portal would
    ///      deploy with the treasury taking 0% of the LP fee stream forever, and
    ///      nothing would have complained. Since every `max` passed here is at
    ///      most 10000, checking the semantic bound before the cast is also the
    ///      truncation guard.
    ///
    ///      Split from {_bps} so a test can reach it WITHOUT `vm.setEnv`. Process
    ///      environment is shared by every suite forge runs concurrently, so an
    ///      env-driven test of this rule passes alone and fails at random in the
    ///      full suite. It did.
    function _checkBps(string memory key, uint256 raw, uint256 max) internal pure returns (uint16) {
        require(raw <= max, string.concat(key, " is above its maximum of ", vm.toString(max)));
        // casting to 'uint16' is safe because `raw <= max` was just checked and
        // every `max` this is called with is at most 10000. That require IS the
        // truncation guard; deleting it makes this cast unsound.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint16(raw);
    }

    /*//////////////////////////////////////////////////////////////
                                PREFLIGHT
    //////////////////////////////////////////////////////////////*/

    /// @dev Everything checkable without spending gas, checked before spending
    ///      any. Several of these are duplicated inside the Portal's constructor
    ///      on purpose: a failure here costs nothing, and the same failure inside
    ///      `vm.startBroadcast` has already deployed four implementations.
    function _preflight(Config memory c) internal view {
        require(block.chainid == ARC_CHAIN_ID, "wrong chain: expected Arc 5042");
        require(V3_FACTORY.code.length > 0, "no v3 factory at the pinned address");
        require(NPM.code.length > 0, "no position manager at the pinned address");

        require(
            IUniswapV3Factory(V3_FACTORY).feeAmountTickSpacing(FEE_1PCT) == SPACING_1PCT,
            "1% tier is not spacing 200: wrong factory?"
        );

        // The constructor rejects a zero treasury too. Named here because
        // `ZeroAddress` out of that constructor does not say WHICH address, and
        // seven of its ten arguments are addresses.
        require(c.treasury != address(0), "ARK_PORTAL_TREASURY is the zero address");

        // Zero would mean no dev buy is ever possible, which the constructor
        // reads as a misconfiguration rather than a policy. 10000 is the value
        // that disables the cap.
        require(c.devBuyMaxBps != 0, "ARK_PORTAL_DEV_BUY_MAX_BPS is zero: use 10000 to disable the cap");

        require(msg.sender.balance >= MIN_DEPLOYER_BALANCE, "deployer underfunded for gas");
    }

    /*//////////////////////////////////////////////////////////////
                                 DEPLOY
    //////////////////////////////////////////////////////////////*/

    /// @dev Four implementations, then the Portal that clones them.
    ///
    ///      The implementations are deployed fresh rather than read from env,
    ///      and that is a choice against a reuse path rather than an omission.
    ///      They hold no state worth keeping - every clone keeps its config in
    ///      storage, which is exactly why the implementations have no immutables
    ///      - so reusing them saves only gas, while a half-supplied "reuse three,
    ///      deploy one" env surface is a straightforward way to wire a Portal to
    ///      an implementation nobody looked at.
    ///
    ///      The implementations themselves are never initialized, and the claim
    ///      that used to stand here - that a stranger may initialize them and it
    ///      "changes nothing" - was too wide. Audit finding L-4, 2026-09-03.
    ///
    ///      What is true unconditionally is the LAUNCH half: a clone gets its own
    ///      storage and the Portal only ever `delegatecall`s the implementation,
    ///      so no launch reads implementation storage and no launch is affected
    ///      by who owns it. What was NOT true is that the implementation address
    ///      itself is inert, and the fix is that ALL FOUR now lock themselves in
    ///      a constructor.
    ///
    ///      The processor is why the wide claim was wrong: its `initialize`
    ///      writes the `token` pointer that `uniswapV3SwapCallback` authorises
    ///      callers against, so a stranger who claimed it could name their own
    ///      contract the pool and take any native that had landed there - and on
    ///      Arc native IS USDC.
    ///
    ///      {ArgusDividendTracker} was locked last, and the order is worth
    ///      recording rather than tidying away. Nobody could show a fund path
    ///      off a claimed tracker: its payouts are bounded by the deposits the
    ///      claimer made themselves and cannot reach a stray balance, which
    ///      `test_lockedTrackerImplementationKeepsStrayNative` still measures
    ///      rather than assumes. But that is a property of `_deposit`'s current
    ///      shape, not a structural guarantee, and resting on it means every
    ///      future edit to that function silently carries this argument. A
    ///      constructor does not.
    function _deploy(Config memory c) internal returns (Deployed memory d) {
        d.tokenImpl = address(new ArgusTaxToken());
        d.processorImpl = address(new ArgusTaxProcessor());
        d.trackerImpl = address(new ArgusDividendTracker());
        d.lockerImpl = address(new ArgusFeeLocker());

        d.portal = new ArgusPortal(
            IUniswapV3Factory(V3_FACTORY),
            INonfungiblePositionManager(NPM),
            d.tokenImpl,
            d.processorImpl,
            d.trackerImpl,
            d.lockerImpl,
            c.treasury,
            c.argusFeeBps,
            c.lockerTreasuryBps,
            c.devBuyMaxBps
        );
    }

    /*//////////////////////////////////////////////////////////////
                                 REPORT
    //////////////////////////////////////////////////////////////*/

    /// @dev Prints every one of the Portal's ten constructor arguments, read back
    ///      off the deployed contract rather than echoed from the inputs, so the
    ///      output is evidence of what was deployed rather than a restatement of
    ///      what was asked for. That is also why `Config` is not a parameter
    ///      here: there is nothing in it this function should trust.
    function _report(Deployed memory d) internal view {
        ArgusPortal p = d.portal;

        console2.log("");
        console2.log("=== The Argus: launchpad infrastructure deployed ===");
        console2.log("chain             ", block.chainid);
        console2.log("deployer          ", msg.sender);
        console2.log("");
        console2.log("-- the Portal's ten immutables, read back off chain --");
        console2.log("v3Factory         ", address(p.v3Factory()));
        console2.log("positionManager   ", address(p.positionManager()));
        console2.log("tokenImpl         ", p.tokenImpl());
        console2.log("processorImpl     ", p.processorImpl());
        console2.log("trackerImpl       ", p.trackerImpl());
        console2.log("feeLockerImpl     ", p.feeLockerImpl());
        console2.log("treasury          ", p.treasury());
        console2.log("argusFeeBps         ", uint256(p.argusFeeBps()));
        console2.log("lockerTreasuryBps ", uint256(p.lockerTreasuryBps()));
        console2.log("devBuyMaxBps      ", uint256(p.devBuyMaxBps()));
        console2.log("");
        console2.log("ALL TEN ARE IMMUTABLE AND HAVE NO SETTER. The Portal has no owner, no");
        console2.log("pause and no upgrade path. Correcting any one of them means deploying a");
        console2.log("second Portal, and tokens launched by this one keep pointing at this one.");
        console2.log("");
        console2.log("What each of the four you chose fixes forever:");
        console2.log("  treasury          receives the tax protocol fee AND the locker's LP-fee share");
        console2.log("  argusFeeBps         protocol cut of the TAX stream, out of 10000");
        console2.log("  lockerTreasuryBps protocol cut of the LP FEE quote side; the creator takes the rest");
        console2.log("  devBuyMaxBps      ceiling on one launch's dev buy; 10000 disables the cap");
        console2.log("");

        // Not console2.log(string, address): that inserts a space around the
        // separator, so the line cannot be pasted.
        console2.log("-- paste into .env --");
        console2.log(string.concat("ARK_PORTAL=", vm.toString(address(p))));
        console2.log(string.concat("ARK_TOKEN_IMPL=", vm.toString(d.tokenImpl)));
        console2.log(string.concat("ARK_PROCESSOR_IMPL=", vm.toString(d.processorImpl)));
        console2.log(string.concat("ARK_TRACKER_IMPL=", vm.toString(d.trackerImpl)));
        console2.log(string.concat("ARK_LOCKER_IMPL=", vm.toString(d.lockerImpl)));
        console2.log("");

        console2.log("-- what this script CANNOT check, and you must --");
        console2.log("1. That the treasury can receive on a 30,000 gas stipend. The processor");
        console2.log("   pays it on that budget and PARKS the payout if it reverts, leaving a");
        console2.log("   permanent claim() chore. The locker pays on 100,000, so the same");
        console2.log("   address can behave differently on the two revenue streams. Measure it.");
        console2.log("2. That the treasury is not on Arc's blocklist.");
        console2.log("3. That a keeper is actually RUNNING against what you launch. The");
        console2.log("   economics are permissionless-crank by design: swapBack(), dispatch(),");
        console2.log("   collect() and distributeDividend() happen only because something");
        console2.log("   sends them. Until something does, tax accrues as tokens inside the");
        console2.log("   token and LP fees accrue inside the position. Nothing is lost and");
        console2.log("   nothing is paid, and from outside it looks like a plain token.");
        console2.log("4. That the treasury address above is the one you meant. Read it again.");
    }
}
