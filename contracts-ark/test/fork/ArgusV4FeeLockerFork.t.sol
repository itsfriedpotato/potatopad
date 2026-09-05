// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4FeeLocker, IV4PositionManager} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {ArgusConstants} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {
    ArcV4,
    DeltaLib,
    IPermit2Min,
    IPoolManagerMin,
    IPositionManagerMin,
    PoolKey,
    V4Actions
} from "../utils/ArcV4.sol";
import {PosmCustody, PosmCustodyWithErc1271, V4Swapper} from "./SpikeV4Custody.t.sol";
import {FeeTakingHook} from "./SpikeV4HookTake.t.sol";
import {CardinalityBase, HookFlags} from "./SpikeV4HookCardinality.t.sol";
import {IPosmFull, MovableHolder} from "./AuditHookPermanence.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    ArgusV4FeeLocker AGAINST THE REAL ARC DEPLOYMENT

    Everything here runs against the live PoolManager
    (0x8366a39CC670B4001A1121B8F6A443A643e40951) and the live PositionManager
    (0x6049c9a0e26405C0985f9E3685C87d0aE917f82B) on Arc mainnet, at the repo's
    existing pin, block 18,050,000.

    THE SUBJECT IS THE REAL CONTRACT. `src/ArgusV4FeeLocker.sol` is imported
    read-only and unmodified, cloned with OpenZeppelin `Clones` the way the
    Portal deploys it, and every measurement below is taken against that
    clone rather than against a stand-in. The one place the implementation
    itself is used is where the difference between it and the clone is the
    point (§ERC-1271).

    GROUND RULE 5 IS THE HOUSE STYLE HERE. A v4 swap with no liquidity in its
    direction SUCCEEDS, returns a zero delta and moves nothing (C-4). So no
    test below asserts only "the call did not revert": every one asserts the
    branch taken AND that a non-zero amount of a real balance moved.
//////////////////////////////////////////////////////////////////////////*/

/// @notice A donor that settles BOTH legs, so the quote side of the donate path
///         can be driven as well as the token side.
///
/// @dev `AuditHookPermanence.t.sol`'s `DonateAttacker` settles `currency0` only,
///      which on this pool shape is the launched token. This audit needs the
///      quote leg too - the leg that reaches {ArgusV4FeeLocker-_splitQuote} -
///      so the instrument is written here rather than borrowed.
contract V4TwoLegDonor {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    function donate(PoolKey calldata key, uint256 a0, uint256 a1) external {
        PM.unlock(abi.encode(key, a0, a1));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (PoolKey memory key, uint256 a0, uint256 a1) = abi.decode(data, (PoolKey, uint256, uint256));

        (bool ok, bytes memory ret) = ArcV4.POOL_MANAGER
            .call(
                abi.encodeWithSignature(
                    "donate((address,address,uint24,int24,address),uint256,uint256,bytes)",
                    key,
                    a0,
                    a1,
                    bytes("")
                )
            );
        require(ok, string(ret));

        if (a0 != 0) {
            PM.sync(key.currency0);
            IERC20(key.currency0).transfer(ArcV4.POOL_MANAGER, a0);
            PM.settle();
        }
        if (a1 != 0) {
            PM.sync(key.currency1);
            IERC20(key.currency1).transfer(ArcV4.POOL_MANAGER, a1);
            PM.settle();
        }
        return "";
    }

    receive() external payable {}
}

