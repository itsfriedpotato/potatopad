// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm, VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArgusV6Portal} from "../../../src/ArgusV6Portal.sol";
import {ArgusV6LineControl} from "../../../src/ArgusV6LineControl.sol";
import {ArgusV6QuoteRegistry} from "../../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6IdentityClaims} from "../../../src/ArgusV6IdentityClaims.sol";
import {ArgusV6BasketFactory} from "../../../src/factories/ArgusV6BasketFactory.sol";
import {ArgusV6UniV3TwapReader} from "../../../src/readers/ArgusV6UniV3TwapReader.sol";
import {ArgusV6TakeoverDesk} from "../../../src/ArgusV6TakeoverDesk.sol";
import {IArgusV6BasketFactory} from "../../../src/interfaces/IArgusV6Baskets.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {ArgusV6Basket} from "../../../src/ArgusV6Basket.sol";
import {ArgusV6LaunchMath} from "../../../src/libraries/ArgusV6LaunchMath.sol";
import {IArgusV6Portal} from "../../../src/interfaces/IArgusV6Portal.sol";
import {ArgusV6LaneExecutor} from "../../../src/ArgusV6LaneExecutor.sol";
import {ArgusV6CreatorRegistry} from "../../../src/ArgusV6CreatorRegistry.sol";
import {IArgusV6Escrow} from "../../../src/interfaces/IArgusV6Escrow.sol";
import {LaunchParams, LaunchRecord, PayoutMode, Lane} from "../../../src/types/ArgusV6Types.sol";
import {Portal9Canary, IHookLaunchView} from "../../../script/CanaryPortal9.s.sol";
import {HookSaltMiner} from "../../../script/HookSaltMiner.sol";
import {Portal9Cfg, Portal9Line} from "../../../script/Portal9DeployBase.sol";
import {Portal9PortalStage} from "../../../script/Portal9PortalStage.sol";
import {SafeTx} from "../../../script/Portal9SafeBundle.s.sol";
import {Portal9Checker} from "../../../script/CheckPortal9.s.sol";
import {PredictPortal9Line, DeployPortal9Line} from "../../../script/DeployPortal9Line.s.sol";
import {PredictPortal9Portal, DeployPortal9Portal} from "../../../script/DeployPortal9Portal.s.sol";
import {Portal9SafeBundle} from "../../../script/Portal9SafeBundle.s.sol";
import {CheckPortal9} from "../../../script/CheckPortal9.s.sol";
import {ArgusV6VestingVault} from "../../../src/ArgusV6VestingVault.sol";
import {IArgusV6VestingVault} from "../../../src/interfaces/IArgusV6VestingVault.sol";
import {ArcUsdc} from "../../arc/ArcUsdcPrecompiles.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";
import {SafeV141Fixture, ISafeV141} from "./SafeV141.sol";

/// @notice R18 / R17c / R17d REHEARSAL STAND-IN, kept only because `tools/portal9-rehearsal` deploys it and the committed
///         anvil evidence names it. SINCE IA-R3 (IA3-005, v2.24 §0.16) THE DEPLOY GATE REFUSES IT (it is not a Safe
///         v1.4.1 proxy: no singleton in slot 0, no threshold, no `VERSION()`), as `test_deployScripts_refuseNullOrCodeless`
///         asserts. The P7-prep re-run replaces it with a real Safe v1.4.1 proxy (these tests use one: SafeV141.sol).
contract StandInSafe {
    function getOwners() external pure returns (address[] memory o) {
        o = new address[](2);
        o[0] = address(0x0A11CE);
        o[1] = address(0x0B0B);
    }

    /// @dev A real Safe accepts native value; the R18 rehearsal funds the stand-in's gas this way (it sends the bundles).
    receive() external payable {}

    /// @dev R17c: ONE Safe transaction, as a real Safe runs it once its owners have signed (this stand-in checks no
    ///      signatures: an owner calls it). `operation` 1 = DELEGATECALL, how the Transaction Builder sends a batch
    ///      (to MultiSendCallOnly); 0 = CALL. Reverts as a whole if any part reverts.
    function exec(address to, uint256 value, bytes calldata data, uint8 operation) external returns (bool) {
        require(msg.sender == address(0x0A11CE) || msg.sender == address(0x0B0B), "StandInSafe: not an owner");
        (bool ok, bytes memory ret) = operation == 1 ? to.delegatecall(data) : to.call{value: value}(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 32), mload(ret))
            }
        }
        return true;
    }
}

/// @notice TEST-ONLY harness around the canary's Safe-bundle internals (script/CanaryPortal9.s.sol). It is also the
///         canary trader wallet in the fork test (it holds the quotes it buys with).
contract Portal9CanaryHarness is Portal9Canary {
    /// @dev TEST-ONLY (Tooling D1 I6): this suite's Safes are created in-process, so the RPC has no creation receipt
    ///      for them; ToolingD1GateFork tests the creation check itself. No script overrides it.
    function _verifySafeCreation(Portal9Cfg memory) internal view override {}

    /// @dev TEST-ONLY (run A12): no canary manifest; the canary set is the config's (a committed production manifest
    ///      with skipped or dropped canaries must not reach this suite).
    function _manifestPath() internal pure override returns (string memory) {
        return "";
    }

    function multiSend() external pure returns (address) {
        return MULTISEND_CALL_ONLY;
    }

    function quotes(Portal9Cfg memory c, Portal9Line memory l)
        external
        view
        returns (address[] memory q, string[] memory names)
    {
        return _quotes(c, l);
    }

    function canaryTxs(
        Portal9Line memory l,
        ArgusV6Portal portal,
        address safe,
        address quote,
        string memory name,
        uint256 deadline
    ) external returns (SafeTx[] memory t, address token, uint256 seed) {
        return _canaryTxs(l, portal, safe, quote, name, deadline);
    }

    /// @dev V5: the dev-lock canary's opening buy (0 on every other canary launch) and its quote.
    function openingBuy(Portal9Line memory l, address quote, string memory name) external view returns (uint256) {
        return _canaryOpeningBuy(l, quote, name);
    }

    function isDevLockCanary(string memory name) external pure returns (bool) {
        return _isDevLockCanary(name);
    }

    /// @dev Audit round 2 R2-T-2: the status script's rule (`_devLockIn`) over the launch transaction's recorded logs.
    ///      This suite's launches run in-process, so the fork's RPC has no `Locked` log for `_devLockOf`'s
    ///      `vm.eth_getLogs` of the launch block; the rehearsal runs `_devLockOf` itself against its anvil.
    function devLockIn(Portal9Line memory l, address portal, address beneficiary, address token, Vm.Log[] memory got)
        external
        view
        returns (uint256 id, IArgusV6VestingVault.Lock memory k)
    {
        Vm.EthGetLogs[] memory logs = new Vm.EthGetLogs[](got.length);
        for (uint256 i; i < got.length; ++i) {
            logs[i] = VmSafe.EthGetLogs(got[i].emitter, got[i].topics, got[i].data, 0, uint64(block.number), 0, 0, i, false);
        }
        uint256 at = IHookLaunchView(ArgusV6Portal(portal).launches(token).hook).launchedAt();
        return _devLockIn(l.vestingVault, portal, beneficiary, token, at, logs);
    }

    function claimTxs(ArgusV6Portal portal, address safe, address[] memory q, string[] memory names)
        external
        view
        returns (SafeTx[] memory)
    {
        return _canaryClaimTxs(portal, safe, q, names);
    }

    function multiSendCall(SafeTx[] memory t) external pure returns (bytes memory) {
        return _multiSendCall(t);
    }

    function fundTxs(Portal9Cfg memory c, Portal9Line memory l, address[] memory q, string[] memory names)
        external
        view
        returns (SafeTx[] memory)
    {
        return _canaryFundTxs(c, l, q, names);
    }

    function buyRaw(Portal9Line memory l, address quote) external view returns (uint256) {
        return _buyRaw(l, quote, _buyUsd());
    }

    function converged(Portal9Cfg memory c, ArgusV6Portal portal, address token) external view returns (bool ok) {
        (ok,,) = _converged(c, portal, token);
    }

    /// @dev A basket quote mints the buy's basket units first (the harness holds the constituents).
    function buy(Portal9Cfg memory c, ArgusV6Portal portal, address token, uint256 amount, bool basket) external {
        LaunchRecord memory r = portal.launches(token);
        if (basket) _mintFor(ArgusV6Basket(r.quote), address(this), amount);
        _buy(c, r, token, amount, _minOut(_quoteBuy(c, r, token, amount, address(this)))); // Tooling D1 DEPLOY-11
    }
}

/// @dev R2-T-3: code that answers `sweeper()` with the Safe but is not the vesting vault.
contract SweeperOnly {
    address public immutable sweeper;

    constructor(address s) {
        sweeper = s;
    }
}

