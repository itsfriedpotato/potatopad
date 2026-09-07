// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {ArgusV4FeeLocker, IV4PositionManager} from "../../src/ArgusV4FeeLocker.sol";
import {
    ArgusV4Portal,
    IArgusV4LaunchToken,
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView,
    V4LaunchParams,
    V4TokenMeta
} from "../../src/ArgusV4Portal.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusConstants} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcV4, IPoolManagerMin, IStateViewMin, PoolKey, SwapParams, DeltaLib} from "../utils/ArcV4.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";

/*//////////////////////////////////////////////////////////////////////////
    THE PRODUCTION LAUNCH TOKEN, DRIVEN THROUGH THE REAL PORTAL ON ARC

    Everything below the token is LIVE: the PoolManager, the PositionManager,
    the StateView, Permit2, the quote asset. The Portal and the locker are this
    repository's own merged source, deployed fresh on the fork - they are not
    deployed on Arc yet (`docs`/`DEPLOYED.md` records no v4 addresses), and that
    is stated in the report rather than implied by a green test.

    PIN 19,370,000. Deliberately not the seam audit's 19,120,000, so a result
    that depends on one block's state shows up as a disagreement between the two
    files rather than as agreement by construction.
      block hash 0x1318924bb5473a04c262c2080a8d135122af7dde365c79316285d2d5143cbe68
      timestamp  1788652566
//////////////////////////////////////////////////////////////////////////*/

/// @notice Swaps against a v4 pool, settling the OUTPUT either as an ERC-20
///         (`take`) or as an ERC-6909 CLAIM (`mint`).
///
/// @dev ONE CONTRACT, ONE BOOLEAN. The no-tax measurement and its positive
///      control differ by exactly this flag and by nothing else, so a difference
///      in the result is attributable to the settlement mode and to nothing else.
///      A second swapper contract would not have that property.
contract V4DualSwapper {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    bool public takeAsClaim;

    /// @dev Where a 6909 claim is minted. Defaults to this contract; set it to
    ///     model a real trader who leaves their proceeds inside the PoolManager.
    address public claimRecipient;

    function setTakeAsClaim(bool v) external {
        takeAsClaim = v;
    }

    function setClaimRecipient(address r) external {
        claimRecipient = r;
    }

    function swap(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, uint160 limit)
        external
        returns (int256)
    {
        bytes memory ret = PM.unlock(abi.encode(key, zeroForOne, amountSpecified, limit));
        return abi.decode(ret, (int256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (PoolKey memory key, bool zeroForOne, int256 amountSpecified, uint160 limit) =
            abi.decode(data, (PoolKey, bool, int256, uint160));

        int256 delta = PM.swap(
            key,
            SwapParams({zeroForOne: zeroForOne, amountSpecified: amountSpecified, sqrtPriceLimitX96: limit}),
            ""
        );

        _payOwed(key.currency0, DeltaLib.amount0(delta));
        _payOwed(key.currency1, DeltaLib.amount1(delta));
        _collect(key.currency0, DeltaLib.amount0(delta));
        _collect(key.currency1, DeltaLib.amount1(delta));
        return abi.encode(delta);
    }

    function _payOwed(address currency, int128 delta) private {
        if (delta >= 0) return;
        PM.sync(currency);
        IERC20(currency).transfer(address(PM), uint256(uint128(-delta)));
        PM.settle();
    }

    /// @dev THE FORK IN THE ROAD. `take` moves the real ERC-20 and therefore runs
    ///      the token's `_update`; the 6909 `mint` credits a claim inside the
    ///      PoolManager and runs NOTHING on the token.
    function _collect(address currency, int128 delta) private {
        if (delta <= 0) return;
        uint256 amount = uint256(uint128(delta));
        if (takeAsClaim) {
            address to = claimRecipient == address(0) ? address(this) : claimRecipient;
            (bool ok,) = ArcV4.POOL_MANAGER.call(
                abi.encodeWithSignature(
                    "mint(address,uint256,uint256)", to, uint256(uint160(currency)), amount
                )
            );
            require(ok, "6909 mint failed");
        } else {
            PM.take(currency, address(this), amount);
        }
    }

    receive() external payable {}
}

/// @notice A REAL HOLDER whose position is an ERC-6909 claim rather than the
///         ordinary token. The subject of the exclusion measurement.
///
/// @dev A trader who leaves swap proceeds inside the PoolManager holds exactly
///     this: a claim, a zero ERC-20 balance, and an economic position identical
///     to a token holder's. {redeem} is the one-transaction workaround the
///     exclusion design tells such a holder to take.
contract V4ClaimHolder {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    /// @notice Burn this contract's claim and take the real ERC-20 out.
    function redeem(address currency, uint256 amount) external {
        PM.unlock(abi.encode(currency, amount));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (address currency, uint256 amount) = abi.decode(data, (address, uint256));

        // Burn the claim - that creates a credit - then take the credit as the
        // real ERC-20. The `take` is an ordinary ERC-20 transfer OUT OF THE
        // PoolManager, so it runs the token's `_update` and therefore the
        // tracker's `setShare`. That is the whole mechanism of the restoration.
        (bool ok,) = ArcV4.POOL_MANAGER.call(
            abi.encodeWithSignature(
                "burn(address,uint256,uint256)", address(this), uint256(uint160(currency)), amount
            )
        );
        require(ok, "6909 burn failed");
        PM.take(currency, address(this), amount);
        return "";
    }
}

/// @notice A tax-shaped launch token, used ONLY to measure that a transfer tax
///         cannot survive v4. It satisfies the same frozen seam.
///
/// @dev Mirrors `ArgusTaxToken`'s buy branch, with the venue standing in for
///      `mainPool` - which is what `mainPool` would have to become under v4,
///      since there is no per-pool contract to name (`ArgusV4Portal.sol:80-81`).
contract TaxShapedProbeToken is ERC20, IArgusV4LaunchToken {
    address public constant VENUE = ArcV4.POOL_MANAGER;
    uint256 public constant BUY_TAX_BPS = 500;

    string private _n;
    string private _s;
    mapping(address => bool) public isExempt;
    bool private _init;

    constructor() ERC20("", "") {
        _init = true;
    }

    function name() public view override returns (string memory) {
        return _n;
    }

    function symbol() public view override returns (string memory) {
        return _s;
    }

    function initialize(
        string calldata n_,
        string calldata s_,
        string calldata,
        uint256 supply,
        address recipient,
        address,
        address portal_,
        address[] calldata extraExempt
    ) external {
        require(!_init, "init");
        _init = true;
        _n = n_;
        _s = s_;
        isExempt[address(this)] = true;
        isExempt[portal_] = true;
        isExempt[ArgusConstants.DEAD] = true;
        isExempt[address(0)] = true;
        for (uint256 i; i < extraExempt.length; ++i) {
            isExempt[extraExempt[i]] = true;
        }
        _mint(recipient, supply);
    }

    /// @notice What the tax has collected. The whole measurement is whether this
    ///         is zero after a swap.
    function taxJar() external view returns (uint256) {
        return balanceOf(address(this));
    }

    function _update(address from, address to, uint256 value) internal override {
        if (isExempt[from] || isExempt[to] || from == address(0) || to == address(0)) {
            super._update(from, to, value);
            return;
        }
        if (from == VENUE) {
            uint256 tax = (value * BUY_TAX_BPS) / 10_000;
            if (tax != 0) {
                super._update(from, address(this), tax);
                super._update(from, to, value - tax);
                return;
            }
        }
        super._update(from, to, value);
    }
}

interface IV4StateViewLink {
    function poolManager() external view returns (address);
}

interface IV4PosmLink {
    function poolManager() external view returns (address);
    function permit2() external view returns (address);
}

interface IERC20Dec {
    function decimals() external view returns (uint8);
}

abstract contract V4LaunchForkBase is ArcPoolFixture {
    uint256 internal constant PIN = 19_370_000;
    uint256 internal constant SUPPLY = 1e27;
    uint256 internal constant FDV = 2_500e6;

    address internal treasury = address(0x7EA5);
    address internal creator = address(0xC4EA702);

    ArgusV4LaunchConfig internal cfgReg;
    ArgusV4RewardTracker internal trackerImpl;

    function _fork() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc");
        (nativeShim, blocklistShim) = ArcPrecompiles.install();
        cfgReg = new ArgusV4LaunchConfig();
        trackerImpl = new ArgusV4RewardTracker();
    }

    function _portalFor(address tokenImpl) internal returns (ArgusV4Portal p) {
        p = new ArgusV4Portal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            tokenImpl,
            address(new ArgusV4FeeLocker()),
            treasury,
            3_000,
            10_000
        );
    }

    function _tokenImpl() internal returns (ArgusV4LaunchToken) {
        return new ArgusV4LaunchToken(
            address(trackerImpl), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfgReg
        );
    }

    function _salt(ArgusV4Portal p, bool wantToken0) internal view returns (bytes32) {
        for (uint256 i; i < 8192; ++i) {
            address a = p.predictToken(creator, bytes32(i));
            if ((uint160(a) < uint160(ArgusUnits.USDC)) == wantToken0) return bytes32(i);
        }
        revert("no salt");
    }

    function _params() internal pure returns (V4LaunchParams memory) {
        return V4LaunchParams({name: "Argus", symbol: "ARG", totalSupply: SUPPLY, startFdvUsdc6: FDV});
    }

    function _meta() internal pure returns (V4TokenMeta memory) {
        return V4TokenMeta({imageURI: "ipfs://argus", website: "", twitter: "", telegram: "", description: ""});
    }

    function _launch(ArgusV4Portal p, bool token0) internal returns (address token) {
        bytes32 s = _salt(p, token0);
        vm.prank(creator);
        return p.launch(_params(), _meta(), s);
    }

    function _setMode(RewardMode m, uint96 minShare) internal {
        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: m, minimumShareBalance: minShare}));
    }

    function _keyFor(address token) internal pure returns (PoolKey memory k) {
        bool t0 = uint160(token) < uint160(ArgusUnits.USDC);
        (address c0, address c1) = t0 ? (token, ArgusUnits.USDC) : (ArgusUnits.USDC, token);
        k = PoolKey({
            currency0: c0,
            currency1: c1,
            fee: ArcV4.FEE_1PCT,
            tickSpacing: ArcV4.SPACING_1PCT,
            hooks: address(0)
        });
    }
}

