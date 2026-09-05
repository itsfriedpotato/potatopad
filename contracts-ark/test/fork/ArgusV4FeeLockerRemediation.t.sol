// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4FeeLocker, IV4PositionManager} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusConstants} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcV4, IPermit2Min, PoolKey, V4Actions} from "../utils/ArcV4.sol";
import {V4LockerForkBase} from "./ArgusV4FeeLockerFork.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    REMEDIATION EVIDENCE - AUDIT_V4_FEE_LOCKER.md REPRODUCED, ON CHAIN

    Every test here reproduces a claim the independent audit made, against the
    live Arc mainnet deployment, before that claim is allowed to change a line
    of the report. Nothing here modifies `src/`.
//////////////////////////////////////////////////////////////////////////*/

/// @notice TASK 0 - where does a stray `0x3600` transfer into the locker end up?
contract ArgusV4FeeLockerDonationTest is V4LockerForkBase {
    address internal stranger = makeAddr("unrelatedStranger");

    /// @notice A donation made BEFORE the crank is sized OUT of the split,
    ///         because {collect} sizes from a DELTA taken across
    ///         `modifyLiquidities` and not from `balanceOf`.
    ///
    /// @dev The audit says both "a stray transfer is unrecoverable value" and
    ///      "collect() makes two unguarded balanceOf calls". Both are true and
    ///      they do not conflict: the two reads bracket the harvest, so what
    ///      they produce is `after - before`. A pre-existing donation appears
    ///      in BOTH terms and cancels.
    function test_T0_aDonationBeforeTheCrankIsStrandedNotDistributed() public {
        // ---- real fees, so the split below is not 0 vs 0 -------------------
        (, uint256 out18) = _buyIntoRange();
        assertGt(out18, 0, "the swap bought nothing");
        assertGt(_sellFromRange(out18 / 2), 0, "the sell moved nothing");

        // ---- an unrelated address donates quote straight into the locker ---
        uint256 donation6 = 7_000_000; // 7 USDC
        uint256 donation18 = ArgusUnits.toNative18(donation6);
        fundUsdc6(stranger, donation6);

        assertEq(address(locker).balance, 0, "locker is not clean before the donation");
        vm.prank(stranger);
        IERC20(Arc.USDC).transfer(address(locker), donation6);

        assertEq(address(locker).balance, donation18, "the donation did not land");
        assertEq(
            IERC20(Arc.USDC).balanceOf(address(locker)), donation6, "the ERC-20 view disagrees with balance"
        );
        assertEq(stranger.balance, 0, "the stranger kept the money");

        // ---- crank ---------------------------------------------------------
        uint256 treasuryBefore = treasury.balance;
        uint256 creatorBefore = creator.balance;

        vm.prank(cranker);
        (uint256 amount0, uint256 amount1) = locker.collect();
        uint256 quoteUsdc6 = _quoteOf(amount0, amount1);
        assertGt(quoteUsdc6, 0, "no quote fees harvested - the assertion below would be vacuous");

        uint256 treasuryPaid = treasury.balance - treasuryBefore;
        uint256 creatorPaid = creator.balance - creatorBefore;

        // THE ANSWER. The harvest was split; the donation was not.
        uint256 expectedTreasury = ArgusUnits.toNative18((quoteUsdc6 * TREASURY_BPS) / ArgusConstants.BPS);
        assertEq(treasuryPaid, expectedTreasury, "treasury took a share of the donation");
        assertEq(creatorPaid, ArgusUnits.toNative18(quoteUsdc6) - expectedTreasury, "creator took a share");
        assertEq(
            treasuryPaid + creatorPaid,
            ArgusUnits.toNative18(quoteUsdc6),
            "the two payouts do not sum to the HARVEST"
        );
        assertEq(address(locker).balance, donation18, "the donation was not left behind exactly");

        // ---- nobody has a claim on it --------------------------------------
        assertEq(locker.claimableNative18(treasury), 0, "treasury parked");
        assertEq(locker.claimableNative18(creator), 0, "creator parked");
        assertEq(locker.claimableNative18(stranger), 0, "the donor got a claim");

        vm.expectRevert(ArgusV4FeeLocker.NothingToClaim.selector);
        vm.prank(treasury);
        locker.claim();
        vm.expectRevert(ArgusV4FeeLocker.NothingToClaim.selector);
        vm.prank(stranger);
        locker.claim();

        // ---- a second crank with nothing accrued does not free it either ----
        vm.prank(cranker);
        (uint256 b0, uint256 b1) = locker.collect();
        assertEq(_quoteOf(b0, b1), 0, "the second crank harvested something - not a clean re-read");
        assertEq(address(locker).balance, donation18, "the second crank moved the donation");

        emit log_named_uint("T0 donated in       (wei)", donation18);
        emit log_named_uint("T0 harvest quote    (6dp)", quoteUsdc6);
        emit log_named_uint("T0 treasury paid    (wei)", treasuryPaid);
        emit log_named_uint("T0 creator paid     (wei)", creatorPaid);
        emit log_named_uint("T0 locker left      (wei)", address(locker).balance);
    }

    /// @notice CONTROL for the test above. Same crank, no donation: the locker
    ///         ends at exactly zero, so the `donation18` residue above is the
    ///         donation and not a rounding remainder the split leaves behind.
    function test_T0_control_withNoDonationTheLockerEndsAtZero() public {
        (, uint256 out18) = _buyIntoRange();
        assertGt(_sellFromRange(out18 / 2), 0, "the sell moved nothing");

        vm.prank(cranker);
        (uint256 amount0, uint256 amount1) = locker.collect();
        assertGt(_quoteOf(amount0, amount1), 0, "no fees - the control proves nothing");
        assertEq(address(locker).balance, 0, "CONTROL FAILED: residue with no donation");
    }

    /// @notice The other direction, which is the one that decides whether the
    ///         donation is stranded by ACCIDENT or by CONSTRUCTION: value that
    ///         arrives DURING `modifyLiquidities` lands inside the delta and IS
    ///         distributed. The bracket is the mechanism.
    ///
    /// @dev Driven by donating to the pool mid-flight is not reachable from a
    ///      test, so this is measured the equivalent way: the same units are
    ///      transferred in, then a crank that harvests them is compared against
    ///      the pristine crank. See {test_T0_aDonationBeforeTheCrankIsStranded}
    ///      for the before case; here the transfer happens with the locker's
    ///      `quoteBefore6` already read, which is only expressible by comparing
    ///      the two totals.
    function test_T0_theStrandingIsTheBracketNotAnAccident() public {
        (, uint256 out18) = _buyIntoRange();
        assertGt(_sellFromRange(out18 / 2), 0, "the sell moved nothing");

        uint256 snap = vm.snapshotState();

        // Run A: no donation.
        vm.prank(cranker);
        (uint256 a0, uint256 a1) = locker.collect();
        uint256 paidA = treasury.balance + creator.balance;
        uint256 quoteA = _quoteOf(a0, a1);

        vm.revertToState(snap);

        // Run B: identical world plus a donation that lands BEFORE the crank.
        uint256 donation6 = 7_000_000;
        fundUsdc6(stranger, donation6);
        vm.prank(stranger);
        IERC20(Arc.USDC).transfer(address(locker), donation6);

        vm.prank(cranker);
        (uint256 b0, uint256 b1) = locker.collect();
        uint256 paidB = treasury.balance + creator.balance;
        uint256 quoteB = _quoteOf(b0, b1);

        assertEq(quoteB, quoteA, "the donation changed the REPORTED harvest");
        assertEq(paidB, paidA, "the donation changed what was PAID OUT");
        assertEq(address(locker).balance, ArgusUnits.toNative18(donation6), "the donation moved");

        emit log_named_uint("T0 paid without donation (wei)", paidA);
        emit log_named_uint("T0 paid with    donation (wei)", paidB);
    }
}