/*//////////////////////////////////////////////////////////////////////////
                    THE COMMON WORLD: ONE UNHOOKED ARC v4 POOL
//////////////////////////////////////////////////////////////////////////*/
abstract contract V4LockerForkBase is CardinalityBase {
    /// @dev 30/70 rather than 50/50: a symmetric split cannot tell a swapped
    ///      pair of arguments from a correct one.
    uint16 internal constant TREASURY_BPS = 3_000;

    ArgusV4FeeLocker internal impl;
    ArgusV4FeeLocker internal locker;
    PosmCustody internal minter;
    V4Swapper internal swapper;

    PoolKey internal key;
    bytes32 internal poolId;
    int24 internal tickLower;
    int24 internal tickUpper;
    int24 internal startTick;
    uint256 internal lockedTokenId;

    address internal treasury = makeAddr("argusTreasury");
    address internal creator = makeAddr("argusCreator");
    address internal cranker = makeAddr("cranker");

    function setUp() public virtual {
        _setUpBase();

        // hooks = address(0). That is this line's whole posture, and
        // {ArgusV4FeeLocker-bindPosition} enforces it - see
        // test_F7_bindRefusesAHookedPositionAgainstTheRealPosm.
        key = _key(address(0));
        poolId = _id(key);

        uint160 sqrtP = sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6);
        startTick = PM.initialize(key, sqrtP);

        // Strictly above spot, aligned. `/` truncates toward zero, so `+1` is
        // above for both signs; asserted, not trusted.
        tickLower = ((startTick / SPACING) + 1) * SPACING;
        tickUpper = tickLower + SPACING * 20;
        require(tickLower > startTick, "range must start above spot");

        impl = new ArgusV4FeeLocker();
        locker = ArgusV4FeeLocker(Clones.clone(address(impl)));
        // The test contract stands in for the Portal: it clones and initializes
        // in one transaction, which is the constraint {initialize} states.
        locker.initialize(IV4PositionManager(ArcV4.POSITION_MANAGER), treasury, creator, TREASURY_BPS);

        // A SEPARATE, ARMED party pays for the mint. That split is C-16 - the
        // two Permit2 approvals are a MINTER requirement, not the holder's - and
        // it is why the locker arms nothing.
        minter = new PosmCustody();
        token.transfer(address(minter), 1e26);
        minter.armApprovals(address(token), type(uint128).max);

        lockedTokenId = POSM.nextTokenId();
        _mintTo(key, address(locker), uint256(LIQUIDITY));
        locker.bindPosition(lockedTokenId, address(token));

        swapper = new V4Swapper();

        vm.label(address(locker), "ArgusV4FeeLocker(clone)");
        vm.label(address(impl), "ArgusV4FeeLocker(impl)");
        vm.label(ArcV4.POOL_MANAGER, "v4PoolManager");
        vm.label(ArcV4.POSITION_MANAGER, "v4PositionManager");
    }

    function _mintTo(PoolKey memory k, address owner, uint256 liq) internal {
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] =
            abi.encode(k, tickLower, tickUpper, liq, type(uint128).max, type(uint128).max, owner, bytes(""));
        params[1] = abi.encode(k.currency0, k.currency1);
        minter.mint(abi.encode(actions, params), block.timestamp);
    }

    /// @dev Buy the launched token with USDC, which moves the tick UP into the
    ///      range. NEGATIVE `amountSpecified` is exact-input in v4 - the
    ///      OPPOSITE of v3's convention - and the assertions on the caller prove
    ///      it rather than assuming it.
    function _buyIntoRange() internal returns (uint256 usdcSpent6, uint256 tokensOut18) {
        fundUsdc6(address(swapper), SWAP_USDC6 * 2);

        uint256 usdcBefore = IERC20(Arc.USDC).balanceOf(address(swapper));
        uint256 tokBefore = token.balanceOf(address(swapper));

        swapper.swap(key, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1);

        usdcSpent6 = usdcBefore - IERC20(Arc.USDC).balanceOf(address(swapper));
        tokensOut18 = token.balanceOf(address(swapper)) - tokBefore;
    }

    /// @dev Sell the launched token back, which takes the fee on the TOKEN leg.
    ///      Needed because a buy alone accrues fees in the quote only: v4 charges
    ///      an exact-input swap on its INPUT currency, so a suite that only buys
    ///      would assert the token-side burn against zero and prove nothing.
    ///      `zeroForOne = true` is currency0 -> currency1.
    function _sellFromRange(uint256 tokensIn18) internal returns (uint256 tokensSpent18) {
        uint256 tokBefore = token.balanceOf(address(swapper));
        require(tokBefore >= tokensIn18, "swapper holds too few tokens to sell");

        swapper.swap(key, true, -int256(tokensIn18), TickMath.MIN_SQRT_RATIO + 1);

        tokensSpent18 = tokBefore - token.balanceOf(address(swapper));
    }

    /// @dev The quote leg of a `(amount0, amount1)` return, in 6dp. On this pool
    ///      the launched token is `currency0`, which is asserted in `setUp`.
    function _quoteOf(uint256 amount0, uint256 amount1) internal view returns (uint256) {
        return locker.quoteIsToken0() ? amount0 : amount1;
    }
}