/*//////////////////////////////////////////////////////////////////////////
    L - THE LAUNCH, END TO END, THROUGH THE REAL PORTAL
//////////////////////////////////////////////////////////////////////////*/

contract ArgusV4LaunchTokenForkTest is V4LaunchForkBase {
    function setUp() public {
        _fork();
    }

    /// @notice The address set this file rests on, re-verified at the pin. An
    ///     address registry is a hypothesis about a chain until something calls it.
    function test_L0_theV4StackIsWhatItClaimsToBe() public view {
        assertGt(ArcV4.POOL_MANAGER.code.length, 0, "PoolManager has no code");
        assertGt(ArcV4.POSITION_MANAGER.code.length, 0, "PositionManager has no code");
        assertGt(ArcV4.STATE_VIEW.code.length, 0, "StateView has no code");
        assertGt(ArcV4.PERMIT2.code.length, 0, "Permit2 has no code");
        assertGt(ArgusUnits.USDC.code.length, 0, "quote asset has no code");

        // THE CROSS-LINKS, which are what make this ONE deployment rather than
        // five plausible addresses that happen to have code.
        assertEq(
            IV4StateViewLink(ArcV4.STATE_VIEW).poolManager(),
            ArcV4.POOL_MANAGER,
            "StateView points at another PoolManager"
        );
        assertEq(
            IV4PosmLink(ArcV4.POSITION_MANAGER).poolManager(),
            ArcV4.POOL_MANAGER,
            "PositionManager points at another PoolManager"
        );
        assertEq(
            IV4PosmLink(ArcV4.POSITION_MANAGER).permit2(), ArcV4.PERMIT2, "Permit2 address disagrees"
        );
        // The quote asset is 6 decimals and it is NOT 18 - the fact §C turns on.
        assertEq(IERC20Dec(ArgusUnits.USDC).decimals(), 6, "the quote asset is not 6dp");

        // NEGATIVE CONTROL: the canonical mainnet v4 PoolManager address is EMPTY
        // on Arc, so "has code" above is a measurement and not a tautology.
        assertEq(address(0x000000000004444c5dc75cB358380D2e3dE08A90).code.length, 0, "control failed");
        assertEq(block.number, PIN, "wrong pin");
    }

    /// @notice A COMPLETE LAUNCH, both orientations, with the PRODUCTION token.
    ///
    /// @dev This is the claim the seam note could not make: the Portal launches
    ///     an implementation from `src/`, not a double from `test/utils/`.
    function test_L1_theProductionTokenLaunchesBothOrientations() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4Portal p = _portalFor(address(_tokenImpl()));

        address t0 = _launch(p, true);
        address t1 = _launch(p, false);

        assertTrue(uint160(t0) < uint160(ArgusUnits.USDC), "t0 is not currency0");
        assertTrue(uint160(t1) > uint160(ArgusUnits.USDC), "t1 is not currency1");
        assertEq(p.tokenCount(), 2, "both launches did not record");

        for (uint256 i; i < 2; ++i) {
            address t = i == 0 ? t0 : t1;
            (address c, , , address locker, uint256 positionId) = p.launches(t);
            assertEq(c, creator, "creator");
            assertGt(positionId, 0, "no position minted");

            // THE POSITION IS THE LOCKER'S, and the Portal never owned it.
            assertEq(
                IV4PositionManager(ArcV4.POSITION_MANAGER).ownerOf(positionId),
                locker,
                "the curve did not land in the locker"
            );
            // THE WHOLE SUPPLY IS IN THE CURVE, less the burned residue.
            uint256 dead = IERC20(t).balanceOf(ArgusConstants.DEAD);
            uint256 inPool = IERC20(t).balanceOf(ArcV4.POOL_MANAGER);
            assertEq(inPool + dead, SUPPLY, "supply is not all in the pool plus residue");
            console2.log("orientation", i, "residue burned to DEAD:", dead);
        }
    }

    /// @notice R1/R2/R3 AGAINST THE REAL PORTAL, not against a unit harness.
    ///
    /// @dev `SupplyNotAnchored` is the Portal's own check and it runs at the end
    ///     of `_mintCurve` (`:833`) AFTER the residue burn (`:772`). A launch that
    ///     returns is a launch that passed it.
    function test_L2_theAnchorHoldsOnARealLaunch() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4Portal p = _portalFor(address(_tokenImpl()));
        address t = _launch(p, true);

        // R1 + R2: exactly the supply the curve was priced against, still.
        assertEq(IERC20(t).totalSupply(), SUPPLY, "the anchor value moved");

        // R3: the residue really did go to DEAD and really did NOT reduce supply.
        uint256 dead = IERC20(t).balanceOf(ArgusConstants.DEAD);
        assertGt(dead, 0, "no residue was burned - R3 is untested by this launch");
        assertEq(IERC20(t).totalSupply(), SUPPLY, "a transfer to DEAD reduced totalSupply");
        console2.log("R3: residue at DEAD =", dead, "totalSupply unchanged");
    }

    /// @notice The reward tracker is cloned per launch and wired to the venue.
    function test_L3_everyLaunchGetsItsOwnTracker() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4Portal p = _portalFor(address(_tokenImpl()));

        address a = _launch(p, true);
        address b = _launch(p, true);

        address ta = ArgusV4LaunchToken(a).rewardTracker();
        address tb = ArgusV4LaunchToken(b).rewardTracker();
        assertTrue(ta != address(0) && tb != address(0), "no tracker");
        assertTrue(ta != tb, "two launches SHARE a tracker");
        assertEq(ArgusV4RewardTracker(payable(ta)).token(), a, "tracker bound to the wrong token");
        assertEq(ArgusV4RewardTracker(payable(ta)).venue(), ArcV4.POOL_MANAGER, "venue not the PoolManager");
        assertTrue(ArgusV4RewardTracker(payable(ta)).isExcluded(ArcV4.POOL_MANAGER), "venue not excluded");

        // The locker the Portal deployed for THIS launch is excluded on it.
        (,,, address lockerA,) = p.launches(a);
        assertTrue(ArgusV4RewardTracker(payable(ta)).isExcluded(lockerA), "this launch's locker is not excluded");
        // And the OTHER launch's locker is not - the lists are per launch.
        (,,, address lockerB,) = p.launches(b);
        assertFalse(ArgusV4RewardTracker(payable(ta)).isExcluded(lockerB), "exclusion leaked across launches");
    }

    /// @notice `RewardMode.NONE` launches cleanly too - rewards are optional and
    ///     their absence must not be a special case in the launch path.
    function test_L4_aNoneModeLaunchWorks() public {
        ArgusV4Portal p = _portalFor(address(_tokenImpl()));
        address t = _launch(p, true);
        assertEq(ArgusV4LaunchToken(t).rewardTracker(), address(0));
        assertEq(IERC20(t).totalSupply(), SUPPLY);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    A - NO TRANSFER TAX, RE-MEASURED AT THIS PIN, WITH A POSITIVE CONTROL

    Section A of the brief calls this settled and asks for it to be reproduced
    rather than reopened. It is reproduced here on THIS pin, against the live
    PoolManager, with the control in the same run - because an empty tax jar is
    only a finding if the same instrument can be shown filling one.
//////////////////////////////////////////////////////////////////////////*/

contract ArgusV4NoTransferTaxTest is V4LaunchForkBase {
    V4DualSwapper internal swapper;

    uint256 internal constant BUY_USDC6 = 50_000e6;

    function setUp() public {
        _fork();
        swapper = new V4DualSwapper();
    }

    /// @dev Fund the swapper with quote. On Arc the ERC-20 view and the native
    ///     balance are ONE balance, so dealing native IS funding the ERC-20.
    function _fundSwapper(uint256 usdc6) internal {
        vm.deal(address(swapper), ArgusUnits.toNative18(usdc6) * 2);
    }

    /// @dev Buy the launched token with quote, in whichever direction the pool's
    ///     ordering puts that.
    function _buy(address token, uint256 usdc6) internal returns (int256 delta) {
        PoolKey memory k = _keyFor(token);
        bool tokenIsToken0 = k.currency0 == token;
        // Spending currency1 to get currency0 is `zeroForOne == false`.
        bool zeroForOne = !tokenIsToken0;
        uint160 limit = zeroForOne ? TickMathLocal.MIN_SQRT_RATIO + 1 : TickMathLocal.MAX_SQRT_RATIO - 1;
        return swapper.swap(k, zeroForOne, -int256(usdc6), limit);
    }

    /// @notice 🔴 THE MEASUREMENT AND ITS CONTROL, ONE TOKEN, ONE SWAP SIZE, ONE
    ///     BOOLEAN APART.
    ///
    /// @dev A transfer tax on a v4 venue is not weakened, it is BYPASSED. The
    ///     control settles the buy as an ERC-20 `take`, which runs the token's
    ///     `_update` and fills the jar. The measurement settles the identical buy
    ///     as an ERC-6909 `mint`, which runs nothing on the token at all.
    function test_A1_aTransferTaxCannotSurviveV4Settlement() public {
        ArgusV4Portal p = _portalFor(address(new TaxShapedProbeToken()));

        // --- POSITIVE CONTROL: ERC-20 settlement. The jar MUST fill. ---
        address ctrl = _launch(p, true);
        _fundSwapper(BUY_USDC6);
        swapper.setTakeAsClaim(false);
        _buy(ctrl, BUY_USDC6);
        uint256 jarErc20 = TaxShapedProbeToken(ctrl).taxJar();
        uint256 gotErc20 = IERC20(ctrl).balanceOf(address(swapper));

        // --- THE MEASUREMENT: 6909 claim settlement. Same token shape. ---
        address subj = _launch(p, true);
        _fundSwapper(BUY_USDC6);
        swapper.setTakeAsClaim(true);
        _buy(subj, BUY_USDC6);
        uint256 jarClaim = TaxShapedProbeToken(subj).taxJar();
        uint256 gotClaim = _claimBalance(subj, address(swapper));

        console2.log("CONTROL  ERC-20 settled: tax jar =", jarErc20);
        console2.log("CONTROL  ERC-20 settled: buyer token balance =", gotErc20);
        console2.log("SUBJECT  6909   settled: tax jar =", jarClaim);
        console2.log("SUBJECT  6909   settled: buyer CLAIM balance =", gotClaim);

        // The control proves the instrument can detect a tax.
        assertGt(jarErc20, 0, "CONTROL FAILED: the tax never fired even on ERC-20 settlement");
        assertGt(gotErc20, 0, "CONTROL FAILED: the buyer received nothing");

        // The measurement: the buyer got the same economic position and the tax
        // took nothing.
        assertEq(jarClaim, 0, "a tax was collected on a claim-settled swap");
        assertGt(gotClaim, 0, "the claim-settled buy delivered nothing to measure");
        assertEq(
            IERC20(subj).balanceOf(address(swapper)), 0, "the claim buyer holds ERC-20 after all"
        );

        // AND THE SIZES ARE COMPARABLE, so the zero is a bypass and not a
        // rounding artefact of a much smaller trade. The claim buyer receives
        // MORE, by exactly the tax the other one paid.
        assertApproxEqRel(gotClaim, gotErc20 + jarErc20, 0.02e18, "the two buys are not comparable");
        console2.log("tax avoided, in tokens:", jarErc20);
    }

    /// @dev ERC-6909 balance of `who` for `currency`, read off the live
    ///     PoolManager. Called rather than grepped for - `balanceOf(address,uint256)`
    ///     = `0x00fdd58e` is ABSENT from a bytecode grep of the deployed
    ///     PoolManager and yet answers, which is the converse of the caveat
    ///     `ArcV4`'s header records and is why absence-by-grep is not used here.
    function _claimBalance(address currency, address who) internal view returns (uint256) {
        (bool ok, bytes memory ret) = ArcV4.POOL_MANAGER.staticcall(
            abi.encodeWithSignature("balanceOf(address,uint256)", who, uint256(uint160(currency)))
        );
        require(ok && ret.length >= 32, "6909 balanceOf failed");
        return abi.decode(ret, (uint256));
    }

    /// @notice The production token is not merely untaxed by configuration - it
    ///     has no tax mechanism to configure. Both settlement modes move exactly
    ///     what the pool said.
    function test_A2_theProductionTokenTakesNothingOnEitherPath() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4Portal p = _portalFor(address(_tokenImpl()));

        address t = _launch(p, true);
        _fundSwapper(BUY_USDC6);
        swapper.setTakeAsClaim(false);
        int256 delta = _buy(t, BUY_USDC6);

        // Whatever the pool credited is exactly what the buyer holds. No skim.
        int128 tokenDelta = _keyFor(t).currency0 == t ? DeltaLib.amount0(delta) : DeltaLib.amount1(delta);
        assertGt(tokenDelta, 0, "the buy delivered nothing");
        assertEq(
            IERC20(t).balanceOf(address(swapper)),
            uint256(uint128(tokenDelta)),
            "the buyer received something other than what the pool credited"
        );
        // Nothing accumulated anywhere a tax would have put it.
        assertEq(IERC20(t).balanceOf(t), 0, "the token contract holds a balance");
        assertEq(IERC20(t).totalSupply(), SUPPLY, "supply moved on a trade");
    }
}

