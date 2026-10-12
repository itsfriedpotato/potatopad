// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {PositionManager} from "v4-periphery/src/PositionManager.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {IPositionDescriptor} from "v4-periphery/src/interfaces/IPositionDescriptor.sol";
import {IWETH9} from "v4-periphery/src/interfaces/external/IWETH9.sol";
import {IAllowanceTransfer} from "permit2/src/interfaces/IAllowanceTransfer.sol";
import {ArgusV6Portal} from "../../src/ArgusV6Portal.sol";
import {ArgusV6TokenFactory} from "../../src/factories/ArgusV6TokenFactory.sol";
import {ArgusV6PartsFactory} from "../../src/factories/ArgusV6PartsFactory.sol";
import {ArgusV6HookFactory} from "../../src/factories/ArgusV6HookFactory.sol";
import {ArgusV6QuoteRegistry} from "../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6LineControl} from "../../src/ArgusV6LineControl.sol";
import {ArgusV6FeeRouter} from "../../src/ArgusV6FeeRouter.sol";
import {ArgusV6TaxHook} from "../../src/ArgusV6TaxHook.sol";
import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6Locker} from "../../src/ArgusV6Locker.sol";
import {IArgusV6Portal, PortalWiring} from "../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6QuoteRegistry} from "../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {
    LaunchParams, LaunchRecord, PayoutConfig, PayoutMode, SplitLeg, QuoteKind, PricePoolSpec
} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {MockKindReader, MockUniV3Pool} from "../p1a/mocks/PriceVenueMocks.sol";
import {ArgusV6VestingVault} from "../../src/ArgusV6VestingVault.sol";
import {IArgusV6VestingVault} from "../../src/interfaces/IArgusV6VestingVault.sol";
import {DeployPermit2} from "permit2/test/utils/DeployPermit2.sol";
import {HookSaltMiner} from "../../script/HookSaltMiner.sol";
import {
    MockP1dCreatorRegistry,
    MockP1dTakeoverDesk,
    MockP1dLaneExecutor,
    MockP1dIdentityClaims,
    MockP1dBasketFactory,
    MockUsdc3009
} from "./mocks/P1dMocks.sol";

/// @notice A stateless public router: `who` swaps through it (tx.origin = msg.sender = who in the tests).
contract P1dTrader is IUnlockCallback {
    IPoolManager public immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function swap(PoolKey calldata key, SwapParams calldata params) external returns (BalanceDelta) {
        return abi.decode(pm.unlock(abi.encode(key, params, msg.sender)), (BalanceDelta));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, SwapParams memory params, address who) = abi.decode(data, (PoolKey, SwapParams, address));
        BalanceDelta d = pm.swap(key, params, "");
        _settle(key.currency0, d.amount0(), who);
        _settle(key.currency1, d.amount1(), who);
        return abi.encode(d);
    }

    function _settle(Currency c, int128 amt, address who) internal {
        if (amt < 0) {
            pm.sync(c);
            // forge-lint: disable-next-line(erc20-unchecked-transfer, unsafe-typecast)
            IERC20(Currency.unwrap(c)).transferFrom(who, address(pm), uint256(uint128(-amt)));
            pm.settle();
        } else if (amt > 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            pm.take(c, who, uint256(uint128(amt)));
        }
    }
}

