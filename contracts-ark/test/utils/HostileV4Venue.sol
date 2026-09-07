// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {IV4PoolManager, IV4StateView, V4PoolKey, V4SwapParams} from "../../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";

interface IUnlockCallback {
    function unlockCallback(bytes calldata data) external returns (bytes memory);
}

interface IStrangerPoke {
    function poke(address portal) external;
}

/// @title HostileV4Venue
/// @notice A PoolManager that lies, in four separate and independently
///         switchable ways.
///
/// @dev WHY A DOUBLE AND NOT THE REAL VENUE. Three of {ArgusV4Portal}'s dev-buy
///      refusals - the spend-report equality, the "reportedSpend > offered"
///      bound, and the single-sided sign check - cannot be reached through Arc's
///      real PoolManager, because it does none of those things. Reached by
///      nothing, they are lines whose mutants survive: delete the check and
///      every test stays green. That is precisely the situation a double exists
///      for, and it is the only situation it exists for - the ordinary dev-buy
///      tests all run against the real venue and must keep doing so.
///
///      EVERY KNOB DEFAULTS TO HONEST, and that is the CONTROL. `quoteScale` at
///      BPS, no flips, no feed, no stranger: the same object, disarmed, running
///      the same path. A refusal proven only against a hostile double is also
///      satisfied by a double that is simply broken, so each hostile case in the
///      suite is paired with this one answering correctly.
///
///      IT IS NOT A v4 SIMULATOR. It keeps no pool state, no price and no
///      curve; it hands back the delta it was told to hand back. Nothing about
///      pricing is under test here - that is what the real-venue tests are for.
contract HostileV4Venue is IV4PoolManager {
    uint256 internal constant BPS = 10_000;

    address public immutable token;
    bool public immutable tokenIsToken0;

    /// @dev What fraction of the requested input it actually charges, in bps.
    ///      BPS is honest; above it overspends, below it underspends and so
    ///      forces a refund.
    uint256 public quoteScale = BPS;

    /// @dev Hands the quote leg back as a CREDIT rather than a debt.
    bool public flipQuoteSign;
    /// @dev Hands the token leg back as a DEBT rather than a credit.
    bool public flipTokenSign;

    /// @dev 6dp units of quote pushed into the Portal DURING the swap. On Arc
    ///      the ERC-20 view and the native balance are one balance, so this
    ///      moves the number the Portal snapshotted before it unlocked.
    uint256 public feedMidSwap;

    /// @dev Called during the swap, while the Portal's guard flag is set.
    address public stranger;

    /// @dev What `take` hands over. Set per test; a real venue would derive it.
    uint256 public tokensOut;

    /// @dev Recorded rather than enforced, so a Portal that stopped syncing
    ///      fails a test rather than reverting inside the double.
    address public lastSynced;
    bool public settledAfterSync;

    constructor(address token_) {
        token = token_;
        tokenIsToken0 = uint160(token_) < uint160(ArgusUnits.USDC);
    }

    // ---- knobs ---------------------------------------------------------------

    function setQuoteScale(uint256 bps) external {
        quoteScale = bps;
    }

    function setFlipQuoteSign(bool v) external {
        flipQuoteSign = v;
    }

    function setFlipTokenSign(bool v) external {
        flipTokenSign = v;
    }

    function setFeedMidSwap(uint256 amount6) external {
        feedMidSwap = amount6;
    }

    function setStranger(address who) external {
        stranger = who;
    }

    function setTokensOut(uint256 amount) external {
        tokensOut = amount;
    }

    // ---- the venue -----------------------------------------------------------

    /// @dev Calls back on ITS OWN CALLER, exactly as v4 does. That is what makes
    ///      the callback's first guard reachable only through a real unlock.
    function unlock(bytes calldata data) external returns (bytes memory) {
        return IUnlockCallback(msg.sender).unlockCallback(data);
    }

    function swap(V4PoolKey memory, V4SwapParams memory params, bytes calldata)
        external
        returns (int256)
    {
        // Exact-input arrives negative. Anything else is a trade this double was
        // not asked to model, and answering it anyway would let a sign bug in
        // the Portal pass unnoticed.
        require(params.amountSpecified < 0, "HostileV4Venue: not exact-input");
        uint256 requested6 = uint256(-params.amountSpecified);
        uint256 charge6 = (requested6 * quoteScale) / BPS;

        // BEFORE the delta is returned, so the Portal's post-swap balance
        // reading is the one that moves.
        if (feedMidSwap != 0) {
            IERC20(ArgusUnits.USDC).transfer(msg.sender, feedMidSwap);
        }
        if (stranger != address(0)) {
            IStrangerPoke(stranger).poke(msg.sender);
        }

        int128 quoteLeg = flipQuoteSign ? int128(int256(charge6)) : -int128(int256(charge6));
        int128 tokenLeg = flipTokenSign ? -int128(int256(tokensOut)) : int128(int256(tokensOut));

        (int128 a0, int128 a1) = tokenIsToken0 ? (tokenLeg, quoteLeg) : (quoteLeg, tokenLeg);
        return int256(uint256(uint128(a0)) << 128 | uint256(uint128(a1)));
    }

    function sync(address currency) external {
        lastSynced = currency;
        settledAfterSync = false;
    }

    function settle() external payable returns (uint256) {
        settledAfterSync = lastSynced != address(0);
        return 0;
    }

    function take(address, address to, uint256 amount) external {
        IERC20(token).transfer(to, amount);
    }

    function initialize(V4PoolKey memory, uint160) external pure returns (int24) {
        revert("HostileV4Venue: no pools here");
    }

    receive() external payable {}
}

