// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../../src/ArgusV4Portal.sol";
import {ArgusV4HookedPortal} from "../../src/ArgusV4HookedPortal.sol";
import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4DevBuy} from "../../src/libraries/ArgusV4DevBuy.sol";

/// @title ArgusV4HookedPortalHarness
/// @notice Exposes the two `internal` curve functions {ArgusV4HookedPortal}
///         COPIED from the frozen `ArgusV4Portal`, so a test can drive THIS
///         contract's own bodies rather than a third copy of the arithmetic.
///
/// @dev H-4 of the Portal explains why the duplication exists at all: both
///      functions are `internal` on a contract that is frozen and audited with
///      an open deploy PR, and extracting them into a library would mean editing
///      it. Duplication is a drift hazard, so the drift is MEASURED -
///      `HookedMathParityTest` drives this harness beside
///      {ArgusV4PortalHarness}, which exposes the ORIGINAL's internals, over the
///      same inputs including a fuzz.
///
///      A test carrying its own copy of the arithmetic would share the copy's
///      blind spot and stay green through any mutation of either body. Two
///      independently-compiled bodies compared against each other cannot.
///
///      Adds NOTHING to the deployed surface - internal functions are not in the
///      ABI - and is never deployed outside a test.
contract ArgusV4HookedPortalHarness is ArgusV4HookedPortal {
    constructor(
        IV4PoolManager pm,
        IV4PositionManagerPad posm,
        IV4StateView sv,
        address tokenImpl_,
        address lockerImpl_,
        address splitterImpl_,
        address quoteAsset_,
        address treasury_,
        uint16 treasuryBps_,
        uint16 devBuyMaxBps_
    )
        ArgusV4HookedPortal(
            pm, posm, sv, tokenImpl_, lockerImpl_, splitterImpl_, quoteAsset_, treasury_, treasuryBps_, devBuyMaxBps_
        )
    {}

    function alignToSpacing(int24 tick, int24 spacing) external pure returns (int24) {
        return _alignToSpacing(tick, spacing);
    }

    function liquidityForWholeSupply(bool tokenIs0, uint160 lo, uint160 hi, uint256 supply)
        external
        pure
        returns (uint128)
    {
        return _liquidityForWholeSupply(tokenIs0, lo, hi, supply);
    }

    /// @notice Exposes {ArgusV4HookedPortal-_verifyPosition}, THE CHECK THE
    ///         LOCKER CANNOT MAKE, so its four refusals can be shown to fire.
    ///
    /// @dev 🔴 F-10. All four were in the audit's "never shown to fire" column,
    ///      and on this line one of them - `PositionPoolMismatch` - is the ONLY
    ///      check anywhere that the position landed behind THIS launch's hook
    ///      rather than behind none or behind another, because the hook is the
    ///      fifth field of the key it hashes. A refusal that has never been red
    ///      is a claim, not a control.
    ///
    ///      Driving it needs a `Built` that a real launch produced, with ONE
    ///      field perturbed - which is why this takes the struct rather than
    ///      re-running a launch: the perturbation has to be surgical, and every
    ///      check in the function is deliberately anchored on a fact that does
    ///      not come from the mint parameters.
    function verifyPosition(Built memory b) external view {
        _verifyPosition(b);
    }
}

/// @notice A hook that does NOT check its own address, used for one purpose:
///         making {ArgusV4HookedPortal-HookSaltInvalid} reachable. F-6.
///
/// @dev The shipped `ArgusV4TaxHook` asserts in its constructor that its address
///      carries `ArgusV4HookFlags.REQUIRED` and refuses to exist otherwise, so a
///      mis-mined salt reverts inside the CREATE2, `deployed` comes back zero,
///      and the caller sees `HookDeployFailed`. The Portal's own re-read of the
///      mask is therefore unreachable with the shipped hook - n = 0 - and it is
///      kept deliberately, to catch a hook implementation whose constructor no
///      longer performs that check.
///
///      This IS that hook. It has no constructor check at all, so it deploys
///      happily at an address with the wrong bits, and the Portal's second
///      refusal is the only thing left standing between it and a pool.
contract NoSelfCheckHook {
    address public immutable madeBy;

    constructor() {
        madeBy = msg.sender;
    }
}

