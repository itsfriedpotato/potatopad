// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IArgusV6CreatorRegistry} from "../../src/interfaces/IArgusV6CreatorRegistry.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6LineControl} from "../../src/ArgusV6LineControl.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6TakeoverDesk} from "../../src/ArgusV6TakeoverDesk.sol";
import {IArgusV6Escrow} from "../../src/interfaces/IArgusV6Escrow.sol";
import {IArgusV6Token} from "../../src/interfaces/IArgusV6Token.sol";
import {EscrowBinding, PayoutConfig, PayoutMode, SplitLeg} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D, MockBlocklistToken} from "../p1a/mocks/MockTokens.sol";
import {MockVestingVault} from "../mocks/MockVestingVault.sol";
import {MockTokenFactory, MockTaxHook, MockLaneExecutor} from "../p1b/mocks/P1bMocks.sol";
import {MockIdentityP2a} from "../p2a/mocks/P2aMocks.sol";
import {MockPortalP2b} from "./mocks/P2bMocks.sol";

/// @notice P2b fixture: the REAL TakeoverDesk wired to the REAL CreatorRegistry (P2a) and the REAL P1b token + escrow
///         (on a fresh v4-core PoolManager, booked by the P1b fee-booking mock hook). The Portal (P1d) is
///         `MockPortalP2b` (launch records, `isReserved`, the step-9 bind); IdentityClaims (P3) is the P2a mock. The
///         test contract is the token's and the escrow's deploying Portal (§5 steps 4-7): the whole 1B supply is
///         minted to it, and it hands applicants their deposits. USDC is a blocklistable 6-decimal token (AR-5).
abstract contract P2bBase is Test {
    address constant SAFE = address(0x5AFE);
    address constant ROUTER = address(0x7007E7);
    address constant LAUNCHER = address(0x1A0C);
    address constant WALLET = address(0xC0FFEE);
    address constant KEEPER = address(0x4EE9);
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    address constant CAROL = address(0xCA201);
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    uint256 constant SUPPLY = 1_000_000_000e18;
    uint256 constant HOLD = 100_000_000e18; // 10% (R-CTO-2 default holdBps 1,000)
    uint256 constant BURN = 50_000_000e18; // 5% (burnBps 500)
    uint256 constant FEE = 250e6; // 250 USDC
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 constant X = bytes32("x");
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 constant GITHUB = bytes32("github");

    PoolManager pm;
    MockERC20D quote;
    MockBlocklistToken usdc;
    MockTokenFactory factory;
    MockLaneExecutor executor;
    MockVestingVault vault;
    ArgusV6LineControl lineControl;
    ArgusV6CreatorRegistry registry;
    ArgusV6TakeoverDesk desk;
    MockPortalP2b portal;
    MockIdentityP2a identity;

    struct L {
        ArgusV6Token token;
        ArgusV6Escrow escrow;
        MockTaxHook hook;
    }

    uint16 treasuryBps = 3_000;
    uint16[4] alloc = [uint16(2_000), 4_000, 2_000, 2_000];

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        pm = new PoolManager(address(this));
        quote = new MockERC20D("Quote", "QT", 6);
        usdc = new MockBlocklistToken();
        factory = new MockTokenFactory(address(this));
        executor = new MockLaneExecutor();
        vault = new MockVestingVault();
        lineControl = new ArgusV6LineControl(SAFE, address(0));
        registry = new ArgusV6CreatorRegistry(SAFE, address(this));
        desk = new ArgusV6TakeoverDesk(SAFE, address(this), address(usdc), address(registry), ROUTER);
        portal = new MockPortalP2b();
        identity = new MockIdentityP2a();
        portal.setRegistry(registry);
        identity.setRegistry(registry);
        identity.addProvider(X);
        identity.addProvider(GITHUB);
        registry.wire(address(portal), address(desk), address(identity));
        desk.wire(address(portal));
        address[7] memory r =
            [address(pm), ROUTER, DEAD, address(registry), address(desk), address(identity), address(portal)];
        for (uint256 i; i < r.length; ++i) {
            portal.setReserved(r[i], true);
        }
    }

    // ---------------------------------------------------------------- launches (§5 steps 4-9, 13)
    function _deploy() internal returns (L memory l) {
        l.token = factory.deploy("Launch", "LCH");
        l.escrow = new ArgusV6Escrow(address(this), IPoolManager(address(pm)));
        l.hook = new MockTaxHook(IPoolManager(address(pm)));
        // §5 step 6: the desk is excluded from dividends on every Portal 9 token (R-CTO-1).
        address[6] memory ex =
            [address(pm), address(l.escrow), address(l.hook), address(executor), address(vault), address(desk)];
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

    function _launch(PayoutConfig memory c) internal returns (L memory l) {
        l = _deploy();
        portal.recordLaunch(address(l.token), c, LAUNCHER);
    }

    function _walletLaunch() internal returns (L memory) {
        return _launch(_wallet(WALLET));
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

    function _identity(bytes32 provider, uint256 subject) internal pure returns (PayoutConfig memory c) {
        c.mode = PayoutMode.IDENTITY;
        c.provider = provider;
        c.subject = subject;
    }

    function _key(bytes32 provider, uint256 subject) internal pure returns (bytes32) {
        return keccak256(abi.encode("argus.v6.identity", provider, subject));
    }

    // ---------------------------------------------------------------- money
    /// @notice One taxed swap's booking for launch `l` (P1c hook stand-in).
    function _book(L memory l, uint256 fee) internal {
        address payer = address(0xBA1E);
        quote.mint(payer, fee);
        vm.prank(payer);
        quote.approve(address(l.hook), fee);
        l.hook.book(payer, fee, 0);
    }

    /// @notice Give `who` one deposit's worth of tokens and USDC, approved to the desk.
    function _fund(L memory l, address who) internal {
        _fund(l, who, HOLD, FEE);
    }

    function _fund(L memory l, address who, uint256 tokens, uint256 fee) internal {
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        l.token.transfer(who, tokens);
        usdc.mint(who, fee);
        vm.startPrank(who);
        l.token.approve(address(desk), type(uint256).max);
        usdc.approve(address(desk), type(uint256).max);
        vm.stopPrank();
    }

    function _apply(L memory l, address who) internal returns (uint256 appId) {
        _fund(l, who);
        vm.prank(who);
        appId = desk.applyForTakeover(address(l.token), 1234, "tg:@who");
    }

    function _approve(L memory l, uint256 appId) internal {
        vm.prank(SAFE);
        desk.approve(address(l.token), appId);
    }

    // ---------------------------------------------------------------- R-CTO-1 write surface (I-6)
    /// @notice Every state-changing call the desk itself made in `acc` is one of: `registry.ctoApply`, or a launch
    ///         token's / USDC's `transfer` / `transferFrom`, with no value. Returns the number of violations.
    function _writeSurfaceViolations(VmSafe.AccountAccess[] memory acc) internal view returns (uint256 bad) {
        for (uint256 i; i < acc.length; ++i) {
            VmSafe.AccountAccess memory a = acc[i];
            if (a.accessor != address(desk)) continue;
            VmSafe.AccountAccessKind k = a.kind;
            if (
                k == VmSafe.AccountAccessKind.StaticCall || k == VmSafe.AccountAccessKind.Resume
                    || k == VmSafe.AccountAccessKind.Balance || k == VmSafe.AccountAccessKind.Extcodesize
                    || k == VmSafe.AccountAccessKind.Extcodehash || k == VmSafe.AccountAccessKind.Extcodecopy
            ) continue;
            if (k != VmSafe.AccountAccessKind.Call || a.value != 0 || a.data.length < 4) {
                ++bad;
                continue;
            }
            bytes4 sel = bytes4(a.data);
            if (a.account == address(registry)) {
                if (sel != IArgusV6CreatorRegistry.ctoApply.selector) ++bad;
            } else if (a.account == address(usdc) || portal.isPortal9Launch(a.account)) {
                if (sel != IERC20.transfer.selector && sel != IERC20.transferFrom.selector) ++bad;
            } else {
                ++bad;
            }
        }
    }
}
