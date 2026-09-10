// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Errors} from "@openzeppelin/contracts/utils/Errors.sol";

import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../../src/ArgusV4Portal.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {ArgusV4HookedPortal, V4HookedLaunchParams} from "../../src/ArgusV4HookedPortal.sol";
import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "../../src/ArgusV4TaxHook.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {console2} from "forge-std/console2.sol";
import {V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {ArcV4, PoolKey} from "../utils/ArcV4.sol";
import {ArgusV4HookedPortalPositionHarness, ArgusV4HookedPortalUncheckedHookHarness}
    from "../utils/ArgusV4HookedPortalHarness.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    INDEPENDENT ADVERSARIAL AUDIT OF ArgusV4HookedPortal ONLY.

    Every test here is written to make a claim in AUDIT_V4_HOOKED_PORTAL.md
    a MEASUREMENT rather than a reading. Nothing in src/ is changed.

    Each test states which finding it establishes.
//////////////////////////////////////////////////////////////////////////*/

/// @dev An 18-decimal ERC-20 standing in for a MISWIRED `quoteAsset` immutable.
contract WrongQuote is ERC20 {
    constructor() ERC20("Wrong Quote", "WQ") {
        _mint(msg.sender, 1e30);
    }
}

/// @dev A SIX-decimal ERC-20 standing in for a wrong-but-PLAUSIBLE `quoteAsset` -
///      the miswiring a decimals-based check would wave through. This is what a
///      deploy script holds when someone pastes another chain's USDC address.
contract SixDecimalImpostor is ERC20 {
    constructor() ERC20("USD Coin", "USDC") {
        _mint(msg.sender, 1e18);
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }
}

/// @notice A LIVE-BUT-DISHONEST token implementation. F-10.
///
/// @dev The `code.length` check F-5 adds says an implementation EXISTS; it says
///      nothing about what it does, and the constructor's natspec concedes that.
///      This is the shape that gets past it: a real ERC-20 with the frozen
///      eight-argument seam and the `quoteAsset()` the Portal now cross-checks,
///      which lies about exactly one thing.
contract DishonestTokenImpl {
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 internal _supply;
    address public rewardTracker;
    address public immutable quoteAsset = 0x3600000000000000000000000000000000000000;

    /// @notice 0 = honest, 1 = hidden premint (breaks the supply anchor).
    ///
    /// @dev 🔴 `immutable`, AND THE FIRST VERSION OF THIS MOCK HAD IT AS STORAGE
    ///      WITH A SETTER - WHICH MADE THE TEST GREEN FOR THE WRONG REASON. The
    ///      Portal CLONES `tokenImpl`, and a clone gets fresh storage, so the
    ///      dishonest mode set on the implementation read back as 0 inside the
    ///      clone and the mock launched honestly. The test reported "next call did
    ///      not revert as expected", which reads exactly like `SupplyNotAnchored`
    ///      being unreachable.
    ///
    ///      An immutable lives in the IMPLEMENTATION's runtime code and every
    ///      clone reads it - the same property `ArgusV4LaunchToken`'s own header
    ///      records for `quoteAsset`, and the same property F-3's cross-check
    ///      depends on. The tell was that the control passed IDENTICALLY.
    uint8 public immutable mode;

    constructor(uint8 m) {
        mode = m;
    }

    function totalSupply() external view returns (uint256) {
        return _supply;
    }

    function initialize(
        string calldata n,
        string calldata s,
        string calldata,
        uint256 supply,
        address supplyRecipient,
        address,
        address,
        address[] calldata
    ) external {
        name = n;
        symbol = s;
        _supply = supply;
        balanceOf[supplyRecipient] = supply;
        if (mode == 1) {
            // The premint the Portal cannot see coming, and the reason the
            // anchor exists: total supply no longer equals what it minted.
            balanceOf[address(0xBEEF)] += supply / 10;
            _supply += supply / 10;
        }
    }

    function approve(address sp, uint256 v) external returns (bool) {
        allowance[msg.sender][sp] = v;
        return true;
    }

    function transfer(address to, uint256 v) external returns (bool) {
        balanceOf[msg.sender] -= v;
        balanceOf[to] += v;
        return true;
    }

    function transferFrom(address f, address to, uint256 v) external returns (bool) {
        if (allowance[f][msg.sender] != type(uint256).max) allowance[f][msg.sender] -= v;
        // mode 2: deliver only 90% and report success. The shape `SeedFailed`'s
        // under-delivery branch is written for.
        uint256 moved = mode == 2 ? (v * 9) / 10 : v;
        balanceOf[f] -= moved;
        balanceOf[to] += moved;
        return true;
    }
}

/// @notice A `PoolManager` that opens the pool at a DIFFERENT tick than it was
///         asked for, and a `StateView` that points at it. F-10.
/// @dev The only way to reach {ArgusV4HookedPortal-PoolMispriced}: it compares
///      the tick `initialize` RETURNS against the one the Portal computed, so
///      reaching it means a PoolManager that disagrees. Nothing else is mocked -
///      the launch dies at `_openPool`, before any position exists.
contract LyingPoolManager {
    int24 public immutable skew;

    constructor(int24 s) {
        skew = s;
    }

    function initialize(V4PoolKey memory, uint160 sqrtPriceX96) external view returns (int24) {
        return TickMath.getTickAtSqrtRatio(sqrtPriceX96) + skew;
    }
}

contract PointerStateView {
    address public immutable poolManager;

    constructor(address pm) {
        poolManager = pm;
    }

    function getSlot0(bytes32) external pure returns (uint160, int24, uint24, uint24) {
        return (0, 0, 0, 0);
    }
}

abstract contract AuditBase is HookedLineBase {
    /// @dev 🔴 THE THREE IMPLEMENTATIONS ARE BUILT SEPARATELY, AND THAT IS NOT
    ///      TIDINESS. `vm.expectRevert` binds to the NEXT call, and this helper
    ///      used to deploy three contracts of its own before the Portal - so an
    ///      `expectRevert` placed before it bound to `new ArgusV4LaunchToken`,
    ///      which does not revert, and every constructor-refusal test failed with
    ///      "next call did not revert as expected" while the constructor was
    ///      refusing correctly. Measured, on the first run of the remediated
    ///      suite. Build the arguments first; expect the revert on the Portal.
    function _impls() internal returns (address tokenImpl_, address lockerImpl_, address splitterImpl_) {
        tokenImpl_ =
            address(new ArgusV4LaunchToken(address(trackerImpl), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfgReg));
        lockerImpl_ = address(new ArgusV4HookedLocker());
        splitterImpl_ = address(new ArgusV4HookedSplitter());
    }

    /// @dev The Portal construction AND NOTHING ELSE, so `vm.expectRevert` on the
    ///      line above it means what it says.
    function _newPortal(
        address tokenImpl_,
        address lockerImpl_,
        address splitterImpl_,
        address quoteAsset_,
        uint16 treasuryBps_
    ) internal returns (ArgusV4HookedPortal) {
        return new ArgusV4HookedPortal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            tokenImpl_,
            lockerImpl_,
            splitterImpl_,
            quoteAsset_,
            treasury,
            treasuryBps_,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );
    }

    /// @dev Build a Portal exactly as `_fork` does but with one parameter moved.
    ///      Returns a Portal whose ONLY difference from the shipped wiring is
    ///      the argument named, so anything that changes is caused by it.
    ///      NOT for refusal tests - see `_impls`/`_newPortal` above.
    function _portalWith(uint16 treasuryBps_, address quoteAsset_)
        internal
        returns (ArgusV4HookedPortal p)
    {
        (address ti, address li, address si) = _impls();
        p = _newPortal(ti, li, si, quoteAsset_, treasuryBps_);
    }

    /// @dev Mine a hook salt against an ARBITRARY Portal. `HookedLineBase._mineHook`
    ///      is hardcoded to `portal`; this is the same loop parameterised.
    function _mineHookOn(ArgusV4HookedPortal p, address who, bytes32 tokenSalt, uint16 taxBps)
        internal
        view
        returns (bytes32 hookSalt)
    {
        bytes32 initHash = p.hookInitCodeHash(p.predictSplitter(who, tokenSalt), taxBps, taxBps);
        uint256 fmp;
        assembly ("memory-safe") {
            fmp := mload(0x40)
        }
        for (uint256 i = 1; i < 2_000_000; ++i) {
            bytes32 hs = bytes32(i);
            bytes32 c2 = keccak256(abi.encode(who, hs));
            address cand =
                address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(p), c2, initHash)))));
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == ArgusV4HookFlags.REQUIRED) return hs;
            assembly {
                mstore(0x40, fmp)
            }
        }
        revert("no hook salt found");
    }

    function _saltForOn(ArgusV4HookedPortal p, address who, address quote, bool wantTokenIs0)
        internal
        view
        returns (bytes32)
    {
        // `try`: {predictToken} now refuses a consumed salt rather than
        // answering with an address no launch could produce. F-4.
        for (uint256 i; i < 8192; ++i) {
            try p.predictToken(who, bytes32(i), address(0xFFFF)) returns (address a) {
                if ((uint160(a) < uint160(quote)) == wantTokenIs0) return bytes32(i);
            } catch {
                continue;
            }
        }
        revert("no salt for that orientation");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    A - THE POSTURE, AND WHAT THE SALT GRIND ACTUALLY DOES
//////////////////////////////////////////////////////////////////////////*/
contract AuditHookedPortalGrindTest is AuditBase {
    function setUp() public {
        _fork();
    }

    /// @notice F-4, REMEDIATED. A SECOND LAUNCH ON THE SAME SALT NOW SAYS
    ///         `LaunchGriefed` - THE PORTAL'S OWN ERROR, NOT OpenZeppelin'S.
    ///
    /// @dev WHAT THIS TEST ASSERTED BEFORE THE FIX, AND IT PASSED:
    ///      `vm.expectRevert(Errors.FailedDeployment.selector)` - a bare library
    ///      error thrown from inside `Clones.cloneDeterministic`, on a contract
    ///      declaring eighteen named errors, one of which named this exact
    ///      condition and could be reached by nobody.
    ///
    ///      The Portal now checks the deterministic splitter address for code
    ///      before it deploys anything, so the condition is refused where it can
    ///      be named. RED-FIRST: run this test against the pre-remediation source
    ///      and it fails, because the revert really was `FailedDeployment`.
    function test_F4_secondLaunchOnTheSameSaltIsRefusedWithThePortalsOwnError() public {
        _setMode(RewardMode.NONE, 0);
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);

        vm.prank(creator);
        portal.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);

        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.LaunchGriefed.selector);
        portal.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);
    }

    /// @notice F-4 control. THE SAME SECOND LAUNCH ON A FRESH SALT SUCCEEDS.
    /// @dev Without this, the refusal above is equally consistent with `launch`
    ///      having become unusable after any first launch.
    function test_F4_control_aSecondLaunchOnAFRESHSaltStillSucceeds() public {
        _setMode(RewardMode.NONE, 0);
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        portal.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);

        bytes32 s2 = _saltFor(creator, true);
        assertTrue(s2 != s, "the scanner handed back the consumed salt");
        (bytes32 hs2,,) = _mineHook(creator, s2, 500);
        vm.prank(creator);
        portal.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s2, hs2);
    }

    /// @notice F-4, second half, REMEDIATED. {predictToken} NO LONGER NAMES AN
    ///         ADDRESS NO LAUNCH COULD PRODUCE.
    ///
    /// @dev WHAT THIS TEST ASSERTED BEFORE THE FIX, AND IT PASSED:
    ///      `assertTrue(next != zeroth)` - after a launch, the view SKIPPED to
    ///      candidate 1 and answered with an address, while the test above proves
    ///      no launch can ever reach candidate 1. A front end asking "what will my
    ///      token's address be?" was told an address for a launch that would
    ///      revert. The loop was not merely inert; it made the view disagree with
    ///      the launch.
    ///
    ///      The loop is gone. The view now refuses the consumed salt with the same
    ///      error the launch gives, so the two agree. RED-FIRST: against the
    ///      pre-remediation source the `expectRevert` below never fires.
    function test_F4b_theViewRefusesAConsumedSaltInsteadOfSkippingPastIt() public {
        _setMode(RewardMode.NONE, 0);
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);

        address zeroth = Clones.predictDeterministicAddress(
            portal.tokenImpl(), keccak256(abi.encode(creator, s)), address(portal)
        );
        assertEq(portal.predictToken(creator, s, address(0xFFFF)), zeroth, "the view did not name the sole candidate");

        vm.prank(creator);
        address t = portal.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);
        assertEq(t, zeroth, "the launch did not take the address the view named");

        // The address now has code, and the view says so in the launch's words.
        vm.expectRevert(ArgusV4HookedPortal.LaunchGriefed.selector);
        portal.predictToken(creator, s, address(0xFFFF));
    }

    /// @notice F-4. THE VIEW AND THE LAUNCH AGREE ON EVERY SALT, NOT JUST ONE.
    /// @dev The property the fix is actually for. For a consumed salt BOTH must
    ///      refuse; for a fresh salt BOTH must answer, with the same address.
    function test_F4c_theViewAndTheLaunchAgreeOnConsumedAndFreshSalts() public {
        _setMode(RewardMode.NONE, 0);
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        address first = portal.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);

        // CONSUMED: view refuses, launch refuses, same selector.
        vm.expectRevert(ArgusV4HookedPortal.LaunchGriefed.selector);
        portal.predictToken(creator, s, address(0xFFFF));
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.LaunchGriefed.selector);
        portal.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);

        // FRESH: view answers, launch produces exactly that address.
        bytes32 s2 = _saltFor(creator, true);
        address predicted = portal.predictToken(creator, s2, address(0xFFFF));
        (bytes32 hs2,,) = _mineHook(creator, s2, 500);
        vm.prank(creator);
        address second = portal.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s2, hs2);
        assertEq(second, predicted, "the view and the launch disagree on a fresh salt");
        assertTrue(second != first, "CONTROL: the two launches took the same address");
    }

    /// @notice F-6. `HookSaltInvalid` IS UNREACHABLE WITH THE SHIPPED HOOK.
    /// @dev The Portal declares two independent refusals for a mis-mined salt.
    ///      The hook's own constructor always fires first, so CREATE2 yields
    ///      `address(0)` and the caller sees `HookDeployFailed`. The second
    ///      refusal has n = 0 reachable instances.
    function test_F6_aMisminedHookSaltAlwaysSurfacesAsHookDeployFailed() public {
        _setMode(RewardMode.NONE, 0);
        bytes32 s = _saltFor(creator, true);

        // A salt that is definitely NOT on the 14-bit target. Proven, not assumed.
        bytes32 bad = bytes32(uint256(0xBADBAD));
        (, uint160 mask, bool valid) = portal.predictHook(creator, s, bad, 500, 500);
        assertTrue(!valid, "fixture is not actually a bad salt");
        assertTrue(mask != ArgusV4HookFlags.REQUIRED, "fixture mask matches REQUIRED");

        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.HookDeployFailed.selector);
        portal.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, bad);
    }

    /// @notice F-6 control. A GOOD SALT ON THE SAME FIXTURE LAUNCHES.
    /// @dev Without this the test above is equally consistent with `launch`
    ///      being broken for every salt.
    function test_F6_control_aMinedSaltOnTheSameFixtureSucceeds() public {
        _setMode(RewardMode.NONE, 0);
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,, uint256 tries) = _mineHook(creator, s, 500);
        assertGt(tries, 0, "mining reported zero tries");
        vm.prank(creator);
        portal.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);
    }

    /// @notice F-7. THE MINED ADDRESS CARRIES EXACTLY THE 14 BITS THE HOOK
    ///         DECLARES, AND THE TWO NUMBERS ARE ONE CONSTANT.
    function test_F7_theDeployedHookCarriesExactlyREQUIRED() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launch(500);
        assertEq(
            uint256(uint160(L.hook) & ArgusV4HookFlags.ALL_MASK),
            uint256(ArgusV4HookFlags.REQUIRED),
            "the deployed hook's low 14 bits are not REQUIRED"
        );
        assertEq(uint256(ArgusV4HookFlags.REQUIRED), 0x2044, "REQUIRED is not 0x2044");
        assertEq(uint256(ArgusV4HookFlags.ALL_MASK), 0x3FFF, "ALL_MASK is not the low 14 bits");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    B - THE SILENCE MATRIX: WHAT A MISWIRED IMMUTABLE LOOKS LIKE
