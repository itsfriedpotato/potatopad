// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";

import {ArgusV4HookedLocker} from "../src/ArgusV4HookedLocker.sol";
// Imported for ONE line: the negative identity check in {_assertSplitter}. It is
// the contract Portal #6 must NOT be wired to, and naming it is the only way to
// refuse it by name rather than by "not the right hash".
import {ArgusV4HookedSplitter} from "../src/ArgusV4HookedSplitter.sol";
import {ArgusV4HookedSplitter6} from "../src/ArgusV4HookedSplitter6.sol";
import {ArgusV4LaunchConfig, RewardMode} from "../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken6} from "../src/ArgusV4LaunchToken6.sol";
import {ArgusV4Portal6} from "../src/ArgusV4Portal6.sol";
import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../src/ArgusV4Portal.sol";
import {ArgusV4RewardTracker6} from "../src/ArgusV4RewardTracker6.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "../src/ArgusV4TaxHook.sol";
import {ArgusUnits} from "../src/libraries/ArgusUnits.sol";
// 🔴 BOTH LINKED LIBRARIES, AND NEITHER IS DECORATION. Each is reached from
// `ArgusV4Portal6` by DELEGATECALL (Curve at 3 sites, DevBuyERC20 at 2) and
// each has an identity guard in {_preflight}, same as Portal #5's P13/P13b.
import {ArgusV4Curve} from "../src/libraries/ArgusV4Curve.sol";
import {ArgusV4DevBuyERC20} from "../src/libraries/ArgusV4DevBuyERC20.sol";

/// @dev The four permanent values Portal #6 must share with Portal #5, asked of
///      #5 itself. Hand-declared rather than importing `ArgusV4HookedPortal`,
///      which would pull a second Portal's bytecode into this script for five
///      getters.
interface IArgusV4HookedPortal5Values {
    function admin() external view returns (address);
    function treasury() external view returns (address);
    function treasuryBps() external view returns (uint16);
    function devBuyMaxBps() external view returns (uint16);
    function lockerImpl() external view returns (address);
}

