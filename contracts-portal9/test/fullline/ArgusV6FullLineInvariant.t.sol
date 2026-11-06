// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "v4-core/types/PoolOperation.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {CustomRevert} from "v4-core/libraries/CustomRevert.sol";
import {DeltaResolver} from "v4-periphery/src/base/DeltaResolver.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6Locker} from "../../src/ArgusV6Locker.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";
import {IArgusV6Token} from "../../src/interfaces/IArgusV6Token.sol";
import {IArgusV6TaxHook} from "../../src/interfaces/IArgusV6TaxHook.sol";
import {IArgusV6FeeRouter} from "../../src/interfaces/IArgusV6FeeRouter.sol";
import {IArgusV6LaneExecutor} from "../../src/interfaces/IArgusV6LaneExecutor.sol";
import {IArgusV6TakeoverDesk} from "../../src/interfaces/IArgusV6TakeoverDesk.sol";
import {IArgusV6Portal} from "../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6Basket} from "../../src/interfaces/IArgusV6Baskets.sol";
import {
    Claim,
    CrankGroup,
    Lane,
    LaunchParams,
    LaunchRecord,
    PayoutConfig,
    PayoutMode,
    PricePoolSpec,
    QuoteKind,
    RouterLeg,
    TaxHookConfig
} from "../../src/types/ArgusV6Types.sol";
import {MockBlocklistToken, MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {MockUniV3Pool} from "../p1a/mocks/PriceVenueMocks.sol";
import {FullLineUnitBase} from "./FullLineUnitBase.sol";

/// @notice I-17 probe: an outsider adds liquidity to a launch pool directly through the PoolManager. If the hook ever
///         lets it through, the callback reverts with `Added()` (so the caller can tell success from a refusal without
///         settling anything).
contract OutsiderLiquidity is IUnlockCallback {
    error Added();

    IPoolManager immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function add(PoolKey calldata key) external {
        pm.unlock(abi.encode(key));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        PoolKey memory key = abi.decode(data, (PoolKey));
        pm.modifyLiquidity(key, ModifyLiquidityParams(-887_200, 887_200, 1e9, bytes32(0)), "");
        revert Added();
    }
}

/// @notice I-12 probe (v2.24, IA1-001): anyone's `PoolManager.donate` to a launch pool, in either currency or both.
///         The hook (0x28EC) must refuse every one. If the PoolManager ever accepts one, the callback reverts with
///         `Donated()` (nothing is paid, and an accepted donation is told apart from a refusal) and `accepted` counts
///         it. IA-F1 (IA-V-B N1): a refusal counts only when its revert data is exactly the hook's wrapped
///         `DonationRefused`; any other revert (a wrong probe key would give `PoolNotInitialized`, say) is
///         `refusedOther`, which I-12 requires to stay 0, so `accepted == 0` cannot hold vacuously.
///         Kept outside the fixture contract, which is at the assembler's code-size limit.
contract DonationProbe is IUnlockCallback {
    error Donated();

    IPoolManager immutable pm;
    address immutable owner;
    uint256 public attempts;
    uint256 public accepted;
    uint256 public refusedOther;

    constructor(IPoolManager pm_) {
        pm = pm_;
        owner = msg.sender;
    }

    /// @notice The fuzzer's action (this probe is a second invariant target): one donation of `a0` / `a1` (each below
    ///         1e24) to launch `i % 5`'s pool.
    function donate(uint256 i, uint256 a0, uint256 a1) external {
        ArgusV6FullLineInvariantTest(owner).inflowBoundary(); // A5 (IA-V-A V-A-04)
        (address token, address quote,, address hook,,) = ArgusV6FullLineInvariantTest(owner).lsOf(i % 5);
        (address c0, address c1) = token < quote ? (token, quote) : (quote, token);
        PoolKey memory key = PoolKey(Currency.wrap(c0), Currency.wrap(c1), 0x800000, 200, IHooks(hook));
        ++attempts;
        try pm.unlock(abi.encode(key, a0 % 1e24, a1 % 1e24)) {
            ++accepted;
        } catch (bytes memory err) {
            // forge-lint: disable-next-line(unsafe-typecast) -- the selector is the first four bytes by definition
            if (bytes4(err) == Donated.selector) ++accepted;
            else if (keccak256(err) != keccak256(_refused(hook))) ++refusedOther;
        }
    }

    /// @dev The exact revert a refused donation carries: the PoolManager wraps the hook's `DonationRefused`.
    function _refused(address hook) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(
            CustomRevert.WrappedError.selector,
            hook,
            IHooks.beforeDonate.selector,
            abi.encodeWithSelector(IArgusV6TaxHook.DonationRefused.selector),
            abi.encodeWithSelector(Hooks.HookCallFailed.selector)
        );
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, uint256 a0, uint256 a1) = abi.decode(data, (PoolKey, uint256, uint256));
        pm.donate(key, a0, a1, "");
        revert Donated();
    }
}

/// @notice IA-F1 (IA-V-B N2, "Add" 4): a credit on a launch's own position WITHOUT a donation, so the locker's
///         layer-2 path (`DECREASE_LIQUIDITY(0)` + `TAKE_PAIR`, v2.24 §0.16) runs under fuzzing on the full line.
///         `credit` raises launch `i % 5`'s `feeGrowthGlobal{0,1}X128` (StateLibrary's `Pool.State` slot + 1 / + 2) by
///         `ceil(f * 2^128 / L)`, L being the position's liquidity (the pool's only liquidity, R-HOOK-12), so the
///         position accrues exactly `f`, and gives the PoolManager `f` of that currency, as a donation's settle would:
///         the quote is minted (the basket through its own `mint`), the launch token is paid by one of the three
///         traders. Side 0: quote, 1: launch token, 2: both. The next executed LIQUIDITY crank of that launch resolves
///         it; the fixture's `actCrank` then checks I-12 and R-ESC-1 across it. A second invariant target, as
///         `DonationProbe` (the fixture is at the assembler's code-size limit); only `credit` is fuzzed.
contract CreditProbe {
    using StateLibrary for IPoolManager;

    Vm constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 constant Q128 = 1 << 128;

    IPoolManager immutable pm;
    IPositionManager immutable posm;
    IArgusV6Portal immutable portal;
    IArgusV6Basket immutable basket;
    address immutable owner;
    uint256 public quoteCredits;
    uint256 public tokenCredits;

    constructor(IPoolManager pm_, IPositionManager posm_, IArgusV6Portal portal_, address basket_) {
        (pm, posm, portal, basket, owner) = (pm_, posm_, portal_, IArgusV6Basket(basket_), msg.sender);
    }

    function credit(uint256 i, uint256 side, uint256 amt, uint256 actor) external {
        ArgusV6FullLineInvariantTest t = ArgusV6FullLineInvariantTest(owner);
        t.inflowBoundary(); // A5 (IA-V-A V-A-04)
        (address token, address quote,,,,) = t.lsOf(i % 5);
        LaunchRecord memory r = portal.launches(token);
        uint256 l = posm.getPositionLiquidity(r.positionId);
        side = side % 3;
        if (side != 1) {
            uint256 f = 1 + amt % (5_000 * 10 ** IDecimals(quote).decimals()); // up to 5,000 quote units
            _mintTo(quote, address(pm), f);
            _raise(r.poolId, r.tokenIsToken0 ? 2 : 1, f, l);
            ++quoteCredits;
        }
        if (side != 0) {
            // forge-lint: disable-next-line(unsafe-typecast) -- the three fixture traders
            address who = [address(0xA11CE), address(0xB0B), address(0xCA201)][actor % 3];
            uint256 bal = IERC20(token).balanceOf(who);
            if (bal < 10) return;
            uint256 f = 1 + (amt >> 8) % (bal / 10); // up to a tenth of the trader's tokens
            VM.prank(who);
            // forge-lint: disable-next-line(erc20-unchecked-transfer)
            IERC20(token).transfer(address(pm), f);
            _raise(r.poolId, r.tokenIsToken0 ? 1 : 2, f, l);
            ++tokenCredits;
        }
    }

    /// @dev `feeGrowthGlobal{offset - 1}X128` up by `ceil(f * 2^128 / l)`: the position accrues exactly `f`.
    function _raise(bytes32 poolId, uint256 offset, uint256 f, uint256 l) internal {
        bytes32 slot = bytes32(uint256(StateLibrary._getPoolStateSlot(PoolId.wrap(poolId))) + offset);
        VM.store(
            address(pm), slot, bytes32(uint256(VM.load(address(pm), slot)) + FullMath.mulDivRoundingUp(f, Q128, l))
        );
    }

    function _mintTo(address asset, address to, uint256 amount) internal {
        if (asset != address(basket)) return MockERC20D(asset).mint(to, amount);
        address[] memory cs = basket.constituents();
        uint256[] memory need = basket.amountsFor(amount, true);
        for (uint256 k; k < cs.length; ++k) {
            MockERC20D(cs[k]).mint(address(this), need[k]);
            IERC20(cs[k]).approve(address(basket), need[k]);
        }
        basket.mint(amount, to);
    }
}

