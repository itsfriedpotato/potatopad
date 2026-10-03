// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title ArgusV6SwapHandshake - the beforeSwap -> afterSwap record, in transient storage (PRD R-HOOK-1; "as Portal 8")
/// @notice `beforeSwap` records what it decided about a swap (shape, exemption class, surcharge rate, the fee already
///         taken on the specified side, the core amount it expects the pool to fill); `afterSwap` loads it, requires it,
///         and clears it. The record cannot outlive the transaction, which is what transient storage is.
/// @dev A port of Portal 8's `ArgusV5SwapHandshake` (byte-matched baseline) with V6 slots and three more fields, so
///      afterSwap never re-derives the class (R-HOOK-4) or the surcharge (R-HOOK-5) differently from beforeSwap:
///
///        word0: [armed:1][exactInput:1][isBuy:1][fullFeeExempt:1][checkFill:1][portalSwap:1][publicClass:1]
///               ...[snipeBps:14 at bit 152][pips:24 at bit 128][specifiedCoreAmount:128 at bit 0]
///        word1: [specifiedFee:128]
///
///      `store` refuses to overwrite an armed record (a swap re-entering the PoolManager mid-swap meets
///      `PendingSwapExists`); `clear` disarms, so sequential swaps in one transaction each get a fresh record.
library ArgusV6SwapHandshake {
    struct PendingSwap {
        bool exactInput;
        bool isBuy;
        bool fullFeeExempt; // FULL class: no tax, no surcharge, no accrual (R-HOOK-4)
        bool checkFill; // false only for the lane executor (R-HOOK-11, v2.5)
        bool portalSwap; // sender == portal: afterSwap writes the initial reference tick (R-HOOK-8)
        bool publicClass; // the only class that may latch the bond (R-HOOK-7)
        uint16 snipeBps; // the surcharge rate this swap pays (0 when exempt or outside the window)
        uint24 pips;
        uint128 specifiedCoreAmount;
        uint128 specifiedFee;
    }

    /// @dev keccak256("argus.v6.handshake.pending.word0") - 1, and word1.
    bytes32 internal constant SLOT_WORD0 = 0xe4a35e6c1698bbe1261af370206203d425eebe656f321c52f3861f518e2c8450;
    bytes32 internal constant SLOT_WORD1 = 0x77e6f4eac4a1c2602f821e70369f333ccae8c75e541b16cb2f51e1b8fce78685;
    uint256 private constant ARMED = 1 << 255;

    error PendingSwapExists();
    error PendingSwapMissing();

    function store(PendingSwap memory p) internal {
        uint256 w0;
        assembly ("memory-safe") {
            w0 := tload(SLOT_WORD0)
        }
        if (w0 & ARMED != 0) revert PendingSwapExists();
        w0 = ARMED | (p.exactInput ? 1 << 254 : 0) | (p.isBuy ? 1 << 253 : 0) | (p.fullFeeExempt ? 1 << 252 : 0)
            | (p.checkFill ? 1 << 251 : 0) | (p.portalSwap ? 1 << 250 : 0) | (p.publicClass ? 1 << 249 : 0)
            | (uint256(p.snipeBps) << 152) | (uint256(p.pips) << 128) | uint256(p.specifiedCoreAmount);
        uint256 w1 = uint256(p.specifiedFee);
        assembly ("memory-safe") {
            tstore(SLOT_WORD0, w0)
            tstore(SLOT_WORD1, w1)
        }
    }

    function load() internal view returns (PendingSwap memory p) {
        uint256 w0;
        uint256 w1;
        assembly ("memory-safe") {
            w0 := tload(SLOT_WORD0)
            w1 := tload(SLOT_WORD1)
        }
        if (w0 & ARMED == 0) revert PendingSwapMissing();
        p.exactInput = w0 & (1 << 254) != 0;
        p.isBuy = w0 & (1 << 253) != 0;
        p.fullFeeExempt = w0 & (1 << 252) != 0;
        p.checkFill = w0 & (1 << 251) != 0;
        p.portalSwap = w0 & (1 << 250) != 0;
        p.publicClass = w0 & (1 << 249) != 0;
        // casting is safe: each field is masked to its width by the cast itself (14 bits stored in 16; 24; 128).
        // forge-lint: disable-next-line(unsafe-typecast)
        p.snipeBps = uint16((w0 >> 152) & 0x3FFF);
        // forge-lint: disable-next-line(unsafe-typecast)
        p.pips = uint24(w0 >> 128);
        // forge-lint: disable-next-line(unsafe-typecast)
        p.specifiedCoreAmount = uint128(w0);
        // forge-lint: disable-next-line(unsafe-typecast)
        p.specifiedFee = uint128(w1);
    }

    function clear() internal {
        assembly ("memory-safe") {
            tstore(SLOT_WORD0, 0)
            tstore(SLOT_WORD1, 0)
        }
    }
}
