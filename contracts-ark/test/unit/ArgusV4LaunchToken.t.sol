// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {IArgusV4LaunchToken} from "../../src/ArgusV4Portal.sol";
import {ArgusConstants, ArgusErrors} from "../../src/types/ArgusTypes.sol";

/// @dev A 6-decimal ERC-20 stand-in for the quote asset. Deliberately NOT 18, so
///     an accidental 18dp assumption on the reward path shows up as a factor of
///     1e12 rather than as nothing.
/// @dev A 6-decimal ERC-20 stand-in for the quote asset, WITH A BLOCKLIST.
///
///     The blocklist is not decoration. An ERC-20 payout calls no recipient hook,
///     so a recipient CANNOT refuse one - the only way a payout fails is the ASSET
///     refusing, and on Arc that is exactly the mechanism: the quote asset is a
///     view onto the native balance and the node enforces a sanctions blocklist
///     below the EVM on native movement. This models the asset saying no.
///     It is a faithful model of the SHAPE and is not evidence about the real
///     blocklist, which nothing on a fork can reproduce.
contract MockQuote {
    string public name = "Mock USDC";
    string public symbol = "mUSDC";
    uint8 public immutable decimals;

    mapping(address => bool) public blocked;

    function setBlocked(address a, bool v) external {
        blocked[a] = v;
    }

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public totalSupply;

    event Transfer(address indexed from, address indexed to, uint256 value);

    constructor(uint8 d) {
        decimals = d;
    }

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
        totalSupply += a;
        emit Transfer(address(0), to, a);
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        if (blocked[to]) return false; // a failure that does NOT revert
        require(balanceOf[msg.sender] >= a, "bal");
        unchecked {
            balanceOf[msg.sender] -= a;
            balanceOf[to] += a;
        }
        emit Transfer(msg.sender, to, a);
        return true;
    }

    function transferFrom(address f, address t, uint256 a) external returns (bool) {
        uint256 al = allowance[f][msg.sender];
        if (al != type(uint256).max) {
            require(al >= a, "allow");
            allowance[f][msg.sender] = al - a;
        }
        require(balanceOf[f] >= a, "bal");
        unchecked {
            balanceOf[f] -= a;
            balanceOf[t] += a;
        }
        emit Transfer(f, t, a);
        return true;
    }
}

/// @dev An asset with no `decimals()` at all. The tracker must refuse it at
///     initialize rather than default a scale.
contract NoDecimalsAsset {
    function transfer(address, uint256) external pure returns (bool) {
        return true;
    }
}

/// @dev Refuses every incoming transfer. Stands in for an unpayable holder.
contract PayoutRejector {
    fallback() external payable {
        revert("no");
    }
}

abstract contract V4TokenBase is Test {
    address internal constant VENUE = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    uint256 internal constant SUPPLY = 1e27;

    ArgusV4LaunchConfig internal cfgReg;
    ArgusV4RewardTracker internal trackerImpl;
    MockQuote internal quote;

    address internal portal = address(0xF0777A1);
    address internal creator = address(0xC4EA702);
    address internal locker = address(0x10CC6E);

    function _setUpParts() internal {
        cfgReg = new ArgusV4LaunchConfig();
        trackerImpl = new ArgusV4RewardTracker();
        quote = new MockQuote(6);
    }

    function _impl() internal returns (ArgusV4LaunchToken) {
        return new ArgusV4LaunchToken(address(trackerImpl), VENUE, address(quote), cfgReg);
    }

    function _extraExempt() internal view returns (address[] memory e) {
        e = new address[](1);
        e[0] = locker;
    }

    /// @dev Clone + initialize, exactly as `ArgusV4Portal._deployParts` does it:
    ///     the Portal is `supplyRecipient` AND `portal`, and `owner` is the
    ///     creator that signed the launch.
    function _launch(ArgusV4LaunchToken impl, uint256 supply)
        internal
        returns (ArgusV4LaunchToken t)
    {
        t = ArgusV4LaunchToken(Clones.clone(address(impl)));
        vm.prank(portal);
        t.initialize("Argus", "ARG", "ipfs://logo", supply, portal, creator, portal, _extraExempt());
    }

    function _setMode(RewardMode m, uint96 minShare) internal {
        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: m, minimumShareBalance: minShare}));
    }
}

/*//////////////////////////////////////////////////////////////////////////
    THE SEAM, AND THE THREE BINDING REQUIREMENTS QUOTED IN THE PORTAL
//////////////////////////////////////////////////////////////////////////*/