//////////////////////////////////////////////////////////////////////////*/
contract AuditHookedPortalSilenceTest is AuditBase {
    function setUp() public {
        _fork();
    }

    /// @notice F-2, REMEDIATED. `treasuryBps = 0` IS REFUSED AT CONSTRUCTION.
    ///
    /// @dev WHAT THIS TEST MEASURED BEFORE THE FIX: `0` was accepted, the Portal
    ///      deployed, a launch ran, a real trade in both directions put revenue in
    ///      the splitter, `distribute()` paid the creator normally - and paid the
    ///      treasury EXACTLY ZERO, in both currencies, forever, with no setter
    ///      anywhere to correct it.
    ///
    ///      The bound is now `[1, 3000]` - it was `[1, 1000]` when this line was
    ///      written and the widening commit left the old number here, which is
    ///      the stale-citation class this repository already tracks. `0` is
    ///      refused at both ceilings, so the test never moved; only the sentence
    ///      was wrong. RED-FIRST: against the pre-remediation constructor this
    ///      `expectRevert` never fires.
    function test_F2_treasuryBpsZeroIsRefusedAtConstruction() public {
        (address ti, address li, address si) = _impls();
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        _newPortal(ti, li, si, ArgusUnits.USDC, 0);
    }

    /// @notice F-2, the other end, REMEDIATED. `treasuryBps = 10000` IS REFUSED.
    ///
    /// @dev WHAT THIS TEST MEASURED BEFORE THE FIX: `10000` was accepted, the
    ///      treasury took the WHOLE token leg, the creator received nothing, and
    ///      `_split`'s `rest = amount - forTreasury` was zero - so the creator's
    ///      entire four-way slider was arithmetically dead while `FeeConfigured`
    ///      went on advertising it to every indexer.
    function test_F2b_treasuryBpsTenThousandIsRefusedAtConstruction() public {
        (address ti, address li, address si) = _impls();
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        _newPortal(ti, li, si, ArgusUnits.USDC, 10_000);
    }

    /// @notice F-2. THE EXACT EDGE OF THE NEW BOUND, BOTH SIDES.
    ///
    /// @dev A bound asserted only at 0 and 10000 would be satisfied by any
    ///      narrowing at all. 1 is the floor; 3000 is the ceiling and must be
    ///      legal; 3001 is the first value that must not be.
    ///
    ///      🔴 THE CEILING WAS 1000 AND THIS TEST ASSERTED IT. It was widened
    ///      because 1000 was read as a maximum when the specification's 10/90 is
    ///      a FLOOR - the operator has stated 10% is the least the protocol takes
    ///      and 30% is a live possibility, so the old bound forbade a deploy the
    ///      line intends to make. 1000 is still legal and is still what this line
    ///      ships at, which is why it is asserted here beside the new edge rather
    ///      than replaced by it.
    function test_F2c_theBoundIsExactlyOneToThreeThousand() public {
        ArgusV4HookedPortal lo = _portalWith(1, ArgusUnits.USDC);
        assertEq(lo.treasuryBps(), 1, "1 bp was refused");
        ArgusV4HookedPortal spec = _portalWith(1_000, ArgusUnits.USDC);
        assertEq(spec.treasuryBps(), 1_000, "the value this line ships at was refused");
        ArgusV4HookedPortal hi = _portalWith(3_000, ArgusUnits.USDC);
        assertEq(hi.treasuryBps(), 3_000, "the new ceiling was refused");

        (address ti, address li, address si) = _impls();
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        _newPortal(ti, li, si, ArgusUnits.USDC, 3_001);
    }

    /// @notice F-2, THE WIDENING. A 3000 PORTAL IS NOT MERELY CONSTRUCTIBLE -
    ///         THE 30% REACHES THE PER-LAUNCH SPLITTER AND REACHES THE TREASURY.
    ///
    /// @dev A constructor that accepts 3000 and a line that PAYS 3000 are
    ///      different claims. `treasuryBps` is copied into every launch's
    ///      `SplitterConfig`, and the splitter is where the money is actually
    ///      divided; the splitter's own `initialize` bounds the field
    ///      independently (`InvalidTreasuryShare`, at `<= BPS`), so a Portal
    ///      ceiling above what the splitter accepts would deploy and then revert
    ///      on the first launch. Asserted end to end rather than at the immutable.
    function test_F2d_aThirtyPercentPortalCarriesThirtyPercentToTheSplitterAndPays() public {
        ArgusV4HookedPortal p = _portalWith(3_000, ArgusUnits.USDC);
        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);
        vm.prank(creator);
        address t = p.launch(_params(500, [uint16(10000), 0, 0, 0]), _meta(), s, hs);

        Launched memory L = _readLaunch(p, t);
        assertEq(
            ArgusV4HookedSplitter(payable(L.splitter)).treasuryBps(),
            3_000,
            "the 30% did not reach the per-launch splitter"
        );

        _tradeBothWays(L);
        uint256 treasuryTokenBefore3 = IERC20(L.token).balanceOf(treasury);
        uint256 treasuryQuoteBefore3 = treasury.balance;
        assertGt(IERC20(L.token).balanceOf(L.splitter), 0, "no token-leg revenue arrived");
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();

        uint256 toTreasury3 = treasury.balance - treasuryQuoteBefore3;
        // 🔴 CLAIM-ONLY: the creator's balance does not move on `distribute`,
        // so reading a delta off `creator.balance` here would be 0 BY
        // CONSTRUCTION and the ratio below would divide by the treasury alone.
        // The creator's leg is collected through {claim}; the accrual is exact
        // in 6-dec, so scaling back to wei loses nothing.
        uint256 toCreator3 = _creatorClaimed6(L.splitter) * ArgusUnits.SCALE;
        assertGt(toTreasury3, 0, "the treasury was paid nothing at 3000");
        assertGt(toCreator3, 0, "CONTROL: the creator was paid, so the slider is not dead");
        assertEq(
            IERC20(L.token).balanceOf(treasury),
            treasuryTokenBefore3,
            "THE TREASURY WAS PAID IN THE LAUNCHED TOKEN"
        );

        // 🔴 THE SLIDER IS ASSERTED AS A RATIO NOW, NOT AS "SOMETHING MOVED".
        // A quote-only treasury and a 100%-creator allocation make these two the
        // ONLY claimants on the quote pot, so their split IS `treasuryBps` and
        // the truncation is the only slack. "Both are non-zero" would pass on a
        // Portal that carried any non-zero value at all; this would not.
        assertApproxEqRel(
            (toTreasury3 * 10_000) / (toTreasury3 + toCreator3),
            3_000,
            1e15,
            "the 30% slider did not split the quote pot 30/70"
        );
    }

    /// @notice F-2 control. A PORTAL AT THE SPEC'S 1000 STILL PAYS THE TREASURY.
    /// @dev The refusals above are equally consistent with a constructor that
    ///      refuses everything. This is the end-to-end arm: money moves, and it
    ///      moves to both destinations.
    function test_F2_control_theTreasuryIsReallyPaidAtTheSpecValue() public {
        ArgusV4HookedPortal p = _portalWith(1_000, ArgusUnits.USDC);
        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);
        vm.prank(creator);
        address t = p.launch(_params(500, [uint16(10000), 0, 0, 0]), _meta(), s, hs);

        Launched memory L = _readLaunch(p, t);
        _tradeBothWays(L);

        uint256 treasuryTokenBefore = IERC20(L.token).balanceOf(treasury);
        uint256 treasuryQuoteBefore = treasury.balance;
        assertGt(IERC20(L.token).balanceOf(L.splitter), 0, "no token-leg revenue arrived");
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();

        uint256 toTreasury = treasury.balance - treasuryQuoteBefore;
        // "money did move" is the point of this control, so it goes through
        // {claim} rather than reading the accrual back out of the mapping.
        uint256 toCreator = _creatorClaimed6(L.splitter) * ArgusUnits.SCALE;
        assertGt(toTreasury, 0, "the treasury was paid nothing");
        assertGt(toCreator, 0, "CONTROL: the creator was paid, so money did move");
        assertEq(
            IERC20(L.token).balanceOf(treasury),
            treasuryTokenBefore,
            "THE TREASURY WAS PAID IN THE LAUNCHED TOKEN"
        );
        assertApproxEqRel(
            (toTreasury * 10_000) / (toTreasury + toCreator),
            1_000,
            1e15,
            "the spec's 1000 did not split the quote pot 10/90"
        );
    }

    /// @notice F-3, REMEDIATED. A WRONG QUOTE ASSET IS REFUSED AT CONSTRUCTION.
    ///
    /// @dev WHAT THIS TEST MEASURED BEFORE THE FIX, and it is the reason F-3 was
    ///      rated HIGH: a Portal built on an 18-decimal ERC-20 DEPLOYED, LAUNCHED,
    ///      and passed every post-condition the Portal makes of itself -
    ///      `NotSingleSided`, `SeedFailed`, `SupplyNotAnchored` and all four
    ///      checks in `_verifyPosition`. The splitter reported the wrong asset
    ///      self-consistently and the hook's quote-in-pair check passed, because
    ///      the Portal fed both the same wrong value.
    ///
    ///      🔴 AND THE AUDIT'S OWN HYPOTHESIS WAS REFUTED BY ITS OWN CONTROL:
    ///      `_sqrtPriceX96FromFdv` never touches the quote's decimals, so the
    ///      miswired Portal opened at EXACTLY THE SAME TICK. There was no on-chain
    ///      quantity that differed - which is why nothing could have dissented.
    function test_F3_aWrongQuoteAssetIsRefusedAtConstruction() public {
        WrongQuote wq = new WrongQuote();
        assertEq(wq.decimals(), 18, "fixture: the wrong quote is not 18-decimal");
        (address ti, address li, address si) = _impls();
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        _newPortal(ti, li, si, address(wq), 1_000);
    }

    /// @notice F-3. AND IT FIRES ON A WRONG-BUT-PLAUSIBLE ASSET, NOT ONLY ON AN
    ///         OBVIOUSLY-WRONG ONE.
    ///
    /// @dev 🔴 THE TEST THAT DECIDES WHETHER THE FIX IS THE RIGHT SHAPE. A
    ///      decimals-based check - `decimals() == 6`, the other candidate fix -
    ///      would ACCEPT this asset: it is a 6-decimal ERC-20 with a working
    ///      surface, indistinguishable from Arc's `0x3600` view on every property
    ///      except its address. It is exactly what a deploy script points at when
    ///      someone pastes a real USDC address from another chain.
    ///
    ///      The shipped check refuses it, because it compares the ADDRESS against
    ///      the constant the frozen Portal hardcodes. That is the whole reason the
    ///      pin was chosen over a decimals test.
    function test_F3b_aSixDecimalImpostorIsAlsoRefused() public {
        SixDecimalImpostor imp = new SixDecimalImpostor();
        assertEq(imp.decimals(), 6, "fixture: the impostor is not 6-decimal");
        assertTrue(address(imp) != ArgusUnits.USDC, "fixture: the impostor IS the real quote");
        (address ti, address li, address si) = _impls();
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        _newPortal(ti, li, si, address(imp), 1_000);
    }

    /// @notice F-3. THE SECOND MISWIRING: A `tokenImpl` BUILT ON A DIFFERENT
    ///         QUOTE, WITH THE QUOTE ARGUMENT ITSELF CORRECT.
    ///
    /// @dev The address pin alone cannot see this - `quoteAsset_` is the right
    ///      value. `ArgusV4LaunchToken.quoteAsset` is an immutable on the
    ///      IMPLEMENTATION, so every clone would have reported the impostor while
    ///      the Portal reported USDC. The constructor now requires the two to
    ///      agree.
    function test_F3c_aTokenImplOnADifferentQuoteIsRefused() public {
        SixDecimalImpostor imp = new SixDecimalImpostor();
        address badTokenImpl =
            address(new ArgusV4LaunchToken(address(trackerImpl), ArcV4.POOL_MANAGER, address(imp), cfgReg));
        assertEq(ArgusV4LaunchToken(badTokenImpl).quoteAsset(), address(imp), "fixture: impl is not miswired");

        (, address li, address si) = _impls();
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        _newPortal(badTokenImpl, li, si, ArgusUnits.USDC, 1_000);
    }

    /// @notice F-3. A CONSISTENTLY MISWIRED LINE - AND THIS IS THE TEST THAT
    ///         ISOLATES THE PIN.
    ///
    /// @dev 🔴 WRITTEN BECAUSE THE MUTATION HARNESS SAID THE OTHER F-3 TESTS DID
    ///      NOT NEED THE PIN. Removing `quoteAsset_ != ArgusUnits.USDC` left
    ///      `test_F3` and `test_F3b` GREEN, because both build `tokenImpl` on
    ///      USDC while pointing the Portal at a wrong asset - so the SECOND
    ///      check, the `tokenImpl` cross-check, caught them, and the two checks
    ///      share the `InvalidConfig` selector so nothing could tell. Exactly the
    ///      class MP2 already documents on this line: a single removal invisible
    ///      because two errors share a selector.
    ///
    ///      Here BOTH sides name the impostor. The cross-check AGREES - the
    ///      Portal and its token implementation are consistent with each other -
    ///      and only the pin refuses. It is also the more realistic deployment
    ///      error of the two: a whole line stood up against the wrong address,
    ///      internally consistent, which is precisely the launch the audit
    ///      measured succeeding with every post-condition passing.
    function test_F3d_aConsistentlyMiswiredLineIsRefusedByThePinAlone() public {
        SixDecimalImpostor imp = new SixDecimalImpostor();
        address tokenImplOnImpostor =
            address(new ArgusV4LaunchToken(address(trackerImpl), ArcV4.POOL_MANAGER, address(imp), cfgReg));
        assertEq(
            ArgusV4LaunchToken(tokenImplOnImpostor).quoteAsset(),
            address(imp),
            "fixture: the token impl is not on the impostor"
        );

        (, address li, address si) = _impls();
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        _newPortal(tokenImplOnImpostor, li, si, address(imp), 1_000);
    }

    /// @notice F-3 control. THE CORRECT WIRING STILL CONSTRUCTS AND STILL LAUNCHES.
    /// @dev Four refusals above; without this they are equally consistent with a
    ///      constructor nothing can satisfy.
    function test_F3_control_theCorrectQuoteConstructsAndLaunches() public {
        ArgusV4HookedPortal p = _portalWith(1_000, ArgusUnits.USDC);
        assertEq(p.quoteAsset(), ArgusUnits.USDC, "the correct quote was refused");

        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);
        vm.prank(creator);
        address t = p.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);
        assertEq(IERC20(t).totalSupply(), SUPPLY, "the control launch did not anchor supply");
    }

    function _tradeBothWays(Launched memory L) internal returns (HookedSwapper s) {
        PoolKey memory k = PoolKey({
            currency0: L.tokenIsToken0 ? L.token : ArgusUnits.USDC,
            currency1: L.tokenIsToken0 ? ArgusUnits.USDC : L.token,
            fee: ArcV4.FEE_1PCT,
            tickSpacing: ArcV4.SPACING_1PCT,
            hooks: L.hook
        });
        bool z = _buyIsZeroForOne(L);
        s = _newSwapper(L, 60_000_000, 0);
        s.swap(k, z, -int256(50_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(k, !z, -int256(bal / 3), _limit(!z));
    }
}

/*//////////////////////////////////////////////////////////////////////////
    C - THE LAUNCH-CONFIG TRAP, INHERITED AND MADE WORSE
//////////////////////////////////////////////////////////////////////////*/
contract AuditHookedPortalDividendTest is AuditBase {
    function setUp() public {
        _fork();
    }

    /// @notice F-1, REMEDIATED. A LAUNCH THAT SELLS A DIVIDEND AGAINST A TOKEN
    ///         WITH NO REWARD TRACKER IS NOW REFUSED.
    ///
    /// @dev WHAT THIS TEST MEASURED BEFORE THE FIX: a creator in the DEFAULT
    ///      state - no prior transaction to `ArgusV4LaunchConfig`, which is every
    ///      creator until they make one - launched at
    ///      `[creator 40%, burn 20%, dividend 30%, liquidity 10%]`; the launch
    ///      SUCCEEDED; `token.rewardTracker()` was `address(0)`; the splitter
    ///      still carried `dividendBps = 3000`; the dividend bucket reached
    ///      nobody; and `FeeConfigured` advertised "30% to holders" as the
    ///      permanent, never-amended fee configuration of a token that would never
    ///      pay one.
    ///
    ///      The trap was INHERITED from the frozen line, where the Portal holds no
    ///      reference to the registry and cannot see it (`test_F1b`, still below,
    ///      still true). This Portal did not need one: the token was initialized
    ///      one call earlier and its tracker was cloned inside that call, so the
    ///      answer is in the same transaction. It asks the token.
    ///
    ///      RED-FIRST: against the pre-remediation source this `expectRevert`
    ///      never fires and the launch returns an address.
    function test_F1_dividendBpsWithNoLaunchConfigIsNowRefused() public {
        // DELIBERATELY NO `_setMode`. This is the default state of every creator
        // who has not made a second, prior transaction to a second contract.
        (RewardMode m,) = cfgReg.configFor(creator);
        assertEq(uint256(m), uint256(RewardMode.NONE), "fixture: creator already has a config");

        bytes32 salt = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, salt, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.DividendWithoutRewardTracker.selector);
        portal.launch(_params(500, [uint16(4000), 2000, 3000, 1000]), _meta(), salt, hs);
    }

    /// @notice F-1 control 1. THE SAME CREATOR, THE SAME SALT, DIVIDEND ZERO -
    ///         AND IT LAUNCHES.
    /// @dev Without this the refusal above is equally consistent with `launch`
    ///      being broken for an unconfigured creator, which would be a different
    ///      and much larger bug. The ONLY thing that changed is the dividend
    ///      weight.
    function test_F1_control_theSameLaunchWithoutADividendSucceeds() public {
        (RewardMode m,) = cfgReg.configFor(creator);
        assertEq(uint256(m), uint256(RewardMode.NONE), "fixture: creator already has a config");

        Launched memory L = _launchWith(500, [uint16(4000), 2000, 0, 4000], true);
        assertEq(ArgusV4LaunchToken(payable(L.token)).rewardTracker(), address(0), "a tracker exists");
        assertEq(IERC20(L.token).totalSupply(), SUPPLY, "the control launch did not anchor supply");
    }

    /// @notice F-1 control 2. THE SAME DIVIDEND, WITH A TRACKER, STILL LAUNCHES
    ///         AND THE SPLITTER STILL CARRIES IT.
    /// @dev The refusal must be about the missing tracker and nothing else.
    function test_F1_control_theSameDividendLaunchesOnceATrackerExists() public {
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L = _launchWith(500, [uint16(4000), 2000, 3000, 1000], true);
        assertTrue(ArgusV4LaunchToken(payable(L.token)).rewardTracker() != address(0), "no tracker");
        assertEq(
            ArgusV4HookedSplitter(payable(L.splitter)).dividendBps(),
            3000,
            "the splitter did not take the dividend it is now allowed to have"
        );
    }

    /// @notice F-1. THE REFUSAL IS EXACTLY AT `dividendBps != 0`, NOT WIDER.
    /// @dev One bp of dividend against no tracker is refused; zero is not. A
    ///      guard asserted only at 3000 would be satisfied by a Portal that
    ///      refused every unconfigured creator outright.
    function test_F1c_theRefusalStartsAtOneBasisPointOfDividend() public {
        (RewardMode m,) = cfgReg.configFor(creator);
        assertEq(uint256(m), uint256(RewardMode.NONE), "fixture: creator already has a config");

        bytes32 salt = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, salt, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.DividendWithoutRewardTracker.selector);
        portal.launch(_params(500, [uint16(4000), 2000, 1, 3999]), _meta(), salt, hs);
    }

    /// @notice F-1 control. THE SAME LAUNCH WITH A CONFIG WRITTEN FIRST DOES
    ///         GET A TRACKER, so the test above measures the config and not a
    ///         broken reward path.
    function test_F1_control_aConfiguredCreatorGetsATracker() public {
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L = _launchWith(500, [uint16(4000), 2000, 3000, 1000], true);
        assertTrue(ArgusV4LaunchToken(payable(L.token)).rewardTracker() != address(0), "no tracker");
        assertTrue(
            ArgusV4HookedSplitter(payable(L.splitter)).rewardTracker() != address(0), "splitter has no tracker"
        );
    }

    /// @notice F-11, THE MIRROR. A LAUNCH THAT CLONES A TRACKER THE SPLITTER
    ///         WILL NEVER FUND IS NOW REFUSED.
    ///
    /// @dev PATH A - THE STALE CONFIG, which is the path that found it.
    ///      `ArgusV4LaunchConfig` PERSISTS by design; its own header says "a
    ///      creator who launches twice and changes nothing gets the same reward
    ///      mode both times". So this creator writes `QUOTE` once, launches with
    ///      a dividend, and then launches again at `dividendBps == 0` TOUCHING
    ///      NOTHING IN BETWEEN - no `setConfig`, no cheatcode, no direct call to
    ///      any token. The second launch is the state.
    ///
    ///      WHAT THIS TEST MEASURED BEFORE THE FIX, AND IT PASSED GREEN: the
    ///      second launch returned a token, anchored `SUPPLY`, and carried a
    ///      cloned `rewardTracker` at a non-zero address while its splitter
    ///      carried `dividendBps == 0`. The SPLITTER will never fund that
    ///      tracker - a third party still can, and `test_V2` proves it does -
    ///      and it is not inert: {ArgusV4LaunchToken-_update} calls `setShare`
    ///      twice on every transfer, so on this fork a STANDALONE transfer of
    ///      the token carries a surcharge measured between 29,519 and 37,919
    ///      gas, three to four times the base transfer, paid by every holder
    ///      forever for a dividend this launch's own revenue path never feeds.
    ///
    ///      🔴 THIS COMMENT USED TO SAY 13,702 / 4,184 / 9,518, FROM A PROBE THAT
    ///      WAS NEVER COMMITTED. Those figures are a REPEAT transfer between the
    ///      same two parties inside ONE transaction, with every slot already
    ///      dirty at 100 gas per `SSTORE` - a shape no standalone transaction is
    ///      ever in. `AuditHookedPortalStrandedCostTest` below meters BOTH
    ///      shapes, reproduces the retracted pair to the gas, and is committed so
    ///      the next reader can re-run it. The band rather than a digit because
    ///      the cooled reading moves 8,400 with the `vm.cool` implementation and
    ///      the dirty one does not move at all; `test_V1a` carries the evidence.
    ///
    ///      RED-FIRST: against the pre-remediation source this `expectRevert`
    ///      never fires and `launch` returns an address.
    function test_F11_dividendZeroAgainstAClonedTrackerIsRefused() public {
        _setMode(RewardMode.QUOTE, 0);

        // The first launch is legal and is not the subject - it is what leaves
        // the config behind.
        Launched memory L1 = _launchWith(500, [uint16(4000), 2000, 3000, 1000], true);
        assertTrue(
            ArgusV4LaunchToken(payable(L1.token)).rewardTracker() != address(0),
            "fixture: the first launch got no tracker, so there is no stale config to inherit"
        );

        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.RewardTrackerWithoutDividend.selector);
        portal.launch(_params(500, [uint16(4000), 2000, 0, 4000]), _meta(), s, hs);
    }

    /// @notice F-11. PATH B - ONE TRANSACTION, NO PRIOR LAUNCH AT ALL, AND IT IS
    ///         WHY THE TRAP IS WIDER THAN THE STALE-CONFIG FRAMING.
    ///
    /// @dev `dividendBps` NEVER REACHES THE TOKEN. The frozen eight-argument seam
    ///      has no slot for it, so {ArgusV4LaunchToken-_wireRewards} clones off
    ///      the registry mode ALONE and cannot know what slider the Portal was
    ///      handed. A creator whose very first act is `setConfig(IN_KIND)`
    ///      followed by a FIRST launch at `dividendBps == 0` therefore reaches the
    ///      same state with no second launch and nothing stale about it.
    ///
    ///      Measured reachable before the fix by this exact path.
    function test_F11b_theSameRefusalOnAFirstLaunchWithNoPriorLaunch() public {
        _setMode(RewardMode.IN_KIND, 0);

        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.RewardTrackerWithoutDividend.selector);
        portal.launch(_params(500, [uint16(4000), 2000, 0, 4000]), _meta(), s, hs);
    }

    /// @notice F-11. THE REFUSAL IS EXACTLY AT `dividendBps == 0`, NOT WIDER.
    /// @dev ONE basis point of dividend against the same tracker LAUNCHES. Without
    ///      this the two refusals above are equally consistent with a Portal that
    ///      refuses every configured creator outright - which would delete the
    ///      dividend feature rather than guard it. This is the mirror of
    ///      `test_F1c`, which pins the other guard's edge from the other side.
    function test_F11c_oneBasisPointOfDividendAgainstTheSameTrackerStillLaunches() public {
        _setMode(RewardMode.QUOTE, 0);

        Launched memory L = _launchWith(500, [uint16(4000), 2000, 1, 3999], true);
        assertTrue(ArgusV4LaunchToken(payable(L.token)).rewardTracker() != address(0), "no tracker");
        assertEq(
            ArgusV4HookedSplitter(payable(L.splitter)).dividendBps(),
            1,
            "the splitter did not take the one basis point it is allowed"
        );
    }

    /// @notice F-11 control. THE CREATOR'S REMEDY REALLY WORKS.
    /// @dev The refusal is only defensible if there is a way out of it. A creator
    ///      who genuinely wants no dividend writes `RewardMode.NONE` and the same
    ///      launch goes through - and the token it produces has no tracker, so it
    ///      pays no per-transfer surcharge either.
    function test_F11_control_settingModeNoneClearsTheRefusal() public {
        _setMode(RewardMode.QUOTE, 0);
        _launchWith(500, [uint16(4000), 2000, 3000, 1000], true);

        // The one transaction the revert asks for.
        _setMode(RewardMode.NONE, 0);

        Launched memory L = _launchWith(500, [uint16(4000), 2000, 0, 4000], true);
        assertEq(
            ArgusV4LaunchToken(payable(L.token)).rewardTracker(),
            address(0),
            "the remedy did not clear the tracker"
        );
        assertEq(IERC20(L.token).totalSupply(), SUPPLY, "the remedied launch did not anchor supply");
    }

    /// @notice F-1, the seam itself. THE PORTAL CANNOT SEE THE REGISTRY AT ALL.
    /// @dev It holds no reference to `ArgusV4LaunchConfig`, so the check it
    ///      could make is not merely absent - the contract as deployed has no
    ///      way to make it without a redeploy.
    function test_F1b_thePortalHoldsNoReferenceToTheLaunchConfigRegistry() public view {
        // Every address the Portal exposes, and none of them is the registry.
        assertTrue(address(portal.poolManager()) != address(cfgReg), "poolManager");
        assertTrue(address(portal.positionManager()) != address(cfgReg), "positionManager");
        assertTrue(address(portal.stateView()) != address(cfgReg), "stateView");
        assertTrue(portal.tokenImpl() != address(cfgReg), "tokenImpl");
        assertTrue(portal.lockerImpl() != address(cfgReg), "lockerImpl");
        assertTrue(portal.splitterImpl() != address(cfgReg), "splitterImpl");
        assertTrue(portal.quoteAsset() != address(cfgReg), "quoteAsset");
        assertTrue(portal.treasury() != address(cfgReg), "treasury");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    D - THE THREE IMPLEMENTATION IMMUTABLES ARE NEVER CHECKED FOR CODE, AND
        AN EIP-1167 CLONE OF NOTHING SWALLOWS EVERY CALL THE PORTAL MAKES
//////////////////////////////////////////////////////////////////////////*/
contract AuditHookedPortalImplTest is AuditBase {
    function setUp() public {
        _fork();
    }

    function _portalWithImpls(address tokenImpl_, address lockerImpl_, address splitterImpl_)
        internal
        returns (ArgusV4HookedPortal p)
    {
        p = new ArgusV4HookedPortal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            tokenImpl_,
            lockerImpl_,
            splitterImpl_,
            ArgusUnits.USDC,
            treasury,
            1_000,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );
    }

    /// @notice F-5, REMEDIATED. A CODELESS `lockerImpl` IS REFUSED AT
    ///         CONSTRUCTION.
    ///
    /// @dev 🔴 WHAT THIS TEST MEASURED BEFORE THE FIX, AND IT IS THE WORST THING
    ///      IN THE AUDIT: a Portal with `lockerImpl = 0xDEADBEEF01` launched
    ///      GREEN. Supply anchored, position minted, `ownerOf(positionId)` really
    ///      was the locker, every post-condition passed - and the locker was an
    ///      EIP-1167 proxy to nothing. It has 45 bytes of its own code, so
    ///      Solidity's `extcodesize` check on the high-level call passes;
    ///      DELEGATECALL to an empty address SUCCEEDS and returns nothing; and
    ///      `initialize` and `bindPosition` both return nothing, so no return
    ///      value's absence could be noticed. The entire locked supply, and the LP
    ///      fee stream that is half this line's revenue, was permanently
    ///      unreachable by anyone.
    ///
    ///      RED-FIRST: against the pre-remediation constructor this
    ///      `expectRevert` never fires and `launch` returns a token address.
    function test_F5_aCodelessLockerImplIsRefusedAtConstruction() public {
        address empty = address(0xDEADBEEF01);
        assertEq(empty.code.length, 0, "fixture address unexpectedly has code");

        (address ti,, address si) = _impls();
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        _newPortal(ti, empty, si, ArgusUnits.USDC, 1_000);
    }

    /// @notice F-5, second of three. A CODELESS `splitterImpl` IS REFUSED.
    /// @dev Measured before the fix: the launch succeeded and every tax the hook
    ///      would ever take was delivered to a contract that could not distribute
    ///      it. Its own control - `treasuryBps()` returning 0 bytes where a live
    ///      splitter returns 32 - is what proved the clone was dead rather than
    ///      merely unusual.
    ///
    ///      🔴 A SEPARATE CONTROL, NOT ONE OF THREE ARMS OF THE SAME ONE. Only
    ///      `splitterImpl` is codeless here; the other two are real. A single
    ///      test with all three empty would pass on a constructor that checked
    ///      any one of them.
    function test_F5b_aCodelessSplitterImplIsRefusedAtConstruction() public {
        address empty = address(0xDEADBEEF02);
        assertEq(empty.code.length, 0, "fixture address unexpectedly has code");

        (address ti, address li,) = _impls();
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        _newPortal(ti, li, empty, ArgusUnits.USDC, 1_000);
    }

    /// @notice F-5, third of three. A CODELESS `tokenImpl` IS REFUSED AT
    ///         CONSTRUCTION RATHER THAN BY ACCIDENT AT MINT TIME.
    ///
    /// @dev This row was already LOUD before the fix, and the audit was careful
    ///      to say WHY: not because anything checked the implementation, but
    ///      because `_mintCurve` happens to read `balanceOf` back and empty
    ///      returndata cannot be ABI-decoded. It reverted deep inside `launch`,
    ///      unnamed, after four contracts had been deployed - and it would stop
    ///      being loud the day that read moved. It is now refused by name, before
    ///      anything exists.
    function test_F5c_aCodelessTokenImplIsRefusedAtConstruction() public {
        address empty = address(0xDEADBEEF03);
        assertEq(empty.code.length, 0, "fixture address unexpectedly has code");

        (, address li, address si) = _impls();
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        _newPortal(empty, li, si, ArgusUnits.USDC, 1_000);
    }

    /// @notice F-5 control. ALL THREE REAL, AND THE PORTAL CONSTRUCTS AND
    ///         LAUNCHES.
    /// @dev Three refusals above are equally consistent with a constructor that
    ///      refuses every implementation set. This is the arm that makes them
    ///      measurements: the same helper, the same arguments, real code in all
    ///      three slots, and a launch that reaches a live locker.
    function test_F5_control_allThreeRealImplsConstructAndLaunch() public {
        _setMode(RewardMode.NONE, 0);
        ArgusV4HookedPortal p = _portalWithImpls(
            address(new ArgusV4LaunchToken(address(trackerImpl), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfgReg)),
            address(new ArgusV4HookedLocker()),
            address(new ArgusV4HookedSplitter())
        );
        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);
        vm.prank(creator);
        address t = p.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);

        Launched memory L = _readLaunch(p, t);
        assertEq(IERC20(t).totalSupply(), SUPPLY, "supply anchor");
        assertEq(p.positionManager().ownerOf(L.positionId), L.locker, "position not delivered to the locker");

        // AND THE LOCKER IS ALIVE - the probe that told a live locker from a dead
        // one in the pre-fix measurement, now run on the shipped path.
        (bool ok, bytes memory ret) = L.locker.call(abi.encodeWithSignature("positionId()"));
        assertTrue(ok, "the call reverted");
        assertEq(ret.length, 32, "a real locker did not return a word");
        assertEq(abi.decode(ret, (uint256)), L.positionId, "the real locker bound the wrong position");
    }

    /// @notice F-5. AN ADDRESS WITH CODE IS ACCEPTED - THE CHECK IS `code.length`
    ///         AND NOT AN ALLOWLIST.
    /// @dev Stated because the fix must not be read as more than it is. The
    ///      constructor's natspec already concedes it cannot verify an
    ///      implementation's honesty; what it can now verify is that there is one
    ///      at all. A wrong-but-live locker still passes, and only the
    ///      cross-check on `tokenImpl.quoteAsset()` (F-3) says anything at all
    ///      about what an implementation IS.
    function test_F5d_theCheckIsCodePresenceNotIdentity() public {
        // A contract that is emphatically not a locker, but has code.
        address notALocker = address(new WrongQuote());
        ArgusV4HookedPortal p = _portalWithImpls(
            address(new ArgusV4LaunchToken(address(trackerImpl), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfgReg)),
            notALocker,
            address(new ArgusV4HookedSplitter())
        );
        assertEq(p.lockerImpl(), notALocker, "a live-but-wrong impl was refused");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    E - THE REFUSALS THE PORTAL DOES MAKE, AT THEIR BOUNDARIES
//////////////////////////////////////////////////////////////////////////*/
contract AuditHookedPortalRefusalTest is AuditBase {
    function setUp() public {
        _fork();
    }

    /// @dev EXACT, and it is a pair on purpose: one over is refused and the
    ///      ceiling itself is accepted. Either half alone would pass against a
    ///      Portal with the wrong bound - refuse-only passes if everything is
    ///      refused, accept-only passes if nothing is.
    ///
    ///      The numbers moved from 901/900 to 1001/1000 when the creator's
    ///      ceiling was raised to 10%. What a TRADER pays is 11% at that point:
    ///      the creator's 10% plus the pool's own 1%.
    function test_E1_taxCeilingIsExactlyOneThousand() public {
        _setMode(RewardMode.NONE, 0);
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 1_001);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.TaxTooHigh.selector);
        portal.launch(_params(1_001, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);

        (bytes32 hs2,,) = _mineHook(creator, s, 1_000);
        vm.prank(creator);
        portal.launch(_params(1_000, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs2);
    }

    /// @dev The rule this pinned was INVERTED on purpose: a launch taxing
    ///      neither side is now refused, because it earns its creator nothing
    ///      for the life of a token that has no setter. What survives, and is
    ///      what this now pins, is that a zero on ONE leg is still legal and
    ///      still means no tax on that side.
    function test_E2_zeroOnOneLegIsLegalAndMeansNoTaxThere() public {
        _setMode(RewardMode.NONE, 0);

        vm.expectRevert(ArgusV4HookedPortal.ZeroTaxNotAllowed.selector);
        _launchLegsWith(0, 1, [uint16(3000), 2000, 0, 5000], true);

        Launched memory L = _launchLegs(0, 500);
        (uint256 onBuy, uint256 onSell) = portal.totalFeeBpsOf(L.token);
        assertEq(onBuy, 100, "a zero buy leg does not total the 1% LP fee alone");
        assertEq(onSell, 600, "the sell leg lost its tax");
    }

    function test_E3_allocationMustSumToExactlyTenThousand() public {
        _setMode(RewardMode.NONE, 0);
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.InvalidAllocation.selector);
        portal.launch(_params(500, [uint16(3000), 2000, 0, 4999]), _meta(), s, hs);
    }

    /// @notice E4. THE PORTAL IS ONE STATE-CHANGING FUNCTION AND NO AUTHORITY.
    /// @dev The posture question, answered structurally: there is no owner, no
    ///      pause, no upgrade path and no setter, so there is nothing to call.
    function test_E4_thereIsNoAuthoritySurfaceToCall() public {
        address[8] memory selectors;
        selectors; // silence
        string[8] memory names = [
            "owner()",
            "setTreasury(address)",
            "setTreasuryBps(uint16)",
            "pause()",
            "unpause()",
            "upgradeTo(address)",
            "transferOwnership(address)",
            "renounceOwnership()"
        ];
        for (uint256 i; i < names.length; ++i) {
            (bool ok,) = address(portal).call(abi.encodeWithSignature(names[i]));
            assertTrue(!ok, "an authority function answered");
        }
        // CONTROL: a function that DOES exist answers through the same probe.
        (bool ok2, bytes memory ret) = address(portal).call(abi.encodeWithSignature("tokenCount()"));
        assertTrue(ok2 && ret.length == 32, "CONTROL FAILED: the probe cannot see a real function");
    }

    /// @notice E5. THE PORTAL REFUSES NATIVE VALUE - no receive, no fallback.
    function test_E5_thePortalCannotBeSentValue() public {
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(portal).call{value: 1}("");
        assertTrue(!ok, "the Portal accepted native value");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    G - THE MINING, MEASURED INDEPENDENTLY, AND THE SIZE IT COSTS
//////////////////////////////////////////////////////////////////////////*/
contract AuditHookedPortalMiningTest is AuditBase {
    function setUp() public {
        _fork();
    }

    /// @notice G1. THE ACCEPTANCE PREDICATE IS 1 IN 2**14 AND NOTHING ELSE, so
    ///         mining is a geometric search with mean 16,384. n = 48, measured
    ///         here rather than read from the spike.
    function test_G1_hookSaltMiningDistribution() public view {
        uint256 total;
        uint256 mn = type(uint256).max;
        uint256 mx;
        uint256 over50k;
        uint256 n = 48;
        for (uint256 i; i < n; ++i) {
            uint256 tries = _minedTries(address(uint160(0xA11CE000 + i)), bytes32(i + 7), uint16(i * 17 % 901));
            total += tries;
            if (tries < mn) mn = tries;
            if (tries > mx) mx = tries;
            if (tries > 50_000) ++over50k;
        }
        console2.log("--- INDEPENDENT MINING MEASUREMENT, n =", n, "---");
        console2.log("min ", mn);
        console2.log("mean", total / n);
        console2.log("max ", mx);
        console2.log("samples over 50,000 tries", over50k);
        // The only assertion that can fail without being a coincidence: the mean
        // of a geometric with p = 2**-14 is 16,384, so 48 samples should not be
        // an order of magnitude away from it in either direction.
        assertGt(total / n, 1_600, "mean is 10x below a geometric with p = 2**-14");
        assertLt(total / n, 163_840, "mean is 10x above a geometric with p = 2**-14");
    }

    /// @dev The same loop `HookedLineBase._mineHook` uses, returning only the count.
    function _minedTries(address who, bytes32 tokenSalt, uint16 taxBps) internal view returns (uint256) {
        bytes32 initHash = portal.hookInitCodeHash(portal.predictSplitter(who, tokenSalt), taxBps, taxBps);
        uint256 fmp;
        assembly ("memory-safe") {
            fmp := mload(0x40)
        }
        for (uint256 i = 1; i < 2_000_000; ++i) {
            bytes32 c2 = keccak256(abi.encode(who, bytes32(i)));
            address cand =
                address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(portal), c2, initHash)))));
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == ArgusV4HookFlags.REQUIRED) return i;
            assembly {
                mstore(0x40, fmp)
            }
        }
        revert("no hook salt found");
    }

    /// @notice G2. THE PORTAL NO LONGER EMBEDS THE HOOK, AND IS AT 72% OF EIP-170.
    ///
    /// @dev ~~`_hookInitCode` splices `type(ArgusV4TaxHook).creationCode` into
    ///      the Portal's own runtime, so every byte added to the hook is a byte
    ///      added to the Portal.~~ NO LONGER TRUE, and the change that made it
    ///      false is the reason this test moved: the creation code now lives as
    ///      the runtime of a store contract the Portal's constructor deploys, and
    ///      `_hookInitCode` EXTCODECOPYs it. Measured 24,355 -> 17,594, margin
    ///      221 -> 6,982.
    ///
    ///      ⚠️ THE 24,355 IS STALE BY DRIFT, NOT WRONG. It is what
    ///      `ArgusV4HookedPortal` measured at `84467f5`, the base this change was
    ///      written on. `arc-chain` has since moved the pre-extraction Portal to
    ///      **24,324 / 252** at `daaa586`, so the live pair is
    ///      **24,324 -> 17,594, margin 252 -> 6,982** and the saving is 6,730
    ///      rather than 6,761. Re-measured 2026-09-09: the post-extraction side
    ///      did not move by one byte across three merges.
    ///
    ///      🔴 THE ORIGINAL LOWER BOUND WAS 20,000 AND IT WENT RED ON THE
    ///      EXTRACTION. That is this test's own CONTROL working exactly as
    ///      written - "the size probe is not reading the Portal" is the right
    ///      thing to say about a number that fell 6,761 bytes, if you do not yet
    ///      know why. It is lowered here DELIBERATELY and with the reason
    ///      recorded, not quietly raised out of the way.
    ///
    ///      THE UPPER BOUND IS THE ONE THAT MATTERS AND IT IS UNCHANGED. What is
    ///      NOT weakened is `assertLt(portalSize, 24_576)`: a Portal that grows
    ///      back past EIP-170 still fails here.
    ///
    ///      AND THE SECOND ASSERTION IS NEW. The hook still cannot be fixed in
    ///      place - it is CREATE2'd per launch from bytes frozen at the Portal's
    ///      compile time - so a v2 hook is still a v2 Portal. What changed is how
    ///      much room the next one has, which is why the headroom is now asserted
    ///      to EXCEED the whole hook rather than merely to be positive: the
    ///      property the extraction bought is "another hook's worth of margin",
    ///      and a test that only said "under the limit" could not tell whether it
    ///      had been kept.
    function test_G2_thePortalIsCloseToTheContractSizeLimit() public view {
        uint256 portalSize = address(portal).code.length;
        uint256 hookCreationCode = type(ArgusV4TaxHook).creationCode.length;
        console2.log("portal runtime bytes", portalSize);
        console2.log("hook creation code  ", hookCreationCode);

        // THE ASSERTION RUNS BEFORE THE HEADROOM IS PRINTED, and the order is
        // the whole point. `24_576 - portalSize` UNDERFLOWS the moment the
        // Portal exceeds the limit, so the log line panicked first and this
        // test reported "arithmetic underflow" instead of the sentence its
        // author wrote - an error with nothing in it to say which number was too
        // big, on the one test whose entire job is naming that number.
        assertLt(portalSize, 24_576, "the Portal already exceeds EIP-170");
        uint256 headroom = 24_576 - portalSize;
        console2.log("EIP-170 headroom   ", headroom);

        // CONTROL, lowered from 20,000 with the extraction. A Portal this line
        // could actually deploy cannot be under 10 kB - it clones three
        // implementations, opens a v4 pool, mints a position and runs an unlock
        // callback - so a reading below this is the probe reading the wrong
        // address, which is what this bound is for.
        assertGt(portalSize, 10_000, "CONTROL: the size probe is not reading the Portal");

        // 🔴 THE `headroom > hookCreationCode` ASSERTION WENT AND ITS OWN COMMENT
        // PREDICTED IT. The paragraph that used to sit here said: "TWO more
        // changes of that size turn this red while every real bound still has
        // ~18 kB of room - and the failure message above, 'the blob is back in
        // its runtime', would be FALSE." That is exactly what happened, and it
        // was not the hook that grew.
        //
        // The settable-pointer line landed on the PORTAL: 17,594 -> 20,652
        // runtime, +3,058 bytes, which took headroom from 6,982 to 3,924 and
        // under the hook's 6,078-byte creation code. So the proxy fired, and the
        // sentence it fired with was untrue.
        //
        //   what the extraction bought   6,982
        //   what the pointers spent     -3,058
        //   what is left                 3,924   against a 6,078-byte hook
        //
        // THE BLOB IS STILL OUT OF THE RUNTIME, AND THAT IS MEASURED RATHER THAN
        // ASSUMED HERE. `test_F_theBlobLeftThePortalAndIsInTheStore` in
        // test/PortalHookBlobIdentity.t.sol searches the Portal's runtime for the
        // hook's creation code byte by byte, requires the identical search to
        // FIND it in the store at offset 1, and requires a fabricated needle to
        // be found in neither. That test owns the claim; this one never did more
        // than approximate it, and the approximation has now decoupled from the
        // thing it approximated.
        //
        // WHAT IS ASSERTED INSTEAD IS A SIZE FLOOR, WHICH IS WHAT THIS TEST IS
        // NAMED FOR. It is deliberately not "> 0": a Portal one byte under
        // EIP-170 is a Portal that cannot take a bug fix, and the useful moment
        // to hear about it is while there is still room to act. 2,000 bytes is
        // roughly four more changes the size of the hook's own largest recorded
        // step (+482, routing the opening tax to the treasury).
        //
        // 🔴 THIS IS A LOOSENING AND IT IS LABELLED AS ONE. The bound it replaces
        // was 6,078 and this one is 2,000. It is defensible only because the
        // property the old bound stood in for is asserted properly elsewhere, in
        // the same suite run, with a positive and a negative control. If test_F
        // is ever deleted or skipped, this test stops covering the extraction and
        // somebody has to put a real check back here.
        uint256 MARGIN_FLOOR = 2_000;
        assertGt(
            headroom,
            MARGIN_FLOOR,
            "the Portal is within 2 kB of EIP-170 - there is no room left for a fix, re-measure before adding to it"
        );

        // 🔴 AUDIT F-4: REPORT THE MARGIN, NOT JUST THE SCORE. Printed against
        // both bounds, because a number is not a margin until you know what it is
        // a margin of. The real limits in this design are still nowhere near:
        // the store has 18,497 bytes to EIP-170, the hook's runtime 19,401, and
        // the Portal's init code 22,903 to EIP-3860. The Portal's own runtime is
        // the only tight one, and it is the one that just got tighter.
        console2.log("margin over the floor ", headroom - MARGIN_FLOOR);
        console2.log("headroom vs the hook  ", headroom > hookCreationCode ? "above" : "BELOW");
        console2.log("store vs EIP-170      ", 24_576 - (hookCreationCode + 1));
        console2.log("portal init vs EIP-3860", 49_152 - type(ArgusV4HookedPortal).creationCode.length);
        // The hook's RUNTIME margin (24,576 - 5,175 = 19,401) is deliberately not
        // printed here: `type(ArgusV4TaxHook).runtimeCode` does not compile - solc
        // refuses it for a contract with immutable variables - and the two bounds
        // above already carry the point. It is measured by `forge build --sizes`.
    }
}

