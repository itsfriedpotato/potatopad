// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, console2} from "forge-std/Test.sol";

import {ArgusV4HookedPortal, V4HookedLaunchParams} from "../../src/ArgusV4HookedPortal.sol";
import {V4TokenMeta} from "../../src/types/ArgusV4Types.sol";
import {ArgusV4HookFlags} from "../../src/ArgusV4TaxHook.sol";
import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArcV4} from "../utils/ArcV4.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";
import {HookedSwapper, PoolKey} from "./ArgusV4HookedLine.t.sol";

/// @title Does the Portal that is ACTUALLY ON CHAIN work?
///
/// @dev 🔴 EVERY OTHER FORK SUITE IN THIS REPO DEPLOYS ITS OWN PORTAL WITH
///      `new ArgusV4HookedPortal(...)`, so all of them test the SOURCE and none
///      of them tests the DEPLOYED INSTANCE. Those are different questions the
///      moment a deploy links a library to a different address, mines a
///      different hook blob, or is handed a constructor argument nobody meant.
///      Portal #5 went out at block 20,081,606 with `tokenCount() == 0`, so
///      until this file ran, "launching works" was an inference from a build,
///      not an observation of the chain.
///
///      IT FORKS AT THE LIVE HEAD, NOT A PIN, and that is deliberate even
///      though it makes the test non-deterministic. A pinned block before
///      20,081,606 does not contain this Portal at all, and a pin after it
///      would go stale the moment the pointers move - which is the entire
///      feature under test. If this file starts failing on a day nobody
///      touched it, the RIGHT first hypothesis is that somebody moved a
///      pointer, not that the test rotted.
contract LivePortal5Test is Test {
    /// The Portal deployed 2026-09-10, block 20,081,606, tx 0xf4276c97.
    ArgusV4HookedPortal internal constant PORTAL =
        ArgusV4HookedPortal(payable(0x07a688a001f416cC433c68Ff56Aa26bC5131Cc6E));

    address internal constant QUOTE = 0x3600000000000000000000000000000000000000;
    address internal constant SAFE = 0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB;

    address internal creator;

    function setUp() public {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"));
        require(block.chainid == 5042, "not Arc mainnet");
        require(address(PORTAL).code.length > 0, "Portal #5 has no code at this block");

        // 🔴 ARC'S NATIVE-USDC PRECOMPILE DOES NOT EXIST IN forge's EVM. USDC is
        // the gas token here and its ERC-20 view at 0x3600 forwards to a
        // precompile at 0x1800, which reverts OpcodeNotFound under a plain fork
        // - so a swap gets all the way through the hook and the token leg and
        // then dies settling the dollar leg. Every fork suite in this repo
        // installs the same shim.
        ArcPrecompiles.install();

        creator = makeAddr("creator");
        // Native USDC is the gas token on Arc at 18dp. A launch pays gas and,
        // with no dev buy, sends no value.
        vm.deal(creator, 100e18);
    }

    /* ------------------------------------------------------------------ */
    /*  A. The instance is the build we think it is                        */
    /* ------------------------------------------------------------------ */

    /// @dev The cheap half, and it is not the interesting half. It proves the
    ///      deploy wired what it printed; it proves nothing about launching.
    function test_A_theDeployedImmutablesAreTheReviewedOnes() public view {
        assertEq(PORTAL.admin(), SAFE, "admin is not the reviewed Safe");
        assertEq(uint256(PORTAL.timelockDelay()), 4 hours, "timelock is not four hours");
        assertEq(uint256(PORTAL.treasuryBps()), 1000, "treasuryBps");
        assertEq(uint256(PORTAL.devBuyMaxBps()), 10_000, "devBuyMaxBps");
        assertEq(PORTAL.quoteAsset(), QUOTE, "quoteAsset");

        assertGt(PORTAL.tokenImpl().code.length, 0, "tokenImpl has no code");
        assertGt(PORTAL.lockerImpl().code.length, 0, "lockerImpl has no code");
        assertGt(PORTAL.splitterImpl().code.length, 0, "splitterImpl has no code");
    }

    /* ------------------------------------------------------------------ */
    /*  B. THE QUESTION: does a launch work on the deployed Portal?         */
    /* ------------------------------------------------------------------ */

    /// @dev 🔴 THIS IS THE ONE THAT MATTERS. It mines a real hook salt against
    ///      the LIVE Portal's own `hookInitCodeHash` - so the blob it grinds
    ///      for is the blob that Portal actually carries, not the one this
    ///      checkout compiles - and then launches through it.
    ///
    ///      A launch with an unmined `hookSalt` REVERTS rather than opening an
    ///      untaxed pool, so a front end that cannot mine cannot launch at all.
    ///      That is why the mining is inside the test rather than assumed.
    function test_B_aLaunchThroughTheLivePortalProducesAWorkingSet() public {
        uint256 before = PORTAL.tokenCount();

        bytes32 tokenSalt = _saltFor(creator, QUOTE, true);
        uint16 tax = 300; // 3% each way
        bytes32 hookSalt = _mineHook(creator, tokenSalt, tax);

        address predictedSplitter = PORTAL.predictSplitter(creator, tokenSalt);

        V4HookedLaunchParams memory p = V4HookedLaunchParams({
            name: "Live Probe",
            symbol: "PROBE",
            totalSupply: 1_000_000_000e18,
            startFdvUsdc6: 2_500e6,
            bondFdvUsdc6: 100_000e6,
            buyTaxBps: tax,
            sellTaxBps: tax,
            creatorBps: 10_000,
            burnBps: 0,
            dividendBps: 0,
            liquidityBps: 0
        });
        V4TokenMeta memory meta = V4TokenMeta({
            imageURI: "ipfs://probe",
            website: "",
            twitter: "",
            telegram: "",
            description: "fork-only probe of the deployed Portal"
        });

        vm.prank(creator);
        address token = PORTAL.launch(p, meta, tokenSalt, hookSalt);

        assertGt(token.code.length, 0, "the token has no code");
        assertEq(PORTAL.tokenCount(), before + 1, "tokenCount did not move");

        (
            address gotCreator,
            ,
            ,
            address locker,
            address hook,
            address splitter,
            ,
            ,
            ,
        ) = PORTAL.launches(token);

        assertEq(gotCreator, creator, "creator not recorded");
        assertGt(hook.code.length, 0, "NO HOOK: the CREATE2 did not land");
        assertGt(splitter.code.length, 0, "NO SPLITTER: the clone did not land");
        assertGt(locker.code.length, 0, "NO LOCKER: the clone did not land");
        assertEq(splitter, predictedSplitter, "the splitter is not where predictSplitter said");

        // The mined address must carry the v4 permission flags or the
        // PoolManager would not call the hook at all, and the tax would be a
        // contract nobody invokes.
        assertEq(
            uint160(hook) & ArgusV4HookFlags.ALL_MASK,
            ArgusV4HookFlags.REQUIRED,
            "the hook address does not carry the required permission flags"
        );

        console2.log("launched token   ", token);
        console2.log("hook             ", hook);
        console2.log("splitter         ", splitter);
        console2.log("locker           ", locker);
    }

    /* ------------------------------------------------------------------ */
    /*  C. The pointer admin, on the deployed instance                     */
    /* ------------------------------------------------------------------ */

    /// @dev The whole reason Portal #5 exists. Nobody but the Safe may queue,
    ///      and even the Safe may not execute early.
    function test_C_pointersAreAdminOnlyAndCannotExecuteEarly() public {
        address stranger = makeAddr("stranger");
        // 🔴 NOT `lockerImpl()` ITSELF. The first draft of this test offered the
        // pointer its own current value and the Portal refused with
        // `PointerUnchanged()` - correctly, and before the auth check could be
        // observed. Any address with code that is not the incumbent will do:
        // `_assertCandidate` checks non-zero, code.length, and difference, and
        // probes no interface. The splitter implementation is a convenient one.
        address candidate = PORTAL.splitterImpl();
        assertTrue(candidate != PORTAL.lockerImpl(), "candidate must differ from the incumbent");

        vm.prank(stranger);
        vm.expectRevert();
        PORTAL.queuePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, candidate);

        vm.prank(SAFE);
        uint64 eta = PORTAL.queuePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, candidate);
        assertEq(uint256(eta), block.timestamp + 4 hours, "eta is not now plus four hours");

        // One second early is still early.
        vm.warp(eta - 1);
        vm.prank(SAFE);
        vm.expectRevert();
        PORTAL.executePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, candidate);

        vm.warp(eta);
        vm.prank(SAFE);
        PORTAL.executePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, candidate);
        assertEq(PORTAL.lockerImpl(), candidate, "the pointer did not take");
    }

    /* ------------------------------------------------------------------ */

    function _mineHook(address who, bytes32 tokenSalt, uint16 taxBps) internal view returns (bytes32) {
        bytes32 initHash = PORTAL.hookInitCodeHash(PORTAL.predictSplitter(who, tokenSalt), taxBps, taxBps);
        uint256 fmp;
        assembly ("memory-safe") {
            fmp := mload(0x40)
        }
        for (uint256 i = 1; i < 2_000_000; ++i) {
            bytes32 hs = bytes32(i);
            bytes32 c2 = keccak256(abi.encode(who, hs));
            address cand =
                address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(PORTAL), c2, initHash)))));
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == ArgusV4HookFlags.REQUIRED) return hs;
            assembly {
                mstore(0x40, fmp)
            }
        }
        revert("no hook salt found");
    }

    function _saltFor(address who, address quote, bool wantTokenIs0) internal view returns (bytes32) {
        for (uint256 i; i < 8192; ++i) {
            try PORTAL.predictToken(who, bytes32(i), address(0xFFFF)) returns (address a) {
                if ((uint160(a) < uint160(quote)) == wantTokenIs0) return bytes32(i);
            } catch {
                continue;
            }
        }
        revert("no token salt found");
    }

    /* ------------------------------------------------------------------ */
    /*  D. Does the money actually move? Tax, accrual, and a real claim.    */
    /* ------------------------------------------------------------------ */

    /// @dev 🔴 THE ANSWER TO "DOES SWEEP / DISTRIBUTE WORK" ON THIS LINE, AND
    ///      THE SHAPE OF THE ANSWER IS DIFFERENT FROM THE OLDER PADS. There is
    ///      no `swapBack()` here and no transfer tax accumulating inside the
    ///      token waiting for somebody to crank it. The hook takes its cut
    ///      INSIDE the swap and routes it to the launch's own splitter, so the
    ///      "does it need cranking" failure that the v3 line has on record
    ///      cannot occur in the same way. What still needs a caller is the
    ///      CLAIM, and `claim(address)` is permissionless, so anybody can pay
    ///      the gas to pay a creator.
    ///
    ///      IT DOES NOT READ `claimableQuote6` BACK AND CALL THAT PROOF. An
    ///      accrual is an unconditional SSTORE that cannot fail, so a test that
    ///      asserted the mapping would still pass against a splitter whose
    ///      `claim` reverts or which credits an address nobody can call from.
    ///      This measures a BALANCE DELTA through the real `claim`.
    function test_D_taxAccruesOnASwapAndTheCreatorCanActuallyClaimIt() public {
        bytes32 tokenSalt = _saltFor(creator, QUOTE, true);
        uint16 tax = 300;
        bytes32 hookSalt = _mineHook(creator, tokenSalt, tax);

        V4HookedLaunchParams memory p = V4HookedLaunchParams({
            name: "Live Probe D",
            symbol: "PROBED",
            totalSupply: 1_000_000_000e18,
            startFdvUsdc6: 2_500e6,
            bondFdvUsdc6: 100_000e6,
            buyTaxBps: tax,
            sellTaxBps: tax,
            creatorBps: 10_000,
            burnBps: 0,
            dividendBps: 0,
            liquidityBps: 0
        });
        V4TokenMeta memory meta =
            V4TokenMeta({imageURI: "", website: "", twitter: "", telegram: "", description: ""});

        vm.prank(creator);
        address token = PORTAL.launch(p, meta, tokenSalt, hookSalt);

        (, , bool tokenIsToken0, , address hook, address splitter, , , , ) = PORTAL.launches(token);

        // A real buy through the PoolManager, against the pool the launch just
        // opened. `zeroForOne` is "spend currency0": buying the token means
        // spending the QUOTE, so it is true exactly when the token is NOT
        // currency0.
        HookedSwapper swp = new HookedSwapper();
        vm.deal(address(swp), 500e18);

        PoolKey memory key = PoolKey({
            currency0: tokenIsToken0 ? token : QUOTE,
            currency1: tokenIsToken0 ? QUOTE : token,
            fee: ArcV4.FEE_1PCT,
            tickSpacing: ArcV4.SPACING_1PCT,
            hooks: hook
        });
        bool zeroForOne = !tokenIsToken0;

        uint256 spend6 = 100e6; // $100
        swp.swap(
            key,
            zeroForOne,
            -int256(spend6),
            zeroForOne ? TickMath.MIN_SQRT_RATIO + 1 : TickMath.MAX_SQRT_RATIO - 1
        );

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(splitter));

        // 🔴 THE CRANK, AND IT IS THE WHOLE ANSWER TO "DOES DISTRIBUTE WORK".
        // The hook routes its cut to the splitter INSIDE the swap, but the
        // splitter holds it as one undivided pot until `distribute()` splits it
        // into per-recipient balances. Before this call `claimableQuote6` is
        // legitimately 0 for everybody and the money is not lost, merely
        // unallocated - which is exactly the shape of the failure the older pad
        // has on record, where nothing ever called the crank and the token
        // behaved like a plain token with an invisible sink.
        //
        // PERMISSIONLESS, like `claim`. Anybody can pay the gas, which is what
        // makes "nobody is running a keeper" a latency problem rather than a
        // loss. Called from a stranger here to prove that rather than assume it.
        address cranker = makeAddr("cranker");
        vm.prank(cranker);
        (uint256 crankedQuote6, ) = sp.distribute();
        assertGt(crankedQuote6, 0, "distribute() moved no quote: the hook never routed a cut");

        // The creator takes 100% of the creator share on this launch
        // (creatorBps 10_000), so a 3% buy tax on $100 should have credited
        // them something. Asserting ">0" rather than an exact figure: the
        // opening anti-snipe schedule and the treasury split both take a cut,
        // and pinning the arithmetic here would be re-deriving the hook's
        // schedule in a test whose subject is whether the money MOVES.
        uint256 accrued = sp.claimableQuote6(creator);
        assertGt(accrued, 0, "NO TAX ACCRUED: the hook did not route to the splitter");

        uint256 b0 = creator.balance;
        // Permissionless on purpose: anybody may pay the gas to pay a creator.
        address stranger = makeAddr("stranger");
        vm.prank(stranger);
        sp.claim(creator);
        uint256 moved6 = (creator.balance - b0) / ArgusUnits.SCALE;

        assertGt(moved6, 0, "CLAIM MOVED NO MONEY");
        assertEq(moved6, accrued, "the claim paid a different figure than it accrued");
        assertEq(sp.claimableQuote6(creator), 0, "the accrual was not cleared");

        console2.log("spent (6dp)        ", spend6);
        console2.log("creator accrued 6dp", accrued);
        console2.log("creator received 6dp", moved6);
    }
}
