// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {Portal9LaunchRecord, V4PoolKey} from "../../src/ArgusMigration.sol";

// ABI copies of Portal 9's launch types (contracts-portal9/src/types/ArgusV6Types.sol at the pinned commit). This project
// doesn't compile Portal 9: its line runs from the pinned bytecode in test/fixtures/portal9.
struct SplitLeg {
    address wallet;
    uint16 bps;
}

struct PayoutConfig {
    uint8 mode; // 0 is WALLET
    address wallet;
    SplitLeg[] split;
    bytes32 provider;
    uint256 subject;
}

struct DevLock {
    uint16 lockBps;
    uint32 firstUnlockAfter;
    uint32 interval;
    uint16 count;
}

struct LaunchParams {
    string name;
    string symbol;
    bytes32 tokenSalt;
    bytes32 hookSalt;
    bytes32 partsSalt;
    uint16 buyTaxBps;
    uint16 sellTaxBps;
    uint16[4] alloc;
    address quote;
    PayoutConfig payout;
    address[] snipeList;
    uint256 openingBuyQuote;
    address openingBuyRecipient;
    uint256 minTokensOut;
    DevLock devLock;
    uint256 maxSeedQuote;
    bytes32 expectedTermsHash;
    uint256 deadline;
    uint256 maxLaunchFee;
}

struct PortalWiring {
    address tokenFactory;
    address partsFactory;
    address hookFactory;
    address laneExecutor;
    address creatorRegistry;
    address takeoverDesk;
    address identityClaims;
    address vestingVault;
    address basketFactory;
    address zap;
}

interface IPortal9 {
    function wire(PortalWiring calldata w) external;
    function launch(LaunchParams calldata p) external returns (address token);
    function launches(address token) external view returns (Portal9LaunchRecord memory);
    function isPortal9Launch(address token) external view returns (bool);
    function poolManager() external view returns (address);
    function predictToken(address launcher, bytes32 tokenSalt, string calldata name, string calldata symbol) external view returns (address);
    function hookInitCodeHash(address launcher, bytes32 partsSalt, address quote, uint16 buyTaxBps, uint16 sellTaxBps) external view returns (bytes32);
    function previewTerms(address quote, uint16 buyTaxBps, uint16 sellTaxBps, uint16[4] calldata alloc)
        external
        view
        returns (bytes32 hash, uint256 seedAmountNow, uint16 treasuryBps, uint256 launchFee, uint256 priceUsed);
}

interface IPortal9Hook {
    function bonded() external view returns (bool);
    function bondTickLive() external view returns (int24 tick, uint256 refreshedAt);
    function buyTaxBps() external view returns (uint16);
    function currentSurchargeBps(address origin, bool isBuy) external view returns (uint256);
    function escrow() external view returns (address);
    function router() external view returns (address);
}

interface IWire {
    function wire(address a, address b) external;
    function wire(address a, address b, address c) external;
    function wire(address a) external;
    function setPortal(address portal) external;
}

interface IConfig {
    function pause() external;
    function unpause() external;
    function setBasketFactory(address f) external;
    function setLaunchFee(uint256 fee) external;
    function setTreasuryBps(uint16 bps) external;
    function admitQuote(address quote, uint8 kind, bool isUsd, uint256 minCrankRaw, uint8 maxHops) external;
}

