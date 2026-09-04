// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {console2} from "forge-std/console2.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {ArgusFeeLocker} from "../../src/ArgusFeeLocker.sol";
import {ArgusPortal, LaunchParams, TokenMeta} from "../../src/ArgusPortal.sol";
import {ArgusTaxProcessor} from "../../src/ArgusTaxProcessor.sol";
import {ArgusTaxToken} from "../../src/ArgusTaxToken.sol";
import {INonfungiblePositionManager, IUniswapV3Factory} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusConstants, TaxConfig} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";

/// @notice A minimal stand-in for the class of caller audit finding L-7 is
///         about: a batcher, a factory, a multisig module, a launchpad UI's own
///         relayer - anything that calls {ArgusPortal-launch} on somebody else's
///         behalf. It does nothing but forward, because doing anything else
///         would invite the reader to think the hazard came from the extra
///         behaviour rather than from the forwarding itself.
///
/// @dev IT ACCEPTS NATIVE, AND THAT IS THE WHOLE POINT OF THE `receive`. A
///      helper with no `receive` would make the old, broken behaviour park in
///      {ArgusFeeLocker-claimableNative18} instead of paying, and
///      `address(helper).balance == 0` would then be true under BOTH the bug and
///      the fix - a negative control that controls nothing. With `receive` in
///      place the pre-L-7 Portal would really have moved the creator's ~90% onto
///      this contract's balance, so a zero balance is evidence rather than an
///      artefact of the fixture. The parked mapping is asserted zero as well, to
///      close the other door.
contract LaunchHelper {
    function launch(ArgusPortal portal, LaunchParams calldata p, TokenMeta calldata meta, bytes32 salt)
        external
        payable
        returns (address)
    {
        return portal.launch{value: msg.value}(p, meta, salt);
    }

    receive() external payable {}
}

