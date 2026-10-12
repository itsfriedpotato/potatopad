// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {ArgusV6Portal} from "../../src/ArgusV6Portal.sol";
import {ArgusV6TokenFactory} from "../../src/factories/ArgusV6TokenFactory.sol";
import {ArgusV6PartsFactory} from "../../src/factories/ArgusV6PartsFactory.sol";
import {ArgusV6HookFactory} from "../../src/factories/ArgusV6HookFactory.sol";
import {ArgusV6QuoteRegistry} from "../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6LineControl} from "../../src/ArgusV6LineControl.sol";
import {ArgusV6FeeRouter} from "../../src/ArgusV6FeeRouter.sol";
import {PortalWiring} from "../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6QuoteRegistry} from "../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {LaunchParams, LaunchRecord, Lane, CrankGroup, SkipReason, QuoteKind} from "../../src/types/ArgusV6Types.sol";
import {ArgusV6VestingVault} from "../../src/ArgusV6VestingVault.sol";
import {
    MockP1dBasketFactory,
    MockP1dCreatorRegistry,
    MockP1dTakeoverDesk,
    MockP1dIdentityClaims
} from "../p1d/mocks/P1dMocks.sol";
import {P1dTrader, P1dBase} from "../p1d/P1dBase.sol";
import {Vm} from "forge-std/Vm.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {PositionManager} from "v4-periphery/src/PositionManager.sol";
import {IPositionDescriptor} from "v4-periphery/src/interfaces/IPositionDescriptor.sol";
import {IWETH9} from "v4-periphery/src/interfaces/external/IWETH9.sol";
import {IAllowanceTransfer} from "permit2/src/interfaces/IAllowanceTransfer.sol";
import {DeployPermit2} from "permit2/test/utils/DeployPermit2.sol";
import {ArgusV6LaneExecutor} from "../../src/ArgusV6LaneExecutor.sol";
import {ArgusV6Locker} from "../../src/ArgusV6Locker.sol";
import {IArgusV6LaneExecutor} from "../../src/interfaces/IArgusV6LaneExecutor.sol";
import {IArgusV6Escrow} from "../../src/interfaces/IArgusV6Escrow.sol";
import {IArgusV6TaxHook} from "../../src/interfaces/IArgusV6TaxHook.sol";
import {MockKindReader} from "../p1a/mocks/PriceVenueMocks.sol";

/// @notice The canonical CREATE2 deployer `0x4e59…956c` (§10 step 2): calldata = salt (32 bytes) ‖ init code; returns
///         the 20-byte address. Its runtime is etched only where the address is empty (a fresh test EVM); the Arc fork
///         has the real one.
library Create2Deployer {
    address internal constant ADDR = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    bytes internal constant RUNTIME =
        hex"7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";

    function ensure(Vm vm) internal {
        if (ADDR.code.length == 0) vm.etch(ADDR, RUNTIME);
    }

    function deploy(bytes32 salt, bytes memory initCode) internal returns (address a) {
        (bool ok, bytes memory ret) = ADDR.call(abi.encodePacked(salt, initCode));
        require(ok && ret.length == 20, "CREATE2 deployer failed");
        // casting is safe: the deployer returns exactly the 20 address bytes (length checked above).
        // forge-lint: disable-next-line(unsafe-typecast)
        a = address(bytes20(ret));
    }

    function predict(bytes32 salt, bytes memory initCode) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), ADDR, salt, keccak256(initCode))))));
    }
}

