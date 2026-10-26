// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, Vm} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {ArgusV6Token} from "../../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../../src/ArgusV6Escrow.sol";
import {ArgusV6LineControl} from "../../../src/ArgusV6LineControl.sol";
import {ArgusV6CreatorRegistry} from "../../../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6TakeoverDesk} from "../../../src/ArgusV6TakeoverDesk.sol";
import {ArgusV6IdentityClaims} from "../../../src/ArgusV6IdentityClaims.sol";
import {IArgusV6Escrow} from "../../../src/interfaces/IArgusV6Escrow.sol";
import {IArgusV6IdentityClaims} from "../../../src/interfaces/IArgusV6IdentityClaims.sol";
import {IArgusV6Token} from "../../../src/interfaces/IArgusV6Token.sol";
import {Claim, EscrowBinding, PayoutConfig, PayoutMode} from "../../../src/types/ArgusV6Types.sol";
import {MockVestingVault} from "../../mocks/MockVestingVault.sol";
import {MockTokenFactory, MockTaxHook, MockLaneExecutor} from "../../p1b/mocks/P1bMocks.sol";
import {MockPortalP2b} from "../../p2b/mocks/P2bMocks.sol";
import {ArcUsdc} from "../../arc/ArcUsdcPrecompiles.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice Arc mainnet fork, block 23,926,200 (the P1a/P1b pin): a real 2-of-3 identity claim (R-ID-3, R-ID-4) through
///         the REAL IdentityClaims, CreatorRegistry and TakeoverDesk, paying three P1b escrows that hold only 6909
///         claims on Arc's REAL PoolManager `0x8366…0951`, under ONE unlock opened by IdentityClaims (R-ESC-2: each
///         escrow `burn`s then `take`s inside it). EURC, and Arc USDC `0x3600` over the precompile mocks.
contract ArgusV6P3ForkTest is Test {
    uint256 constant FORK_BLOCK = 23_926_200;
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant SAFE = address(0x5AFE);
    address constant ROUTER = address(0x7007E7);
    address constant RECIPIENT = address(0x1D1D);
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 constant X = bytes32("x");
    uint256 constant SUBJECT = 1_234_567_890;

    ArgusV6CreatorRegistry registry;
    ArgusV6TakeoverDesk desk;
    ArgusV6IdentityClaims ic;
    MockPortalP2b portal;
    MockLaneExecutor executor;
    MockVestingVault vault;
    ArgusV6LineControl lineControl;
    MockTokenFactory factory;
    uint256[3] pk;
    address[] signers;

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), FORK_BLOCK);
        assertEq(vm.getChainId(), 5042);
        ArcUsdc.install();
        executor = new MockLaneExecutor();
        vault = new MockVestingVault();
        lineControl = new ArgusV6LineControl(SAFE, address(0));
        factory = new MockTokenFactory(address(this));
        ic = new ArgusV6IdentityClaims(SAFE, address(this), PM);
        registry = new ArgusV6CreatorRegistry(SAFE, address(this));
        desk = new ArgusV6TakeoverDesk(SAFE, address(this), USDC, address(registry), ROUTER);
        portal = new MockPortalP2b();
        portal.setRegistry(registry);
        registry.wire(address(portal), address(desk), address(ic));
        desk.wire(address(portal));
        ic.wire(address(registry), address(portal));
        // 2-of-3, ascending.
        address[3] memory a;
        for (uint256 i; i < 3; ++i) {
            pk[i] = uint256(keccak256(abi.encodePacked("argus.p3.fork.signer.", vm.toString(i))));
            a[i] = vm.addr(pk[i]);
        }
        for (uint256 i = 1; i < 3; ++i) {
            for (uint256 j = i; j > 0 && a[j] < a[j - 1]; --j) {
                (a[j], a[j - 1]) = (a[j - 1], a[j]);
                (pk[j], pk[j - 1]) = (pk[j - 1], pk[j]);
            }
        }
        signers = new address[](3);
        (signers[0], signers[1], signers[2]) = (a[0], a[1], a[2]);
        vm.prank(SAFE);
        ic.setSignerSet(signers, 2);
    }

    function _launch(address quote, string memory sym) internal returns (ArgusV6Token token, ArgusV6Escrow escrow) {
        token = factory.deploy(sym, sym);
        escrow = new ArgusV6Escrow(address(this), PM);
        MockTaxHook hook = new MockTaxHook(PM);
        address[7] memory ex =
            [address(PM), address(escrow), address(hook), address(executor), address(vault), address(desk), address(ic)];
        for (uint256 i; i < ex.length; ++i) {
            token.exclude(ex[i]);
        }
        token.exclude(address(0x10C4E7));
        token.bindHook(address(hook), address(escrow), address(0x10C4E7), address(vault), address(lineControl));
        EscrowBinding memory b;
        b.token = address(token);
        b.quote = quote;
        b.router = ROUTER;
        b.laneExecutor = address(executor);
        b.creatorRegistry = address(registry);
        b.identityClaims = address(ic);
        b.treasuryBps = 3_000;
        b.alloc = [uint16(2_000), 4_000, 2_000, 2_000];
        b.minCrankRaw = 1e6;
        escrow.bind(b);
        hook.wire(IArgusV6Token(address(token)), IArgusV6Escrow(address(escrow)), ROUTER, quote);
        PayoutConfig memory c;
        c.mode = PayoutMode.IDENTITY;
        c.provider = X;
        c.subject = SUBJECT;
        portal.recordLaunch(address(token), c, address(0x1A0C));
        // One taxed swap's booking: the fee lands in the escrow as 6909 claims only.
        address payer = address(0xBA1E);
        uint256 fee = 1_000e6;
        if (quote == USDC) ArcUsdc.give6(payer, fee);
        else deal(quote, payer, fee);
        vm.prank(payer);
        IERC20(quote).approve(address(hook), fee);
        hook.book(payer, fee, 0);
    }

    function _claimThree(address quote) internal {
        address[] memory tokens = new address[](3);
        ArgusV6Escrow[] memory es = new ArgusV6Escrow[](3);
        for (uint256 i; i < 3; ++i) {
            (ArgusV6Token t, ArgusV6Escrow e) = _launch(quote, string(abi.encodePacked("F", vm.toString(i))));
            tokens[i] = address(t);
            es[i] = e;
            assertEq(IERC20(quote).balanceOf(address(e)), 0, "only 6909 claims on hand");
        }
        bytes32 key = ic.identityKey(X, SUBJECT);
        Claim memory c;
        c.provider = X;
        c.subject = SUBJECT;
        c.recipient = RECIPIENT;
        c.tokens = tokens;
        c.nonce = 0;
        c.expiry = vm.getBlockTimestamp() + 600;
        bytes32 d = ic.claimDigest(c);
        bytes[] memory sigs = new bytes[](2);
        for (uint256 i; i < 2; ++i) {
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk[i * 2], d); // signers 0 and 2
            sigs[i] = abi.encodePacked(r, s, v);
        }
        uint256 pmBefore = IERC20(quote).balanceOf(address(PM));
        uint256 recBefore = IERC20(quote).balanceOf(RECIPIENT);
        vm.recordLogs();
        vm.prank(address(0x4EE9)); // any relayer
        ic.claim(c, sigs);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(IERC20(quote).balanceOf(RECIPIENT) - recBefore, 3 * 140e6, "the signed recipient, same tx");
        assertEq(pmBefore - IERC20(quote).balanceOf(address(PM)), 3 * 140e6, "taken out of Arc's PoolManager");
        uint256 claimed;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(ic) && logs[i].topics[0] == IArgusV6IdentityClaims.Claimed.selector) ++claimed;
        }
        assertEq(claimed, 3);
        for (uint256 i; i < 3; ++i) {
            assertEq(es[i].identityOwed(key), 0);
            assertEq(PM.balanceOf(address(es[i]), uint256(uint160(quote))), 860e6 - 140e6, "burned exactly the payout");
            assertTrue(ic.claimedFrom(tokens[i]));
            assertEq(registry.lastActive(tokens[i]), vm.getBlockTimestamp());
        }
        assertEq(ic.nonceOf(key), 1);
    }

    function test_fork_R_ID_4_claimThreeEscrowsOneUnlock_EURC() public {
        _claimThree(EURC);
    }

    function test_fork_R_ID_4_claimThreeEscrowsOneUnlock_USDC() public {
        _claimThree(USDC);
    }
}
