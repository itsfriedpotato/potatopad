// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {DeployArgusV4Hooked} from "../../script/DeployArgusV4Hooked.s.sol";
import {IV4PositionManager, V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {ArgusV4HookedPortal, V4HookedLaunchParams} from "../../src/ArgusV4HookedPortal.sol";
import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {V4TokenMeta} from "../../src/ArgusV4Portal.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "../../src/ArgusV4TaxHook.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusV4Curve} from "../../src/libraries/ArgusV4Curve.sol";
import {ArgusV4DevBuy} from "../../src/libraries/ArgusV4DevBuy.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";

/*//////////////////////////////////////////////////////////////////////////
    ITEM 6.6 - THE FORK REHEARSAL FOR `script/DeployArgusV4Hooked.s.sol`

    THERE IS NO TESTNET. Arc's testnet (5042002) carries no Uniswap v4 and no
    Argus deployment, and `ArgusV4HookedPortal`'s constructor calls
    `stateView.poolManager()` and reverts unless it matches, so there is no
    chain other than a mainnet fork on which this line can be stood up at all.
    The consequence is the reason this file exists: THE REAL DEPLOY IS THE FIRST
    REAL RUN, and this is the only place it happens twice.

    🔴 EVERY ASSERTION BELOW IS READ OFF A DEPLOYED CONTRACT.
    Not off `Config`, not off the `Deployed` struct's own fields where a getter
    exists, and not off the parameters a launch was called with. An assertion
    that echoes an input proves the test can remember what it typed. The rule is
    applied to the two places it is easiest to break: the Portal's ten
    immutables are re-read here rather than borrowed from `postflight`, and the
    launch record is cross-examined against the contracts it names.

    PIN 19,370,000 - the block `HookedLineBase`, `DeployArgusV4HookedScript.t`
    and the deployment-gap document all use, so a result that turns on one
    block's state shows up as a DISAGREEMENT with those files rather than as
    agreement by construction.

    ------------------------------------------------------------------
    WHAT THIS REHEARSAL CANNOT REACH, STATED PLAINLY
    ------------------------------------------------------------------
    1. THE BROADCAST. `run()` is not called: it calls `vm.startBroadcast`, and
       the one line of the real deploy a test may not execute is the one that
       sends transactions. What is rehearsed is `run()`'s BODY IN `run()`'s
       ORDER - preflight, deploy, postflight, report - through
       {RehearsalHarness-rehearse}, which is the real script's own internals and
       not a copy of them.
    2. THE MAINNET LIBRARY ADDRESSES. Under `forge test`, forge deploys and
       links `ArgusV4Curve` and `ArgusV4DevBuy` itself, and the real deploy does
       the SAME THING: it passes no `--libraries` map at all.

       🔴 AN EARLIER VERSION OF THIS PARAGRAPH SAID THE REAL DEPLOY PASSES
       `--libraries`, AND THAT WAS THE EXACT OPPOSITE OF THE PROCEDURE. It is
       corrected here rather than softened, because a rehearsal that misdescribes
       the run it rehearses is worse than no rehearsal: an operator reading this
       file to learn what the deploy does would have reached for the one flag
       DEPLOY_V4.md 2.1.2 forbids in bold, and the script's own P0 preflight
       (`_refuseLinkedLibraryOverride`) now refuses to run under.

       Why the flag is forbidden, since this file is where somebody will look:
       passing it moves the hook's creation-code hash WITH NO CHANGE IN BYTE
       LENGTH, because solc records the link map in `settings.libraries` and the
       metadata trailer hashes the settings. The hook neither uses nor imports
       either library; the flag alone is enough. Every mined salt dies and the
       byte count printed beside the hash is identical, so nothing catches it.

       So section T proves the SHAPE of the link - that the deployed Portal
       delegatecalls to the two addresses this compilation resolved, and that the
       code at both is this tree's. What it still cannot say is which addresses
       MAINNET will produce, because those follow the deployer's nonces on the
       real chain rather than this fork's.
    3. CREATE ADDRESSES. Every address here follows this fork's nonces. Nothing
       from a rehearsal run may be recorded in `DEPLOYED.md`; `_report` prints
       that warning itself on every non-broadcast run, and this suite executes
       `_report` so that the warning is exercised rather than trusted.

    NOTHING HERE BROADCASTS AND NOTHING HERE IS DEPLOYED TO ARC.

    🔴 THIS FILE IS OUTSIDE THE REPO'S OWN GATE. `make test` is
    `forge test --no-match-path 'test/fork/*'` and `make verify` is
    `anchors census keeper test`, so neither can see this suite. It has to be
    run by hand: `forge test --match-path 'test/fork/DeployRehearsal.t.sol'`.
//////////////////////////////////////////////////////////////////////////*/

/// @dev The REAL script, with its internals opened up. The rehearsal drives
///      `_preflight`, `_deploy`, `_postflight` and `_report` - the script's own
///      bodies - so that a divergence between what this file rehearses and what
///      the operator runs is impossible by construction rather than by review.
///
///      🔴 A SECOND HARNESS EXISTS IN `DeployArgusV4HookedScript.t.sol` AND
///      THIS ONE DOES NOT IMPORT IT. That file is another suite's, with a
///      splitter rework in flight against the hooked line, and its own header
///      records the same decision for the same reason. The cost is one
///      forty-line harness; the duplication is not silent, because both drive
///      the same `DeployArgusV4Hooked` and any drift is a compile error here.
contract RehearsalHarness is DeployArgusV4Hooked {
    /// @notice `run()`'s body, in `run()`'s order, without the broadcast.
    ///
    /// @dev ONE EXTERNAL CALL ON PURPOSE. `msg.sender` inside all four steps is
    ///      then a single identity, and the caller can `vm.prank` it to be the
    ///      harness itself - which is the account that actually executes the six
    ///      `new` expressions. That is the one property of a real run (deployer
    ///      == the account preflight measures for gas == the CREATE origin) a
    ///      test can reproduce, and splitting this into four calls would lose
    ///      it.
    function rehearse(Config memory c) external returns (Deployed memory d) {
        _preflight(c);
        d = _deploy(c);
        _postflight(d, c);
        _report(d);
    }

    /// @dev The operator's real `.env`, read by the real reader. Separate from
    ///      {rehearse} because it is the one input a rehearsal cannot supply for
    ///      itself, and because it reverts by name when a variable is missing.
    function readConfig() external view returns (Config memory) {
        return _readConfig();
    }

    /// @dev The script's own library guards, exposed so section T EXECUTES them
    ///      rather than asserting that they exist. See {test_T2}.
    ///
    ///      🔴 TWO OF THEM, AND THE SECOND ONE IS THE POINT. When this file was
    ///      written the script guarded `ArgusV4DevBuy` and nothing else, while
    ///      the Portal delegatecalls TWO permanent libraries. `_assertCurveLibrary`
    ///      closed that. Executing both here is what makes deleting either one a
    ///      RED TEST rather than a silent narrowing of what the deploy checks.
    function assertDevBuyLibrary(address lib) external view {
        _assertDevBuyLibrary(lib);
    }

    function assertCurveLibrary(address lib) external view {
        _assertCurveLibrary(lib);
    }

    /*//////////////////////////////////////////////////////////////
                          THE REVIEWED CONSTANTS
    //////////////////////////////////////////////////////////////*/
    //
    // Read once into the test's storage. `vm.expectRevert` arms on the NEXT
    // call and Solidity evaluates arguments before the call they belong to, so
    // a constant fetched at a use site inside an armed cheatcode consumes the
    // arm. This suite has no `expectRevert` in it, but the neighbouring one lost
    // a full run to that trap and the caching costs nothing.

    function chainIdConst() external pure returns (uint256) {
        return ARC_CHAIN_ID;
    }

    function poolManagerConst() external pure returns (address) {
        return POOL_MANAGER;
    }

    function positionManagerConst() external pure returns (address) {
        return POSITION_MANAGER;
    }

    function stateViewConst() external pure returns (address) {
        return STATE_VIEW;
    }

    function quoteAssetConst() external pure returns (address) {
        return QUOTE_ASSET;
    }

    function quoteDecimalsConst() external pure returns (uint8) {
        return QUOTE_DECIMALS;
    }

    function hookFlagsRequired() external pure returns (uint160) {
        return HOOK_FLAGS_REQUIRED;
    }

    function intendedTreasuryBps() external pure returns (uint16) {
        return INTENDED_TREASURY_BPS;
    }

    function intendedDevBuyMaxBps() external pure returns (uint16) {
        return INTENDED_DEV_BUY_MAX_BPS;
    }

    /// @dev EXPOSED RATHER THAN RETYPED, like the two above it. `admin` is the
    ///      eleventh constructor argument, and the preflight both range-checks
    ///      it and pins it to {INTENDED_ADMIN} - so a fixture carrying its own
    ///      copy of the address would rehearse a deploy the preflight refuses,
    ///      and the rehearsal would be green about a config that cannot ship.
    function intendedAdmin() external pure returns (address) {
        return INTENDED_ADMIN;
    }

    function minDeployerBalance() external pure returns (uint256) {
        return MIN_DEPLOYER_BALANCE;
    }
}

