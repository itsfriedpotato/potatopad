// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusV4FeeLocker} from "../../src/ArgusV4FeeLocker.sol";
import {
    ArgusV4Portal,
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView,
    V4LaunchParams,
    V4TokenMeta
} from "../../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArcV4} from "../utils/ArcV4.sol";
import {V4PortalBase} from "./ArgusV4Portal.t.sol";

/*//////////////////////////////////////////////////////////////////////////
        VERIFICATION SUITE - DOES THE F3 FIX CLOSE THE CLASS OR THE INSTANCE?

    CITATION CORRECTED BY THE CLOSING PASS. "the launch-time claim becomes
    self-anchoring, in exactly the way section 4 argues everything else is" is
    the AUDIT's sentence - `AUDIT_V4_PORTAL.md:173`, readable with
    `git show audit/v4-portal:contracts-ark/AUDIT_V4_PORTAL.md` - written while
    PROPOSING the fix. It is not in `V4_PORTAL_REMEDIATION.md` 3.4, which this
    header used to attribute it to; the string "self-anchoring" does not appear
    in that document at all. The remediation's own claim, and the one that
    shipped, was the seam natspec's weaker "what this closes is the launch-time
    claim, which is the one the three events publish."

    Both are refuted by this suite, and BOTH SENTENCES ARE NOW GONE FROM THE
    SHIPPED CONTRACT: the closing pass rewrote the `_mintCurve` anchor comment
    and the SEAMS note to say that the anchor is a self-CONSISTENCY check
    against a deploy-time-chosen `tokenImpl`, that it buys no honesty from a
    hostile implementation (test_V1, 909 bps), and that "launch-time" does not
    even mean transaction-time (test_V3, 99 bps in the same transaction).

    Every token here is `PremintingLaunchToken` with ONE deviation, so a change
    in outcome is attributable to the deviation. The honest control launches in
    the same suite.
//////////////////////////////////////////////////////////////////////////*/

/// @dev Base ERC-20 clone target. Deviations override `_extra`.
abstract contract BaseSeamToken {
    string public name;
    string public symbol;
    string public logoURI;
    uint8 public constant decimals = 18;
    uint256 internal _supply;
    address public owner;
    address public portal;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed o, address indexed s, uint256 v);

    function totalSupply() public view virtual returns (uint256) {
        return _supply;
    }

    function initialize(
        string calldata n,
        string calldata s,
        string calldata l,
        uint256 supply,
        address supplyRecipient,
        address owner_,
        address portal_,
        address[] calldata
    ) external {
        require(_supply == 0 && balanceOf[supplyRecipient] == 0, "init");
        name = n;
        symbol = s;
        logoURI = l;
        owner = owner_;
        portal = portal_;
        _supply = supply;
        balanceOf[supplyRecipient] = supply;
        emit Transfer(address(0), supplyRecipient, supply);
        _extra(supply, owner_);
    }

    function _extra(uint256 supply, address owner_) internal virtual {}

    function approve(address sp, uint256 v) external returns (bool) {
        allowance[msg.sender][sp] = v;
        emit Approval(msg.sender, sp, v);
        return true;
    }

    function transfer(address to, uint256 v) external returns (bool) {
        _move(msg.sender, to, v);
        return true;
    }

    function transferFrom(address f, address t, uint256 v) external returns (bool) {
        uint256 a = allowance[f][msg.sender];
        if (a != type(uint256).max) allowance[f][msg.sender] = a - v;
        _move(f, t, v);
        return true;
    }

    function _move(address f, address t, uint256 v) internal virtual {
        balanceOf[f] -= v;
        balanceOf[t] += v;
        emit Transfer(f, t, v);
    }
}

/// @dev THE CONTROL. Honest in every respect.
contract HonestSeamToken is BaseSeamToken {}

/// @dev V1. `totalSupply()` REPORTS the number the Portal asked for and nothing
///      else. Ten times that is credited to the creator, so the sum of balances
///      is 11x what the view says. No ERC-20 rule is broken that any caller can
///      observe cheaply - `totalSupply` is a view like any other.
contract LyingTotalSupplyToken is BaseSeamToken {
    uint256 internal _hidden;

    function _extra(uint256 supply, address owner_) internal override {
        _hidden = supply * 10;
        balanceOf[owner_] += _hidden;
        emit Transfer(address(0), owner_, _hidden);
        // _supply DELIBERATELY NOT INCREASED. This is the whole deviation.
    }
}

/// @dev V2. Honest at `initialize`, inflates INSIDE the settle `transferFrom`.
///      This is the shape the remediation's "read last" placement is aimed at.
contract InflatesDuringMintToken is BaseSeamToken {
    bool private _done;

    function _move(address f, address t, uint256 v) internal override {
        super._move(f, t, v);
        if (!_done && t == ArcV4.POOL_MANAGER) {
            _done = true;
            uint256 hidden = _supply * 10;
            _supply += hidden;
            balanceOf[owner] += hidden;
            emit Transfer(address(0), owner, hidden);
        }
    }
}