/// @notice {ArgusV4HookedPortal} with the hook's init code replaced by
///         {NoSelfCheckHook}'s, and NOTHING else changed. F-6.
contract ArgusV4HookedPortalUncheckedHookHarness is ArgusV4HookedPortal {
    constructor(
        IV4PoolManager pm,
        IV4PositionManagerPad posm,
        IV4StateView sv,
        address tokenImpl_,
        address lockerImpl_,
        address splitterImpl_,
        address quoteAsset_,
        address treasury_,
        uint16 treasuryBps_,
        uint16 devBuyMaxBps_
    )
        ArgusV4HookedPortal(
            pm, posm, sv, tokenImpl_, lockerImpl_, splitterImpl_, quoteAsset_, treasury_, treasuryBps_, devBuyMaxBps_
        )
    {}

    /// @dev The ONE override. `hookInitCodeHash` and `predictHook` both route
    ///      through this function, so the harness predicts its OWN hook's
    ///      addresses and a test can pick a salt that is provably off-target
    ///      before it launches.
    function _hookInitCode(address, uint16) internal pure override returns (bytes memory) {
        return type(NoSelfCheckHook).creationCode;
    }
}

/// @notice Exposes {ArgusV4HookedSplitter-_shares} and {-_weights} so the
///         allocation arithmetic can be fuzzed without a fork, a pool or a swap.
/// @dev Same reasoning as above: the test drives the contract's OWN body. A test
///      that reimplemented either one would share its blind spot and measure
///      nothing.
contract ArgusV4HookedSplitterHarness is ArgusV4HookedSplitter {
    function sharesOf(uint256 pot, uint16 wNamed, uint16 wDividend, uint16 wTotal)
        external
        pure
        returns (uint256 named, uint256 dividend, uint256 rest)
    {
        return _shares(pot, wNamed, wDividend, wTotal);
    }

    function weightsOf(uint160 sqrtPriceX96)
        external
        view
        returns (uint16 wQuote, uint16 wToken, uint16 divQuote, uint16 divToken, bytes32 reason)
    {
        return _weights(sqrtPriceX96);
    }

    /// @dev The two constants the ladder in `HookedSandwichLadderTest` chose, so
    ///      a test can assert the shipped number rather than restate it.
    function swapCapPpm() external pure returns (uint256) {
        return SWAP_CAP_PPM;
    }

    function swapLimitPpm() external pure returns (uint256) {
        return SWAP_LIMIT_PPM;
    }
}

/// @notice The opening buy on a bare Portal, and NOTHING else.
///
/// @dev 🔴 ITS OWN CONTRACT FOR A MEASURED REASON. This started life as one
///      more method on {ArgusV4HookedPortalHarness}, and that harness was
///      already within 200 bytes of EIP-170: adding it took the harness to
///      24,714 and `forge build --sizes` began FAILING on a test contract, six
///      hundred bytes before the Portal itself would have been in any trouble.
///      That is a tripwire someone would trip and misdiagnose as the Portal
///      being over, so the entry point lives on a contract that carries only
///      the Portal plus this one function.
contract ArgusV4HookedDevBuyHarness is ArgusV4HookedPortal {
    constructor(
        IV4PoolManager pm,
        IV4PositionManagerPad posm,
        IV4StateView sv,
        address tokenImpl_,
        address lockerImpl_,
        address splitterImpl_,
        address quoteAsset_,
        address treasury_,
        uint16 treasuryBps_,
        uint16 devBuyMaxBps_
    )
        ArgusV4HookedPortal(
            pm, posm, sv, tokenImpl_, lockerImpl_, splitterImpl_, quoteAsset_, treasury_, treasuryBps_, devBuyMaxBps_
        )
    {}

    /// @dev THE OPENING BUY, WITHOUT A LAUNCH AROUND IT, so a hostile venue can
    ///      stand in for the real PoolManager and this line's own `devBuy` and
    ///      `unlockCallback` still run unmodified. Mirrors
    ///      {ArgusV4PortalHarness-devBuy} on the frozen line, and exists for the
    ///      same reason: the three checks it guards are refusals ARC'S REAL
    ///      POOLMANAGER CANNOT TRIGGER, so a suite on the real venue reaches
    ///      none of them. Measured - with all three destroyed in turn, every
    ///      one of the 631 fork tests still passed.
    ///
    ///      `nonReentrant` is load-bearing rather than decorative: it is how
    ///      `launch` takes the guard, and `unlockCallback`'s SECOND condition
    ///      reads that flag. Without the modifier every dev buy in those tests
    ///      would be refused by a guard doing its job, and the suite would prove
    ///      nothing about anything else.
    ///
    ///      🔴 IT CALLS THE LIBRARY, NOT AN INTERNAL. Under the delegatecall
    ///      split there is no `_devBuy` on this contract any more, so this is
    ///      the same entry point the Portal itself uses, reached the same way,
    ///      with `address(this)` and the guard slot still this contract's.
    function devBuy(address token, address hook, uint256 supply) external payable nonReentrant {
        ArgusV4DevBuy.devBuy(token, hook, supply, poolManager, devBuyMaxBps);
    }

}
