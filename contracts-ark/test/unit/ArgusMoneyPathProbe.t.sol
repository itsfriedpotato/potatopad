// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {ArgusFeeLocker} from "../../src/ArgusFeeLocker.sol";
import {ArgusTaxToken, InitParams} from "../../src/ArgusTaxToken.sol";
import {INonfungiblePositionManager} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusConstants, TaxConfig} from "../../src/types/ArgusTypes.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

address constant ARC_USDC = 0x3600000000000000000000000000000000000000;

/*//////////////////////////////////////////////////////////////////////////
                                  MOCKS
//////////////////////////////////////////////////////////////////////////*/

contract StubProcessor {
    function processTax() external payable {}
    function dispatch() external {}
    receive() external payable {}
}

/// @notice A pool shaped like the part of Uniswap v3 `swap` that runs AFTER the
///         payer's input transfer lands.
///
/// @dev The token's SELL branch is chosen by address (`to == mainPool`), not by
///      anything the pool does, so the transfer is faithful without any swap
///      maths. What has to be faithful is the GAS the pool still needs after
///      `uniswapV3SwapCallback` returns, because that is the budget an attacker
///      starving the share hook must leave behind. v3 does, in order:
///      `balance0()` for the `IIA` payment check, the `Swap` event (LOG3 with
///      160 bytes of data), `slot0.unlocked = true`, and the payout. That is
///      modelled here and nothing else, so this is the FLOOR of the real cost.
contract PoolTail {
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
        (token0, token1) = argusIs0 ? (argus_, ARC_USDC) : (ARC_USDC, argus_);
    }

    function sell(uint256 amount) external {
        unlocked = 1;
        uint256 before = IERC20(ark).balanceOf(address(this));

        IERC20(ark).transferFrom(msg.sender, address(this), amount);

        // -- the tail v3 still owes after the callback returns --
        require(IERC20(ark).balanceOf(address(this)) >= before + amount, "IIA");
        emit Swap(msg.sender, msg.sender, int256(amount), -int256(amount), 0, 0, 0);
        unlocked = 2;
        (bool ok,) = msg.sender.call{value: 1}("");
        require(ok, "payout");
    }

    receive() external payable {}
}

/// @dev A wallet the attacker controls, so a sell can be driven at a chosen gas
///      limit from inside a transaction.
contract Seller {
    receive() external payable {}

    function approve(address token, address spender) external {
        IERC20(token).approve(spender, type(uint256).max);
    }

    function sellWithGas(PoolTail pool, uint256 amount, uint256 gasLimit) external returns (bool ok) {
        (ok,) = address(pool).call{gas: gasLimit}(abi.encodeWithSelector(PoolTail.sell.selector, amount));
    }
}

interface ISwapCallback {
    function uniswapV3SwapCallback(int256, int256, bytes calldata) external;
}

