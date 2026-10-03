// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PoolId} from "v4-core/types/PoolId.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {ArgusV6TaxHook} from "../../src/ArgusV6TaxHook.sol";
import {TaxHookConfig} from "../../src/types/ArgusV6Types.sol";

/// @notice E1e / §0 item 6 measurement harness: the real hook with the reference tick REMOVED from the per-block
///         checkpoint - Portal 8's checkpoint exactly (record the block-opening tick and the block, nothing else). The
///         gas difference between this and `ArgusV6TaxHook` on the same swap is what the reference tick adds (R-HOOK-8).
contract ArgusV6TaxHookNoRef is ArgusV6TaxHook {
    using StateLibrary for IPoolManager;

    constructor(TaxHookConfig memory c) ArgusV6TaxHook(c) {}

    function _checkpoint(bytes32 id) internal override {
        Checkpoint memory c = _cp;
        if (c.tickBlock == block.number) return;
        (, int24 open,,) = poolManager.getSlot0(PoolId.wrap(id));
        _cp = Checkpoint({openTick: open, refTick: c.refTick, tickBlock: uint48(block.number), launchBlock: c.launchBlock});
    }
}

/// @notice Same, with no checkpoint at all (what the whole per-block checkpoint, Portal 8's part included, costs).
contract ArgusV6TaxHookNoCheckpoint is ArgusV6TaxHook {
    constructor(TaxHookConfig memory c) ArgusV6TaxHook(c) {}

    function _checkpoint(bytes32) internal override {}
}
