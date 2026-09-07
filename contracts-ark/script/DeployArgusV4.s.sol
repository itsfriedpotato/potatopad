// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";

import {ArgusV4FeeLocker} from "../src/ArgusV4FeeLocker.sol";
import {ArgusV4LaunchConfig} from "../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken} from "../src/ArgusV4LaunchToken.sol";
import {ArgusV4Portal, IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../src/ArgusV4Portal.sol";
import {ArgusV4RewardTracker} from "../src/ArgusV4RewardTracker.sol";
import {ArgusUnits} from "../src/libraries/ArgusUnits.sol";
import {ArgusConstants} from "../src/types/ArgusTypes.sol";

/// @title DeployArgusV4
/// @notice The one-time infrastructure deploy for the Argus **v4** launchpad:
///         the reward-config registry, two clone implementations, the launch
///         token implementation and the {ArgusV4Portal} that mints from them.
///
/// @dev THIS SCRIPT EXISTS BECAUSE THE v4 LINE HAD NO DEPLOYMENT PATH AT ALL.
///      `DEPLOYED.md` records the v3 tax line and no v4 address; a `grep` for
///      any of the five contract names across `script/` returned zero hits
///      before this file. `ARGUS_V4_LAUNCH_TOKEN_DEPLOY_GAP.md` sizes that gap
///      and its §4 is the list of assertions implemented below, item by item.
///
///      ------------------------------------------------------------------
///      WHY A PREFLIGHT IS WORTH MORE HERE THAN ON THE v3 LINE
///      ------------------------------------------------------------------
///      {ArgusV4LaunchToken} carries FOUR constructor immutables with no setter
///      anywhere - eight setter spellings were probed against a live launched
///      token and none is reachable. THREE OF THE FOUR ARE SILENT WHEN WRONG:
///
///        - `poolManager` wired to a wrong-but-live venue launches cleanly and
///          leaves the REAL venue in the reward denominator forever.
///        - `poolManager` with no code at all launches cleanly.
///        - `trackerImpl` with no code at all launches cleanly and installs a
///          DEAD tracker: `Clones.clone` of a codeless target is a valid
///          EIP-1167 proxy, a DELEGATECALL to a codeless target SUCCEEDS
///          returning empty data, and `initialize` returns no values, so there
///          is nothing to decode and nothing to fail on.
///        - `quoteAsset` wired to a foreign live ERC-20 is adopted as the payout
///          asset silently.
///
///      Only `launchConfig` is loud in both probed shapes. A wrong wiring is not
///      repairable: it means a new token implementation, a new Portal, and
///      abandoning every token launched in between.
///
///      ------------------------------------------------------------------
///      WHAT THE ASSERTIONS ACTUALLY GUARANTEE - STATED PRECISELY
///      ------------------------------------------------------------------
///      `forge script` simulates the WHOLE script against forked live state and
///      only then broadcasts the transactions it recorded. So a `require` in
///      {_preflight} or {_postflight} that fails aborts the run with NOTHING
///      broadcast. That is the protection: the assertions gate the broadcast,
///      not each individual transaction.
///
///      IT IS NOT PER-TRANSACTION ATOMICITY AND THIS FILE DOES NOT CLAIM IT.
///      Five `new` expressions are five transactions. `--skip-simulation` and
///      `--resume` both route around the gate; `DEPLOY_V4.md` forbids them and
///      says why. The one cross-check that IS enforced on chain, inside a single
///      transaction, is the Portal's own constructor:
///      `if (stateView_.poolManager() != address(poolManager_)) revert
///      InvalidConfig();` (`ArgusV4Portal.sol:511`).
///
///      Two structural defences sit under the assertions rather than beside
///      them, and they are why {_postflight} should be redundant on a correct
///      run:
///
///        1. ONE CONSTANT, TWO CONSTRUCTORS. {POOL_MANAGER} is a constant of
///           this file and is passed to BOTH the token implementation and the
///           Portal. §4 item 4 - `token.poolManager() == portal.poolManager()` -
///           is therefore true by construction here. It is asserted anyway,
///           because the assertion is what survives someone later making either
///           side env-driven, and because an assertion that cannot fail today is
///           still the thing that fails the day the code changes.
///        2. NO ENV SURFACE FOR ANY ADDRESS IN THE v4 STACK. The PoolManager,
///           PositionManager, StateView and quote asset are constants, for the
///           same reason `DeployArgusInfra` hardcodes the v3 factory and NPM:
///           there is no correct value to choose, only a correct value to copy.
///           Exactly three values come from the environment, and none is an
///           address in the Uniswap stack: the treasury and the two `uint16`s.
///
///      ------------------------------------------------------------------
///      THE ADDRESSES BELOW WERE MEASURED LIVE, NOT TRANSCRIBED
///      ------------------------------------------------------------------
///      Every one was read from `rpc.arc-scan.org` on 2026-09-06 at head block
///      19,470,684, and the PoolManager in particular was RESOLVED rather than
///      copied - there are two contracts on Arc with the PoolManager's exact
///      24,009-byte runtime, and every census in this engagement before this run
///      hardcoded one of them and could not have seen the other. See
///      `ARGUS_V4_DEPLOY_SCRIPT_REPORT.md` §1 for the resolution and for what
///      the second contract turned out to be. The short version:
///
///        - the two are the SAME COMPILED CONTRACT. Their initcodes are
///          byte-identical except for the 20-byte `initialOwner` constructor
///          argument, and their runtimes differ in exactly 20 bytes at one
///          offset - each carrying its OWN address, which is `NoDelegateCall`'s
///          immutable. Neither is a fork and neither is an impostor.
///        - {POOL_MANAGER} is the one at CREATE2 salt 0 through the
///          deterministic deployer `0x4e59b448...`, reproduced locally from the
///          initcode; it is named by the live StateView, the live
///          PositionManager and the live UniversalRouter; it holds $22,463.54 of
///          quote inventory; and Uniswap's own `UniswapX/playbook/chains/arc.md`
///          names it and names an owner that matches the one read on chain.
///        - the other, `0x5c72fbe6...`, is an EOA `CREATE` from two months later
///          with its ownership renounced, ONE pool ever initialized on it (a
///          HOOKED, fee-0/spacing-60 pool this Portal could not use), all
///          activity inside a two-hour window, and $0.000832 of inventory.
///
///      ------------------------------------------------------------------
///      HOW TO RUN IT
///      ------------------------------------------------------------------
///      Rehearse first. The fork test drives THIS script's own functions - not a
///      copy of them - against real Arc state, then launches a token through the
///      Portal it built and asserts the resulting tracker's three fields:
///
///        forge test --match-path 'test/fork/DeployArgusV4Script.t.sol' -vv
///
///      Then broadcast:
///
///        forge script script/DeployArgusV4.s.sol --rpc-url $ARC_RPC_URL \
///          --broadcast --private-key $ARK_DEPLOYER_KEY
///
///      NOTHING HERE MOVES USDC OR ANY TOKEN. Five `new` expressions and one
///      external view call the Portal's constructor makes. So the `0xef`
///      precompile problem that forces `ARK_SKIP_LP_MINT=true` on `DeployArgus`
///      does not exist on this script and it can simulate and broadcast in one
///      go. The full runbook, including what to do when an assertion fires, is
///      `DEPLOY_V4.md`.
///
///      ------------------------------------------------------------------
///      🔴 THE CONSTRUCTOR ENDS IN TWO ADJACENT `uint16`s AND A TRANSPOSITION
///         TYPECHECKS
///      ------------------------------------------------------------------
///      `ArgusV4Portal`'s constructor ends `..., address treasury_, uint16
///      lockerTreasuryBps_, uint16 devBuyMaxBps_`. The two are the same type and
///      next to each other, so swapping them compiles, and at any pair of
///      plausible values it also CONSTRUCTS: both are bounded above by
///      `ArgusConstants.BPS` and nothing relates them.
///
///      What deploys is a Portal taking the dev-buy number as its permanent
///      share of every LP fee stream it ever earns, and the treasury number as
///      the most of their own supply a creator may take at launch. Neither has a
///      setter. This defect is the same shape as the one the HOOKED line's
///      script records, and it was introduced on both Portals on the same day.
///
///      🔴 THE BOUNDS ARE NOT SYMMETRIC, AND THAT IS WHY THE TWO MUST NEVER BE
///      TREATED AS INTERCHANGEABLE. `lockerTreasuryBps` is `[0, 10000]` and ZERO
///      IS LEGAL AND MEANINGFUL - the treasury takes nothing from LP fees.
///      `devBuyMaxBps` is `[1, 10000]` and ZERO IS REFUSED, because a ceiling of
///      zero is a feature switch wearing a bound. One consequence is worth
///      naming: a deployment that MEANT `lockerTreasuryBps = 0` is protected
///      from the swap by accident, because the swap puts that `0` where the
///      constructor refuses it. Every non-zero intent is unprotected.
///
///      WHAT THIS SCRIPT CATCHES, AND WHAT IT DOES NOT. Two shapes, and only one
///      of them is a script's to see:
///
///        A. THE CALL SITE SWAPPED - `_deployPortal` passing the two arguments
///           in the wrong order. CAUGHT, by the two read-backs in
///           {_postflight}: the Portal reports one number and `Config` holds the
///           other, so both fire by name and the operator learns it was a swap
///           rather than one wrong value. `test_C15b` builds it and watches.
///           🔴 It is caught only because the two configured values DIFFER. The
///           suite's `_config` uses 2,750 and 10,000 for that reason.
///
///        B. THE VALUES SWAPPED IN `.env`, or read into the wrong `Config`
///           field. NOT CAUGHT, AND NOT CATCHABLE HERE. The Portal and the
///           config agree perfectly; every assertion in this file passes. This
///           script compares the chain against what it was told, and shape B is
///           a case where it was told the wrong thing.
///
///           The only instrument against B is a human comparing both numbers
///           against what they MEANT, which is `DEPLOY_V4.md` §6 items 5 and 6.
///           Those items were worded as "the number you put in `.env`" - which
///           shape B passes - and now say to check them against intent and warn
///           that the two are transposable. The hooked line closes B in the
///           script instead, with an exact-value constant reviewed as source;
///           this line has no reviewed value to assert, because §2.1 records
///           that `0` is a legal choice here and no number has been fixed on.
contract DeployArgusV4 is Script {
    /*//////////////////////////////////////////////////////////////
                       THE CHAIN AND THE v4 STACK
    //////////////////////////////////////////////////////////////*/

    /// @dev Arc mainnet. Hardcoded for the same reason `DeployArgusInfra`
    ///      hardcodes it: this script publishes permanent public contracts, so
    ///      pointing it at the wrong chain by typo is not an acceptable failure
    ///      mode. A fork reports the forked chain's id, so a rehearsal satisfies
    ///      the check for free.
    uint256 internal constant ARC_CHAIN_ID = 5042;

    /// @dev The Uniswap v4 PoolManager singleton on Arc. 24,009 bytes,
    ///      `extcodehash` `0xbd3881180b547f5f...`, owner
    ///      `0x33F26c5d69E2c40956f22c6195B6A499cF4151E8`.
    ///
    ///      🔴 THIS IS THE ADDRESS THE WHOLE DEPLOYMENT TURNS ON. It is the
    ///      launch token's `poolManager` immutable, which is the ONE venue the
    ///      reward tracker excludes from the denominator, and there is no setter
    ///      for it on the token or anywhere else. It is also the Portal's
    ///      `poolManager`. A second contract on this chain carries the identical
    ///      runtime size; see the contract note for how the two were told apart
    ///      and what the other one is.
    address internal constant POOL_MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;

    /// @dev 23,877 bytes. `name()` = "Uniswap v4 Positions NFT". Its
    ///      `poolManager()` returns {POOL_MANAGER}, which is one of the two
    ///      cross-links that make this address set ONE deployment.
    address internal constant POSITION_MANAGER = 0x6049c9a0e26405C0985f9E3685C87d0aE917f82B;

    /// @dev 3,531 bytes. Read-only view onto the PoolManager's `extsload`. Its
    ///      `poolManager()` also returns {POOL_MANAGER}, and the Portal's own
    ///      constructor re-checks exactly that.
    address internal constant STATE_VIEW = 0xF3334192D15450CdD385c8B70e03f9A6bD9E673b;

    /// @dev Arc's ERC-20 view onto the native USDC balance, at 6 decimals. This
    ///      is `ArgusUnits.USDC` and it is the asset the FROZEN Portal pools
    ///      against, hardcoded at five sites in `ArgusV4Portal.sol`.
    ///
    ///      IT IS NOT HARDCODED INTO THE LAUNCH TOKEN, DELIBERATELY, AND THAT
    ///      CHOICE IS NOT REVISITED HERE. Binding it there would import the
    ///      address dependency the tracker's P-2 refuses and would cost the
    ///      decimals-agnosticism measured to hold at 0, 2, 6, 8 and 18 decimals.
    ///      So the token takes it as a constructor argument and THIS SCRIPT is
    ///      what makes the two agree - which is why §4 item 5 is an assertion
    ///      here rather than a `require` in the token.
    address internal constant QUOTE_ASSET = ArgusUnits.USDC;

    /// @dev What {QUOTE_ASSET} must answer to `decimals()`. Not redundant beside
    ///      the address check: it is the assumption every "on the intended
    ///      deployment" statement in the audit, the remediation and the
    ///      verification rests on, and none of them could read it from this
    ///      repository, because before this file no deploy artifact for the v4
    ///      line existed.
    uint8 internal constant QUOTE_DECIMALS = 6;

    /*//////////////////////////////////////////////////////////////
                                 BOUNDS
    //////////////////////////////////////////////////////////////*/

    /// @dev Floor on the deployer's balance, in native 18dp wei. Arc's native
    ///      asset IS USDC, so 1e18 wei reads as $1.
    ///
    ///      3e18, the same figure and the same reasoning as
    ///      `DeployArgusInfra.MIN_DEPLOYER_BALANCE`: the failure being guarded
    ///      is asymmetric. Preflight passes, four contracts deploy, the Portal
    ///      runs out of gas money, and the operator holds four orphans and no
    ///      pad. $3 is not a real constraint on anyone deploying a launchpad.
    ///      The v4 set is comparable in size to the v3 set (~33 KB of runtime
    ///      across five contracts against the v3 line's five, which cost 0.4132
    ///      USDC in total at 40 gwei), so the margin is wide, not tight.
    uint256 internal constant MIN_DEPLOYER_BALANCE = 3e18;

    /*//////////////////////////////////////////////////////////////
                                 CONFIG
    //////////////////////////////////////////////////////////////*/

    /// @dev The only two values a human chooses. Both are frozen into the Portal
    ///      at construction with no setter, on the Portal or anywhere else.
    struct Config {
        address treasury;
        uint16 lockerTreasuryBps;
        uint16 devBuyMaxBps;
    }

    struct Deployed {
        ArgusV4LaunchConfig launchConfig;
        address trackerImpl;
        address tokenImpl;
        address lockerImpl;
        ArgusV4Portal portal;
    }

    function run() external {
        Config memory c = _readConfig();
        _preflight(c);

        vm.startBroadcast();
        Deployed memory d = _deploy(c);
        vm.stopBroadcast();

        _postflight(d, c);
        _report(d);
    }

    /*//////////////////////////////////////////////////////////////
                                  CONFIG
    //////////////////////////////////////////////////////////////*/

    /// @dev `ARGUS_V4_`-prefixed, sharing no name with `DeployArgus` (`ARK_*`)
    ///      or `DeployArgusInfra` (`ARK_PORTAL_*`). forge auto-loads `.env` and
    ///      an operator who has configured the v3 pad would otherwise have that
    ///      configuration silently supplied to a different contract's
    ///      forever-immutables.
    ///
    ///      `vm.envAddress` / `vm.envUint` bare, never `vm.envOr`: a missing
    ///      variable must revert and name itself, because every value here is
    ///      permanent. `DeployArgus` reads its config through `vm.envOr` with
    ///      test defaults, so an omitted variable there does not fail - it
    ///      silently launches a different token. That is the behaviour being
    ///      refused.
    function _readConfig() internal view returns (Config memory c) {
        c.treasury = vm.envAddress("ARGUS_V4_TREASURY");
        // CEILING ON THE CREATOR'S OWN OPENING BUY, in basis points of supply.
        // Required rather than defaulted, for the reason every permanent value
        // here is: a default is a number nobody chose, written into a contract
        // with no setter.
        //
        // The Portal REJECTS ZERO. Zero would read as a bound and behave as a
        // feature switch, refusing every dev buy forever; a deployment that
        // wants no cap passes 10000.
        c.devBuyMaxBps = _checkBps(
            "ARGUS_V4_DEV_BUY_MAX_BPS", vm.envUint("ARGUS_V4_DEV_BUY_MAX_BPS"), ArgusConstants.BPS
        );

        c.lockerTreasuryBps = _checkBps(
            "ARGUS_V4_LOCKER_TREASURY_BPS", vm.envUint("ARGUS_V4_LOCKER_TREASURY_BPS"), ArgusConstants.BPS
        );
    }

    /// @dev Bound the value, THEN narrow it. The order is the whole point and
    ///      the bound is doing two jobs.
    ///
    ///      `vm.envUint` returns a uint256 and the constructor takes uint16, so
    ///      an unchecked cast truncates modulo 65536 in silence.
    ///      `ARGUS_V4_LOCKER_TREASURY_BPS=65536` casts to 0, and the
    ///      constructor's own guard is `> BPS`, which 0 passes. The Portal would
    ///      deploy with the treasury taking 0% of the LP fee stream forever and
    ///      nothing would have complained. Checking the semantic bound before the
    ///      cast IS the truncation guard.
    ///
    ///      Split out so a test can reach it WITHOUT `vm.setEnv`. Process
    ///      environment is shared by every suite forge runs concurrently, so an
    ///      env-driven test of this rule passes alone and fails at random in the
    ///      full suite. On the v3 line, it did.
    function _checkBps(string memory key, uint256 raw, uint256 max) internal pure returns (uint16) {
        require(raw <= max, string.concat(key, " is above its maximum of ", vm.toString(max)));
        // casting to 'uint16' is safe because `raw <= max` was just checked and
        // every `max` this is called with is at most 10000. That require IS the
        // truncation guard; deleting it makes this cast unsound.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint16(raw);
    }

    /*//////////////////////////////////////////////////////////////
              PREFLIGHT - GAP DOC §4 GROUP A, ITEMS 1 TO 3
    //////////////////////////////////////////////////////////////*/

    /// @dev Everything checkable without spending gas, checked before spending
    ///      any. Runs BEFORE `vm.startBroadcast`, so a failure here costs
    ///      nothing at all - not even a simulation of the deploys.
    ///
    ///      Item 3 is the one worth reading twice. The Portal's constructor
    ///      already makes this exact check and reverts `InvalidConfig()`. It is
    ///      repeated here because by the time the Portal's constructor runs,
    ///      FOUR contracts are already deployed - including the token
    ///      implementation whose `poolManager` immutable is the thing that can
    ///      never be corrected. Free here; four orphans there.
    function _preflight(Config memory c) internal view {
        // §4 item 1.
        require(block.chainid == ARC_CHAIN_ID, "wrong chain: expected Arc 5042");

        // §4 item 2. The check the token's `poolManager` immutable does not have
        // and cannot have: its constructor tests non-zero and nothing else, so a
        // codeless venue launches cleanly and excludes an address that is not a
        // venue at all.
        require(POOL_MANAGER.code.length > 0, "no v4 PoolManager at the pinned address");
        require(POSITION_MANAGER.code.length > 0, "no v4 PositionManager at the pinned address");
        require(STATE_VIEW.code.length > 0, "no v4 StateView at the pinned address");
        require(QUOTE_ASSET.code.length > 0, "no quote asset at the pinned address");

        // §4 item 3. THE CROSS-LINK. This is what makes the four addresses above
        // one deployment rather than four plausible addresses that happen to
        // have code - and on this chain that distinction is not academic: a
        // second contract carries the PoolManager's exact runtime size.
        require(
            IV4StateView(STATE_VIEW).poolManager() == POOL_MANAGER,
            "StateView names a different PoolManager: wrong venue?"
        );

        // Not in §4, and it belongs with item 3 rather than after it: the
        // PositionManager is the contract that will hold every launch's LP
        // position, and it is bound to a PoolManager of its own choosing.
        require(
            _poolManagerOf(POSITION_MANAGER) == POOL_MANAGER,
            "PositionManager names a different PoolManager: wrong venue?"
        );

        // The Portal's constructor rejects a zero treasury too, as an unnamed
        // `ZeroAddress` after four contracts have already been deployed - and
        // six of its eight arguments are addresses, so the bare error does not
        // say which.
        require(c.treasury != address(0), "ARGUS_V4_TREASURY is the zero address");

        // 🔴 ZERO IS REFUSED HERE BECAUSE `_checkBps` HAS NO FLOOR, AND THE TWO
        // BPS VALUES READ THEIR ZEROES DIFFERENTLY.
        //
        // `lockerTreasuryBps` may legally be 0 - the treasury takes nothing from
        // LP fees, which is a coherent policy - so `_checkBps` bounds from above
        // only, and that is right for it. `devBuyMaxBps` goes through the SAME
        // helper and inherits the same missing floor, but a dev-buy ceiling of 0
        // is not a policy: it refuses every opening buy forever, and the Portal's
        // constructor says exactly that in its own comment and reverts.
        //
        // Without this line that refusal arrives MID-BROADCAST, after four
        // contracts are already on chain and paid for, as a bare `InvalidConfig`
        // that the constructor also uses for five other conditions - so it does
        // not say which value was wrong. Here it costs nothing and names the
        // variable.
        require(c.devBuyMaxBps != 0, "ARGUS_V4_DEV_BUY_MAX_BPS is zero: the Portal refuses that");

        require(msg.sender.balance >= MIN_DEPLOYER_BALANCE, "deployer underfunded for gas");
    }

    /*//////////////////////////////////////////////////////////////
                                 DEPLOY
    //////////////////////////////////////////////////////////////*/

    /// @dev FIVE CONTRACTS, AND THE ORDER IS FORCED RATHER THAN CHOSEN.
    ///
    ///        1. `ArgusV4LaunchConfig` - no constructor arguments. It has to
    ///           exist before the token implementation, which takes it.
    ///        2. `ArgusV4RewardTracker` implementation - no constructor
    ///           arguments; its constructor only locks itself. It has to exist
    ///           before the token implementation, which takes it.
    ///        3. `ArgusV4LaunchToken` implementation - the four immutables. It
    ///           has to exist before the Portal, which takes it as `tokenImpl`.
    ///        4. `ArgusV4FeeLocker` implementation - independent of the other
    ///           three; deployed here so the Portal's arguments are all in hand.
    ///        5. `ArgusV4Portal` - takes 3 and 4.
    ///
    ///      🔴 AND THAT ORDERING IS EXACTLY WHY §4 ITEM 4 CANNOT LIVE INSIDE THE
    ///      TOKEN. The token implementation must be deployed BEFORE the Portal
    ///      that takes it as a constructor argument, so at the moment the token
    ///      is constructed there is no Portal to compare its `poolManager`
    ///      against. The comparison is only expressible once both exist, which
    ///      is after both are deployed - i.e. here, in a script, and nowhere
    ///      else. See {_postflight}.
    ///
    ///      All five are deployed fresh rather than read from env, and that is a
    ///      choice against a reuse path rather than an omission. A half-supplied
    ///      "reuse three, deploy two" env surface is a straightforward way to
    ///      wire a Portal to an implementation nobody looked at - and on this
    ///      line, three of the four ways to do that are silent.
    function _deploy(Config memory c) internal returns (Deployed memory d) {
        d.launchConfig = new ArgusV4LaunchConfig();
        d.trackerImpl = address(new ArgusV4RewardTracker());

        // ONE CONSTANT, TWO CONSTRUCTORS. `POOL_MANAGER` here and `POOL_MANAGER`
        // in the Portal below. There is no second source for it to drift from.
        d.tokenImpl =
            address(new ArgusV4LaunchToken(d.trackerImpl, POOL_MANAGER, QUOTE_ASSET, d.launchConfig));

        d.lockerImpl = address(new ArgusV4FeeLocker());

        d.portal = _deployPortal(d, c);
    }

    /// @dev The Portal, split out because it is the one deploy that makes an
    ///      external call of its own (`stateView.poolManager()`) and the one
    ///      whose failure leaves orphans behind.
    function _deployPortal(Deployed memory d, Config memory c) internal returns (ArgusV4Portal) {
        return new ArgusV4Portal(
            IV4PoolManager(POOL_MANAGER),
            IV4PositionManagerPad(POSITION_MANAGER),
            IV4StateView(STATE_VIEW),
            d.tokenImpl,
            d.lockerImpl,
            c.treasury,
            c.lockerTreasuryBps,
            c.devBuyMaxBps
        );
    }

    /*//////////////////////////////////////////////////////////////
             POSTFLIGHT - GAP DOC §4 GROUP B, ITEMS 4 TO 7
    //////////////////////////////////////////////////////////////*/

    /// @notice The four assertions that do not exist anywhere else, asserted
    ///         after every contract exists and before anything is launched.
    ///
    /// @dev Takes `Deployed` as a parameter rather than reading fields off
    ///      `this`, so a test can hand it a DELIBERATELY MISWIRED set and watch
    ///      each `require` fire by its own message. Every one of the TWENTY
    ///      negative controls in `test/fork/DeployArgusV4Script.t.sol`
    ///      (`test_C1`-`test_C20`) is a call to this function with one field
    ///      replaced, and each arms `vm.expectRevert` on the EXACT message of
    ///      the assertion it is aimed at - so a defeat caught earlier by a
    ///      different check fails the test rather than passing it.
    ///
    ///      🔴 TEN OF THOSE TWENTY WERE ADDED BY REMEDIATION, AND THE REASON IS
    ///      WORTH KEEPING. An independent audit deleted every assertion below
    ///      that the mutation suite did not cover - thirteen of them - and NONE
    ///      turned anything red. The report's headline said "every assertion has
    ///      been shown to fire" over that. Among the thirteen was
    ///      `p.lockerTreasuryBps() == c.lockerTreasuryBps`, the read-back of the
    ///      only permanent value on this set for which ZERO IS LEGAL, whose
    ///      eye-check the runbook ALSO omitted. Two instruments, one blind spot.
    ///      `test_C21` and `test_C22` record the two assertions here that still
    ///      cannot be reached, and why.
    ///
    ///      Reads every value BACK OFF THE DEPLOYED CONTRACTS. Comparing the
    ///      local variables this script just passed to the constructors would
    ///      prove that the script's own arithmetic is self-consistent and
    ///      nothing else.
    function _postflight(Deployed memory d, Config memory c) internal view {
        ArgusV4Portal p = d.portal;
        ArgusV4LaunchToken t = ArgusV4LaunchToken(d.tokenImpl);

        // -------------------------------------------------------- §4 item 4 --
        //
        // 🔴 THE SINGLE HIGHEST-VALUE ASSERTION IN THE LIST, AND IT IS ONE `eq`.
        //
        // The tracker excludes EXACTLY ONE venue - `_excluded[venue_] = true`,
        // `ArgusV4RewardTracker.sol:363` - and `venue_` is the launch token's
        // own `poolManager` immutable, passed straight through `_wireRewards`.
        // If the token names one venue and the Portal pools on another, then
        // every pool holding on the venue the Portal ACTUALLY uses sits in the
        // reward denominator as an ordinary shareholder, permanently, diluting
        // every real holder, with no setter to fix it. The launch is clean, the
        // token looks correct in a block explorer, and nothing announces it.
        //
        // On this chain that is not a hypothetical typo: there is a second
        // contract with the PoolManager's exact 24,009-byte runtime, and a
        // launch token wired to it excludes it and leaves the real PoolManager
        // an ordinary shareholder. See {POOL_MANAGER}.
        require(
            t.poolManager() == address(p.poolManager()),
            "token.poolManager() != portal.poolManager(): the token would exclude the wrong venue"
        );
        // Named separately from item 2 so the message points at the TOKEN rather
        // than at the pinned constant. `address(0)` is the only value the token's
        // own constructor refuses, so this is the whole of its venue validation.
        require(t.poolManager().code.length > 0, "token.poolManager() has no code");

        // -------------------------------------------------------- §4 item 5 --
        //
        // The Portal hardcodes `ArgusUnits.USDC` at five sites and the token
        // takes its quote asset as an argument, so nothing on chain relates the
        // two. A foreign 18-decimal ERC-20 here initializes cleanly, wires a
        // tracker, and is reported from `quoteAsset()` and `payoutAsset()` while
        // the Portal pools the same token against `0x3600...0000`.
        require(t.quoteAsset() == QUOTE_ASSET, "token.quoteAsset() is not the asset the Portal pools against");
        // NOT REDUNDANT. See {QUOTE_DECIMALS}. It is also the guard on the one
        // payout-asset shape that defeats the tracker's park-never-revert
        // property - an asset that burns all the gas - which is unreachable at
        // `0x3600...0000` and reachable through exactly this parameter.
        require(_decimalsOf(QUOTE_ASSET) == QUOTE_DECIMALS, "quote asset does not report 6 decimals");

        // -------------------------------------------------------- §4 item 6 --
        //
        // TWO CHECKS, AND THE GAP DOC IS EXPLICIT THAT ONE IS NOT ENOUGH:
        // "A length check alone is weaker than it looks; the dead-proxy failure
        // is a length-0 target, but an impostor with code passes a length
        // check."
        //
        // (a) IDENTITY, by `extcodehash` against the LOCALLY COMPILED runtime.
        //     This is the strong half: it refuses an impostor that has code, has
        //     an `initialize` with a matching selector, and behaves differently.
        //     `type(ArgusV4RewardTracker).runtimeCode` is legal here only because
        //     that contract has NO immutables - and it has none deliberately, it
        //     is a clone target. If a future edit adds one, this line stops
        //     compiling, which is the right way to find out.
        //
        // (b) BEHAVIOUR, by a raw staticcall whose RETURNDATA LENGTH is checked.
        //     This is the half that catches the §3.2 dead proxy directly and
        //     without depending on a metadata hash: a codeless target answers a
        //     staticcall with `ok == true` and ZERO bytes, which is exactly how
        //     a dead tracker gets installed and never noticed. 32 bytes is a
        //     contract that is really there.
        //
        //     It is run against the IMPLEMENTATION rather than against a clone
        //     on purpose: cloning would deploy a throwaway contract on chain for
        //     a question the implementation answers for free, and this function
        //     is `view` so that it can be called from a test without one.
        require(d.trackerImpl.code.length > 0, "token.trackerImpl() has no code: a clone of it would be DEAD");
        require(
            d.trackerImpl.codehash == keccak256(type(ArgusV4RewardTracker).runtimeCode),
            "token.trackerImpl() is not this repository's ArgusV4RewardTracker"
        );
        require(
            _answersWith32Bytes(d.trackerImpl, "payoutAsset()"),
            "token.trackerImpl() does not answer payoutAsset(): a clone of it would be DEAD"
        );
        require(
            t.trackerImpl() == d.trackerImpl, "token.trackerImpl() is not the tracker this script deployed"
        );

        // -------------------------------------------------------- §4 item 7 --
        //
        // The one immutable that is LOUD when codeless - `_wireRewards` wraps the
        // read in `try`/`catch`, but Solidity's `extcodesize` check for a
        // high-level call WITH return data sits OUTSIDE the `try`, so a codeless
        // registry reverts the launch rather than silently disabling rewards.
        // Checked anyway, because "loud" here means "every launch reverts
        // forever on a pad that is already deployed".
        require(address(t.launchConfig()).code.length > 0, "token.launchConfig() has no code");
        require(
            address(t.launchConfig()) == address(d.launchConfig),
            "token.launchConfig() is not the registry this script deployed"
        );
        // 64 bytes: `configFor` returns `(RewardMode, uint96)`, two words. A
        // registry with code that cannot answer this is a pad on which every
        // launch reverts.
        require(
            _configForAnswers(address(d.launchConfig)),
            "token.launchConfig() does not answer configFor(address)"
        );

        // ----------------------------------------- the Portal's own arguments --
        //
        // Not in §4, and cheap. The Portal is immutable with no owner: a wrong
        // treasury or a wrong split is corrected by deploying a second Portal,
        // which leaves every token this one launched pointing at this one.
        require(p.tokenImpl() == d.tokenImpl, "portal.tokenImpl() is not the token this script deployed");
        require(
            p.feeLockerImpl() == d.lockerImpl, "portal.feeLockerImpl() is not the locker this script deployed"
        );
        require(p.treasury() == c.treasury, "portal.treasury() is not ARGUS_V4_TREASURY");
        require(
            p.lockerTreasuryBps() == c.lockerTreasuryBps,
            "portal.lockerTreasuryBps() is not the configured split"
        );
        // 🔴 THE OTHER `uint16`, WHICH HAD NO READ-BACK AT ALL. It arrived with
        // the dev buy and the read-back did not arrive with it, so of the two
        // adjacent `uint16`s the constructor takes, one was verified and one was
        // not. `DEPLOY_V4.md` §6 item 6 already asks a human to read it off
        // chain; this is the half a script can do.
        //
        // It is also the second half of the transposition defence. See the note
        // on this contract: with only the line above, a `(lockerTreasuryBps,
        // devBuyMaxBps)` swap at the call site is caught from one side and
        // nothing reports what happened on the other.
        require(
            p.devBuyMaxBps() == c.devBuyMaxBps,
            "portal.devBuyMaxBps() is not the configured dev-buy ceiling"
        );
        require(address(p.stateView()) == STATE_VIEW, "portal.stateView() is not the pinned StateView");
        require(
            address(p.positionManager()) == POSITION_MANAGER,
            "portal.positionManager() is not the pinned PositionManager"
        );

        // Five DISTINCT addresses. Two of them being the same contract would be
        // a wiring error that every one of the checks above passes.
        require(d.trackerImpl != d.tokenImpl, "tracker and token implementations collide");
        require(d.tokenImpl != d.lockerImpl, "token and locker implementations collide");
        require(d.trackerImpl != d.lockerImpl, "tracker and locker implementations collide");
        require(address(d.launchConfig) != d.trackerImpl, "launch config and tracker collide");
    }

    /*//////////////////////////////////////////////////////////////
                            LOW-LEVEL READS
    //////////////////////////////////////////////////////////////*/

    /// @dev A raw staticcall, checked for RETURNDATA LENGTH rather than only for
    ///      success. That distinction is the entire §3.2 finding: a call to a
    ///      codeless address succeeds and returns nothing, and a high-level
    ///      Solidity call would have caught it only because of the `extcodesize`
    ///      check the compiler inserts - which is precisely what `Clones.clone`
    ///      routes around, because the clone HAS code and the delegatecall
    ///      target does not.
    ///      The selector is DERIVED FROM THE SIGNATURE STRING here rather than
    ///      pasted, so a typo cannot silently turn this into a check that never
    ///      passes - and it would fail closed rather than open, which is the
    ///      only reason that is survivable.
    function _answersWith32Bytes(address target, string memory signature) internal view returns (bool) {
        (bool ok, bytes memory ret) = target.staticcall(abi.encodeWithSignature(signature));
        return ok && ret.length == 32;
    }

    /// @dev `configFor(address)` returns `(RewardMode, uint96)` - two words.
    ///      Probed with an address that is certainly not a configured creator,
    ///      so the answer is the registry's zero value and the question is only
    ///      whether it can answer at all.
    function _configForAnswers(address registry) internal view returns (bool) {
        (bool ok, bytes memory ret) =
            registry.staticcall(abi.encodeWithSignature("configFor(address)", address(0xdead)));
        return ok && ret.length == 64;
    }

    /// @dev `decimals()` through a raw call, because the answer matters even
    ///      when the asset cannot give one: a payout asset that cannot answer
    ///      `decimals()` reverts `PayoutAssetUnreadable` inside every launch,
    ///      and `type(uint8).max` is a value no legitimate asset returns.
    function _decimalsOf(address asset) internal view returns (uint256) {
        (bool ok, bytes memory ret) = asset.staticcall(abi.encodeWithSignature("decimals()"));
        if (!ok || ret.length != 32) return type(uint8).max;
        return abi.decode(ret, (uint256));
    }

    /// @dev `poolManager()` on the PositionManager. Hand-declared as a raw call
    ///      rather than through an interface, because this repository vendors no
    ///      v4 library and `IV4PositionManagerPad` does not declare it.
    function _poolManagerOf(address who) internal view returns (address) {
        (bool ok, bytes memory ret) = who.staticcall(abi.encodeWithSignature("poolManager()"));
        if (!ok || ret.length != 32) return address(0);
        return abi.decode(ret, (address));
    }

    /*//////////////////////////////////////////////////////////////
                                 REPORT
    //////////////////////////////////////////////////////////////*/

    /// @dev Did THIS run broadcast? Asked of forge rather than inferred.
    ///
    ///      🔴 WHY THIS EXISTS. Without it the banner said "infrastructure
    ///      deployed" and printed five paste-ready addresses on a run that
    ///      deployed nothing - `forge script` without `--broadcast` executes the
    ///      whole script against forked live state, so every contract is real
    ///      inside the simulation and `_report` cannot tell from chain state
    ///      alone. Measured: forge's own `SIMULATION COMPLETE` notice prints 68
    ///      lines BELOW the banner, at the bottom of a long run, and `DEPLOY_V4.md`
    ///      section 6 sends the operator to the addresses. An operator who scrolls
    ///      to them records a deployment that never happened.
    ///
    ///      There is NO chain-state discriminator for this. A dry run and a
    ///      broadcast produce identical EVM state inside the simulation; the
    ///      difference is entirely in what forge does with the recorded
    ///      transactions afterwards. `vm.isContext` is the only instrument that
    ///      can answer, which is why the answer is asked for rather than derived.
    ///
    ///      `ScriptResume` counts as broadcast because `--resume` DOES land
    ///      transactions. It is forbidden by the runbook for a different reason -
    ///      it skips the simulation, which is where every assertion lives - and
    ///      conflating "forbidden" with "did not deploy" here would print
    ///      "nothing was deployed" over a run that deployed.
    function _thisRunBroadcast() internal view returns (bool) {
        return vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)
            || vm.isContext(VmSafe.ForgeContext.ScriptResume);
    }

    /// @dev Prints every constructor argument of every contract, READ BACK OFF
    ///      THE DEPLOYED CONTRACTS rather than echoed from the inputs, so the
    ///      output is evidence of what landed rather than a restatement of what
    ///      was asked for. That is also why `Config` is not a parameter here:
    ///      there is nothing in it this function should trust.
    ///
    ///      It also prints the `extcodehash` of each of the five, because §4
    ///      item 9 asks for them in `DEPLOYED.md` and a hash transcribed from a
    ///      broadcast log is a hash of something nobody read.
    function _report(Deployed memory d) internal view {
        ArgusV4Portal p = d.portal;
        ArgusV4LaunchToken t = ArgusV4LaunchToken(d.tokenImpl);
        bool landed = _thisRunBroadcast();

        console2.log("");
        if (landed) {
            console2.log("=== Argus v4: launchpad infrastructure DEPLOYED (broadcast) ===");
        } else {
            console2.log("=== Argus v4: SIMULATED - NOTHING WAS DEPLOYED ===");
            console2.log("");
            console2.log("This run did not broadcast. Every address below is a SIMULATION of what");
            console2.log("WOULD be deployed; none of them exists on chain, and they will not be the");
            console2.log("addresses a later broadcast produces - a CREATE address follows the");
            console2.log("deployer's nonce, which moves. DO NOT RECORD ANYTHING FROM THIS RUN.");
            console2.log("To deploy, add --broadcast and a wallet. See DEPLOY_V4.md section 5.");
        }
        console2.log("chain             ", block.chainid);
        console2.log("block             ", block.number);
        console2.log("deployer          ", msg.sender);
        console2.log("");
        console2.log("-- the five addresses --");
        console2.log("ArgusV4LaunchConfig  ", address(d.launchConfig));
        console2.log("ArgusV4RewardTracker ", d.trackerImpl);
        console2.log("ArgusV4LaunchToken   ", d.tokenImpl);
        console2.log("ArgusV4FeeLocker     ", d.lockerImpl);
        console2.log("ArgusV4Portal        ", address(p));
        console2.log("");
        console2.log("-- runtime extcodehash, for DEPLOYED.md --");
        console2.logBytes32(address(d.launchConfig).codehash);
        console2.logBytes32(d.trackerImpl.codehash);
        console2.logBytes32(d.tokenImpl.codehash);
        console2.logBytes32(d.lockerImpl.codehash);
        console2.logBytes32(address(p).codehash);
        console2.log("");
        console2.log("-- the token implementation's FOUR PERMANENT immutables, read back --");
        console2.log("trackerImpl       ", t.trackerImpl());
        console2.log("poolManager       ", t.poolManager());
        console2.log("quoteAsset        ", t.quoteAsset());
        console2.log("launchConfig      ", address(t.launchConfig()));
        console2.log("");
        console2.log("-- the Portal's EIGHT PERMANENT immutables, read back --");
        console2.log("poolManager       ", address(p.poolManager()));
        console2.log("positionManager   ", address(p.positionManager()));
        console2.log("stateView         ", address(p.stateView()));
        console2.log("tokenImpl         ", p.tokenImpl());
        console2.log("feeLockerImpl     ", p.feeLockerImpl());
        console2.log("treasury          ", p.treasury());
        console2.log("lockerTreasuryBps ", uint256(p.lockerTreasuryBps()));
        console2.log("devBuyMaxBps      ", uint256(p.devBuyMaxBps()));
        console2.log("");
        console2.log("THE TWO NUMBERS ABOVE ARE TRANSPOSABLE AND BOTH ARE PLAUSIBLE. Check them");
        console2.log("against what you MEANT, not against .env - .env is where a swap lives, and");
        console2.log("every assertion in this script passes on a consistently swapped pair.");
        console2.log("lockerTreasuryBps is the treasury's cut of LP fees, 0 is legal there;");
        console2.log("devBuyMaxBps is the most of their supply a creator may buy at launch, and 0");
        console2.log("is refused there. DEPLOY_V4.md section 6 items 5 and 6.");
        console2.log("");
        console2.log("EVERY LINE ABOVE IS IMMUTABLE AND HAS NO SETTER. Neither the Portal nor the");
        console2.log("token implementation has an owner, a pause or an upgrade path. Correcting");
        console2.log("ANY of them means deploying a new set, and every token launched by this one");
        console2.log("keeps pointing at this one. Eight setter spellings were probed against a");
        console2.log("live launched token and none is reachable.");
        console2.log("");

        // 🔴 THE PASTE BLOCK IS PRINTED ONLY BY A RUN THAT BROADCAST.
        //
        // It is the one thing here whose output a human copies into a config
        // file and into `DEPLOYED.md`, and on a simulation those addresses do
        // not exist. Printing them behind a warning is not enough: the warning
        // is at the top of a long run and the addresses are what the eye goes
        // to. So the copyable form is WITHHELD rather than annotated - there is
        // nothing on a dry run to paste, which is a stronger guarantee than a
        // sentence asking the operator not to.
        //
        // Not console2.log(string, address): that inserts a space around the
        // separator, so the line cannot be pasted.
        if (landed) {
            console2.log("-- paste into .env --");
            console2.log(string.concat("ARGUS_V4_PORTAL=", vm.toString(address(p))));
            console2.log(string.concat("ARGUS_V4_LAUNCH_CONFIG=", vm.toString(address(d.launchConfig))));
            console2.log(string.concat("ARGUS_V4_TOKEN_IMPL=", vm.toString(d.tokenImpl)));
            console2.log(string.concat("ARGUS_V4_TRACKER_IMPL=", vm.toString(d.trackerImpl)));
            console2.log(string.concat("ARGUS_V4_LOCKER_IMPL=", vm.toString(d.lockerImpl)));
        } else {
            console2.log("-- NOTHING TO PASTE: this run broadcast no transactions --");
            console2.log("The .env block is printed only by a run that actually deployed.");
        }
        console2.log("");

        console2.log("-- WHAT THIS SCRIPT HAS NOT PROVED, AND YOU MUST --");
        console2.log("1. THE REHEARSAL LAUNCH. Nothing above has launched a token through this");
        console2.log("   Portal. Three of the four token immutables are SILENT when wrong, and");
        console2.log("   all three become visible in a wired tracker's own state. Do section 7 of");
        console2.log("   DEPLOY_V4.md before you tell anyone the pad is open.");
        console2.log("2. THAT A CREATOR'S REWARD MODE IS SET. A creator who has never called");
        console2.log("   ArgusV4LaunchConfig.setConfig launches with RewardMode.NONE, no tracker,");
        console2.log("   no event and no revert - INDISTINGUISHABLE ON THE TOKEN from a creator");
        console2.log("   who chose NONE deliberately. Your front end must make that call.");
        console2.log("3. THAT THE TREASURY CAN RECEIVE. The locker pays it on a 100,000 gas");
        console2.log("   budget. Measure it; do not assume it.");
        console2.log("4. THAT THE TREASURY IS NOT ON ARC'S BLOCKLIST.");
        console2.log("5. THAT THE TREASURY ADDRESS ABOVE IS THE ONE YOU MEANT. Read it again.");
    }
}
