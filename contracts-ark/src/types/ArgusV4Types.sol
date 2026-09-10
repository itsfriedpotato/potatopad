// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IV4PositionManager, V4PoolKey} from "../ArgusV4FeeLocker.sol";

// ArgusV4Types: the v4 declarations BOTH portals need, in a file neither owns.
//
// 🔴 THIS FILE EXISTS SO THE HOOKED LINE CAN BE COMPILED WITHOUT THE HOOKLESS
// PORTAL, NOT FOR TIDINESS. Every declaration below used to sit in
// `src/ArgusV4Portal.sol` beside the hookless contract, and the hooked line
// imported them from there. Removing that one file from a copy of `src/` did
// not leave a hooked line short of a contract, it left one that did not compile
// at all:
//
//     Error (6275): Source "src/ArgusV4Portal.sol" not found
//       "./ArgusV4Portal.sol"  in src/ArgusV4HookedPortal.sol:11
//       "../ArgusV4Portal.sol" in src/libraries/ArgusV4DevBuy.sol:8
//
// So a deploy script for the hooked line had to compile the hookless Portal,
// and the audit boundary between the two lines was a boundary in prose only.
// SEVEN names cross it, not the two structs the boundary was described by: five
// interfaces do as well, and an interface is as much a shared declaration as a
// struct is.
//
// 🔴 `ArgusV4Portal.sol` STILL RE-EXPORTS EVERY NAME BELOW, WHICH IS A BRIDGE
// AND NOT THE END STATE. Solidity re-exports a symbol that was imported into a
// file, so `import {V4TokenMeta} from "./ArgusV4Portal.sol"` still resolves and
// 33 test files keep compiling untouched. It also means the coupling this file
// was created to break SURVIVES in every importer that has not been repointed.
// A green `forge build` is therefore not evidence that anything was decoupled.
// The only instrument that can see it is deleting `ArgusV4Portal.sol` and
// building, which is what the error above is.
//
// WHAT IS DELIBERATELY NOT HERE. `V4LaunchParams` stayed with the hookless
// Portal because it is not shared: the hooked line declares its own
// `V4HookedLaunchParams` and never imports it. `IV4PositionManager` and
// `V4PoolKey` stayed in `ArgusV4FeeLocker.sol` and are imported above, which is
// the SAME class of coupling one file over: the hooked line still cannot be
// compiled without `ArgusV4FeeLocker.sol`, and this change does not fix that.
//
// MOVING THESE DECLARATIONS CHANGES NO EXECUTABLE BYTE. Measured rather than
// argued, before and after, on `deployedBytecode.object` for every shipping
// contract, with the CBOR metadata trailer included and again with it stripped.
// The trailer moves because it hashes the source list and the source list
// gained a file; the executable prefix is identical and the byte LENGTH does
// not change, so a length check is blind to the move. The commit that performs
// the move records the hashes.

/// @notice The two v4 singletons this Portal calls, and nothing else.
///
/// @dev HAND-DECLARED, like {IV4PositionManager}, and for the same reason: this
///      repo vendors no v4 library, so an imported interface would typecheck
///      against a package nobody had compared to the deployment. Both functions
///      are executed against the live contracts in
///      `test/fork/ArgusV4PadMeasure.t.sol` before this file relies on them.
interface IV4PoolManager {
    /// @dev `0x6276cbbe`. Permissionless, and it REVERTS `PoolAlreadyInitialized()`
    ///      = `0x7983c051` on a second call - measured, A3.3. That revert is
    ///      the whole safety argument for this Portal's opening price, so it is
    ///      called directly and never through the PositionManager's
    ///      `initializePool`, which SWALLOWS the same failure and returns
    ///      `type(int24).max` (also measured, same test).
    function initialize(V4PoolKey memory key, uint160 sqrtPriceX96) external returns (int24 tick);

    // ---- the dev buy's four, and no more -------------------------------------
    //
    // ONE SWAP NEEDS EXACTLY THESE. `modifyLiquidity` is deliberately absent:
    // this Portal mints through the PositionManager and must never acquire a
    // second way to move a position. Adding it here is how that would start.