abstract contract DeployRehearsalBase is Test {
    uint256 internal constant PIN = 19_370_000;

    /// @dev The canonical Uniswap v4 PoolManager on ETHEREUM mainnet, which is
    ///      empty bytecode on Arc. The negative control for section T: without
    ///      it, `code.length > 0` on eight addresses is a statement about this
    ///      chain rather than a measurement of this deploy.
    address internal constant ETHEREUM_POOL_MANAGER = 0x000000000004444c5dc75cB358380D2e3dE08A90;

    /// @dev EIP-170. Not slack: a Portal one byte over this does not deploy, and
    ///      the rehearsal is the last place that is cheap to find out.
    uint256 internal constant CODE_CEILING = 24_576;

    /// @dev `PUSH20`. A public library's runtime begins `PUSH20 <its own
    ///      address> ADDRESS EQ`, and the linker writes the same twenty bytes
    ///      into each DELEGATECALL site in the caller. Both halves are read out
    ///      of deployed code in {test_T2} and {test_T3}.
    bytes1 internal constant PUSH20 = 0x73;

    /// @dev MEASURED off `out/ArgusV4HookedPortal.sol/ArgusV4HookedPortal.json`
    ///      `deployedBytecode.linkReferences`: three `ArgusV4Curve` sites at
    ///      byte offsets 6892, 7116 and 7745, two `ArgusV4DevBuy` sites at 2660
    ///      and 4421, each preceded by a `0x73` byte. {test_T3} scans the
    ///      DEPLOYED runtime rather than those offsets, because an offset moves
    ///      on any recompile and a count only moves when the number of
    ///      delegatecall sites really changes - which is a change to look at,
    ///      not a number to update.
    uint256 internal constant CURVE_SITES = 3;
    uint256 internal constant DEV_BUY_SITES = 2;

    uint256 internal constant SUPPLY = 1e27;
    uint256 internal constant FDV = 2_500e6;
    uint256 internal constant BOND_FDV = 100_000e6;

    /// @dev Both legs. 500 is what the script's own hook probe uses
    ///      (`HOOK_PROBE_TAX_BPS`) and what the hooked line's fork suites launch
    ///      at, so a disagreement here and a disagreement there are the same
    ///      disagreement. Both legs equal because {mineHookSalt} mines one rate
    ///      into both, and both rates enter the hook's init code.
    uint16 internal constant TAX_BPS = 500;

    /// @dev THE REHEARSAL LAUNCH CARRIES AN OPENING BUY, AND THAT IS WHAT MAKES
    ///      SECTION T'S SECOND LIBRARY MORE THAN A NAME.
    ///
    ///      🔴 `ArgusV4Curve` runs on every launch. `ArgusV4DevBuy` runs ONLY
    ///      when `msg.value > 0`. A rehearsal that asserts the DevBuy address is
    ///      right and then launches with no value has proved the link and never
    ///      executed the code behind it - which is exactly the shape the script's
    ///      own header records as measured: with the library replaced by a decoy,
    ///      the whole 73-test deploy rehearsal stayed GREEN.
    ///
    ///      $10, in native 18dp wei. Arc's gas token IS USDC, so 1e18 reads as
    ///      $1, and a 1e12 multiple is representable in both views.
    uint256 internal constant DEV_BUY_NATIVE18 = 10e18;

    RehearsalHarness internal harness;
    DeployArgusV4Hooked.Deployed internal D;

    address internal treasuryAddr;
    address internal creatorAddr;

    address internal pmConst;
    address internal posmConst;
    address internal svConst;
    address internal quoteConst;
    uint160 internal flagsConst;
    uint16 internal bpsConst;
    uint16 internal devBuyConst;
    /// @dev The Portal's pointer admin. Permanent, no setter, no transfer.
    address internal adminAddr;

    /// @dev What a rehearsal launch produced, and what was predicted for it
    ///      BEFORE it ran. The predictions are captured here rather than at the
    ///      assertion sites because {ArgusV4HookedPortal-predictToken} refuses
    ///      after the fact: the address is occupied, and the view now says
    ///      `LaunchGriefed` instead of answering about a launch that could never
    ///      happen (F-4).
    struct Rehearsed {
        bytes32 tokenSalt;
        bytes32 hookSalt;
        uint256 tries;
        address predictedHook;
        address predictedSplitter;
        address predictedToken;
        address token;
        uint256 spentNative18;
    }

    Rehearsed internal R;

    /*//////////////////////////////////////////////////////////////
                              STANDING UP
    //////////////////////////////////////////////////////////////*/

    function _standUp() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc mainnet");
        // Arc's native-USDC and blocklist precompiles are the single byte `0xef`
        // on chain, which revm cannot execute. Without the shims a launch cannot
        // move a dollar. See `ArcPoolFixture`'s table for what stays real.
        ArcPrecompiles.install();

        harness = new RehearsalHarness();
        vm.label(address(harness), "RehearsalHarness");
        treasuryAddr = makeAddr("treasury");
        creatorAddr = makeAddr("creator");

        pmConst = harness.poolManagerConst();
        posmConst = harness.positionManagerConst();
        svConst = harness.stateViewConst();
        quoteConst = harness.quoteAssetConst();
        flagsConst = harness.hookFlagsRequired();
        bpsConst = harness.intendedTreasuryBps();
        devBuyConst = harness.intendedDevBuyMaxBps();
        adminAddr = harness.intendedAdmin();

        // 🔴 THE ADMIN SAFE POSTDATES THIS PIN. `_preflight` requires
        // `INTENDED_ADMIN.code.length > 0`; the Safe at 0xf5A088fd... was
        // deployed at Arc block 19,870,284 and this rehearsal forks at
        // 19,370,000, so on the fork that address is an EOA and the rehearsal
        // refuses in setUp before it rehearses anything. The real 171-byte
        // Gnosis proxy runtime, read off mainnet with eth_getCode, not a stub:
        // deploy day happens at a block where the Safe exists, and a rehearsal
        // is worth something only if it matches it. The codeless control for
        // this guard lives in DeployArgusV4HookedScript.t.sol as test_B3b.
        vm.etch(adminAddr, hex"608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e000000000000000000000000000000000000000000000000000060003514156050578060005260206000f35b3660008037600080366000845af43d6000803e60008114156070573d6000fd5b3d6000f3fea264697066735822122003d1488ee65e08fa41e58e888a9865554c535f2c77126a82cb4c0f917f31441364736f6c63430007060033");
        vm.label(adminAddr, "ArgusAdminSafe");

        require(block.chainid == harness.chainIdConst(), "the fork is not the chain the script pins");

        // 🔴 THE HARNESS IS THE DEPLOYER AND THE PRANK BELOW IS WHAT MAKES THAT
        // TRUE FOR `msg.sender` TOO. `_preflight` measures `msg.sender.balance`
        // against `MIN_DEPLOYER_BALANCE`.
        //
        // `vm.deal` here is safe and is NOT safe everywhere on this chain: Arc's
        // native balance and its USDC balance are ONE balance behind the `0x3600`
        // view, so dealing to a live account overwrites the USDC it was about to
        // spend. The harness is a contract created one line ago and holds none.
        vm.deal(address(harness), 10e18);

        // 🔴 `admin` ARRIVED FROM A DIFFERENT BRANCH THAN THIS FILE AND THE MERGE
        // DID NOT CONFLICT. The settable-pointer line added an eleventh
        // constructor argument to `Config`; this rehearsal was written on
        // arc-chain, which had never seen it. Both sides compiled alone and the
        // union did not, which is exactly the failure the handoff warns about
        // and the reason `verify` now runs the fork lane.
        DeployArgusV4Hooked.Config memory c = DeployArgusV4Hooked.Config({
            treasury: treasuryAddr,
            treasuryBps: bpsConst,
            devBuyMaxBps: devBuyConst,
            admin: adminAddr
        });

        vm.prank(address(harness));
        D = harness.rehearse(c);
    }

    /*//////////////////////////////////////////////////////////////
                              THE LAUNCH
    //////////////////////////////////////////////////////////////*/

    /// @dev NO REGISTRY WRITE HAPPENS BEFORE THIS, AND THE ORDER IS LOAD
    ///      BEARING. `_postflight` runs `_assertOwnRegistry`, which refuses a
    ///      registry that already carries a reward config for the deployer or
    ///      the treasury. A launch that set a mode first would turn a passing
    ///      rehearsal into a red one for a reason that has nothing to do with
    ///      the deploy. So this launches at the default `RewardMode.NONE`, which
    ///      also fixes the slider: `dividendBps` must be 0 against a creator who
    ///      has configured nothing (F-11), and the whole 10000 goes to the other
    ///      three buckets.
    function _rehearseALaunch() internal returns (Rehearsed memory r) {
        r.tokenSalt = _saltFor(creatorAddr, true);

        // MINED THROUGH THE SCRIPT'S OWN MINER, then handed back to the deployed
        // Portal. The miner rebuilds the CREATE2 preimage locally because 16,384
        // external calls do not fit in one call's gas, so on its own it would be
        // a reimplementation of the thing under test. The three assertions below
        // are what make it evidence.
        (r.hookSalt, r.predictedHook, r.tries) =
            harness.mineHookSalt(D.portal, creatorAddr, r.tokenSalt, TAX_BPS);

        (address fromPortal, uint160 mask, bool valid) =
            D.portal.predictHook(creatorAddr, r.tokenSalt, r.hookSalt, TAX_BPS, TAX_BPS);
        assertEq(fromPortal, r.predictedHook, "the script's miner and the deployed Portal disagree");
        assertTrue(valid, "the deployed Portal refuses the address its own script mined");
        assertEq(uint256(mask), uint256(flagsConst), "the mined mask is not the reviewed 0x2044");

        r.predictedSplitter = D.portal.predictSplitter(creatorAddr, r.tokenSalt);
        r.predictedToken = D.portal.predictToken(creatorAddr, r.tokenSalt, r.predictedHook);

        // Ten times the opening buy, so a partial fill has somewhere to refund
        // to and the balance delta below measures the buy rather than the float.
        vm.deal(creatorAddr, 100e18);
        uint256 before = creatorAddr.balance;

        vm.prank(creatorAddr);
        r.token = D.portal.launch{value: DEV_BUY_NATIVE18}(_params(), _meta(), r.tokenSalt, r.hookSalt);
        r.spentNative18 = before - creatorAddr.balance;
    }

    function _params() internal pure returns (V4HookedLaunchParams memory) {
        return V4HookedLaunchParams({
            name: "Argus Deploy Rehearsal",
            symbol: "ARGDR",
            totalSupply: SUPPLY,
            startFdvUsdc6: FDV,
            bondFdvUsdc6: BOND_FDV,
            buyTaxBps: TAX_BPS,
            sellTaxBps: TAX_BPS,
            creatorBps: 3_000,
            burnBps: 2_000,
            dividendBps: 0,
            liquidityBps: 5_000
        });
    }

    function _meta() internal pure returns (V4TokenMeta memory) {
        return V4TokenMeta({
            imageURI: "ipfs://argus-deploy-rehearsal",
            website: "",
            twitter: "",
            telegram: "",
            description: "The fork rehearsal."
        });
    }

    /// @dev A token salt whose predicted address lands on the requested side of
    ///      the quote asset. The ORIENTATION does not need the real hook - it is
    ///      the clone address against `0x3600` and the clone salt is a pure
    ///      function of `(creator, userSalt)` - so a placeholder is passed.
    ///      `try`, because {predictToken} refuses an unusable salt rather than
    ///      skipping to one {launch} could never produce.
    function _saltFor(address who, bool wantTokenIs0) internal view returns (bytes32) {
        for (uint256 i; i < 8192; ++i) {
            bytes32 s = bytes32(i);
            try D.portal.predictToken(who, s, address(0xFFFF)) returns (address p) {
                if ((uint160(p) < uint160(ArgusUnits.USDC)) == wantTokenIs0) return s;
            } catch {
                continue;
            }
        }
        revert("no salt for that orientation");
    }

    /*//////////////////////////////////////////////////////////////
                          READING DEPLOYED CODE
    //////////////////////////////////////////////////////////////*/

    /// @notice Is the code AT `lib` this repository's library?
    ///
    /// @dev THE SPLICE IS THE WHOLE FUNCTION. A public library rewrites its own
    ///      first twenty-one bytes at deploy time: the runtime begins
    ///      `PUSH20 <its own address>` followed by `ADDRESS EQ`, which is what
    ///      makes a plain CALL to a library revert while a DELEGATECALL passes.
    ///      The compiler leaves those twenty bytes ZERO in `runtimeCode`, so a
    ///      bare `keccak256` of it can never equal a deployed `codehash`.
    ///      Splicing the candidate's own address in is strictly stronger than
    ///      skipping the prologue: it also requires the deployed guard to NAME
    ///      THE ADDRESS IT SITS AT, so a library relocated by a raw code copy
    ///      fails here.
    ///
    ///      This is the shape `DeployArgusV4Hooked._assertDevBuyLibrary` uses,
    ///      reproduced rather than called because the script's version is
    ///      hardwired to one of the two libraries.
    function _isThisTreesLibrary(address lib, bytes memory want) internal view returns (bool) {
        if (lib.code.length == 0) return false;
        require(
            want.length > 21 && uint8(want[0]) == uint8(PUSH20),
            "the reference runtime does not begin PUSH20: this is not a public library"
        );
        bytes20 self = bytes20(lib);
        for (uint256 i; i < 20; ++i) {
            want[1 + i] = self[i];
        }
        return lib.codehash == keccak256(want);
    }

    /// @notice How many `PUSH20 <lib>` sites the given runtime carries.
    ///
    /// @dev 🔴 THIS IS THE READ THE DEPLOY SCRIPT SAYS IT CANNOT MAKE. Its
    ///      `_assertDevBuyLibrary` header states it plainly: "It does not
    ///      disassemble the deployed Portal and read the `PUSH20` back out, and
    ///      nothing here could", because the script and the Portal are linked
    ///      from one map in one build and the equality would be a property of
    ///      the linker rather than an assertion. A TEST is a second reader: it
    ///      sees `address(ArgusV4Curve)` as its own compilation resolved it, and
    ///      it can read what the Portal ON THE FORK actually points at. The two
    ///      agreeing is evidence; the script asserting it would not have been.
    ///
    ///      Scans by content, not by artifact offset, so a recompile that moves
    ///      the sites does not turn this red and a change to the NUMBER of
    ///      delegatecall sites does.
    function _delegatecallSites(bytes memory code, address lib) internal pure returns (uint256 n) {
        // Top twenty-one bytes: the opcode and the operand. `~bytes32(0) << 88`
        // clears the low eleven bytes, which are whatever follows the PUSH.
        bytes32 mask = ~bytes32(0) << 88;
        bytes32 want = bytes32(PUSH20) | (bytes32(bytes20(lib)) >> 8);

        uint256 len = code.length;
        for (uint256 i; i + 21 <= len; ++i) {
            if (code[i] != PUSH20) continue;
            bytes32 got;
            assembly {
                got := mload(add(add(code, 0x20), i))
            }
            if ((got & mask) == want) ++n;
        }
    }

    /// @notice The implementation an EIP-1167 clone points at, read out of the
    ///         CLONE'S OWN RUNTIME.
    ///
    /// @dev 🔴 THIS IS NOT THE SAME QUESTION AS `clone.portal() == portal`. A
    ///      clone answers whatever its initializer wrote; this reads the twenty
    ///      bytes the proxy will DELEGATECALL to for the rest of its life. It is
    ///      what ties a launch's parts to the implementations THIS RUN deployed,
    ///      which is the wiring no single contract on chain checks: the Portal's
    ///      `lockerImpl` and `splitterImpl` are both completely silent when
    ///      wrong, and swapping them launches, verifies its own position and
    ///      locks the supply somewhere nobody can reach.
    ///
    ///      45 bytes: `363d3d373d3d3d363d73` ++ impl ++ `5af43d82803e903d91602b57fd5bf3`.
    ///      Both the prologue and the epilogue are checked, so a 45-byte
    ///      contract that merely has the right length fails here.
    function _cloneTarget(address clone) internal view returns (address impl) {
        bytes memory rt = clone.code;
        assertEq(rt.length, 45, "not an EIP-1167 clone: wrong runtime length");
        assertEq(
            keccak256(_slice(rt, 0, 10)),
            keccak256(hex"363d3d373d3d3d363d73"),
            "not an EIP-1167 clone: wrong prologue"
        );
        assertEq(
            keccak256(_slice(rt, 30, 15)),
            keccak256(hex"5af43d82803e903d91602b57fd5bf3"),
            "not an EIP-1167 clone: wrong epilogue"
        );
        bytes memory body = _slice(rt, 10, 20);
        assembly {
            impl := shr(96, mload(add(body, 0x20)))
        }
    }

    function _slice(bytes memory b, uint256 start, uint256 len) internal pure returns (bytes memory out) {
        out = new bytes(len);
        for (uint256 i; i < len; ++i) {
            out[i] = b[start + i];
        }
    }
}