/// @notice TEST-ONLY harness around the deploy scripts' internals, so the fork test runs the same code with stand-in
///         addresses (the committed config holds nulls, and forge scripts cannot write files).
///         The ONE difference from production: forge links this test build's Portal to its own auto-deployed copy of
///         `ArgusV6LaunchMath`, so `_portalCreationCode` re-links those bytes to the library's CREATE2 address (the
///         IntegrationBase technique). Production (`DeployPortal9Portal`) instead requires a `--libraries` build, whose
///         Portal differs only in the 53-byte CBOR tail (P1d-2 report §7).
contract Portal9DeployHarness is Portal9Checker {
    /// @dev TEST-ONLY (Tooling D1 I6): this suite's Safes are created in-process, so the RPC has no creation receipt
    ///      for them; ToolingD1GateFork tests the creation check itself. No script overrides it.
    function _verifySafeCreation(Portal9Cfg memory) internal view override {}

    /// @dev IA-F3b: the `nonce()` check 14 expects; 0 (the stages') unless a test sets it.
    uint256 public expectedSafeNonce;

    function setExpectedSafeNonce(uint256 n) external {
        expectedSafeNonce = n;
    }

    function _expectedSafeNonce() internal view override returns (uint256) {
        return expectedSafeNonce;
    }

    function _portalCreationCode(address lib) internal pure override returns (bytes memory code) {
        code = type(ArgusV6Portal).creationCode;
        address auto_ = address(ArgusV6LaunchMath);
        uint256 hits;
        for (uint256 i; i + 20 <= code.length; ++i) {
            bool same = true;
            for (uint256 j; j < 20; ++j) {
                if (code[i + j] != bytes20(auto_)[j]) {
                    same = false;
                    break;
                }
            }
            if (!same) continue;
            for (uint256 j; j < 20; ++j) {
                code[i + j] = bytes20(lib)[j];
            }
            ++hits;
            i += 19;
        }
        // 3 sites at P1d-2 (report 7); 8 since Vesting vault V0 / V2 (checkWiring, validatePayout, emitLaunched,
        // devLock moved into or added to the library), = the build's `linkReferences` for the Portal.
        require(hits == 8, "the Portal links ArgusV6LaunchMath at 8 sites (P1d-2 report 7; Vesting vault V0/V2)");
    }

    function load() external view returns (Portal9Cfg memory) {
        return _loadConfig(_configPath());
    }

    function requireReady(Portal9Cfg memory c) external view {
        _requireReady(c);
    }

    function requireNonNull(Portal9Cfg memory c) external pure {
        _requireNonNull(c);
    }

    function requireCanaryReady(Portal9Cfg memory c) external pure {
        _requireCanaryReady(c);
    }

    function predictLine(Portal9Cfg memory c) external pure returns (Portal9Line memory l) {
        (,,, l) = _lineSpec(c);
    }

    function predictPortal(Portal9Cfg memory c, Portal9Line memory l) external view returns (address) {
        return _predictPortal(c, l);
    }

    /// @dev Audit round 2 R2-T-3: the plain build's pre-wire check (CheckPortal9PreWire) and stage B's own vault guard.
    function preWire(Portal9Cfg memory c, Portal9Line memory file) external returns (uint256) {
        return _preWire(c, file);
    }

    function requireVaultBeforeWire(Portal9Cfg memory c, Portal9Line memory l) external {
        _requireVaultBeforeWire(c, l);
    }

    function deployLine(Portal9Cfg memory c) external returns (Portal9Line memory l, uint256[17] memory g) {
        _requireReady(c);
        (l, g) = _deployLine(c);
    }

    /// @dev The deploy key is the sender of every one-shot setter (in production: `vm.startBroadcast(deployer)`).
    function deployPortal(Portal9Cfg memory c, Portal9Line memory l)
        external
        returns (address portal, uint256[9] memory g)
    {
        _requireReady(c);
        vm.startPrank(c.deployer);
        (portal, g) = _deployPortal(c, l);
        vm.stopPrank();
    }

    function configureTxs(Portal9Cfg memory c, Portal9Line memory l) external view returns (SafeTx[] memory) {
        return _configureTxs(c, l);
    }

    function basketTxs(Portal9Cfg memory c, Portal9Line memory l) external view returns (SafeTx[] memory) {
        return _basketTxs(c, l);
    }

    function txBuilderJson(Portal9Cfg memory c, SafeTx[] memory t) external pure returns (string memory) {
        return _txBuilderJson(c, "test", _configureSummary(t), t);
    }

    function notesJson(SafeTx[] memory t) external pure returns (string memory) {
        return _notesJson(t);
    }

    function check(Portal9Cfg memory c, Portal9Line memory l, address portal) external returns (uint256) {
        return _check(c, l, portal);
    }

    /// @dev IA3-006: the plain-build half (`linePart`) or the linked-build half (`portalPart`) alone.
    function checkParts(Portal9Cfg memory c, Portal9Line memory l, address portal, bool linePart, bool portalPart)
        external
        returns (uint256)
    {
        return _checkParts(c, l, portal, linePart, portalPart);
    }
}

