// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {stdJson} from "forge-std/StdJson.sol";
import {console2} from "forge-std/console2.sol";

import {HookedLineBase} from "./ArgusV4HookedLine.t.sol";
import {ArgusV4HookedPortal, V4HookedLaunchParams} from "../../src/ArgusV4HookedPortal.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "../../src/ArgusV4TaxHook.sol";
import {V4TokenMeta} from "../../src/ArgusV4Portal.sol";

/*//////////////////////////////////////////////////////////////////////////

    THE JAVASCRIPT HOOK-SALT MINER, CHECKED AGAINST THE PORTAL ITSELF

    `tools/hook-salt-miner/` is the reference off-chain miner. The client's
    front-end vendor will write the same derivation in his own stack, and if
    it differs from `ArgusV4HookedPortal`'s by one byte every launch he
    attempts reverts with an error that cannot say why. This file is the
    proof that the JavaScript and the contract agree.

    🔴 THIS SUITE PROVES NOTHING ON ITS OWN AND IS NOT MEANT TO BE RUN ALONE.
    It reads salts that a JavaScript process mined, out of
    `test/fixtures/hook-salt-miner.json`. The generator is
    `tools/hook-salt-miner/prove-hook-salt-miner.mjs`, which runs
    {HookSaltMinerHandshakeTest} first to learn this deployment's live
    derivation inputs, mines against them in JavaScript, writes the fixture,
    and only then runs this suite. Run:

        node tools/hook-salt-miner/prove-hook-salt-miner.mjs

    Running `forge test` alone re-checks the committed fixture, which is
    still worth something - it is the assertion that the contracts have not
    moved under a salt someone measured last week - but the JavaScript did
    not execute, so it is a regression test and not a cross-check.

    ------------------------------------------------------------------
    WHY A FIXTURE RATHER THAN `vm.ffi`
    ------------------------------------------------------------------
    `foundry.toml` sets `ffi = false` and says so twice, deliberately. A
    cross-check is not worth turning arbitrary subprocess execution on for
    every test in the repository, so the JavaScript runs OUTSIDE forge and
    hands its answer in through a file `fs_permissions` already grants read
    access to. The cost is that the fixture can go stale, and {test_A} exists
    to make that a red suite with the regeneration command in the failure
    message rather than a silent pass against a salt for a Portal that no
    longer exists.

    ------------------------------------------------------------------
    WHAT EACH TEST WOULD CATCH
    ------------------------------------------------------------------
    A  the fixture describes THIS deployment - portal, splitter, init code
       hash. Without it every assertion below is about a different contract.
    B  the Portal's own `predictHook` returns the address JavaScript
       predicted, and reports it valid.
    C  the JavaScript agrees with the SOLIDITY miner in `HookedLineBase`,
       which is a separate implementation that already cross-checks itself
       against `predictHook`. Two independent miners and the contract.
    D  a real launch with the JavaScript salt deploys the hook AT the
       predicted address. Prediction is not deployment.
    E-H the four ways a front end gets this wrong, each proven NOT vacuous:
       every rejected salt is first shown to be a perfectly good salt for the
       inputs it was actually mined for.
    I  all four refusals are the SAME error, which is the finding that
       decides the front-end design - see §5 of the report.

//////////////////////////////////////////////////////////////////////////*/

