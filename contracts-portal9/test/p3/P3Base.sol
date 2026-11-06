// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6LineControl} from "../../src/ArgusV6LineControl.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6TakeoverDesk} from "../../src/ArgusV6TakeoverDesk.sol";
import {ArgusV6IdentityClaims} from "../../src/ArgusV6IdentityClaims.sol";
import {IArgusV6Escrow} from "../../src/interfaces/IArgusV6Escrow.sol";
import {IArgusV6Token} from "../../src/interfaces/IArgusV6Token.sol";
import {Claim, EscrowBinding, PayoutConfig, PayoutMode, SplitLeg} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D, MockBlocklistToken} from "../p1a/mocks/MockTokens.sol";
import {MockVestingVault} from "../mocks/MockVestingVault.sol";
import {MockTokenFactory, MockTaxHook, MockLaneExecutor} from "../p1b/mocks/P1bMocks.sol";
import {MockPortalP2b} from "../p2b/mocks/P2bMocks.sol";

/// @notice P3 fixture: the REAL IdentityClaims wired to the REAL CreatorRegistry (P2a) and TakeoverDesk (P2b), and the
///         REAL P1b token + escrow on a fresh v4-core PoolManager (fees booked as 6909 claims by the P1b fee-booking
///         mock hook). The Portal (P1d) is `MockPortalP2b` (launch records, `isReserved`, the step-9 bind). Three
///         signer keys from `vm.addr`; the Safe sets them 2-of-3 in `setUp` (the deploy key never does).
abstract contract P3Base is Test {
    address constant SAFE = address(0x5AFE);
    address constant ROUTER = address(0x7007E7);
    address constant LAUNCHER = address(0x1A0C);
    address constant WALLET = address(0xC0FFEE);
    address constant RELAYER = address(0x4EE9);
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    uint256 constant FEE = 250e6; // CTO fee, 250 USDC
    uint256 constant HOLD = 100_000_000e18;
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
    ArgusV6IdentityClaims ic;
    MockPortalP2b portal;

    uint256[] signerKeys; // private keys, sorted so their addresses ascend
    address[] signerAddrs;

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
        // §10 step 3 order: IdentityClaims (6), CreatorRegistry (7), TakeoverDesk (8), ... Portal (11).
        ic = new ArgusV6IdentityClaims(SAFE, address(this), IPoolManager(address(pm)));
        registry = new ArgusV6CreatorRegistry(SAFE, address(this));
        desk = new ArgusV6TakeoverDesk(SAFE, address(this), address(usdc), address(registry), ROUTER);
        portal = new MockPortalP2b();
        portal.setRegistry(registry);
        registry.wire(address(portal), address(desk), address(ic));
        desk.wire(address(portal));
        ic.wire(address(registry), address(portal));
        address[6] memory r = [address(pm), ROUTER, DEAD, address(registry), address(desk), address(ic)];
        for (uint256 i; i < r.length; ++i) {
            portal.setReserved(r[i], true);
        }
        portal.setReserved(address(portal), true);
        _makeSigners(3);
        vm.prank(SAFE);
        ic.setSignerSet(signerAddrs, 2);
    }

    /// @dev `n` signer keys whose addresses ascend.
    function _makeSigners(uint256 n) internal {
        delete signerKeys;
        delete signerAddrs;
        for (uint256 i; i < n; ++i) {
            uint256 k = uint256(keccak256(abi.encode("argus.p3.signer", i))) % (type(uint128).max) + 1;
            signerKeys.push(k);
            signerAddrs.push(vm.addr(k));
        }
        // insertion sort by address
        for (uint256 i = 1; i < n; ++i) {
            for (uint256 j = i; j > 0 && signerAddrs[j] < signerAddrs[j - 1]; --j) {
                (signerAddrs[j], signerAddrs[j - 1]) = (signerAddrs[j - 1], signerAddrs[j]);
                (signerKeys[j], signerKeys[j - 1]) = (signerKeys[j - 1], signerKeys[j]);
            }
        }
    }

    // ---------------------------------------------------------------- launches (§5 steps 4-9, 13)
    function _deploy() internal returns (L memory l) {
        l.token = factory.deploy("Launch", "LCH");
        l.escrow = new ArgusV6Escrow(address(this), IPoolManager(address(pm)));
        l.hook = new MockTaxHook(IPoolManager(address(pm)));
        // §5 step 6 exclusions, IdentityClaims and the desk included.
        address[7] memory ex = [
            address(pm), address(l.escrow), address(l.hook), address(executor), address(vault), address(desk), address(ic)
        ];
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
        b.identityClaims = address(ic);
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

    function _idLaunch(bytes32 provider, uint256 subject) internal returns (L memory) {
        return _launch(_identity(provider, subject));
    }

    // ---------------------------------------------------------------- configs
    function _wallet(address w) internal pure returns (PayoutConfig memory c) {
        c.mode = PayoutMode.WALLET;
        c.wallet = w;
    }

    function _split2(address a, address b) internal pure returns (PayoutConfig memory c) {
        c.mode = PayoutMode.SPLIT;
        c.split = new SplitLeg[](2);
        c.split[0] = SplitLeg({wallet: a, bps: 5_000});
        c.split[1] = SplitLeg({wallet: b, bps: 5_000});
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
    /// @notice One taxed swap's booking (P1c hook stand-in): the creator lane gets 14% of `fee` (treasury 30%, then
    ///         creator 20% of the rest), held by the escrow as 6909 claims.
    function _book(L memory l, uint256 fee) internal {
        address payer = address(0xBA1E);
        quote.mint(payer, fee);
        vm.prank(payer);
        quote.approve(address(l.hook), fee);
        l.hook.book(payer, fee, 0);
    }

    // ---------------------------------------------------------------- claims
    function _claimStruct(bytes32 provider, uint256 subject, address recipient, address[] memory tokens)
        internal
        view
        returns (Claim memory c)
    {
        c.provider = provider;
        c.subject = subject;
        c.recipient = recipient;
        c.tokens = tokens;
        c.nonce = ic.nonceOf(_key(provider, subject));
        c.expiry = vm.getBlockTimestamp() + 1 hours;
    }

    function _sign(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    /// @dev Signatures by signer indexes `idx` (already ascending by address), over `c`.
    function _sigs(Claim memory c, uint256[] memory idx) internal view returns (bytes[] memory sigs) {
        bytes32 d = ic.claimDigest(c);
        sigs = new bytes[](idx.length);
        for (uint256 i; i < idx.length; ++i) {
            sigs[i] = _sign(signerKeys[idx[i]], d);
        }
    }

    function _sigs2(Claim memory c) internal view returns (bytes[] memory) {
        uint256[] memory idx = new uint256[](2);
        idx[0] = 0;
        idx[1] = 2;
        return _sigs(c, idx);
    }

    function _one(address t) internal pure returns (address[] memory a) {
        a = new address[](1);
        a[0] = t;
    }

    /// @notice A signed 2-of-3 claim of `tokens` by (provider, subject) to `recipient`, relayed by RELAYER.
    function _claim(bytes32 provider, uint256 subject, address recipient, address[] memory tokens) internal {
        Claim memory c = _claimStruct(provider, subject, recipient, tokens);
        bytes[] memory sigs = _sigs2(c);
        vm.prank(RELAYER);
        ic.claim(c, sigs);
    }

    // ---------------------------------------------------------------- CTO (the real desk)
    function _cto(L memory l, address winner) internal {
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        l.token.transfer(winner, HOLD);
        usdc.mint(winner, FEE);
        vm.startPrank(winner);
        l.token.approve(address(desk), type(uint256).max);
        usdc.approve(address(desk), type(uint256).max);
        uint256 id = desk.applyForTakeover(address(l.token), 1, "x");
        vm.stopPrank();
        vm.warp(vm.getBlockTimestamp() + 3 days);
        vm.prank(SAFE);
        desk.approve(address(l.token), id);
    }
}
