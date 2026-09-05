// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";

import {ArgusFeeLocker} from "../../src/ArgusFeeLocker.sol";
import {INonfungiblePositionManager} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusConstants, ArgusErrors} from "../../src/types/ArgusTypes.sol";

interface IVmDeal {
    function deal(address who, uint256 newBalance) external;
}

/*//////////////////////////////////////////////////////////////////////////
                                  FIXTURES

    Deliberately self-contained. `test/utils/Fixtures.sol` has close cousins
    of MockArcUsdc and NativeRejector, but that file is shared with the other
    milestone-3 work in flight, so this suite carries its own copies rather
    than growing a dependency on a file someone else is editing.
//////////////////////////////////////////////////////////////////////////*/

/// @notice Arc's `0x3600...0000`, modelled honestly: `balanceOf` is a 6-decimal
///         VIEW of the native balance, and `transfer` MOVES that native balance.
/// @dev Etched over the real address. The locker's whole quote path depends on
///      the identity "the pool paying us USDC IS a native credit at 1e12 the
///      size" - a mock that kept its own ledger would let a wrong-scale push
///      pass, because nothing would connect the ERC-20 number to the wei the
///      locker then sends out.
contract MockArcUsdc {
    IVmDeal internal constant VM = IVmDeal(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 internal constant SCALE = 1e12;

    function decimals() external pure returns (uint8) {
        return 6;
    }

    function balanceOf(address account) external view returns (uint256) {
        return account.balance / SCALE;
    }

    function transfer(address to, uint256 amountUsdc6) external returns (bool) {
        uint256 amountNative18 = amountUsdc6 * SCALE;
        require(msg.sender.balance >= amountNative18, "USDC: insufficient");
        VM.deal(msg.sender, msg.sender.balance - amountNative18);
        VM.deal(to, to.balance + amountNative18);
        return true;
    }
}

/// @notice The launched token. 18dp, and able to refuse the burn on demand.
/// @dev `burnMode` only affects transfers to {ArgusConstants-DEAD}, so the pool's
///      payout into the locker still works while the burn fails - which is the
///      only configuration in which the locker's non-reverting burn is
///      observable at all.
contract MockLaunchToken is ERC20 {
    uint8 public burnMode; // 0 = fine, 1 = returns false, 2 = reverts

    error BurnRefused();

    constructor() ERC20("Argus Mock", "AMOCK") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setBurnMode(uint8 m) external {
        burnMode = m;
    }

    function transfer(address to, uint256 value) public override returns (bool) {
        if (to == ArgusConstants.DEAD) {
            if (burnMode == 1) return false;
            if (burnMode == 2) revert BurnRefused();
        }
        return super.transfer(to, value);
    }
}

/// @notice Enough of a v3 pool for {ArgusFeeLocker-bindPosition} to check the
///         position against.
contract MockPool {
    address public token0;
    address public token1;
    uint24 public fee;

    function setPair(address t0, address t1, uint24 f) external {
        token0 = t0;
        token1 = t1;
        fee = f;
    }
}

/// @notice Enough of the position manager to own a position and pay fees out of
///         it. Holds the fee assets itself and really transfers them, so the
///         locker's arithmetic is measured against balances that moved.
contract MockNpm {
    address public token0;
    address public token1;
    uint24 public fee;

    mapping(uint256 => address) internal _owner;

    uint128 public owed0;
    uint128 public owed1;

    error Nonexistent();

    function setPair(address t0, address t1, uint24 f) external {
        token0 = t0;
        token1 = t1;
        fee = f;
    }

    function mintTo(address to, uint256 tokenId) external {
        _owner[tokenId] = to;
    }

    function setOwed(uint128 a0, uint128 a1) external {
        owed0 = a0;
        owed1 = a1;
    }

    function ownerOf(uint256 tokenId) external view returns (address) {
        address o = _owner[tokenId];
        if (o == address(0)) revert Nonexistent();
        return o;
    }

    function positions(uint256)
        external
        view
        returns (
            uint96,
            address,
            address,
            address,
            uint24,
            int24,
            int24,
            uint128,
            uint256,
            uint256,
            uint128,
            uint128
        )
    {
        return (0, address(0), token0, token1, fee, int24(-887200), int24(887200), 1e18, 0, 0, owed0, owed1);
    }

    function collect(INonfungiblePositionManager.CollectParams calldata p)
        external
        payable
        returns (uint256 amount0, uint256 amount1)
    {
        amount0 = owed0;
        amount1 = owed1;
        owed0 = 0;
        owed1 = 0;
        if (amount0 != 0) require(IERC20(token0).transfer(p.recipient, amount0), "npm: t0");
        if (amount1 != 0) require(IERC20(token1).transfer(p.recipient, amount1), "npm: t1");
    }

    /// @dev Drives {ArgusFeeLocker-onERC721Received} with an arbitrary `from`, so
    ///      the "fresh mint" and "somebody transferred one in" cases can be told
    ///      apart. `from == address(0)` is what a `_safeMint` looks like.
    function deliver(address to, address from, uint256 tokenId) external returns (bytes4) {
        _owner[tokenId] = to;
        return IERC721Receiver(to).onERC721Received(address(this), from, tokenId, "");
    }

    receive() external payable {}
}

/// @notice A fee destination that can accept, refuse, or eat gas on demand.
///
/// @dev All three matter. Refusing is Arc's runtime blocklist, which reverts a
///      native send inside the EVM - the reason parking is mandatory rather
///      than defensive. Eating gas is the griefing cousin: a revert costs the
///      sender nothing, an out-of-gas costs them everything forwarded, and only
///      a bounded stipend stops one recipient dictating the gas limit of a
///      permissionless crank.
contract ConfigurableReceiver {
    uint8 public mode; // 0 = accept, 1 = revert, 2 = burn gas, 3 = re-enter collect()
    uint256 public burnGas = 200_000;
    uint256 public received;
    uint256 private _round;

    address public reenterTarget;
    /// @notice Recorded so a test cannot pass because the attack never fired.
    bool public reentryAttempted;
    bool public reentrySucceeded;

    error Refused();

    function setMode(uint8 m) external {
        mode = m;
    }

    function setBurnGas(uint256 g) external {
        burnGas = g;
    }

    function setReenterTarget(address locker) external {
        reenterTarget = locker;
    }

    function claimFrom(address locker) external returns (uint256) {
        return ArgusFeeLocker(payable(locker)).claim();
    }

    receive() external payable {
        if (mode == 1) revert Refused();
        if (mode == 3) {
            reentryAttempted = true;
            try ArgusFeeLocker(payable(reenterTarget)).collect() returns (uint256, uint256) {
                reentrySucceeded = true;
            } catch {}
        }
        if (mode == 2) {
            uint256 start = gasleft();
            uint256 target = burnGas;
            // Fresh slots each round so a warmed slot cannot make a later burn
            // cheaper than the first.
            uint256 slot = 1_000 + _round * 1_000_000;
            while (start - gasleft() < target) {
                assembly {
                    sstore(slot, 1)
                }
                unchecked {
                    ++slot;
                }
            }
            unchecked {
                ++_round;
            }
        }
        received += msg.value;
    }
}

/*//////////////////////////////////////////////////////////////////////////
                                   TESTS
//////////////////////////////////////////////////////////////////////////*/

contract ArgusFeeLockerTest is Test {
    /// @dev Both are all-digit hex, so they need no EIP-55 checksum, and they
    ///      straddle `0x3600...0000` on purpose. Roughly one launched token in
    ///      five really does sort below the quote asset on Arc, and a locker
    ///      that only ever met the common ordering would price its own payouts
    ///      upside down on the other one without a single test going red.
    address internal constant TOKEN_LOW = 0x0000000000000000000000000000000000000101;
    address internal constant TOKEN_HIGH = 0x9999999999999999999999999999999999999999;

    uint24 internal constant FEE = 10_000;
    uint256 internal constant TOKEN_ID = 7;

    /// @dev 30/70 rather than 50/50: a symmetric split cannot tell a swapped
    ///      pair of arguments from a correct one.
    uint16 internal constant TREASURY_BPS = 3_000;

    ArgusFeeLocker internal impl;
    MockNpm internal npm;
    MockPool internal pool;

    address internal treasury = makeAddr("treasury");
    address internal creator = makeAddr("creator");
    address internal cranker = makeAddr("cranker");

    function setUp() public {
        vm.etch(ArgusUnits.USDC, address(new MockArcUsdc()).code);
        vm.allowCheatcodes(ArgusUnits.USDC);
        vm.label(ArgusUnits.USDC, "ArcUSDC");

        bytes memory tokenCode = address(new MockLaunchToken()).code;
        vm.etch(TOKEN_LOW, tokenCode);
        vm.etch(TOKEN_HIGH, tokenCode);
        vm.label(TOKEN_LOW, "LaunchToken(sortsBelowUSDC)");
        vm.label(TOKEN_HIGH, "LaunchToken(sortsAboveUSDC)");

        // The premise of the whole ordering half of this suite. If Arc ever
        // moved the quote asset these would stop straddling it and the "both
        // orderings" tests would quietly become one ordering twice.
        assertLt(uint160(TOKEN_LOW), uint160(ArgusUnits.USDC), "TOKEN_LOW must sort below the quote asset");
        assertGt(uint160(TOKEN_HIGH), uint160(ArgusUnits.USDC), "TOKEN_HIGH must sort above the quote asset");

        impl = new ArgusFeeLocker();
        npm = new MockNpm();
        pool = new MockPool();
    }

    // ------------------------------------------------------------ helpers --

    function _newLocker(address treasury_, address creator_, uint16 bps) internal returns (ArgusFeeLocker l) {
        // The test contract is the Portal: it clones and initializes in one go,
        // exactly as ArgusPortal must (see the note on {ArgusFeeLocker-initialize}).
        l = ArgusFeeLocker(payable(Clones.clone(address(impl))));
        l.initialize(INonfungiblePositionManager(address(npm)), treasury_, creator_, bps);
    }

    function _sortPair(address launchToken) internal pure returns (address t0, address t1) {
        return launchToken < ArgusUnits.USDC ? (launchToken, ArgusUnits.USDC) : (ArgusUnits.USDC, launchToken);
    }

    function _bind(ArgusFeeLocker l, address launchToken) internal {
        (address t0, address t1) = _sortPair(launchToken);
        npm.setPair(t0, t1, FEE);
        pool.setPair(t0, t1, FEE);
        npm.mintTo(address(l), TOKEN_ID);
        l.bindPosition(TOKEN_ID, launchToken, address(pool));
    }

    function _launch(address launchToken, uint16 bps) internal returns (ArgusFeeLocker l) {
        l = _newLocker(treasury, creator, bps);
        _bind(l, launchToken);
    }

    /// @dev Fund the position manager with the fees it is about to hand over and
    ///      register them as owed, in the pair's own ordering.
    function _accrue(address launchToken, uint256 quoteUsdc6, uint256 tokenAmount18) internal {
        vm.deal(address(npm), address(npm).balance + ArgusUnits.toNative18(quoteUsdc6));
        MockLaunchToken(launchToken).mint(address(npm), tokenAmount18);

        bool quoteIsToken0 = ArgusUnits.USDC < launchToken;
        if (quoteIsToken0) {
            npm.setOwed(uint128(quoteUsdc6), uint128(tokenAmount18));
        } else {
            npm.setOwed(uint128(tokenAmount18), uint128(quoteUsdc6));
        }
    }

    // ------------------------------------------------------- initialize --

    function test_initialize_setsPortalToTheCaller() public {
        ArgusFeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        assertEq(l.portal(), address(this));
        assertEq(l.treasury(), treasury);
        assertEq(l.creator(), creator);
        assertEq(l.treasuryBps(), TREASURY_BPS);
        assertEq(address(l.positionManager()), address(npm));
        assertEq(l.positionId(), 0);
    }

    function test_initialize_isOneShot() public {
        ArgusFeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        l.initialize(INonfungiblePositionManager(address(npm)), treasury, creator, TREASURY_BPS);
    }

    /// @dev The implementation is locked in its constructor, so nobody can take
    ///      over the address every clone delegates to.
    function test_initialize_implementationIsLocked() public {
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        impl.initialize(INonfungiblePositionManager(address(npm)), treasury, creator, TREASURY_BPS);
    }

    function test_initialize_rejectsZeroAddresses() public {
        ArgusFeeLocker l = ArgusFeeLocker(payable(Clones.clone(address(impl))));
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        l.initialize(INonfungiblePositionManager(address(0)), treasury, creator, TREASURY_BPS);

        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        l.initialize(INonfungiblePositionManager(address(npm)), address(0), creator, TREASURY_BPS);

        // A zero creator is rejected even though a `.call{value:}` to it would
        // "succeed": it would succeed by destroying the money.
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        l.initialize(INonfungiblePositionManager(address(npm)), treasury, address(0), TREASURY_BPS);
    }

    function test_initialize_rejectsShareOverOneHundredPercent() public {
        ArgusFeeLocker l = ArgusFeeLocker(payable(Clones.clone(address(impl))));
        vm.expectRevert(ArgusFeeLocker.InvalidTreasuryShare.selector);
        l.initialize(INonfungiblePositionManager(address(npm)), treasury, creator, 10_001);
    }

    // ------------------------------------------------------ bindPosition --

    function test_bindPosition_recordsOrdering_quoteIsToken0() public {
        ArgusFeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        assertTrue(l.quoteIsToken0(), "USDC sorts first against TOKEN_HIGH");
        assertEq(l.positionId(), TOKEN_ID);
        assertEq(l.token(), TOKEN_HIGH);
        assertEq(l.pool(), address(pool));
    }

    function test_bindPosition_recordsOrdering_quoteIsToken1() public {
        ArgusFeeLocker l = _launch(TOKEN_LOW, TREASURY_BPS);
        assertFalse(l.quoteIsToken0(), "TOKEN_LOW sorts first against USDC");
        assertEq(l.positionId(), TOKEN_ID);
        assertEq(l.token(), TOKEN_LOW);
    }

    function test_bindPosition_onlyPortal() public {
        ArgusFeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        (address t0, address t1) = _sortPair(TOKEN_HIGH);
        npm.setPair(t0, t1, FEE);
        pool.setPair(t0, t1, FEE);
        npm.mintTo(address(l), TOKEN_ID);

        vm.prank(cranker);
        vm.expectRevert(ArgusErrors.OnlyPortal.selector);
        l.bindPosition(TOKEN_ID, TOKEN_HIGH, address(pool));
    }

    function test_bindPosition_isOneShot() public {
        ArgusFeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        npm.mintTo(address(l), TOKEN_ID + 1);
        vm.expectRevert(ArgusFeeLocker.PositionAlreadyBound.selector);
        l.bindPosition(TOKEN_ID + 1, TOKEN_HIGH, address(pool));
    }

    function test_bindPosition_rejectsPositionTheLockerDoesNotOwn() public {
        ArgusFeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        (address t0, address t1) = _sortPair(TOKEN_HIGH);
        npm.setPair(t0, t1, FEE);
        pool.setPair(t0, t1, FEE);
        npm.mintTo(address(0xBEEF), TOKEN_ID);

        vm.expectRevert(ArgusFeeLocker.NotPositionOwner.selector);
        l.bindPosition(TOKEN_ID, TOKEN_HIGH, address(pool));
    }

    /// @dev The bug this whole check exists for. If the ordering were taken from
    ///      the `pool` argument instead of from the position, a Portal that
    ///      passed the wrong pool would invert every payout - USDC burned to
    ///      DEAD, launched tokens pushed at the treasury as if they were quote -
    ///      and nothing on chain would look wrong.
    function test_bindPosition_rejectsPoolThatDisagreesWithThePosition() public {
        ArgusFeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        (address t0, address t1) = _sortPair(TOKEN_HIGH);
        npm.setPair(t0, t1, FEE);
        npm.mintTo(address(l), TOKEN_ID);

        // Same assets, opposite order.
        pool.setPair(t1, t0, FEE);
        vm.expectRevert(ArgusFeeLocker.PairMismatch.selector);
        l.bindPosition(TOKEN_ID, TOKEN_HIGH, address(pool));

        // Right order, wrong fee tier - a different pool entirely.
        pool.setPair(t0, t1, 3_000);
        vm.expectRevert(ArgusFeeLocker.PairMismatch.selector);
        l.bindPosition(TOKEN_ID, TOKEN_HIGH, address(pool));
    }

    function test_bindPosition_rejectsATokenThatIsNotInThePair() public {
        ArgusFeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        (address t0, address t1) = _sortPair(TOKEN_HIGH);
        npm.setPair(t0, t1, FEE);
        pool.setPair(t0, t1, FEE);
        npm.mintTo(address(l), TOKEN_ID);

        vm.expectRevert(ArgusFeeLocker.PairMismatch.selector);
        l.bindPosition(TOKEN_ID, TOKEN_LOW, address(pool));
    }

    /// @dev A pair with no quote leg would make every 6dp/18dp assumption in
    ///      {ArgusFeeLocker-collect} wrong by a factor of 1e12.
    function test_bindPosition_rejectsAPairWithoutTheQuoteAsset() public {
        ArgusFeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        npm.setPair(TOKEN_LOW, TOKEN_HIGH, FEE);
        pool.setPair(TOKEN_LOW, TOKEN_HIGH, FEE);
        npm.mintTo(address(l), TOKEN_ID);

        vm.expectRevert(ArgusFeeLocker.PairMismatch.selector);
        l.bindPosition(TOKEN_ID, TOKEN_HIGH, address(pool));
    }

    function test_bindPosition_rejectsIdZero() public {
        ArgusFeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        vm.expectRevert(ArgusFeeLocker.WrongPosition.selector);
        l.bindPosition(0, TOKEN_HIGH, address(pool));
    }

    // ------------------------------------------------------------ collect --

    function test_collect_revertsBeforeBind() public {
        ArgusFeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        vm.expectRevert(ArgusFeeLocker.PositionNotBound.selector);
        l.collect();
    }

    function test_collect_splitsQuoteAndBurnsToken_quoteIsToken0() public {
        _assertCollectSplits(TOKEN_HIGH);
    }

    function test_collect_splitsQuoteAndBurnsToken_quoteIsToken1() public {
        _assertCollectSplits(TOKEN_LOW);
    }

    /// @dev Run identically against both orderings. The pool-ordered return
    ///      values differ between the two; every balance that moves must not.
    function _assertCollectSplits(address launchToken) internal {
        ArgusFeeLocker l = _launch(launchToken, TREASURY_BPS);

        uint256 quoteUsdc6 = 1_000_000; // 1 USDC
        uint256 tokenAmount18 = 500e18;
        _accrue(launchToken, quoteUsdc6, tokenAmount18);

        uint256 deadBefore = IERC20(launchToken).balanceOf(ArgusConstants.DEAD);

        vm.prank(cranker); // permissionless: no privilege, no reward
        (uint256 amount0, uint256 amount1) = l.collect();

        // Raw, pool-ordered, exactly as the fixed interface promises.
        if (l.quoteIsToken0()) {
            assertEq(amount0, quoteUsdc6, "amount0 is the 6dp quote leg");
            assertEq(amount1, tokenAmount18, "amount1 is the 18dp token leg");
        } else {
            assertEq(amount0, tokenAmount18, "amount0 is the 18dp token leg");
            assertEq(amount1, quoteUsdc6, "amount1 is the 6dp quote leg");
        }

        // 30/70 of 1 USDC, paid natively at 1e12 the ERC-20 figure.
        assertEq(treasury.balance, 0.3e18, "treasury share");
        assertEq(creator.balance, 0.7e18, "creator share");
        assertEq(address(l).balance, 0, "locker keeps nothing");
        assertEq(l.claimableNative18(treasury), 0);
        assertEq(l.claimableNative18(creator), 0);

        // The token side has no recipient: it is burned in full.
        assertEq(
            IERC20(launchToken).balanceOf(ArgusConstants.DEAD) - deadBefore, tokenAmount18, "token side burned"
        );
        assertEq(IERC20(launchToken).balanceOf(address(l)), 0, "no token left in the locker");
        assertEq(cranker.balance, 0, "cranking pays nothing");

        // And the thing that must never move.
        assertEq(npm.ownerOf(TOKEN_ID), address(l), "position never leaves");
    }

    /// @dev A permissionless crank is called speculatively. "Nothing accrued"
    ///      has to be a no-op, not a failed transaction.
    function test_collect_withNothingAccrued_doesNotRevert() public {
        ArgusFeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        vm.prank(cranker);
        (uint256 amount0, uint256 amount1) = l.collect();
        assertEq(amount0, 0);
        assertEq(amount1, 0);
        assertEq(treasury.balance, 0);
        assertEq(creator.balance, 0);
    }

    function test_collect_quoteOnly_burnsNothing() public {
        ArgusFeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        _accrue(TOKEN_HIGH, 2_000_000, 0);
        l.collect();
        assertEq(treasury.balance, 0.6e18);
        assertEq(creator.balance, 1.4e18);
        assertEq(IERC20(TOKEN_HIGH).balanceOf(ArgusConstants.DEAD), 0);
    }

    function test_collect_tokenOnly_paysNobody() public {
        ArgusFeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        _accrue(TOKEN_HIGH, 0, 42e18);
        l.collect();
        assertEq(treasury.balance, 0);
        assertEq(creator.balance, 0);
        assertEq(IERC20(TOKEN_HIGH).balanceOf(ArgusConstants.DEAD), 42e18);
    }

    function test_collect_allToTreasury_andAllToCreator() public {
        ArgusFeeLocker a = _launch(TOKEN_HIGH, 10_000);
        _accrue(TOKEN_HIGH, 1_000_000, 0);
        a.collect();
        assertEq(treasury.balance, 1e18);
        assertEq(creator.balance, 0);

        // Fresh locker, fresh position id: the two extremes must both be legal
        // settings, and 0 must not be read as "unset".
        ArgusFeeLocker b = _newLocker(treasury, creator, 0);
        npm.mintTo(address(b), TOKEN_ID);
        b.bindPosition(TOKEN_ID, TOKEN_HIGH, address(pool));
        _accrue(TOKEN_HIGH, 1_000_000, 0);
        b.collect();
        assertEq(treasury.balance, 1e18, "treasury unchanged");
        assertEq(creator.balance, 1e18);
    }

    // -------------------------------------------------- parking and claim --

    /// @dev Arc's runtime blocklist reverts a native send inside the EVM. A
    ///      destination that refuses must not be able to revert the harvest, or
    ///      one bad address freezes the OTHER party's fees on a contract with no
    ///      admin able to fix it.
    function test_collect_parksARefusingCreator_andPaysTheTreasuryAnyway() public {
        ConfigurableReceiver bad = new ConfigurableReceiver();
        bad.setMode(1); // revert on receive

        ArgusFeeLocker l = _newLocker(treasury, address(bad), TREASURY_BPS);
        _bind(l, TOKEN_HIGH);
        _accrue(TOKEN_HIGH, 1_000_000, 0);

        vm.prank(cranker);
        l.collect();

        assertEq(treasury.balance, 0.3e18, "the good destination is still paid");
        assertEq(address(bad).balance, 0);
        assertEq(l.claimableNative18(address(bad)), 0.7e18, "parked, not lost");
        assertEq(address(l).balance, 0.7e18, "and the money is really here");

        // Later, the destination becomes payable again and pulls it.
        bad.setMode(0);
        uint256 claimed = bad.claimFrom(address(l));
        assertEq(claimed, 0.7e18);
        assertEq(address(bad).balance, 0.7e18);
        assertEq(l.claimableNative18(address(bad)), 0);
        assertEq(address(l).balance, 0);
    }

    /// @dev The stipend, both halves of it. A recipient that burns more than
    ///      {PUSH_GAS_STIPEND} parks instead of bricking the crank; the SAME
    ///      recipient succeeds through {claim}, which forwards everything,
    ///      because there the caller is the one paying.
    function test_collect_parksAGasHungryTreasury_thenClaimSucceeds() public {
        ConfigurableReceiver greedy = new ConfigurableReceiver();
        greedy.setMode(2);
        greedy.setBurnGas(200_000); // more than the push stipend

        ArgusFeeLocker l = _newLocker(address(greedy), creator, TREASURY_BPS);
        _bind(l, TOKEN_HIGH);
        _accrue(TOKEN_HIGH, 1_000_000, 0);

        vm.prank(cranker);
        l.collect();

        assertEq(l.claimableNative18(address(greedy)), 0.3e18, "gas hog parked");
        assertEq(creator.balance, 0.7e18, "everyone else still paid");

        uint256 claimed = greedy.claimFrom(address(l));
        assertEq(claimed, 0.3e18, "claim forwards all gas, so the same burn fits");
        assertEq(greedy.received(), 0.3e18);
    }

    /// @dev The single most dangerous "simplification" available in this
    ///      contract: distributing `address(this).balance` instead of the amount
    ///      the position manager just reported. Parked fees live in that same
    ///      balance, so a balance-based split re-pays them to whoever cranks
    ///      next and the parked party finds the money gone.
    function test_collect_neverSpendsParkedFunds() public {
        ConfigurableReceiver bad = new ConfigurableReceiver();
        bad.setMode(1);

        ArgusFeeLocker l = _newLocker(treasury, address(bad), TREASURY_BPS);
        _bind(l, TOKEN_HIGH);

        _accrue(TOKEN_HIGH, 1_000_000, 0);
        l.collect();
        assertEq(l.claimableNative18(address(bad)), 0.7e18);

        // Second harvest, same size. It must distribute exactly the new money.
        _accrue(TOKEN_HIGH, 1_000_000, 0);
        l.collect();

        assertEq(treasury.balance, 0.6e18, "two harvests, two treasury shares");
        assertEq(l.claimableNative18(address(bad)), 1.4e18, "two parked shares, nothing double-paid");
        assertEq(address(l).balance, 1.4e18, "locker holds exactly what it owes");

        bad.setMode(0);
        bad.claimFrom(address(l));
        assertEq(address(bad).balance, 1.4e18);
        assertEq(address(l).balance, 0);
    }

    function test_claim_revertsWithNothingParked() public {
        ArgusFeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        vm.prank(cranker);
        vm.expectRevert(ArgusFeeLocker.NothingToClaim.selector);
        l.claim();
    }

    function test_claim_cannotBeDoneTwice() public {
        ConfigurableReceiver bad = new ConfigurableReceiver();
        bad.setMode(1);

        ArgusFeeLocker l = _newLocker(treasury, address(bad), TREASURY_BPS);
        _bind(l, TOKEN_HIGH);
        _accrue(TOKEN_HIGH, 1_000_000, 0);
        l.collect();

        bad.setMode(0);
        bad.claimFrom(address(l));

        vm.expectRevert(ArgusFeeLocker.NothingToClaim.selector);
        bad.claimFrom(address(l));
    }

    /// @dev {claim} pays `msg.sender` and nobody else, so it cannot be used to
    ///      force funds back at an address that refused them.
    function test_claim_paysOnlyTheCaller() public {
        ConfigurableReceiver bad = new ConfigurableReceiver();
        bad.setMode(1);

        ArgusFeeLocker l = _newLocker(treasury, address(bad), TREASURY_BPS);
        _bind(l, TOKEN_HIGH);
        _accrue(TOKEN_HIGH, 1_000_000, 0);
        l.collect();

        vm.prank(cranker);
        vm.expectRevert(ArgusFeeLocker.NothingToClaim.selector);
        l.claim();
        assertEq(l.claimableNative18(address(bad)), 0.7e18, "still parked for its owner");
    }

    /// @dev {claim} forwards ALL remaining gas, which is exactly the budget a
    ///      re-entrant call needs and the gas stipend on the pushes denies. So
    ///      this is the one path where the reentrancy guard, not the stipend, is
    ///      the thing doing the work - and the two entry points have to share it
    ///      or a claimer could harvest mid-distribution.
    function test_claim_cannotReenterCollect() public {
        ConfigurableReceiver bad = new ConfigurableReceiver();
        bad.setMode(1);

        ArgusFeeLocker l = _newLocker(treasury, address(bad), TREASURY_BPS);
        _bind(l, TOKEN_HIGH);
        _accrue(TOKEN_HIGH, 1_000_000, 0);
        l.collect();
        assertEq(l.claimableNative18(address(bad)), 0.7e18);

        // Fees are sitting on the position, so a successful re-entry would have
        // something real to steal a march on.
        _accrue(TOKEN_HIGH, 1_000_000, 0);

        bad.setReenterTarget(address(l));
        bad.setMode(3);
        uint256 claimed = bad.claimFrom(address(l));

        assertTrue(bad.reentryAttempted(), "the attack must actually have fired");
        assertFalse(bad.reentrySucceeded(), "collect() re-entered from inside claim()");
        assertEq(claimed, 0.7e18, "the claim itself still completes");
        assertEq(l.claimableNative18(address(bad)), 0);

        // Untouched: the harvest never happened, so it is still there for the
        // next honest crank.
        assertEq(npm.owed0(), 1_000_000, "fees still on the position");
    }

    // -------------------------------------------------------- burn safety --

    function test_collect_survivesABurnThatReturnsFalse() public {
        ArgusFeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        MockLaunchToken(TOKEN_HIGH).setBurnMode(1);
        _accrue(TOKEN_HIGH, 1_000_000, 100e18);

        l.collect(); // must not revert

        assertEq(treasury.balance, 0.3e18, "quote side still distributed");
        assertEq(creator.balance, 0.7e18);
        assertEq(IERC20(TOKEN_HIGH).balanceOf(ArgusConstants.DEAD), 0);
        // Stuck in the locker, which - with no withdraw, ever - is a burn by a
        // slower route.
        assertEq(IERC20(TOKEN_HIGH).balanceOf(address(l)), 100e18);

        // And the next harvest retries it, because the burn reads the balance
        // rather than the reported amount.
        MockLaunchToken(TOKEN_HIGH).setBurnMode(0);
        _accrue(TOKEN_HIGH, 0, 5e18);
        l.collect();
        assertEq(IERC20(TOKEN_HIGH).balanceOf(ArgusConstants.DEAD), 105e18, "the stranded burn is retried");
        assertEq(IERC20(TOKEN_HIGH).balanceOf(address(l)), 0);
    }

    function test_collect_survivesABurnThatReverts() public {
        ArgusFeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        MockLaunchToken(TOKEN_HIGH).setBurnMode(2);
        _accrue(TOKEN_HIGH, 1_000_000, 100e18);

        l.collect(); // must not revert

        assertEq(treasury.balance, 0.3e18);
        assertEq(IERC20(TOKEN_HIGH).balanceOf(address(l)), 100e18);
    }

    // -------------------------------------------------- onERC721Received --

    function test_onERC721Received_rejectsAnythingButThePositionManager() public {
        ArgusFeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        vm.prank(cranker);
        vm.expectRevert(ArgusFeeLocker.NotPositionManager.selector);
        l.onERC721Received(address(0), address(0), TOKEN_ID, "");
    }

    /// @dev The id cannot be checked before binding, because it does not exist
    ///      until the mint returns. A fresh mint (`from == 0`) is the one case
    ///      that has to be let through.
    function test_onERC721Received_acceptsAFreshMintBeforeBinding() public {
        ArgusFeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        bytes4 sel = npm.deliver(address(l), address(0), TOKEN_ID);
        assertEq(sel, IERC721Receiver.onERC721Received.selector);
    }

    function test_onERC721Received_rejectsAStrangersPositionBeforeBinding() public {
        ArgusFeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        vm.expectRevert(ArgusFeeLocker.WrongPosition.selector);
        npm.deliver(address(l), cranker, 99);
    }

    function test_onERC721Received_afterBindingAcceptsOnlyTheBoundId() public {
        ArgusFeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);

        bytes4 sel = npm.deliver(address(l), cranker, TOKEN_ID);
        assertEq(sel, IERC721Receiver.onERC721Received.selector);

        vm.expectRevert(ArgusFeeLocker.WrongPosition.selector);
        npm.deliver(address(l), address(0), TOKEN_ID + 1);
    }

    // -------------------------------------------------------------- fuzz --

    /// @dev The split must be exact at every share and every size: nothing
    ///      created, nothing lost to rounding, and both halves representable in
    ///      the 6-decimal view they came from.
    function testFuzz_splitIsExactAndLossless(uint96 rawQuoteUsdc6, uint16 rawBps) public {
        uint16 bps = uint16(bound(rawBps, 0, ArgusConstants.BPS));
        uint256 quoteUsdc6 = bound(rawQuoteUsdc6, 0, 1e24); // up to 1e18 USDC

        address t = makeAddr("fuzzTreasury");
        address c = makeAddr("fuzzCreator");
        ArgusFeeLocker l = _newLocker(t, c, bps);
        _bind(l, TOKEN_HIGH);
        _accrue(TOKEN_HIGH, quoteUsdc6, 0);

        l.collect();

        uint256 total = ArgusUnits.toNative18(quoteUsdc6);
        assertEq(t.balance + c.balance, total, "nothing created, nothing lost");
        assertEq(t.balance, ArgusUnits.toNative18((quoteUsdc6 * bps) / ArgusConstants.BPS), "treasury share");
        assertTrue(ArgusUnits.isRepresentable(t.balance), "treasury share is 1e12-clean");
        assertTrue(ArgusUnits.isRepresentable(c.balance), "creator share is 1e12-clean");
        assertEq(address(l).balance, 0, "no residue left behind");
    }

    /// @dev Same invariant on the reversed pair. A one-sided bug here is the
    ///      exact failure mode the ordering note warns about, and it would sail
    ///      through the test above.
    function testFuzz_splitIsExactAndLossless_reversedOrdering(uint96 rawQuoteUsdc6, uint16 rawBps) public {
        uint16 bps = uint16(bound(rawBps, 0, ArgusConstants.BPS));
        uint256 quoteUsdc6 = bound(rawQuoteUsdc6, 0, 1e24);

        address t = makeAddr("fuzzTreasury2");
        address c = makeAddr("fuzzCreator2");
        ArgusFeeLocker l = _newLocker(t, c, bps);
        _bind(l, TOKEN_LOW);
        assertFalse(l.quoteIsToken0());
        _accrue(TOKEN_LOW, quoteUsdc6, 0);

        l.collect();

        assertEq(t.balance + c.balance, ArgusUnits.toNative18(quoteUsdc6));
        assertEq(t.balance, ArgusUnits.toNative18((quoteUsdc6 * bps) / ArgusConstants.BPS));
        assertEq(address(l).balance, 0);
    }

    /*//////////////////////////////////////////////////////////////////////
                          THE NO-ESCAPE-HATCH ENUMERATION

        The load-bearing test in this file. Everything else checks that the
        locker does the right thing with the fees; this checks that nothing
        was ever added that could move the PRINCIPAL.

        It reads the compiled artifact rather than the source, so it sees
        inherited and auto-generated functions too, and it asserts EXACT set
        equality: adding any external function to ArgusFeeLocker - however
        innocuous - turns this red and forces the addition to be argued for
        here rather than waved through in review.
    //////////////////////////////////////////////////////////////////////*/

    function test_externalSurfaceIsExactlyAsIntended() public view {
        string memory json = vm.readFile("out/ArgusFeeLocker.sol/ArgusFeeLocker.json");
        string[] memory actual = vm.parseJsonKeys(json, ".methodIdentifiers");

        // The entire intended external surface. Four of these change state
        // (initialize, bindPosition, collect, claim); the rest are views and
        // auto-generated getters. NONE of them can move the position NFT or the
        // liquidity behind it, and that is the property being frozen here.
        string[15] memory expected = [
            "bindPosition(uint256,address,address)",
            "claim()",
            "claimableNative18(address)",
            "collect()",
            "creator()",
            "initialize(address,address,address,uint16)",
            "onERC721Received(address,address,uint256,bytes)",
            "pool()",
            "portal()",
            "positionId()",
            "positionManager()",
            "quoteIsToken0()",
            "token()",
            "treasury()",
            "treasuryBps()"
        ];

        assertEq(actual.length, expected.length, "the external surface changed size");

        for (uint256 i; i < expected.length; ++i) {
            assertTrue(_has(actual, expected[i]), string.concat("missing from the artifact: ", expected[i]));
        }
        for (uint256 i; i < actual.length; ++i) {
            bool intended;
            for (uint256 j; j < expected.length; ++j) {
                if (_eq(actual[i], expected[j])) {
                    intended = true;
                    break;
                }
            }
            assertTrue(intended, string.concat("UNINTENDED external function: ", actual[i]));
        }
    }

    /// @dev A second, independent net over the same surface, by NAME rather than
    ///      by exact signature. The set-equality test above catches any
    ///      addition; this one says out loud which additions are forbidden, so a
    ///      failure explains itself instead of just reporting a count mismatch.
    ///      Case-sensitive, hence both spellings of each.
    function test_noEscapeHatchByAnyName() public view {
        string memory json = vm.readFile("out/ArgusFeeLocker.sol/ArgusFeeLocker.json");
        string[] memory sigs = vm.parseJsonKeys(json, ".methodIdentifiers");

        string[17] memory forbidden = [
            "withdraw",
            "Withdraw",
            "rescue",
            "Rescue",
            "sweep",
            "Sweep",
            "emergency",
            "Emergency",
            "transferPosition",
            "setOwner",
            "transferOwnership",
            "decreaseLiquidity",
            "safeTransferFrom",
            "transferFrom",
            "burnPosition",
            "unlock",
            // The one that does not read as an escape hatch. Uniswap's position
            // manager inherits `ERC721Permit`, and against a CONTRACT owner its
            // `permit` resolves the owner's signature through
            // `IERC1271(owner).isValidSignature`. An ERC-1271 entry point here -
            // added for a Safe-style flow, or inherited from some helper - is
            // therefore an approval path onto the locked position, reachable by
            // anyone who can make it return the magic value. It reverts today
            // only because there is nothing at that selector to call.
            "isValidSignature"
        ];

        for (uint256 i; i < sigs.length; ++i) {
            for (uint256 j; j < forbidden.length; ++j) {
                assertFalse(
                    vm.contains(sigs[i], forbidden[j]),
                    string.concat("escape hatch shaped function: ", sigs[i])
                );
            }
        }
    }

    /// @dev `methodIdentifiers` cannot see a `fallback()`, and a fallback is a
    ///      perfectly good escape hatch - it can be made to forward an arbitrary
    ///      call. So walk the ABI itself and assert the shape: exactly the 15
    ///      functions above, exactly one `receive`, and no `fallback` at all.
    function test_abiHasNoFallbackAndOnlyTheExpectedFunctionCount() public view {
        string memory json = vm.readFile("out/ArgusFeeLocker.sol/ArgusFeeLocker.json");

        uint256 functions;
        uint256 receives;
        uint256 fallbacks;

        for (uint256 i; i < 256; ++i) {
            string memory key = string.concat(".abi[", vm.toString(i), "]");
            if (!vm.keyExistsJson(json, key)) break;

            bytes32 kind = keccak256(bytes(vm.parseJsonString(json, string.concat(key, ".type"))));
            if (kind == keccak256(bytes("function"))) ++functions;
            else if (kind == keccak256(bytes("receive"))) ++receives;
            else if (kind == keccak256(bytes("fallback"))) ++fallbacks;
        }

        assertEq(functions, 15, "function count changed");
        assertEq(receives, 1, "there should be exactly one receive()");
        assertEq(fallbacks, 0, "a fallback() is an escape hatch");
    }

    function _has(string[] memory haystack, string memory needle) internal pure returns (bool) {
        for (uint256 i; i < haystack.length; ++i) {
            if (_eq(haystack[i], needle)) return true;
        }
        return false;
    }

    function _eq(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
