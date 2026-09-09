// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../../src/ArgusV4Portal.sol";
import {ArgusV4Curve} from "../../src/libraries/ArgusV4Curve.sol";
import {ArgusV4HookedPortal} from "../../src/ArgusV4HookedPortal.sol";
import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4DevBuy} from "../../src/libraries/ArgusV4DevBuy.sol";

/*//////////////////////////////////////////////////////////////////////////
    🔴 WHY THERE ARE TWO PORTAL HARNESSES AND NOT ONE, IN NUMBERS.

    They used to be one, and it reached 24,563 bytes: THIRTEEN BYTES of EIP-170
    margin. The next line anyone added to it would have produced an undeployable
    test double, and the failure would have looked like their change rather than
    like an accumulated ceiling.

    ⚠️ EVERY NUMBER IN THE TABLE BELOW IS PRE-EXTRACTION AND IS KEPT FOR ITS
    ARGUMENT, NOT ITS ARITHMETIC. It was measured while `_hookInitCode` spliced
    the hook's creation code into the Portal's runtime. That stopped being true
    at the extraction, so on `arc-chain` `90c1273` the Portal is 17,594 B with
    6,982 of margin and the two harnesses below it are 17,928 / 6,648 and
    17,718 / 6,858. THE SPLIT IS STILL RIGHT, and point 2 is why: the shrink
    passed through to the subclasses 1:1, exactly as that point predicts.

    MEASURED, RATHER THAN GUESSED AT, BY BUILDING EACH SHAPE (PRE-EXTRACTION):

      ArgusV4HookedPortal, the parent                23,603 B    973 margin
      a bare subclass adding NOTHING                 23,603 B    973 margin
      + the two curve wrappers                       23,887 B    689 margin
      + verifyPosition                               24,288 B    288 margin
      all three together, the old single harness     24,563 B     13 margin

    TWO THINGS THAT TABLE SAYS, AND THE SECOND IS THE ONE A LATER READER WILL
    NOT RE-DERIVE:

    1. THE 960 BYTES ARE NOT THE FUNCTION BODIES. Stubbing all three bodies to
       `return 0` while keeping their signatures buys only 35 bytes, because the
       bodies are INHERITED and already resident in the parent. What costs is
       ABI surface: dispatch, calldata decode, return encode. `verifyPosition`'s
       `Built memory` decoder alone is 71% of it. Splitting removes ABI surface,
       which is exactly the thing that was expensive.

    2. A BARE SUBCLASS OF THE PORTAL IS BYTE-FOR-BYTE THE PARENT, so inheritance
       costs zero and ANY SHRINK OF `ArgusV4HookedPortal` PASSES THROUGH TO
       EVERY HARNESS 1:1. The delegatecall library that bought the Portal 2,387
       bytes would have bought each of these the same 2,387. Portal headroom
       work is therefore shared work, not production-only work, and it is the
       lever with the most room left.

    ⚠️ A MEASURED NEGATIVE, RECORDED SO NOBODY SPENDS AN AFTERNOON ON IT.
    Taking the struct as `Built calldata` instead of `Built memory` is the
    obvious saving and it is not one: 24,305 B, 271 margin, SEVENTEEN BYTES
    WORSE than `memory`. Do not. (Pre-extraction, like the table above; the
    DIRECTION is the finding and it does not depend on the base.)

    NOT ADDRESSED HERE, AND NOT URGENT: `ArcDesyncHarness` at 450 bytes of
    margin - RE-MEASURED 2026-09-09 and STILL EXACTLY 24,126 / 450, because it
    does not descend from `ArgusV4HookedPortal` and the extraction passed it by.
    ⚠️ ITS NEIGHBOUR DID MOVE, AND WAS ALREADY WRONG BEFORE THIS BRANCH EXISTED:
    ~~`ArgusV4HookedDevBuyHarness` at 633~~ measures 17,726 / **6,850**, and it
    measured 6,850 at `daaa586` too - so the 633 was stale by someone else's
    change, not by this one. Same slope, further from the edge.
//////////////////////////////////////////////////////////////////////////*/