/// @notice R10c integration fixture: the line deployed in §10 step 3's order with the REAL Portal, factories, per-launch
///         contracts (token, hook, escrow, locker), `ArgusV6LaunchMath` (linked by forge) and the REAL
///         `ArgusV6LaneExecutor`, on a fresh v4-core PoolManager and v4-periphery PositionManager.
///         - The executor goes through the CREATE2 deployer with an explicit `deployer` (v2.13 Q-D1): `msg.sender` at
///           construction is the CREATE2 deployer, which could never call `setPortal`.
///         - Then the one-shot setters (§10 step 2) and the Portal's R-POR-11 cross-check, which reads the real
///           executor's `portal()` and the PartsFactory's `laneExecutor()`.
///         - Mocks (they live on other windows' branches): CreatorRegistry, TakeoverDesk, IdentityClaims, BasketFactory
///           (P2/P3, as in P1d). The REAL `ArgusV6VestingVault` is in slot 7 (sweeper: the Safe). Quotes and pricing
///           are P1d's.
///         Everything else (params, salt mining, swaps, `_key`) is P1d's fixture unchanged.
abstract contract LaneIntegrationBase is P1dBase {
    using StateLibrary for IPoolManager;

    bytes32 constant EXECUTOR_SALT = keccak256("argus.v6.laneExecutor");
    address constant KEEPER = address(0x4EE9E7);
    address constant TRADER = address(0x7AADE);

    ArgusV6LaneExecutor ex;

    /// @dev Delta D1 (I9): a new LineControl starts paused; the Safe opens launches (this fixture's §10 step 4). Called
    ///      as an EXTERNAL self-call from `setUp`: inlined, one more statement puts `setUp` over the via-IR stack limit.
    function openLineD1() external {
        vm.prank(SAFE);
        lineControl.unpause();
    }

    /// @dev §10 step 3, items 1-11 (the P1d `setUp` with the real executor in place of `MockP1dLaneExecutor`).
    function setUp() public virtual override {
        pm = new PoolManager(address(this));
        posm = new PositionManager(
            IPoolManager(address(pm)),
            IAllowanceTransfer(PERMIT2),
            300_000,
            IPositionDescriptor(address(0)),
            IWETH9(address(0))
        );
        deployCodeTo("P1dMocks.sol:MockUsdc3009", USDC);
        new DeployPermit2().deployPermit2();
        trader = new P1dTrader(IPoolManager(address(pm)));
        Create2Deployer.ensure(vm);

        lineControl = new ArgusV6LineControl(SAFE, address(0)); // 1
        this.openLineD1(); // Delta D1 (I9)
        reg = new ArgusV6QuoteRegistry(SAFE, address(0)); // 2
        router = new ArgusV6FeeRouter(SAFE, IPoolManager(address(pm)), BUYBACK, TEAM); // 3
        vault = new ArgusV6VestingVault(SAFE); // 4
        ex = _deployExecutor(EXECUTOR_SALT); // 5
        identity = new MockP1dIdentityClaims(); // 6
        // forge-lint: disable-next-line(unsafe-typecast)
        identity.addProvider(bytes32("x"));
        creatorRegistry = new MockP1dCreatorRegistry(); // 7
        desk = new MockP1dTakeoverDesk(); // 8
        tokenFactory = new ArgusV6TokenFactory(DEPLOYER); // 9
        partsFactory = new ArgusV6PartsFactory(DEPLOYER, address(pm), address(posm), address(ex));
        hookFactory = new ArgusV6HookFactory(DEPLOYER);
        reader = new MockKindReader(MOCK_TWAP, false); // 10
        basketFactory = new MockP1dBasketFactory();
        portal = new ArgusV6Portal( // 11 (ArgusV6LaunchMath is linked and deployed by forge)
            DEPLOYER,
            IPoolManager(address(pm)),
            IPositionManager(address(posm)),
            UNIVERSAL_ROUTER,
            lineControl,
            IArgusV6QuoteRegistry(address(reg)),
            address(router)
        );

        // §10 step 4 (configure): USDC and the six P1d quotes.
        vm.startPrank(SAFE);
        reg.setPriceReader(MOCK_TWAP, address(reader));
        reg.setPriceVenue(readerFactory, MOCK_TWAP, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        vm.stopPrank();
        uint8[3] memory decs = [uint8(6), 8, 18];
        for (uint256 i; i < 3; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            address lo = address(uint160(0x1000_0000 + i));
            // forge-lint: disable-next-line(unsafe-typecast)
            address hi = address(uint160(type(uint160).max - i * 0x100000));
            _admitPriced(lo, decs[i], 2e18);
            _admitPriced(hi, decs[i], 2e18);
            quotes[2 * i] = lo;
            quotes[2 * i + 1] = hi;
            // `minCrankRaw` ~$1 (R-EX-2 DUST; P1d admits these at 1 raw unit, which never binds): half a $2 quote.
            vm.startPrank(SAFE);
            reg.setMinCrankRaw(lo, 10 ** decs[i] / 2);
            reg.setMinCrankRaw(hi, 10 ** decs[i] / 2);
            vm.stopPrank();
        }

        // §10 step 2: the one-shot setters, then the cross-check (R-POR-11) on the last one.
        vm.startPrank(DEPLOYER);
        ex.setPortal(address(portal));
        tokenFactory.setPortal(address(portal));
        partsFactory.setPortal(address(portal));
        hookFactory.setPortal(address(portal));
        vm.stopPrank();
        _pointMocks(address(portal), creatorRegistry, desk, identity);
        vm.prank(DEPLOYER);
        portal.wire(_realWiring(address(ex), address(vault)));
        _next(1);
    }

    function _deployExecutor(bytes32 salt) internal returns (ArgusV6LaneExecutor) {
        bytes memory init = abi.encodePacked(
            type(ArgusV6LaneExecutor).creationCode,
            abi.encode(IPoolManager(address(pm)), IPositionManager(address(posm)), DEPLOYER)
        );
        address a = Create2Deployer.deploy(salt, init);
        assertEq(a, Create2Deployer.predict(salt, init), "the executor sits at its CREATE2 address");
        return ArgusV6LaneExecutor(a);
    }

    /// @dev The counterparts' side of R-POR-11 for the P2/P3 mocks (the executor's side is its own `setPortal`).
    function _pointMocks(address portal_, MockP1dCreatorRegistry cr, MockP1dTakeoverDesk dk, MockP1dIdentityClaims ic)
        internal
    {
        cr.setPortal(portal_);
        cr.setWiring(address(dk), address(ic));
        dk.setPortal(portal_);
        dk.setRegistry(address(cr));
        ic.setPortal(portal_);
    }

    function _realWiring(address executor_, address vault_) internal view returns (PortalWiring memory w) {
        w.tokenFactory = address(tokenFactory);
        w.partsFactory = address(partsFactory);
        w.hookFactory = address(hookFactory);
        w.laneExecutor = executor_;
        w.creatorRegistry = address(creatorRegistry);
        w.takeoverDesk = address(desk);
        w.identityClaims = address(identity);
        w.vestingVault = vault_;
        w.basketFactory = address(basketFactory);
        w.zap = ZAP;
    }

    // ================================================================ launches
    /// @dev A plain `launch` at buy/sell tax `b`/`s` (bps), the token on the requested side of `quote`.
    function _launchOrdered(address quote, bool quoteLow, uint16 b, uint16 s) internal returns (address) {
        return _launch(_paramsOrdered(CREATOR, quote, quoteLow, b, s), CREATOR);
    }

    /// @dev P1d's valid launch for `creator`, at buy/sell tax `b`/`s`, the token on the requested side of `quote`.
    function _paramsOrdered(address creator, address quote, bool quoteLow, uint16 b, uint16 s)
        internal
        returns (LaunchParams memory p)
    {
        p = _params(creator, quote);
        p.buyTaxBps = b;
        p.sellTaxBps = s;
        _orderTokenSalt(p, creator, quoteLow);
        _finalize(p, creator);
    }

    // ================================================================ trading and cranking
    /// @dev `rounds` public buy + sell pairs of `amount` quote each (the sell is half of what was bought), one block
    ///      apart, then quiet blocks until the hook's reference has accepted the price (as P4a's fork test does).
    function _trade(address token, uint256 rounds, uint256 amount) internal {
        (PoolKey memory k, bool q0) = _key(token);
        for (uint256 i; i < rounds; ++i) {
            // casting is safe: test amounts are far below 2^255.
            // forge-lint: disable-next-line(unsafe-typecast)
            _swap(TRADER, k, q0, true, -int256(amount));
            uint256 half = IERC20(token).balanceOf(TRADER) / 2;
            // forge-lint: disable-next-line(unsafe-typecast)
            _swap(TRADER, k, q0, false, -int256(half));
            _next(1);
        }
        _settleRef(token);
    }

    /// @dev Quiet blocks until the reference equals spot (it moves MAX_STEP ticks per block, R-HOOK-8).
    function _settleRef(address token) internal {
        IArgusV6TaxHook h = IArgusV6TaxHook(portal.launches(token).hook);
        for (uint256 i; i < 200 && h.effectiveRefTick() != _tick(token); ++i) {
            _next(250);
        }
        assertEq(h.effectiveRefTick(), _tick(token), "reference converged");
    }

    function _next(uint256 blocks) internal {
        vm.roll(vm.getBlockNumber() + blocks);
        vm.warp(vm.getBlockTimestamp() + (blocks + 1) / 2);
    }

    /// @dev Quote that moves the pool `ticks` up in the buy direction over its whole liquidity (the own position).
    function _quoteForTicks(address token, int24 ticks) internal view returns (uint256) {
        (PoolKey memory k, bool q0) = _key(token);
        (uint160 s,,,) = IPoolManager(address(pm)).getSlot0(k.toId());
        uint128 liq = IPoolManager(address(pm)).getLiquidity(k.toId());
        uint256 u = q0 ? (uint256(1) << 192) / s : uint256(s);
        uint256 u2 = FullMath.mulDiv(u, TickMath.getSqrtPriceAtTick(ticks), 1 << 96);
        return FullMath.mulDiv(liq, u2 - u, 1 << 96);
    }

    /// @dev A public buy that lifts the pool about `ticks` (the buy tax shaves a little off).
    function _pumpTicks(address token, int24 ticks) internal {
        (PoolKey memory k, bool q0) = _key(token);
        // casting is safe: test amounts are far below 2^255.
        // forge-lint: disable-next-line(unsafe-typecast)
        _swap(TRADER, k, q0, true, -int256(_quoteForTicks(token, ticks)));
    }

    function _escrow(address token) internal view returns (IArgusV6Escrow) {
        return IArgusV6Escrow(portal.launches(token).escrow);
    }

    function _budgetBuy(address token) internal view returns (uint256) {
        return _escrow(token).laneBudget(Lane.BURN);
    }

    function _budgetLiq(address token) internal view returns (uint256) {
        return _escrow(token).laneBudget(Lane.LIQUIDITY);
    }

    struct Out {
        bool buyRan;
        bool liqRan;
        bool buySkipped;
        bool liqSkipped;
        SkipReason buyWhy;
        SkipReason liqWhy;
        uint256 burnQuote;
        uint256 burnTokens;
        uint256 liqQuoteSwapped;
        uint256 liqQuoteAdded;
        uint128 liqAdded;
        uint256 gas;
    }

    /// @dev `which`: 0 = `crank`, 1 = `crankBuy`, 2 = `crankLiquidity`; by the keeper; events parsed.
    function _crank(address token, uint8 which) internal returns (Out memory o) {
        vm.recordLogs();
        vm.prank(KEEPER, KEEPER);
        uint256 g = gasleft();
        if (which == 0) ex.crank(token);
        else if (which == 1) ex.crankBuy(token);
        else ex.crankLiquidity(token);
        o.gas = g - gasleft();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(ex)) _parseLog(o, logs[i]);
        }
    }

    /// @dev One executor log into `o`.
    function _parseLog(Out memory o, Vm.Log memory lg) internal pure {
        bytes32 t0 = lg.topics[0];
        if (t0 == IArgusV6LaneExecutor.Cranked.selector) {
            if (_isBuy(lg)) o.buyRan = true;
            else o.liqRan = true;
        } else if (t0 == IArgusV6LaneExecutor.CrankSkipped.selector) {
            _parseSkip(o, lg);
        } else if (t0 == IArgusV6LaneExecutor.Burned.selector) {
            _parseBurned(o, lg.data);
        } else if (t0 == IArgusV6LaneExecutor.LiquidityAdded.selector) {
            _parseLiquidity(o, lg.data);
        }
    }

    function _isBuy(Vm.Log memory lg) private pure returns (bool) {
        return uint256(lg.topics[2]) == uint256(CrankGroup.BUY);
    }

    function _parseSkip(Out memory o, Vm.Log memory lg) private pure {
        SkipReason why = abi.decode(lg.data, (SkipReason));
        if (_isBuy(lg)) (o.buySkipped, o.buyWhy) = (true, why);
        else (o.liqSkipped, o.liqWhy) = (true, why);
    }

    /// @dev `Burned`'s and `LiquidityAdded`'s data words, decoded into memory (a pointer, not 2 / 5 stack slots).
    struct BurnedData {
        uint256 spent;
        uint256 got;
    }

    struct LiquidityData {
        uint256 swapped;
        uint256 tokensBought;
        uint256 added;
        uint256 tokensAdded;
        uint128 liquidity;
    }

    function _parseBurned(Out memory o, bytes memory data) private pure {
        BurnedData memory d = abi.decode(data, (BurnedData));
        o.burnQuote = d.spent;
        o.burnTokens = d.got;
    }

    function _parseLiquidity(Out memory o, bytes memory data) private pure {
        LiquidityData memory d = abi.decode(data, (LiquidityData));
        o.liqQuoteSwapped = d.swapped;
        o.liqQuoteAdded = d.added;
        o.liqAdded = d.liquidity;
    }

    /// @dev R-EX-1 as the executor sees it: the Portal's record, the locker's position, the PositionManager's owner.
    function _assertOwnPosition(address token) internal view {
        LaunchRecord memory r = portal.launches(token);
        assertGt(r.positionId, 0, "the Portal recorded the position");
        assertEq(ArgusV6Locker(r.locker).positionId(), r.positionId, "the locker holds the recorded position");
        assertEq(IERC20(address(posm)).balanceOf(r.locker), 1, "the locker owns exactly one position");
        assertEq(IArgusV6Escrow(r.escrow).laneExecutor(), address(ex), "the escrow names the real executor");
        assertEq(address(IArgusV6Escrow(r.escrow).token()), token);
    }

    function _stateOf(address token) internal view returns (bytes32 a, bytes32 b) {
        (uint160 s, uint32 ab, uint32 lb, uint32 ll) = ex.launchState(token);
        (uint32 lvB, uint32 lvL, uint32 bb, uint64 cap) = ex.bucketState(token);
        a = keccak256(abi.encode(s, ab, lb, ll));
        b = keccak256(abi.encode(lvB, lvL, bb, cap));
    }
}