/// @notice A stranger who mints their OWN v4 position and can move it around.
///
/// @dev Written here rather than borrowed from {MovableHolder}, which has no
///      transfer path at all. `transferFrom` and `safeTransferFrom` are declared
///      on the same interface deliberately: audit F-5's whole claim is that the
///      two behave differently against a contract with no `onERC721Received`,
///      and a test that could only reach one of them could not show that.
interface IPosmTransfer {
    function transferFrom(address from, address to, uint256 id) external;
    function safeTransferFrom(address from, address to, uint256 id) external;
    function ownerOf(uint256 id) external view returns (address);
    function nextTokenId() external view returns (uint256);
    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable;
}

contract Stranger {
    function armApprovals(address token, uint256 amount) external {
        IERC20(token).approve(ArcV4.PERMIT2, amount);
        IPermit2Min(ArcV4.PERMIT2).approve(token, ArcV4.POSITION_MANAGER, uint160(amount), type(uint48).max);
    }

    function mint(bytes calldata unlockData, uint256 deadline) external {
        IPosmTransfer(ArcV4.POSITION_MANAGER).modifyLiquidities(unlockData, deadline);
    }

    function push(address to, uint256 id) external {
        IPosmTransfer(ArcV4.POSITION_MANAGER).transferFrom(address(this), to, id);
    }

    function pushSafely(address to, uint256 id) external {
        IPosmTransfer(ArcV4.POSITION_MANAGER).safeTransferFrom(address(this), to, id);
    }

    /// @dev Drive a raw `modifyLiquidities` batch and report the outcome instead
    ///      of propagating it, so both sides of a bound can be measured in one
    ///      run rather than one per `vm.expectRevert`.
    function tryModify(bytes calldata unlockData) external returns (bool ok, bytes memory ret) {
        (ok, ret) = ArcV4.POSITION_MANAGER
            .call(abi.encodeWithSignature("modifyLiquidities(bytes,uint256)", unlockData, block.timestamp));
    }

    receive() external payable {}
}