/// @title DeployPortal6
/// @notice The one-time deploy for Argus Portal #6, `ArgusV4Portal6`: the
///         hooked v4 line with a governed, per-launch quote allowlist.
///
/// @dev THIS IS `DeployArgusV4Hooked.s.sol` (Portal #5's script) RE-AIMED, NOT
///      REWRITTEN. Read that file first: the preflight / broadcast / postflight
///      shape, the read-back-never-echo rule, the `--libraries` refusal, the
///      hook provenance and predicate checks and the report are its, and the
///      reasons it gives for each are not repeated here. What follows is only
///      what Portal #6 changes.
///
///      ------------------------------------------------------------------
///      WHAT THIS RUN PUTS ON CHAIN, AND WHAT IT DELIBERATELY DOES NOT
///      ------------------------------------------------------------------
///        ArgusV4DevBuyERC20      NEW, CREATE2 by forge's linker (no code yet)
///        ArgusV4LaunchConfig     NEW - see {_assertOwnRegistry}
///        ArgusV4LaunchToken6     NEW - its constructor creates the
///                                ArgusV4RewardTracker6 it clones, so the
///                                tracker is permanent without being a
///                                transaction of this script
///        ArgusV4HookedSplitter6  NEW
///        ArgusV4Portal6          NEW - its constructor CREATEs its own hook
///                                code store; there is no store to deploy here
///
///        ArgusV4HookedLocker     REUSED, Portal #5's at {REUSED_LOCKER_IMPL}
///        ArgusV4Curve            LINKED to the copy already on chain
///
///      ------------------------------------------------------------------
///      🔴 THE LOCKER IS REUSED AND THE REGISTRY IS NOT, AND THE REASON IS
///         PERMANENCE, NOT BYTES
///      ------------------------------------------------------------------
///      Both candidates are byte-identical to this tree - measured against
///      the chain before this file was written, and asserted again below
///      before any gas is spent. They differ in how permanent the choice is:
///
///        `lockerImpl` is a SETTABLE POINTER on Portal #6 (admin + timelock).
///        Reusing #5's is reversible, the implementation is locked by its own
///        constructor, and every per-launch value reaches a clone through
///        `initialize`. Nothing about it is Portal-specific. Reused.
///
///        `launchConfig` is an IMMUTABLE on the token implementation, which is
///        an IMMUTABLE on the Portal: the least reversible pointer in the set.
///        #5's registry carries ZERO configs (no `ConfigSet` log since it was
///        deployed, read 2026-09-10), so sharing it would import nothing - and
///        would gain nothing either, while binding this Portal to it forever.
///        And the meaning of its one interesting value moved: on #5
///        `RewardMode.QUOTE` meant USDC, because #5 pinned its quote; here it
///        means "this launch's admitted quote". A shared registry would read a
///        config written under the old meaning with the new one. Fresh.
///
///      ------------------------------------------------------------------
///      🔴 THE SPLITTER IS THE ONE WIRING THE PORTAL CANNOT CHECK
///      ------------------------------------------------------------------
///      `ArgusV4Portal6`'s constructor accepts any `splitterImpl` with code.
///      Portal #5's `ArgusV4HookedSplitter` has code, has the same
///      `initialize` shape, and pays the quote leg with a native
///      `call{value}` - correct for Arc USDC only. Wired here, a non-USDC
///      launch would open, dev-buy and trade correctly and its payouts would
///      NOT be fund-safe. {_assertSplitter} refuses it by name, then requires
///      the Splitter6 runtime exactly.
///
///      ------------------------------------------------------------------
///      THE PERMANENT VALUES ARE ENTERED THREE TIMES
///      ------------------------------------------------------------------
///      `.env` (the same four `ARGUS_V4_HOOKED_*` names Portal #5 read, because
///      the values are meant to be identical), the `INTENDED_*` constants
///      below, and live Portal #5. All three must agree or the preflight
///      refuses. The treasury ADDRESS gains the second source it never had on
///      #5 - {INTENDED_TREASURY} - because this time the intended value is
///      known before the run: it is #5's.
///
///      ------------------------------------------------------------------
///      HOW TO RUN IT
///      ------------------------------------------------------------------
///      `deploy-portal6.bat` runs the steps in order (freeze, build, simulate,
///      broadcast). By hand, simulate first - nothing is sent:
///
///        forge script script/DeployPortal6.s.sol --rpc-url arc --sender <deployer>
///
///      and after a broadcast, re-assert everything against the chain,
///      read-only, as often as wanted:
///
///        forge script script/DeployPortal6.s.sol --rpc-url arc --sig "verify(address)" <portal>
contract DeployPortal6 is Script {
    /*//////////////////////////////////////////////////////////////
                       THE CHAIN AND THE v4 STACK
    //////////////////////////////////////////////////////////////*/

    uint256 internal constant ARC_CHAIN_ID = 5042;

    /// @dev Same four as Portal #5's script, and the same cross-links are
    ///      checked in {_preflight} (P6, P7).
    address internal constant POOL_MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address internal constant POSITION_MANAGER = 0x6049c9a0e26405C0985f9E3685C87d0aE917f82B;
    address internal constant STATE_VIEW = 0xF3334192D15450CdD385c8B70e03f9A6bD9E673b;

    /// @dev The DEFAULT quote, not the only one. Approved by the Portal's own
    ///      constructor and not revocable; every other quote is a Safe
    ///      transaction after the deploy.
    address internal constant DEFAULT_QUOTE = ArgusUnits.USDC;
    uint8 internal constant QUOTE_DECIMALS = 6;

    /*//////////////////////////////////////////////////////////////
                              PORTAL #5
    //////////////////////////////////////////////////////////////*/

    /// @dev Live since block 20,081,606. The source of the "same as #5" values
    ///      and of the reused locker.
    address internal constant PORTAL5 = 0x07a688a001f416cC433c68Ff56Aa26bC5131Cc6E;

    /// @notice Portal #5's locker implementation, cloned by Portal #6 too.
    /// @dev Byte-identical to this tree's `ArgusV4HookedLocker` (7,745 bytes,
    ///      `0xab742b1d...`). {_assertReusedLocker} proves it again before any
    ///      gas is spent, so a wrong constant here is a refused run, never a
    ///      miswired Portal.
    address internal constant REUSED_LOCKER_IMPL = 0xb2eD8112Db1bc11F7e7AB7969C2a9d1f819Cfc6A;

    /// @dev Portal #5's native-paying splitter. Named only so {_assertSplitter}
    ///      can refuse it by address as well as by code.
    address internal constant PORTAL5_SPLITTER_IMPL = 0x05e9a405657D5Ec4EAE423170cdf7f07aD7844df;

    /// @dev Portal #5's registry. Named only so {_assertOwnRegistry} can refuse
    ///      it: this line deploys its own.
    address internal constant PORTAL5_LAUNCH_CONFIG = 0x71555a0674529A2BF7288193047Aa1E06D267157;

    /*//////////////////////////////////////////////////////////////
                          THE HOOK AND THE BUILD
    //////////////////////////////////////////////////////////////*/

    /// @notice `0x2044`, BEFORE_INITIALIZE | AFTER_SWAP | AFTER_SWAP_RETURNS_DELTA.
    uint160 internal constant HOOK_FLAGS_REQUIRED = 0x2044;

    /// @dev Any legal tax works for the provenance and predicate probes. 500 is
    ///      what `test/fork/Portal6Fork.t.sol` launches at.
    uint16 internal constant HOOK_PROBE_TAX_BPS = 500;

    /// @notice `keccak256(type(ArgusV4TaxHook).creationCode)`, the hook every
    ///         token from this Portal will ever get.
    ///
    /// @dev 🔴 PINNED, BECAUSE PORTAL #6 WAS REVIEWED AS CARRYING THE SAME HOOK
    ///      AS PORTALS #4 AND #5. 6,078 bytes. `DEPLOYED.md` records this exact
    ///      value for #4 (read back off its runtime) and `freeze-portal5.json`
    ///      records it for #5. A hook edit, a moved import or a `--libraries`
    ///      build all move it, and each of those is a new hook line that has to
    ///      be reviewed as one - so the run stops here rather than printing a
    ///      new hash for somebody to eyeball against an old one.
    bytes32 internal constant EXPECTED_HOOK_CREATION_KECCAK =
        0x20806181287d15cdaffed9d21305db8ee98fdcbfe3c8bb252884e912d3db85ae;

    string internal constant SOLC_VERSION = "0.8.24";
    string internal constant EVM_VERSION = "cancun";
    uint256 internal constant OPTIMIZER_RUNS = 200;

    /// @dev Read by {_refuseLinkedLibraryOverride}. In `fs_permissions` already.
    string internal constant HOOK_ARTIFACT = "out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json";
    string internal constant EMPTY_LIBRARY_MAP = "\"libraries\":{}";

    /*//////////////////////////////////////////////////////////////
                                 BOUNDS
    //////////////////////////////////////////////////////////////*/

    /// @dev 18dp native wei; on Arc 1e18 is $1. Measured need is about 0.6
    ///      USDC at 40 gwei, so 3 is a wide margin against five orphans.
    uint256 internal constant MIN_DEPLOYER_BALANCE = 3e18;

    uint256 internal constant TREASURY_BPS_CEILING = 3_000;
    uint256 internal constant DEV_BUY_MAX_BPS_CEILING = 10_000;

    /*//////////////////////////////////////////////////////////////
          🔴 THE REVIEWED VALUES - EACH ALSO ENTERED IN .env AND
                     ALSO READ OFF LIVE PORTAL #5
    //////////////////////////////////////////////////////////////*/
    //
    // `tools/v4-hooked-deploy/freeze-tree.mjs --line portal6` reads these
    // `INTENDED_*` declarations out of this file by regex and refuses the freeze
    // (G10) when `.env` disagrees, before a build. Keep each on one line.

    /// @notice The protocol's share of both revenue streams, 10%. Exact value,
    ///         not a range: `DEPLOY_V4.md` §2.1.
    uint16 internal constant INTENDED_TREASURY_BPS = 1_000;

    /// @notice 10000: the dev-buy supply cap is OFF, as on Portal #5.
    ///         `DEV_BUY_MAX_TICK_MOVE` (4.00x of price travel) still bounds it.
    uint16 internal constant INTENDED_DEV_BUY_MAX_BPS = 10_000;

    /// @notice Where the treasury share goes. Immutable, no setter.
    address internal constant INTENDED_TREASURY = 0x934DEA9Ab179De155db10519aA89a8C418C50705;

    /// @notice The pointer admin: the 2-of-3 Safe that is Portal #5's admin.
    ///         Immutable, no transfer, no renounce.
    address internal constant INTENDED_ADMIN = 0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB;

    /// @notice Not a constructor argument - the Portal writes its own
    ///         `INITIAL_TIMELOCK_DELAY`. Compared here against a number in a
    ///         reviewed file. A RATCHET: this is the lowest it can ever be.
    uint32 internal constant INTENDED_TIMELOCK_DELAY = 4 hours;

    /// @dev Two constants the Portal publishes and the site and keeper decode
    ///      by. Checked so a Portal built from a tree where either moved cannot
    ///      be deployed by this script without somebody editing this line.
    uint16 internal constant INTENDED_MAX_TAX_BPS = 1_000;
    uint8 internal constant INTENDED_LAUNCH_STRUCT_WORDS = 11;

    /*//////////////////////////////////////////////////////////////
                                 CONFIG
    //////////////////////////////////////////////////////////////*/

    /// @dev The two `uint16`s are in the constructor's order; they transpose
    ///      silently, see Portal #5's script header.
    struct Config {
        address treasury;
        uint16 treasuryBps;
        uint16 devBuyMaxBps;
        address admin;
    }

    struct Deployed {
        ArgusV4LaunchConfig launchConfig;
        address trackerImpl;
        address tokenImpl;
        address lockerImpl;
        address splitterImpl;
        ArgusV4Portal6 portal;
    }

    function run() external {
        Config memory c = _readConfig();
        _preflight(c);

        vm.startBroadcast();
        Deployed memory d = _deploy(c);
        vm.stopBroadcast();

        // Read after the broadcast block: a contract-created address, asked of
        // the contract that created it rather than predicted.
        d.trackerImpl = ArgusV4LaunchToken6(d.tokenImpl).trackerImpl();

        _postflight(d, c);
        _report(d);
    }

    /// @notice Re-assert a DEPLOYED Portal #6 against this tree and the reviewed
    ///         values. Read-only; sends nothing.
    ///
    /// @dev Everything {_postflight} checks except the registry-population
    ///      sample, which is a deploy-time smoke check and goes stale the first
    ///      time the deployer or the treasury writes a config. The assertions
    ///      that compare the Portal against "what this script deployed" become
    ///      tautologies here, because `Deployed` is read off the Portal; the
    ///      identity, value and provenance checks are the ones that mean
    ///      something, and they are all of the rest.
    ///
    ///      Also the negative control for {_assertSplitter}: point it at a
    ///      Portal #6 wired to #5's splitter and it refuses by name.
    function verify(ArgusV4Portal6 p) external view {
        Config memory c = _readConfig();
        require(address(p).code.length > 0, "no code at the Portal address given to verify()");

        Deployed memory d;
        d.portal = p;
        d.tokenImpl = p.tokenImpl();
        d.lockerImpl = p.lockerImpl();
        d.splitterImpl = p.splitterImpl();
        d.launchConfig = ArgusV4LaunchToken6(d.tokenImpl).launchConfig();
        d.trackerImpl = ArgusV4LaunchToken6(d.tokenImpl).trackerImpl();

        _assertDevBuyLibrary(address(ArgusV4DevBuyERC20));
        _assertCurveLibrary(address(ArgusV4Curve));
        _assertPortalArguments(d, c);
        _assertSplitter(d);
        _assertTokenImplementation(d);
        _assertImplementations(d);
        _assertHookProvenance(d);
        _assertHookPredicate(d);

        console2.log("");
        console2.log("=== Argus Portal #6: VERIFIED against chain, read-only ===");
        console2.log("chain             ", block.chainid);
        console2.log("block             ", block.number);
        _reportAddresses(d);
        _reportImmutables(d);
        _reportLinkedLibraries();
    }

    /*//////////////////////////////////////////////////////////////
                                  CONFIG
    //////////////////////////////////////////////////////////////*/

    /// @dev Portal #5's four names, deliberately. Portal #5's script gave each
    ///      product its own prefix so one line's `.env` could not be supplied to
    ///      another line's immutables by accident. Here the values are MEANT to
    ///      be #5's, and {_preflight} proves they still are - against the
    ///      constants and against #5 - so a shared name cannot carry a wrong
    ///      value through.
    ///
    ///      Bare `vm.envAddress` / `vm.envUint`: a missing permanent value
    ///      reverts naming itself.
    function _readConfig() internal view returns (Config memory c) {
        c.treasury = vm.envAddress("ARGUS_V4_HOOKED_TREASURY");
        c.treasuryBps = _checkBps(
            "ARGUS_V4_HOOKED_TREASURY_BPS", vm.envUint("ARGUS_V4_HOOKED_TREASURY_BPS"), TREASURY_BPS_CEILING
        );
        c.devBuyMaxBps = _checkBps(
            "ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS",
            vm.envUint("ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS"),
            DEV_BUY_MAX_BPS_CEILING
        );
        c.admin = vm.envAddress("ARGUS_V4_HOOKED_ADMIN");
    }

    /// @dev Bound, THEN narrow: `65537` truncates to `1`, which the constructor
    ///      would accept.
    function _checkBps(string memory key, uint256 raw, uint256 max) internal pure returns (uint16) {
        require(raw <= max, string.concat(key, " is above its maximum of ", vm.toString(max)));
        // casting to 'uint16' is safe because `raw <= max` was just checked and
        // every `max` this is called with is at most 10000.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint16(raw);
    }

    /*//////////////////////////////////////////////////////////////
                               PREFLIGHT
    //////////////////////////////////////////////////////////////*/

    /// @dev Before `vm.startBroadcast`, so a refusal here costs nothing.
    ///      Linked libraries are the exception to "nothing exists yet": forge
    ///      deploys them before `run()` starts, which is why P14 can inspect
    ///      the code at `address(ArgusV4DevBuyERC20)` here.
    function _preflight(Config memory c) internal view {
        // -- P0. The build was not handed a `--libraries` map.
        _refuseLinkedLibraryOverride();

        // -- P1.
        require(block.chainid == ARC_CHAIN_ID, "wrong chain: expected Arc 5042");

        // -- P2 to P5.
        require(POOL_MANAGER.code.length > 0, "no v4 PoolManager at the pinned address");
        require(POSITION_MANAGER.code.length > 0, "no v4 PositionManager at the pinned address");
        require(STATE_VIEW.code.length > 0, "no v4 StateView at the pinned address");
        require(DEFAULT_QUOTE.code.length > 0, "no quote asset at the pinned address");

        // -- P6, P7. The four addresses are one deployment.
        require(
            IV4StateView(STATE_VIEW).poolManager() == POOL_MANAGER,
            "StateView names a different PoolManager: wrong venue?"
        );
        require(
            _poolManagerOf(POSITION_MANAGER) == POOL_MANAGER,
            "PositionManager names a different PoolManager: wrong venue?"
        );

        // -- P8.
        require(msg.sender.balance >= MIN_DEPLOYER_BALANCE, "deployer underfunded for gas");

        // -- P9. .env against the reviewed constants, one `require` each so a
        //    transposition fails two of them by name.
        require(c.treasury == INTENDED_TREASURY, "ARGUS_V4_HOOKED_TREASURY is not the treasury this deploy was reviewed for");
        require(c.treasuryBps == INTENDED_TREASURY_BPS, "treasuryBps is not the value this deploy was reviewed for");
        require(c.devBuyMaxBps == INTENDED_DEV_BUY_MAX_BPS, "devBuyMaxBps is not the value this deploy was reviewed for");
        require(c.admin == INTENDED_ADMIN, "ARGUS_V4_HOOKED_ADMIN is not the Safe this deploy was reviewed for");
        require(INTENDED_ADMIN.code.length > 0, "the admin Safe has no code at the pinned address");

        // -- P10. The reviewed constants against live Portal #5.
        _assertSameAsPortal5();

        // -- P11.
        require(
            HOOK_FLAGS_REQUIRED == ArgusV4HookFlags.REQUIRED, "the hook permission set is not the reviewed 0x2044"
        );

        // -- P12.
        require(_decimalsOf(DEFAULT_QUOTE) == QUOTE_DECIMALS, "quote asset does not report 6 decimals");

        // -- P13. The hook is Portal #4's and #5's hook.
        require(
            keccak256(type(ArgusV4TaxHook).creationCode) == EXPECTED_HOOK_CREATION_KECCAK,
            "the hook creation code is not the reviewed 0x20806181: a new hook line, review it as one"
        );

        // -- P14, P14b. The two linked libraries hold this tree's code.
        _assertDevBuyLibrary(address(ArgusV4DevBuyERC20));
        _assertCurveLibrary(address(ArgusV4Curve));

        // -- P15. The reused locker holds this tree's code.
        _assertReusedLocker();
    }

    /// @dev "Same admin Safe, treasury, treasuryBps and devBuyMaxBps as #5".
    ///      All four are immutable on #5, so this cannot drift; what it catches
    ///      is a constant in THIS file that was never #5's.
    function _assertSameAsPortal5() internal view {
        require(PORTAL5.code.length > 0, "no Portal #5 at the pinned address");
        IArgusV4HookedPortal5Values p5 = IArgusV4HookedPortal5Values(PORTAL5);
        require(p5.admin() == INTENDED_ADMIN, "INTENDED_ADMIN is not Portal #5's admin");
        require(p5.treasury() == INTENDED_TREASURY, "INTENDED_TREASURY is not Portal #5's treasury");
        require(p5.treasuryBps() == INTENDED_TREASURY_BPS, "INTENDED_TREASURY_BPS is not Portal #5's treasuryBps");
        require(
            p5.devBuyMaxBps() == INTENDED_DEV_BUY_MAX_BPS, "INTENDED_DEV_BUY_MAX_BPS is not Portal #5's devBuyMaxBps"
        );
    }

    /// @dev Identity by code, not by address: the locker has no immutables, so
    ///      `type(ArgusV4HookedLocker).runtimeCode` is the whole of what a
    ///      correct implementation must hold, byte for byte, metadata included.
    ///      Not required to still be #5's CURRENT `lockerImpl` - that pointer is
    ///      settable, and a byte-identical implementation is sound whoever
    ///      else points at it. {_reportImmutables} prints #5's current one.
    function _assertReusedLocker() internal view {
        require(REUSED_LOCKER_IMPL.code.length > 0, "the reused locker implementation has no code");
        require(
            REUSED_LOCKER_IMPL.codehash == keccak256(type(ArgusV4HookedLocker).runtimeCode),
            "the reused locker implementation is not this repository's ArgusV4HookedLocker"
        );
        require(
            _answersWith32Bytes(REUSED_LOCKER_IMPL, "portal()"),
            "the reused locker implementation does not answer portal()"
        );
    }

    /// @dev Portal #5's P0, verbatim. Two checks: (a) the artifact on disk IS
    ///      this compilation, (b) that compilation recorded no library map.
    function _refuseLinkedLibraryOverride() internal view {
        string memory json = vm.readFile(HOOK_ARTIFACT);
        bytes memory fromArtifact = abi.decode(vm.parseJson(json, ".bytecode.object"), (bytes));
        require(
            keccak256(fromArtifact) == keccak256(type(ArgusV4TaxHook).creationCode),
            "the hook artifact on disk is not this compilation: stale out/, or a non-default --out"
        );
        string memory metadata = abi.decode(vm.parseJson(json, ".rawMetadata"), (string));
        require(
            vm.contains(metadata, EMPTY_LIBRARY_MAP),
            "this build carries a --libraries map: it moves the hook creation code, see DEPLOY_V4.md 2.1.2"
        );
    }

    /*//////////////////////////////////////////////////////////////
                                 DEPLOY
    //////////////////////////////////////////////////////////////*/

    /// @dev FOUR `new` EXPRESSIONS, in dependency order: the registry before
    ///      the token that names it, the token and splitter before the Portal
    ///      that names them. The locker is not deployed; see the header.
    function _deploy(Config memory c) internal returns (Deployed memory d) {
        d.launchConfig = new ArgusV4LaunchConfig();
        d.tokenImpl = address(new ArgusV4LaunchToken6(POOL_MANAGER, DEFAULT_QUOTE, d.launchConfig));
        d.lockerImpl = REUSED_LOCKER_IMPL;
        d.splitterImpl = address(new ArgusV4HookedSplitter6());
        d.portal = _deployPortal(d, c);
    }

    /// @dev 🔴 ELEVEN ARGUMENTS IN THE CONSTRUCTOR'S DECLARED ORDER. Four bare
    ///      consecutive `address`es and two adjacent `uint16`s: every
    ///      permutation of either run compiles. {_assertPortalArguments} reads
    ///      all eleven back.
    function _deployPortal(Deployed memory d, Config memory c) internal returns (ArgusV4Portal6) {
        return new ArgusV4Portal6(
            IV4PoolManager(POOL_MANAGER),
            IV4PositionManagerPad(POSITION_MANAGER),
            IV4StateView(STATE_VIEW),
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            DEFAULT_QUOTE,
            c.treasury,
            c.treasuryBps,
            c.devBuyMaxBps,
            c.admin
        );
    }

    /*//////////////////////////////////////////////////////////////
                               POSTFLIGHT
    //////////////////////////////////////////////////////////////*/

    /// @dev Every check reads the DEPLOYED contracts. Split for the 0.8.24
    ///      stack and so each is callable on its own from {verify}.
    function _postflight(Deployed memory d, Config memory c) internal view {
        _assertPortalArguments(d, c);
        _assertSplitter(d);
        _assertTokenImplementation(d);
        _assertImplementations(d);
        _assertOwnRegistry(d, c);
        _assertHookProvenance(d);
        _assertHookPredicate(d);
    }

    /// @dev THE ELEVEN, then the four values the Portal sets for itself.
    function _assertPortalArguments(Deployed memory d, Config memory c) internal view {
        ArgusV4Portal6 p = d.portal;

        // 1 to 3.
        require(address(p.poolManager()) == POOL_MANAGER, "portal.poolManager() is not the pinned PoolManager");
        require(
            address(p.positionManager()) == POSITION_MANAGER,
            "portal.positionManager() is not the pinned PositionManager"
        );
        require(address(p.stateView()) == STATE_VIEW, "portal.stateView() is not the pinned StateView");
        // 4 to 6. The address run that permutes silently.
        require(p.tokenImpl() == d.tokenImpl, "portal.tokenImpl() is not the token this script deployed");
        require(p.lockerImpl() == d.lockerImpl, "portal.lockerImpl() is not the locker this script wired");
        require(p.lockerImpl() == REUSED_LOCKER_IMPL, "portal.lockerImpl() is not the reviewed reused locker");
        require(p.splitterImpl() == d.splitterImpl, "portal.splitterImpl() is not the splitter this script deployed");
        // 7.
        require(p.defaultQuoteAsset() == DEFAULT_QUOTE, "portal.defaultQuoteAsset() is not Arc USDC");
        // 8 to 11, each against .env AND the reviewed constant.
        require(p.treasury() == c.treasury, "portal.treasury() is not ARGUS_V4_HOOKED_TREASURY");
        require(p.treasury() == INTENDED_TREASURY, "portal.treasury() is not the treasury this deploy was reviewed for");
        require(p.treasuryBps() == c.treasuryBps, "portal.treasuryBps() is not the configured split");
        require(
            p.treasuryBps() == INTENDED_TREASURY_BPS, "portal.treasuryBps() is not the value this deploy was reviewed for"
        );
        require(p.devBuyMaxBps() == c.devBuyMaxBps, "portal.devBuyMaxBps() is not the configured dev-buy ceiling");
        require(
            p.devBuyMaxBps() == INTENDED_DEV_BUY_MAX_BPS,
            "portal.devBuyMaxBps() is not the value this deploy was reviewed for"
        );
        require(p.admin() == c.admin, "portal.admin() is not ARGUS_V4_HOOKED_ADMIN");
        require(p.admin() == INTENDED_ADMIN, "portal.admin() is not the Safe this deploy was reviewed for");

        // 12. The ratchet's floor, for the life of the Portal.
        require(
            p.timelockDelay() == INTENDED_TIMELOCK_DELAY,
            "portal.timelockDelay() is not the 4 hours this deploy was reviewed for"
        );
        // 13. Nothing queued behind it at birth.
        (uint32 pendingDelay, uint64 pendingEta) = p.pendingTimelockDelay();
        require(pendingDelay == 0 && pendingEta == 0, "portal has a timelock raise pending at deploy");
        // 14. The default quote is admitted by the constructor, not by the Safe.
        require(p.quoteApproved(DEFAULT_QUOTE), "portal.quoteApproved(0x3600) is false: no launch could be made");
        // 15, 16.
        require(p.MAX_TAX_BPS() == INTENDED_MAX_TAX_BPS, "portal.MAX_TAX_BPS() is not the reviewed 1000");
        require(
            p.LAUNCH_STRUCT_WORDS() == INTENDED_LAUNCH_STRUCT_WORDS,
            "portal.LAUNCH_STRUCT_WORDS() is not 11: every reader of launches() decodes by position"
        );
    }

    /// @notice 🔴 The splitter is #6's ERC-20-paying one, and is NOT #5's.
    ///
    /// @dev THE NEGATIVE FIRST, so the one confusion this check exists for
    ///      fails under a message that names it. The positive after it then
    ///      refuses anything else that is not exactly Splitter6. Splitter6 has
    ///      no immutables, so `runtimeCode` is its whole runtime.
    function _assertSplitter(Deployed memory d) internal view {
        require(d.splitterImpl.code.length > 0, "splitterImpl has no code: a clone of it would be DEAD");
        require(
            d.splitterImpl != PORTAL5_SPLITTER_IMPL,
            "splitterImpl is Portal #5's live splitter: its quote payout is a native send, not fund-safe off USDC"
        );
        require(
            d.splitterImpl.codehash != keccak256(type(ArgusV4HookedSplitter).runtimeCode),
            "splitterImpl is Portal #5's native-paying ArgusV4HookedSplitter, not ArgusV4HookedSplitter6"
        );
        require(
            d.splitterImpl.codehash == keccak256(type(ArgusV4HookedSplitter6).runtimeCode),
            "splitterImpl is not this repository's ArgusV4HookedSplitter6"
        );
        require(
            _answersWith32Bytes(d.splitterImpl, "portal()"),
            "splitterImpl does not answer portal(): a clone of it would be DEAD"
        );
    }

    /// @dev The token implementation's four immutables, plus the one storage
    ///      read that tells a #6 token from a #5 one.
    function _assertTokenImplementation(Deployed memory d) internal view {
        ArgusV4Portal6 p = d.portal;
        ArgusV4LaunchToken6 t = ArgusV4LaunchToken6(d.tokenImpl);

        // The reward denominator excludes exactly this venue.
        require(
            t.poolManager() == address(p.poolManager()),
            "token.poolManager() != portal.poolManager(): the token would exclude the wrong venue"
        );
        require(t.defaultQuoteAsset() == DEFAULT_QUOTE, "token.defaultQuoteAsset() is not Arc USDC");
        require(
            t.defaultQuoteAsset() == p.defaultQuoteAsset(), "token.defaultQuoteAsset() and the Portal's disagree"
        );
        // A #5 `ArgusV4LaunchToken` answers its immutable `quoteAsset()` with
        // 0x3600; a #6 implementation has no per-launch quote until a clone is
        // initialized, and answers zero.
        require(
            t.quoteAsset() == address(0),
            "tokenImpl answers a non-zero quoteAsset(): it is not the per-launch-quote ArgusV4LaunchToken6"
        );
        require(
            address(t.launchConfig()) == address(d.launchConfig),
            "token.launchConfig() is not the registry this script deployed"
        );
        require(t.trackerImpl() == d.trackerImpl, "token.trackerImpl() is not the tracker read back");
    }

    /// @dev Identity by `extcodehash` against the locally compiled runtime, for
    ///      every clone target and the registry. None of the four has an
    ///      immutable, which is what makes `runtimeCode` legal and exact.
    function _assertImplementations(Deployed memory d) internal view {
        require(d.trackerImpl.code.length > 0, "trackerImpl has no code: a clone of it would be DEAD");
        require(
            d.trackerImpl.codehash == keccak256(type(ArgusV4RewardTracker6).runtimeCode),
            "trackerImpl is not this repository's ArgusV4RewardTracker6"
        );
        require(
            _answersWith32Bytes(d.trackerImpl, "payoutAsset()"),
            "trackerImpl does not answer payoutAsset(): a clone of it would be DEAD"
        );

        require(address(d.launchConfig).code.length > 0, "launchConfig has no code");
        require(
            address(d.launchConfig).codehash == keccak256(type(ArgusV4LaunchConfig).runtimeCode),
            "launchConfig is not this repository's ArgusV4LaunchConfig"
        );
        require(_configForAnswers(address(d.launchConfig)), "launchConfig does not answer configFor(address)");

        require(d.lockerImpl.code.length > 0, "lockerImpl has no code: a clone of it would be DEAD");
        require(
            d.lockerImpl.codehash == keccak256(type(ArgusV4HookedLocker).runtimeCode),
            "lockerImpl is not this repository's ArgusV4HookedLocker"
        );

        _assertDistinct(d);
    }

    /// @dev Six distinct addresses, all fifteen pairs.
    function _assertDistinct(Deployed memory d) internal pure {
        address[6] memory a = [
            address(d.launchConfig), d.trackerImpl, d.tokenImpl, d.lockerImpl, d.splitterImpl, address(d.portal)
        ];
        for (uint256 i; i < 6; ++i) {
            for (uint256 j = i + 1; j < 6; ++j) {
                require(
                    a[i] != a[j],
                    string.concat(
                        "two of the six addresses collide: slot ", vm.toString(i), " and slot ", vm.toString(j)
                    )
                );
            }
        }
    }

    /// @notice THIS LINE GETS ITS OWN `ArgusV4LaunchConfig`, and it is not #5's.
    ///
    /// @dev The decision and its reasons are in the contract header. Enforced
    ///      structurally by {_deploy}'s `new` with no reuse path; this is the
    ///      check that would notice one being added. Population zero is not
    ///      provable (the registry cannot enumerate), so the sample is the
    ///      deployer and the treasury - Portal #5's script's smoke check.
    function _assertOwnRegistry(Deployed memory d, Config memory c) internal view {
        require(
            address(d.launchConfig) != PORTAL5_LAUNCH_CONFIG,
            "launchConfig is Portal #5's registry: this line deploys its own"
        );
        address[2] memory sample = [msg.sender, c.treasury];
        for (uint256 i; i < sample.length; ++i) {
            (RewardMode mode, uint96 minShare) = d.launchConfig.configFor(sample[i]);
            require(
                mode == RewardMode.NONE && minShare == 0,
                "the launch registry already carries a reward config: is it another line's?"
            );
        }
    }

    /*//////////////////////////////////////////////////////////////
                    🔴 THE HOOK: PROVENANCE AND PREDICATE
    //////////////////////////////////////////////////////////////*/

    /// @notice The deployed Portal will CREATE2 this repository's hook, and its
    ///         store holds exactly that hook.
    ///
    /// @dev Two independent readings of the same bytes. (1) The Portal's
    ///      `hookInitCodeHash` for a USDC probe, rebuilt here from
    ///      `type(ArgusV4TaxHook).creationCode` and the nine constructor
    ///      arguments in `_hookInitCode`'s order - which re-derives poolManager,
    ///      treasury, the quote, POOL_FEE and TICK_SPACING off the Portal as a
    ///      side effect. (2) The store the constructor CREATEd, at the Portal's
    ///      nonce 1, read as raw code: `0x00 || creationCode`. The Portal keeps
    ///      the store's address private; its position is fixed because the
    ///      store is the constructor's only CREATE.
    function _assertHookProvenance(Deployed memory d) internal view {
        ArgusV4Portal6 p = d.portal;
        address splitter = p.predictSplitter(msg.sender, bytes32(0));

        bytes32 fromPortal = p.hookInitCodeHash(splitter, HOOK_PROBE_TAX_BPS, HOOK_PROBE_TAX_BPS, DEFAULT_QUOTE);
        bytes32 local = keccak256(
            abi.encodePacked(
                type(ArgusV4TaxHook).creationCode,
                abi.encode(address(p.poolManager()), address(p), splitter, p.treasury(), DEFAULT_QUOTE),
                abi.encode(p.POOL_FEE(), p.TICK_SPACING(), HOOK_PROBE_TAX_BPS, HOOK_PROBE_TAX_BPS)
            )
        );
        require(fromPortal == local, "the Portal's hook creation code is not this repository's ArgusV4TaxHook");

        address store = _hookStoreOf(p);
        require(
            keccak256(store.code) == keccak256(abi.encodePacked(bytes1(0x00), type(ArgusV4TaxHook).creationCode)),
            "the hook code store at the Portal's nonce 1 does not hold 0x00 || this repository's hook"
        );
    }

    /// @notice The deployed Portal's 14-bit predicate answers BOTH ways, for
    ///         the default quote.
    function _assertHookPredicate(Deployed memory d) internal view {
        ArgusV4Portal6 p = d.portal;

        (bytes32 goodSalt, address mined,) =
            mineHookSalt(p, msg.sender, bytes32(0), HOOK_PROBE_TAX_BPS, HOOK_PROBE_TAX_BPS, DEFAULT_QUOTE);
        (address fromPortal, uint160 mask, bool valid) =
            p.predictHook(msg.sender, bytes32(0), goodSalt, HOOK_PROBE_TAX_BPS, HOOK_PROBE_TAX_BPS, DEFAULT_QUOTE);

        require(fromPortal == mined, "the miner and the Portal disagree on the hook address");
        require(valid, "the Portal refuses an address this script mined for it");
        require(mask == HOOK_FLAGS_REQUIRED, "the mined mask is not the reviewed 0x2044");

        bool sawRefusal;
        for (uint256 i = 1; i <= 8; ++i) {
            (,, bool v) = p.predictHook(
                msg.sender, bytes32(0), bytes32(i), HOOK_PROBE_TAX_BPS, HOOK_PROBE_TAX_BPS, DEFAULT_QUOTE
            );
            if (!v) {
                sawRefusal = true;
                break;
            }
        }
        require(sawRefusal, "the Portal's hook predicate accepted eight unmined salts: it cannot refuse");
    }

    /// @notice Mine a `hookSalt` for a launch by `creator` with token salt
    ///         `tokenSalt`, these two tax legs and this quote.
    ///
    /// @dev The init-code hash is ASKED OF THE PORTAL, never rebuilt, and the
    ///      quote is part of it: a salt mined for one quote is useless for
    ///      another. The salt formula is probed against the Portal before the
    ///      loop. Mean 16,384 tries.
    function mineHookSalt(
        ArgusV4Portal6 p,
        address creator,
        bytes32 tokenSalt,
        uint16 buyTaxBps,
        uint16 sellTaxBps,
        address quote
    ) public view returns (bytes32 hookSalt, address predicted, uint256 tries) {
        bytes32 initHash = p.hookInitCodeHash(p.predictSplitter(creator, tokenSalt), buyTaxBps, sellTaxBps, quote);
        require(
            p.hookCreate2Salt(creator, bytes32(uint256(1))) == keccak256(abi.encode(creator, bytes32(uint256(1)))),
            "this miner and the Portal disagree on hookCreate2Salt"
        );
        return _mine(address(p), creator, initHash);
    }

    /// @dev Split from {mineHookSalt} for the stack. The free-memory pointer is
    ///      reset every iteration, as in Portal #5's miner.
    function _mine(address portal, address creator, bytes32 initHash)
        internal
        pure
        returns (bytes32 hookSalt, address predicted, uint256 tries)
    {
        uint256 fmp;
        assembly ("memory-safe") {
            fmp := mload(0x40)
        }
        for (uint256 i = 1; i < 2_000_000; ++i) {
            bytes32 hs = bytes32(i);
            bytes32 c2 = keccak256(abi.encode(creator, hs));
            address cand = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), portal, c2, initHash)))));
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == HOOK_FLAGS_REQUIRED) {
                return (hs, cand, i);
            }
            assembly {
                mstore(0x40, fmp)
            }
        }
        revert("no hook salt found in 2,000,000 tries");
    }

    /// @dev The store is the Portal constructor's only CREATE, and a contract's
    ///      first CREATE uses nonce 1 (EIP-161).
    function _hookStoreOf(ArgusV4Portal6 p) internal pure returns (address) {
        return vm.computeCreateAddress(address(p), 1);
    }

    /*//////////////////////////////////////////////////////////////
                        THE TWO LINKED LIBRARIES
    //////////////////////////////////////////////////////////////*/

    /// @dev Portal #5's {_assertDevBuyLibrary}, re-aimed at the ERC-20 dev buy:
    ///      splice the candidate's own address into the public-library
    ///      `PUSH20` prologue, then compare the whole runtime. Checks the
    ///      address this script is linked against, which forge makes the same
    ///      address the Portal is linked against in one build.
    function _assertDevBuyLibrary(address lib) internal view {
        require(lib.code.length > 0, "the ArgusV4DevBuyERC20 library address has no code");
        bytes memory want = type(ArgusV4DevBuyERC20).runtimeCode;
        require(
            want.length > 21 && uint8(want[0]) == 0x73,
            "ArgusV4DevBuyERC20 is not a public library: its runtime does not begin PUSH20"
        );
        bytes20 self = bytes20(lib);
        for (uint256 i; i < 20; ++i) {
            want[1 + i] = self[i];
        }
        require(
            lib.codehash == keccak256(want),
            "the address linked as ArgusV4DevBuyERC20 does not hold this repository's ArgusV4DevBuyERC20"
        );
    }

    /// @dev Same shape, for the curve maths that price every launch. On this
    ///      tree forge links the copy ALREADY on chain (Portal #4's and #5's)
    ///      rather than deploying one, because the init code is unchanged.
    function _assertCurveLibrary(address lib) internal view {
        require(lib.code.length > 0, "the ArgusV4Curve library address has no code");
        bytes memory want = type(ArgusV4Curve).runtimeCode;
        require(
            want.length > 21 && uint8(want[0]) == 0x73,
            "ArgusV4Curve is not a public library: its runtime does not begin PUSH20"
        );
        bytes20 self = bytes20(lib);
        for (uint256 i; i < 20; ++i) {
            want[1 + i] = self[i];
        }
        require(
            lib.codehash == keccak256(want),
            "the address linked as ArgusV4Curve does not hold this repository's ArgusV4Curve"
        );
    }

    /*//////////////////////////////////////////////////////////////
                            LOW-LEVEL READS
    //////////////////////////////////////////////////////////////*/

    /// @dev Checked for RETURNDATA LENGTH: a codeless target answers `ok` with
    ///      zero bytes.
    function _answersWith32Bytes(address target, string memory signature) internal view returns (bool) {
        (bool ok, bytes memory ret) = target.staticcall(abi.encodeWithSignature(signature));
        return ok && ret.length == 32;
    }

    function _configForAnswers(address registry) internal view returns (bool) {
        (bool ok, bytes memory ret) =
            registry.staticcall(abi.encodeWithSignature("configFor(address)", address(0xdead)));
        return ok && ret.length == 64;
    }

    function _decimalsOf(address asset) internal view returns (uint256) {
        (bool ok, bytes memory ret) = asset.staticcall(abi.encodeWithSignature("decimals()"));
        if (!ok || ret.length != 32) return type(uint8).max;
        return abi.decode(ret, (uint256));
    }

    function _poolManagerOf(address who) internal view returns (address) {
        (bool ok, bytes memory ret) = who.staticcall(abi.encodeWithSignature("poolManager()"));
        if (!ok || ret.length != 32) return address(0);
        return abi.decode(ret, (address));
    }

    /*//////////////////////////////////////////////////////////////
                                 REPORT
    //////////////////////////////////////////////////////////////*/

    /// @dev Asked of forge: a dry run and a broadcast leave identical EVM state
    ///      inside the simulation.
    function _thisRunBroadcast() internal view returns (bool) {
        return vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume);
    }

    function _report(Deployed memory d) internal view {
        bool landed = _thisRunBroadcast();

        console2.log("");
        if (landed) {
            console2.log("=== Argus Portal #6: DEPLOYED (broadcast) ===");
        } else {
            console2.log("=== Argus Portal #6: SIMULATED - NOTHING WAS DEPLOYED ===");
            console2.log("");
            console2.log("This run did not broadcast. Every CREATE address below is predicted from the");
            console2.log("deployer's CURRENT nonce and moves if that wallet sends anything first.");
            console2.log("ArgusV4DevBuyERC20 is the exception: CREATE2, fixed by its init code.");
            console2.log("DO NOT RECORD ANY ADDRESS FROM THIS RUN.");
        }
        console2.log("chain             ", block.chainid);
        console2.log("block             ", block.number);
        console2.log("deployer          ", msg.sender);
        console2.log("deployer nonce now", vm.getNonce(msg.sender));

        _reportAddresses(d);
        _reportImmutables(d);
        _reportLinkedLibraries();
        _reportHookProvenance(d.portal, landed);
        _reportPaste(d, landed);
        _reportByHand();
    }

    function _reportAddresses(Deployed memory d) internal view {
        console2.log("");
        console2.log("-- the addresses --");
        console2.log("ArgusV4LaunchConfig     NEW    ", address(d.launchConfig));
        console2.log("ArgusV4RewardTracker6   NEW    ", d.trackerImpl);
        console2.log("  (created by the token implementation's constructor; no transaction of its own)");
        console2.log("ArgusV4LaunchToken6     NEW    ", d.tokenImpl);
        console2.log("ArgusV4HookedLocker     REUSED ", d.lockerImpl);
        console2.log("  (Portal #5's implementation, byte-identical to this tree; no transaction)");
        console2.log("ArgusV4HookedSplitter6  NEW    ", d.splitterImpl);
        console2.log("ArgusV4Portal6          NEW    ", address(d.portal));
        console2.log("hook code store         NEW    ", _hookStoreOf(d.portal));
        console2.log("  (CREATEd by the Portal's constructor at its nonce 1; the Portal keeps it private)");
        console2.log("");
        console2.log("-- runtime extcodehash, same order --");
        console2.logBytes32(address(d.launchConfig).codehash);
        console2.logBytes32(d.trackerImpl.codehash);
        console2.logBytes32(d.tokenImpl.codehash);
        console2.logBytes32(d.lockerImpl.codehash);
        console2.logBytes32(d.splitterImpl.codehash);
        console2.logBytes32(address(d.portal).codehash);
        console2.logBytes32(_hookStoreOf(d.portal).codehash);
    }

    function _reportImmutables(Deployed memory d) internal view {
        ArgusV4Portal6 p = d.portal;
        ArgusV4LaunchToken6 t = ArgusV4LaunchToken6(d.tokenImpl);

        console2.log("");
        console2.log("-- the token implementation's FOUR immutables, read back --");
        console2.log("trackerImpl       ", t.trackerImpl());
        console2.log("poolManager       ", t.poolManager());
        console2.log("defaultQuoteAsset ", t.defaultQuoteAsset());
        console2.log("launchConfig      ", address(t.launchConfig()));
        console2.log("");
        console2.log("-- the Portal's ELEVEN constructor values, read back --");
        console2.log("1  poolManager       ", address(p.poolManager()));
        console2.log("2  positionManager   ", address(p.positionManager()));
        console2.log("3  stateView         ", address(p.stateView()));
        console2.log("4  tokenImpl         ", p.tokenImpl());
        console2.log("5  lockerImpl        ", p.lockerImpl());
        console2.log("6  splitterImpl      ", p.splitterImpl());
        console2.log("7  defaultQuoteAsset ", p.defaultQuoteAsset());
        console2.log("8  treasury          ", p.treasury());
        console2.log("9  treasuryBps       ", uint256(p.treasuryBps()));
        console2.log("10 devBuyMaxBps      ", uint256(p.devBuyMaxBps()));
        console2.log("11 admin             ", p.admin());
        console2.log("");
        console2.log("-- the admin surface at deploy, read back --");
        console2.log("timelockDelay (s)          ", uint256(p.timelockDelay()));
        console2.log("quoteApproved(0x3600)      ", p.quoteApproved(DEFAULT_QUOTE));
        console2.log("MAX_TAX_BPS                ", uint256(p.MAX_TAX_BPS()));
        console2.log("LAUNCH_STRUCT_WORDS        ", uint256(p.LAUNCH_STRUCT_WORDS()));
        console2.log("Portal #5's lockerImpl now ", IArgusV4HookedPortal5Values(PORTAL5).lockerImpl());
        console2.log("");
        console2.log("Treasury, treasuryBps, devBuyMaxBps and admin are IMMUTABLE with no setter.");
        console2.log("The admin Safe can, and only can: approve or revoke a quote (instant; USDC");
        console2.log("cannot be revoked), queue lockerImpl / splitterImpl / hook-code changes behind");
        console2.log("the timelock, and raise the timelock. It cannot pause, upgrade, move funds,");
        console2.log("or touch a launch that has returned.");
    }

    function _reportLinkedLibraries() internal view {
        console2.log("");
        console2.log("-- the TWO LINKED LIBRARIES, from this build's linker (NOT read back) --");
        console2.log("ArgusV4DevBuyERC20    ", address(ArgusV4DevBuyERC20));
        console2.log("ArgusV4Curve          ", address(ArgusV4Curve));
        console2.log("Both reached by DELEGATECALL from the Portal, at 2 and 3 sites. The code at");
        console2.log("both was checked against this repository before any gas was spent.");
    }

    function _reportHookProvenance(ArgusV4Portal6 p, bool landed) internal pure {
        console2.log("");
        console2.log("-- HOOK PROVENANCE: copy ALL FIVE lines into DEPLOYED.md --");
        console2.log("hook creation code keccak256 (no constructor args):");
        console2.logBytes32(keccak256(type(ArgusV4TaxHook).creationCode));
        console2.log(string.concat("solc              ", SOLC_VERSION));
        console2.log(string.concat("evm_version       ", EVM_VERSION));
        console2.log(string.concat("optimizer         true, runs=", vm.toString(OPTIMIZER_RUNS)));
        console2.log(string.concat("bound to Portal   ", vm.toString(address(p))));
        console2.log("");
        console2.log("The same hook creation code as Portals #4 and #5 (asserted in preflight, P13).");
        console2.log("Every hook this Portal CREATE2s is those bytes plus nine constructor arguments,");
        console2.log("one of which is now the launch's own quote.");
        if (!landed) {
            console2.log("");
            console2.log("THIS RUN DEPLOYED NOTHING, so the Portal address above is a simulation.");
        }
    }

    /// @dev Printed only by a run that broadcast. `ARGUS_V4_PORTAL6_*`, so it
    ///      cannot overwrite the `ARGUS_V4_HOOKED_*` block Portal #5 pasted.
    function _reportPaste(Deployed memory d, bool landed) internal pure {
        console2.log("");
        if (landed) {
            console2.log("-- paste into .env --");
            console2.log(string.concat("ARGUS_V4_PORTAL6=", vm.toString(address(d.portal))));
            console2.log(string.concat("ARGUS_V4_PORTAL6_LAUNCH_CONFIG=", vm.toString(address(d.launchConfig))));
            console2.log(string.concat("ARGUS_V4_PORTAL6_TOKEN_IMPL=", vm.toString(d.tokenImpl)));
            console2.log(string.concat("ARGUS_V4_PORTAL6_TRACKER_IMPL=", vm.toString(d.trackerImpl)));
            console2.log(string.concat("ARGUS_V4_PORTAL6_LOCKER_IMPL=", vm.toString(d.lockerImpl)));
            console2.log(string.concat("ARGUS_V4_PORTAL6_SPLITTER_IMPL=", vm.toString(d.splitterImpl)));
            console2.log(string.concat("ARGUS_V4_PORTAL6_DEVBUY_LIBRARY=", vm.toString(address(ArgusV4DevBuyERC20))));
        } else {
            console2.log("-- NOTHING TO PASTE: this run broadcast no transactions --");
        }
    }

    function _reportByHand() internal pure {
        console2.log("");
        console2.log("-- WHAT THIS SCRIPT HAS NOT PROVED, AND YOU MUST --");
        console2.log("1. RECORD IT. The addresses, the extcodehashes and the provenance block go into");
        console2.log("   DEPLOYED.md now. Then re-read it off chain: --sig \"verify(address)\" <portal>.");
        console2.log("2. THE FRONT END. Portal #6's launch() is a different ABI from #5's: not payable,");
        console2.log("   the dev buy is devBuyQuote pulled by transferFrom (approve USDC first), the");
        console2.log("   params carry quoteAsset, launches() is 11 words, and hookInitCodeHash,");
        console2.log("   predictHook and predictToken all take the quote. Do not put it first in");
        console2.log("   DEPLOYED_PORTALS until ark-web speaks it.");
        console2.log("3. ONLY USDC IS APPROVED. Any other quote is a Safe call to approveQuote, and it");
        console2.log("   is instant. Read the token first: a quote that can pause or blacklist makes");
        console2.log("   every sell revert.");
        console2.log("4. THE FIRST REAL LAUNCH SHOULD BE A CHEAP ONE. The dev buy and every payout move");
        console2.log("   USDC through Arc precompiles no fork can execute; tests used a shim.");
        console2.log("5. THE REWARD CONFIG. This line's registry is new and empty: a dividend launch");
        console2.log("   needs setConfig on IT first. The site derives it from the Portal.");
    }
}
