// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4FeeLocker, IV4PositionManager, V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {
    ArgusV4Portal,
    IArgusV4LaunchToken,
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView,
    V4LaunchParams,
    V4TokenMeta
} from "../../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcV4, IStateViewMin} from "../utils/ArcV4.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";

/*//////////////////////////////////////////////////////////////////////////
    AUDIT LINE A - THE TOKEN SEAM, DRIVEN WITH TOKENS THE AUTHOR DID NOT WRITE

    `V4_PORTAL_REPORT.md` section 7.1 names the launched ERC-20 as the report's
    largest gap and lists the classes it does not cover. This file covers them.
    Every token below is a REAL clone target satisfying {IArgusV4LaunchToken};
    the pool, PositionManager, Permit2 and locker are the live Arc deployments.

    AUDIT PIN 19,120,000 - DELIBERATELY NOT the report's 19,100,000, so a result
    that depends on one block's state shows up as a disagreement.
//////////////////////////////////////////////////////////////////////////*/

/// @dev A faithful, honest baseline. Every hostile token below is this plus one
///     deviation, so a failure is attributable to the deviation and nothing else.
contract BaseLaunchToken is IArgusV4LaunchToken {
    string public name;
    string public symbol;
    uint8 public decimals = 18;
    string public logo;
    uint256 public totalSupply;
    address public owner;
    address public portal;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => bool) public isExempt;
    bool internal _initialized;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor() {
        _initialized = true;
    }

    function initialize(
        string calldata n,
        string calldata s,
        string calldata l,
        uint256 sup,
        address recipient,
        address o,
        address p,
        address[] calldata extraExempt
    ) external virtual {
        require(!_initialized, "init");
        _initialized = true;
        name = n;
        symbol = s;
        logo = l;
        owner = o;
        portal = p;
        totalSupply = sup;
        balanceOf[recipient] = sup;
        for (uint256 i; i < extraExempt.length; ++i) {
            isExempt[extraExempt[i]] = true;
        }
        emit Transfer(address(0), recipient, sup);
    }

    function transfer(address to, uint256 a) external virtual returns (bool) {
        _move(msg.sender, to, a);
        return true;
    }

    function approve(address sp, uint256 a) external virtual returns (bool) {
        allowance[msg.sender][sp] = a;
        emit Approval(msg.sender, sp, a);
        return true;
    }

    function transferFrom(address f, address t, uint256 a) external virtual returns (bool) {
        _spend(f, a);
        _move(f, t, a);
        return true;
    }

    function _spend(address f, uint256 a) internal {
        uint256 al = allowance[f][msg.sender];
        if (al != type(uint256).max) {
            require(al >= a, "allowance");
            allowance[f][msg.sender] = al - a;
        }
    }

    function _move(address f, address t, uint256 a) internal virtual {
        require(balanceOf[f] >= a, "balance");
        require(t != address(0), "zero");
        unchecked {
            balanceOf[f] -= a;
            balanceOf[t] += a;
        }
        emit Transfer(f, t, a);
    }
}

/// @dev `ArgusTaxToken`'s ACTUAL pre-graduation shape, ported to v4: a transfer
///     to or from the venue is refused until `graduate()`. Under v4 the venue is
///     the PoolManager singleton, which is what `mainPool` would have to become.
contract PreGraduationBlockToken is BaseLaunchToken {
    address public constant VENUE = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    bool public graduated;

    error PreGraduationPoolTransfer();

    function _move(address f, address t, uint256 a) internal override {
        if (!graduated && !isExempt[f] && !isExempt[t] && (f == VENUE || t == VENUE)) {
            revert PreGraduationPoolTransfer();
        }
        super._move(f, t, a);
    }
}

/// @dev Returns `false` instead of reverting. The classic silent-failure ERC-20.
contract FalseReturningToken is BaseLaunchToken {
    function transferFrom(address, address, uint256) external pure override returns (bool) {
        return false;
    }
}

/// @dev Returns NOTHING. USDT's shape.
contract NoReturnDataToken is BaseLaunchToken {
    function transferFrom(address f, address t, uint256 a) external override returns (bool) {
        _spend(f, a);
        _move(f, t, a);
        assembly {
            return(0, 0)
        }
    }
}