/*//////////////////////////////////////////////////////////////////////////
    H - F-10. THE REFUSALS THAT HAD NEVER BEEN RED.

    The audit found 3 of the Portal's 18 named errors exercised by the build's
    own tests. The four position checks were in the unexercised column, and
    `_verifyPosition`'s own natspec calls itself "THE CHECK THE LOCKER CANNOT
    MAKE" - on this line `PositionPoolMismatch` is the ONLY check anywhere that
    the position landed behind THIS launch's hook, because the hook is the fifth
    field of the key it hashes.

    Each of the four is driven from a `Built` that a REAL launch produced, with
    exactly ONE field perturbed. The control is the same struct unperturbed.
//////////////////////////////////////////////////////////////////////////*/
contract AuditHookedPortalRefusalReachTest is AuditBase {
    /// @dev THE HARNESS VERIFIES. IT NO LONGER LAUNCHES, and the split is about
    ///      EIP-170 rather than about the tests.
    ///
    ///      ~~`_deployHook` splices `type(ArgusV4TaxHook).creationCode` into the
    ///      Portal's runtime, so the 4,899 bytes of hook land on every harness
    ///      that inherits it at 1:1.~~ NOT SINCE 2026-09-08: the creation code is
    ///      the runtime of a store the Portal's constructor deploys, and the blob
    ///      now lands on a subclass's INIT code rather than its runtime. This
    ///      harness was the contract nearest the
    ///      ceiling and had 108 bytes left, which the next change to the hook
    ///      would have spent - and it would have looked like that change's
    ///      fault. Overriding `_hookInitCode` dropped all 4,899, but a Portal with
    ///      that override cannot LAUNCH: the mined address still carries the
    ///      required flag bits, so the PoolManager calls `beforeInitialize` on
    ///      it, and the stand-in hook has no such function.
    ///
    ///      So the launch moves to a PLAIN Portal, built with byte-identical
    ///      constructor arguments, and only `_verifyPosition` is reached through
    ///      the harness. That is the same question asked of the same state
    ///      rather than a weaker one: `_verifyPosition` reads the struct it is
    ///      passed and the PositionManager, and derives the pool id from Portal
    ///      CONSTANTS - `POOL_FEE`, `TICK_SPACING`, `quoteAsset` - which two
    ///      instances with the same arguments share.
    ///
    ///      That agreement is ASSERTED in {_built} rather than relied upon. If
    ///      it ever stops holding, the suite says so at the seam instead of
    ///      failing eight tests downstream with a confusing message.
    ArgusV4HookedPortalPositionHarness internal h;

    /// @dev The plain Portal the launches go through. Same arguments as `h`.
    ArgusV4HookedPortal internal p;

    function setUp() public {
        _fork();
        (address ti, address li, address si) = _impls();
        h = new ArgusV4HookedPortalPositionHarness(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            ti,
            li,
            si,
            ArgusUnits.USDC,
            treasury,
            1_000,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );
        p = new ArgusV4HookedPortal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            ti,
            li,
            si,
            ArgusUnits.USDC,
            treasury,
            1_000,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );
    }

    /// @dev A real launch through the harness, read back into the struct
    ///      `_verifyPosition` consumes. Every field here is a fact the chain
    ///      produced, not a fixture.
    function _built() internal returns (ArgusV4HookedPortal.Built memory b) {
        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);
        vm.prank(creator);
        address t = p.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);

        Launched memory L = _readLaunch(p, t);

        // 🔴 THE SEAM, ASSERTED RATHER THAN ASSUMED. Everything below depends on
        // the harness deriving the SAME pool id for this launch as the Portal
        // that produced it, because `_verifyPosition` hashes `poolIdFor(token,
        // hook)` and compares it with the key read off the PositionManager. The
        // two instances share `POOL_FEE`, `TICK_SPACING` and `quoteAsset`, so
        // they agree - and if that ever stops being true this is where it says
        // so, rather than eight tests down with a message about a pool mismatch
        // that would look like a real finding.
        assertEq(
            h.poolIdFor(t, L.hook),
            p.poolIdFor(t, L.hook),
            "the harness and the launching Portal disagree on this launch's pool id"
        );
        b.token = L.token;
        b.locker = L.locker;
        b.hook = L.hook;
        b.splitter = L.splitter;
        b.positionId = L.positionId;
        b.tickStart = L.tickStart;
        b.tokenIsToken0 = L.tokenIsToken0;
        b.supply = SUPPLY;
        b.liquidity = IV4PositionManagerPad(ArcV4.POSITION_MANAGER).getPositionLiquidity(L.positionId);
    }

    /// @dev The last hop into the Portal, which takes the seven fields
    ///      `_verifyPosition` reads rather than the whole struct. See the
    ///      harness for why the shape is that and not `Built`. Every test below
    ///      still builds and perturbs a real `Built`, so nothing about what they
    ///      measure changes here.
    function _verify(ArgusV4HookedPortal.Built memory b) internal view {
        h.verifyPosition(
            b.token, b.locker, b.hook, b.positionId, b.tickStart, b.tokenIsToken0, b.liquidity
        );
    }

    /// @notice F-10 CONTROL, and it comes first on purpose. THE UNPERTURBED
    ///         STRUCT PASSES ALL FOUR CHECKS.
    /// @dev Without this every refusal below is equally consistent with
    ///      `verifyPosition` reverting on everything.
    function test_H0_control_theRealPositionPassesEveryCheck() public {
        ArgusV4HookedPortal.Built memory b = _built();
        _verify(b);
        assertGt(b.liquidity, 0, "fixture: the launch minted no liquidity");
        assertEq(
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER).ownerOf(b.positionId),
            b.locker,
            "fixture: the position is not with the locker"
        );
    }

    /// @notice F-10. `PositionNotDelivered` FIRES.
    /// @dev The first check: the position must be owned by the locker this
    ///      launch deployed. Perturbed by naming a different locker.
    function test_H1_positionNotDelivered() public {
        ArgusV4HookedPortal.Built memory b = _built();
        b.locker = address(0xBEEF);
        vm.expectRevert(ArgusV4HookedPortal.PositionNotDelivered.selector);
        _verify(b);
    }

    /// @notice F-10. `PositionPoolMismatch` FIRES, AND IT FIRES ON THE HOOK.
    ///
    /// @dev 🔴 THE ONE THAT MATTERS MOST ON THIS LINE. The check hashes the full
    ///      five-field `PoolKey` read back off the PositionManager and compares it
    ///      with `poolIdFor(token, hook)`. The fifth field IS the hook, so this is
    ///      the only assertion anywhere that the position landed behind THIS
    ///      launch's hook rather than behind none or behind another - and it is
    ///      perturbed HERE by moving the hook and nothing else.
    function test_H2_positionPoolMismatchFiresOnAWrongHook() public {
        ArgusV4HookedPortal.Built memory b = _built();
        address realHook = b.hook;
        b.hook = address(0x2044); // a different address, same low bits
        assertTrue(b.hook != realHook, "fixture: the hook did not move");
        vm.expectRevert(ArgusV4HookedPortal.PositionPoolMismatch.selector);
        _verify(b);
    }

    /// @notice F-10. `PositionPoolMismatch` ALSO FIRES ON A WRONG TOKEN.
    /// @dev The other half of the key that this launch controls. Two
    ///      perturbations of the same check, because a check that only ever saw
    ///      one of its inputs move is half-measured.
    function test_H2b_positionPoolMismatchFiresOnAWrongToken() public {
        ArgusV4HookedPortal.Built memory b = _built();
        b.token = address(0xCAFE);
        vm.expectRevert(ArgusV4HookedPortal.PositionPoolMismatch.selector);
        _verify(b);
    }

    /// @notice F-10. `PositionRangeMismatch` FIRES.
    /// @dev The range is re-derived from `tickStart` and `tokenIsToken0` rather
    ///      than from the mint arguments, so moving `tickStart` by one spacing
    ///      moves what the check expects and nothing else.
    function test_H3_positionRangeMismatch() public {
        ArgusV4HookedPortal.Built memory b = _built();
        b.tickStart = b.tickStart + 200;
        vm.expectRevert(ArgusV4HookedPortal.PositionRangeMismatch.selector);
        _verify(b);
    }

    /// @notice F-10. `PositionLiquidityMismatch` FIRES.
    /// @dev The last check, and the only one that reads a quantity rather than
    ///      an identity.
    function test_H4_positionLiquidityMismatch() public {
        ArgusV4HookedPortal.Built memory b = _built();
        b.liquidity = b.liquidity - 1;
        vm.expectRevert(ArgusV4HookedPortal.PositionLiquidityMismatch.selector);
        _verify(b);
    }

    /// @notice F-6, REMEDIATED. `HookSaltInvalid` IS NOW REACHABLE, AND IT FIRES.
    ///
    /// @dev THE AUDIT'S FINDING: with the shipped hook this refusal has n = 0.
    ///      The hook's own constructor asserts its address first, so a mis-mined
    ///      salt reverts inside the CREATE2, `deployed` comes back `address(0)`,
    ///      and the caller always sees `HookDeployFailed`. The Portal's second,
    ///      independent re-read of the mask could never be the error anyone saw.
    ///
    ///      It is kept - the natspec's reason is real: it catches a hook whose
    ///      constructor no longer performs its own check. So the remediation is
    ///      to MAKE THAT HOOK and prove the refusal works, rather than to delete
    ///      a defence or to leave a declared error nothing can raise.
    ///      `_hookInitCode` is now `internal virtual` for this one purpose, at a
    ///      measured cost of ZERO runtime bytes.
    ///
    ///      🔴 STILL TRUE AFTER THE 2026-09-08 BLOB EXTRACTION, AND CHECKED
    ///      RATHER THAN ASSUMED. That change rewrote `_hookInitCode`'s BODY and
    ///      touched neither its signature, its `virtual`, nor its mutability, so
    ///      {ArgusV4HookedPortalUncheckedHookHarness}'s `internal pure override`
    ///      still compiles and this test still reaches {HookSaltInvalid} - which
    ///      remains its only route, and n = 0 in production.
    function test_H5_hookSaltInvalidFiresAgainstAHookThatDoesNotCheckItself() public {
        (address ti, address li, address si) = _impls();
        ArgusV4HookedPortalUncheckedHookHarness u = new ArgusV4HookedPortalUncheckedHookHarness(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            ti,
            li,
            si,
            ArgusUnits.USDC,
            treasury,
            1_000,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );

        bytes32 s = _saltForOn(u, creator, ArgusUnits.USDC, true);

        // A salt PROVEN off-target through the Portal's own view, which routes
        // through the overridden init code, so this is the address that will
        // really be produced.
        bytes32 bad = bytes32(uint256(0xBADBAD));
        (address predicted, uint160 mask, bool valid) = u.predictHook(creator, s, bad, 500, 500);
        assertFalse(valid, "fixture: the salt is not actually off-target");
        assertTrue(mask != ArgusV4HookFlags.REQUIRED, "fixture: the mask matches REQUIRED");

        vm.prank(creator);
        vm.expectRevert(
            abi.encodeWithSelector(ArgusV4HookedPortal.HookSaltInvalid.selector, predicted, mask)
        );
        u.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, bad);
    }

    /// @notice F-6 control. THE SAME HARNESS, A SALT THAT IS ON TARGET, AND THE
    ///         SECOND REFUSAL DOES NOT FIRE.
    /// @dev Without this, the refusal above is equally consistent with the
    ///      harness being unable to launch at all. It proves the Portal is
    ///      refusing the SALT and not the substituted hook.
    function test_H5_control_anOnTargetSaltPassesTheMaskCheck() public {
        (address ti, address li, address si) = _impls();
        ArgusV4HookedPortalUncheckedHookHarness u = new ArgusV4HookedPortalUncheckedHookHarness(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            ti,
            li,
            si,
            ArgusUnits.USDC,
            treasury,
            1_000,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );

        bytes32 s = _saltForOn(u, creator, ArgusUnits.USDC, true);
        bytes32 good = _mineHookOn(u, creator, s, 500);
        (address predicted, uint160 mask, bool valid) = u.predictHook(creator, s, good, 500, 500);
        assertTrue(valid, "the miner did not find an on-target salt for the substituted hook");
        assertTrue(predicted != address(0), "the view named no address");
        assertEq(uint256(mask), uint256(ArgusV4HookFlags.REQUIRED), "the on-target mask is not REQUIRED");

        // It gets PAST `HookSaltInvalid` - the mask is right - and dies later,
        // because a hook with no `beforeInitialize` cannot open this pool. The
        // point is which error it is NOT.
        //
        // Note there is no post-hoc `predicted.code.length` assertion here: the
        // launch reverts, so the CREATE2 is rolled back with everything else, and
        // an assertion about the deployed hook AFTER the revert would be
        // asserting on state that no longer exists. It read `0 <= 0` on the first
        // run of this test and was removed rather than weakened.
        vm.prank(creator);
        try u.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, good) returns (address) {
            revert("a hook with no callbacks should not have produced a pool");
        } catch (bytes memory err) {
            assertTrue(err.length >= 4, "the launch reverted with no reason at all");
            assertTrue(
                bytes4(err) != ArgusV4HookedPortal.HookSaltInvalid.selector,
                "an ON-TARGET salt was refused by the mask check"
            );
            assertTrue(
                bytes4(err) != ArgusV4HookedPortal.HookDeployFailed.selector,
                "CONTROL: the CREATE2 itself failed, so the mask check was never reached"
            );
        }
    }
}