/*//////////////////////////////////////////////////////////////////////////
        F - THE MONEY PATH, END TO END, AGAINST THE REAL DEPLOYMENT
//////////////////////////////////////////////////////////////////////////*/
contract ArgusV4FeeLockerForkTest is V4LockerForkBase {
    /// @notice THE ACCEPTANCE MEASUREMENT: mint single-sided above spot, swap
    ///         into the range, collect, and the principal is untouched.
    function test_F1_mintSwapCollect_principalUntouched() public {
        assertEq(block.chainid, Arc.CHAIN_ID, "not Arc mainnet");
        assertGt(ArcV4.POSITION_MANAGER.code.length, 0, "PositionManager has no code");

        // ---- the position is real, ours, and single-sided ------------------
        assertEq(POSM.ownerOf(lockedTokenId), address(locker), "the locker does not hold the NFT");
        assertEq(POSM.getPositionLiquidity(lockedTokenId), uint128(uint256(LIQUIDITY)), "wrong liquidity");
        assertEq(locker.positionId(), lockedTokenId);
        assertFalse(locker.quoteIsToken0(), "the launched token sorts below USDC, so it is currency0");
        assertEq(
            IERC20(Arc.USDC).balanceOf(address(locker)), 0, "SINGLE-SIDED VIOLATED: the locker holds quote"
        );

        // ---- a real swap moves price into the range ------------------------
        assertLt(_tickOf(poolId), tickLower, "price should start below the range");
        (uint256 spent6, uint256 out18) = _buyIntoRange();
        assertEq(spent6, SWAP_USDC6, "exact-input sign convention is not what the test assumed");
        assertGt(out18, 0, "THE SWAP BOUGHT NOTHING - a v4 swap with no liquidity is a silent no-op");
        assertGe(_tickOf(poolId), tickLower, "the swap never entered the range");

        // ---- and a real SELL, so the TOKEN leg accrues too ------------------
        // Without this the burn assertion below would be `0 == 0`. A buy alone
        // pays its fee in the input currency, which here is the quote.
        uint256 sold18 = _sellFromRange(out18 / 2);
        assertGt(sold18, 0, "THE SELL MOVED NOTHING");

        // ---- collect, from a stranger --------------------------------------
        uint256 treasuryBefore = treasury.balance;
        uint256 creatorBefore = creator.balance;
        uint256 deadBefore = token.balanceOf(ArgusConstants.DEAD);

        vm.prank(cranker);
        (uint256 amount0, uint256 amount1) = locker.collect();

        uint256 quoteUsdc6 = _quoteOf(amount0, amount1);
        uint256 tokenFees18 = locker.quoteIsToken0() ? amount1 : amount0;

        assertGt(quoteUsdc6, 0, "NO QUOTE FEES COLLECTED - the harvest encoding is wrong");
        // 1% tier, the locker's position is the only liquidity in range, and the
        // swap starts outside the range and crosses empty space first.
        assertApproxEqRel(quoteUsdc6, SWAP_USDC6 / 100, 0.02e18, "fee is not ~1% of input");

        // ---- the split landed, exactly -------------------------------------
        uint256 expectedTreasury = ArgusUnits.toNative18((quoteUsdc6 * TREASURY_BPS) / ArgusConstants.BPS);
        assertEq(treasury.balance - treasuryBefore, expectedTreasury, "treasury share");
        assertEq(
            creator.balance - creatorBefore,
            ArgusUnits.toNative18(quoteUsdc6) - expectedTreasury,
            "creator share"
        );
        assertEq(address(locker).balance, 0, "quote residue left on the locker");
        assertEq(cranker.balance, 0, "the cranker earned something");

        // ---- the token leg was burned --------------------------------------
        assertGt(tokenFees18, 0, "no TOKEN fees accrued - the burn assertion below would be vacuous");
        assertEq(
            token.balanceOf(ArgusConstants.DEAD) - deadBefore, tokenFees18, "the token side was not burned"
        );
        assertEq(token.balanceOf(address(locker)), 0, "tokens left on the locker");

        // ---- AND THE PRINCIPAL DID NOT MOVE --------------------------------
        assertEq(
            POSM.getPositionLiquidity(lockedTokenId),
            uint128(uint256(LIQUIDITY)),
            "COLLECT MOVED THE PRINCIPAL"
        );
        assertEq(POSM.ownerOf(lockedTokenId), address(locker), "collect moved the NFT");
        // The second opinion is a BALANCE, not a second reader of the same slot:
        // `POSM.getPositionLiquidity` and `StateView.getPositionInfo` read the
        // SAME PoolManager storage, so their agreement corroborates nothing.
        (uint128 slotLiq,,) =
            SV.getPositionInfo(poolId, ArcV4.POSITION_MANAGER, tickLower, tickUpper, bytes32(lockedTokenId));
        assertEq(slotLiq, uint128(uint256(LIQUIDITY)), "the PoolManager slot moved");

        emit log_named_uint("F1 usdc fees collected (6dp) ", quoteUsdc6);
        emit log_named_uint("F1 token fees burned  (18dp) ", tokenFees18);
        emit log_named_uint("F1 treasury paid     (18dp)  ", treasury.balance - treasuryBefore);
        emit log_named_uint("F1 creator paid      (18dp)  ", creator.balance - creatorBefore);
        emit log_named_uint("F1 tokenId                   ", lockedTokenId);
    }

    /// @notice C-16, re-measured against THIS contract: the locker collected
    ///         real fees holding a Permit2 allowance of exactly zero.
    ///
    /// @dev The positive control is the minter in the same run: an address that
    ///      DID arm has a non-zero allowance through the identical read, so the
    ///      zero is a measurement and not a broken query.
    function test_F2_theLockerCollectsWithZeroPermit2Allowance() public {
        (uint160 tokenAllowance,,) =
            IPermit2Min(ArcV4.PERMIT2).allowance(address(locker), address(token), ArcV4.POSITION_MANAGER);
        (uint160 usdcAllowance,,) =
            IPermit2Min(ArcV4.PERMIT2).allowance(address(locker), Arc.USDC, ArcV4.POSITION_MANAGER);
        assertEq(tokenAllowance, 0, "the locker has a standing token allowance it does not need");
        assertEq(usdcAllowance, 0, "the locker has a standing quote allowance it does not need");

        (uint160 minterAllowance,,) =
            IPermit2Min(ArcV4.PERMIT2).allowance(address(minter), address(token), ArcV4.POSITION_MANAGER);
        assertGt(minterAllowance, 0, "positive control: the MINTER's allowance must be non-zero");

        _buyIntoRange();
        (uint256 a0, uint256 a1) = locker.collect();
        assertGt(_quoteOf(a0, a1), 0, "collected nothing, so the zero allowance proves nothing");

        emit log_named_uint("F2 fees collected with ZERO permit2 allowance (6dp)", _quoteOf(a0, a1));
    }

    /// @notice The three absences, measured on the real contract rather than
    ///         inherited from a stand-in: no `onERC721Received`, no `receive()`,
    ///         no `fallback()` - and the mint landed anyway.
    ///
    /// @dev C-15 says v4's POSM mints with `_mint`, so custody forces nothing
    ///      onto this surface. That claim is only worth anything if this contract
    ///      genuinely lacks the function, so the selector is CALLED and asserted
    ///      to fail, with a positive control on a function it does have.
    function test_F3_noReceiverNoReceiveNoFallback_andTheMintLandedAnyway() public {
        // The mint already happened in setUp, onto a contract with none of them.
        assertEq(POSM.ownerOf(lockedTokenId), address(locker), "the NFT is not here");

        bytes memory hook = abi.encodeWithSignature(
            "onERC721Received(address,address,uint256,bytes)", address(0), address(0), uint256(1), ""
        );
        (bool okHook,) = address(locker).call(hook);
        assertFalse(okHook, "the locker answers onERC721Received - C-15 proves nothing here");

        (bool okVal,) = address(locker).call{value: 0}("");
        assertFalse(okVal, "the locker answered empty calldata - it has a receive or a fallback");

        vm.deal(address(this), 1 ether);
        (bool okValue,) = address(locker).call{value: 1 wei}("");
        assertFalse(okValue, "the locker accepted a plain value send");

        // POSITIVE CONTROLS, same mechanism, same run.
        (bool okCtl, bytes memory ret) = address(locker).call(abi.encodeWithSignature("positionId()"));
        assertTrue(okCtl, "positive control failed: positionId() through the clone");
        assertEq(abi.decode(ret, (uint256)), lockedTokenId);

        (bool okEoa,) = cranker.call{value: 1 wei}("");
        assertTrue(okEoa, "positive control failed: an EOA must accept the same send");
    }

    /// @notice WHY "NO `receive()`" IS SAFE ON ARC, RE-MEASURED RATHER THAN
    ///         CITED: a contract with no `receive()` and no `fallback()` really
    ///         does hold `0x3600` USDC on this chain.
    ///
    /// @dev C-19's evidence is that the live PoolManager has neither entry point
    ///      yet holds 22,730 USDC from real transfers. Both halves are checked
    ///      here at the fork block: the value send is refused (so the absence is
    ///      real), and `balanceOf` is non-zero (so credits arrive anyway). The
    ///      EOA control on the last line makes the refusal a property of the
    ///      recipient rather than of the sender.
    ///
    ///      THIS IS NOT SHIM-CONDITIONED. `balanceOf` on `0x3600` is REAL under
    ///      this harness (only `transfer` and `totalSupply` are emulated), and
    ///      the value-send refusal is ordinary EVM.
    function test_F3b_aContractWithNoReceiveStillHoldsArcUsdc() public {
        vm.deal(address(this), 1 ether);

        (bool okPm,) = ArcV4.POOL_MANAGER.call{value: 1 wei}("");
        assertFalse(okPm, "the PoolManager accepted a value send - C-19's premise is wrong here");

        uint256 pmUsdc6 = IERC20(Arc.USDC).balanceOf(ArcV4.POOL_MANAGER);
        assertGt(pmUsdc6, 0, "the PoolManager holds no USDC at this block");

        (bool okEoa,) = cranker.call{value: 1 wei}("");
        assertTrue(okEoa, "control: an EOA must accept the same send");

        emit log_named_uint("F3b PoolManager USDC balance at the fork block (6dp)", pmUsdc6);
    }

    /// @notice A crank with nothing accrued must SUCCEED, on the real
    ///         PositionManager, not just on a mock.
    function test_F4_collectWithNothingAccruedSucceeds() public {
        vm.prank(cranker);
        (uint256 a0, uint256 a1) = locker.collect();
        assertEq(a0, 0);
        assertEq(a1, 0);
        assertEq(treasury.balance, 0);
        assertEq(creator.balance, 0);
        assertEq(
            POSM.getPositionLiquidity(lockedTokenId),
            uint128(uint256(LIQUIDITY)),
            "an empty crank moved principal"
        );
    }

    /// @notice `AUDIT_HOOK_PERMANENCE.md` R1: fees can arrive with no swap at
    ///         all. `PoolManager.donate` credits in-range liquidity from a
    ///         stranger, so the harvest path must be correct for it.
    ///
    /// @dev Driven in the order that makes it mean something: swap, harvest to
    ///      zero, assert the SECOND harvest returns zero (so the pool really is
    ///      drained), then donate and harvest a third time. Both legs are
    ///      donated, so the quote side reaches the treasury/creator split with no
    ///      trade anywhere in the transaction.
    function test_F5_donateCreditedFeesAreCollectable() public {
        _buyIntoRange();

        (uint256 h1a, uint256 h1b) = locker.collect();
        assertGt(_quoteOf(h1a, h1b), 0, "harvest 1 collected nothing");

        (uint256 h2a, uint256 h2b) = locker.collect();
        assertEq(h2a, 0, "harvest 2 must be empty or the donate result means nothing");
        assertEq(h2b, 0, "harvest 2 must be empty or the donate result means nothing");

        // A STRANGER pushes value into the pool.
        V4TwoLegDonor donor = new V4TwoLegDonor();
        uint256 donateToken18 = 5e18;
        uint256 donateUsdc6 = 250_000; // 0.25 USDC
        token.transfer(address(donor), donateToken18);
        fundUsdc6(address(donor), donateUsdc6);

        uint256 treasuryBefore = treasury.balance;
        uint256 deadBefore = token.balanceOf(ArgusConstants.DEAD);

        donor.donate(key, donateToken18, donateUsdc6);

        (uint256 h3a, uint256 h3b) = locker.collect();
        uint256 h3Quote = _quoteOf(h3a, h3b);
        uint256 h3Token = locker.quoteIsToken0() ? h3b : h3a;

        assertGt(h3Quote, 0, "REFUTED CLAIM RE-CONFIRMED WRONG: donate credited no quote fees");
        assertGt(h3Token, 0, "donate credited no token fees");
        assertGt(treasury.balance, treasuryBefore, "the donated quote never reached the treasury");
        assertGt(token.balanceOf(ArgusConstants.DEAD), deadBefore, "the donated token was not burned");
        assertEq(
            POSM.getPositionLiquidity(lockedTokenId),
            uint128(uint256(LIQUIDITY)),
            "the donate harvest moved principal"
        );

        emit log_named_uint("F5 harvest 3 quote, from a donate with no swap (6dp)", h3Quote);
        emit log_named_uint("F5 harvest 3 token (18dp)                          ", h3Token);
    }

    /// @notice A stranger cannot empty the locked position with the SAME action
    ///         encoding {collect} uses, only with a non-zero liquidity.
    ///
    /// @dev The control is what makes this a measurement: the identical call,
    ///      through the identical helper, against a position its caller DOES own
    ///      empties it. So the refusal is authorisation and not a bad encoding.
    function test_F6_aStrangerCannotDecreaseTheLockedPositionWithTheSameEncoding() public {
        MovableHolder thief = new MovableHolder();

        (bool ok, bytes memory ret) = address(thief)
            .call(
                abi.encodeWithSelector(
                    MovableHolder.decreaseAndTake.selector,
                    lockedTokenId,
                    uint128(uint256(LIQUIDITY)),
                    key.currency0,
                    key.currency1
                )
            );
        assertFalse(ok, "A STRANGER EMPTIED THE LOCKED POSITION");
        assertEq(_sel(ret), bytes4(0x0ca968d8), "expected NotApproved(address)");
        assertEq(POSM.getPositionLiquidity(lockedTokenId), uint128(uint256(LIQUIDITY)), "the principal moved");

        // POSITIVE CONTROL: the same helper, the same encoding, a position the
        // caller owns.
        token.transfer(address(thief), 1e26);
        thief.armApprovals(address(token), type(uint128).max);
        uint256 ownId = POSM.nextTokenId();
        thief.mintInto(key, tickLower, tickUpper, uint256(LIQUIDITY));
        assertEq(POSM.getPositionLiquidity(ownId), uint128(uint256(LIQUIDITY)), "control mint failed");

        thief.decreaseAndTake(ownId, uint128(uint256(LIQUIDITY)), key.currency0, key.currency1);
        assertEq(POSM.getPositionLiquidity(ownId), 0, "control: the encoding must empty a position it owns");
    }

    /// @notice THE CONDITION THE NO-RESCUE POSTURE RESTS ON, measured against a
    ///         real mined hook and a real `PoolKey` read back out of the deployed
    ///         PositionManager.
    ///
    /// @dev The unit suite asserts this against a mock that returns whatever it
    ///      was handed. This asserts it against a pool the PoolManager really
    ///      initialized, with a hook whose address really carries the flags, and
    ///      a `PoolKey` the locker reads for itself.
    function test_F7_bindRefusesAHookedPositionAgainstTheRealPosm() public {
        (address hookAddr,) = _mineAndDeploy(
            abi.encodePacked(
                type(FeeTakingHook).creationCode, abi.encode(uint16(500), address(0xFEE), uint8(0))
            ),
            HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA
        );
        PoolKey memory hookedKey = _key(hookAddr);
        PM.initialize(hookedKey, sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6));

        ArgusV4FeeLocker hookedLocker = ArgusV4FeeLocker(Clones.clone(address(impl)));
        hookedLocker.initialize(IV4PositionManager(ArcV4.POSITION_MANAGER), treasury, creator, TREASURY_BPS);

        uint256 hookedId = POSM.nextTokenId();
        _mintTo(hookedKey, address(hookedLocker), uint256(LIQUIDITY));
        assertEq(POSM.ownerOf(hookedId), address(hookedLocker), "the hooked position did not mint");

        vm.expectRevert(abi.encodeWithSelector(ArgusV4FeeLocker.HookedPoolNotSupported.selector, hookAddr));
        hookedLocker.bindPosition(hookedId, address(token));
        assertEq(hookedLocker.positionId(), 0, "a hooked position was bound");

        // POSITIVE CONTROL: the SAME clone binds the unhooked twin. Without it,
        // this would pass against a bindPosition that refused everything.
        uint256 cleanId = POSM.nextTokenId();
        _mintTo(key, address(hookedLocker), uint256(LIQUIDITY));
        hookedLocker.bindPosition(cleanId, address(token));
        assertEq(hookedLocker.positionId(), cleanId, "control: the unhooked twin must bind");

        emit log_named_address("F7 mined hook address", hookAddr);
    }

    /// @notice The `PoolId` the locker emits is v4's, derived from the key the
    ///         PositionManager itself reports.
    function test_F8_theEmittedPoolIdIsTheRealOne() public {
        ArgusV4FeeLocker l = ArgusV4FeeLocker(Clones.clone(address(impl)));
        l.initialize(IV4PositionManager(ArcV4.POSITION_MANAGER), treasury, creator, TREASURY_BPS);

        uint256 id = POSM.nextTokenId();
        _mintTo(key, address(l), uint256(LIQUIDITY));

        vm.expectEmit(true, true, true, true, address(l));
        emit ArgusV4FeeLocker.PositionBound(id, address(token), poolId);
        l.bindPosition(id, address(token));

        // CONTROL: `poolId` is the id the PoolManager answers slot0 for, so it is
        // the pool's real identity rather than a hash of something else.
        (uint160 sqrtP,,,) = SV.getSlot0(poolId);
        assertGt(sqrtP, 0, "control: the derived PoolId does not name an initialized pool");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    S - THE SURFACE THE TWO ACTION BYTES WERE DRAWN FROM, COUNTED FIRST

    `AUDIT_HOOK_PERMANENCE.md` §Q7's complaint about the spike it audited is
    that it "drove 4 action bytes out of 30" without counting the population.
    This contract encodes TWO. So the population is counted here, on the
    DEPLOYED PositionManager, rather than inherited from a source read of a
    commit the deployment may predate.
//////////////////////////////////////////////////////////////////////////*/
contract ArgusV4FeeLockerActionSurfaceTest is V4LockerForkBase {
    /// @dev `UnsupportedAction(uint256)`. Checked against `keccak256` in the
    ///      test rather than transcribed, so the classifier cannot be looking
    ///      for the wrong bytes.
    bytes4 internal constant UNSUPPORTED_ACTION = 0x5cda29d7;

    /// @notice How many of `0x00`..`0x1f` the deployed `_handleAction` accepts.
    ///
    /// @dev THE DISCRIMINATOR IS THE REVERT, NOT THE OUTCOME. Every probe below
    ///      reverts - deliberately, since each is driven with EMPTY params and a
    ///      tokenId nobody owns - but an action the dispatcher does not know
    ///      reverts `UnsupportedAction(uint256)`, and one it does know gets past
    ///      the dispatcher and dies later on a decode or an authorisation check.
    ///      Those two are different bytes, so the classification is a measurement
    ///      and not an inference from "it failed".
    ///
    ///      Controls in the same run: `0x01` and `0x11` - the two this locker
    ///      encodes - must classify as ACCEPTED, and `0x1f` must classify as
    ///      UNSUPPORTED. Without both, a classifier stuck on one answer would
    ///      produce a clean-looking count.
    function test_S1_countTheActionBytesTheDeployedPosmAccepts() public {
        assertEq(
            UNSUPPORTED_ACTION,
            bytes4(keccak256("UnsupportedAction(uint256)")),
            "the classifier is looking for the wrong selector"
        );

        uint256 accepted;
        string memory acceptedList = "";
        for (uint256 a; a < 0x20; ++a) {
            if (_actionIsAccepted(uint8(a))) {
                ++accepted;
                acceptedList = string.concat(acceptedList, vm.toString(a), " ");
            }
        }

        assertTrue(_actionIsAccepted(0x01), "control: DECREASE_LIQUIDITY must be accepted");
        assertTrue(_actionIsAccepted(0x11), "control: TAKE_PAIR must be accepted");
        assertFalse(_actionIsAccepted(0x1f), "control: 0x1f must NOT be accepted");

        emit log_named_uint("S1 action bytes accepted by the deployed PositionManager", accepted);
        emit log_string(string.concat("S1 accepted (decimal): ", acceptedList));
    }

    /// @notice WHY THE `0x01` IN {ArgusV4FeeLocker-collect} IS NOT PROVEN BY THE
    ///         FORK: at ZERO liquidity, `INCREASE_LIQUIDITY 0x00` harvests fees
    ///         exactly as `DECREASE_LIQUIDITY 0x01` does.
    ///
    /// @dev Found by planting the defect rather than by reading: swapping the
    ///      constant to `0x00` left every fork assertion green. The reason is in
    ///      v4-periphery source - `_increase` and `_decrease` both call
    ///      `_modifyLiquidity` with `±liquidity.toInt256()`, which is the same
    ///      zero, and their slippage checks (`validateMaxIn` / `validateMinOut`)
    ///      both pass on a zero principal delta. So the two bytes name the same
    ///      operation here.
    ///
    ///      RECORDED AS A TEST rather than a report line because it bounds what
    ///      the fork suite can prove. The unit suite's mock DOES reject `0x00`,
    ///      which pins the intent; the chain does not care.
    function test_S2_atZeroLiquidityIncreaseAndDecreaseAreTheSameHarvest() public {
        MovableHolder holder = new MovableHolder();
        token.transfer(address(holder), 1e26);
        holder.armApprovals(address(token), type(uint128).max);

        uint256 id = POSM.nextTokenId();
        holder.mintInto(key, tickLower, tickUpper, uint256(LIQUIDITY));

        _buyIntoRange();

        uint256 before6 = IERC20(Arc.USDC).balanceOf(address(holder));

        // NEGATIVE CONTROL FIRST: the same bytestring from a stranger is refused,
        // so the success below is the OWNER's authorisation and not an action
        // byte that happens to be permissionless.
        (bool okStranger, bytes memory sRet) = ArcV4.POSITION_MANAGER
            .call(
                abi.encodeWithSelector(
                    IPositionManagerMin.modifyLiquidities.selector,
                    _oneActionAndTake(0x00, id, address(holder)),
                    block.timestamp
                )
            );
        assertFalse(okStranger, "a stranger drove INCREASE_LIQUIDITY on somebody else's position");
        assertEq(_sel(sRet), bytes4(0x0ca968d8), "expected NotApproved(address)");

        // 0x00 = INCREASE_LIQUIDITY, with a liquidity of zero, from the owner.
        vm.prank(address(holder));
        (bool okOwner,) = ArcV4.POSITION_MANAGER
            .call(
                abi.encodeWithSelector(
                    IPositionManagerMin.modifyLiquidities.selector,
                    _oneActionAndTake(0x00, id, address(holder)),
                    block.timestamp
                )
            );
        assertTrue(okOwner, "INCREASE_LIQUIDITY(0) was refused");

        uint256 harvested6 = IERC20(Arc.USDC).balanceOf(address(holder)) - before6;
        assertGt(harvested6, 0, "INCREASE_LIQUIDITY(0) harvested nothing - the equivalence does not hold");
        assertEq(
            POSM.getPositionLiquidity(id),
            uint128(uint256(LIQUIDITY)),
            "INCREASE_LIQUIDITY(0) moved principal"
        );

        emit log_named_uint("S2 fees harvested with action 0x00 at zero liquidity (6dp)", harvested6);
    }

    /// @dev One action byte plus a TAKE_PAIR, so the unlock can close.
    function _oneActionAndTake(uint8 action, uint256 tokenId, address to)
        internal
        view
        returns (bytes memory)
    {
        bytes memory actions = abi.encodePacked(action, V4Actions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(tokenId, uint256(0), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(key.currency0, key.currency1, to);
        return abi.encode(actions, params);
    }

    /// @dev Drive one action byte with EMPTY params. Accepted == the revert is
    ///      anything other than `UnsupportedAction`.
    function _actionIsAccepted(uint8 action) internal returns (bool) {
        bytes memory actions = abi.encodePacked(action);
        bytes[] memory params = new bytes[](1);
        params[0] = "";

        (bool ok, bytes memory ret) = ArcV4.POSITION_MANAGER
            .call(
                abi.encodeWithSelector(
                    IPositionManagerMin.modifyLiquidities.selector,
                    abi.encode(actions, params),
                    block.timestamp
                )
            );
        if (ok) return true;
        return _sel(ret) != UNSUPPORTED_ACTION;
    }
}

/*//////////////////////////////////////////////////////////////////////////
    E1271 - THE ONLY ROUTE BY WHICH A STRANGER COULD EVER HOLD AN APPROVAL

    v4's PositionManager inherits `ERC721Permit_v4`. THREE of its entry
    points resolve a CONTRACT owner's signature through
    `IERC1271(owner).isValidSignature`:

      permit(spender, tokenId, deadline, nonce, sig)        - one token
      permitForAll(owner, operator, approved, dl, n, sig)   - EVERY position
      permit(owner, PermitSingle, sig)                      - Permit2 forwarder

    `AUDIT_HOOK_PERMANENCE.md` R2 records that the spike's enumeration named
    only the first and called it "the only remaining way", and that
    `permitForAll` is the wider one. Both of the ERC-721 routes are driven
    here, against BOTH shapes the Portal can produce, with the attack shown
    WORKING on an obliging owner in the same run.
//////////////////////////////////////////////////////////////////////////*/
contract ArgusV4FeeLockerErc1271Test is V4LockerForkBase {
    /// @dev Sixty-five bytes of zeros. Not a signature - the point is that an
    ///      owner which answers ERC-1271 does not need one.
    bytes internal constant ZERO_SIG = hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000" hex"00";

    address internal attacker = address(0xA77ACC);

    PosmCustodyWithErc1271 internal obliging;
    uint256 internal obligingTokenId;
    uint256 internal implTokenId;

    function setUp() public override {
        super.setUp();

        obliging = new PosmCustodyWithErc1271();
        obligingTokenId = POSM.nextTokenId();
        _mintTo(key, address(obliging), uint256(LIQUIDITY));

        // The implementation is a legitimate ERC-721 owner even though it can
        // never be initialized, so the per-token `permit` route can be driven
        // against it as well as the blanket one.
        implTokenId = POSM.nextTokenId();
        _mintTo(key, address(impl), uint256(LIQUIDITY));
    }

    /// @notice POSITIVE CONTROL 1: 65 zero bytes plant a per-token approval on
    ///         an owner that answers ERC-1271.
    function test_E1271_control_permitWorksAgainstAnObligingOwner() public {
        assertEq(POSM.getApproved(obligingTokenId), address(0), "pre-state is not clean");

        POSM.permit(attacker, obligingTokenId, block.timestamp + 1, 0, ZERO_SIG);

        assertEq(POSM.getApproved(obligingTokenId), attacker, "THE CONTROL DID NOT FIRE");
    }

    /// @notice POSITIVE CONTROL 2: the same 65 zero bytes plant a BLANKET
    ///         operator over every position that owner holds - the wider route
    ///         the spike's enumeration missed.
    function test_E1271_control_permitForAllWorksAgainstAnObligingOwner() public {
        assertFalse(
            IPosmFull(ArcV4.POSITION_MANAGER).isApprovedForAll(address(obliging), attacker),
            "pre-state is not clean"
        );

        IPosmFull(ArcV4.POSITION_MANAGER)
            .permitForAll(address(obliging), attacker, true, block.timestamp + 1, 1, ZERO_SIG);

        assertTrue(
            IPosmFull(ArcV4.POSITION_MANAGER).isApprovedForAll(address(obliging), attacker),
            "THE CONTROL DID NOT FIRE"
        );

        // And it is not decorative: the planted operator really can empty the
        // obliging owner's position.
        vm.prank(attacker);
        (bool ok,) = ArcV4.POSITION_MANAGER
            .call(
                abi.encodeWithSelector(
                    IPositionManagerMin.modifyLiquidities.selector,
                    _decreaseAndTake(obligingTokenId, uint256(LIQUIDITY), attacker),
                    block.timestamp
                )
            );
        assertTrue(ok, "the planted operator could not use its approval");
        assertEq(POSM.getPositionLiquidity(obligingTokenId), 0, "the operator did not empty the position");
    }

    /// @notice The IMPLEMENTATION is immune to both ERC-721 permit routes.
    function test_E1271_implementationIsImmune() public {
        (bool okPermit, bytes memory r1) = ArcV4.POSITION_MANAGER
            .call(
                abi.encodeWithSelector(
                    IPositionManagerMin.permit.selector,
                    attacker,
                    implTokenId,
                    block.timestamp + 1,
                    0,
                    ZERO_SIG
                )
            );
        assertFalse(okPermit, "permit succeeded against the implementation");
        assertEq(r1.length, 0, "expected an EMPTY revert - the missing-function shape");
        assertEq(POSM.getApproved(implTokenId), address(0), "an approval was planted");

        (bool okAll, bytes memory r2) = ArcV4.POSITION_MANAGER
            .call(
                abi.encodeWithSelector(
                    IPosmFull.permitForAll.selector,
                    address(impl),
                    attacker,
                    true,
                    block.timestamp + 1,
                    1,
                    ZERO_SIG
                )
            );
        assertFalse(okAll, "permitForAll succeeded against the implementation");
        assertEq(r2.length, 0, "expected an EMPTY revert");
        assertFalse(
            IPosmFull(ArcV4.POSITION_MANAGER).isApprovedForAll(address(impl), attacker),
            "a blanket operator was planted"
        );
    }

    /// @notice THE CASE THAT MATTERS AND IS NOT OBVIOUS: the EIP-1167 CLONE is
    ///         immune too, and it is the clone the Portal deploys.
    ///
    /// @dev A minimal proxy DOES have a fallback - that is the entire mechanism -
    ///      so "no fallback" is true of the implementation and FALSE of what is
    ///      deployed. The clone forwards `isValidSignature` by `delegatecall` to
    ///      an implementation that has neither that function nor a fallback of
    ///      its own, the inner call reverts, and the proxy propagates. The
    ///      control on the last lines is what separates that from a dead proxy.
    function test_E1271_theCloneIsImmuneToo() public {
        (bool okPermit, bytes memory r1) = ArcV4.POSITION_MANAGER
            .call(
                abi.encodeWithSelector(
                    IPositionManagerMin.permit.selector,
                    attacker,
                    lockedTokenId,
                    block.timestamp + 1,
                    0,
                    ZERO_SIG
                )
            );
        assertFalse(okPermit, "permit succeeded against the clone");
        assertEq(r1.length, 0, "expected an EMPTY revert");
        assertEq(
            POSM.getApproved(lockedTokenId), address(0), "an approval was planted on the LOCKED position"
        );

        (bool okAll, bytes memory r2) = ArcV4.POSITION_MANAGER
            .call(
                abi.encodeWithSelector(
                    IPosmFull.permitForAll.selector,
                    address(locker),
                    attacker,
                    true,
                    block.timestamp + 1,
                    1,
                    ZERO_SIG
                )
            );
        assertFalse(okAll, "permitForAll succeeded against the clone");
        assertEq(r2.length, 0, "expected an EMPTY revert");
        assertFalse(
            IPosmFull(ArcV4.POSITION_MANAGER).isApprovedForAll(address(locker), attacker),
            "a blanket operator was planted on the LOCKED position"
        );

        // CONTROL: the proxy is alive. A real function through the same
        // delegatecall answers and returns 32 bytes.
        (bool okCtl, bytes memory ctl) = address(locker).call(abi.encodeWithSignature("positionId()"));
        assertTrue(okCtl, "the clone is dead, so the two refusals above mean nothing");
        assertEq(ctl.length, 32);
        assertEq(abi.decode(ctl, (uint256)), lockedTokenId);

        // And the principal is exactly where it was.
        assertEq(POSM.getPositionLiquidity(lockedTokenId), uint128(uint256(LIQUIDITY)), "the principal moved");
    }

    /// @notice The empty revert is a MISSING FUNCTION, not a dead contract, in
    ///         both shapes.
    function test_E1271_isValidSignatureIsAbsentFromBothShapes() public {
        bytes memory call1271 =
            abi.encodeWithSignature("isValidSignature(bytes32,bytes)", bytes32(0), ZERO_SIG);

        (bool okImpl, bytes memory ri) = address(impl).call(call1271);
        assertFalse(okImpl, "the implementation answers isValidSignature");
        assertEq(ri.length, 0, "expected an empty revert");

        (bool okClone, bytes memory rc) = address(locker).call(call1271);
        assertFalse(okClone, "the clone answers isValidSignature");
        assertEq(rc.length, 0, "expected an empty revert");

        // CONTROLS, same mechanism, same run.
        (bool okImplCtl,) = address(impl).call(abi.encodeWithSignature("treasury()"));
        assertTrue(okImplCtl, "control: treasury() on the implementation must answer");
        (bool okCloneCtl, bytes memory cc) = address(locker).call(abi.encodeWithSignature("treasury()"));
        assertTrue(okCloneCtl, "control: treasury() through the proxy must answer");
        assertEq(abi.decode(cc, (address)), treasury);

        // POSITIVE CONTROL for the needle itself: the obliging owner DOES answer
        // the identical call, so an empty revert above is a property of the
        // locker rather than of the calldata.
        (bool okObliging, bytes memory ro) = address(obliging).call(call1271);
        assertTrue(okObliging, "control: the obliging owner must answer isValidSignature");
        assertEq(abi.decode(ro, (bytes4)), bytes4(0x1626ba7e));
    }

    function _decreaseAndTake(uint256 tokenId, uint256 liquidity, address to)
        internal
        view
        returns (bytes memory unlockData)
    {
        bytes memory actions = abi.encodePacked(V4Actions.DECREASE_LIQUIDITY, V4Actions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(tokenId, liquidity, uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(key.currency0, key.currency1, to);
        unlockData = abi.encode(actions, params);
    }
}