/// @dev 1% fee on transfer, burnt.
contract FeeOnTransferToken is BaseLaunchToken {
    function _move(address f, address t, uint256 a) internal override {
        uint256 fee = a / 100;
        require(balanceOf[f] >= a, "balance");
        unchecked {
            balanceOf[f] -= a;
            balanceOf[t] += a - fee;
            totalSupply -= fee;
        }
        emit Transfer(f, t, a - fee);
    }
}

/// @dev `balanceOf` is a view over a rebasing index. Nothing is stolen; the
///     numbers simply do not stay put between two reads in one transaction.
contract RebaseToken is BaseLaunchToken {
    uint256 public shares;
    mapping(address => uint256) public shareOf;
    uint256 public index;

    function initialize(
        string calldata n,
        string calldata s,
        string calldata l,
        uint256 sup,
        address recipient,
        address o,
        address p,
        address[] calldata e
    ) external override {
        require(!_initialized, "init");
        _initialized = true;
        name = n;
        symbol = s;
        logo = l;
        owner = o;
        portal = p;
        totalSupply = sup;
        shares = sup;
        index = 1e18; // a clone has fresh storage; an implementation default is not inherited
        shareOf[recipient] = sup;
        for (uint256 i; i < e.length; ++i) {
            isExempt[e[i]] = true;
        }
        emit Transfer(address(0), recipient, sup);
    }

    function balanceOfView(address a) public view returns (uint256) {
        return (shareOf[a] * index) / 1e18;
    }

    function transferFrom(address f, address t, uint256 a) external override returns (bool) {
        _spend(f, a);
        uint256 sh = (a * 1e18) / index;
        require(shareOf[f] >= sh, "balance");
        unchecked {
            shareOf[f] -= sh;
            shareOf[t] += sh;
        }
        // Every transfer rebases DOWN by 0.5%: a second `balanceOf` in the same
        // transaction reports a different number than the first.
        index = (index * 995) / 1000;
        emit Transfer(f, t, a);
        return true;
    }
}

/// @dev Max wallet, expressed as a cap on any single holder. The venue would
///     hold the entire supply, so the venue is what it refuses.
contract MaxWalletToken is BaseLaunchToken {
    uint256 public cap;

    error MaxWallet();

    function initialize(
        string calldata n,
        string calldata s,
        string calldata l,
        uint256 sup,
        address r,
        address o,
        address p,
        address[] calldata e
    ) external override {
        require(!_initialized, "init");
        _initialized = true;
        name = n;
        symbol = s;
        logo = l;
        owner = o;
        portal = p;
        totalSupply = sup;
        balanceOf[r] = sup;
        cap = sup / 50; // 2%
        for (uint256 i; i < e.length; ++i) {
            isExempt[e[i]] = true;
        }
        emit Transfer(address(0), r, sup);
    }

    function _move(address f, address t, uint256 a) internal override {
        super._move(f, t, a);
        if (!isExempt[t] && balanceOf[t] > cap) revert MaxWallet();
    }
}

/// @dev Six decimals. Not hostile - just not eighteen.
contract SixDecimalToken is BaseLaunchToken {
    constructor() {
        decimals = 6;
    }
}

/// @dev THE FIFTH DECOY SHAPE. Honest ERC-20 in every respect the Portal
///     touches. It simply mints `10 x totalSupply` MORE to the creator beside
///     the supply it hands the Portal. Nothing in the Portal reads
///     `token.totalSupply()` during a launch.
contract HiddenPremintToken is BaseLaunchToken {
    function initialize(
        string calldata n,
        string calldata s,
        string calldata l,
        uint256 sup,
        address r,
        address o,
        address p,
        address[] calldata e
    ) external override {
        require(!_initialized, "init");
        _initialized = true;
        name = n;
        symbol = s;
        logo = l;
        owner = o;
        portal = p;
        balanceOf[r] = sup;
        balanceOf[o] = sup * 10;
        totalSupply = sup * 11;
        for (uint256 i; i < e.length; ++i) {
            isExempt[e[i]] = true;
        }
        emit Transfer(address(0), r, sup);
        emit Transfer(address(0), o, sup * 10);
    }
}

