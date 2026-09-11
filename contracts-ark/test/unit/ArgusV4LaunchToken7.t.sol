// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4LaunchToken7} from "../../src/ArgusV4LaunchToken7.sol";
import {ArgusV4LaunchToken6} from "../../src/ArgusV4LaunchToken6.sol";
import {ArgusV4RewardTracker6} from "../../src/ArgusV4RewardTracker6.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {IArgusV4LaunchToken7} from "../../src/interfaces/IArgusV4LaunchToken7.sol";
import {IArgusV4LaunchToken6} from "../../src/interfaces/IArgusV4LaunchToken6.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusConstants, ArgusErrors} from "../../src/types/ArgusTypes.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";

// #6's two quote doubles, imported rather than copied, so the two suites
// measure the same fixtures.
import {P6Quote, P6NoDecimals} from "./ArgusV4LaunchToken6.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    PORTAL #7's TOKEN: #6's TOKEN WITH THE PAYOUT PASSED SEPARATELY

    `ArgusV4LaunchToken7` is `ArgusV4LaunchToken6` with a TENTH `initialize`
    argument, the payout asset, so a non-keep quote's QUOTE tracker pays USDC
    while `quoteAsset()` still answers the pairing (qa-11 §2.3, option ii).

    S/P/T/Z/Q/D/N/U are #6's nineteen, ported one for one to the ten-argument
    seam. What is added:

      Z3      the payout must be the quote or the default
      Q5, Q6  a non-keep launch: pays USDC, still reports its quote
      N5      a non-keep QUOTE tracker accepts native, because it pays USDC
      H1-H3   no hidden premint, no mint entry point, the owner has no powers
              - #5's guarantees, run against THIS contract
      U1-U3   the default path against #6's token, side by side
//////////////////////////////////////////////////////////////////////////*/