/// @notice The I-1…I-18 handler: bounds the fuzzer's inputs and forwards to the fixture's `act*` functions, which run
///         the real line through R11c's / R14's helpers and keep the ghost state.
contract FullLineHandler {
    ArgusV6FullLineInvariantTest immutable t;

    constructor(ArgusV6FullLineInvariantTest t_) {
        t = t_;
    }

    function swap(uint256 i, uint256 shape, uint256 amt, uint256 actor) external {
        t.actSwap(i, shape, amt, actor);
    }

    function swapAgain(uint256 i, uint256 shape, uint256 amt, uint256 actor) external {
        t.actSwap(i, shape, amt, actor);
    }

    function crank(uint256 i, uint256 which) external {
        t.actCrank(i, which);
    }

    function roll(uint256 blocks) external {
        t.actRoll(blocks);
    }

    function warp(uint256 secs) external {
        t.actWarp(secs);
    }

    function claimDividends(uint256 i, uint256 actor) external {
        t.actDividends(i, actor);
    }

    function claimCreator(uint256 i, uint256 leg) external {
        t.actCreator(i, leg);
    }

    function identity(uint256 kind, uint256 recipient) external {
        t.actIdentity(kind, recipient);
    }

    function router(uint256 op, uint256 token, uint256 leg) external {
        t.actRouter(op, token, leg);
    }

    function pushTreasury(uint256 i) external {
        t.actPushTreasury(i);
    }

    function ctoApply(uint256 i, uint256 actor) external {
        t.actCtoApply(i, actor);
    }

    function ctoApprove(uint256 i, uint256 app) external {
        t.actCtoApprove(i, app);
    }

    function ctoReject(uint256 i, uint256 app) external {
        t.actCtoReject(i, app);
    }

    function ctoExpire(uint256 i, uint256 app) external {
        t.actCtoExpire(i, app);
    }

    function ctoWithdraw(uint256 actor) external {
        t.actCtoWithdraw(actor);
    }

    function blocklist(uint256 target, bool on) external {
        t.actBlocklist(target, on);
    }

    function oracle(bool broken) external {
        t.actOracle(broken);
    }

    function pause(bool on) external {
        t.actPause(on);
    }

    function tryLaunch() external {
        t.actTryLaunch();
    }

    function outsiderLiquidity(uint256 i) external {
        t.actOutsider(i);
    }

    function factoryPoke(uint256 kind, uint256 actor) external {
        t.actFactoryPoke(kind, actor);
    }

    function sandwich(uint256 i, uint256 amt, bool crankBetween) external {
        t.actSandwich(i, amt, crankBetween);
    }

    function basket(bool mint, uint256 amt, uint256 actor) external {
        t.actBasket(mint, amt, actor);
    }
}

