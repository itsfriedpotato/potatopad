// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {ArgusTaxToken, InitParams} from "../../src/ArgusTaxToken.sol";
import {TaxConfig} from "../../src/types/ArgusTypes.sol";

address constant ARC_USDC = 0x3600000000000000000000000000000000000000;
address constant DEAD = 0x000000000000000000000000000000000000dEaD;

contract HarnessPool {
    address public token0;
    address public token1;

    constructor(address ark, bool argusIs0) {
        (token0, token1) = argusIs0 ? (ark, ARC_USDC) : (ARC_USDC, ark);
    }
}

contract HarnessProcessor {
    function processTax() external payable {}
    function dispatch() external {}
    receive() external payable {}
}

/// @dev A fresh, non-exempt holder per sweep iteration.
contract Holder {
    function fire(address token, uint256 g, uint256 amount) external returns (bool ok) {
        (ok,) = token.call{gas: g}(abi.encodeWithSignature("transfer(address,uint256)", DEAD, amount));
    }
}

/// @notice Runs the REAL {ArgusTaxToken} and {ArgusDividendTracker} through the
///         share-desync sweep inside ONE call, so the whole thing can be
///         executed against Arc mainnet with `eth_call` and a code override.
///
/// @dev The Foundry reproduction of this desync and a first-principles EIP-150
///      model disagree about whether it should be possible at `setShare`'s real
///      cost. A structural replica reproduces it on Arc, but at a higher child
///      cost than the real `setShare`. This settles it with the production
///      bytecode on the production client: a "hit" is a gas limit at which
///      `transfer` SUCCEEDED, the holder's balance went to zero, and the
///      tracker still reports a non-zero share for them.
contract ArcDesyncHarness {
    uint256 internal constant SUPPLY = 1_000_000_000e18;
    uint256 internal constant GRANT = 1_000_000e18;

    address public tokenImpl;
    address public trackerImpl;

    function _build() internal returns (ArgusTaxToken t, ArgusDividendTracker tr) {
        if (tokenImpl == address(0)) {
            tokenImpl = address(new ArgusTaxToken());
            trackerImpl = address(new ArgusDividendTracker());
        }
        tr = ArgusDividendTracker(payable(Clones.clone(trackerImpl)));
        t = ArgusTaxToken(payable(Clones.clone(tokenImpl)));
        address proc = address(new HarnessProcessor());
        HarnessPool p = new HarnessPool(address(t), uint160(address(t)) < uint160(ARC_USDC));

        tr.initialize(address(t), proc, 0);
        t.initialize(
            InitParams({
                name: "H",
                symbol: "H",
                logoURI: "",
                totalSupply: SUPPLY,
                supplyRecipient: address(this),
                owner: address(this),
                portal: address(this),
                taxProcessor: proc,
                dividendTracker: address(tr),
                extraExempt: new address[](0),
                config: TaxConfig({
                    buyTaxBps: 500,
                    sellTaxBps: 500,
                    creatorBps: 4_000,
                    burnBps: 3_000,
                    dividendBps: 3_000,
                    creatorWallet: address(this),
                    taxDuration: 0,
                    minimumShareBalance: 0
                })
            })
        );
        t.setMainPool(address(p));
        t.graduate();
    }

    /// @return hits gas limits at which the transfer completed with a stale share
    /// @return firstHit lowest such gas limit
    /// @return lastHit highest such gas limit
    /// @return attempts how many gas limits were tried
    /// @return setupsOk POSITIVE CONTROL: iterations where the holder's share was
    ///         correctly established before the attempt. A zero here means the
    ///         sweep never ran and `hits == 0` proves nothing.
    /// @return cleanTransfers POSITIVE CONTROL: iterations where the transfer
    ///         completed AND the share was correctly zeroed, i.e. the normal
    ///         outcome. A zero here means no transfer ever completed.
    function sweep(uint256 lo, uint256 hi, uint256 step)
        external
        returns (
            uint256 hits,
            uint256 firstHit,
            uint256 lastHit,
            uint256 attempts,
            uint256 setupsOk,
            uint256 cleanTransfers
        )
    {
        (ArgusTaxToken t, ArgusDividendTracker tr) = _build();

        for (uint256 g = lo; g <= hi; g += step) {
            ++attempts;
            Holder h = new Holder();
            t.transfer(address(h), GRANT); // establishes the holder's share
            if (tr.shareOf(address(h)) != GRANT) continue; // setup failed, skip
            // A deposit AFTER the share exists is what makes the later settle
            // do real work: without it `debt == accPerShareX128 == 0` and
            // `_settle` returns immediately, which is not the path an attacker
            // would be starving.
            tr.deposit{value: 1e9}();
            ++setupsOk;

            bool ok = h.fire(address(t), g, GRANT);
            if (!ok || t.balanceOf(address(h)) != 0) continue;

            if (tr.shareOf(address(h)) != 0) {
                ++hits;
                if (firstHit == 0) firstHit = g;
                lastHit = g;
            } else {
                ++cleanTransfers;
            }
        }
    }

    /// @notice The unstarved in-situ cost of the tracker's `setShare` on the
    ///         path the sweep starves, measured through the same clone pair the
    ///         sweep uses.
    /// @notice The unstarved cost of the whole `transfer`, on exactly the path
    ///         the sweep starves. The desync window, if any, sits just under it.
    function transferCost() external returns (uint256 spent, uint256 pendingAfter) {
        (ArgusTaxToken t, ArgusDividendTracker tr) = _build();
        Holder h = new Holder();
        t.transfer(address(h), GRANT);
        tr.deposit{value: 1e9}();

        uint256 g = gasleft();
        h.fire(address(t), 5_000_000, GRANT);
        spent = g - gasleft();
        pendingAfter = tr.pending(address(h));
    }
}