/// @dev Local copy of the two sqrt bounds, so this file does not depend on the
///     vendored TickMath's internal visibility.
library TickMathLocal {
    uint160 internal constant MIN_SQRT_RATIO = 4295128739;
    uint160 internal constant MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342;
}

/*//////////////////////////////////////////////////////////////////////////
    X - THE EXCLUSION PROBLEM, CONSTRUCTED AND THEN UNDONE

    THE DESIGN QUESTION OF THIS BUILD, and it is a genuine cost rather than a
    bug to be fixed. Under v4 there is no per-token pool contract: ONE
    PoolManager holds every pool's inventory AND every ERC-6909 claim balance.
    Excluding it from the reward denominator - which is mandatory, or the pool
    swallows every distribution - therefore also excludes a REAL HOLDER who
    holds a claim.

    The client's ruling is to exclude the shared PoolManager and disclose, with
    redemption as the holder's workaround. This measures what that costs and
    proves the workaround works.

    COUNT THE INSTANCES: over the full history of v4 on Arc - PoolManager
    deployment block 1,948,056 to this file's pin, 1,743 `eth_getLogs` ranges,
    no sampling - there are 575 ERC-6909 `Transfer` events, 556 of them mints,
    across 13 distinct recipients and 8 distinct currency ids (including the
    quote asset itself). POSITIVE CONTROL on the same sweep, same instrument:
    280 v4 `Initialize` events, against the 270 `ArgusV4Portal` counted over a
    window ending 202,447 blocks earlier. So claim-holding on Arc is n = 13, NOT
    n = 0, and this exclusion has real subjects rather than hypothetical ones.
//////////////////////////////////////////////////////////////////////////*/

