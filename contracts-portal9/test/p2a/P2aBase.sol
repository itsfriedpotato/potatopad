// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6LineControl} from "../../src/ArgusV6LineControl.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {IArgusV6Escrow} from "../../src/interfaces/IArgusV6Escrow.sol";
import {IArgusV6Token} from "../../src/interfaces/IArgusV6Token.sol";
import {EscrowBinding, PayoutConfig, PayoutMode, SplitLeg} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {MockVestingVault} from "../mocks/MockVestingVault.sol";
import {MockTokenFactory, MockTaxHook, MockLaneExecutor} from "../p1b/mocks/P1bMocks.sol";
import {MockDeskP2a, MockIdentityP2a} from "./mocks/P2aMocks.sol";

/// @notice P2a fixture: the REAL CreatorRegistry wired to the REAL P1b token + escrow (on a fresh v4-core PoolManager,
///         booked by the P1b fee-booking mock hook). The test contract plays the Portal (P1d): it deploys and binds
///         the parts as §5 steps 6-7 and 9 do, and answers `isReserved` (R-POR-8) from a test-controlled set. The
///         TakeoverDesk (R6) and IdentityClaims (P3) are mocks.
abstract contract P2aBase is Test {
    address constant SAFE = address(0x5AFE);
    address constant ROUTER = address(0x7007E7);
    address constant LAUNCHER = address(0x1A0C);
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 constant X = bytes32("x");
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 constant GITHUB = bytes32("github");

    PoolManager pm;
    MockERC20D quote;
    MockTokenFactory factory;
    MockLaneExecutor executor;
    MockVestingVault vault;
    ArgusV6LineControl lineControl;
    ArgusV6CreatorRegistry registry;
    MockDeskP2a desk;
    MockIdentityP2a identity;

    mapping(address => bool) internal reserved;

    struct L {
        ArgusV6Token token;
        ArgusV6Escrow escrow;
        MockTaxHook hook;
    }

    uint16 treasuryBps = 3_000;
    uint16[4] alloc = [uint16(2_000), 4_000, 2_000, 2_000];
    uint256 nonce;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        pm = new PoolManager(address(this));
        quote = new MockERC20D("Quote", "QT", 6);
        factory = new MockTokenFactory(address(this));
        executor = new MockLaneExecutor();
        vault = new MockVestingVault();
        lineControl = new ArgusV6LineControl(SAFE, address(0));
        registry = new ArgusV6CreatorRegistry(SAFE, address(this));
        desk = new MockDeskP2a();
        identity = new MockIdentityP2a();
        desk.setRegistry(registry);
        identity.setRegistry(registry);
        identity.addProvider(X);
        identity.addProvider(GITHUB);
        registry.wire(address(this), address(desk), address(identity));
        reserved[address(pm)] = true;
        reserved[ROUTER] = true;
        reserved[DEAD] = true;
        reserved[address(registry)] = true;
        reserved[address(desk)] = true;
        reserved[address(identity)] = true;
    }

    // ---------------------------------------------------------------- the Portal's side (P1d stand-in)
    /// @notice R-POR-8 `isReserved(token, addr)`: the fixed set plus the launch's own parts.
    function isReserved(address token, address addr) external view returns (bool) {
        if (reserved[addr] || addr == token) return true;
        if (token.code.length != 0) {
            IArgusV6Token t = IArgusV6Token(token);
            if (addr == t.escrow() || addr == t.hook()) return true;
        }
        return false;
    }

    /// @notice §5 steps 4-7: a token, its escrow and hook, bound; the registry is NOT bound yet (step 9).
    function _deploy() internal returns (L memory l) {
        ++nonce;
        l.token = factory.deploy("Launch", "LCH");
        l.escrow = new ArgusV6Escrow(address(this), IPoolManager(address(pm)));
        l.hook = new MockTaxHook(IPoolManager(address(pm)));
        address[5] memory ex = [address(pm), address(l.escrow), address(l.hook), address(executor), address(vault)];
        for (uint256 i; i < ex.length; ++i) {
            l.token.exclude(ex[i]);
        }
        l.token.exclude(address(0x10C4E7));
        l.token.bindHook(address(l.hook), address(l.escrow), address(0x10C4E7), address(vault), address(lineControl));
        EscrowBinding memory b;
        b.token = address(l.token);
        b.quote = address(quote);
        b.router = ROUTER;
        b.laneExecutor = address(executor);
        b.creatorRegistry = address(registry);
        b.identityClaims = address(identity);
        b.treasuryBps = treasuryBps;
        b.alloc = alloc;
        b.minCrankRaw = 1e6;
        l.escrow.bind(b);
        l.hook.wire(IArgusV6Token(address(l.token)), IArgusV6Escrow(address(l.escrow)), ROUTER, address(quote));
    }

    /// @notice §5 step 9.
    function _launch(PayoutConfig memory c) internal returns (L memory l) {
        l = _deploy();
        registry.bind(address(l.token), c, LAUNCHER);
    }

    // ---------------------------------------------------------------- configs
    function _wallet(address w) internal pure returns (PayoutConfig memory c) {
        c.mode = PayoutMode.WALLET;
        c.wallet = w;
    }

    function _split(address[] memory ws, uint16[] memory bps) internal pure returns (PayoutConfig memory c) {
        c.mode = PayoutMode.SPLIT;
        c.split = new SplitLeg[](ws.length);
        for (uint256 i; i < ws.length; ++i) {
            c.split[i] = SplitLeg({wallet: ws[i], bps: bps[i]});
        }
    }

    /// @notice `n` legs at `0xA000 + i`, equal shares (the remainder on leg 0).
    function _splitN(uint256 n) internal pure returns (PayoutConfig memory c) {
        address[] memory ws = new address[](n);
        uint16[] memory bps = new uint16[](n);
        uint256 each = 10_000 / n;
        for (uint256 i; i < n; ++i) {
            ws[i] = _legAddr(i);
            // forge-lint: disable-next-line(unsafe-typecast)
            bps[i] = uint16(each);
        }
        // forge-lint: disable-next-line(unsafe-typecast)
        bps[0] += uint16(10_000 - each * n);
        return _split(ws, bps);
    }

    function _legAddr(uint256 i) internal pure returns (address) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return address(uint160(0xA000 + i));
    }

    function _identity(bytes32 provider, uint256 subject) internal pure returns (PayoutConfig memory c) {
        c.mode = PayoutMode.IDENTITY;
        c.provider = provider;
        c.subject = subject;
    }

    function _key(bytes32 provider, uint256 subject) internal pure returns (bytes32) {
        return keccak256(abi.encode("argus.v6.identity", provider, subject));
    }

    // ---------------------------------------------------------------- fees
    /// @notice One taxed swap's booking for launch `l` (P1c hook stand-in).
    function _book(L memory l, uint256 fee) internal {
        address payer = address(0xBA1E);
        quote.mint(payer, fee);
        vm.prank(payer);
        quote.approve(address(l.hook), fee);
        l.hook.book(payer, fee, 0);
    }
}
