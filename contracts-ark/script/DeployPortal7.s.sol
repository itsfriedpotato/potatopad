// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";

import {ArgusV4HookedLocker} from "../src/ArgusV4HookedLocker.sol";
// Imported for the negative identity check in {_assertSplitter}: the splitter
// Portal #7 must NOT be wired to, named so it is refused by name.
import {ArgusV4HookedSplitter6} from "../src/ArgusV4HookedSplitter6.sol";
import {ArgusV4HookedSplitter7} from "../src/ArgusV4HookedSplitter7.sol";
import {ArgusV4LaunchConfig, RewardMode} from "../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken7} from "../src/ArgusV4LaunchToken7.sol";
import {ArgusV4Portal7} from "../src/ArgusV4Portal7.sol";
import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../src/ArgusV4Portal.sol";
import {ArgusV4RewardTracker6} from "../src/ArgusV4RewardTracker6.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "../src/ArgusV4TaxHook.sol";
import {ArgusQuoteRouteRegistry} from "../src/ArgusQuoteRouteRegistry.sol";
import {ArgusUsdcConverter} from "../src/ArgusUsdcConverter.sol";
import {ArgusKeeperForwarder} from "../src/ArgusKeeperForwarder.sol";
import {IArgusQuoteRouteRegistry, QuoteRoute, QuoteVenue} from "../src/interfaces/IArgusQuoteRoutes.sol";
import {IUniswapV3Factory} from "../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../src/libraries/ArgusUnits.sol";
import {ArgusV4Curve} from "../src/libraries/ArgusV4Curve.sol";
import {ArgusV4DevBuyERC20} from "../src/libraries/ArgusV4DevBuyERC20.sol";

/// @dev The permanent values Portal #7 must share with Portal #6, asked of #6.
interface IArgusV4Portal6Values {
    function admin() external view returns (address);
    function treasury() external view returns (address);
    function treasuryBps() external view returns (uint16);
    function devBuyMaxBps() external view returns (uint16);
    function lockerImpl() external view returns (address);
}