/// @notice Deploys the real Portal 9 line on an Arc fork from pinned bytecode, in its own section 10 step 3 order
///         (test/integration/IntegrationBase.sol at the pin), on Arc's real PoolManager and PositionManager. Every contract
///         is a plain CREATE from this test rather than through the CREATE2 deployer: addresses don't matter here. The readers
///         and the identity signer set are left out, because a USDC-quoted WALLET launch reaches neither.
abstract contract Portal9Line is Test {
    address internal constant PM = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address internal constant POSM = 0x6049c9a0e26405C0985f9E3685C87d0aE917f82B;
    address internal constant UNIVERSAL_ROUTER = 0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1;
    address internal constant USDC = 0x3600000000000000000000000000000000000000;
    address internal constant LINE_SAFE = address(0x5AFE);
    address internal constant DEPLOYER = address(0xDE91);
    address internal constant BUYBACK = address(0xB0B0);
    address internal constant TEAM = address(0x7EA0);
    string internal constant FIXTURES = "test/fixtures/portal9/";
    string internal constant PORTAL9_COMMIT = "da459cd130e0a6a9d356b2676fbcfae370a5104e";

    IPortal9 internal portal9;

    /// PRD v1.9 DD2: the LIVE Portal 9 line on Arc and its admin Safe. Fork proofs run on it at LIVE_BLOCK (read 2026-11-15:
    /// launches unpaused, treasuryBps 3,000, launchFee 0, USDC admitted with a 10,000 raw seed).
    uint256 internal constant LIVE_BLOCK = 31_489_000;
    address internal constant LIVE_PORTAL = 0x4B3E00D773BF865804acDb956aFB5993285d50EB;
    address internal constant LIVE_SAFE = 0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB;
    /// The hookFactory in the Portal's one `Wired` event (block 30,794,328, tx 0x78291de2...); the Portal keeps its wiring internal.
    address internal constant LIVE_HOOK_FACTORY = 0x8033Bba586BE79603cF20AF094ae4b7F21A14aBF;

    /// Points this test at the live line instead of deploying one, and asserts it names the pinned Safe. That its code is the
    /// pinned build is LivePortal9.fork.t.sol's test_livePortal_isThePinnedBuild.
    function _useLiveLine() internal {
        portal9 = IPortal9(LIVE_PORTAL);
        hookFactory_ = LIVE_HOOK_FACTORY;
        assertEq(ILineSafe(ILineSafe(LIVE_PORTAL).lineControl()).safe(), LIVE_SAFE, "the live line names the pinned Safe");
        console2.log("LIVE Portal 9 line at block", block.number);
    }

    function _code(string memory name) internal view returns (bytes memory) {
        return vm.parseBytes(vm.readFile(string.concat(FIXTURES, name, ".hex")));
    }

    function _create(bytes memory init) internal returns (address a) {
        assembly ("memory-safe") {
            a := create(0, add(init, 0x20), mload(init))
        }
        require(a != address(0), "deploy failed");
    }

    function _make(string memory name, bytes memory args) internal returns (address) {
        return _create(abi.encodePacked(_code(name), args));
    }

    /// The Portal's only link reference: the placeholder is replaced in the hex, as forge's linker would.
    function _portalCode(address launchMath, address lineControl, address reg, address router) internal view returns (bytes memory) {
        string memory hexCode = vm.readFile(string.concat(FIXTURES, "ArgusV6Portal.hex"));
        string memory placeholder = vm.parseJsonString(vm.readFile(string.concat(FIXTURES, "manifest.json")), ".contracts.ArgusV6Portal.linkPlaceholder");
        string memory lib = vm.replace(vm.toLowercase(vm.toString(launchMath)), "0x", "");
        return abi.encodePacked(vm.parseBytes(vm.replace(hexCode, placeholder, lib)), abi.encode(DEPLOYER, PM, POSM, UNIVERSAL_ROUTER, lineControl, reg, router));
    }

    struct Line {
        address lineControl;
        address reg;
        address router;
        address vault;
        address executor;
        address ic;
        address registry;
        address desk;
        address tokenFactory;
        address partsFactory;
        address hookFactory;
        address basketFactory;
        address zap;
        address launchMath;
    }

    function _deployLine() internal {
        string memory manifest = vm.readFile(string.concat(FIXTURES, "manifest.json"));
        assertEq(vm.parseJsonString(manifest, ".portal9Commit"), PORTAL9_COMMIT, "the fixture is the pinned commit");
        Line memory l;
        l.lineControl = _make("ArgusV6LineControl", abi.encode(LINE_SAFE, address(0)));
        l.reg = _make("ArgusV6QuoteRegistry", abi.encode(LINE_SAFE, address(0)));
        l.router = _make("ArgusV6FeeRouter", abi.encode(LINE_SAFE, PM, BUYBACK, TEAM));
        l.vault = _make("ArgusV6VestingVault", abi.encode(LINE_SAFE));
        l.executor = _make("ArgusV6LaneExecutor", abi.encode(PM, POSM, DEPLOYER));
        l.ic = _make("ArgusV6IdentityClaims", abi.encode(LINE_SAFE, DEPLOYER, PM));
        l.registry = _make("ArgusV6CreatorRegistry", abi.encode(LINE_SAFE, DEPLOYER));
        l.desk = _make("ArgusV6TakeoverDesk", abi.encode(LINE_SAFE, DEPLOYER, USDC, l.registry, l.router));
        l.tokenFactory = _make("ArgusV6TokenFactory", abi.encode(DEPLOYER));
        l.partsFactory = _make("ArgusV6PartsFactory", abi.encode(DEPLOYER, PM, POSM, l.executor));
        l.hookFactory = _make("ArgusV6HookFactory", abi.encode(DEPLOYER));
        l.basketFactory = _make("ArgusV6BasketFactory", abi.encode(LINE_SAFE, l.reg));
        l.zap = _make("ArgusV6Zap", abi.encode(LINE_SAFE, PM, l.basketFactory));
        l.launchMath = _create(_code("ArgusV6LaunchMath"));
        portal9 = IPortal9(_create(_portalCode(l.launchMath, l.lineControl, l.reg, l.router)));
        address portal = address(portal9);

        vm.startPrank(DEPLOYER);
        IWire(l.ic).wire(l.registry, portal);
        IWire(l.registry).wire(portal, l.desk, l.ic);
        IWire(l.desk).wire(portal);
        IWire(l.tokenFactory).setPortal(portal);
        IWire(l.partsFactory).setPortal(portal);
        IWire(l.hookFactory).setPortal(portal);
        IWire(l.executor).setPortal(portal);
        portal9.wire(PortalWiring(l.tokenFactory, l.partsFactory, l.hookFactory, l.executor, l.registry, l.desk, l.ic, l.vault, l.basketFactory, l.zap));
        vm.stopPrank();

        vm.startPrank(LINE_SAFE);
        IConfig(l.reg).setBasketFactory(l.basketFactory);
        IConfig(l.router).setBasketFactory(l.basketFactory);
        IConfig(l.lineControl).setLaunchFee(0);
        IConfig(l.lineControl).setTreasuryBps(3_000);
        IConfig(l.reg).admitQuote(USDC, 0, true, 1e6, 0);
        IConfig(l.lineControl).unpause();
        vm.stopPrank();
        hookFactory_ = l.hookFactory;
    }

    address internal hookFactory_;

    /// The first salt giving a hook address with Portal 9's exact permission bits (script/HookSaltMiner.sol at the pin).
    function _mineHookSalt(bytes32 initCodeHash) internal view returns (bytes32 salt) {
        for (uint256 i; ; i++) {
            bytes32 h = keccak256(abi.encodePacked(bytes1(0xff), hookFactory_, bytes32(i), initCodeHash));
            if (uint256(h) & 0x3FFF == 0x28EC) return bytes32(i);
        }
    }

    /// A USDC-quoted launch from `launcher`: taxes 1%/1%, the creator lane takes everything (dividends lane 0, as the runbook
    /// says), one opening buy to `launcher`. `tokenBelowUsdc` picks the pool's orientation by searching token salts.
    function _launchParams(address launcher, address payoutWallet, uint256 openingBuy, uint256 minTokensOut, bool tokenBelowUsdc)
        internal
        view
        returns (LaunchParams memory p)
    {
        p.name = "Kairo Reborn";
        p.symbol = "KAIRON";
        for (uint256 i; ; i++) {
            p.tokenSalt = keccak256(abi.encode("token", i));
            if ((portal9.predictToken(launcher, p.tokenSalt, p.name, p.symbol) < USDC) == tokenBelowUsdc) break;
        }
        p.partsSalt = keccak256("parts");
        p.buyTaxBps = 100;
        p.sellTaxBps = 100;
        p.alloc = [uint16(10_000), 0, 0, 0];
        p.quote = USDC;
        p.payout.wallet = payoutWallet;
        p.openingBuyQuote = openingBuy;
        p.openingBuyRecipient = launcher;
        p.minTokensOut = minTokensOut;
        p.deadline = block.timestamp + 1 hours;
        (bytes32 terms, uint256 seed,, uint256 fee,) = portal9.previewTerms(USDC, 100, 100, p.alloc);
        p.expectedTermsHash = terms;
        p.maxSeedQuote = seed;
        p.maxLaunchFee = fee;
        p.hookSalt = _mineHookSalt(portal9.hookInitCodeHash(launcher, p.partsSalt, USDC, 100, 100));
    }

    function _poolKey(address token) internal view returns (V4PoolKey memory key) {
        Portal9LaunchRecord memory r = portal9.launches(token);
        bool q0 = USDC < token;
        key = V4PoolKey(q0 ? USDC : token, q0 ? token : USDC, 0x800000, 200, r.hook);
    }

    /// StateLibrary's reads. `pools` is PoolManager's mapping at slot 6.
    function _slot0(bytes32 poolId) internal view returns (uint160 sqrtPriceX96, int24 tick) {
        bytes32 word = IExtsload(PM).extsload(keccak256(abi.encode(poolId, uint256(6))));
        sqrtPriceX96 = uint160(uint256(word));
        tick = int24(int256(uint256(word) >> 160));
    }

    function _liquidity(bytes32 poolId) internal view returns (uint128) {
        return uint128(uint256(IExtsload(PM).extsload(bytes32(uint256(keccak256(abi.encode(poolId, uint256(6)))) + 3))));
    }
}

interface ILineSafe {
    function lineControl() external view returns (address);
    function safe() external view returns (address);
}

interface IExtsload {
    function extsload(bytes32 slot) external view returns (bytes32);
}