/// @notice Enough of a v3 pool for {ArgusTaxToken-swapBack} to run end to end:
///         real constant-liquidity exact-input math, the payout-then-callback
///         ordering, and the `IIA` balance re-check that makes a skimming token
///         revert. Only the token-selling direction is used.
contract SwapPool {
    uint256 private constant Q96 = 1 << 96;

    address public immutable token0;
    address public immutable token1;
    address public immutable ark;
    uint24 public constant fee = 10_000;

    uint160 public sqrtPriceX96;
    uint128 public liquidity;
    bool private _locked;

    constructor(address argus_, bool argusIs0, uint160 sqrtPriceX96_, uint128 liquidity_) {
        ark = argus_;
        (token0, token1) = argusIs0 ? (argus_, ARC_USDC) : (ARC_USDC, argus_);
        sqrtPriceX96 = sqrtPriceX96_;
        liquidity = liquidity_;
    }

    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {
        return (sqrtPriceX96, 0, 0, 0, 0, 0, !_locked);
    }

    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1)
    {
        require(!_locked, "LOK");
        require(amountSpecified > 0, "exactIn only");
        _locked = true;

        uint256 amountIn = uint256(amountSpecified);
        uint256 amountOut = _out(amountIn, zeroForOne);
        (amount0, amount1) =
            zeroForOne ? (int256(amountIn), -int256(amountOut)) : (-int256(amountOut), int256(amountIn));

        // The token is always the input leg here, so the payout is native.
        (bool paid,) = payable(recipient).call{value: amountOut * ArgusUnits.SCALE}("");
        require(paid, "payout");

        uint256 before = IERC20(ark).balanceOf(address(this));
        ISwapCallback(msg.sender).uniswapV3SwapCallback(amount0, amount1, data);
        require(IERC20(ark).balanceOf(address(this)) >= before + amountIn, "IIA");

        _locked = false;
    }

    /// @dev Uniswap's exact-input formula for one constant-liquidity range.
    function _out(uint256 amountIn, bool zeroForOne) private returns (uint256 amountOut) {
        uint256 netIn = (amountIn * (1e6 - fee)) / 1e6;
        uint256 numerator1 = uint256(liquidity) << 96;
        uint160 sqrtP = sqrtPriceX96;
        uint160 sqrtQ;
        if (zeroForOne) {
            sqrtQ = uint160(Math.mulDiv(numerator1, sqrtP, numerator1 + netIn * sqrtP));
            amountOut = Math.mulDiv(liquidity, sqrtP - sqrtQ, Q96);
        } else {
            sqrtQ = sqrtP + uint160(Math.mulDiv(netIn, Q96, liquidity));
            amountOut = Math.mulDiv(numerator1, sqrtQ - sqrtP, sqrtQ) / sqrtP;
        }
        sqrtPriceX96 = sqrtQ;
    }

    receive() external payable {}
}

/// @notice A processor whose `dispatch()` costs what a real one costs. The real
///         `dispatch` pushes to two wallets, deposits to the tracker, and swaps
///         the burn bucket through the pool; `burnGas` stands in for all of it.
contract HeavyProcessor {
    uint256 public dispatchCalls;
    uint256 public receivedNative18;
    uint256 public burnGas = 120_000;
    uint256 private _round;

    function setBurnGas(uint256 g) external {
        burnGas = g;
    }

    function processTax() external payable {
        receivedNative18 += msg.value;
    }

    function dispatch() external {
        uint256 start = gasleft();
        uint256 slot = 5_000 + _round * 1_000_000;
        while (start - gasleft() < burnGas) {
            assembly {
                sstore(slot, 1)
            }
            unchecked {
                ++slot;
            }
        }
        unchecked {
            ++_round;
        }
        ++dispatchCalls;
    }

    receive() external payable {}
}

/// @dev Position manager, only as much of it as {ArgusFeeLocker} touches.
contract MiniNpm {
    address public token0;
    address public token1;
    uint128 public owed0;
    uint128 public owed1;
    mapping(uint256 => address) internal _owner;

    function setPair(address t0, address t1) external {
        token0 = t0;
        token1 = t1;
    }

    function mintTo(address to, uint256 id) external {
        _owner[id] = to;
    }

    function setOwed(uint128 a0, uint128 a1) external {
        owed0 = a0;
        owed1 = a1;
    }

    function ownerOf(uint256 id) external view returns (address) {
        return _owner[id];
    }

    function positions(uint256)
        external
        view
        returns (uint96, address, address, address, uint24, int24, int24, uint128, uint256, uint256, uint128, uint128)
    {
        return (0, address(0), token0, token1, 10_000, int24(-887200), int24(887200), 1e18, 0, 0, owed0, owed1);
    }

    function collect(INonfungiblePositionManager.CollectParams calldata p)
        external
        payable
        returns (uint256 amount0, uint256 amount1)
    {
        (amount0, amount1) = (owed0, owed1);
        owed0 = 0;
        owed1 = 0;
        // The quote leg is native on Arc; only that leg is exercised here.
        uint256 quote = token0 == ARC_USDC ? amount0 : amount1;
        if (quote != 0) {
            (bool ok,) = p.recipient.call{value: ArgusUnits.toNative18(quote)}("");
            require(ok, "npm payout");
        }
    }

    receive() external payable {}
}