contract V4LaunchTokenSeamTest is V4TokenBase {
    function setUp() public {
        _setUpParts();
    }

    /// @notice The frozen seam. `ArgusV4Portal` is merged and calls exactly this
    ///     selector, so a reordered argument must be a red test here rather than
    ///     a revert on chain.
    function test_S1_selectorMatchesTheFrozenSeam() public pure {
        bytes4 want = IArgusV4LaunchToken.initialize.selector;
        bytes4 got = ArgusV4LaunchToken.initialize.selector;
        assertEq(got, want, "selector drifted from the seam");
        // The literal, so the test fails if BOTH sides are changed together.
        assertEq(got, bytes4(0xc4ee371e), "not 0xc4ee371e");
    }

    /// @notice R1 (`ArgusV4Portal.sol:91`) - mint EXACTLY `totalSupply`, in
    ///     `initialize`, and no more.
    function test_R1_exactSupplyIsMinted() public {
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        assertEq(t.totalSupply(), SUPPLY, "totalSupply");
        assertEq(t.balanceOf(portal), SUPPLY, "the whole supply went to the recipient");
    }

    /// @notice R1's other half: nobody else is credited. The `test_S8`/`test_V1`
    ///     shape the Portal says its anchor cannot see.
    function test_H1_noHiddenPremint() public {
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        // Sum of every address this launch could plausibly have credited.
        uint256 accounted = t.balanceOf(portal) + t.balanceOf(creator) + t.balanceOf(address(t))
            + t.balanceOf(locker) + t.balanceOf(VENUE) + t.balanceOf(ArgusConstants.DEAD);
        assertEq(accounted, t.totalSupply(), "an address outside the launch holds supply");
        assertEq(t.balanceOf(creator), 0, "creator was credited");
    }

    /// @notice R2 (`:92`) - no inflation, ever. The strong form: there is no mint
    ///     entry point on the ABI at all, so `test_S9`/`test_L8`/`test_V3` are
    ///     unreachable rather than merely untested.
    function test_H2_noMintEntryPointExists() public {
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);

        // Every plausible spelling, from every plausible caller. A hit is a
        // successful call, not a revert.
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
                if (ok) {
                    hits++;
                    console2.log("REACHABLE:", sigs[i]);
                }
            }
        }
        assertEq(hits, 0, "a supply-changing entry point is reachable");

        // POSITIVE CONTROL, same instrument, same run: a function that DOES
        // exist answers, so a zero above is an absence and not a broken probe.
        vm.prank(creator);
        (bool controlOk,) = address(t).call(abi.encodeWithSignature("logo()"));
        assertTrue(controlOk, "control: logo() should answer");
    }

    /// @notice R3 (`:92-95`) - `0x...dEaD` is an ORDINARY HOLDER.
    ///
    /// @dev The Portal transfers its rounding residue there at `:772` and reads
    ///     the anchor at `:833`, so a token that burned on transfer to that
    ///     address would fail `SupplyNotAnchored` on EVERY launch.
    function test_R3_deadIsAnOrdinaryHolder() public {
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        uint256 before = t.totalSupply();

        uint256 residue = 254_169_568; // the largest the Portal measured
        vm.prank(portal);
        t.transfer(ArgusConstants.DEAD, residue);

        assertEq(t.totalSupply(), before, "totalSupply moved on a transfer to DEAD");
        assertEq(t.balanceOf(ArgusConstants.DEAD), residue, "DEAD did not receive it");
    }

    /// @notice R2 restated as the property the Portal's anchor actually checks:
    ///     `totalSupply()` at the end of the launch equals the number the curve
    ///     was priced against.
    function test_R2_totalSupplyIsConstantAcrossTheWholeLaunch() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        assertEq(t.totalSupply(), SUPPLY);

        // Move the supply around the way a launch does - to the venue, to the
        // locker, to DEAD - and the anchor still holds.
        vm.startPrank(portal);
        t.transfer(VENUE, SUPPLY / 2);
        t.transfer(locker, SUPPLY / 4);
        t.transfer(ArgusConstants.DEAD, 1234);
        vm.stopPrank();

        assertEq(t.totalSupply(), SUPPLY, "supply is not fixed");
    }

    /// @notice The clone target is locked, and the Portal depends on it.
    function test_S2_implementationCannotBeInitialized() public {
        ArgusV4LaunchToken impl = _impl();
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        impl.initialize("x", "x", "", SUPPLY, portal, creator, portal, _extraExempt());
    }

    function test_S3_aCloneInitializesOnlyOnce() public {
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        t.initialize("y", "y", "", SUPPLY, portal, creator, portal, _extraExempt());
    }

    /// @notice A clone reads the IMPLEMENTATION's immutables. Asserted rather
    ///     than assumed - it is the whole justification for putting
    ///     per-deployment config in immutables while `ArgusTaxToken` puts
    ///     per-launch config in storage.
    function test_C1_aCloneReadsTheImplementationsImmutables() public {
        ArgusV4LaunchToken impl = _impl();
        ArgusV4LaunchToken t = _launch(impl, SUPPLY);

        assertEq(t.trackerImpl(), address(trackerImpl), "trackerImpl");
        assertEq(t.poolManager(), VENUE, "poolManager");
        assertEq(t.quoteAsset(), address(quote), "quoteAsset");
        assertEq(address(t.launchConfig()), address(cfgReg), "launchConfig");

        // And the clone's own storage really is fresh - the pair of facts
        // together is what the design rests on.
        assertEq(impl.totalSupply(), 0, "implementation minted");
        assertEq(t.totalSupply(), SUPPLY, "clone did not mint");
    }

    /// @notice Metadata comes from clone storage, not the constructor.
    function test_C2_cloneMetadataIsNotTheImplementations() public {
        ArgusV4LaunchToken impl = _impl();
        ArgusV4LaunchToken t = _launch(impl, SUPPLY);
        assertEq(t.name(), "Argus");
        assertEq(t.symbol(), "ARG");
        assertEq(t.logo(), "ipfs://logo");
        assertEq(impl.name(), "", "implementation should report nothing");
    }

    /// @notice `owner` is a label. No state-changing entry point consults it.
    function test_H3_ownerHasNoPowers() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        assertEq(t.owner(), creator);

        // The complete state-changing surface of this token, from the owner.
        // Only the ERC-20 ones may succeed, and only on the owner's own balance.
        vm.startPrank(creator);
        (bool a,) = address(t).call(abi.encodeWithSignature("renounce()"));
        (bool b,) = address(t).call(abi.encodeWithSignature("setRewardTracker(address)", address(1)));
        (bool c,) = address(t).call(abi.encodeWithSignature("setExempt(address,bool)", creator, true));
        (bool d,) = address(t).call(abi.encodeWithSignature("reduceTaxes(uint16,uint16)", 0, 0));
        vm.stopPrank();
        assertFalse(a || b || c || d, "an owner-only power exists");

        // The owner cannot move a supply it does not hold, which is the whole of
        // what "no powers" has to mean for an ERC-20.
        vm.prank(creator);
        vm.expectRevert();
        t.transfer(address(1), 1);
    }

    /// @notice The exempt set is fixed at initialize and carries the locker the
    ///     Portal named.
    function test_S4_exemptSetIsWhatTheLaunchNamed() public {
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        assertTrue(t.isExempt(locker), "locker (extraExempt) not exempt");
        assertTrue(t.isExempt(VENUE), "venue not exempt");
        assertTrue(t.isExempt(portal), "portal not exempt");
        assertTrue(t.isExempt(ArgusConstants.DEAD), "DEAD not exempt");
        assertTrue(t.isExempt(address(t)), "self not exempt");
        assertFalse(t.isExempt(creator), "creator should NOT be exempt");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    REWARDS - THE FLAG, THE DECIMALS, THE EXCLUSION, AND IN-KIND COMPOUNDING
//////////////////////////////////////////////////////////////////////////*/

contract V4RewardTrackerTest is V4TokenBase {
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);

    function setUp() public {
        _setUpParts();
    }

    function _tracker(ArgusV4LaunchToken t) internal view returns (ArgusV4RewardTracker) {
        return ArgusV4RewardTracker(payable(t.rewardTracker()));
    }

    /// @dev Fund the tracker by pulling, the ordinary path.
    function _fund(ArgusV4RewardTracker tr, uint256 amount) internal {
        MockQuote q = MockQuote(tr.payoutAsset());
        q.mint(address(this), amount);
        q.approve(address(tr), amount);
        tr.deposit(amount);
    }

    // ---------------------------------------------------------- the one flag --

    /// @notice `RewardMode.NONE` is the absence of the feature: no tracker, and
    ///     `_update` does no extra work.
    function test_F1_noneClonesNoTracker() public {
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        assertEq(t.rewardTracker(), address(0));
        assertTrue(t.rewardMode() == RewardMode.NONE);
    }

    /// @notice An unwritten config IS `NONE`, by construction rather than by a
    ///     branch. Pinned so a member added at enum position zero cannot silently
    ///     change what an absent config means.
    function test_F2_unsetCreatorGetsNone() public {
        (RewardMode m, uint96 s) = cfgReg.configFor(address(0xDEADBEEF));
        assertTrue(m == RewardMode.NONE, "unset is not NONE");
        assertEq(s, 0);
        assertEq(uint256(uint8(RewardMode.NONE)), 0, "NONE is no longer enum position 0");
    }

    /// @notice ONE flag selects the payout asset and nothing else.
    function test_F3_theFlagIsOneAddress() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken tq = _launch(_impl(), SUPPLY);
        assertEq(_tracker(tq).payoutAsset(), address(quote), "QUOTE pays the quote asset");

        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4LaunchToken tk = _launch(_impl(), SUPPLY);
        assertEq(_tracker(tk).payoutAsset(), address(tk), "IN_KIND pays the token itself");

        // Everything else about the two trackers is identical.
        assertEq(_tracker(tq).venue(), _tracker(tk).venue());
        assertEq(_tracker(tq).MAX_BATCH(), _tracker(tk).MAX_BATCH());
    }

    /// @notice A creator's config is theirs alone. There is no path by which one
    ///     creator's choice lands on another's launch.
    function test_F4_configIsKeyedToTheLaunchSigner() public {
        _setMode(RewardMode.IN_KIND, 0);

        // A DIFFERENT owner - the Portal would pass whoever signed.
        address other = address(0x0FFE12);
        ArgusV4LaunchToken t = ArgusV4LaunchToken(Clones.clone(address(_impl())));
        vm.prank(portal);
        t.initialize("O", "O", "", SUPPLY, portal, other, portal, _extraExempt());

        assertTrue(t.rewardMode() == RewardMode.NONE, "another creator's config leaked in");
    }

    // ------------------------------------------------------------- decimals --

    /// @notice P-2. THE TEST THAT FAILS IF A DECIMAL SCALE IS HARDCODED.
    ///
    /// @dev The identical distribution is run against a 6-decimal and an
    ///     18-decimal payout asset, and each holder must be paid in THAT ASSET'S
    ///     OWN UNITS. A `1e12` anywhere on the reward path makes one of the two
    ///     halves wrong by a factor of 1e12; nothing else does.
    function test_D1_quoteDecimalsAreNotAssumed() public {
        uint256 paid6 = _distributeUnder(6, 1_000e6);
        uint256 paid18 = _distributeUnder(18, 1_000e18);

        // Alice holds half the eligible supply in both runs, so she takes half
        // the deposit - EXPRESSED IN THE PAYOUT ASSET'S OWN UNITS - less at most
        // one unit to the accumulator's deliberate truncation (see
        // {ArgusV4RewardTracker-_deposit}: the lost wei stays in the contract
        // rather than being carried forward).
        assertApproxEqAbs(paid6, 500e6, 1, "6dp payout is not in 6dp units");
        assertApproxEqAbs(paid18, 500e18, 1, "18dp payout is not in 18dp units");

        // THE ASSERTION THAT FAILS IF A SCALE IS HARDCODED. A `1e12` on the
        // reward path makes exactly one of these two wrong by a factor of 1e12,
        // so the ratio is the discriminator, not either value alone.
        // THE MARGIN, NOT JUST THE SCORE. The two runs differ by one 6dp unit of
        // truncation re-expressed at 18dp - a relative delta of 2e-7, measured.
        // The defect this screens for is a factor of 1e12, i.e. a relative delta
        // of ~1e12. The threshold sits at 1e-5: five orders of magnitude above
        // the honest residual and seventeen below the defect.
        assertApproxEqRel(paid18, paid6 * 1e12, 1e13, "the two runs did not scale together");
        console2.log("6dp paid :", paid6);
        console2.log("18dp paid:", paid18);
    }

    function _distributeUnder(uint8 dec, uint256 deposit) internal returns (uint256 alicePaid) {
        MockQuote q = new MockQuote(dec);
        ArgusV4LaunchConfig reg = new ArgusV4LaunchConfig();
        ArgusV4LaunchToken impl =
            new ArgusV4LaunchToken(address(trackerImpl), VENUE, address(q), reg);

        vm.prank(creator);
        reg.setConfig(RewardConfig({mode: RewardMode.QUOTE, minimumShareBalance: 0}));

        ArgusV4LaunchToken t = ArgusV4LaunchToken(Clones.clone(address(impl)));
        vm.prank(portal);
        t.initialize("D", "D", "", SUPPLY, portal, creator, portal, _extraExempt());

        ArgusV4RewardTracker tr = _tracker(t);
        assertEq(tr.payoutDecimals(), dec, "decimals not recorded");

        // Two equal eligible holders.
        vm.startPrank(portal);
        t.transfer(alice, SUPPLY / 2);
        t.transfer(bob, SUPPLY / 2);
        vm.stopPrank();
        assertEq(tr.totalShares(), SUPPLY, "both holders should be eligible");

        q.mint(address(this), deposit);
        q.approve(address(tr), deposit);
        tr.deposit(deposit);

        vm.prank(alice);
        alicePaid = tr.withdraw();
        assertEq(q.balanceOf(alice), alicePaid, "the recipient's balance did not move");
    }

    /// @notice An asset whose scale cannot be read is refused at launch, not
    ///     defaulted. POSITIVE CONTROL: the same wiring with a readable asset
    ///     initializes.
    function test_D2_unreadableDecimalsAreRefused() public {
        NoDecimalsAsset bad = new NoDecimalsAsset();
        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(Clones.clone(address(trackerImpl))));
        address[] memory none = new address[](0);

        vm.expectRevert(ArgusV4RewardTracker.PayoutAssetUnreadable.selector);
        tr.initialize(address(0x70FE4), address(bad), VENUE, RewardMode.QUOTE, 0, none);

        // Control, same instrument.
        ArgusV4RewardTracker ok = ArgusV4RewardTracker(payable(Clones.clone(address(trackerImpl))));
        ok.initialize(address(0x70FE4), address(quote), VENUE, RewardMode.QUOTE, 0, none);
        assertEq(ok.payoutDecimals(), 6);
    }

    /// @notice More than 18 decimals is refused too - the boundary, with a
    ///     control just inside it.
    function test_D3_over18DecimalsIsRefused() public {
        address[] memory none = new address[](0);

        ArgusV4RewardTracker at18 = ArgusV4RewardTracker(payable(Clones.clone(address(trackerImpl))));
        at18.initialize(address(0x70FE4), address(new MockQuote(18)), VENUE, RewardMode.QUOTE, 0, none);
        assertEq(at18.payoutDecimals(), 18, "control: 18 must be accepted");

        // HOIST THE DEPLOYMENT. `vm.expectRevert` arms the NEXT call, and an
        // argument-position `new MockQuote(19)` is a call - the first version of
        // this test caught the creation instead of the initialize and reported
        // "next call did not revert as expected".
        ArgusV4RewardTracker at19 = ArgusV4RewardTracker(payable(Clones.clone(address(trackerImpl))));
        address q19 = address(new MockQuote(19));
        vm.expectRevert(ArgusV4RewardTracker.PayoutAssetUnreadable.selector);
        at19.initialize(address(0x70FE4), q19, VENUE, RewardMode.QUOTE, 0, none);
    }

    // ------------------------------------------------------------ exclusions --

    /// @notice P-3. The venue is excluded at initialize, with no lazy discovery
    ///     and nothing on the transfer path to discover.
    function test_E1_venueIsExcludedFromTheStart() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        assertTrue(tr.isExcluded(VENUE), "venue not excluded");
        assertTrue(tr.isExcluded(locker), "locker (extraExempt) not excluded");
        assertTrue(tr.isExcluded(ArgusConstants.DEAD), "DEAD not excluded");
        assertTrue(tr.isExcluded(address(t)), "token not excluded");
        assertTrue(tr.isExcluded(address(tr)), "tracker not excluded");
        assertFalse(tr.isExcluded(alice), "a real holder must not be excluded");

        // And it holds from the FIRST transfer, not after a discovery call.
        vm.prank(portal);
        t.transfer(VENUE, SUPPLY);
        assertEq(tr.totalShares(), 0, "the venue was counted as a shareholder");
        assertEq(tr.shareOf(VENUE), 0);
    }

    /// @notice A deposit landing while only the venue holds is BANKED, not burnt.
    function test_E2_depositWithNoEligibleHolderIsBanked() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        vm.prank(portal);
        t.transfer(VENUE, SUPPLY);

        _fund(tr, 100e6);
        assertEq(tr.heldPayout(), 100e6, "not banked");
        assertEq(tr.accPerShareX128(), 0, "the accumulator moved with no shares");

        // The first real holder to clear the floor releases it.
        vm.prank(VENUE);
        t.transfer(alice, SUPPLY / 2);
        _fund(tr, 1e6);
        assertEq(tr.heldPayout(), 0, "bank not released");

        vm.prank(alice);
        uint256 got = tr.withdraw();
        assertApproxEqAbs(got, 101e6, 1, "the released bank did not reach the holder");
    }

    /// @notice The locker is paid the token side of every fee harvest and must
    ///     never earn rewards on it.
    function test_E3_lockerEarnsNothing() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        vm.startPrank(portal);
        t.transfer(alice, SUPPLY / 2);
        t.transfer(locker, SUPPLY / 2); // a very large fee harvest
        vm.stopPrank();

        assertEq(tr.shareOf(locker), 0, "the locker holds a share");
        assertEq(tr.totalShares(), SUPPLY / 2, "the locker is in the denominator");

        _fund(tr, 100e6);
        assertEq(tr.withdrawableOf(locker), 0, "the locker accrued rewards");
        assertApproxEqAbs(tr.withdrawableOf(alice), 100e6, 1, "alice should take all of it");
    }

    // ------------------------------------------------- in-kind, and the trap --

    /// @notice IN-KIND COMPOUNDS: being paid in the token raises the recipient's
    ///     share of the NEXT distribution.
    function test_K1_inKindCompounds() public {
        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        // Alice 25%, Bob 75% of the eligible supply.
        vm.startPrank(portal);
        t.transfer(alice, SUPPLY / 4);
        t.transfer(bob, (SUPPLY * 3) / 4);
        vm.stopPrank();

        uint256 aliceShare0 = tr.shareOf(alice);

        // Fund in-kind: someone sends tokens to the tracker and syncs them.
        vm.prank(bob);
        t.transfer(address(tr), 1e24);
        tr.syncDeposit();

        vm.prank(alice);
        uint256 paid = tr.withdraw();
        assertGt(paid, 0, "in-kind paid nothing");
        assertEq(t.balanceOf(alice), aliceShare0 + paid, "the payout is in the token");

        // THE COMPOUNDING: the payout raised her share, with no further transfer.
        assertEq(tr.shareOf(alice), aliceShare0 + paid, "the share did not compound");
        assertGt(tr.shareOf(alice), aliceShare0, "share did not grow");
    }

    /// @notice IN-KIND INHERITS THE EXCLUSION: an excluded address is paid
    ///     nothing, so nothing compounds for it either.
    function test_K2_inKindInheritsTheExclusion() public {
        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        vm.startPrank(portal);
        t.transfer(alice, SUPPLY / 2);
        t.transfer(VENUE, SUPPLY / 4);
        t.transfer(locker, SUPPLY / 4);
        vm.stopPrank();

        vm.prank(alice);
        t.transfer(address(tr), 1e23);
        tr.syncDeposit();

        assertEq(tr.withdrawableOf(VENUE), 0, "the venue accrued in-kind rewards");
        assertEq(tr.withdrawableOf(locker), 0, "the locker accrued in-kind rewards");
        assertEq(tr.withdrawableOf(ArgusConstants.DEAD), 0, "DEAD accrued in-kind rewards");
    }

    /// @notice 🔴 THE TRAP. An in-kind payout re-enters `setShare` through the
    ///     token's own `_update`, INSIDE `_payStipended`. It must not double-credit.
    ///
    /// @dev The mutant is `_payStipended` zeroing `pending` AFTER the transfer
    ///     rather than before; under it the reentrant `_settle` sees a stale debt
    ///     and the holder is paid twice. See the mutation table in the report.
    function test_K5_inKindPayoutCannotDoubleCredit() public {
        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        vm.startPrank(portal);
        t.transfer(alice, SUPPLY / 2);
        t.transfer(bob, SUPPLY / 2);
        vm.stopPrank();

        uint256 deposit = 1e24;
        vm.prank(bob);
        t.transfer(address(tr), deposit);
        tr.syncDeposit();

        uint256 owed = tr.withdrawableOf(alice);
        uint256 trackerBefore = t.balanceOf(address(tr));

        vm.prank(alice);
        uint256 paid = tr.withdraw();

        assertEq(paid, owed, "paid something other than what was owed");
        // THE CONSERVATION LAW: the tracker's balance fell by exactly the payout.
        assertEq(t.balanceOf(address(tr)), trackerBefore - paid, "the tracker paid out twice");
        // And a second withdraw takes nothing.
        vm.prank(alice);
        assertEq(tr.withdraw(), 0, "a second withdraw paid again");

        // The contract never promises more than it holds.
        assertEq(tr.accountedBalance(), t.balanceOf(address(tr)), "accounting drifted from the balance");
    }

    /// @notice The accounting identity that the reentrancy test above is a special
    ///     case of: this contract never owes out more than it holds.
    function test_K6_accountedBalanceTracksTheRealBalance() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        vm.startPrank(portal);
        t.transfer(alice, SUPPLY / 3);
        t.transfer(bob, SUPPLY / 3);
        vm.stopPrank();

        _fund(tr, 777e6);
        assertEq(tr.accountedBalance(), quote.balanceOf(address(tr)));

        vm.prank(alice);
        tr.withdraw();
        assertEq(tr.accountedBalance(), quote.balanceOf(address(tr)), "after one payout");

        vm.prank(bob);
        tr.withdraw();
        assertEq(tr.accountedBalance(), quote.balanceOf(address(tr)), "after both");
    }

    /// @notice A plain transfer in - no `deposit()` call - is still distributable.
    ///     Mandatory on Arc: a native send raises the quote balance with no ERC-20
    ///     call to observe.
    function test_K7_syncDepositPicksUpADonation() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        vm.prank(portal);
        t.transfer(alice, SUPPLY);

        quote.mint(address(tr), 42e6); // arrived with no deposit() call at all
        assertEq(tr.totalDeposited(), 0, "nothing should be accounted yet");

        uint256 got = tr.syncDeposit();
        assertEq(got, 42e6, "the sync did not see the donation");
        assertApproxEqAbs(tr.withdrawableOf(alice), 42e6, 1, "it did not reach the holder");

        // Idempotent: a second sync finds nothing.
        vm.expectRevert(ArgusV4RewardTracker.NothingDeposited.selector);
        tr.syncDeposit();
    }

    // ------------------------------------------------------ P-4, the stranded --

    /// @notice P-4. A holder that failed a probe and was then PAID gets a fresh
    ///     grace window, instead of being redistributed on its next failure.
    ///
    /// @dev This is the finding `ARC_V4_NOTES.md` §4 blocked the port on. The
    ///     mutant - delete the `_clearStranded` call in `_payStipended` - makes
    ///     the final assertion fail.
    function test_P4_aPaidHolderGetsAFreshGraceWindow() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        StubHolder holder = new StubHolder();
        vm.startPrank(portal);
        t.transfer(address(holder), SUPPLY / 2);
        t.transfer(alice, SUPPLY / 2);
        vm.stopPrank();

        _fund(tr, 100e6);

        // 1. Probe fails at full gas -> marker set. The ASSET refuses; see
        //    {MockQuote}'s blocklist note for why a recipient cannot.
        quote.setBlocked(address(holder), true);
        tr.reclaimStranded(address(holder));
        uint64 firstMark = tr.strandedSince(address(holder));
        assertGt(firstMark, 0, "marker not set");

        // 2. The holder recovers and is paid in full by the ordinary path.
        quote.setBlocked(address(holder), false);
        uint256 paid = tr.withdrawFor(address(holder));
        assertGt(paid, 0, "the recovered holder was not paid");
        assertEq(tr.strandedSince(address(holder)), 0, "P-4: the marker survived a full payment");

        // 3. It goes bad again, a year later. The FIRST failure must only PROBE -
        //    it must not redistribute, even though the old marker is long expired.
        vm.warp(block.timestamp + 365 days);
        quote.setBlocked(address(holder), true);
        _fund(tr, 100e6);
        (uint256 paid2, uint256 redistributed) = tr.reclaimStranded(address(holder));
        assertEq(paid2, 0, "should not have paid");
        assertEq(redistributed, 0, "P-4 VIOLATED: redistributed on the first failure");
        assertEq(
            tr.strandedSince(address(holder)), uint64(block.timestamp), "a fresh window did not start"
        );
    }

    /// @notice POSITIVE CONTROL for the test above: with no intervening payment,
    ///     two failures a grace window apart DO redistribute. Without this, a
    ///     `reclaimStranded` that never redistributes anything would pass P-4.
    function test_P5_twoFailuresAGraceWindowApartDoRedistribute() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        StubHolder holder = new StubHolder();
        vm.startPrank(portal);
        t.transfer(address(holder), SUPPLY / 2);
        t.transfer(alice, SUPPLY / 2);
        vm.stopPrank();

        _fund(tr, 100e6);
        quote.setBlocked(address(holder), true);

        tr.reclaimStranded(address(holder));
        vm.warp(block.timestamp + tr.STRANDED_GRACE() + 1);
        (, uint256 redistributed) = tr.reclaimStranded(address(holder));

        assertGt(redistributed, 0, "control: a genuinely stranded holder must redistribute");
        assertTrue(tr.isExcluded(address(holder)), "a redistributed holder stays in the denominator");
        // Tolerance 2, not 1: this value crossed the accumulator TWICE - once as
        // the original deposit and once as the redistribution - and each crossing
        // truncates by at most one unit.
        assertApproxEqAbs(tr.withdrawableOf(alice), 100e6, 2, "the folded value did not reach the others");
    }

    /// @notice An EOA is never stranded - it can always sign, so `claimTo` is its
    ///     exit.
    function test_P6_anEoaIsNeverStranded() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);
        vm.prank(portal);
        t.transfer(alice, SUPPLY);
        _fund(tr, 10e6);

        vm.expectRevert(ArgusV4RewardTracker.NotAContract.selector);
        tr.reclaimStranded(alice);
    }

    /// @notice A failed batch payout PARKS and never reverts, so one bad recipient
    ///     cannot take the other 199 down.
    function test_P7_aFailedPayoutParks() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        StubHolder bad = new StubHolder();
        vm.startPrank(portal);
        t.transfer(address(bad), SUPPLY / 2);
        t.transfer(alice, SUPPLY / 2);
        vm.stopPrank();
        _fund(tr, 100e6);
        quote.setBlocked(address(bad), true);

        address[] memory batch = new address[](2);
        batch[0] = address(bad);
        batch[1] = alice;
        uint256 paidCount = tr.distribute(batch);

        assertEq(paidCount, 1, "exactly one of the two should have been paid");
        assertApproxEqAbs(tr.pending(address(bad)), 50e6, 1, "the failure did not park");
        assertApproxEqAbs(quote.balanceOf(alice), 50e6, 1, "the good recipient was not paid");
        assertEq(tr.accountedBalance(), quote.balanceOf(address(tr)), "accounting drifted");
    }

    // ------------------------------------------------------------------ gas --

    /// @notice `SHARE_SYNC_GAS` must clear the real worst case. Measured against
    ///     the code rather than asserted in a comment.
    function test_G1_shareSyncGasClearsTheMeasuredWorstCase() public {
        _setMode(RewardMode.QUOTE, uint96(SUPPLY / 100_000));
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        // 🔴 THE CACHE IS STILL COLD AFTER THE LAUNCH, AND THE REASON IS A
        // SHORT-CIRCUIT. The launch mint credits the PORTAL, and the Portal is in
        // the exclusion set, so `setShare` evaluates
        // `_excluded[user] || balance < _effectiveMinShare()` and `||` never
        // reaches the right-hand side - which is the only caller of `_supply()`.
        // So the cache-warming SLOAD-and-staticcall lands on the first
        // NON-EXEMPT recipient, not on the launch. Measured, and it is a
        // consequence of adding the Portal to the exclusion set for set-equality:
        // that change moved this cost from the launch onto the first real trade.
        assertEq(tr.totalSupplyCache(), 0, "cache warmed unexpectedly - the short-circuit changed");

        // So THIS is the worst case the constant has to clear: a first-time
        // holder, three cold SSTOREs, AND the one-off supply staticcall.
        uint256 g0 = gasleft();
        vm.prank(portal);
        t.transfer(alice, SUPPLY / 2);
        uint256 used = g0 - gasleft();
        console2.log("worst-case trade gas (first-time setShare + cold supply cache):", used);
        assertGt(tr.totalSupplyCache(), 0, "the first real holder did not warm the cache");
        assertGt(tr.shareOf(alice), 0, "the share was not recorded - the cap is too low");

        // The early-out path, for the contrast the constant is sized against.
        uint256 g1 = gasleft();
        vm.prank(portal);
        t.transfer(VENUE, 1e18); // excluded on both counts -> newShare == oldShare == 0
        console2.log("excluded-recipient transfer gas:", g1 - gasleft());

        // THE NUMBER THE CAP IS ACTUALLY ABOUT: one `setShare`, direct, on a
        // first-time holder. The transfer figures above bundle two of these with
        // ERC20's own `_update`, so they overstate what the cap has to clear.
        // Called as the token, because `setShare` is `onlyToken`.
        address fresh = address(0xF8E5);
        vm.prank(address(t));
        uint256 g2 = gasleft();
        tr.setShare(fresh, SUPPLY / 8);
        uint256 oneSync = g2 - gasleft();
        console2.log("ONE setShare, first-time holder:", oneSync);
        console2.log("  SHARE_SYNC_GAS headroom (x1000):", (120_000 * 1000) / oneSync);
        assertLt(oneSync, 120_000, "SHARE_SYNC_GAS does not clear a single first-time setShare");
    }

    /// @notice E4. The token's `isExempt` and the tracker's `isExcluded` are the
    ///     SAME SET. The token builds one list and hands it over, so this is
    ///     equality by construction - but the two contracts write it into
    ///     different mappings, and this is the assertion that they agree.
    function test_E4_theTwoExclusionSetsAgree() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        address[7] memory members = [
            address(t), portal, VENUE, ArgusConstants.DEAD, address(0), locker, address(tr)
        ];
        for (uint256 i; i < members.length; ++i) {
            assertTrue(t.isExempt(members[i]), "token set is missing a member");
            assertTrue(tr.isExcluded(members[i]), "tracker set is missing a member");
        }

        // NEGATIVE CONTROL in the same run: an ordinary holder is in NEITHER set,
        // so the loop above is measuring membership rather than a mapping that
        // returns true for everything.
        assertFalse(t.isExempt(alice), "token: a holder must not be exempt");
        assertFalse(tr.isExcluded(alice), "tracker: a holder must not be excluded");
    }

    /// @notice K8. THE TEST THAT DELETED `PAYOUT_GAS_STIPEND`.
    ///
    /// @dev An in-kind payout transfers this token, which runs two
    ///     `SHARE_SYNC_GAS`-bounded share updates inside the payout. Under the
    ///     60,000 stipend the first draft carried, every batched in-kind payout
    ///     failed and parked - the batch reported zero paid and the tokens never
    ///     moved. See the tracker's P-5.
    function test_K8_distributeWorksInKind() public {
        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        vm.startPrank(portal);
        t.transfer(alice, SUPPLY / 4);
        t.transfer(bob, SUPPLY / 4);
        vm.stopPrank();

        vm.prank(portal);
        t.transfer(address(tr), 1e24);
        tr.syncDeposit();

        address[] memory batch = new address[](2);
        batch[0] = alice;
        batch[1] = bob;

        uint256 g0 = gasleft();
        uint256 paidCount = tr.distribute(batch);
        uint256 used = g0 - gasleft();

        assertEq(paidCount, 2, "a batched IN_KIND payout did not pay");
        assertEq(tr.pending(alice), 0, "alice's payout parked instead of moving");
        assertEq(tr.pending(bob), 0, "bob's payout parked instead of moving");
        assertEq(tr.accountedBalance(), t.balanceOf(address(tr)), "accounting drifted");

        // The per-holder cost a keeper has to size MAX_BATCH against. Recorded
        // rather than asserted against a magic number: it is an input to the
        // report, not an invariant.
        console2.log("IN_KIND distribute, 2 holders, total gas:", used);
        console2.log("  per holder:", used / 2);
    }

    /// @notice Same measurement for QUOTE mode, so the report can state both.
    function test_K9_distributeCostInQuoteMode() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        vm.startPrank(portal);
        t.transfer(alice, SUPPLY / 4);
        t.transfer(bob, SUPPLY / 4);
        vm.stopPrank();
        _fund(tr, 100e6);

        address[] memory batch = new address[](2);
        batch[0] = alice;
        batch[1] = bob;
        uint256 g0 = gasleft();
        uint256 paidCount = tr.distribute(batch);
        uint256 used = g0 - gasleft();

        assertEq(paidCount, 2);
        console2.log("QUOTE distribute, 2 holders, total gas:", used);
        console2.log("  per holder:", used / 2);
    }

    /// @notice P8. AN ERC-20 PAYOUT RUNS NO RECIPIENT CODE.
    ///
    /// @dev The measurement behind P-5. A recipient whose fallback reverts on
    ///     every call is paid successfully, because nothing on the payout path
    ///     ever calls it. This is why there is no hostile-recipient class here and
    ///     therefore no stipend.
    function test_P8_anErc20PayoutRunsNoRecipientCode() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        AlwaysReverts hostile = new AlwaysReverts();
        vm.startPrank(portal);
        t.transfer(address(hostile), SUPPLY / 2);
        t.transfer(alice, SUPPLY / 2);
        vm.stopPrank();
        _fund(tr, 100e6);

        // POSITIVE CONTROL FIRST: the recipient really does revert when called.
        (bool reverts,) = address(hostile).call("");
        assertFalse(reverts, "control: this recipient should refuse a bare call");

        uint256 paid = tr.withdrawFor(address(hostile));
        assertGt(paid, 0, "a hostile recipient was not paid");
        assertEq(quote.balanceOf(address(hostile)), paid, "the balance did not move");
        assertEq(tr.pending(address(hostile)), 0, "it parked instead of paying");
    }

    /// @notice T3. The supply is fixed forever, which is what makes the tracker's
    ///     `totalSupplyCache` safe to cache. Asserted about THIS token rather than
    ///     assumed about tokens in general.
    function test_T3_supplyIsFixedForever() public {
        // A NON-ZERO DUST FILTER, DELIBERATELY. `_effectiveMinShare` returns on
        // its first line when the filter is zero, and it is the only caller of
        // `_supply()` on the transfer path - so under a zero filter the cache is
        // NEVER POPULATED and asserting it equals the supply is asserting about a
        // read that never happened. The first version of this test did exactly
        // that and went red. With a filter configured the cache is real and the
        // agreement is worth pinning.
        _setMode(RewardMode.IN_KIND, uint96(SUPPLY / 100_000));
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        // Drive every path that moves this token: a trade, a fee receipt, a
        // dead-address transfer, an in-kind deposit and an in-kind payout.
        vm.startPrank(portal);
        t.transfer(alice, SUPPLY / 2);
        t.transfer(locker, SUPPLY / 4);
        t.transfer(ArgusConstants.DEAD, 999);
        t.transfer(address(tr), 1e24);
        vm.stopPrank();
        tr.syncDeposit();
        vm.prank(alice);
        tr.withdraw();

        assertEq(t.totalSupply(), SUPPLY, "the supply moved");
        assertEq(tr.totalSupplyCache(), SUPPLY, "the cache disagrees with the token");
    }

    /// @notice The other half of T3, stated separately because it is a different
    ///     fact: with NO dust filter the supply cache is never read at all, so it
    ///     stays zero for the life of the launch. That is not a bug - `_supply()`
    ///     has no other caller on the transfer path - but a reader who expects the
    ///     cache to mean "the supply" needs to know it can legitimately be 0.
    function test_T4_withNoDustFilterTheSupplyCacheIsNeverRead() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        vm.startPrank(portal);
        t.transfer(alice, SUPPLY / 2);
        t.transfer(bob, SUPPLY / 2);
        vm.stopPrank();
        _fund(tr, 100e6);
        vm.prank(alice);
        tr.withdraw();

        assertEq(tr.totalSupplyCache(), 0, "something read the supply after all");
        assertEq(t.totalSupply(), SUPPLY, "and the supply is still fixed");
    }

    /// @notice R3's GAP, CLOSED. `setShare` must settle the window that just
    ///     closed at the OLD share, not at the new one.
    ///
    /// @dev Written because mutant `R3-settle-against-the-argument` SURVIVED the
    ///     first sweep: moving `_settle` after the share update changed nothing
    ///     any existing test could see, because no test had a deposit land
    ///     BETWEEN two share changes for the same holder. That is the only shape
    ///     that distinguishes them, and it is the shape a real trade produces.
    function test_A3_aDepositSettlesAtTheShareHeldWhenItLanded() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        // Alice holds 1/2, Bob 1/2.
        vm.startPrank(portal);
        t.transfer(alice, SUPPLY / 2);
        t.transfer(bob, SUPPLY / 2);
        vm.stopPrank();

        // A deposit lands while she holds a HALF.
        _fund(tr, 100e6);
        assertApproxEqAbs(tr.withdrawableOf(alice), 50e6, 1, "precondition");

        // She then sells almost everything. What she already earned is HERS -
        // it must not be repriced down to her new, tiny share.
        vm.prank(alice);
        t.transfer(bob, (SUPPLY / 2) - 1e18);

        assertApproxEqAbs(
            tr.withdrawableOf(alice), 50e6, 1, "the closed window was repriced at the NEW share"
        );

        // And the reverse: buying more must not retroactively enlarge her claim
        // on a deposit that landed before the purchase.
        vm.prank(bob);
        t.transfer(alice, SUPPLY / 4);
        assertApproxEqAbs(
            tr.withdrawableOf(alice), 50e6, 1, "a later purchase enlarged an earlier window"
        );
    }

    /// @notice R10's GAP, CLOSED. `syncDeposit` distributes the UNACCOUNTED
    ///     delta, never the whole balance.
    ///
    /// @dev Written because mutant `R10-sync-counts-the-whole-balance` SURVIVED:
    ///     every existing sync ran against an `accountedBalance` of zero, where
    ///     the delta and the balance are the same number. A tracker holding
    ///     already-owed rewards is the case that separates them, and it is the
    ///     ordinary case in production.
    function test_A4_syncDepositCountsOnlyTheUnaccountedDelta() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        vm.startPrank(portal);
        t.transfer(alice, SUPPLY / 2);
        t.transfer(bob, SUPPLY / 2);
        vm.stopPrank();

        // A first deposit, left UNCLAIMED, so the tracker is holding it.
        _fund(tr, 100e6);
        assertEq(tr.accountedBalance(), 100e6, "precondition: the float is held");
        assertEq(tr.totalDeposited(), 100e6);

        // A donation of 40 arrives by plain transfer.
        quote.mint(address(tr), 40e6);
        uint256 counted = tr.syncDeposit();

        assertEq(counted, 40e6, "the sync counted more than the donation");
        assertEq(tr.totalDeposited(), 140e6, "the already-owed float was distributed twice");
        assertApproxEqAbs(tr.withdrawableOf(alice), 70e6, 2, "alice's share is wrong");
        assertApproxEqAbs(tr.withdrawableOf(bob), 70e6, 2, "bob's share is wrong");

        // THE CONSERVATION LAW: the contract never promises more than it holds.
        assertLe(
            tr.withdrawableOf(alice) + tr.withdrawableOf(bob),
            quote.balanceOf(address(tr)),
            "the tracker owes more than it holds"
        );
    }

    /// @notice N1. Native is accepted when native IS the payout asset and REFUSED
    ///     when it is not - because value this contract cannot pay out, it must
    ///     not accept. It has no owner, no sweep and no rescue.
    ///
    /// @dev On Arc the quote asset is a view onto the native balance, so a native
    ///     send is how the frozen {ArgusV4FeeLocker} pays anybody. Under
    ///     `IN_KIND` the payout asset is the token, so the same send would strand
    ///     permanently.
    function test_N1_nativeIsAcceptedInQuoteModeAndRefusedInKind() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4RewardTracker q = _tracker(_launch(_impl(), SUPPLY));

        vm.deal(address(this), 10 ether);
        (bool okQuote,) = address(q).call{value: 1 ether}("");
        assertTrue(okQuote, "QUOTE mode refused a native send");
        assertEq(address(q).balance, 1 ether, "the value did not land");

        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4RewardTracker k = _tracker(_launch(_impl(), SUPPLY));

        (bool okKind,) = address(k).call{value: 1 ether}("");
        assertFalse(okKind, "IN_KIND mode accepted native it can never pay out");
        assertEq(address(k).balance, 0, "value was stranded");
    }

    /// @notice A tracker that reverts must not brick a transfer - the launch
    ///     itself is a transfer.
    function test_G2_aRevertingTrackerCannotBrickATransfer() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        address tr = t.rewardTracker();

        // Make every setShare revert.
        vm.etch(tr, hex"60006000fd"); // PUSH1 0 PUSH1 0 REVERT

        vm.expectEmit(true, false, false, false);
        emit ArgusV4LaunchToken.ShareSyncFailed(portal);
        vm.prank(portal);
        t.transfer(alice, 1e18);

        assertEq(t.balanceOf(alice), 1e18, "the transfer did not go through");
    }
}

/// @dev A contract holder. Nothing more - and the emptiness is the point.
///
///     🔴 THE FIRST VERSION OF THIS DOUBLE HAD A `fallback` THAT REVERTED, ON THE
///     ASSUMPTION THAT A HOLDER CAN REFUSE A PAYOUT. IT CANNOT. An ERC-20
///     `transfer` runs no code on the recipient at all, so a reverting fallback is
///     never reached and the three tests built on it reported the opposite of the
///     truth: `test_P7` saw BOTH recipients paid where it expected one, and
///     `test_P4`'s marker was never set. That is what deleted
///     `PAYOUT_GAS_STIPEND` - see the tracker's P-5.
///     It exists only to have `code.length != 0`, which is
///     {ArgusV4RewardTracker-reclaimStranded}'s eligibility test.
contract StubHolder {
    // Deliberately no fallback, no receive, no functions.
    uint256 private _filler;
}

/// @dev Refuses every call made to it. Used to MEASURE that an ERC-20 payout
///     never calls its recipient - see `test_P8`.
contract AlwaysReverts {
    fallback() external payable {
        revert("always");
    }
}
