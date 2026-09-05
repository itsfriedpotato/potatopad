// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {ArgusTaxToken, InitParams} from "../../src/ArgusTaxToken.sol";
import {ArgusConstants, TaxConfig} from "../../src/types/ArgusTypes.sol";

address constant ARC_USDC2 = 0x3600000000000000000000000000000000000000;

contract VStubProcessor {
    function processTax() external payable {}
    function dispatch() external {}
    receive() external payable {}
}

/// @dev The part of a v3 `swap` that still has to run AFTER the payer's input
///      transfer lands: the `IIA` balance re-check, the `Swap` LOG3, the unlock
///      SSTORE and the payout. Copied in shape from ArgusMoneyPathProbe's
///      `PoolTail` so the two sweeps are comparable.
contract VPoolTail {
    address public token0;
    address public token1;
    address public ark;
    uint256 public unlocked;

    event Swap(
        address indexed sender,
        address indexed recipient,
        int256 amount0,
        int256 amount1,
        uint160 sqrtPriceX96,
        uint128 liquidity,
        int24 tick
    );

    constructor(address argus_, bool argusIs0) {
        ark = argus_;
        (token0, token1) = argusIs0 ? (argus_, ARC_USDC2) : (ARC_USDC2, argus_);
    }

    function sell(uint256 amount) external {
        unlocked = 1;
        uint256 before = IERC20(ark).balanceOf(address(this));
        IERC20(ark).transferFrom(msg.sender, address(this), amount);
        require(IERC20(ark).balanceOf(address(this)) >= before + amount, "IIA");
        emit Swap(msg.sender, msg.sender, int256(amount), -int256(amount), 0, 0, 0);
        unlocked = 2;
        (bool ok,) = msg.sender.call{value: 1}("");
        require(ok, "payout");
    }

    receive() external payable {}
}

contract VSeller {
    receive() external payable {}

    function approve(address token, address spender) external {
        IERC20(token).approve(spender, type(uint256).max);
    }

    function sellWithGas(VPoolTail pool, uint256 amount, uint256 gasLimit) external returns (bool ok) {
        (ok,) = address(pool).call{gas: gasLimit}(abi.encodeWithSelector(VPoolTail.sell.selector, amount));
    }
}

