// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {ArgusV4Portal6, V4HookedLaunchParams} from "../../src/ArgusV4Portal6.sol";
import {
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView,
    V4SwapParams,
    V4TokenMeta
} from "../../src/ArgusV4Portal.sol";
import {V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {GuardsLib} from "../../src/libraries/GuardsLib.sol";
import {ArgusV4DevBuyERC20} from "../../src/libraries/ArgusV4DevBuyERC20.sol";
import {QuoteClass, QuoteRef, IArgusV4QuotePolicy} from "../../src/types/Portal6Types.sol";

/*//////////////////////////////////////////////////////////////////////////

    SPEC_PORTAL6_ADMISSION.md, driven.

    Three independent surfaces, tested at the level each one actually lives
    at rather than through one end-to-end `launch()` (which needs the full
    v4 pool/position-manager stack Portal #5's fork suites already carry and
    this file does not reproduce):

      PART A - {GuardsLib} directly. G1-G6, the two-class split, the G4-v3
               fix, the G5 four-state widening. No Portal instance needed -
               `check` is a pure function of its arguments plus one callback
               to `address(this)` for {GuardsLib-IOwnLockerRegistry}, which
               this file's own test contract implements.

      PART B - a REAL {ArgusV4Portal6}, deployed with the same class of
               stubs `HookedPortalUnlockSurface.t.sol` uses for Portal #5
               (code-bearing implementations that answer only what the
               constructor reads). Tests {quoteClass}/{addIssuer}/
               {removeIssuer}/{issuerAllowlist} and their admin gate -
               the one surface that needs a constructed contract because it
               is storage, not a pure function.

      PART C - {ArgusV4DevBuyERC20-devBuy}'s fee-on-transfer probe, called
               directly (it is an external library function; the pull and
               the probe both run before anything touches a PoolManager).
//////////////////////////////////////////////////////////////////////////*/

// ------------------------------------------------------------- the doubles --

/// @notice A plain mintable ERC-20. `dec` is settable per instance so G1/G4's
///         decimals-normalization is exercised at more than one scale.
contract MockQuote is ERC20 {
    uint8 private immutable dec;

    constructor(string memory name_, uint8 dec_) ERC20(name_, "MQ") {
        dec = dec_;
    }

    function decimals() public view override returns (uint8) {
        return dec;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Charges a flat 10% on every transfer/transferFrom - the shape
///         {ArgusV4DevBuyERC20-FeeOnTransferQuote} exists to catch.
contract FeeOnTransferQuote is ERC20 {
    constructor() ERC20("Fee", "FEE") {}

    function decimals() public pure override returns (uint8) {
        return 18;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 10;
            super._update(from, address(0xdEaD), fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}

/// @notice A v3-pool-shaped double: just the four reads {GuardsLib}'s G2/G4
///         make of a real pool.
contract MockV3Pool {
    address public token0;
    address public token1;
    uint24 public fee;

    constructor(address t0, address t1, uint24 fee_) {
        token0 = t0;
        token1 = t1;
        fee = fee_;
    }
}

contract MockV3Factory {
    mapping(bytes32 => address) private pools;

    function setPool(address t0, address t1, uint24 fee_, address pool) external {
        pools[keccak256(abi.encode(t0, t1, fee_))] = pool;
    }

    function getPool(address t0, address t1, uint24 fee_) external view returns (address) {
        return pools[keccak256(abi.encode(t0, t1, fee_))];
    }
}

/// @notice The v3 NonfungiblePositionManager's `positions`/`ownerOf`, reduced
///         to the fields G5 reads.
contract MockNpm {
    struct Pos {
        address token0;
        address token1;
        uint24 fee;
        uint128 liquidity;
        address owner;
    }

    mapping(uint256 => Pos) public pos;

    function setPosition(uint256 id, address t0, address t1, uint24 fee_, uint128 liq, address owner)
        external
    {
        pos[id] = Pos(t0, t1, fee_, liq, owner);
    }

    function ownerOf(uint256 id) external view returns (address) {
        return pos[id].owner;
    }

    function positions(uint256 id)
        external
        view
        returns (
            uint96,
            address,
            address token0,
            address token1,
            uint24 fee_,
            int24,
            int24,
            uint128 liquidity,
            uint256,
            uint256,
            uint128,
            uint128
        )
    {
        Pos storage p = pos[id];
        return (0, address(0), p.token0, p.token1, p.fee, 0, 0, p.liquidity, 0, 0, 0, 0);
    }
}

contract MockPolicy is IArgusV4QuotePolicy {
    bool public permit = true;
    mapping(address => bool) public lockers;
    mapping(uint8 => uint128) public floors;

    function setPermit(bool v) external {
        permit = v;
    }

    function setLocker(address who, bool v) external {
        lockers[who] = v;
    }

    function setFloor(uint8 venue, uint128 v) external {
        floors[venue] = v;
    }

    function permitQuote(address, QuoteRef calldata) external view returns (bool) {
        return permit;
    }

    function isLocker(address who) external view returns (bool) {
        return lockers[who];
    }

    function depthFloor(uint8 venue) external view returns (uint128) {
        return floors[venue];
    }
}

/// @notice Reports `owner()` as a fixed address - used to prove G5's
///         same-controller rejection against a CONTRACT owner, not just a
///         bare EOA equality.
contract MockControlledOwner {
    address public owner;

    constructor(address owner_) {
        owner = owner_;
    }
}

/// @notice A code-bearing stand-in for `tokenImpl`/`lockerImpl`/
///         `splitterImpl`/`v3Factory`/`v3PositionManager`/`policy` at
///         construction - the same shape `ImplStub` in
///         `HookedPortalUnlockSurface.t.sol` uses for Portal #5. `policy`
///         additionally needs real `IArgusV4QuotePolicy` answers because the
///         constructor does not call it, but {MockPolicy} above already
///         covers that role wherever a real one is needed.
contract ImplStub {
    address public defaultQuote;

    constructor(address defaultQuote_) {
        defaultQuote = defaultQuote_;
    }

    function quoteAsset() external view returns (address) {
        return defaultQuote;
    }
}

/// @notice A StateView pointed at one PoolManager - the one cross-check
///         Portal #6's constructor makes of it.
contract PointedStateView is IV4StateView {
    address public immutable pm;

    constructor(address pm_) {
        pm = pm_;
    }

    function poolManager() external view returns (address) {
        return pm;
    }

    function getSlot0(bytes32) external pure returns (uint160, int24, uint24, uint24) {
        return (79_228_162_514_264_337_593_543_950_336, 0, 0, 0);
    }

    function getLiquidity(bytes32) external pure returns (uint128) {
        return 0;
    }
}

interface IUnlockCallback {
    function unlockCallback(bytes calldata data) external returns (bytes memory);
}

/// @notice Answers `unlock` by calling back into whichever caller invoked
///         it, and reports a settled spend equal to what was offered (a
///         lossless swap) - enough to drive {ArgusV4DevBuyERC20-devBuy} past
///         its fee-on-transfer probe and into a real `unlockCallback` round
///         trip without a full v4 pool.
///
/// @dev Calls back through {IUnlockCallback} rather than casting `msg.sender`
///      to `ArgusV4Portal6` directly - Part C calls {ArgusV4DevBuyERC20-devBuy}
///      straight from a bare test contract, not a deployed Portal, so the
///      caller is whatever implements the callback, not necessarily a Portal.
contract AnsweringPoolManager6 is IV4PoolManager {
    int256 public delta;

    function setDelta(int128 amount0, int128 amount1) external {
        delta = (int256(amount0) << 128) | int256(uint256(uint128(amount1)));
    }

    function initialize(V4PoolKey memory, uint160) external pure returns (int24) {
        return 0;
    }

    function unlock(bytes calldata data) external returns (bytes memory) {
        return IUnlockCallback(msg.sender).unlockCallback(data);
    }

    function swap(V4PoolKey memory, V4SwapParams memory, bytes calldata) external view returns (int256) {
        return delta;
    }

    function sync(address) external {}

    function settle() external payable returns (uint256) {
        return 0;
    }

    function take(address, address, uint256) external {}
}

// ------------------------------------------------------------------ Part A --

contract GuardsLibTwoClassTest is Test {
    MockV3Factory internal factory;
    MockNpm internal npm;
    MockPolicy internal policy;

    address internal creator = address(0xC2EA704);
    address internal other = address(0xBEEF);

    /// @dev {GuardsLib-IOwnLockerRegistry}: `check` is called DIRECTLY from
    ///      this test contract (not delegatecalled through a Portal), so
    ///      `address(this)` inside the library IS this contract, and G5's
    ///      "our own locker" state reads THIS mapping.
    mapping(address => bool) public isOwnLocker;

    function setUp() public {
        factory = new MockV3Factory();
        npm = new MockNpm();
        policy = new MockPolicy();
        policy.setFloor(0, 1e18); // 1.0 quote, normalized, for the v3 floor
    }

    function _venues() internal view returns (GuardsLib.Venues memory) {
        return GuardsLib.Venues({
            policy: address(policy),
            v3Factory: address(factory),
            npm: address(npm),
            posm: address(0xDEAD1),
            stateView: address(0xDEAD2)
        });
    }

    function _validRef(address quote, address pool, uint256 posId)
        internal
        pure
        returns (QuoteRef memory)
    {
        return QuoteRef({
            quoteAsset: quote,
            venue: 0,
            v3Pool: pool,
            positionId: posId,
            v4KeyCurrency0: address(0),
            v4KeyCurrency1: address(0),
            v4KeyFee: 0,
            v4KeyTickSpacing: 0,
            v4KeyHooks: address(0)
        });
    }

    // ---- G1, both classes -------------------------------------------------

    function test_G1_runsForBothClasses_codelessQuoteRefused() public {
        QuoteRef memory ref = _validRef(address(0xC0DE1E55), address(0), 0);

        vm.expectRevert(GuardsLib.QuoteShape.selector);
        GuardsLib.check(QuoteClass.PERMISSIONLESS, creator, ref, _venues());

        vm.expectRevert(GuardsLib.QuoteShape.selector);
        GuardsLib.check(QuoteClass.ALLOWLISTED, creator, ref, _venues());
    }

    // ---- the two-class split itself ---------------------------------------

    /// @notice THE CENTRAL CLAIM. A Class-A launch with a garbage pool
    ///         reference (an address with no code, an unrelated position id)
    ///         is admitted anyway, because G2-G6 never run for it - only G1
    ///         does, and this quote passes G1.
    function test_ClassA_admitsGarbageMarketRef_G2throughG6neverRun() public {
        MockQuote quote = new MockQuote("Q", 18);
        QuoteRef memory ref = _validRef(address(quote), address(0xC0DE1E55), 999);

        // Positive control: the SAME ref, as Class B, is refused - proving
        // this is not a ref that happens to be valid. `0xC0DE1E55` has no
        // code, so `_v3`'s FIRST call (`token0()`, unwrapped - G2's own
        // reads are not behind a try/catch) reverts with Solidity's own
        // "call to non-contract address" rather than a named {GuardsLib}
        // error; the selector is not the point here, only that Class B
        // refuses where Class A does not.
        vm.expectRevert();
        GuardsLib.check(QuoteClass.PERMISSIONLESS, creator, ref, _venues());

        GuardsLib.check(QuoteClass.ALLOWLISTED, creator, ref, _venues());
    }

    function test_ClassB_admitsAValidV3Reference() public {
        MockQuote quote = new MockQuote("Q", 18);
        MockQuote token = new MockQuote("T", 18);
        MockV3Pool pool = new MockV3Pool(address(quote), address(token), 10_000);
        factory.setPool(address(quote), address(token), 10_000, address(pool));
        quote.mint(address(pool), 2e18); // above the 1e18 floor

        npm.setPosition(1, address(quote), address(token), 10_000, 500, address(0xdEaD));
        QuoteRef memory ref = _validRef(address(quote), address(pool), 1);

        GuardsLib.check(QuoteClass.PERMISSIONLESS, creator, ref, _venues());
    }

    // ---- G4, fixed for v3: decimals-normalized -----------------------------

    /// @notice A 6-decimal quote's RAW balance sits far below an 18-decimal
    ///         floor number, but NORMALIZED to 18dp it clears the same floor
    ///         a genuinely-18dp quote would need. Proves the comparison is
    ///         decimals-aware rather than comparing raw units across scales.
    function test_G4_v3_normalizesAcrossDecimals() public {
        MockQuote quote6 = new MockQuote("Q6", 6);
        MockQuote token = new MockQuote("T", 18);
        MockV3Pool pool = new MockV3Pool(address(quote6), address(token), 10_000);
        factory.setPool(address(quote6), address(token), 10_000, address(pool));

        // 1.5 quote units at 6dp = 1_500_000 raw - a number that would fail
        // an UNNORMALIZED comparison against a 1e18 floor by twelve orders
        // of magnitude, and clears it once scaled to 18dp (1.5e18 >= 1e18).
        quote6.mint(address(pool), 1_500_000);
        npm.setPosition(1, address(quote6), address(token), 10_000, 500, address(0xdEaD));
        QuoteRef memory ref = _validRef(address(quote6), address(pool), 1);

        GuardsLib.check(QuoteClass.PERMISSIONLESS, creator, ref, _venues());
    }

    function test_G4_v3_belowNormalizedFloorReverts() public {
        MockQuote quote6 = new MockQuote("Q6", 6);
        MockQuote token = new MockQuote("T", 18);
        MockV3Pool pool = new MockV3Pool(address(quote6), address(token), 10_000);
        factory.setPool(address(quote6), address(token), 10_000, address(pool));

        // 0.5 quote units at 6dp, normalized to 0.5e18 - under the 1e18 floor.
        quote6.mint(address(pool), 500_000);
        npm.setPosition(1, address(quote6), address(token), 10_000, 500, address(0xdEaD));
        QuoteRef memory ref = _validRef(address(quote6), address(pool), 1);

        vm.expectRevert(GuardsLib.RefDepth.selector);
        GuardsLib.check(QuoteClass.PERMISSIONLESS, creator, ref, _venues());
    }

    // ---- G5, the four states ------------------------------------------------

    function test_G5_state1_burnedPositionAdmitted() public {
        MockQuote quote = new MockQuote("Q", 18);
        MockQuote token = new MockQuote("T", 18);
        MockV3Pool pool = new MockV3Pool(address(quote), address(token), 10_000);
        factory.setPool(address(quote), address(token), 10_000, address(pool));
        quote.mint(address(pool), 2e18);
        npm.setPosition(1, address(quote), address(token), 10_000, 500, address(0xdEaD));
        QuoteRef memory ref = _validRef(address(quote), address(pool), 1);

        GuardsLib.check(QuoteClass.PERMISSIONLESS, creator, ref, _venues());
    }

    function test_G5_state2_sameControllerRejected_directOwner() public {
        MockQuote quote = new MockQuote("Q", 18);
        MockQuote token = new MockQuote("T", 18);
        MockV3Pool pool = new MockV3Pool(address(quote), address(token), 10_000);
        factory.setPool(address(quote), address(token), 10_000, address(pool));
        quote.mint(address(pool), 2e18);
        // The position is owned DIRECTLY by the launching creator.
        npm.setPosition(1, address(quote), address(token), 10_000, 500, creator);
        QuoteRef memory ref = _validRef(address(quote), address(pool), 1);

        vm.expectRevert(GuardsLib.SameControllerLock.selector);
        GuardsLib.check(QuoteClass.PERMISSIONLESS, creator, ref, _venues());
    }

    function test_G5_state2_sameControllerRejected_ownedContract() public {
        MockQuote quote = new MockQuote("Q", 18);
        MockQuote token = new MockQuote("T", 18);
        MockV3Pool pool = new MockV3Pool(address(quote), address(token), 10_000);
        factory.setPool(address(quote), address(token), 10_000, address(pool));
        quote.mint(address(pool), 2e18);
        // The position is owned by a CONTRACT the creator controls.
        MockControlledOwner ownedLocker = new MockControlledOwner(creator);
        npm.setPosition(1, address(quote), address(token), 10_000, 500, address(ownedLocker));
        QuoteRef memory ref = _validRef(address(quote), address(pool), 1);

        vm.expectRevert(GuardsLib.SameControllerLock.selector);
        GuardsLib.check(QuoteClass.PERMISSIONLESS, creator, ref, _venues());

        // Positive control: the IDENTICAL setup, once `ownedLocker` is ALSO
        // adapter-allowlisted (state 3), is admitted for a DIFFERENT creator
        // who does not control it - proving the earlier revert was really
        // about the controller relationship and not about `ownedLocker`
        // being unrecognised for some other reason.
        policy.setLocker(address(ownedLocker), true);
        GuardsLib.check(QuoteClass.PERMISSIONLESS, other, ref, _venues());
    }

    function test_G5_state3_adapterAllowlistedAdmitted() public {
        MockQuote quote = new MockQuote("Q", 18);
        MockQuote token = new MockQuote("T", 18);
        MockV3Pool pool = new MockV3Pool(address(quote), address(token), 10_000);
        factory.setPool(address(quote), address(token), 10_000, address(pool));
        quote.mint(address(pool), 2e18);
        address someLocker = address(0x10CCEA);
        npm.setPosition(1, address(quote), address(token), 10_000, 500, someLocker);
        policy.setLocker(someLocker, true);
        QuoteRef memory ref = _validRef(address(quote), address(pool), 1);

        GuardsLib.check(QuoteClass.PERMISSIONLESS, creator, ref, _venues());
    }

    function test_G5_state4_ourOwnLockerAdmitted_withoutPolicy() public {
        MockQuote quote = new MockQuote("Q", 18);
        MockQuote token = new MockQuote("T", 18);
        MockV3Pool pool = new MockV3Pool(address(quote), address(token), 10_000);
        factory.setPool(address(quote), address(token), 10_000, address(pool));
        quote.mint(address(pool), 2e18);
        address ourLocker = address(0x10CCE7);
        npm.setPosition(1, address(quote), address(token), 10_000, 500, ourLocker);
        isOwnLocker[ourLocker] = true; // registered, NOT policy-allowlisted
        QuoteRef memory ref = _validRef(address(quote), address(pool), 1);

        GuardsLib.check(QuoteClass.PERMISSIONLESS, creator, ref, _venues());
    }

    function test_G5_noStateMatches_refused() public {
        MockQuote quote = new MockQuote("Q", 18);
        MockQuote token = new MockQuote("T", 18);
        MockV3Pool pool = new MockV3Pool(address(quote), address(token), 10_000);
        factory.setPool(address(quote), address(token), 10_000, address(pool));
        quote.mint(address(pool), 2e18);
        address stranger = address(0x57Ea4);
        npm.setPosition(1, address(quote), address(token), 10_000, 500, stranger);
        QuoteRef memory ref = _validRef(address(quote), address(pool), 1);

        vm.expectRevert(GuardsLib.RefLock.selector);
        GuardsLib.check(QuoteClass.PERMISSIONLESS, creator, ref, _venues());
    }

    // ---- G6, policy consultation --------------------------------------------

    function test_G6_policyRefusalReverts() public {
        MockQuote quote = new MockQuote("Q", 18);
        MockQuote token = new MockQuote("T", 18);
        MockV3Pool pool = new MockV3Pool(address(quote), address(token), 10_000);
        factory.setPool(address(quote), address(token), 10_000, address(pool));
        quote.mint(address(pool), 2e18);
        npm.setPosition(1, address(quote), address(token), 10_000, 500, address(0xdEaD));
        policy.setPermit(false);
        QuoteRef memory ref = _validRef(address(quote), address(pool), 1);

        vm.expectRevert(GuardsLib.PolicyRefused.selector);
        GuardsLib.check(QuoteClass.PERMISSIONLESS, creator, ref, _venues());
    }
}

// ------------------------------------------------------------------ Part B --

/// @notice {quoteClass}/{addIssuer}/{removeIssuer} against a REAL, deployed
///         `ArgusV4Portal6` - storage-backed admission, not a pure function,
///         so it needs an instance. The instance is construction-only: no
///         test here calls `launch`.
contract Portal6AdmissionSurfaceTest is Test {
    ArgusV4Portal6 internal portal;
    address internal admin = address(0xADAA1);
    MockQuote internal quote;

    function setUp() public {
        quote = new MockQuote("Q", 18);
        ImplStub tokenImpl = new ImplStub(address(quote));
        ImplStub other = new ImplStub(address(0)); // code-bearing, no interface calls made on it
        AnsweringPoolManager6 pm = new AnsweringPoolManager6();

        portal = new ArgusV4Portal6(
            IV4PoolManager(address(pm)),
            IV4PositionManagerPad(address(0xB0DE)),
            IV4StateView(address(new PointedStateView(address(pm)))),
            address(tokenImpl),
            address(other),
            address(other),
            address(quote),
            address(0x7EA5),
            1_000,
            10_000,
            admin,
            ArgusV4Portal6.Portal6Extras({
                v3Factory: address(other),
                v3PositionManager: address(other),
                policy: address(other)
            })
        );
    }

    function test_quoteClass_defaultsToPermissionless() public view {
        assertEq(uint8(portal.quoteClass(address(0x1234))), uint8(QuoteClass.PERMISSIONLESS));
    }

    function test_addIssuer_movesTheClassAndEmitsAndIsReflectedInIssuerAllowlist() public {
        address issuer = address(0xC2EA704);
        assertFalse(portal.issuerAllowlist(issuer));

        vm.prank(admin);
        portal.addIssuer(issuer);

        assertTrue(portal.issuerAllowlist(issuer));
        assertEq(uint8(portal.quoteClass(issuer)), uint8(QuoteClass.ALLOWLISTED));
    }

    function test_removeIssuer_movesBackToPermissionless() public {
        address issuer = address(0xC2EA704);
        vm.prank(admin);
        portal.addIssuer(issuer);
        assertEq(uint8(portal.quoteClass(issuer)), uint8(QuoteClass.ALLOWLISTED));

        vm.prank(admin);
        portal.removeIssuer(issuer);

        assertEq(uint8(portal.quoteClass(issuer)), uint8(QuoteClass.PERMISSIONLESS));
    }

    /// @notice NOT behind the pointer timelock - see {issuerAllowlist}'s own
    ///         doc. Proven here by the absence of any `queuePointer`/wait in
    ///         the calls above (they land in the SAME transaction as the
    ///         admin's call), not merely asserted in a comment.
    function test_addIssuer_isNotBehindATimelock() public {
        address issuer = address(0xC2EA704);
        vm.prank(admin);
        portal.addIssuer(issuer);
        // No `vm.warp`, no `queuePointer`/`executePointer` - it already took
        // effect.
        assertTrue(portal.issuerAllowlist(issuer));
    }

    function test_addIssuer_revertsForNonAdmin() public {
        vm.prank(address(0xBEEF));
        vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
        portal.addIssuer(address(0xC2EA704));
    }

    function test_removeIssuer_revertsForNonAdmin() public {
        vm.prank(address(0xBEEF));
        vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
        portal.removeIssuer(address(0xC2EA704));
    }

    function test_addIssuer_revertsOnZeroAddress() public {
        vm.prank(admin);
        vm.expectRevert(); // ArgusErrors.ZeroAddress
        portal.addIssuer(address(0));
    }
}

// ------------------------------------------------------------------ Part C --

/// @notice {ArgusV4DevBuyERC20-devBuy}'s fee-on-transfer probe. Called
///         directly - it is `external`, so this test contract's own call
///         delegatecalls into the library exactly as `ArgusV4Portal6-launch`
///         does, and `address(this)` inside `devBuy` is THIS test contract.
///
/// @dev 🔴 `vm.prank` DOES NOT REACH `msg.sender` INSIDE A DELEGATECALLED
///      LIBRARY, AND THAT IS WHY THE FIRST DRAFT OF THIS FILE FAILED BOTH
///      TESTS HERE WITH `ERC20InsufficientAllowance` FOR FOUNDRY'S OWN
///      DEFAULT SENDER. DELEGATECALL does not open a new call frame with a
///      settable caller - the delegatecalled code inherits whatever
///      `msg.sender` the CURRENT execution already has, which is fixed for
///      the whole test function (whoever forge invoked it as) and is NOT
///      the target of a `vm.prank` aimed at the delegatecall instruction
///      itself. So `payer` below is captured as `msg.sender` AT THE TOP OF
///      THE TEST FUNCTION - the one identity `devBuy`'s pull will actually
///      see - and every mint/approve is done AS that address via `vm.prank`
///      on the plain (non-delegatecall) calls that reach `quote` directly,
///      never on the call to `devBuy` itself.
contract DevBuyERC20FeeOnTransferTest is Test, IUnlockCallback {
    address internal token; // the LAUNCHED token side - not exercised by the probe itself
    AnsweringPoolManager6 internal pm;
    PointedStateView internal stateView;

    function setUp() public {
        pm = new AnsweringPoolManager6();
        stateView = new PointedStateView(address(pm));
        token = address(new MockQuote("TOK", 18));
        MockQuote(token).mint(address(this), 100); // so the credit leg has something to hand out
    }

    /// @dev Stands in for {ArgusV4Portal6-unlockCallback} - this test IS the
    ///      "Portal" {AnsweringPoolManager6} calls back, so it forwards to
    ///      the same library function the real one does.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        return ArgusV4DevBuyERC20.unlockBody(data, IV4PoolManager(address(pm)), IV4StateView(address(stateView)));
    }

    /// @notice THE POSITIVE CONTROL. An ordinary, lossless ERC-20 pull
    ///         reaches the real `unlock` round trip and returns cleanly -
    ///         proving the probe does not fire on the common case before it
    ///         is asked to fire on the fee-charging one below.
    ///
    /// @dev `unlockBody` orders the pool key by raw address value
    ///      (`tokenIsToken0 = uint160(token) < uint160(quote)`), which is NOT
    ///      knowable before `quote` is deployed - so the delta this mock
    ///      hands back is assembled AFTER both addresses exist, with the
    ///      credit/debit legs placed on whichever side `token`/`quote`
    ///      actually sort to, rather than assumed.
    function test_control_ordinaryQuote_devBuyCompletes() public {
        address payer = msg.sender;
        MockQuote quote = new MockQuote("Q", 18);
        bool tokenIsToken0 = uint160(token) < uint160(address(quote));
        // tokenDelta (the credit `take()` pays out) is POSITIVE; quoteDelta
        // (what `owed = -quoteDelta` settles) is NEGATIVE. Which slot each
        // lands in depends on which currency sorts first.
        pm.setDelta(
            tokenIsToken0 ? int128(100) : int128(-1000), tokenIsToken0 ? int128(-1000) : int128(100)
        );

        quote.mint(payer, 1_000e18);
        vm.prank(payer);
        quote.approve(address(this), 1_000e18);

        ArgusV4DevBuyERC20.devBuy(
            token, address(0xB00C), 1_000_000e18, IV4PoolManager(address(pm)), 10_000, address(quote), 1_000
        );

        assertEq(quote.balanceOf(payer), 1_000e18 - 1_000);
    }

    function test_feeOnTransferQuote_reverts() public {
        address payer = msg.sender;
        FeeOnTransferQuote quote = new FeeOnTransferQuote();
        quote.mint(payer, 1_000e18);
        vm.prank(payer);
        quote.approve(address(this), 1_000e18);

        vm.expectRevert(ArgusV4DevBuyERC20.FeeOnTransferQuote.selector);
        ArgusV4DevBuyERC20.devBuy(
            token, address(0xB00C), 1_000_000e18, IV4PoolManager(address(pm)), 10_000, address(quote), 1_000
        );
    }
}