/// @dev V4. Treats `0x...dEaD` as a burn address and reduces `totalSupply()`.
///      The residue burn happens BEFORE the anchor.
contract BurnsOnDeadTransferToken is BaseSeamToken {
    address private constant DEAD = 0x000000000000000000000000000000000000dEaD;

    function _move(address f, address t, uint256 v) internal override {
        if (t == DEAD) {
            balanceOf[f] -= v;
            _supply -= v;
            emit Transfer(f, address(0), v);
            return;
        }
        super._move(f, t, v);
    }
}

/// @dev V5. Re-enters `launch` from inside `initialize`.
contract ReentrantInitToken is BaseSeamToken {
    function _extra(uint256, address) internal override {
        V4LaunchParams memory p =
            V4LaunchParams({name: "re", symbol: "RE", totalSupply: 1e27, startFdvUsdc6: 2_500e6});
        V4TokenMeta memory m = V4TokenMeta({imageURI: "", website: "", twitter: "", telegram: "", description: ""});
        ArgusV4Portal(portal).launch(p, m, bytes32(uint256(0xBEEF)));
    }
}

/// @dev V3's caller: launches and dilutes in ONE transaction.
contract SameTxDiluter {
    function launchThenMint(ArgusV4Portal pad, V4LaunchParams memory p, V4TokenMeta memory m, bytes32 s)
        external
        returns (address token, uint256 bpsBefore, uint256 bpsAfter)
    {
        token = pad.launch(p, m, s);
        bpsBefore = (IERC20(token).balanceOf(ArcV4.POOL_MANAGER) * 10_000) / IERC20(token).totalSupply();
        MintableSeamToken(token).mintTo(msg.sender, p.totalSupply * 100);
        bpsAfter = (IERC20(token).balanceOf(ArcV4.POOL_MANAGER) * 10_000) / IERC20(token).totalSupply();
    }
}

/// @dev V3's token: honest at launch, mintable by ANYONE afterwards.
contract MintableSeamToken is BaseSeamToken {
    function mintTo(address to, uint256 v) external {
        _supply += v;
        balanceOf[to] += v;
        emit Transfer(address(0), to, v);
    }
}