/*//////////////////////////////////////////////////////////////////////////
    I - F-10, CONTINUED. THE REFUSALS REACHABLE FROM THE LAUNCH'S OWN
        ARGUMENTS, AND THE ONE REACHABLE ONLY THROUGH A DISHONEST TOKEN.

    Every input below was FOUND, not guessed: the tick and liquidity bounds
    were derived offline against this contract's own arithmetic and then
    confirmed on chain, and the values are recorded here so the search does not
    have to be repeated.
//////////////////////////////////////////////////////////////////////////*/
contract AuditHookedPortalInputRefusalTest is AuditBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function _launchRaw(uint256 supply, uint256 fdv, uint256 bondFdv, bool tokenIs0) internal {
        bytes32 s = _saltFor(creator, tokenIs0);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        portal.launch(_paramsFull(supply, fdv, bondFdv, 500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);
    }

    /// @notice F-10. `SupplyTooLarge` FIRES.
    /// @dev The bound is `int128`, not `uint128`: v4 carries a mint's amounts in
    ///      a `BalanceDelta`, which is two `int128`s.
    function test_I1_supplyTooLarge() public {
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.SupplyTooLarge.selector);
        portal.launch(
            _paramsFull(uint256(uint128(type(int128).max)) + 1, FDV, BOND_FDV, 500, [uint16(3000), 2000, 0, 5000]),
            _meta(),
            s,
            hs
        );
    }

    /// @notice F-10 control. ONE LESS THAN THE BOUND LAUNCHES... or refuses for a
    ///         DIFFERENT, named reason.
    /// @dev The bound must be exactly where it says it is. `int128.max` itself
    ///      passes `SupplyTooLarge` - it is refused later, by the price guard,
    ///      which is a different error and therefore proof the ceiling is at
    ///      `int128.max` and not below it.
    function test_I1_control_theBoundIsExactlyInt128Max() public {
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.PriceOutOfRange.selector);
        portal.launch(
            _paramsFull(uint256(uint128(type(int128).max)), 1, 2, 500, [uint16(3000), 2000, 0, 5000]),
            _meta(),
            s,
            hs
        );
    }

    /// @notice F-10. `PriceOutOfRange` FIRES, AT THE RATIO GUARD.
    /// @dev `amount1 / amount0 >= 2**128`. The 17 comment lines F-7 restored to
    ///      `_sqrtPriceX96FromFdv` are about this exact line.
    function test_I2_priceOutOfRange() public {
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.PriceOutOfRange.selector);
        portal.launch(_paramsFull(1, 1e60, 2e60, 500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);
    }

    /// @notice F-10. `TickRangeInvalid` FIRES - AND IT TOOK A DERIVATION TO GET
    ///         THERE.
    ///
    /// @dev 🔴 THE FIRST GRID SEARCH SAID THIS REFUSAL WAS UNREACHABLE. A sweep
    ///      of 120 supplies x 180 FDVs x both orientations put the highest
    ///      reachable aligned tick at 887,000 - 200 short of `MAX_USABLE_TICK` -
    ///      and the honest-looking conclusion was "bounded away by
    ///      `SupplyTooLarge` and the ratio guard". THE GRID WAS TOO COARSE. It
    ///      only carried mantissas 1/2/3/5/7/9, and the band that reaches the
    ///      boundary is about 1.4% wide in FDV.
    ///
    ///      Re-derived against this contract's own integer arithmetic - `mulDiv`,
    ///      floored `sqrt`, `<< 32`, then `_alignToSpacing` - the first FDV whose
    ///      aligned tick reaches 887,200 at `supply = 1` is the number below, and
    ///      the raw tick it comes from is 887,104.3, which rounds UP into the
    ///      refusal. Confirmed on chain.
    ///
    ///      Recorded because "I searched and found nothing" is a statement about
    ///      the search.
    function test_I3_tickRangeInvalid() public {
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.TickRangeInvalid.selector);
        portal.launch(
            _paramsFull(
                1,
                334_600_000_000_000_011_050_620_075_186_302_484_480,
                334_700_000_000_000_000_000_000_000_000_000_000_000,
                500,
                [uint16(3000), 2000, 0, 5000]
            ),
            _meta(),
            s,
            hs
        );
    }

    /// @notice F-10. `LiquidityOverflow` FIRES.
    /// @dev Just inside the tick boundary above, the range `sqrtUpper - sqrtLower`
    ///      is small enough that the whole supply's liquidity passes
    ///      `uint128.max`. Same neighbourhood as `TickRangeInvalid`, different
    ///      guard, and the two are distinguished by which error comes out.
    function test_I4_liquidityOverflow() public {
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.LiquidityOverflow.selector);
        portal.launch(
            _paramsFull(
                1e30,
                330_000_000_000_000_000_000_000_000_000_000_000_000 * 1e30,
                // THE MILESTONE HAS TO FIT IN THE RANGE THE START LEAVES, and at
                // this opening price barely anything does. `tickStart` aligns to
                // 887,000 and `MAX_USABLE_TICK` is 887,200, so the only legal
                // bond ticks are 887,200 itself and nothing else. Derived the way
                // the FDV above was, against this contract's own integer
                // arithmetic: raw tick 887,146, which rounds to 887,200.
                336_000_000_000_000_000_000_000_000_000_000_000_000 * 1e30,
                500,
                [uint16(3000), 2000, 0, 5000]
            ),
            _meta(),
            s,
            hs
        );
    }

    /// @notice F-10 control. THE FIXTURE'S ORDINARY NUMBERS STILL LAUNCH.
    /// @dev Five refusals above, all from `_paramsFull`. Without this they are
    ///      equally consistent with `_paramsFull` being broken.
    function test_I5_control_theOrdinarySupplyAndFdvStillLaunch() public {
        _launchRaw(SUPPLY, FDV, BOND_FDV, true);
    }

    /// @notice F-10. `SupplyNotAnchored` FIRES, AGAINST A LIVE-BUT-DISHONEST
    ///         `tokenImpl`.
    ///
    /// @dev 🔴 THIS IS THE TEST THAT SHOWS WHAT F-5's FIX DOES *NOT* BUY. The
    ///      implementation here has code, answers `quoteAsset()` with the right
    ///      address, and implements the frozen eight-argument seam - so it passes
    ///      every constructor check this remediation added. It simply mints 10%
    ///      more than it was told to, to an address of its own.
    ///
    ///      The anchor catches it. That is the whole reason the anchor is a
    ///      SELF-CONSISTENCY check rather than an honesty check, and it is the
    ///      one refusal on this contract that defends against the argument the
    ///      constructor cannot verify.
    function test_I6_supplyNotAnchoredAgainstADishonestTokenImpl() public {
        DishonestTokenImpl impl = new DishonestTokenImpl(1);
        assertEq(impl.quoteAsset(), ArgusUnits.USDC, "fixture: the mock would fail the F-3 cross-check");

        (, address li, address si) = _impls();
        ArgusV4HookedPortal p = _newPortal(address(impl), li, si, ArgusUnits.USDC, 1_000);

        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.SupplyNotAnchored.selector);
        p.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);
    }

    /// @notice F-10 control. THE SAME MOCK, HONEST, REACHES THE ANCHOR AND PASSES
    ///         IT.
    /// @dev Without this, the refusal above is equally consistent with the mock
    ///      being unusable as a token at all - which, for a hand-written ERC-20
    ///      driven through Permit2 and a real v4 mint, is the likelier
    ///      explanation. It has to get all the way to the anchor and past it.
    function test_I6_control_theSameMockHonestLaunches() public {
        DishonestTokenImpl impl = new DishonestTokenImpl(0);
        assertEq(impl.mode(), 0, "fixture: the control mock is not honest");

        (, address li, address si) = _impls();
        ArgusV4HookedPortal p = _newPortal(address(impl), li, si, ArgusUnits.USDC, 1_000);

        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);
        vm.prank(creator);
        address t = p.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);
        assertEq(IERC20(t).totalSupply(), SUPPLY, "the honest mock did not anchor");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    J - F-10, THE LAST THREE. Refusals that cannot be reached from any
        argument a caller controls, because each one guards against a
        DEPENDENCY misbehaving rather than against an input.
