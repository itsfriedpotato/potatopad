// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4LaunchToken6} from "../../src/ArgusV4LaunchToken6.sol";
import {ArgusV4RewardTracker6} from "../../src/ArgusV4RewardTracker6.sol";
import {IArgusV4LaunchToken6} from "../../src/interfaces/IArgusV4LaunchToken6.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {IArgusV4LaunchToken} from "../../src/types/ArgusV4Types.sol";
import {ArgusConstants, ArgusErrors} from "../../src/types/ArgusTypes.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";

/// @dev A plain ERC-20 quote at a chosen scale. `decimals` is an IMMUTABLE on
///     purpose: it lives in runtime code, so `vm.etch` of this code onto
///     `ArgusUnits.USDC` carries it, and the etched copy answers 6 with no storage
///     write. That is what lets the tracker's `payoutAsset == ArgusUnits.USDC`
///     branch be reached at all - a mock deployed normally lands at a random
///     address and can never be "USDC".
contract P6Quote {
    uint8 public immutable decimals;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public totalSupply;

    constructor(uint8 d) {
        decimals = d;
    }

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
        totalSupply += a;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        require(balanceOf[msg.sender] >= a, "bal");
        unchecked {
            balanceOf[msg.sender] -= a;
            balanceOf[to] += a;
        }
        return true;
    }

    function transferFrom(address f, address t, uint256 a) external returns (bool) {
        require(allowance[f][msg.sender] >= a, "allow");
        allowance[f][msg.sender] -= a;
        require(balanceOf[f] >= a, "bal");
        unchecked {
            balanceOf[f] -= a;
            balanceOf[t] += a;
        }
        return true;
    }
}

/// @dev An asset with no `decimals()` at all. Refused at initialize, not defaulted.
contract P6NoDecimals {
    function transfer(address, uint256) external pure returns (bool) {
        return true;
    }
}

abstract contract Token6Base is Test {
    address internal constant VENUE = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address internal constant USDC = ArgusUnits.USDC;
    uint256 internal constant SUPPLY = 1e27;

    ArgusV4LaunchConfig internal cfgReg;
    ArgusV4LaunchToken6 internal impl;

    address internal portal = address(0xF0777A1);
    address internal creator = address(0xC4EA702);
    address internal locker = address(0x10CC6E);
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);

    function setUp() public virtual {
        // Arc USDC at its real address, answering 6. See {P6Quote}.
        vm.etch(USDC, address(new P6Quote(6)).code);
        cfgReg = new ArgusV4LaunchConfig();
        impl = new ArgusV4LaunchToken6(VENUE, USDC, cfgReg);
    }

    function _extraExempt() internal view returns (address[] memory e) {
        e = new address[](1);
        e[0] = locker;
    }

    function _setMode(RewardMode m, uint96 minShare) internal {
        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: m, minimumShareBalance: minShare}));
    }

    /// @dev Clone + initialize as a Portal's `_deployParts` does it: the Portal is
    ///     `supplyRecipient` AND `portal`, `owner` is the creator, and the ninth
    ///     argument is the quote the launch was admitted under.
    function _launch(address quote) internal returns (ArgusV4LaunchToken6 t) {
        t = ArgusV4LaunchToken6(Clones.clone(address(impl)));
        vm.prank(portal);
        t.initialize("Argus", "ARG", "ipfs://logo", SUPPLY, portal, creator, portal, _extraExempt(), quote);
    }

    function _tracker(ArgusV4LaunchToken6 t) internal view returns (ArgusV4RewardTracker6) {
        return ArgusV4RewardTracker6(payable(t.rewardTracker()));
    }

    /// @dev A bare native send, returning the revert selector rather than arming
    ///     `expectRevert`, so both outcomes are read off the same instrument.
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