abstract contract Token7Base is Test {
    address internal constant VENUE = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address internal constant USDC = ArgusUnits.USDC;
    uint256 internal constant SUPPLY = 1e27;

    /// @dev The literal the ten-argument seam must hash to.
    string internal constant SEAM =
        "initialize(string,string,string,uint256,address,address,address,address[],address,address)";

    ArgusV4LaunchConfig internal cfgReg;
    ArgusV4LaunchToken7 internal impl;

    address internal portal = address(0xF0777A1);
    address internal creator = address(0xC4EA702);
    address internal locker = address(0x10CC6E);
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);

    function setUp() public virtual {
        // Arc USDC at its real address, answering 6. See {P6Quote}.
        vm.etch(USDC, address(new P6Quote(6)).code);
        cfgReg = new ArgusV4LaunchConfig();
        impl = new ArgusV4LaunchToken7(VENUE, USDC, cfgReg);
    }

    function _extraExempt() internal view returns (address[] memory e) {
        e = new address[](1);
        e[0] = locker;
    }

    function _setMode(RewardMode m, uint96 minShare) internal {
        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: m, minimumShareBalance: minShare}));
    }

    /// @dev Clone + initialize as Portal #7's `_deployParts` does it.
    function _launch(address quote, address payout) internal returns (ArgusV4LaunchToken7 t) {
        t = ArgusV4LaunchToken7(Clones.clone(address(impl)));
        vm.prank(portal);
        t.initialize("Argus", "ARG", "ipfs://logo", SUPPLY, portal, creator, portal, _extraExempt(), quote, payout);
    }

    /// @dev A keep-listed (or default) launch: pays in its own quote.
    function _launchKeep(address quote) internal returns (ArgusV4LaunchToken7) {
        return _launch(quote, quote);
    }

    function _tracker(ArgusV4LaunchToken7 t) internal view returns (ArgusV4RewardTracker6) {
        return ArgusV4RewardTracker6(payable(t.rewardTracker()));
    }

    function _sendNative(address to, uint256 v) internal returns (bool ok, bytes4 sel) {
        vm.deal(address(this), v);
        bytes memory ret;
        (ok, ret) = to.call{value: v}("");
        if (ret.length >= 4) sel = bytes4(ret);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    THE SEAM, THE IMPLEMENTATION, AND WHICH TRACKER IT CLONES
//////////////////////////////////////////////////////////////////////////*/

contract Token7SeamTest is Token7Base {
    /// @notice S1. The ten-argument seam, pinned by literal, so changing the
    ///     interface and the implementation together is still red.
    function test_S1_selectorIsTheTenArgumentSeam() public pure {
        bytes4 got = ArgusV4LaunchToken7.initialize.selector;
        assertEq(got, IArgusV4LaunchToken7.initialize.selector, "implementation drifted from its interface");
        assertEq(got, bytes4(keccak256(bytes(SEAM))), "not the ten-argument seam");
        assertEq(got, bytes4(0x83c139e5), "the pinned literal moved");
        // CONTROL: #6's seam is still what it was, so the break is real.
        assertEq(IArgusV4LaunchToken6.initialize.selector, bytes4(0x92e481f4), "#6's seam moved");
    }

    /// @notice S2. A Portal still calling #6's nine-argument form is refused,
    ///     rather than launching a token whose payout it never chose.
    function test_S2_theNineArgumentCallReverts() public {
        _setMode(RewardMode.QUOTE, 0);
        address c = Clones.clone(address(impl));

        vm.prank(portal);
        (bool ok,) = c.call(
            abi.encodeCall(
                IArgusV4LaunchToken6.initialize,
                ("A", "A", "", SUPPLY, portal, creator, portal, _extraExempt(), USDC)
            )
        );
        assertFalse(ok, "the nine-argument seam reached a ten-argument token");

        // CONTROL: the same clone takes the ten-argument call.
        vm.prank(portal);
        ArgusV4LaunchToken7(c).initialize("A", "A", "", SUPPLY, portal, creator, portal, _extraExempt(), USDC, USDC);
        assertEq(ArgusV4LaunchToken7(c).totalSupply(), SUPPLY, "control did not launch");
    }

    /// @notice P1. The implementation answers its DEFAULT and no launch quote.
    function test_P1_theImplementationAnswersTheDefaultAndNoLaunchQuote() public view {
        assertEq(impl.defaultQuoteAsset(), USDC, "default");
        assertEq(impl.quoteAsset(), address(0), "the implementation carries a launch quote");
    }

    /// @notice T1. The tracker is #6's ArgusV4RewardTracker6, created by the
    ///     token, locked, and the EIP-1167 target of every launch's tracker.
    function test_T1_theTokenCreatesAndClonesTheSixTracker() public {
        address ti = impl.trackerImpl();
        assertEq(
            keccak256(ti.code), keccak256(type(ArgusV4RewardTracker6).runtimeCode), "not #6's tracker"
        );
        assertTrue(
            keccak256(type(ArgusV4RewardTracker).runtimeCode) != keccak256(ti.code),
            "CONTROL FAILED: the old and new tracker share code"
        );

        address[] memory none = new address[](0);
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        ArgusV4RewardTracker6(payable(ti)).initialize(address(0x70FE4), USDC, VENUE, RewardMode.QUOTE, 0, none);

        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken7 t = _launchKeep(USDC);
        assertEq(
            t.rewardTracker().code,
            abi.encodePacked(hex"363d3d373d3d3d363d73", ti, hex"5af43d82803e903d91602b57fd5bf3"),
            "the launch's tracker is not a clone of trackerImpl"
        );

        assertEq(t.trackerImpl(), ti, "C1 trackerImpl");
        assertEq(t.defaultQuoteAsset(), USDC, "C1 defaultQuoteAsset");
        assertEq(t.poolManager(), VENUE, "C1 poolManager");
        assertEq(address(t.launchConfig()), address(cfgReg), "C1 launchConfig");
    }

    /// @notice Z1. A zero quote is refused.
    function test_Z1_aZeroQuoteIsRefused() public {
        address c = Clones.clone(address(impl));
        address[] memory e = _extraExempt();
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        vm.prank(portal);
        ArgusV4LaunchToken7(c).initialize("A", "A", "", SUPPLY, portal, creator, portal, e, address(0), USDC);
    }

    /// @notice Z2. Each constructor zero is refused.
    function test_Z2_theConstructorRefusesEachZero() public {
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusV4LaunchToken7(address(0), USDC, cfgReg);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusV4LaunchToken7(VENUE, address(0), cfgReg);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusV4LaunchToken7(VENUE, USDC, ArgusV4LaunchConfig(address(0)));
    }

    /// @notice Z3. The payout must be the launch's quote or the default. A third
    ///     asset and zero are both refused, under every mode, and the two legal
    ///     values are the control.
    function test_Z3_thePayoutMustBeTheQuoteOrTheDefault() public {
        P6Quote q = new P6Quote(18);
        P6Quote third = new P6Quote(18);
        address[] memory e = _extraExempt();
        RewardMode[3] memory modes = [RewardMode.NONE, RewardMode.QUOTE, RewardMode.IN_KIND];

        for (uint256 i; i < modes.length; ++i) {
            _setMode(modes[i], 0);
            address c = Clones.clone(address(impl));
            vm.expectRevert(ArgusV4LaunchToken7.PayoutAssetNotAllowed.selector);
            vm.prank(portal);
            ArgusV4LaunchToken7(c).initialize("A", "A", "", SUPPLY, portal, creator, portal, e, address(q), address(third));

            vm.expectRevert(ArgusV4LaunchToken7.PayoutAssetNotAllowed.selector);
            vm.prank(portal);
            ArgusV4LaunchToken7(c).initialize("A", "A", "", SUPPLY, portal, creator, portal, e, address(q), address(0));

            // CONTROL: both legal values launch.
            assertEq(_launch(address(q), address(q)).totalSupply(), SUPPLY, "keep payout refused");
            assertEq(_launch(address(q), USDC).totalSupply(), SUPPLY, "USDC payout refused");
        }
    }
}

/*//////////////////////////////////////////////////////////////////////////
    THE PER-CLONE QUOTE, THE SEPARATE PAYOUT, AND DECIMALS
//////////////////////////////////////////////////////////////////////////*/

contract Token7QuoteTest is Token7Base {
    /// @notice Q1. A 6-decimal keep-listed quote is stored per clone, is the
    ///     QUOTE tracker's payout asset, and is what holders are paid in.
    function test_Q1_aSixDecimalKeepQuoteIsStoredAndPaid() public {
        _perCloneQuote(6, 1_000e6);
    }

    /// @notice Q2. The same at 18 decimals, so a hidden scale is off by 1e12.
    function test_Q2_anEighteenDecimalKeepQuoteIsStoredAndPaid() public {
        _perCloneQuote(18, 1_000e18);
    }

    function _perCloneQuote(uint8 dec, uint256 deposit) internal {
        P6Quote q = new P6Quote(dec);
        _setMode(RewardMode.QUOTE, 0);

        ArgusV4LaunchToken7 t = ArgusV4LaunchToken7(Clones.clone(address(impl)));
        address[] memory e = _extraExempt();
        vm.expectEmit(false, false, false, true, address(t));
        emit ArgusV4LaunchToken7.RewardTrackerCreated(address(0), RewardMode.QUOTE, address(q));
        vm.prank(portal);
        t.initialize("Q", "Q", "", SUPPLY, portal, creator, portal, e, address(q), address(q));

        ArgusV4RewardTracker6 tr = _tracker(t);
        assertEq(t.quoteAsset(), address(q), "per-clone quote not stored");
        assertEq(t.defaultQuoteAsset(), USDC, "the default moved");
        assertEq(tr.payoutAsset(), address(q), "the keep QUOTE tracker does not pay in the launch's quote");
        assertEq(tr.payoutDecimals(), dec, "decimals not recorded");
        assertEq(uint8(tr.mode()), uint8(RewardMode.QUOTE), "mode");

        _pay(t, tr, q, deposit);
    }

    /// @notice Q5. THE POINT OF THIS CONTRACT. A non-keep launch: the pool is
    ///     paired against an 18-decimal quote, the tracker pays USDC, and
    ///     `quoteAsset()` still answers the pairing. Holders are paid USDC and
    ///     none of the quote.
    function test_Q5_aNonKeepLaunchPaysUsdcAndStillReportsItsQuote() public {
        P6Quote q = new P6Quote(18);
        _setMode(RewardMode.QUOTE, 0);

        ArgusV4LaunchToken7 t = ArgusV4LaunchToken7(Clones.clone(address(impl)));
        address[] memory e = _extraExempt();
        vm.expectEmit(false, false, false, true, address(t));
        emit ArgusV4LaunchToken7.RewardTrackerCreated(address(0), RewardMode.QUOTE, USDC);
        vm.prank(portal);
        t.initialize("Q", "Q", "", SUPPLY, portal, creator, portal, e, address(q), USDC);

        ArgusV4RewardTracker6 tr = _tracker(t);
        assertEq(t.quoteAsset(), address(q), "quoteAsset() no longer answers the pairing");
        assertEq(tr.payoutAsset(), USDC, "the non-keep tracker does not pay USDC");
        assertEq(tr.payoutDecimals(), 6, "USDC decimals not recorded");

        _pay(t, tr, P6Quote(USDC), 1_000e6);
        assertEq(q.balanceOf(alice), 0, "a holder was paid in the quote");
    }

    /// @notice Q6. CONTROL for Q5: #6's token given the same two assets can
    ///     only express one of them. Handed the quote it pays the quote; handed
    ///     USDC it misreports its pairing. That is the choice Token7 removes.
    function test_Q6_control_sixCanOnlyTellOneOfTheTwoTruths() public {
        P6Quote q = new P6Quote(18);
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken6 impl6 = new ArgusV4LaunchToken6(VENUE, USDC, cfgReg);

        ArgusV4LaunchToken6 a = ArgusV4LaunchToken6(Clones.clone(address(impl6)));
        vm.prank(portal);
        a.initialize("A", "A", "", SUPPLY, portal, creator, portal, _extraExempt(), address(q));
        assertEq(ArgusV4RewardTracker6(payable(a.rewardTracker())).payoutAsset(), address(q), "#6 paid other");

        ArgusV4LaunchToken6 b = ArgusV4LaunchToken6(Clones.clone(address(impl6)));
        vm.prank(portal);
        b.initialize("B", "B", "", SUPPLY, portal, creator, portal, _extraExempt(), USDC);
        assertEq(b.quoteAsset(), USDC, "#6 handed USDC reports USDC as its pairing");

        ArgusV4LaunchToken7 t = _launch(address(q), USDC);
        assertEq(t.quoteAsset(), address(q), "#7 lost the pairing");
        assertEq(_tracker(t).payoutAsset(), USDC, "#7 lost the payout");
    }

    function _pay(ArgusV4LaunchToken7 t, ArgusV4RewardTracker6 tr, P6Quote asset, uint256 deposit) internal {
        vm.startPrank(portal);
        t.transfer(alice, SUPPLY / 2);
        t.transfer(bob, SUPPLY / 2);
        vm.stopPrank();

        asset.mint(address(this), deposit);
        asset.approve(address(tr), deposit);
        tr.deposit(deposit);

        vm.prank(alice);
        uint256 paid = tr.withdraw();
        assertApproxEqAbs(paid, deposit / 2, 1, "alice was not paid half");
        assertEq(asset.balanceOf(alice), paid, "paid in some other asset");
    }

    /// @notice Q3. Clones of ONE implementation pay in their own payout assets.
    function test_Q3_clonesOfOneImplementationPayInTheirOwnPayouts() public {
        P6Quote a = new P6Quote(6);
        P6Quote b = new P6Quote(18);
        _setMode(RewardMode.QUOTE, 0);

        assertEq(_tracker(_launchKeep(address(a))).payoutAsset(), address(a), "clone a, keep");
        assertEq(_tracker(_launchKeep(address(b))).payoutAsset(), address(b), "clone b, keep");
        assertEq(_tracker(_launch(address(b), USDC)).payoutAsset(), USDC, "clone b, converted");
        assertEq(_tracker(_launchKeep(USDC)).payoutAsset(), USDC, "clone on the default");
    }

    /// @notice Q4. The quote is stored under every mode; IN_KIND pays the token
    ///     whatever payout the Portal named, and NONE clones nothing.
    function test_Q4_inKindAndNoneStoreTheQuoteAndIgnoreThePayout() public {
        P6Quote q = new P6Quote(18);

        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4LaunchToken7 k = _launch(address(q), USDC);
        assertEq(k.quoteAsset(), address(q), "IN_KIND: quote not stored");
        assertEq(_tracker(k).payoutAsset(), address(k), "IN_KIND must pay in the token");

        _setMode(RewardMode.NONE, 0);
        ArgusV4LaunchToken7 n = _launch(address(q), USDC);
        assertEq(n.quoteAsset(), address(q), "NONE: quote not stored");
        assertEq(n.rewardTracker(), address(0), "NONE cloned a tracker");
    }

    /// @notice D1. The tracker still refuses more than 18 decimals and an asset
    ///     with no `decimals()`. Control at 18.
    function test_D1_over18AndUnreadableDecimalsAreStillRefused() public {
        address[] memory none = new address[](0);
        address ti = impl.trackerImpl();

        ArgusV4RewardTracker6 at18 = ArgusV4RewardTracker6(payable(Clones.clone(ti)));
        at18.initialize(address(0x70FE4), address(new P6Quote(18)), VENUE, RewardMode.QUOTE, 0, none);
        assertEq(at18.payoutDecimals(), 18, "control: 18 must be accepted");

        ArgusV4RewardTracker6 at19 = ArgusV4RewardTracker6(payable(Clones.clone(ti)));
        address q19 = address(new P6Quote(19));
        vm.expectRevert(ArgusV4RewardTracker6.PayoutAssetUnreadable.selector);
        at19.initialize(address(0x70FE4), q19, VENUE, RewardMode.QUOTE, 0, none);

        ArgusV4RewardTracker6 bad = ArgusV4RewardTracker6(payable(Clones.clone(ti)));
        address nd = address(new P6NoDecimals());
        vm.expectRevert(ArgusV4RewardTracker6.PayoutAssetUnreadable.selector);
        bad.initialize(address(0x70FE4), nd, VENUE, RewardMode.QUOTE, 0, none);
    }

    /// @notice D2. Through the token: a keep QUOTE launch under a 19-decimal
    ///     quote does not launch at all.
    function test_D2_aQuoteLaunchOverEighteenDecimalsReverts() public {
        _setMode(RewardMode.QUOTE, 0);
        address q19 = address(new P6Quote(19));
        ArgusV4LaunchToken7 t = ArgusV4LaunchToken7(Clones.clone(address(impl)));
        address[] memory e = _extraExempt();

        vm.expectRevert(ArgusV4RewardTracker6.PayoutAssetUnreadable.selector);
        vm.prank(portal);
        t.initialize("Q", "Q", "", SUPPLY, portal, creator, portal, e, q19, q19);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    NATIVE: ACCEPTED ONLY WHEN THE PAYOUT ASSET IS ARC USDC
//////////////////////////////////////////////////////////////////////////*/

contract Token7NativeTest is Token7Base {
    /// @notice N1. A keep QUOTE tracker under a non-USDC quote refuses native.
    function test_N1_nativeIsRefusedWhenThePayoutAssetIsNotUsdc() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4RewardTracker6 tr = _tracker(_launchKeep(address(new P6Quote(18))));

        (bool ok, bytes4 sel) = _sendNative(address(tr), 1 ether);
        assertFalse(ok, "a non-USDC QUOTE tracker accepted native it can never pay out");
        assertEq(sel, ArgusV4RewardTracker6.NativeNotThePayoutAsset.selector, "refused for the wrong reason");
        assertEq(address(tr).balance, 0, "value was stranded");
    }

    /// @notice N2. A QUOTE tracker under Arc USDC accepts it.
    function test_N2_nativeIsAcceptedWhenThePayoutAssetIsUsdc() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4RewardTracker6 tr = _tracker(_launchKeep(USDC));

        (bool ok,) = _sendNative(address(tr), 1 ether);
        assertTrue(ok, "a USDC QUOTE tracker refused native");
        assertEq(address(tr).balance, 1 ether, "the value did not land");
    }

    /// @notice N5. A NON-KEEP launch's tracker pays USDC, so it accepts native
    ///     although its pool is paired against something else (qa-11 §6.3).
    function test_N5_aNonKeepTrackerAcceptsNativeBecauseItPaysUsdc() public {
        _setMode(RewardMode.QUOTE, 0);
        P6Quote q = new P6Quote(18);
        ArgusV4LaunchToken7 t = _launch(address(q), USDC);
        ArgusV4RewardTracker6 tr = _tracker(t);

        (bool ok,) = _sendNative(address(tr), 1 ether);
        assertTrue(ok, "a USDC-paying tracker on a non-USDC pool refused native");
        assertEq(t.quoteAsset(), address(q), "the pairing moved");

        // CONTROL: the same quote, keep-listed, refuses the same send.
        ArgusV4RewardTracker6 keepTr = _tracker(_launchKeep(address(q)));
        (bool okKeep,) = _sendNative(address(keepTr), 1 ether);
        assertFalse(okKeep, "CONTROL: a quote-paying tracker accepted native");
    }

    /// @notice N3. IN_KIND refuses, and so does the un-initialized implementation.
    function test_N3_inKindAndTheImplementationStillRefuse() public {
        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4RewardTracker6 k = _tracker(_launchKeep(USDC));

        (bool okKind, bytes4 selKind) = _sendNative(address(k), 1 ether);
        assertFalse(okKind, "IN_KIND accepted native");
        assertEq(selKind, ArgusV4RewardTracker6.NativeNotThePayoutAsset.selector, "IN_KIND reason");

        (bool okImpl, bytes4 selImpl) = _sendNative(impl.trackerImpl(), 1 ether);
        assertFalse(okImpl, "the implementation accepted native");
        assertEq(selImpl, ArgusV4RewardTracker6.NativeNotThePayoutAsset.selector, "implementation reason");
    }

    /// @notice N4. CONTROL: the ORIGINAL tracker, wired as a non-USDC QUOTE
    ///     launch would wire it, accepts the same send and strands it.
    function test_N4_control_theOriginalTrackerAcceptsAndStrands() public {
        P6Quote q = new P6Quote(18);
        ArgusV4RewardTracker old = ArgusV4RewardTracker(payable(Clones.clone(address(new ArgusV4RewardTracker()))));
        address[] memory none = new address[](0);
        old.initialize(address(0x70FE4), address(q), VENUE, RewardMode.QUOTE, 0, none);

        (bool ok,) = _sendNative(address(old), 1 ether);
        assertTrue(ok, "CONTROL FAILED: the original refused, so the defect is not reproduced");
        assertEq(address(old).balance, 1 ether, "CONTROL FAILED: nothing landed");

        vm.expectRevert(ArgusV4RewardTracker.NothingDeposited.selector);
        old.syncDeposit();
    }
}

/*//////////////////////////////////////////////////////////////////////////
    #5's SUPPLY AND OWNER GUARANTEES, RUN AGAINST THIS CONTRACT
//////////////////////////////////////////////////////////////////////////*/

contract Token7SupplyAndOwnerTest is Token7Base {
    /// @notice H1. Exactly `totalSupply`, all of it to the supply recipient, and
    ///     nobody else holds a unit - under every mode and both payouts.
    function test_H1_noHiddenPremint() public {
        P6Quote q = new P6Quote(18);
        RewardMode[3] memory modes = [RewardMode.NONE, RewardMode.QUOTE, RewardMode.IN_KIND];
        for (uint256 i; i < modes.length; ++i) {
            _setMode(modes[i], 0);
            ArgusV4LaunchToken7 t = _launch(address(q), USDC);
            assertEq(t.totalSupply(), SUPPLY, "supply");
            assertEq(t.balanceOf(portal), SUPPLY, "the recipient does not hold the whole supply");
            assertEq(t.balanceOf(creator), 0, "the creator was credited");
            assertEq(t.balanceOf(address(t)), 0, "the token holds itself");
            if (t.rewardTracker() != address(0)) assertEq(t.balanceOf(t.rewardTracker()), 0, "the tracker");
        }
    }

    /// @notice H2. No supply-changing entry point is reachable after
    ///     `initialize`, from any caller. Same instrument as #5's H2.
    function test_H2_noMintEntryPointExists() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken7 t = _launch(address(new P6Quote(18)), USDC);

        string[6] memory sigs = [
            "mint(address,uint256)",
            "mint(uint256)",
            "_mint(address,uint256)",
            "issue(address,uint256)",
            "burn(uint256)",
            "burnFrom(address,uint256)"
        ];
        address[3] memory callers = [creator, portal, address(this)];
        uint256 hits;
        for (uint256 i; i < sigs.length; ++i) {
            for (uint256 j; j < callers.length; ++j) {
                vm.prank(callers[j]);
                (bool ok,) = address(t).call(abi.encodeWithSignature(sigs[i], address(this), uint256(1)));
                if (ok) hits++;
            }
        }
        assertEq(hits, 0, "a supply-changing entry point is reachable");

        // A second initialize is refused, from the Portal itself.
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        vm.prank(portal);
        t.initialize("X", "X", "", SUPPLY, portal, creator, portal, _extraExempt(), USDC, USDC);
        assertEq(t.totalSupply(), SUPPLY, "supply moved");

        // POSITIVE CONTROL: a function that exists answers.
        (bool controlOk,) = address(t).call(abi.encodeWithSignature("logo()"));
        assertTrue(controlOk, "control: logo() should answer");
    }

    /// @notice H3. `owner` is a label. No state-changing entry point consults it.
    function test_H3_ownerHasNoPowers() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken7 t = _launch(address(new P6Quote(18)), USDC);
        assertEq(t.owner(), creator);

        vm.startPrank(creator);
        (bool a,) = address(t).call(abi.encodeWithSignature("renounce()"));
        (bool b,) = address(t).call(abi.encodeWithSignature("setRewardTracker(address)", address(1)));
        (bool c,) = address(t).call(abi.encodeWithSignature("setExempt(address,bool)", creator, true));
        (bool d,) = address(t).call(abi.encodeWithSignature("reduceTaxes(uint16,uint16)", 0, 0));
        (bool e,) = address(t).call(abi.encodeWithSignature("setPayoutAsset(address)", address(1)));
        vm.stopPrank();
        assertFalse(a || b || c || d || e, "an owner-only power exists");

        vm.prank(creator);
        vm.expectRevert();
        t.transfer(address(1), 1);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    THE DEFAULT PATH, AGAINST #6's TOKEN, SIDE BY SIDE
//////////////////////////////////////////////////////////////////////////*/

/// @notice A USDC launch through Token7 (quote USDC, payout USDC) against #6's
///     token (quote USDC), under the same creator config: every field, the
///     exemption set, the tracker, and one full deposit and withdrawal.
contract Token7DefaultPathTest is Token7Base {
    ArgusV4LaunchToken6 internal impl6;

    function setUp() public override {
        super.setUp();
        impl6 = new ArgusV4LaunchToken6(VENUE, USDC, cfgReg);
    }

    function test_U1_noneMatchesSix() public {
        _sameAsSix(RewardMode.NONE);
    }

    function test_U2_quoteMatchesSix() public {
        _sameAsSix(RewardMode.QUOTE);
    }

    function test_U3_inKindMatchesSix() public {
        _sameAsSix(RewardMode.IN_KIND);
    }

    function _sameAsSix(RewardMode m) internal {
        _setMode(m, 1e18);

        ArgusV4LaunchToken6 o = ArgusV4LaunchToken6(Clones.clone(address(impl6)));
        vm.prank(portal);
        o.initialize("Argus", "ARG", "ipfs://logo", SUPPLY, portal, creator, portal, _extraExempt(), USDC);
        ArgusV4LaunchToken7 n = _launchKeep(USDC);

        assertEq(n.name(), o.name(), "name");
        assertEq(n.symbol(), o.symbol(), "symbol");
        assertEq(n.logo(), o.logo(), "logo");
        assertEq(n.totalSupply(), o.totalSupply(), "supply");
        assertEq(n.balanceOf(portal), o.balanceOf(portal), "recipient");
        assertEq(n.owner(), o.owner(), "owner");
        assertEq(n.portal(), o.portal(), "portal");
        assertEq(uint8(n.rewardMode()), uint8(o.rewardMode()), "mode");
        assertEq(n.quoteAsset(), o.quoteAsset(), "the default launch's quote differs");

        address[7] memory c = [portal, VENUE, ArgusConstants.DEAD, address(0), locker, alice, creator];
        for (uint256 i; i < c.length; ++i) {
            assertEq(n.isExempt(c[i]), o.isExempt(c[i]), "exempt set differs");
        }
        assertEq(n.isExempt(address(n)), o.isExempt(address(o)), "self-exemption differs");

        address otr = o.rewardTracker();
        address ntr = n.rewardTracker();
        assertEq(otr == address(0), ntr == address(0), "one cloned a tracker and the other did not");
        if (otr == address(0)) return;
        assertEq(n.isExempt(ntr), o.isExempt(otr), "tracker exemption differs");

        ArgusV4RewardTracker6 ot = ArgusV4RewardTracker6(payable(otr));
        ArgusV4RewardTracker6 nt = ArgusV4RewardTracker6(payable(ntr));
        assertEq(uint8(nt.mode()), uint8(ot.mode()), "tracker mode");
        assertEq(nt.payoutAsset() == address(n), ot.payoutAsset() == address(o), "in-kind-ness differs");
        if (ot.payoutAsset() != address(o)) assertEq(nt.payoutAsset(), ot.payoutAsset(), "payout differs");
        assertEq(nt.minimumShareBalance(), ot.minimumShareBalance(), "min share");
        for (uint256 i; i < c.length; ++i) {
            assertEq(nt.isExcluded(c[i]), ot.isExcluded(c[i]), "exclusion set differs");
        }

        bool inKind = m == RewardMode.IN_KIND;
        uint256 paidO = _fundAndPay(address(o), otr, inKind);
        uint256 paidN = _fundAndPay(address(n), ntr, inKind);
        assertGt(paidN, 0, "nothing was paid, so the comparison is vacuous");
        assertEq(paidN, paidO, "alice's payout differs");
        assertEq(nt.withdrawableOf(bob), ot.withdrawableOf(bob), "bob's entitlement differs");
        assertEq(nt.totalShares(), ot.totalShares(), "totalShares");
        assertEq(nt.accPerShareX128(), ot.accPerShareX128(), "accumulator");
    }

    function _fundAndPay(address token, address tr, bool inKind) internal returns (uint256 alicePaid) {
        vm.startPrank(portal);
        IERC20(token).transfer(alice, SUPPLY / 2);
        IERC20(token).transfer(bob, SUPPLY / 4);
        if (inKind) IERC20(token).transfer(tr, 1e24);
        vm.stopPrank();

        ArgusV4RewardTracker6 t = ArgusV4RewardTracker6(payable(tr));
        if (inKind) {
            t.syncDeposit();
        } else {
            P6Quote(USDC).mint(address(this), 1_000e6);
            P6Quote(USDC).approve(tr, 1_000e6);
            t.deposit(1_000e6);
        }

        vm.prank(alice);
        alicePaid = t.withdraw();
    }
}