/// @notice R14 Part C: the §9.1 invariants I-1…I-18 as Foundry invariant tests on the FULL LINE (every contract real
///         except the lock vault, R-LV-1). Five launches cover both token orderings and 6- and 18-decimal quotes, every
///         payout mode, a basket quote and a blocklistable 6-decimal quote:
///         - L0: USDC (6, USD), quote = currency0, WALLET(W), 3%/5%
///         - L1: USDC, quote = currency1, SPLIT(3), 1%/10%
///         - L2: the basket (18, USDC 0.5 + Q18 0.25), IDENTITY(x:42), 10%/1%
///         - L3: QB (6, $1, P1a's `MockBlocklistToken`), WALLET(W2), 2%/2%
///         - L4: Q18 (18, $2, real v3 TWAP reader), SPLIT(2), 5%/3%
///         The handler drives every user and Safe action across the line (4 swap shapes, cranks, claims, identity
///         claims, the router, the CTO desk, blocklisting, a broken oracle, the pause, outsider liquidity, factory pokes,
///         same-block sandwiches, basket mint/redeem, and (v2.24) donations to the launch pools through
///         `DonationProbe`); each `act*` keeps ghost state that the invariants read. No invariant is weakened: each
///         assertion is the §9.1 statement or a system-level consequence of it, and the report says which part of each
///         I-n a handler can reach.
/// @dev Runs and depth: the ONE recorded exception to v2.19 §0.11 Q8 (no suite lowers its own runs below the default),
///      decided in v2.22 §0.14 R16a Q1 (option b). The default profile keeps 32 × 100 so `make ci` stays a few
///      minutes; the `ci` profile runs the profile defaults, 512 × 500 (~30 min); the audit tag (R16c) runs it at
///      256 × 500 as evidence. The `ci.invariant.runs = 512` / `ci.invariant.depth = 500` lines repeat foundry.toml's
///      `[profile.ci.invariant]` on purpose: Foundry 1.7.1 applies a `default.` inline key under EVERY profile that
///      does not set its own (measured R16d), so without them `ci` would also run 32 × 100. Keep them equal to
///      foundry.toml. `fail-on-revert = true` reaches `ci` the same way.
contract ArgusV6FullLineInvariantTest is FullLineUnitBase {
    using StateLibrary for IPoolManager;

    struct LL {
        address token;
        address quote;
        address escrow;
        address hook;
        uint16 b;
        uint16 s;
    }

    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    address constant CAROL = address(0xCA201);
    address constant W2 = address(0xC0FFEE2);
    address constant ATTACKER = address(0xA77AC);
    uint256 constant N = 5;

    LL[5] ls;
    address[3] actors;
    MockBlocklistToken qb;
    FullLineHandler handler;
    OutsiderLiquidity outsider;
    DonationProbe public donor;
    CreditProbe public creditor;
    LaunchParams pausedLaunch;

    // ---------------------------------------------------------------- ghosts
    uint256 public i1Checked;
    uint256 public i1Bad;
    uint256 public swaps;
    uint256 public swapReverts;
    bytes public lastSwapError;
    uint256 public swapsWhileOracleBroken;
    uint256 public swapRevertsWhileOracleBroken;
    uint256 public accrualOutsideSwap;
    bytes32[5] cfgHash;
    uint256 public cfgUnexpected;
    bytes32[5] exclHash;
    uint256 public factoryAccepted;
    uint256 public factoryPokes;
    uint256 public idPaid;
    uint256 public idBad;
    uint256 public ctoApprovals;
    uint256 public ctoMismatch;
    uint256 public expireRefused;
    mapping(address asset => uint256) refundedIn;
    mapping(address asset => uint256) withdrawnOut;
    uint256 public crankCalls;
    uint256 public crankExecuted;
    uint256 public crankReverts;
    uint256 public crankRevertsDelta; // v2.24: reverts carrying the PositionManager's DeltaNotNegative (IA1-001)
    uint256 public crankRevertsAR5;
    uint256 public inflowChecks; // A5: handler calls that started with inflowTotal() == 0 on every launch token
    uint256 public creditsReturned; // IA-F1: executed LIQUIDITY cranks that resolved a credit (CreditReturned)
    uint256 public creditIncome; // IA-F1: of those, the ones where part of a quote credit was escrow income
    uint256 public receiptsBad; // IA-F1: R-ESC-1 across a crank
    uint256 creditIncomeLaunch; // 1 + the launch whose receipts a credit raised in this action (I-7 is exact there)
    uint256 public crankBad;
    string public crankBadWhy;
    uint256[5] firstCrankBlock;
    uint256[5] chargeSum;
    uint256[2][5] lastExec;
    int24[5] gRef;
    uint256[5] gRefBlock;
    uint256 public refBad;
    bool public paused;
    uint256 public pausedLaunchAttempts;
    uint256 public pausedLaunchAccepted;
    bool public oracleBroken;
    uint256[5] openBlock;
    int24[5] openTick;
    uint256 public bondLatched;
    uint256 public bondFalse;
    uint256 public outsiderAttempts;
    uint256 public outsiderAdded;
    uint256 public sandwiches;
    uint256 public sandwichProfit;
    uint256 public basketBad;
    uint256 public routerBad;
    uint256 public otherBad;
    string public otherBadWhy;
    mapping(uint256 leg => mapping(address token => uint256)) rDistributed;
    mapping(uint256 leg => mapping(address token => uint256)) rWithdrawn;
    address[4] routerTokens;

    // ================================================================ set-up
    function setUp() public override {
        super.setUp();
        actors = [ALICE, BOB, CAROL];
        // QB: a blocklistable 6-decimal quote at $1 on the v3 TWAP (P1a's mock venue).
        qb = new MockBlocklistToken();
        MockUniV3Pool qbPool = new MockUniV3Pool(USDC, address(qb), 500);
        qbPool.setMeanTick(0);
        v3Factory.register(qbPool);
        PricePoolSpec[] memory specs = new PricePoolSpec[](1);
        (specs[0].factory, specs[0].pool, specs[0].twapWindow, specs[0].minLiquidity) =
        (address(v3Factory), address(qbPool), 600, 1);
        vm.startPrank(SAFE);
        reg.admitQuote(address(qb), QuoteKind.TOKEN, false, 1e6, 0);
        reg.setPricePools(address(qb), specs, 0);
        vm.stopPrank();

        _setUpLaunch(0, USDC, true, _wallet(W), 300, 500);
        _setUpLaunch(1, USDC, false, _split(3, 0), 100, 1_000);
        _setUpLaunch(
            2,
            address(basket),
            address(basket) < address(0x8000000000000000000000000000000000000000),
            _identity(X, SUBJECT),
            1_000,
            100
        );
        _setUpLaunch(
            3, address(qb), address(qb) < address(0x8000000000000000000000000000000000000000), _wallet(W2), 200, 200
        );
        _setUpLaunch(4, Q18, true, _split(2, 0x50), 500, 300);
        // A launch kept ready for the paused-launch probe (I-13).
        pausedLaunch = _params(CREATOR, USDC, _wallet(W));
        _next(10); // past every snipe window
        for (uint256 i; i < N; ++i) {
            cfgHash[i] = _cfg(i);
            exclHash[i] = _excl(i);
            // v2.19 R-TOK-4 (ESCROW-03): the watched set starts with the token excluding itself and the Portal.
            assertTrue(IArgusV6Token(ls[i].token).isExcluded(ls[i].token), "ESCROW-03: token not self-excluded");
            assertTrue(IArgusV6Token(ls[i].token).isExcluded(address(portal)), "Portal not excluded");
            (, int24 r, uint256 b,) = _hook(i).checkpoint();
            (gRef[i], gRefBlock[i]) = (r, b);
        }
        routerTokens = [USDC, address(qb), Q18, address(basket)];
        outsider = new OutsiderLiquidity(pm);
        donor = new DonationProbe(pm);
        creditor = new CreditProbe(pm, posm, portal, address(basket));
        handler = new FullLineHandler(this);
        targetContract(address(handler));
        // v2.24 (IA1-001): donations, refused by every launch hook. Only `donate` is fuzzed on the probe.
        bytes4[] memory only = new bytes4[](1);
        only[0] = DonationProbe.donate.selector;
        targetSelector(FuzzSelector(address(donor), only));
        // IA-F1: credits on a launch's own position without a donation. Only `credit` is fuzzed on the probe.
        only = new bytes4[](1);
        only[0] = CreditProbe.credit.selector;
        targetSelector(FuzzSelector(address(creditor), only));
    }

    function _setUpLaunch(uint256 i, address quote, bool quoteLow, PayoutConfig memory payout, uint16 b, uint16 s)
        internal
    {
        LaunchParams memory p = _params(CREATOR, quote, payout);
        (p.buyTaxBps, p.sellTaxBps) = (b, s);
        for (uint256 k;; ++k) {
            p.tokenSalt = keccak256(abi.encode("r14.order", i, k));
            if ((quote < portal.predictToken(CREATOR, p.tokenSalt, p.name, p.symbol)) == quoteLow) break;
        }
        _finalize(p, CREATOR);
        (address token,) = _launch(p, CREATOR);
        LaunchRecord memory r = portal.launches(token);
        assertEq(r.tokenIsToken0, !quoteLow, "the requested ordering");
        ls[i] = LL(token, quote, r.escrow, r.hook, b, s);
    }

    function lsOf(uint256 i) external view returns (address, address, address, address, uint16, uint16) {
        LL memory l = ls[i];
        return (l.token, l.quote, l.escrow, l.hook, l.b, l.s);
    }

    // ================================================================ helpers
    modifier onlyHandler() {
        require(msg.sender == address(handler), "handler only");
        _;
    }

    /// @dev Every action: the inflow boundary (A5) and accrual snapshots before; after it, the reference-step check
    ///      (I-12) and, for any action but a swap, the accrual-unchanged check (I-7). IA-F1: a crank that books part of
    ///      a quote credit as escrow income (above `drawn[LIQUIDITY]`, R-ESC-9) moves that launch's receipts by an
    ///      amount `actCrank` checks exactly (R-ESC-1), so I-7 skips that one launch for that one action.
    modifier action(bool isSwap) {
        bytes32[5] memory acc = _actionBefore();
        _;
        _actionAfter(acc, isSwap);
    }

    function _actionBefore() internal returns (bytes32[5] memory acc) {
        require(msg.sender == address(handler), "handler only");
        _inflowBoundary();
        creditIncomeLaunch = 0;
        for (uint256 i; i < N; ++i) {
            acc[i] = _accrual(i);
        }
    }

    function _actionAfter(bytes32[5] memory acc, bool isSwap) internal {
        for (uint256 i; i < N; ++i) {
            if (!isSwap && creditIncomeLaunch != i + 1 && _accrual(i) != acc[i]) ++accrualOutsideSwap;
            _checkRef(i);
        }
    }

    /// @notice A5 (IA-V-A V-A-04): every handler call (the fixture's actions and both probes) starts a transaction with
    ///         no inflow on any launch token, so the runner's model is one a chain can reach (inflow is transient).
    function inflowBoundary() external {
        _inflowBoundary();
    }

    function _inflowBoundary() internal {
        for (uint256 i; i < N; ++i) {
            assertEq(IArgusV6Token(ls[i].token).inflowTotal(), 0, "A5: inflowTotal() != 0 at a handler call's start");
        }
        ++inflowChecks;
    }

    function _hook(uint256 i) internal view returns (CheckpointHook) {
        return CheckpointHook(ls[i].hook);
    }

    function _esc(uint256 i) internal view returns (ArgusV6Escrow) {
        return ArgusV6Escrow(ls[i].escrow);
    }

    function _cfg(uint256 i) internal view returns (bytes32) {
        return keccak256(abi.encode(registry.configOf(ls[i].token)));
    }

    function _accrual(uint256 i) internal view returns (bytes32) {
        ArgusV6Escrow e = _esc(i);
        return keccak256(
            abi.encode(
                e.receipts(),
                e.creatorAccrued(),
                e.laneAccrued(Lane.BURN),
                e.laneAccrued(Lane.LIQUIDITY),
                e.laneAccrued(Lane.LOCK),
                e.laneAccrued(Lane.DIVIDENDS),
                IArgusV6Token(ls[i].token).totalAccruedRaw()
            )
        );
    }

    /// @dev Every address the line can exclude, plus outsiders. v2.19 R-TOK-4 (ESCROW-03, merged R16a): the token's own
    ///      address and the Portal, both excluded at construction, are watched too (26 addresses, was 24).
    function _exclList(uint256 i) internal view returns (address[26] memory a) {
        LaunchRecord memory r = portal.launches(ls[i].token);
        a = [
            ALICE,
            BOB,
            CAROL,
            W,
            W2,
            BUYBACK,
            TEAM,
            KEEPER,
            ATTACKER,
            APPLICANT,
            ID_RECIPIENT,
            address(trader),
            address(desk),
            address(ic),
            address(registry),
            executor,
            address(vault),
            address(router),
            address(pm),
            address(posm),
            r.escrow,
            r.hook,
            r.locker,
            DEAD,
            ls[i].token,
            address(portal)
        ];
    }

    function _excl(uint256 i) internal view returns (bytes32 h) {
        address[26] memory a = _exclList(i);
        bool[26] memory e;
        for (uint256 k; k < 26; ++k) {
            e[k] = IArgusV6Token(ls[i].token).isExcluded(a[k]);
        }
        h = keccak256(abi.encode(e));
    }

    function _claims(address owner, address quote) internal view returns (uint256) {
        return pm.balanceOf(owner, uint256(uint160(quote)));
    }

    function _upTick(uint256 i, int24 poolTick) internal view returns (int24) {
        return portal.launches(ls[i].token).tokenIsToken0 ? poolTick : -poolTick;
    }

    function _bad(string memory why) internal {
        ++otherBad;
        otherBadWhy = why;
    }

    function _crankFail(string memory why) internal {
        ++crankBad;
        crankBadWhy = why;
    }

    /// @dev I-12: whenever the hook's stored checkpoint moves from block b0 to b1, the reference moved at most
    ///      MAX_STEP x (b1 - b0) ticks (R-HOOK-8, exact: the stored pair, not the view).
    function _checkRef(uint256 i) internal {
        (, int24 r, uint256 b,) = _hook(i).checkpoint();
        if (b != gRefBlock[i]) {
            int256 d = int256(r) - int256(gRef[i]);
            if (d < 0) d = -d;
            // forge-lint: disable-next-line(unsafe-typecast) -- d >= 0 here (abs value of a tick difference)
            if (b < gRefBlock[i] || uint256(d) > uint256(int256(ArgusV6Fees.MAX_STEP)) * (b - gRefBlock[i])) ++refBad;
            (gRef[i], gRefBlock[i]) = (r, b);
        } else if (r != gRef[i]) {
            ++refBad; // the reference never changes within a block once written
        }
    }

    // ================================================================ actions: trading (I-1, I-2, I-7, I-15, I-16)
    /// @notice One public swap in one of the four shapes (0 exact-in buy, 1 exact-in sell, 2 exact-out buy, 3 exact-out
    ///         sell) by one of three traders. I-1 is checked on every swap from the 6909 claims the hook minted.
    function actSwap(uint256 i, uint256 shape, uint256 amt, uint256 actor) external action(true) {
        i = i % N;
        if (shape % 16 == 15) return _pumpToBond(i); // I-15 reachability
        LL memory l = ls[i];
        address who = actors[actor % 3];
        uint256 unit = 10 ** IDecimals(l.quote).decimals();
        shape = shape % 4;
        bool isBuy = shape % 2 == 0;
        bool exactOut = shape >= 2;
        uint256 tokBal = IERC20(l.token).balanceOf(who);
        if (!isBuy && tokBal < 1e18) (isBuy, exactOut) = (true, false); // nothing to sell yet: buy instead
        if (qb.blocked(who) && l.quote == address(qb)) return; // a blocklisted trader cannot hold QB at all
        // I-15 bookkeeping: the block-opening tick of this launch.
        if (openBlock[i] != vm.getBlockNumber()) (openBlock[i], openTick[i]) = (vm.getBlockNumber(), _tick(l.token));
        bool bondedBefore = IArgusV6TaxHook(l.hook).bonded();

        SwapParams memory sp;
        (PoolKey memory key, bool q0) = _key(l.token);
        sp.zeroForOne = isBuy == q0;
        sp.sqrtPriceLimitX96 = sp.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        if (isBuy && !exactOut) {
            uint256 a = bound(amt, unit / 100 + 1, 2_000 * unit);
            _give(l.quote, who, a);
            // forge-lint: disable-next-line(unsafe-typecast)
            sp.amountSpecified = -int256(a);
        } else if (isBuy) {
            _give(l.quote, who, 100_000 * unit);
            uint256 n = bound(amt, 1e18, 5e24); // tokens out
            while (_quoteValue(l.token, n) < unit / 100) n *= 2; // never a dust trade (R-HOOK-11)
            while (n > 1e18 && _quoteValue(l.token, n) > 20_000 * unit) n /= 2; // within the trader's 100,000 credit
            // forge-lint: disable-next-line(unsafe-typecast)
            sp.amountSpecified = int256(n);
        } else if (!exactOut) {
            uint256 n = bound(amt, tokBal / 100 + 1, tokBal / 2 + 1); // tokens in
            if (_quoteValue(l.token, n) < unit / 100) n = tokBal; // never a dust sell (R-HOOK-11)
            if (_quoteValue(l.token, n) < unit / 100) return;
            // forge-lint: disable-next-line(unsafe-typecast)
            sp.amountSpecified = -int256(n);
        } else {
            // forge-lint: disable-next-line(unsafe-typecast)
            sp.amountSpecified = int256(bound(amt, unit / 100 + 1, 20 * unit)); // quote out
        }
        uint256 f0 = _claims(l.escrow, l.quote) + _claims(address(router), l.quote);
        uint256 q0b = IERC20(l.quote).balanceOf(who);
        vm.startPrank(who, who);
        IERC20(l.quote).approve(address(trader), type(uint256).max);
        IERC20(l.token).approve(address(trader), type(uint256).max);
        ++swaps;
        if (oracleBroken) ++swapsWhileOracleBroken;
        try trader.swap(key, sp) returns (BalanceDelta) {
            vm.stopPrank();
        } catch (bytes memory err) {
            vm.stopPrank();
            // An exact-out sell can ask for more quote than the trader's tokens buy: that is the trader's own limit,
            // not fee delivery. Every other shape is sized to always fill.
            if (!(exactOut && !isBuy && IERC20(l.token).balanceOf(who) == tokBal)) {
                ++swapReverts;
                lastSwapError = err;
                if (oracleBroken) ++swapRevertsWhileOracleBroken;
            }
            return;
        }
        uint256 fee = _claims(l.escrow, l.quote) + _claims(address(router), l.quote) - f0;
        uint256 q1b = IERC20(l.quote).balanceOf(who);
        uint256 want = isBuy
            ? _ceilDiv((q0b - q1b) * l.b, 10_000)  // the trader's gross is what it paid
            : _ceilDiv((q1b - q0b + fee) * l.s, 10_000); // gross = received + fee
        ++i1Checked;
        if (fee != want) ++i1Bad;
        // I-15: `bonded` latches only when the block-opening price is at or past the bond tick (the oracle prices are
        // fixed in this run, so the bond tick IS the bond mcap).
        if (!bondedBefore && IArgusV6TaxHook(l.hook).bonded()) {
            ++bondLatched;
            if (_upTick(i, openTick[i]) < _upTick(i, portal.launches(l.token).tickBond)) ++bondFalse;
        }
    }

    /// @dev I-15: when `bonded` flips during an action, the block-opening tick was at or past the bond tick.
    /// @notice I-15 reachability (one swap shape in 16): public buys of 50,000 quote units, one per block, until the
    ///         spot is past the bond tick; every latch is checked against its block's opening tick.
    function _pumpToBond(uint256 i) internal {
        if (ls[i].quote == address(qb) && qb.blocked(BOB)) return;
        for (uint256 k; k < 12; ++k) {
            if (_upTick(i, _tick(ls[i].token)) > _upTick(i, portal.launches(ls[i].token).tickBond) + 200) break;
            if (openBlock[i] != vm.getBlockNumber()) {
                (openBlock[i], openTick[i]) = (vm.getBlockNumber(), _tick(ls[i].token));
            }
            bool before = IArgusV6TaxHook(ls[i].hook).bonded();
            _swap(BOB, ls[i].token, true, 50_000 * 10 ** IDecimals(ls[i].quote).decimals());
            if (!before && IArgusV6TaxHook(ls[i].hook).bonded()) {
                ++bondLatched;
                if (_upTick(i, openTick[i]) < _upTick(i, portal.launches(ls[i].token).tickBond)) ++bondFalse;
            }
            _next(1);
        }
    }

    function _ceilDiv(uint256 a, uint256 b) internal pure returns (uint256) {
        return a == 0 ? 0 : (a - 1) / b + 1;
    }

    // ================================================================ actions: the executor (I-12)
    function actCrank(uint256 i, uint256 which) external action(false) {
        i = i % N;
        LL memory l = ls[i];
        ArgusV6Escrow e = _esc(i);
        uint256 budBuy = e.laneBudget(Lane.BURN) + e.laneBudget(Lane.LOCK);
        uint256 budLiq = e.laneBudget(Lane.LIQUIDITY);
        uint256 minRaw = e.minCrankRaw();
        bytes32 s0 = _execState(l.token);
        uint256[3] memory r0 = [e.receipts(), e.drawn(Lane.LIQUIDITY), IArgusV6Token(l.token).totalAccruedRaw()];
        ++crankCalls;
        vm.recordLogs();
        vm.startPrank(KEEPER, KEEPER);
        which = which % 3;
        bool ok;
        bytes memory ret;
        if (which == 0) (ok, ret) = executor.call(abi.encodeCall(IArgusV6LaneExecutor.crank, (l.token)));
        else if (which == 1) (ok, ret) = executor.call(abi.encodeCall(IArgusV6LaneExecutor.crankBuy, (l.token)));
        else (ok, ret) = executor.call(abi.encodeCall(IArgusV6LaneExecutor.crankLiquidity, (l.token)));
        vm.stopPrank();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        if (!ok) {
            // forge-lint: disable-next-line(unsafe-typecast) -- the selector is the first four bytes by definition
            if (bytes4(ret) == DeltaResolver.DeltaNotNegative.selector) ++crankRevertsDelta;
            _crankReverted(l);
            return;
        }
        bool any;
        for (uint256 k; k < logs.length; ++k) {
            if (logs[k].emitter != executor || logs[k].topics[0] != IArgusV6LaneExecutor.Cranked.selector) continue;
            any = true;
            ++crankExecuted;
            uint256 g = uint256(logs[k].topics[2]);
            (, int24 anchorUp, uint256 charge,) = abi.decode(logs[k].data, (int24, int24, uint256, uint256));
            uint256 bn = vm.getBlockNumber();
            if (lastExec[i][g] != 0 && bn - lastExec[i][g] < ArgusV6Fees.K) {
                _crankFail("two executions of a group within K");
            }
            lastExec[i][g] = bn;
            if ((g == uint256(CrankGroup.BUY) ? budBuy : budLiq) < minRaw) _crankFail("executed below minCrankRaw");
            if (firstCrankBlock[i] == 0) firstCrankBlock[i] = bn;
            chargeSum[i] += charge;
            if (_spotTickUp(l.token) > anchorUp + ArgusV6Fees.MAX_MOVE) _crankFail("crank ended past bound");
        }
        if (!any && _execState(l.token) != s0) _crankFail("a skip changed state");
        _checkReceipts(i, r0, logs);
        if (any) {
            (,,, uint64 cap,) = _ex().bucketState(l.token);
            uint256 h = vm.getBlockNumber() - firstCrankBlock[i];
            if (chargeSum[i] > uint256(cap) + uint256(cap) * h / ArgusV6Fees.BUCKET_WINDOW) {
                _crankFail("charges over the window exceed CAP + CAP h / BUCKET_WINDOW");
            }
        }
        if (IERC20(l.quote).balanceOf(executor) != 0) _crankFail("the executor kept quote");
    }

    /// @dev IA-F1, R-ESC-1 across a crank (v2.24 §0.16, IA-V-B "Add" 1). The executor refunds every quote wei the add
    ///      returned (`draw - spent - quoteAdded + C`, C the locker's quote credit) through `refundBudget` up to
    ///      `drawn[LIQUIDITY]` (`d0 + draw`); only the part above is a plain transfer, i.e. income. So receipts rise by
    ///      exactly `max(0, C - spent - quoteAdded - d0)` and by nothing without a credit (executor swaps pay no tax),
    ///      and no accrual moves.
    function _checkReceipts(uint256 i, uint256[3] memory r0, Vm.Log[] memory logs) internal {
        address locker = portal.launches(ls[i].token).locker;
        uint256 c;
        uint256 used;
        for (uint256 k; k < logs.length; ++k) {
            if (logs[k].emitter == locker && logs[k].topics[0] == ArgusV6Locker.CreditReturned.selector) {
                (uint256 c0, uint256 c1) = abi.decode(logs[k].data, (uint256, uint256));
                c = portal.launches(ls[i].token).tokenIsToken0 ? c1 : c0;
                ++creditsReturned;
            }
            if (logs[k].emitter == executor && logs[k].topics[0] == IArgusV6LaneExecutor.LiquidityAdded.selector) {
                (uint256 spent,, uint256 qa,,) = abi.decode(logs[k].data, (uint256, uint256, uint256, uint256, uint128));
                used = spent + qa;
            }
        }
        uint256 income = c > used + r0[1] ? c - used - r0[1] : 0;
        if (_esc(i).receipts() != r0[0] + income) ++receiptsBad;
        if (IArgusV6Token(ls[i].token).totalAccruedRaw() != r0[2]) ++receiptsBad;
        if (income != 0) {
            ++creditIncome;
            creditIncomeLaunch = i + 1;
        }
    }

    /// @dev The spot's tick in the executor's "up" orientation (token price in quote rising), computed as the executor
    ///      does: the up sqrt price (inverted when quote = token0), then `getTickAtSqrtPrice` (floor). The executor's
    ///      bound is `min(anchor, spot) x 1.0001^(MAX_MOVE/2)` in sqrt price, i.e. +MAX_MOVE ticks of price.
    function _spotTickUp(address token) internal view returns (int24) {
        (uint160 sq,,,) = pm.getSlot0(PoolId.wrap(portal.launches(token).poolId));
        uint256 up = portal.launches(token).tokenIsToken0 ? uint256(sq) : (uint256(1) << 192) / sq;
        if (up < TickMath.MIN_SQRT_PRICE) up = TickMath.MIN_SQRT_PRICE;
        if (up >= TickMath.MAX_SQRT_PRICE) up = TickMath.MAX_SQRT_PRICE - 1;
        // forge-lint: disable-next-line(unsafe-typecast) -- clamped into TickMath's domain
        return TickMath.getTickAtSqrtPrice(uint160(up));
    }

    /// @dev Raw quote worth `tokens` at the pool's spot price.
    function _quoteValue(address token, uint256 tokens) internal view returns (uint256) {
        (uint160 sq,,,) = pm.getSlot0(PoolId.wrap(portal.launches(token).poolId));
        return portal.launches(token).tokenIsToken0
            ? FullMath.mulDiv(FullMath.mulDiv(tokens, sq, 1 << 96), sq, 1 << 96)
            : FullMath.mulDiv(FullMath.mulDiv(tokens, 1 << 96, sq), 1 << 96, sq);
    }

    /// @dev A crank may revert only under AR-5 (§15): the quote's issuer blocklisted this launch's own escrow, so the
    ///      escrow's budget draw (its own outflow) reverts; other launches are unaffected. Counted apart and reported.
    ///      Any other revert breaks I-12 ("skips never revert").
    function _crankReverted(LL memory l) internal {
        if (l.quote == address(qb) && qb.blocked(l.escrow)) ++crankRevertsAR5;
        else ++crankReverts;
    }

    function _execState(address token) internal view returns (bytes32) {
        (uint160 s, uint32 ab, uint32 lb, uint32 ll) = _ex().launchState(token);
        (uint32 lvB, uint32 lvL, uint32 bb, uint64 cap, uint96 pend) = _ex().bucketState(token);
        return keccak256(abi.encode(s, ab, lb, ll, lvB, lvL, bb, cap, pend));
    }

    function actRoll(uint256 blocks) external action(false) {
        _next(bound(blocks, 1, 400));
    }

    function actWarp(uint256 secs) external action(false) {
        secs = bound(secs, 1 hours, 2 days);
        vm.warp(vm.getBlockTimestamp() + secs);
        vm.roll(vm.getBlockNumber() + secs * 2);
    }

    // ================================================================ actions: payouts (I-3, I-4, I-10)
    function actDividends(uint256 i, uint256 actor) external action(false) {
        i = i % N;
        address who = actors[actor % 3];
        address q = ls[i].quote;
        uint256 b0 = IERC20(q).balanceOf(who);
        vm.prank(who);
        try _esc(i).claimDividends() returns (uint256 paid) {
            if (IERC20(q).balanceOf(who) - b0 != paid) _bad("dividends: paid != received");
        } catch {
            if (!(q == address(qb) && (qb.blocked(who) || qb.blocked(ls[i].escrow)))) _bad("dividends reverted");
        }
    }

    /// @dev A keeper claims for the payees: WALLET current epoch and closed epochs; each SPLIT leg. A leg whose payee QB
    ///      blocklists fails alone: every other leg's owed is unchanged by it (I-4).
    function actCreator(uint256 i, uint256 leg) external action(false) {
        i = i % N;
        ArgusV6Escrow e = _esc(i);
        uint256 epoch = e.currentEpoch();
        (PayoutMode mode,, address[] memory payees,) = e.epochInfo(epoch);
        if (mode == PayoutMode.IDENTITY || payees.length == 0) return; // IDENTITY: paid through IdentityClaims only
        uint256 j = leg % payees.length;
        uint256[] memory before = new uint256[](payees.length);
        for (uint256 k; k < payees.length; ++k) {
            (,, before[k]) = e.legOwed(epoch, k);
        }
        vm.prank(KEEPER);
        bool ok;
        if (mode == PayoutMode.WALLET) (ok,) = address(e).call(abi.encodeWithSignature("claimCreator()"));
        else (ok,) = address(e).call(abi.encodeCall(ArgusV6Escrow.claimCreatorLeg, (epoch, j)));
        if (!ok && !(ls[i].quote == address(qb) && (qb.blocked(payees[j]) || qb.blocked(ls[i].escrow)))) {
            _bad("creator claim reverted");
        }
        for (uint256 k; k < payees.length; ++k) {
            if (k == j) continue;
            (,, uint256 o) = e.legOwed(epoch, k);
            if (o != before[k]) _bad("one leg's claim changed another leg's owed");
        }
        if (epoch > 0) {
            vm.prank(KEEPER);
            (ok,) = address(e).call(abi.encodeWithSignature("claimCreator(uint256)", epoch - 1));
        }
    }

    /// @notice I-10 on L2 (IDENTITY on x:42, the basket quote). kind 0: a valid 2-of-3 claim pays exactly the identity's
    ///         owed to the signed recipient in the same tx; 1: a replay of a spent claim is refused; 2: one signature is
    ///         refused; 3: with the signer set paused, a valid claim pays nothing.
    function actIdentity(uint256 kind, uint256 recipient) external action(false) {
        // forge-lint: disable-next-line(unsafe-typecast) -- a small constant plus 0..2
        address to = address(uint160(0xD00D00 + recipient % 3));
        address q = ls[2].quote;
        bytes32 key = ic.identityKey(X, SUBJECT);
        uint256 owed = _esc(2).identityOwed(key);
        Claim memory c = _claimStruct(X, SUBJECT, to, _one(ls[2].token));
        bytes[] memory sigs = _sigs2(c);
        kind = kind % 4;
        uint256 b0 = IERC20(q).balanceOf(to);
        if (kind == 2) {
            uint256[] memory one = new uint256[](1);
            sigs = _sigs(c, one);
        }
        if (kind == 3) {
            vm.prank(SAFE);
            ic.setPaused(true);
        }
        vm.prank(RELAYER);
        (bool ok,) = address(ic).call(abi.encodeCall(ic.claim, (c, sigs)));
        uint256 got = IERC20(q).balanceOf(to) - b0;
        if (kind == 3) {
            vm.prank(SAFE);
            ic.setPaused(false);
        }
        if (kind == 2 || kind == 3) {
            if (got != 0) ++idBad; // under-signed or paused: nothing paid
            if (ok && kind == 2) ++idBad;
            return;
        }
        if (ok) {
            ++idPaid;
            if (got != owed) ++idBad; // exactly what the identity was owed, to the signed recipient only
            if (_esc(2).identityOwed(key) != 0) ++idBad;
            if (kind == 1) {
                vm.prank(RELAYER);
                (bool again,) = address(ic).call(abi.encodeCall(ic.claim, (c, sigs)));
                if (again) ++idBad; // a nonce cannot be replayed
            }
        }
    }

    function actPushTreasury(uint256 i) external action(false) {
        i = i % N;
        (bool ok,) = ls[i].escrow.call(abi.encodeWithSignature("pushTreasury()"));
        if (!ok && ls[i].quote != address(qb)) _bad("pushTreasury reverted");
    }

    // ================================================================ actions: the router (I-5)
    /// @notice op 0: redeem 6909; 1: distribute (a basket is unwrapped first); 2: withdraw one leg. Ghosts: Σ distributed
    ///         per leg (from `Distributed` events) and Σ withdrawn per leg (wallet balance deltas).
    function actRouter(uint256 op, uint256 tokenSeed, uint256 leg) external action(false) {
        address tok = routerTokens[tokenSeed % 4];
        op = op % 3;
        if (op == 0) {
            (bool ok,) = address(router).call(abi.encodeCall(router.redeem, (tok)));
            if (!ok && tok != address(qb)) ++routerBad;
            return;
        }
        if (op == 1) {
            vm.recordLogs();
            (bool ok,) = address(router).call(abi.encodeCall(router.distribute, (tok)));
            Vm.Log[] memory logs = vm.getRecordedLogs();
            if (!ok) ++routerBad; // distribute never reverts (a failed unwrap is caught)
            for (uint256 k; k < logs.length; ++k) {
                if (logs[k].emitter != address(router) || logs[k].topics[0] != IArgusV6FeeRouter.Distributed.selector) {
                    continue;
                }
                address t = address(uint160(uint256(logs[k].topics[1])));
                (, uint256 toB, uint256 toT,) = abi.decode(logs[k].data, (uint256, uint256, uint256, uint16));
                rDistributed[0][t] += toB;
                rDistributed[1][t] += toT;
            }
            return;
        }
        RouterLeg lg = leg % 2 == 0 ? RouterLeg.BUYBACK : RouterLeg.TEAM;
        address wallet = lg == RouterLeg.BUYBACK ? BUYBACK : TEAM;
        uint256 b0 = IERC20(tok).balanceOf(wallet);
        (bool ok2,) = address(router).call(abi.encodeCall(router.withdraw, (lg, tok)));
        if (!ok2 && !(tok == address(qb) && (qb.blocked(wallet) || qb.blocked(address(router))))) ++routerBad;
        rWithdrawn[uint256(lg)][tok] += IERC20(tok).balanceOf(wallet) - b0;
    }

    // ================================================================ actions: the CTO desk (I-6, I-11)
    function _ctoToken(uint256 i) internal pure returns (uint256) {
        return i % 2 == 0 ? 0 : 3; // the two WALLET launches
    }

    function actCtoApply(uint256 i, uint256 actor) external action(true) {
        i = _ctoToken(i);
        address who = actors[actor % 3];
        address t = ls[i].token;
        uint256 hold = IERC20(t).totalSupply() * desk.params().holdBps / 10_000;
        uint256 unit = 10 ** IDecimals(ls[i].quote).decimals();
        if (qb.blocked(who) && ls[i].quote == address(qb)) return;
        for (uint256 k; k < 20 && IERC20(t).balanceOf(who) < hold; ++k) {
            _swap(who, t, true, 2_000 * unit);
        }
        if (IERC20(t).balanceOf(who) < hold) return;
        _give(USDC, who, desk.params().fee);
        vm.startPrank(who);
        IERC20(t).approve(address(desk), type(uint256).max);
        IERC20(USDC).approve(address(desk), type(uint256).max);
        (bool ok,) = address(desk).call(abi.encodeCall(desk.applyForTakeover, (t, 1, "tg")));
        vm.stopPrank();
        ok; // an applicant may be refused (e.g. already applied): the holdings invariant covers every outcome
    }

    function _pickApp(address t, uint256 seed) internal view returns (uint256) {
        uint256[] memory p = desk.pendingOf(t);
        return p.length == 0 ? 0 : p[seed % p.length];
    }

    /// @notice I-11: `approve` succeeds exactly when the p2b predicate says so (one open application, aged, not lapsed,
    ///         and the inactivity window since `lastActive` has passed). On success the stream changes (I-6, by a §7
    ///         power) and the expected config hash follows.
    function actCtoApprove(uint256 i, uint256 app) external action(false) {
        i = _ctoToken(i);
        address t = ls[i].token;
        uint256 id = _pickApp(t, app);
        if (id == 0) return;
        IArgusV6TakeoverDesk.Application memory a = desk.applicationOf(id);
        uint256 nowTs = vm.getBlockTimestamp();
        bool want = nowTs >= uint256(a.appliedAt) + a.snap.minAge && nowTs < uint256(a.appliedAt) + a.snap.lapse
            && desk.openCount(t) == 1 && nowTs >= uint256(registry.lastActive(t)) + a.snap.inactivityWindow;
        vm.prank(SAFE);
        (bool ok,) = address(desk).call(abi.encodeCall(desk.approve, (t, id)));
        if (ok != want) ++ctoMismatch;
        if (ok) {
            ++ctoApprovals;
            cfgHash[i] = _cfg(i);
        }
    }

    function actCtoReject(uint256 i, uint256 app) external action(false) {
        i = _ctoToken(i);
        address t = ls[i].token;
        uint256 id = _pickApp(t, app);
        if (id == 0) return;
        IArgusV6TakeoverDesk.Application memory a = desk.applicationOf(id);
        vm.prank(SAFE);
        (bool ok,) = address(desk).call(abi.encodeCall(desk.reject, (t, id)));
        if (!ok) {
            _bad("Safe reject of a pending application reverted");
            return;
        }
        refundedIn[t] += a.deposit;
        refundedIn[USDC] += a.snap.fee;
    }

    /// @notice I-11: `expire` is always available after the lapse, and refunds in full.
    function actCtoExpire(uint256 i, uint256 app) external action(false) {
        i = _ctoToken(i);
        address t = ls[i].token;
        uint256 id = _pickApp(t, app);
        if (id == 0) return;
        IArgusV6TakeoverDesk.Application memory a = desk.applicationOf(id);
        if (vm.getBlockTimestamp() < uint256(a.appliedAt) + a.snap.lapse) return;
        (bool ok,) = address(desk).call(abi.encodeCall(desk.expire, (id)));
        if (!ok) {
            ++expireRefused;
            return;
        }
        refundedIn[t] += a.deposit;
        refundedIn[USDC] += a.snap.fee;
    }

    function actCtoWithdraw(uint256 actor) external action(false) {
        address who = actors[actor % 3];
        address[3] memory assets = [ls[0].token, ls[3].token, USDC];
        uint256[3] memory b0;
        for (uint256 k; k < 3; ++k) {
            b0[k] = IERC20(assets[k]).balanceOf(who);
        }
        vm.prank(who);
        (bool ok,) = address(desk).call(abi.encodeCall(desk.withdrawRefund, ()));
        ok;
        for (uint256 k; k < 3; ++k) {
            withdrawnOut[assets[k]] += IERC20(assets[k]).balanceOf(who) - b0[k];
        }
    }

    // ================================================================ actions: adversity (I-2, I-13, I-16, I-17, I-9)
    /// @notice I-2: QB's issuer blocklists the escrow, the router, a payee, a wallet or a trader. Swaps must still pay
    ///         the exact tax (fee delivery is by 6909 mint, never an ERC-20 transfer).
    function actBlocklist(uint256 target, bool on) external action(false) {
        address[6] memory ts = [ls[3].escrow, address(router), W2, BUYBACK, TEAM, BOB];
        qb.setBlocked(ts[target % 6], on);
    }

    /// @notice I-16: Q18's only price pool starts reverting (`observe` "OLD"): Q18 and the basket lose their price.
    function actOracle(bool broken) external action(false) {
        q18Pool.setRevertObserve(broken);
        oracleBroken = broken;
    }

    /// @notice I-13: the Safe pauses or unpauses launches. Every other action keeps working (the run fails on any
    ///         unexpected revert, `fail-on-revert`).
    function actPause(bool on) external action(false) {
        vm.prank(SAFE);
        if (on) lineControl.pause();
        else lineControl.unpause();
        paused = on;
    }

    /// @notice I-13: while paused, a fully valid launch is refused.
    function actTryLaunch() external action(false) {
        if (!paused) return;
        ++pausedLaunchAttempts;
        LaunchParams memory p = pausedLaunch;
        _give(USDC, CREATOR, 10_000e6);
        vm.startPrank(CREATOR, CREATOR);
        IERC20(USDC).approve(address(portal), type(uint256).max);
        (bool ok,) = address(portal).call(abi.encodeCall(portal.launch, (p)));
        vm.stopPrank();
        if (ok) ++pausedLaunchAccepted;
    }

    /// @notice I-17: an outsider's full-range add through the PoolManager is always refused.
    function actOutsider(uint256 i) external action(false) {
        (PoolKey memory key,) = _key(ls[i % N].token);
        ++outsiderAttempts;
        try outsider.add(key) {
            ++outsiderAdded;
        } catch (bytes memory err) {
            // forge-lint: disable-next-line(unsafe-typecast) -- the selector is the first four bytes by definition
            if (bytes4(err) == OutsiderLiquidity.Added.selector) ++outsiderAdded;
        }
    }

    /// @notice I-9: the factories are Portal-only, whoever calls.
    function actFactoryPoke(uint256 kind, uint256 actor) external action(false) {
        address who = kind % 7 == 6 ? DEPLOYER : actors[actor % 3];
        bytes32 salt = keccak256(abi.encode("poke", kind, actor));
        bool ok;
        TaxHookConfig memory hc;
        vm.startPrank(who, who);
        if (kind % 4 == 0) {
            (ok,) = address(tokenFactory).call(abi.encodeCall(tokenFactory.deployToken, (who, salt, "x", "x")));
        } else if (kind % 4 == 1) {
            (ok,) = address(partsFactory).call(abi.encodeCall(partsFactory.deployEscrow, (who, salt)));
        } else if (kind % 4 == 2) {
            (ok,) = address(partsFactory).call(abi.encodeCall(partsFactory.deployLocker, (who, salt)));
        } else {
            (ok,) = address(hookFactory).call(abi.encodeCall(hookFactory.deployHook, (salt, hc)));
        }
        vm.stopPrank();
        ++factoryPokes;
        if (ok) ++factoryAccepted;
    }

    // ================================================================ actions: I-18, I-14
    /// @notice I-18: within one block an attacker buys, optionally lets the keeper crank both groups, then sells
    ///         everything it bought. It never ends with more quote than it started with.
    function actSandwich(uint256 i, uint256 amt, bool crankBetween) external action(true) {
        i = i % N;
        LL memory l = ls[i];
        if (l.quote == address(qb) && qb.blocked(ATTACKER)) return;
        uint256 unit = 10 ** IDecimals(l.quote).decimals();
        uint256 a = bound(amt, unit, 20_000 * unit);
        uint256 q0b = IERC20(l.quote).balanceOf(ATTACKER);
        uint256 t0 = IERC20(l.token).balanceOf(ATTACKER);
        _swap(ATTACKER, l.token, true, a); // R11c's `_swap` credits the `a` it spends
        if (crankBetween) {
            vm.prank(KEEPER, KEEPER);
            (bool ok,) = executor.call(abi.encodeCall(IArgusV6LaneExecutor.crank, (l.token)));
            if (!ok) _crankReverted(l);
        }
        _swap(ATTACKER, l.token, false, IERC20(l.token).balanceOf(ATTACKER) - t0);
        ++sandwiches;
        if (IERC20(l.quote).balanceOf(ATTACKER) - q0b > a) ++sandwichProfit; // proceeds above what it paid
    }

    /// @notice I-14: mint pulls exactly `amountsFor(amount, true)`; redeem returns exactly `amountsFor(amount, false)`.
    function actBasket(bool mint, uint256 amt, uint256 actor) external action(false) {
        address who = actors[actor % 3];
        uint256 a = bound(amt, 1, 1_000e18);
        address[] memory cs = basket.constituents();
        uint256[] memory want = basket.amountsFor(a, mint);
        uint256[] memory b0 = new uint256[](cs.length);
        if (mint) {
            for (uint256 k; k < cs.length; ++k) {
                _give(cs[k], who, want[k]);
                vm.prank(who);
                IERC20(cs[k]).approve(address(basket), want[k]);
            }
        } else if (basket.balanceOf(who) < a) {
            return;
        }
        for (uint256 k; k < cs.length; ++k) {
            b0[k] = IERC20(cs[k]).balanceOf(who);
        }
        vm.prank(who);
        if (mint) basket.mint(a, who);
        else basket.redeem(a, who);
        for (uint256 k; k < cs.length; ++k) {
            uint256 moved = mint ? b0[k] - IERC20(cs[k]).balanceOf(who) : IERC20(cs[k]).balanceOf(who) - b0[k];
            if (moved != want[k]) ++basketBad;
        }
    }

    // ================================================================ the invariants
    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_1_exactTaxEveryShape() public view {
        assertEq(i1Bad, 0, "I-1: fee != ceil(tax x gross)");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_2_noSwapRevertsFromFeeDelivery() public view {
        assertEq(swapReverts, 0, "I-2: a swap reverted");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_3_escrowsSolvent() public view {
        for (uint256 i; i < N; ++i) {
            ArgusV6Escrow e = _esc(i);
            uint256 holdings = IERC20(ls[i].quote).balanceOf(address(e)) + e.claims6909();
            uint256 owed = e.owedTreasury() + e.poolForfeitOwed() + e.dividendSurplusOwed()
                + (e.creatorAccrued() - e.creatorDrawn()) + e.laneBudget(Lane.BURN) + e.laneBudget(Lane.LIQUIDITY)
                + e.laneBudget(Lane.LOCK) + IArgusV6Token(ls[i].token).rawLiability();
            assertGe(holdings, owed, "I-3: escrow insolvent");
        }
        assertEq(receiptsBad, 0, "R-ESC-1: receipts moved across a crank other than by the credit's income (IA-F1)");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_4_drawsWithinEntitlement() public view {
        for (uint256 i; i < N; ++i) {
            ArgusV6Escrow e = _esc(i);
            assertLe(e.creatorDrawn() + e.identityCarryTotal(), e.creatorAccrued(), "I-4: creator draws");
            assertLe(e.drawn(Lane.BURN), e.laneAccrued(Lane.BURN), "I-4: BURN");
            assertLe(e.drawn(Lane.LIQUIDITY), e.laneAccrued(Lane.LIQUIDITY), "I-4: LIQUIDITY");
            assertLe(e.drawn(Lane.LOCK), e.laneAccrued(Lane.LOCK), "I-4: LOCK");
            for (uint256 ep; ep <= e.currentEpoch(); ++ep) {
                (PayoutMode mode,, address[] memory payees,) = e.epochInfo(ep);
                if (mode == PayoutMode.IDENTITY) continue; // owed per identity key: I-10
                for (uint256 k; k < payees.length; ++k) {
                    e.legOwed(ep, k); // underflows if a leg drew past its entitlement
                }
            }
        }
        assertEq(otherBad, 0, otherBadWhy);
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_5_routerLegs() public view {
        assertEq(routerBad, 0, "I-5: a router call failed for a reason other than its own leg's blocklist");
        for (uint256 k; k < 4; ++k) {
            address t = routerTokens[k];
            for (uint256 lg; lg < 2; ++lg) {
                RouterLeg leg = lg == 0 ? RouterLeg.BUYBACK : RouterLeg.TEAM;
                assertEq(rWithdrawn[lg][t] + router.pending(leg, t), rDistributed[lg][t], "I-5: per-leg ledger");
            }
            assertGe(IERC20(t).balanceOf(address(router)), router.allocated(t), "I-5: allocated is held");
            assertEq(
                router.allocated(t),
                router.pending(RouterLeg.BUYBACK, t) + router.pending(RouterLeg.TEAM, t),
                "I-5: allocated = owed"
            );
        }
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_6_streamsChangeOnlyByPowers() public view {
        for (uint256 i; i < N; ++i) {
            assertEq(_cfg(i), cfgHash[i], "I-6: a creator stream changed outside a section 7 power");
        }
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_7_accrualOnlyFromSwaps() public view {
        assertEq(accrualOutsideSwap, 0, "I-7: accrual changed outside a swap");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_8_exclusionsFrozen() public view {
        for (uint256 i; i < N; ++i) {
            assertEq(_excl(i), exclHash[i], "I-8: the exclusion set changed");
        }
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_9_factoriesPortalOnly() public view {
        assertEq(factoryAccepted, 0, "I-9: a factory deployed for a non-Portal caller");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_10_identityClaims() public view {
        assertEq(idBad, 0, "I-10");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_11_cto() public view {
        assertEq(ctoMismatch, 0, "I-11: approve outside its predicate");
        assertEq(expireRefused, 0, "I-11: expire refused after the lapse");
        // Holdings = open deposits + pull balances (R-CTO-5).
        uint256 feesHeld;
        for (uint256 k; k < 2; ++k) {
            address t = ls[k == 0 ? 0 : 3].token;
            uint256[] memory p = desk.pendingOf(t);
            uint256 held;
            for (uint256 j; j < p.length; ++j) {
                IArgusV6TakeoverDesk.Application memory a = desk.applicationOf(p[j]);
                held += a.deposit;
                feesHeld += a.snap.fee;
            }
            assertEq(IERC20(t).balanceOf(address(desk)), held + _owedIn(t), "I-11: desk token holdings");
            assertEq(_owedIn(t) + withdrawnOut[t], refundedIn[t], "I-11: token refunds in full");
        }
        assertEq(
            IERC20(USDC).balanceOf(address(desk)), feesHeld + _owedIn(USDC) + desk.routerFeesOwed(), "I-11: desk USDC"
        );
        assertEq(_owedIn(USDC) + withdrawnOut[USDC], refundedIn[USDC], "I-11: fee refunds in full");
    }

    function _owedIn(address asset) internal view returns (uint256 o) {
        for (uint256 k; k < 3; ++k) {
            o += desk.refundOf(actors[k], asset);
        }
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_12_laneExecutor() public view {
        assertEq(crankReverts, 0, "I-12: a crank reverted (skips never revert)");
        assertEq(crankRevertsDelta, 0, "I-12: a crank reverted DeltaNotNegative (IA1-001)");
        assertEq(donor.accepted(), 0, "I-12: a donation reached a launch pool (IA1-001)");
        assertEq(donor.refusedOther(), 0, "I-12: a donation failed for a reason other than DonationRefused (N1)");
        assertEq(crankBad, 0, crankBadWhy);
        assertEq(refBad, 0, "I-12: the reference moved more than MAX_STEP per block");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_13_pauseAffectsOnlyLaunch() public view {
        assertEq(pausedLaunchAccepted, 0, "I-13: a launch went through while paused");
        assertEq(lineControl.launchesPaused(), paused);
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_14_basketCollateralisedZapEmpty() public view {
        assertEq(basketBad, 0, "I-14: mint/redeem not exact");
        address[] memory cs = basket.constituents();
        uint256[] memory us = basket.unitAmounts();
        uint256 supply = basket.totalSupply();
        for (uint256 k; k < cs.length; ++k) {
            assertGe(IERC20(cs[k]).balanceOf(address(basket)), us[k] * supply / 1e18, "I-14: under-collateralised");
            assertEq(IERC20(cs[k]).balanceOf(zap), 0, "I-14: the zap holds a constituent");
        }
        assertEq(basket.balanceOf(zap), 0, "I-14: the zap holds basket");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_15_bondNeverFalse() public view {
        assertEq(bondFalse, 0, "I-15: bonded below the bond mcap");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_16_oracleFailureNeverRevertsSwap() public view {
        assertEq(swapRevertsWhileOracleBroken, 0, "I-16");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_17_onlyOwnPositionAddsLiquidity() public view {
        assertEq(outsiderAdded, 0, "I-17: an outsider added liquidity");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_18_noSameBlockProfit() public view {
        assertEq(sandwichProfit, 0, "I-18: a same-block sequence was profitable");
    }

    /// @notice Coverage of the run (shown with -vv).
    function afterInvariant() public {
        emit log_named_uint("swaps", swaps);
        emit log_named_uint("I-1 swaps checked", i1Checked);
        emit log_named_uint("swaps while oracle broken", swapsWhileOracleBroken);
        emit log_named_uint("crank calls", crankCalls);
        emit log_named_uint("crank groups executed", crankExecuted);
        emit log_named_uint("crank reverts under AR-5 (escrow blocklisted by its quote)", crankRevertsAR5);
        emit log_named_uint("identity claims paid", idPaid);
        emit log_named_uint("CTO approvals", ctoApprovals);
        emit log_named_uint("paused-launch attempts", pausedLaunchAttempts);
        emit log_named_uint("bond latches", bondLatched);
        emit log_named_uint("outsider liquidity attempts", outsiderAttempts);
        emit log_named_uint("donation attempts (all refused)", donor.attempts());
        emit log_named_uint("quote credits planted", creditor.quoteCredits());
        emit log_named_uint("launch-token credits planted", creditor.tokenCredits());
        emit log_named_uint("cranks that returned a credit (CreditReturned)", creditsReturned);
        emit log_named_uint("of which part was escrow income (above drawn)", creditIncome);
        emit log_named_uint("handler calls past the A5 inflow boundary", inflowChecks);
        emit log_named_uint("factory pokes", factoryPokes);
        emit log_named_uint("sandwiches", sandwiches);
    }
}

interface CheckpointHook {
    function checkpoint() external view returns (int24 openTick, int24 refTick, uint256 tickBlock, uint256 launchBlock);
}

interface IDecimals {
    function decimals() external view returns (uint8);
}
