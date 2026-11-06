// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {Actions} from "v4-periphery/src/libraries/Actions.sol";
import {ActionConstants} from "v4-periphery/src/libraries/ActionConstants.sol";
import {IArgusV6Portal, PortalWiring} from "./interfaces/IArgusV6Portal.sol";
import {IArgusV6LineControl} from "./interfaces/IArgusV6LineControl.sol";
import {IArgusV6QuoteRegistry} from "./interfaces/IArgusV6QuoteRegistry.sol";
import {IArgusV6TokenFactory, IArgusV6PartsFactory, IArgusV6HookFactory} from "./interfaces/IArgusV6Factories.sol";
import {IArgusV6Token} from "./interfaces/IArgusV6Token.sol";
import {IArgusV6Escrow} from "./interfaces/IArgusV6Escrow.sol";
import {IArgusV6Locker} from "./interfaces/IArgusV6Locker.sol";
import {IArgusV6TaxHook} from "./interfaces/IArgusV6TaxHook.sol";
import {IArgusV6CreatorRegistry} from "./interfaces/IArgusV6CreatorRegistry.sol";
import {IArgusV6IdentityClaims} from "./interfaces/IArgusV6IdentityClaims.sol";
import {IArgusV6BasketFactory} from "./interfaces/IArgusV6Baskets.sol";
import {ArgusV6Fees} from "./libraries/ArgusV6Fees.sol";
import {ArgusV6LaunchMath} from "./libraries/ArgusV6LaunchMath.sol";
import {
    LaunchParams, PermitData, LaunchRecord, PayoutConfig, PayoutMode, EscrowBinding, TaxHookConfig, Lane
} from "./types/ArgusV6Types.sol";

// R-POR-11 (v2.13 Q-D3): the getters the cross-check reads. Declared here, at file level, because the contracts that
// expose them belong to other phases (P2a CreatorRegistry, P2b TakeoverDesk, P3 IdentityClaims, P4a lane executor)
// and their interface files are not the Portal's to edit. The names are the ones those contracts already expose.

/// @dev `portal()`: the factories, the lane executor, CreatorRegistry, TakeoverDesk and IdentityClaims.
interface IPortalBound {
    function portal() external view returns (address);
}

/// @dev CreatorRegistry: its one-shot wiring to the desk and IdentityClaims.
interface IRegistryWiring {
    function takeoverDesk() external view returns (address);
    function identityClaims() external view returns (address);
}

/// @dev TakeoverDesk: its CreatorRegistry.
interface IDeskWiring {
    function registry() external view returns (address);
}

