// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {DeployArgusInfra} from "../../script/DeployArgusInfra.s.sol";
import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {ArgusFeeLocker} from "../../src/ArgusFeeLocker.sol";
import {ArgusPortal, LaunchParams, TokenMeta} from "../../src/ArgusPortal.sol";
import {ArgusTaxProcessor} from "../../src/ArgusTaxProcessor.sol";
import {ArgusTaxToken} from "../../src/ArgusTaxToken.sol";
import {INonfungiblePositionManager, IUniswapV3Factory} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusConstants, TaxConfig} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";

/// @dev Exposes the script's internals so a test drives the real deploy sequence
///      rather than a copy of it. Same shape as {DeployArgusHarness}.
contract DeployArgusInfraHarness is DeployArgusInfra {
    function deploy(Config memory c) external returns (Deployed memory) {
        return _deploy(c);
    }

    function preflight(Config memory c) external view {
        _preflight(c);
    }

    function readConfig() external view returns (Config memory) {
        return _readConfig();
    }

    function checkBps(string memory key, uint256 raw, uint256 max) external pure returns (uint16) {
        return _checkBps(key, raw, max);
    }

    /// @dev Exposed so the report is EXECUTED by the suite rather than merely
    ///      compiled. It reads ten getters off a live Portal and builds the
    ///      paste block by string concatenation, and it is the one thing here
    ///      whose output a human copies into a config file.
    function report(Deployed memory d) external view {
        _report(d);
    }
}

