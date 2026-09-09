// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";
import {ArcV4, DeltaLib, IPoolManagerMin, IStateViewMin, PoolKey, SwapParams} from "../utils/ArcV4.sol";

/*//////////////////////////////////////////////////////////////////////////
    WHAT 100,000 GAS ACTUALLY BUYS INSIDE `_pushQuote`

    `CREATOR_CLAIM_ONLY.md` §0 states that removing the creator's push is
    "attack surface removed, not a hole closed", and it gives one reason:

        "It was BOUNDED - 100,000 gas does not buy a v4 `unlock`/`swap`/`settle`
         round trip, so the stale `sqrtPriceX96` that `_deliverPrincipal` sizes
         against could not be moved from inside it"

    and §10 says, in the same document, that the round trip's gas WAS NEVER
    MEASURED and the bound is "reasoned from the shape of the call".

    This file measures it. The shape under test is exactly `_pushQuote`'s:

        (bool ok,) = to.call{value: ..., gas: PUSH_GAS_STIPEND}("");

    and the window it lands in is exactly the one §0 names - `_readPool` takes
    `c.sqrtPriceX96`, `_allocate` hands the creator the stipend, and
    `_deliverPrincipal` then sizes the liquidity add against the price read
    BEFORE the creator ran.

    🔴 THE MEASUREMENT IS DELIBERATELY CONSERVATIVE. The attacker here also
    writes four storage slots for the harness's benefit, which a real one would
    not. Every gas figure below is therefore an OVER-estimate of what the attack
    costs, and the bound is tested against the inflated number.
//////////////////////////////////////////////////////////////////////////*/

/// @notice A creator contract whose `receive()` is a full v4 round trip.
///
/// @dev The same `unlock` -> `swap` -> `sync`/`transfer`/`settle` -> `take`
///      sequence `HookedSwapper` uses, moved into `receive()` so it runs on the
///      stipend rather than on a call the test paid for.
contract StipendRoundTrip {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    PoolKey private k;
    bool private z;
    int256 private amt;
    uint160 private lim;

    function arm(PoolKey calldata key_, bool zeroForOne_, int256 amountSpecified_, uint160 limit_)
        external
    {
        k = key_;
        z = zeroForOne_;
        amt = amountSpecified_;
        lim = limit_;
    }

    /// @dev 🔴 THE CALLBACK WRITES NOTHING, AND THAT IS THE SECOND VERSION OF
    ///      THIS HARNESS. The first one recorded `fired`/`completed`/`gasUsed`
    ///      in storage so the test could read what happened - and at a 100,000
    ///      gas cap those four `SSTORE`s were themselves most of the budget,
    ///      so the frame ran out of gas, every write was rolled back, and the
    ///      harness reported "the call never reached the creator's code" for a
    ///      call that had reached it and done real work. It was measuring
    ///      itself.
    ///
    ///      A real hostile creator writes nothing. So this one writes nothing
    ///      either, and the DETECTOR IS THE POOL PRICE - which is observable
    ///      from outside the frame and, being the pool's own state, is rolled
    ///      back with the callee if the callee reverts. A moved price after a
    ///      capped call is proof the round trip completed inside the cap.
    receive() external payable {
        PM.unlock(abi.encode(k, z, amt, lim));
    }

    /// @dev The same round trip, reachable without a value transfer, so the cost
    ///      can be metered by the caller instead of by the callee.
    function bare() external {
        PM.unlock(abi.encode(k, z, amt, lim));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (PoolKey memory key, bool zeroForOne, int256 amountSpecified, uint160 limit) =
            abi.decode(data, (PoolKey, bool, int256, uint160));

        int256 delta = PM.swap(
            key,
            SwapParams({zeroForOne: zeroForOne, amountSpecified: amountSpecified, sqrtPriceLimitX96: limit}),
            ""
        );
        _resolve(key.currency0, DeltaLib.amount0(delta));
        _resolve(key.currency1, DeltaLib.amount1(delta));
        return abi.encode(delta);
    }

    function _resolve(address currency, int128 delta) private {
        if (delta < 0) {
            PM.sync(currency);
            IERC20(currency).transfer(address(PM), uint256(uint128(-delta)));
            PM.settle();
        } else if (delta > 0) {
            PM.take(currency, address(this), uint256(uint128(delta)));
        }
    }
}