    /// @dev Opens the lock and calls `unlockCallback` back on ITS OWN CALLER.
    ///      That is the whole of the callback's first guard - see
    ///      {unlockCallback}.
    function unlock(bytes calldata data) external returns (bytes memory);

    /// @dev Returns a PACKED BalanceDelta, not a tuple: amount0 in the high 128
    ///      bits, amount1 in the low. Decoding it as `(int256,int256)` reads one
    ///      word as two and produces plausible-looking numbers, which is the
    ///      worst kind of wrong.
    function swap(V4PoolKey memory key, V4SwapParams memory params, bytes calldata hookData)
        external
        returns (int256);

    /// @dev THE ERC-20 SETTLE IS THREE STEPS - `sync`, transfer, `settle` - and
    ///      `sync` is not optional on Arc. v4's `settle()` reads the currency to
    ///      settle out of transient storage and treats "nothing synced" as
    ///      NATIVE. Arc's quote is the `0x3600` ERC-20 view, which v4 sees as an
    ///      ordinary token, so settling it without syncing first would credit the
    ///      wrong currency. The proven sequence is `test/fork/SpikeV4Custody.t.sol`'s
    ///      `V4Swapper._resolve`, and this Portal follows it exactly.
    function sync(address currency) external;

    function settle() external payable returns (uint256 paid);

    function take(address currency, address to, uint256 amount) external;
}

/// @notice v4's swap arguments.
/// @dev `amountSpecified` NEGATIVE is exact-input. A positive value does not
///      revert - it asks for an exact OUTPUT of that many tokens, a completely
///      different trade that succeeds. That sign is the single easiest thing to
///      get wrong here.
struct V4SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

/// @dev `PositionManager.permit2()` returns this address on Arc. It is the ONLY
///      route by which the PositionManager can settle a debt owed by a caller
///      other than itself, so a v4 mint from a contract needs an allowance here
///      as well as on the token. A3/A4 measure both halves.
interface IPermit2 {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

/// @dev {IV4PositionManager} plus the one read this Portal needs and the locker
///      does not. Declared by inheritance so the four shared signatures have
///      exactly one definition in `src/`.
interface IV4PositionManagerPad is IV4PositionManager {
    /// @dev `0x75794a3c`. The id the next mint will take; ids start at 1.
    function nextTokenId() external view returns (uint256);
}

/// @dev Read-only mirror of the PoolManager's state, cross-checked against the
///      PoolManager at construction rather than trusted as an address.
///
///      Used for ONE thing: the salt loop's liveness predicate. It is
///      deliberately NOT the safety check - see {_openPool}.
interface IV4StateView {
    /// @dev `0xc815641c`. `sqrtPriceX96 == 0` means the pool has never been
    ///      initialized. A3.2 measures this with a positive control, a negative
    ///      control, and the codeless-target confound.
    function getSlot0(bytes32 poolId)
        external
        view
        returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee);

    /// @dev `0xdc4c90d3`.
    function poolManager() external view returns (address);
}

