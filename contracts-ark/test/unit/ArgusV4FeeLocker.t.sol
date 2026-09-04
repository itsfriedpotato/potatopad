// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4FeeLocker, IV4PositionManager, V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusConstants, ArgusErrors} from "../../src/types/ArgusTypes.sol";

interface IVmDeal {
    function deal(address who, uint256 newBalance) external;
}

/*//////////////////////////////////////////////////////////////////////////
                                  FIXTURES

    Self-contained, for the same reason `ArgusFeeLocker.t.sol` gives: the
    shared `test/utils/Fixtures.sol` has close cousins of MockArcUsdc and the
    native rejector, and this suite would rather carry its own copies than
    grow a dependency on a file other work is editing.
//////////////////////////////////////////////////////////////////////////*/

/// @notice Arc's `0x3600...0000`, modelled honestly: `balanceOf` is a 6-decimal
///         VIEW of the native balance, and `transfer` MOVES that native balance.
///
/// @dev Etched over the real address. The locker's whole quote path depends on
///      the identity "the PoolManager paying us USDC IS a native credit at 1e12
///      the size" - a mock that kept its own ledger would let a wrong-scale push
///      pass, because nothing would connect the ERC-20 number to the wei the
///      locker then sends out.
///
///      NOTE WHAT THIS DOES NOT MODEL, because one of this PR's decisions turns
///      on it: a real `0x3600` transfer moves the recipient's balance without
///      invoking its `receive()`, and so does `vm.deal`. So NOTHING in this unit
///      suite can distinguish "the locker needs no `receive()`" from "the mock
///      never calls one". That distinction is settled on the fork, against the
///      real PoolManager, in `test/fork/ArgusV4FeeLockerFork.t.sol`.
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
contract MockLaunchToken is ERC20 {
    uint8 public burnMode; // 0 = fine, 1 = returns false, 2 = reverts

    error BurnRefused();

    constructor() ERC20("Argus V4 Mock", "AV4M") {}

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

/// @notice Enough of Uniswap v4's PositionManager to own a position, answer the
///         three views the locker reads, and pay fees out of a real balance.
///
/// @dev IT IS ALSO AN INSTRUMENT. `modifyLiquidities` DECODES the action
///      bytestring the locker built and records what it found, so a test can
///      assert on the encoding rather than on the fact that a mock did not
///      complain. It refuses an action byte it does not implement with
///      `UnsupportedAction`, the same shape the real PositionManager uses, so a
///      mis-encoded action cannot pass as an authorisation problem.
///
///      What it does NOT model, and cannot: the PositionManager's own
///      `onlyIfApproved`, `ReentrancyLock`, `SlippageCheck` and the PoolManager's
///      delta accounting. Every claim that depends on those is measured on the
///      fork against the real deployment.
contract MockV4Posm {
    uint8 internal constant ACTION_DECREASE_LIQUIDITY = 0x01;
    uint8 internal constant ACTION_TAKE_PAIR = 0x11;

    mapping(uint256 => address) internal _owner;
    mapping(uint256 => V4PoolKey) internal _key;
    mapping(uint256 => uint128) internal _liquidity;

    uint256 public owed0;
    uint256 public owed1;

    // ---- what the last `modifyLiquidities` actually carried -----------------
    uint256 public lastActionCount;
    uint8 public lastAction0;
    uint8 public lastAction1;
    uint256 public lastTokenId;
    uint256 public lastLiquidity;
    uint128 public lastAmount0Min;
    uint128 public lastAmount1Min;
    uint256 public lastHookDataLength;
    address public lastCurrency0;
    address public lastCurrency1;
    address public lastRecipient;
    address public lastCaller;
    uint256 public lastDeadline;
    uint256 public modifyCalls;

    error Nonexistent();
    error UnsupportedAction(uint256 action);

    function mintTo(address to, uint256 tokenId, V4PoolKey memory key, uint128 liquidity) external {
        _owner[tokenId] = to;
        _key[tokenId] = key;
        _liquidity[tokenId] = liquidity;
    }

    function setOwed(uint256 a0, uint256 a1) external {
        owed0 = a0;
        owed1 = a1;
    }

    function ownerOf(uint256 tokenId) external view returns (address) {
        address o = _owner[tokenId];
        if (o == address(0)) revert Nonexistent();
        return o;
    }

    function getPoolAndPositionInfo(uint256 tokenId) external view returns (V4PoolKey memory, uint256) {
        return (_key[tokenId], 0);
    }

    function getPositionLiquidity(uint256 tokenId) external view returns (uint128) {
        return _liquidity[tokenId];
    }

    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable {
        modifyCalls++;
        lastCaller = msg.sender;
        lastDeadline = deadline;

        (bytes memory actions, bytes[] memory params) = abi.decode(unlockData, (bytes, bytes[]));
        lastActionCount = actions.length;
        require(actions.length == params.length, "mock: length mismatch");
        require(actions.length == 2, "mock: expected two actions");

        lastAction0 = uint8(actions[0]);
        lastAction1 = uint8(actions[1]);
        if (lastAction0 != ACTION_DECREASE_LIQUIDITY) revert UnsupportedAction(lastAction0);
        if (lastAction1 != ACTION_TAKE_PAIR) revert UnsupportedAction(lastAction1);

        bytes memory hookData;
        (lastTokenId, lastLiquidity, lastAmount0Min, lastAmount1Min, hookData) =
            abi.decode(params[0], (uint256, uint256, uint128, uint128, bytes));
        lastHookDataLength = hookData.length;

        (lastCurrency0, lastCurrency1, lastRecipient) = abi.decode(params[1], (address, address, address));

        if (_owner[lastTokenId] != msg.sender) revert("mock: not owner");

        // The real thing decreases principal when told to; this one models that
        // faithfully so a smuggled non-zero cannot look inert.
        _liquidity[lastTokenId] -= uint128(lastLiquidity);

        uint256 a0 = owed0;
        uint256 a1 = owed1;
        owed0 = 0;
        owed1 = 0;
        if (a0 != 0) require(IERC20(lastCurrency0).transfer(lastRecipient, a0), "mock: c0");
        if (a1 != 0) require(IERC20(lastCurrency1).transfer(lastRecipient, a1), "mock: c1");
    }

    /// @dev THE POSITIVE CONTROL for the "the zero is unreachable" test: the same
    ///      mock, the same decode path, driven with a non-zero liquidity, must
    ///      really move the principal. Without it, `lastLiquidity == 0` could
    ///      mean the decoder is broken.
    function decreaseAsOwner(uint256 tokenId, uint256 liquidity, address c0, address c1) external {
        bytes memory actions = abi.encodePacked(ACTION_DECREASE_LIQUIDITY, ACTION_TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(tokenId, liquidity, uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(c0, c1, msg.sender);
        _liquidity[tokenId] -= uint128(liquidity);
        lastLiquidity = liquidity;
        actions;
        params;
    }

    receive() external payable {}
}

/// @notice A fee destination that can accept, refuse, or eat gas on demand.
///
/// @dev All three matter. Refusing is Arc's runtime blocklist, which reverts a
///      native send inside the EVM - the reason parking is mandatory rather than
///      defensive. Eating gas is the griefing cousin: a revert costs the sender
///      nothing, an out-of-gas costs them everything forwarded, and only a
///      bounded stipend stops one recipient dictating the gas limit of a
///      permissionless crank.
contract ConfigurableReceiver {
    uint8 public mode; // 0 = accept, 1 = revert, 2 = burn gas, 3 = re-enter collect()
    uint256 public burnGas = 200_000;
    uint256 public received;
    uint256 private _round;

    address public reenterTarget;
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
        return ArgusV4FeeLocker(locker).claim();
    }

    receive() external payable {
        if (mode == 1) revert Refused();
        if (mode == 3) {
            reentryAttempted = true;
            try ArgusV4FeeLocker(reenterTarget).collect() returns (uint256, uint256) {
                reentrySucceeded = true;
            } catch {}
        }
        if (mode == 2) {
            uint256 start = gasleft();
            uint256 target = burnGas;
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

/// @notice A contract that has both of the things the locker must not have.
///
/// @dev GROUND RULE 4. `test_abiHasNoFallbackNoReceiveAndOnlyTheExpectedFunctionCount`
///      reports an ABSENCE, and an absence is worth nothing unless the same
///      measurement is shown returning a PRESENCE. The v3 locker's artifact
///      supplies the `receive` half of that control (it has exactly one); no
///      artifact in this repo has a `fallback`, so this one exists to be the
///      thing the walker finds.
contract DefectiveShape {
    function aFunction() external {}

    receive() external payable {}

    fallback() external payable {}
}

/*//////////////////////////////////////////////////////////////////////////
                                   TESTS
//////////////////////////////////////////////////////////////////////////*/

contract ArgusV4FeeLockerTest is Test {
    /// @dev Both are all-digit hex, so they need no EIP-55 checksum, and they
    ///      straddle `0x3600...0000` on purpose. Roughly one launched token in
    ///      five really does sort below the quote asset on Arc, and a locker
    ///      that only ever met the common ordering would price its own payouts
    ///      upside down on the other one without a single test going red.
    address internal constant TOKEN_LOW = 0x0000000000000000000000000000000000000101;
    address internal constant TOKEN_HIGH = 0x9999999999999999999999999999999999999999;

    uint24 internal constant FEE = 10_000;
    int24 internal constant SPACING = 200;
    uint256 internal constant TOKEN_ID = 7;
    uint128 internal constant LIQ = 5e15;

    /// @dev 30/70 rather than 50/50: a symmetric split cannot tell a swapped
    ///      pair of arguments from a correct one.
    uint16 internal constant TREASURY_BPS = 3_000;

    ArgusV4FeeLocker internal impl;
    MockV4Posm internal posm;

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

        // The premise of the whole ordering half of this suite.
        assertLt(uint160(TOKEN_LOW), uint160(ArgusUnits.USDC), "TOKEN_LOW must sort below the quote asset");
        assertGt(uint160(TOKEN_HIGH), uint160(ArgusUnits.USDC), "TOKEN_HIGH must sort above the quote asset");

        impl = new ArgusV4FeeLocker();
        posm = new MockV4Posm();
    }

    // ------------------------------------------------------------ helpers --

    function _newLocker(address treasury_, address creator_, uint16 bps)
        internal
        returns (ArgusV4FeeLocker l)
    {
        // The test contract is the Portal: it clones and initializes in one go.
        l = ArgusV4FeeLocker(Clones.clone(address(impl)));
        l.initialize(IV4PositionManager(address(posm)), treasury_, creator_, bps);
    }

    function _keyFor(address launchToken, address hooks) internal pure returns (V4PoolKey memory k) {
        (address c0, address c1) =
            launchToken < ArgusUnits.USDC ? (launchToken, ArgusUnits.USDC) : (ArgusUnits.USDC, launchToken);
        k = V4PoolKey({currency0: c0, currency1: c1, fee: FEE, tickSpacing: SPACING, hooks: hooks});
    }

    function _bind(ArgusV4FeeLocker l, address launchToken) internal {
        posm.mintTo(address(l), TOKEN_ID, _keyFor(launchToken, address(0)), LIQ);
        l.bindPosition(TOKEN_ID, launchToken);
    }

    function _launch(address launchToken, uint16 bps) internal returns (ArgusV4FeeLocker l) {
        l = _newLocker(treasury, creator, bps);
        _bind(l, launchToken);
    }

    /// @dev Fund the position manager with the fees it is about to hand over and
    ///      register them as owed, in the pool's own ordering.
    function _accrue(address launchToken, uint256 quoteUsdc6, uint256 tokenAmount18) internal {
        vm.deal(address(posm), address(posm).balance + ArgusUnits.toNative18(quoteUsdc6));
        MockLaunchToken(launchToken).mint(address(posm), tokenAmount18);

        bool quoteIsToken0 = ArgusUnits.USDC < launchToken;
        if (quoteIsToken0) {
            posm.setOwed(quoteUsdc6, tokenAmount18);
        } else {
            posm.setOwed(tokenAmount18, quoteUsdc6);
        }
    }

    /*//////////////////////////////////////////////////////////////
                            INITIALIZATION
    //////////////////////////////////////////////////////////////*/

    function test_initializeStoresEverythingAndSetsPortalToTheCaller() public {
        ArgusV4FeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        assertEq(l.portal(), address(this), "portal is the caller");
        assertEq(address(l.positionManager()), address(posm));
        assertEq(l.treasury(), treasury);
        assertEq(l.creator(), creator);
        assertEq(l.treasuryBps(), TREASURY_BPS);
        assertEq(l.positionId(), 0, "nothing bound yet");
    }

    function test_theImplementationItselfCanNeverBeInitialized() public {
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        impl.initialize(IV4PositionManager(address(posm)), treasury, creator, TREASURY_BPS);
    }

    function test_initializeIsOneShot() public {
        ArgusV4FeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        l.initialize(IV4PositionManager(address(posm)), treasury, creator, TREASURY_BPS);
    }

    function test_initializeRejectsEveryZeroAddress() public {
        ArgusV4FeeLocker a = ArgusV4FeeLocker(Clones.clone(address(impl)));
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        a.initialize(IV4PositionManager(address(0)), treasury, creator, TREASURY_BPS);

        ArgusV4FeeLocker b = ArgusV4FeeLocker(Clones.clone(address(impl)));
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        b.initialize(IV4PositionManager(address(posm)), address(0), creator, TREASURY_BPS);

        ArgusV4FeeLocker c = ArgusV4FeeLocker(Clones.clone(address(impl)));
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        c.initialize(IV4PositionManager(address(posm)), treasury, address(0), TREASURY_BPS);
    }

    function test_initializeRejectsAShareAbove10000() public {
        ArgusV4FeeLocker l = ArgusV4FeeLocker(Clones.clone(address(impl)));
        vm.expectRevert(ArgusV4FeeLocker.InvalidTreasuryShare.selector);
        l.initialize(IV4PositionManager(address(posm)), treasury, creator, ArgusConstants.BPS + 1);
    }

    /*//////////////////////////////////////////////////////////////
                              BINDPOSITION
    //////////////////////////////////////////////////////////////*/

    function test_bindReadsTheOrderingOutOfThePositionsOwnPoolKey() public {
        ArgusV4FeeLocker high = _launch(TOKEN_HIGH, TREASURY_BPS);
        assertTrue(high.quoteIsToken0(), "USDC sorts below TOKEN_HIGH so it is currency0");
        assertEq(high.token(), TOKEN_HIGH);
        assertEq(high.positionId(), TOKEN_ID);

        ArgusV4FeeLocker low = _launch(TOKEN_LOW, TREASURY_BPS);
        assertFalse(low.quoteIsToken0(), "TOKEN_LOW sorts below USDC so the token is currency0");
    }

    function test_bindEmitsThePoolIdRatherThanStoringAPoolAddress() public {
        ArgusV4FeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        V4PoolKey memory k = _keyFor(TOKEN_HIGH, address(0));
        posm.mintTo(address(l), TOKEN_ID, k, LIQ);

        vm.expectEmit(true, true, true, true, address(l));
        emit ArgusV4FeeLocker.PositionBound(TOKEN_ID, TOKEN_HIGH, keccak256(abi.encode(k)));
        l.bindPosition(TOKEN_ID, TOKEN_HIGH);
    }

    function test_bindIsPortalOnly() public {
        ArgusV4FeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        posm.mintTo(address(l), TOKEN_ID, _keyFor(TOKEN_HIGH, address(0)), LIQ);

        vm.prank(address(0xBAD));
        vm.expectRevert(ArgusErrors.OnlyPortal.selector);
        l.bindPosition(TOKEN_ID, TOKEN_HIGH);
    }

    function test_bindIsOneShot() public {
        ArgusV4FeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        posm.mintTo(address(l), TOKEN_ID + 1, _keyFor(TOKEN_HIGH, address(0)), LIQ);
        vm.expectRevert(ArgusV4FeeLocker.PositionAlreadyBound.selector);
        l.bindPosition(TOKEN_ID + 1, TOKEN_HIGH);
    }

    function test_bindRejectsZeroArguments() public {
        ArgusV4FeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        vm.expectRevert(ArgusV4FeeLocker.WrongPosition.selector);
        l.bindPosition(0, TOKEN_HIGH);
        vm.expectRevert(ArgusV4FeeLocker.WrongPosition.selector);
        l.bindPosition(TOKEN_ID, address(0));
    }

    function test_bindRejectsAPositionThisLockerDoesNotHold() public {
        ArgusV4FeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        posm.mintTo(address(0xF00D), TOKEN_ID, _keyFor(TOKEN_HIGH, address(0)), LIQ);
        vm.expectRevert(ArgusV4FeeLocker.NotPositionOwner.selector);
        l.bindPosition(TOKEN_ID, TOKEN_HIGH);
    }

    /// @notice THE CONDITION THE NO-RESCUE POSTURE RESTS ON, asserted.
    ///
    /// @dev The positive control is the line under it: the identical position
    ///      with `hooks = address(0)` binds. Without that, this test would pass
    ///      against a `bindPosition` that refused everything.
    function test_bindRefusesAHookedPool() public {
        address hook = address(0x00000000000000000000000000000000000000C0);

        ArgusV4FeeLocker hooked = _newLocker(treasury, creator, TREASURY_BPS);
        posm.mintTo(address(hooked), TOKEN_ID, _keyFor(TOKEN_HIGH, hook), LIQ);
        vm.expectRevert(abi.encodeWithSelector(ArgusV4FeeLocker.HookedPoolNotSupported.selector, hook));
        hooked.bindPosition(TOKEN_ID, TOKEN_HIGH);

        ArgusV4FeeLocker clean = _newLocker(treasury, creator, TREASURY_BPS);
        posm.mintTo(address(clean), TOKEN_ID, _keyFor(TOKEN_HIGH, address(0)), LIQ);
        clean.bindPosition(TOKEN_ID, TOKEN_HIGH);
        assertEq(clean.positionId(), TOKEN_ID, "control: the unhooked twin must bind");
    }

    function test_bindRejectsAPairThatIsNotTokenAndUsdc_bothOrderings() public {
        // Quote leg is not USDC.
        ArgusV4FeeLocker a = _newLocker(treasury, creator, TREASURY_BPS);
        posm.mintTo(
            address(a),
            TOKEN_ID,
            V4PoolKey({
                currency0: TOKEN_LOW, currency1: TOKEN_HIGH, fee: FEE, tickSpacing: SPACING, hooks: address(0)
            }),
            LIQ
        );
        vm.expectRevert(ArgusV4FeeLocker.PairMismatch.selector);
        a.bindPosition(TOKEN_ID, TOKEN_LOW);

        // Right pair, wrong `token_` - the cross-check the argument exists for.
        // USDC is currency0 here, so this exercises the quoteIs0 branch.
        ArgusV4FeeLocker b = _newLocker(treasury, creator, TREASURY_BPS);
        posm.mintTo(address(b), TOKEN_ID, _keyFor(TOKEN_HIGH, address(0)), LIQ);
        vm.expectRevert(ArgusV4FeeLocker.PairMismatch.selector);
        b.bindPosition(TOKEN_ID, address(0xDEAD));

        // And the reversed ordering: token is currency0.
        ArgusV4FeeLocker c = _newLocker(treasury, creator, TREASURY_BPS);
        posm.mintTo(address(c), TOKEN_ID, _keyFor(TOKEN_LOW, address(0)), LIQ);
        vm.expectRevert(ArgusV4FeeLocker.PairMismatch.selector);
        c.bindPosition(TOKEN_ID, address(0x0000000000000000000000000000000000000102));
    }

    function test_bindRejectsAnEmptyPosition() public {
        ArgusV4FeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        posm.mintTo(address(l), TOKEN_ID, _keyFor(TOKEN_HIGH, address(0)), 0);
        vm.expectRevert(ArgusV4FeeLocker.PositionHasNoLiquidity.selector);
        l.bindPosition(TOKEN_ID, TOKEN_HIGH);
    }

    /*//////////////////////////////////////////////////////////////
                           THE COLLECT ENCODING

        v4 has no `collect`; the harvest is an action bytestring. It cannot
        be verified by reading the source, so it is verified by decoding what
        the locker actually sent.
    //////////////////////////////////////////////////////////////*/

    function test_collectSendsDecreaseZeroThenTakePairToItself() public {
        ArgusV4FeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        _accrue(TOKEN_HIGH, 50_000, 1e18);

        vm.prank(cranker);
        l.collect();

        assertEq(posm.modifyCalls(), 1, "exactly one modifyLiquidities");
        assertEq(
            posm.lastCaller(), address(l), "the locker must be the caller - POSM authorises on msgSender"
        );
        assertEq(posm.lastActionCount(), 2, "two actions");
        assertEq(posm.lastAction0(), 0x01, "DECREASE_LIQUIDITY");
        assertEq(posm.lastAction1(), 0x11, "TAKE_PAIR");
        assertEq(posm.lastTokenId(), TOKEN_ID);
        assertEq(posm.lastLiquidity(), 0, "the harvest must decrease ZERO liquidity");
        assertEq(posm.lastAmount0Min(), 0);
        assertEq(posm.lastAmount1Min(), 0);
        assertEq(posm.lastHookDataLength(), 0);
        assertEq(posm.lastCurrency0(), ArgusUnits.USDC, "currency0 for TOKEN_HIGH is USDC");
        assertEq(posm.lastCurrency1(), TOKEN_HIGH);
        assertEq(posm.lastRecipient(), address(l), "fees must land on the locker, not the cranker");
        assertEq(posm.lastDeadline(), block.timestamp);
    }

    function test_collectEncodesTheReversedOrderingToo() public {
        ArgusV4FeeLocker l = _launch(TOKEN_LOW, TREASURY_BPS);
        _accrue(TOKEN_LOW, 50_000, 1e18);
        l.collect();
        assertEq(posm.lastCurrency0(), TOKEN_LOW, "token sorts below USDC so it is currency0");
        assertEq(posm.lastCurrency1(), ArgusUnits.USDC);
    }

    /// @notice The literal zero is a constant in bytecode, and nothing a caller
    ///         supplies reaches it.
    ///
    /// @dev Solidity ignores trailing calldata on a zero-argument function, so
    ///      four values - including the exact principal - are appended to
    ///      `collect()` and the position must be untouched after each. The
    ///      positive control on the last lines drives the SAME mock decode path
    ///      with a real non-zero liquidity and watches the principal fall, so a
    ///      green result here cannot mean "the mock never moves anything".
    function test_theZeroLiquidityIsUnreachableAsAParameter() public {
        ArgusV4FeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);

        uint256[4] memory smuggled = [uint256(1), uint256(LIQ), type(uint256).max, uint256(1e18)];
        for (uint256 i; i < smuggled.length; ++i) {
            (bool ok,) = address(l).call(abi.encodePacked(l.collect.selector, smuggled[i]));
            assertTrue(ok, "collect() with trailing calldata should still succeed");
            assertEq(posm.lastLiquidity(), 0, "a smuggled word reached the liquidity argument");
            assertEq(posm.getPositionLiquidity(TOKEN_ID), LIQ, "principal moved");
        }

        // POSITIVE CONTROL: the same decode path, a real parameter, and it empties.
        posm.decreaseAsOwner(TOKEN_ID, 1e15, ArgusUnits.USDC, TOKEN_HIGH);
        assertEq(posm.getPositionLiquidity(TOKEN_ID), LIQ - 1e15, "control: the mock CAN move principal");
    }

    /*//////////////////////////////////////////////////////////////
                          COLLECT - THE MONEY
    //////////////////////////////////////////////////////////////*/

    function test_collectRevertsBeforeAnythingIsBound() public {
        ArgusV4FeeLocker l = _newLocker(treasury, creator, TREASURY_BPS);
        vm.expectRevert(ArgusV4FeeLocker.PositionNotBound.selector);
        l.collect();
    }

    function test_collectWithNothingAccruedSucceeds() public {
        ArgusV4FeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        (uint256 a0, uint256 a1) = l.collect();
        assertEq(a0, 0);
        assertEq(a1, 0);
        assertEq(treasury.balance, 0);
        assertEq(creator.balance, 0);
    }

    function test_collectSplitsTheQuoteAndBurnsTheTokenSide() public {
        ArgusV4FeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        uint256 quoteUsdc6 = 1_000_000; // 1 USDC
        uint256 tokenFees18 = 4e18;
        _accrue(TOKEN_HIGH, quoteUsdc6, tokenFees18);

        vm.prank(cranker);
        (uint256 a0, uint256 a1) = l.collect();

        assertEq(a0, quoteUsdc6, "amount0 is the quote leg here, in 6dp");
        assertEq(a1, tokenFees18, "amount1 is the token leg, in 18dp");

        assertEq(treasury.balance, ArgusUnits.toNative18(quoteUsdc6 * TREASURY_BPS / ArgusConstants.BPS));
        assertEq(creator.balance, ArgusUnits.toNative18(quoteUsdc6) - treasury.balance);
        assertEq(address(l).balance, 0, "no quote residue left behind");

        assertEq(
            IERC20(TOKEN_HIGH).balanceOf(ArgusConstants.DEAD), tokenFees18, "the token side was not burned"
        );
        assertEq(IERC20(TOKEN_HIGH).balanceOf(address(l)), 0, "tokens left on the locker");
        assertEq(cranker.balance, 0, "the cranker must earn nothing");
    }

    /// @dev The delta, not the balance. A locker sitting on somebody's parked
    ///      fees must not re-pay them to whoever cranks next.
    function test_collectDistributesThisCallsProceedsAndNotTheBalance() public {
        ArgusV4FeeLocker l = _newLocker(treasury, address(new ConfigurableReceiver()), TREASURY_BPS);
        ConfigurableReceiver rc = ConfigurableReceiver(payable(l.creator()));
        rc.setMode(1); // refuse, so the creator's share parks on the locker
        _bind(l, TOKEN_HIGH);

        _accrue(TOKEN_HIGH, 1_000_000, 0);
        l.collect();

        uint256 parked = l.claimableNative18(address(rc));
        assertGt(parked, 0, "nothing parked - the rest of this test proves nothing");
        assertEq(address(l).balance, parked, "the locker holds exactly the parked amount");

        uint256 treasuryBefore = treasury.balance;
        _accrue(TOKEN_HIGH, 500_000, 0);
        l.collect();

        assertEq(
            treasury.balance - treasuryBefore,
            ArgusUnits.toNative18((uint256(500_000) * TREASURY_BPS) / ArgusConstants.BPS),
            "the second crank paid out of the parked balance"
        );
        assertEq(l.claimableNative18(address(rc)), parked + ArgusUnits.toNative18(350_000));
    }

    function testFuzz_splitIsExactAndLossless(uint96 rawQuoteUsdc6, uint16 rawBps) public {
        uint16 bps = uint16(bound(rawBps, 0, ArgusConstants.BPS));
        uint256 quoteUsdc6 = bound(rawQuoteUsdc6, 0, 1e24);

        address t = makeAddr("fuzzTreasury");
        address c = makeAddr("fuzzCreator");
        ArgusV4FeeLocker l = _newLocker(t, c, bps);
        _bind(l, TOKEN_HIGH);
        _accrue(TOKEN_HIGH, quoteUsdc6, 0);

        l.collect();

        assertEq(t.balance + c.balance, ArgusUnits.toNative18(quoteUsdc6), "nothing created, nothing lost");
        assertEq(t.balance, ArgusUnits.toNative18((quoteUsdc6 * bps) / ArgusConstants.BPS), "treasury share");
        assertTrue(ArgusUnits.isRepresentable(t.balance), "treasury share is 1e12-clean");
        assertTrue(ArgusUnits.isRepresentable(c.balance), "creator share is 1e12-clean");
        assertEq(address(l).balance, 0, "no residue left behind");
    }

    function testFuzz_splitIsExactAndLossless_reversedOrdering(uint96 rawQuoteUsdc6, uint16 rawBps) public {
        uint16 bps = uint16(bound(rawBps, 0, ArgusConstants.BPS));
        uint256 quoteUsdc6 = bound(rawQuoteUsdc6, 0, 1e24);

        address t = makeAddr("fuzzTreasury2");
        address c = makeAddr("fuzzCreator2");
        ArgusV4FeeLocker l = _newLocker(t, c, bps);
        _bind(l, TOKEN_LOW);
        assertFalse(l.quoteIsToken0());
        _accrue(TOKEN_LOW, quoteUsdc6, 0);

        l.collect();

        assertEq(t.balance + c.balance, ArgusUnits.toNative18(quoteUsdc6));
        assertEq(t.balance, ArgusUnits.toNative18((quoteUsdc6 * bps) / ArgusConstants.BPS));
        assertEq(address(l).balance, 0);
    }

    /*//////////////////////////////////////////////////////////////
                          PARK, CLAIM, AND GRIEF
    //////////////////////////////////////////////////////////////*/

    function test_aRefusingRecipientParksAndDoesNotBrickTheOtherParty() public {
        ConfigurableReceiver bad = new ConfigurableReceiver();
        bad.setMode(1);
        ArgusV4FeeLocker l = _newLocker(address(bad), creator, TREASURY_BPS);
        _bind(l, TOKEN_HIGH);
        _accrue(TOKEN_HIGH, 1_000_000, 0);

        l.collect();

        uint256 expectedTreasury =
            ArgusUnits.toNative18((uint256(1_000_000) * TREASURY_BPS) / ArgusConstants.BPS);
        assertEq(l.claimableNative18(address(bad)), expectedTreasury, "the refused share must park");
        assertEq(creator.balance, ArgusUnits.toNative18(700_000), "the OTHER party must still be paid");

        // And it is claimable once the recipient stops refusing.
        bad.setMode(0);
        bad.claimFrom(address(l));
        assertEq(bad.received(), expectedTreasury);
        assertEq(l.claimableNative18(address(bad)), 0);
    }

    function test_aGasBurningRecipientCannotDictateTheCrankGasLimit() public {
        ConfigurableReceiver hog = new ConfigurableReceiver();
        hog.setMode(2);
        hog.setBurnGas(5_000_000);
        ArgusV4FeeLocker l = _newLocker(address(hog), creator, TREASURY_BPS);
        _bind(l, TOKEN_HIGH);
        _accrue(TOKEN_HIGH, 1_000_000, 0);

        uint256 g = gasleft();
        l.collect();
        uint256 used = g - gasleft();

        assertLt(used, 1_000_000, "the stipend did not bound the push");
        assertGt(l.claimableNative18(address(hog)), 0, "the out-of-gas push must park");
        assertEq(creator.balance, ArgusUnits.toNative18(700_000), "the other party is still paid");
    }

    function test_aReentrantRecipientCannotReEnterCollect() public {
        ConfigurableReceiver evil = new ConfigurableReceiver();
        ArgusV4FeeLocker l = _newLocker(address(evil), creator, TREASURY_BPS);
        evil.setMode(3);
        evil.setReenterTarget(address(l));
        _bind(l, TOKEN_HIGH);
        _accrue(TOKEN_HIGH, 1_000_000, 0);

        l.collect();

        assertTrue(evil.reentryAttempted(), "the attack never fired - this test proves nothing");
        assertFalse(evil.reentrySucceeded(), "collect() was re-entered");
    }

    function test_claimRevertsWithNothingParked() public {
        ArgusV4FeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        vm.prank(cranker);
        vm.expectRevert(ArgusV4FeeLocker.NothingToClaim.selector);
        l.claim();
    }

    function test_claimPaysOnlyTheCaller() public {
        ConfigurableReceiver bad = new ConfigurableReceiver();
        bad.setMode(1);
        ArgusV4FeeLocker l = _newLocker(address(bad), creator, TREASURY_BPS);
        _bind(l, TOKEN_HIGH);
        _accrue(TOKEN_HIGH, 1_000_000, 0);
        l.collect();

        // A stranger cannot claim somebody else's park.
        vm.prank(cranker);
        vm.expectRevert(ArgusV4FeeLocker.NothingToClaim.selector);
        l.claim();
        assertGt(l.claimableNative18(address(bad)), 0, "the park is still there");
    }

    /*//////////////////////////////////////////////////////////////
                             THE BURN LEG
    //////////////////////////////////////////////////////////////*/

    function test_aBurnThatReturnsFalseDoesNotBrickTheQuotePayout() public {
        ArgusV4FeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        MockLaunchToken(TOKEN_HIGH).setBurnMode(1);
        _accrue(TOKEN_HIGH, 1_000_000, 4e18);

        vm.expectEmit(true, true, true, true, address(l));
        emit ArgusV4FeeLocker.TokenBurnFailed(4e18);
        l.collect();

        assertEq(treasury.balance, ArgusUnits.toNative18(300_000), "the quote payout must survive");
        assertEq(IERC20(TOKEN_HIGH).balanceOf(address(l)), 4e18, "the tokens stay put");
    }

    function test_aBurnThatRevertsDoesNotBrickTheQuotePayout() public {
        ArgusV4FeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        MockLaunchToken(TOKEN_HIGH).setBurnMode(2);
        _accrue(TOKEN_HIGH, 1_000_000, 4e18);

        l.collect();

        assertEq(treasury.balance, ArgusUnits.toNative18(300_000));
        assertEq(IERC20(TOKEN_HIGH).balanceOf(address(l)), 4e18);

        // And a later crank retries it, which is why the burn reads the BALANCE.
        MockLaunchToken(TOKEN_HIGH).setBurnMode(0);
        _accrue(TOKEN_HIGH, 0, 1e18);
        l.collect();
        assertEq(
            IERC20(TOKEN_HIGH).balanceOf(ArgusConstants.DEAD), 5e18, "the retry did not sweep the backlog"
        );
    }

    /*//////////////////////////////////////////////////////////////
                      THE NO-ESCAPE-HATCH ENUMERATION

        The load-bearing test in this file. Everything else checks that the
        locker does the right thing with the fees; this checks that nothing
        was ever added that could move the PRINCIPAL.

        It reads the compiled artifact rather than the source, so it sees
        inherited and auto-generated functions too, and it asserts EXACT set
        equality: adding any external function to ArgusV4FeeLocker - however
        innocuous - turns this red and forces the addition to be argued for
        here rather than waved through in review.
    //////////////////////////////////////////////////////////////*/

    /// @notice THIRTEEN functions, no `receive`, no `fallback`.
    ///
    /// @dev SMALLER THAN THE v3 LOCKER'S FIFTEEN, and the difference is three
    ///      deliberate removals, each with a measurement behind it. The
    ///      constraints document is explicit that a surface LARGER than the v3
    ///      locker's would be a finding about the design rather than a fact
    ///      about v4 (C-18: NFT custody adds nothing). It did not grow.
    ///
    ///        - `pool()` is gone because v4 has no pool contract (C-11). A stored
    ///          address could only be the PoolManager singleton, which is every
    ///          pool at once and identifies nothing. The `PoolId` is emitted in
    ///          {ArgusV4FeeLocker-PositionBound} instead.
    ///        - `onERC721Received(...)` is gone because v4's PositionManager
    ///          mints with `_mint`, not `_safeMint` (C-15), so custody forces
    ///          nothing onto this surface. Measured against THIS contract on the
    ///          fork, not inherited from the spike's stand-in.
    ///        - `receive()` is gone because a `0x3600` USDC credit does not
    ///          invoke it (C-19): the harvest arrives as an ERC-20 `transfer`
    ///          issued by `PoolManager.take`. Also measured on the fork.
    ///
    ///      `bindPosition` lost its `pool_` argument for the same reason
    ///      `pool()` went, so its signature is `(uint256,address)` rather than
    ///      `(uint256,address,address)`.
    function test_externalSurfaceIsExactlyAsIntended() public view {
        string memory json = vm.readFile("out/ArgusV4FeeLocker.sol/ArgusV4FeeLocker.json");
        string[] memory actual = vm.parseJsonKeys(json, ".methodIdentifiers");

        // The entire intended external surface. Four of these change state
        // (initialize, bindPosition, collect, claim); the rest are views and
        // auto-generated getters. NONE of them can move the position NFT or the
        // liquidity behind it, and that is the property being frozen here.
        string[13] memory expected = [
            "bindPosition(uint256,address)",
            "claim()",
            "claimableNative18(address)",
            "collect()",
            "creator()",
            "initialize(address,address,address,uint16)",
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

    /// @notice The v3 locker's forbidden-name list, plus the four names that are
    ///         escape hatches on v4 specifically and were not on it.
    ///
    /// @dev A second, independent net over the same surface, by NAME rather than
    ///      by exact signature. The set-equality test above catches any addition;
    ///      this one says out loud which additions are forbidden, so a failure
    ///      explains itself instead of just reporting a count mismatch.
    ///      Case-sensitive, hence both spellings of each.
    ///
    ///      NEW ON THIS LIST, ALL FOUR MEASURED IN `AUDIT_HOOK_PERMANENCE.md`:
    ///      `modifyLiquidities` and `modifyLiquiditiesWithoutUnlock` are how a
    ///      v4 position is emptied at all, and exposing either with a
    ///      caller-supplied bytestring would hand a stranger `DECREASE_LIQUIDITY`
    ///      and `BURN_POSITION` in one function; `setApprovalForAll` grants a
    ///      blanket operator over every position an owner holds; `permitForAll`
    ///      is the ERC-1271 route the spike missed and is WIDER than per-token
    ///      `permit`. `unlockCallback` is already caught by "unlock", which is a
    ///      substring of it - asserted below rather than assumed.
    function test_noEscapeHatchByAnyName() public view {
        string memory json = vm.readFile("out/ArgusV4FeeLocker.sol/ArgusV4FeeLocker.json");
        string[] memory sigs = vm.parseJsonKeys(json, ".methodIdentifiers");

        string[24] memory forbidden = [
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
            // The one that does not read as an escape hatch. v4's PositionManager
            // inherits `ERC721Permit_v4`, and against a CONTRACT owner all three
            // of its signature-gated approval routes resolve through
            // `IERC1271(owner).isValidSignature`. An ERC-1271 entry point here -
            // added for a Safe-style flow, or inherited from some helper - is
            // therefore an approval path onto the locked position, reachable by
            // anyone who can make it return the magic value. It reverts today
            // only because there is nothing at that selector to call.
            "isValidSignature",
            // v4-specific, and none of these existed to forbid on v3.
            "modifyLiquidities",
            "modifyLiquiditiesWithoutUnlock",
            "setApprovalForAll",
            "permitForAll",
            "permit",
            "approve",
            "subscribe"
        ];

        for (uint256 i; i < sigs.length; ++i) {
            for (uint256 j; j < forbidden.length; ++j) {
                assertFalse(
                    vm.contains(sigs[i], forbidden[j]),
                    string.concat("escape hatch shaped function: ", sigs[i])
                );
            }
        }

        // CONTROL for the matcher itself. Without this, a `vm.contains` that
        // never matched anything would make the loop above vacuous, and the
        // "unlock catches unlockCallback" claim above would be unchecked.
        assertTrue(vm.contains("unlockCallback(bytes)", "unlock"), "the substring matcher does not match");
        assertTrue(vm.contains("collect()", "collect"), "the substring matcher does not match");
    }

    /// @dev `methodIdentifiers` cannot see a `fallback()` or a `receive()`, and
    ///      both are escape hatches here - a fallback can be made to forward an
    ///      arbitrary call, and a `receive()` accepts value this contract has no
    ///      path to pay back out. So walk the ABI itself and assert the shape:
    ///      exactly the 13 functions above, and NEITHER of the other two.
    function test_abiHasNoFallbackNoReceiveAndOnlyTheExpectedFunctionCount() public view {
        string memory json = vm.readFile("out/ArgusV4FeeLocker.sol/ArgusV4FeeLocker.json");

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

        assertEq(functions, 13, "function count changed");
        assertEq(receives, 0, "a receive() accepts value this contract cannot pay out");
        assertEq(fallbacks, 0, "a fallback() is an escape hatch");

        // CONTROL 1: the same walker over the v3 locker's artifact must report
        // its known shape. Without it, a walker that counted nothing would pass
        // the three assertions above for free.
        string memory v3 = vm.readFile("out/ArgusFeeLocker.sol/ArgusFeeLocker.json");
        (uint256 f3, uint256 r3, uint256 fb3) = _walk(v3);
        assertEq(f3, 15, "control: the v3 locker has 15 functions");
        assertEq(r3, 1, "control: the v3 locker has one receive()");
        assertEq(fb3, 0, "control: the v3 locker has no fallback");

        // CONTROL 2: nothing in this repo has a `fallback`, so `fallbacks == 0`
        // above is an absence the walker has never been shown finding. This is
        // that demonstration - and it is the only one, so do not delete
        // {DefectiveShape} thinking it is dead code.
        (uint256 fd, uint256 rd, uint256 fbd) =
            _walk(vm.readFile("out/ArgusV4FeeLocker.t.sol/DefectiveShape.json"));
        assertEq(fd, 1, "control: DefectiveShape has one function");
        assertEq(rd, 1, "control: the walker must SEE a receive()");
        assertEq(fbd, 1, "control: the walker must SEE a fallback()");
    }

    function _walk(string memory json) internal view returns (uint256 fns, uint256 recvs, uint256 fbs) {
        for (uint256 i; i < 256; ++i) {
            string memory key = string.concat(".abi[", vm.toString(i), "]");
            if (!vm.keyExistsJson(json, key)) break;
            bytes32 kind = keccak256(bytes(vm.parseJsonString(json, string.concat(key, ".type"))));
            if (kind == keccak256(bytes("function"))) ++fns;
            else if (kind == keccak256(bytes("receive"))) ++recvs;
            else if (kind == keccak256(bytes("fallback"))) ++fbs;
        }
    }

    /// @notice The locker refuses a plain value send, in BOTH shapes.
    ///
    /// @dev The implementation has no `receive()` and no `fallback()`. The CLONE
    ///      does have a fallback - that is the EIP-1167 mechanism - so this is
    ///      not implied by the line above it: the proxy delegatecalls empty
    ///      calldata into an implementation that answers neither, and propagates.
    ///      Positive control on the next lines: a real function through the same
    ///      proxy answers, so the refusal is a missing entry point and not a dead
    ///      contract.
    function test_neitherShapeAcceptsAPlainValueSend() public {
        ArgusV4FeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        vm.deal(address(this), 10 ether);

        (bool okImpl,) = address(impl).call{value: 1 wei}("");
        assertFalse(okImpl, "the implementation accepted value");

        (bool okClone,) = address(l).call{value: 1 wei}("");
        assertFalse(okClone, "the clone accepted value");

        (bool okCtl, bytes memory ret) = address(l).call(abi.encodeWithSignature("positionId()"));
        assertTrue(okCtl, "positive control: positionId() through the proxy must answer");
        assertEq(abi.decode(ret, (uint256)), TOKEN_ID);

        (bool okEoa,) = cranker.call{value: 1 wei}("");
        assertTrue(okEoa, "positive control: an EOA must accept the same send");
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