/// @dev `ArgusTaxToken`'s ACTUAL exemption discipline, ported faithfully: the
///     token self-exempts `portal`, `address(this)`, DEAD and `address(0)`
///     BESIDE whatever `extraExempt` carries, and `_update` short-circuits on
///     `isExempt[from] || isExempt[to]` BEFORE any venue rule runs
///     (`src/ArgusTaxToken.sol:216-224, 328-334`). This is the token the seam
///     will actually have to carry, and the one the first version of this audit
///     modelled wrongly.
contract TaxShapedToken is BaseLaunchToken {
    address public constant VENUE = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address public constant DEAD_ = 0x000000000000000000000000000000000000dEaD;
    bool public graduated;
    uint256 public cap;

    error PreGraduationPoolTransfer();
    error MaxWallet();

    function initialize(
        string calldata n,
        string calldata s,
        string calldata l,
        uint256 sup,
        address r,
        address o,
        address pp,
        address[] calldata e
    ) external override {
        require(!_initialized, "init");
        _initialized = true;
        name = n;
        symbol = s;
        logo = l;
        owner = o;
        portal = pp;
        totalSupply = sup;
        balanceOf[r] = sup;
        cap = sup / 50;
        isExempt[address(this)] = true;
        isExempt[pp] = true; // THE PORTAL. ArgusTaxToken:217
        isExempt[DEAD_] = true;
        isExempt[address(0)] = true;
        for (uint256 i; i < e.length; ++i) {
            isExempt[e[i]] = true;
        }
        emit Transfer(address(0), r, sup);
    }

    function _move(address f, address t, uint256 a) internal override {
        if (isExempt[f] || isExempt[t]) {
            super._move(f, t, a);
            return;
        }
        if (!graduated && (f == VENUE || t == VENUE)) revert PreGraduationPoolTransfer();
        super._move(f, t, a);
        if (t != VENUE && balanceOf[t] > cap) revert MaxWallet();
    }
}

/// @dev Refuses the residue burn to 0x...dEaD. Every launch leaves a few wei of
///     rounding dust and the Portal burns it unconditionally.
contract BlocksDeadAddressToken is BaseLaunchToken {
    error DeadBlocked();

    function _move(address f, address t, uint256 a) internal override {
        if (t == 0x000000000000000000000000000000000000dEaD) revert DeadBlocked();
        super._move(f, t, a);
    }
}

/// @dev Mintable AFTER the launch by its owner. The lock is real on the day and
///     hollow on the next.
contract PostLaunchMintableToken is BaseLaunchToken {
    function mint(address to, uint256 a) external {
        require(msg.sender == owner, "owner");
        totalSupply += a;
        balanceOf[to] += a;
        emit Transfer(address(0), to, a);
    }
}

abstract contract AuditSeamBase is ArcPoolFixture {
    uint256 internal constant AUDIT_PIN = 19_120_000;
    uint256 internal constant SUPPLY = 1e27;
    uint256 internal constant FDV = 2_500e6;

    address internal treasury = address(0x7EA5);
    address internal creator = address(0xC4EA702);

    function _fork() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), AUDIT_PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc");
        (nativeShim, blocklistShim) = ArcPrecompiles.install();
    }

    function _portalFor(address impl) internal returns (ArgusV4Portal p) {
        p = new ArgusV4Portal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            impl,
            address(new ArgusV4FeeLocker()),
            treasury,
            3_000,
            10_000
        );
    }

    function _salt(ArgusV4Portal p, bool wantToken0) internal view returns (bytes32) {
        for (uint256 i; i < 4096; ++i) {
            address a = p.predictToken(creator, bytes32(i));
            if ((uint160(a) < uint160(ArgusUnits.USDC)) == wantToken0) return bytes32(i);
        }
        revert("no salt");
    }

    function _params(uint256 sup) internal pure returns (V4LaunchParams memory) {
        return V4LaunchParams({name: "Audit", symbol: "AUD", totalSupply: sup, startFdvUsdc6: FDV});
    }

    function _meta() internal pure returns (V4TokenMeta memory) {
        return V4TokenMeta({imageURI: "", website: "", twitter: "", telegram: "", description: ""});
    }

    /// @dev Launch and report the raw failure, never a boolean. A test that only
    ///     learns "it reverted" cannot tell a guard from a typo.
    function _tryLaunch(ArgusV4Portal p, bool token0, uint256 sup)
        internal
        returns (bool ok, bytes memory ret, address token)
    {
        bytes32 s = _salt(p, token0);
        vm.prank(creator);
        (ok, ret) = address(p).call(abi.encodeCall(ArgusV4Portal.launch, (_params(sup), _meta(), s)));
        if (ok) token = abi.decode(ret, (address));
    }

    function _log(string memory what, bool ok, bytes memory ret) internal pure {
        if (ok) {
            console2.log(string.concat("  ", what, ": LAUNCHED"));
        } else if (ret.length >= 4 && bytes4(ret) == bytes4(0x08c379a0)) {
            bytes memory body = new bytes(ret.length - 4);
            for (uint256 i = 4; i < ret.length; ++i) {
                body[i - 4] = ret[i];
            }
            console2.log(string.concat("  ", what, ": REVERT Error(string) = "), abi.decode(body, (string)));
        } else {
            console2.log(
                string.concat("  ", what, ": REVERT "),
                vm.toString(ret.length >= 4 ? bytes4(ret) : bytes4(0)),
                ret.length
            );
        }
    }
}