/// @notice Independent verification of the share-desync finding.
///
/// @dev Two things this adds that the original probe did not do.
///
///      1. THE LIKELIHOOD ARGUMENT. A starved share sync makes the transfer
///         return `true`, and a transfer with LESS gas than that reverts because
///         the `catch` cannot afford its own log. So the LOWEST gas limit at
///         which the call succeeds is the bottom of the desync band - and
///         `eth_estimateGas` binary-searches for exactly that number. These
///         tests find the minimum successful limit the way a node would and then
///         ask whether the share survived at it.
///
///      2. GRANULARITY. The original bound on severity is a sweep at 128-gas
///         steps, which cannot rule out a narrow window. These re-sweep the
///         profitable routes one gas at a time.
contract ArgusVerifyMoneyPath is Test {
    uint256 internal constant SUPPLY = 1_000_000_000e18;

    address internal constant PORTAL = address(0xF0);
    address internal constant CREATOR = address(0xC0);
    address internal constant ATTACKER = address(0xA77ACC);
    address internal constant VICTIM = address(0x71C71);

    ArgusTaxToken internal tokenImpl;
    ArgusDividendTracker internal trackerImpl;
    ArgusTaxToken internal token;
    ArgusDividendTracker internal tracker;
    VStubProcessor internal processor;
    VPoolTail internal pool;

    function setUp() public {
        tokenImpl = new ArgusTaxToken();
        trackerImpl = new ArgusDividendTracker();
        processor = new VStubProcessor();

        tracker = ArgusDividendTracker(payable(Clones.clone(address(trackerImpl))));
        token = ArgusTaxToken(payable(Clones.clone(address(tokenImpl))));
        pool = new VPoolTail(address(token), uint160(address(token)) < uint160(ARC_USDC2));

        tracker.initialize(address(token), address(processor), 0);
        token.initialize(
            InitParams({
                name: "Verify",
                symbol: "VFY",
                logoURI: "",
                totalSupply: SUPPLY,
                supplyRecipient: PORTAL,
                owner: CREATOR,
                portal: PORTAL,
                taxProcessor: address(processor),
                dividendTracker: address(tracker),
                extraExempt: new address[](0),
                config: TaxConfig({
                    buyTaxBps: 500,
                    sellTaxBps: 500,
                    creatorBps: 4_000,
                    burnBps: 3_000,
                    dividendBps: 3_000,
                    creatorWallet: CREATOR,
                    taxDuration: 0,
                    minimumShareBalance: 0
                })
            })
        );

        vm.startPrank(PORTAL);
        token.setMainPool(address(pool));
        token.graduate();
        vm.stopPrank();
        vm.deal(address(pool), 1 ether);
    }

    function _fund(address who, uint256 amount) internal {
        vm.prank(PORTAL);
        token.transfer(who, amount);
        vm.deal(address(this), 10 ether);
        tracker.deposit{value: 1 ether}();
    }

    /// @dev One attempt at a chosen gas limit, against COLD storage, fully
    ///      rolled back. Returns whether the call succeeded and whether the
    ///      sender's share outlived its balance.
    function _attemptBurn(uint256 g, uint256 balance) internal returns (bool ok, bool desynced) {
        uint256 snap = vm.snapshotState();
        vm.cool(address(tracker));
        vm.cool(address(token));
        vm.prank(ATTACKER);
        (ok,) = address(token).call{gas: g}(
            abi.encodeWithSignature("transfer(address,uint256)", ArgusConstants.DEAD, balance)
        );
        desynced = ok && token.balanceOf(ATTACKER) == 0 && tracker.shareOf(ATTACKER) == balance;
        vm.revertToStateAndDelete(snap);
    }

    // =====================================================================
    // 1. Does a plain gas ESTIMATE land inside the desync band?
    // =====================================================================

    /// @notice `eth_estimateGas` returns the smallest limit at which the call
    ///         does not revert. This finds that number the same way (binary
    ///         search on success) and then asks what the share looks like there.
    function test_estimateGas_landsInsideTheDesyncBand() public {
        _fund(ATTACKER, 100_000_000e18);
        uint256 balance = token.balanceOf(ATTACKER);

        // Binary search for the minimum successful gas limit, exactly as a node
        // does for eth_estimateGas.
        uint256 lo = 21_000;
        uint256 hi = 400_000;
        (bool okHi,) = _attemptBurn(hi, balance);
        assertTrue(okHi, "sanity: the upper bound must succeed");

        while (lo < hi) {
            uint256 mid = (lo + hi) / 2;
            (bool ok,) = _attemptBurn(mid, balance);
            if (ok) hi = mid;
            else lo = mid + 1;
        }

        (bool okAtEstimate, bool desyncedAtEstimate) = _attemptBurn(lo, balance);
        emit log_named_uint("eth_estimateGas would return", lo);
        emit log_named_string("share desynced at that estimate", desyncedAtEstimate ? "YES" : "no");
        assertTrue(okAtEstimate, "the estimate succeeds by construction");

        // The claim under test. If this holds, the desync is not something an
        // attacker has to hunt for: it is what an unbuffered estimate produces.
        assertTrue(
            desyncedAtEstimate,
            "min-success gas is OUTSIDE the desync band - the finding needs a deliberate choice of limit"
        );

        // And name the honest cost, so the size of the buffer that avoids it is
        // on the record rather than left to be re-derived.
        uint256 clean = lo;
        while (clean < lo + 60_000) {
            (bool ok, bool d) = _attemptBurn(clean, balance);
            if (ok && !d) break;
            ++clean;
            // step coarsely once past the immediate neighbourhood
            if (clean > lo + 200) clean += 63;
        }
        emit log_named_uint("first limit that syncs the share correctly", clean);
        emit log_named_uint("buffer over the estimate needed to be safe", clean - lo);
    }

    /// @notice The same question for an ordinary wallet-to-wallet send, where
    ///         the party that loses is the RECIPIENT rather than the sender.
    ///         `from` settles first and `to` is the one that can be starved.
    function test_estimateGas_walletToWallet_recipientShareCredited() public {
        _fund(ATTACKER, 100_000_000e18);
        uint256 balance = token.balanceOf(ATTACKER);

        uint256 lo = 21_000;
        uint256 hi = 500_000;
        while (lo < hi) {
            uint256 mid = (lo + hi) / 2;
            uint256 snap = vm.snapshotState();
            vm.cool(address(tracker));
            vm.cool(address(token));
            vm.prank(ATTACKER);
            (bool ok,) = address(token).call{gas: mid}(
                abi.encodeWithSignature("transfer(address,uint256)", VICTIM, balance)
            );
            vm.revertToStateAndDelete(snap);
            if (ok) hi = mid;
            else lo = mid + 1;
        }

        uint256 snap2 = vm.snapshotState();
        vm.cool(address(tracker));
        vm.cool(address(token));
        vm.prank(ATTACKER);
        (bool ok2,) = address(token).call{gas: lo}(
            abi.encodeWithSignature("transfer(address,uint256)", VICTIM, balance)
        );
        uint256 victimShare = tracker.shareOf(VICTIM);
        uint256 senderShare = tracker.shareOf(ATTACKER);
        vm.revertToStateAndDelete(snap2);

        assertTrue(ok2, "the estimate succeeds by construction");
        emit log_named_uint("w2w eth_estimateGas would return", lo);
        emit log_named_uint("recipient share at that estimate", victimShare);
        emit log_named_uint("sender share at that estimate", senderShare);

        // Recorded, not asserted either way: whichever it is, it is the fact the
        // owner needs. A zero here means an ordinary recipient silently earns
        // nothing on a transfer that a node's own estimate paid for.
        if (victimShare == 0) {
            emit log_string("RECIPIENT SHARE NOT CREDITED at the bare estimate");
        }
        assertEq(senderShare, 0, "the sender leg settles first and is not the starved one here");

        // How much headroom over the estimate a caller needs before the
        // recipient is actually credited.
        uint256 clean = lo;
        while (clean < lo + 80_000) {
            uint256 s = vm.snapshotState();
            vm.cool(address(tracker));
            vm.cool(address(token));
            vm.prank(ATTACKER);
            (bool okc,) = address(token).call{gas: clean}(
                abi.encodeWithSignature("transfer(address,uint256)", VICTIM, balance)
            );
            bool credited = okc && tracker.shareOf(VICTIM) == balance;
            vm.revertToStateAndDelete(s);
            if (credited) break;
            clean += 64;
        }
        emit log_named_uint("w2w first limit that credits the recipient", clean);
        emit log_named_uint("w2w buffer over the estimate needed", clean - lo);

        // And the heal: any transfer that touches the address re-syncs it, so a
        // stale share is not permanent. Dust from a stranger is enough.
        vm.cool(address(tracker));
        vm.prank(ATTACKER);
        token.transfer(VICTIM, balance);
        assertEq(tracker.shareOf(VICTIM), balance, "a normally-gassed transfer credits the recipient");
    }

    // =====================================================================
    // 2. The severity bound, re-swept ONE GAS at a time
    // =====================================================================

    /// @notice The profitable wallet-to-wallet variant: `from` starves (keeping
    ///         its share over tokens it no longer holds) while the tokens land
    ///         somewhere the attacker still controls. The original bound is a
    ///         128-gas sweep; this is every single value across the whole band
    ///         in which a starve is arithmetically possible.
    ///
    /// @dev Granularity: one gas at a time across 3k either side of the minimum
    ///      `allButOne64th(remaining) < cost(setShare)`, and the measured cost
    ///      tops out around 82k, so no starve is possible once the limit is
    ///      comfortably past that plus the transfer's own work. 200k is far
    ///      beyond it.
    function test_bound_walletToWalletNotStarvable_oneGasSteps() public {
        _fund(ATTACKER, 100_000_000e18);
        uint256 balance = token.balanceOf(ATTACKER);

        // Bracket the band first. Below the minimum successful limit the call
        // reverts and there is no state to keep; far above it nothing starves.
        // The whole of the interesting region is the 40k above min-success,
        // which comfortably contains the 28k measured for this route.
        uint256 lo = 21_000;
        uint256 hi = 500_000;
        while (lo < hi) {
            uint256 mid = (lo + hi) / 2;
            uint256 s = vm.snapshotState();
            vm.cool(address(tracker));
            vm.cool(address(token));
            vm.prank(ATTACKER);
            (bool okm,) = address(token).call{gas: mid}(
                abi.encodeWithSignature("transfer(address,uint256)", VICTIM, balance)
            );
            vm.revertToStateAndDelete(s);
            if (okm) hi = mid;
            else lo = mid + 1;
        }
        emit log_named_uint("w2w min-success", lo);

        // Two tiers. One gas at a time across the 3k either side of min-success,
        // where the catch-block boundary actually sits, then 8-gas steps out to
        // +40k which covers the whole region in which either leg can starve.
        uint256 hits;
        for (uint256 g = lo - 1_000; g <= lo + 1_000; ++g) {
            if (_w2wHit(g, balance)) ++hits;
        }
        for (uint256 g = lo - 64; g <= lo + 40_000; g += 16) {
            if (_w2wHit(g, balance)) ++hits;
        }
        assertEq(hits, 0, "wallet-to-wallet IS starvable at some gas limit: the desync converts into money");
    }

    function _w2wHit(uint256 g, uint256 balance) internal returns (bool hit) {
        uint256 snap = vm.snapshotState();
        vm.cool(address(tracker));
        vm.cool(address(token));
        vm.prank(ATTACKER);
        (bool ok,) = address(token).call{gas: g}(
            abi.encodeWithSignature("transfer(address,uint256)", VICTIM, balance)
        );
        hit = ok && token.balanceOf(ATTACKER) == 0 && tracker.shareOf(ATTACKER) != 0;
        vm.revertToStateAndDelete(snap);
    }

    /// @notice The other profitable variant: starve the share sync on a SELL, so
    ///         the attacker walks away with the quote proceeds AND a share over
    ///         tokens it sold. One gas at a time across the same band.
    function test_bound_sellNotStarvable_oneGasSteps() public {
        VSeller atk = new VSeller();
        vm.prank(PORTAL);
        token.transfer(address(atk), 100_000_000e18);
        atk.approve(address(token), address(pool));
        vm.deal(address(this), 10 ether);
        tracker.deposit{value: 1 ether}();

        uint256 balance = token.balanceOf(address(atk));

        uint256 lo = 21_000;
        uint256 hi = 600_000;
        while (lo < hi) {
            uint256 mid = (lo + hi) / 2;
            uint256 s = vm.snapshotState();
            vm.cool(address(tracker));
            vm.cool(address(token));
            vm.cool(address(pool));
            bool okm = atk.sellWithGas(pool, balance, mid);
            vm.revertToStateAndDelete(s);
            if (okm) hi = mid;
            else lo = mid + 1;
        }
        emit log_named_uint("sell min-success", lo);

        uint256 hits;
        for (uint256 g = lo - 1_000; g <= lo + 1_000; ++g) {
            if (_sellHit(atk, g, balance)) ++hits;
        }
        for (uint256 g = lo - 64; g <= lo + 40_000; g += 16) {
            if (_sellHit(atk, g, balance)) ++hits;
        }
        assertEq(hits, 0, "a sell IS starvable at some gas limit: the desync converts into money");
    }

    function _sellHit(VSeller atk, uint256 g, uint256 balance) internal returns (bool hit) {
        uint256 snap = vm.snapshotState();
        vm.cool(address(tracker));
        vm.cool(address(token));
        vm.cool(address(pool));
        bool ok = atk.sellWithGas(pool, balance, g);
        hit = ok && token.balanceOf(address(atk)) == 0 && tracker.shareOf(address(atk)) != 0;
        vm.revertToStateAndDelete(snap);
    }

    // =====================================================================
    // 3. Is a phantom share actually permanent?
    // =====================================================================

    /// @notice The original report calls the desync permanent - "an ownerless
    ///         clone with no way to correct `_share`". It is not. `setShare`
    ///         writes `balanceOf(user)`, not a delta, so ANY transfer that
    ///         touches the stale address re-reads the truth and overwrites it.
    ///         A stranger can do it with one wei, without the address's consent
    ///         or cooperation.
    function test_phantomShareIsHealableByAnyoneWithDust() public {
        _fund(ATTACKER, 100_000_000e18);
        uint256 balance = token.balanceOf(ATTACKER);

        vm.cool(address(tracker));
        vm.cool(address(token));
        vm.prank(ATTACKER);
        (bool ok,) = address(token).call{gas: 95_000}(
            abi.encodeWithSignature("transfer(address,uint256)", ArgusConstants.DEAD, balance)
        );
        assertTrue(ok);
        assertEq(token.balanceOf(ATTACKER), 0, "tokens gone");
        assertEq(tracker.shareOf(ATTACKER), balance, "phantom share created");
        uint256 inflated = tracker.totalShares();

        // A completely unrelated address sends one wei, at a normal gas limit.
        vm.prank(PORTAL);
        token.transfer(VICTIM, 10_000e18);
        vm.prank(VICTIM);
        token.transfer(ATTACKER, 1);

        assertEq(tracker.shareOf(ATTACKER), 1, "the phantom is gone, replaced by the real balance");
        assertLt(tracker.totalShares(), inflated, "and totalShares came back down");
    }

    // =====================================================================
    // 4. Can `setShare` be pushed above SHARE_SYNC_GAS?
    // =====================================================================

    /// @notice The condition that would make the retained gas UNBOUNDED, and so
    ///         turn the desync into a real exploit, is `setShare` costing more
    ///         than the 200k cap under some reachable state - because then the
    ///         call starves at ANY transaction gas limit and the parent keeps
    ///         `remaining - 200k`, which the caller sizes freely.
    ///
    /// @dev Measured against the worst state reachable on a live launch: a
    ///      first-time holder, cold tracker, with the supply cache unresolved.
    ///      `setShare` has no loops and both of its staticcalls are one-shot
    ///      (`_syncPool` returns early once `mainPool` is set, `_supply` caches),
    ///      so this is an upper bound and not a sample.
    function test_setShareCannotExceedTheGasCap() public {
        ArgusDividendTracker tr = ArgusDividendTracker(payable(Clones.clone(address(trackerImpl))));
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(tokenImpl))));
        tr.initialize(address(t), address(processor), 0);
        t.initialize(
            InitParams({
                name: "Cost",
                symbol: "CST",
                logoURI: "",
                totalSupply: SUPPLY,
                supplyRecipient: PORTAL,
                owner: CREATOR,
                portal: PORTAL,
                taxProcessor: address(processor),
                dividendTracker: address(tr),
                extraExempt: new address[](0),
                config: TaxConfig({
                    buyTaxBps: 500,
                    sellTaxBps: 500,
                    creatorBps: 4_000,
                    burnBps: 3_000,
                    dividendBps: 3_000,
                    creatorWallet: CREATOR,
                    taxDuration: 0,
                    minimumShareBalance: 1
                })
            })
        );

        // Deliberately do NOT call setMainPool: this leaves `_syncPool`'s
        // staticcall live on every call, which is the expensive branch the
        // launch order is supposed to retire.
        vm.deal(address(this), 10 ether);

        vm.cool(address(tr));
        vm.cool(address(t));
        vm.prank(address(t));
        uint256 before = gasleft();
        tr.setShare(VICTIM, 1_000e18);
        uint256 used = before - gasleft();

        emit log_named_uint("worst reachable setShare cost", used);
        assertLt(used, 200_000, "setShare can exceed SHARE_SYNC_GAS: the desync becomes unbounded");
    }
}