/*//////////////////////////////////////////////////////////////////////////
    T - THE LINE ITSELF: EIGHT CONTRACTS, TWO LINKS, TEN IMMUTABLES
//////////////////////////////////////////////////////////////////////////*/

contract DeployRehearsalLineTest is DeployRehearsalBase {
    function setUp() public {
        _standUp();
    }

    /// @notice ALL EIGHT CONTRACTS OF THE LINE, WITH CODE, ALL DISTINCT.
    ///
    /// @dev EIGHT, AND THE ARITHMETIC IS WORTH WRITING OUT BECAUSE THE SCRIPT'S
    ///      OWN `Deployed` STRUCT HOLDS SIX. Six are deployed by `_deploy`:
    ///      `ArgusV4LaunchConfig`, the reward tracker implementation, the launch
    ///      token implementation, the locker implementation, the splitter
    ///      implementation and the Portal. Two are LINKED rather than deployed
    ///      by this script and are just as permanent: `ArgusV4Curve` and
    ///      `ArgusV4DevBuy`, whose addresses the linker writes into the Portal's
    ///      runtime where no getter returns them and no setter can move them.
    ///
    ///      The distinctness sweep is all twenty-eight pairs. `_assertDistinct`
    ///      in the script checks fifteen and cannot see the two libraries at
    ///      all.
    function test_T1_theEightContractsOfTheLineExistAndHaveCode() public view {
        address[8] memory line = [
            address(D.launchConfig),
            D.trackerImpl,
            D.tokenImpl,
            D.lockerImpl,
            D.splitterImpl,
            address(D.portal),
            address(ArgusV4Curve),
            address(ArgusV4DevBuy)
        ];
        string[8] memory names = [
            "launchConfig",
            "trackerImpl",
            "tokenImpl",
            "lockerImpl",
            "splitterImpl",
            "portal",
            "ArgusV4Curve",
            "ArgusV4DevBuy"
        ];

        for (uint256 i; i < 8; ++i) {
            assertGt(line[i].code.length, 0, string.concat(names[i], " has no code"));
            assertLe(line[i].code.length, CODE_CEILING, string.concat(names[i], " is over EIP-170"));
            console2.log(names[i], line[i], line[i].code.length);
            for (uint256 j = i + 1; j < 8; ++j) {
                assertTrue(line[i] != line[j], string.concat(names[i], " collides with ", names[j]));
            }
        }

        // THE CONTROL. Without it the loop above is a statement about Arc rather
        // than about this deploy: the canonical Ethereum-mainnet v4 PoolManager
        // is a real, correct, widely pasted address with nothing behind it here.
        assertEq(
            ETHEREUM_POOL_MANAGER.code.length,
            0,
            "the has-code check is blind: an address known to be empty reports code"
        );
    }

    /// @notice THE CODE AT BOTH LINKED ADDRESSES IS THIS TREE'S.
    ///
    /// @dev 🔴 THE TWO LIBRARIES WERE NOT GUARDED THE SAME WAY, AND THE HISTORY
    ///      IS WHY. `_preflight` has called `_assertDevBuyLibrary` since `9d7a746`;
    ///      `e5ab247` LATER split `ArgusV4Curve` out of the Portal for EIP-170,
    ///      and the linker writes it into three delegatecall sites on the launch
    ///      path that the older guard could not have known about. The script grew
    ///      a `_assertCurveLibrary` in this same working tree while this file was
    ///      being written, so the deploy-time half of the gap is closing.
    ///
    ///      🔴 THIS TEST DOES NOT NAME THAT FUNCTION AND CHECKS BOTH HALVES
    ///      ITSELF. A rehearsal whose only evidence is the script agreeing with
    ///      itself cannot fail differently from the script, and a rehearsal wired
    ///      to a private helper that is still in flight would be red for a reason
    ///      that has nothing to do with the deploy. The DevBuy guard IS executed
    ///      below, because a guard the operator relies on should run here rather
    ///      than be asserted to exist.
    function test_T2_bothLinkedLibrariesHoldThisTreesCode() public view {
        assertTrue(
            _isThisTreesLibrary(address(ArgusV4Curve), type(ArgusV4Curve).runtimeCode),
            "the address linked as ArgusV4Curve does not hold this repository's ArgusV4Curve"
        );
        assertTrue(
            _isThisTreesLibrary(address(ArgusV4DevBuy), type(ArgusV4DevBuy).runtimeCode),
            "the address linked as ArgusV4DevBuy does not hold this repository's ArgusV4DevBuy"
        );

        // 🔴 THE SCRIPT'S OWN GUARDS, EXECUTED, AND BOTH OF THEM. They revert by
        // name rather than returning false, so reaching the next line is the
        // assertion.
        //
        // An audit found this test could not fail: under `forge test` the two
        // `assertTrue`s above compare the address forge linked against the code
        // forge compiled from this same tree, which is true by construction, so
        // deleting the Curve guard from the script left all fourteen green. The
        // guard the test exists to protect was not being run.
        //
        // Executing both is the fix. `_assertCurveLibrary` is not optional here:
        // the Portal delegatecalls two permanent libraries and the deploy guarded
        // one of them for six commits.
        //
        // 🔴 WHAT THIS DOES AND DOES NOT PROTECT, MEASURED RATHER THAN CLAIMED,
        // because overstating it would recreate the defect in a new place.
        //
        //   DELETING THE GUARD FUNCTION: caught. `forge build` fails with
        //   "Undeclared identifier" before any test runs, verified by deleting
        //   `_assertCurveLibrary` and watching the compile fail.
        //
        //   DELETING ITS CALL FROM `_preflight`: NOT caught. Verified the same
        //   way: comment out the call site and all fourteen stay green, because
        //   the harness reaches the function directly. The guard would then
        //   exist, be tested here, and never run on a real deploy.
        //
        // The gap is structural rather than lazy. Making the call site testable
        // needs `_preflight` to fail against a WRONG library address, and the
        // library is linked at compile time, so there is no wrong address to
        // hand it from inside a test. Closing it properly means taking the
        // library addresses as parameters rather than reading the linked
        // symbols, which is a change to the script's shape and not to this file.
        // Until then P0 and the preflight ordering are reviewed, not tested.
        harness.assertDevBuyLibrary(address(ArgusV4DevBuy));
        harness.assertCurveLibrary(address(ArgusV4Curve));

        // CONTROLS. A contract with code that is not the library, and the two
        // libraries against each other's reference runtime - so "holds this
        // tree's code" is a discriminator rather than a tautology about any
        // address with bytes at it.
        assertFalse(
            _isThisTreesLibrary(address(D.portal), type(ArgusV4Curve).runtimeCode),
            "the Portal passes as ArgusV4Curve: the identity check is blind"
        );
        assertFalse(
            _isThisTreesLibrary(address(ArgusV4DevBuy), type(ArgusV4Curve).runtimeCode),
            "ArgusV4DevBuy passes as ArgusV4Curve: the identity check is blind"
        );
        assertFalse(
            _isThisTreesLibrary(address(0xDeadBeef), type(ArgusV4DevBuy).runtimeCode),
            "a codeless address passes the identity check"
        );
    }

    /// @notice THE DEPLOYED PORTAL DELEGATECALLS TO THOSE TWO ADDRESSES.
    ///
    /// @dev Read out of `address(portal).code` ON THE FORK. `test_T2` proves the
    ///      code at two addresses is this tree's; this proves the Portal that
    ///      exists actually points at them, which is the half no deploy-time
    ///      check can make about itself. See {_delegatecallSites}.
    ///
    ///      🔴 THE ADDRESSES ARE FORGE'S, NOT MAINNET'S. Under `forge test`
    ///      forge deploys and links both libraries itself. The real deploy
    ///      passes `--libraries`, which produces different addresses and MOVES
    ///      THE HOOK with no change in byte length. What this test proves is the
    ///      SHAPE of the link, and it is stated in this file's header too
    ///      because it is the single easiest thing here to over-read.
    function test_T3_theDeployedPortalPointsAtBothLibraries() public view {
        bytes memory rt = address(D.portal).code;

        assertEq(
            _delegatecallSites(rt, address(ArgusV4Curve)),
            CURVE_SITES,
            "the Portal's ArgusV4Curve delegatecall sites are not the three the artifact links"
        );
        assertEq(
            _delegatecallSites(rt, address(ArgusV4DevBuy)),
            DEV_BUY_SITES,
            "the Portal's ArgusV4DevBuy delegatecall sites are not the two the artifact links"
        );

        // THE DECOY. One bit of the real address flipped. Without it "the
        // runtime contains these twenty bytes" is a claim about a haystack.
        address decoy = address(uint160(address(ArgusV4Curve)) ^ 1);
        assertTrue(decoy != address(ArgusV4Curve), "the decoy is the library");
        assertEq(_delegatecallSites(rt, decoy), 0, "a near-miss address is found in the Portal's runtime");
        assertEq(
            _delegatecallSites(rt, address(D.portal)), 0, "the Portal delegatecalls to itself as a library"
        );
    }

    /// @notice THE PORTAL'S TEN CONSTRUCTOR ARGUMENTS, RE-READ OFF THE CONTRACT.
    ///
    /// @dev NOT A SECOND CALL TO `_postflight`, WHICH `setUp` ALREADY RAN. This
    ///      is an INDEPENDENT READER: the script asserts its own work, and a
    ///      rehearsal whose only evidence is the script agreeing with itself
    ///      cannot fail differently from the script. Every left-hand side below
    ///      is a getter on the deployed Portal; every right-hand side is either a
    ///      reviewed constant or another deployed contract's address.
    ///
    ///      Two of the ten are SILENT WHEN WRONG on chain: `positionManager` is
    ///      checked for non-zero and nothing else by the constructor, and it
    ///      holds every launch's LP position; `treasury` takes every protocol fee
    ///      this line will ever earn and is never validated at all.
    function test_T4_thePortalsTenImmutablesReadBackAsIntended() public view {
        ArgusV4HookedPortal p = D.portal;

        assertEq(address(p.poolManager()), pmConst, "portal.poolManager()");
        assertEq(address(p.positionManager()), posmConst, "portal.positionManager()");
        assertEq(address(p.stateView()), svConst, "portal.stateView()");
        assertEq(p.tokenImpl(), D.tokenImpl, "portal.tokenImpl()");
        assertEq(p.lockerImpl(), D.lockerImpl, "portal.lockerImpl()");
        assertEq(p.splitterImpl(), D.splitterImpl, "portal.splitterImpl()");
        assertEq(p.quoteAsset(), quoteConst, "portal.quoteAsset()");
        assertEq(p.treasury(), treasuryAddr, "portal.treasury()");
        assertEq(uint256(p.treasuryBps()), uint256(bpsConst), "portal.treasuryBps()");
        assertEq(uint256(p.devBuyMaxBps()), uint256(devBuyConst), "portal.devBuyMaxBps()");

        // 🔴 THE TWO `uint16`s ARE ADJACENT IN THE CONSTRUCTOR AND A TRANSPOSED
        // PAIR TYPECHECKS. The pair of assertions above only distinguishes a swap
        // because the two reviewed values are different numbers; if they ever
        // coincide, this suite goes on passing against a swapped Portal.
        assertTrue(
            bpsConst != devBuyConst, "the two reviewed uint16s coincide: no assertion here sees a swap"
        );

        // The v4 stack cross-link the Portal's own constructor makes, and the one
        // it does NOT: the StateView names the PoolManager, and so does the
        // PositionManager, which is what makes these one deployment rather than
        // three plausible addresses that happen to have code.
        (bool ok, bytes memory ret) = posmConst.staticcall(abi.encodeWithSignature("poolManager()"));
        assertTrue(ok && ret.length == 32, "the pinned PositionManager cannot answer poolManager()");
        assertEq(abi.decode(ret, (address)), pmConst, "the PositionManager names another PoolManager");

        // Not immutables, but inside the hook's init code and inside every
        // PoolKey, so a change to either moves every hook address this Portal
        // would mine.
        assertEq(uint256(p.POOL_FEE()), 10_000, "portal.POOL_FEE() is not the 1% shape");
        assertEq(int256(p.TICK_SPACING()), int256(200), "portal.TICK_SPACING() is not 200");
        assertEq(uint256(p.LAUNCH_STRUCT_WORDS()), 10, "the launch getter's word count moved");
    }

    /// @notice THE LAUNCH TOKEN IMPLEMENTATION'S FOUR PERMANENT IMMUTABLES.
    ///
    /// @dev 🔴 `token.poolManager()` IS THE HIGHEST-VALUE READ IN THIS FILE AND
    ///      IT IS ONE `eq`. The reward tracker excludes EXACTLY ONE venue, and
    ///      that venue is this immutable. If the token names one venue and the
    ///      Portal pools on another, the pool's own holding sits in the reward
    ///      denominator as an ordinary shareholder forever, diluting every real
    ///      holder, with no setter to fix it. On this chain that is not a
    ///      hypothetical: a second contract carries the PoolManager's exact
    ///      24,009-byte runtime.
    function test_T5_theTokenImplementationsImmutablesReadBackAsIntended() public view {
        ArgusV4LaunchToken t = ArgusV4LaunchToken(D.tokenImpl);

        assertEq(t.poolManager(), address(D.portal.poolManager()), "token and portal name different venues");
        assertEq(t.poolManager(), pmConst, "token.poolManager() is not the pinned PoolManager");
        assertGt(t.poolManager().code.length, 0, "token.poolManager() has no code");
        assertEq(t.quoteAsset(), quoteConst, "token.quoteAsset()");
        assertEq(t.quoteAsset(), D.portal.quoteAsset(), "token and portal name different quote assets");
        assertEq(t.trackerImpl(), D.trackerImpl, "token.trackerImpl()");
        assertEq(address(t.launchConfig()), address(D.launchConfig), "token.launchConfig()");

        // The quote asset's decimals are what `startFdvUsdc6` and
        // `ArgusUnits.SCALE` both assume, read off the asset rather than off the
        // constant that pins its address.
        (bool ok, bytes memory ret) = quoteConst.staticcall(abi.encodeWithSignature("decimals()"));
        assertTrue(ok && ret.length == 32, "the quote asset cannot answer decimals()");
        assertEq(abi.decode(ret, (uint256)), uint256(harness.quoteDecimalsConst()), "quote decimals moved");
    }

    /// @notice THE OPERATOR'S OWN `.env`, THROUGH THE SCRIPT'S OWN READER.
    ///
    /// @dev THE ONLY INPUT A REHEARSAL CANNOT SUPPLY FOR ITSELF. Every other
    ///      test here builds its `Config` from the reviewed constants, which
    ///      proves the machinery and not the operator's machine. This one reads
    ///      the three `ARGUS_V4_HOOKED_*` variables the real run will read, and
    ///      deploys a whole second line from them.
    ///
    ///      🔴 SKIPPED, LOUDLY, WHEN THEY ARE ABSENT, AND THE SKIP IS THE POINT
    ///      OF THE LOG. `.env` is gitignored and `.env.example` documents only
    ///      the `ARK_*` names, so a reviewer's clone will not have these. A fork
    ///      test that quietly passes on a machine where it measured nothing is
    ///      the hazard this repo already recorded once, when an over-cautious
    ///      `evm_version` silently skipped a whole router path.
    function test_T6_theOperatorsOwnEnvIsAConfigThisDeployWouldAccept() public {
        address envTreasury = vm.envOr("ARGUS_V4_HOOKED_TREASURY", address(0));
        uint256 envBps = vm.envOr("ARGUS_V4_HOOKED_TREASURY_BPS", type(uint256).max);
        uint256 envDevBuy = vm.envOr("ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS", type(uint256).max);

        if (envTreasury == address(0) || envBps == type(uint256).max || envDevBuy == type(uint256).max) {
            console2.log("SKIPPED: this machine has no ARGUS_V4_HOOKED_* configuration.");
            console2.log("The deploy's own .env was NOT rehearsed. Set the three variables and re-run.");
            vm.skip(true);
            return;
        }

        DeployArgusV4Hooked.Config memory c = harness.readConfig();
        assertEq(c.treasury, envTreasury, "readConfig() did not read ARGUS_V4_HOOKED_TREASURY");
        assertTrue(c.treasury != address(0), "ARGUS_V4_HOOKED_TREASURY is the zero address");
        assertEq(uint256(c.treasuryBps), uint256(bpsConst), "the .env split is not the reviewed value");
        assertEq(uint256(c.devBuyMaxBps), uint256(devBuyConst), "the .env dev-buy ceiling is not reviewed");

        // The whole run, on the operator's own numbers, and the treasury read
        // back off the Portal that results - the one field of the three that is
        // free and the one nothing on chain ever validates.
        vm.deal(address(harness), 10e18);
        vm.prank(address(harness));
        DeployArgusV4Hooked.Deployed memory d2 = harness.rehearse(c);
        assertEq(d2.portal.treasury(), envTreasury, "the .env treasury did not land on the Portal");
        assertTrue(address(d2.portal) != address(D.portal), "the second run reused the first Portal");

        // 🔴 PRINTED BECAUSE NO ASSERTION CAN COVER IT. The two bps have reviewed
        // constants and `_preflight` refuses anything else, so a green run has
        // already proved both. THE TREASURY HAS NO SECOND SOURCE ANYWHERE: there
        // is no `INTENDED_TREASURY` to compare it against, nothing on chain
        // validates it, there is no setter, and it takes every protocol fee this
        // line will ever earn. The last cheap look at it is a human reading this
        // line, so it is printed rather than only asserted about.
        console2.log("ARGUS_V4_HOOKED_TREASURY         ", envTreasury);
        console2.log("ARGUS_V4_HOOKED_TREASURY_BPS     ", uint256(c.treasuryBps));
        console2.log("ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS  ", uint256(c.devBuyMaxBps));
        console2.log("READ BACK OFF THE PORTAL         ", d2.portal.treasury());
    }

    /// @notice THE REGISTRY THIS RUN DEPLOYED IS ITS OWN AND IT IS EMPTY.
    ///
    /// @dev 🔴 A DEPLOY DECISION THAT DECIDES A PRODUCT BEHAVIOUR. The hooked
    ///      line gets a FRESH `ArgusV4LaunchConfig` rather than reusing the
    ///      hookless line's, and the consequence of the other choice is not
    ///      cosmetic: this Portal refuses a launch whenever the token and the
    ///      slider disagree about whether the launch pays holders, so every
    ///      creator carrying a config from the other product would find the
    ///      default launch bricked on day one.
    ///
    ///      Re-read here off the registry rather than through `_assertOwnRegistry`
    ///      because it is also the precondition for section U's slider: at
    ///      `RewardMode.NONE` a launch must carry `dividendBps == 0`, and the
    ///      rehearsal launch does.
    function test_T7_theRegistryThisRunDeployedIsFresh() public view {
        address[3] memory sample = [address(harness), treasuryAddr, creatorAddr];
        for (uint256 i; i < sample.length; ++i) {
            (RewardMode mode, uint96 minShare) = D.launchConfig.configFor(sample[i]);
            assertTrue(mode == RewardMode.NONE, "the registry already carries a reward mode");
            assertEq(uint256(minShare), 0, "the registry already carries a minimum share");
        }
        assertEq(
            address(ArgusV4LaunchToken(D.tokenImpl).launchConfig()),
            address(D.launchConfig),
            "the token implementation reads a registry this run did not deploy"
        );
    }
}