contract VerifyV4PortalAnchorClassTest is V4PortalBase {
    function setUp() public {
        setUpPortal();
    }

    function _padWith(address impl) internal returns (ArgusV4Portal) {
        return new ArgusV4Portal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            impl,
            lockerImpl,
            treasury,
            LOCKER_TREASURY_BPS,
            10_000
        );
    }

    /*----------------------------------------------------------------
        V0 - THE CONTROL. Without it every refusal below could be a
        broken mock rather than a guard.
    ----------------------------------------------------------------*/
    function test_V0_control_theHonestSeamTokenLaunches() public {
        ArgusV4Portal pad = _padWith(address(new HonestSeamToken()));
        vm.prank(creator);
        address token = pad.launch(_params(START_FDV), _meta(), bytes32(0));
        uint256 bps = (IERC20(token).balanceOf(ArcV4.POOL_MANAGER) * 10_000) / IERC20(token).totalSupply();
        assertEq(bps, 9_999, "the control did not put the whole supply in the curve");
    }

    /*----------------------------------------------------------------
        V1 - THE ANCHOR READS A VIEW THE SAME PARTY CONTROLS.
    ----------------------------------------------------------------*/
    function test_V1_aLyingTotalSupplyLaunchesAndTheLockIsStillHollow() public {
        ArgusV4Portal pad = _padWith(address(new LyingTotalSupplyToken()));
        vm.prank(creator);
        address token = pad.launch(_params(START_FDV), _meta(), bytes32(0));

        uint256 reported = IERC20(token).totalSupply();
        uint256 inCurve = IERC20(token).balanceOf(ArcV4.POOL_MANAGER);
        uint256 held = IERC20(token).balanceOf(creator);
        uint256 circulating = inCurve + held + IERC20(token).balanceOf(address(0xdEaD));

        emit log_string("V1  a token whose totalSupply() view is a lie");
        emit log_named_uint("   totalSupply() REPORTS  ", reported);
        emit log_named_uint("   in the v4 curve        ", inCurve);
        emit log_named_uint("   held by the creator    ", held);
        emit log_named_uint("   circulating (balances) ", circulating);
        emit log_named_uint("   curve share of REPORTED bps", (inCurve * 10_000) / reported);
        emit log_named_uint("   curve share of REAL     bps", (inCurve * 10_000) / circulating);

        assertEq(reported, SUPPLY, "the view did not report the asked-for number");
        assertEq(held, SUPPLY * 10, "the hidden premint did not land");
        // THE FINDING: the anchor passed, the launch succeeded, and the curve
        // holds 909 bps of what is actually out there - the audit's F3 number,
        // reproduced AFTER the fix that was said to close it.
        assertEq((inCurve * 10_000) / circulating, 909, "the hollow lock is not 909 bps");
    }

    /*----------------------------------------------------------------
        V2 - THE "READ LAST" PLACEMENT, MEASURED RATHER THAN ARGUED.
    ----------------------------------------------------------------*/
    function test_V2_aTokenThatInflatesDuringTheMintIsRefused() public {
        ArgusV4Portal pad = _padWith(address(new InflatesDuringMintToken()));
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.SupplyNotAnchored.selector);
        pad.launch(_params(START_FDV), _meta(), bytes32(0));
    }

    /*----------------------------------------------------------------
        V3 - "LAUNCH-TIME" IS NOT "TRANSACTION-TIME".
    ----------------------------------------------------------------*/
    function test_V3_theSameTransactionCanEndDiluted() public {
        ArgusV4Portal pad = _padWith(address(new MintableSeamToken()));
        SameTxDiluter d = new SameTxDiluter();
        bytes32 s;
        for (uint256 i; i < 512; ++i) {
            if (pad.predictToken(address(d), bytes32(i)).code.length == 0) {
                s = bytes32(i);
                break;
            }
        }
        (, uint256 before_, uint256 after_) = d.launchThenMint(pad, _params(START_FDV), _meta(), s);
        emit log_named_uint("V3 curve share bps at the end of launch()", before_);
        emit log_named_uint("V3 curve share bps at the end of the SAME transaction", after_);
        assertEq(before_, 9_999, "the launch itself was not whole-supply");
        assertEq(after_, 99, "the same-transaction dilution did not land");
    }

    /*----------------------------------------------------------------
        V4 - A NEW REFUSAL THE FIX INTRODUCES.
    ----------------------------------------------------------------*/
    function test_V4_aTokenThatBurnsTheResidueIsNowRefused() public {
        ArgusV4Portal pad = _padWith(address(new BurnsOnDeadTransferToken()));
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.SupplyNotAnchored.selector);
        pad.launch(_params(START_FDV), _meta(), bytes32(0));
    }

    /*----------------------------------------------------------------
        V5 - RE-ENTRY THROUGH THE SEAM.
    ----------------------------------------------------------------*/
    function test_V5_reentryFromTheTokensInitializeIsBlocked() public {
        ArgusV4Portal pad = _padWith(address(new ReentrantInitToken()));
        vm.prank(creator);
        vm.expectRevert(); // ReentrancyGuardReentrantCall, bubbled through the clone
        pad.launch(_params(START_FDV), _meta(), bytes32(0));
    }

    /*----------------------------------------------------------------
        V6 - WHO CHOOSES THE IMPLEMENTATION, THE SALT AND THE ADDRESS.
    ----------------------------------------------------------------*/
    function test_V6_theCallerCannotInfluenceWhichImplementationIsCloned() public {
        // (a) The clone really is EIP-1167 over `tokenImpl` - checked against the
        //     bytes, not against the natspec.
        address token = _launch(true, START_FDV);
        bytes memory code = token.code;
        assertEq(code.length, 45, "not a minimal proxy");
        bytes20 target;
        assembly {
            target := mload(add(code, 0x2a))
        }
        assertEq(address(target), portal.tokenImpl(), "the clone does not point at tokenImpl");

        // (b) The predicted address is a function of the PORTAL, so an attacker
        //     computing the same salt from their own account gets a different
        //     address and cannot occupy it.
        bytes32 seed = keccak256(abi.encode(creator, bytes32(uint256(7))));
        address mine = Clones.predictDeterministicAddress(tokenImpl, seed, address(portal));
        address theirs = Clones.predictDeterministicAddress(tokenImpl, seed, address(this));
        assertTrue(mine != theirs, "the predicted address does not depend on the deployer");
        assertEq(mine, portal.predictToken(creator, bytes32(uint256(7))), "predictToken disagrees with CREATE2");

        // (c) Same user salt, different creator -> different address. The seed
        //     commits to msg.sender, so one creator cannot aim a launch at
        //     another creator's predicted address.
        assertTrue(
            portal.predictToken(creator, bytes32(uint256(7))) != portal.predictToken(address(0xB0B), bytes32(uint256(7))),
            "the grind does not commit to the creator"
        );

        // (d) The creator DOES choose the orientation, by grinding the user salt
        //     off chain. Recorded because the 101-tick overrun is one-sided.
        assertTrue(uint160(portal.predictToken(creator, _saltFor(creator, true))) < uint160(ArgusUnits.USDC));
        assertTrue(uint160(portal.predictToken(creator, _saltFor(creator, false))) > uint160(ArgusUnits.USDC));
    }
}