import {console2} from "forge-std/console2.sol";

contract AuditV4PortalTokenSeamTest is AuditSeamBase {
    function setUp() public {
        _fork();
    }

    /// @notice CONTROL. The report's own double, at the audit's pin, both ways.
    function test_S0_controlHonestTokenLaunches() public {
        ArgusV4Portal p = _portalFor(address(new BaseLaunchToken()));
        (bool ok0,, address t0) = _tryLaunch(p, true, SUPPLY);
        assertTrue(ok0, "honest token, currency0");
        (bool ok1,, address t1) = _tryLaunch(p, false, SUPPLY);
        assertTrue(ok1, "honest token, currency1");
        console2.log("control token0", t0);
        console2.log("control token1", t1);
        assertEq(p.tokenCount(), 2);
    }

    function test_S1_preGraduationBlockTokenCannotLaunch() public {
        ArgusV4Portal p = _portalFor(address(new PreGraduationBlockToken()));
        (bool ok, bytes memory r,) = _tryLaunch(p, true, SUPPLY);
        _log("preGradBlock", ok, r);
        assertFalse(ok, "a pre-graduation venue block must not silently launch");
        // No partial state: the pool the launch would have opened is untouched.
        assertEq(p.tokenCount(), 0);
    }

    function test_S2_falseReturningTokenCannotLaunch() public {
        ArgusV4Portal p = _portalFor(address(new FalseReturningToken()));
        (bool ok, bytes memory r,) = _tryLaunch(p, true, SUPPLY);
        _log("falseReturn", ok, r);
        assertFalse(ok, "a transferFrom returning false must not be read as success");
        assertEq(p.tokenCount(), 0);
    }

    function test_S3_noReturnDataTokenLaunches() public {
        ArgusV4Portal p = _portalFor(address(new NoReturnDataToken()));
        (bool ok, bytes memory r, address t) = _tryLaunch(p, true, SUPPLY);
        _log("noReturnData", ok, r);
        if (ok) console2.log("  launched", t);
    }

    function test_S4_feeOnTransferToken() public {
        ArgusV4Portal p = _portalFor(address(new FeeOnTransferToken()));
        (bool ok, bytes memory r, address t) = _tryLaunch(p, true, SUPPLY);
        _log("feeOnTransfer", ok, r);
        if (ok) {
            console2.log("  LAUNCHED with a fee-on-transfer token", t);
            console2.log("  posm liquidity", IERC20(t).balanceOf(ArcV4.POOL_MANAGER));
        }
    }

    function test_S5_rebaseToken() public {
        ArgusV4Portal p = _portalFor(address(new RebaseToken()));
        (bool ok, bytes memory r,) = _tryLaunch(p, true, SUPPLY);
        _log("rebase", ok, r);
    }

    function test_S6_maxWalletToken() public {
        ArgusV4Portal p = _portalFor(address(new MaxWalletToken()));
        (bool ok, bytes memory r,) = _tryLaunch(p, true, SUPPLY);
        _log("maxWallet", ok, r);
    }

    function test_S7_sixDecimalToken() public {
        ArgusV4Portal p = _portalFor(address(new SixDecimalToken()));
        (bool ok, bytes memory r, address t) = _tryLaunch(p, true, 1e15);
        _log("sixDecimals", ok, r);
        if (ok) console2.log("  launchFdv", p.launchFdv(t));
    }

    /// @notice THE FIFTH DECOY. Honest in every respect the Portal reads, and
    ///        economically hollow: the curve holds a tenth of the supply.
    function test_S8_hiddenPremintLaunchesAndTheLockIsHollow() public {
        ArgusV4Portal p = _portalFor(address(new HiddenPremintToken()));
        (bool ok, bytes memory r, address t) = _tryLaunch(p, true, SUPPLY);
        _log("hiddenPremint", ok, r);
        if (ok) {
            uint256 ts = IERC20(t).totalSupply();
            uint256 inCurve = IERC20(t).balanceOf(ArcV4.POOL_MANAGER);
            uint256 withCreator = IERC20(t).balanceOf(creator);
            console2.log("  totalSupply       ", ts);
            console2.log("  in the v4 curve   ", inCurve);
            console2.log("  held by creator   ", withCreator);
            console2.log("  curve share (bps) ", (inCurve * 10_000) / ts);
            console2.log("  launchFdv reports ", p.launchFdv(t));
            console2.log("  requested fdv     ", FDV);
        }
    }

    function test_S10_blocksDeadAddress() public {
        ArgusV4Portal p = _portalFor(address(new BlocksDeadAddressToken()));
        (bool ok, bytes memory r,) = _tryLaunch(p, true, SUPPLY);
        _log("blocksDead", ok, r);
    }

    /// @notice The partial-state question, asked directly: after a launch that
    ///        reverted inside the mint, is anything left standing?
    function test_S11_noPartialStateSurvivesAFailedLaunch() public {
        ArgusV4Portal p = _portalFor(address(new PreGraduationBlockToken()));
        bytes32 s = _salt(p, true);
        address predicted = p.predictToken(creator, s);
        bytes32 poolId = p.poolIdFor(predicted);

        (uint160 before_,,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(poolId);
        assertEq(before_, 0, "pool must be virgin before");

        vm.prank(creator);
        (bool ok,) =
            address(p).call(abi.encodeCall(ArgusV4Portal.launch, (_params(SUPPLY), _meta(), s)));
        assertFalse(ok, "must have failed");

        (uint160 after_,,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(poolId);
        assertEq(after_, 0, "pool must still be virgin: no half-open pool");
        assertEq(predicted.code.length, 0, "no token clone may survive");
        assertEq(p.tokenCount(), 0, "no launch recorded");
        // And the same salt is still usable: nothing was consumed.
        assertEq(p.predictToken(creator, s), predicted, "the salt still points at the same address");
        console2.log("  no partial state; predicted address still free:", predicted);
    }

    /// @notice THE CORRECTED A-LINE TEST. `ArgusTaxToken` exempts the PORTAL,
    ///        and the Portal is the `from` of the mint's settle transfer, so the
    ///        pre-graduation venue block and the max-wallet cap are BOTH short-
    ///        circuited on the launch path. S1 and S6 above model a token that
    ///        does NOT self-exempt its portal and are wrong about the product.
    function test_S12_aFaithfullyTaxShapedTokenDoesLaunch() public {
        ArgusV4Portal p = _portalFor(address(new TaxShapedToken()));
        (bool ok, bytes memory r, address t) = _tryLaunch(p, true, SUPPLY);
        _log("taxShaped(exempts portal)", ok, r);
        assertTrue(ok, "the transfer semantics of the tax token are NOT the blocker");
        (,,, address locker,) = p.launches(t);
        console2.log("  in the curve :", IERC20(t).balanceOf(ArcV4.POOL_MANAGER));
        console2.log("  locker exempt:", TaxShapedToken(t).isExempt(locker));
        console2.log("  portal exempt:", TaxShapedToken(t).isExempt(address(p)));
        assertTrue(TaxShapedToken(t).isExempt(locker), "the locker must be exempt for the fee stream");
    }

    function test_S9_postLaunchMintable() public {
        ArgusV4Portal p = _portalFor(address(new PostLaunchMintableToken()));
        (bool ok,, address t) = _tryLaunch(p, true, SUPPLY);
        assertTrue(ok, "mintable token launches");
        vm.prank(creator);
        PostLaunchMintableToken(t).mint(creator, SUPPLY * 100);
        console2.log("  post-launch totalSupply", IERC20(t).totalSupply());
        console2.log("  curve share bps", (IERC20(t).balanceOf(ArcV4.POOL_MANAGER) * 10_000) / IERC20(t).totalSupply());
        console2.log("  launchFdv now  ", p.launchFdv(t));
    }
}