/*//////////////////////////////////////////////////////////////////////////
    U - A REAL LAUNCH, WITH A REAL OPENING BUY, ON THE REHEARSED LINE

    ONE LAUNCH, READ BY EVERY TEST BELOW. The launch happens in `setUp` so the
    hook is mined once (mean 16,384 tries) and so each test below is a READ of
    the same on-chain result rather than a fresh one - two tests disagreeing
    about one launch is a finding, two launches disagreeing is noise.
//////////////////////////////////////////////////////////////////////////*/

contract DeployRehearsalLaunchTest is DeployRehearsalBase {
    function setUp() public {
        _standUp();
        R = _rehearseALaunch();
    }

    /// @dev The launch record, destructured once. Ten words; the eighth-and-tenth
    ///      commas are the tax legs and the milestone.
    function _record()
        internal
        view
        returns (
            address creator,
            int24 tickStart,
            bool tokenIsToken0,
            address locker,
            address hook,
            address splitter,
            uint16 buyTaxBps,
            uint16 sellTaxBps,
            uint256 positionId,
            int24 tickBond
        )
    {
        return D.portal.launches(R.token);
    }

    /// @notice THE HOOK IS ON THE 14-BIT TARGET IT WAS MINED FOR.
    ///
    /// @dev THE ADDRESS IS THE PERMISSION SET. Uniswap's
    ///      `Hooks.validateHookPermissions` compares all fourteen flags with
    ///      `!=`, so 0x2044 plus one more bit is not a superset that happens to
    ///      work, it is a different hook the PoolManager calls differently. Four
    ///      readers are asked here and they fail differently: the mask computed
    ///      IN THIS TEST off the deployed address, the hook's own `hookFlags()`,
    ///      the constant it self-checks against in its constructor, and the
    ///      Portal's predicate.
    function test_U1_theHookAddressSatisfiesItsMinedConstraint() public view {
        (,,,, address hook,,,,,) = _record();

        assertEq(hook, R.predictedHook, "the deployed hook is not the address that was mined");
        assertGt(hook.code.length, 0, "the hook has no code");
        assertEq(uint256(uint160(hook) & ArgusV4HookFlags.ALL_MASK), uint256(flagsConst), "off target");
        assertEq(uint256(ArgusV4TaxHook(hook).hookFlags()), uint256(flagsConst), "hook.hookFlags()");
        assertEq(uint256(ArgusV4TaxHook(hook).REQUIRED_FLAGS()), uint256(flagsConst), "REQUIRED_FLAGS");

        (address fromPortal, uint160 mask, bool valid) =
            D.portal.predictHook(creatorAddr, R.tokenSalt, R.hookSalt, TAX_BPS, TAX_BPS);
        assertEq(fromPortal, hook, "the Portal's predicate names a different address");
        assertEq(uint256(mask), uint256(flagsConst), "the Portal reports a different mask");
        assertTrue(valid, "the Portal refuses the address it just deployed");

        // THE CONSTRAINT IS A CONSTRAINT. A neighbouring salt is refused; on a
        // 1-in-16,384 target the odds of eight in a row landing on it are nil,
        // and a predicate that only ever says yes is not a predicate.
        bool sawRefusal;
        for (uint256 i = 1; i <= 8; ++i) {
            (,, bool v) = D.portal
                .predictHook(creatorAddr, R.tokenSalt, bytes32(uint256(R.hookSalt) + i), TAX_BPS, TAX_BPS);
            if (!v) {
                sawRefusal = true;
                break;
            }
        }
        assertTrue(sawRefusal, "eight neighbouring salts were all accepted: the predicate cannot refuse");

        console2.log("hook", hook);
        console2.log("mined in tries", R.tries);
    }

    /// @notice THE HOOK'S NINE IMMUTABLES ARE THE ONES ITS INIT CODE PROMISED.
    ///
    /// @dev All nine enter the CREATE2 preimage, so all nine are inside the
    ///      address. They are read back here anyway, because the hook is the
    ///      only contract in this system that runs on every trade and the pool
    ///      is married to it forever: a `PoolKey` names its hook, so a different
    ///      hook is a different `PoolId` with no liquidity in it.
    function test_U2_theHooksImmutablesAgreeWithThePortalAndTheLaunch() public view {
        (,,,, address hook, address splitter, uint16 buy, uint16 sell,,) = _record();
        ArgusV4TaxHook h = ArgusV4TaxHook(hook);

        assertEq(h.poolManager(), address(D.portal.poolManager()), "hook.poolManager()");
        assertEq(h.portal(), address(D.portal), "hook.portal()");
        assertEq(h.splitter(), splitter, "hook.splitter() is not this launch's splitter");
        assertEq(h.treasury(), D.portal.treasury(), "hook.treasury()");
        assertEq(h.quoteAsset(), D.portal.quoteAsset(), "hook.quoteAsset()");
        assertEq(uint256(h.poolFee()), uint256(D.portal.POOL_FEE()), "hook.poolFee()");
        assertEq(int256(h.tickSpacing()), int256(D.portal.TICK_SPACING()), "hook.tickSpacing()");
        assertEq(uint256(h.buyTaxBps()), uint256(buy), "hook.buyTaxBps() and the record disagree");
        assertEq(uint256(h.sellTaxBps()), uint256(sell), "hook.sellTaxBps() and the record disagree");

        // 🔴 `poolId` IS WRITTEN BY `beforeInitialize` AND BY NOTHING ELSE, so a
        // value here is the PoolManager having really called the hook. That is
        // the difference between a hook that exists and a hook that is bound.
        bytes32 bound = h.poolId();
        assertTrue(bound != bytes32(0), "the hook never bound: the PoolManager did not call it");
        assertEq(bound, D.portal.poolIdFor(R.token, hook), "the hook bound to another pool");
    }

    /// @notice THE LAUNCH RECORD'S TEN FIELDS, EACH CROSS-EXAMINED.
    ///
    /// @dev Every field is checked against a contract that would have to lie the
    ///      same way, not against the parameters `launch` was called with.
    function test_U3_theLaunchRecordIsWhatItShouldBe() public view {
        (
            address creator,
            int24 tickStart,
            bool tokenIsToken0,
            address locker,
            address hook,
            address splitter,
            uint16 buy,
            uint16 sell,
            uint256 positionId,
            int24 tickBond
        ) = _record();

        // 1. The creator is the account that sent the transaction, not the tx
        //    origin and not the Portal.
        assertEq(creator, creatorAddr, "the record names another creator");

        // 2. The opening tick is the curve's answer for this launch's inputs,
        //    recomputed here through the same library the Portal delegatecalls -
        //    which also EXECUTES `ArgusV4Curve` from a second caller.
        assertEq(
            int256(tickStart),
            int256(ArgusV4Curve.tickForFdv(tokenIsToken0, SUPPLY, FDV, D.portal.TICK_SPACING())),
            "tickStart is not the curve's tick for this FDV"
        );
        assertEq(int256(tickStart) % int256(D.portal.TICK_SPACING()), 0, "tickStart is off the grid");

        // 3. The orientation is a fact about two addresses, so it is checked
        //    against them rather than against the salt that was ground for it.
        assertEq(
            tokenIsToken0,
            uint160(R.token) < uint160(quoteConst),
            "the record has the pair the wrong way round"
        );

        // 4 to 6. The three clones, each of which names this Portal back.
        assertEq(ArgusV4HookedLocker(locker).portal(), address(D.portal), "the locker names another portal");
        assertEq(ArgusV4HookedLocker(locker).token(), R.token, "the locker holds another token's position");
        assertEq(ArgusV4HookedLocker(locker).hook(), hook, "the locker names another hook");
        assertEq(
            ArgusV4HookedLocker(locker).positionId(), positionId, "the locker did not bind this position"
        );

        ArgusV4HookedSplitter s = ArgusV4HookedSplitter(payable(splitter));
        assertEq(splitter, R.predictedSplitter, "the splitter is not the predicted address");
        assertEq(s.portal(), address(D.portal), "the splitter names another portal");
        assertEq(s.token(), R.token, "the splitter names another token");
        assertEq(s.hook(), hook, "the splitter names another hook");
        assertEq(s.locker(), locker, "the splitter names another locker");
        assertEq(s.creator(), creatorAddr, "the splitter names another creator");
        assertEq(s.treasury(), D.portal.treasury(), "the splitter names another treasury");
        assertEq(s.poolManager(), pmConst, "the splitter names another venue");
        assertEq(s.stateView(), svConst, "the splitter names another state view");
        assertEq(s.quoteAsset(), quoteConst, "the splitter names another quote asset");
        assertEq(uint256(s.treasuryBps()), uint256(bpsConst), "the reviewed split did not reach the splitter");
        assertEq(uint256(s.creatorBps()), 3_000, "the creator bucket moved");
        assertEq(uint256(s.burnBps()), 2_000, "the burn bucket moved");
        assertEq(uint256(s.dividendBps()), 0, "a dividend bucket appeared on a NONE-mode launch");
        assertEq(uint256(s.liquidityBps()), 5_000, "the liquidity bucket moved");

        // 7 and 8. Both legs, against the hook that charges them.
        assertEq(uint256(buy), uint256(ArgusV4TaxHook(hook).buyTaxBps()), "buy leg");
        assertEq(uint256(sell), uint256(ArgusV4TaxHook(hook).sellTaxBps()), "sell leg");

        // 9. A real ERC-721 on the real PositionManager, owned by the locker.
        assertTrue(positionId != 0, "no position was minted");
        assertEq(
            IV4PositionManager(posmConst).ownerOf(positionId), locker, "the locker does not own the position"
        );
        assertGt(
            uint256(IV4PositionManager(posmConst).getPositionLiquidity(positionId)),
            0,
            "the position is empty"
        );

        // 10. 🔴 THE MILESTONE IS A TICK IN THE POOL'S ORDERING, so a rise in
        //     dollars is a FALL in pool terms in a reversed pair. Asserting
        //     "above" unconditionally would pass here by luck of orientation and
        //     be wrong for half of all launches.
        if (tokenIsToken0) {
            assertGt(int256(tickBond), int256(tickStart), "the milestone is not above the open");
        } else {
            assertLt(int256(tickBond), int256(tickStart), "the milestone is not below the open");
        }
    }

    /// @notice THE THREE CLONES CAME FROM THE IMPLEMENTATIONS THIS RUN DEPLOYED.
    ///
    /// @dev READ OUT OF EACH CLONE'S OWN RUNTIME, not asked of its initializer.
    ///      See {_cloneTarget}. This is the wiring the Portal is completely
    ///      silent about: `lockerImpl` and `splitterImpl` are checked for code
    ///      and nothing else, and a Portal that clones a splitter where a locker
    ///      belongs launches, verifies its own position and locks the entire
    ///      supply somewhere nobody can reach.
    function test_U4_theClonesPointAtTheImplementationsTheRunDeployed() public view {
        (,,, address locker,, address splitter,,,,) = _record();

        assertEq(_cloneTarget(R.token), D.tokenImpl, "the token clone points at another implementation");
        assertEq(_cloneTarget(locker), D.lockerImpl, "the locker clone points at another implementation");
        assertEq(
            _cloneTarget(splitter), D.splitterImpl, "the splitter clone points at another implementation"
        );
        assertEq(R.token, R.predictedToken, "the token is not the predicted address");

        // The tracker is cloned by the TOKEN rather than by the Portal, from the
        // implementation the token implementation names. It is the contract that
        // decides who is diluted, so its venue is read off the tracker itself.
        address tracker = ArgusV4LaunchToken(R.token).rewardTracker();
        if (tracker != address(0)) {
            assertEq(
                _cloneTarget(tracker), D.trackerImpl, "the tracker clone points at another implementation"
            );
            assertEq(
                ArgusV4RewardTracker(payable(tracker)).venue(), pmConst, "the tracker excludes another venue"
            );
        }
    }

    /// @notice THE OPENING BUY RAN, WHICH MEANS `ArgusV4DevBuy` RAN.
    ///
    /// @dev 🔴 THIS IS WHAT MAKES `test_T3`'S SECOND LIBRARY MORE THAN A NAME.
    ///      The DevBuy library is reached only when `launch` carries value, and
    ///      it is DELEGATECALLED - so the code at the linked address runs with
    ///      the Portal's storage, balance, `msg.sender` and reentrancy slot. The
    ///      script's own header records the measurement that makes this
    ///      necessary: with the library replaced by a decoy address, the entire
    ///      73-test deploy rehearsal stayed green, while 27 of the 30 dev-buy
    ///      tests went red. Linking is not executing.
    ///
    ///      The buy is made INSIDE the launch transaction, so it pays no opening
    ///      tax and cannot be front run. It still pays the creator's own tax.
    function test_U5_theOpeningBuyExecutedTheDevBuyLibrary() public view {
        (,,,,, address splitter,,,,) = _record();

        assertGt(IERC20(R.token).balanceOf(creatorAddr), 0, "the dev buy did not execute");
        assertGt(R.spentNative18, 0, "the launch spent nothing: no buy happened");
        assertLe(R.spentNative18, DEV_BUY_NATIVE18, "the launch spent more than it was sent");
        assertEq(
            uint256(D.portal.devBuyMaxBps()),
            uint256(devBuyConst),
            "the ceiling the buy ran under is not reviewed"
        );

        // The Portal keeps nothing. A dev buy that left value behind would be a
        // permanent leak into a contract with no withdraw.
        //
        // 🔴 MEASURED ON THIS FIXTURE THE BUY FILLS COMPLETELY: the creator
        // spends the whole `DEV_BUY_NATIVE18` and `ArgusV4DevBuy`'s refund branch
        // never runs. So this proves "keeps nothing" for the FULL-FILL case only.
        // The partial fill, where `DEV_BUY_MAX_TICK_MOVE` stops the swap and the
        // rest is returned, is `ArgusV4HookedDevBuy.t.sol`'s subject and is not
        // covered here.
        assertEq(address(D.portal).balance, 0, "the Portal is holding value after the launch");
        assertLt(IERC20(R.token).balanceOf(creatorAddr), SUPPLY, "the opening buy took the whole supply");
        console2.log("dev buy spent (native 18dp)", R.spentNative18);
        console2.log("creator tokens", IERC20(R.token).balanceOf(creatorAddr));
        console2.log("splitter", splitter);
    }

    /// @notice THE GETTER STILL RETURNS THE WORD COUNT ITS READERS DECODE BY.
    ///
    /// @dev 🔴 OFF-CHAIN READERS DECODE THIS STRUCT BY POSITION.
    ///      `tools/keeper/lib/lines.mjs` holds a frozen `launchWords`/`lockerWord`
    ///      table and `ark-web/lib/portals.ts` hands viem a hand-written output
    ///      list. A field INSERTED rather than appended moves `lockerWord` onto
    ///      `tokenIsToken0`, and a keeper then sends `collect()` to `0x00..01`:
    ///      nothing reverts, nothing logs, and the number on the screen is simply
    ///      wrong. A raw staticcall is the only way to count the words the ABI
    ///      really returns; the typed getter above cannot see a reshape.
    /// @notice THE POSITION'S OWN POOL KEY NAMES THIS LAUNCH'S HOOK AND PAIR.
    ///
    /// @dev 🔴 `getPoolAndPositionInfo` IS THE ONLY AUTHORITY ON WHICH POOL THE
    ///      LOCKED POSITION SITS IN, and the load-bearing field is `hooks`. A
    ///      `PoolKey` marries a pool to its hook forever: a different hook is a
    ///      different `PoolId` with no liquidity in it, so a position minted
    ///      behind the wrong hook is the whole supply locked into a pool nobody
    ///      trades. Every other assertion in this file reads the hook off a
    ///      contract this deploy created; this one reads it off Uniswap's.
    function test_U7_thePositionsPoolKeyIsThisLaunchs() public view {
        (,, bool tokenIsToken0,, address hook,,,, uint256 positionId,) = _record();

        (V4PoolKey memory key,) = IV4PositionManager(posmConst).getPoolAndPositionInfo(positionId);

        (address c0, address c1) = tokenIsToken0 ? (R.token, quoteConst) : (quoteConst, R.token);
        assertEq(key.currency0, c0, "the position's currency0 is not this launch's");
        assertEq(key.currency1, c1, "the position's currency1 is not this launch's");
        assertEq(uint256(key.fee), uint256(D.portal.POOL_FEE()), "the position is in another fee tier");
        assertEq(int256(key.tickSpacing), int256(D.portal.TICK_SPACING()), "another tick spacing");
        assertEq(key.hooks, hook, "the position sits behind another hook");
        assertEq(keccak256(abi.encode(key)), ArgusV4TaxHook(hook).poolId(), "the hook bound to another pool");
    }

    function test_U6_theLaunchGetterReturnsTheWordCountItsReadersAssume() public view {
        (bool ok, bytes memory ret) =
            address(D.portal).staticcall(abi.encodeWithSignature("launches(address)", R.token));
        assertTrue(ok, "launches(address) did not answer");
        assertEq(ret.length % 32, 0, "launches(address) returned a partial word");
        assertEq(
            ret.length / 32,
            uint256(D.portal.LAUNCH_STRUCT_WORDS()),
            "the launch getter's shape and the count its readers are told disagree"
        );
    }
}
