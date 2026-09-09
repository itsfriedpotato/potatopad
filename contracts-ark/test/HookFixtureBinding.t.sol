// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

import {ArgusV4HookFlags, ArgusV4TaxHook} from "../src/ArgusV4TaxHook.sol";
import {ArgusV4HookedPortal} from "../src/ArgusV4HookedPortal.sol";
import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../src/ArgusV4Portal.sol";

/// @notice The two constructor answers the Portal demands of its dependencies,
///         with the values in the RUNTIME code so `vm.etch` carries them.
/// @dev `immutable`, not storage: `vm.etch` copies code and never storage, so a
///      stub that answered out of a storage slot would answer zero at the
///      address it was etched to and the rebuild would fail for a reason that
///      has nothing to do with the fixture.
contract StubStateView {
    address public immutable poolManager;

    constructor(address poolManager_) {
        poolManager = poolManager_;
    }
}

contract StubTokenImpl {
    address public immutable quoteAsset;

    constructor(address quoteAsset_) {
        quoteAsset = quoteAsset_;
    }
}

/// @notice A contract whose only property is having code, for the two
///         implementation slots the Portal checks `code.length` on.
contract StubCode {
    uint256 private constant KEEP = 1;

    function alive() external pure returns (uint256) {
        return KEEP;
    }
}