/// @notice Unit fixture for P1d: a fresh v4-core PoolManager and v4-periphery PositionManager, the REAL P1a contracts
///         (LineControl, QuoteRegistry, FeeRouter), the REAL P1b/P1c per-launch contracts deployed by the REAL P1d
///         factories, and the REAL Portal, wired by its one-shot setter (§10 step 2, R-POR-11), with the REAL
///         `ArgusV6VestingVault` (sweeper: the Safe) in wiring slot 7. Mocks: CreatorRegistry, TakeoverDesk,
///         IdentityClaims, lane executor. USDC is a 6-decimal mock at `0x3600…0000` (the Portal's launch-fee asset,
///         R-LC-5); the other quotes are 6/8/18-decimal mocks priced by a mock TWAP reader, placed below (quote =
///         currency0) or above (quote = currency1) any token address.
abstract contract P1dBase is Test {
    using StateLibrary for IPoolManager;

    address constant SAFE = address(0x5AFE);
    address constant DEPLOYER = address(0xDE91);
    address constant BUYBACK = address(0xB0B0);
    address constant TEAM = address(0x7EA0);
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant UNIVERSAL_ROUTER = 0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1;
    address constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address constant CREATOR = address(0xC4EA70);
    address constant PAYEE = address(0xC0FFEE);
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 constant MOCK_TWAP = bytes32("MOCK_TWAP");
    uint256 constant START = 2_500e18;
    uint256 constant BOND = 45_000e18;

    PoolManager pm;
    PositionManager posm;
    ArgusV6QuoteRegistry reg;
    ArgusV6LineControl lineControl;
    ArgusV6FeeRouter router;
    ArgusV6TokenFactory tokenFactory;
    ArgusV6PartsFactory partsFactory;
    ArgusV6HookFactory hookFactory;
    ArgusV6Portal portal;
    MockKindReader reader;
    address readerFactory = address(0xFAC7);
    MockP1dCreatorRegistry creatorRegistry;
    MockP1dTakeoverDesk desk;
    MockP1dLaneExecutor executor;
    MockP1dIdentityClaims identity;
    MockP1dBasketFactory basketFactory;
    address constant ZAP = address(0x2A9);
    ArgusV6VestingVault vault;
    P1dTrader trader;
    uint256 nonce;
    mapping(address quote => address) quotePool;

    /// @dev Quotes: [6 low, 6 high, 8 low, 8 high, 18 low, 18 high] (low = below any token address = currency0).
    address[6] quotes;

    function setUp() public virtual {
        pm = new PoolManager(address(this));
        posm = new PositionManager(
            IPoolManager(address(pm)), IAllowanceTransfer(PERMIT2), 300_000, IPositionDescriptor(address(0)),
            IWETH9(address(0))
        );
        reg = new ArgusV6QuoteRegistry(SAFE, address(0));
        lineControl = new ArgusV6LineControl(SAFE, address(0));
        // Delta D1 (I9): a new LineControl starts paused; the Safe opens launches (this fixture's §10 step 4).
        vm.prank(SAFE);
        lineControl.unpause();
        router = new ArgusV6FeeRouter(SAFE, IPoolManager(address(pm)), BUYBACK, TEAM);
        reader = new MockKindReader(MOCK_TWAP, false);
        creatorRegistry = new MockP1dCreatorRegistry();
        desk = new MockP1dTakeoverDesk();
        executor = new MockP1dLaneExecutor();
        identity = new MockP1dIdentityClaims();
        // forge-lint: disable-next-line(unsafe-typecast)
        identity.addProvider(bytes32("x"));
        vault = new ArgusV6VestingVault(SAFE);
        basketFactory = new MockP1dBasketFactory();
        trader = new P1dTrader(IPoolManager(address(pm)));

        // USDC: a 6-decimal ERC-20 with FiatToken's EIP-3009 / EIP-2612 (R-POR-13); Permit2 from Uniswap's precompiled
        // bytecode (its sources pin solc 0.8.17), at the canonical address.
        deployCodeTo("P1dMocks.sol:MockUsdc3009", USDC);
        new DeployPermit2().deployPermit2();
        vm.startPrank(SAFE);
        reg.setPriceReader(MOCK_TWAP, address(reader));
        reg.setPriceVenue(readerFactory, MOCK_TWAP, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        vm.stopPrank();
        uint8[3] memory decs = [uint8(6), 8, 18];
        for (uint256 i; i < 3; ++i) {
            // casting is safe: test constants.
            // forge-lint: disable-next-line(unsafe-typecast)
            address lo = address(uint160(0x1000_0000 + i));
            // forge-lint: disable-next-line(unsafe-typecast)
            address hi = address(uint160(type(uint160).max - i * 0x100000));
            _admitPriced(lo, decs[i], 2e18);
            _admitPriced(hi, decs[i], 2e18);
            quotes[2 * i] = lo;
            quotes[2 * i + 1] = hi;
        }

        _deployLine();
    }

    /// @dev §10 steps 9-11 and step 2: factories, Portal, then the one-shot setters and the Portal's cross-check.
    function _deployLine() internal {
        tokenFactory = new ArgusV6TokenFactory(DEPLOYER);
        partsFactory = new ArgusV6PartsFactory(DEPLOYER, address(pm), address(posm), address(executor));
        hookFactory = new ArgusV6HookFactory(DEPLOYER);
        portal = new ArgusV6Portal(
            DEPLOYER,
            IPoolManager(address(pm)),
            IPositionManager(address(posm)),
            UNIVERSAL_ROUTER,
            lineControl,
            IArgusV6QuoteRegistry(address(reg)),
            address(router)
        );
        vm.startPrank(DEPLOYER);
        tokenFactory.setPortal(address(portal));
        partsFactory.setPortal(address(portal));
        hookFactory.setPortal(address(portal));
        vm.stopPrank();
        _pointAt(address(portal), creatorRegistry, desk, executor, identity);
        vm.prank(DEPLOYER);
        portal.wire(_wiring());
    }

    /// @dev The counterparts' side of R-POR-11 (v2.13 Q-D3): each points at the Portal and at each other.
    function _pointAt(
        address portal_,
        MockP1dCreatorRegistry cr,
        MockP1dTakeoverDesk dk,
        MockP1dLaneExecutor ex,
        MockP1dIdentityClaims ic
    ) internal {
        cr.setPortal(portal_);
        cr.setWiring(address(dk), address(ic));
        dk.setPortal(portal_);
        dk.setRegistry(address(cr));
        ex.setPortal(portal_);
        ic.setPortal(portal_);
    }

    function _wiring() internal view returns (PortalWiring memory w) {
        w.tokenFactory = address(tokenFactory);
        w.partsFactory = address(partsFactory);
        w.hookFactory = address(hookFactory);
        w.laneExecutor = address(executor);
        w.creatorRegistry = address(creatorRegistry);
        w.takeoverDesk = address(desk);
        w.identityClaims = address(identity);
        w.vestingVault = address(vault);
        w.basketFactory = address(basketFactory);
        w.zap = ZAP;
    }

    function _admitPriced(address q, uint8 dec, uint256 priceUsd) internal {
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("Quote", "QT", dec), q);
        vm.prank(SAFE);
        reg.admitQuote(q, QuoteKind.TOKEN, false, 1, 0);
        MockUniV3Pool p = new MockUniV3Pool(USDC, q, 500);
        reader.setConfirmed(readerFactory, address(p), true);
        reader.setPrice(address(p), priceUsd);
        quotePool[q] = address(p);
        PricePoolSpec[] memory specs = new PricePoolSpec[](1);
        specs[0].factory = readerFactory;
        specs[0].pool = address(p);
        specs[0].twapWindow = 600;
        specs[0].minLiquidity = 1;
        vm.prank(SAFE);
        reg.setPricePools(q, specs, 0);
    }

    function _setPrice(address q, uint256 priceUsd) internal {
        reader.setPrice(quotePool[q], priceUsd);
    }

    // ================================================================ launch params
    /// @dev A valid WALLET launch at 1%/1%, creator/burn/dividends/liquidity 20/40/20/20%, no snipe list, no opening buy, finalized for `creator`.
    function _params(address creator, address quote) internal returns (LaunchParams memory p) {
        ++nonce;
        p.name = "Launch";
        p.symbol = "LCH";
        p.tokenSalt = keccak256(abi.encode("token", nonce));
        p.partsSalt = keccak256(abi.encode("parts", nonce));
        p.buyTaxBps = 100;
        p.sellTaxBps = 100;
        p.alloc = [uint16(2_000), 4_000, 2_000, 2_000];
        p.quote = quote;
        p.payout.mode = PayoutMode.WALLET;
        p.payout.wallet = PAYEE;
        p.maxSeedQuote = type(uint256).max;
        p.maxLaunchFee = type(uint256).max;
        p.deadline = vm.getBlockTimestamp() + 1 hours;
        _finalize(p, creator);
    }

    /// @dev Refresh the terms hash and mine the hook salt for the current fields (call after editing `p`).
    function _finalize(LaunchParams memory p, address creator) internal view {
        (p.expectedTermsHash,,,,) = portal.previewTerms(p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        p.hookSalt = _mineHookSalt(creator, p);
    }

    /// @dev B2: the hook-salt miner. The SAME algorithm the front end's `tools/mine-hook-salt` runs
    ///      (`script/HookSaltMiner.sol`): the first salt whose CREATE2(hookFactory, salt, initCodeHash) has low 14 bits
    ///      exactly 0x28EC (R-HOOK-1). ~16,384 tries expected.
    function _mineHookSalt(address creator, LaunchParams memory p) internal view returns (bytes32 salt) {
        bytes32 h = portal.hookInitCodeHash(creator, p.partsSalt, p.quote, p.buyTaxBps, p.sellTaxBps);
        (salt,) = HookSaltMiner.mine(address(hookFactory), h, 0);
    }

    function _create2(address f, bytes32 salt, bytes32 h) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), f, salt, h)))));
    }

    /// @dev A token salt whose predicted token sorts on the requested side of `quote`.
    function _orderTokenSalt(LaunchParams memory p, address creator, bool quoteLow) internal view {
        for (uint256 i;; ++i) {
            bytes32 s = keccak256(abi.encode("order", nonce, i));
            address t = portal.predictToken(creator, s, p.name, p.symbol);
            if ((p.quote < t) == quoteLow) {
                p.tokenSalt = s;
                return;
            }
        }
    }

    // ================================================================ funding and launching
    function _fund(address quote, address who, uint256 amount) internal {
        MockERC20D(quote).mint(who, amount);
        vm.prank(who);
        IERC20(quote).approve(address(portal), type(uint256).max);
    }

    function _launch(LaunchParams memory p, address creator) internal returns (address token) {
        _fund(p.quote, creator, 1e40);
        if (p.quote != USDC) _fund(USDC, creator, 1e12);
        vm.prank(creator, creator);
        token = portal.launch(p);
    }

    function _swap(address who, PoolKey memory key, bool quoteIs0, bool isBuy, int256 amountSpecified)
        internal
        returns (BalanceDelta d)
    {
        address q = Currency.unwrap(quoteIs0 ? key.currency0 : key.currency1);
        address t = Currency.unwrap(quoteIs0 ? key.currency1 : key.currency0);
        MockERC20D(q).mint(who, 1e40);
        vm.startPrank(who, who);
        IERC20(q).approve(address(trader), type(uint256).max);
        IERC20(t).approve(address(trader), type(uint256).max);
        SwapParams memory sp;
        sp.zeroForOne = isBuy == quoteIs0;
        sp.amountSpecified = amountSpecified;
        sp.sqrtPriceLimitX96 = sp.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        d = trader.swap(key, sp);
        vm.stopPrank();
    }

    function _key(address token) internal view returns (PoolKey memory k, bool q0) {
        LaunchRecord memory r = portal.launches(token);
        q0 = !r.tokenIsToken0;
        k = PoolKey(
            Currency.wrap(q0 ? r.quote : token),
            Currency.wrap(q0 ? token : r.quote),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            200,
            IHooks(r.hook)
        );
    }

    function _tick(address token) internal view returns (int24 t) {
        (, t,,) = IPoolManager(address(pm)).getSlot0(PoolId.wrap(portal.launches(token).poolId));
    }

    // ================================================================ the dev lock's logs (Vesting vault V2)
    /// @dev The `OpeningBuy` log's (recipient, quoteIn, tokensOut), and the vault's `Locked` log (id, beneficiary,
    ///      depositor, amount, firstUnlock, interval, count). `found` is false when the vault logged nothing.
    struct LockedLog_ {
        bool found;
        uint256 id;
        address token;
        address beneficiary;
        address depositor;
        uint256 amount;
        uint64 firstUnlock;
        uint32 interval;
        uint16 count;
    }

    function _openingBuyLog(Vm.Log[] memory logs, address token)
        internal
        view
        returns (address recipient, uint256 quoteIn, uint256 out)
    {
        for (uint256 k; k < logs.length; ++k) {
            if (logs[k].emitter == address(portal) && logs[k].topics[0] == IArgusV6Portal.OpeningBuy.selector) {
                assertEq(address(uint160(uint256(logs[k].topics[1]))), token);
                recipient = address(uint160(uint256(logs[k].topics[2])));
                (quoteIn, out) = abi.decode(logs[k].data, (uint256, uint256));
                return (recipient, quoteIn, out);
            }
        }
        revert("no OpeningBuy");
    }

    function _lockedLog(Vm.Log[] memory logs) internal view returns (LockedLog_ memory e) {
        for (uint256 k; k < logs.length; ++k) {
            if (logs[k].emitter == address(vault) && logs[k].topics[0] == IArgusV6VestingVault.Locked.selector) {
                e.found = true;
                e.id = uint256(logs[k].topics[1]);
                e.token = address(uint160(uint256(logs[k].topics[2])));
                e.beneficiary = address(uint160(uint256(logs[k].topics[3])));
                (e.depositor, e.amount, e.firstUnlock, e.interval, e.count) =
                    abi.decode(logs[k].data, (address, uint256, uint64, uint32, uint16));
            }
        }
    }
}
