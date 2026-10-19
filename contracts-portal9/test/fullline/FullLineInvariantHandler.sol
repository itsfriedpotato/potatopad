// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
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
import {ArgusV6LaneExecutor} from "../../src/ArgusV6LaneExecutor.sol";
import {ArgusV6Portal} from "../../src/ArgusV6Portal.sol";
import {ArgusV6FeeRouter} from "../../src/ArgusV6FeeRouter.sol";
import {ArgusV6TakeoverDesk} from "../../src/ArgusV6TakeoverDesk.sol";
import {ArgusV6IdentityClaims} from "../../src/ArgusV6IdentityClaims.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6LineControl} from "../../src/ArgusV6LineControl.sol";
import {ArgusV6VestingVault} from "../../src/ArgusV6VestingVault.sol";
import {ArgusV6Basket} from "../../src/ArgusV6Basket.sol";
import {ArgusV6TokenFactory} from "../../src/factories/ArgusV6TokenFactory.sol";
import {ArgusV6PartsFactory} from "../../src/factories/ArgusV6PartsFactory.sol";
import {ArgusV6HookFactory} from "../../src/factories/ArgusV6HookFactory.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";
import {IArgusV6Token} from "../../src/interfaces/IArgusV6Token.sol";
import {IArgusV6TaxHook} from "../../src/interfaces/IArgusV6TaxHook.sol";
import {IArgusV6FeeRouter} from "../../src/interfaces/IArgusV6FeeRouter.sol";
import {IArgusV6LaneExecutor} from "../../src/interfaces/IArgusV6LaneExecutor.sol";
import {IArgusV6TakeoverDesk} from "../../src/interfaces/IArgusV6TakeoverDesk.sol";
import {IArgusV6Portal} from "../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6Basket} from "../../src/interfaces/IArgusV6Baskets.sol";
import {IArgusV6FactoryWiring} from "../../src/interfaces/IArgusV6Factories.sol";
import {IArgusV6IdentityClaims} from "../../src/interfaces/IArgusV6IdentityClaims.sol";
import {
    Claim,
    CrankGroup,
    Lane,
    LaunchParams,
    LaunchRecord,
    PayoutMode,
    RouterLeg,
    TaxHookConfig
} from "../../src/types/ArgusV6Types.sol";
import {MockBlocklistToken, MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {MockUniV3Pool} from "../p1a/mocks/PriceVenueMocks.sol";
import {IArgusV6Zap} from "../../src/interfaces/IArgusV6Baskets.sol";
import {ArgusV6Zap} from "../../src/ArgusV6Zap.sol";
import {FixedRateV3Pool} from "./FixedRateV3Pool.sol";
import {P1dTrader} from "../p1d/P1dBase.sol";

/// @notice One launch of the campaign (L0…L4): its token, quote, escrow, hook and taxes.
struct LL {
    address token;
    address quote;
    address escrow;
    address hook;
    uint16 b;
    uint16 s;
}

/// @notice The line the handler acts on, handed over once by the fixture (`ArgusV6FullLineInvariantTest.setUp`): the
///         same contracts, under the same names, as the fixture's own (IntegrationBase, FullLineUnitBase).
struct FullLineEnv {
    IPoolManager pm;
    IPositionManager posm;
    P1dTrader trader;
    ArgusV6Portal portal;
    address executor;
    ArgusV6FeeRouter router;
    ArgusV6TakeoverDesk desk;
    ArgusV6IdentityClaims ic;
    ArgusV6CreatorRegistry registry;
    ArgusV6LineControl lineControl;
    ArgusV6VestingVault vault;
    ArgusV6TokenFactory tokenFactory;
    ArgusV6PartsFactory partsFactory;
    ArgusV6HookFactory hookFactory;
    ArgusV6Basket basket;
    address zap;
    MockUniV3Pool q18Pool;
    MockBlocklistToken qb;
    uint256[] signerKeys;
}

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
///         Deployed by the handler (its `owner`), a second invariant target.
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
        FullLineHandler(owner).inflowBoundary(); // A5 (IA-V-A V-A-04)
        (address token, address quote,, address hook,,) = FullLineHandler(owner).lsOf(i % 5);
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
///         it; the handler's `actCrank` then checks I-12 and R-ESC-1 across it. A third invariant target, deployed by the
///         handler (its `owner`) as `DonationProbe`; only `credit` is fuzzed.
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
        FullLineHandler t = FullLineHandler(owner);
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

/// @notice The full-line campaign's handler (R14 Part C; vesting-vault test hardening): every action across the line and
///         every ghost the I-1…I-18 and VV invariants of `ArgusV6FullLineInvariantTest` read. The fixture builds the
///         line and the five launches, then deploys this contract by artifact (`deployCode`, so neither contract embeds
///         the other's code) with the line's addresses. Only the fuzz entry points (the block at the end) are targeted.
/// @dev Split out of the fixture contract (~357 KB of runtime, most of it the line's creation code), which tripped a
///      via-IR internal compiler error ("Assembly exception for bytecode") when one more action was added to it (V3).
///      The actions moved here unchanged but for `external` → `internal`; the `handler only` check of the old `action`
///      modifier is gone because the actions are now this contract's own. The helpers the actions use (`_key`,
///      `_swap`, `_give`, `_giveBasket`, `_next`, `_tick`, `_claimStruct`, `_sigs`, `_sigs2`, `_one`, `_sig`) are copies
///      of the fixture's (IntegrationBase, FullLineUnitBase, FullLineBase, PermitSigning): the fixture's deploy code
///      is what makes it large, and inheriting it would bring that code here. `names()` lets the fixture check that
///      every address constant below equals its own.
contract FullLineHandler is Test {
    using StateLibrary for IPoolManager;

    // The fixture's names (IntegrationBase, FullLineBase, FullLineFlow, the old fixture); see `names()`.
    address constant SAFE = address(0x5AFE);
    address constant DEPLOYER = address(0xDE91);
    address constant BUYBACK = address(0xB0B0);
    address constant TEAM = address(0x7EA0);
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant CREATOR = address(0xC4EA70);
    address constant RELAYER = address(0x4E1A7E4);
    address constant RECIPIENT = address(0xB1B1);
    address constant KEEPER = address(0x4EE9E7);
    address constant W = address(0xC0FFEE);
    address constant APPLICANT = address(0xA991);
    address constant ID_RECIPIENT = address(0x1D1D);
    uint256 constant SUBJECT = 42;
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 constant X = bytes32("x");
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    address constant CAROL = address(0xCA201);
    address constant W2 = address(0xC0FFEE2);
    address constant ATTACKER = address(0xA77AC);
    /// @dev FullLineUnitBase's (IntegrationUnitBase's) Q18: below any token address, so it is currency0.
    address constant Q18 = address(uint160(0x1000_0002));
    uint256 constant N = 5;
    /// @dev VV: never a lock id (the vault's ids are 1..lockCount); `releaseMany` skips it.
    uint256 constant UNKNOWN_ID = 1_000_000;

    // ---------------------------------------------------------------- the line (FullLineEnv)
    IPoolManager pm;
    IPositionManager posm;
    P1dTrader trader;
    ArgusV6Portal portal;
    address executor;
    ArgusV6FeeRouter router;
    ArgusV6TakeoverDesk desk;
    ArgusV6IdentityClaims ic;
    ArgusV6CreatorRegistry registry;
    ArgusV6LineControl lineControl;
    ArgusV6VestingVault vault;
    ArgusV6TokenFactory tokenFactory;
    ArgusV6PartsFactory partsFactory;
    ArgusV6HookFactory hookFactory;
    ArgusV6Basket basket;
    address zap;
    MockUniV3Pool q18Pool;
    MockBlocklistToken qb;
    uint256[] signerKeys;

    LL[5] ls;
    address[3] public actors;
    OutsiderLiquidity outsider;
    DonationProbe public donor;
    CreditProbe public creditor;
    bytes pausedLaunch; // `abi.encode(p)`: the launch kept ready for the paused-launch probe (I-13)

    // ---------------------------------------------------------------- ghosts
    uint256 public i1Checked;
    uint256 public i1Bad;
    uint256 public swaps;
    uint256 public swapReverts;
    bytes public lastSwapError;
    uint256 public swapsWhileOracleBroken;
    uint256 public swapRevertsWhileOracleBroken;
    uint256 public accrualOutsideSwap;
    bytes32[5] public cfgHash;
    uint256 public cfgUnexpected;
    bytes32[5] public exclHash;
    uint256 public factoryAccepted;
    uint256 public factoryPokes;
    uint256 public factoryRefusedOther; // I-9: a poke refused by anything but the factory's NotPortal
    uint256 public idPaid;
    uint256 public idBad;
    uint256 public idRefusedOther; // I-10: a replay / under-signed / paused claim refused for another reason
    uint256 public ctoApprovals;
    uint256 public ctoMismatch;
    uint256 public expireRefused;
    mapping(address asset => uint256) public refundedIn;
    mapping(address asset => uint256) public withdrawnOut;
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
    uint256 public pausedLaunchRefusedOther; // I-13: refused by anything but LaunchesPaused
    bool public oracleBroken;
    uint256[5] openBlock;
    int24[5] openTick;
    uint256 public bondLatched;
    uint256 public bondFalse;
    uint256 public outsiderAttempts;
    uint256 public outsiderAdded;
    uint256 public outsiderRefusedOther; // I-17: refused by anything but the hook's wrapped OutsideLiquidity
    uint256 public sandwiches;
    uint256 public sandwichProfit;
    uint256 public basketBad;
    // I-14 with the Zap in the campaign (10-08 implementation review, item 2): the Zap's buys and sells of the basket
    // launch (L2), through a fixed-rate v3-style Q18 / USDC pool the Safe whitelists in the constructor.
    FixedRateV3Pool public zapPool;
    uint256 public zapBuys;
    uint256 public zapSells;
    uint256 public zapCalls; // AF-42: every call the handler made to the Zap (buy or sell, whatever its outcome)
    uint256 public zapDustRefused;
    uint256 public zapBad;
    string public zapBadWhy;
    uint256 public routerBad;
    uint256 public otherBad;
    string public otherBadWhy;
    mapping(uint256 leg => mapping(address token => uint256)) public rDistributed;
    mapping(uint256 leg => mapping(address token => uint256)) public rWithdrawn;
    address[4] public routerTokens;

    // ---------------------------------------------------------------- VV ghosts (the two dev locks)
    /// @dev Dev lock j sits on launch `devLaunch[j]`: L0 (50%, 30 daily tranches after 1 day), L4 (100%, one unlock
    ///      after 7 days); `devId` its vault id, `devLiquid` RECIPIENT's liquid share at launch, `devPaid` every release.
    uint256[2] public devLaunch = [uint256(0), 4];
    uint256[2] public devId;
    uint256[2] public devLiquid;
    uint256[2] public devPaid;
    uint256[2] public devReleases; // release calls that paid lock j
    uint256 public devReleaseCalls; // release / releaseMany calls made
    uint256 public devBatches; // of those, `releaseMany` calls (each with an unknown id)
    uint256 public vvBad;
    string public vvBadWhy;

    constructor(
        FullLineEnv memory e,
        LL[5] memory ls_,
        bytes memory pausedLaunch_,
        uint256[2] memory devId_,
        uint256[2] memory devLiquid_
    ) {
        (pm, posm, trader, portal, executor, router) = (e.pm, e.posm, e.trader, e.portal, e.executor, e.router);
        (desk, ic, registry, lineControl, vault) = (e.desk, e.ic, e.registry, e.lineControl, e.vault);
        (tokenFactory, partsFactory, hookFactory) = (e.tokenFactory, e.partsFactory, e.hookFactory);
        (basket, zap, q18Pool, qb, signerKeys) = (e.basket, e.zap, e.q18Pool, e.qb, e.signerKeys);
        for (uint256 i; i < N; ++i) {
            ls[i] = ls_[i];
        }
        (pausedLaunch, devId, devLiquid) = (pausedLaunch_, devId_, devLiquid_);
        actors = [ALICE, BOB, CAROL];
        for (uint256 i; i < N; ++i) {
            cfgHash[i] = _cfg(i);
            exclHash[i] = _excl(i);
            (, int24 r, uint256 b,) = _hook(i).checkpoint();
            (gRef[i], gRefBlock[i]) = (r, b);
        }
        routerTokens = [USDC, address(qb), Q18, address(basket)];
        outsider = new OutsiderLiquidity(pm);
        donor = new DonationProbe(pm);
        creditor = new CreditProbe(pm, posm, portal, address(basket));
        zapPool = new FixedRateV3Pool(Q18, USDC, 2e6, 1e18); // Q18 at $2 (FullLineUnitBase), USDC at $1
        vm.prank(SAFE);
        ArgusV6Zap(zap).setPoolWhitelisted(address(zapPool), true);
    }

    /// @notice Every address constant above, in a fixed order, for the fixture to compare with its own.
    function names() external pure returns (address[19] memory a, uint256 subject, bytes32 x) {
        a = [
            SAFE,
            DEPLOYER,
            BUYBACK,
            TEAM,
            DEAD,
            USDC,
            CREATOR,
            RELAYER,
            RECIPIENT,
            KEEPER,
            W,
            APPLICANT,
            ID_RECIPIENT,
            ALICE,
            BOB,
            CAROL,
            W2,
            ATTACKER,
            Q18
        ];
        (subject, x) = (SUBJECT, X);
    }

    function lsOf(uint256 i) external view returns (address, address, address, address, uint16, uint16) {
        LL memory l = ls[i];
        return (l.token, l.quote, l.escrow, l.hook, l.b, l.s);
    }

    // ================================================================ helpers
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
        _inflowBoundary();
        _recordOpenTicks();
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

    /// @notice A5 (IA-V-A V-A-04): every handler call (the handler's actions and both probes) starts a transaction with
    ///         no inflow on any launch token, so the runner's model is one a chain can reach (inflow is transient).
    function inflowBoundary() external {
        _inflowBoundary();
        _recordOpenTicks();
    }

    /// @dev I-15 bookkeeping (AF-41, P9 audit final changes; `R2 runs`): the block-opening tick of EVERY launch, taken
    ///      at the start of every handler call (each action and each probe), so before anything in this call can move
    ///      a pool. The first call of a block records it; later calls in the same block keep it. It was taken only
    ///      inside `actSwap` and `_pumpToBond`, so an earlier action in the same block that swapped the pool (the Zap,
    ///      a crank, a sandwich, a CTO application's buy) left the record at its post-swap tick, and a correct latch
    ///      (the hook reads the true opening tick, R-MCAP-7) was counted as `bondFalse` (`R2`'s ci-profile failure of
    ///      `invariant_I_15_bondNeverFalse`, replayed by `test_I15_zapBeforeSwapInBlock_AF41`).
    function _recordOpenTicks() internal {
        uint256 b = vm.getBlockNumber();
        for (uint256 i; i < N; ++i) {
            if (openBlock[i] != b) (openBlock[i], openTick[i]) = (b, _tick(ls[i].token));
        }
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

    function _ex() internal view returns (ArgusV6LaneExecutor) {
        return ArgusV6LaneExecutor(executor);
    }

    /// @notice I-6: the hash of launch i's creator stream (the fixture's invariant compares it with `cfgHash`).
    function cfg(uint256 i) external view returns (bytes32) {
        return _cfg(i);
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

    /// @notice I-8: the hash of launch i's exclusion flags (the fixture's invariant compares it with `exclHash`).
    function excl(uint256 i) external view returns (bytes32) {
        return _excl(i);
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

    function _vvBad(string memory why) internal {
        ++vvBad;
        vvBadWhy = why;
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

    // ---------------------------------------------------------------- the fixture's helpers (copies, see the contract)
    /// @dev IntegrationBase `_key`.
    function _key(address token) internal view returns (PoolKey memory k, bool q0) {
        LaunchRecord memory r = portal.launches(token);
        q0 = !r.tokenIsToken0;
        k = PoolKey(
            Currency.wrap(q0 ? r.quote : token),
            Currency.wrap(q0 ? token : r.quote),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            200,
            IHooks(r.hook)
        );
    }

    /// @dev IntegrationBase `_swap`: a public exact-input swap by `who` through the stateless router (tx.origin =
    ///      msg.sender = who).
    function _swap(address who, address token, bool isBuy, uint256 amountIn) internal returns (BalanceDelta d) {
        (PoolKey memory key, bool q0) = _key(token);
        address q = Currency.unwrap(q0 ? key.currency0 : key.currency1);
        if (isBuy) _give(q, who, amountIn);
        vm.startPrank(who, who);
        IERC20(q).approve(address(trader), type(uint256).max);
        IERC20(token).approve(address(trader), type(uint256).max);
        SwapParams memory sp;
        sp.zeroForOne = isBuy == q0;
        // forge-lint: disable-next-line(unsafe-typecast)
        sp.amountSpecified = -int256(amountIn);
        sp.sqrtPriceLimitX96 = sp.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        d = trader.swap(key, sp);
        vm.stopPrank();
    }

    /// @dev FullLineUnitBase `_give`: the basket is only ever minted for real, every other asset is a mock with `mint`.
    function _give(address asset, address who, uint256 amount) internal {
        if (asset == address(basket) && asset != address(0)) return _giveBasket(who, amount);
        MockERC20D(asset).mint(who, amount);
    }

    /// @dev FullLineBase `_giveBasket` (never `deal`t: that would break its backing, I-14).
    function _giveBasket(address who, uint256 amount) internal {
        uint256[] memory need = basket.amountsFor(amount, true);
        address[] memory cs = basket.constituents();
        for (uint256 i; i < cs.length; ++i) {
            _give(cs[i], who, need[i]);
            vm.prank(who);
            IERC20(cs[i]).approve(address(basket), need[i]);
        }
        vm.prank(who);
        basket.mint(amount, who);
    }

    /// @dev FullLineBase `_next`: `blocks` blocks and about half a second each (Arc), through the cheatcode getters.
    function _next(uint256 blocks) internal {
        vm.roll(vm.getBlockNumber() + blocks);
        vm.warp(vm.getBlockTimestamp() + (blocks + 1) / 2);
    }

    /// @dev FullLineBase `_tick`.
    function _tick(address token) internal view returns (int24 t) {
        (, t,,) = pm.getSlot0(PoolId.wrap(portal.launches(token).poolId));
    }

    /// @dev IntegrationBase `_claimStruct`.
    function _claimStruct(bytes32 provider, uint256 subject, address recipient, address[] memory tokens)
        internal
        view
        returns (Claim memory c)
    {
        c.provider = provider;
        c.subject = subject;
        c.recipient = recipient;
        c.tokens = tokens;
        c.nonce = ic.nonceOf(ic.identityKey(provider, subject));
        c.expiry = vm.getBlockTimestamp() + 1 hours;
    }

    /// @dev IntegrationBase `_sigs`: signatures by signer indexes `idx` (ascending by address), over `c`.
    function _sigs(Claim memory c, uint256[] memory idx) internal view returns (bytes[] memory sigs) {
        bytes32 dg = ic.claimDigest(c);
        sigs = new bytes[](idx.length);
        for (uint256 i; i < idx.length; ++i) {
            sigs[i] = _sig(signerKeys[idx[i]], dg);
        }
    }

    /// @dev IntegrationBase `_sigs2`: signers 0 and 2 of 3 (2-of-3).
    function _sigs2(Claim memory c) internal view returns (bytes[] memory) {
        uint256[] memory idx = new uint256[](2);
        idx[0] = 0;
        idx[1] = 2;
        return _sigs(c, idx);
    }

    /// @dev PermitSigning `_sig`.
    function _sig(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    /// @dev IntegrationBase `_one`.
    function _one(address t) internal pure returns (address[] memory a) {
        a = new address[](1);
        a[0] = t;
    }

    // ================================================================ actions: trading (I-1, I-2, I-7, I-15, I-16)
    /// @notice One public swap in one of the four shapes (0 exact-in buy, 1 exact-in sell, 2 exact-out buy, 3 exact-out
    ///         sell) by one of three traders. I-1 is checked on every swap from the 6909 claims the hook minted.
    function actSwap(uint256 i, uint256 shape, uint256 amt, uint256 actor) internal action(true) {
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
        // I-15 bookkeeping: the block-opening tick of this launch (already taken by `_actionBefore`; AF-41).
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
    function actCrank(uint256 i, uint256 which) internal action(false) {
        i = i % N;
        LL memory l = ls[i];
        ArgusV6Escrow e = _esc(i);
        uint256 budBuy = e.laneBudget(Lane.BURN);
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
            (,,, uint64 cap) = _ex().bucketState(l.token);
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
        (uint32 lvB, uint32 lvL, uint32 bb, uint64 cap) = _ex().bucketState(token);
        return keccak256(abi.encode(s, ab, lb, ll, lvB, lvL, bb, cap));
    }

    function actRoll(uint256 blocks) internal action(false) {
        _next(bound(blocks, 1, 400));
    }

    function actWarp(uint256 secs) internal action(false) {
        secs = bound(secs, 1 hours, 2 days);
        vm.warp(vm.getBlockTimestamp() + secs);
        vm.roll(vm.getBlockNumber() + secs * 2);
    }

    // ================================================================ actions: payouts (I-3, I-4, I-10)
    function actDividends(uint256 i, uint256 actor) internal action(false) {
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
    function actCreator(uint256 i, uint256 leg) internal action(false) {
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
    function actIdentity(uint256 kind, uint256 recipient) internal action(false) {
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
        (bool ok, bytes memory err) = address(ic).call(abi.encodeCall(ic.claim, (c, sigs)));
        uint256 got = IERC20(q).balanceOf(to) - b0;
        if (kind == 3) {
            vm.prank(SAFE);
            ic.setPaused(false);
        }
        if (kind == 2 || kind == 3) {
            if (got != 0) ++idBad; // under-signed or paused: nothing paid
            if (ok) ++idBad; // V5 (the I-13 probe review): a paused claim must be refused too, not only pay nothing
            // ... and refused for THAT reason (the IA-F1 rule of `DonationProbe`): one signature of a 2-of-3 set, or
            // the signer set paused. The claim is otherwise valid (fresh expiry and nonce), so nothing else may refuse.
            else if (
                keccak256(err)
                    != keccak256(
                        kind == 2
                            ? abi.encodeWithSelector(IArgusV6IdentityClaims.WrongSignatureCount.selector, 1, 2)
                            : abi.encodeWithSelector(IArgusV6IdentityClaims.SigningPaused.selector)
                    )
            ) ++idRefusedOther;
            return;
        }
        if (ok) {
            ++idPaid;
            if (got != owed) ++idBad; // exactly what the identity was owed, to the signed recipient only
            if (_esc(2).identityOwed(key) != 0) ++idBad;
            if (kind == 1) {
                vm.prank(RELAYER);
                (bool again, bytes memory againErr) = address(ic).call(abi.encodeCall(ic.claim, (c, sigs)));
                if (again) ++idBad; // a nonce cannot be replayed
                else if (
                    keccak256(againErr)
                        != keccak256(
                            abi.encodeWithSelector(IArgusV6IdentityClaims.BadNonce.selector, c.nonce + 1, c.nonce)
                        )
                ) ++idRefusedOther; // ... and the replay is refused for its spent nonce, not anything else
            }
        }
    }

    function actPushTreasury(uint256 i) internal action(false) {
        i = i % N;
        (bool ok,) = ls[i].escrow.call(abi.encodeWithSignature("pushTreasury()"));
        if (!ok && ls[i].quote != address(qb)) _bad("pushTreasury reverted");
    }

    // ================================================================ actions: the router (I-5)
    /// @notice op 0: redeem 6909; 1: distribute (a basket is unwrapped first); 2: withdraw one leg. Ghosts: Σ distributed
    ///         per leg (from `Distributed` events) and Σ withdrawn per leg (wallet balance deltas).
    function actRouter(uint256 op, uint256 tokenSeed, uint256 leg) internal action(false) {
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

    function actCtoApply(uint256 i, uint256 actor) internal action(true) {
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
    function actCtoApprove(uint256 i, uint256 app) internal action(false) {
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

    function actCtoReject(uint256 i, uint256 app) internal action(false) {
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
        refundedIn[t] += a.deposit; // v2.32 (AF-102): a rejected application's fee is the router's, not refunded
    }

    /// @notice I-11: `expire` is always available after the lapse, and refunds in full.
    function actCtoExpire(uint256 i, uint256 app) internal action(false) {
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

    function actCtoWithdraw(uint256 actor) internal action(false) {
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
    function actBlocklist(uint256 target, bool on) internal action(false) {
        address[6] memory ts = [ls[3].escrow, address(router), W2, BUYBACK, TEAM, BOB];
        qb.setBlocked(ts[target % 6], on);
    }

    /// @notice I-16: Q18's only price pool starts reverting (`observe` "OLD"): Q18 and the basket lose their price.
    function actOracle(bool broken) internal action(false) {
        q18Pool.setRevertObserve(broken);
        oracleBroken = broken;
    }

    /// @notice I-13: the Safe pauses or unpauses launches. Every other action keeps working (the run fails on any
    ///         unexpected revert, `fail-on-revert`).
    function actPause(bool on) internal action(false) {
        vm.prank(SAFE);
        if (on) lineControl.pause();
        else lineControl.unpause();
        paused = on;
    }

    /// @notice I-13: while paused, a fully valid launch is refused, and refused BECAUSE launches are paused. The
    ///         probe's deadline is renewed at each attempt: set-up's was 1 hour, and the campaign warps hours to days
    ///         (`actWarp`, `actDevWarp`), so a fixed one could be refused for `LaunchExpired` (V5; the Portal checks the
    ///         pause first today, but nothing asserted it, so dropping the pause check would have passed I-13 on the
    ///         expiry alone). Any refusal other than exactly `LaunchesPaused` is `pausedLaunchRefusedOther`, which I-13
    ///         requires to stay 0 (the IA-F1 rule of `DonationProbe`).
    function actTryLaunch() internal action(false) {
        if (!paused) return;
        ++pausedLaunchAttempts;
        _give(USDC, CREATOR, 10_000e6);
        LaunchParams memory p = abi.decode(pausedLaunch, (LaunchParams));
        p.deadline = vm.getBlockTimestamp() + 1 hours;
        vm.startPrank(CREATOR, CREATOR);
        IERC20(USDC).approve(address(portal), type(uint256).max);
        (bool ok, bytes memory err) = address(portal).call(abi.encodeCall(portal.launch, (p)));
        vm.stopPrank();
        if (ok) ++pausedLaunchAccepted;
        else if (keccak256(err) != keccak256(abi.encodeWithSelector(IArgusV6Portal.LaunchesPaused.selector))) {
            ++pausedLaunchRefusedOther;
        }
    }

    /// @notice I-17: an outsider's full-range add through the PoolManager is always refused, by the launch's hook
    ///         (`beforeAddLiquidity`: `OutsideLiquidity(outsider, 0)`, wrapped by the PoolManager). V5: any other revert
    ///         (a wrong key would give `PoolNotInitialized`, say) is `outsiderRefusedOther`, which I-17 requires to stay
    ///         0, so `outsiderAdded == 0` cannot hold vacuously (the IA-F1 rule of `DonationProbe`).
    function actOutsider(uint256 i) internal action(false) {
        (PoolKey memory key,) = _key(ls[i % N].token);
        ++outsiderAttempts;
        try outsider.add(key) {
            ++outsiderAdded;
        } catch (bytes memory err) {
            // forge-lint: disable-next-line(unsafe-typecast) -- the selector is the first four bytes by definition
            if (bytes4(err) == OutsiderLiquidity.Added.selector) ++outsiderAdded;
            else if (keccak256(err) != keccak256(_outsideRefused(address(key.hooks)))) ++outsiderRefusedOther;
        }
    }

    /// @dev The exact revert a refused outside add carries: the PoolManager wraps the hook's `OutsideLiquidity`.
    function _outsideRefused(address hook) internal view returns (bytes memory) {
        return abi.encodeWithSelector(
            CustomRevert.WrappedError.selector,
            hook,
            IHooks.beforeAddLiquidity.selector,
            abi.encodeWithSelector(IArgusV6TaxHook.OutsideLiquidity.selector, address(outsider), address(0)),
            abi.encodeWithSelector(Hooks.HookCallFailed.selector)
        );
    }

    /// @notice I-9: the factories are Portal-only, whoever calls.
    function actFactoryPoke(uint256 kind, uint256 actor) internal action(false) {
        address who = kind % 7 == 6 ? DEPLOYER : actors[actor % 3];
        bytes32 salt = keccak256(abi.encode("poke", kind, actor));
        bool ok;
        bytes memory err;
        TaxHookConfig memory hc;
        vm.startPrank(who, who);
        if (kind % 4 == 0) {
            (ok, err) = address(tokenFactory).call(abi.encodeCall(tokenFactory.deployToken, (who, salt, "x", "x")));
        } else if (kind % 4 == 1) {
            (ok, err) = address(partsFactory).call(abi.encodeCall(partsFactory.deployEscrow, (who, salt)));
        } else if (kind % 4 == 2) {
            (ok, err) = address(partsFactory).call(abi.encodeCall(partsFactory.deployLocker, (who, salt)));
        } else {
            (ok, err) = address(hookFactory).call(abi.encodeCall(hookFactory.deployHook, (salt, hc)));
        }
        vm.stopPrank();
        ++factoryPokes;
        if (ok) ++factoryAccepted;
        // V5: refused by `onlyPortal` itself (the IA-F1 rule of `DonationProbe`), not by anything after it.
        else if (keccak256(err) != keccak256(abi.encodeWithSelector(IArgusV6FactoryWiring.NotPortal.selector))) {
            ++factoryRefusedOther;
        }
    }

    // ================================================================ actions: I-18, I-14
    /// @notice I-18: within one block an attacker buys, optionally lets the keeper crank both groups, then sells
    ///         everything it bought. It never ends with more quote than it started with.
    function actSandwich(uint256 i, uint256 amt, bool crankBetween) internal action(true) {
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

    /// @notice I-14 through the Zap (10-08 implementation review, item 2): a BUY of the basket launch (L2) paid in USDC.
    ///         The Zap buys the Q18 leg on the whitelisted pool (rounded up, so a Q18 refund is always due), mints
    ///         `a` basket units, swaps them on L2 and delivers the launch tokens to the buyer. After it the Zap holds no
    ///         constituent, basket or L2 token, the buyer received exactly `tokensOut`, and the leftovers came back.
    ///         A revert counts as bad: nothing in the campaign may stop a well-formed zap (I-16 keeps swaps open).
    function actZapBuy(uint256 amt, uint256 actor) internal action(true) {
        address who = actors[actor % 3];
        uint256 a = bound(amt, 1e15, 100e18);
        LL memory l = ls[2];
        address[] memory cs = basket.constituents();
        uint256[] memory need = basket.amountsFor(a, true);
        IArgusV6Zap.BuyParams memory p;
        (p.launchKey,) = _key(l.token);
        p.payToken = USDC;
        p.basketAmount = a;
        p.recipient = who;
        p.deadline = vm.getBlockTimestamp();
        p.legs = new IArgusV6Zap.Leg[](cs.length);
        for (uint256 k; k < cs.length; ++k) {
            if (cs[k] == USDC) {
                p.payAmount += need[k];
                continue;
            }
            uint256 usdcIn = need[k] / 5e11 + 1; // Q18 at 2 USDC: 1e18 Q18 per 2e6 USDC, rounded up
            p.legs[k] = IArgusV6Zap.Leg({pool: address(zapPool), amountIn: usdcIn, minOut: need[k]});
            p.payAmount += usdcIn;
        }
        _give(USDC, who, p.payAmount);
        uint256 t0 = IERC20(l.token).balanceOf(who);
        uint256 q0 = IERC20(Q18).balanceOf(who);
        vm.startPrank(who, who);
        IERC20(USDC).approve(zap, p.payAmount);
        ++zapCalls;
        (bool ok, bytes memory ret) = zap.call(abi.encodeCall(IArgusV6Zap.buy, (p)));
        vm.stopPrank();
        if (!ok) return _zapFail("zap buy reverted", ret);
        uint256 out = abi.decode(ret, (uint256));
        ++zapBuys;
        if (IERC20(l.token).balanceOf(who) - t0 != out) _zapFail("zap buy: the buyer did not get tokensOut", "");
        if (IERC20(Q18).balanceOf(who) <= q0) _zapFail("zap buy: the Q18 leg's leftover was not refunded", "");
        _zapEmpty(l.token);
    }

    /// @notice I-14 through the Zap: a SELL of L2 tokens the actor holds, ending in the constituents themselves or
    ///         in USDC (the Q18 leg sold on the whitelisted pool). The seller's tokens go to the PoolManager straight
    ///         from the seller (IA2-004). After it the Zap holds nothing, and the recipient received exactly the
    ///         redeemed constituents (`amountsFor(basketOut, false)`) or exactly `out` USDC.
    function actZapSell(uint256 amt, uint256 actor, bool toUsdc) internal action(true) {
        address who = actors[actor % 3];
        LL memory l = ls[2];
        uint256 bal = IERC20(l.token).balanceOf(who);
        if (bal == 0) return;
        address[] memory cs = basket.constituents();
        IArgusV6Zap.SellParams memory p;
        (p.launchKey,) = _key(l.token);
        p.tokensIn = bound(amt, 1, bal);
        p.recipient = who;
        p.deadline = vm.getBlockTimestamp();
        if (toUsdc) {
            p.outToken = USDC;
            p.legs = new IArgusV6Zap.Leg[](cs.length);
            for (uint256 k; k < cs.length; ++k) {
                if (cs[k] != USDC) p.legs[k].pool = address(zapPool);
            }
        }
        uint256[] memory c0 = new uint256[](cs.length);
        for (uint256 k; k < cs.length; ++k) {
            c0[k] = IERC20(cs[k]).balanceOf(who);
        }
        vm.startPrank(who, who);
        IERC20(l.token).approve(zap, p.tokensIn);
        ++zapCalls;
        (bool ok, bytes memory ret) = zap.call(abi.encodeCall(IArgusV6Zap.sell, (p)));
        IERC20(l.token).approve(zap, 0);
        vm.stopPrank();
        if (!ok) {
            // R-HOOK-11: a dust sell that cannot pay its own fee is refused by the hook (`InvalidAmount`, wrapped by
            // the PoolManager's hook call). Exactly that refusal is expected; any other revert is bad.
            if (keccak256(ret) == keccak256(_dustRefusal(p.launchKey.hooks))) {
                ++zapDustRefused;
                return;
            }
            return _zapFail("zap sell reverted", ret);
        }
        uint256 out = abi.decode(ret, (uint256));
        ++zapSells;
        if (toUsdc) {
            uint256 k0 = cs[0] == USDC ? 0 : 1;
            if (IERC20(USDC).balanceOf(who) - c0[k0] != out) _zapFail("zap sell: the seller did not get out", "");
        } else {
            uint256[] memory want = basket.amountsFor(out, false);
            for (uint256 k; k < cs.length; ++k) {
                if (IERC20(cs[k]).balanceOf(who) - c0[k] != want[k]) _zapFail("zap sell: constituents not exact", "");
            }
        }
        _zapEmpty(l.token);
    }

    /// @dev The PoolManager's `WrappedError(hook, afterSwap.selector, InvalidAmount(), HookCallFailed())`.
    function _dustRefusal(IHooks hook) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(
            CustomRevert.WrappedError.selector,
            address(hook),
            IHooks.afterSwap.selector,
            abi.encodeWithSelector(IArgusV6TaxHook.InvalidAmount.selector),
            abi.encodeWithSelector(Hooks.HookCallFailed.selector)
        );
    }

    function _zapEmpty(address token) internal {
        address[] memory cs = basket.constituents();
        for (uint256 k; k < cs.length; ++k) {
            if (IERC20(cs[k]).balanceOf(zap) != 0) _zapFail("the zap holds a constituent after a zap", "");
        }
        if (basket.balanceOf(zap) != 0) _zapFail("the zap holds basket after a zap", "");
        if (IERC20(token).balanceOf(zap) != 0) _zapFail("the zap holds the launch token after a zap", "");
    }

    function _zapFail(string memory why, bytes memory err) internal {
        ++zapBad;
        zapBadWhy = err.length == 0 ? why : string.concat(why, ": ", vm.toString(err));
    }

    /// @notice I-14: mint pulls exactly `amountsFor(amount, true)`; redeem returns exactly `amountsFor(amount, false)`.
    function actBasket(bool mint, uint256 amt, uint256 actor) internal action(false) {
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

    // ================================================================ actions: the dev locks (VV)
    /// @notice VV (design §C.3, rulings E2 / E7): ANY caller releases. `mode` 0: `release(id of lock k)`; 1:
    ///         `releaseMany([id of lock k, an unknown id])`; 2: `releaseMany([an unknown id, L0's id, L4's id])`. Each
    ///         lock pays exactly its `releasable`, all of it to RECIPIENT (the fixed beneficiary): the caller is paid
    ///         nothing (unless it IS RECIPIENT), the vault loses exactly that, and the launch's fee accounting does not
    ///         move (a plain transfer from an excluded address: no hook, no tax; the `action` modifier's I-7 check
    ///         covers every launch as well). `release` of a lock with nothing releasable reverts `NothingToRelease`
    ///         (unit-tested in test/vault), so mode 0 skips it; `releaseMany` skips both it and the unknown id.
    function actDevRelease(uint256 k, uint256 mode, address caller) internal action(false) {
        k = k % 2;
        mode = mode % 3;
        if (caller == address(vm)) caller = ATTACKER; // the cheatcode address cannot be pranked
        uint256[2] memory want;
        for (uint256 j; j < 2; ++j) {
            if (mode == 2 || j == k) want[j] = vault.releasable(devId[j]);
        }
        if (mode == 0 && want[k] == 0) return;
        uint256[2] memory rel0;
        uint256[2] memory rcp0;
        uint256[2] memory vlt0;
        uint256[2] memory clr0;
        bytes32[2] memory acc0;
        for (uint256 j; j < 2; ++j) {
            IERC20 t = IERC20(ls[devLaunch[j]].token);
            (rel0[j], rcp0[j], vlt0[j], clr0[j]) = (
                vault.getLock(devId[j]).released,
                t.balanceOf(RECIPIENT),
                t.balanceOf(address(vault)),
                t.balanceOf(caller)
            );
            acc0[j] = _devAccounting(j);
        }
        uint256 got;
        vm.prank(caller);
        if (mode == 0) {
            got = vault.release(devId[k]);
        } else {
            uint256[] memory list = new uint256[](mode == 1 ? 2 : 3);
            if (mode == 1) (list[0], list[1]) = (devId[k], UNKNOWN_ID);
            else (list[0], list[1], list[2]) = (UNKNOWN_ID, devId[0], devId[1]);
            got = vault.releaseMany(list);
            ++devBatches;
        }
        ++devReleaseCalls;
        if (got != want[0] + want[1]) _vvBad("VV: a release paid other than releasable");
        for (uint256 j; j < 2; ++j) {
            IERC20 t = IERC20(ls[devLaunch[j]].token);
            uint256 paidJ = vault.getLock(devId[j]).released - rel0[j];
            devPaid[j] += paidJ;
            if (paidJ != 0) ++devReleases[j];
            if (paidJ != want[j]) _vvBad("VV: a lock released other than its releasable");
            if (t.balanceOf(RECIPIENT) - rcp0[j] != paidJ) _vvBad("VV: the beneficiary was not paid exactly");
            if (vlt0[j] - t.balanceOf(address(vault)) != paidJ) _vvBad("VV: the vault lost other than the release");
            if (caller != RECIPIENT && caller != address(vault) && t.balanceOf(caller) != clr0[j]) {
                _vvBad("VV: the caller was paid");
            }
            if (_devAccounting(j) != acc0[j]) _vvBad("VV: a release booked fee accounting");
        }
    }

    /// @notice VV: time at vesting scale (1 day to 7 days, blocks at Arc's ~0.5 s), so a run reaches both schedules:
    ///         L0's daily tranches and L4's single unlock 7 days after the launch. As `actWarp`, with a longer range.
    function actDevWarp(uint256 secs) internal action(false) {
        secs = bound(secs, 1 days, 7 days);
        vm.warp(vm.getBlockTimestamp() + secs);
        vm.roll(vm.getBlockNumber() + secs * 2);
    }

    function _devAccounting(uint256 j) internal view returns (bytes32) {
        LL memory l = ls[devLaunch[j]];
        return keccak256(abi.encode(IArgusV6Token(l.token).totalAccruedRaw(), ArgusV6Escrow(l.escrow).receipts()));
    }

    // ================================================================ the fuzz entry points (the targeted selectors)
    function swap(uint256 i, uint256 shape, uint256 amt, uint256 actor) external {
        actSwap(i, shape, amt, actor);
    }

    function swapAgain(uint256 i, uint256 shape, uint256 amt, uint256 actor) external {
        actSwap(i, shape, amt, actor);
    }

    function crank(uint256 i, uint256 which) external {
        actCrank(i, which);
    }

    function roll(uint256 blocks) external {
        actRoll(blocks);
    }

    function warp(uint256 secs) external {
        actWarp(secs);
    }

    function claimDividends(uint256 i, uint256 actor) external {
        actDividends(i, actor);
    }

    function claimCreator(uint256 i, uint256 leg) external {
        actCreator(i, leg);
    }

    function identity(uint256 kind, uint256 recipient) external {
        actIdentity(kind, recipient);
    }

    function routerOp(uint256 op, uint256 token, uint256 leg) external {
        actRouter(op, token, leg);
    }

    function pushTreasury(uint256 i) external {
        actPushTreasury(i);
    }

    function ctoApply(uint256 i, uint256 actor) external {
        actCtoApply(i, actor);
    }

    function ctoApprove(uint256 i, uint256 app) external {
        actCtoApprove(i, app);
    }

    function ctoReject(uint256 i, uint256 app) external {
        actCtoReject(i, app);
    }

    function ctoExpire(uint256 i, uint256 app) external {
        actCtoExpire(i, app);
    }

    function ctoWithdraw(uint256 actor) external {
        actCtoWithdraw(actor);
    }

    function blocklist(uint256 target, bool on) external {
        actBlocklist(target, on);
    }

    function oracle(bool broken) external {
        actOracle(broken);
    }

    function pause(bool on) external {
        actPause(on);
    }

    function tryLaunch() external {
        actTryLaunch();
    }

    function outsiderLiquidity(uint256 i) external {
        actOutsider(i);
    }

    function factoryPoke(uint256 kind, uint256 actor) external {
        actFactoryPoke(kind, actor);
    }

    function sandwich(uint256 i, uint256 amt, bool crankBetween) external {
        actSandwich(i, amt, crankBetween);
    }

    function basketOp(bool mint, uint256 amt, uint256 actor) external {
        actBasket(mint, amt, actor);
    }

    function zapBuy(uint256 amt, uint256 actor) external {
        actZapBuy(amt, actor);
    }

    function zapSell(uint256 amt, uint256 actor, bool toUsdc) external {
        actZapSell(amt, actor, toUsdc);
    }

    function devRelease(uint256 k, uint256 mode, address caller) external {
        actDevRelease(k, mode, caller);
    }

    function devReleaseAgain(uint256 k, uint256 mode, address caller) external {
        actDevRelease(k, mode, caller);
    }

    function devWarp(uint256 secs) external {
        actDevWarp(secs);
    }

    /// @notice The 28 fuzz entry points above, for the fixture's `targetSelector` (nothing else here is fuzzed).
    function selectors() external pure returns (bytes4[] memory s) {
        s = new bytes4[](28);
        (s[0], s[1], s[2], s[3]) = (this.swap.selector, this.swapAgain.selector, this.crank.selector, this.roll.selector);
        (s[4], s[5], s[6], s[7]) =
            (this.warp.selector, this.claimDividends.selector, this.claimCreator.selector, this.identity.selector);
        (s[8], s[9], s[10], s[11]) =
            (this.routerOp.selector, this.pushTreasury.selector, this.ctoApply.selector, this.ctoApprove.selector);
        (s[12], s[13], s[14], s[15]) =
            (this.ctoReject.selector, this.ctoExpire.selector, this.ctoWithdraw.selector, this.blocklist.selector);
        (s[16], s[17], s[18], s[19]) =
            (this.oracle.selector, this.pause.selector, this.tryLaunch.selector, this.outsiderLiquidity.selector);
        (s[20], s[21], s[22]) = (this.factoryPoke.selector, this.sandwich.selector, this.basketOp.selector);
        (s[23], s[24], s[25]) = (this.devRelease.selector, this.devReleaseAgain.selector, this.devWarp.selector);
        (s[26], s[27]) = (this.zapBuy.selector, this.zapSell.selector); // 10-08 backlog item 2
    }
}

interface CheckpointHook {
    function checkpoint() external view returns (int24 openTick, int24 refTick, uint256 tickBlock, uint256 launchBlock);
}

interface IDecimals {
    function decimals() external view returns (uint8);
}
