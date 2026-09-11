// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusConstants, ArgusErrors} from "./types/ArgusTypes.sol";
import {ArgusV4LaunchConfig, RewardMode} from "./ArgusV4LaunchConfig.sol";
import {ArgusV4RewardTracker6} from "./ArgusV4RewardTracker6.sol";
import {IArgusV4LaunchToken7} from "./interfaces/IArgusV4LaunchToken7.sol";

/// @title ArgusV4LaunchToken7
/// @notice The `tokenImpl` for {ArgusV4Portal7}: {ArgusV4LaunchToken6} with the
///         reward PAYOUT asset passed separately from the PAIRING asset.
///
/// @dev ------------------------------------------------------------------
///      WHAT CHANGED FROM #6, AND NOTHING ELSE DID
///      ------------------------------------------------------------------
///      A copy of {ArgusV4LaunchToken6}, Portal #6's deployed `tokenImpl`, which
///      is not edited. Three changes (SPEC_PORTAL7.md §2.1):
///
///        1. {initialize} takes a TENTH argument, `payoutAsset_`, and a
///           `RewardMode.QUOTE` tracker pays in THAT rather than in the ninth,
///           `quoteAsset_`. Portal #7 passes the pool quote when the quote is
///           keep-listed and USDC when it is not (SPEC_QUOTE_AUTO_ADMISSION.md
///           §5b). {quoteAsset} still stores the ninth argument, so it still
///           answers what the pool is paired against. That is the whole reason
///           this contract exists instead of reusing #6's token with USDC as its
///           ninth argument (qa-11 §2.3, option ii, the owner's ruling).
///        2. `payoutAsset_` must be `quoteAsset_` or {defaultQuoteAsset}, and is
///           refused otherwise ({PayoutAssetNotAllowed}). Those are the only two
///           values Portal #7 passes, and a tracker paying a third asset could
///           not be funded by the splitter, which pays holders only in the quote,
///           in USDC, or in the token.
///        3. `extraExempt` is `memory`, for the stack. See {initialize}.
///
///      THE TRACKER IS UNCHANGED. The constructor creates the same
///      {ArgusV4RewardTracker6} Portal #6's token creates. Its {receive} accepts
///      native only when its payout asset is Arc USDC, which under Portal #7 is
///      true of every non-keep QUOTE launch as well as of every USDC one.
///
///      THE TESTS NAMED BELOW RUN AGAINST THE ORIGINALS. Every `test_*` cited in
///      the text carried over from #6 and #5 was written against those contracts.
///      What executes against THIS contract is
///      `test/unit/ArgusV4LaunchToken7.t.sol`, which ports #6's nineteen and adds
///      the payout-argument cases and the no-mint and no-owner-power guarantees.
///
///      ------------------------------------------------------------------
///      #6's HEADER, CARRIED OVER
///      ------------------------------------------------------------------
///      {ArgusV4LaunchToken} WITH THE QUOTE MOVED FROM THE IMPLEMENTATION TO THE
///      CLONE. That contract is Portal #5's deployed `tokenImpl` and is not
///      edited; this is a copy (SPEC_PORTAL6.md §2.5). The original holds
///      `quoteAsset` as an IMMUTABLE, so every clone reads one value, and its
///      `_wireRewards` makes that value the payout asset of every
///      `RewardMode.QUOTE` tracker. Behind a Portal that admits a quote per
///      launch, that is a dividend paid in USDC by a launch that only ever
///      collects its own quote. Four changes, and nothing else differs:
///
///        1. The immutable stays, renamed {defaultQuoteAsset}: the quote this
///           implementation was built for, and the one value a Portal can check
///           at deploy. NOTHING in this contract reads it after the constructor.
///        2. {initialize} takes a NINTH argument, `quoteAsset_`, stored per clone
///           as {quoteAsset} and handed to {_wireRewards}. A QUOTE tracker pays
///           in THAT. The selector moves from `0xc4ee371e` to `0x92e481f4`,
///           fixed by {IArgusV4LaunchToken6}, which this contract inherits.
///        3. The tracker implementation is CREATED by the constructor, not passed
///           in. {ArgusV4RewardTracker6-initialize} has the same selector as the
///           original tracker's, so a deploy that handed this token the OLD
///           tracker would compile, deploy and launch, and the only symptom would
///           be native stranded in a non-USDC QUOTE tracker. With no argument
///           there is nothing to hand it. Read the address from {trackerImpl}.
///        4. The tracker is {ArgusV4RewardTracker6}, whose {receive} accepts
///           native only when the payout asset is Arc USDC.
///
///      The exemption set is unchanged and is written exactly as before.
///
///      THE TESTS NAMED BELOW RUN AGAINST THE ORIGINAL. Every `test_*` cited in
///      the text carried over from {ArgusV4LaunchToken} was written against that
///      contract and still executes against it. They describe this code because
///      it is that code outside the four changes; they do not execute it. What
///      executes against THIS contract is `test/unit/ArgusV4LaunchToken6.t.sol`.
///
///      ------------------------------------------------------------------
///      THE THREE BINDING REQUIREMENTS, QUOTED AND SATISFIED
///      ------------------------------------------------------------------
///      `ArgusV4Portal`'s note on {IArgusV4LaunchToken} states them:
///
///        "THREE binding requirements on any `tokenImpl` follow, and the third is
///         easy to miss: it must mint EXACTLY `totalSupply` and no more, in
///         `initialize`; it must not inflate during the mint; and IT MUST NOT
///         TREAT `0x...dEaD` AS A BURN ADDRESS"
///
///      R1 - MINT EXACTLY `totalSupply`, IN `initialize`. {initialize} calls
///      `_mint(supplyRecipient, totalSupply_)` exactly once and there is no other
///      `_mint` in this contract. Pinned by `test_R1_exactSupplyIsMinted`.
///
///      R2 - DO NOT INFLATE DURING THE MINT. {_update} moves balances and calls
///      the tracker; it never mints, and this contract has NO mint entry point of
///      any kind - not owner-gated, not portal-gated, none. Pinned by
///      `test_R2_totalSupplyIsConstantAcrossTheWholeLaunch`, which reads
///      `totalSupply()` before and after a real Portal launch.
///
///      R3 - `0x...dEaD` IS AN ORDINARY HOLDER. It is deliberately NOT special
///      anywhere in this file: no burn-on-transfer, no `_burn`, no exclusion from
///      `totalSupply()`. `ArgusV4Portal._mintCurve` transfers the rounding residue
///      there BEFORE reading the anchor, so a token that
///      burned on transfer to that address would fail `SupplyNotAnchored` on EVERY
///      launch - the Portal measured the largest residue at 254,169,568 wei out of
///      1e27. Pinned by `test_R3_deadIsAnOrdinaryHolder`.
///
///      🔴 AND THE ANCHOR IS A CONSISTENCY CHECK, NOT AN HONESTY CHECK, SO THE
///      REQUIREMENTS ABOVE ARE NOT WHAT MAKES THIS TOKEN SAFE. The same note is
///      explicit that a `tokenImpl` reporting the asked-for supply while
///      crediting ten times that to the creator launches cleanly, and that an
///      implementation with a mint entry point can dilute the curve in the SAME
///      transaction. Those are properties of the implementation and this is the
///      implementation, so they are answered here rather than by the Portal:
///      exactly one `_mint`, to exactly the address the Portal names, and no
///      second credit to anybody. `test_H1_noHiddenPremint` and
///      `test_H2_noMintEntryPointExists` are the two that hold it.
///
///      ------------------------------------------------------------------
///      NO TRANSFER TAX, AND IT IS NOT A PREFERENCE
///      ------------------------------------------------------------------
///      A transfer-based tax cannot survive Uniswap v4. A trader may take swap
///      proceeds as an ERC-6909 CLAIM against the PoolManager, in which case no
///      ERC-20 `transfer` of this token happens at all, {_update} never runs, and
///      a tax jar stays empty. Re-measured for this contract at the pin in
///      `V4_LAUNCH_TOKEN_REPORT.md` §2, with a positive control in the same run:
///      the identical token taxes an ERC-20-settled swap and does not tax a
///      claim-settled one, so the instrument can detect a tax and the absence is
///      a finding rather than a silence.
///      So the tax is not implemented, disabled or left at zero - it is ABSENT,
///      and the reward stream is funded from outside this contract instead. See
///      {ArgusV4RewardTracker6-deposit} and §5 of the report.
///
///      ------------------------------------------------------------------
///      IMMUTABLES HERE, AND WHY THAT IS THE OPPOSITE OF `ArgusTaxToken`
///      ------------------------------------------------------------------
///      `ArgusTaxToken`'s header says "Nothing here is `immutable`" because an
///      immutable lives in the IMPLEMENTATION's runtime code, so every clone reads
///      the implementation's value - the same tax rate, the same creator wallet,
///      on every launch. That reasoning is correct and it is about PER-LAUNCH
///      config. The four immutables below are per-DEPLOYMENT constants: the same
///      tracker implementation, the same PoolManager, the same DEFAULT quote and
///      the same config registry for every launch this pad will ever do. For
///      those, a clone reading the implementation's value is exactly the wanted
///      behaviour and it saves cold SLOADs on every launch.
///      THE LAUNCH'S QUOTE IS NO LONGER ONE OF THEM, and that is `ArgusTaxToken`'s
///      reasoning applied rather than overturned: once a Portal admits a quote per
///      launch, the quote is per-launch config, and per-launch config lives in
///      storage. On the original it was an immutable because its Portal could only
///      ever name one.
///      That a clone really does read the four is not assumed:
///      `test_C1_aCloneReadsTheImplementationsImmutables` asserts it.
///      Everything that varies per launch - name, symbol, supply, owner, reward
///      mode, quote - is in storage, written once by {initialize}.
contract ArgusV4LaunchToken7 is ERC20, IArgusV4LaunchToken7 {
    /// @dev Gas ceiling on each {ArgusV4RewardTracker6-setShare}.
    ///
    ///      LOWER THAN {ArgusTaxToken-SHARE_SYNC_GAS}'s 200,000 ON PURPOSE, and
    ///      the reason is P-3 of the tracker: the ~113k path where the v3 tracker
    ///      first LEARNS the pool address and un-counts a share it had already
    ///      credited does not exist here, because the excluded venue is passed in
    ///      at initialize and there is no lazy discovery on the transfer path.
    ///      What remains is the early-out (~2.5k), the ordinary update, and a
    ///      first-time holder's three cold SSTOREs plus the one-off
    ///      `totalSupply()` staticcall.
    ///
    ///      Undersizing this is SILENT and permanent: the try/catch swallows the
    ///      out-of-gas, the transfer succeeds, and that holder's share is never
    ///      recorded. `test_G1_shareSyncGasClearsTheMeasuredWorstCase` measures
    ///      the real worst case and asserts this constant clears it, so the
    ///      number is checked against the code rather than against a comment.
    uint256 private constant SHARE_SYNC_GAS = 120_000;

    // ----------------------------------------------------------- immutables --
    //
    // Per-DEPLOYMENT, not per-launch. See the contract note.

    // forge-lint: disable-start(screaming-snake-case-immutable)

    /// @notice The EIP-1167 target every launch's reward tracker is cloned from.
    /// @dev Created by the constructor, never passed in - change 3 in the contract
    ///      note. A contract-created address, so it is not a top-level deployment:
    ///      a verifier or a deploy script reads it from here.
    address public immutable trackerImpl;

    /// @notice The v4 PoolManager singleton - the venue, and the one address the
    ///         reward denominator must exclude.
    ///
    /// @dev 🔴 THE EXCLUSION IS UNAVOIDABLY BROADER THAN "THE POOL", AND THAT IS
    ///      THE ONE COST OF REWARDS ON v4. Under v3 the pool is a contract with
    ///      its own address and excluding it excludes exactly the pool's
    ///      inventory. Under v4 there is no pool contract: this ONE address holds
    ///      every pool's inventory on the chain AND every ERC-20-6909 claim
    ///      balance any user has chosen to leave inside the PoolManager. So
    ///      excluding it also excludes a real holder who holds a claim rather than
    ///      the token.
    ///
    ///      The behaviour is disclosed rather than worked around, and the
    ///      workaround is a holder's to take: REDEEM THE CLAIM INTO THE ORDINARY
    ///      TOKEN AND THE SHARE APPEARS. Redemption is an ERC-20 transfer out of
    ///      the PoolManager, so it runs {_update} and {ArgusV4RewardTracker6-setShare}
    ///      like any other receipt. Constructed and then restored in
    ///      `test_X1_aClaimHolderIsExcluded` / `test_X2_redemptionRestoresTheShare`,
    ///      and §4 of the report gives the measured cost.
    address public immutable poolManager;

    /// @notice The quote asset this implementation was built for: the Portal's
    ///         default, the one a launch uses unless it is admitted under another.
    /// @dev NOT what a launch pays rewards in - that is {quoteAsset}, per clone.
    ///      Kept for one reader: a Portal cross-checks it against its own default
    ///      at deploy, so a `tokenImpl` built for a different default is refused
    ///      before any launch. Nothing in this contract reads it after the
    ///      constructor.
    address public immutable defaultQuoteAsset;

    /// @notice Where a creator writes the reward config for their own next launch.
    /// @dev Read ONCE, during {initialize}, keyed by `owner` - which
    ///      the Portal's `_deployParts` sets to its own `msg.sender`, so the key is
    ///      the creator that signed the launch. See {ArgusV4LaunchConfig} for why the config cannot ride
    ///      the seam.
    ArgusV4LaunchConfig public immutable launchConfig;

    // forge-lint: disable-end(screaming-snake-case-immutable)

    // -------------------------------------------------------------- storage --

    string private _tokenName;
    string private _tokenSymbol;
    string private _logoURI;

    /// @notice The creator, as the Portal reported it.
    ///
    /// @dev 🔴 A LABEL, NOT A ROLE. Nothing in this contract is gated on it:
    ///      there is no `onlyOwner`, no `reduceTaxes` (there are no taxes), no
    ///      `renounce` (there is nothing to renounce) and no mint. It is stored
    ///      for two uses and no others - it is the key {_wireRewards} reads the
    ///      creator's config under, and it is what explorers and this pad's front
    ///      end display. `test_H3_ownerHasNoPowers` enumerates every
    ///      state-changing entry point and asserts none of them consults it after
    ///      {initialize}.
    address public owner;

    /// @notice The Portal that launched this token.
    address public portal;

    /// @notice The quote asset THIS launch was admitted under and paired
    ///         against, as the Portal passed it.
    /// @dev NOT NECESSARILY WHAT A `RewardMode.QUOTE` TRACKER PAYS IN, and that
    ///      is change 1. Under Portal #7 a non-keep quote's tracker pays USDC;
    ///      read the tracker's own `payoutAsset()` for the payout. This getter
    ///      keeps answering the pairing, which is what "paired against" means to
    ///      every reader that already calls it.
    ///
    ///      Per clone, written once by {initialize}, never zero on a clone.
    ///      `address(0)` on the IMPLEMENTATION, and that is deliberate: a Portal
    ///      that still reads `quoteAsset()` off the implementation for its
    ///      deploy-time check gets zero and refuses, loudly, rather than accepting
    ///      a token whose quote it has misread. Such a Portal must read
    ///      {defaultQuoteAsset}. NOTHING here assumes its decimals; see the
    ///      tracker's P-2.
    address public quoteAsset;

    /// @notice This launch's reward tracker, or `address(0)` under
    ///         `RewardMode.NONE`.
    address public rewardTracker;

    /// @notice The mode this launch was configured with.
    RewardMode public rewardMode;

    bool private _initialized;

    /// @notice Addresses whose balances are not counted as reward shares.
    /// @dev Mirrors what the tracker was initialized with. Fixed forever: there
    ///      is deliberately no setter, so an exemption can never be handed out or
    ///      revoked after launch. Same discipline as
    ///      `ArgusTaxToken`'s `isExempt`.
    mapping(address account => bool) public isExempt;

    // --------------------------------------------------------------- events --

    /// @dev Emitted instead of reverting when the tracker misbehaves. A revert
    ///      here would revert the transfer - and on the launch path, the launch.
    event ShareSyncFailed(address indexed user);

    event RewardTrackerCreated(address indexed tracker, RewardMode mode, address payoutAsset);

    // --------------------------------------------------------------- errors --

    /// @dev {initialize}'s tenth argument was neither the launch's quote nor
    ///      {defaultQuoteAsset}. Change 2 in the contract note.
    error PayoutAssetNotAllowed();

    // ---------------------------------------------------------- constructor --

    /// @dev Locks the implementation. A clone gets fresh storage and initializes
    ///      normally; the implementation can never be initialized, so nobody can
    ///      take ownership of the address every clone points at. `ArgusV4Portal`
    ///      depends on this - `_deployParts` clones and initializes in one
    ///      transaction precisely because an un-run `initialize` is claimable.
    constructor(address poolManager_, address defaultQuoteAsset_, ArgusV4LaunchConfig launchConfig_)
        ERC20("", "")
    {
        if (
            poolManager_ == address(0) || defaultQuoteAsset_ == address(0)
                || address(launchConfig_) == address(0)
        ) revert ArgusErrors.ZeroAddress();

        // Change 3. The tracker this token clones is the one it creates, so the
        // pairing is a fact of this bytecode rather than of a deploy argument.
        // Its own constructor locks it, exactly as this one locks this.
        trackerImpl = address(new ArgusV4RewardTracker6());
        poolManager = poolManager_;
        defaultQuoteAsset = defaultQuoteAsset_;
        launchConfig = launchConfig_;

        _initialized = true;
    }

    // ---------------------------------------------------------- initialize --

    /// @notice The seam.
    ///         `initialize(string,string,string,uint256,address,address,address,address[],address,address)`.
    ///
    /// @dev THE SIGNATURE IS FIXED BY {IArgusV4LaunchToken7}, which this contract
    ///      inherits, so a drift is a compile error. `test_S1` in
    ///      `ArgusV4LaunchToken7.t.sol` also asserts the literal, so changing the
    ///      interface and this function together is still a red test.
    ///
    ///      `quoteAsset_` is the ninth argument, as on #6: the asset the Portal
    ///      admitted this launch under and paired its pool against. Stored as
    ///      {quoteAsset} and read by nothing on the payout path. Zero is refused.
    ///
    ///      `payoutAsset_` is the tenth and the only new one: what a
    ///      `RewardMode.QUOTE` tracker pays holders in. It must be `quoteAsset_`
    ///      (a keep-listed quote, or the default) or {defaultQuoteAsset} (USDC,
    ///      for a quote that is converted). Anything else, zero included, is
    ///      {PayoutAssetNotAllowed}. Checked under every mode, so a Portal that
    ///      passes a wrong value fails on its first launch rather than on its
    ///      first QUOTE-mode launch.
    ///
    ///      The three strings are `memory` where the original's are `calldata`,
    ///      and that is the stack rather than a preference: nine arguments with
    ///      three calldata strings and a calldata array are one slot too deep for
    ///      the legacy code generator INSIDE THE ABI DECODER (`forge build`:
    ///      "Stack too deep ... dataEnd"), and `via_ir` is not this repository's
    ///      setting. A `memory` string is one stack slot, a `calldata` one is two.
    ///      The TENTH argument is paid for the same way: `extraExempt` moves to
    ///      `memory` as well, which is one more slot freed. Data location is not
    ///      part of the ABI, so the selector does not depend on it.
    ///
    ///      `extraExempt` carries the fee locker on a Portal launch, and the
    ///      Portal's note says why it is the one address a v4 launch must exempt:
    ///      "the locker receives the token side of the LP fees straight out of the
    ///      PoolManager, which a tax token would read as a buy"
    ///      (`ArgusV4Portal`'s note on {IArgusV4LaunchToken}). This token has no tax, so there is
    ///      no buy to misread - but the locker must still be out of the reward
    ///      denominator, because it is handed the token side of every fee harvest
    ///      and would otherwise accrue rewards on value it is about to burn. The
    ///      list is passed straight through to the tracker.
    function initialize(
        string memory name_,
        string memory symbol_,
        string memory logoURI_,
        uint256 totalSupply_,
        address supplyRecipient,
        address owner_,
        address portal_,
        address[] memory extraExempt,
        address quoteAsset_,
        address payoutAsset_
    ) external {
        if (_initialized) revert ArgusErrors.AlreadyInitialized();
        _initialized = true;

        if (
            portal_ == address(0) || supplyRecipient == address(0) || totalSupply_ == 0
                || quoteAsset_ == address(0)
        ) {
            revert ArgusErrors.ZeroAddress();
        }
        // Change 2. The two values Portal #7 can pass, and nothing else.
        if (payoutAsset_ != quoteAsset_ && payoutAsset_ != defaultQuoteAsset) revert PayoutAssetNotAllowed();

        _tokenName = name_;
        _tokenSymbol = symbol_;
        _logoURI = logoURI_;
        owner = owner_;
        portal = portal_;
        quoteAsset = quoteAsset_;

        // The exempt set, in one place, and it is the tracker's exclusion set
        // too. `address(this)` and the venue are here for the same reason they
        // are in the tracker; the caller-supplied entries are the locker.
        isExempt[address(this)] = true;
        isExempt[portal_] = true;
        isExempt[poolManager] = true;
        isExempt[ArgusConstants.DEAD] = true;
        isExempt[address(0)] = true;
        for (uint256 i; i < extraExempt.length; ++i) {
            if (extraExempt[i] != address(0)) isExempt[extraExempt[i]] = true;
        }

        // ONE list, written to the token's own set and handed to the tracker, so
        // the two sets are equal by construction. See the tracker's {initialize}.
        address[] memory exempt = new address[](extraExempt.length + 1);
        exempt[0] = portal_;
        for (uint256 i; i < extraExempt.length; ++i) {
            exempt[i + 1] = extraExempt[i];
        }

        _wireRewards(owner_, payoutAsset_, exempt);

        // R1. EXACTLY ONCE, EXACTLY THIS MUCH, AND NOWHERE ELSE IN THIS
        // CONTRACT. Last, so the tracker exists before the first balance moves
        // and the mint itself is a share update like any other.
        _mint(supplyRecipient, totalSupply_);
    }

    /// @dev Resolve the creator's config and clone a tracker if they asked for
    ///      one. Split from {initialize} for the stack, and because the whole of
    ///      "how does a frozen seam carry a per-launch flag" is one function.
    ///
    ///      A CONFIG READ MUST NOT BE ABLE TO FAIL A LAUNCH. The registry is
    ///      ownerless and has no failure mode of its own, but it is an external
    ///      call from inside the launch transaction, so it is wrapped: a registry
    ///      that somehow cannot answer yields `RewardMode.NONE` and the launch
    ///      proceeds without rewards. Losing rewards is recoverable by launching
    ///      again; a launch that reverts after the Portal has already deployed a
    ///      locker is not.
    function _wireRewards(address owner_, address payoutAsset_, address[] memory exempt) private {
        if (owner_ == address(0)) return;

        RewardMode m;
        uint96 minShare;
        try launchConfig.configFor(owner_) returns (RewardMode m_, uint96 s_) {
            m = m_;
            minShare = s_;
        } catch {
            return;
        }
        if (m == RewardMode.NONE) return;

        // THE WHOLE OF THE MODE, AND IT IS ONE TERNARY. See the tracker's P-1.
        // `payoutAsset_` is what Portal #7 decided holders are paid in - the
        // launch's quote when it is keep-listed, USDC when it is converted - and
        // NOT `quoteAsset_`: the one operand this copy exists to change.
        address payoutAsset = m == RewardMode.IN_KIND ? address(this) : payoutAsset_;

        address tracker = Clones.clone(trackerImpl);
        ArgusV4RewardTracker6(payable(tracker))
            .initialize(address(this), payoutAsset, poolManager, m, minShare, exempt);

        rewardTracker = tracker;
        rewardMode = m;

        // The tracker is a party to token transfers under `IN_KIND` and holds a
        // float it owes out, so it must never be a shareholder itself. It
        // excludes itself; this mirrors it on the token so the two sets agree.
        isExempt[tracker] = true;

        emit RewardTrackerCreated(tracker, m, payoutAsset);
    }

    // ------------------------------------------------------------- metadata --

    /// @dev ERC20's `_name`/`_symbol` are written by ITS constructor, which never
    ///      runs for a clone - a clone would report the implementation's empty
    ///      strings. These read our own storage instead.
    function name() public view override returns (string memory) {
        return _tokenName;
    }

    function symbol() public view override returns (string memory) {
        return _tokenSymbol;
    }

    /// @notice The token's artwork, as a URI.
    /// @dev THE NAME IS THE FEATURE, exactly as in `ArgusTaxToken`: `logo()` is
    ///      selector `0xfb7f21eb` and it is the first thing explorers, wallets and
    ///      this repository's own `tools/arc-tokens.mjs` staticcall for a token's
    ///      art. A token that only emits its image in a launch event is invisible
    ///      to all of them.
    function logo() external view returns (string memory) {
        return _logoURI;
    }

    // -------------------------------------------------------- transfer hook --

    /// @notice The ONLY override, and it takes nothing.
    ///
    /// @dev `V4_DESIGN_CONSTRAINTS.md` §7.3 item 8 asks what replaces the
    ///      dividend tracker's balance feed once the `_update` override is removed
    ///      to drop the tax. THIS IS THE ANSWER, AND IT IS THAT THE OVERRIDE
    ///      STAYS AND THE TAX GOES. The feed was never the tax's passenger; they
    ///      merely shared a function. What is left moves no value, takes no fee
    ///      and can refuse no transfer - it reports two post-transfer balances to
    ///      the tracker and returns.
    ///
    ///      Extends OpenZeppelin's {ERC20} DIRECTLY and that is load-bearing, for
    ///      the reason `ArgusTaxToken`'s header records: an earlier token in this
    ///      codebase inserted itself into a three-deep chain and its `_update`
    ///      override became a silent no-op, because `super._update` resolved to a
    ///      sibling base rather than to ERC20. Nothing reverted. One base, one
    ///      unambiguous `super`.
    ///
    ///      `super` FIRST, ALWAYS. The tracker settles against the POST-transfer
    ///      balance - see {ArgusV4RewardTracker6-setShare} - so reading before the
    ///      move would reprice the window that just closed. Mutating this order is
    ///      mutant M4 and it goes red.
    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);

        address tracker = rewardTracker;
        if (tracker == address(0)) return;

        // A mint has `from == 0` and a burn `to == 0`; neither is a holder and
        // both are excluded in the tracker anyway. Skipped here so the launch
        // mint does not pay for a call whose answer is known.
        if (from != address(0)) _trySetShare(tracker, from);
        if (to != address(0)) _trySetShare(tracker, to);
    }

    /// @dev Best-effort, gas-capped, never bubbling. A reverting or gas-hungry
    ///      tracker must not be able to brick every transfer of this token -
    ///      including the Portal's own curve mint, which would strand a launch
    ///      after the supply had already left.
    ///
    ///      THE COST OF SWALLOWING IS REAL AND IS NAMED RATHER THAN HIDDEN: a
    ///      swallowed failure means that holder's share is silently not recorded,
    ///      they earn nothing from then on, and `totalShares` is wrong. The event
    ///      is the only signal. {SHARE_SYNC_GAS} is sized against measured cost
    ///      for exactly this reason.
    function _trySetShare(address tracker, address user) private {
        try ArgusV4RewardTracker6(payable(tracker)).setShare{gas: SHARE_SYNC_GAS}(user, balanceOf(user)) {}
        catch {
            emit ShareSyncFailed(user);
        }
    }
}