/// @notice Pass one: print this deployment's live derivation inputs so the
///         JavaScript can mine against them.
/// @dev A `view` test that asserts nothing except that the Portal's three
///      miner-facing reads are self-consistent. Its output is parsed by
///      `prove-hook-salt-miner.mjs`; the `HSM:` prefix is the contract.
contract HookSaltMinerHandshakeTest is HookedLineBase {
    /// @dev The tax the happy path launches at, and the DIFFERENT tax the
    ///      negative control mines against. Both are legal (`MAX_TAX_BPS` is
    ///      900), which matters: the control must fail because the salt is for
    ///      the wrong tax, not because the tax itself is refused.
    uint16 internal constant TAX = 500;
    uint16 internal constant OTHER_TAX = 900;

    /// @dev An arbitrary second token salt. It only has to move the splitter.
    bytes32 internal constant OTHER_TOKEN_SALT = bytes32(uint256(0xDEADBEEF));

    function setUp() public {
        _fork();
    }

    function test_handshake_printsTheLiveDerivationInputs() public view {
        bytes32 tokenSalt = _saltFor(creator, true);

        address splitter = portal.predictSplitter(creator, tokenSalt);
        bytes32 initHash = portal.hookInitCodeHash(splitter, TAX, TAX);

        // The three reads a miner needs, and nothing else is needed: the miner
        // never rebuilds the init code. See the Portal at :985.
        console2.log("HSM:portal=%s", vm.toString(address(portal)));
        console2.log("HSM:creator=%s", vm.toString(creator));
        console2.log("HSM:stranger=%s", vm.toString(stranger));
        console2.log("HSM:tokenSalt=%s", vm.toString(tokenSalt));
        console2.log("HSM:taxBps=%s", vm.toString(uint256(TAX)));
        console2.log("HSM:splitter=%s", vm.toString(splitter));
        console2.log("HSM:initCodeHash=%s", vm.toString(initHash));

        // The three negative controls, each of which needs its OWN init code
        // hash because each moves a different input into the derivation.
        //
        // 🔴 THE CALLER ENTERS THE DERIVATION TWICE, WHICH IS THE THING MOST
        // EASILY GOT WRONG. The obvious route is the CREATE2 salt, via
        // `_hookCreate2Salt(msg.sender, hookSalt)`. The second is quieter and
        // just as binding: `_splitterSalt(creator, tokenSalt)` puts the caller
        // into the SPLITTER's clone address, and the splitter is a hook
        // constructor argument, so it is inside the init code as well. This
        // pass originally reused the creator's init code hash here, on the
        // reasoning that "the caller does not enter the init code" - and
        // `test_F`'s non-vacuity assertion refused the salt that produced,
        // because it was not a valid salt for `stranger` either. The
        // measurement corrected the reasoning.
        address strangerSplitter = portal.predictSplitter(stranger, tokenSalt);
        console2.log("HSM:wrongCaller.creator=%s", vm.toString(stranger));
        console2.log("HSM:wrongCaller.splitter=%s", vm.toString(strangerSplitter));
        console2.log(
            "HSM:wrongCaller.initCodeHash=%s",
            vm.toString(portal.hookInitCodeHash(strangerSplitter, TAX, TAX))
        );

        bytes32 taxHash = portal.hookInitCodeHash(splitter, OTHER_TAX, OTHER_TAX);
        console2.log("HSM:wrongTax.taxBps=%s", vm.toString(uint256(OTHER_TAX)));
        console2.log("HSM:wrongTax.initCodeHash=%s", vm.toString(taxHash));

        address otherSplitter = portal.predictSplitter(creator, OTHER_TOKEN_SALT);
        bytes32 saltHash = portal.hookInitCodeHash(otherSplitter, TAX, TAX);
        console2.log("HSM:wrongTokenSalt.tokenSalt=%s", vm.toString(OTHER_TOKEN_SALT));
        console2.log("HSM:wrongTokenSalt.splitter=%s", vm.toString(otherSplitter));
        console2.log("HSM:wrongTokenSalt.initCodeHash=%s", vm.toString(saltHash));

        // ------------------------------------------------------------------
        // 🔴 THE TWO HALVES OF THE INIT CODE, PRINTED SEPARATELY, SO THE FIXTURE
        // CAN BE CHECKED WITHOUT AN RPC.
        // ------------------------------------------------------------------
        // `binding.initCodeHash` above is the number everything in the fixture
        // hangs off, and until now NOTHING could check it except this fork
        // suite. That is what let `87138d9` move the hook, update the pin and
        // `DEPLOYED.md`, and leave the fixture describing a hook that no longer
        // existed - `make verify` stayed green, because it does not run fork
        // tests, and the seven reds sat in a suite needing an RPC to see.
        //
        // The init code is `creationCode ++ abi.encode(nine constructor args)`
        // (`ArgusV4HookedPortal._hookInitCode`). Print BOTH halves and a
        // no-fork test can recompute the hash from this tree's compiled hook and
        // compare - see `test/HookFixtureBinding.t.sol`.
        bytes memory tail = abi.encode(
            address(portal.poolManager()),
            address(portal),
            splitter,
            portal.treasury(),
            portal.quoteAsset(),
            portal.POOL_FEE(),
            portal.TICK_SPACING(),
            TAX,
            TAX
        );

        // 🔴 THE RECONSTRUCTION IS PROVEN AGAINST THE PORTAL RATHER THAN
        // TRUSTED. `tail` is assembled HERE, so it is a second implementation of
        // `_hookInitCode`'s argument list and could drift from it - which is the
        // exact defect class this file exists for. So it is not written to the
        // fixture until the Portal itself agrees that creationCode ++ tail is
        // the init code it would deploy. If an argument is added, reordered or
        // retyped, this goes red here, on the run that generates the fixture,
        // rather than shipping a tail that hashes to nothing.
        assertEq(
            keccak256(abi.encodePacked(type(ArgusV4TaxHook).creationCode, tail)),
            initHash,
            "the handshake's reconstruction of the hook constructor tail disagrees with the Portal's own "
            "_hookInitCode - an argument was added, reordered or retyped"
        );

        console2.log("HSM:hookCreationCodeHash=%s", vm.toString(keccak256(type(ArgusV4TaxHook).creationCode)));
        console2.log("HSM:hookCreationCodeLen=%s", vm.toString(type(ArgusV4TaxHook).creationCode.length));
        console2.log("HSM:hookConstructorArgs=%s", vm.toString(tail));

        // ------------------------------------------------------------------
        // 🔴 THE PORTAL'S OWN DEPLOYMENT INPUTS, SO THE DERIVATION CAN BE
        // REBUILT WITH NO RPC AT ALL. THIS IS WHAT MAKES THE SALTS CHECKABLE.
        // ------------------------------------------------------------------
        // The two halves above bind the fixture's BOOKKEEPING - its record of
        // the hook's creation code and the init code hash. They do not bind one
        // byte of `mined.hookSalt`, `mined.hook` or the four negatives, which
        // are the thing a creator actually pays to mine. An independent audit
        // demonstrated the gap twice on `fix/live-tooling-defects`: a domain
        // separator added to `_hookCreate2Salt` moved every address in the file
        // with `make test` still 607/607 green, and a comment-only edit to the
        // hook plus three hand-patched numbers did the same.
        //
        // Every address in this file is
        //   CREATE2(portal, hookCreate2Salt(creator, hookSalt),
        //           hookInitCodeHash(predictSplitter(creator, tokenSalt), buy, sell))
        // and all three of those are `public` on the Portal. So a no-fork test
        // can re-derive them - IF it can stand a Portal up with these exact
        // immutables, because `address(this)`, `poolManager`, `splitterImpl`,
        // `treasury` and `quoteAsset` all enter the derivation. Printing them is
        // the whole cost of moving that check out of a fork suite nobody runs.
        console2.log("HSM:portalArgs.poolManager=%s", vm.toString(address(portal.poolManager())));
        console2.log("HSM:portalArgs.positionManager=%s", vm.toString(address(portal.positionManager())));
        console2.log("HSM:portalArgs.stateView=%s", vm.toString(address(portal.stateView())));
        console2.log("HSM:portalArgs.tokenImpl=%s", vm.toString(portal.tokenImpl()));
        console2.log("HSM:portalArgs.lockerImpl=%s", vm.toString(portal.lockerImpl()));
        console2.log("HSM:portalArgs.splitterImpl=%s", vm.toString(portal.splitterImpl()));
        console2.log("HSM:portalArgs.quoteAsset=%s", vm.toString(portal.quoteAsset()));
        console2.log("HSM:portalArgs.treasury=%s", vm.toString(portal.treasury()));
        console2.log("HSM:portalArgs.treasuryBps=%s", vm.toString(uint256(portal.treasuryBps())));
        console2.log("HSM:portalArgs.devBuyMaxBps=%s", vm.toString(uint256(portal.devBuyMaxBps())));

        console2.log("HSM:allMask=%s", vm.toString(uint256(ArgusV4HookFlags.ALL_MASK)));
        console2.log("HSM:required=%s", vm.toString(uint256(ArgusV4HookFlags.REQUIRED)));
        console2.log("HSM:end=1");

        // The handshake is only useful if the three reads are consistent with
        // each other, so assert the one relation that ties them: a hash taken
        // over a DIFFERENT splitter must differ, or `tokenSalt` is not in the
        // derivation at all and controls E-H would be measuring nothing.
        assertTrue(splitter != otherSplitter, "two token salts predicted the same splitter");
        assertTrue(initHash != saltHash, "the init code hash does not depend on the splitter");
        assertTrue(initHash != taxHash, "the init code hash does not depend on taxBps");
        assertTrue(strangerSplitter != splitter, "the caller does not move the splitter");
    }
}