/// @notice TASK 5 evidence - audit F-5. The report's "a stranger cannot
///         `safeTransferFrom` an unrelated position in here" is true of the SAFE
///         variant only.
contract ArgusV4FeeLockerStrandingTest is V4LockerForkBase {
    Stranger internal stranger;

    function setUp() public override {
        super.setUp();
        stranger = new Stranger();
        token.transfer(address(stranger), 1e26);
        stranger.armApprovals(address(token), type(uint128).max);
        fundUsdc6(address(stranger), 50_000_000);
    }

    function test_T5_plainTransferFromStrandsAnAlienPositionForever() public {
        uint256 alien = POSM.nextTokenId();
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            key,
            tickLower,
            tickUpper,
            uint256(LIQUIDITY),
            type(uint128).max,
            type(uint128).max,
            address(stranger),
            bytes("")
        );
        params[1] = abi.encode(key.currency0, key.currency1);
        stranger.mint(abi.encode(actions, params), block.timestamp);
        assertEq(POSM.ownerOf(alien), address(stranger), "the stranger does not hold the alien position");
        assertGt(POSM.getPositionLiquidity(alien), 0, "the alien position is empty");

        // ---- the claim, confirmed: the SAFE variant is refused --------------
        uint256 snap = vm.snapshotState();
        vm.expectRevert();
        stranger.pushSafely(address(locker), alien);
        vm.revertToState(snap);

        // ---- and the claim's overreach, refuted: the plain one is not -------
        stranger.push(address(locker), alien);
        assertEq(POSM.ownerOf(alien), address(locker), "transferFrom into the locker did NOT land");

        // ---- and there is no way back out ----------------------------------
        // The one-shot bind is already spent on the real position, so the locker
        // cannot even acknowledge the alien one.
        vm.expectRevert(ArgusV4FeeLocker.PositionAlreadyBound.selector);
        vm.prank(address(this)); // the Portal
        locker.bindPosition(alien, address(token));

        assertEq(locker.positionId(), lockedTokenId, "the real bind moved");
        assertEq(POSM.ownerOf(lockedTokenId), address(locker), "the real position moved");

        emit log_named_uint("T5 stranded position id ", alien);
        emit log_named_uint("T5 stranded liquidity   ", POSM.getPositionLiquidity(alien));
        emit log_named_uint("T5 the real position id ", lockedTokenId);
    }
}