/// @title DeployPortal7
/// @notice The one-time deploy for Argus Portal #7, `ArgusV4Portal7`: Portal #6
///         with USDC payouts for quotes that are not keep-listed.
///
/// @dev THIS IS `DeployPortal6.s.sol` RE-AIMED, NOT REWRITTEN. Read that file
///      first: the preflight / broadcast / postflight shape, the `--libraries`
///      refusal, the hook provenance and predicate checks and the report are
///      its. What follows is only what Portal #7 changes. NOT RUN: written and
///      rehearsed on a fork (`test/fork/DeployPortal7Script.t.sol`), never
///      simulated against the live chain or broadcast.
///
///      ------------------------------------------------------------------
///      WHAT THIS RUN PUTS ON CHAIN
///      ------------------------------------------------------------------
///        ArgusV4LaunchConfig      NEW, this line's own reward registry
///        ArgusV4LaunchToken7      NEW, its constructor creates the
///                                 ArgusV4RewardTracker6 it clones
///        ArgusQuoteRouteRegistry  NEW, admin the Safe, EMPTY but for its one
///                                 constructor-seeded tier (v3 at 1%, 5,000
///                                 ppm): no keep-list, no route
///        ArgusKeeperForwarder     NEW, CREATED BY THE REGISTRY'S CONSTRUCTOR at
///                                 its nonce 1 and fixed as its keeper; admin
///                                 the Safe, accepting no key yet, and the
///                                 place each ROUTE's window is metered
///        ArgusUsdcConverter       NEW, stateless
///        ArgusV4HookedSplitter7   NEW, bound to the registry and converter
///        ArgusV4Portal7           NEW, its constructor CREATEs its hook store
///
///        ArgusV4HookedLocker      REUSED, Portal #5's and #6's 0xb2eD8112...
///        ArgusV4Curve             LINKED, already on chain
///        ArgusV4DevBuyERC20       LINKED, already on chain from Portal #6's run
///
///      ------------------------------------------------------------------
///      🔴 FIVE CONTRACTS CARRY IMMUTABLES, SO IDENTITY IS BY MASKED RUNTIME
///      ------------------------------------------------------------------
///      #6's script compared `codehash` against `runtimeCode`, which only works
///      for a contract with no immutables. The forwarder, the registry, the
///      converter, the splitter and the token all have them, and solc refuses
///      `runtimeCode` for such a contract. {_assertMaskedRuntime} reads the
///      artifact, zeroes every immutable range on both sides and compares the
///      rest, byte for byte; the getters then prove what sits in those ranges.
///
///      ------------------------------------------------------------------
///      THE REGISTRY IS DEPLOYED EMPTY, AND WIRING IT IS THE SAFE'S
///      ------------------------------------------------------------------
///      After this run nothing converts: no quote has a route, so a non-keep
///      launch refuses at the splitter's `initialize` (`NoRoute`), and the
///      forwarder accepts no key. The keeper itself needs no wiring: it is the
///      forwarder the registry created, and nothing can change that. The Safe
///      accepts its keeper key on the forwarder, queues each route (four
///      hours), executes it, and approves each quote on the Portal.
///      {_reportByHand} lists the calls and prints the ARGUS route seed
///      ({argusRouteSeed}) as calldata with its hash. USDC launches work from
///      block one.
///
///      ------------------------------------------------------------------
///      HOW TO RUN IT
///      ------------------------------------------------------------------
///      `deploy-portal7.bat` runs freeze, build, simulate, broadcast. By hand:
///
///        forge script script/DeployPortal7.s.sol --rpc-url arc --sender <deployer>
///        forge script script/DeployPortal7.s.sol --rpc-url arc --sig "verify(address)" <portal>
contract DeployPortal7 is Script {
    /*//////////////////////////////////////////////////////////////
                       THE CHAIN AND THE VENUES
    //////////////////////////////////////////////////////////////*/

    uint256 internal constant ARC_CHAIN_ID = 5042;

    address internal constant POOL_MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address internal constant POSITION_MANAGER = 0x6049c9a0e26405C0985f9E3685C87d0aE917f82B;
    address internal constant STATE_VIEW = 0xF3334192D15450CdD385c8B70e03f9A6bD9E673b;

    /// @dev The route registry validates v3 and v2 routes against these two
    ///      canonical factories. `getPool(ARGUS, USDC, 10000)` on the first
    ///      answers `0x6A3bAcAa...` (qa-11 §3.2).
    address internal constant V3_FACTORY = 0xf0db7b58379503491d857dB50AC9ece64c653918;
    address internal constant V2_FACTORY = 0x89e5DB8B5aA49aA85AC63f691524311AEB649eba;

    address internal constant DEFAULT_QUOTE = ArgusUnits.USDC;
    uint8 internal constant QUOTE_DECIMALS = 6;

    /*//////////////////////////////////////////////////////////////
                              PORTAL #6
    //////////////////////////////////////////////////////////////*/

    /// @dev Live since block 20,240,260. The source of the "same as #6" values.
    address internal constant PORTAL6 = 0xA5628A11c412596E1f63b75a2C0284F843C549d6;

    /// @dev Portal #5's and #6's locker implementation, cloned by #7 too.
    address internal constant REUSED_LOCKER_IMPL = 0xb2eD8112Db1bc11F7e7AB7969C2a9d1f819Cfc6A;

    /// @dev Portal #6's splitter, named only so it is refused by address.
    address internal constant PORTAL6_SPLITTER_IMPL = 0x6c8f50b8895d5a22c97E611B8F9678a09d045B16;

    /*//////////////////////////////////////////////////////////////
                          THE HOOK AND THE BUILD
    //////////////////////////////////////////////////////////////*/

    uint160 internal constant HOOK_FLAGS_REQUIRED = 0x2044;
    uint16 internal constant HOOK_PROBE_TAX_BPS = 500;

    /// @notice The hook every token from this Portal will ever get. The same as
    ///         Portals #4, #5 and #6: #7 changes no hook byte.
    bytes32 internal constant EXPECTED_HOOK_CREATION_KECCAK =
        0x20806181287d15cdaffed9d21305db8ee98fdcbfe3c8bb252884e912d3db85ae;

    string internal constant SOLC_VERSION = "0.8.24";
    string internal constant EVM_VERSION = "cancun";
    uint256 internal constant OPTIMIZER_RUNS = 200;

    string internal constant HOOK_ARTIFACT = "out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json";
    string internal constant EMPTY_LIBRARY_MAP = "\"libraries\":{}";

    uint256 internal constant MIN_DEPLOYER_BALANCE = 3e18;
    uint256 internal constant TREASURY_BPS_CEILING = 3_000;
    uint256 internal constant DEV_BUY_MAX_BPS_CEILING = 10_000;

    /*//////////////////////////////////////////////////////////////
          🔴 THE REVIEWED VALUES - ALSO IN .env, ALSO READ OFF #6
    //////////////////////////////////////////////////////////////*/
    //
    // `tools/v4-hooked-deploy/freeze-tree.mjs --line portal7` reads these by
    // regex and refuses the freeze (G10) when `.env` disagrees. One per line.

    uint16 internal constant INTENDED_TREASURY_BPS = 1_000;
    uint16 internal constant INTENDED_DEV_BUY_MAX_BPS = 10_000;
    address internal constant INTENDED_TREASURY = 0x934DEA9Ab179De155db10519aA89a8C418C50705;
    address internal constant INTENDED_ADMIN = 0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB;
    uint32 internal constant INTENDED_TIMELOCK_DELAY = 4 hours;
    uint16 internal constant INTENDED_MAX_TAX_BPS = 1_000;
    uint8 internal constant INTENDED_LAUNCH_STRUCT_WORDS = 11;

    /// @dev The registry's own reviewed constants, checked against the
    ///      deployed contract so a tree where one moved cannot be deployed by
    ///      this script without somebody editing this line. The seeded tier is
    ///      the one the route ladder measured: v3 at 1%, 5,000 ppm.
    uint24 internal constant INTENDED_SEEDED_TIER_FEE = 10_000;
    uint32 internal constant INTENDED_SEEDED_TIER_CAP_PPM = 5_000;
    uint32 internal constant INTENDED_ROUTE_DELAY = 4 hours;
    uint256 internal constant INTENDED_STALE_AFTER = 7 days;

    /*//////////////////////////////////////////////////////////////
                           THE ARGUS ROUTE SEED
    //////////////////////////////////////////////////////////////*/
    //
    // The route the Safe queues first. This script cannot install it (the
    // deployer is not the registry's admin); it checks it against the live
    // chain in the preflight and prints it as calldata for the Safe.

    address internal constant ARGUS = 0xeCe5cA8bf9220718E5727754026757512212cb3c;

    /// @dev The canonical v3 factory's `getPool(ARGUS, USDC, 10000)`.
    address internal constant ARGUS_V3_POOL = 0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02;

    /// @dev ARGUS's sell tax, 1%, which its seller surcharge charges on top of
    ///      the sale. The registry refuses a buffer below the reported tax.
    uint16 internal constant ARGUS_ROUTE_SURCHARGE_BPS = 100;

    /// @notice 🔴 THE ARGUS ROUTE'S PER-WINDOW CEILING, BY THE OWNER'S SIZING
    ///         RULE (SPEC_PORTAL7.md §6.3): the ARGUS the splitter SPENDS - the
    ///         sale plus ARGUS's 1% surcharge, which is what the ceiling meters
    ///         - when its sale moves the ARGUS/USDC 1% pool's price down 1%,
    ///         measured at registration and rounded down to two significant
    ///         figures.
    /// @dev Measured at block 20,371,900 by
    ///      `test/fork/Portal7CeilingSizing.t.sol` M1: a 280,511.6 ARGUS sale
    ///      (pool fee included) moves the price 1%, so 283,316.8 ARGUS spent,
    ///      rounded to 280,000 ARGUS, about $378 at that block's spot. The
    ///      route's 5,000 ppm depth budget there was 275,622 ARGUS: on a pool
    ///      nobody has inflated the two bounds agree, and the ceiling is the
    ///      one a JIT position cannot move. RE-MEASURE ON THE DAY THE SAFE
    ///      QUEUES THE ROUTE and edit this line if the pool has moved.
    uint256 internal constant ARGUS_ROUTE_MAX_PER_WINDOW = 280_000e18;

    /*//////////////////////////////////////////////////////////////
                                 CONFIG
    //////////////////////////////////////////////////////////////*/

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
        ArgusKeeperForwarder forwarder;
        ArgusQuoteRouteRegistry registry;
        ArgusUsdcConverter converter;
        address splitterImpl;
        ArgusV4Portal7 portal;
    }

    /// @dev One `immutableReferences` entry, keys in the alphabetical order
    ///      `vm.parseJson` decodes a struct by.
    struct ImmutableRange {
        uint256 length;
        uint256 start;
    }

    function run() external {
        Config memory c = _readConfig();
        _preflight(c);

        vm.startBroadcast();
        Deployed memory d = _deploy(c);
        vm.stopBroadcast();

        d.trackerImpl = ArgusV4LaunchToken7(d.tokenImpl).trackerImpl();
        _postflight(d, c);
        _report(d);
    }

    /// @notice Re-assert a DEPLOYED Portal #7 against this tree and the reviewed
    ///         values. Read-only; sends nothing.
    function verify(ArgusV4Portal7 p) external view {
        Config memory c = _readConfig();
        require(address(p).code.length > 0, "no code at the Portal address given to verify()");
        Deployed memory d = _readBack(p);
        _assertDevBuyLibrary(address(ArgusV4DevBuyERC20));
        _assertCurveLibrary(address(ArgusV4Curve));
        _postflightChecks(d, c);
        console2.log("");
        console2.log("=== Argus Portal #7: VERIFIED against chain, read-only ===");
        _reportAddresses(d);
    }

    function _readBack(ArgusV4Portal7 p) internal view returns (Deployed memory d) {
        d.portal = p;
        d.tokenImpl = p.tokenImpl();
        d.lockerImpl = p.lockerImpl();
        d.splitterImpl = p.splitterImpl();
        d.registry = ArgusQuoteRouteRegistry(address(p.registry()));
        // The registry's own CREATE, fixed; {_assertForwarder} proves it.
        d.forwarder = ArgusKeeperForwarder(d.registry.keeper());
        d.converter = ArgusUsdcConverter(payable(ArgusV4HookedSplitter7(d.splitterImpl).converter()));
        d.launchConfig = ArgusV4LaunchToken7(d.tokenImpl).launchConfig();
        d.trackerImpl = ArgusV4LaunchToken7(d.tokenImpl).trackerImpl();
    }

    function _readConfig() internal view returns (Config memory c) {
        c.treasury = vm.envAddress("ARGUS_V4_HOOKED_TREASURY");
        c.treasuryBps =
            _checkBps("ARGUS_V4_HOOKED_TREASURY_BPS", vm.envUint("ARGUS_V4_HOOKED_TREASURY_BPS"), TREASURY_BPS_CEILING);
        c.devBuyMaxBps = _checkBps(
            "ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS", vm.envUint("ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS"), DEV_BUY_MAX_BPS_CEILING
        );
        c.admin = vm.envAddress("ARGUS_V4_HOOKED_ADMIN");
    }

    function _checkBps(string memory key, uint256 raw, uint256 max) internal pure returns (uint16) {
        require(raw <= max, string.concat(key, " is above its maximum of ", vm.toString(max)));
        // casting to 'uint16' is safe because `raw <= max <= 10000` was checked.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint16(raw);
    }

    /*//////////////////////////////////////////////////////////////
                               PREFLIGHT
    //////////////////////////////////////////////////////////////*/

    function _preflight(Config memory c) internal view {
        // P0. The build was not handed a `--libraries` map.
        _refuseLinkedLibraryOverride();
        // P1.
        require(block.chainid == ARC_CHAIN_ID, "wrong chain: expected Arc 5042");
        // P2 to P7. The venues, and that they are one deployment.
        require(POOL_MANAGER.code.length > 0, "no v4 PoolManager at the pinned address");
        require(POSITION_MANAGER.code.length > 0, "no v4 PositionManager at the pinned address");
        require(STATE_VIEW.code.length > 0, "no v4 StateView at the pinned address");
        require(DEFAULT_QUOTE.code.length > 0, "no quote asset at the pinned address");
        require(V3_FACTORY.code.length > 0, "no v3 factory at the pinned address");
        require(V2_FACTORY.code.length > 0, "no v2 factory at the pinned address");
        require(IV4StateView(STATE_VIEW).poolManager() == POOL_MANAGER, "StateView names a different PoolManager");
        require(_poolManagerOf(POSITION_MANAGER) == POOL_MANAGER, "PositionManager names a different PoolManager");
        // P8.
        require(msg.sender.balance >= MIN_DEPLOYER_BALANCE, "deployer underfunded for gas");
        // P9. .env against the reviewed constants.
        require(c.treasury == INTENDED_TREASURY, "ARGUS_V4_HOOKED_TREASURY is not the reviewed treasury");
        require(c.treasuryBps == INTENDED_TREASURY_BPS, "treasuryBps is not the reviewed value");
        require(c.devBuyMaxBps == INTENDED_DEV_BUY_MAX_BPS, "devBuyMaxBps is not the reviewed value");
        require(c.admin == INTENDED_ADMIN, "ARGUS_V4_HOOKED_ADMIN is not the reviewed Safe");
        require(INTENDED_ADMIN.code.length > 0, "the admin Safe has no code at the pinned address");
        // P10. The reviewed constants against live Portal #6.
        _assertSameAsPortal6();
        // P11 to P13.
        require(HOOK_FLAGS_REQUIRED == ArgusV4HookFlags.REQUIRED, "the hook permission set is not the reviewed 0x2044");
        require(_decimalsOf(DEFAULT_QUOTE) == QUOTE_DECIMALS, "quote asset does not report 6 decimals");
        require(
            keccak256(type(ArgusV4TaxHook).creationCode) == EXPECTED_HOOK_CREATION_KECCAK,
            "the hook creation code is not the reviewed 0x20806181: a new hook line, review it as one"
        );
        // P14, P14b, P15.
        _assertDevBuyLibrary(address(ArgusV4DevBuyERC20));
        _assertCurveLibrary(address(ArgusV4Curve));
        _assertReusedLocker();
        // P16. The route the Safe will queue first, against the live chain.
        _assertArgusRouteSeed();
    }

    /// @notice The ARGUS route the Safe queues first. See
    ///         {ARGUS_ROUTE_MAX_PER_WINDOW} for its ceiling.
    function argusRouteSeed() public pure returns (QuoteRoute memory) {
        return QuoteRoute({
            venue: QuoteVenue.V3,
            quote: ARGUS,
            pool: ARGUS_V3_POOL,
            usdc: DEFAULT_QUOTE,
            fee: INTENDED_SEEDED_TIER_FEE,
            tickSpacing: 0,
            surchargeBps: ARGUS_ROUTE_SURCHARGE_BPS,
            maxPerWindow: ARGUS_ROUTE_MAX_PER_WINDOW
        });
    }

    /// @dev The registry's own route rules, asked of the live chain before
    ///      anything is deployed, so a seed the Safe would have refused at
    ///      execute is refused here instead. The registry re-checks all of it.
    function _assertArgusRouteSeed() internal view {
        QuoteRoute memory r = argusRouteSeed();
        require(
            IUniswapV3Factory(V3_FACTORY).getPool(ARGUS, DEFAULT_QUOTE, r.fee) == ARGUS_V3_POOL,
            "the ARGUS seed's pool is not the canonical ARGUS/USDC 1% pool"
        );
        (bool ok, bytes memory ret) = ARGUS.staticcall(abi.encodeWithSignature("currentTaxes()"));
        require(ok && ret.length >= 64, "ARGUS does not report its taxes");
        (, uint16 sellTax) = abi.decode(ret, (uint16, uint16));
        require(
            sellTax <= r.surchargeBps,
            "ARGUS's sell tax is above the seed's surcharge buffer: every conversion would be refused"
        );
        require(r.surchargeBps <= 1_000 && r.maxPerWindow != 0, "the ARGUS seed's buffer or ceiling");
        // The registry's own ceiling rule (review B, N-6), asked here first.
        (bool okSupply, bytes memory supply) = ARGUS.staticcall(abi.encodeWithSignature("totalSupply()"));
        require(okSupply && supply.length >= 32, "ARGUS does not report its supply");
        require(
            r.maxPerWindow <= abi.decode(supply, (uint256)),
            "the ARGUS seed's ceiling is above ARGUS's whole supply"
        );
    }

    function _assertSameAsPortal6() internal view {
        require(PORTAL6.code.length > 0, "no Portal #6 at the pinned address");
        IArgusV4Portal6Values p6 = IArgusV4Portal6Values(PORTAL6);
        require(p6.admin() == INTENDED_ADMIN, "INTENDED_ADMIN is not Portal #6's admin");
        require(p6.treasury() == INTENDED_TREASURY, "INTENDED_TREASURY is not Portal #6's treasury");
        require(p6.treasuryBps() == INTENDED_TREASURY_BPS, "INTENDED_TREASURY_BPS is not Portal #6's");
        require(p6.devBuyMaxBps() == INTENDED_DEV_BUY_MAX_BPS, "INTENDED_DEV_BUY_MAX_BPS is not Portal #6's");
    }

    function _assertReusedLocker() internal view {
        require(REUSED_LOCKER_IMPL.code.length > 0, "the reused locker implementation has no code");
        require(
            REUSED_LOCKER_IMPL.codehash == keccak256(type(ArgusV4HookedLocker).runtimeCode),
            "the reused locker implementation is not this repository's ArgusV4HookedLocker"
        );
    }

    function _refuseLinkedLibraryOverride() internal view {
        string memory json = vm.readFile(HOOK_ARTIFACT);
        bytes memory fromArtifact = abi.decode(vm.parseJson(json, ".bytecode.object"), (bytes));
        require(
            keccak256(fromArtifact) == keccak256(type(ArgusV4TaxHook).creationCode),
            "the hook artifact on disk is not this compilation: stale out/, or a non-default --out"
        );
        string memory metadata = abi.decode(vm.parseJson(json, ".rawMetadata"), (string));
        require(vm.contains(metadata, EMPTY_LIBRARY_MAP), "this build carries a --libraries map");
    }

    /*//////////////////////////////////////////////////////////////
                                 DEPLOY
    //////////////////////////////////////////////////////////////*/

    /// @dev SIX `new` EXPRESSIONS, in dependency order: the reward registry
    ///      before the token that names it; the route registry and converter
    ///      before the splitter that names them; everything before the Portal.
    ///      The forwarder is not one of them: the registry's constructor
    ///      creates it and fixes it as the keeper, so it is read back here.
    function _deploy(Config memory c) internal returns (Deployed memory d) {
        d.launchConfig = new ArgusV4LaunchConfig();
        d.tokenImpl = address(new ArgusV4LaunchToken7(POOL_MANAGER, DEFAULT_QUOTE, d.launchConfig));
        d.lockerImpl = REUSED_LOCKER_IMPL;
        d.registry = new ArgusQuoteRouteRegistry(c.admin, DEFAULT_QUOTE, V3_FACTORY, V2_FACTORY, STATE_VIEW);
        d.forwarder = ArgusKeeperForwarder(d.registry.keeper());
        d.converter = new ArgusUsdcConverter(DEFAULT_QUOTE, POOL_MANAGER, STATE_VIEW);
        d.splitterImpl = address(new ArgusV4HookedSplitter7(address(d.registry), address(d.converter), DEFAULT_QUOTE));
        d.portal = _deployPortal(d, c);
    }

    /// @dev 🔴 TWELVE ARGUMENTS IN THE CONSTRUCTOR'S DECLARED ORDER. {_assertPortalArguments}
    ///      reads all twelve back.
    function _deployPortal(Deployed memory d, Config memory c) internal returns (ArgusV4Portal7) {
        return new ArgusV4Portal7(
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
            c.admin,
            IArgusQuoteRouteRegistry(address(d.registry))
        );
    }

    /*//////////////////////////////////////////////////////////////
                               POSTFLIGHT
    //////////////////////////////////////////////////////////////*/

    function _postflight(Deployed memory d, Config memory c) internal view {
        _postflightChecks(d, c);
        _assertOwnLaunchConfig(d, c);
    }

    /// @dev Everything {verify} can also check against a Portal that has been
    ///      live for a while. The launch-config population sample is not here:
    ///      it goes stale with the first `setConfig`.
    function _postflightChecks(Deployed memory d, Config memory c) internal view {
        _assertPortalArguments(d, c);
        _assertForwarder(d, c);
        _assertRegistry(d, c);
        _assertConverter(d);
        _assertSplitter(d);
        _assertTokenImplementation(d);
        _assertImplementations(d);
        _assertHookProvenance(d);
        _assertHookPredicate(d);
    }

    /// @dev THE TWELVE, then the values the Portal sets for itself.
    function _assertPortalArguments(Deployed memory d, Config memory c) internal view {
        ArgusV4Portal7 p = d.portal;
        require(address(p.poolManager()) == POOL_MANAGER, "portal.poolManager()");
        require(address(p.positionManager()) == POSITION_MANAGER, "portal.positionManager()");
        require(address(p.stateView()) == STATE_VIEW, "portal.stateView()");
        require(p.tokenImpl() == d.tokenImpl, "portal.tokenImpl() is not the token this script deployed");
        require(p.lockerImpl() == REUSED_LOCKER_IMPL, "portal.lockerImpl() is not the reviewed reused locker");
        require(p.splitterImpl() == d.splitterImpl, "portal.splitterImpl() is not the splitter this script deployed");
        require(p.defaultQuoteAsset() == DEFAULT_QUOTE, "portal.defaultQuoteAsset() is not Arc USDC");
        require(p.treasury() == c.treasury && p.treasury() == INTENDED_TREASURY, "portal.treasury()");
        require(p.treasuryBps() == c.treasuryBps && p.treasuryBps() == INTENDED_TREASURY_BPS, "portal.treasuryBps()");
        require(
            p.devBuyMaxBps() == c.devBuyMaxBps && p.devBuyMaxBps() == INTENDED_DEV_BUY_MAX_BPS, "portal.devBuyMaxBps()"
        );
        require(p.admin() == c.admin && p.admin() == INTENDED_ADMIN, "portal.admin()");
        require(address(p.registry()) == address(d.registry), "portal.registry() is not the registry this script deployed");

        require(p.timelockDelay() == INTENDED_TIMELOCK_DELAY, "portal.timelockDelay() is not the reviewed 4 hours");
        (uint32 pendingDelay, uint64 pendingEta) = p.pendingTimelockDelay();
        require(pendingDelay == 0 && pendingEta == 0, "portal has a timelock raise pending at deploy");
        require(p.quoteApproved(DEFAULT_QUOTE), "portal.quoteApproved(0x3600) is false: no launch could be made");
        require(p.MAX_TAX_BPS() == INTENDED_MAX_TAX_BPS, "portal.MAX_TAX_BPS() is not the reviewed 1000");
        require(p.LAUNCH_STRUCT_WORDS() == INTENDED_LAUNCH_STRUCT_WORDS, "portal.LAUNCH_STRUCT_WORDS() is not 11");
    }

    /// @notice The keeper forwarder: the registry's own CREATE, the Safe its
    ///         admin, this tree's runtime.
    /// @dev The registry creates it in its constructor and has no setter, so
    ///      `registry.keeper()` can only ever be the address at the registry's
    ///      nonce 1 (SPEC_PORTAL7.md §3.5, D9). Identity is checked FIRST, so a
    ///      record naming any other contract fails as the wrong address before
    ///      any byte is compared.
    function _assertForwarder(Deployed memory d, Config memory c) internal view {
        address f = address(d.forwarder);
        require(
            f == vm.computeCreateAddress(address(d.registry), 1) && f == d.registry.keeper(),
            "the registry's keeper is not the forwarder it created at its nonce 1"
        );
        require(
            d.forwarder.admin() == c.admin && d.forwarder.admin() == INTENDED_ADMIN,
            "forwarder.admin() is not the reviewed Safe"
        );
        _assertMaskedRuntime(f, "out/ArgusKeeperForwarder.sol/ArgusKeeperForwarder.json", "forwarder");
    }

    /// @notice The route registry: its five immutables, its constants, its
    ///         runtime, and that it holds nothing yet.
    function _assertRegistry(Deployed memory d, Config memory c) internal view {
        ArgusQuoteRouteRegistry r = d.registry;
        require(r.admin() == c.admin && r.admin() == INTENDED_ADMIN, "registry.admin() is not the reviewed Safe");
        require(r.usdc() == DEFAULT_QUOTE, "registry.usdc() is not Arc USDC");
        require(r.v3Factory() == V3_FACTORY, "registry.v3Factory() is not the canonical v3 factory");
        require(r.v2Factory() == V2_FACTORY, "registry.v2Factory() is not the canonical v2 factory");
        require(r.stateView() == STATE_VIEW, "registry.stateView() is not the pinned StateView");
        require(r.SEEDED_TIER_FEE() == INTENDED_SEEDED_TIER_FEE, "registry.SEEDED_TIER_FEE() moved");
        require(r.SEEDED_TIER_CAP_PPM() == INTENDED_SEEDED_TIER_CAP_PPM, "registry.SEEDED_TIER_CAP_PPM() moved");
        require(
            r.tierCapPpm(QuoteVenue.V3, INTENDED_SEEDED_TIER_FEE) == INTENDED_SEEDED_TIER_CAP_PPM,
            "registry: the seeded (v3, 1%) tier does not carry the reviewed 5,000 ppm"
        );
        require(r.ROUTE_DELAY() == INTENDED_ROUTE_DELAY, "registry.ROUTE_DELAY() moved");
        _assertMaskedRuntime(address(r), "out/ArgusQuoteRouteRegistry.sol/ArgusQuoteRouteRegistry.json", "registry");
    }

    function _assertConverter(Deployed memory d) internal view {
        ArgusUsdcConverter cv = d.converter;
        require(cv.usdc() == DEFAULT_QUOTE, "converter.usdc() is not Arc USDC");
        require(cv.poolManager() == POOL_MANAGER, "converter.poolManager() is not the pinned PoolManager");
        require(cv.stateView() == STATE_VIEW, "converter.stateView() is not the pinned StateView");
        _assertMaskedRuntime(address(cv), "out/ArgusUsdcConverter.sol/ArgusUsdcConverter.json", "converter");
    }

    /// @notice 🔴 The splitter is #7's, bound to THIS registry and converter,
    ///         and is NOT #6's.
    function _assertSplitter(Deployed memory d) internal view {
        require(d.splitterImpl.code.length > 0, "splitterImpl has no code");
        require(d.splitterImpl != PORTAL6_SPLITTER_IMPL, "splitterImpl is Portal #6's live splitter");
        require(
            d.splitterImpl.codehash != keccak256(type(ArgusV4HookedSplitter6).runtimeCode),
            "splitterImpl is Portal #6's ArgusV4HookedSplitter6, which has no second hop"
        );
        ArgusV4HookedSplitter7 s = ArgusV4HookedSplitter7(d.splitterImpl);
        require(s.registry() == address(d.registry), "splitter.registry() is not the deployed registry");
        require(s.converter() == address(d.converter), "splitter.converter() is not the deployed converter");
        require(s.defaultQuoteAsset() == DEFAULT_QUOTE, "splitter.defaultQuoteAsset() is not Arc USDC");
        require(s.STALE_AFTER() == INTENDED_STALE_AFTER, "splitter.STALE_AFTER() is not the reviewed 7 days");
        _assertMaskedRuntime(d.splitterImpl, "out/ArgusV4HookedSplitter7.sol/ArgusV4HookedSplitter7.json", "splitter");
    }

    function _assertTokenImplementation(Deployed memory d) internal view {
        ArgusV4LaunchToken7 t = ArgusV4LaunchToken7(d.tokenImpl);
        require(t.poolManager() == POOL_MANAGER, "token.poolManager()");
        require(t.defaultQuoteAsset() == DEFAULT_QUOTE, "token.defaultQuoteAsset() is not Arc USDC");
        require(t.quoteAsset() == address(0), "tokenImpl answers a non-zero quoteAsset()");
        require(address(t.launchConfig()) == address(d.launchConfig), "token.launchConfig()");
        require(t.trackerImpl() == d.trackerImpl, "token.trackerImpl()");
        _assertMaskedRuntime(d.tokenImpl, "out/ArgusV4LaunchToken7.sol/ArgusV4LaunchToken7.json", "tokenImpl");
    }

    /// @dev The three with no immutables, by exact runtime; then distinctness.
    function _assertImplementations(Deployed memory d) internal view {
        require(
            d.trackerImpl.codehash == keccak256(type(ArgusV4RewardTracker6).runtimeCode),
            "trackerImpl is not this repository's ArgusV4RewardTracker6"
        );
        require(
            address(d.launchConfig).codehash == keccak256(type(ArgusV4LaunchConfig).runtimeCode),
            "launchConfig is not this repository's ArgusV4LaunchConfig"
        );
        require(
            d.lockerImpl.codehash == keccak256(type(ArgusV4HookedLocker).runtimeCode),
            "lockerImpl is not this repository's ArgusV4HookedLocker"
        );
        address[9] memory a = [
            address(d.launchConfig),
            d.trackerImpl,
            d.tokenImpl,
            d.lockerImpl,
            address(d.forwarder),
            address(d.registry),
            address(d.converter),
            d.splitterImpl,
            address(d.portal)
        ];
        for (uint256 i; i < 9; ++i) {
            for (uint256 j = i + 1; j < 9; ++j) {
                require(a[i] != a[j], "two of the nine addresses collide");
            }
        }
    }

    function _assertOwnLaunchConfig(Deployed memory d, Config memory c) internal view {
        address[2] memory sample = [msg.sender, c.treasury];
        for (uint256 i; i < sample.length; ++i) {
            (RewardMode mode, uint96 minShare) = d.launchConfig.configFor(sample[i]);
            require(mode == RewardMode.NONE && minShare == 0, "the launch registry already carries a config");
            require(!d.forwarder.isKeeper(sample[i]), "the forwarder accepts a key at birth");
        }
        require(!d.forwarder.isKeeper(c.admin), "the forwarder accepts the Safe as a key at birth");
    }

    /// @notice Compare `deployed`'s runtime with the artifact's, byte for byte,
    ///         after zeroing every immutable range on both sides.
    /// @dev The ranges come from the artifact's own `immutableReferences`, so
    ///      nothing here is a hand-written offset. The getters checked beside
    ///      each call prove what the masked ranges hold.
    function _assertMaskedRuntime(address deployed, string memory artifact, string memory label) internal view {
        string memory json = vm.readFile(artifact);
        bytes memory want = vm.parseJsonBytes(json, ".deployedBytecode.object");
        bytes memory got = deployed.code;
        require(got.length == want.length, string.concat(label, ": runtime length differs from out/"));
        string[] memory ids = vm.parseJsonKeys(json, ".deployedBytecode.immutableReferences");
        for (uint256 i; i < ids.length; ++i) {
            ImmutableRange[] memory rs = abi.decode(
                vm.parseJson(json, string.concat(".deployedBytecode.immutableReferences.", ids[i])),
                (ImmutableRange[])
            );
            for (uint256 k; k < rs.length; ++k) {
                for (uint256 b = rs[k].start; b < rs[k].start + rs[k].length; ++b) {
                    got[b] = 0;
                    want[b] = 0;
                }
            }
        }
        require(keccak256(got) == keccak256(want), string.concat(label, ": runtime differs from out/ outside its immutables"));
    }

    /*//////////////////////////////////////////////////////////////
                    THE HOOK: PROVENANCE AND PREDICATE
    //////////////////////////////////////////////////////////////*/

    function _assertHookProvenance(Deployed memory d) internal view {
        ArgusV4Portal7 p = d.portal;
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
        require(
            keccak256(_hookStoreOf(p).code) == keccak256(abi.encodePacked(bytes1(0x00), type(ArgusV4TaxHook).creationCode)),
            "the hook code store at the Portal's nonce 1 does not hold 0x00 || this repository's hook"
        );
    }

    function _assertHookPredicate(Deployed memory d) internal view {
        ArgusV4Portal7 p = d.portal;
        bytes32 initHash = p.hookInitCodeHash(p.predictSplitter(msg.sender, bytes32(0)), HOOK_PROBE_TAX_BPS, HOOK_PROBE_TAX_BPS, DEFAULT_QUOTE);
        (bytes32 goodSalt, address mined) = _mine(address(p), msg.sender, initHash);
        (address fromPortal, uint160 mask, bool valid) =
            p.predictHook(msg.sender, bytes32(0), goodSalt, HOOK_PROBE_TAX_BPS, HOOK_PROBE_TAX_BPS, DEFAULT_QUOTE);
        require(fromPortal == mined, "the miner and the Portal disagree on the hook address");
        require(valid && mask == HOOK_FLAGS_REQUIRED, "the Portal refuses an address this script mined for it");
        bool sawRefusal;
        for (uint256 i = 1; i <= 8; ++i) {
            (,, bool v) =
                p.predictHook(msg.sender, bytes32(0), bytes32(i), HOOK_PROBE_TAX_BPS, HOOK_PROBE_TAX_BPS, DEFAULT_QUOTE);
            if (!v) {
                sawRefusal = true;
                break;
            }
        }
        require(sawRefusal, "the Portal's hook predicate accepted eight unmined salts: it cannot refuse");
    }

    function _mine(address portal, address creator, bytes32 initHash) internal pure returns (bytes32, address) {
        uint256 fmp;
        assembly ("memory-safe") {
            fmp := mload(0x40)
        }
        for (uint256 i = 1; i < 2_000_000; ++i) {
            bytes32 hs = bytes32(i);
            bytes32 c2 = keccak256(abi.encode(creator, hs));
            address cand = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), portal, c2, initHash)))));
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == HOOK_FLAGS_REQUIRED) return (hs, cand);
            assembly {
                mstore(0x40, fmp)
            }
        }
        revert("no hook salt found in 2,000,000 tries");
    }

    function _hookStoreOf(ArgusV4Portal7 p) internal pure returns (address) {
        return vm.computeCreateAddress(address(p), 1);
    }

    /*//////////////////////////////////////////////////////////////
                        THE TWO LINKED LIBRARIES
    //////////////////////////////////////////////////////////////*/

    function _assertDevBuyLibrary(address lib) internal view {
        require(lib.code.length > 0, "the ArgusV4DevBuyERC20 library address has no code");
        bytes memory want = type(ArgusV4DevBuyERC20).runtimeCode;
        require(want.length > 21 && uint8(want[0]) == 0x73, "ArgusV4DevBuyERC20 is not a public library");
        bytes20 self = bytes20(lib);
        for (uint256 i; i < 20; ++i) {
            want[1 + i] = self[i];
        }
        require(lib.codehash == keccak256(want), "the linked ArgusV4DevBuyERC20 is not this repository's");
    }

    function _assertCurveLibrary(address lib) internal view {
        require(lib.code.length > 0, "the ArgusV4Curve library address has no code");
        bytes memory want = type(ArgusV4Curve).runtimeCode;
        require(want.length > 21 && uint8(want[0]) == 0x73, "ArgusV4Curve is not a public library");
        bytes20 self = bytes20(lib);
        for (uint256 i; i < 20; ++i) {
            want[1 + i] = self[i];
        }
        require(lib.codehash == keccak256(want), "the linked ArgusV4Curve is not this repository's");
    }

    /*//////////////////////////////////////////////////////////////
                            LOW-LEVEL READS
    //////////////////////////////////////////////////////////////*/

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

    function _thisRunBroadcast() internal view returns (bool) {
        return vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume);
    }

    function _report(Deployed memory d) internal view {
        bool landed = _thisRunBroadcast();
        console2.log("");
        if (landed) {
            console2.log("=== Argus Portal #7: DEPLOYED (broadcast) ===");
        } else {
            console2.log("=== Argus Portal #7: SIMULATED - NOTHING WAS DEPLOYED ===");
            console2.log("Every CREATE address below moves if the deployer sends anything first.");
            console2.log("DO NOT RECORD ANY ADDRESS FROM THIS RUN.");
        }
        console2.log("chain             ", block.chainid);
        console2.log("block             ", block.number);
        console2.log("deployer          ", msg.sender);
        _reportAddresses(d);
        _reportByHand(d);
    }

    function _reportAddresses(Deployed memory d) internal view {
        console2.log("");
        console2.log("THE ADDRESSES");
        console2.log("ArgusV4LaunchConfig      NEW    ", address(d.launchConfig));
        console2.log("ArgusV4RewardTracker6    NEW    ", d.trackerImpl);
        console2.log("ArgusV4LaunchToken7      NEW    ", d.tokenImpl);
        console2.log("ArgusV4HookedLocker      REUSED ", d.lockerImpl);
        console2.log("ArgusKeeperForwarder     NEW    ", address(d.forwarder));
        console2.log("ArgusQuoteRouteRegistry  NEW    ", address(d.registry));
        console2.log("ArgusUsdcConverter       NEW    ", address(d.converter));
        console2.log("ArgusV4HookedSplitter7   NEW    ", d.splitterImpl);
        console2.log("ArgusV4Portal7           NEW    ", address(d.portal));
        console2.log("hook code store          NEW    ", _hookStoreOf(d.portal));
        console2.log("ArgusV4DevBuyERC20       LINKED ", address(ArgusV4DevBuyERC20));
        console2.log("ArgusV4Curve             LINKED ", address(ArgusV4Curve));
    }

    function _reportByHand(Deployed memory d) internal view {
        QuoteRoute memory seed = argusRouteSeed();
        console2.log("");
        console2.log("WHAT THIS SCRIPT HAS NOT DONE, AND THE SAFE MUST");
        console2.log("1. RECORD the addresses in DEPLOYED.md, then verify(address) and");
        console2.log("   node tools/v4-hooked-deploy/verify-portal7-bytecode.mjs --rpc <url> --portal <portal>.");
        console2.log("2. THE REGISTRY IS EMPTY. Until the Safe wires it only USDC launches work:");
        console2.log("     forwarder.setKeeper(<keeper key>, true)         instant; rotate the same way");
        console2.log("       forwarder (the registry's own, fixed):", address(d.forwarder));
        console2.log("     the forwarder meters a window PER ROUTE, so every launch on one pool shares");
        console2.log("     one ceiling. To cut a route's rate later, instantly:");
        console2.log("       forwarder.lowerRouteCeiling(routeKey, ceiling)");
        console2.log("     Raising it again is queueRouteCeiling then executeRouteCeiling, 4 hours.");
        console2.log("     A cap can only narrow what a launch froze; routeKey is forwarder.routeKeyOf(route).");
        console2.log("     registry.queueRoute(ARGUS, seed)                then wait 4 hours");
        console2.log("       calldata:", vm.toString(abi.encodeCall(ArgusQuoteRouteRegistry.queueRoute, (ARGUS, seed))));
        console2.log("     registry.executeRoute(ARGUS, routeHash)");
        console2.log("       routeHash:", vm.toString(keccak256(abi.encode(seed))));
        console2.log("     portal.approveQuote(ARGUS)                      instant");
        console2.log("   The seed's ceiling, ARGUS wei (SPEC_PORTAL7.md 6.3):", seed.maxPerWindow);
        console2.log("   The keep-list starts empty (SPEC_QUOTE_AUTO_ADMISSION.md 5b). The only tier is v3 at 1%.");
        console2.log("3. THE KEEPER must learn forwarder.convert(splitter, amountIn, minOut) with an");
        console2.log("   off-chain minOut, and to collect non-USDC launches. Without it, queued shares");
        console2.log("   wait for the 7-day fallback.");
        console2.log("4. HOOK SALTS must be mined against THIS Portal's splitterImpl.");
    }
}