/// @notice THE TOKEN SEAM. The launch core deploys and initializes a token; it
///         does not care what kind of token it is.
///
/// @dev This Portal launches whatever `tokenImpl` is, through this interface plus
///      the ERC-20 reads named below. `ArgusTaxToken` does NOT satisfy it today
///      and that is a finding rather than an omission. TWO REASONS, AND THE
///      FIRST-ORDER ONE WAS MISSING FROM THIS PARAGRAPH UNTIL AN INDEPENDENT
///      AUDIT NAMED IT:
///        (1) THE INITIALIZERS ARE UNRELATED. This seam is
///            `initialize(string,string,string,uint256,address,address,address,address[])`
///            = `0xc4ee371e`; `ArgusTaxToken.initialize` takes a single
///            `InitParams` struct (src/ArgusTaxToken.sol:174). Different arity,
///            different types, different selector - so it could never be
///            `tokenImpl` whatever `setMainPool` did.
///        (2) `setMainPool(address)` takes a v3 POOL ADDRESS, and under v4 every
///            pool lives inside one singleton and has no address to pass (C-11).
///      Wiring the tax line onto v4 therefore needs BOTH an interface change on a
///      live, deployed token line AND a decision about what `mainPool` becomes -
///      a `PoolId`, a hook, or nothing. Both are product questions and are out of
///      this contract's scope.
///
///      THE SUPPLY DEPENDENCY, DECLARED. The Portal reads
///      `IERC20(token).totalSupply()` once, at the end of {_mintCurve}, and
///      refuses `SupplyNotAnchored` unless it equals the number the curve was
///      priced against. THREE binding requirements on any `tokenImpl` follow,
///      and the third is easy to miss: it must mint EXACTLY `totalSupply` and no
///      more, in `initialize`; it must not inflate during the mint; and IT MUST
///      NOT TREAT `0x...dEaD` AS A BURN ADDRESS, because the residue burn runs
///      before the anchor and a `totalSupply()` that drops there fails the
///      equality on EVERY launch (`test_V4`).
///
///      🔴 AND THE ANCHOR IS A CONSISTENCY CHECK, NOT AN HONESTY CHECK.
///      `totalSupply()` is a view on the clone, so it is a self-report by the
///      contract whose honesty is the question. It closes implementations that
///      are honest in their accounting and dishonest in their distribution - the
///      audit's `test_S8` shape - and NOTHING MORE. A `tokenImpl` that simply
///      reports the asked-for number while crediting ten times that to the
///      creator launches through it with 909 bps of the circulating supply in the
///      curve (`test_V1`, measured against this code, not against a predecessor).
///      NOTHING HERE BOUNDS WHAT IT DOES AFTERWARDS EITHER, and "afterwards"
///      starts inside the launch transaction: an implementation with a mint entry
///      point can dilute a launched curve to any share it likes, in a later block,
///      a later transaction, or the SAME transaction that emitted the three events
///      (`test_V3`). All of it is a property of `tokenImpl` and therefore a
///      DEPLOYER'S choice, and it is written down here rather than assumed
///      because this seam is explicitly swappable.
///
///      COUNT THE INSTANCES, MEASURED 2026-09-04: the number of contracts under
///      `src/` implementing `0xc4ee371e` is ZERO. The only implementation in the
///      repository is `test/utils/ArgusV4LaunchTokenMock.sol`, which is a test
///      double. So the production `tokenImpl` this Portal would be deployed with
///      DOES NOT EXIST YET, and the mitigation an audit reached for - "the
///      intended implementation is fixed-supply, because `ArgusTaxToken` mints
///      once" - is not available, because `ArgusTaxToken` cannot be the
///      implementation (reason 1 above). That is why the anchor is a line of code
///      here rather than a note about the token.
///
///      `extraExempt` is carried even though the launch core has no taxes,
///      because the ONE address a v4 launch must exempt is knowable here and
///      nowhere else: the locker receives the token side of the LP fees straight
///      out of the PoolManager, which a tax token would read as a buy.
interface IArgusV4LaunchToken {
    function initialize(
        string calldata name,
        string calldata symbol,
        string calldata logoURI,
        uint256 totalSupply,
        address supplyRecipient,
        address owner,
        address portal,
        address[] calldata extraExempt
    ) external;
}

/// @notice Socials, artwork and blurb for a launch. Same shape and the same
///         reasoning as {ArgusPortal}'s: the socials ride the event and are never
///         stored; `imageURI` additionally goes into the token because explorers
///         staticcall for it and an event is invisible to them.
///
/// @dev    `description` RIDES THE EVENT AND IS NOT STORED, and that follows from
///         the rule above rather than from wanting it cheap. `imageURI` is in the
///         token because `logo()` is a convention explorers and wallets already
///         staticcall for. There is no equivalent convention for a description -
///         nothing would call a `description()` getter that does not already read
///         our index - so storing it would buy a cold SSTORE per launch and one
///         more entry on a frozen external surface, for a reader that does not
///         exist.
///
///         It is deliberately NOT in {V4LaunchParams} either. That struct is what
///         the launch is PRICED and BUILT from - every field in it changes the
///         pool or the supply. A blurb changes neither.
struct V4TokenMeta {
    string imageURI;
    string website;
    string twitter;
    string telegram;
    string description;
}