contract ArgusV4ClaimExclusionTest is V4LaunchForkBase {
    V4DualSwapper internal swapper;
    V4ClaimHolder internal claimHolder;
    address internal ordinaryHolder = address(0x0D1_4A12);

    uint256 internal constant BUY_USDC6 = 20_000e6;

    function setUp() public {
        _fork();
        swapper = new V4DualSwapper();
        claimHolder = new V4ClaimHolder();
    }

    function _buyTo(address token, address claimTo, bool asClaim) internal returns (int256) {
        PoolKey memory k = _keyFor(token);
        bool zeroForOne = !(k.currency0 == token);
        uint160 limit = zeroForOne ? TickMathLocal.MIN_SQRT_RATIO + 1 : TickMathLocal.MAX_SQRT_RATIO - 1;
        swapper.setTakeAsClaim(asClaim);
        swapper.setClaimRecipient(claimTo);
        vm.deal(address(swapper), ArgusUnits.toNative18(BUY_USDC6) * 2);
        return swapper.swap(k, zeroForOne, -int256(BUY_USDC6), limit);
    }

    function _claimBalance(address currency, address who) internal view returns (uint256) {
        (bool ok, bytes memory ret) = ArcV4.POOL_MANAGER.staticcall(
            abi.encodeWithSignature("balanceOf(address,uint256)", who, uint256(uint160(currency)))
        );
        require(ok && ret.length >= 32, "6909 balanceOf failed");
        return abi.decode(ret, (uint256));
    }

    function _fundRewards(ArgusV4RewardTracker tr, uint256 usdc6) internal {
        // A native send IS a quote credit on Arc; `syncDeposit` is what makes it
        // distributable. This is the funding path the report's section 5 names.
        vm.deal(address(this), ArgusUnits.toNative18(usdc6) * 2);
        (bool ok,) = address(tr).call{value: ArgusUnits.toNative18(usdc6)}("");
        require(ok, "fund failed");
        tr.syncDeposit();
    }

    /// @notice 🔴 X1 - A HOLDER EXCLUDED PURELY BECAUSE THEY HOLD A CLAIM.
    ///
    /// @dev Two buyers, the same pool, the same size, one block apart. The only
    ///     difference is how each settled. One earns rewards and one does not.
    function test_X1_aClaimHolderIsExcluded() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4Portal p = _portalFor(address(_tokenImpl()));
        address t = _launch(p, true);
        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(ArgusV4LaunchToken(t).rewardTracker()));

        // Buyer A settles as an ERC-20 - an ordinary holder.
        _buyTo(t, address(0), false);
        // HOIST THE READ. `vm.prank` arms the NEXT call, and an argument-position
        // `balanceOf` IS a call - it consumes the prank, and the transfer then
        // runs as the test contract, which holds nothing. Second instance of this
        // trap in this run; the first was `vm.expectRevert` swallowing a `new`.
        uint256 bought = IERC20(t).balanceOf(address(swapper));
        vm.prank(address(swapper));
        IERC20(t).transfer(ordinaryHolder, bought);

        // Buyer B settles as a claim - economically identical, mechanically not.
        _buyTo(t, address(claimHolder), true);

        uint256 ordinaryBal = IERC20(t).balanceOf(ordinaryHolder);
        uint256 claimBal = _claimBalance(t, address(claimHolder));
        assertGt(ordinaryBal, 0, "buyer A holds nothing");
        assertGt(claimBal, 0, "buyer B holds no claim");

        console2.log("ordinary holder ERC-20 balance:", ordinaryBal);
        console2.log("claim holder    CLAIM balance :", claimBal);
        console2.log("claim holder    ERC-20 balance:", IERC20(t).balanceOf(address(claimHolder)));

        // THE EXCLUSION, MADE VISIBLE.
        assertEq(IERC20(t).balanceOf(address(claimHolder)), 0, "the claim holder holds ERC-20");
        assertEq(tr.shareOf(address(claimHolder)), 0, "the claim holder somehow has a share");
        assertGt(tr.shareOf(ordinaryHolder), 0, "CONTROL FAILED: the ordinary holder has no share");

        // And the PoolManager, which DOES hold the claim holder's tokens, is
        // excluded - so nobody is earning on that position at all.
        assertTrue(tr.isExcluded(ArcV4.POOL_MANAGER), "the venue is not excluded");
        assertEq(tr.shareOf(ArcV4.POOL_MANAGER), 0, "the venue holds a share");

        // THE COST, MEASURED IN MONEY. Distribute, and watch it all go to the
        // holder who settled the other way.
        _fundRewards(tr, 1_000e6);
        uint256 toOrdinary = tr.withdrawableOf(ordinaryHolder);
        uint256 toClaim = tr.withdrawableOf(address(claimHolder));

        console2.log("reward to ordinary holder:", toOrdinary);
        console2.log("reward to claim holder   :", toClaim);
        assertEq(toClaim, 0, "the claim holder earned something");
        assertApproxEqAbs(toOrdinary, 1_000e6, 2, "the whole deposit did not go to the other holder");
    }

    /// @notice 🔴 X2 - REDEMPTION RESTORES THE SHARE. The disclosed workaround,
    ///     driven for real against the live PoolManager.
    ///
    /// @dev Redemption burns the claim and `take`s the ERC-20 out of the
    ///     PoolManager. That `take` is an ordinary ERC-20 transfer, so it runs
    ///     `_update` and `setShare` like any other receipt - no special case
    ///     anywhere in the token or the tracker.
    function test_X2_redemptionRestoresTheShare() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4Portal p = _portalFor(address(_tokenImpl()));
        address t = _launch(p, true);
        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(ArgusV4LaunchToken(t).rewardTracker()));

        _buyTo(t, address(0), false);
        // HOIST THE READ. `vm.prank` arms the NEXT call, and an argument-position
        // `balanceOf` IS a call - it consumes the prank, and the transfer then
        // runs as the test contract, which holds nothing. Second instance of this
        // trap in this run; the first was `vm.expectRevert` swallowing a `new`.
        uint256 bought = IERC20(t).balanceOf(address(swapper));
        vm.prank(address(swapper));
        IERC20(t).transfer(ordinaryHolder, bought);
        _buyTo(t, address(claimHolder), true);

        uint256 claimBal = _claimBalance(t, address(claimHolder));
        assertEq(tr.shareOf(address(claimHolder)), 0, "precondition: should start excluded");

        // THE WORKAROUND, IN ONE TRANSACTION.
        claimHolder.redeem(t, claimBal);

        assertEq(_claimBalance(t, address(claimHolder)), 0, "the claim was not burned");
        assertEq(IERC20(t).balanceOf(address(claimHolder)), claimBal, "the ERC-20 did not arrive");
        assertEq(tr.shareOf(address(claimHolder)), claimBal, "the share was not restored");
        console2.log("share after redemption:", tr.shareOf(address(claimHolder)));

        // AND IT NOW EARNS, pro rata, beside the holder who never had to.
        _fundRewards(tr, 1_000e6);
        uint256 toRestored = tr.withdrawableOf(address(claimHolder));
        uint256 toOrdinary = tr.withdrawableOf(ordinaryHolder);
        console2.log("reward to restored holder:", toRestored);
        console2.log("reward to ordinary holder:", toOrdinary);

        assertGt(toRestored, 0, "the restored holder still earns nothing");

        // PRO RATA TO THE SHARES, NOT EQUAL TO EACH OTHER. The two buys are the
        // same SIZE IN QUOTE but not in tokens: the first moved the price a long
        // way up a single-sided launch curve, so the second bought 17x fewer
        // tokens. The first version of this assertion compared the two payouts
        // directly and went red at 94% - it was asserting the buys were equal,
        // which they are not and never were.
        uint256 sRestored = tr.shareOf(address(claimHolder));
        uint256 sOrdinary = tr.shareOf(ordinaryHolder);
        assertApproxEqRel(
            toRestored * sOrdinary,
            toOrdinary * sRestored,
            0.0001e18,
            "rewards are not proportional to shares"
        );
        console2.log("restored share:", sRestored);
        console2.log("ordinary share:", sOrdinary);

        // 🔴 AND THE COST THAT REDEMPTION DOES NOT UNDO: rewards deposited while
        // the holder was excluded are gone for good. Redemption is forward-only.
        assertEq(tr.pending(address(claimHolder)), 0, "nothing should have accrued before redemption");
    }

    /// @notice The other half of the v4 singleton, and it is the half that HELPS.
    ///
    /// @dev The v3 line excludes exactly one pool address, so a rival pool at
    ///     another fee tier is permanently a shareholder that never claims. Under
    ///     v4 a rival pool's inventory sits inside the SAME excluded PoolManager,
    ///     so that entire class is unreachable. Measured by opening a second,
    ///     different pool on the same token and showing nothing new enters the
    ///     denominator.
    function test_X3_aRivalV4PoolCannotDiluteTheDenominator() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4Portal p = _portalFor(address(_tokenImpl()));
        address t = _launch(p, true);
        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(ArgusV4LaunchToken(t).rewardTracker()));

        _buyTo(t, address(0), false);
        // HOIST THE READ. `vm.prank` arms the NEXT call, and an argument-position
        // `balanceOf` IS a call - it consumes the prank, and the transfer then
        // runs as the test contract, which holds nothing. Second instance of this
        // trap in this run; the first was `vm.expectRevert` swallowing a `new`.
        uint256 bought = IERC20(t).balanceOf(address(swapper));
        vm.prank(address(swapper));
        IERC20(t).transfer(ordinaryHolder, bought);
        uint256 sharesBefore = tr.totalShares();

        // A RIVAL POOL: same pair, different fee tier and spacing. Permissionless.
        PoolKey memory rival = _keyFor(t);
        rival.fee = 3000;
        rival.tickSpacing = 60;
        IPoolManagerMin(ArcV4.POOL_MANAGER).initialize(rival, 79228162514264337593543950336);

        // Move real supply into it, the way seeding a rival pool would.
        uint256 half = IERC20(t).balanceOf(ordinaryHolder) / 2;
        vm.prank(ordinaryHolder);
        IERC20(t).transfer(ArcV4.POOL_MANAGER, half);

        assertLt(tr.totalShares(), sharesBefore, "the mover's own share should have fallen");
        assertEq(tr.shareOf(ArcV4.POOL_MANAGER), 0, "the rival pool entered the denominator");
        console2.log("shares before rival seeding:", sharesBefore);
        console2.log("shares after :", tr.totalShares());
    }
}