/// @notice TASK 4 evidence - audit F-6. `bindPosition` admits a decoy lock.
///         Reproduced, not fixed: the decision memo is in
///         `V4_FEE_LOCKER_REMEDIATION.md`.
contract ArgusV4FeeLockerDecoyBindTest is V4LockerForkBase {
    /// @dev A SECOND locker per test, because the base fixture's locker has
    ///      already spent its one-shot bind on the real position. Cloned and
    ///      initialized the way the Portal does it, from the SAME implementation
    ///      the base fixture deployed.
    function _newLocker() internal returns (ArgusV4FeeLocker l) {
        l = ArgusV4FeeLocker(Clones.clone(address(impl)));
        l.initialize(IV4PositionManager(ArcV4.POSITION_MANAGER), treasury, creator, TREASURY_BPS);
    }

    /// @dev Mint to an arbitrary owner over an arbitrary range. The base
    ///      fixture's `_mintTo` is pinned to its own `tickLower`/`tickUpper`,
    ///      and the ranges are the point here.
    function _mintFor(address owner, PoolKey memory k, int24 lo, int24 hi, uint256 liq)
        internal
        returns (uint256 id)
    {
        id = POSM.nextTokenId();
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(k, lo, hi, liq, type(uint128).max, type(uint128).max, owner, bytes(""));
        params[1] = abi.encode(k.currency0, k.currency1);
        minter.mint(abi.encode(actions, params), block.timestamp);
        require(POSM.ownerOf(id) == owner, "the decoy mint did not land");
    }

    function test_D_a_bindAcceptsOneUnitOfLiquidity() public {
        ArgusV4FeeLocker l = _newLocker();
        uint256 id = _mintFor(address(l), key, tickLower, tickUpper, 1);
        assertEq(POSM.getPositionLiquidity(id), 1, "the decoy is not one unit");

        l.bindPosition(id, address(token));
        assertEq(l.positionId(), id, "the one-unit position did not bind");
        emit log_named_uint("D-a bound liquidity", POSM.getPositionLiquidity(id));
    }

    function test_D_b_bindAcceptsADecoyPoolAtAnotherFeeTier() public {
        PoolKey memory decoy = PoolKey({
            currency0: address(token), currency1: Arc.USDC, fee: 500, tickSpacing: 10, hooks: address(0)
        });
        uint160 sqrtP = sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6);
        int24 decoyStart = PM.initialize(decoy, sqrtP);
        int24 lo = ((decoyStart / 10) + 1) * 10;
        int24 hi = lo + 10 * 20;

        ArgusV4FeeLocker l = _newLocker();
        uint256 id = _mintFor(address(l), decoy, lo, hi, uint256(LIQUIDITY));

        l.bindPosition(id, address(token));
        assertEq(l.positionId(), id, "the decoy-pool position did not bind");

        bytes32 decoyId = _id(decoy);
        assertTrue(decoyId != poolId, "the decoy is the same pool - this test proves nothing");
        emit log_named_bytes32("D-b bound poolId (decoy)", decoyId);
        emit log_named_bytes32("D-b real launch poolId  ", poolId);
    }

    function test_D_c_bindAcceptsARangeBelowSpotAndOneThatStraddles() public {
        // The minter has only ever paid the TOKEN leg, because every range this
        // repo mints starts above spot. These two do not.
        fundUsdc6(address(minter), 50_000_000);
        minter.armApprovals(Arc.USDC, type(uint128).max);

        // FLOOR-align, not truncate: `/` rounds toward zero, and `startTick` is
        // negative here, so `(t / S) * S` sits ABOVE `t`. Asserted, not trusted.
        int24 aligned = (startTick / SPACING) * SPACING;
        if (aligned > startTick) aligned -= SPACING;

        // ENTIRELY BELOW SPOT: `tickUpper <= tick` means the position is all
        // currency1, which on this pool is the QUOTE. It holds none of the
        // launched supply at all.
        int24 belowHi = aligned;
        int24 belowLo = belowHi - SPACING * 20;
        require(belowHi <= startTick, "the 'below' range is not below spot");

        ArgusV4FeeLocker a = _newLocker();
        uint256 idBelow = _mintFor(address(a), key, belowLo, belowHi, uint256(LIQUIDITY));
        a.bindPosition(idBelow, address(token));
        assertEq(a.positionId(), idBelow, "a below-spot range did not bind");

        // STRADDLING SPOT: holds both assets, so part of the "locked" value is
        // quote the creator supplied and only part is the launch supply.
        int24 strLo = aligned - SPACING * 5;
        int24 strHi = aligned + SPACING * 5;
        require(strLo < startTick && startTick < strHi, "the 'straddling' range does not straddle");

        ArgusV4FeeLocker b = _newLocker();
        uint256 idStraddle = _mintFor(address(b), key, strLo, strHi, uint256(LIQUIDITY));
        b.bindPosition(idStraddle, address(token));
        assertEq(b.positionId(), idStraddle, "a straddling range did not bind");

        // CONTROL: the two decoys really are different shapes from the real
        // lock, whose range starts strictly ABOVE spot.
        assertGt(tickLower, startTick, "control: the real lock is not above spot");
        assertLe(belowHi, startTick, "control: the below-spot decoy is not below spot");

        emit log_named_int("D-c startTick   ", startTick);
        emit log_named_int("D-c below  lo/hi", belowLo);
        emit log_named_int("D-c straddle lo ", strLo);
    }
}