/// @notice R17 step 4 (spec v2.18 §10 steps 2-4): the deploy scripts on an Arc mainnet fork at 23,926,200, with
///         CLEARLY LABELLED TEST-ONLY stand-ins for the addresses the config leaves null (Safe, pauser, deploy key,
///         buyback / team wallets; V5: the vesting vault is a stage-A contract). Prediction == deployment through Arc's real CREATE2 deployer; the
///         Safe bundles applied by pranking the Safe; the checker passes, then fails on one tampered value; after the
///         Safe sets a stand-in signer set and unpauses, one launch on each of the five admitted quotes and on each standard
///         basket (Tooling D1 I2: XAUM and GBPA admitted; run A12: WETH and run A17: GBPA admitted later); every
///         script refuses to run on the committed (null-address) config.
contract ArgusV6DeployScriptsTest is SafeV141Fixture {
    uint256 constant PIN = 23_926_200;
    bytes32 constant SAFE_GUARD_SLOT_T = 0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8;
    // ---- TEST-ONLY stand-ins (never deploy with these) ----
    // IA3-005: a REAL Safe v1.4.1 proxy (SafeL2 singleton, owners 0x0A11CE / 0x0B0B / 0x0C0C, threshold 2, no module,
    // no guard) from Arc's SafeProxyFactory, created in setUp. Safe-owned calls prank it; batches run as Safe txs.
    address testSafe;
    address constant TEST_PAUSER = address(0x9A05E00000000000000000000000000000009A05);
    address constant TEST_DEPLOYER = address(0xDe91000000000000000000000000000000000DE9);
    address constant TEST_BUYBACK = address(0xb0B0000000000000000000000000000000000B0B);
    address constant TEST_TEAM = address(0x7Ea000000000000000000000000000000000007e);
    address constant CREATOR = address(0xC4EA70);
    address constant TEST_KEEPER = address(0x4EE9E7); // v2.22 R17c Q5 stand-in: addresses.keeper
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant XAUM = 0x178b01f61CBeA1D2a5581Fe1621Be607835EC349;
    address constant GBPA = 0xbBe6aAB0Ed76e90AeA0d1cd978EC231c8AdCDF8b;

    Portal9DeployHarness h;
    Portal9Cfg cfg; // the committed config with the stand-ins filled in
    Portal9Cfg committed; // the committed config as is (nulls)
    uint256 nonce;

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), PIN);
        ArcUsdc.install();
        h = new Portal9DeployHarness();
        committed = h.load();
        cfg = h.load();
        testSafe = _newSafe(SAFE_SINGLETON_L2, 2, 0x9);
        cfg.safe = testSafe;
        cfg.safeCreationTx = bytes32(uint256(0x5AFEC4EA7E)); // IA-M2: TEST-ONLY stand-in (forge never fetches it)
        cfg.pauser = TEST_PAUSER;
        cfg.deployer = TEST_DEPLOYER;
        cfg.buybackWallet = TEST_BUYBACK;
        cfg.teamWallet = TEST_TEAM;
        cfg.canaryTrader = address(0xC4EA7); // the canary test replaces it with its harness (which buys)
        cfg.keeper = TEST_KEEPER;
        cfg.identitySigners = _signers(); // IA3-006: the checker asserts the signer set against the config's
    }

    /// @dev TEST-ONLY stand-in identity signer set (§10 step 4: 3 signers, threshold 2; ascending, as R-ID-3 needs).
    function _signers() internal pure returns (address[] memory signers) {
        signers = new address[](3);
        signers[0] = address(0x51);
        signers[1] = address(0x52);
        signers[2] = address(0x53);
    }

    // ================================================================ helpers
    function _deployAll() internal returns (Portal9Line memory l, address portal, uint256 total) {
        uint256[17] memory ga;
        uint256[9] memory gb;
        (l, ga) = h.deployLine(cfg);
        (portal, gb) = h.deployPortal(cfg, l);
        for (uint256 i; i < 17; ++i) {
            total += ga[i];
        }
        for (uint256 i; i < 9; ++i) {
            total += gb[i];
        }
    }

    function _apply(SafeTx[] memory t) internal returns (uint256 gasUsed) {
        for (uint256 i; i < t.length; ++i) {
            vm.prank(testSafe);
            uint256 g = gasleft();
            (bool ok, bytes memory ret) = t[i].to.call(t[i].data);
            gasUsed += g - gasleft();
            if (!ok) {
                emit log_named_string("Safe tx failed", t[i].description);
                emit log_named_bytes("revert data", ret);
                revert("a Safe bundle transaction reverted");
            }
        }
    }

    function _give(address t, address who, uint256 amount) internal {
        if (t == USDC) ArcUsdc.deal6(who, IERC20(USDC).balanceOf(who) + amount);
        else deal(t, who, IERC20(t).balanceOf(who) + amount);
    }

    /// @dev The Safe holds one basket's worth of each constituent (the factory's test transfer), then bundle 2.
    function _applyBaskets(Portal9Line memory l) internal returns (uint256 g) {
        SafeTx[] memory b = h.basketTxs(cfg, l);
        for (uint256 i; i < b.length; ++i) {
            if (b[i].to == l.basketFactory) continue;
            (, uint256 amount) = abi.decode(_args(b[i].data), (address, uint256));
            _give(b[i].to, testSafe, amount);
        }
        g = _apply(b);
    }

    function _args(bytes memory data) internal pure returns (bytes memory a) {
        a = new bytes(data.length - 4);
        for (uint256 i; i < a.length; ++i) {
            a[i] = data[i + 4];
        }
    }

    function _deployConfigured() internal returns (Portal9Line memory l, address portal) {
        (l, portal,) = _deployAll();
        _apply(h.configureTxs(cfg, l));
        _applyBaskets(l);
    }

    function _params(IArgusV6Portal portal, address hookFactory, address quote, uint256 seedBudget)
        internal
        returns (LaunchParams memory p)
    {
        ++nonce;
        p.name = "Rehearsal";
        p.symbol = "RHSL";
        p.tokenSalt = keccak256(abi.encode("r17.token", nonce));
        p.partsSalt = keccak256(abi.encode("r17.parts", nonce));
        p.buyTaxBps = 100;
        p.sellTaxBps = 100;
        p.alloc = [uint16(2_000), 4_000, 2_000, 2_000];
        p.quote = quote;
        p.payout.mode = PayoutMode.WALLET;
        p.payout.wallet = address(0xC0FFEE);
        p.maxSeedQuote = seedBudget;
        p.maxLaunchFee = 0;
        p.deadline = vm.getBlockTimestamp() + 1 hours;
        (p.expectedTermsHash,,,,) = portal.previewTerms(quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        bytes32 hh = portal.hookInitCodeHash(CREATOR, p.partsSalt, quote, p.buyTaxBps, p.sellTaxBps);
        (p.hookSalt,) = HookSaltMiner.mine(hookFactory, hh, 0);
    }

    /// @dev Returns the gas of `portal.launch` alone (salt mining and approvals excluded).
    function _launch(IArgusV6Portal portal, address hookFactory, address quote)
        internal
        returns (address token, uint256 gasUsed)
    {
        (, uint256 seed,,,) = portal.previewTerms(quote, 100, 100, [uint16(2_000), 4_000, 2_000, 2_000]);
        LaunchParams memory p = _params(portal, hookFactory, quote, seed);
        vm.prank(CREATOR);
        IERC20(quote).approve(address(portal), type(uint256).max);
        vm.prank(CREATOR, CREATOR);
        uint256 g = gasleft();
        token = portal.launch(p);
        gasUsed = g - gasleft();
    }

    // ================================================================ tests
    /// @notice R17 3a/3b (§10 steps 2-3, v2.13 Q-D1, R-POR-11): every CREATE2 address predicted before anything is
    ///         deployed equals the deployed one; the cross-check passes; gas per step.
    function test_deployScripts_predictionEqualsDeployment() public {
        Portal9Line memory p = h.predictLine(cfg);
        address pp = h.predictPortal(cfg, p);
        assertEq(p.launchMath.code.length, 0, "nothing deployed yet");
        uint256[17] memory ga;
        uint256[9] memory gb;
        Portal9Line memory l;
        (l, ga) = h.deployLine(cfg);
        address portal;
        (portal, gb) = h.deployPortal(cfg, l);
        assertEq(keccak256(abi.encode(l)), keccak256(abi.encode(p)), "stage A: deployed == predicted");
        assertEq(portal, pp, "stage B: Portal deployed == predicted");
        assertTrue(ArgusV6Portal(portal).wired(), "R-POR-11 cross-check passed");
        assertEq(ArgusV6Portal(portal).deployer(), TEST_DEPLOYER);
        string[17] memory names = [
            "1 LineControl",
            "2 QuoteRegistry",
            "3 FeeRouter",
            "4 VestingVault",
            "5 LaneExecutor",
            "6 IdentityClaims",
            "7 CreatorRegistry",
            "8 TakeoverDesk",
            "9 TokenFactory",
            "9 PartsFactory",
            "9 HookFactory",
            "10 UniV3TwapReader",
            "10 AeroLiteTwapReader",
            "10 UniV4SpotReader",
            "10 BasketFactory",
            "10 Zap",
            "11 ArgusV6LaunchMath"
        ];
        uint256 total;
        for (uint256 i; i < 17; ++i) {
            assertGt(ga[i], 0);
            total += ga[i];
            emit log_named_uint(string.concat("gas ", names[i]), ga[i]);
        }
        string[9] memory bn = [
            "11 Portal",
            "setter LaneExecutor.setPortal",
            "setter IdentityClaims.wire",
            "setter CreatorRegistry.wire",
            "setter TakeoverDesk.wire",
            "setter TokenFactory.setPortal",
            "setter PartsFactory.setPortal",
            "setter HookFactory.setPortal",
            "Portal.wire (R-POR-11)"
        ];
        for (uint256 i; i < 9; ++i) {
            total += gb[i];
            emit log_named_uint(string.concat("gas ", bn[i]), gb[i]);
        }
        emit log_named_uint("gas TOTAL deploy (stages A+B, execution)", total);
        assertLt(ga[16] + gb[0], 30_000_000, "each deploy fits Arc's 30M block"); // LaunchMath (16 since V5) + Portal
        // V5: the vault is the stage-A CREATE2 contract with constructor (Safe), wired into the Portal's slot 7.
        assertEq(ArgusV6VestingVault(l.vestingVault).sweeper(), testSafe, "the vault's sweeper is the Safe");
        assertEq(address(uint160(uint256(vm.load(portal, bytes32(uint256(7)))))), l.vestingVault, "wiring slot 7");
    }

    /// @notice R17 3c/3d: bundle 1 (and bundle 2) applied by pranking the Safe; the checker passes; one tampered value
    ///         makes it fail; the entry-point semantics (revert on mismatch) hold.
    function test_deployScripts_safeBundleThenChecker() public {
        (Portal9Line memory l, address portal,) = _deployAll();
        SafeTx[] memory a = h.configureTxs(cfg, l);
        assertEq(a[0].to, l.lineControl, "bundle 1 starts with pause()");
        for (uint256 i; i < a.length; ++i) {
            assertTrue(bytes4(a[i].data) != ArgusV6LineControl.unpause.selector, "no unpause in bundle 1");
            assertTrue(bytes4(a[i].data) != ArgusV6IdentityClaims.setSignerSet.selector, "no signer set in bundle 1");
            assertGt(bytes(a[i].description).length, 0);
        }
        assertGt(h.check(cfg, l, portal), 0, "before the bundle the config values are missing");
        uint256 g1 = _apply(a);
        emit log_named_uint("bundle 1 (configure) transactions", a.length);
        emit log_named_uint("bundle 1 (configure) gas", g1);
        // IA3-006 (v2.24 §0.16): the signer set is empty at deploy, so the checker fails on exactly its two on-chain
        // signer checks (signers() != the config's 3, threshold 0 != 2) until the Safe sets it (runbook §5.3 9 -> 10).
        assertEq(h.check(cfg, l, portal), 2, "bundle 1 applied, no signer set yet: exactly the two signer checks");
        vm.prank(testSafe);
        ArgusV6IdentityClaims(l.identityClaims).setSignerSet(_signers(), 2);
        assertEq(h.check(cfg, l, portal), 0, "checker passes after bundle 1 and the signer set");
        uint256 g2 = _applyBaskets(l);
        emit log_named_uint("bundle 2 (baskets) gas", g2);
        assertEq(ArgusV6BasketFactory(l.basketFactory).basketCount(), 2);
        assertEq(h.check(cfg, l, portal), 0, "checker passes after bundle 2");
        // The Transaction Builder JSON is well formed and carries every transaction.
        string memory j = h.txBuilderJson(cfg, a);
        assertEq(vm.parseJsonUint(j, ".chainId"), 5042);
        assertEq(
            vm.parseJsonAddress(j, string.concat(".transactions[", vm.toString(a.length - 1), "].to")),
            a[a.length - 1].to
        );
        assertEq(vm.parseJsonBytes(j, ".transactions[0].data"), a[0].data);
        // v2.20 §0.12 R17 Q4: exactly the Transaction Builder schema; the descriptions are in the sidecar notes.
        string[] memory txKeys = vm.parseJsonKeys(j, ".transactions[0]");
        assertEq(txKeys.length, 3, "a transaction has only to, value, data");
        assertFalse(vm.keyExistsJson(j, ".transactions[0].description"), "no per-transaction description");
        assertEq(vm.parseJsonKeys(j, ".meta").length, 5, "meta: name, description, txBuilderVersion, Safe, owner");
        assertGt(bytes(vm.parseJsonString(j, ".meta.description")).length, 0, "a summary in meta.description");
        string[] memory notes = vm.parseJsonStringArray(h.notesJson(a), "");
        assertEq(notes.length, a.length, "one note per transaction");
        assertEq(notes[0], a[0].description);

        // One tampered value (EURC's minCrankRaw +1 raw unit) fails the check.
        ArgusV6QuoteRegistry reg = ArgusV6QuoteRegistry(l.quoteRegistry);
        address eurc = vm.parseJsonAddress(cfg.json, ".quotes.EURC.address");
        uint256 tampered = reg.minCrankRaw(eurc) + 1;
        vm.prank(testSafe);
        reg.setMinCrankRaw(eurc, tampered);
        assertEq(h.check(cfg, l, portal), 1, "exactly the tampered value is reported");
        // IA3-005: the checker also logs each Safe check. The Safe enables a module (one Safe transaction).
        _safeExec(testSafe, testSafe, 0, abi.encodeCall(ISafeV141.enableModule, (address(0xBAD0))), 0);
        // IA-F3b: a Safe transaction the run did not expect (nonce 1, 0 expected) is reported too.
        assertEq(h.check(cfg, l, portal), 3, "the tampered value, the Safe's module and its unexpected nonce");
        h.setExpectedSafeNonce(1);
        assertEq(h.check(cfg, l, portal), 2, "the tampered value and the Safe's module are reported");
    }

    /// @notice IA3-006 / IA2-002 (v2.24 §0.16): the checker passes on the configured line with the signer set, then
    ///         reports each new check alone when only that value is wrong (each tamper is undone before the next).
    function test_deployScripts_checkerRefusesEachNewCheck() public {
        (Portal9Line memory l, address portal) = _deployConfigured();
        ArgusV6IdentityClaims ic = ArgusV6IdentityClaims(l.identityClaims);
        vm.prank(testSafe);
        ic.setSignerSet(_signers(), 2);
        assertEq(h.check(cfg, l, portal), 0, "passes: the stand-in that should pass");
        assertEq(h.checkParts(cfg, l, portal, true, false), 0, "the plain-build half passes");
        assertEq(h.checkParts(cfg, l, portal, false, true), 0, "the linked-build half passes");

        // 1. The signer set differs from the config's (one signer replaced).
        address[] memory other = _signers();
        other[2] = address(0x54);
        vm.prank(testSafe);
        ic.setSignerSet(other, 2);
        assertEq(h.check(cfg, l, portal), 1, "signer set != config");
        vm.prank(testSafe);
        ic.setSignerSet(_signers(), 2);
        // 2. The threshold is 3 instead of 2.
        vm.prank(testSafe);
        ic.setSignerSet(_signers(), 3);
        assertEq(h.check(cfg, l, portal), 1, "threshold != 2");
        vm.prank(testSafe);
        ic.setSignerSet(_signers(), 2);
        // 3. Signing paused.
        vm.prank(testSafe);
        ic.setPaused(true);
        assertEq(h.check(cfg, l, portal), 1, "signing paused");
        vm.prank(testSafe);
        ic.setPaused(false);
        // 4. The config lists fewer than 3 signers (a config left unfilled; the chain is right).
        Portal9Cfg memory c2 = cfg;
        c2.identitySigners = new address[](0);
        assertEq(h.check(c2, l, portal), 2, "config lists 0 signers: its count and the on-chain comparison");
        // 5. A desk setting differs from line.takeoverDesk.
        ArgusV6TakeoverDesk dk = ArgusV6TakeoverDesk(l.takeoverDesk);
        vm.prank(testSafe);
        dk.setFee(251e6);
        assertEq(h.check(cfg, l, portal), 1, "desk fee != config");
        vm.prank(testSafe);
        dk.setFee(250e6);
        // 6. A price-pool field the old checker never read: EURC's pool 0 re-registered through a reader the line did
        //    not deploy (the kind's reader is replaced, then the Safe re-sets EURC's pools as bundle 1 did). Run A17:
        //    EURC's pool 0 is its UNI_V3_TWAP pool (it was the AERO_LITE_TWAP pool), so the v3 kind's reader is replaced.
        ArgusV6QuoteRegistry reg = ArgusV6QuoteRegistry(l.quoteRegistry);
        address eurc = vm.parseJsonAddress(cfg.json, ".quotes.EURC.address");
        SafeTx[] memory b1 = h.configureTxs(cfg, l);
        bytes memory eurcPools;
        for (uint256 i; i < b1.length; ++i) {
            if (bytes4(b1[i].data) != ArgusV6QuoteRegistry.setPricePools.selector) continue;
            (address q,,) = abi.decode(_args(b1[i].data), (address, bytes, uint16));
            if (q == eurc) eurcPools = b1[i].data;
        }
        assertGt(eurcPools.length, 0, "bundle 1 sets EURC's pools");
        address rogue = address(new ArgusV6UniV3TwapReader());
        vm.startPrank(testSafe);
        reg.setPriceReader(Kinds.UNI_V3_TWAP, rogue);
        (bool ok,) = address(reg).call(eurcPools);
        vm.stopPrank();
        assertTrue(ok, "the Safe re-set EURC's pools");
        // 2: the venue kind's reader (as before IA-R3) and EURC pool 0's stored reader (new).
        assertEq(h.check(cfg, l, portal), 2, "the venue's reader and EURC pool 0's reader");
        vm.startPrank(testSafe);
        reg.setPriceReader(Kinds.UNI_V3_TWAP, l.v3Reader);
        (ok,) = address(reg).call(eurcPools);
        vm.stopPrank();
        assertTrue(ok);
        assertEq(h.check(cfg, l, portal), 0, "restored");
        // 7. IA2-002: the router's basket factory answers isBasket(0) == true, or reverts.
        bytes memory probe = abi.encodeCall(IArgusV6BasketFactory.isBasket, (address(0)));
        vm.mockCall(l.basketFactory, probe, abi.encode(true));
        assertEq(h.check(cfg, l, portal), 1, "isBasket(0) == true");
        vm.clearMockedCalls();
        vm.mockCallRevert(l.basketFactory, probe, "");
        assertEq(h.check(cfg, l, portal), 1, "isBasket(0) reverts");
        vm.clearMockedCalls();
        // 8. A config the Portal was not built from (another UniversalRouter): the plain half reports the immutable,
        //    the linked half the re-derived address (and stops there: nothing further is meaningful).
        c2 = cfg;
        c2.universalRouter = address(0x4F4F);
        assertEq(h.checkParts(c2, l, portal, true, false), 1, "plain half: Portal.universalRouter() != config");
        assertEq(h.checkParts(c2, l, portal, false, true), 1, "linked half: the re-derived Portal address differs");
        // 9. The pauser is a Safe owner: the Safe adds it (one Safe transaction; the config is unchanged, so only this
        //    check can fail), then removes it again (addOwner puts it first: its previous owner is the sentinel).
        _safeExec(testSafe, testSafe, 0, abi.encodeCall(ISafeV141.addOwnerWithThreshold, (TEST_PAUSER, 2)), 0);
        h.setExpectedSafeNonce(1); // IA-F3b: check 14 counts each Safe transaction the test sends
        assertEq(ISafeV141(testSafe).getOwners()[0], TEST_PAUSER);
        assertEq(h.check(cfg, l, portal), 1, "the pauser is a Safe owner");
        _safeExec(testSafe, testSafe, 0, abi.encodeCall(ISafeV141.removeOwner, (address(0x1), TEST_PAUSER, 2)), 0);
        h.setExpectedSafeNonce(2);
        // 10. A quote's symbol hash is not the config's name for it.
        vm.mockCall(
            l.quoteRegistry, abi.encodeCall(ArgusV6QuoteRegistry.symbolHash, (eurc)), abi.encode(keccak256("EURX"))
        );
        assertEq(h.check(cfg, l, portal), 1, "EURC's symbol hash");
        vm.clearMockedCalls();
        // 11. IA-R3c 3 / IA-R3d 1: a config hotKeys entry (here the keeper) that the Safe makes an owner.
        Portal9Cfg memory c3 = cfg;
        c3.hotKeys = new address[](1);
        c3.hotKeys[0] = TEST_KEEPER;
        assertEq(h.check(c3, l, portal), 0, "the keeper listed as a hot key, not an owner");
        _safeExec(testSafe, testSafe, 0, abi.encodeCall(ISafeV141.addOwnerWithThreshold, (TEST_KEEPER, 2)), 0);
        h.setExpectedSafeNonce(3);
        assertEq(h.check(c3, l, portal), 1, "a hot key is a Safe owner");
        // IA-R3d 1: hotKeys empty, the non-null keeper is a hot key all the same; listed twice, still one check.
        assertEq(cfg.hotKeys.length, 0);
        assertEq(h.check(cfg, l, portal), 1, "the keeper is a Safe owner, hotKeys empty");
        c3 = cfg;
        c3.keeper = address(0); // null: compared only at the canary
        assertEq(h.check(c3, l, portal), 0, "the same owner set, a null keeper");
        _safeExec(testSafe, testSafe, 0, abi.encodeCall(ISafeV141.removeOwner, (address(0x1), TEST_KEEPER, 2)), 0);
        h.setExpectedSafeNonce(4);
        // 12. IA-R3c 1: the Safe's singleton (SafeL2 v1.4.1) runs other code: Safe v1.4.1's, which answers every view
        //     the same, so only the code hash check fails.
        bytes memory l2Code = SAFE_SINGLETON_L2.code;
        vm.etch(SAFE_SINGLETON_L2, SAFE_SINGLETON.code);
        assertEq(h.check(cfg, l, portal), 1, "the singleton's code hash");
        vm.etch(SAFE_SINGLETON_L2, l2Code);
        assertEq(h.check(cfg, l, portal), 0, "every tamper undone: passes again");
    }

    /// @notice Vesting vault V5 (design C.13 / E14, Tooling D1 DEPLOY-16): the checker pins the stage-A vault. It passes
    ///         on the deployed line, then reports each case alone: the Portal's wiring slot 7 holding another vault
    ///         (one with the same code and sweeper: only the slot check can see it); an expected line that names
    ///         another vault; the vault's code replaced by a vault of another sweeper (code hash and `sweeper()`); each
    ///         E8 limit changed.
    function test_deployScripts_checkerPinsTheVestingVault() public {
        (Portal9Line memory l, address portal) = _deployConfigured();
        vm.prank(testSafe);
        ArgusV6IdentityClaims(l.identityClaims).setSignerSet(_signers(), 2);
        assertEq(h.check(cfg, l, portal), 0, "passes on the deployed line");
        // 1. A wrong vault in slot 7: an identical vault (same Safe, so same runtime and sweeper) at another address.
        address twin = address(new ArgusV6VestingVault(testSafe));
        assertEq(twin.codehash, l.vestingVault.codehash, "the twin has the same runtime");
        bytes32 slot7 = vm.load(portal, bytes32(uint256(7)));
        assertEq(address(uint160(uint256(slot7))), l.vestingVault, "slot 7 is PortalWiring.vestingVault");
        vm.store(portal, bytes32(uint256(7)), bytes32(uint256(uint160(twin))));
        assertEq(h.check(cfg, l, portal), 1, "the Portal is wired to another vault (slot 7)");
        vm.store(portal, bytes32(uint256(7)), slot7);
        // 2. An expected (predicted) line that names that other vault: its prediction and the slot both differ.
        Portal9Line memory l2 = abi.decode(abi.encode(l), (Portal9Line)); // a copy (`= l` would alias it)
        l2.vestingVault = twin;
        assertGt(h.check(cfg, l2, portal), 0, "a predicted file naming another vault");
        // 3. The vault's runtime is a vault of another sweeper: the code hash (DEPLOY-16) and sweeper() both fail.
        bytes memory code = l.vestingVault.code;
        vm.etch(l.vestingVault, address(new ArgusV6VestingVault(address(0xBAD5))).code);
        assertEq(h.check(cfg, l, portal), 2, "code hash (DEPLOY-16) and sweeper()");
        vm.etch(l.vestingVault, code);
        // 4. Each E8 limit, one at a time (the build's own value + 1).
        bytes4[6] memory limits = [
            IArgusV6VestingVault.MIN_FIRST_UNLOCK.selector,
            IArgusV6VestingVault.MIN_END.selector,
            IArgusV6VestingVault.MAX_END.selector,
            IArgusV6VestingVault.MIN_INTERVAL.selector,
            IArgusV6VestingVault.MAX_INTERVAL.selector,
            IArgusV6VestingVault.MAX_COUNT.selector
        ];
        for (uint256 i; i < 6; ++i) {
            // forge-lint: disable-next-line(unchecked-call)
            (, bytes memory v) = l.vestingVault.staticcall(abi.encodePacked(limits[i]));
            vm.mockCall(l.vestingVault, abi.encodePacked(limits[i]), abi.encode(abi.decode(v, (uint256)) + 1));
            assertEq(h.check(cfg, l, portal), 1, vm.toString(i));
            vm.clearMockedCalls();
        }
        assertEq(h.check(cfg, l, portal), 0, "every tamper undone: passes again");
    }

    /// @notice Audit round 2 R2-T-3: after stage A and BEFORE stage B's irreversible wire, a predicted file naming
    ///         another contract in any line slot (the vesting vault, slot 7 of the wiring, included) is refused by the
    ///         plain build's pre-wire check (`_preWire`, CheckPortal9PreWire), and a vault that is not this build's
    ///         `ArgusV6VestingVault(Safe)` by it and by stage B's own guard (`_requireVaultBeforeWire`).
    function test_deployScripts_preWireRefusesATamperedPredictedLine() public {
        (Portal9Line memory l,) = h.deployLine(cfg);
        assertEq(h.preWire(cfg, l), 0, "the deployed line passes before stage B");
        h.requireVaultBeforeWire(cfg, l);
        // 1. The vault slot names an identical vault (same Safe: same runtime, same sweeper) at another address: only
        //    the re-prediction tells them apart. Stage B's guard alone would accept it (it cannot re-predict).
        address twin = address(new ArgusV6VestingVault(testSafe));
        Portal9Line memory t = abi.decode(abi.encode(l), (Portal9Line));
        t.vestingVault = twin;
        assertEq(h.preWire(cfg, t), 1, "a predicted file naming another vault");
        // 2. Any other slot: the Zap names another contract with code.
        t = abi.decode(abi.encode(l), (Portal9Line));
        t.zap = l.feeRouter;
        assertEq(h.preWire(cfg, t), 1, "a predicted file naming another Zap");
        // 3. The vault's runtime is a vault of another sweeper: code hash and sweeper (DEPLOY-16, before the wire).
        bytes memory code = l.vestingVault.code;
        vm.etch(l.vestingVault, address(new ArgusV6VestingVault(address(0xBAD5))).code);
        assertEq(h.preWire(cfg, l), 2, "code hash (DEPLOY-16) and sweeper() before the wire");
        vm.expectRevert(
            bytes("Portal9: the predicted vesting vault is not a vault of the Safe (no code, or sweeper() is not addresses.safe; R2-T-3)")
        );
        h.requireVaultBeforeWire(cfg, l);
        // 4. Other code that answers sweeper() = the Safe: the code hash, and stage B's runtime comparison.
        vm.etch(l.vestingVault, address(new SweeperOnly(testSafe)).code);
        assertEq(h.preWire(cfg, l), 1, "code hash only");
        vm.expectRevert(bytes("Portal9: the predicted vesting vault's runtime is not this build's ArgusV6VestingVault(Safe) (R2-T-3)"));
        h.requireVaultBeforeWire(cfg, l);
        // 5. No code at the vault slot.
        vm.etch(l.vestingVault, "");
        assertEq(h.preWire(cfg, l), 3, "no code: the slot's code check, the code hash and sweeper()");
        vm.expectRevert(
            bytes("Portal9: the predicted vesting vault is not a vault of the Safe (no code, or sweeper() is not addresses.safe; R2-T-3)")
        );
        h.requireVaultBeforeWire(cfg, l);
        // 6. The same runtime with another CBOR metadata tail (what the linked build's vault looks like to stage B):
        //    stage B's guard compares without the tail and accepts it; the plain build's exact code hash does not.
        bytes memory other = bytes.concat(code);
        other[other.length - 3] = other[other.length - 3] ^ 0x01; // inside the tail (the solc version / ipfs bytes)
        vm.etch(l.vestingVault, other);
        h.requireVaultBeforeWire(cfg, l);
        assertEq(h.preWire(cfg, l), 1, "the exact code hash still tells the tails apart");
        vm.etch(l.vestingVault, code);
        assertEq(h.preWire(cfg, l), 0, "every tamper undone: passes again");
    }

    /// @notice R17 4: after the Safe sets a stand-in 2-of-3 signer set and unpauses, one launch on each of the five
    ///         admitted quotes (run A12: WETH, run A17: GBPA are admitted later) and on each standard basket.
    function test_deployScripts_launchEveryQuoteAndBasket() public {
        (Portal9Line memory l, address portal) = _deployConfigured();
        vm.startPrank(testSafe);
        ArgusV6IdentityClaims(l.identityClaims).setSignerSet(_signers(), 2);
        ArgusV6LineControl(l.lineControl).unpause();
        vm.stopPrank();
        string[] memory qs = vm.parseJsonStringArray(cfg.json, ".quoteOrder");
        uint256 launched;
        for (uint256 i; i < qs.length; ++i) {
            if (!vm.parseJsonBool(cfg.json, string.concat(".quotes.", qs[i], ".admitAtDeploy"))) continue;
            address q = vm.parseJsonAddress(cfg.json, string.concat(".quotes.", qs[i], ".address"));
            _give(q, CREATOR, 100 * vm.parseJsonUint(cfg.json, string.concat(".quotes.", qs[i], ".minCrankRaw")));
            (address token, uint256 g) = _launch(IArgusV6Portal(portal), l.hookFactory, q);
            assertLe(g, 12_000_000, "a typical launch <= 12M (9.2)");
            assertTrue(ArgusV6Portal(portal).isPortal9Launch(token), qs[i]);
            emit log_named_uint(string.concat("launch gas on ", qs[i]), g);
            ++launched;
        }
        assertEq(launched, 5, "five quotes (Tooling D1 I2 minus WETH, run A12, and GBPA, run A17)");
        ArgusV6BasketFactory bf = ArgusV6BasketFactory(l.basketFactory);
        for (uint256 i; i < bf.basketCount(); ++i) {
            ArgusV6Basket b = ArgusV6Basket(bf.basketAt(i));
            uint256 amount = 2e18;
            uint256[] memory need = b.amountsFor(amount, true);
            address[] memory cs = b.constituents();
            for (uint256 j; j < cs.length; ++j) {
                _give(cs[j], CREATOR, need[j]);
                vm.prank(CREATOR);
                IERC20(cs[j]).approve(address(b), need[j]);
            }
            vm.prank(CREATOR);
            b.mint(amount, CREATOR);
            (address token, uint256 g) = _launch(IArgusV6Portal(portal), l.hookFactory, address(b));
            assertLe(g, 12_000_000, "a typical launch <= 12M (9.2)");
            assertTrue(ArgusV6Portal(portal).isPortal9Launch(token));
            emit log_named_uint(string.concat("launch gas on basket ", b.symbol()), g);
        }
        assertEq(ArgusV6Portal(portal).launchCount(), 7, "five quotes + two baskets (run A17)");
    }

    /// @notice R17c / R17d (v2.22 §10 step 6, R18 Q1, R17c Q2 / Q5): the canary as Safe transactions. After bundles 1
    ///         and 2 and the signer set (launches paused), each canary batch (5 calls, a basket's 8) runs as ONE
    ///         Safe transaction (a real Safe v1.4.1, two owners' approvals) through MultiSendCallOnly, as the Transaction
    ///         Builder sends it: launches are
    ///         paused before and after each, a non-Safe launch is refused in between, each launch exists with the Safe
    ///         as creator of record, and the Safe's allowance to the Portal is exactly 0 afterwards. Then, still paused
    ///         (I-13): the canary-fund batch (one Safe transaction) pays the trader exactly what its buys need, 8 buys
    ///         per launch from that funding alone, a crank per launch by the keeper that spends lane budget, and the
    ///         Safe's claims batch.
    ///         Vesting vault V5: the EURC canary (`DEV_LOCK_QUOTE`) also makes an opening buy (one canary buy's worth)
    ///         whose output is half locked in the vesting vault for the Safe and half sent to it liquid; its minimum out
    ///         is DEPLOY-11's (the dry-run quote less 1%); `_assertDevLock` checks the `Locked` event, `getLock` and
    ///         the balances. Every other canary launch has no opening buy and no lock.
    function test_deployScripts_canaryAsSafeTransactions() public {
        (Portal9Line memory l, address portal) = _deployConfigured();
        ArgusV6LineControl lc = ArgusV6LineControl(l.lineControl);
        vm.prank(testSafe);
        ArgusV6IdentityClaims(l.identityClaims).setSignerSet(_signers(), 2);
        Portal9CanaryHarness k = new Portal9CanaryHarness();
        cfg.canaryTrader = address(k); // the harness is the canary trader here (it holds what it buys with)
        address multiSend = k.multiSend();
        assertGt(multiSend.code.length, 0, "MultiSendCallOnly v1.4.1 is on Arc");
        (address[] memory q, string[] memory names) = k.quotes(cfg, l);
        assertEq(q.length, 7, "five quotes + two standard baskets (WETH, run A12, and GBPA, run A17, admitted later)");
        address[] memory tokens = new address[](q.length);
        bool[] memory isBasket = new bool[](q.length);
        uint256 deadline = vm.getBlockTimestamp() + 7 days;
        for (uint256 i; i < q.length; ++i) {
            isBasket[i] = ArgusV6BasketFactory(l.basketFactory).isBasket(q[i]);
            // V5: the dev-lock canary's bundle quotes its opening buy by a dry run of the launch as the Safe, so the
            // Safe holds that launch's funds when the bundle is built (runbook 12.1 funds the Safe before 12.2).
            uint256 ob = k.openingBuy(l, q[i], names[i]);
            if (ob != 0) {
                (, uint256 s0,,,) = ArgusV6Portal(portal).previewTerms(q[i], 300, 500, [uint16(2_000), 4_000, 2_000, 2_000]);
                _give(q[i], testSafe, s0 + ob);
            }
            (SafeTx[] memory t, address token, uint256 seed) =
                k.canaryTxs(l, ArgusV6Portal(portal), testSafe, q[i], names[i], deadline);
            assertEq(
                t.length,
                isBasket[i] ? ArgusV6Basket(q[i]).constituents().length + 6 : 5,
                "approve, unpause, launch, pause, approve 0 (a basket approves its constituents and mints first)"
            );
            assertEq(bytes4(t[t.length - 4].data), ArgusV6LineControl.unpause.selector);
            assertEq(bytes4(t[t.length - 3].data), ArgusV6Portal.launch.selector);
            assertEq(bytes4(t[t.length - 2].data), ArgusV6LineControl.pause.selector);
            assertEq(t[t.length - 1].to, q[i], "the reset is on the approved token (a basket's: the basket token)");
            assertEq(t[t.length - 1].data, abi.encodeCall(IERC20.approve, (portal, 0)), "approve(Portal, 0) last");
            // The Safe holds exactly the seed (from the treasury), or a basket's constituents for it.
            if (isBasket[i]) {
                for (uint256 j; t[j].to != q[i]; ++j) {
                    // the constituent approvals come first, then Basket.mint (to = the basket)
                    (, uint256 amount) = abi.decode(_args(t[j].data), (address, uint256));
                    _give(t[j].to, testSafe, amount);
                }
            } else if (ob == 0) {
                _give(q[i], testSafe, seed);
            }
            assertTrue(lc.launchesPaused(), "paused before the canary transaction");
            vm.prank(CREATOR, CREATOR);
            (bool refusedOk, bytes memory ret) = portal.call(t[t.length - 3].data);
            assertFalse(refusedOk, "a non-Safe launch is refused while paused");
            // forge-lint: disable-next-line(unsafe-typecast) -- the revert selector: the first 4 bytes, by design
            assertEq(bytes4(ret), IArgusV6Portal.LaunchesPaused.selector);
            bytes memory batch = k.multiSendCall(t);
            vm.recordLogs();
            uint256 g = gasleft();
            _safeExec(testSafe, multiSend, 0, batch, 1); // ONE Safe transaction, 2-of-3 approvals (IA3-005)
            g -= gasleft();
            _assertDevLock(k, l, portal, _decodeLaunch(t[t.length - 3].data), token, names[i], vm.getRecordedLogs());
            emit log_named_uint(
                string.concat("canary Safe transaction gas, ", names[i], " (", vm.toString(t.length), " calls)"), g
            );
            assertLe(g, 15_000_000, "one canary Safe transaction is well under Arc's 30M block");
            assertTrue(lc.launchesPaused(), "paused after the canary transaction");
            assertTrue(ArgusV6Portal(portal).isPortal9Launch(token), names[i]);
            assertEq(ArgusV6CreatorRegistry(l.creatorRegistry).creatorOfRecord(token), testSafe, "Safe = creator");
            assertEq(ArgusV6CreatorRegistry(l.creatorRegistry).payeesOf(token)[0], testSafe, "Safe = payout");
            assertEq(IERC20(q[i]).allowance(testSafe, portal), 0, "R17c Q2: the Safe's allowance to the Portal is 0");
            if (isBasket[i]) {
                address[] memory cs = ArgusV6Basket(q[i]).constituents();
                for (uint256 j; j < cs.length; ++j) {
                    assertEq(IERC20(cs[j]).allowance(testSafe, q[i]), 0, "the mint used each constituent approval");
                }
            }
            tokens[i] = token;
        }
        // Tooling D1 I2 (434e12d) admitted XAUM and GBPA: nine canary launches, seven quotes + two baskets (`q.length`
        // above). This literal was 7 since then (stale, pre-existing at 57a308e); V5 adds no launch. Run A12 (M,
        // 2026-10-25): eight, WETH is admitted later (runbook 6.4). Run A17 (M, 2026-10-27): seven, GBPA too.
        assertEq(ArgusV6Portal(portal).launchCount(), 7, "five quotes + two baskets (run A17)");

        // R17c Q5: the canary-fund batch, ONE Safe transaction from the treasury (the Safe is given the totals here,
        // as the treasury stand-in), pays the trader exactly the batch's amounts.
        SafeTx[] memory fund = k.fundTxs(cfg, l, q, names);
        uint256[] memory sent = new uint256[](fund.length);
        for (uint256 i; i < fund.length; ++i) {
            (address to, uint256 amount) = abi.decode(_args(fund[i].data), (address, uint256));
            assertEq(bytes4(fund[i].data), IERC20.transfer.selector);
            assertEq(to, address(k), "every transfer goes to canaryTrader");
            for (uint256 j; j < i; ++j) {
                assertTrue(fund[j].to != fund[i].to, "one transfer per token");
            }
            _give(fund[i].to, testSafe, amount);
            sent[i] = IERC20(fund[i].to).balanceOf(address(k));
        }
        // Tooling D1 I2: seven quotes, so seven tokens to fund (one transfer per token; the baskets' constituents
        // USDC, EURC and ARGUS are among them). This literal was 5 since then (stale, pre-existing at 57a308e). Run A12:
        // six (no WETH canary). Run A17: five (no GBPA canary).
        assertEq(fund.length, 5, "USDC, EURC, cirBTC, XAUM, ARGUS (the baskets' constituents are among them; run A17)");
        {
            bytes memory fundBatch = k.multiSendCall(fund);
            uint256 gf = gasleft();
            _safeExec(testSafe, multiSend, 0, fundBatch, 1);
            gf -= gasleft();
            emit log_named_uint(
                string.concat("canary-fund Safe transaction gas (", vm.toString(fund.length), " calls)"), gf
            );
        }
        for (uint256 i; i < fund.length; ++i) {
            (, uint256 amount) = abi.decode(_args(fund[i].data), (address, uint256));
            assertEq(
                IERC20(fund[i].to).balanceOf(address(k)) - sent[i], amount, "the trader received the batch's amount"
            );
        }
        assertTrue(lc.launchesPaused(), "paused after the canary-fund transaction");

        // Still paused (I-13: only `launch` is): 8 buys per launch by the trader (the harness) from that funding alone,
        // one block apart, after the hook's 3-second window.
        vm.roll(vm.getBlockNumber() + 10);
        vm.warp(vm.getBlockTimestamp() + 10);
        for (uint256 r; r < 8; ++r) {
            for (uint256 i; i < q.length; ++i) {
                uint256 amount = k.buyRaw(l, q[i]);
                uint256 before = IERC20(tokens[i]).balanceOf(address(k));
                k.buy(cfg, ArgusV6Portal(portal), tokens[i], amount, isBasket[i]);
                assertGt(IERC20(tokens[i]).balanceOf(address(k)), before, "a buy while paused");
            }
            vm.roll(vm.getBlockNumber() + 1);
            vm.warp(vm.getBlockTimestamp() + 1);
        }
        // Every reference converges, then one crank per launch by a keeper spends lane budget.
        uint256 waited;
        for (uint256 i; i < q.length; ++i) {
            while (!k.converged(cfg, ArgusV6Portal(portal), tokens[i])) {
                vm.roll(vm.getBlockNumber() + 50);
                vm.warp(vm.getBlockTimestamp() + 50);
                waited += 50;
                assertLt(waited, 5_000, "the references converge");
            }
        }
        emit log_named_uint("blocks until every reference converged", waited);
        for (uint256 i; i < q.length; ++i) {
            IArgusV6Escrow e = IArgusV6Escrow(ArgusV6Portal(portal).launches(tokens[i]).escrow);
            uint256 b0 = e.laneBudget(Lane.BURN) + e.laneBudget(Lane.LIQUIDITY);
            vm.prank(cfg.keeper);
            ArgusV6LaneExecutor(l.laneExecutor).crank(tokens[i]);
            uint256 b1 = e.laneBudget(Lane.BURN) + e.laneBudget(Lane.LIQUIDITY);
            assertLt(b1, b0, string.concat("a crank while paused spends lane budget: ", names[i]));
        }
        // The Safe's claims batch, one Safe transaction.
        uint256[] memory held = new uint256[](q.length);
        for (uint256 i; i < q.length; ++i) {
            held[i] = IERC20(q[i]).balanceOf(testSafe);
        }
        bytes memory claims = k.multiSendCall(k.claimTxs(ArgusV6Portal(portal), testSafe, q, names));
        _safeExec(testSafe, multiSend, 0, claims, 1);
        for (uint256 i; i < q.length; ++i) {
            assertGt(IERC20(q[i]).balanceOf(testSafe), held[i], string.concat("the Safe's claim pays: ", names[i]));
        }
        assertTrue(lc.launchesPaused(), "still paused after trades, cranks and claims");
    }

    /// @dev V5: one canary transaction's dev-lock evidence. The dev-lock canary (EURC): its launch's params carry the
    ///      opening buy, the Safe as recipient, the partial lock and minTokensOut = DEPLOY-11's `_minOut` of the full
    ///      output; exactly one `Locked` from the vault (the Portal the depositor, the Safe the beneficiary, half the
    ///      `OpeningBuy` output, the canary's schedule from inclusion); `getLock` and `_devLockIn` agree; the vault holds
    ///      the locked half, the Safe the liquid half. Any other canary: no opening buy and no `Locked`.
    function _assertDevLock(
        Portal9CanaryHarness k,
        Portal9Line memory l,
        address portal,
        LaunchParams memory p,
        address token,
        string memory name,
        Vm.Log[] memory logs
    ) internal view {
        (uint256 out, uint256 nLocked, uint256 id) = _scanDevLockLogs(l, portal, token, logs);
        if (!k.isDevLockCanary(name)) {
            assertEq(p.openingBuyQuote, 0, "no opening buy");
            assertEq(p.devLock.count, 0, "no dev lock");
            assertEq(nLocked, 0, "no Locked");
            return;
        }
        assertEq(nLocked, 1, "exactly one Locked: the dev-lock canary's");
        assertEq(p.openingBuyQuote, k.openingBuy(l, p.quote, name), "the opening buy: one canary buy's worth");
        assertEq(p.openingBuyRecipient, testSafe, "the opening buy's recipient (the lock's beneficiary): the Safe");
        assertEq(p.devLock.lockBps, 5_000, "a PARTIAL dev lock: 50%");
        assertEq(p.devLock.firstUnlockAfter, 1 days, "the first tranche 1 day after inclusion");
        assertEq(p.devLock.interval, 1 days, "daily tranches");
        assertEq(p.devLock.count, 7, "7 tranches");
        assertEq(p.minTokensOut, out * 9_900 / 10_000, "DEPLOY-11: the dry-run quote less 1% (the quote is exact)");
        _assertDevLockHoldings(l, token, id, out);
        (uint256 id2,) = k.devLockIn(l, portal, testSafe, token, logs); // the status script's rule (R2-T-2) agrees
        assertEq(id2, id, "the status script's dev lock");
    }

    /// @dev The canary batch's `Portal.launch` call, decoded.
    function _decodeLaunch(bytes memory data) internal pure returns (LaunchParams memory) {
        return abi.decode(_args(data), (LaunchParams));
    }

    /// @dev The launch transaction's `OpeningBuy.tokensOut` and its `Locked` events, each checked (from the vault, the
    ///      canary token, the Safe the beneficiary, the Portal the depositor, the canary's schedule, = `getLock`).
    function _scanDevLockLogs(Portal9Line memory l, address portal, address token, Vm.Log[] memory logs)
        internal
        view
        returns (uint256 out, uint256 nLocked, uint256 id)
    {
        for (uint256 j; j < logs.length; ++j) {
            if (logs[j].emitter == portal && logs[j].topics[0] == IArgusV6Portal.OpeningBuy.selector) {
                (, out) = abi.decode(logs[j].data, (uint256, uint256));
            }
            if (logs[j].topics[0] != IArgusV6VestingVault.Locked.selector) continue;
            ++nLocked;
            id = this.checkLockedLog(l.vestingVault, portal, token, logs[j]); // external: its own stack frame (via-IR)
        }
    }

    /// @dev Not a test (no `test` prefix): one `Locked` log of the dev-lock canary, checked. External only so via-IR
    ///      compiles it in its own frame (inlined into the canary test it is too deep for the stack).
    function checkLockedLog(address vault, address portal, address token, Vm.Log calldata lg)
        external
        view
        returns (uint256 id)
    {
        assertEq(lg.emitter, vault, "Locked comes from the vault");
        id = uint256(lg.topics[1]);
        assertEq(address(uint160(uint256(lg.topics[2]))), token, "Locked: the canary token");
        assertEq(address(uint160(uint256(lg.topics[3]))), testSafe, "Locked: beneficiary the Safe");
        (address depositor, uint256 amount, uint64 first, uint32 interval, uint16 count) =
            abi.decode(lg.data, (address, uint256, uint64, uint32, uint16));
        assertEq(depositor, portal, "Locked: the Portal deposits");
        assertEq(first, vm.getBlockTimestamp() + 1 days, "Locked: first tranche 1 day after inclusion");
        assertEq(interval, 1 days, "Locked: daily tranches");
        assertEq(count, 7, "Locked: 7 tranches");
        assertEq(amount, IArgusV6VestingVault(vault).getLock(id).amount, "Locked amount = getLock");
    }

    /// @dev `getLock` and the balances: locked = floor(out x 5,000 / 10,000) in the vault, the rest liquid to the Safe.
    function _assertDevLockHoldings(Portal9Line memory l, address token, uint256 id, uint256 out)
        internal
        view
    {
        IArgusV6VestingVault.Lock memory r = IArgusV6VestingVault(l.vestingVault).getLock(id);
        assertEq(uint256(r.amount), out * 5_000 / 10_000, "locked = floor(out x lockBps / 10,000)");
        assertEq(r.token, token, "getLock: the canary token");
        assertEq(r.beneficiary, testSafe, "getLock: beneficiary the Safe");
        assertEq(uint256(r.released), 0, "getLock: nothing released yet");
        assertEq(IERC20(token).balanceOf(testSafe), out - r.amount, "the rest liquid to the Safe");
        assertEq(IERC20(token).balanceOf(l.vestingVault), r.amount, "the vault holds the locked half");
        assertEq(IArgusV6VestingVault(l.vestingVault).lockedTotal(token), r.amount);
    }

    /// @dev IA3-005 on Arc's real Safe v1.4.1 contracts (the offline one-per-refusal tests: test/ia/IA3DeployChecks).
    function _refuseSafesOnTheFork() internal {
        Portal9Cfg memory d = cfg;
        // The R18 rehearsal's stand-in (owners without the deploy key, but not a Safe): refused at its first missing
        // view, getThreshold (it has no singleton in slot 0 and no VERSION() either).
        vm.etch(address(0x5afE0000000000000000000000000000000005aF), address(new StandInSafe()).code);
        d.safe = address(0x5afE0000000000000000000000000000000005aF);
        vm.expectRevert(bytes("Portal9: the Safe's threshold is below 2 (7, IA3-005)"));
        h.requireReady(d);
        // A real Safe v1.4.1, threshold 1.
        d.safe = _newSafe(SAFE_SINGLETON, 1, 0x11);
        vm.expectRevert(bytes("Portal9: the Safe's threshold is below 2 (7, IA3-005)"));
        h.requireReady(d);
        // A real Safe v1.4.1 (2-of-3) that enabled a module by a Safe transaction.
        d.safe = _newSafe(SAFE_SINGLETON, 2, 0x12);
        _safeExec(d.safe, d.safe, 0, abi.encodeCall(ISafeV141.enableModule, (address(0xBAD0))), 0);
        vm.expectRevert(bytes("Portal9: the Safe has a module enabled, or getModulesPaginated() fails (7, IA3-005)"));
        h.requireReady(d);
        // A real Safe v1.4.1 (2-of-3) with a guard in GuardManager's slot.
        d.safe = _newSafe(SAFE_SINGLETON, 2, 0x13);
        vm.store(d.safe, SAFE_GUARD_SLOT_T, bytes32(uint256(uint160(address(0x6A2D)))));
        vm.expectRevert(bytes("Portal9: the Safe has a guard set (IA3-005)"));
        h.requireReady(d);
        // A real Safe v1.4.1 whose singleton the config does not list.
        d.safe = _newSafe(SAFE_SINGLETON, 2, 0x14);
        d.safeSingletons = new address[](1);
        d.safeSingletons[0] = SAFE_SINGLETON_L2;
        d.safeSingletonVersions = new string[](1);
        d.safeSingletonVersions[0] = "1.4.1";
        d.safeSingletonCodeHashes = new bytes32[](1); // IA-R3c 1: one recorded hash per singleton
        d.safeSingletonCodeHashes[0] = SAFE_SINGLETON_L2.codehash;
        vm.expectRevert(
            bytes("Portal9: the Safe proxy's singleton (slot 0) is not a config safeChecks.singletons entry (IA3-005)")
        );
        h.requireReady(d);
        // The committed config lists the Arc v1.4.1 and v1.5.0 singletons (Safe, SafeL2 each; IA-R3b, the v1.5.0 cases:
        // SafeVersionsFork.t.sol); a 2-of-3 on the v1.4.1 L1 singleton passes.
        d = cfg;
        assertEq(committed.safeSingletons.length, 4, "config safeChecks.singletons: Safe and SafeL2, v1.4.1 and v1.5.0");
        assertEq(committed.safeSingletons[0], SAFE_SINGLETON);
        assertEq(committed.safeSingletons[1], SAFE_SINGLETON_L2);
        d.safe = _newSafe(SAFE_SINGLETON, 2, 0x15);
        h.requireReady(d);
    }

    /// @notice Tooling D1 I2 (M, 2026-10-07): bundle 1 admits XAUM and GBPA like the other five quotes. Run A17 (M,
    ///         2026-10-27): GBPA is admitted later (runbook 6.4), so bundle 1 has an admitQuote for XAUM and no
    ///         admitQuote or setPricePools for GBPA. (The function keeps its indexed name.)
    function test_deployScripts_xaumGbpaAdmitted() public {
        (Portal9Line memory l,) = _deployConfigured();
        ArgusV6QuoteRegistry reg = ArgusV6QuoteRegistry(l.quoteRegistry);
        assertTrue(reg.admitted(XAUM), "XAUM admitted");
        assertFalse(reg.admitted(GBPA), "GBPA not admitted at deploy (run A17)");
        SafeTx[] memory a = h.configureTxs(cfg, l);
        uint256 xaum;
        uint256 gbpa;
        for (uint256 i; i < a.length; ++i) {
            bytes4 sel = bytes4(a[i].data);
            if (sel != ArgusV6QuoteRegistry.admitQuote.selector && sel != ArgusV6QuoteRegistry.setPricePools.selector) {
                continue;
            }
            address q = abi.decode(_args(a[i].data), (address));
            if (q == XAUM && sel == ArgusV6QuoteRegistry.admitQuote.selector) ++xaum;
            if (q == GBPA) ++gbpa;
        }
        assertEq(xaum, 1, "one admitQuote for XAUM");
        assertEq(gbpa, 0, "no admitQuote or setPricePools for GBPA (run A17)");
    }

    string constant SAFE_CREATION_TX_NULL =
        "Portal9: config addresses.safeCreationTx is null - record the Safe's creation transaction and verify it (tools/portal9-deploy safe-creation) before running (IA-F3b)";

    /// @notice R17 3f / v2.18 Q6: every script refuses to run on the committed config (null addresses), and the
    ///         internals refuse each null, a Safe without code, a wrong chain, a deploy key that owns the
    ///         Safe, and stage B before stage A.
    function test_deployScripts_refuseNullOrCodeless() public {
        string memory nullSafe = "Portal9: config address safe is null - fill it before running";
        PredictPortal9Line s1 = new PredictPortal9Line();
        DeployPortal9Line s2 = new DeployPortal9Line();
        PredictPortal9Portal s3 = new PredictPortal9Portal();
        DeployPortal9Portal s4 = new DeployPortal9Portal();
        Portal9SafeBundle s5 = new Portal9SafeBundle();
        CheckPortal9 s6 = new CheckPortal9();
        vm.expectRevert(bytes(nullSafe));
        s1.run();
        vm.expectRevert(bytes(nullSafe));
        s2.run();
        vm.expectRevert(bytes(nullSafe));
        s3.run();
        vm.expectRevert(bytes(nullSafe));
        s4.run();
        vm.expectRevert(bytes(nullSafe));
        s5.run();
        vm.expectRevert(bytes(nullSafe));
        s6.run();

        // V5: five inputs (the lockVault input is gone; the vault is a stage-A contract)
        string[5] memory fields = ["safe", "pauser", "deployer", "buybackWallet", "teamWallet"];
        for (uint256 i; i < 5; ++i) {
            Portal9Cfg memory c = cfg;
            if (i == 0) c.safe = address(0);
            if (i == 1) c.pauser = address(0);
            if (i == 2) c.deployer = address(0);
            if (i == 3) c.buybackWallet = address(0);
            if (i == 4) c.teamWallet = address(0);
            vm.expectRevert(
                bytes(string.concat("Portal9: config address ", fields[i], " is null - fill it before running"))
            );
            h.requireReady(c);
            vm.expectRevert(
                bytes(string.concat("Portal9: config address ", fields[i], " is null - fill it before running"))
            );
            h.deployLine(c);
        }
        Portal9Cfg memory d = cfg;
        d.safe = address(0x5AFE2);
        vm.expectRevert(bytes("Portal9: config address safe has no code on this chain"));
        h.requireReady(d);
        d = cfg;
        d.deployer = address(0x0A11CE); // an owner of the stand-in Safe
        vm.expectRevert(bytes("Portal9: the deploy key is an owner of the Safe (10 step 1)"));
        h.requireReady(d);
        _refuseSafesOnTheFork();
        d = cfg;
        d.chainId = 1;
        vm.expectRevert(bytes("Portal9: block.chainid differs from the config's chainId"));
        h.requireReady(d);
        Portal9Line memory p = h.predictLine(cfg);
        vm.expectRevert(bytes("Portal9: a stage-A contract has no code - run DeployPortal9Line first"));
        h.deployPortal(cfg, p);
        h.requireReady(cfg); // the stand-in config is complete
        // IA-F3b Q1 (IA-M2): the Safe is set, its creation transaction is not: refused, at the gate and at stage A.
        d = cfg;
        d.safeCreationTx = bytes32(0);
        vm.expectRevert(bytes(SAFE_CREATION_TX_NULL));
        h.requireNonNull(d);
        vm.expectRevert(bytes(SAFE_CREATION_TX_NULL));
        h.deployLine(d);
        // v2.22 R17c Q5: the canary refuses a null canaryTrader or keeper; the deploy stages do not need them.
        d = cfg;
        d.canaryTrader = address(0);
        vm.expectRevert(bytes("Portal9: config address canaryTrader is null - fill it before running"));
        h.requireCanaryReady(d);
        h.requireReady(d);
        d = cfg;
        d.keeper = address(0);
        vm.expectRevert(bytes("Portal9: config address keeper is null - fill it before running"));
        h.requireCanaryReady(d);
        d = cfg;
        d.keeper = d.safe;
        vm.expectRevert(bytes("Portal9: canaryTrader / keeper must not be the Safe"));
        h.requireCanaryReady(d);
        h.requireCanaryReady(cfg);
        assertEq(committed.canaryTrader, address(0), "the committed config leaves canaryTrader null");
        assertEq(committed.keeper, address(0), "the committed config leaves keeper null");
    }
}