/// @title ArgusV4HookedPortalCurveHarness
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
///
///      SIZE: 23,887 bytes, 689 of EIP-170 margin. It carries the two curve
///      wrappers and nothing else; {ArgusV4HookedPortalPositionHarness} carries
///      `verifyPosition`, and no test needs both. See the block above.
contract ArgusV4HookedPortalCurveHarness is ArgusV4HookedPortal {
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
        uint16 devBuyMaxBps_,
        address admin_
    )
        ArgusV4HookedPortal(
            pm,
            posm,
            sv,
            tokenImpl_,
            lockerImpl_,
            splitterImpl_,
            quoteAsset_,
            treasury_,
            treasuryBps_,
            devBuyMaxBps_,
            admin_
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
        // Moved out of the Portal for EIP-170; the harness now exposes the
        // library it delegates to, which is the same code by the same name.
        return ArgusV4Curve.liquidityForWholeSupply(tokenIs0, lo, hi, supply);
    }

    /// @dev ~~🔴 THE HOOK'S CREATION CODE IS NOT IN THIS HARNESS'S RUNTIME, AND
    ///      THAT IS AN EIP-170 DECISION. `_deployHook` splices
    ///      `type(ArgusV4TaxHook).creationCode` into the Portal's runtime, so
    ///      every byte the hook gains is a byte on the Portal AND on every
    ///      harness that inherits it. At 4,899 bytes the hook is a fifth of the
    ///      limit, and this harness has no use for it: the two functions it exposes are `pure` and its
    ///      suite never launches.~~
    ///      🔴 EXTRACTED 2026-09-08, AND THE OVERRIDES ARE KEPT ANYWAY. The
    ///      creation code no longer sits in the Portal's RUNTIME - it is the
    ///      runtime of a store the Portal's constructor deploys - so the runtime
    ///      argument above is retired. What replaced it is an INIT-CODE argument:
    ///      every subclass of the Portal now carries the blob in its CREATION
    ///      code, so these four harnesses went 19,198-19,724 -> 26,101-26,627
    ///      bytes of init code while their RUNTIME is byte-for-byte unchanged
    ///      (17,402 / 17,718 / 17,726 / 17,928, measured on both sides).
    ///      EIP-3860's limit is 49,152, so none of them is near anything.
    ///
    ///      SO WHY KEEP THE OVERRIDE. Because it was never only about size for
    ///      three of the four - the override is what lets a harness PREDICT ITS
    ///      OWN hook addresses, which is the property
    ///      {ArgusV4HookedPortalUncheckedHookHarness} exists for and the only
    ///      route to {ArgusV4HookedPortal-HookSaltInvalid}. Removing them to
    ///      recover bytes nobody needs would delete a refusal's only witness.
    ///
    ///      Overriding to a trivial constant drops all 4,899. The mined hook
    ///      address moves, but it moves CONSISTENTLY, because `predictHook` and
    ///      `hookInitCodeHash` route through this same override - which is the
    ///      property {ArgusV4HookedPortalUncheckedHookHarness} already relies on.
    ///
    ///      NOT AVAILABLE TO {ArgusV4HookedPortalPositionHarness}, and that was
    ///      measured rather than assumed: its `_built()` performs a REAL launch,
    ///      the mined address still carries the required flag bits so the
    ///      PoolManager calls `beforeInitialize` on it, and `NoSelfCheckHook`
    ///      has no such function, so the launch reverts inside `initialize`.
    function _hookInitCode(address, uint16, uint16) internal pure override returns (bytes memory) {
        return type(NoSelfCheckHook).creationCode;
    }
}

