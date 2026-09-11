// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {DeployPortal7} from "../../script/DeployPortal7.s.sol";
import {ArgusV4Portal7, V4HookedLaunchParams7} from "../../src/ArgusV4Portal7.sol";
import {V4TokenMeta} from "../../src/ArgusV4Portal.sol";
import {ArgusV4HookedSplitter7} from "../../src/ArgusV4HookedSplitter7.sol";
import {ArgusQuoteRouteRegistry} from "../../src/ArgusQuoteRouteRegistry.sol";
import {ArgusKeeperForwarder} from "../../src/ArgusKeeperForwarder.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken7} from "../../src/ArgusV4LaunchToken7.sol";
import {ArgusV4RewardTracker6} from "../../src/ArgusV4RewardTracker6.sol";
import {QuoteRoute, QuoteVenue} from "../../src/interfaces/IArgusQuoteRoutes.sol";
import {ArgusV4HookFlags} from "../../src/ArgusV4TaxHook.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";

/// @dev Exposes the script's internals so the tests drive the REAL script.
contract DeployPortal7Harness is DeployPortal7 {
    function deploy(Config memory c) external returns (Deployed memory) {
        return _deploy(c);
    }

    function preflight(Config memory c) external view {
        _preflight(c);
    }

    function postflight(Deployed memory d, Config memory c) external view {
        _postflight(d, c);
    }

    function readBack(ArgusV4Portal7 p) external view returns (Deployed memory) {
        return _readBack(p);
    }

    /// @dev What {verify} runs, fed the config directly rather than from .env.
    function postflightChecks(Deployed memory d, Config memory c) external view {
        _postflightChecks(d, c);
    }

    function assertSplitter(Deployed memory d) external view {
        _assertSplitter(d);
    }

    function assertMaskedRuntime(address a, string memory artifact) external view {
        _assertMaskedRuntime(a, artifact, "probe");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    REHEARSAL FOR `script/DeployPortal7.s.sol` AGAINST REAL ARC STATE

    PIN 20,357,000, the fork suite's. Nothing here broadcasts; everything is
    created on the fork. The config is the script's own reviewed values, fed
    directly: `.env` is not read, so no permanent value in this file came
    from anywhere but the script.

      D1  the preflight accepts the reviewed config at the pin
      D2  deploy, postflight, and a read-back from the Portal alone
      D3  the masked runtime check refuses the wrong contract (the control)
      D4  the negative splitter check refuses Portal #6's splitter by name
      D5  the Safe's post-deploy wiring, from the script's own ARGUS route
          seed, then a first ARGUS launch that converts through the
          registry's own forwarder at the seeded tier's cap and the seed's
          ceiling
      D6  verify() reads the forwarder back through the registry's keeper
          and proves it is the registry's own CREATE; a record naming any
          other contract is refused (the control)
      D7  the seed's preflight check refuses a sell tax above its buffer
          (the control that the check is not vacuous)
//////////////////////////////////////////////////////////////////////////*/

contract DeployPortal7ScriptTest is Test {
    uint256 internal constant PIN = 20_357_000;
    address internal constant SAFE = 0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB;
    address internal constant ARGUS = 0xeCe5cA8bf9220718E5727754026757512212cb3c;
    address internal constant ARGUS_POOL = 0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02;
    address internal constant PORTAL6_SPLITTER = 0x6c8f50b8895d5a22c97E611B8F9678a09d045B16;
    address internal constant KEY = address(0x4EE9);

    DeployPortal7Harness internal harness;

    function setUp() public {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);
        ArcPrecompiles.install();
        harness = new DeployPortal7Harness();
        // The harness is the deployer the preflight measures. It is a contract
        // this test just created and holds no USDC, so a native deal cannot
        // overwrite a USDC balance it was about to spend.
        vm.deal(address(harness), 10e18);
    }

    function _config() internal pure returns (DeployPortal7.Config memory c) {
        c = DeployPortal7.Config({
            treasury: 0x934DEA9Ab179De155db10519aA89a8C418C50705,
            treasuryBps: 1_000,
            devBuyMaxBps: 10_000,
            admin: SAFE
        });
    }

    function _deployed() internal returns (DeployPortal7.Deployed memory d) {
        d = harness.deploy(_config());
        d.trackerImpl = ArgusV4LaunchToken7(d.tokenImpl).trackerImpl();
    }

    function test_D1_preflightAcceptsTheReviewedConfig() public {
        vm.prank(address(harness));
        harness.preflight(_config());
    }

    function test_D2_deployPostflightAndReadBack() public {
        DeployPortal7.Deployed memory d = _deployed();
        vm.prank(address(harness));
        harness.postflight(d, _config());

        DeployPortal7.Deployed memory r = harness.readBack(d.portal);
        assertEq(address(r.registry), address(d.registry), "registry read back");
        assertEq(address(r.converter), address(d.converter), "converter read back");
        assertEq(r.splitterImpl, d.splitterImpl, "splitter read back");
        assertEq(r.tokenImpl, d.tokenImpl, "token read back");
        assertEq(r.trackerImpl, d.trackerImpl, "tracker read back");
        assertEq(address(r.forwarder), address(d.forwarder), "the forwarder did not read back from the registry");
        assertEq(
            address(d.forwarder),
            vm.computeCreateAddress(address(d.registry), 1),
            "the forwarder is not the registry's own CREATE at nonce 1"
        );
        assertEq(address(d.registry.admin()), SAFE, "the registry's admin is not the Safe");
        assertEq(d.forwarder.admin(), SAFE, "the forwarder's admin is not the Safe");
    }

    /// @notice D3. THE CONTROL FOR THE MASKED CHECK: the converter's runtime
    ///     compared against the REGISTRY's artifact is refused, and against its
    ///     own is accepted - so the check can see a difference.
    function test_D3_theMaskedRuntimeCheckSeesADifference() public {
        DeployPortal7.Deployed memory d = _deployed();
        harness.assertMaskedRuntime(address(d.converter), "out/ArgusUsdcConverter.sol/ArgusUsdcConverter.json");
        vm.expectRevert();
        harness.assertMaskedRuntime(address(d.converter), "out/ArgusQuoteRouteRegistry.sol/ArgusQuoteRouteRegistry.json");
    }

    function test_D4_theSplitterCheckRefusesPortalSixsSplitterByName() public {
        DeployPortal7.Deployed memory d = _deployed();
        d.splitterImpl = PORTAL6_SPLITTER;
        vm.expectRevert(bytes("splitterImpl is Portal #6's live splitter"));
        harness.assertSplitter(d);
    }

    /// @dev The Safe's wiring, exactly as the report prints it: the registry's
    ///      own forwarder accepts one key, the seed is queued, executed by its
    ///      hash, and ARGUS approved. There is no keeper to point anywhere.
    function _wire(DeployPortal7.Deployed memory d) internal returns (QuoteRoute memory r) {
        r = harness.argusRouteSeed();
        vm.startPrank(SAFE);
        d.forwarder.setKeeper(KEY, true);
        d.registry.queueRoute(ARGUS, r);
        d.portal.approveQuote(ARGUS);
        vm.stopPrank();
        vm.warp(block.timestamp + 4 hours);
        vm.prank(SAFE);
        d.registry.executeRoute(ARGUS, keccak256(abi.encode(r)));
    }

    /// @notice D5. What the Safe does after the run, then the first launch.
    ///     Before the wiring an ARGUS launch is refused (no approval); after it,
    ///     a launch converts through the forwarder at the seeded tier's cap and
    ///     the seed's ceiling.
    function test_D5_theSafeWiresTheRegistryThenAnArgusLaunchConverts() public {
        DeployPortal7.Deployed memory d = _deployed();
        ArgusV4Portal7 p = d.portal;
        assertEq(d.registry.keeper(), address(d.forwarder), "the registry's keeper is not its own forwarder at birth");
        assertFalse(p.quoteApproved(ARGUS), "ARGUS is approved at birth");

        QuoteRoute memory r = _wire(d);
        assertEq(r.pool, ARGUS_POOL, "the seed's pool");
        assertEq(r.maxPerWindow, 280_000e18, "the seed's ceiling is not the sized 280,000 ARGUS");

        address creator = address(0xC4EA7E5);
        vm.prank(creator);
        d.launchConfig.setConfig(RewardConfig({mode: RewardMode.QUOTE, minimumShareBalance: 0}));
        address token = _launchArgus(p, creator);
        (,,,,, address splitter,,,,,) = p.launches(token);
        ArgusV4HookedSplitter7 s = ArgusV4HookedSplitter7(splitter);
        assertTrue(s.converts(), "the first ARGUS launch does not convert");
        assertEq(s.keeper(), address(d.forwarder), "the first launch did not freeze the forwarder");
        assertEq(s.convertCapPpm(), 5_000, "the first launch did not freeze the seeded cap");
        assertEq(s.route().maxPerWindow, 280_000e18, "the first launch did not freeze the seed's ceiling");
        assertEq(
            ArgusV4RewardTracker6(payable(ArgusV4LaunchToken7(token).rewardTracker())).payoutAsset(),
            ArgusUnits.USDC,
            "the first ARGUS launch's tracker does not pay USDC"
        );
    }

    /// @notice D6. verify() reads the forwarder back through `registry.keeper()`
    ///     and checks it is the registry's own CREATE, the Safe's, and this
    ///     tree's runtime. The control: a record naming another contract as the
    ///     forwarder (the converter) is refused by the identity check, before
    ///     any byte is compared.
    function test_D6_verifyChecksTheRegistrysOwnForwarder() public {
        DeployPortal7.Deployed memory d = _deployed();
        _wire(d);
        DeployPortal7.Deployed memory r = harness.readBack(d.portal);
        assertEq(address(r.forwarder), address(d.forwarder), "the forwarder did not read back");
        r.trackerImpl = d.trackerImpl;
        vm.prank(address(harness));
        harness.postflightChecks(r, _config());

        r.forwarder = ArgusKeeperForwarder(address(d.converter));
        vm.expectRevert(bytes("the registry's keeper is not the forwarder it created at its nonce 1"));
        vm.prank(address(harness));
        harness.postflightChecks(r, _config());
    }

    /// @notice D7. THE SEED'S PREFLIGHT IS NOT VACUOUS: with ARGUS reporting a
    ///     2% sell tax the 1% buffer would refuse every conversion, and the
    ///     preflight refuses before anything is deployed.
    function test_D7_theSeedPreflightRefusesATaxAboveItsBuffer() public {
        vm.mockCall(ARGUS, abi.encodeWithSignature("currentTaxes()"), abi.encode(uint16(100), uint16(200)));
        vm.expectRevert(bytes("ARGUS's sell tax is above the seed's surcharge buffer: every conversion would be refused"));
        vm.prank(address(harness));
        harness.preflight(_config());
    }

    function _launchArgus(ArgusV4Portal7 p, address creator) internal returns (address) {
        bytes32 s;
        for (uint256 i; i < 4096; ++i) {
            try p.predictToken(creator, bytes32(i), address(0xFFFF), ARGUS) returns (address) {
                s = bytes32(i);
                break;
            } catch {}
        }
        bytes32 initHash = p.hookInitCodeHash(p.predictSplitter(creator, s), 500, 500, ARGUS);
        bytes32 hs;
        for (uint256 i = 1; i < 2_000_000; ++i) {
            bytes32 c2 = keccak256(abi.encode(creator, bytes32(i)));
            address cand =
                address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(p), c2, initHash)))));
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == ArgusV4HookFlags.REQUIRED) {
                hs = bytes32(i);
                break;
            }
        }
        V4HookedLaunchParams7 memory lp = V4HookedLaunchParams7({
            name: "First",
            symbol: "FIRST",
            totalSupply: 1e27,
            startFdvUsdc6: 1_625_000e18,
            bondFdvUsdc6: 29_250_000e18,
            buyTaxBps: 500,
            sellTaxBps: 500,
            creatorBps: 5_000,
            burnBps: 0,
            dividendBps: 5_000,
            liquidityBps: 0,
            devBuyQuote: 0,
            quoteAsset: ARGUS,
            expectConvert: 2
        });
        V4TokenMeta memory m;
        vm.prank(creator);
        return p.launch(lp, m, s, hs);
    }
}