/// @notice AUDIT FINDING L-7, CLOSED AND KEPT CLOSED: the locker's creator is
///         the CONFIGURED WALLET, never the address that signed the launch.
///
/// @dev WHY THIS FILE EXISTS SEPARATELY FROM THE FORK TESTS THAT ALREADY ASSERT
///      THE SPLIT. Every one of them launches from an EOA. `ArgusPortalLifecycle`,
///      `ArgusShadowLaunch` and `ArgusShadowCrank` all separate "who launched it"
///      from "who is configured to be paid", which is what made them fail when
///      the fix landed and is exactly the discipline that caught it - but they
///      all still send the launch from an EOA, and from an EOA the two readings
///      of the bug produce THE SAME ADDRESS in the one case anybody actually
///      tests by hand. The finding lived through the whole suite because
///      `msg.sender` and `tx.origin` are equal for a directly-signed call, and
///      the tell only appears when they are not.
///
///      SO THIS FILE USES THREE DISTINCT ADDRESSES and asserts against all
///      three:
///
///        {launcher}     - the EOA that signs. `tx.origin` of the launch.
///        {helper}       - the contract that calls the Portal. `msg.sender`.
///        {creatorWallet}- what `p.tax.creatorWallet` names. The payee.
///
///      A correct Portal pays `creatorWallet`. The pre-fix Portal, which passed
///      its own `msg.sender` to {ArgusFeeLocker-initialize}, would pay `helper` -
///      permanently, because the locker has no setter for either destination,
///      and invisibly, because ark-web shows the configured wallet on the token
///      page regardless. Anyone who launched through a batcher was handing that
///      batcher the LP fee stream for the life of the token.
///
///      THE ASSERTIONS ARE DELIBERATELY REDUNDANT, in two directions, because
///      each one alone is defeatable by a plausible future edit:
///
///        - `locker.creator() == creatorWallet` is the cheap statement of the
///          rule, and it is not enough on its own: a getter is not money.
///        - `creatorWallet.balance` rising by exactly the 90% across one
///          `collect()` is the money, and it is not enough on its own either -
///          it would still pass in a fixture that collapsed the three addresses,
///          which is the arrangement the bug survived.
///        - `helper` and `launcher` both unchanged and both holding nothing
///          parked is the negative control. A regression spelled `msg.sender`
///          fails on the first, a regression spelled `tx.origin` fails on the
///          second, and neither can be made to pass by moving money to the other.
///
///      WHAT THIS FILE DOES NOT COVER. The zero-wallet rejection is the input
///      half of the same finding and it lives in `test/unit/ArgusPortal.t.sol`
///      as `test_Launch_RevertsOnAZeroCreatorWallet`, because the check fires
///      before `_deployClones` and needs no pool, no salt grind and no RPC. The
///      TAX stream is not exercised here at all: nothing calls `swapBack()`, so
///      the only thing that can move `creatorWallet`'s balance is the locker,
///      which is what makes the delta below unambiguous.
contract ArgusHelperLaunchTest is ArcPoolFixture {
    uint256 internal constant SUPPLY = 1_000_000_000e18;
    uint256 internal constant START_FDV = 3_000e6;
    uint256 internal constant BOND_FDV = 69_000e6;

    uint16 internal constant ARK_FEE_BPS = 100; // 1% of the tax stream
    uint16 internal constant LOCKER_TREASURY_BPS = 1_000; // 10% of the LP fee quote leg
    uint16 internal constant DEV_BUY_MAX_BPS = 10_000;

    /// @dev Big enough that the 1% pool fee on the round trip is worth more than
    ///      the rounding in the 10/90 split, so `expectedCreator` is a number
    ///      with structure in it rather than a couple of wei.
    uint256 internal constant BUY_USDC6 = 400e6;

    ArgusPortal internal portal;

    address internal tokenImpl;
    address internal processorImpl;
    address internal trackerImpl;
    address internal lockerImpl;

    LaunchHelper internal helper;

    /// @dev The EOA that signs the transaction: `tx.origin` for the launch, and
    ///      `msg.sender` for nothing the Portal ever sees.
    address internal launcher;
    /// @dev The address the operator typed into the launch form. The only one of
    ///      the three that is entitled to a single wei.
    address internal creatorWallet;
    address internal treasury;
    address internal trader;
    address internal anyone;

    struct Launched {
        address token;
        address pool;
        address locker;
        uint256 positionId;
        bool tokenIsToken0;
    }

    function setUp() public {
        setUpArcFork();

        tokenImpl = address(new ArgusTaxToken());
        processorImpl = address(new ArgusTaxProcessor());
        trackerImpl = address(new ArgusDividendTracker());
        lockerImpl = address(new ArgusFeeLocker());

        launcher = makeAddr("launcher");
        creatorWallet = makeAddr("creatorWallet");
        treasury = makeAddr("treasury");
        trader = makeAddr("trader");
        anyone = makeAddr("anyone");

        helper = new LaunchHelper();
        vm.label(address(helper), "LaunchHelper");

        portal = new ArgusPortal(
            IUniswapV3Factory(Arc.V3_FACTORY),
            INonfungiblePositionManager(Arc.NPM),
            tokenImpl,
            processorImpl,
            trackerImpl,
            lockerImpl,
            treasury,
            ARK_FEE_BPS,
            LOCKER_TREASURY_BPS,
            DEV_BUY_MAX_BPS
        );
        vm.label(address(portal), "ArgusPortal");

        // The three addresses the whole file turns on, asserted distinct once
        // here rather than assumed in five places. `makeAddr` collisions are not
        // a real risk; a future edit that points two of these at one name is,
        // and it would silently turn every assertion below into a tautology -
        // which is precisely the state the codebase was in before L-7.
        assertTrue(launcher != address(helper), "the launcher and the helper are the same address");
        assertTrue(creatorWallet != address(helper), "the creator wallet and the helper are the same address");
        assertTrue(creatorWallet != launcher, "the creator wallet and the launcher are the same address");
    }

    /*//////////////////////////////////////////////////////////////
                  THE FINDING, ON BOTH POOL ORDERINGS
    //////////////////////////////////////////////////////////////*/

    /// @dev THE RARE LEG, roughly one launch in five: the token sorts below
    ///      `0x3600...0000`, so it is token0 and the quote leg of a fee
    ///      collection is `amount1`.
    ///
    ///      Both orderings are run even though the finding itself is ordering-
    ///      blind - `initialize` is handed the same address either way - because
    ///      the PROOF is not. It reads the creator's share out of a `collect()`,
    ///      and which of the two returned amounts is the quote leg flips with the
    ///      ordering. A test that only ever read `amount1` would be right here and
    ///      wrong four times in five, at a factor of 1e12.
    function test_helperLaunchPaysTheConfiguredWallet_tokenIsToken0() public {
        _theHelperMustNotBePaid(true);
    }

    /// @dev THE COMMON LEG, roughly four in five. USDC is token0 and the quote
    ///      leg is `amount0`.
    function test_helperLaunchPaysTheConfiguredWallet_tokenIsToken1() public {
        _theHelperMustNotBePaid(false);
    }

    function _theHelperMustNotBePaid(bool tokenIsToken0) internal {
        Launched memory l = _launchViaHelper(tokenIsToken0);
        ArgusFeeLocker locker = ArgusFeeLocker(payable(l.locker));

        // ---- 1. the rule, as the locker states it ----

        assertEq(locker.creator(), creatorWallet, "the locker's creator is not the configured wallet");

        // The negative control, written as two inequalities rather than one,
        // because there are two ways to spell the bug and they are different
        // addresses here. `msg.sender` inside `launch` is the helper;
        // `tx.origin` is the EOA that signed. The launch below is pranked with
        // BOTH set, so each of these is a live discriminator rather than a
        // restatement of the assertion above.
        assertTrue(locker.creator() != address(helper), "the locker took its creator from msg.sender");
        assertTrue(locker.creator() != launcher, "the locker took its creator from tx.origin");

        // The Portal still records the SIGNER as the launch's creator, and that
        // is correct and deliberate: `launches().creator` and the token's owner
        // are about who may call the owner functions, not about who is paid.
        // Asserted so the two meanings stay visibly separate - a future edit that
        // "unified" them would be reintroducing L-7 from the other end.
        (address recorded,,,,,,,,,) = portal.launches(l.token);
        assertEq(recorded, address(helper), "the Portal no longer records the caller as the launcher");
        assertEq(ArgusTaxToken(payable(l.token)).owner(), address(helper), "the token's owner moved");

        // THE LOCKER'S OTHER TWO ADDRESSES, as the contrast that makes the one
        // above legible. `treasury` comes from the Portal's immutable and was
        // never wrong; `portal` IS taken from `msg.sender` at `initialize` and is
        // also right, because the caller there is the Portal itself, in the same
        // transaction - the note {ArgusPortal-_deployClones} makes at the call
        // site. Two `msg.sender` reads, one correct and one not, and asserting
        // both keeps them visibly separate so nobody "fixes" the survivor by
        // symmetry or reintroduces the other one by it.
        assertEq(locker.treasury(), treasury, "the locker's treasury is not the Portal's");
        assertEq(locker.portal(), address(portal), "the locker answers to something other than the Portal");
        assertTrue(locker.portal() != address(helper), "the locker's portal is the helper");

        // ---- 2. the money ----

        // Trade both ways so the position earns on both legs. Only the QUOTE leg
        // is split; the token leg is burned. See {ArgusFeeLocker-_burnTokenSide}.
        _buy(l, trader, BUY_USDC6);
        _sellFraction(l, trader, 3);

        uint256 creatorWalletBefore = creatorWallet.balance;
        uint256 helperBefore = address(helper).balance;
        uint256 launcherBefore = launcher.balance;
        uint256 treasuryBefore = treasury.balance;

        vm.prank(anyone);
        (uint256 amount0, uint256 amount1) = locker.collect();

        bool quoteIs0 = locker.quoteIsToken0();
        assertEq(quoteIs0, !tokenIsToken0, "the locker has the fee legs the wrong way round");
        uint256 quoteUsdc6 = quoteIs0 ? amount0 : amount1;
        assertGt(quoteUsdc6, 0, "the position earned no quote-side fees, so nothing was paid to anybody");

        uint256 expectedTreasury =
            ArgusUnits.toNative18((quoteUsdc6 * LOCKER_TREASURY_BPS) / ArgusConstants.BPS);
        uint256 expectedCreator = ArgusUnits.toNative18(quoteUsdc6) - expectedTreasury;
        assertGt(expectedCreator, 0, "the creator's share rounded to nothing, so a zero delta proves nothing");

        // THE ASSERTION THE FINDING RESTS ON. Not the getter: the balance.
        assertEq(
            creatorWallet.balance - creatorWalletBefore,
            expectedCreator,
            "the creator's LP fee share did not reach the configured wallet"
        );
        assertEq(treasury.balance - treasuryBefore, expectedTreasury, "the treasury's 10% is wrong");

        // AND THE CONTROL. Under the pre-L-7 Portal this exact collect would have
        // moved `expectedCreator` onto the helper - it has a `receive`, so it
        // would have been paid rather than parked, and the parked mapping is
        // checked anyway so neither outcome can hide.
        assertEq(address(helper).balance, helperBefore, "the LP fees were paid to the calling contract");
        assertEq(launcher.balance, launcherBefore, "the LP fees were paid to tx.origin");
        assertEq(locker.claimableNative18(address(helper)), 0, "the locker parked a share for the helper");
        assertEq(locker.claimableNative18(launcher), 0, "the locker parked a share for tx.origin");
        assertEq(locker.claimableNative18(creatorWallet), 0, "the creator's push parked instead of paying");

        // Conservation, so the two deltas above are the WHOLE of the quote leg
        // rather than two numbers that happen to be right while a third address
        // takes a cut.
        assertEq(
            (creatorWallet.balance - creatorWalletBefore) + (treasury.balance - treasuryBefore),
            ArgusUnits.toNative18(quoteUsdc6),
            "the split lost or invented quote"
        );
        assertEq(address(locker).balance, 0, "the locker kept quote it had already split");

        console2.log("-- helper-routed launch, tokenIsToken0 =", tokenIsToken0);
        console2.log("   quote fees      (usdc 1e-6) ", quoteUsdc6);
        console2.log("   to creatorWallet(usdc 1e-6) ", ArgusUnits.toUsdc6(expectedCreator));
        console2.log("   to treasury     (usdc 1e-6) ", ArgusUnits.toUsdc6(expectedTreasury));
        console2.log("   to helper       (usdc 1e-6) ", ArgusUnits.toUsdc6(address(helper).balance));
    }

    /*//////////////////////////////////////////////////////////////
                                 HELPERS
    //////////////////////////////////////////////////////////////*/

    function _cfg() internal view returns (TaxConfig memory) {
        return TaxConfig({
            buyTaxBps: 500,
            sellTaxBps: 500,
            creatorBps: 10_000,
            burnBps: 0,
            dividendBps: 0,
            creatorWallet: creatorWallet,
            taxDuration: 0,
            minimumShareBalance: 0
        });
    }

    function _params() internal view returns (LaunchParams memory) {
        return LaunchParams({
            name: "Argus Helper",
            symbol: "ARKH",
            totalSupply: SUPPLY,
            startFdvUsdc6: START_FDV,
            bondFdvUsdc6: BOND_FDV,
            tax: _cfg()
        });
    }

    function _meta() internal pure returns (TokenMeta memory) {
        return TokenMeta({imageURI: "ipfs://ark", website: "", twitter: "", telegram: ""});
    }

    /// @dev The launch this whole file is about: signed by {launcher}, sent by
    ///      {helper}, configured to pay {creatorWallet}.
    ///
    ///      `vm.prank` WITH BOTH ARGUMENTS, and it is not decoration. The
    ///      one-argument form leaves `tx.origin` at Foundry's default sender, so
    ///      "the locker did not take its creator from `tx.origin`" would be true
    ///      for a reason that has nothing to do with the code - the default
    ///      sender is nobody's address. Setting the origin to a named EOA is what
    ///      makes that assertion discriminate.
    ///
    ///      `value: 0`. A dev buy would send tokens to `msg.sender`, i.e. to the
    ///      helper, which is a separate question about a separate stream and is
    ///      not what this file measures.
    function _launchViaHelper(bool tokenIsToken0) internal returns (Launched memory l) {
        vm.prank(launcher, launcher);
        address token = helper.launch(portal, _params(), _meta(), _saltFor(tokenIsToken0));

        l.token = token;
        (,,, l.tokenIsToken0,, l.pool,,, l.locker, l.positionId) = portal.launches(token);

        assertEq(l.tokenIsToken0, tokenIsToken0, "the salt grind landed the wrong side of USDC");

        vm.label(l.token, "ArgusToken");
        vm.label(l.pool, "Pool(ArgusToken/USDC 1%)");
        vm.label(l.locker, "ArgusFeeLocker");
    }

    function _buy(Launched memory l, address who, uint256 usdc6) internal {
        fundUsdc6(who, IERC20(Arc.USDC).balanceOf(who) + usdc6);
        buyViaRouter02(l.token, who, usdc6, 0);
    }

    /// @dev A fraction, never the lot: a full sell walks the tick back toward
    ///      `tickStart` and out of the single curve position's range, which would
    ///      make the fees this file measures depend on the pool's depth rather
    ///      than on the split under test.
    function _sellFraction(Launched memory l, address who, uint256 denominator) internal {
        uint256 amount = IERC20(l.token).balanceOf(who) / denominator;
        // An assertion rather than the `if (amount == 0) return;` the other fork
        // files use. They tolerate a no-op sell because the sell is incidental to
        // what they measure; here the token leg of the fee is the reason the sell
        // exists, and a silent skip would leave the quote-leg assertions measuring
        // a buy-only position. A `require` would surface this as a revert string,
        // which reads like a contract fault rather than a fixture that stopped
        // setting itself up.
        assertGt(amount, 0, "the buy delivered no tokens to sell");
        sellViaRouter02(l.token, who, amount, 0);
    }

    /// @notice A user salt whose launch lands the requested side of `0x3600`.
    ///
    /// @dev KEYED ON THE HELPER, not on {launcher}, and that is the one thing in
    ///      this file it is easy to get wrong. {ArgusPortal-_grindSalt} hashes
    ///      the Portal's own `msg.sender` into the clone salt, and here that is
    ///      the helper contract. Grinding against the EOA would predict an
    ///      address the launch never lands on, and {_launchViaHelper}'s ordering
    ///      assertion would fail for a reason that has nothing to do with the
    ///      ordering.
    ///
    ///      Mirrors the grind at `tries == 0` rather than calling `predictToken`,
    ///      for cost: every iteration of the real grind is a `getPool` against
    ///      Arc's factory over RPC, and on a fresh fork nothing occupies the
    ///      first candidate.
    function _saltFor(bool wantTokenIsToken0) internal view returns (bytes32) {
        for (uint256 i; i < 4_000; ++i) {
            bytes32 userSalt = bytes32(i);
            bytes32 tokenSalt = bytes32(uint256(keccak256(abi.encode(address(helper), userSalt))));
            address predicted = Clones.predictDeterministicAddress(tokenImpl, tokenSalt, address(portal));
            if (predicted.code.length != 0) continue;
            if ((uint160(predicted) < uint160(Arc.USDC)) == wantTokenIsToken0) return userSalt;
        }
        revert("no salt lands that ordering");
    }
}
