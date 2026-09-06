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
import {ArgusV4HookFlags} from "../../src/ArgusV4TaxHook.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {console2} from "forge-std/console2.sol";
import {ArcV4, PoolKey} from "../utils/ArcV4.sol";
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

abstract contract AuditBase is HookedLineBase {
    /// @dev Build a Portal exactly as `_fork` does but with one parameter moved.
    ///      Returns a Portal whose ONLY difference from the shipped wiring is
    ///      the argument named, so anything that changes is caused by it.
    function _portalWith(uint16 treasuryBps_, address quoteAsset_)
        internal
        returns (ArgusV4HookedPortal p)
    {
        p = new ArgusV4HookedPortal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            address(new ArgusV4LaunchToken(address(trackerImpl), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfgReg)),
            address(new ArgusV4HookedLocker()),
            address(new ArgusV4HookedSplitter()),
            quoteAsset_,
            treasury,
            treasuryBps_
        );
    }

    /// @dev Mine a hook salt against an ARBITRARY Portal. `HookedLineBase._mineHook`
    ///      is hardcoded to `portal`; this is the same loop parameterised.
    function _mineHookOn(ArgusV4HookedPortal p, address who, bytes32 tokenSalt, uint16 taxBps)
        internal
        view
        returns (bytes32 hookSalt)
    {
        bytes32 initHash = p.hookInitCodeHash(p.predictSplitter(who, tokenSalt), taxBps);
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
        for (uint256 i; i < 8192; ++i) {
            address a = p.predictToken(who, bytes32(i), address(0xFFFF));
            if ((uint160(a) < uint160(quote)) == wantTokenIs0) return bytes32(i);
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

    /// @notice F-4. A SECOND LAUNCH ON THE SAME SALT DIES AT THE SPLITTER CLONE,
    ///         WITH OpenZeppelin's ERROR AND NOT THE PORTAL'S OWN.
    /// @dev The Portal declares `LaunchGriefed()` for a salt it cannot place.
    ///      That is not the error a caller gets.
    function test_F4_secondLaunchOnTheSameSaltRevertsAtTheSplitterNotTheGrind() public {
        _setMode(RewardMode.NONE, 0);
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);

        vm.prank(creator);
        portal.launch(_params(500, [uint16(3000), 2000, 3000, 2000]), _meta(), s, hs);

        // The SAME salt again. The token address is occupied, which is exactly
        // the condition `_grindSalt` exists to step over - but the splitter
        // clone is attempted FIRST and cannot move.
        vm.prank(creator);
        vm.expectRevert(Errors.FailedDeployment.selector);
        portal.launch(_params(500, [uint16(3000), 2000, 3000, 2000]), _meta(), s, hs);
    }

    /// @notice F-4, second half. THE GRIND LOOP NEVER ITERATES ON THE LAUNCH
    ///         PATH, so `MAX_SALT_TRIES` and `LaunchGriefed` are both inert.
    /// @dev Occupancy of the tries==0 token address implies a prior launch at
    ///      the same (creator, salt), which implies the splitter is already
    ///      deployed, which reverts first. Measured rather than argued: the
    ///      address `predictToken` returns after a launch is STILL the tries==0
    ///      address, i.e. the loop never advanced.
    function test_F4b_theGrindReturnsTheZeroethCandidateEvenAfterThatAddressIsTaken() public {
        _setMode(RewardMode.NONE, 0);
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);

        address zeroth = Clones.predictDeterministicAddress(
            portal.tokenImpl(), bytes32(uint256(keccak256(abi.encode(creator, s)))), address(portal)
        );
        assertEq(portal.predictToken(creator, s, address(0xFFFF)), zeroth, "the grind did not start at tries==0");

        vm.prank(creator);
        address t = portal.launch(_params(500, [uint16(3000), 2000, 3000, 2000]), _meta(), s, hs);
        assertEq(t, zeroth, "the launch did not take the tries==0 address");

        // Now that address HAS code. A caller asking again is moved to tries==1
        // by the view - but no launch can ever get there, per the test above.
        address next = portal.predictToken(creator, s, address(0xFFFF));
        assertTrue(next != zeroth, "CONTROL FAILED: the view cannot see the address is occupied");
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
        (, uint160 mask, bool valid) = portal.predictHook(creator, s, bad, 500);
        assertTrue(!valid, "fixture is not actually a bad salt");
        assertTrue(mask != ArgusV4HookFlags.REQUIRED, "fixture mask matches REQUIRED");

        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.HookDeployFailed.selector);
        portal.launch(_params(500, [uint16(3000), 2000, 3000, 2000]), _meta(), s, bad);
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
        portal.launch(_params(500, [uint16(3000), 2000, 3000, 2000]), _meta(), s, hs);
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

    /// @notice F-2. `treasuryBps = 0` IS LEGAL, PERMANENT AND SILENT.
    /// @dev Spec is a flat 10/90. Nothing in the constructor relates
    ///      `treasuryBps_` to 1000; only `> BPS` is refused.
    function test_F2_treasuryBpsZeroDeploysAndTheTreasuryIsPaidNothingForever() public {
        ArgusV4HookedPortal p = _portalWith(0, ArgusUnits.USDC);
        assertEq(p.treasuryBps(), 0, "0 was not accepted");

        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);
        vm.prank(creator);
        address t = p.launch(_params(500, [uint16(10000), 0, 0, 0]), _meta(), s, hs);

        Launched memory L = _readLaunch(p, t);
        _tradeBothWays(L);

        uint256 treasuryQuoteBefore = treasury.balance;
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        assertGt(IERC20(L.token).balanceOf(L.splitter), 0, "no token-leg revenue arrived");
        sp.distribute();

        assertEq(treasury.balance, treasuryQuoteBefore, "the treasury was paid despite treasuryBps == 0");
        assertEq(IERC20(L.token).balanceOf(treasury), 0, "the treasury was paid tokens despite treasuryBps == 0");
        assertGt(IERC20(L.token).balanceOf(creator), 0, "CONTROL: the creator was paid, so money did move");
    }

    /// @notice F-2, the other end. `treasuryBps = 10000` IS ALSO LEGAL.
    /// @dev The creator's whole four-way slider is then arithmetically dead:
    ///      `rest` is zero, so every bucket the creator chose receives nothing,
    ///      permanently, while `FeeConfigured` still advertises the slider.
    function test_F2b_treasuryBpsTenThousandDeploysAndTheCreatorSliderIsDead() public {
        ArgusV4HookedPortal p = _portalWith(10_000, ArgusUnits.USDC);
        assertEq(p.treasuryBps(), 10_000, "10000 was not accepted");

        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);
        vm.prank(creator);
        address t = p.launch(_params(500, [uint16(10000), 0, 0, 0]), _meta(), s, hs);

        Launched memory L = _readLaunch(p, t);
        _tradeBothWays(L);

        uint256 tokenIn = IERC20(L.token).balanceOf(L.splitter);
        assertGt(tokenIn, 0, "no token-leg revenue arrived");
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();

        assertEq(IERC20(L.token).balanceOf(treasury), tokenIn, "the treasury did not take the whole token leg");
        assertEq(IERC20(L.token).balanceOf(creator), 0, "the creator was paid despite a 100% treasury cut");
    }

    /// @notice F-3. THE `quoteAsset` IMMUTABLE IS UNVERIFIED AND A MISWIRING IS
    ///         COMPLETELY SILENT.
    /// @dev The FROZEN `ArgusV4Portal` uses the `ArgusUnits.USDC` CONSTANT at
    ///      every one of its five sites. This Portal turned that constant into a
    ///      constructor immutable checked only for non-zero, so a Portal pooling
    ///      against the wrong asset - at the wrong decimals, so at the wrong
    ///      price - deploys and launches with no error anywhere.
    function test_F3_aWrongQuoteAssetLaunchesCleanly() public {
        WrongQuote wq = new WrongQuote();
        ArgusV4HookedPortal p = _portalWith(1_000, address(wq));
        assertEq(p.quoteAsset(), address(wq), "the wrong quote was refused");

        bytes32 s = _saltForOn(p, creator, address(wq), true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);

        vm.prank(creator);
        address t = p.launch(_params(500, [uint16(3000), 2000, 3000, 2000]), _meta(), s, hs);

        // A COMPLETE, INTERNALLY CONSISTENT LAUNCH AGAINST THE WRONG ASSET.
        Launched memory L = _readLaunch(p, t);
        assertTrue(L.hook != address(0), "no hook");
        assertTrue(L.splitter != address(0), "no splitter");
        assertEq(ArgusV4HookedSplitter(payable(L.splitter)).quoteAsset(), address(wq), "splitter quote");
        assertEq(IERC20(t).totalSupply(), SUPPLY, "supply anchor still holds");

        // 🔴 AND THE OPENING TICK IS IDENTICAL TO THE CORRECT LAUNCH'S.
        //
        // THIS AUDIT'S OWN HYPOTHESIS WAS THAT THE PRICE WOULD BE WRONG BY 1e12
        // AND ITS OWN CONTROL REFUTED IT. `_sqrtPriceX96FromFdv` is a function of
        // `supply` and `startFdvUsdc6` ONLY - the quote asset's decimals never
        // enter it - so the tick a miswired Portal opens at is the SAME NUMBER.
        //
        // That makes the miswiring worse, not better: there is no on-chain
        // quantity that differs. The pool is priced at the same ratio against an
        // asset worth 1e12 times less per unit, and the only witness is which
        // address sits in the PoolKey.
        _setMode(RewardMode.NONE, 0);
        Launched memory good = _launch(500);
        assertEq(
            L.tickStart, good.tickStart, "the miswired launch did NOT price identically - re-derive this claim"
        );
        assertEq(portal.quoteAsset(), ArgusUnits.USDC, "fixture: the good Portal is not on USDC");
        assertTrue(
            p.quoteAsset() != portal.quoteAsset(),
            "CONTROL FAILED: the two Portals name the same quote asset"
        );

        // THE ONLY DIFFERENCE ON CHAIN. The two PoolIds differ, and they differ
        // because of the currency, not because of anything the Portal checked.
        assertTrue(
            p.poolIdFor(t, L.hook) != portal.poolIdFor(good.token, good.hook),
            "CONTROL FAILED: the two launches share a pool id"
        );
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

    /// @notice F-1. A CREATOR WHO NEVER WROTE A LAUNCH CONFIG CAN STILL BUY A
    ///         `dividendBps` THE LAUNCH WILL NEVER PAY, AND NOTHING SAYS SO.
    /// @dev The Portal validates only that the four shares sum to 10000. It
    ///      never relates `dividendBps` to whether the token it just deployed
    ///      actually has a reward tracker - and it CAN, because the splitter
    ///      reads exactly that, in this same transaction, one call later.
    ///
    ///      `FeeConfigured` then advertises the dividend share to every indexer
    ///      as permanent configuration of a token that pays holders nothing.
    function test_F1_dividendBpsWithNoLaunchConfigIsAcceptedAndSilentlyRerouted() public {
        // DELIBERATELY NO `_setMode`. This is the default state of every creator
        // who has not made a second, prior transaction to a second contract.
        (RewardMode m,) = cfgReg.configFor(creator);
        assertEq(uint256(m), uint256(RewardMode.NONE), "fixture: creator already has a config");

        // 30% of every fee, in both currencies, nominated for holders.
        Launched memory L = _launchWith(500, [uint16(4000), 2000, 3000, 1000], true);

        assertEq(ArgusV4LaunchToken(payable(L.token)).rewardTracker(), address(0), "a tracker exists");
        assertEq(ArgusV4HookedSplitter(payable(L.splitter)).rewardTracker(), address(0), "splitter has a tracker");
        assertEq(
            ArgusV4HookedSplitter(payable(L.splitter)).dividendBps(),
            3000,
            "the splitter still carries the advertised dividend share"
        );

        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 60_000_000, 0);
        s.swap(k, z, -int256(50_000_000), _limit(z));

        uint256 tokenIn = IERC20(L.token).balanceOf(L.splitter);
        assertGt(tokenIn, 0, "no token-leg revenue arrived");

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        uint256 creatorBefore = IERC20(L.token).balanceOf(creator);
        sp.distribute();

        // The dividend bucket paid NOBODY a dividend. It went to liquidity.
        uint256 rest = tokenIn - tokenIn / 10;
        assertEq(
            IERC20(L.token).balanceOf(creator) - creatorBefore,
            rest * 4000 / 10_000,
            "CONTROL: the creator bucket paid normally, so the split ran"
        );
        assertEq(
            ArgusV4LaunchToken(payable(L.token)).rewardTracker(),
            address(0),
            "the launch is permanently trackerless"
        );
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
            1_000
        );
    }

    /// @notice F-5. A `lockerImpl` WITH NO CODE PRODUCES A COMPLETE, GREEN
    ///         LAUNCH WHOSE ENTIRE LOCKED SUPPLY IS PERMANENTLY UNREACHABLE.
    /// @dev `Clones.clone` is documented by OpenZeppelin as not checking that
    ///      the implementation has code, and `initialize`/`bindPosition` both
    ///      return nothing - so an EIP-1167 proxy pointing at an empty address
    ///      DELEGATECALLs to nothing, which succeeds, and Solidity's only
    ///      extcodesize check is on the proxy, which does have code.
    ///
    ///      The Portal checks these three immutables for non-zero and nothing
    ///      else. `ArgusV4LaunchToken`'s own constructor DOES require its
    ///      registry to have code, so the pattern exists in this codebase and
    ///      was not applied here.
    function test_F5_aCodelessLockerImplLaunchesCleanlyAndStrandsEverything() public {
        _setMode(RewardMode.NONE, 0);
        address empty = address(0xDEADBEEF01);
        assertEq(empty.code.length, 0, "fixture address unexpectedly has code");

        ArgusV4HookedPortal p = _portalWithImpls(
            address(new ArgusV4LaunchToken(address(trackerImpl), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfgReg)),
            empty,
            address(new ArgusV4HookedSplitter())
        );

        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);

        vm.prank(creator);
        address t = p.launch(_params(500, [uint16(3000), 2000, 3000, 2000]), _meta(), s, hs);

        Launched memory L = _readLaunch(p, t);

        // THE LAUNCH SUCCEEDED. Every one of the Portal's own post-conditions
        // holds: the position exists, the locker owns it, the supply is anchored.
        assertEq(IERC20(t).totalSupply(), SUPPLY, "supply anchor");
        assertGt(L.positionId, 0, "no position");
        assertEq(p.positionManager().ownerOf(L.positionId), L.locker, "position not delivered to the locker");

        // AND THE LOCKER IS A PROXY TO NOTHING. It has code (the 45-byte ERC-1167
        // stub) so nothing the Portal does can see the difference, and every call
        // into it returns empty.
        assertGt(L.locker.code.length, 0, "the clone has no code at all");
        (bool ok, bytes memory ret) = L.locker.call(abi.encodeWithSignature("positionId()"));
        assertTrue(ok, "the call to the dead locker reverted");
        assertEq(ret.length, 0, "CONTROL: a live locker would have returned 32 bytes");
    }

    /// @notice F-5 control. THE SAME LAUNCH ON A REAL LOCKER IMPL ANSWERS.
    function test_F5_control_aRealLockerImplAnswersTheSameCall() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launch(500);
        (bool ok, bytes memory ret) = L.locker.call(abi.encodeWithSignature("positionId()"));
        assertTrue(ok, "the call reverted");
        assertEq(ret.length, 32, "a real locker did not return a word");
        assertEq(abi.decode(ret, (uint256)), L.positionId, "the real locker bound the wrong position");
    }

    /// @notice F-5, THIRD ROW OF THE MATRIX, MEASURED RATHER THAN REASONED.
    ///         A CODELESS `tokenImpl` IS THE ONE OF THE THREE THAT IS *LOUD*.
    /// @dev The clone accepts `initialize` silently like the others, but the
    ///      Portal then reads `IERC20(token).balanceOf(address(this))`, and a
    ///      call returning EMPTY returndata cannot be ABI-decoded as a uint256.
    ///      So this one reverts. The row is loud for a reason that has nothing
    ///      to do with a check the Portal makes - it is loud because it happens
    ///      to read a value back, and the locker and splitter never do.
    function test_F5c_aCodelessTokenImplIsTheOneThatDoesRevert() public {
        _setMode(RewardMode.NONE, 0);
        address empty = address(0xDEADBEEF03);
        ArgusV4HookedPortal p = _portalWithImpls(
            empty, address(new ArgusV4HookedLocker()), address(new ArgusV4HookedSplitter())
        );
        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);

        vm.prank(creator);
        vm.expectRevert();
        p.launch(_params(500, [uint16(3000), 2000, 3000, 2000]), _meta(), s, hs);
    }

    /// @notice F-5, second instance. A CODELESS `splitterImpl` ALSO LAUNCHES.
    /// @dev Every tax this token ever charges is then paid to a contract that
    ///      cannot distribute it, forever.
    function test_F5b_aCodelessSplitterImplLaunchesCleanly() public {
        _setMode(RewardMode.NONE, 0);
        address empty = address(0xDEADBEEF02);
        ArgusV4HookedPortal p = _portalWithImpls(
            address(new ArgusV4LaunchToken(address(trackerImpl), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfgReg)),
            address(new ArgusV4HookedLocker()),
            empty
        );
        bytes32 s = _saltForOn(p, creator, ArgusUnits.USDC, true);
        bytes32 hs = _mineHookOn(p, creator, s, 500);

        vm.prank(creator);
        address t = p.launch(_params(500, [uint16(3000), 2000, 3000, 2000]), _meta(), s, hs);
        Launched memory L = _readLaunch(p, t);

        assertEq(IERC20(t).totalSupply(), SUPPLY, "supply anchor");
        (bool ok, bytes memory ret) = L.splitter.call(abi.encodeWithSignature("treasuryBps()"));
        assertTrue(ok, "the call to the dead splitter reverted");
        assertEq(ret.length, 0, "CONTROL: a live splitter would have returned a word");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    E - THE REFUSALS THE PORTAL DOES MAKE, AT THEIR BOUNDARIES
//////////////////////////////////////////////////////////////////////////*/
contract AuditHookedPortalRefusalTest is AuditBase {
    function setUp() public {
        _fork();
    }

    function test_E1_taxCeilingIsExactlyNineHundred() public {
        _setMode(RewardMode.NONE, 0);
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 901);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.TaxTooHigh.selector);
        portal.launch(_params(901, [uint16(3000), 2000, 3000, 2000]), _meta(), s, hs);

        (bytes32 hs2,,) = _mineHook(creator, s, 900);
        vm.prank(creator);
        portal.launch(_params(900, [uint16(3000), 2000, 3000, 2000]), _meta(), s, hs2);
    }

    function test_E2_zeroTaxIsLegalAndMeansNoTax() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(0, [uint16(3000), 2000, 3000, 2000], true);
        assertEq(portal.totalFeeBpsOf(L.token), 100, "a zero-tax launch does not total the 1% LP fee alone");
    }

    function test_E3_allocationMustSumToExactlyTenThousand() public {
        _setMode(RewardMode.NONE, 0);
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.InvalidAllocation.selector);
        portal.launch(_params(500, [uint16(3000), 2000, 3000, 1999]), _meta(), s, hs);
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
        bytes32 initHash = portal.hookInitCodeHash(portal.predictSplitter(who, tokenSalt), taxBps);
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

    /// @notice G2. THE PORTAL EMBEDS THE WHOLE HOOK AND IS AT 86% OF EIP-170.
    /// @dev `_hookInitCode` splices `type(ArgusV4TaxHook).creationCode` into the
    ///      Portal's own runtime, so every byte added to the hook is a byte added
    ///      to the Portal - and the hook can never be fixed in place, so a v2
    ///      hook is a v2 Portal that has to fit in what is left.
    function test_G2_thePortalIsCloseToTheContractSizeLimit() public view {
        uint256 portalSize = address(portal).code.length;
        console2.log("portal runtime bytes", portalSize);
        console2.log("EIP-170 headroom   ", 24_576 - portalSize);
        assertLt(portalSize, 24_576, "the Portal already exceeds EIP-170");
        assertGt(portalSize, 20_000, "CONTROL: the size probe is not reading the Portal");
    }
}