/// @title HookFixtureBindingTest
/// @notice The mining fixture, checked against this tree's compiled hook. NO
///         RPC, NO FORK, so it runs inside `make verify`.
///
/// @dev 🔴 THIS IS THE TEST THAT WAS MISSING, AND ITS ABSENCE IS EXACTLY WHAT
///      LET THE DEFECT SHIP.
///
///      `test/HookCreationCodePin.t.sol`'s header already says the three
///      artifacts move together and names them:
///
///        1. the pin constant,
///        2. the provenance block in `DEPLOYED.md`,
///        3. `test/fixtures/hook-salt-miner.json`.
///
///      Commit `87138d9` moved the hook, updated 1 and 2, and did not
///      regenerate 3. NOTHING WENT RED THAT ANYBODY RAN. The pin test was green
///      - correctly, it describes the SOURCE and the source is what 87138d9
///      updated it to - and the seven reds sat in
///      `test/fork/HookSaltMinerCrossCheck.t.sol`, which needs `ARC_RPC_URL`,
///      which `make verify` does not run and `HOOK_SALT_MINING.md` §4.1 says so.
///
///      So the guard existed and the guard was unreachable. A creator mining
///      against the shipped fixture pays for the mining and receives an address
///      that can never launch, and the only instrument that could say so was
///      behind an RPC.
///
///      ------------------------------------------------------------------
///      WHY THIS IS NOT "A TEST THAT READS THE SAME CONSTANT ON BOTH SIDES"
///      ------------------------------------------------------------------
///      The two sides come from different places and cannot be updated by one
///      edit:
///
///        LEFT   `type(ArgusV4TaxHook).creationCode` - the compiler's output for
///               the sources in this tree, right now.
///        RIGHT  a JSON file written by `prove-hook-salt-miner.mjs`, out of
///               process, from a Portal deployed on an Arc fork.
///
///      Editing the hook moves the LEFT and cannot move the RIGHT. That is the
///      whole property: `assertEq(PINNED, PINNED)` is vacuous, and so is any
///      check where one edit satisfies both sides. Here, the only way to make
///      this green after a hook change is to RE-RUN THE GENERATOR, which is the
///      action that was skipped.
///
///      ------------------------------------------------------------------
///      WHAT EACH ASSERTION CATCHES
///      ------------------------------------------------------------------
///      ------------------------------------------------------------------
///      🔴 A, B, C AND D WERE NOT ENOUGH, AND THE CLAIM ABOVE WAS FALSE FOR
///         THEM. E-H ARE WHY IT IS TRUE NOW.
///      ------------------------------------------------------------------
///      An independent audit of the commit that introduced this file measured
///      that only ONE of A-D compares the fixture to the tree at all (A, and
///      only to the hook); B, C and D are the fixture checking itself. NOTHING
///      bound `mined.hookSalt`, `mined.hook` or the four negatives - which are
///      the product, the thing a creator pays to mine. Two attacks landed, both
///      reproduced in this repository by
///      `tools/remediate-live-tooling/attack-fixture-binding.mjs`:
///
///        A1  ONE line in `src/ArgusV4HookedPortal.sol` - a domain separator
///            added to `_hookCreate2Salt` - moved every address in the file.
///            `make test` EXIT 0, 607/607, THIS SUITE 4/4 GREEN, and the only
///            reds were six fork tests nobody runs. The mined address goes from
///            `0xc2fa…e044` (low bits 0x2044) to `0x26eb…02ed`, which the hook's
///            own constructor refuses: `HookDeployFailed()`.
///        A2  A comment-only edit to `src/ArgusV4TaxHook.sol` plus THREE
///            hand-patched numbers, recomputed with `forge inspect` + `cast
///            keccak` in two shell commands. 607/607 green with every salt dead.
///
///      The fixture's dependency set is wider than the hook. Its generator
///      deploys `ArgusV4HookedPortal` FROM THIS TREE (`ArgusV4HookedLine.t.sol`
///      `_fork`), so `_hookCreate2Salt`, `_splitterSalt`, `POOL_FEE`,
///      `TICK_SPACING`, `splitterImpl` and the Portal's own address are all
///      inputs to every address in the file.
///
///      E-H close that by REBUILDING THE DERIVATION rather than re-hashing the
///      bookkeeping. `binding.portalArgs` records the Portal's ten constructor
///      inputs; this suite stands a Portal up from them, etches it at the
///      recorded address so `address(this)` is right, and asks THE TREE for
///      every answer through three `public` functions - `predictSplitter`,
///      `hookInitCodeHash`, `hookCreate2Salt`. No RPC, no fork, no `ffi`.
///
///      What that costs an attacker: A1 now moves `hookCreate2Salt` and the
///      predicted address stops matching `mined.hook` -> RED. A2 moves
///      `hookInitCodeHash` and the predicted address moves with it -> RED. The
///      only way to be green is a salt that really lands on a masked address
///      for THIS tree, which is mining, which is the action that was skipped.
///
///      A  the fixture's own record of the creation-code hash is this tree's.
///         Catches the hook moving with the fixture left behind - the actual
///         defect. Fails with the regeneration command in the message.
///      B  the fixture's `binding.initCodeHash` - the number every mined salt in
///         the file was mined against - is REDERIVABLE from this tree's hook
///         plus the constructor tail the generator recorded. This is the strong
///         one: A compares a hash the generator wrote down about itself, B
///         recomputes the load-bearing field from the bytecode.
///      C  the tail is the right shape for nine ABI words, so B cannot pass by
///         hashing something malformed.
///
///      B is what makes A more than bookkeeping. A fixture could carry a correct
///      `hookCreationCodeHash` beside an `initCodeHash` from an older run; B
///      would still fire, because the two are tied by keccak and not by
///      convention.
contract HookFixtureBindingTest is Test {
    using stdJson for string;

    string internal constant FIXTURE = "test/fixtures/hook-salt-miner.json";
    string internal constant REGEN =
        "test/fixtures/hook-salt-miner.json is stale: the hook's creation code has moved since it was "
        "written, so EVERY salt in it is dead and a creator mining against it pays for an address that "
        "can never launch. Regenerate with: node tools/hook-salt-miner/prove-hook-salt-miner.mjs "
        "(needs ARC_RPC_URL; broadcasts nothing).";

    /// @dev The hook takes nine constructor arguments, all of them 32-byte
    ///      static ABI words: five addresses, a uint24, an int24 and two uint16.
    ///      See `ArgusV4HookedPortal._hookInitCode`.
    uint256 internal constant HOOK_CTOR_WORDS = 9;

    function test_A_theFixtureRecordsThisTreesHookCreationCode() public view {
        string memory fx = vm.readFile(FIXTURE);
        assertEq(
            fx.readBytes32(".binding.hookCreationCodeHash"),
            keccak256(type(ArgusV4TaxHook).creationCode),
            REGEN
        );
        assertEq(
            fx.readUint(".binding.hookCreationCodeLen"),
            type(ArgusV4TaxHook).creationCode.length,
            REGEN
        );
    }

    function test_B_theFixturesInitCodeHashIsDerivableFromThisTreesHook() public view {
        string memory fx = vm.readFile(FIXTURE);
        bytes memory tail = fx.readBytes(".binding.hookConstructorArgs");

        assertEq(
            keccak256(abi.encodePacked(type(ArgusV4TaxHook).creationCode, tail)),
            fx.readBytes32(".binding.initCodeHash"),
            REGEN
        );
    }

    /// @dev Without this, {test_B} could be satisfied by a `tail` of any length
    ///      that happened to hash correctly with a stale creation code - and
    ///      more practically, an empty or truncated `hookConstructorArgs` would
    ///      make B a statement about a hash nobody derives.
    function test_C_theRecordedConstructorTailIsNineStaticWords() public view {
        string memory fx = vm.readFile(FIXTURE);
        bytes memory tail = fx.readBytes(".binding.hookConstructorArgs");
        assertEq(tail.length, HOOK_CTOR_WORDS * 32, "the hook's constructor tail is nine 32-byte words");
    }

    /// @dev The fixture's `binding.splitter` is a hook constructor argument, so
    ///      it sits INSIDE the tail at word 2 (poolManager, portal, splitter).
    ///      Asserting it here ties the two records in the fixture together: a
    ///      hand-edited `splitter` field beside an untouched tail is caught, and
    ///      the file says "Do not hand-edit" precisely because someone will.
    function test_D_theRecordedSplitterIsTheOneInsideTheRecordedTail() public view {
        string memory fx = vm.readFile(FIXTURE);
        bytes memory tail = fx.readBytes(".binding.hookConstructorArgs");
        require(tail.length >= 96, "tail too short to hold three words");

        bytes32 third;
        // solhint-disable-next-line no-inline-assembly
        assembly {
            third := mload(add(tail, 96))
        }
        assertEq(
            address(uint160(uint256(third))),
            fx.readAddress(".binding.splitter"),
            "binding.splitter is not the splitter inside binding.hookConstructorArgs"
        );
    }

    // ---------------------------------------------------------------------
    // E - H: THE SALTS, RE-DERIVED THROUGH THIS TREE'S OWN PORTAL
    // ---------------------------------------------------------------------

    string internal constant REMINE =
        "the fixture's salts do not derive from this tree. A hook, Portal or fixture edit has moved "
        "the derivation, so EVERY salt in test/fixtures/hook-salt-miner.json is dead and a creator "
        "mining against it pays for an address that can never launch. This cannot be repaired by "
        "editing the file: the salts must be RE-MINED. Regenerate with: node "
        "tools/hook-salt-miner/prove-hook-salt-miner.mjs (needs ARC_RPC_URL; broadcasts nothing).";

    /// @dev The Portal, rebuilt from `binding.portalArgs` and ETCHED at the
    ///      recorded address.
    ///
    ///      🔴 THE ETCH IS NOT A SHORTCUT, IT IS THE POINT. `address(this)` is
    ///      inside `_hookInitCode`'s argument list and inside every CREATE2
    ///      preimage, so a Portal standing at any other address derives
    ///      different addresses and would prove nothing about this fixture. The
    ///      immutables come from the constructor, which runs locally with the
    ///      recorded inputs, so the etched runtime code carries exactly the
    ///      poolManager, splitterImpl, treasury and quoteAsset the generator's
    ///      fork deployment had.
    ///
    ///      The five inputs that do NOT enter the derivation
    ///      (`positionManager`, `stateView`, `tokenImpl`, `lockerImpl` and the
    ///      two bps) still have to satisfy the constructor, so stubs are etched
    ///      at their recorded addresses. That keeps every immutable at its
    ///      recorded value: the rebuild differs from the generator's Portal in
    ///      the CODE BEHIND four addresses it never calls, and in nothing else.
    function _rebuiltPortal(string memory fx) internal returns (ArgusV4HookedPortal) {
        address poolManager = fx.readAddress(".binding.portalArgs.poolManager");
        address positionManager = fx.readAddress(".binding.portalArgs.positionManager");
        address stateView = fx.readAddress(".binding.portalArgs.stateView");
        address tokenImpl = fx.readAddress(".binding.portalArgs.tokenImpl");
        address lockerImpl = fx.readAddress(".binding.portalArgs.lockerImpl");
        address splitterImpl = fx.readAddress(".binding.portalArgs.splitterImpl");
        address quoteAsset = fx.readAddress(".binding.portalArgs.quoteAsset");
        address treasury = fx.readAddress(".binding.portalArgs.treasury");
        uint16 treasuryBps = uint16(fx.readUint(".binding.portalArgs.treasuryBps"));
        uint16 devBuyMaxBps = uint16(fx.readUint(".binding.portalArgs.devBuyMaxBps"));

        // 🔴 MOVE THIS CONTRACT'S NONCE PAST THE GENERATOR'S. The recorded
        // addresses are CREATE addresses of the fork test contract at nonces
        // 1-7, and a forge test contract starts at the same address with the
        // same nonce - so deploying the stubs here walks straight into them and
        // the Portal creation dies `CreateCollision` on `tokenImpl`. Measured,
        // not anticipated: that is exactly how this function failed first.
        vm.setNonce(address(this), 4096);

        vm.etch(stateView, address(new StubStateView(poolManager)).code);
        vm.etch(tokenImpl, address(new StubTokenImpl(quoteAsset)).code);
        vm.etch(lockerImpl, address(new StubCode()).code);
        vm.etch(splitterImpl, address(new StubCode()).code);

        // 🔴 THE CONSTRUCTOR IS PART OF THE CHECK. It refuses a quote asset that
        // is not `ArgusUnits.USDC`, so a fixture generated against a different
        // quote asset cannot be rebuilt here at all - it reverts `InvalidConfig`
        // rather than passing quietly.
        ArgusV4HookedPortal built = new ArgusV4HookedPortal(
            IV4PoolManager(poolManager),
            IV4PositionManagerPad(positionManager),
            IV4StateView(stateView),
            tokenImpl,
            lockerImpl,
            splitterImpl,
            quoteAsset,
            treasury,
            treasuryBps,
            devBuyMaxBps,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );

        address recorded = fx.readAddress(".portal");
        vm.etch(recorded, address(built).code);

        // 🔴 THE STORAGE HAS TO BE COPIED TOO, AND IT DID NOT USED TO. `vm.etch`
        // copies CODE AND NEVER STORAGE - this file's own `StubStateView` note
        // says so at the top - and until the settable-pointer change every value
        // this rebuild depends on was an `immutable`, i.e. it lived in the code
        // and the etch carried it for free. `lockerImpl`, `splitterImpl`,
        // `hookStore` and `hookCodeLength` are now storage, so the etched Portal
        // read four zeroes and every derivation below came out garbage. It failed
        // LOUDLY, with this file's own re-mine message, which is the failure mode
        // this file was built to produce - but the cause was the instrument, not
        // the fixture.
        //
        // 0..7 RATHER THAN THE FOUR THAT MATTER, so an appended slot is carried
        // rather than silently dropped, and the two assertions below are what
        // makes a missed one loud instead.
        for (uint256 i; i < 8; ++i) {
            vm.store(recorded, bytes32(i), vm.load(address(built), bytes32(i)));
        }

        // THE CONTROL ON THE COPY. These two calls are the whole surface the rest
        // of this file derives from, and between them they consume every slot the
        // loop above carries: `splitterImpl` (the CREATE2 half) and
        // `hookStore` + `hookCodeLength` (the blob half). If the loop ever stops
        // covering a slot one of them needs, this says so in one sentence instead
        // of appearing as a dead fixture.
        assertEq(
            ArgusV4HookedPortal(recorded).splitterImpl(),
            built.splitterImpl(),
            "the etch did not carry splitterImpl: vm.etch copies code, not storage"
        );
        // NOT `built`'s ANSWER - THE COMPILER'S. The hook's init code contains
        // the PORTAL'S OWN ADDRESS as its second constructor argument, so
        // `built` and `recorded` disagree here for a correct reason and
        // comparing them would fail on a Portal whose store carried perfectly.
        // Measured, not anticipated: that comparison was written first and it is
        // what failed. The preimage below is rebuilt from
        // `type(ArgusV4TaxHook).creationCode` with `recorded` in that slot, which
        // is the same independent-preimage move test B makes and the only shape
        // that isolates the storage carry from the address.
        assertEq(
            ArgusV4HookedPortal(recorded).hookInitCodeHash(splitterImpl, 500, 700),
            keccak256(
                abi.encodePacked(
                    type(ArgusV4TaxHook).creationCode,
                    abi.encode(
                        poolManager,
                        recorded,
                        splitterImpl,
                        treasury,
                        quoteAsset,
                        uint24(10_000),
                        int24(200),
                        uint16(500),
                        uint16(700)
                    )
                )
            ),
            "the etch did not carry the hook store: vm.etch copies code, not storage"
        );

        return ArgusV4HookedPortal(recorded);
    }

    /// @dev E. The two derived values the whole file hangs off, computed by the
    ///      tree rather than re-hashed from the fixture's own bytes.
    ///      `predictSplitter` binds `_splitterSalt`, `SPLITTER_SALT_DOMAIN` and
    ///      `splitterImpl`; `hookInitCodeHash` binds `_hookInitCode`'s argument
    ///      ORDER and TYPES, `POOL_FEE`, `TICK_SPACING`, and the compiled hook.
    ///      B proves `initCodeHash == keccak(creationCode ++ tail)`; this proves
    ///      the tail is the one THIS Portal would build.
    function test_E_thisTreesPortalReproducesTheRecordedSplitterAndInitCodeHash() public {
        string memory fx = vm.readFile(FIXTURE);
        ArgusV4HookedPortal p = _rebuiltPortal(fx);

        address creator = fx.readAddress(".binding.creator");
        bytes32 tokenSalt = fx.readBytes32(".binding.tokenSalt");
        uint16 tax = uint16(fx.readUint(".binding.taxBps"));

        assertEq(p.predictSplitter(creator, tokenSalt), fx.readAddress(".binding.splitter"), REMINE);
        assertEq(
            p.hookInitCodeHash(fx.readAddress(".binding.splitter"), tax, tax),
            fx.readBytes32(".binding.initCodeHash"),
            REMINE
        );
    }

    /// @dev F. THE ONE THAT KILLS BOTH ATTACKS. The mined salt, put through the
    ///      tree's own derivation, must land on the recorded address AND that
    ///      address must carry the permission bits, because an address that
    ///      derives correctly but misses the mask is a hook the constructor
    ///      refuses to be.
    function test_F_theMinedSaltDerivesToTheRecordedHookAndCarriesTheFlagBits() public {
        string memory fx = vm.readFile(FIXTURE);
        ArgusV4HookedPortal p = _rebuiltPortal(fx);

        (address hook, uint160 mask, bool valid) = p.predictHook(
            fx.readAddress(".binding.creator"),
            fx.readBytes32(".binding.tokenSalt"),
            fx.readBytes32(".mined.hookSalt"),
            uint16(fx.readUint(".binding.taxBps")),
            uint16(fx.readUint(".binding.taxBps"))
        );
        assertEq(hook, fx.readAddress(".mined.hook"), REMINE);
        assertEq(uint256(mask), uint256(ArgusV4HookFlags.REQUIRED), REMINE);
        assertTrue(valid, REMINE);
    }

    /// @dev G. NON-VACUITY, AND IT IS THE HALF THAT IS EASY TO SKIP. Each
    ///      negative must be a PERFECTLY GOOD salt for the inputs it was mined
    ///      for - otherwise H would pass against four salts that are simply
    ///      broken, and would be measuring nothing about the derivation.
    function test_G_everyNegativeIsAGoodSaltForTheInputsItWasMinedFor() public {
        string memory fx = vm.readFile(FIXTURE);
        ArgusV4HookedPortal p = _rebuiltPortal(fx);

        address creator = fx.readAddress(".binding.creator");
        bytes32 tokenSalt = fx.readBytes32(".binding.tokenSalt");
        uint16 tax = uint16(fx.readUint(".binding.taxBps"));

        _good(p, fx, ".negatives.wrongCaller", fx.readAddress(".negatives.wrongCaller.minedFor"), tokenSalt, tax);
        _good(p, fx, ".negatives.wrongTax", creator, tokenSalt, uint16(fx.readUint(".negatives.wrongTax.taxBps")));
        _good(
            p, fx, ".negatives.wrongTokenSalt", creator,
            fx.readBytes32(".negatives.wrongTokenSalt.tokenSalt"), tax
        );

        // `unmined` is the one negative that is NOT good anywhere: it was drawn
        // at random and kept BECAUSE it misses. It still has to derive to the
        // recorded address, which is what makes it a control on the mask rather
        // than on the arithmetic.
        (address u, , bool uValid) = p.predictHook(
            creator, tokenSalt, fx.readBytes32(".negatives.unmined.hookSalt"), tax, tax
        );
        assertEq(u, fx.readAddress(".negatives.unmined.hook"), REMINE);
        assertFalse(uValid, "the `unmined` negative is a VALID salt - it cannot control anything");
    }

    function _good(
        ArgusV4HookedPortal p,
        string memory fx,
        string memory key,
        address creator,
        bytes32 tokenSalt,
        uint16 tax
    ) internal view {
        (address hook, , bool valid) = p.predictHook(
            creator, tokenSalt, fx.readBytes32(string.concat(key, ".hookSalt")), tax, tax
        );
        assertEq(hook, fx.readAddress(string.concat(key, ".hook")), REMINE);
        assertTrue(valid, string.concat(key, " is not a valid salt for the inputs it was mined for"));

        // And the splitter each negative moves is the one the Portal derives for
        // those inputs, which is the mechanism the negative exists to
        // demonstrate. `wrongTax` moves no splitter, so it records none.
        if (keccak256(bytes(key)) != keccak256(bytes(".negatives.wrongTax"))) {
            assertEq(p.predictSplitter(creator, tokenSalt), fx.readAddress(string.concat(key, ".splitter")), REMINE);
        }
    }

    /// @dev H. And the refusal: under the HAPPY-PATH inputs, every one of the
    ///      four lands on an address without the permission bits, which is the
    ///      `HookDeployFailed()` a front end that mined against the wrong inputs
    ///      would get on chain.
    function test_H_everyNegativeIsRefusedUnderTheHappyPathInputs() public {
        string memory fx = vm.readFile(FIXTURE);
        ArgusV4HookedPortal p = _rebuiltPortal(fx);

        address creator = fx.readAddress(".binding.creator");
        bytes32 tokenSalt = fx.readBytes32(".binding.tokenSalt");
        uint16 tax = uint16(fx.readUint(".binding.taxBps"));

        string[4] memory keys = [
            ".negatives.unmined",
            ".negatives.wrongCaller",
            ".negatives.wrongTax",
            ".negatives.wrongTokenSalt"
        ];
        for (uint256 i; i < keys.length; ++i) {
            (, , bool valid) =
                p.predictHook(creator, tokenSalt, fx.readBytes32(string.concat(keys[i], ".hookSalt")), tax, tax);
            assertFalse(valid, string.concat(keys[i], " is accepted on the happy path - it refuses nothing"));
        }
    }
}