/// @notice Calls `unlockCallback` on the Portal from OUTSIDE the venue, while a
///         dev buy is genuinely in flight.
///
/// @dev THE ONLY WAY TO ISOLATE THE FIRST GUARD. The two callback conditions are
///      "the caller is the PoolManager" and "a launch is in flight". A stranger
///      calling with nothing in flight fails BOTH, so it proves neither is doing
///      work on its own. Poked from inside the swap, the flag is set and the
///      sender is wrong: the first condition is the only thing left.
contract StrangerCaller is IStrangerPoke {
    bytes4 public lastError;
    bool public called;

    function poke(address portal) external {
        called = true;
        (bool ok, bytes memory ret) = portal.call(
            abi.encodeWithSignature("unlockCallback(bytes)", abi.encode(address(this), uint256(1)))
        );
        // Swallowed on purpose: this runs inside the Portal's own swap, and a
        // bubbled revert would fail the dev buy for the wrong reason. The
        // selector is recorded so the test asserts on WHY it was refused.
        if (!ok && ret.length >= 4) {
            lastError = bytes4(ret);
        }
        require(!ok, "StrangerCaller: the callback was ACCEPTED");
    }
}

/// @notice A creator that cannot be paid back.
/// @dev No `receive`, no `fallback`. Holds the token fine - that leg is an
///      ERC-20 transfer - and refuses only the native refund.
contract RefusingCreator {
    function buy(address harness, address token, uint256 supply, uint256 value) external {
        (bool ok, bytes memory ret) =
            harness.call{value: value}(abi.encodeWithSignature("devBuy(address,uint256)", token, supply));
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }
}

/// @notice The same creator, able to be paid back. The CONTROL for the one above.
contract AcceptingCreator is RefusingCreator {
    receive() external payable {}
}

/// @notice A StateView that answers for whichever PoolManager it is pointed at.
/// @dev The Portal's constructor cross-checks `stateView.poolManager()` against
///      the PoolManager it was handed, so a hostile venue cannot be installed
///      without one of these. Nothing in the dev-buy path reads `getSlot0`.
contract PointedStateView is IV4StateView {
    address public immutable poolManagerAddr;

    constructor(address pm) {
        poolManagerAddr = pm;
    }

    function poolManager() external view returns (address) {
        return poolManagerAddr;
    }

    /// @dev Tick zero, and the sqrt price that goes with it. The dev buy reads
    ///      this to derive its price ceiling; the double does not model a price
    ///      at all, so any point well inside the domain does. What is under test
    ///      here is the Portal's accounting, never its pricing - the ceiling
    ///      itself is measured against the real venue, where there is a real
    ///      curve for it to bite on.
    function getSlot0(bytes32) external pure returns (uint160, int24, uint24, uint24) {
        return (79_228_162_514_264_337_593_543_950_336, 0, 0, 0);
    }
}