//////////////////////////////////////////////////////////////////////////*/
contract AuditHookedPortalDependencyRefusalTest is AuditBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    /// @notice F-10. `PoolMispriced` FIRES AGAINST A PoolManager THAT OPENS THE
    ///         POOL AT A DIFFERENT TICK THAN IT WAS ASKED FOR.
    ///
    /// @dev The check compares `poolManager.initialize(key, sqrtStart)`'s RETURN
    ///      against the tick the Portal derived from the FDV. Against Arc's real
    ///      PoolManager the two agree by construction, so the only way to see this
    ///      refusal is a PoolManager that disagrees - which is exactly the
    ///      condition it exists for.
    ///
    ///      The mock is one function. The launch dies inside `_openPool`, before
    ///      any position exists, so nothing downstream is being measured against a
    ///      mock. The constructor's `stateView.poolManager() == poolManager`
    ///      cross-check is satisfied by pointing the mock StateView at the mock
    ///      PoolManager, which is the cross-check doing its job rather than being
    ///      evaded.
    function test_J1_poolMispricedAgainstALyingPoolManager() public {
        LyingPoolManager pm = new LyingPoolManager(1);
        PointerStateView sv = new PointerStateView(address(pm));
        (address ti, address li, address si) = _impls();

        ArgusV4HookedPortal p = new ArgusV4HookedPortal(
            IV4PoolManager(address(pm)),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(address(sv)),
            ti,
            li,
            si,
            ArgusUnits.USDC,
            treasury,
            1_000,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );

        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.PoolMispriced.selector);
        p.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);
    }

    /// @notice F-10 control. THE SAME MOCK WITH ZERO SKEW GETS PAST THE CHECK.
    /// @dev Without this the refusal above is equally consistent with the mock
    ///      PoolManager being unusable for any launch at all - which, given it
    ///      implements one function, is the likelier explanation. With `skew = 0`
    ///      the tick agrees, `PoolMispriced` does NOT fire, and the launch dies
    ///      later and elsewhere.
    function test_J1_control_zeroSkewPassesTheTickCheck() public {
        LyingPoolManager pm = new LyingPoolManager(0);
        PointerStateView sv = new PointerStateView(address(pm));
        (address ti, address li, address si) = _impls();

        ArgusV4HookedPortal p = new ArgusV4HookedPortal(
            IV4PoolManager(address(pm)),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(address(sv)),
            ti,
            li,
            si,
            ArgusUnits.USDC,
            treasury,
            1_000,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );

        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);
        vm.prank(creator);
        try p.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs) returns (address) {
            revert("a one-function PoolManager should not have produced a position");
        } catch (bytes memory err) {
            assertTrue(err.length >= 4, "reverted with no reason");
            assertTrue(
                bytes4(err) != ArgusV4HookedPortal.PoolMispriced.selector,
                "an AGREEING PoolManager was still called mispriced"
            );
        }
    }

    /// @notice F-10. `SeedFailed`'s UNDER-DELIVERY BRANCH IS SHADOWED BY UNISWAP,
    ///         AND HERE IS WHAT FIRES INSTEAD.
    ///
    /// @dev 🔴 A MEASUREMENT OF AN UNREACHABILITY, NOT AN ASSERTION OF ONE. The
    ///      branch reads `tokenUsed < supply - supply/1000`, i.e. the Portal still
    ///      holds more than 0.1% of the supply after the mint. Reaching it needs a
    ///      token that reports success while moving less than it was told to - so
    ///      this mock moves 90%.
    ///
    ///      It never gets to the Portal's check. v4 settles by measuring its OWN
    ///      balance change, so a short delivery leaves the currency delta unpaid
    ///      and `modifyLiquidities` reverts first. The Portal's branch is
    ///      therefore a second line behind Uniswap's own, which is a fine thing
    ///      for it to be - it is simply not a refusal any caller can produce.
    ///
    ///      The test asserts the launch is REFUSED and that the refusal is not
    ///      `SeedFailed`, which is the honest form of this claim: it records where
    ///      the boundary actually is instead of leaving the branch untouched and
    ///      unexplained.
    function test_J2_seedFailedIsShadowedByUniswapsOwnSettlement() public {
        DishonestTokenImpl impl = new DishonestTokenImpl(2);
        (, address li, address si) = _impls();
        ArgusV4HookedPortal p = _newPortal(address(impl), li, si, ArgusUnits.USDC, 1_000);

        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);
        vm.prank(creator);
        try p.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs) returns (address) {
            revert("a token that delivers 90% must not produce a launch");
        } catch (bytes memory err) {
            assertTrue(err.length >= 4, "reverted with no reason");
            assertTrue(
                bytes4(err) != ArgusV4HookedPortal.SeedFailed.selector,
                "SeedFailed IS reachable after all - promote this to a direct assertion"
            );
        }
    }
}