contract MiniPool {
    address public token0;
    address public token1;
    uint24 public constant fee = 10_000;

    function setPair(address t0, address t1) external {
        token0 = t0;
        token1 = t1;
    }
}

contract NoopToken {
    function balanceOf(address) external pure returns (uint256) {
        return 0;
    }
}

/// @notice Stands in for an address Arc's NODE-level blocklist has caught: it
///         can still sign and still call, it simply cannot receive native. No
///         fork reproduces the real rule, so this reverts on receive, which is
///         what the rule looks like from inside the EVM.
contract Blocklisted {
    error Blocked();

    receive() external payable {
        revert Blocked();
    }

    function claimFrom(address locker) external returns (uint256) {
        return ArgusFeeLocker(payable(locker)).claim();
    }
}

/*//////////////////////////////////////////////////////////////////////////
                                  TESTS
//////////////////////////////////////////////////////////////////////////*/

/// @notice Adversarial probe of two money paths. Neither test asserts a
///         behaviour anyone designed; both assert what the code actually does.
contract ArgusMoneyPathProbe is Test {
    uint256 internal constant SUPPLY = 1_000_000_000e18;

    /// @dev 63 * 1125. EIP-150 leaves the parent 1/64 of what it forwarded, and
    ///      the `catch` still has to emit `ShareSyncFailed` (a LOG2 with one
    ///      indexed argument and no data, 1125 gas). Below this figure a
    ///      swallowed out-of-gas cannot be engineered from a caller's gas limit
    ///      at all - the catch block runs out too and the whole call reverts.
    uint256 internal constant BAND_FLOOR = 70_875;

    address internal constant PORTAL = address(0xF0);
    address internal constant CREATOR = address(0xC0);
    address internal constant TREASURY = address(0x7EA);
    address internal constant ATTACKER = address(0xA77ACC);
    address internal constant VICTIM = address(0x71C71);

    ArgusTaxToken internal tokenImpl;
    ArgusDividendTracker internal trackerImpl;

    ArgusTaxToken internal token;
    ArgusDividendTracker internal tracker;
    StubProcessor internal processor;
    PoolTail internal pool;

    function setUp() public {
        tokenImpl = new ArgusTaxToken();
        trackerImpl = new ArgusDividendTracker();
        processor = new StubProcessor();
        (token, tracker, pool) = _launch(0);

        // The Portal's launch order fires `syncPool()` on the tracker, which
        // retires the expensive lazy pool-discovery branch before any trade can
        // land on it. Everything below leans on that, so assert it.
        assertEq(tracker.mainPool(), address(pool), "pool discovery should be retired at launch");
    }

    // ---------------------------------------------------------------- harness --

    function _launch(uint96 minimumShareBalance)
        internal
        returns (ArgusTaxToken t, ArgusDividendTracker tr, PoolTail p)
    {
        tr = ArgusDividendTracker(payable(Clones.clone(address(trackerImpl))));
        t = ArgusTaxToken(payable(Clones.clone(address(tokenImpl))));
        p = new PoolTail(address(t), uint160(address(t)) < uint160(ARC_USDC));

        tr.initialize(address(t), address(processor), minimumShareBalance);
        t.initialize(
            InitParams({
                name: "Probe",
                symbol: "PRB",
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
                    minimumShareBalance: minimumShareBalance
                })
            })
        );

        vm.startPrank(PORTAL);
        t.setMainPool(address(p));
        t.graduate();
        vm.stopPrank();
        vm.deal(address(p), 1 ether);
    }

    function _measureSetShare(ArgusDividendTracker tr, address t, address user, uint256 balance)
        internal
        returns (uint256 used)
    {
        // Cold, the way a fresh transaction finds it. Warm slots understate the
        // cost by roughly 4x and bias the whole analysis the wrong way.
        vm.cool(address(tr));
        vm.prank(t);
        uint256 before = gasleft();
        tr.setShare(user, balance);
        used = before - gasleft();
    }

    // =====================================================================
    // 1. The swallowed-out-of-gas share desync
    // =====================================================================

    /// @notice `_share` and `balanceOf` can be driven apart by a CALLER-CHOSEN
    ///         gas limit, today, at the current `SHARE_SYNC_GAS` of 200k.
    ///
    /// @dev Both the README ("if a FUTURE `setShare` grows past the cap") and
    ///      {ArgusTaxToken}'s own comment ("UNDERSIZING this is SILENT and
    ///      permanent") attribute this failure mode to the constant being too
    ///      small. It is not the constant. `gas:` is a CEILING, so the child
    ///      also gets starved whenever the caller sizes the transaction so that
    ///      63/64 of what remains falls under `setShare`'s real cost - and no
    ///      value of `SHARE_SYNC_GAS` changes that.
    ///
    ///      revm halts the child with `ReentrancySentryOOG`, EIP-1706's rule
    ///      that an SSTORE may not execute with 2300 gas or less remaining.
    ///      That is a consensus rule on every post-Istanbul chain, not a
    ///      Foundry artifact.
    function test_shareDesync_isReachableFromAChosenGasLimit() public {
        vm.prank(PORTAL);
        token.transfer(ATTACKER, 100_000_000e18);
        vm.deal(address(this), 10 ether);
        tracker.deposit{value: 1 ether}();

        uint256 balance = token.balanceOf(ATTACKER);
        assertEq(tracker.shareOf(ATTACKER), balance, "precondition: share tracks balance");

        vm.cool(address(tracker));
        vm.cool(address(token));
        vm.prank(ATTACKER);
        (bool ok,) = address(token).call{gas: 100_000}(
            abi.encodeWithSignature("transfer(address,uint256)", ArgusConstants.DEAD, balance)
        );

        assertTrue(ok, "the transfer itself succeeded");
        assertEq(token.balanceOf(ATTACKER), 0, "the tokens are gone");
        assertEq(tracker.shareOf(ATTACKER), balance, "the share survived the disposal");
        assertGt(tracker.withdrawableDividendOf(ATTACKER), 0, "and is still earning on tokens it does not hold");
    }

    /// @notice How wide the window is, and WHAT IT DEPENDS ON. Cold tracker
    ///         storage is the load-bearing condition, which is also the
    ///         condition of every real user transaction: nothing in a normal
    ///         transfer has touched the tracker's slots before the share hook
    ///         runs. The warm-slot control below finds nothing, and the Arc
    ///         cross-check in `ArcDesyncHarness.t.sol` is warm for the same
    ///         reason - one `eth_call` cannot un-warm storage it just wrote -
    ///         which is why that harness reports zero on BOTH clients and is
    ///         evidence of client agreement rather than of absence.
    function test_shareDesync_windowIsWide() public {
        vm.prank(PORTAL);
        token.transfer(ATTACKER, 100_000_000e18);
        vm.deal(address(this), 10 ether);
        tracker.deposit{value: 1 ether}();
        uint256 balance = token.balanceOf(ATTACKER);

        uint256 lo;
        uint256 hi;
        for (uint256 g = 70_000; g <= 140_000; g += 256) {
            uint256 snap = vm.snapshotState();
            vm.cool(address(tracker));
            vm.cool(address(token));

            vm.prank(ATTACKER);
            (bool ok,) = address(token).call{gas: g}(
                abi.encodeWithSignature("transfer(address,uint256)", ArgusConstants.DEAD, balance)
            );
            bool hit = ok && token.balanceOf(ATTACKER) == 0 && tracker.shareOf(ATTACKER) != 0;
            vm.revertToState(snap);

            if (hit) {
                if (lo == 0) lo = g;
                hi = g;
            }
        }

        emit log_named_uint("desync window low", lo);
        emit log_named_uint("desync window high", hi);
        assertGt(hi - lo, 5_000, "window is wide enough to find by search");
    }

    /// @notice IS THE WINDOW AN ARTIFACT OF `vm.cool`? Same sweep, same
    ///         contracts, only difference: the tracker's slots are left WARM.
    function test_shareDesync_windowWithoutCooling() public {
        vm.prank(PORTAL);
        token.transfer(ATTACKER, 100_000_000e18);
        vm.deal(address(this), 10 ether);
        tracker.deposit{value: 1 ether}();
        uint256 balance = token.balanceOf(ATTACKER);

        uint256 hits;
        for (uint256 g = 40_000; g <= 200_000; g += 128) {
            uint256 snap = vm.snapshotState();
            vm.prank(ATTACKER);
            (bool ok,) = address(token).call{gas: g}(
                abi.encodeWithSignature("transfer(address,uint256)", ArgusConstants.DEAD, balance)
            );
            bool hit = ok && token.balanceOf(ATTACKER) == 0 && tracker.shareOf(ATTACKER) != 0;
            vm.revertToState(snap);
            if (hit) ++hits;
        }
        emit log_named_uint("hits with WARM slots", hits);
    }

    /// @notice THE BOUND ON SEVERITY, and the reason this is a broken invariant
    ///         rather than a theft. A SELL cannot be starved: the pool still
    ///         needs its tail after the transfer, and EIP-150 leaves the parent
    ///         only 1/64 of what the starved child was given, which is nowhere
    ///         near enough. So every disposal route that survives the starve
    ///         DESTROYS the tokens, and keeping a share over destroyed tokens is
    ///         strictly worse for the attacker than simply holding them.
    function test_shareDesync_cannotBeStarvedOnASell() public {
        Seller atk = new Seller();
        vm.prank(PORTAL);
        token.transfer(address(atk), 100_000_000e18);
        atk.approve(address(token), address(pool));

        vm.deal(address(this), 10 ether);
        tracker.deposit{value: 1 ether}();

        uint256 balance = token.balanceOf(address(atk));
        uint256 hits;
        for (uint256 g = 40_000; g <= 300_000; g += 128) {
            uint256 snap = vm.snapshotState();
            vm.cool(address(tracker));
            vm.cool(address(token));
            vm.cool(address(pool));

            bool ok = atk.sellWithGas(pool, balance, g);
            if (ok && token.balanceOf(address(atk)) == 0 && tracker.shareOf(address(atk)) != 0) ++hits;
            vm.revertToState(snap);
        }
        assertEq(hits, 0, "a sell can be starved: the desync would convert into money");
    }

    /// @notice And not wallet-to-wallet either, which is the other way an
    ///         attacker could keep the value. Two `_trySetShare` calls: the gas
    ///         retained after the first starve cannot cover a second catch-log
    ///         plus the second call's own starve.
    function test_shareDesync_cannotBeStarvedWalletToWallet() public {
        vm.prank(PORTAL);
        token.transfer(ATTACKER, 100_000_000e18);
        vm.deal(address(this), 10 ether);
        tracker.deposit{value: 1 ether}();

        uint256 balance = token.balanceOf(ATTACKER);
        uint256 hits;
        for (uint256 g = 40_000; g <= 300_000; g += 128) {
            uint256 snap = vm.snapshotState();
            vm.cool(address(tracker));
            vm.cool(address(token));

            vm.prank(ATTACKER);
            (bool ok,) = address(token).call{gas: g}(
                abi.encodeWithSignature("transfer(address,uint256)", VICTIM, balance)
            );
            if (ok && tracker.shareOf(ATTACKER) != 0) ++hits;
            vm.revertToState(snap);
        }
        assertEq(hits, 0, "wallet-to-wallet is starvable: the desync would convert into money");
    }

    /// @notice Solvency is untouched by any of the above. `setShare` skips its
    ///         whole body or none of it, so `totalShares` stays the exact sum of
    ///         `_share` even when `_share` has stopped tracking `balanceOf`.
    function test_shareDesync_doesNotBreakTrackerSolvency() public {
        vm.prank(PORTAL);
        token.transfer(ATTACKER, 100_000_000e18);
        vm.deal(address(this), 10 ether);
        tracker.deposit{value: 1 ether}();
        uint256 balance = token.balanceOf(ATTACKER);

        vm.cool(address(tracker));
        vm.cool(address(token));
        vm.prank(ATTACKER);
        (bool ok,) = address(token).call{gas: 100_000}(
            abi.encodeWithSignature("transfer(address,uint256)", ArgusConstants.DEAD, balance)
        );
        assertTrue(ok);
        assertEq(tracker.shareOf(ATTACKER), tracker.totalShares(), "denominator still equals the shares");
        assertLe(
            tracker.withdrawableDividendOf(ATTACKER),
            address(tracker).balance,
            "tracker still holds what it owes"
        );
    }

    // ------------------------------- what setShare actually costs ------------

    /// @notice The path an attacker would need to starve to keep a share for
    ///         tokens they still hold, built as expensive as it can be:
    ///         `_debtX128` and `pending` both still zero, so both take the
    ///         22,100 virgin SSTORE rather than the 5,000 update.
    function test_setShareCost_phantomSharePathWorstCase() public {
        vm.prank(PORTAL);
        token.transfer(ATTACKER, 100_000_000e18);
        assertEq(tracker.rewardDebtX128Of(ATTACKER), 0);
        assertEq(tracker.pending(ATTACKER), 0);

        vm.deal(address(this), 10 ether);
        tracker.deposit{value: 1 ether}();

        uint256 used = _measureSetShare(tracker, address(token), ATTACKER, 0);
        emit log_named_uint("setShare: aged holder -> zero, virgin SSTOREs", used);
        assertLt(used, 200_000, "still inside SHARE_SYNC_GAS");
    }

    function test_setShareCost_firstTimeHolder() public {
        uint256 used = _measureSetShare(tracker, address(token), VICTIM, 5_000_000e18);
        emit log_named_uint("setShare: first-time holder, no dust filter", used);
        assertLt(used, 200_000, "still inside SHARE_SYNC_GAS");
    }

    /// @notice The single most expensive `setShare` a Portal launch can reach:
    ///         a first-time holder on a launch with a dust filter, before
    ///         `totalSupplyCache` is written. Above {BAND_FLOOR}, and one-shot -
    ///         the first call that succeeds caches the supply.
    function test_setShareCost_firstHolderWithSupplyResolve() public {
        (ArgusTaxToken t2, ArgusDividendTracker tr2,) = _launch(uint96(SUPPLY / 1000));
        assertEq(tr2.totalSupplyCache(), 0, "supply not yet resolved");

        uint256 used = _measureSetShare(tr2, address(t2), VICTIM, 5_000_000e18);
        emit log_named_uint("setShare: first holder + supply resolve", used);
        assertGt(used, BAND_FLOOR, "the most expensive reachable path");

        uint256 second = _measureSetShare(tr2, address(t2), ATTACKER, 5_000_000e18);
        emit log_named_uint("setShare: same launch, second holder", second);
        assertLt(second, used, "the expensive branch is one-shot");
    }

    // =====================================================================
    // 2. swapBack's automatic dispatch() is caller-suppressible
    // =====================================================================

    /// @notice {ArgusTaxToken-_swapBack} ends with `try dispatch() {} catch {}`,
    ///         and the comment above it (ArgusTaxToken.sol:484-501) says that
    ///         dispatching there "caps the prize at a single swap-back of
    ///         accrual - about $10 at the trigger - which is not worth anyone's
    ///         float." The whole dividend-sniping argument rests on that cap.
    ///
    /// @dev CHECKED, AND THE CLAIM HOLDS. `try` forwards 63/64 of what remains,
    ///      so on paper the caller decides how much `dispatch()` gets. In
    ///      practice EIP-150 closes it: every gas limit that starves `dispatch`
    ///      leaves the 1/64 remainder too thin to finish `_swapBack`, so the
    ///      whole swap-back reverts and the caller gets nothing rather than the
    ///      bounty plus an undispatched bucket. 284 completed swap-backs across
    ///      the sweep, none with dispatch suppressed.
    function test_swapBack_dispatchCannotBeSuppressedByTheCaller() public {
        (ArgusTaxToken t,, HeavyProcessor proc,) = _launchTradable();

        // Accumulate tax worth well over the $10 trigger.
        vm.prank(PORTAL);
        t.transfer(ATTACKER, 50_000_000e18);
        vm.prank(ATTACKER);
        t.transfer(address(t), 5_000_000e18);

        uint256 suppressed;
        uint256 succeeded;
        for (uint256 g = 250_000; g <= 900_000; g += 2_048) {
            uint256 snap = vm.snapshotState();

            vm.prank(ATTACKER);
            (bool ok,) = address(t).call{gas: g}(abi.encodeWithSignature("swapBack()"));

            if (ok) {
                ++succeeded;
                // The tax really was sold and the proceeds really did reach the
                // processor - this is a completed swap-back, not a no-op.
                if (proc.receivedNative18() > 0 && proc.dispatchCalls() == 0) ++suppressed;
            }
            vm.revertToState(snap);
        }

        emit log_named_uint("swapBacks that completed", succeeded);
        emit log_named_uint("of those, with dispatch suppressed", suppressed);
        assertGt(succeeded, 0, "harness never completed a swap-back");
        assertEq(suppressed, 0, "a caller can complete swapBack while starving its dispatch()");
    }

    function _launchTradable()
        internal
        returns (ArgusTaxToken t, ArgusDividendTracker tr, HeavyProcessor proc, SwapPool p)
    {
        uint256 poolTokens = 800_000_000e18;
        uint256 poolUsdc6 = 80_000e6;

        proc = new HeavyProcessor();
        tr = ArgusDividendTracker(payable(Clones.clone(address(trackerImpl))));
        t = ArgusTaxToken(payable(Clones.clone(address(tokenImpl))));

        bool argusIs0 = uint160(address(t)) < uint160(ARC_USDC);
        (uint256 a1, uint256 a0) = argusIs0 ? (poolUsdc6, poolTokens) : (poolTokens, poolUsdc6);
        p = new SwapPool(
            address(t),
            argusIs0,
            uint160(Math.sqrt(Math.mulDiv(a1, 1 << 192, a0))),
            uint128(Math.sqrt(poolTokens * poolUsdc6))
        );
        vm.deal(address(p), 1_000_000e18);

        tr.initialize(address(t), address(proc), 0);
        t.initialize(
            InitParams({
                name: "Tradable",
                symbol: "TRD",
                logoURI: "",
                totalSupply: SUPPLY,
                supplyRecipient: PORTAL,
                owner: CREATOR,
                portal: PORTAL,
                taxProcessor: address(proc),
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
                    minimumShareBalance: 0
                })
            })
        );

        vm.startPrank(PORTAL);
        t.setMainPool(address(p));
        t.graduate();
        t.transfer(address(p), poolTokens);
        vm.stopPrank();
    }

    // =====================================================================
    // 3. ArgusFeeLocker parks LP fees with no way back out
    // =====================================================================

    /// @notice A blocklisted `creator` (or `treasury`) has its LP fee share
    ///         parked by {ArgusFeeLocker-collect} and can never retrieve it.
    ///
    /// @dev {ArgusTaxProcessor-claimTo} and {ArgusDividendTracker-claimTo} both
    ///      exist for exactly this case, and both carry a docstring calling the
    ///      redirect the mandatory fix on Arc: a blocklisted address can still
    ///      SIGN, it just cannot receive. README's risk register repeats it -
    ///      "the tracker's and processor's parked payouts have a real fix,
    ///      `claimTo`". The locker parks the same way, names the same two
    ///      recipients, is equally ownerless, and has no `claimTo`. Its only
    ///      exit is `claim()`, which pays `msg.sender` - i.e. it retries the
    ///      exact send the blocklist just refused.
    ///
    ///      The gas-stipend cause of a park is NOT this: a recipient too
    ///      expensive for the 100k push is paid fine by `claim()`, which
    ///      forwards everything. Only the blocklist strands, and it strands
    ///      permanently and on every future `collect()`.
    function test_locker_blocklistedCreatorCanNeverRecoverItsFees() public {
        MiniNpm npm = new MiniNpm();
        MiniPool p = new MiniPool();
        NoopToken launchToken = new NoopToken();
        Blocklisted badCreator = new Blocklisted();

        // Quote sorts as token0 here, so the launch token is the high side.
        npm.setPair(ARC_USDC, address(launchToken));
        p.setPair(ARC_USDC, address(launchToken));

        ArgusFeeLocker locker = ArgusFeeLocker(payable(Clones.clone(address(new ArgusFeeLocker()))));
        locker.initialize(INonfungiblePositionManager(address(npm)), TREASURY, address(badCreator), 3_000);
        npm.mintTo(address(locker), 1);
        locker.bindPosition(1, address(launchToken), address(p));

        // $1.00 of quote-side LP fees accrue.
        npm.setOwed(1_000_000, 0);
        vm.deal(address(npm), 1e18);

        locker.collect();

        assertEq(TREASURY.balance, 0.3e18, "the payable destination is paid");
        assertEq(locker.claimableNative18(address(badCreator)), 0.7e18, "the blocked one is parked");
        assertEq(address(locker).balance, 0.7e18, "and the money really is here");

        // The only exit repeats the send that was refused.
        vm.expectRevert(ArgusFeeLocker.NativeTransferFailed.selector);
        badCreator.claimFrom(address(locker));

        // And there is no other exit: no claimTo, no sweep, no owner, and
        // `_splitQuote` deliberately never touches the raw balance, so the next
        // collect walks straight past it.
        npm.setOwed(2_000_000, 0);
        vm.deal(address(npm), 2e18);
        locker.collect();
        assertEq(locker.claimableNative18(address(badCreator)), 0.7e18 + 1.4e18, "it only grows");
        assertEq(address(locker).balance, 2.1e18);
    }

    /// @notice The asymmetry, measured rather than argued. `claimTo(address)`
    ///         resolves on the tracker and reverts with a NAMED error; on the
    ///         locker it resolves to nothing at all, and because the locker
    ///         deliberately has no `fallback()` the call dies with empty
    ///         returndata. That empty returndata IS the finding.
    function test_locker_hasNoClaimToWhileTheTrackerDoes() public {
        MiniNpm npm = new MiniNpm();
        MiniPool p = new MiniPool();
        NoopToken launchToken = new NoopToken();

        npm.setPair(ARC_USDC, address(launchToken));
        p.setPair(ARC_USDC, address(launchToken));

        ArgusFeeLocker locker = ArgusFeeLocker(payable(Clones.clone(address(new ArgusFeeLocker()))));
        locker.initialize(INonfungiblePositionManager(address(npm)), TREASURY, CREATOR, 3_000);

        bytes memory callData = abi.encodeWithSignature("claimTo(address)", VICTIM);

        (bool lockerOk, bytes memory lockerRet) = address(locker).call(callData);
        assertFalse(lockerOk);
        assertEq(lockerRet.length, 0, "locker: no such function, and no fallback to answer for it");

        (bool trackerOk, bytes memory trackerRet) = address(tracker).call(callData);
        assertFalse(trackerOk);
        assertEq(
            bytes4(trackerRet),
            ArgusDividendTracker.NothingToClaim.selector,
            "tracker: the function exists and answered"
        );
    }
}
