// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {ISignatureTransfer} from "permit2/src/interfaces/ISignatureTransfer.sol";
import {LaunchParams, PermitData, PayoutConfig, PayoutMode, DevLock} from "../types/ArgusV6Types.sol";
import {IArgusV6VestingVault} from "../interfaces/IArgusV6VestingVault.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IArgusV6IdentityClaims} from "../interfaces/IArgusV6IdentityClaims.sol";
import {IArgusV6Portal, PortalWiring} from "../interfaces/IArgusV6Portal.sol";
import {IArgusV6PartsFactory} from "../interfaces/IArgusV6Factories.sol";
import {IArgusV6BasketFactory} from "../interfaces/IArgusV6Baskets.sol";

/// @dev The Portal itself (`address(this)` under DELEGATECALL): the reserved-address oracle (R-POR-8) the payout
///      validation reads back.
interface IPortalReserved {
    function isReserved(address token, address addr) external view returns (bool);
}

/// @dev The CreatorRegistry getter `emitLaunched` reads for an IDENTITY launch (R-POR-9).
interface IRegistryIdentityKey {
    function identityKeyOf(address token) external view returns (bytes32);
}

// R-POR-11 (v2.13 Q-D3): the getters the wiring cross-check reads (moved here with `checkWiring`, R-POR-12 size pass).
// Declared at file level because the contracts that expose them belong to other phases (P2a CreatorRegistry, P2b
// TakeoverDesk, P3 IdentityClaims, P4a lane executor) and their interface files are not the Portal's to edit. The
// names are the ones those contracts already expose.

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

/// @dev R-POR-13: Arc USDC's EIP-3009 entry (FiatTokenV2_2, `version() = "2"`), the `bytes` signature form: an EOA's
///      65-byte signature or an ERC-1271 wallet's. Measured on Arc mainnet (both overloads are deployed).
interface IUsdcReceiveWithAuthorization {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        bytes memory signature
    ) external;
}