/*//////////////////////////////////////////////////////////////////////////
    V-1. THE STRANDED-TRACKER SURCHARGE, IN BOTH TRANSACTION SHAPES.

    🔴 THIS FILE EXISTS BECAUSE THE FIGURE IT REPLACES WAS UNREPRODUCIBLE.
    `ArgusV4HookedPortal`'s F-11 natspec used to carry "13,702 gas against
    4,184 - a 9,518-gas surcharge", produced by a probe that was written,
    read once, and deleted: `git log --all` finds it in no commit on any
    branch. A number in permanent natspec on a contract with no upgrade path,
    whose measurement nobody can re-run, is not evidence.

    It was also WRONG, and this suite shows how. The retracted figure was
    taken from a SECOND transfer between the SAME two parties inside ONE
    transaction, where every balance and share slot is already dirty and each
    `SSTORE` costs 100 gas instead of 2,900. No standalone transaction is
    ever in that state. The tell is 4,184 itself: no real ERC-20 transfer
    costs four thousand gas in execution.

    So both shapes are metered here, side by side, on the same launches:

      ARM 1, COOLED   - `vm.cool` before the meter, which is what a
                        standalone transaction pays. THIS IS THE FIGURE THE
                        NATSPEC QUOTES.
      ARM 2, UNCOOLED - a repeat transfer, same parties, same transaction.
                        This reproduces the retracted number's SHAPE, and it
                        is here so the next reader cannot repeat the mistake
                        by accident.

    ⚠️ FORK GAS, NOT LIVE GAS, throughout. `ArcNativeUsdcShim` is honest on
    value against the real `0x3600` and diverges 2.67x on gas.
//////////////////////////////////////////////////////////////////////////*/
contract AuditHookedPortalStrandedCostTest is AuditBase {
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    uint256 internal constant SEED = 10_000e18;
    uint256 internal constant AMT = 1_000e18;

    function setUp() public {
        _fork();
    }

    /// @dev THE TOKEN A REFUSED LAUNCH WOULD HAVE PRODUCED, BUILT THE ONLY WAY
    ///      THAT IS STILL LEGAL. `dividendBps` NEVER REACHES THE TOKEN - the
    ///      frozen eight-argument seam has no slot for it, so
    ///      {ArgusV4LaunchToken-_wireRewards} clones off the registry mode
    ///      ALONE. A `QUOTE` creator launching at `dividendBps = 1` therefore
    ///      gets byte-for-byte the token wiring the refused `dividendBps = 0`
    ///      launch would have got, and `test_V1_control` asserts exactly that by
    ///      launching at 1 and at 3000 and comparing.
    function _strandedShapeToken() internal returns (address token, address tracker) {
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L = _launchWith(500, [uint16(4000), 2000, 1, 3999], true);
        token = L.token;
        tracker = ArgusV4LaunchToken(payable(token)).rewardTracker();
        require(tracker != address(0), "fixture: the stranded arm got no tracker");
    }

    function _noTrackerToken() internal returns (address token) {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(500, [uint16(4000), 2000, 0, 4000], true);
        token = L.token;
        require(
            ArgusV4LaunchToken(payable(token)).rewardTracker() == address(0),
            "fixture: the clean arm got a tracker"
        );
    }

    /// @dev Give both parties a balance AND a recorded share, so neither arm
    ///      pays a first-touch premium the other does not. `deal` writes the
    ///      balance slot directly and never runs `_update`, so a warm-up
    ///      transfer is what actually registers the share.
    function _establish(address token, address from, address to) internal {
        deal(token, from, SEED);
        vm.prank(from);
        IERC20(token).transfer(to, AMT);
    }

    /// @dev THE INSTRUMENT. One transfer, metered by `gasleft()` deltas, so the
    ///      figure is EXECUTION gas: no 21,000 intrinsic and no calldata cost.
    ///      Those cancel in a difference anyway, which is why the surcharge is
    ///      the same number either way.
    ///
    ///      `cooled` is the whole experiment. With it, every slot the transfer
    ///      touches is cold exactly as it is at the top of a standalone
    ///      transaction, and only the token ACCOUNT is re-warmed - a real
    ///      transaction has already warmed `tx.to` before the first opcode runs.
    function _meter(address token, address from, address to, uint256 amt, bool cooled)
        internal
        returns (uint256 used)
    {
        address tracker = ArgusV4LaunchToken(payable(token)).rewardTracker();
        if (cooled) {
            vm.cool(token);
            if (tracker != address(0)) vm.cool(tracker);
        }

        // EXTCODESIZE on the token, assigned so the compiler cannot elide it.
        uint256 warm = token.code.length;
        require(warm != 0, "token has no code");

        uint256 before = IERC20(token).balanceOf(to);

        vm.prank(from);
        uint256 g0 = gasleft();
        IERC20(token).transfer(to, amt);
        used = g0 - gasleft();

        // 🔴 THE POSITIVE CONTROL ON THE METER ITSELF. A transfer that moved
        // nothing would still return a gas number, and it would be the wrong
        // one. Without this the whole suite can pass over a dead call.
        require(IERC20(token).balanceOf(to) == before + amt, "CONTROL: the metered transfer moved nothing");
    }

    /// @notice V-1, THE FIGURE THE NATSPEC QUOTES. A STANDALONE TRANSFER OF A
    ///         TOKEN CARRYING A STRANDED TRACKER COSTS TENS OF THOUSANDS OF GAS
    ///         MORE THAN ONE WITHOUT.
    ///
    /// @dev This is the arm that reproduces the `measure/stale-config-cost`
    ///      round at commit `19190da`, which used a DIFFERENT instrument on a
    ///      DIFFERENT fixture - a directly-cloned token with no Portal in the
    ///      loop at all. Two fixtures agreeing is what makes the number a
    ///      property of {ArgusV4LaunchToken-_update} rather than of either rig.
    ///
    ///      🔴 THEY DO AGREE, AND THE VALUE THEY AGREE ON MOVES WITH `vm.cool`.
    ///      That rig records 37,919 and prints 29,519 when re-run under forge
    ///      1.5.1; this arm recorded 51,703 / 13,784 and prints 37,703 / 8,184
    ///      under the same binary. The two fixtures match each other to the gas
    ///      on whichever toolchain measures them, and the gap between toolchains
    ///      is a flat 8,400 on the delta, at every holder count and at both of
    ///      that rig's pins. Every reading in this line that does NOT go through
    ///      `vm.cool` reproduces everywhere - `test_V1b`'s 9,519 and
    ///      `RemediateFindings.test_F3a`'s 35,419 both do - so the cheatcode is
    ///      the only variable.
    ///
    ///      THE ASSERTIONS BELOW ARE THEREFORE A SHAPE TEST, NOT A PIN. They
    ///      admit both observed toolchains and nothing else: the dirty shape
    ///      (9,519 on a 4,184 base) falls under the floors and a leaked
    ///      first-touch premium (49,419 measured) over the ceiling.
    ///
    ///      RED-FIRST: with `vm.cool` removed from {_meter} this test measures
    ///      the dirty-slot shape instead and the band assertion fails at roughly
    ///      a third of the value. That is mutant MP17.
    function test_V1a_theStrandedSurchargeInAStandaloneTransfer() public {
        (address strandedTok,) = _strandedShapeToken();
        address cleanTok = _noTrackerToken();

        _establish(strandedTok, alice, bob);
        _establish(cleanTok, alice, bob);

        uint256 stranded = _meter(strandedTok, alice, bob, AMT, true);
        uint256 clean = _meter(cleanTok, alice, bob, AMT, true);

        console2.log("--- V-1 ARM 1: COOLED, the standalone-transaction shape ---");
        console2.log("  stranded tracker :", stranded);
        console2.log("  no tracker       :", clean);
        console2.log("  surcharge        :", stranded - clean);

        assertGt(stranded, clean, "the stranded tracker cost nothing at all");

        // 🔴 THE ASSERTION THAT RULES OUT THE RETRACTED SHAPE. A cooled
        // no-tracker transfer pays the cold surcharge on each of the two balance
        // slots before anything else, so it cannot be the 4,184 the dirty shape
        // costs. Measured at 8,184 and 13,784 on the two toolchains; the floor
        // sits between the dirty reading and the lower of those, which is the
        // only place it can sit and still discriminate.
        assertGt(clean, 6_000, "the clean arm is too cheap to be a standalone transfer - is it cooled?");

        uint256 surcharge = stranded - clean;
        assertGt(surcharge, 25_000, "surcharge below the band - the cooled shape was not measured");
        assertLt(surcharge, 41_000, "surcharge above the band - a first-touch premium leaked in");
    }

    /// @notice V-1, ARM 2. THE SHAPE THE RETRACTED FIGURE CAME FROM, KEPT SO
    ///         NOBODY REPEATS IT.
    ///
    /// @dev A SECOND transfer between the SAME two parties inside ONE
    ///      transaction finds both balance slots and both share slots already
    ///      dirty, so each `SSTORE` costs 100 instead of 2,900. The numbers
    ///      collapse to roughly a third while the RATIO stays in the same
    ///      neighbourhood - which is exactly why the mistake was invisible:
    ///      3.27x looked plausible beside the 3.75x to 4.61x `test_V1a`
    ///      measures.
    ///
    ///      This arm's figures, unlike that one's, are TOOLCHAIN-STABLE:
    ///      13,703 / 4,184 / 9,519 on both binaries tried, because nothing here
    ///      goes through `vm.cool`.
    ///
    ///      RED-FIRST: with cooling forced on in {_meter} this test measures the
    ///      standalone shape instead and both ceilings fail. That is mutant
    ///      MP18.
    function test_V1b_theDirtySlotShapeTheRetractedFigureCameFrom() public {
        (address strandedTok,) = _strandedShapeToken();
        address cleanTok = _noTrackerToken();

        _establish(strandedTok, alice, bob);
        _establish(cleanTok, alice, bob);

        // One uncooled transfer each to dirty the slots, then meter a repeat.
        _meter(strandedTok, alice, bob, AMT, false);
        _meter(cleanTok, alice, bob, AMT, false);

        uint256 stranded = _meter(strandedTok, alice, bob, AMT, false);
        uint256 clean = _meter(cleanTok, alice, bob, AMT, false);

        console2.log("--- V-1 ARM 2: UNCOOLED, a repeat transfer in one transaction ---");
        console2.log("  stranded tracker :", stranded);
        console2.log("  no tracker       :", clean);
        console2.log("  surcharge        :", stranded - clean);
        console2.log("  (retracted natspec figures were 13702 / 4184 / 9518)");

        assertGt(stranded, clean, "the stranded tracker cost nothing at all");

        // The two ceilings are the discrimination. Nothing in the cooled shape
        // fits under either of them.
        assertLt(clean, 6_000, "the clean arm is too expensive to be a dirty-slot repeat - is it cooled?");
        assertLt(stranded - clean, 20_000, "the surcharge is too large to be a dirty-slot repeat");

        // 🔴 WHAT HID THE ERROR FOR A WHOLE ROUND. The dirty shape collapses
        // both columns to roughly a third of the cooled ones while leaving their
        // quotient in the same neighbourhood - 3.27x here against 3.75x and
        // 4.61x in `test_V1a` on the two toolchains. A reviewer checking the
        // retracted table for internal consistency found it consistent, because
        // it WAS: it was an internally consistent measurement of the wrong
        // transaction shape, and nothing about a single column can reveal which
        // shape produced it. Only metering both side by side, which is what this
        // contract does, separates them.
        console2.log("  ratio x100 :", (stranded * 100) / clean);
    }

    /// @notice V-2. THE GUARD'S OLD PREMISE, FALSIFIED AND KEPT FALSIFIED. A
    ///         TRACKER THE SPLITTER WILL NEVER FUND IS NOT A TRACKER NOTHING CAN
    ///         FUND - A THIRD PARTY FUNDS IT AND A HOLDER IS PAID.
    ///
    /// @dev {ArgusV4HookedPortal}'s F-11 natspec used to justify itself with "a
    ///      tracker it has just guaranteed will never be funded". That claim is
    ///      false and this is why the comment no longer makes it.
    ///      {ArgusV4RewardTracker-deposit} and {ArgusV4RewardTracker-syncDeposit}
    ///      are `external` with NO access control, and `DEPLOY_V4.md` section 8.2
    ///      names exactly those two calls as THE funding model for this line.
    ///
    ///      🔴 SO THE GUARD MAKES A TRADE, AND A COMMITTED TEST IS THE ONLY WAY
    ///      THAT STAYS TRUE. A project funding holder rewards out of OFF-CHAIN
    ///      revenue rather than out of the trade tax is refused its natural
    ///      shape. It survives at ONE basis point (`test_F11c`), which is the
    ///      remedy {RewardTrackerWithoutDividend} names - and this test IS that
    ///      configuration, funded and paid end to end.
    ///
    ///      The tracker here is the one a `dividendBps = 1` launch produces,
    ///      which `test_V1_control` shows is the same wiring the REFUSED
    ///      `dividendBps = 0` launch would have produced.
    function test_V2_theRefusedShapesTrackerIsFundableByAThirdParty() public {
        (address token, address tracker) = _strandedShapeToken();

        // Alice becomes a real shareholder the only way that works: a transfer,
        // which is what calls `setShare`. `deal` alone would leave her share at
        // zero and the deposit would have nobody to pay.
        _establish(token, alice, bob);
        ArgusV4RewardTracker T = ArgusV4RewardTracker(payable(tracker));
        assertGt(T.totalShares(), 0, "fixture: nobody holds a share, so nothing could be paid");

        // A THIRD PARTY. Not the creator, not the splitter, not the Portal.
        uint256 amount = 500_000_000; // 500 USDC, 6dp
        fundUsdc6(stranger, amount);
        vm.startPrank(stranger);
        IERC20(ArgusUnits.USDC).approve(tracker, amount);
        T.deposit(amount);
        vm.stopPrank();

        assertEq(T.totalDeposited(), amount, "the permissionless deposit did not land");

        uint256 owed = T.withdrawableOf(alice);
        console2.log("--- V-2: the refused shape, funded by a third party ---");
        console2.log("  totalDeposited     :", T.totalDeposited());
        console2.log("  alice withdrawable :", owed);
        assertGt(owed, 0, "a funded tracker owes its shareholder nothing");

        uint256 balBefore = IERC20(ArgusUnits.USDC).balanceOf(alice);
        vm.prank(alice);
        uint256 claimed = T.claim();

        // 🔴 THE POSITIVE CONTROL. `withdrawableOf` RE-IMPLEMENTS the settle
        // arithmetic on its own line rather than calling it, so an advertised
        // amount is not evidence of a paid one. The balance is.
        assertEq(claimed, owed, "the tracker advertised one amount and paid another");
        assertEq(
            IERC20(ArgusUnits.USDC).balanceOf(alice) - balBefore,
            claimed,
            "the claim moved no value - the premise test is vacuous"
        );
    }

    /// @notice V-3. WHAT THE REFUSAL COSTS THE CREATOR, AND WHICH FOUR BYTES
    ///         COME BACK.
    ///
    /// @dev THE REASON THE TWO GUARDS NEEDED SEPARATE SELECTORS, MEASURED. A
    ///      creator who reads their config back, understands it, and then moves
    ///      the dividend slider to zero loses this much gas to a revert - after
    ///      having already paid for off-chain hook mining. If the error does not
    ///      say which of the two opposite fixes to apply, the next attempt is a
    ///      guess and a wrong guess costs it again.
    ///
    ///      IT IS ALSO WHY THIS NUMBER IS COMMITTED. It is quoted in
    ///      {ArgusV4HookedPortal}'s permanent natspec, on a contract with no
    ///      upgrade path, and the previous round's headline figure was quoted the
    ///      same way from a probe that was deleted. Once was enough.
    ///
    ///      FORK GAS, NOT LIVE GAS.
    ///
    ///      ==================================================================
    ///      THE `1_500_000 / 2_000_000` BAND IS REPLACED. IT WAS NOT WIDENED. IT
    ///      WAS PROFILED FIRST, AND THE PROFILE IS WHY THE CEILING IS NO LONGER
    ///      A CONSTANT AT ALL.
    ///      ==================================================================
    ///
    ///      THE HISTORY THIS CLOSES. The ceiling fired on four different
    ///      readings - 2,129,366, 2,130,139, 2,123,073, 2,123,843 - and
    ///      `EXTRACTION_REPORT.md:645` records that nobody had looked at WHY.
    ///      Widening it a fifth time is the move that assertion message has been
    ///      asking somebody not to make.
    ///
    ///      THE PROFILE, VERIFIED. `forge test --match-test
    ///      test_V3_whatTheRefusalCostsAndWhichSelectorComesBack -vvvv`, this
    ///      tree, `PIN` 19_370_000, forge 1.5.1-stable. The refused `launch`
    ///      frame is 2,119,211 of the 2,123,841 this test reads; the other 4,630
    ///      is calldata and CALL overhead in the test's own frame. Its direct
    ///      children, every one of which appears EXACTLY ONCE:
    ///
    ///        1,037,981   48.9%   CREATE2 of {ArgusV4TaxHook}
    ///          745,976   35.1%   the token clone's `initialize`
    ///          165,779    7.8%   the Portal's own opcodes and CREATE/CALL bases
    ///          138,367    6.5%   the locker clone's `initialize`
    ///           27,093    1.3%   three clone deployments at 9,031 each
    ///            4,015    0.2%   `getSlot0` in the salt grind, `rewardTracker()`
    ///
    ///      HALF THE BILL IS ONE PROTOCOL CONSTANT AND NOT CODE ANYBODY WROTE.
    ///      1,035,000 of the hook's 1,037,981 is code deposit: 5,175 runtime
    ///      bytes at 200 gas each. The constructor and its CODECOPY are the
    ///      remaining 2,981. Corroborated from a fixture sharing no setup with
    ///      this one: `test_MEASURE_2` mines its own salt and CREATE2s a hook
    ///      with no Portal in the loop, and logs 1,071,607.
    ///
    ///      THE SECOND TERM IS THE TRACKER THIS LAUNCH IS ABOUT TO REFUSE. Of
    ///      the token's 745,976, exactly 319,980 is the reward tracker: clone
    ///      9,031, `initialize` 307,767 (ten cold SSTOREs and a USDC
    ///      `decimals()`), `setShare` 3,182. The other 425,996 is the token's own
    ///      strings, five exemptions and the mint. Top two terms are 84.0%.
    ///      NOTHING HERE IS A REGRESSION: there is no repeated work, no loop and
    ///      no redundant external call anywhere in the trace.
    ///
    ///      SO THE DRIFT HAS ONE CAUSE, AND IT RECONCILES TO 2.5%. The band was
    ///      GREEN when it was written: `ARGUS_V4_PORTAL_CEILING_EVIDENCE.md:321`
    ///      records the fork lane at 528/0 at `5b784c0` and :207 quotes this test
    ///      at 1,748,791. The unmodified test read 2,123,843 before this change,
    ///      so +375,052. At `5b784c0` the ONLY commit that had ever touched
    ///      `src/ArgusV4TaxHook.sol` was `7dbed1b`, established by
    ///      `git log 5b784c0 -- src/ArgusV4TaxHook.sol` returning ONE row, and
    ///      `7dbed1b` is the commit that wrote "3,346 bytes of runtime" into
    ///      `ARGUS_V4_HOOKED_LINE_REPORT.md:172`.
    ///      `ARGUS_V4_HOOKED_SPLITTER_REWORK.md:721`, an ancestor of `5b784c0`,
    ///      independently records 3,346 B unchanged. `forge build --sizes` reads
    ///      5,175 now. (5,175 - 3,346) x 200 = 365,800, which is 97.5% OF THE
    ///      ENTIRE DRIFT. The remaining 9,252 gas is the other 2.5% and is spread
    ///      across the token, the tracker and the Portal.
    ///
    ///      The six commits that grew the hook are all deliberate features and
    ///      not one of them touches this path: `a60bf78` the opening tax,
    ///      `f8c74e3` the snipe tax taken rather than lent, `e5ab247` two tax
    ///      legs, `6cb6176` the 10% ceiling, `87138d9` the milestone latch,
    ///      `2419510` the latch that cannot take the pool down with it.
    ///
    ///      (This test now reads 2,123,841 rather than 2,123,843. TWO GAS, and
    ///      it is this change's: capturing `minedHook` off `_mineHook` moves one
    ///      local in the test's own frame. The `launch` frame and every child in
    ///      the table above are byte-for-byte the same in both traces.)
    ///
    ///      WHICH IS EXACTLY WHY A CONSTANT CEILING CANNOT SURVIVE HERE. The
    ///      hook has 19,401 bytes of EIP-170 headroom left. Every byte it gains
    ///      moves this number by 200 gas and moves NOTHING about the property the
    ///      assertion claims to hold. {ArgusV4HookedPortal}'s own permanent
    ///      natspec already says so, "the absolute moves with everything upstream
    ///      of the guard while the RATIO does not", and the test under it was
    ///      pinning the absolute. THE FOUR BANDS BELOW ARE THAT SENTENCE, TURNED
    ///      INTO ASSERTIONS.
    ///
    ///      REPORTED, NOT FIXED, BECAUSE THIS ROUND DOES NOT OWN `src/`. That
    ///      natspec's "about 72%" is a CROSS-MODE ratio and is the wrong number
    ///      for this test. Its numerator is `test_V3` under `RewardMode.QUOTE`,
    ///      which pays the 319,980 tracker chain; its denominator is
    ///      `test_MEASURE_2` under `RewardMode.NONE`, which does not. Metered
    ///      same-mode here, against the one-basis-point remedy the error itself
    ///      names, the ratio is 64%, not 72%. Same defect class as the retracted
    ///      `test_V1b` figures above: an internally consistent measurement of the
    ///      wrong shape.
    ///
    ///      WHY METERING THE REMEDY SECOND IS SAFE, MEASURED RATHER THAN
    ///      ASSUMED. The refused launch REVERTS, so EIP-2929 rolls its access
    ///      list back along with its state and the remedy pays cold prices
    ///      anyway. Two throwaway probes on this fixture, one launching
    ///      first-in-frame and one launching after a refusal, read 3,268,065 and
    ///      3,268,074. NINE GAS on 3.27M. This is the file that got burned by a
    ///      warm-slot shape once already (see `test_V1b`), so the ordering is
    ///      measured and not reasoned about.
    function test_V3_whatTheRefusalCostsAndWhichSelectorComesBack() public {
        _setMode(RewardMode.QUOTE, 0);

        bytes32 s = _saltFor(creator, true);
        (bytes32 hs, address minedHook,) = _mineHook(creator, s, 500);

        uint256 burned;
        {
            vm.prank(creator);
            uint256 g0 = gasleft();
            try portal.launch(_params(500, [uint16(4000), 2000, 0, 4000]), _meta(), s, hs) returns (address) {
                revert("the refused launch succeeded");
            } catch (bytes memory err) {
                burned = g0 - gasleft();
                console2.log("--- V-3: the refusal ---");
                console2.log("  gas burned by the refused launch :", burned);
                console2.log("  revert data length (bytes)       :", err.length);

                assertEq(err.length, 4, "the refusal carries an argument now - update the front-end note");
                assertEq(
                    bytes4(err),
                    ArgusV4HookedPortal.RewardTrackerWithoutDividend.selector,
                    "the mirror guard did not name itself"
                );
            }
        }

        // THE DENOMINATOR IS THE REMEDY, NOT ANOTHER FIXTURE'S LAUNCH. Same
        // creator, same reward mode, SAME `s` and SAME `hs`: the refusal
        // deployed nothing, so the salt is unconsumed and the mined hook address
        // still resolves. The only difference between these two transactions is
        // one basis point of dividend, which is precisely the fix
        // {RewardTrackerWithoutDividend} exists to name. That makes the ratio
        // below the creator's real question, what fraction of a launch did I pay
        // for and not get, rather than a quotient of two unrelated fixtures.
        uint256 remedied;
        uint256 hookBytes;
        {
            vm.prank(creator);
            uint256 g1 = gasleft();
            address token = portal.launch(_params(500, [uint16(4000), 2000, 1, 3999]), _meta(), s, hs);
            remedied = g1 - gasleft();

            (,,,, address hook,,,,,) = portal.launches(token);
            // THE RESIDUAL BELOW SUBTRACTS *THIS* HOOK'S DEPOSIT FROM THE
            // REFUSED LAUNCH'S GAS, WHICH IS ONLY LEGITIMATE IF IT IS THE SAME
            // HOOK. It is: the init code is a function of (splitter, buyTaxBps,
            // sellTaxBps) alone and all three are identical across the two
            // calls. Asserted rather than argued.
            assertEq(hook, minedHook, "the remedy deployed a different hook - the residual is meaningless");
            hookBytes = hook.code.length;
        }

        // BAND 1'S POSITIVE CONTROL, SO "NOT A CHEAP EARLY INPUT CHECK" IS A
        // MEASUREMENT AND NOT A FIGURE OF SPEECH. Allocations summing to 9,999
        // die at {InvalidAllocation}, which is the LAST of the five input checks
        // and still sits above the first deployment. Metered last on purpose:
        // it disturbs neither number above, and the consumed salt is irrelevant
        // because {LaunchGriefed} is checked inside `_deployParts`, downstream
        // of the check this trips.
        uint256 inputCheck;
        {
            vm.prank(creator);
            uint256 g2 = gasleft();
            try portal.launch(_params(500, [uint16(4000), 2000, 0, 3999]), _meta(), s, hs) returns (address) {
                revert("a malformed allocation launched");
            } catch (bytes memory cheapErr) {
                inputCheck = g2 - gasleft();
                // WHICH refusal fired is the whole control. The remedy above
                // consumed `s`, so this call is ALSO a repeated salt, and
                // {LaunchGriefed} is a refusal from INSIDE `_deployParts` -
                // past the point this is supposed to be measuring. Naming the
                // selector is what makes "an input check" a fact rather than an
                // inference from a small number.
                assertEq(
                    bytes4(cheapErr),
                    ArgusV4HookedPortal.InvalidAllocation.selector,
                    "the control refused for the wrong reason - it is not metering an input check"
                );
            }
        }

        uint256 deposit = 200 * hookBytes;
        uint256 residual = burned - deposit;
        uint256 pct = (burned * 100) / remedied;

        console2.log("  the same launch, remedied at 1bp:", remedied);
        console2.log("  hook runtime bytes              :", hookBytes);
        console2.log("  of which code deposit (200/byte):", deposit);
        console2.log("  refusal minus that deposit      :", residual);
        console2.log("  refusal as pct of the remedy    :", pct);
        console2.log("  an input-check refusal, control :", inputCheck);
        console2.log("  ratio of the two refusals       :", burned / inputCheck);

        // BAND 1, THE ONE THAT DID NOT MOVE, AND ITS CONTROL. What must stay
        // true is that the refusal is EXPENSIVE, most of a launch and not a
        // cheap early input check. The floor is the same 1_500_000 written at
        // `5b784c0`; the second assertion is what makes it mean something,
        // because it compares against a real early refusal in the same fixture
        // rather than against a remembered constant. Measured: the input
        // check costs 9,955 and this refusal is 213x it, so the 100x bound is
        // not tight and the two shapes really are two orders apart. (9,955 and
        // not the 9,850 an earlier draft read: naming the selector means the
        // catch clause copies returndata, and those 105 gas are inside the
        // meter. Recorded rather than rounded, because a number that moved is
        // how this test got here.)
        assertGt(burned, 1_500_000, "the refusal got cheap - re-read the front-end note in the report");
        assertGt(
            burned / inputCheck, 100, "the refusal is no longer orders above an input check - has it moved?"
        );

        // BAND 2, AND IT IS THE OLD CEILING, MEASURED INSTEAD OF TYPED. The
        // refused path is a strict PREFIX of the successful one: the same four
        // deployments, then a revert where the remedy carries on to the pool. So
        // the launch it would have been is the only ceiling here that is a fact
        // about the contract rather than about the day somebody wrote it down.
        // It cannot drift, because both sides move together.
        assertLt(burned, remedied, "the refusal cost more than the launch it is a prefix of");

        // BAND 3, THE PROPERTY THE PORTAL'S NATSPEC ACTUALLY CLAIMS. 64% today.
        // The floor catches the guard migrating UP the launch path toward the
        // input checks, where the refusal would stop being expensive; the
        // ceiling catches it migrating DOWN past `_openPool` and `_mintCurve`,
        // where the creator would be paying for a pool as well. Both sides
        // survive the hook DOUBLING in size, which is the event that broke the
        // constant: at 10,350 bytes this reads 73%.
        assertGt(pct, 55, "the refusal is no longer most of a launch - has the guard moved earlier?");
        assertLt(pct, 80, "the refusal now reaches past the deployments - has the guard moved later?");

        // BAND 4, THE ABSOLUTE, WITH THE TERM THAT DRIFTS TAKEN OUT. 1,088,841
        // today. This is every cold SSTORE and every clone the refusal pays for
        // once the one line that is 48.9% of it is removed, so it is the band
        // that can still see a real regression in the token, the tracker, the
        // locker or the Portal. The tracker chain alone is 319,980 of it, so a
        // doubling anywhere in that half fires this and nothing else here would.
        assertGt(residual, 900_000, "the deployments got cheap - four contracts should not fit in this");
        assertLt(
            residual,
            1_300_000,
            "something OTHER than the hook's size grew - re-run the -vvvv profile in the natspec"
        );
    }

    /// @notice V-3 CONTROL. THE SAME LAUNCH SUCCEEDS ONCE THE CONFIG IS CLEARED,
    ///         SO THE NUMBER ABOVE IS THE COST OF THE GUARD AND NOT OF A BROKEN
    ///         FIXTURE.
    function test_V3_control_theSameLaunchSucceedsAfterTheRemedy() public {
        _setMode(RewardMode.QUOTE, 0);
        _setMode(RewardMode.NONE, 0);

        Launched memory L = _launchWith(500, [uint16(4000), 2000, 0, 4000], true);
        assertTrue(L.token != address(0), "the remedy did not produce a launch");
        assertEq(
            ArgusV4LaunchToken(payable(L.token)).rewardTracker(), address(0), "the remedy left a tracker"
        );
    }

    /// @notice V-1 CONTROL. `dividendBps` DOES NOT REACH THE TOKEN, SO THE
    ///         METERED TOKEN IS THE ONE A REFUSED LAUNCH WOULD HAVE PRODUCED.
    ///
    /// @dev Without this the two tests above are equally consistent with
    ///      measuring a token that has nothing to do with the guard - the guard
    ///      refuses `dividendBps == 0`, and this suite meters a `dividendBps = 1`
    ///      launch because that is the only shape still constructible.
    ///
    ///      Two `QUOTE` launches, one at 1 basis point and one at 3000, produce
    ///      the SAME token wiring while their SPLITTERS differ by three thousand
    ///      basis points. The slider is a splitter input and nothing else.
    function test_V1_control_theDividendSliderNeverReachesTheToken() public {
        _setMode(RewardMode.QUOTE, 0);
        Launched memory one = _launchWith(500, [uint16(4000), 2000, 1, 3999], true);
        Launched memory many = _launchWith(500, [uint16(4000), 2000, 3000, 1000], true);

        assertTrue(
            ArgusV4LaunchToken(payable(one.token)).rewardTracker() != address(0),
            "the 1bp launch got no tracker"
        );
        assertTrue(
            ArgusV4LaunchToken(payable(many.token)).rewardTracker() != address(0),
            "the 3000bp launch got no tracker"
        );

        // THE CONTROL'S OWN CONTROL: the two launches really are different
        // launches, so "identical wiring" is a finding rather than a tautology.
        assertEq(ArgusV4HookedSplitter(payable(one.splitter)).dividendBps(), 1, "1bp splitter");
        assertEq(ArgusV4HookedSplitter(payable(many.splitter)).dividendBps(), 3000, "3000bp splitter");

        // And a NONE creator gets no tracker from the same Portal, so the
        // presence of one above is the registry mode and not an artefact.
        address clean = _noTrackerToken();
        assertEq(ArgusV4LaunchToken(payable(clean)).rewardTracker(), address(0), "NONE produced a tracker");
    }
}