/// @title ArgusV4HookedPortalPositionHarness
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
///
///      SIZE: 24,288 bytes, 288 of EIP-170 margin, and it is its own contract
///      for that reason. This ONE wrapper is 685 of the 960 bytes the single
///      harness carried, because a `Built memory` parameter needs a whole ABI
///      decoder for the struct. It is the thinnest of the two halves; anything
///      else that wants to reach through the Portal should go to
///      {ArgusV4HookedPortalCurveHarness}, which has 689. See the block above
///      the curve harness for the full table and for the `calldata` dead end.
contract ArgusV4HookedPortalPositionHarness is ArgusV4HookedPortal {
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
        uint16 devBuyMaxBps_,
        address admin_
    )
        ArgusV4HookedPortal(
            pm,
            posm,
            sv,
            tokenImpl_,
            lockerImpl_,
            splitterImpl_,
            quoteAsset_,
            treasury_,
            treasuryBps_,
            devBuyMaxBps_,
            admin_
        )
    {}

    /// @notice The SEVEN FIELDS {ArgusV4HookedPortal-_verifyPosition} ACTUALLY
    ///         READS, rather than the whole `Built`.
    ///
    /// @dev 🔴 THIS SHAPE IS ABOUT EIP-170, AND THE LIMIT BINDS ON THIS HARNESS
    ///      RATHER THAN ON THE PORTAL. ~~`_deployHook` splices the hook's creation
    ///      code into the Portal's runtime~~ (extracted 2026-09-08 - see the
    ///      block on {ArgusV4HookedPortalCurveHarness}), so every byte added to the hook was a
    ///      byte added to the Portal AND to the three harnesses that inherit it.
    ///      Routing the opening tax to the treasury added 482 to the hook, which
    ///      left the Portal at 450 bytes of margin and put THIS contract 235
    ///      bytes OVER, because it was nearest the ceiling. ⚠️ THAT WAS THE
    ///      PRE-EXTRACTION WORLD AND IT IS WHY THIS SHAPE EXISTS, NOT WHERE THE
    ///      NUMBERS ARE NOW: re-measured 2026-09-09 on `arc-chain` `90c1273`,
    ///      the Portal is 17,594 / **6,982** and this contract is 17,718 /
    ///      **6,858**. Nothing here is near the ceiling any more, so the argument
    ///      for the shape is the ABI-surface one above - which the byte count no
    ///      longer has to carry.
    ///
    ///      `forge test` DOES NOT ENFORCE EIP-170 - an oversize contract deploys
    ///      happily inside the test EVM - so the whole suite stayed green while
    ///      `forge build --sizes` exited 1. Only the build command sees this, and
    ///      only if its exit code is read rather than piped into a grep.
    ///
    ///      A `Built memory` parameter needs a full ABI decoder for a
    ///      fifteen-field struct carrying a nested `V4PoolKey` and a dynamic
    ///      `string`. `_verifyPosition` reads SEVEN of those fifteen and all
    ///      seven are static, so accepting them directly deletes the decoder
    ///      rather than any behaviour. `Built calldata` was measured 17 bytes
    ///      WORSE in an earlier round and is not the answer.
    ///
    ///      THE EIGHT FIELDS LEFT ZERO ARE THE POINT, NOT A SHORTCUT. Nothing in
    ///      `_verifyPosition` reads `splitter`, `supply`, `key`, `poolId`,
    ///      `tokenUsed`, `logoURI`, `tickLower` or `tickUpper`, so a wrapper that
    ///      accepted them would be claiming they can change the answer. The
    ///      callers still build a whole `Built` from a real launch and still
    ///      perturb one field of it; only the last hop into the Portal is
    ///      narrowed, so no test's meaning moves.
    /// @dev ~~🔴 THIS HARNESS NO LONGER LAUNCHES, SO IT NO LONGER CARRIES THE
    ///      HOOK. `_deployHook` splices `type(ArgusV4TaxHook).creationCode` into
    ///      the Portal's runtime at 1:1, and at 4,899 bytes that was leaving this
    ///      contract - the nearest of the three to EIP-170 - with 108 bytes. The
    ///      next change to the hook would have spent them and would have looked
    ///      like that change's fault.~~ EXTRACTED 2026-09-08 - see the block on
    ///      {ArgusV4HookedPortalCurveHarness}. This harness's runtime is
    ///      unchanged at 17,718 either way; the override is kept for the reason
    ///      given there.
    ///
    ///      A Portal with this override CANNOT LAUNCH, which was measured rather
    ///      than assumed: the mined address still carries the required flag bits,
    ///      so the PoolManager calls `beforeInitialize` on it and
    ///      {NoSelfCheckHook} has no such function, so `initialize` reverts. That
    ///      is why the launches in `AuditHookedPortalRefusalReachTest` moved to a
    ///      plain `ArgusV4HookedPortal` built with identical arguments, and why
    ///      that test asserts the two agree on the pool id before it does
    ///      anything else. Only `_verifyPosition` is reached through here.
    function _hookInitCode(address, uint16, uint16) internal pure override returns (bytes memory) {
        return type(NoSelfCheckHook).creationCode;
    }

    function verifyPosition(
        address token_,
        address locker_,
        address hook_,
        uint256 positionId_,
        int24 tickStart_,
        bool tokenIsToken0_,
        uint128 liquidity_
    ) external view {
        Built memory b;
        b.token = token_;
        b.locker = locker_;
        b.hook = hook_;
        b.positionId = positionId_;
        b.tickStart = tickStart_;
        b.tokenIsToken0 = tokenIsToken0_;
        b.liquidity = liquidity_;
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
        uint16 devBuyMaxBps_,
        address admin_
    )
        ArgusV4HookedPortal(
            pm,
            posm,
            sv,
            tokenImpl_,
            lockerImpl_,
            splitterImpl_,
            quoteAsset_,
            treasury_,
            treasuryBps_,
            devBuyMaxBps_,
            admin_
        )
    {}

    /// @dev The ONE override. `hookInitCodeHash` and `predictHook` both route
    ///      through this function, so the harness predicts its OWN hook's
    ///      addresses and a test can pick a salt that is provably off-target
    ///      before it launches.
    function _hookInitCode(address, uint16, uint16) internal pure override returns (bytes memory) {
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
///      more method on the single Portal harness that has since become
///      {ArgusV4HookedPortalCurveHarness} and
///      {ArgusV4HookedPortalPositionHarness}, and that harness was already
///      within 200 bytes of EIP-170: adding it took the harness to 24,714 and
///      `forge build --sizes` began FAILING on a test contract, six hundred
///      bytes before the Portal itself would have been in any trouble. That is
///      a tripwire someone would trip and misdiagnose as the Portal being over,
///      so the entry point lives on a contract that carries only the Portal
///      plus this one function.
///
///      THE SAME DIAGNOSIS, REACHED TWICE. The split above is this argument
///      applied to the wrappers that were left, once the harness had crept back
///      to thirteen bytes. A harness that inherits the Portal has whatever
///      margin the Portal has and spends it on ABI surface, so the answer is
///      always another contract rather than a smaller function. This one sits
///      at 633 bytes and is not urgent.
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
        uint16 devBuyMaxBps_,
        address admin_
    )
        ArgusV4HookedPortal(
            pm,
            posm,
            sv,
            tokenImpl_,
            lockerImpl_,
            splitterImpl_,
            quoteAsset_,
            treasury_,
            treasuryBps_,
            devBuyMaxBps_,
            admin_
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

    /// @dev 🔴 THE HOOK'S CREATION CODE IS NOT IN THIS HARNESS'S RUNTIME, AND
    ///      THAT IS AN EIP-170 DECISION. See the identical override on
    ///      {ArgusV4HookedPortalCurveHarness} for the mechanism. This harness
    ///      qualifies for the same reason: it takes the hook as an ADDRESS
    ///      argument and swaps against a pool that already exists, so it never
    ///      reaches `_deployHook`. Its own setUp says so - "nothing here ever
    ///      clones it, no launch happens on this".
    function _hookInitCode(address, uint16, uint16) internal pure override returns (bytes memory) {
        return type(NoSelfCheckHook).creationCode;
    }

}