contract Token6SeamTest is Token6Base {
    /// @notice S1. The nine-argument seam, pinned by literal, so changing the
    ///     interface and the implementation together is still red.
    function test_S1_selectorIsTheNineArgumentSeam() public pure {
        bytes4 got = ArgusV4LaunchToken6.initialize.selector;
        assertEq(got, IArgusV4LaunchToken6.initialize.selector, "implementation drifted from its interface");
        assertEq(got, bytes4(0x92e481f4), "not 0x92e481f4");
        // CONTROL: the frozen seam is still what it was, so the break is real.
        assertEq(IArgusV4LaunchToken.initialize.selector, bytes4(0xc4ee371e), "the frozen seam moved");
    }

    /// @notice S2. A Portal still calling the frozen eight-argument form is
    ///     refused, rather than launching a token wired to the wrong quote.
    function test_S2_theFrozenEightArgumentCallReverts() public {
        _setMode(RewardMode.QUOTE, 0);
        address c = Clones.clone(address(impl));

        vm.prank(portal);
        (bool ok,) = c.call(
            abi.encodeCall(
                IArgusV4LaunchToken.initialize,
                ("A", "A", "", SUPPLY, portal, creator, portal, _extraExempt())
            )
        );
        assertFalse(ok, "the eight-argument seam reached a nine-argument token");

        // CONTROL: the same clone takes the nine-argument call.
        vm.prank(portal);
        ArgusV4LaunchToken6(c).initialize("A", "A", "", SUPPLY, portal, creator, portal, _extraExempt(), USDC);
        assertEq(ArgusV4LaunchToken6(c).totalSupply(), SUPPLY, "control did not launch");
    }

    /// @notice P1. The implementation answers its DEFAULT and no launch quote. A
    ///     Portal whose deploy check still reads `quoteAsset()` off the
    ///     implementation gets zero and refuses; it must read `defaultQuoteAsset()`.
    function test_P1_theImplementationAnswersTheDefaultAndNoLaunchQuote() public view {
        assertEq(impl.defaultQuoteAsset(), USDC, "default");
        assertEq(impl.quoteAsset(), address(0), "the implementation carries a launch quote");
    }

    /// @notice T1. The tracker this token clones is ArgusV4RewardTracker6, created
    ///     by the token itself, locked, and the EIP-1167 target of every launch's
    ///     tracker. C1 rides along: a clone reads the implementation's immutables.
    function test_T1_theTokenCreatesAndClonesTheNewTracker() public {
        address ti = impl.trackerImpl();
        assertEq(
            keccak256(ti.code), keccak256(type(ArgusV4RewardTracker6).runtimeCode), "not the new tracker"
        );
        // CONTROL: the instrument can tell the two trackers apart.
        assertTrue(
            keccak256(type(ArgusV4RewardTracker).runtimeCode) != keccak256(ti.code),
            "CONTROL FAILED: the old and new tracker share code"
        );

        address[] memory none = new address[](0);
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        ArgusV4RewardTracker6(payable(ti))
            .initialize(address(0x70FE4), USDC, VENUE, RewardMode.QUOTE, 0, none);

        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken6 t = _launch(USDC);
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

    /// @notice Z1. A zero quote is refused - a QUOTE tracker against nothing.
    function test_Z1_aZeroQuoteIsRefused() public {
        address c = Clones.clone(address(impl));
        address[] memory e = _extraExempt();
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        vm.prank(portal);
        ArgusV4LaunchToken6(c).initialize("A", "A", "", SUPPLY, portal, creator, portal, e, address(0));
    }

    /// @notice Z2. Each constructor zero is refused.
    function test_Z2_theConstructorRefusesEachZero() public {
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusV4LaunchToken6(address(0), USDC, cfgReg);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusV4LaunchToken6(VENUE, address(0), cfgReg);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusV4LaunchToken6(VENUE, USDC, ArgusV4LaunchConfig(address(0)));
    }
}

/*//////////////////////////////////////////////////////////////////////////
    THE PER-CLONE QUOTE, AND DECIMALS
//////////////////////////////////////////////////////////////////////////*/

contract Token6QuoteTest is Token6Base {
    /// @notice Q1. A 6-decimal non-default quote is stored per clone, is the
    ///     QUOTE tracker's payout asset, and is what holders are actually paid in.
    function test_Q1_aSixDecimalQuoteIsStoredAndPaid() public {
        _perCloneQuote(6, 1_000e6);
    }

    /// @notice Q2. The same at 18 decimals, so a hidden scale is off by 1e12.
    function test_Q2_anEighteenDecimalQuoteIsStoredAndPaid() public {
        _perCloneQuote(18, 1_000e18);
    }

    function _perCloneQuote(uint8 dec, uint256 deposit) internal {
        P6Quote q = new P6Quote(dec);
        _setMode(RewardMode.QUOTE, 0);

        ArgusV4LaunchToken6 t = ArgusV4LaunchToken6(Clones.clone(address(impl)));
        address[] memory e = _extraExempt();
        vm.expectEmit(false, false, false, true, address(t));
        emit ArgusV4LaunchToken6.RewardTrackerCreated(address(0), RewardMode.QUOTE, address(q));
        vm.prank(portal);
        t.initialize("Q", "Q", "", SUPPLY, portal, creator, portal, e, address(q));

        ArgusV4RewardTracker6 tr = _tracker(t);
        assertEq(t.quoteAsset(), address(q), "per-clone quote not stored");
        assertEq(t.defaultQuoteAsset(), USDC, "the default moved");
        assertEq(tr.payoutAsset(), address(q), "the QUOTE tracker does not pay in the launch's quote");
        assertEq(tr.payoutDecimals(), dec, "decimals not recorded");
        assertEq(uint8(tr.mode()), uint8(RewardMode.QUOTE), "mode");

        vm.startPrank(portal);
        t.transfer(alice, SUPPLY / 2);
        t.transfer(bob, SUPPLY / 2);
        vm.stopPrank();

        q.mint(address(this), deposit);
        q.approve(address(tr), deposit);
        tr.deposit(deposit);

        vm.prank(alice);
        uint256 paid = tr.withdraw();
        assertApproxEqAbs(paid, deposit / 2, 1, "alice was not paid half");
        assertEq(q.balanceOf(alice), paid, "paid in some other asset");
        assertEq(P6Quote(USDC).balanceOf(alice), 0, "paid in the default quote");
    }

    /// @notice Q3. THE DEFECT, DIRECTLY: the original's quote was one immutable
    ///     shared by every clone. Three clones of ONE implementation, three quotes,
    ///     three payout assets.
    function test_Q3_clonesOfOneImplementationPayInTheirOwnQuotes() public {
        P6Quote a = new P6Quote(6);
        P6Quote b = new P6Quote(18);
        _setMode(RewardMode.QUOTE, 0);

        assertEq(_tracker(_launch(address(a))).payoutAsset(), address(a), "clone a");
        assertEq(_tracker(_launch(address(b))).payoutAsset(), address(b), "clone b");
        assertEq(_tracker(_launch(USDC)).payoutAsset(), USDC, "clone on the default");
    }

    /// @notice Q4. The quote is stored under every mode, and only QUOTE pays in it.
    function test_Q4_inKindAndNoneStoreTheQuoteAndDoNotPayInIt() public {
        P6Quote q = new P6Quote(18);

        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4LaunchToken6 k = _launch(address(q));
        assertEq(k.quoteAsset(), address(q), "IN_KIND: quote not stored");
        assertEq(_tracker(k).payoutAsset(), address(k), "IN_KIND must pay in the token");

        _setMode(RewardMode.NONE, 0);
        ArgusV4LaunchToken6 n = _launch(address(q));
        assertEq(n.quoteAsset(), address(q), "NONE: quote not stored");
        assertEq(n.rewardTracker(), address(0), "NONE cloned a tracker");
    }

    /// @notice D1. The tracker still refuses more than 18 decimals and an asset
    ///     with no `decimals()`, without scaling by it. Control at 18.
    function test_D1_over18AndUnreadableDecimalsAreStillRefused() public {
        address[] memory none = new address[](0);
        address ti = impl.trackerImpl();

        ArgusV4RewardTracker6 at18 = ArgusV4RewardTracker6(payable(Clones.clone(ti)));
        at18.initialize(address(0x70FE4), address(new P6Quote(18)), VENUE, RewardMode.QUOTE, 0, none);
        assertEq(at18.payoutDecimals(), 18, "control: 18 must be accepted");

        // Hoisted: `expectRevert` arms the NEXT call, and a `new` is a call.
        ArgusV4RewardTracker6 at19 = ArgusV4RewardTracker6(payable(Clones.clone(ti)));
        address q19 = address(new P6Quote(19));
        vm.expectRevert(ArgusV4RewardTracker6.PayoutAssetUnreadable.selector);
        at19.initialize(address(0x70FE4), q19, VENUE, RewardMode.QUOTE, 0, none);

        ArgusV4RewardTracker6 bad = ArgusV4RewardTracker6(payable(Clones.clone(ti)));
        address nd = address(new P6NoDecimals());
        vm.expectRevert(ArgusV4RewardTracker6.PayoutAssetUnreadable.selector);
        bad.initialize(address(0x70FE4), nd, VENUE, RewardMode.QUOTE, 0, none);
    }

    /// @notice D2. Through the token: a QUOTE launch under a 19-decimal quote
    ///     does not launch at all.
    function test_D2_aQuoteLaunchOverEighteenDecimalsReverts() public {
        _setMode(RewardMode.QUOTE, 0);
        address q19 = address(new P6Quote(19));
        ArgusV4LaunchToken6 t = ArgusV4LaunchToken6(Clones.clone(address(impl)));
        address[] memory e = _extraExempt();

        vm.expectRevert(ArgusV4RewardTracker6.PayoutAssetUnreadable.selector);
        vm.prank(portal);
        t.initialize("Q", "Q", "", SUPPLY, portal, creator, portal, e, q19);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    NATIVE: ACCEPTED ONLY WHEN THE PAYOUT ASSET IS ARC USDC
//////////////////////////////////////////////////////////////////////////*/

contract Token6NativeTest is Token6Base {
    /// @notice N1. A QUOTE tracker under a non-USDC quote refuses native, under
    ///     its own error, and holds nothing afterwards.
    function test_N1_nativeIsRefusedWhenThePayoutAssetIsNotUsdc() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4RewardTracker6 tr = _tracker(_launch(address(new P6Quote(18))));

        (bool ok, bytes4 sel) = _sendNative(address(tr), 1 ether);
        assertFalse(ok, "a non-USDC QUOTE tracker accepted native it can never pay out");
        assertEq(sel, ArgusV4RewardTracker6.NativeNotThePayoutAsset.selector, "refused for the wrong reason");
        assertEq(address(tr).balance, 0, "value was stranded");
    }

    /// @notice N2. A QUOTE tracker under Arc USDC accepts it, as the original did.
    function test_N2_nativeIsAcceptedWhenThePayoutAssetIsUsdc() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4RewardTracker6 tr = _tracker(_launch(USDC));

        (bool ok,) = _sendNative(address(tr), 1 ether);
        assertTrue(ok, "a USDC QUOTE tracker refused native");
        assertEq(address(tr).balance, 1 ether, "the value did not land");
    }

    /// @notice N3. The other two cases the original decided, decided the same
    ///     way: IN_KIND refuses, and so does the un-initialized implementation.
    function test_N3_inKindAndTheImplementationStillRefuse() public {
        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4RewardTracker6 k = _tracker(_launch(USDC));

        (bool okKind, bytes4 selKind) = _sendNative(address(k), 1 ether);
        assertFalse(okKind, "IN_KIND accepted native");
        assertEq(selKind, ArgusV4RewardTracker6.NativeNotThePayoutAsset.selector, "IN_KIND reason");

        (bool okImpl, bytes4 selImpl) = _sendNative(impl.trackerImpl(), 1 ether);
        assertFalse(okImpl, "the implementation accepted native");
        assertEq(selImpl, ArgusV4RewardTracker6.NativeNotThePayoutAsset.selector, "implementation reason");
    }

    /// @notice N4. CONTROL: the ORIGINAL tracker, wired exactly as a non-USDC
    ///     QUOTE launch would wire it, accepts the same send and strands it - the
    ///     one path that could account it cannot see it. Without this, N1 could be
    ///     passing against a send that nothing would ever have accepted.
    function test_N4_control_theOriginalTrackerAcceptsAndStrands() public {
        P6Quote q = new P6Quote(18);
        ArgusV4RewardTracker old =
            ArgusV4RewardTracker(payable(Clones.clone(address(new ArgusV4RewardTracker()))));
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
    THE DEFAULT-USDC PATH, AGAINST THE ORIGINAL, SIDE BY SIDE
//////////////////////////////////////////////////////////////////////////*/

/// @notice The default path behaves exactly as before: the ORIGINAL token and
///     tracker (Portal #5's implementations) and the new pair, launched under the
///     same creator config against the same USDC, are compared field by field and
///     then driven through the same holders, deposit and withdrawal.
contract Token6DefaultPathTest is Token6Base {
    ArgusV4LaunchToken internal oldImpl;

    function setUp() public override {
        super.setUp();
        oldImpl = new ArgusV4LaunchToken(address(new ArgusV4RewardTracker()), VENUE, USDC, cfgReg);
    }

    function test_U1_noneMatchesTheOriginal() public {
        _sameAsOriginal(RewardMode.NONE);
    }

    function test_U2_quoteMatchesTheOriginal() public {
        _sameAsOriginal(RewardMode.QUOTE);
    }

    function test_U3_inKindMatchesTheOriginal() public {
        _sameAsOriginal(RewardMode.IN_KIND);
    }

    function _sameAsOriginal(RewardMode m) internal {
        _setMode(m, 1e18);

        ArgusV4LaunchToken o = ArgusV4LaunchToken(Clones.clone(address(oldImpl)));
        vm.prank(portal);
        o.initialize("Argus", "ARG", "ipfs://logo", SUPPLY, portal, creator, portal, _extraExempt());
        ArgusV4LaunchToken6 n = _launch(USDC);

        assertEq(n.name(), o.name(), "name");
        assertEq(n.symbol(), o.symbol(), "symbol");
        assertEq(n.logo(), o.logo(), "logo");
        assertEq(n.totalSupply(), o.totalSupply(), "supply");
        assertEq(n.balanceOf(portal), o.balanceOf(portal), "recipient");
        assertEq(n.owner(), o.owner(), "owner");
        assertEq(n.portal(), o.portal(), "portal");
        assertEq(uint8(n.rewardMode()), uint8(o.rewardMode()), "mode");
        assertEq(n.quoteAsset(), o.quoteAsset(), "the default launch's quote differs");
        _sameExemptions(o, n);

        address otr = o.rewardTracker();
        address ntr = n.rewardTracker();
        assertEq(otr == address(0), ntr == address(0), "one cloned a tracker and the other did not");
        if (otr == address(0)) return;

        _sameTracker(
            ArgusV4RewardTracker(payable(otr)), ArgusV4RewardTracker6(payable(ntr)), address(o), address(n)
        );

        bool inKind = m == RewardMode.IN_KIND;
        uint256 paidO = _fundAndPay(address(o), otr, inKind);
        uint256 paidN = _fundAndPay(address(n), ntr, inKind);
        assertGt(paidN, 0, "nothing was paid, so the comparison is vacuous");
        assertEq(paidN, paidO, "alice's payout differs");

        // The two ABIs are identical outside `receive`, so one cast reads both.
        ArgusV4RewardTracker6 ro = ArgusV4RewardTracker6(payable(otr));
        ArgusV4RewardTracker6 rn = ArgusV4RewardTracker6(payable(ntr));
        assertEq(rn.withdrawableOf(bob), ro.withdrawableOf(bob), "bob's entitlement differs");
        assertEq(rn.totalShares(), ro.totalShares(), "totalShares");
        assertEq(rn.accPerShareX128(), ro.accPerShareX128(), "accumulator");

        (bool okO,) = _sendNative(otr, 1 ether);
        (bool okN,) = _sendNative(ntr, 1 ether);
        assertEq(okN, okO, "the native decision changed on the default path");
    }

    function _common() internal view returns (address[7] memory) {
        return [portal, VENUE, ArgusConstants.DEAD, address(0), locker, alice, creator];
    }

    function _sameExemptions(ArgusV4LaunchToken o, ArgusV4LaunchToken6 n) internal view {
        address[7] memory c = _common();
        for (uint256 i; i < c.length; ++i) {
            assertEq(n.isExempt(c[i]), o.isExempt(c[i]), "exempt set differs");
        }
        assertEq(n.isExempt(address(n)), o.isExempt(address(o)), "self-exemption differs");
        assertEq(n.isExempt(n.rewardTracker()), o.isExempt(o.rewardTracker()), "tracker exemption differs");
    }

    function _sameTracker(ArgusV4RewardTracker ot, ArgusV4RewardTracker6 nt, address o, address n)
        internal
        view
    {
        assertEq(uint8(nt.mode()), uint8(ot.mode()), "tracker mode");
        assertEq(nt.payoutAsset() == n, ot.payoutAsset() == o, "in-kind-ness differs");
        if (ot.payoutAsset() != o) {
            assertEq(nt.payoutAsset(), ot.payoutAsset(), "QUOTE payout asset differs");
        }
        assertEq(nt.payoutDecimals(), ot.payoutDecimals(), "decimals");
        assertEq(nt.venue(), ot.venue(), "venue");
        assertEq(nt.minimumShareBalance(), ot.minimumShareBalance(), "min share");
        assertEq(nt.token(), n, "new token");
        assertEq(ot.token(), o, "old token");

        address[7] memory c = _common();
        for (uint256 i; i < c.length; ++i) {
            assertEq(nt.isExcluded(c[i]), ot.isExcluded(c[i]), "exclusion set differs");
        }
        assertEq(nt.isExcluded(n), ot.isExcluded(o), "token exclusion differs");
        assertEq(nt.isExcluded(address(nt)), ot.isExcluded(address(ot)), "self exclusion differs");
    }

    /// @dev Same holders, same deposit, one withdrawal. Driven through one cast
    ///     because the two trackers share every selector used here.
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