/// @title ArgusV6Portal - launch orchestration (PRD §5, §6.1, §6.15)
/// @notice ONE transaction, all-or-nothing: `launch(p)` runs §5 steps 0-13. No owner and no admin function (R-POR-1):
///         it reads LineControl and the QuoteRegistry at launch and snapshots everything into the launch's own
///         contracts; after launch nothing here can reach a launch. The only exception is the deployer's one-shot
///         `wire` (§10 step 2, R-POR-11), which cross-checks every wired address; `launch` refuses until it passed.
///
///         REFUSAL ORDER (R-POR-3): §5's order, and every refusal before any deploy where possible. Steps 0-3 run in
///         order; then, still before any deploy, step 5's `HookMismatch` (the hook address is predictable) and step
///         11's `SeedTooExpensive` (the seed is known from the step-1 price). What is left after the deploys can only
///         fail on the swaps themselves (`BundleCrossedTheBond`, `Slippage`) or on a broken invariant between this
///         line's own contracts (`SharesMismatch`, `SeedFailed`, `SharesNotWired`).
///
///         FUNDS (R-POR-6, R-POR-13): plain `launch` pulls ONLY from `msg.sender`'s own allowance, by ERC-20
///         `transferFrom`, never native value: the launch fee in USDC (`0x3600`) straight to the FeeRouter, and the
///         seed and opening buy in the quote straight into the PoolManager. `launchWithPermit` never touches an
///         allowance: the signer's EIP-3009 authorization (USDC) or Permit2 witness transfer (other quotes), bound to
///         `launchDigest`, delivers exactly what the launch spends, and the Portal pays it out within the call. The
///         Portal holds no quote after a launch.
///
///         RESERVED ADDRESSES (R-POR-8): `isReserved(token, addr)` also answers for the IN-FLIGHT launch's token, hook,
///         escrow and locker (v2.12, P2a Q-P2A-8): their predicted addresses are recorded before step 3 validates
///         anything, so the CreatorRegistry's `bind` at step 9 sees them. v2.13 (Q-D10): every EARLIER launch's token
///         (`isPortal9Launch`), hook, escrow and locker (`isLaunchPart`, recorded at step 13) are reserved for every
///         launch, line-wide.
contract ArgusV6Portal is IArgusV6Portal, IUnlockCallback, ReentrancyGuardTransient {
    using StateLibrary for IPoolManager;

    // ---------------------------------------------------------------- constants (R-MCAP-1, R-POR-4, R-POR-5, R-POR-6)
    /// @notice First field of `termsHash` (R-POR-4). P1d value: 9, for Portal 9.
    uint256 public constant PORTAL_VERSION = 9;
    /// @notice R-MCAP-1 (MC-1): hard-coded, no setter. 1e18-scaled USD.
    uint256 public constant START_MCAP_USD = 2_500e18;
    uint256 public constant BOND_MCAP_USD = 45_000e18;
    /// @notice R-POR-6 (v2.5): one cent on every quote.
    uint256 public constant SEED_USD_CENTS = 1;
    /// @notice R-POR-5: one opening-buy recipient.
    uint256 public constant MAX_BUNDLE = 1;
    /// @notice §5 step 8: dynamic-fee key, tick spacing 200.
    int24 public constant TICK_SPACING = 200;
    /// @notice R-TOK-1: the fixed supply.
    uint256 internal constant TOKEN_SUPPLY = 1e27;
    uint256 internal constant BPS = 10_000;
    uint256 internal constant MAX_NAME_BYTES = 64;
    uint256 internal constant MAX_SYMBOL_BYTES = 16;
    uint256 internal constant MAX_SNIPE = 25;
    uint256 internal constant MAX_SPLIT = 10;
    /// @notice R-HOOK-1: the mined hook address must carry exactly these low 14 bits (`ArgusV6TaxHook.HOOK_FLAGS`;
    ///         0x28EC since v2.24, IA1-001: BEFORE_DONATE added).
    uint160 internal constant HOOK_FLAGS = 0x28EC;
    /// @notice R-POR-7: the Portal's swap tags (the hook's `SEED` / `OPENING`).
    bytes32 internal constant SEED = keccak256("argus.v6.hook.SEED");
    bytes32 internal constant OPENING = keccak256("argus.v6.hook.OPENING");
    /// @notice §5 step 0b: the launch fee is paid in the 6-decimal ERC-20 view of Arc's native USDC.
    address public constant USDC = 0x3600000000000000000000000000000000000000;
    address public constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;

    // ---------------------------------------------------------------- immutables
    // forge-lint: disable-start(screaming-snake-case-immutable)
    /// @notice §10 step 2: the only caller of `wire`, once (explicit: deploys go through the CREATE2 deployer).
    address public immutable deployer;
    IPoolManager public immutable poolManager;
    IPositionManager public immutable positionManager;
    address public immutable universalRouter;
    IArgusV6LineControl public immutable lineControl;
    IArgusV6QuoteRegistry public immutable quoteRegistry;
    address public immutable feeRouter;
    // forge-lint: disable-end(screaming-snake-case-immutable)

    // ---------------------------------------------------------------- storage
    PortalWiring internal _w;
    bool public wired;
    mapping(address token => LaunchRecord) internal _launches;
    address[] internal _tokens;
    /// @inheritdoc IArgusV6Portal
    mapping(address addr => bool) public isLaunchPart;

    /// @dev What one launch carries between its steps (stack depth).
    struct Terms {
        bytes32 hash;
        uint256 price; // USD per whole quote, 1e18 ($1 for an `isUsd` quote)
        uint256 seed; // raw quote
        uint256 launchFee;
        uint256 minCrankRaw;
        uint16 treasuryBps;
        uint8 decimals;
    }

    struct Ctx {
        address creator; // the creator of record: `msg.sender` on `launch`, the signer on `launchWithPermit`
        address payer; // who pays the seed and opening buy: `msg.sender` (transferFrom) or the Portal (transfer)
        address token;
        address escrow;
        address locker;
        address hook;
        PoolKey key;
        bool q0; // quote is currency0
        int24 tickStart;
        int24 tickBond;
        uint256 positionId;
    }

    /// @dev `Launched`'s non-indexed fields, in order (all static: its ABI encoding is the event's data).
    struct LaunchedData {
        bytes32 poolId;
        address hook;
        address escrow;
        address locker;
        uint256 positionId;
        PayoutMode payoutMode;
        bytes32 payoutHash;
        bytes32 identityKey;
        uint16 buyTax;
        uint16 sellTax;
        uint16[4] alloc;
        uint16 treasuryBps;
        int24 tickStart;
        int24 tickBond;
        uint256 quotePriceUsd;
        uint256 launchFee;
    }

    constructor(
        address deployer_,
        IPoolManager poolManager_,
        IPositionManager positionManager_,
        address universalRouter_,
        IArgusV6LineControl lineControl_,
        IArgusV6QuoteRegistry quoteRegistry_,
        address feeRouter_
    ) {
        if (
            deployer_ == address(0) || address(poolManager_) == address(0) || address(positionManager_) == address(0)
                || universalRouter_ == address(0) || address(lineControl_) == address(0)
                || address(quoteRegistry_) == address(0) || feeRouter_ == address(0)
        ) revert ZeroAddress();
        deployer = deployer_;
        poolManager = poolManager_;
        positionManager = positionManager_;
        universalRouter = universalRouter_;
        lineControl = lineControl_;
        quoteRegistry = quoteRegistry_;
        feeRouter = feeRouter_;
    }

    // ================================================================ wiring (§10 step 2, R-POR-11)
    /// @inheritdoc IArgusV6Portal
    function wire(PortalWiring calldata w) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (wired) revert AlreadyWired();
        // v2.13 (Q-D2): the BasketFactory and the Zap are required too (mocks until P2b).
        if (
            w.tokenFactory == address(0) || w.partsFactory == address(0) || w.hookFactory == address(0)
                || w.laneExecutor == address(0) || w.creatorRegistry == address(0) || w.takeoverDesk == address(0)
                || w.identityClaims == address(0) || w.lockVault == address(0) || w.basketFactory == address(0)
                || w.zap == address(0)
        ) revert ZeroAddress();
        // Delta D1 (I8a): the ten wired addresses are pairwise distinct (e.g. a vault that is also the TakeoverDesk
        // would merge two exclusions and two write surfaces into one contract).
        address[10] memory all = [
            w.tokenFactory,
            w.partsFactory,
            w.hookFactory,
            w.laneExecutor,
            w.creatorRegistry,
            w.takeoverDesk,
            w.identityClaims,
            w.lockVault,
            w.basketFactory,
            w.zap
        ];
        for (uint256 i = 1; i < 10; ++i) {
            for (uint256 j; j < i; ++j) {
                if (all[i] == all[j]) revert DuplicateWiredAddress(all[i]);
            }
        }
        // v2.13 (Q-D3), the full cross-check: `portal()` on the factories, lane executor, CreatorRegistry, TakeoverDesk
        // and IdentityClaims.
        address[7] memory bound = [
            w.tokenFactory,
            w.partsFactory,
            w.hookFactory,
            w.laneExecutor,
            w.creatorRegistry,
            w.takeoverDesk,
            w.identityClaims
        ];
        for (uint256 i; i < 7; ++i) {
            _expect(bound[i], IPortalBound.portal.selector, address(this));
        }
        // The PartsFactory's lane executor, PoolManager and PositionManager.
        _expect(w.partsFactory, IArgusV6PartsFactory.laneExecutor.selector, w.laneExecutor);
        _expect(w.partsFactory, IArgusV6PartsFactory.poolManager.selector, address(poolManager));
        _expect(w.partsFactory, IArgusV6PartsFactory.positionManager.selector, address(positionManager));
        // The CreatorRegistry <-> TakeoverDesk <-> IdentityClaims triangle. (Lane removal, 2026-10-10: the executor has
        // no vault, so the former `laneExecutor.lockVault()` cross-check is gone; slot `lockVault` is the vesting
        // vault's, checked non-zero and distinct above.)
        _expect(w.creatorRegistry, IRegistryWiring.takeoverDesk.selector, w.takeoverDesk);
        _expect(w.creatorRegistry, IRegistryWiring.identityClaims.selector, w.identityClaims);
        _expect(w.takeoverDesk, IDeskWiring.registry.selector, w.creatorRegistry);
        // Builder addition: the BasketFactory must ANSWER `isBasket` (every `isReserved` calls it, so a BasketFactory
        // without it would refuse every launch of this immutable Portal). `_expect` sends one zero argument word, so
        // this asks `isBasket(address(0))` and requires `false`.
        _expect(w.basketFactory, IArgusV6BasketFactory.isBasket.selector, address(0));
        _w = w;
        wired = true;
        emit Wired(w);
    }

    /// @dev R-POR-11: `target.sel(0)` must answer exactly one word equal to `want`; anything else (a revert, no code,
    ///      other data) names `target`. One zero argument word is always sent: a getter with no parameter ignores it.
    function _expect(address target, bytes4 sel, address want) internal view {
        bool ok;
        assembly ("memory-safe") {
            mstore(0x00, sel)
            mstore(0x04, 0)
            ok := staticcall(gas(), target, 0x00, 0x24, 0x00, 0x20)
            ok := and(ok, and(eq(returndatasize(), 0x20), eq(mload(0x00), shr(96, shl(96, want)))))
        }
        if (!ok) revert WiringMismatch(target);
    }


    // ================================================================ launch (§5)
    /// @inheritdoc IArgusV6Portal
    function launch(LaunchParams calldata p) external nonReentrant returns (address) {
        uint256 fee = _open(p);
        // Step 0b: the launch fee, in USDC, from the launcher straight to the FeeRouter (R-LC-5).
        if (fee != 0 && !_pull(USDC, msg.sender, feeRouter, fee)) revert LaunchFeeUnpaid();
        (Terms memory t, Ctx memory c) = _prepare(p, msg.sender);
        c.payer = msg.sender;
        return _execute(p, c, t, fee);
    }

    /// @inheritdoc IArgusV6Portal
    function launchWithPermit(LaunchParams calldata p, PermitData calldata d) external nonReentrant returns (address) {
        uint256 fee = _open(p);
        if (d.signer == address(0)) revert ZeroAddress();
        // Steps 1-3 (and the pre-deploy step 5 / step 11 checks) for the SIGNER as creator; nothing has moved yet.
        (Terms memory t, Ctx memory c) = _prepare(p, d.signer);
        // R-POR-13: the signer's authorization, bound to `launchDigest`, delivers the funds; no allowance is read. Built
        // in the linked library (R-POR-12), which runs here by DELEGATECALL.
        ArgusV6LaunchMath.collect(msg.data, t.seed, fee, feeRouter);
        c.payer = address(this);
        return _execute(p, c, t, fee);
    }

    /// @dev Step 0: paused (LineControl, or not yet wired: R-POR-11 "launches stay paused until it passes"), deadline;
    ///      step 0b's bound. Returns the launch fee.
    function _open(LaunchParams calldata p) internal view returns (uint256 fee) {
        if (!wired || lineControl.launchesPaused()) revert LaunchesPaused();
        // forge-lint: disable-next-line(block-timestamp) -- a launch deadline: seconds of validator skew are immaterial
        if (block.timestamp > p.deadline) revert LaunchExpired();
        fee = lineControl.launchFee();
        if (fee > p.maxLaunchFee) revert LaunchFeeTooHigh();
    }

    /// @dev Step 1 and step 2 (R-POR-4); predict the four addresses and record the parts, so `isReserved` answers for
    ///      this launch from here on; then step 3, step 5's HookMismatch and step 11's SeedTooExpensive, all before any
    ///      deploy (R-POR-3).
    function _prepare(LaunchParams calldata p, address creator) internal returns (Terms memory t, Ctx memory c) {
        t = _terms(p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        if (t.hash != p.expectedTermsHash) revert TermsChanged(p.expectedTermsHash, t.hash);
        c = _predict(p, creator);
        _validate(p, c, t);
    }

    /// @dev Steps 4-13.
    function _execute(LaunchParams calldata p, Ctx memory c, Terms memory t, uint256 fee) internal returns (address) {
        // Steps 4-7: deploy, exclude, bind.
        _deployAndBind(p, c, t);
        // Steps 7b-8: USD anchoring (R-MCAP-2), the pool, the whole supply single-sided into the locker.
        _openPool(c, t);
        // Step 9: the payout config (R-CR-1); the launcher (or the permit signer) is the creator of record (R-CR-1b).
        IArgusV6CreatorRegistry(_w.creatorRegistry).bind(c.token, p.payout, c.creator);
        // Step 10: the USD-anchored bond and the dividend share (R-MCAP-7, R-HOOK-6).
        IArgusV6TaxHook(c.hook).bindBond(c.tickBond);
        if (IArgusV6TaxHook(c.hook).dividendShareBps() != IArgusV6Escrow(c.escrow).dividendShareBps()) {
            revert SharesNotWired();
        }
        // Steps 11-12: the seed buy, then the optional opening buy.
        _buys(p, c, t);
        // Step 13: the record and `Launched`.
        _record(p, c, t, fee);
        return c.token;
    }

    // ---------------------------------------------------------------- step 1: the quote, step 2: the terms (R-POR-4)
    /// @dev Step 1 (admitted, not revoked, live `decimals()` = the registry's, a price under R-QR-3 unless `isUsd`) and
    ///      the terms hash, with the seed (R-POR-6) at that price.
    function _terms(address quote, uint16 buyTaxBps, uint16 sellTaxBps, uint16[4] memory alloc)
        internal
        view
        returns (Terms memory t)
    {
        IArgusV6QuoteRegistry r = quoteRegistry;
        if (!r.admitted(quote)) revert QuoteNotAdmitted();
        if (r.revoked(quote)) revert QuoteRevoked();
        t.decimals = r.decimals(quote);
        if (IERC20Metadata(quote).decimals() != t.decimals) revert DecimalsMismatch();
        if (r.isUsd(quote)) {
            t.price = 1e18;
        } else {
            bool ok;
            (t.price,, ok) = r.priceUsd(quote);
            if (!ok || t.price == 0) revert PriceUnavailable();
        }
        // R-POR-6: $0.01 x SEED_USD_CENTS of the quote, rounded UP (the launcher pays slightly more, never less than
        // one cent), at least 1 base unit. For a $1 quote this is exactly 10^dec / 100 (0.01 USDC = 10,000).
        t.seed = FullMath.mulDivRoundingUp(SEED_USD_CENTS * 1e16, 10 ** t.decimals, t.price);
        if (t.seed == 0) t.seed = 1;
        t.treasuryBps = lineControl.treasuryBps();
        t.launchFee = lineControl.launchFee();
        t.minCrankRaw = r.minCrankRaw(quote);
        t.hash = keccak256(
            abi.encode(
                PORTAL_VERSION,
                t.treasuryBps,
                t.launchFee,
                quote,
                t.decimals,
                r.priceSourceHash(quote),
                t.minCrankRaw,
                START_MCAP_USD,
                BOND_MCAP_USD,
                r.basketCompositionHash(quote), // 0 for TOKEN (P2b)
                SEED_USD_CENTS,
                buyTaxBps,
                sellTaxBps,
                alloc
            )
        );
    }

    /// @inheritdoc IArgusV6Portal
    function previewTerms(address quote, uint16 buyTaxBps, uint16 sellTaxBps, uint16[4] calldata alloc)
        external
        view
        returns (bytes32 hash, uint256 seedAmountNow, uint16 treasuryBps, uint256 launchFee, uint256 priceUsed)
    {
        Terms memory t = _terms(quote, buyTaxBps, sellTaxBps, alloc);
        return (t.hash, t.seed, t.treasuryBps, t.launchFee, t.price);
    }

    // ---------------------------------------------------------------- predictions (R-FAC-2, R-POR-10)
    function _predict(LaunchParams calldata p, address creator) internal returns (Ctx memory c) {
        PortalWiring storage w = _w;
        c.creator = creator;
        c.token = IArgusV6TokenFactory(w.tokenFactory).predictToken(creator, p.tokenSalt, p.name, p.symbol);
        c.escrow = IArgusV6PartsFactory(w.partsFactory).predictEscrow(creator, p.partsSalt);
        c.locker = IArgusV6PartsFactory(w.partsFactory).predictLocker(creator, p.partsSalt);
        c.hook = IArgusV6HookFactory(w.hookFactory).predictHook(
            p.hookSalt, _hookConfig(c.escrow, c.locker, p.quote, p.buyTaxBps, p.sellTaxBps)
        );
        LaunchRecord storage r = _launches[c.token];
        r.hook = c.hook;
        r.escrow = c.escrow;
        r.locker = c.locker;
    }

    /// @dev The hook's init code arguments (R-FAC-2, R-HOOK-12): fixed before the hook salt is mined.
    function _hookConfig(address escrow, address locker, address quote, uint16 buyTaxBps, uint16 sellTaxBps)
        internal
        view
        returns (TaxHookConfig memory)
    {
        return TaxHookConfig({
            poolManager: address(poolManager),
            portal: address(this),
            escrow: escrow,
            locker: locker,
            positionManager: address(positionManager),
            router: feeRouter,
            laneExecutor: _w.laneExecutor,
            quoteRegistry: address(quoteRegistry),
            quote: quote,
            buyTaxBps: buyTaxBps,
            sellTaxBps: sellTaxBps
        });
    }

    // ---------------------------------------------------------------- step 3 (+ step 5 HookMismatch, step 11 seed bound)
    function _validate(LaunchParams calldata p, Ctx memory c, Terms memory t) internal view {
        // Taxes in [100, 1,000] (R-HOOK-2b: the bounds come only from ArgusV6Fees).
        if (
            p.buyTaxBps < ArgusV6Fees.MIN_FEE_BPS || p.buyTaxBps > ArgusV6Fees.MAX_FEE_BPS
                || p.sellTaxBps < ArgusV6Fees.MIN_FEE_BPS || p.sellTaxBps > ArgusV6Fees.MAX_FEE_BPS
        ) revert TaxOutOfBounds(p.buyTaxBps, p.sellTaxBps);
        // The allocation sums to 10,000 with an exact dividend share. (The lane executor is always wired for funded
        // lanes: `launch` refuses until `wire` has passed, and `wire` refuses a zero executor.)
        uint256 sum;
        for (uint256 i; i < 4; ++i) {
            sum += p.alloc[i];
        }
        if (sum != BPS) revert AllocationSum(sum);
        if (((BPS - t.treasuryBps) * p.alloc[uint8(Lane.DIVIDENDS)]) % BPS != 0) revert DividendShareNotExact();
        // Name and symbol; the symbol is refused only on the exact bytes of an admitted quote's symbol (v2.10).
        if (bytes(p.name).length > MAX_NAME_BYTES) revert NameTooLong();
        if (bytes(p.symbol).length > MAX_SYMBOL_BYTES) revert SymbolTooLong();
        if (quoteRegistry.isQuoteSymbol(keccak256(bytes(p.symbol)))) revert SymbolIsQuoteSymbol();
        // The snipe list: <= 25, no duplicates, nothing reserved.
        uint256 n = p.snipeList.length;
        if (n > MAX_SNIPE) revert SnipeListTooLong(n);
        for (uint256 i; i < n; ++i) {
            address a = p.snipeList[i];
            for (uint256 j; j < i; ++j) {
                if (p.snipeList[j] == a) revert DuplicateSnipe(a);
            }
            if (isReserved(c.token, a)) revert ReservedAddress(a);
        }
        // The payout config (§6.9), with no field of another mode (v2.12).
        _validatePayout(p.payout, c.token);
        // The opening-buy recipient.
        if (p.openingBuyQuote != 0) _checkPayee(c.token, p.openingBuyRecipient);
        // The predicted token, escrow and locker are empty (the factories refuse too, PORTAL-11).
        if (c.token.code.length != 0) revert TokenSaltUsed();
        if (c.escrow.code.length != 0 || c.locker.code.length != 0) revert PartsSaltUsed();
        // Step 5, predicted: the mined hook salt must yield exactly 0x28EC on an empty address (R-HOOK-1).
        if ((uint160(c.hook) & Hooks.ALL_HOOK_MASK) != HOOK_FLAGS || c.hook.code.length != 0) revert HookMismatch();
        // Step 11, known since step 1: the seed is within the launcher's bound (R-POR-6).
        if (t.seed > p.maxSeedQuote) revert SeedTooExpensive();
    }

    /// @dev §6.9 / R-CR-1, checked by the Portal before any deploy (the registry checks again at step 9). v2.12 (P2a
    ///      Q-P2A-7): a field of another mode is refused, so `Launched`'s payout hash equals the hash of `configOf`.
    function _validatePayout(PayoutConfig calldata c, address token) internal view {
        uint256 legs = c.split.length;
        if (c.mode == PayoutMode.WALLET) {
            if (legs != 0 || c.provider != bytes32(0) || c.subject != 0) revert PayoutFieldOfOtherMode();
            _checkPayee(token, c.wallet);
        } else if (c.mode == PayoutMode.SPLIT) {
            if (c.wallet != address(0) || c.provider != bytes32(0) || c.subject != 0) revert PayoutFieldOfOtherMode();
            if (legs < 2 || legs > MAX_SPLIT) revert BadSplitLength(legs);
            uint256 sum;
            for (uint256 i; i < legs; ++i) {
                address a = c.split[i].wallet;
                uint16 bps = c.split[i].bps;
                // casting is safe: i < MAX_SPLIT = 10.
                // forge-lint: disable-next-line(unsafe-typecast)
                if (bps == 0) revert ZeroBps(uint8(i));
                sum += bps;
                for (uint256 j; j < i; ++j) {
                    if (c.split[j].wallet == a) revert DuplicatePayee(a);
                }
                _checkPayee(token, a);
            }
            if (sum != BPS) revert BpsSumNot10000(sum);
        } else {
            if (c.wallet != address(0) || legs != 0) revert PayoutFieldOfOtherMode();
            if (!IArgusV6IdentityClaims(_w.identityClaims).isProvider(c.provider)) {
                revert ProviderNotAllowed(c.provider);
            }
            if (c.subject == 0) revert ZeroSubject();
        }
    }

    function _checkPayee(address token, address a) internal view {
        if (a == address(0)) revert ZeroAddress();
        if (isReserved(token, a)) revert ReservedAddress(a);
    }

    // ---------------------------------------------------------------- steps 4-7
    function _deployAndBind(LaunchParams calldata p, Ctx memory c, Terms memory t) internal {
        PortalWiring storage w = _w;
        // Step 4: the token (1B minted here). Step 5: escrow and locker, then the hook (the factories refuse a target
        // with code; the addresses are the ones predicted and checked above).
        IArgusV6TokenFactory(w.tokenFactory).deployToken(c.creator, p.tokenSalt, p.name, p.symbol);
        IArgusV6PartsFactory(w.partsFactory).deployEscrow(c.creator, p.partsSalt);
        IArgusV6PartsFactory(w.partsFactory).deployLocker(c.creator, p.partsSalt);
        IArgusV6HookFactory(w.hookFactory).deployHook(
            p.hookSalt, _hookConfig(c.escrow, c.locker, p.quote, p.buyTaxBps, p.sellTaxBps)
        );
        // Step 6: exclusions, before any trade, then frozen by `bindHook` (the token itself excludes the Portal, dEaD
        // and its own address at construction: R-TOK-4, v2.19 ESCROW-03).
        IArgusV6Token token = IArgusV6Token(c.token);
        address[10] memory ex = [
            address(poolManager),
            address(positionManager),
            c.escrow,
            c.locker,
            c.hook,
            w.laneExecutor,
            w.lockVault, // the vesting vault's slot since the lane removal (2026-10-10): locked supply earns nothing
            w.takeoverDesk,
            w.identityClaims,
            feeRouter
        ];
        for (uint256 i; i < 10; ++i) {
            token.exclude(ex[i]);
        }
        // Step 7: the token, the snipe list, the escrow (snapshots), and the shares check.
        token.bindHook(c.hook, c.escrow, c.locker, w.lockVault, address(lineControl));
        IArgusV6TaxHook(c.hook).bindSnipeList(p.snipeList);
        IArgusV6Escrow(c.escrow).bind(
            EscrowBinding({
                token: c.token,
                quote: p.quote,
                router: feeRouter,
                laneExecutor: w.laneExecutor,
                creatorRegistry: w.creatorRegistry,
                identityClaims: w.identityClaims,
                treasuryBps: t.treasuryBps,
                alloc: p.alloc,
                minCrankRaw: t.minCrankRaw
            })
        );
        if (IArgusV6Escrow(c.escrow).sharesHash() != keccak256(abi.encode(p.quote, t.treasuryBps, p.alloc))) {
            revert SharesMismatch();
        }
        c.q0 = p.quote < c.token;
        c.key = PoolKey({
            currency0: Currency.wrap(c.q0 ? p.quote : c.token),
            currency1: Currency.wrap(c.q0 ? c.token : p.quote),
            fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
            tickSpacing: TICK_SPACING,
            hooks: IHooks(c.hook)
        });
    }

    // ---------------------------------------------------------------- steps 7b-8
    /// @dev Step 7b (R-MCAP-2): the start tick never opens BELOW `START_MCAP_USD` at the step-1 price; the bond tick is
    ///      at or below `BOND_MCAP_USD` (so "at or past the bond" is never late). Both within one tick-spacing.
    ///      Step 8: initialise the pool at the start tick and mint the whole supply single-sided to the locker through
    ///      the PositionManager (its `msgSender()` is the Portal, which the hook's gate allows, R-HOOK-12); the
    ///      liquidity-rounding dust is swept to dEaD. The locker stores the range (R-LCK-2).
    function _openPool(Ctx memory c, Terms memory t) internal {
        (c.tickStart, c.tickBond) =
            ArgusV6LaunchMath.anchorTicks(START_MCAP_USD, BOND_MCAP_USD, t.price, t.decimals, c.q0);
        (uint160 s0, int24 tl, int24 tu, uint128 liq) = ArgusV6LaunchMath.seedRange(c.q0, c.tickStart);
        poolManager.initialize(c.key, s0);
        if (liq == 0) revert SeedFailed();
        _mintToLocker(c, tl, tu, liq);
        IArgusV6Locker(c.locker).bindPosition(c.positionId, tl, tu);
    }

    /// @dev Step 8: the whole supply to the PositionManager, then MINT_POSITION (owner: the locker), SETTLE from the
    ///      PositionManager's own balance (no approval anywhere), SWEEP the rounding dust to dEaD.
    function _mintToLocker(Ctx memory c, int24 tl, int24 tu, uint128 liq) internal {
        IPositionManager posm = positionManager;
        if (!IERC20(c.token).transfer(address(posm), TOKEN_SUPPLY)) revert SeedFailed();
        Currency tok = Currency.wrap(c.token);
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(c.key, tl, tu, uint256(liq), type(uint128).max, type(uint128).max, c.locker, bytes(""));
        params[1] = abi.encode(tok, ActionConstants.OPEN_DELTA, false);
        params[2] = abi.encode(tok, DEAD);
        c.positionId = posm.nextTokenId();
        posm.modifyLiquidities(
            abi.encode(
                abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE), uint8(Actions.SWEEP)), params
            ),
            block.timestamp
        );
    }

    // ---------------------------------------------------------------- steps 11-12
    function _buys(LaunchParams calldata p, Ctx memory c, Terms memory t) internal {
        // Step 11: the seed buy, SEED (fully exempt), tokens to dEaD (R-POR-6, PORTAL-06).
        uint256 burned = _swap(c, SEED, t.seed, DEAD);
        emit SeedBurned(c.token, t.seed, burned);
        // Step 12: the optional opening buy, OPENING (taxed, surcharge-exempt), one recipient (R-POR-5).
        uint256 q = p.openingBuyQuote;
        if (q == 0) return;
        uint256 out = _swap(c, OPENING, q, p.openingBuyRecipient);
        (, int24 tick,,) = poolManager.getSlot0(c.key.toId());
        if (c.q0 ? tick <= c.tickBond : tick >= c.tickBond) revert BundleCrossedTheBond();
        if (out < p.minTokensOut) revert Slippage();
        emit OpeningBuy(c.token, p.openingBuyRecipient, q, out);
    }

    /// @dev An exact-input buy of `amountIn` quote, paid by `c.payer` (the launcher, or the Portal itself after a permit)
    ///      straight into the PoolManager, tokens to `to`. `sender == portal` with `hookData = tag` (R-POR-7).
    function _swap(Ctx memory c, bytes32 tag, uint256 amountIn, address to) internal returns (uint256) {
        return abi.decode(poolManager.unlock(abi.encode(c.key, c.q0, tag, amountIn, c.payer, to)), (uint256));
    }

    /// @notice PoolManager-only, and only inside `launch` (its reentrancy lock is held).
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager) || !_reentrancyGuardEntered()) revert NotPoolManager();
        (PoolKey memory key, bool q0, bytes32 tag, uint256 amountIn, address payer, address to) =
            abi.decode(data, (PoolKey, bool, bytes32, uint256, address, address));
        BalanceDelta d = poolManager.swap(
            key,
            SwapParams({
                zeroForOne: q0, // a buy pays quote in
                // Delta D1 (I8b): checked. An `amountIn` >= 2^255 (e.g. `openingBuyQuote = 2^256 - 10^21`) would wrap
                // to a positive amount, an exact-OUTPUT buy, and a false `OpeningBuy.quoteIn`; it now reverts.
                amountSpecified: -SafeCast.toInt256(amountIn),
                sqrtPriceLimitX96: q0 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            abi.encode(tag)
        );
        (int128 qd, int128 td) = q0 ? (d.amount0(), d.amount1()) : (d.amount1(), d.amount0());
        Currency quote = q0 ? key.currency0 : key.currency1;
        poolManager.sync(quote);
        // casting is safe: qd <= 0 (the quote is paid in), td >= 0 (the token is paid out).
        // forge-lint: disable-next-line(unsafe-typecast)
        if (!_pull(Currency.unwrap(quote), payer, address(poolManager), uint256(uint128(-qd)))) {
            if (tag == SEED) revert SeedFailed();
            revert OpeningBuyUnpaid();
        }
        poolManager.settle();
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 out = uint256(uint128(td));
        poolManager.take(q0 ? key.currency1 : key.currency0, to, out);
        return abi.encode(out);
    }

    /// @dev ERC-20 `transferFrom` (or `transfer` when `from` is the Portal itself, R-POR-13), tolerating tokens that
    ///      return nothing; false on any failure.
    function _pull(address token, address from, address to, uint256 amount) internal returns (bool) {
        (bool ok, bytes memory ret) = token.call(
            from == address(this)
                ? abi.encodeCall(IERC20.transfer, (to, amount))
                : abi.encodeCall(IERC20.transferFrom, (from, to, amount))
        );
        return ok && token.code.length != 0 && (ret.length == 0 || (ret.length == 32 && abi.decode(ret, (bool))));
    }

    // ---------------------------------------------------------------- step 13
    function _record(LaunchParams calldata p, Ctx memory c, Terms memory t, uint256 fee) internal {
        bytes32 poolId = PoolId.unwrap(c.key.toId());
        LaunchRecord storage r = _launches[c.token];
        r.quote = p.quote;
        r.poolId = poolId;
        r.positionId = c.positionId;
        r.tickStart = c.tickStart;
        r.tickBond = c.tickBond;
        r.tokenIsToken0 = !c.q0;
        _tokens.push(c.token);
        // v2.13 (Q-D10): this launch's parts are reserved for every later launch (the token via `isPortal9Launch`).
        isLaunchPart[c.hook] = true;
        isLaunchPart[c.escrow] = true;
        isLaunchPart[c.locker] = true;

        LaunchedData memory e = LaunchedData({
            poolId: poolId,
            hook: c.hook,
            escrow: c.escrow,
            locker: c.locker,
            positionId: c.positionId,
            payoutMode: p.payout.mode,
            payoutHash: keccak256(abi.encode(p.payout)),
            identityKey: p.payout.mode == PayoutMode.IDENTITY
                ? IArgusV6CreatorRegistry(_w.creatorRegistry).identityKeyOf(c.token)
                : bytes32(0),
            buyTax: p.buyTaxBps,
            sellTax: p.sellTaxBps,
            alloc: p.alloc,
            treasuryBps: t.treasuryBps,
            tickStart: c.tickStart,
            tickBond: c.tickBond,
            quotePriceUsd: t.price,
            launchFee: fee
        });
        // `Launched` (R-POR-9) has 16 non-indexed fields, beyond the legacy pipeline's stack; its data is exactly the
        // ABI encoding of this all-static struct.
        bytes memory data = abi.encode(e);
        bytes32 sig = Launched.selector;
        address token = c.token;
        address creator = c.creator;
        address quote = p.quote;
        assembly ("memory-safe") {
            log4(add(data, 0x20), mload(data), sig, token, creator, quote)
        }
    }

    // ================================================================ views
    /// @inheritdoc IArgusV6Portal
    function isReserved(address token, address addr) public view returns (bool) {
        if (addr == address(0)) return false; // v2.24 (IA1-003): never matches an empty launch record
        if (
            addr == token || addr == DEAD || addr == address(this) || addr == PERMIT2 || addr == universalRouter
                || addr == address(poolManager) || addr == address(positionManager) || addr == address(lineControl)
                || addr == address(quoteRegistry) || addr == feeRouter
        ) return true;
        // This launch's own parts, including the in-flight launch's predicted ones (v2.12).
        LaunchRecord storage r = _launches[token];
        if (addr == r.hook || addr == r.escrow || addr == r.locker) return true;
        // v2.13 (Q-D10): every Portal 9 launch's token, hook, escrow and locker, line-wide.
        if (isLaunchPart[addr] || _launches[addr].poolId != bytes32(0)) return true;
        PortalWiring storage w = _w;
        if (
            addr == w.tokenFactory || addr == w.partsFactory || addr == w.hookFactory || addr == w.laneExecutor
                || addr == w.creatorRegistry || addr == w.takeoverDesk || addr == w.identityClaims
                || addr == w.lockVault || addr == w.basketFactory || addr == w.zap
        ) return true;
        // (v2.5) every registered price reader, kept forever (v2.13 Q-D12), and every basket the BasketFactory ever
        // created, admitted or not (v2.13 Q-D2).
        if (quoteRegistry.isPriceReader(addr)) return true;
        return IArgusV6BasketFactory(w.basketFactory).isBasket(addr);
    }

    /// @inheritdoc IArgusV6Portal
    function predictToken(address creator, bytes32 tokenSalt, string calldata name, string calldata symbol)
        external
        view
        returns (address)
    {
        return IArgusV6TokenFactory(_w.tokenFactory).predictToken(creator, tokenSalt, name, symbol);
    }

    /// @inheritdoc IArgusV6Portal
    function predictEscrow(address creator, bytes32 partsSalt) external view returns (address) {
        return IArgusV6PartsFactory(_w.partsFactory).predictEscrow(creator, partsSalt);
    }


    /// @inheritdoc IArgusV6Portal
    function hookInitCodeHash(address creator, bytes32 partsSalt, address quote, uint16 buyTaxBps, uint16 sellTaxBps)
        external
        view
        returns (bytes32)
    {
        IArgusV6PartsFactory pf = IArgusV6PartsFactory(_w.partsFactory);
        return IArgusV6HookFactory(_w.hookFactory).hookInitCodeHash(
            _hookConfig(
                pf.predictEscrow(creator, partsSalt), pf.predictLocker(creator, partsSalt), quote, buyTaxBps, sellTaxBps
            )
        );
    }


    /// @inheritdoc IArgusV6Portal
    function launches(address token) external view returns (LaunchRecord memory) {
        return _launches[token];
    }

    /// @inheritdoc IArgusV6Portal
    function isPortal9Launch(address token) external view returns (bool) {
        return _launches[token].poolId != bytes32(0);
    }

    /// @inheritdoc IArgusV6Portal
    function launchCount() external view returns (uint256) {
        return _tokens.length;
    }

    /// @inheritdoc IArgusV6Portal
    function tokenAt(uint256 i) external view returns (address) {
        return _tokens[i];
    }

    /// @inheritdoc IArgusV6Portal
    function feeBounds() external pure returns (uint16 minFeeBps, uint16 maxFeeBps) {
        return (ArgusV6Fees.MIN_FEE_BPS, ArgusV6Fees.MAX_FEE_BPS);
    }

}