/// @notice Rehearsal for `script/DeployArgusInfra.s.sol` against real Arc mainnet
///         state.
///
/// @dev WHY A FORK TEST FOR FIVE `new` EXPRESSIONS. The Portal's constructor
///      calls `feeAmountTickSpacing(10000)` on the factory it was handed and
///      reverts unless it answers 200, so there is no chain without a real
///      Uniswap v3 on which this script can be exercised at all. Arc mainnet is
///      the only one in this monorepo that has one.
///
///      The immutables assertion is necessary and is not sufficient. The gap
///      this script closes is that the product's LP lock had never been
///      deployed, so the test that closes it is the one that runs a launch
///      through the Portal this script produced and reads `ownerOf` on the
///      resulting position. A Portal with ten correct immutables that mints
///      somewhere other than a locker would pass the first test and fail the
///      product.
///
///      NO DEV BUY IN THIS CONTRACT. A dev buy is the only part of a launch that
///      moves USDC, and moving USDC in a fork test goes through
///      {ArcPoolFixture}'s un-journaled shim, whose balance writes survive a
///      revert. Nothing here needs it, so nothing here risks it. The dev-buy path
///      has its own coverage in `test/fork/ArgusPortalLaunch.t.sol`, and
///      {ArgusPortalPrecompileProbe} at the bottom of this file uses it once, on a
///      separate shim-free fork, for a call it expects to FAIL.
contract DeployArgusInfraScriptTest is ArcPoolFixture {
    uint256 internal constant SUPPLY = 1_000_000_000e18;
    uint256 internal constant START_FDV = 2_500e6; // $2,500
    uint256 internal constant BOND_FDV = 69_000e6; // $69,000

    DeployArgusInfraHarness internal harness;
    address internal treasuryAddr;
    address internal creatorAddr;
    address internal deployerAddr;

    function setUp() public {
        setUpArcFork();
        harness = new DeployArgusInfraHarness();
        vm.label(address(harness), "DeployArgusInfraHarness");
        treasuryAddr = makeAddr("treasury");
        creatorAddr = makeAddr("creator");
        deployerAddr = makeAddr("deployer");
    }

    /// @dev Deliberately NOT round numbers and all four different from each
    ///      other. Three of the four are bps and two of those share a maximum;
    ///      an assertion that passes because every value is 500 proves the
    ///      arguments arrived, not that they arrived in the right slots.
    function _config() internal view returns (DeployArgusInfra.Config memory c) {
        c.treasury = treasuryAddr;
        c.argusFeeBps = 137;
        c.lockerTreasuryBps = 4_200;
        // Uncapped here: these suites are about wiring, not the dev-buy ceiling.
        c.devBuyMaxBps = 10_000;
        c.devBuyMaxBps = 311;
    }

    /*//////////////////////////////////////////////////////////////
                              THE IMMUTABLES
    //////////////////////////////////////////////////////////////*/

    /// @dev All ten, because all ten are frozen at construction and a wrong one
    ///      is corrected by deploying a second Portal rather than by a setter.
    ///      The four implementation addresses are checked against what the script
    ///      actually deployed and for having code, so a Portal wired to an
    ///      address that merely looks plausible cannot pass.
    function test_deployWiresEveryPortalImmutable() public {
        DeployArgusInfra.Config memory c = _config();
        DeployArgusInfra.Deployed memory d = harness.deploy(c);

        ArgusPortal p = d.portal;

        assertEq(address(p.v3Factory()), Arc.V3_FACTORY, "wrong factory");
        assertEq(address(p.positionManager()), Arc.NPM, "wrong position manager");

        assertEq(p.tokenImpl(), d.tokenImpl, "tokenImpl not the one deployed");
        assertEq(p.processorImpl(), d.processorImpl, "processorImpl not the one deployed");
        assertEq(p.trackerImpl(), d.trackerImpl, "trackerImpl not the one deployed");
        assertEq(p.feeLockerImpl(), d.lockerImpl, "feeLockerImpl not the one deployed");

        // Four distinct addresses, each with code. Two of them being the same
        // contract would clone the wrong implementation on every launch forever.
        assertGt(d.tokenImpl.code.length, 0, "tokenImpl has no code");
        assertGt(d.processorImpl.code.length, 0, "processorImpl has no code");
        assertGt(d.trackerImpl.code.length, 0, "trackerImpl has no code");
        assertGt(d.lockerImpl.code.length, 0, "lockerImpl has no code");
        assertTrue(d.tokenImpl != d.processorImpl, "token and processor impls collide");
        assertTrue(d.trackerImpl != d.lockerImpl, "tracker and locker impls collide");

        assertEq(p.treasury(), c.treasury, "wrong treasury");
        assertEq(uint256(p.argusFeeBps()), uint256(c.argusFeeBps), "wrong argusFeeBps");
        assertEq(uint256(p.lockerTreasuryBps()), uint256(c.lockerTreasuryBps), "wrong lockerTreasuryBps");
        assertEq(uint256(p.devBuyMaxBps()), uint256(c.devBuyMaxBps), "wrong devBuyMaxBps");

        // Run the report too. It has no assertable output, and that is exactly
        // why it is called here: it was otherwise the only code in the script
        // the suite compiled but never executed, and it is the part a human
        // copies into a config file. Read it once with -vv.
        harness.report(d);
    }

    /*//////////////////////////////////////////////////////////////
                       THE POINT: A LOCKED LAUNCH
    //////////////////////////////////////////////////////////////*/

    /// @dev The assertion that makes this deploy path the product. Launch through
    ///      the Portal the script built and read the position's owner off the
    ///      real position manager: it must be an {ArgusFeeLocker} clone bound to
    ///      that launch, not the creator and not the Portal.
    ///
    ///      `ownerOf` is read from the NPM rather than from the locker's own
    ///      `positionId`, because the locker's storage is only its claim about
    ///      itself. The NPM is the registry that decides.
    function test_deployedPortalMintsIntoALocker() public {
        DeployArgusInfra.Deployed memory d = harness.deploy(_config());
        ArgusPortal p = d.portal;

        vm.prank(creatorAddr);
        address token = p.launch(_launchParams(), _meta(), bytes32(0));

        (,,,,, address pool,,, address locker, uint256 positionId) = p.launches(token);

        assertTrue(locker != address(0), "launch recorded no locker");
        assertTrue(positionId != 0, "launch recorded no position");
        assertEq(
            INonfungiblePositionManager(Arc.NPM).ownerOf(positionId),
            locker,
            "the LP position is not owned by the locker"
        );

        // Not the creator's and not ours, stated as the negatives a reader of
        // finding 1 would want to see refuted.
        assertTrue(
            INonfungiblePositionManager(Arc.NPM).ownerOf(positionId) != creatorAddr,
            "the LP position went to the creator"
        );
        assertTrue(
            INonfungiblePositionManager(Arc.NPM).ownerOf(positionId) != address(p),
            "the LP position stayed with the Portal"
        );

        // The locker is a clone of the implementation this script deployed, and
        // it is bound to this launch. Codehash alone proves nothing - see the
        // note on {ArgusFeeLocker-initialize} - so the binding is what is checked.
        ArgusFeeLocker l = ArgusFeeLocker(payable(locker));
        assertEq(l.portal(), address(p), "locker's portal is not the deployed Portal");
        assertEq(l.positionId(), positionId, "locker guards a different position");
        assertEq(l.token(), token, "locker bound to a different token");
        assertEq(l.pool(), pool, "locker bound to a different pool");

        // The two config values that reach a clone rather than staying on the
        // Portal. If either were dropped in the wiring, every launch would route
        // a revenue stream to the wrong place with no way to correct it.
        assertEq(l.treasury(), treasuryAddr, "locker's treasury is not the configured one");
        assertEq(uint256(l.treasuryBps()), 4_200, "locker's treasury share is not the configured one");
        assertEq(l.creator(), creatorAddr, "locker's creator is not the launcher");
    }

    /// @dev A launch through this Portal must also produce a token that trades,
    ///      because a locked position on a market nobody can buy is not a
    ///      product either. Buy side only: it is the leg that proves the curve
    ///      opened in range and the tax turned on.
    function test_deployedPortalProducesATradeableToken() public {
        DeployArgusInfra.Deployed memory d = harness.deploy(_config());

        vm.prank(creatorAddr);
        address token = d.portal.launch(_launchParams(), _meta(), bytes32(0));

        address trader = makeAddr("trader");
        fundUsdc6(trader, 50e6);
        uint256 got = buyViaRouter02(token, trader, 50e6, 0);
        assertGt(got, 0, "cannot buy a token this Portal launched");
        assertGt(ArgusTaxToken(payable(token)).accumulatedTax(), 0, "buy tax did not accrue");
    }

    /*//////////////////////////////////////////////////////////////
                            CONFIG REFUSALS
    //////////////////////////////////////////////////////////////*/

    /// @dev The truncation guard, and the case that motivates it. 65536 is 0 in
    ///      uint16, and the Portal's own check is `> BPS`, which 0 passes. Left
    ///      unguarded this deploys a Portal whose treasury takes 0% of the LP fee
    ///      stream forever, silently, with no setter.
    ///
    ///      Driven through `_checkBps` rather than through `vm.setEnv`, and that
    ///      is not squeamishness: the env-driven version of this test passed on
    ///      its own and failed in the full suite, because forge runs suites
    ///      concurrently in one process and they share one environment.
    function test_bpsRefusesAValueThatWouldTruncateToZero() public {
        vm.expectRevert(bytes("ARK_PORTAL_LOCKER_TREASURY_BPS is above its maximum of 10000"));
        harness.checkBps("ARK_PORTAL_LOCKER_TREASURY_BPS", 65_536, ArgusConstants.BPS);
    }

    /// @dev The ordinary out-of-range case, on the variable with the tighter
    ///      ceiling. 1500 is a plausible typo for 150 and is not representable as
    ///      a protocol cut of the tax stream.
    function test_bpsRefusesAFeeAboveThePortalsCeiling() public {
        vm.expectRevert(bytes("ARK_PORTAL_FEE_BPS is above its maximum of 1000"));
        harness.checkBps("ARK_PORTAL_FEE_BPS", 1_500, 1_000);
    }

    /// @dev In range, and narrowed without loss. The refusal tests above pass
    ///      trivially if `_checkBps` refuses everything.
    function test_bpsAcceptsAValueInRange() public view {
        assertEq(uint256(harness.checkBps("ARK_PORTAL_FEE_BPS", 137, 1_000)), 137);
        assertEq(uint256(harness.checkBps("ARK_PORTAL_LOCKER_TREASURY_BPS", 10_000, 10_000)), 10_000);
    }

    /// @dev Which VARIABLE lands in which FIELD. Three of the four are bps and
    ///      two of those share a ceiling, so a crossed pair type-checks, deploys,
    ///      and silently sets two permanent revenue splits to each other's value.
    ///      All four values are distinct here for that reason.
    ///
    ///      The one test in this file that touches the environment. It is safe
    ///      only because no other test here and no other suite reads or writes an
    ///      `ARK_PORTAL_` name; if that stops being true, this is the test that
    ///      will start failing intermittently.
    ///
    ///      It also carries finding 2's regression, and both live in one function
    ///      because `vm.setEnv` cannot be undone: whatever this test does to the
    ///      environment, it does once, in an order the compiler fixes.
    function test_readConfigMapsEachVariableToItsOwnField() public {
        // FINDING 2, AS AN ASSERTION. `DeployArgus` reads its config through
        // `vm.envOr` with test defaults, so an omitted variable there does not
        // fail, it silently launches a different token. Here a variable the
        // operator did not supply must REFUSE, and must name itself, because the
        // operator's next move is to go and set it.
        //
        // The obvious way to write that is to read the config while the variable
        // is absent, and it is a trap. forge auto-loads `.env`, and this script's
        // own header tells the operator to set these four names - so on a machine
        // configured to run the deploy the variable IS present, and an
        // absence-based assertion goes red for exactly the person following the
        // instructions. Confirmed by running the suite with the four set.
        //
        // So make the state instead of inheriting it. With the variable set to
        // the empty string, measured on forge:
        //
        //   vm.envAddress  reverts, and the message carries $ARK_PORTAL_TREASURY
        //   vm.envOr       returns its default, silently, and reports nothing
        //
        // which is the same distinction absence draws, in a state this test
        // creates rather than depends on. Switch any of the four reads in
        // `_readConfig` to `vm.envOr` and this is the only thing in the suite
        // that goes red.
        vm.setEnv("ARK_PORTAL_TREASURY", "");
        (bool ok, bytes memory ret) = address(harness).call(abi.encodeWithSignature("readConfig()"));
        assertFalse(ok, "readConfig defaulted a variable the operator did not supply");
        assertTrue(_mentions(ret, "ARK_PORTAL_TREASURY"), "the refusal did not name the variable");

        vm.setEnv("ARK_PORTAL_TREASURY", "0x00000000000000000000000000000000000000A1");
        vm.setEnv("ARK_PORTAL_FEE_BPS", "137");
        vm.setEnv("ARK_PORTAL_LOCKER_TREASURY_BPS", "4200");
        vm.setEnv("ARK_PORTAL_DEV_BUY_MAX_BPS", "311");

        DeployArgusInfra.Config memory c = harness.readConfig();

        assertEq(c.treasury, address(0xA1), "ARK_PORTAL_TREASURY did not land in treasury");
        assertEq(uint256(c.argusFeeBps), 137, "ARK_PORTAL_FEE_BPS did not land in argusFeeBps");
        assertEq(
            uint256(c.lockerTreasuryBps),
            4_200,
            "ARK_PORTAL_LOCKER_TREASURY_BPS did not land in lockerTreasuryBps"
        );
        assertEq(uint256(c.devBuyMaxBps), 311, "ARK_PORTAL_DEV_BUY_MAX_BPS did not land in devBuyMaxBps");
    }

    /*//////////////////////////////////////////////////////////////
                              PREFLIGHT
    //////////////////////////////////////////////////////////////*/

    /// @dev Preflight is the only thing between a typo and a permanent public
    ///      contract with ten unchangeable arguments, so its refusals are
    ///      load-bearing.
    ///
    ///      Every call below is pranked as {deployerAddr} and that is not
    ///      decoration. `_preflight` reads `msg.sender.balance`, because under
    ///      `forge script` msg.sender IS the broadcasting account - the script
    ///      contract itself never holds the gas. Calling the harness unpranked
    ///      would measure this test contract's balance instead, and a
    ///      `vm.deal(harness, 0)` would then prove nothing: that is exactly how
    ///      the underfunded case first passed for the wrong reason.
    function _preflightAs(address who, DeployArgusInfra.Config memory c) internal {
        vm.prank(who);
        harness.preflight(c);
    }

    function test_preflightAcceptsAGoodConfig() public {
        vm.deal(deployerAddr, 10e18);
        _preflightAs(deployerAddr, _config());
    }

    function test_preflightRefusesTheWrongChain() public {
        vm.deal(deployerAddr, 10e18);
        DeployArgusInfra.Config memory c = _config();
        vm.chainId(1);
        vm.expectRevert(bytes("wrong chain: expected Arc 5042"));
        _preflightAs(deployerAddr, c);
    }

    /// @dev The constructor rejects this too, but only as an unnamed
    ///      `ZeroAddress` after four implementations have already been deployed
    ///      inside the broadcast.
    function test_preflightRefusesAZeroTreasury() public {
        vm.deal(deployerAddr, 10e18);
        DeployArgusInfra.Config memory c = _config();
        c.treasury = address(0);
        vm.expectRevert(bytes("ARK_PORTAL_TREASURY is the zero address"));
        _preflightAs(deployerAddr, c);
    }

    /// @dev Zero is the value an operator reaches for to mean "no dev buys". It
    ///      means the opposite of what they think and the Portal refuses it;
    ///      10000 is the value that disables the cap.
    function test_preflightRefusesAZeroDevBuyCap() public {
        vm.deal(deployerAddr, 10e18);
        DeployArgusInfra.Config memory c = _config();
        c.devBuyMaxBps = 0;
        vm.expectRevert(bytes("ARK_PORTAL_DEV_BUY_MAX_BPS is zero: use 10000 to disable the cap"));
        _preflightAs(deployerAddr, c);
    }

    /// @dev Last check in `_preflight`, so this test only means anything because
    ///      the four above it pass with the same account funded.
    function test_preflightRefusesAnUnfundedDeployer() public {
        vm.deal(deployerAddr, 0);
        vm.expectRevert(bytes("deployer underfunded for gas"));
        _preflightAs(deployerAddr, _config());
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _launchParams() internal view returns (LaunchParams memory) {
        return LaunchParams({
            name: "Argus Infra Rehearsal",
            symbol: "ARKI",
            totalSupply: SUPPLY,
            startFdvUsdc6: START_FDV,
            bondFdvUsdc6: BOND_FDV,
            tax: TaxConfig({
                buyTaxBps: 500,
                sellTaxBps: 500,
                creatorBps: 3_000,
                burnBps: 2_000,
                dividendBps: 5_000,
                creatorWallet: creatorAddr,
                taxDuration: 0,
                minimumShareBalance: 0
            })
        });
    }

    function _meta() internal pure returns (TokenMeta memory) {
        return TokenMeta({imageURI: "ipfs://x", website: "", twitter: "", telegram: ""});
    }

    /// @dev Substring search over raw returndata. The cheatcode reverts as
    ///      `Error(string)`, so the variable's name is in there as ASCII and a
    ///      byte scan finds it without depending on the exact wrapper forge uses
    ///      or on the rest of its wording, neither of which this repo owns.
    function _mentions(bytes memory haystack, string memory needle) internal pure returns (bool) {
        bytes memory n = bytes(needle);
        if (n.length == 0 || haystack.length < n.length) return false;

        for (uint256 i = 0; i + n.length <= haystack.length; i++) {
            bool hit = true;
            for (uint256 j = 0; j < n.length; j++) {
                if (haystack[i + j] != n[j]) {
                    hit = false;
                    break;
                }
            }
            if (hit) return true;
        }
        return false;
    }
}

/// @notice Does a Portal launch need Arc's USDC precompile? Asked on a fork with
///         the precompile LEFT ALONE.
///
/// @dev Its own contract with its own fork, and that is the entire point.
///      {ArcPoolFixture-setUpArcFork} etches an executable shim over
///      `0x1800...0000`, so every other fork test in this repo runs against a
///      chain where USDC moves. That makes them unable to answer this question:
///      a passing test there proves nothing about whether the real precompile
///      was needed, because the real precompile was not there.
///
///      The question matters because `DeployArgus` defaults `ARK_SKIP_LP_MINT` to
///      true and defers its LP mint to a raw `cast send`. `DeployArgusInfra`'s
///      header claims a Portal launch does not inherit that constraint. This is
///      the claim being checked rather than repeated.
///
///      Both directions, because only the pair means anything. If a launch
///      succeeds here it could be that nothing in this test ever touches USDC
///      for some unrelated reason; the dev-buy case failing on the same fork is
///      what shows the probe can detect the precompile at all.
contract ArgusPortalPrecompileProbe is Test {
    /// @dev Arc's native USDC operations. On chain its code is the single byte
    ///      `0xef`, which revm cannot execute: any call that reaches it dies
    ///      with `OpcodeNotFound`. `0x3600`'s ERC-20 view delegates its MUTATING
    ///      paths here, which is why `transferFrom` cannot be simulated locally
    ///      while `balanceOf` can.
    address internal constant NATIVE_PRECOMPILE = 0x1800000000000000000000000000000000000000;

    /// @dev Same pin as {ArcPoolFixture-FORK_BLOCK}.
    uint256 internal constant FORK_BLOCK = 18_050_000;

    function setUp() public {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), FORK_BLOCK);
        require(block.chainid == Arc.CHAIN_ID, "not Arc mainnet");

        // The guard on this whole contract. If a future change installs the
        // shim globally, both tests below would keep passing while measuring
        // nothing, so assert the precompile is raw rather than assuming it.
        assertEq(NATIVE_PRECOMPILE.code.length, 1, "precompile is not one byte: shimmed?");
        assertEq(NATIVE_PRECOMPILE.code[0], bytes1(0xef), "precompile is not 0xef: shimmed?");
    }

    /// @dev The claim. A launch with no dev buy mints the whole supply
    ///      single-sided: {ArgusPortal-_mintCurve} passes zero as the quote side's
    ///      `amountDesired` and approves the position manager for the launched
    ///      token only, so there is no USDC for the mint callback to pull. It
    ///      succeeding with the real `0xef` in place is proof that no USDC
    ///      mutating path is reached, which reasoning about Uniswap's periphery
    ///      could only suggest - that source is not vendored in this repo.
    ///
    ///      Consequence for the operator: `forge script` can simulate and
    ///      broadcast a Portal launch in one go. The deferred-mint dance
    ///      `DeployArgus` needs is not inherited here.
    function test_launchWithNoDevBuyNeedsNoPrecompile() public {
        ArgusPortal portal = _portal();
        address creator = makeAddr("creator");

        // Funded with nothing, so a launch that quietly consumed quote could not
        // pay for it even if the precompile were reachable.
        assertEq(creator.balance, 0, "creator should hold nothing");

        vm.prank(creator);
        address token = portal.launch(_launchParamsFor(creator), _metaEmpty(), bytes32(0));

        (,,,,,,,, address locker, uint256 positionId) = portal.launches(token);
        assertEq(
            INonfungiblePositionManager(Arc.NPM).ownerOf(positionId),
            locker,
            "position did not reach the locker"
        );
    }

    /// @dev The control, and a real limit worth stating rather than discovering.
    ///      A dev buy pays the pool through {ArgusPortal-uniswapV3SwapCallback},
    ///      which is an ERC-20 transfer on `0x3600` and therefore does reach the
    ///      precompile. So the single-transaction broadcast above holds for a
    ///      launch WITHOUT a dev buy only.
    ///
    ///      A low-level call rather than `vm.expectRevert`: the failure is
    ///      revm's `OpcodeNotFound` rather than a revert this repo owns, and
    ///      pinning a foreign failure mode by string would be the weaker test.
    function test_launchWithADevBuyDoesNeedThePrecompile() public {
        ArgusPortal portal = _portal();
        address creator = makeAddr("creator");
        vm.deal(creator, 10e18); // $10, native 18dp

        vm.prank(creator);
        (bool ok, bytes memory ret) = address(portal).call{value: 10e18}(
            abi.encodeCall(ArgusPortal.launch, (_launchParamsFor(creator), _metaEmpty(), bytes32(0)))
        );
        assertFalse(ok, "a dev buy went through without the USDC precompile");

        // WHY it failed, not merely that it did. `assertFalse` on its own passes
        // for `DevBuyExceedsCap`, for a mispriced pool, for anything - it would
        // go on passing while measuring nothing, which is the failure mode this
        // whole contract exists to avoid.
        //
        // An `OpcodeNotFound` halt produces NO returndata, and empty is what
        // bubbles out through `transfer`, the callback and the pool, none of
        // which wrap it. Every Solidity revert on this path carries at least a
        // four-byte selector. So empty returndata IS the discriminator, and it
        // is one this repo can assert without naming a revm-internal string.
        assertEq(ret.length, 0, "the dev buy failed on a revert, not on the missing precompile");
    }

    function _portal() internal returns (ArgusPortal) {
        return new ArgusPortal(
            IUniswapV3Factory(Arc.V3_FACTORY),
            INonfungiblePositionManager(Arc.NPM),
            address(new ArgusTaxToken()),
            address(new ArgusTaxProcessor()),
            address(new ArgusDividendTracker()),
            address(new ArgusFeeLocker()),
            makeAddr("treasury"),
            137,
            4_200,
            311
        );
    }

    function _launchParamsFor(address creator) internal pure returns (LaunchParams memory) {
        return LaunchParams({
            name: "Precompile Probe",
            symbol: "PRB",
            totalSupply: 1_000_000_000e18,
            startFdvUsdc6: 2_500e6,
            bondFdvUsdc6: 69_000e6,
            tax: TaxConfig({
                buyTaxBps: 500,
                sellTaxBps: 500,
                creatorBps: 3_000,
                burnBps: 2_000,
                dividendBps: 5_000,
                creatorWallet: creator,
                taxDuration: 0,
                minimumShareBalance: 0
            })
        });
    }

    function _metaEmpty() internal pure returns (TokenMeta memory) {
        return TokenMeta({imageURI: "", website: "", twitter: "", telegram: ""});
    }
}
