// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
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

/// @notice A launched token whose `transfer` works and whose `balanceOf`
///         REVERTS. Audit F-7's subject.
///
/// @dev `_burnTokenSide` is defensive about `transfer` and `collect()` is not
///      defensive about `balanceOf`, which it calls twice per currency. This
///      fixture is the only thing in the repo that can tell those two apart.
contract BalanceOfRefusingToken {
    error BalanceOfRefused();

    function balanceOf(address) external pure returns (uint256) {
        revert BalanceOfRefused();
    }

    function transfer(address, uint256) external pure returns (bool) {
        return true;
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

/// @notice A payee that PARKS first and then re-enters `claim()` from inside
///         its own `receive()`, recording what it saw rather than only what it
///         got.
///
/// @dev {ConfigurableReceiver} mode 3 re-enters {ArgusV4FeeLocker-collect}, not
///      {ArgusV4FeeLocker-claim}, which is exactly the gap audit F-1 names: the
///      shipped suite drives a hostile receiver through the crank and never
///      through the withdrawal. This one is the missing instrument.
///
///      IT RECORDS THREE THINGS, and the middle one is why it exists. The money
///      alone cannot tell the two defences apart, because either one on its own
///      produces the correct payout. So it also reads the claim slot from inside
///      the payout (checks-effects, which M8 breaks) and captures the re-entrant
///      call's REVERT DATA (the guard, which M9 breaks and which a bare "it
///      reverted" would not distinguish from `NothingToClaim`).
contract ReentrantClaimer {
    ArgusV4FeeLocker private _target;
    bool private _armed;

    bool public reentered;
    bool public innerSucceeded;
    bytes public innerRevert;
    uint256 public claimableSeenDuringPayout;
    uint256 public totalReceived;

    error Refused();

    function arm(ArgusV4FeeLocker target) external {
        _target = target;
        _armed = true;
    }

    function claimFrom() external returns (uint256) {
        return _target.claim();
    }

    receive() external payable {
        // Before it is armed it REFUSES, so the push parks and there is money
        // in the locker to try to take twice.
        if (!_armed) revert Refused();

        totalReceived += msg.value;
        if (reentered) return;
        reentered = true;

        claimableSeenDuringPayout = _target.claimableNative18(address(this));
        try _target.claim() returns (uint256) {
            innerSucceeded = true;
        } catch (bytes memory err) {
            innerRevert = err;
        }
    }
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
        // SOLVENCY, asserted at the end of every state-changing test in this
        // suite rather than in one dedicated place - audit F-2.
        _assertParkedClaimsAreBacked(l);
    }

    function test_collectWithNothingAccruedSucceeds() public {
        ArgusV4FeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        (uint256 a0, uint256 a1) = l.collect();
        assertEq(a0, 0);
        assertEq(a1, 0);
        assertEq(treasury.balance, 0);
        assertEq(creator.balance, 0);
        // SOLVENCY, asserted at the end of every state-changing test in this
        // suite rather than in one dedicated place - audit F-2.
        _assertParkedClaimsAreBacked(l);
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
        // SOLVENCY, asserted at the end of every state-changing test in this
        // suite rather than in one dedicated place - audit F-2.
        _assertParkedClaimsAreBacked(l);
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
        // SOLVENCY, asserted at the end of every state-changing test in this
        // suite rather than in one dedicated place - audit F-2.
        _assertParkedClaimsAreBacked(l, treasury, address(rc));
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
        // SOLVENCY, asserted at the end of every state-changing test in this
        // suite rather than in one dedicated place - audit F-2.
        _assertParkedClaimsAreBacked(l, t, c);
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
        // SOLVENCY, asserted at the end of every state-changing test in this
        // suite rather than in one dedicated place - audit F-2.
        _assertParkedClaimsAreBacked(l, t, c);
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
        // SOLVENCY, asserted at the end of every state-changing test in this
        // suite rather than in one dedicated place - audit F-2.
        _assertParkedClaimsAreBacked(l, address(bad), creator);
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
        // SOLVENCY, asserted at the end of every state-changing test in this
        // suite rather than in one dedicated place - audit F-2.
        _assertParkedClaimsAreBacked(l, address(hog), creator);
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
        // SOLVENCY, asserted at the end of every state-changing test in this
        // suite rather than in one dedicated place - audit F-2.
        _assertParkedClaimsAreBacked(l, address(evil), creator);
    }

    function test_claimRevertsWithNothingParked() public {
        ArgusV4FeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        vm.prank(cranker);
        vm.expectRevert(ArgusV4FeeLocker.NothingToClaim.selector);
        l.claim();
        // SOLVENCY, asserted at the end of every state-changing test in this
        // suite rather than in one dedicated place - audit F-2.
        _assertParkedClaimsAreBacked(l);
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
        // SOLVENCY, asserted at the end of every state-changing test in this
        // suite rather than in one dedicated place - audit F-2.
        _assertParkedClaimsAreBacked(l, address(bad), creator);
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
        // SOLVENCY, asserted at the end of every state-changing test in this
        // suite rather than in one dedicated place - audit F-2.
        _assertParkedClaimsAreBacked(l);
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
        // SOLVENCY, asserted at the end of every state-changing test in this
        // suite rather than in one dedicated place - audit F-2.
        _assertParkedClaimsAreBacked(l);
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

    /*//////////////////////////////////////////////////////////////
        REMEDIATION - THE FREEZE, AS BEHAVIOUR RATHER THAN AS NAMES

        `AUDIT_V4_FEE_LOCKER.md` F-3 defeated the thirteen-entry enumeration
        four ways out of eight. Two of the four move money. Neither adds an
        ABI entry, so neither net above can see them:

          C4  five lines inside collect() reading calldataload(4), which
              drained the whole balance to an attacker-supplied address with
              all fifty shipped tests green;
          C7  `payable` on collect(), and C8 the same on bindPosition() -
              invisible because the only value test sends EMPTY calldata,
              which reaches no function at all.

        The property that actually needs freezing is not "these thirteen
        names". It is "the executable body is the one that was reviewed, no
        entry point accepts value, and nothing reachable moves value to an
        address that is not the treasury, the creator, a claimant, or the
        burn address". The four instruments below assert that directly. Each
        is proven by planting the defect it exists to catch - the runs are in
        `V4_FEE_LOCKER_REMEDIATION.md` section "Task 1".
    //////////////////////////////////////////////////////////////*/

    /// @dev The metadata-stripped runtime code of the reviewed contract. Pinned
    ///      rather than the FULL runtime hash on purpose: solc appends a CBOR
    ///      trailer containing a hash of the source TEXT, so a full-artifact pin
    ///      fires on a comment edit. A pin that fires on every doc change gets
    ///      re-blessed reflexively, and the next real body change is waved
    ///      through with the same reflex. This one fires on executable code and
    ///      on nothing else.
    bytes32 internal constant RUNTIME_CODEHASH_STRIPPED =
        0x6ed14bcb3c648b8095a2a79ce493cd9507614c650d3c8b100fe1ae3dd8d8fb47;
    uint256 internal constant RUNTIME_LENGTH_STRIPPED = 5131;

    /// @notice THE BODY IS PINNED, not just its ABI. Any edit to the compiled
    ///         executable of `ArgusV4FeeLocker` turns this red, whether or not
    ///         it changes the external surface.
    ///
    /// @dev This is the instrument that catches C4. The smuggled-recipient edit
    ///      adds no ABI entry and no forbidden name, so the two nets above stay
    ///      green - but it is 111 more bytes of executable code, and a hash over
    ///      that code cannot be talked out of noticing.
    ///
    ///      SCOPE, STATED SO IT IS NOT OVER-TRUSTED. This pin covers ONE
    ///      artifact. A second contract added to the same `.sol` file (audit C5)
    ///      compiles to its own artifact and leaves this one byte-identical, so
    ///      this does NOT catch that - correctly, since such a contract is not
    ///      reachable at the locker's address and is informational in the audit
    ///      for that reason.
    function test_theReviewedBodyIsPinnedByItsRuntimeCodehash() public view {
        (bytes32 stripped, uint256 strippedLen, uint256 fullLen) =
            _strippedRuntime("out/ArgusV4FeeLocker.sol/ArgusV4FeeLocker.json");

        assertEq(strippedLen, RUNTIME_LENGTH_STRIPPED, "the executable body changed SIZE");
        assertEq(stripped, RUNTIME_CODEHASH_STRIPPED, "THE REVIEWED BODY CHANGED - re-audit, then re-pin");

        // The stripper must actually have stripped something, or the two
        // assertions above degrade into a pin on the raw artifact and quietly
        // start firing on comment edits instead of on code.
        assertGt(fullLen, strippedLen, "no metadata trailer was removed");
        assertLt(fullLen - strippedLen, 200, "implausible trailer - the length prefix was misread");

        // CONTROL: the same computation over a DIFFERENT contract must produce a
        // DIFFERENT hash. Without it, a stripper that returned a constant would
        // satisfy the pin for free.
        (bytes32 v3Stripped, uint256 v3Len,) = _strippedRuntime("out/ArgusFeeLocker.sol/ArgusFeeLocker.json");
        assertTrue(v3Stripped != stripped, "control: the hasher does not discriminate");
        assertTrue(v3Len != strippedLen, "control: the v3 locker is a different size");
    }

    /// @notice NO ENTRY POINT ACCEPTS VALUE, asserted per entry rather than by
    ///         bouncing one empty-calldata send off the front door.
    ///
    /// @dev This is the instrument that catches C7/C8. `payable` on collect() is
    ///      invisible to `test_neitherShapeAcceptsAPlainValueSend`, which sends
    ///      empty calldata and therefore reaches no function; and invisible to
    ///      the walker above, which counts `type == "function"` and never reads
    ///      `stateMutability`. The mutability of all thirteen entries is fixed
    ///      here: nine views, four nonpayable state-changers, zero payable.
    function test_noEntryPointIsPayableAndTheMutabilitiesAreFrozen() public view {
        string memory json = vm.readFile("out/ArgusV4FeeLocker.sol/ArgusV4FeeLocker.json");

        string[9] memory views = [
            "claimableNative18",
            "creator",
            "portal",
            "positionId",
            "positionManager",
            "quoteIsToken0",
            "token",
            "treasury",
            "treasuryBps"
        ];
        string[4] memory changers = ["bindPosition", "claim", "collect", "initialize"];

        uint256 seenViews;
        uint256 seenChangers;
        uint256 payables;

        for (uint256 i; i < 256; ++i) {
            string memory key = string.concat(".abi[", vm.toString(i), "]");
            if (!vm.keyExistsJson(json, key)) break;
            if (
                keccak256(bytes(vm.parseJsonString(json, string.concat(key, ".type"))))
                    != keccak256("function")
            ) {
                continue;
            }

            string memory name = vm.parseJsonString(json, string.concat(key, ".name"));
            string memory mut = vm.parseJsonString(json, string.concat(key, ".stateMutability"));

            if (_eq(mut, "payable")) ++payables;

            bool isView;
            for (uint256 j; j < views.length; ++j) {
                if (_eq(name, views[j])) isView = true;
            }
            bool isChanger;
            for (uint256 j; j < changers.length; ++j) {
                if (_eq(name, changers[j])) isChanger = true;
            }

            assertTrue(isView || isChanger, string.concat("unclassified entry: ", name));
            if (isView) {
                assertTrue(_eq(mut, "view"), string.concat("expected a view: ", name, " is ", mut));
                ++seenViews;
            } else {
                assertTrue(
                    _eq(mut, "nonpayable"), string.concat("A STATE CHANGER TOOK VALUE: ", name, " is ", mut)
                );
                ++seenChangers;
            }
        }

        assertEq(payables, 0, "an entry point accepts value this contract cannot pay out");
        assertEq(seenViews, 9, "view count changed");
        assertEq(seenChangers, 4, "state-changer count changed");

        // CONTROL: the reader must be shown FINDING a payable function, or
        // `payables == 0` is an absence nothing has ever detected a presence of.
        // `MockV4Posm.modifyLiquidities` is payable, in this same test file's
        // artifacts, and it is the only one.
        string memory mockJson = vm.readFile("out/ArgusV4FeeLocker.t.sol/MockV4Posm.json");
        uint256 mockPayables;
        for (uint256 i; i < 256; ++i) {
            string memory key = string.concat(".abi[", vm.toString(i), "]");
            if (!vm.keyExistsJson(mockJson, key)) break;
            if (
                keccak256(bytes(vm.parseJsonString(mockJson, string.concat(key, ".type"))))
                    != keccak256("function")
            ) {
                continue;
            }
            if (_eq(vm.parseJsonString(mockJson, string.concat(key, ".stateMutability")), "payable")) {
                ++mockPayables;
            }
        }
        assertEq(mockPayables, 1, "control: the reader must SEE a payable function");
    }

    /// @notice THE SAME TWO ENTRIES, PROVEN AT RUNTIME rather than off the ABI:
    ///         `collect()` and `claim()` refuse a value-carrying call.
    ///
    /// @dev The ABI test above reads a compiler annotation. This one reaches the
    ///      deployed clone with `{value: 1 wei}` and real calldata, so it sees
    ///      the `callvalue` check in the bytecode rather than the JSON that
    ///      describes it. Positive control on the last line: the same call with
    ///      no value succeeds, so the refusal is the value and not a dead call.
    function test_theStateChangersRefuseAValueCarryingCall() public {
        ArgusV4FeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        vm.deal(address(this), 10 ether);

        (bool okCollect,) = address(l).call{value: 1 wei}(abi.encodeWithSignature("collect()"));
        assertFalse(okCollect, "collect() ACCEPTED VALUE");

        (bool okClaim,) = address(l).call{value: 1 wei}(abi.encodeWithSignature("claim()"));
        assertFalse(okClaim, "claim() ACCEPTED VALUE");

        (bool okBind,) = address(l).call{value: 1 wei}(
            abi.encodeWithSignature("bindPosition(uint256,address)", TOKEN_ID + 1, TOKEN_HIGH)
        );
        assertFalse(okBind, "bindPosition() ACCEPTED VALUE");

        (bool okCtl,) = address(l).call(abi.encodeWithSignature("collect()"));
        assertTrue(okCtl, "positive control: collect() with no value must succeed");
    }

    /// @notice APPENDED CALLDATA REACHES NOTHING. `collect()` and `claim()` take
    ///         no arguments; a caller may still append a word, and the audit's
    ///         C4 mutant read exactly that word and sent it the balance.
    ///
    /// @dev THIS IS THE BEHAVIOURAL HALF OF THE FREEZE. The name nets cannot see
    ///      C4 and the runtime pin catches it only as "the body changed"; this
    ///      says what actually must not happen, in the shape an attacker would
    ///      use it: `abi.encodePacked(selector, bytes32(uint160(thief)))`, the
    ///      audit's own call, against a locker holding real money.
    ///
    ///      Asserted three ways, because "the thief got nothing" alone would
    ///      also hold if the call had simply reverted: the call SUCCEEDS, the
    ///      thief's balance is untouched, and the outcome is byte-identical to
    ///      the same crank with a bare four-byte selector.
    function test_appendedCalldataIsInertOnBothZeroArgumentEntries() public {
        address thief = makeAddr("calldataThief");

        // Run A: the honest four-byte crank, snapshotted for comparison.
        uint256 snap = vm.snapshotState();
        ArgusV4FeeLocker a = _launch(TOKEN_HIGH, TREASURY_BPS);
        _accrue(TOKEN_HIGH, 1_000_000, 5e18);
        vm.prank(cranker);
        (bool okA, bytes memory retA) = address(a).call(abi.encodeWithSignature("collect()"));
        assertTrue(okA, "the control crank reverted");
        uint256 treasuryA = treasury.balance;
        uint256 creatorA = creator.balance;
        uint256 deadA = IERC20(TOKEN_HIGH).balanceOf(ArgusConstants.DEAD);
        vm.revertToState(snap);

        // Run B: the identical world, cranked with a thief's address appended.
        ArgusV4FeeLocker b = _launch(TOKEN_HIGH, TREASURY_BPS);
        _accrue(TOKEN_HIGH, 1_000_000, 5e18);
        assertEq(thief.balance, 0, "the thief starts empty");

        vm.prank(cranker);
        (bool okB, bytes memory retB) = address(b)
            .call(abi.encodePacked(ArgusV4FeeLocker.collect.selector, bytes32(uint256(uint160(thief)))));
        assertTrue(okB, "the crank with trailing calldata reverted");

        assertEq(thief.balance, 0, "A SMUGGLED WORD REACHED AN EXTERNAL CALL");
        assertEq(address(b).balance, 0, "value was left on the locker");
        assertEq(keccak256(retB), keccak256(retA), "trailing calldata changed the RETURN");
        assertEq(treasury.balance, treasuryA, "trailing calldata changed the treasury's share");
        assertEq(creator.balance, creatorA, "trailing calldata changed the creator's share");
        assertEq(IERC20(TOKEN_HIGH).balanceOf(ArgusConstants.DEAD), deadA, "the burn changed");

        // And the same on claim(), which is the other zero-argument entry and
        // the one holding parked money.
        ConfigurableReceiver payee = new ConfigurableReceiver();
        payee.setMode(1); // refuse, so the push parks
        ArgusV4FeeLocker d = _newLocker(address(payee), creator, 10_000);
        posm.mintTo(address(d), TOKEN_ID, _keyFor(TOKEN_HIGH, address(0)), LIQ);
        d.bindPosition(TOKEN_ID, TOKEN_HIGH);
        _accrue(TOKEN_HIGH, 1_000_000, 0);
        d.collect();
        assertEq(d.claimableNative18(address(payee)), 1e18, "nothing parked - the claim below is vacuous");

        payee.setMode(0); // accept
        address thief2 = makeAddr("claimCalldataThief");
        vm.prank(address(payee));
        (bool okClaim,) = address(d)
            .call(abi.encodePacked(ArgusV4FeeLocker.claim.selector, bytes32(uint256(uint160(thief2)))));
        assertTrue(okClaim, "claim() with trailing calldata reverted");
        assertEq(thief2.balance, 0, "A SMUGGLED WORD REACHED AN EXTERNAL CALL FROM claim()");
        assertEq(payee.received(), 1e18, "the claimant was not paid their park");
        assertEq(address(d).balance, 0, "value left on the locker after the claim");
    }

    /// @notice VALUE-FLOW CLOSURE. After a crank, every unit of quote that left
    ///         the locker arrived at the treasury, the creator, or stayed as a
    ///         parked claim - and every unit of the launched token that left
    ///         went to the burn address. Nothing reaches a fourth party.
    ///
    /// @dev The freeze asks "can anything else move value out". This answers it
    ///      as arithmetic over the whole call rather than as a list of names,
    ///      and it is driven in the four shapes that exercise each branch of
    ///      `_push` and `_burnTokenSide`.
    function test_everyUnitThatLeavesReachesOneOfTheThreeLegitimateSinks() public {
        address stranger = makeAddr("fourthParty");

        for (uint8 shape; shape < 4; ++shape) {
            uint256 snap = vm.snapshotState();

            ConfigurableReceiver t = new ConfigurableReceiver();
            ConfigurableReceiver cr = new ConfigurableReceiver();
            // shape 0: both accept. 1: treasury refuses. 2: creator refuses.
            // 3: both refuse.
            t.setMode(shape == 1 || shape == 3 ? 1 : 0);
            cr.setMode(shape == 2 || shape == 3 ? 1 : 0);

            ArgusV4FeeLocker l = _newLocker(address(t), address(cr), TREASURY_BPS);
            posm.mintTo(address(l), TOKEN_ID, _keyFor(TOKEN_HIGH, address(0)), LIQ);
            l.bindPosition(TOKEN_ID, TOKEN_HIGH);
            _accrue(TOKEN_HIGH, 1_000_000, 5e18);

            uint256 quoteIn18 = ArgusUnits.toNative18(1_000_000);

            vm.prank(cranker);
            l.collect();

            uint256 out = t.received() + cr.received();
            uint256 parked = l.claimableNative18(address(t)) + l.claimableNative18(address(cr));

            assertEq(out + parked, quoteIn18, "QUOTE LEAKED: paid + parked does not equal harvested");
            assertEq(address(l).balance, parked, "the parked claims are not backed by the balance");
            assertEq(stranger.balance, 0, "a fourth party received quote");
            assertEq(cranker.balance, 0, "the cranker received quote");
            assertEq(
                IERC20(TOKEN_HIGH).balanceOf(ArgusConstants.DEAD),
                5e18,
                "the token leg did not reach the burn"
            );
            assertEq(IERC20(TOKEN_HIGH).balanceOf(address(l)), 0, "tokens left on the locker");
            assertEq(IERC20(TOKEN_HIGH).balanceOf(stranger), 0, "a fourth party received tokens");
            _assertParkedClaimsAreBacked(l, address(t), address(cr));

            vm.revertToState(snap);
        }
    }

    /*//////////////////////////////////////////////////////////////
        REMEDIATION - claim()'s TWO DEFENCES, AND THE SOLVENCY INVARIANT

        Audit F-1 and F-2. Both defences on claim() could be removed - singly
        or together - with all fifty shipped tests green, and removing both is
        a measured theft out of the other payee's parked money. And nothing
        anywhere asserted that a parked claim is backed by the balance, which
        is what makes a phantom credit on `_push`'s SUCCESS branch invisible.
    //////////////////////////////////////////////////////////////*/

    /// @notice THE SOLVENCY INVARIANT, as a helper so it can be asserted at
    ///         every state change rather than in one dedicated test.
    ///
    /// @dev Sum of all parked claims <= the locker's actual balance. It is the
    ///      property `_push` maintains by crediting only on FAILURE, and audit
    ///      mutant M20 (credit on success too) breaks it while every shipped
    ///      test stays green.
    function _assertParkedClaimsAreBacked(ArgusV4FeeLocker l, address a, address b) internal view {
        uint256 claims = l.claimableNative18(a) + l.claimableNative18(b);
        assertLe(claims, address(l).balance, "INSOLVENT: parked claims exceed the balance");
    }

    function _assertParkedClaimsAreBacked(ArgusV4FeeLocker l) internal view {
        _assertParkedClaimsAreBacked(l, treasury, creator);
    }

    /// @notice A PAID PAYEE HOLDS NO CLAIM. The direct statement of M20.
    ///
    /// @dev `test_collectSplitsTheQuoteAndBurnsTheTokenSide` asserts the locker
    ///      ends at a zero balance, which is still true with a phantom credit -
    ///      the money left, only the claim remains. So the assertion has to be
    ///      on the CLAIM, and it has to be made about the party that was PAID.
    function test_aPaidPayeeIsLeftWithNoClaimAndTheLockerStaysSolvent() public {
        ArgusV4FeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);
        _accrue(TOKEN_HIGH, 1_000_000, 0);

        vm.prank(cranker);
        l.collect();

        // Both were paid outright: neither may hold a claim afterwards.
        assertEq(treasury.balance, 3e17, "treasury was not paid - this test would be vacuous");
        assertEq(creator.balance, 7e17, "creator was not paid - this test would be vacuous");
        assertEq(l.claimableNative18(treasury), 0, "A PAID PAYEE HOLDS A CLAIM");
        assertEq(l.claimableNative18(creator), 0, "A PAID PAYEE HOLDS A CLAIM");
        assertEq(address(l).balance, 0, "quote residue");
        _assertParkedClaimsAreBacked(l);

        // And the claim they must not have cannot be drawn.
        vm.expectRevert(ArgusV4FeeLocker.NothingToClaim.selector);
        vm.prank(treasury);
        l.claim();
        vm.expectRevert(ArgusV4FeeLocker.NothingToClaim.selector);
        vm.prank(creator);
        l.claim();
    }

    /// @notice THE CANARY FOR F-1: a hostile claimant re-entering `claim()` from
    ///         its own `receive()` draws its park and NOT ONE UNIT MORE, and
    ///         BOTH of the defences that make that true are observed firing.
    ///
    /// @dev It has to watch the mechanism, not only the money, because either
    ///      defence alone produces the right money. Three observations:
    ///
    ///        1. the slot the claimant is paid from reads ZERO from inside its
    ///           own `receive()` - that is checks-effects, and it is the only
    ///           thing audit mutant M8 (zero AFTER the send) changes;
    ///        2. the re-entrant `claim()` reverts with `ReentrancyGuardReentrantCall`
    ///           SPECIFICALLY, not merely with something - that is the guard,
    ///           and M9 (guard removed) makes it revert `NothingToClaim` instead;
    ///        3. the total drawn equals the park, and the other payee's park is
    ///           still there and still claimable - which is what M10 (both
    ///           removed) breaks, drawing 600000 against a 300000 park out of
    ///           the creator's money.
    function test_aReentrantClaimantDrawsItsParkAndNoMore() public {
        ReentrantClaimer attacker = new ReentrantClaimer();
        ConfigurableReceiver other = new ConfigurableReceiver();
        other.setMode(1); // refuse, so the creator side parks too

        ArgusV4FeeLocker l = _newLocker(address(attacker), address(other), TREASURY_BPS);
        posm.mintTo(address(l), TOKEN_ID, _keyFor(TOKEN_HIGH, address(0)), LIQ);
        l.bindPosition(TOKEN_ID, TOKEN_HIGH);
        _accrue(TOKEN_HIGH, 1_000_000, 0);

        // Phase 0: the attacker refuses the push, so its share parks.
        l.collect();
        assertEq(l.claimableNative18(address(attacker)), 3e17, "the attacker did not park");
        assertEq(l.claimableNative18(address(other)), 7e17, "the other payee did not park");
        assertEq(address(l).balance, 1e18, "the locker does not hold both parks");
        _assertParkedClaimsAreBacked(l, address(attacker), address(other));

        // Phase 1: accept, and re-enter claim() from receive().
        attacker.arm(l);
        uint256 drawn = attacker.claimFrom();

        assertTrue(attacker.reentered(), "THE ATTACK NEVER FIRED - this test proves nothing");

        // (1) checks-effects: the slot was already zero when control was handed over.
        assertEq(
            attacker.claimableSeenDuringPayout(), 0, "THE SLOT WAS STILL FUNDED WHEN THE PAYEE GOT CONTROL"
        );

        // (2) the guard, by its own error and not by any revert.
        assertFalse(attacker.innerSucceeded(), "THE RE-ENTRANT claim() SUCCEEDED");
        assertEq(
            bytes4(attacker.innerRevert()),
            bytes4(0x3ee5aeb5), // ReentrancyGuardReentrantCall()
            "the re-entrant claim() was stopped by something OTHER than the guard"
        );

        // (3) the money.
        assertEq(drawn, 3e17, "claim() returned more than the park");
        assertEq(attacker.totalReceived(), 3e17, "claim() PAID MORE THAN THE PARKED AMOUNT");
        assertEq(l.claimableNative18(address(attacker)), 0, "the attacker kept a claim");
        assertEq(l.claimableNative18(address(other)), 7e17, "the other payee's park was raided");
        assertEq(address(l).balance, 7e17, "the locker no longer backs the other park");
        _assertParkedClaimsAreBacked(l, address(attacker), address(other));

        // And the untouched payee can still take theirs, in full.
        other.setMode(0);
        assertEq(other.claimFrom(address(l)), 7e17, "the other payee could not draw their park");
        assertEq(address(l).balance, 0);
    }

    /// @notice AUDIT F-7, REPRODUCED: `_burnTokenSide` is hardened against a
    ///         `transfer` that fails and `collect()` is NOT hardened against a
    ///         `balanceOf` that reverts. A launched token that does the second
    ///         bricks the quote payout permanently.
    ///
    /// @dev THE ASYMMETRY IS THE FINDING, so both halves are in one test and the
    ///      control fires in the same run: the same locker cranks successfully
    ///      while `balanceOf` answers, and the reverting-`transfer` case is shown
    ///      NOT to brick immediately beside it.
    ///
    ///      There is no rescue, no setter and no second bind, so the treasury's
    ///      and the creator's quote fees are unreachable forever. Severity is low
    ///      - it needs a pathological launched token and the Portal chooses the
    ///      token - but §2.6 claims the stronger property and this is the gap.
    function test_theBurnPathSurvivesARevertingTransferButNotARevertingBalanceOf() public {
        // ---- half one: a reverting TRANSFER does not brick -------------------
        ArgusV4FeeLocker a = _launch(TOKEN_HIGH, TREASURY_BPS);
        MockLaunchToken(TOKEN_HIGH).setBurnMode(2); // revert on transfer
        _accrue(TOKEN_HIGH, 1_000_000, 4e18);
        a.collect();
        assertEq(treasury.balance, 3e17, "a reverting burn bricked the quote payout");
        MockLaunchToken(TOKEN_HIGH).setBurnMode(0);
        _assertParkedClaimsAreBacked(a);

        // ---- half two: a reverting BALANCEOF does ---------------------------
        ArgusV4FeeLocker b = _launch(TOKEN_LOW, TREASURY_BPS);
        _accrue(TOKEN_LOW, 1_000_000, 1e18);

        // CONTROL, in this run: the same locker cranks while balanceOf answers.
        uint256 creatorBefore = creator.balance;
        b.collect();
        assertGt(creator.balance - creatorBefore, 0, "control: the first crank must pay");

        // Now the token's balanceOf starts refusing. Nothing else changes: its
        // `transfer` still works, so this is not the U11 defect again.
        vm.etch(TOKEN_LOW, address(new BalanceOfRefusingToken()).code);
        assertTrue(BalanceOfRefusingToken(TOKEN_LOW).transfer(address(1), 1), "transfer must still work");

        // Accrued inline rather than through `_accrue`, which mints on the
        // launched token - a function the etched fixture does not have. TOKEN_LOW
        // sorts BELOW the quote asset, so the quote is currency1.
        vm.deal(address(posm), address(posm).balance + ArgusUnits.toNative18(1_000_000));
        posm.setOwed(0, 1_000_000);

        vm.expectRevert(BalanceOfRefusingToken.BalanceOfRefused.selector);
        b.collect();

        // And it is permanent: no setter, no rescue, no second bind.
        vm.expectRevert(BalanceOfRefusingToken.BalanceOfRefused.selector);
        b.collect();
    }

    /// @notice THE TOKEN LEG IS A DELTA TOO. Audit F-8: only the QUOTE leg had
    ///         an instrument, so measuring the token side as a BALANCE instead
    ///         (mutant M15) left all fifty shipped tests green.
    ///
    /// @dev The two are only distinguishable when a BACKLOG exists, which is
    ///      what `setBurnMode(2)` manufactures: the first crank's burn reverts
    ///      and leaves 4e18 sitting on the locker, so the second crank's balance
    ///      is 5e18 while its harvest is 1e18. No money moves differently - the
    ///      burn takes the whole balance either way - so the assertion has to be
    ///      on what {ArgusV4FeeLocker-collect} REPORTS, which is what an indexer
    ///      and the `FeesCollected` event carry.
    function test_theTokenLegIsReportedAsADeltaAndNotAsTheBalance() public {
        ArgusV4FeeLocker l = _launch(TOKEN_HIGH, TREASURY_BPS);

        MockLaunchToken(TOKEN_HIGH).setBurnMode(2); // revert on transfer
        _accrue(TOKEN_HIGH, 0, 4e18);
        l.collect();
        assertEq(IERC20(TOKEN_HIGH).balanceOf(address(l)), 4e18, "no backlog - this test would be vacuous");

        MockLaunchToken(TOKEN_HIGH).setBurnMode(0);
        _accrue(TOKEN_HIGH, 0, 1e18);

        vm.expectEmit(true, false, false, true, address(l));
        emit ArgusV4FeeLocker.FeesCollected(address(this), 0, 1e18);
        (uint256 a0, uint256 a1) = l.collect();

        // TOKEN_HIGH sorts above the quote asset, so the token leg is amount1.
        assertEq(a0, 0, "the quote leg should be empty in this crank");
        assertEq(a1, 1e18, "THE TOKEN LEG WAS REPORTED AS A BALANCE, NOT A DELTA");
        assertEq(
            IERC20(TOKEN_HIGH).balanceOf(ArgusConstants.DEAD), 5e18, "the burn must still sweep the backlog"
        );
        _assertParkedClaimsAreBacked(l);
    }

    /// @dev Read the artifact's deployed bytecode, strip solc's CBOR metadata
    ///      trailer, and hash what is left. The trailer's own length lives in
    ///      its final two bytes.
    function _strippedRuntime(string memory path)
        internal
        view
        returns (bytes32 codehash, uint256 strippedLen, uint256 fullLen)
    {
        bytes memory rt = vm.parseJsonBytes(vm.readFile(path), ".deployedBytecode.object");
        fullLen = rt.length;
        uint256 cbor = (uint256(uint8(rt[fullLen - 2])) << 8) | uint256(uint8(rt[fullLen - 1]));
        strippedLen = fullLen - cbor - 2;

        bytes memory body = new bytes(strippedLen);
        for (uint256 i; i < strippedLen; ++i) {
            body[i] = rt[i];
        }
        codehash = keccak256(body);
    }

    function _eq(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}

/*//////////////////////////////////////////////////////////////////////////
    THE SOLVENCY INVARIANT, STATEFUL

    Audit F-2's property - sum of all parked claims <= the locker's balance -
    asserted after EVERY call in a fuzzed sequence rather than at the end of a
    scripted one. The targeted assertions in `ArgusV4FeeLockerTest` cover the
    shapes a human thought to write; this covers the orders nobody wrote.

    Mutant M20 (`_push` credits a claim on its SUCCESS branch as well) is the
    defect it exists to catch, and the run proving it goes red is in
    `V4_FEE_LOCKER_REMEDIATION.md` section "Task 2".
//////////////////////////////////////////////////////////////////////////*/

/// @notice The only actor that touches the locker during the invariant run.
///
/// @dev Every entry point is bounded rather than raw: an unbounded `quoteUsdc6`
///      would spend the whole run reverting inside the mock's funding, and an
///      invariant suite whose calls all revert is a green run over nothing. The
///      call counters below are asserted non-zero by the invariant contract for
///      exactly that reason.
contract SolvencyHandler {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    ArgusV4FeeLocker public immutable locker;
    MockV4Posm public immutable posm;
    address public immutable launchToken;
    ConfigurableReceiver public immutable partyA;
    ConfigurableReceiver public immutable partyB;

    uint256 public collects;
    uint256 public claims;
    uint256 public parks;

    constructor(
        ArgusV4FeeLocker l,
        MockV4Posm p,
        address token_,
        ConfigurableReceiver a,
        ConfigurableReceiver b
    ) {
        locker = l;
        posm = p;
        launchToken = token_;
        partyA = a;
        partyB = b;
    }

    function accrueAndCollect(uint96 rawQuote6, uint96 rawToken18) external {
        uint256 quote6 = uint256(rawQuote6) % 2_000_001;
        uint256 token18 = uint256(rawToken18) % 1e19;

        VM.deal(address(posm), address(posm).balance + ArgusUnits.toNative18(quote6));
        MockLaunchToken(launchToken).mint(address(posm), token18);
        // The launched token sorts ABOVE the quote asset in this fixture, so
        // the quote is currency0. Asserted in the invariant contract's setUp.
        posm.setOwed(quote6, token18);

        locker.collect();
        ++collects;
        if (locker.claimableNative18(address(partyA)) + locker.claimableNative18(address(partyB)) > 0) {
            ++parks;
        }
    }

    function setModes(uint8 a, uint8 b) external {
        // 0 = accept, 1 = refuse. Nothing else: modes 2 and 3 are gas burners
        // and re-entrants, which belong in their own dedicated tests where the
        // attack can be asserted to have FIRED.
        partyA.setMode(a % 2);
        partyB.setMode(b % 2);
    }

    function claimAs(bool useA) external {
        ConfigurableReceiver who = useA ? partyA : partyB;
        uint8 saved = who.mode();
        who.setMode(0); // a refusing claimant would only ever revert
        try who.claimFrom(address(locker)) {
            ++claims;
        } catch {}
        who.setMode(saved);
    }
}

contract ArgusV4FeeLockerSolvencyInvariant is Test {
    address internal constant TOKEN_HIGH = 0x9999999999999999999999999999999999999999;
    uint256 internal constant TOKEN_ID = 7;
    uint128 internal constant LIQ = 5e15;
    uint16 internal constant TREASURY_BPS = 3_000;

    ArgusV4FeeLocker internal locker;
    SolvencyHandler internal handler;
    ConfigurableReceiver internal partyA;
    ConfigurableReceiver internal partyB;

    function setUp() public {
        vm.etch(ArgusUnits.USDC, address(new MockArcUsdc()).code);
        vm.allowCheatcodes(ArgusUnits.USDC);
        vm.etch(TOKEN_HIGH, address(new MockLaunchToken()).code);
        assertGt(uint160(TOKEN_HIGH), uint160(ArgusUnits.USDC), "the fixture assumes the quote is currency0");

        ArgusV4FeeLocker impl = new ArgusV4FeeLocker();
        MockV4Posm posm = new MockV4Posm();

        partyA = new ConfigurableReceiver();
        partyB = new ConfigurableReceiver();

        locker = ArgusV4FeeLocker(Clones.clone(address(impl)));
        locker.initialize(IV4PositionManager(address(posm)), address(partyA), address(partyB), TREASURY_BPS);

        V4PoolKey memory k = V4PoolKey({
            currency0: ArgusUnits.USDC,
            currency1: TOKEN_HIGH,
            fee: 10_000,
            tickSpacing: 200,
            hooks: address(0)
        });
        posm.mintTo(address(locker), TOKEN_ID, k, LIQ);
        locker.bindPosition(TOKEN_ID, TOKEN_HIGH);
        assertTrue(locker.quoteIsToken0(), "the handler encodes owed amounts quote-first");

        handler = new SolvencyHandler(locker, posm, TOKEN_HIGH, partyA, partyB);
        targetContract(address(handler));
    }

    /// @notice EVERY PARKED CLAIM IS BACKED BY THE BALANCE, at every point in
    ///         every sequence the fuzzer builds.
    function invariant_parkedClaimsAreAlwaysBacked() public view {
        uint256 claims = locker.claimableNative18(address(partyA)) + locker.claimableNative18(address(partyB));
        assertLe(claims, address(locker).balance, "INSOLVENT: parked claims exceed the balance");
    }

    /// @notice The run's own control, in `afterInvariant` rather than as a
    ///         second invariant: an invariant is asserted BEFORE the first call
    ///         as well as after each one, so a counter-based control expressed
    ///         that way fails at setup by construction (measured).
    ///
    ///         An invariant suite whose every call reverted would satisfy the
    ///         assertion above for free, so the sequence is required to have
    ///         actually cranked, actually parked, and actually paid a claim out.
    ///
    /// @dev IF THIS FIRES AND NOTHING ELSE DOES, SUSPECT THE CACHE FIRST.
    ///      Foundry persists a failing sequence under
    ///      `cache/invariant/failures/<contract>/<invariant>` and REPLAYS it on
    ///      the next run - one shrunk call, which cranks nothing, so these three
    ///      assertions fail on a contract that is now correct. Measured while
    ///      building this file: a mutation run left the M20 counterexample in
    ///      the cache and the pristine contract then "failed" here. `forge
    ///      clean`, or delete that directory, before reading a result.
    function afterInvariant() public view {
        assertGt(
            handler.collects(),
            0,
            "no crank ever ran - the invariant proves nothing (a cached failure replay looks like this)"
        );
        assertGt(handler.parks(), 0, "nothing ever parked - solvency was never under test");
        assertGt(handler.claims(), 0, "no claim was ever drawn");
    }
}
