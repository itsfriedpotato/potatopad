// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {ISignatureTransfer} from "permit2/src/interfaces/ISignatureTransfer.sol";
import {LaunchParams, PermitData} from "../types/ArgusV6Types.sol";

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
}