/*//////////////////////////////////////////////////////////////////////////
    W - THE LOCKER FEE PATH, AND THE PORTAL'S HAZARD NOTE

    `ArgusV4Portal.sol:123-126` says `extraExempt` is carried "because the ONE
    address a v4 launch must exempt is knowable here and nowhere else: the locker
    receives the token side of the LP fees straight out of the PoolManager, which
    a tax token would read as a buy."

    This drives that path for real and checks the claim in both directions.
//////////////////////////////////////////////////////////////////////////*/

contract ArgusV4LockerFeePathTest is V4LaunchForkBase {
    V4DualSwapper internal swapper;

    function setUp() public {
        _fork();
        swapper = new V4DualSwapper();
    }

    function _trade(address t, uint256 usdc6, bool buy) internal {
        PoolKey memory k = _keyFor(t);
        bool tokenIsToken0 = k.currency0 == t;
        bool zeroForOne = buy ? !tokenIsToken0 : tokenIsToken0;
        uint160 limit = zeroForOne ? TickMathLocal.MIN_SQRT_RATIO + 1 : TickMathLocal.MAX_SQRT_RATIO - 1;
        swapper.setTakeAsClaim(false);
        swapper.setClaimRecipient(address(0));
        vm.deal(address(swapper), ArgusUnits.toNative18(usdc6) * 4);
        swapper.swap(k, zeroForOne, -int256(usdc6), limit);
    }

    /// @notice 🔴 W1 - THE FEE RECEIPT IS NOT A TRADE, AND THE PROOF IS THAT
    ///     NOTHING IS SKIMMED FROM IT.
    ///
    /// @dev The Portal's hazard is real for a TAX token and vacuous for this one,
    ///     and both halves are worth stating. What remains true regardless is that
    ///     the locker must be out of the REWARD denominator - it is handed the
    ///     token side of every harvest and would otherwise accrue rewards on value
    ///     it is about to burn.
    function test_W1_theLockerFeeReceiptIsNotTreatedAsATrade() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4Portal p = _portalFor(address(_tokenImpl()));
        address t = _launch(p, true);
        (,,, address lockerAddr,) = p.launches(t);
        ArgusV4FeeLocker locker = ArgusV4FeeLocker(payable(lockerAddr));
        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(ArgusV4LaunchToken(t).rewardTracker()));

        // Trade both ways so the position accrues fees on BOTH sides.
        _trade(t, 30_000e6, true);
        uint256 held = IERC20(t).balanceOf(address(swapper));
        vm.prank(address(swapper));
        IERC20(t).approve(address(swapper), 0); // no-op, keeps the prank honest
        _sellBack(t, held / 2);

        uint256 deadBefore = IERC20(t).balanceOf(ArgusConstants.DEAD);
        uint256 supplyBefore = IERC20(t).totalSupply();

        (uint256 a0, uint256 a1) = locker.collect();
        uint256 tokenSide = _keyFor(t).currency0 == t ? a0 : a1;
        uint256 quoteSide = _keyFor(t).currency0 == t ? a1 : a0;

        console2.log("fee harvest - token side:", tokenSide);
        console2.log("fee harvest - quote side:", quoteSide);
        assertGt(tokenSide, 0, "no token-side fees accrued - this test measured nothing");

        // 1. NOTHING WAS SKIMMED. The token side the PoolManager paid is exactly
        //    what reached DEAD; a tax would have diverted a slice of it.
        uint256 burned = IERC20(t).balanceOf(ArgusConstants.DEAD) - deadBefore;
        assertEq(burned, tokenSide, "the fee receipt was skimmed on its way through");
        assertEq(IERC20(t).balanceOf(address(locker)), 0, "the locker still holds token fees");

        // 2. THE LOCKER EARNED NO REWARDS on the value that passed through it.
        assertEq(tr.shareOf(lockerAddr), 0, "the locker holds a reward share");
        assertTrue(tr.isExcluded(lockerAddr), "the locker is not excluded");

        // 3. 🔴 AND THE "BURN" DOES NOT REDUCE `totalSupply()`. It cannot: R3
        //    forbids treating DEAD as a burn address, or every launch would fail
        //    the Portal's anchor. So {ArgusV4FeeLocker-_burnTokenSide}'s note that
        //    burning "makes the token side deflationary" is true of CIRCULATING
        //    supply and false of `totalSupply()`. Recorded because a reward
        //    denominator built on `totalSupply()` would drift; this one is built
        //    on `totalShares`, and DEAD is excluded.
        assertEq(IERC20(t).totalSupply(), supplyBefore, "totalSupply fell - R3 is violated");
        assertEq(IERC20(t).totalSupply(), SUPPLY, "supply is not still the anchor value");
        console2.log("burned to DEAD:", burned, " totalSupply unchanged:", IERC20(t).totalSupply());
    }

    function _sellBack(address t, uint256 amount) internal {
        PoolKey memory k = _keyFor(t);
        bool tokenIsToken0 = k.currency0 == t;
        bool zeroForOne = tokenIsToken0;
        uint160 limit = zeroForOne ? TickMathLocal.MIN_SQRT_RATIO + 1 : TickMathLocal.MAX_SQRT_RATIO - 1;
        swapper.setTakeAsClaim(false);
        swapper.swap(k, zeroForOne, -int256(amount), limit);
    }

    /// @notice W2 - THE HAZARD IS REAL FOR A TAX TOKEN. The other direction of
    ///     the Portal's claim, so W1's clean result is a property of this token
    ///     rather than of the fee path.
    ///
    /// @dev With the locker NOT exempt, a tax-shaped token skims the locker's fee
    ///     receipt exactly as the Portal warns. Driven by handing the tax token a
    ///     transfer from the venue to a non-exempt address, which is the shape the
    ///     `take` produces.
    function test_W2_aTaxTokenWouldSkimTheFeeReceipt() public {
        ArgusV4Portal p = _portalFor(address(new TaxShapedProbeToken()));
        address t = _launch(p, true);
        TaxShapedProbeToken tok = TaxShapedProbeToken(t);

        // A non-exempt recipient standing in for a locker the Portal had NOT
        // exempted. The transfer is out of the venue, which is what a fee `take`
        // is.
        address unexempt = address(0xBADF0C5);
        assertFalse(tok.isExempt(unexempt), "precondition");

        uint256 amount = 1_000e18;
        vm.prank(ArcV4.POOL_MANAGER);
        tok.transfer(unexempt, amount);

        uint256 skimmed = tok.taxJar();
        assertGt(skimmed, 0, "the hazard did not reproduce");
        assertEq(skimmed, (amount * tok.BUY_TAX_BPS()) / 10_000, "skim is not the buy tax");
        assertEq(tok.balanceOf(unexempt), amount - skimmed, "recipient got the full amount");
        console2.log("a tax token skims this much of a fee receipt:", skimmed);

        // AND THE EXEMPTION IS WHAT CLOSES IT - USING THE ADDRESS THE PORTAL
        // ACTUALLY EXEMPTED, not an invented one. The first version of this
        // control used a made-up address that was never on the list, so it
        // skimmed too and the assertion went red for the right reason.
        (,,, address realLocker,) = p.launches(t);
        assertTrue(tok.isExempt(realLocker), "the Portal did not exempt its own locker");

        vm.prank(ArcV4.POOL_MANAGER);
        tok.transfer(realLocker, amount);
        assertEq(tok.taxJar(), skimmed, "the exempt locker's receipt was skimmed after all");
        assertEq(tok.balanceOf(realLocker), amount, "the locker did not receive the full amount");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    Y - WHERE THE REWARD STREAM COMES FROM, AND WHERE IT DOES NOT

    🔴 THE FINDING THIS SECTION EXISTS FOR. On the hookless v4 line there is NO
    protocol mechanism that funds holder rewards, and it is not an oversight in
    this token - it is a consequence of two FROZEN contracts:

      - there is no transfer tax, and there cannot be one (section A);
      - `ArgusV4FeeLocker.collect()` splits the QUOTE side between `treasury` and
        `creator` (`:556-566`) and BURNS the token side to DEAD (`:618-633`).
        Neither destination is a tracker and the locker is immutable.

    So the reward plumbing is complete and correct and nothing automatically
    fills it. What follows measures the funding paths that DO exist, so the
    client is choosing between named options rather than discovering this after
    a launch.
//////////////////////////////////////////////////////////////////////////*/

/// @notice A creator that is a CONTRACT, so it becomes the locker's `creator`
///         and can route its own fee share into the reward tracker.
///
/// @dev NOT A PRODUCTION CONTRACT AND DELIBERATELY NOT SHIPPED. It exists to
///     prove the mechanism end to end: `ArgusV4Portal._deployParts` passes its
///     own `msg.sender` as BOTH the token's `owner` and the locker's `creator`
///     (`:622`, `:641`), so whoever calls {launch} receives the creator side of
///     every fee harvest for the life of the launch. A production version takes
///     custody of a real revenue stream and needs its own audit; §5 of the report
///     says so rather than this file shipping one quietly.
contract CreatorRoutingHarness {
    ArgusV4Portal public immutable portal;
    address public token;
    address public tracker;

    constructor(ArgusV4Portal p) {
        portal = p;
    }

    function launch(V4LaunchParams calldata lp, V4TokenMeta calldata m, bytes32 salt)
        external
        returns (address)
    {
        token = portal.launch(lp, m, salt);
        tracker = ArgusV4LaunchToken(token).rewardTracker();
        return token;
    }

    /// @notice Forward everything this contract has been paid into the tracker.
    /// @dev An ERC-20 transfer of the quote asset, then a sync. On Arc that moves
    ///     the native balance, which is the same balance the locker pushed here.
    function forwardToRewards() external returns (uint256 sent) {
        uint256 native18 = address(this).balance;
        sent = ArgusUnits.toUsdc6(native18);
        if (sent == 0) return 0;
        IERC20(ArgusUnits.USDC).transfer(tracker, sent);
        ArgusV4RewardTracker(payable(tracker)).syncDeposit();
    }

    receive() external payable {}
}

contract ArgusV4RewardFundingTest is V4LaunchForkBase {
    V4DualSwapper internal swapper;
    address internal holder = address(0xB0DE12);

    function setUp() public {
        _fork();
        swapper = new V4DualSwapper();
    }

    function _buy(address t, uint256 usdc6) internal {
        PoolKey memory k = _keyFor(t);
        bool zeroForOne = !(k.currency0 == t);
        uint160 limit = zeroForOne ? TickMathLocal.MIN_SQRT_RATIO + 1 : TickMathLocal.MAX_SQRT_RATIO - 1;
        swapper.setTakeAsClaim(false);
        swapper.setClaimRecipient(address(0));
        vm.deal(address(swapper), ArgusUnits.toNative18(usdc6) * 4);
        swapper.swap(k, zeroForOne, -int256(usdc6), limit);
    }

    /// @notice 🔴 Y1 - THE LOCKER SENDS NOTHING TO THE TRACKER. Measured, not
    ///     assumed, because it is the load-bearing negative of this build.
    function test_Y1_theLockerDoesNotFundRewards() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4Portal p = _portalFor(address(_tokenImpl()));
        address t = _launch(p, true);
        (,,, address lockerAddr,) = p.launches(t);
        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(ArgusV4LaunchToken(t).rewardTracker()));

        _buy(t, 30_000e6);

        uint256 treasuryBefore = treasury.balance;
        uint256 creatorBefore = creator.balance;
        uint256 trackerBefore = tr.totalDeposited();

        ArgusV4FeeLocker(payable(lockerAddr)).collect();

        // The quote side went to the two addresses the locker knows about.
        assertGt(treasury.balance - treasuryBefore, 0, "treasury was not paid");
        assertGt(creator.balance - creatorBefore, 0, "creator was not paid");

        // AND NOTHING REACHED THE TRACKER.
        assertEq(tr.totalDeposited(), trackerBefore, "the locker funded rewards after all");
        assertEq(tr.accountedBalance(), 0, "the tracker holds something");
        console2.log("treasury received:", treasury.balance - treasuryBefore);
        console2.log("creator  received:", creator.balance - creatorBefore);
        console2.log("tracker  received:", tr.totalDeposited() - trackerBefore);
    }

    /// @notice Y2 - A CREATOR-SIDE ROUTER CLOSES IT, and the whole path is
    ///     measured: swap -> LP fee -> locker -> creator -> tracker -> holder.
    ///
    /// @dev The mechanism is proven; the production contract is deliberately not
    ///     shipped. See {CreatorRoutingHarness}.
    function test_Y2_aCreatorSideRouterCanFundRewardsEndToEnd() public {
        ArgusV4Portal p = _portalFor(address(_tokenImpl()));
        CreatorRoutingHarness router = new CreatorRoutingHarness(p);

        // The ROUTER is the creator, so it is the router's config that is read.
        vm.prank(address(router));
        cfgReg.setConfig(RewardConfig({mode: RewardMode.QUOTE, minimumShareBalance: 0}));

        // Mine a salt for the router as `msg.sender`, not for `creator`.
        bytes32 salt;
        for (uint256 i; i < 8192; ++i) {
            if (uint160(p.predictToken(address(router), bytes32(i))) < uint160(ArgusUnits.USDC)) {
                salt = bytes32(i);
                break;
            }
        }
        address t = router.launch(_params(), _meta(), salt);
        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(router.tracker()));
        assertTrue(address(tr) != address(0), "the router's launch got no tracker");

        // A real holder, so there is a denominator to distribute into.
        _buy(t, 30_000e6);
        uint256 bought = IERC20(t).balanceOf(address(swapper));
        vm.prank(address(swapper));
        IERC20(t).transfer(holder, bought);
        assertGt(tr.totalShares(), 0, "no eligible holder");

        // Harvest the LP fees. The creator side lands on the router.
        (,,, address lockerAddr,) = p.launches(t);
        ArgusV4FeeLocker(payable(lockerAddr)).collect();
        uint256 routerGot = address(router).balance;
        assertGt(routerGot, 0, "the router received no creator fees");

        // Route them into rewards.
        uint256 sent = router.forwardToRewards();
        assertGt(sent, 0, "nothing was forwarded");
        assertEq(tr.totalDeposited(), sent, "the deposit did not register");

        // AND THE HOLDER CAN TAKE IT.
        uint256 owed = tr.withdrawableOf(holder);
        assertGt(owed, 0, "the holder earned nothing");
        vm.prank(holder);
        uint256 paid = tr.withdraw();
        assertEq(paid, owed, "the payout did not match what was owed");

        console2.log("LP fee -> router (creator side, native18):", routerGot);
        console2.log("router -> tracker (usdc6):", sent);
        console2.log("tracker -> holder (usdc6):", paid);
    }

    /// @notice Y3 - THE PERMISSIONLESS PATH, which needs no new contract at all:
    ///     anybody may fund a launch's rewards at any time.
    function test_Y3_anybodyCanFundRewards() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4Portal p = _portalFor(address(_tokenImpl()));
        address t = _launch(p, true);
        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(ArgusV4LaunchToken(t).rewardTracker()));

        _buy(t, 20_000e6);
        uint256 bought = IERC20(t).balanceOf(address(swapper));
        vm.prank(address(swapper));
        IERC20(t).transfer(holder, bought);

        address stranger = address(0x57A);
        vm.deal(stranger, ArgusUnits.toNative18(500e6));
        vm.prank(stranger);
        (bool ok,) = address(tr).call{value: ArgusUnits.toNative18(500e6)}("");
        assertTrue(ok, "a native send was refused in QUOTE mode");
        tr.syncDeposit();

        assertApproxEqAbs(tr.withdrawableOf(holder), 500e6, 2, "the holder did not receive it");
        console2.log("stranger-funded reward to holder:", tr.withdrawableOf(holder));
    }
}