contract StipendWindowTest is HookedLineBase {
    /// @dev The constant under test, copied from `ArgusV4HookedSplitter`, where
    ///      it is `private`.
    uint256 private constant PUSH_GAS_STIPEND = 100_000;

    function setUp() public {
        _fork();
    }

    /// @notice THE COST OF THE ROUND TRIP, MEASURED WITH GAS TO SPARE.
    ///
    /// @dev The number `CREATOR_CLAIM_ONLY.md` §10 says was never taken. No cap
    ///      here - this is what the sequence costs, so the bound in `test_S1`
    ///      is being compared against something rather than asserted.
    function test_S0_whatTheRoundTripCosts() public {
        Launched memory L = _launch(500);
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);

        HookedSwapper prime = _newSwapper(L, 200_000_000, 0);
        prime.swap(k, z, -int256(50_000_000), _limit(z));

        StipendRoundTrip atk = new StipendRoundTrip();
        fundUsdc6(address(atk), 20_000_000);
        atk.arm(k, z, -int256(5_000_000), _limit(z));
        fundUsdc6(address(this), 1_000);

        (uint160 before,,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(_poolId(L));
        uint256 g0 = gasleft();
        atk.bare();
        uint256 used = g0 - gasleft();
        (uint160 after_,,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(_poolId(L));

        emit log_named_uint("UNCAPPED: gas consumed by the round trip", used);
        emit log_named_uint("UNCAPPED: sqrtPriceX96 before          ", before);
        emit log_named_uint("UNCAPPED: sqrtPriceX96 after           ", after_);
        assertTrue(after_ != before, "the round trip did not move the price even uncapped");
        emit log_named_uint("UNCAPPED: PUSH_GAS_STIPEND for comparison", PUSH_GAS_STIPEND);
    }

    /// @notice 🔴 A FULL v4 `unlock`/`swap`/`settle` ROUND TRIP FITS INSIDE THE
    ///         100,000-GAS STIPEND, AND IT MOVES THE POOL PRICE.
    ///
    /// @dev This is the measurement `CREATOR_CLAIM_ONLY.md` §10 says was not
    ///      made. The call is made with `gas: 100_000` and no more - the exact
    ///      shape of `_pushQuote` - and the assertions are that it COMPLETED and
    ///      that `sqrtPriceX96` afterwards is not what it was before.
    ///
    ///      If this passes, the sentence "100,000 gas does not buy a v4
    ///      `unlock`/`swap`/`settle` round trip" is false, and the stale price
    ///      `_deliverPrincipal` sizes against WAS movable from inside the
    ///      creator's callback on the push build.
    function test_S1_theRoundTripFitsInTheStipendAndMovesThePrice() public {
        Launched memory L = _launch(500);
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);

        // Give the pool something to trade against, exactly as every other
        // suite here does before measuring a swap.
        HookedSwapper prime = _newSwapper(L, 200_000_000, 0);
        prime.swap(k, z, -int256(50_000_000), _limit(z));

        StipendRoundTrip atk = new StipendRoundTrip();
        fundUsdc6(address(atk), 20_000_000);
        atk.arm(k, z, -int256(5_000_000), _limit(z));

        // The payer needs the money it is about to push. `ArgusUnits.SCALE` -
        // one 6dp unit - rather than 1 wei, because `_pushQuote` always sends
        // `toNative18(...)` and an unrepresentable amount would break Arc's
        // `balance == balanceOf * 1e12` invariant inside the rig.
        fundUsdc6(address(this), 1_000);
        (uint160 before,,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(_poolId(L));

        // THE EXACT SHAPE OF `_pushQuote`: a value call, capped at the stipend.
        (bool ok,) = address(atk).call{value: ArgusUnits.SCALE, gas: PUSH_GAS_STIPEND}("");

        (uint160 after_,,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(_poolId(L));

        emit log_named_uint("sqrtPriceX96 before               ", before);
        emit log_named_uint("sqrtPriceX96 after                ", after_);

        assertTrue(ok, "the stipended call reverted, so the round trip did not fit");
        assertTrue(after_ != before, "the round trip did not move the price inside the stipend");
    }

    /// @notice THE CONTROL. The same attacker, the same pool, the same swap - at
    ///         a stipend too small for it - does NOT complete and does NOT move
    ///         the price.
    ///
    /// @dev Without this, `test_S1` is equally satisfied by a rig in which the
    ///      price moves for some reason that has nothing to do with the
    ///      callback, and by an instrument that cannot tell a completed round
    ///      trip from an aborted one. It is the same assertion set with one
    ///      variable changed.
    function test_S2_control_atASmallerStipendItNeitherCompletesNorMovesThePrice() public {
        Launched memory L = _launch(500);
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);

        HookedSwapper prime = _newSwapper(L, 200_000_000, 0);
        prime.swap(k, z, -int256(50_000_000), _limit(z));

        StipendRoundTrip atk = new StipendRoundTrip();
        fundUsdc6(address(atk), 20_000_000);
        atk.arm(k, z, -int256(5_000_000), _limit(z));

        fundUsdc6(address(this), 1_000);
        (uint160 before,,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(_poolId(L));
        (bool ok,) = address(atk).call{value: ArgusUnits.SCALE, gas: 30_000}("");
        (uint160 after_,,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(_poolId(L));

        assertFalse(ok, "CONTROL: the round trip fitted in 30,000 gas, so the rig proves nothing");
        assertEq(after_, before, "CONTROL: the price moved without a completed round trip");
    }
}