/// @notice Pass two: the JavaScript's answers, put to the Portal.
contract HookSaltMinerCrossCheckTest is HookedLineBase {
    using stdJson for string;

    uint16 internal constant TAX = 500;
    uint16 internal constant OTHER_TAX = 900;

    string internal constant FIXTURE = "test/fixtures/hook-salt-miner.json";
    string internal constant REGEN =
        "stale or missing fixture - regenerate with: node tools/hook-salt-miner/prove-hook-salt-miner.mjs";

    string internal fx;

    // Read out of the fixture in `setUp` so every test sees the same values.
    address internal fxPortal;
    address internal fxCreator;
    bytes32 internal fxTokenSalt;
    address internal fxSplitter;
    bytes32 internal fxInitCodeHash;
    bytes32 internal minedSalt;
    address internal minedHook;

    function setUp() public {
        _fork();
        fx = vm.readFile(FIXTURE);

        fxPortal = fx.readAddress(".portal");
        fxCreator = fx.readAddress(".binding.creator");
        fxTokenSalt = fx.readBytes32(".binding.tokenSalt");
        fxSplitter = fx.readAddress(".binding.splitter");
        fxInitCodeHash = fx.readBytes32(".binding.initCodeHash");
        minedSalt = fx.readBytes32(".mined.hookSalt");
        minedHook = fx.readAddress(".mined.hook");
    }

    /*//////////////////////////////////////////////////////////////
        A - THE FIXTURE IS ABOUT THIS DEPLOYMENT
    //////////////////////////////////////////////////////////////*/

    /// @dev Without this every assertion in the file is about some other
    ///      Portal, and a stale fixture would pass B..D by describing a
    ///      consistent world that is not this one.
    function test_A_theFixtureIsBoundToThisDeployment() public view {
        assertEq(fxPortal, address(portal), REGEN);
        assertEq(fxCreator, creator, REGEN);
        assertEq(uint256(fx.readUint(".binding.taxBps")), uint256(TAX), REGEN);
        assertEq(fxSplitter, portal.predictSplitter(fxCreator, fxTokenSalt), REGEN);
        assertEq(fxInitCodeHash, portal.hookInitCodeHash(fxSplitter, TAX, TAX), REGEN);
    }

    /*//////////////////////////////////////////////////////////////
        B - THE PORTAL AGREES WITH THE JAVASCRIPT
    //////////////////////////////////////////////////////////////*/

    function test_B_thePortalAgreesWithTheJavaScriptMinedSalt() public view {
        (address hook, uint160 mask, bool valid) =
            portal.predictHook(fxCreator, fxTokenSalt, minedSalt, TAX, TAX);

        assertEq(hook, minedHook, "the JavaScript miner and the Portal disagree on the address");
        assertTrue(valid, "the Portal does not consider the JavaScript's address valid");
        assertEq(uint256(mask), uint256(ArgusV4HookFlags.REQUIRED), "wrong permission bits");

        // And the salt the JavaScript produced is the one the Portal would
        // actually use, checked against the Portal's own `pure` view rather
        // than against this test's arithmetic.
        assertEq(
            portal.hookCreate2Salt(fxCreator, minedSalt),
            keccak256(abi.encode(fxCreator, minedSalt)),
            "hookCreate2Salt is not keccak256(abi.encode(creator, hookSalt))"
        );
    }

    /*//////////////////////////////////////////////////////////////
        C - TWO INDEPENDENT MINERS AND THE CONTRACT
    //////////////////////////////////////////////////////////////*/

    /// @dev `HookedLineBase._mineHook` is the Solidity miner that already
    ///      exists. It searches from 1 upward and the JavaScript searches from
    ///      random entropy, so they find DIFFERENT salts - which is the point.
    ///      Two different salts that both land on the target, both confirmed by
    ///      `predictHook`, is a much stronger statement than one salt agreeing
    ///      with itself.
    function test_C_theSolidityMinerAndTheJavaScriptMinerAgreeWithThePortal() public view {
        (bytes32 solSalt, address solHook,) = _mineHook(fxCreator, fxTokenSalt, TAX);

        assertTrue(solSalt != minedSalt, "both miners found the same salt - one is not independent");
        assertTrue(solHook != minedHook, "two distinct salts produced one address");

        (address a,, bool aValid) = portal.predictHook(fxCreator, fxTokenSalt, solSalt, TAX, TAX);
        (address b,, bool bValid) = portal.predictHook(fxCreator, fxTokenSalt, minedSalt, TAX, TAX);
        assertEq(a, solHook, "the Solidity miner disagrees with the Portal");
        assertEq(b, minedHook, "the JavaScript miner disagrees with the Portal");
        assertTrue(aValid && bValid, "the Portal refused one of the two mined addresses");

        // Both carry the identical permission set, which is the only property
        // either miner was searching for.
        assertEq(uint160(a) & ArgusV4HookFlags.ALL_MASK, ArgusV4HookFlags.REQUIRED);
        assertEq(uint160(b) & ArgusV4HookFlags.ALL_MASK, ArgusV4HookFlags.REQUIRED);
    }

    /*//////////////////////////////////////////////////////////////
        D - A REAL LAUNCH, END TO END
    //////////////////////////////////////////////////////////////*/

    /// @dev Prediction is not deployment. This is the only test in the file
    ///      that proves the JavaScript's address is where the hook ACTUALLY
    ///      lands, and it is the one that would catch a `predictHook` that had
    ///      drifted from `_deployHook`.
    function test_D_aLaunchWithTheJavaScriptSaltLandsAtThePredictedAddress() public {
        vm.prank(fxCreator);
        address token = portal.launch(
            _params(TAX, [uint16(3000), 2000, 0, 5000]), _meta(), fxTokenSalt, minedSalt
        );

        (,,,, address hook,,,,,) = portal.launches(token);
        assertEq(hook, minedHook, "the deployed hook is not the address JavaScript predicted");
        assertTrue(hook.code.length != 0, "nothing was deployed at the predicted address");
        assertEq(
            uint160(hook) & ArgusV4HookFlags.ALL_MASK,
            ArgusV4HookFlags.REQUIRED,
            "the deployed hook does not carry the permission set"
        );
    }

    /*//////////////////////////////////////////////////////////////
        E-H - THE FOUR NEGATIVE CONTROLS

        Each is proven NOT VACUOUS first: the salt being refused is shown to
        be a perfectly good salt for the inputs it was mined against. A test
        that fed the Portal a random 32 bytes and watched it revert would
        prove only that random bytes are not a mined salt.
    //////////////////////////////////////////////////////////////*/

    function test_E_anUnminedSaltIsRefused() public {
        bytes32 unmined = fx.readBytes32(".negatives.unmined.hookSalt");

        // Not vacuous in the other direction: show that this salt really does
        // MISS the target, and by how much, rather than assuming it does.
        (, uint160 mask, bool valid) = portal.predictHook(fxCreator, fxTokenSalt, unmined, TAX, TAX);
        assertFalse(valid, "the 'unmined' salt is actually on target - the control is broken");
        assertTrue(mask != ArgusV4HookFlags.REQUIRED, "mask is REQUIRED but valid is false");

        bytes4 sel = _launchExpectingFailure(fxCreator, fxTokenSalt, TAX, unmined);
        assertEq(sel, ArgusV4HookedPortal.HookDeployFailed.selector, "wrong refusal");
    }

    /// @dev The derivation wraps `msg.sender`, so salts are not portable between
    ///      wallets. This is the anti-front-running property from the Portal's
    ///      H-1, measured rather than recited.
    ///
    ///      🔴 AND THE CALLER MOVES THE ADDRESS BY TWO INDEPENDENT ROUTES, which
    ///      is asserted below rather than assumed: it is inside the CREATE2 salt
    ///      (`_hookCreate2Salt`) AND inside the init code, because
    ///      `_splitterSalt(creator, tokenSalt)` moves the splitter and the
    ///      splitter is a hook constructor argument. The first draft of the
    ///      handshake mined this control against the creator's init code hash,
    ///      on the assumption that only the first route existed; the
    ///      non-vacuity assertion three lines down is what refused it.
    function test_F_aSaltMinedForAnotherCallerIsRefused() public {
        bytes32 salt = fx.readBytes32(".negatives.wrongCaller.hookSalt");
        address minedFor = fx.readAddress(".negatives.wrongCaller.minedFor");
        assertEq(minedFor, stranger, REGEN);

        // Route two, measured: the same token salt predicts a DIFFERENT splitter
        // for a different caller, so the init code differs as well.
        assertTrue(
            portal.predictSplitter(stranger, fxTokenSalt) != fxSplitter,
            "the caller does not move the splitter"
        );
        assertEq(fx.readAddress(".negatives.wrongCaller.splitter"), portal.predictSplitter(stranger, fxTokenSalt), REGEN);

        // NOT VACUOUS: it is a good salt - for `stranger`.
        (address forStranger,, bool okForStranger) =
            portal.predictHook(stranger, fxTokenSalt, salt, TAX, TAX);
        assertTrue(okForStranger, "the control salt is not valid for the caller it was mined for");
        assertEq(forStranger, fx.readAddress(".negatives.wrongCaller.hook"), REGEN);

        // And it is not a good salt for `creator`.
        (address forCreator,, bool okForCreator) =
            portal.predictHook(fxCreator, fxTokenSalt, salt, TAX, TAX);
        assertFalse(okForCreator, "a salt mined for another wallet was accepted");
        assertTrue(forCreator != forStranger, "the caller does not move the hook address");

        bytes4 sel = _launchExpectingFailure(fxCreator, fxTokenSalt, TAX, salt);
        assertEq(sel, ArgusV4HookedPortal.HookDeployFailed.selector, "wrong refusal");
    }

    /// @dev `taxBps` is a constructor argument, so it is inside the init code the
    ///      address is mined against.
    function test_G_aSaltMinedForAnotherTaxBpsIsRefused() public {
        bytes32 salt = fx.readBytes32(".negatives.wrongTax.hookSalt");
        assertEq(fx.readUint(".negatives.wrongTax.taxBps"), uint256(OTHER_TAX), REGEN);

        (,, bool okAtOtherTax) = portal.predictHook(fxCreator, fxTokenSalt, salt, OTHER_TAX, OTHER_TAX);
        assertTrue(okAtOtherTax, "the control salt is not valid at the tax it was mined for");

        (,, bool okAtTax) = portal.predictHook(fxCreator, fxTokenSalt, salt, TAX, TAX);
        assertFalse(okAtTax, "a salt mined at another taxBps was accepted");

        bytes4 sel = _launchExpectingFailure(fxCreator, fxTokenSalt, TAX, salt);
        assertEq(sel, ArgusV4HookedPortal.HookDeployFailed.selector, "wrong refusal");
    }

    /// @dev The token salt fixes the SPLITTER's clone address, which is also a
    ///      constructor argument. This is the least obvious of the four, and the
    ///      one a front end is most likely to cache across.
    function test_H_aSaltMinedForAnotherTokenSaltIsRefused() public {
        bytes32 salt = fx.readBytes32(".negatives.wrongTokenSalt.hookSalt");
        bytes32 otherTokenSalt = fx.readBytes32(".negatives.wrongTokenSalt.tokenSalt");
        assertTrue(otherTokenSalt != fxTokenSalt, REGEN);

        // The splitter really does move, which is the mechanism under test.
        assertTrue(
            portal.predictSplitter(fxCreator, otherTokenSalt) != fxSplitter,
            "the token salt does not move the splitter"
        );

        (,, bool okAtOther) = portal.predictHook(fxCreator, otherTokenSalt, salt, TAX, TAX);
        assertTrue(okAtOther, "the control salt is not valid for the token salt it was mined for");

        (,, bool okAtOurs) = portal.predictHook(fxCreator, fxTokenSalt, salt, TAX, TAX);
        assertFalse(okAtOurs, "a salt mined for another token salt was accepted");

        bytes4 sel = _launchExpectingFailure(fxCreator, fxTokenSalt, TAX, salt);
        assertEq(sel, ArgusV4HookedPortal.HookDeployFailed.selector, "wrong refusal");
    }

    /*//////////////////////////////////////////////////////////////
        I - THE FINDING THE FRONT-END DESIGN TURNS ON
    //////////////////////////////////////////////////////////////*/

    /// @dev 🔴 ALL FOUR MISTAKES PRODUCE THE IDENTICAL ERROR, AND IT IS NOT
    ///      {HookSaltInvalid}. The hook's own constructor checks its address
    ///      first and refuses to exist, so the CREATE2 returns zero and the
    ///      caller sees {HookDeployFailed} - a bare selector with no arguments,
    ///      carrying nothing about WHICH of the four inputs was wrong. The
    ///      Portal's :1085 already records that `HookSaltInvalid` has n = 0 with
    ///      the shipped hook; this asserts the consequence for a UI.
    ///
    ///      So the chain cannot tell a user what they did wrong, which is why
    ///      `diagnose()` in the miner re-derives each input off chain and why
    ///      §5 of the report says a front end must validate BEFORE it sends.
    function test_I_allFourRefusalsAreTheSameOpaqueError() public {
        bytes4[4] memory sels;
        sels[0] = _launchExpectingFailure(
            fxCreator, fxTokenSalt, TAX, fx.readBytes32(".negatives.unmined.hookSalt")
        );
        sels[1] = _launchExpectingFailure(
            fxCreator, fxTokenSalt, TAX, fx.readBytes32(".negatives.wrongCaller.hookSalt")
        );
        sels[2] = _launchExpectingFailure(
            fxCreator, fxTokenSalt, TAX, fx.readBytes32(".negatives.wrongTax.hookSalt")
        );
        sels[3] = _launchExpectingFailure(
            fxCreator, fxTokenSalt, TAX, fx.readBytes32(".negatives.wrongTokenSalt.hookSalt")
        );

        for (uint256 i; i < 4; ++i) {
            assertEq(sels[i], ArgusV4HookedPortal.HookDeployFailed.selector, "not HookDeployFailed");
        }
        assertTrue(
            sels[0] != ArgusV4HookedPortal.HookSaltInvalid.selector,
            "HookSaltInvalid is reachable after all - the report's section 5 is wrong"
        );
    }

    /*//////////////////////////////////////////////////////////////
        HELPER
    //////////////////////////////////////////////////////////////*/

    /// @dev A raw call rather than `vm.expectRevert`, because the point of E-I
    ///      is to READ the selector and compare four of them, not to assert one
    ///      in advance.
    function _launchExpectingFailure(
        address who,
        bytes32 tokenSalt,
        uint16 taxBps,
        bytes32 hookSalt
    ) internal returns (bytes4 sel) {
        V4HookedLaunchParams memory p = _params(taxBps, [uint16(3000), 2000, 0, 5000]);
        V4TokenMeta memory m = _meta();

        vm.prank(who);
        (bool ok, bytes memory ret) =
            address(portal).call(abi.encodeCall(ArgusV4HookedPortal.launch, (p, m, tokenSalt, hookSalt)));

        assertFalse(ok, "the launch SUCCEEDED with a salt that should have been refused");
        assertTrue(ret.length >= 4, "reverted with no selector");
        sel = bytes4(ret);
    }
}
