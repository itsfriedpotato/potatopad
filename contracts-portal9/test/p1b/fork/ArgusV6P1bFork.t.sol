// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, Vm} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {ModifyLiquidityParams} from "v4-core/types/PoolOperation.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {IMsgSender} from "v4-periphery/src/interfaces/IMsgSender.sol";
import {Actions} from "v4-periphery/src/libraries/Actions.sol";
import {ActionConstants} from "v4-periphery/src/libraries/ActionConstants.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {ArgusV6Token} from "../../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../../src/ArgusV6Escrow.sol";
import {ArgusV6Locker} from "../../../src/ArgusV6Locker.sol";
import {ArgusV6LineControl} from "../../../src/ArgusV6LineControl.sol";
import {IArgusV6Escrow} from "../../../src/interfaces/IArgusV6Escrow.sol";
import {IArgusV6Token} from "../../../src/interfaces/IArgusV6Token.sol";
import {IArgusV6Locker} from "../../../src/interfaces/IArgusV6Locker.sol";
import {EscrowBinding} from "../../../src/types/ArgusV6Types.sol";
import {MockVestingVault} from "../../mocks/MockVestingVault.sol";
import {
    MockTokenFactory,
    MockTaxHook,
    MockCreatorRegistry,
    MockTakeoverDesk,
    MockIdentityClaims,
    MockLaneExecutor
} from "../mocks/P1bMocks.sol";
import {ArcUsdc} from "../../arc/ArcUsdcPrecompiles.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice P1c stand-in for the hook's outside-liquidity gate (hook rule, built in P1c), so the locker's adds are proven against the
///         rule they must pass: `sender == locker`, or `sender == PositionManager` and `msgSender() in {portal, locker}`.
///         PoolManager callbacks only. Only BEFORE_ADD_LIQUIDITY is implemented (its address carries only that bit).
contract MockGateHook {
    IPoolManager public immutable pm;
    address public immutable portal;
    address public immutable locker;
    address public immutable posm;

    error Gated(address sender, address msgSender_);

    constructor(IPoolManager pm_, address portal_, address locker_, address posm_) {
        pm = pm_;
        portal = portal_;
        locker = locker_;
        posm = posm_;
    }

    function beforeAddLiquidity(address sender, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        view
        returns (bytes4)
    {
        require(msg.sender == address(pm), "pm only");
        if (sender == locker) return IHooks.beforeAddLiquidity.selector;
        if (sender == posm) {
            address ms = IMsgSender(posm).msgSender();
            if (ms == portal || ms == locker) return IHooks.beforeAddLiquidity.selector;
            revert Gated(sender, ms);
        }
        revert Gated(sender, address(0));
    }
}

/// @notice A direct PoolManager LP (no PositionManager), to prove the gate refuses it.
contract DirectLp is IUnlockCallback {
    IPoolManager immutable pm;
    PoolKey key;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function add(PoolKey calldata k) external {
        key = k;
        pm.unlock("");
    }

    function unlockCallback(bytes calldata) external returns (bytes memory) {
        pm.modifyLiquidity(key, ModifyLiquidityParams(-200 * 50, 200 * 50, 1e10, bytes32(0)), "");
        return "";
    }
}

/// @notice Arc mainnet fork, block 23,926,200 (the P1a pin): P1b's 6909 redeem paths against Arc's REAL PoolManager
///         `0x8366…0951` (R-ESC-2, E3b / §0 item 9), the treasury push (R-ESC-3), Arc USDC through the precompile mocks
///         (`test/arc/ArcUsdcPrecompiles.sol`, incl. the double Transfer log, §8.5), and the locker on Arc's REAL
///         PositionManager `0x6049…f82b` (R-LCK-1, R-LCK-2) behind a gate-hook stand-in (the P1c gate).
contract ArgusV6P1bForkTest is Test {
    using StateLibrary for IPoolManager;

    uint256 constant FORK_BLOCK = 23_926_200;
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    IPositionManager constant POSM = IPositionManager(0x6049c9a0e26405C0985f9E3685C87d0aE917f82B);
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant ROUTER = address(0x7007E7);
    address constant SAFE = address(0x5AFE);
    address constant RECIPIENT = address(0x1D1D);

    MockCreatorRegistry registry;
    MockTakeoverDesk desk;
    MockIdentityClaims identity;
    MockLaneExecutor executor;
    MockVestingVault vault;
    ArgusV6LineControl lineControl;
    MockTokenFactory factory;

    struct Launch {
        ArgusV6Token token;
        ArgusV6Escrow escrow;
        MockTaxHook hook;
        address quote;
    }

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), FORK_BLOCK);
        assertEq(block.chainid, 5042);
        registry = new MockCreatorRegistry();
        desk = new MockTakeoverDesk(registry);
        registry.setDesk(address(desk));
        identity = new MockIdentityClaims(PM);
        executor = new MockLaneExecutor();
        vault = new MockVestingVault();
        lineControl = new ArgusV6LineControl(SAFE, address(0));
        factory = new MockTokenFactory(address(this));
    }

    // ================================================================ fixture
    function _launch(address quote, string memory sym) internal returns (Launch memory l) {
        l.quote = quote;
        l.token = factory.deploy(sym, sym);
        l.escrow = new ArgusV6Escrow(address(this), PM);
        l.hook = new MockTaxHook(PM);
        address[6] memory ex =
            [address(PM), address(POSM), address(l.escrow), address(l.hook), address(executor), address(vault)];
        for (uint256 i; i < ex.length; ++i) {
            l.token.exclude(ex[i]);
        }
        l.token.exclude(address(0x10C4E7));
        l.token.bindHook(address(l.hook), address(l.escrow), address(0x10C4E7), address(vault), address(lineControl));
        EscrowBinding memory b;
        b.token = address(l.token);
        b.quote = quote;
        b.router = ROUTER;
        b.laneExecutor = address(executor);
        b.creatorRegistry = address(registry);
        b.identityClaims = address(identity);
        b.treasuryBps = 3_000;
        b.alloc = [uint16(2_000), 4_000, 2_000, 2_000];
        b.minCrankRaw = 1e6;
        l.escrow.bind(b);
        l.hook.wire(IArgusV6Token(address(l.token)), IArgusV6Escrow(address(l.escrow)), ROUTER, quote);
        registry.setWallet(address(l.token), address(0xC0FFEE));
    }

    function _fund(address quote, address who, uint256 amount) internal {
        if (quote == USDC) ArcUsdc.give6(who, amount);
        else deal(quote, who, amount);
    }

    function _book(Launch memory l, uint256 fee) internal {
        address payer = address(0xBA1E);
        _fund(l.quote, payer, fee);
        vm.prank(payer);
        IERC20(l.quote).approve(address(l.hook), fee);
        l.hook.book(payer, fee, 0);
    }

    function _claims(address quote, address who) internal view returns (uint256) {
        return PM.balanceOf(who, uint256(uint160(quote)));
    }

    // ================================================================ E3b (§0 item 9), R-ESC-2
    /// @notice E3b on Arc's real PoolManager, EURC: ONE unlock opened by IdentityClaims (mock) pays three escrows; each
    ///         holds only 6909 claims and redeems by `burn` then `take` inside that unlock; the deltas net to zero and
    ///         the outer unlock settles - IdentityClaims' (P3) "~50 escrows under one unlock".
    function test_fork_E3b_burnThenTakeInsideOneUnlock_EURC() public {
        _e3b(EURC);
    }

    /// @notice E3b with Arc USDC `0x3600` (the real proxy + implementation over the precompile mocks).
    function test_fork_E3b_burnThenTakeInsideOneUnlock_USDC() public {
        ArcUsdc.install();
        _e3b(USDC);
    }

    function _e3b(address quote) internal {
        uint256 n = 3;
        IArgusV6Escrow[] memory es = new IArgusV6Escrow[](n);
        uint256[] memory amounts = new uint256[](n);
        bytes32[] memory keys = new bytes32[](n);
        uint256 total;
        for (uint256 i; i < n; ++i) {
            Launch memory l = _launch(quote, string(abi.encodePacked("E", vm.toString(i))));
            registry.setIdentity(address(l.token), "x", 100 + i);
            _book(l, (i + 1) * 1_000e6);
            es[i] = IArgusV6Escrow(address(l.escrow));
            keys[i] = registry.keyOf("x", 100 + i);
            amounts[i] = l.escrow.identityOwed(keys[i]);
            assertEq(IERC20(quote).balanceOf(address(l.escrow)), 0, "only 6909 claims on hand");
            assertEq(amounts[i], (i + 1) * 140e6);
            total += amounts[i];
        }
        uint256 pmBefore = IERC20(quote).balanceOf(address(PM));
        uint256 before = IERC20(quote).balanceOf(RECIPIENT);
        identity.payManyInOneUnlock(es, keys, RECIPIENT, amounts);
        assertEq(IERC20(quote).balanceOf(RECIPIENT) - before, total, "all paid in the same transaction");
        assertEq(pmBefore - IERC20(quote).balanceOf(address(PM)), total, "taken out of the real PoolManager");
        for (uint256 i; i < n; ++i) {
            assertEq(es[i].identityOwed(keys[i]), 0);
            assertEq(_claims(quote, address(es[i])), (i + 1) * 860e6 - amounts[i], "burned exactly the payout");
            assertEq(IERC20(quote).balanceOf(address(es[i])), 0);
        }
    }

    /// @notice R-ESC-2 locked path on Arc's PoolManager: a creator claim with nothing liquid opens the escrow's OWN
    ///         unlock, burns + takes only the shortfall; R-ESC-3: `pushTreasury` moves 6909 to the router with no unlock.
    function test_fork_R_ESC_2_lockedPathAndPush_EURC() public {
        _lockedAndPush(EURC);
    }

    function test_fork_R_ESC_2_lockedPathAndPush_USDC() public {
        ArcUsdc.install();
        _lockedAndPush(USDC);
    }

    function _lockedAndPush(address quote) internal {
        Launch memory l = _launch(quote, "LK");
        _book(l, 10_000e6);
        _fund(quote, address(l.escrow), 400e6); // a donation: part of the next payout is liquid already
        uint256 claimsBefore = _claims(quote, address(l.escrow));
        uint256 owed = l.escrow.creatorAccrued();
        assertEq(l.escrow.claimCreator(), owed);
        assertEq(IERC20(quote).balanceOf(address(0xC0FFEE)), owed);
        assertEq(claimsBefore - _claims(quote, address(l.escrow)), owed - 400e6, "only the shortfall was redeemed");
        uint256 routerBefore = _claims(quote, ROUTER);
        uint256 tre = l.escrow.owedTreasury();
        uint256 divSurplus = l.escrow.dividendSurplusOwed(); // v2.11 R-ESC-9: the donation's dividend share
        assertEq(divSurplus, 400e6 * uint256(l.escrow.dividendShareBps()) / 10_000);
        l.escrow.pushTreasury();
        assertEq(_claims(quote, ROUTER) - routerBefore, tre + divSurplus, "treasury (+ dividend surplus) as a 6909 transfer");
    }

    // ================================================================ Arc USDC, §8.5
    /// @notice §8.5: with the precompile mocks, a real `0x3600` ERC-20 transfer emits TWO Transfer logs in the order
    ///         measured on Arc mainnet: first from `0xffff...fffe` with the 18-decimal amount, then from `0x3600` with the
    ///         6-decimal amount; and the 6-decimal view stays `native / 1e12`.
    function test_fork_arcUsdcDoubleTransferLog() public {
        ArcUsdc.install();
        address a = address(0xA0A0);
        address b = address(0xB0B0);
        ArcUsdc.give6(a, 100e6);
        assertEq(IERC20(USDC).balanceOf(a), 100e6);
        vm.recordLogs();
        vm.prank(a);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(USDC).transfer(b, 67_435);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 transferSig = keccak256("Transfer(address,address,uint256)");
        uint256 found;
        address[2] memory emitters;
        uint256[2] memory amounts;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] != transferSig) continue;
            assertEq(address(uint160(uint256(logs[i].topics[1]))), a);
            assertEq(address(uint160(uint256(logs[i].topics[2]))), b);
            emitters[found] = logs[i].emitter;
            amounts[found] = abi.decode(logs[i].data, (uint256));
            ++found;
        }
        assertEq(found, 2);
        assertEq(emitters[0], ArcUsdc.NATIVE_LOG);
        assertEq(amounts[0], 67_435e12);
        assertEq(emitters[1], USDC);
        assertEq(amounts[1], 67_435);
        assertEq(b.balance, 67_435e12, "one balance: native moved");
        assertEq(IERC20(USDC).balanceOf(b), 67_435, "the 6-decimal view of it");
    }

    // ================================================================ locker (R-LCK-1, R-LCK-2) on Arc's PositionManager
    struct LockerFixture {
        ArgusV6Token token;
        ArgusV6Locker locker;
        MockGateHook gate;
        PoolKey key;
        uint256 positionId;
        int24 tl;
        int24 tu;
    }

    function _lockerFixture() internal returns (LockerFixture memory f) {
        f.token = factory.deploy("LOCK", "LOCK");
        f.locker = new ArgusV6Locker(address(this), POSM, address(executor));
        // A hook address carrying only BEFORE_ADD_LIQUIDITY (bit 11): the hook's 0x28EC includes it.
        address gateAddr = address(uint160(0x4444000000000000000000000000000000000000) | uint160(1 << 11));
        deployCodeTo(
            "ArgusV6P1bFork.t.sol:MockGateHook", abi.encode(PM, address(this), address(f.locker), address(POSM)), gateAddr
        );
        f.gate = MockGateHook(gateAddr);
        (address c0, address c1) =
            address(f.token) < EURC ? (address(f.token), EURC) : (EURC, address(f.token));
        f.key = PoolKey(Currency.wrap(c0), Currency.wrap(c1), LPFeeLibrary.DYNAMIC_FEE_FLAG, 200, IHooks(gateAddr));
        PM.initialize(f.key, TickMath.getSqrtPriceAtTick(0));
        f.tl = -2_000;
        f.tu = 2_000;
        // The Portal (this test) mints the launch position to the locker through the PositionManager.
        f.positionId = POSM.nextTokenId();
        _mintPosition(f.key, f.tl, f.tu, 1e12, address(f.locker));
    }

    function _mintPosition(PoolKey memory key, int24 tl, int24 tu, uint256 liquidity, address owner) internal {
        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        _give(c0, address(POSM), 1e13);
        _give(c1, address(POSM), 1e13);
        bytes memory actions = abi.encodePacked(
            uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE), uint8(Actions.SETTLE), uint8(Actions.SWEEP), uint8(Actions.SWEEP)
        );
        bytes[] memory params = new bytes[](5);
        params[0] = abi.encode(key, tl, tu, liquidity, type(uint128).max, type(uint128).max, owner, bytes(""));
        params[1] = abi.encode(key.currency0, ActionConstants.OPEN_DELTA, false);
        params[2] = abi.encode(key.currency1, ActionConstants.OPEN_DELTA, false);
        params[3] = abi.encode(key.currency0, address(this));
        params[4] = abi.encode(key.currency1, address(this));
        POSM.modifyLiquidities(abi.encode(actions, params), block.timestamp);
    }

    /// @dev Raw units for both legs (pool price starts at tick 0, i.e. 1 raw : 1 raw).
    function _give(address t, address to, uint256 raw) internal {
        if (t == EURC) deal(EURC, to, IERC20(EURC).balanceOf(to) + raw);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        else IERC20(t).transfer(to, raw); // the launch token, from the Portal's supply
    }

    /// @notice R-LCK-2: `bindPosition` (Portal-only, one-shot) stores the range and its sqrt bounds, checked against the
    ///         position's REAL range; it requires the locker to own a live position on a dynamic-fee (LP fee 0) pool.
    function test_fork_R_LCK_2_bindStoresRealRange() public {
        LockerFixture memory f = _lockerFixture();
        vm.prank(address(0xBAD));
        vm.expectRevert(ArgusV6Locker.NotPortal.selector);
        f.locker.bindPosition(f.positionId, f.tl, f.tu);
        vm.expectRevert(ArgusV6Locker.RangeMismatch.selector);
        f.locker.bindPosition(f.positionId, f.tl, f.tu + 200);
        uint256 othersId = POSM.nextTokenId();
        _mintPosition(f.key, f.tl, f.tu, 1e10, address(0xBEEF)); // a position the locker does not own
        vm.expectRevert(ArgusV6Locker.NotPositionOwner.selector);
        f.locker.bindPosition(othersId, f.tl, f.tu);
        f.locker.bindPosition(f.positionId, f.tl, f.tu);
        assertEq(f.locker.positionId(), f.positionId);
        assertEq(f.locker.tickLower(), f.tl);
        assertEq(f.locker.tickUpper(), f.tu);
        assertEq(f.locker.sqrtPriceLowerX96(), TickMath.getSqrtPriceAtTick(f.tl));
        assertEq(f.locker.sqrtPriceUpperX96(), TickMath.getSqrtPriceAtTick(f.tu));
        assertEq(f.locker.hook(), address(f.gate));
        vm.expectRevert(ArgusV6Locker.AlreadyBound.selector);
        f.locker.bindPosition(f.positionId, f.tl, f.tu);

        // A static-fee pool's position cannot be bound (nothing to collect is only true at LP fee 0).
        ArgusV6Locker l2 = new ArgusV6Locker(address(this), POSM, address(executor));
        (address c0, address c1) = address(f.token) < EURC ? (address(f.token), EURC) : (EURC, address(f.token));
        PoolKey memory staticKey = PoolKey(Currency.wrap(c0), Currency.wrap(c1), 3_000, 60, IHooks(address(0)));
        PM.initialize(staticKey, TickMath.getSqrtPriceAtTick(0));
        uint256 sid = POSM.nextTokenId();
        _mintPosition(staticKey, -600, 600, 1e11, address(l2));
        vm.expectRevert(ArgusV6Locker.NotDynamicFee.selector);
        l2.bindPosition(sid, -600, 600);
    }

    /// @notice R-LCK-1 (with the P4 executor's add and the P1c gate as stand-ins): only the lane executor adds, always to the SAME position (no new NFT), via
    ///         the PositionManager with the locker as `msgSender()` - which the gate allows - and the residue goes back
    ///         to the executor; the measured liquidity grows by exactly what was asked.
    function test_fork_R_LCK_1_addOnlyFromExecutorSamePosition() public {
        LockerFixture memory f = _lockerFixture();
        f.locker.bindPosition(f.positionId, f.tl, f.tu);
        uint128 liqBefore = POSM.getPositionLiquidity(f.positionId);
        uint256 nextId = POSM.nextTokenId();

        vm.expectRevert(ArgusV6Locker.NotLaneExecutor.selector);
        f.locker.increaseLiquidity(1);

        // The executor brings both legs (more than needed) and asks for a liquidity that fits.
        address c0 = Currency.unwrap(f.key.currency0);
        address c1 = Currency.unwrap(f.key.currency1);
        uint256 a0 = 1e12;
        uint256 a1 = 1e12;
        _give(c0, address(executor), a0);
        _give(c1, address(executor), a1);
        (uint160 sqrtP,,,) = PM.getSlot0(f.key.toId());
        uint128 liq = LiquidityAmounts.getLiquidityForAmounts(
            sqrtP, TickMath.getSqrtPriceAtTick(f.tl), TickMath.getSqrtPriceAtTick(f.tu), a0 / 2, a1 / 2
        );
        (uint128 added, uint256 used0, uint256 used1) = executor.addLiquidity(f.locker, c0, a0, c1, a1, liq);
        assertEq(added, liq, "measured growth");
        assertEq(POSM.getPositionLiquidity(f.positionId), liqBefore + liq);
        assertEq(POSM.nextTokenId(), nextId, "no new position");
        assertEq(IERC721(address(POSM)).ownerOf(f.positionId), address(f.locker));
        assertGt(used0, 0);
        assertGt(used1, 0);
        assertEq(IERC20(c0).balanceOf(address(executor)), a0 - used0, "residue back to the executor");
        assertEq(IERC20(c1).balanceOf(address(executor)), a1 - used1);
        assertEq(IERC20(c0).balanceOf(address(f.locker)), 0, "nothing sits in the locker");
        assertEq(IERC20(c1).balanceOf(address(f.locker)), 0);
    }

    /// @notice R-LCK-1: no withdraw, no decrease, no fee collection, no NFT move - none of those entry points exists, and
    ///         the NFT cannot be pulled by anyone else. The P1c gate (stand-in): an outside add is refused, through the
    ///         PositionManager and directly on the PoolManager (I-17).
    function test_fork_R_LCK_1_noExitAndOutsideAddsRefused() public {
        LockerFixture memory f = _lockerFixture();
        f.locker.bindPosition(f.positionId, f.tl, f.tu);
        bytes[8] memory probes = [
            abi.encodeWithSignature("withdraw()"),
            abi.encodeWithSignature("withdraw(uint256)", f.positionId),
            abi.encodeWithSignature("collect()"),
            abi.encodeWithSignature("decreaseLiquidity(uint128)", uint128(1)),
            abi.encodeWithSignature("transferPosition(address)", address(this)),
            abi.encodeWithSignature("execute(address,bytes)", address(POSM), bytes("")),
            abi.encodeWithSignature("modifyLiquidities(bytes,uint256)", bytes(""), uint256(0)),
            abi.encodeWithSignature("onERC721Received(address,address,uint256,bytes)", address(0), address(0), 0, "")
        ];
        for (uint256 i; i < probes.length; ++i) {
            (bool probeOk,) = address(f.locker).call(probes[i]);
            assertFalse(probeOk, "no such entry point");
        }
        vm.expectRevert();
        IERC721(address(POSM)).transferFrom(address(f.locker), address(this), f.positionId);

        // Outside LP through the PositionManager (msgSender = this outsider contract) is refused by the gate.
        Outsider o = new Outsider();
        _give(Currency.unwrap(f.key.currency0), address(o), 1e13);
        _give(Currency.unwrap(f.key.currency1), address(o), 1e13);
        (bool ok, bytes memory ret) = address(o).call(abi.encodeCall(o.mint, (POSM, f.key)));
        assertFalse(ok);
        _assertGated(ret);
        // Directly on the PoolManager.
        DirectLp d = new DirectLp(PM);
        (ok, ret) = address(d).call(abi.encodeCall(d.add, (f.key)));
        assertFalse(ok);
        _assertGated(ret);
    }

    /// @dev v4 wraps a hook's revert: WrappedError(address hook, bytes4 hookSelector, bytes reason, bytes details).
    function _assertGated(bytes memory ret) internal pure {
        bytes4 outer;
        assembly {
            outer := mload(add(ret, 0x20))
        }
        assertEq(outer, bytes4(keccak256("WrappedError(address,bytes4,bytes,bytes)")));
        bytes memory body = new bytes(ret.length - 4);
        for (uint256 i; i < body.length; ++i) {
            body[i] = ret[i + 4];
        }
        (, bytes4 hookSel, bytes memory reason,) = abi.decode(body, (address, bytes4, bytes, bytes));
        assertEq(hookSel, IHooks.beforeAddLiquidity.selector);
        // casting is safe: the value is bounded by construction in this test.
        // forge-lint: disable-next-line(unsafe-typecast)
        assertEq(bytes4(reason), MockGateHook.Gated.selector, "refused by the gate");
    }

}

/// @notice An outsider that tries to mint its own position in a Portal 9 pool through the PositionManager.
contract Outsider {
    function mint(IPositionManager posm, PoolKey calldata key) external {
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(Currency.unwrap(key.currency0)).transfer(address(posm), IERC20(Currency.unwrap(key.currency0)).balanceOf(address(this)));
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(Currency.unwrap(key.currency1)).transfer(address(posm), IERC20(Currency.unwrap(key.currency1)).balanceOf(address(this)));
        bytes memory actions = abi.encodePacked(
            uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE), uint8(Actions.SETTLE), uint8(Actions.SWEEP), uint8(Actions.SWEEP)
        );
        bytes[] memory params = new bytes[](5);
        params[0] = abi.encode(key, int24(-400), int24(400), uint256(1e12), type(uint128).max, type(uint128).max, address(this), bytes(""));
        params[1] = abi.encode(key.currency0, ActionConstants.OPEN_DELTA, false);
        params[2] = abi.encode(key.currency1, ActionConstants.OPEN_DELTA, false);
        params[3] = abi.encode(key.currency0, address(this));
        params[4] = abi.encode(key.currency1, address(this));
        posm.modifyLiquidities(abi.encode(actions, params), block.timestamp);
    }
}