/// @title ArgusV6LaunchMath - the Portal's launch arithmetic and permit building, held OUTSIDE its runtime (R-POR-12)
/// @notice §5 step 7b (R-MCAP-2: USD start and bond ticks) and step 8 (the single-sided range holding the whole supply).
///         v2.13 (R-POR-12, Q-D8): also R-POR-13's launch digest and the EIP-3009 / Permit2 call building (`collect`).
/// @dev PUBLIC, NOT INTERNAL, on purpose: an internal library function is inlined into the Portal and saves nothing; a
///      public one is reached by DELEGATECALL from this separately deployed library, which takes the bytes out of the
///      Portal (measured: ~2.4 KB of TickMath / FullMath / sqrt / LiquidityAmounts). The functions are pure: they touch
///      no storage and read neither `msg.sender` nor `address(this)`, so crossing the DELEGATECALL cannot change them.
///      Portal 8 did the same with `ArgusV4Curve`, for the same reason. The library has no owner, no state and no
///      upgrade path; the Portal's bytecode is linked to its (CREATE2-deterministic) address.
///      `launchDigest` and `collect` (R-POR-13) are NOT pure: they run in the Portal's context by DELEGATECALL, so
///      `address(this)` is the Portal (the EIP-3009 `to`, the Permit2 spender and the digest's `portal`) and the calls
///      they make to USDC and Permit2 come from the Portal. They read no storage.
library ArgusV6LaunchMath {
    /// @dev The opening price would land outside v4's representable range.
    error PriceUnavailable();
    /// @dev The Portal's own error (same selector): the launch fee could not be paid on to the FeeRouter.
    error LaunchFeeUnpaid();
    // The Portal's own §10 step 2 wiring errors (same selectors, R-POR-12: `checkWiring` runs here by DELEGATECALL).
    error WiringMismatch(address counterpart);
    error DuplicateWiredAddress(address addr);
    // The Portal's own §5 step 3 payout errors (same selectors, R-POR-12: `validatePayout` runs here by DELEGATECALL).
    error PayoutFieldOfOtherMode();
    error BadSplitLength(uint256 legs);
    error ZeroBps(uint8 leg);
    error BpsSumNot10000(uint256 sum);
    error DuplicatePayee(address payee);
    error ProviderNotAllowed(bytes32 provider);
    error ZeroSubject();
    error ZeroAddress();
    error ReservedAddress(address addr);
    /// @dev §5 step 12: the token refused the Portal's approval or transfer (an `ArgusV6Token` never does).
    error DevLockTransferFailed();

    address internal constant USDC = 0x3600000000000000000000000000000000000000;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    /// @dev R-POR-13 (P1d-2 names): the launch fingerprint's type, the Permit2 witness struct and its type string.
    bytes32 internal constant LAUNCH_TYPEHASH = keccak256(
        "ArgusV6Launch(uint256 chainId,address portal,bytes32 params,address signer,uint256 totalAmount,uint256 deadline)"
    );
    bytes32 internal constant WITNESS_TYPEHASH = keccak256("ArgusV6LaunchWitness(bytes32 launchDigest)");
    string internal constant WITNESS_TYPE_STRING =
        "ArgusV6LaunchWitness witness)ArgusV6LaunchWitness(bytes32 launchDigest)TokenPermissions(address token,uint256 amount)";

    int24 internal constant TICK_SPACING = 200;
    uint256 internal constant TOKEN_SUPPLY = 1e27;
    uint256 internal constant BPS = 10_000;
    uint256 internal constant MAX_SPLIT = 10;

    /// @notice R-MCAP-2: the pool ticks of `startMcapUsd` and `bondMcapUsd` at `priceUsd` (USD per whole quote, 1e18)
    ///         for a quote of `decimals`, snapped to spacing 200. The start never opens BELOW `startMcapUsd` (it rounds
    ///         toward the bond); the bond tick is at or BELOW `bondMcapUsd` (it rounds toward the start), so "at or
    ///         past the bond" is never late. Both are within one tick-spacing of their USD targets.
    /// @param q0 the quote is currency0 (the token's price rises as the pool tick falls).
    function anchorTicks(uint256 startMcapUsd, uint256 bondMcapUsd, uint256 priceUsd, uint8 decimals, bool q0)
        public
        pure
        returns (int24 tickStart, int24 tickBond)
    {
        // T = the floor tick of `quote per token` (raw); the pool tick is T (quote = currency1) or -T (quote = currency0).
        int24 up = _tickOf(startMcapUsd, priceUsd, decimals, true); // >= floor(true tick)
        int24 down = _tickOf(bondMcapUsd, priceUsd, decimals, false); // <= true tick
        if (q0) {
            tickStart = _floorSpacing(-(up + 1));
            tickBond = _ceilSpacing(-down);
        } else {
            tickStart = _ceilSpacing(up + 1);
            tickBond = _floorSpacing(down);
        }
    }

    /// @notice §5 step 8: the single-sided range and liquidity holding the WHOLE supply from the start tick: above the
    ///         price when the token is currency0, below it when the token is currency1.
    function seedRange(bool q0, int24 tickStart)
        public
        pure
        returns (uint160 sqrtStart, int24 tickLower, int24 tickUpper, uint128 liquidity)
    {
        sqrtStart = TickMath.getSqrtPriceAtTick(tickStart);
        if (q0) {
            (tickLower, tickUpper) = (TickMath.minUsableTick(TICK_SPACING), tickStart);
            liquidity = LiquidityAmounts.getLiquidityForAmount1(
                TickMath.getSqrtPriceAtTick(tickLower), sqrtStart, TOKEN_SUPPLY
            );
        } else {
            (tickLower, tickUpper) = (tickStart, TickMath.maxUsableTick(TICK_SPACING));
            liquidity = LiquidityAmounts.getLiquidityForAmount0(
                sqrtStart, TickMath.getSqrtPriceAtTick(tickUpper), TOKEN_SUPPLY
            );
        }
    }

    /// @dev The floor tick of `quote per token` (raw) = mcap * 10^dec / (1e27 * price), from a sqrt price rounded UP
    ///      (`up`: the result is >= the true tick's floor) or DOWN (the result is <= the true tick).
    function _tickOf(uint256 mcap, uint256 price, uint8 dec, bool up) private pure returns (int24) {
        uint256 ratioX128 = up
            ? FullMath.mulDivRoundingUp(mcap * 10 ** dec, 1 << 128, TOKEN_SUPPLY * price)
            : FullMath.mulDiv(mcap * 10 ** dec, 1 << 128, TOKEN_SUPPLY * price);
        uint256 root = Math.sqrt(ratioX128);
        if (up && root * root < ratioX128) ++root;
        uint256 sq = root << 32;
        if (sq < TickMath.MIN_SQRT_PRICE || sq >= TickMath.MAX_SQRT_PRICE) revert PriceUnavailable();
        // casting is safe: MIN_SQRT_PRICE <= sq < MAX_SQRT_PRICE < 2^160, checked above.
        // forge-lint: disable-next-line(unsafe-typecast)
        return TickMath.getTickAtSqrtPrice(uint160(sq));
    }

    function _floorSpacing(int24 t) private pure returns (int24) {
        int24 q = t / TICK_SPACING;
        if (t % TICK_SPACING < 0) --q;
        return q * TICK_SPACING;
    }

    function _ceilSpacing(int24 t) private pure returns (int24) {
        int24 q = t / TICK_SPACING;
        if (t % TICK_SPACING > 0) ++q;
        return q * TICK_SPACING;
    }

    // ================================================================ R-POR-13: the one-signature launch
    /// @notice R-POR-13 for front ends and relayers (a view: call it directly, no DELEGATECALL needed): the launch
    ///         fingerprint `signer` signs for `p` on `portal`, and the amount it covers. `seed` and `fee` are the
    ///         Portal's `previewTerms` seed and launch fee now.
    ///         - `digest = keccak256(abi.encode(LAUNCH_TYPEHASH, block.chainid, portal, keccak256(abi.encode(p)),
    ///           signer, totalAmount, p.deadline))`, over the FULL `LaunchParams`;
    ///         - `totalAmount`: USDC, the exact EIP-3009 `value` (seed + opening buy + launch fee); any other quote, the
    ///           Permit2 permitted amount (`p.maxSeedQuote + p.openingBuyQuote`; the seed moves every block).
    function launchDigest(LaunchParams calldata p, address portal, address signer, uint256 seed, uint256 fee)
        public
        view
        returns (bytes32 digest, uint256 totalAmount)
    {
        LaunchParams memory m = p;
        totalAmount = _permitTotal(m, seed, fee);
        digest = _launchDigest(m, portal, signer, totalAmount);
    }

    /// @notice R-POR-13, run by the Portal (DELEGATECALL, so `address(this)` is the Portal) after §5 steps 0-3, before
    ///         any deploy. `launchCall` is the Portal's own `msg.data` (`launchWithPermit(p, d)`), decoded here so the
    ///         Portal carries no `LaunchParams` encoder; the digest hashes the canonical re-encoding of `p`.
    ///         - USDC: `receiveWithAuthorization(signer -> Portal, total, 0, p.deadline, nonce = launchDigest)`, then the
    ///           launch fee from the Portal to the FeeRouter;
    ///         - other quotes: one Permit2 witness transfer of exactly seed + opening buy to the Portal (the batch form
    ///           adds exactly the fee in USDC, signer -> FeeRouter), witness = `ArgusV6LaunchWitness(launchDigest)`.
    ///         A used, expired or mismatched authorization reverts inside USDC or Permit2; there is no fallback and no
    ///         allowance is read.
    function collect(bytes calldata launchCall, uint256 seed, uint256 fee, address feeRouter) public {
        (LaunchParams memory p, PermitData memory d) = abi.decode(launchCall[4:], (LaunchParams, PermitData));
        uint256 total = _permitTotal(p, seed, fee);
        bytes32 digest = _launchDigest(p, address(this), d.signer, total);
        if (p.quote == USDC) {
            IUsdcReceiveWithAuthorization(USDC).receiveWithAuthorization(
                d.signer, address(this), total, 0, p.deadline, digest, d.signature
            );
            if (fee != 0) {
                (bool ok, bytes memory ret) = USDC.call(abi.encodeWithSignature("transfer(address,uint256)", feeRouter, fee));
                if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert LaunchFeeUnpaid();
            }
            return;
        }
        bytes32 witness = keccak256(abi.encode(WITNESS_TYPEHASH, digest));
        uint256 need = seed + p.openingBuyQuote;
        if (fee == 0) {
            ISignatureTransfer(PERMIT2).permitWitnessTransferFrom(
                ISignatureTransfer.PermitTransferFrom(
                    ISignatureTransfer.TokenPermissions(p.quote, total), d.nonce, p.deadline
                ),
                ISignatureTransfer.SignatureTransferDetails(address(this), need),
                d.signer,
                witness,
                WITNESS_TYPE_STRING,
                d.signature
            );
            return;
        }
        ISignatureTransfer.TokenPermissions[] memory permitted = new ISignatureTransfer.TokenPermissions[](2);
        permitted[0] = ISignatureTransfer.TokenPermissions(p.quote, total);
        permitted[1] = ISignatureTransfer.TokenPermissions(USDC, p.maxLaunchFee);
        ISignatureTransfer.SignatureTransferDetails[] memory details =
            new ISignatureTransfer.SignatureTransferDetails[](2);
        details[0] = ISignatureTransfer.SignatureTransferDetails(address(this), need);
        details[1] = ISignatureTransfer.SignatureTransferDetails(feeRouter, fee);
        ISignatureTransfer(PERMIT2).permitWitnessTransferFrom(
            ISignatureTransfer.PermitBatchTransferFrom(permitted, d.nonce, p.deadline),
            details,
            d.signer,
            witness,
            WITNESS_TYPE_STRING,
            d.signature
        );
    }

    function _permitTotal(LaunchParams memory p, uint256 seed, uint256 fee) private pure returns (uint256) {
        return p.quote == USDC ? seed + p.openingBuyQuote + fee : p.maxSeedQuote + p.openingBuyQuote;
    }

    function _launchDigest(LaunchParams memory p, address portal, address signer, uint256 total)
        private
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(LAUNCH_TYPEHASH, block.chainid, portal, keccak256(abi.encode(p)), signer, total, p.deadline)
        );
    }

    // ================================================================ §5 step 3: the payout config (R-POR-12 size pass)
    /// @notice §6.9 / R-CR-1, checked by the Portal before any deploy (the registry checks again at step 9). v2.12 (P2a
    ///         Q-P2A-7): a field of another mode is refused, so `Launched`'s payout hash equals the hash of `configOf`.
    /// @dev Runs in the Portal's context by DELEGATECALL (R-POR-12), so `address(this)` is the Portal and the reserved
    ///      check is the Portal's own `isReserved` (a view, read back by STATICCALL). Behavior and revert data are the
    ///      Portal's, unchanged; only the bytes moved.
    function validatePayout(PayoutConfig calldata c, address token, address identityClaims) public view {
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
            if (!IArgusV6IdentityClaims(identityClaims).isProvider(c.provider)) {
                revert ProviderNotAllowed(c.provider);
            }
            if (c.subject == 0) revert ZeroSubject();
        }
    }

    function _checkPayee(address token, address a) private view {
        if (a == address(0)) revert ZeroAddress();
        if (IPortalReserved(address(this)).isReserved(token, a)) revert ReservedAddress(a);
    }

    // ================================================================ §10 step 2: the wiring cross-check (R-POR-11)
    /// @notice R-POR-11, run by the Portal (DELEGATECALL, R-POR-12 size pass) inside its one-shot `wire`: every slot
    ///         non-zero, the ten addresses pairwise distinct (Delta D1 I8a), `portal()` on the factories, lane
    ///         executor, CreatorRegistry, TakeoverDesk and IdentityClaims (v2.13 Q-D3; `address(this)` is the Portal
    ///         under DELEGATECALL), the PartsFactory's executor / PoolManager / PositionManager, the
    ///         CreatorRegistry <-> TakeoverDesk <-> IdentityClaims triangle, and the BasketFactory answering
    ///         `isBasket`. Same checks, same order, same revert data as the Portal's own; only the bytes moved.
    function checkWiring(PortalWiring calldata w, address poolManager, address positionManager) public view {
        // v2.13 (Q-D2): the BasketFactory and the Zap are required too (mocks until P2b).
        if (
            w.tokenFactory == address(0) || w.partsFactory == address(0) || w.hookFactory == address(0)
                || w.laneExecutor == address(0) || w.creatorRegistry == address(0) || w.takeoverDesk == address(0)
                || w.identityClaims == address(0) || w.vestingVault == address(0) || w.basketFactory == address(0)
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
            w.vestingVault,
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
        _expect(w.partsFactory, IArgusV6PartsFactory.poolManager.selector, poolManager);
        _expect(w.partsFactory, IArgusV6PartsFactory.positionManager.selector, positionManager);
        // The CreatorRegistry <-> TakeoverDesk <-> IdentityClaims triangle. (Lane removal, 2026-10-10: the executor has
        // no vault, so the former `laneExecutor.lockVault()` cross-check is gone; slot 7, `vestingVault`, is checked
        // non-zero and distinct above, with no identity probe: owner ruling E14, CheckPortal9 pins it off chain.)
        _expect(w.creatorRegistry, IRegistryWiring.takeoverDesk.selector, w.takeoverDesk);
        _expect(w.creatorRegistry, IRegistryWiring.identityClaims.selector, w.identityClaims);
        _expect(w.takeoverDesk, IDeskWiring.registry.selector, w.creatorRegistry);
        // Builder addition: the BasketFactory must ANSWER `isBasket` (every `isReserved` calls it, so a BasketFactory
        // without it would refuse every launch of this immutable Portal). `_expect` sends one zero argument word, so
        // this asks `isBasket(address(0))` and requires `false`.
        _expect(w.basketFactory, IArgusV6BasketFactory.isBasket.selector, address(0));
    }

    /// @dev R-POR-11: `target.sel(0)` must answer exactly one word equal to `want`; anything else (a revert, no code,
    ///      other data) names `target`. One zero argument word is always sent: a getter with no parameter ignores it.
    function _expect(address target, bytes4 sel, address want) private view {
        bool ok;
        assembly ("memory-safe") {
            mstore(0x00, sel)
            mstore(0x04, 0)
            ok := staticcall(gas(), target, 0x00, 0x24, 0x00, 0x20)
            ok := and(ok, and(eq(returndatasize(), 0x20), eq(mload(0x00), shr(96, shl(96, want)))))
        }
        if (!ok) revert WiringMismatch(target);
    }

    // ================================================================ §5 step 13: `Launched` (R-POR-12 size pass)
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
        address launcher; // v2.32 (AF-121): the address key, who actually launched (the creator of record may differ)
    }

    /// @notice R-POR-9, run by the Portal (DELEGATECALL, R-POR-12 size pass), so the log carries the PORTAL's address.
    ///         `Launched` has 17 non-indexed fields (v2.32, AF-121: `launcher` appended), beyond the legacy pipeline's stack; its data is exactly the ABI
    ///         encoding of the all-static `LaunchedData` struct, its topic0 the interface event's selector. Same
    ///         encoding, same topics as the Portal's own emit; only the bytes moved.
    function emitLaunched(
        LaunchParams calldata p,
        address token,
        address creator,
        address launcher,
        address creatorRegistry,
        bytes32 poolId,
        address hook,
        address escrow,
        address locker,
        uint256 positionId,
        uint16 treasuryBps,
        int24 tickStart,
        int24 tickBond,
        uint256 quotePriceUsd,
        uint256 launchFee
    ) public {
        LaunchedData memory e = LaunchedData({
            poolId: poolId,
            hook: hook,
            escrow: escrow,
            locker: locker,
            positionId: positionId,
            payoutMode: p.payout.mode,
            payoutHash: keccak256(abi.encode(p.payout)),
            identityKey: p.payout.mode == PayoutMode.IDENTITY
                ? IRegistryIdentityKey(creatorRegistry).identityKeyOf(token)
                : bytes32(0),
            buyTax: p.buyTaxBps,
            sellTax: p.sellTaxBps,
            alloc: p.alloc,
            treasuryBps: treasuryBps,
            tickStart: tickStart,
            tickBond: tickBond,
            quotePriceUsd: quotePriceUsd,
            launchFee: launchFee,
            launcher: launcher
        });
        bytes memory data = abi.encode(e);
        bytes32 sig = IArgusV6Portal.Launched.selector;
        address quote = p.quote;
        assembly ("memory-safe") {
            log4(add(data, 0x20), mload(data), sig, token, creator, quote)
        }
    }

    // ================================================================ §5 step 12: the dev lock (variant 1c)
    /// @notice Run by the Portal (DELEGATECALL, like `collect`), so the approval, the deposit and the transfer are the
    ///         PORTAL's. `out` is the opening buy's FULL output, already in the Portal and already past the bond and
    ///         `minTokensOut` checks. `locked = out * lockBps / 10,000` (floor) goes into `vault` for `beneficiary`
    ///         (the opening-buy recipient) under the launcher's schedule; `out - locked`, if any, goes to `beneficiary`
    ///         liquid. The approval is exactly `locked` and the vault pulls exactly that, so it ends at 0. Any vault
    ///         refusal (a bad schedule, `locked` below `count`, `locked == 0`) reverts the whole launch.
    function devLock(address token, address vault, uint256 out, address beneficiary, DevLock calldata l) public {
        uint256 locked = out * l.lockBps / 10_000;
        if (!IERC20(token).approve(vault, locked)) revert DevLockTransferFailed();
        IArgusV6VestingVault(vault).lock(token, locked, beneficiary, l.firstUnlockAfter, l.interval, l.count);
        uint256 liquid = out - locked;
        if (liquid != 0 && !IERC20(token).transfer(beneficiary, liquid)) revert DevLockTransferFailed();
    }
}