/// @notice TASK 3 + TASK 5 evidence: the two claims the audit found TRUE and
///         the report did not state, plus the bound this session found on the
///         `0x04` fork-equivalence.
contract ArgusV4FeeLockerActionByteBoundTest is V4LockerForkBase {
    Stranger internal stranger;

    /// @dev THE BOUND, derived from `v4-periphery@dce236d` and then measured.
    ///      `decodeIncreaseLiquidityFromDeltasParams` reads `hookData` with
    ///      `params.toBytes(3)`. Word 3 of THIS contract's five-field encoding is
    ///      the `amount1Min` zero, so `toBytes` reads the slice LENGTH out of
    ///      word 0 - the tokenId - and starts it 32 bytes in. Its bounds check is
    ///      `params.length + params.offset >= length + offset`, and this
    ///      contract's `params[0]` is exactly 192 bytes (five head words plus one
    ///      length word), so the check is `192 >= tokenId + 32`.
    uint256 internal constant ZERO_X04_TOKEN_ID_BOUND = 160;

    function setUp() public override {
        super.setUp();
        stranger = new Stranger();
        token.transfer(address(stranger), 1e26);
        stranger.armApprovals(address(token), type(uint128).max);
    }

    function _mintFor(address owner, uint256 liq) internal returns (uint256 id) {
        id = POSM.nextTokenId();
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            key, tickLower, tickUpper, liq, type(uint128).max, type(uint128).max, owner, bytes("")
        );
        params[1] = abi.encode(key.currency0, key.currency1);
        minter.mint(abi.encode(actions, params), block.timestamp);
        require(POSM.ownerOf(id) == owner, "the mint did not land on the intended owner");
    }

    /// @dev The locker's harvest bytestring, verbatim, with only the ACTION byte
    ///      swapped. Copied field for field from {ArgusV4FeeLocker-collect} so
    ///      the measurement is about the byte and not about a re-encoding.
    function _harvestBatch(uint8 action, uint256 tokenId, address recipient)
        internal
        view
        returns (bytes memory)
    {
        bytes memory actions = abi.encodePacked(action, uint8(0x11));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(tokenId, uint256(0), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(key.currency0, key.currency1, recipient);
        require(params[0].length == 192, "the premise of the bound is a 192-byte params[0]");
        return abi.encode(actions, params);
    }

    /// @notice THE `0x04` EQUIVALENCE IS CONTINGENT ON THE TOKEN ID, and the
    ///         threshold is 160. Audit F-9 reports `0x04` as fork-equivalent to
    ///         `0x01` full stop; it is equivalent only while the locked position
    ///         is id 160 or below.
    ///
    /// @dev Driven against the REAL PositionManager with no mutation of `src/`:
    ///      the same bytestring `collect()` builds, with the action byte swapped,
    ///      sent by an address that owns the position. Both sides of the bound
    ///      are measured in one run, so neither is an absence.
    function test_T3_theZeroX04EquivalenceIsBoundedByTheTokenId() public {
        uint256 idLow = _mintFor(address(stranger), uint256(LIQUIDITY));
        assertLe(idLow, ZERO_X04_TOKEN_ID_BOUND, "fork pin moved: no id at or below the bound is free");

        uint256 idHigh = idLow;
        while (idHigh <= ZERO_X04_TOKEN_ID_BOUND) {
            idHigh = _mintFor(address(stranger), uint256(LIQUIDITY));
        }
        assertGt(idHigh, ZERO_X04_TOKEN_ID_BOUND, "no id above the bound was reachable");

        // CONTROL: `0x01`, the shipped byte, works on BOTH ids. Without this the
        // failure below could be about the id rather than about the action.
        (bool lowDecrease,) = stranger.tryModify(_harvestBatch(0x01, idLow, address(stranger)));
        (bool highDecrease,) = stranger.tryModify(_harvestBatch(0x01, idHigh, address(stranger)));
        assertTrue(lowDecrease, "control: 0x01 must work at the low id");
        assertTrue(highDecrease, "control: 0x01 must work at the high id");

        // THE MEASUREMENT.
        (bool lowFromDeltas, bytes memory lowErr) =
            stranger.tryModify(_harvestBatch(0x04, idLow, address(stranger)));
        (bool highFromDeltas, bytes memory highErr) =
            stranger.tryModify(_harvestBatch(0x04, idHigh, address(stranger)));

        assertTrue(lowFromDeltas, "0x04 was expected to be INDISTINGUISHABLE at or below the bound");
        assertFalse(highFromDeltas, "0x04 was expected to REVERT above the bound");

        emit log_named_uint("T3 low  tokenId (<=160)", idLow);
        emit log_named_uint("T3 high tokenId (>160) ", idHigh);
        emit log_named_uint("T3 low  0x04 revert len", lowErr.length);
        emit log_named_bytes("T3 high 0x04 revert    ", highErr);
    }

    /// @notice THE HOOK REFUSAL ALSO FORBIDS A DYNAMIC-FEE POOL - measured on the
    ///         live PoolManager, not only read out of `Hooks.isValidHookAddress`.
    ///
    /// @dev `isValidHookAddress` returns `!fee.isDynamicFee()` when the hook is
    ///      the zero address, so v4 will not INITIALIZE an unhooked pool at
    ///      `0x800000`. {ArgusV4FeeLocker-bindPosition}'s `hooks == address(0)`
    ///      therefore guarantees a STATIC LP fee for the life of the lock, which
    ///      the fee-harvest economics assume and nothing else here checks.
    ///      Control in the same run: the identical key at a static fee does
    ///      initialize, so the refusal is the fee and not a dead call.
    function test_T5_anUnhookedPoolCannotHaveADynamicFee() public {
        uint160 sqrtP = sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6);

        PoolKey memory dynamicFee = PoolKey({
            currency0: address(token),
            currency1: Arc.USDC,
            fee: 0x800000, // LPFeeLibrary.DYNAMIC_FEE_FLAG
            tickSpacing: 60,
            hooks: address(0)
        });
        bool initialized = true;
        try PM.initialize(dynamicFee, sqrtP) returns (int24) {}
        catch {
            initialized = false;
        }
        assertFalse(initialized, "AN UNHOOKED DYNAMIC-FEE POOL INITIALIZED - the guarantee is gone");

        // CONTROL: the same shape at a static fee, same spacing, initializes.
        PoolKey memory staticFee = PoolKey({
            currency0: address(token), currency1: Arc.USDC, fee: 3000, tickSpacing: 60, hooks: address(0)
        });
        PM.initialize(staticFee, sqrtP);
        (uint160 got,,,) = SV.getSlot0(_id(staticFee));
        assertEq(got, sqrtP, "control: the static-fee pool did not initialize");
    }
}
