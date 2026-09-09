// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";

import {ArgusV4HookedPortal} from "../src/ArgusV4HookedPortal.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "../src/ArgusV4TaxHook.sol";
import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../src/libraries/ArgusUnits.sol";

/*//////////////////////////////////////////////////////////////////////////
    THE EXTRACTION IS PROVED BY EQUALITY, NOT BY READING THE DIFF.

    `_hookInitCode` used to be

        abi.encodePacked(type(ArgusV4TaxHook).creationCode, abi.encode(nine))

    and is now

        abi.encodePacked(_readHookCode(hookStore, hookCodeLength), abi.encode(nine))

    Everything downstream of it - `hookInitCodeHash`, `predictHook`, the CREATE2
    in `_deployHook`, and every hook salt any creator has ever mined - is a pure
    function of the BYTES that expression returns. So the only question worth
    asking is whether the two expressions return the same bytes, and the only
    answer worth having is a byte-for-byte comparison of the two ON THE SAME
    INSTANCE, with the same arguments, in the same call.

    🔴 WHY THE SAME INSTANCE. `address(this)` is inside the preimage. Two
    Portals - one of each shape - CANNOT be compared to each other, because they
    legitimately produce different bytes for the same nominal inputs. Deploying
    one of each and asserting their hashes differ would prove nothing, and
    asserting they are equal would be a test that can never pass. {IdentityPortal}
    therefore carries BOTH expressions, so the comparison holds every input
    fixed including the address.

    THIS FILE NEEDS NO RPC AND NO FORK, deliberately, and for the reason
    `HookCreationCodePin.t.sol` gives at length: `make verify` does not run fork
    tests, so a guard that only lives there is a guard that the person who breaks
    this will not run.
//////////////////////////////////////////////////////////////////////////*/

/// @dev The Portal, plus the two expressions side by side. The `legacy*` body is
///      the PRE-EXTRACTION `_hookInitCode` copied character for character from
///      `origin/arc-chain` at `84467f5`; the `current*` body calls the shipped
///      internal function, so it cannot drift from what production does.
contract IdentityPortal is ArgusV4HookedPortal {
    constructor(
        IV4PoolManager pm,
        IV4PositionManagerPad posm,
        IV4StateView sv,
        address tokenImpl_,
        address lockerImpl_,
        address splitterImpl_,
        address quoteAsset_,
        address treasury_,
        uint16 treasuryBps_,
        uint16 devBuyMaxBps_,
        address admin_
    )
        ArgusV4HookedPortal(
            pm,
            posm,
            sv,
            tokenImpl_,
            lockerImpl_,
            splitterImpl_,
            quoteAsset_,
            treasury_,
            treasuryBps_,
            devBuyMaxBps_,
            admin_
        )
    {}

    /// @dev VERBATIM the body this change replaced. Do not "simplify" it: its
    ///      only value is being the other side of the equality.
    function legacyHookInitCode(address splitter_, uint16 buyTaxBps, uint16 sellTaxBps)
        external
        view
        returns (bytes memory)
    {
        return abi.encodePacked(
            type(ArgusV4TaxHook).creationCode,
            abi.encode(
                address(poolManager),
                address(this),
                splitter_,
                treasury,
                quoteAsset,
                POOL_FEE,
                TICK_SPACING,
                buyTaxBps,
                sellTaxBps
            )
        );
    }

    /// @dev The shipped internal, exposed. Not a copy of it.
    function currentHookInitCode(address splitter_, uint16 buyTaxBps, uint16 sellTaxBps)
        external
        view
        returns (bytes memory)
    {
        return _hookInitCode(splitter_, buyTaxBps, sellTaxBps);
    }
}

/// @dev `stateView.poolManager()` and `tokenImpl.quoteAsset()` are the only two
///      calls the Portal's constructor makes. One stub answers both.
contract CtorStub {
    address public poolManager;

    constructor(address pm) {
        poolManager = pm;
    }

    function quoteAsset() external pure returns (address) {
        return ArgusUnits.USDC;
    }
}

contract PortalHookBlobIdentityTest is Test {
    IdentityPortal internal portal;

    /// @dev 🔴 A SECOND, PLAIN PORTAL, AND IT IS NOT A CONVENIENCE.
    ///      {IdentityPortal} carries `legacyHookInitCode`, which contains the
    ///      literal `type(ArgusV4TaxHook).creationCode` - so the blob IS in ITS
    ///      runtime, by construction, and asking it whether the extraction
    ///      happened is asking the wrong contract. Measured: 24,814 bytes against
    ///      the shipped Portal's 17,594. `test_F` caught this on its first run,
    ///      which is the only reason this contract exists.
    ArgusV4HookedPortal internal plain;

    address internal constant PM = address(0xA11CE);
    address internal constant POSM = address(0xB0DE);
    address internal constant TREASURY = address(0x7EA5);

    /// @dev The store is the FIRST and only thing this Portal's constructor
    ///      creates, so it is at nonce 1. Derived rather than read, because the
    ///      Portal deliberately exposes no getter (see the immutable's natspec),
    ///      and then PROVEN to be the store by {test_F} before anything relies on
    ///      it.
    address internal store;

    function setUp() public {
        address stub = address(new CtorStub(PM));
        portal = new IdentityPortal(
            IV4PoolManager(PM),
            IV4PositionManagerPad(POSM),
            IV4StateView(stub),
            stub,
            stub,
            stub,
            ArgusUnits.USDC,
            TREASURY,
            1_000,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );
        plain = new ArgusV4HookedPortal(
            IV4PoolManager(PM),
            IV4PositionManagerPad(POSM),
            IV4StateView(stub),
            stub,
            stub,
            stub,
            ArgusUnits.USDC,
            TREASURY,
            1_000,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );
        store = vm.computeCreateAddress(address(plain), 1);
    }

    /*//////////////////////////////////////////////////////////////
                    A - THE BYTES ARE THE SAME BYTES
    //////////////////////////////////////////////////////////////*/

    /// @notice The extracted `_hookInitCode` returns EXACTLY what the literal did.
    /// @dev Six input triples rather than one, because three of the nine encoded
    ///      arguments are the ones this function takes - a body that ignored an
    ///      argument would pass on a single row.
    function test_A1_theTwoShapesProduceTheSameBytesForEveryInput() public view {
        address[3] memory splitters =
            [address(0), address(0x5911), 0xFFfFfFffFFfffFFfFFfFFFFFffFFFffffFfFFFfF];
        uint16[2] memory buys = [uint16(0), 1_000];
        uint16[2] memory sells = [uint16(250), 999];

        uint256 rows;
        for (uint256 i; i < splitters.length; ++i) {
            for (uint256 j; j < buys.length; ++j) {
                for (uint256 k; k < sells.length; ++k) {
                    bytes memory legacy = portal.legacyHookInitCode(splitters[i], buys[j], sells[k]);
                    bytes memory current = portal.currentHookInitCode(splitters[i], buys[j], sells[k]);
                    assertEq(current.length, legacy.length, "the extracted init code changed LENGTH");
                    assertEq(current, legacy, "the extracted init code changed BYTES");
                    ++rows;
                }
            }
        }
        assertEq(rows, 12, "CONTROL: the table did not run");
        console2.log("init code bytes", portal.currentHookInitCode(address(0x5911), 500, 500).length);
    }

    /// @notice CONTROL. The comparison above can see a difference.
    /// @dev Without this, `assertEq` on two byte arrays that were both empty -
    ///      or both produced by the same expression twice - would read as a pass.
    ///      One basis point on the SELL leg is the smallest change the preimage
    ///      can carry, and it is 31 zero bytes and one different byte deep inside
    ///      a 6,397-byte array.
    function test_A2_control_oneBasisPointOnOneLegChangesTheBytes() public view {
        bytes memory a = portal.currentHookInitCode(address(0x5911), 500, 500);
        bytes memory b = portal.currentHookInitCode(address(0x5911), 500, 501);
        assertEq(
            a.length, b.length, "CONTROL: the two differ in length, so this is not the assertion it claims"
        );
        assertTrue(
            keccak256(a) != keccak256(b), "CONTROL FAILED: the init code does not depend on the sell leg"
        );

        bytes memory c = portal.currentHookInitCode(address(0x5912), 500, 500);
        assertTrue(
            keccak256(a) != keccak256(c), "CONTROL FAILED: the init code does not depend on the splitter"
        );
    }

    /*//////////////////////////////////////////////////////////////
        B - THE PUBLIC READ A MINER USES IS THAT HASH

        `hookInitCodeHash` is the ONE value a creator mines against. It is
        rebuilt here from the compiler's own copy of the creation code rather
        than from anything the Portal said, so agreement is evidence and not a
        tautology.
    //////////////////////////////////////////////////////////////*/

    function test_B_hookInitCodeHashIsTheIndependentlyBuiltPreimage() public view {
        address splitter = portal.predictSplitter(address(this), bytes32(uint256(7)));

        bytes32 fromPortal = portal.hookInitCodeHash(splitter, 500, 700);
        bytes32 independent = keccak256(
            abi.encodePacked(
                type(ArgusV4TaxHook).creationCode,
                abi.encode(
                    PM,
                    address(portal),
                    splitter,
                    TREASURY,
                    ArgusUnits.USDC,
                    portal.POOL_FEE(),
                    portal.TICK_SPACING(),
                    uint16(500),
                    uint16(700)
                )
            )
        );
        assertEq(fromPortal, independent, "hookInitCodeHash moved: EVERY MINED HOOK ADDRESS HAS MOVED");
    }

    /*//////////////////////////////////////////////////////////////
        C/D - AND THE ADDRESS CREATE2 REALLY PRODUCES

        C is arithmetic: `predictHook` is `keccak256(0xff ++ portal ++ salt ++
        hash)[12:]`. D is not arithmetic - it CREATE2s the hook for real from the
        bytes the Portal handed over, and reads the nine arguments back off the
        deployed contract, which is the only thing that proves the TAIL is
        encoded in the right order as well as the right length.
    //////////////////////////////////////////////////////////////*/

    function test_C_predictHookIsCreate2OverThatHash() public view {
        bytes32 tokenSalt = bytes32(uint256(11));
        bytes32 hookSalt = bytes32(uint256(22));
        address splitter = portal.predictSplitter(address(this), tokenSalt);

        (address predicted,,) = portal.predictHook(address(this), tokenSalt, hookSalt, 500, 700);
        bytes32 h = portal.hookInitCodeHash(splitter, 500, 700);
        address byHand = address(
            uint160(
                uint256(
                    keccak256(
                        abi.encodePacked(
                            bytes1(0xff), address(portal), portal.hookCreate2Salt(address(this), hookSalt), h
                        )
                    )
                )
            )
        );
        assertEq(predicted, byHand, "predictHook is no longer CREATE2 over hookInitCodeHash");
    }

    function test_D_aRealCreate2LandsWhereTheHashSaysAndCarriesTheNineArguments() public {
        address splitter = address(0x5911);
        uint16 buy = 500;
        uint16 sell = 700;

        bytes memory init = portal.currentHookInitCode(splitter, buy, sell);
        bytes32 h = portal.hookInitCodeHash(splitter, buy, sell);
        assertEq(keccak256(init), h, "the Portal's own two reads disagree");

        // Mined against THIS test contract, because CREATE2 below is issued by
        // this contract and the deployer is inside the address. The Portal is the
        // deployer on the real path; `test_C` is what joins the two.
        (bytes32 salt, address predicted, uint256 tries) = _mine(h);
        console2.log("mining tries", tries);

        address deployed;
        assembly ("memory-safe") {
            deployed := create2(0, add(init, 0x20), mload(init), salt)
        }
        assertTrue(deployed != address(0), "the hook refused to exist - see ArgusV4TaxHook's constructor");
        assertEq(deployed, predicted, "CREATE2 did not land where the init-code hash said it would");
        assertEq(
            uint256(uint160(deployed) & ArgusV4HookFlags.ALL_MASK),
            uint256(ArgusV4HookFlags.REQUIRED),
            "the deployed hook does not carry REQUIRED"
        );

        // THE TAIL, READ BACK OFF THE DEPLOYED CONTRACT. A wrong ORDER in the
        // `abi.encode` would produce init code of exactly the right length whose
        // hash is exactly as self-consistent, and nothing above this line could
        // tell. All nine, because eight of nine agreeing is the interesting case.
        ArgusV4TaxHook hook = ArgusV4TaxHook(deployed);
        assertEq(hook.poolManager(), PM, "arg 1 poolManager");
        assertEq(hook.portal(), address(portal), "arg 2 portal");
        assertEq(hook.splitter(), splitter, "arg 3 splitter");
        assertEq(hook.treasury(), TREASURY, "arg 4 treasury");
        assertEq(hook.quoteAsset(), ArgusUnits.USDC, "arg 5 quoteAsset");
        assertEq(uint256(hook.poolFee()), uint256(portal.POOL_FEE()), "arg 6 poolFee");
        assertEq(int256(hook.tickSpacing()), int256(portal.TICK_SPACING()), "arg 7 tickSpacing");
        assertEq(uint256(hook.buyTaxBps()), uint256(buy), "arg 8 buyTaxBps");
        assertEq(uint256(hook.sellTaxBps()), uint256(sell), "arg 9 sellTaxBps");
    }

    /// @notice CONTROL for D. A salt that was not mined does NOT land on target.
    /// @dev Otherwise "the address carries REQUIRED" would be a property of every
    ///      address rather than of the mining.
    function test_D_control_anUnminedSaltDoesNotCarryRequired() public view {
        bytes32 h = portal.hookInitCodeHash(address(0x5911), 500, 700);
        uint256 offTarget;
        for (uint256 i = 1; i <= 32; ++i) {
            address cand = _create2(bytes32(i), h);
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) != ArgusV4HookFlags.REQUIRED) ++offTarget;
        }
        assertEq(offTarget, 32, "CONTROL FAILED: unmined salts are landing on the 14-bit target");
    }

    /*//////////////////////////////////////////////////////////////
        E/F - AND THE BLOB REALLY MOVED

        The three tests above would ALL still pass if this change had done
        nothing at all. These are what make them a measurement of an extraction
        rather than of a Portal.
    //////////////////////////////////////////////////////////////*/

    /// @notice The hook's creation code is NOT in the Portal's runtime, and the
    ///         same search finds it in the store.
    /// @dev 🔴 THE POSITIVE CONTROL IS THE WHOLE TEST. An absence found by a
    ///      search that cannot find anything is not a finding. The identical
    ///      search, in the same run, over the store's runtime, must return a hit
    ///      at offset 1 - and a fabricated needle must return no hit in either.
    function test_F_theBlobLeftThePortalAndIsInTheStore() public view {
        bytes memory needle = type(ArgusV4TaxHook).creationCode;
        bytes memory portalCode = address(plain).code;
        bytes memory storeCode = store.code;

        console2.log("portal runtime", portalCode.length);
        console2.log("harness runtime (carries the legacy literal)", address(portal).code.length);
        console2.log("store  runtime", storeCode.length);
        console2.log("hook creation ", needle.length);

        (bool inPortal,) = _find(portalCode, needle);
        assertFalse(inPortal, "the hook creation code is STILL in the Portal's runtime");

        (bool inStore, uint256 at) = _find(storeCode, needle);
        assertTrue(inStore, "POSITIVE CONTROL FAILED: the search cannot find the blob where it certainly is");
        assertEq(at, 1, "the store's payload does not begin one byte in - the STOP prefix is wrong");
        assertEq(storeCode.length, needle.length + 1, "the store is not exactly STOP ++ creationCode");
        assertEq(uint8(storeCode[0]), 0x00, "the store's first byte is not STOP");
        assertEq(
            keccak256(storeCode),
            keccak256(abi.encodePacked(bytes1(0x00), needle)),
            "the store's runtime is not STOP ++ creationCode"
        );

        // NEGATIVE CONTROL, same search, same run.
        bytes memory fake = new bytes(64);
        fake[0] = 0xDE;
        fake[63] = 0xAD;
        (bool ghost,) = _find(portalCode, fake);
        assertFalse(ghost, "CONTROL FAILED: the search finds a needle that is not there");
        (bool ghost2,) = _find(storeCode, fake);
        assertFalse(ghost2, "CONTROL FAILED: the search finds a needle that is not there");
    }

    /// @notice A CALL to the store halts and returns nothing.
    /// @dev That is what the STOP prefix buys. Without it, calling the store
    ///      would begin executing the hook's CONSTRUCTOR in the store's context -
    ///      which on this hook reverts (it checks its own address), but on any
    ///      future hook is arbitrary code at an address the Portal vouches for.
    function test_G_theStoreIsInertWhenCalled() public {
        // 🔴 THE PRECONDITION IS THE TEST. Without it this passes against an
        // address with NO CODE AT ALL - a CALL to one succeeds and returns
        // nothing, which is byte-for-byte the assertion below. MEASURED: run
        // against `origin/arc-chain`'s Portal, where nothing is created at nonce
        // 1, every assertion in this function passed while `store.code.length`
        // was 0. A test that cannot tell "inert because it halts" from "inert
        // because it is not there" is not testing the STOP prefix.
        assertEq(
            store.code.length,
            type(ArgusV4TaxHook).creationCode.length + 1,
            "there is no store at nonce 1 - this test would pass vacuously against an empty address"
        );

        (bool ok, bytes memory ret) = store.call(hex"");
        assertTrue(ok, "the store reverted rather than halting");
        assertEq(ret.length, 0, "the store returned data");

        (ok, ret) = store.call(abi.encodeWithSignature("anything()"));
        assertTrue(ok, "the store reverted on a call with data");
        assertEq(ret.length, 0, "the store returned data");
    }

    /*//////////////////////////////////////////////////////////////
        H - WHAT THE READ COSTS, AND WHETHER THE STORE IS COLD

        🔴 THE COLD/WARM SPLIT IS THE WHOLE MEASUREMENT. EXTCODECOPY against an
        address not yet in the access list costs 2,600 gas under EIP-2929 and 100
        once it is warm. A launch touches the store exactly once, so on chain it
        pays the COLD price - and any harness that happened to warm the address
        first would report the warm number and under-state the change by 2,500.
        Both are printed, and the gap between them is what says which one a
        measurement elsewhere was actually taking.
    //////////////////////////////////////////////////////////////*/

    /// @notice What the EXTCODECOPY costs, with the store cold and with it warm.
    ///
    /// @dev 🔴 THE PORTAL IS WARMED FIRST, ON PURPOSE, AND THAT IS THE ONLY
    ///      REASON THIS NUMBER MEANS ANYTHING. A naive "first call vs second
    ///      call" measures the store's cold premium PLUS the Portal's own, and
    ///      both are 2,500 - so it reports twice the truth and looks plausible.
    ///      `treasury()` warms `plain` without touching the store, so the two
    ///      readings below differ in exactly one access-list entry.
    ///
    ///      ⚠️ `vm.cool(store)` WAS TRIED FIRST AND IS A NO-OP FOR THIS. With
    ///      forge 1.7.1 the reading after `vm.cool` was 19,397 - identical to the
    ///      warm one, to the gas unit - so the cheatcode did not put the account
    ///      back in the cold set for an EXTCODECOPY. It was caught by an
    ///      assertion written to catch it and is recorded rather than worked
    ///      around silently.
    function test_H_theCostOfOneReadColdAndWarm() public view {
        address splitter = address(0x5911);

        // Warm `plain` WITHOUT touching the store.
        plain.treasury();

        uint256 g0 = gasleft();
        plain.hookInitCodeHash(splitter, 500, 700);
        uint256 storeCold = g0 - gasleft();

        uint256 g1 = gasleft();
        plain.hookInitCodeHash(splitter, 500, 700);
        uint256 storeWarm = g1 - gasleft();

        // ONE COLD STORAGE SLOT, MEASURED SEPARATELY, SO THE NUMBER ABOVE CAN BE
        // DECOMPOSED RATHER THAN ASSERTED AS A LUMP. `predictSplitter` reads
        // exactly one slot - `splitterImpl` - and touches no other account, so
        // its own cold/warm gap IS the EIP-2929 cold-SLOAD premium on this
        // machine. `plain` is already warm from `treasury()` above.
        uint256 g2 = gasleft();
        plain.predictSplitter(address(this), bytes32(uint256(1)));
        uint256 slotCold = g2 - gasleft();

        uint256 g3 = gasleft();
        plain.predictSplitter(address(this), bytes32(uint256(1)));
        uint256 slotWarm = g3 - gasleft();

        console2.log("hookInitCodeHash, store COLD", storeCold);
        console2.log("hookInitCodeHash, store WARM", storeWarm);
        console2.log("cold premium, whole read     ", storeCold - storeWarm);
        console2.log("cold premium, ONE slot       ", slotCold - slotWarm);

        // A LAUNCH PAYS THE COLD PRICE. An ordinary transaction's access list
        // holds tx.origin, the target and the precompiles - not this store - so
        // the one EXTCODECOPY a launch performs is cold. A harness that touched
        // the store earlier in the same frame reports the warm number and
        // under-states the change by this much; `test_MEASURE_2` on the fork does
        // exactly that, because its `setUp` created the store.
        assertGe(storeCold - storeWarm, 2_400, "CONTROL: no cold premium - the store was already warm");

        // 🔴 THE PREMIUM IS NO LONGER 2,600, AND THE REASON IS THE
        // SETTABLE-POINTER CHANGE RATHER THAN ANYTHING ABOUT THE EXTRACTION.
        // `hookStore` and `hookCodeLength` were `immutable` - in the runtime
        // code, free to read - and are now STORAGE, because a pointer that can
        // be set cannot live in code. So one cold read of the blob is now
        //
        //     2,500  the cold ACCOUNT premium on the store (EXTCODECOPY)
        //   + 2,000  cold SLOAD on `hookStore`
        //   + 2,000  cold SLOAD on `hookCodeLength`
        //   = 6,500
        //
        // and the one-slot control above is what makes the two 2,000s a
        // measurement rather than an arithmetic story. Per LAUNCH, once, on a
        // transaction that already deploys five contracts.
        assertLe(
            slotCold - slotWarm, 2_100, "one cold SLOAD is not the EIP-2929 2,000 this decomposition uses"
        );
        assertGe(slotCold - slotWarm, 1_900, "CONTROL: no cold premium on the slot read either");
        assertLe(
            storeCold - storeWarm,
            2_700 + 2 * (slotCold - slotWarm) + 100,
            "the whole-read premium is more than the account plus TWO cold slots - a third slot entered the read"
        );
        assertGe(
            storeCold - storeWarm,
            2_400 + 2 * (slotCold - slotWarm) - 100,
            "the whole-read premium is less than the account plus TWO cold slots - one of them is no longer storage"
        );
    }

    /// @notice What deploying the Portal costs, once.
    /// @dev The store is CREATEd inside the Portal's constructor, so its 6,079
    ///      runtime bytes are paid for at 200 gas each, plus 32,000 for the
    ///      CREATE, plus two keccaks over ~6 kB for the guards. MEASURED rather
    ///      than computed, because the arithmetic leaves out the memory
    ///      expansion, the `store.code` copy and the encodePacked, and a number
    ///      that omits three terms is not a measurement.
    function test_I_whatDeployingThePortalCostsOnce() public {
        address stub = address(new CtorStub(PM));
        uint256 g0 = gasleft();
        new ArgusV4HookedPortal(
            IV4PoolManager(PM),
            IV4PositionManagerPad(POSM),
            IV4StateView(stub),
            stub,
            stub,
            stub,
            ArgusUnits.USDC,
            TREASURY,
            1_000,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );
        console2.log("Portal construction gas", g0 - gasleft());
    }

    /// @notice 🔴 THE ONE THING THIS CHANGE DOES **NOT** PRESERVE BY EQUALITY:
    ///         THE STORE CONSUMES THE PORTAL'S NONCE 1.
    ///
    /// @dev Everything else about a launch is CREATE2 and therefore a pure
    ///      function of code and salt - the token and the splitter are
    ///      `Clones.cloneDeterministic`, the hook is raw CREATE2. `launch()` has
    ///      exactly ONE plain CREATE in it: `Clones.clone(lockerImpl)`. A plain
    ///      CREATE address is `keccak(rlp(sender, nonce))`, so putting a CREATE
    ///      in the constructor moves every locker this Portal will ever produce
    ///      by one nonce.
    ///
    ///      WHY THAT IS BENIGN, STATED AS A BOUND AND NOT AS A REASSURANCE:
    ///      nothing predicts a locker address. There is `predictToken`,
    ///      `predictSplitter` and `predictHook` on the Portal and no
    ///      `predictLocker`; the miner does not touch it; the keeper reads it
    ///      from `launches()` word 3, and the one nonce walk in the tree -
    ///      `walkDeployer` at `tools/keeper/lib/discover.mjs:247`, over
    ///      `contractAddress` from `lib/abi.mjs:183` - walks the DEPLOYER's
    ///      nonces to find pads, not a Portal's to find lockers. The Portal's own
    ///      deploy address is unaffected - the store is created by the Portal, so
    ///      it consumes the PORTAL's nonce and not the deployer's.
    ///
    ///      It is pinned here anyway, because "no address moved" is the headline
    ///      claim of this change and it is true of every address a caller can
    ///      name and false of exactly one that it cannot.
    ///
    /// @dev 🔴 AUDIT F-3, AND THE NUMBER IN THIS TEST'S NAME AND NATSPEC USED TO
    ///      BE WRONG. It said the first locker lands at nonce 2 here and would
    ///      have landed at nonce 1 on `arc-chain`. BOTH WERE WRONG, AND WRONG FOR
    ///      A REASON NOBODY HAD RUN: **CREATE2 CONSUMES THE CREATOR'S NONCE.**
    ///      `_deployParts` performs two CREATE2s before the locker's plain CREATE
    ///      - the splitter's `cloneDeterministic` and the hook's raw `create2` -
    ///      so the ledger is store 1, splitter 2, hook 3, LOCKER 4, token 5.
    ///
    ///      MEASURED IN BOTH TREES rather than reasoned about. On `84467f5`,
    ///      where no store exists: Portal nonce after construction 1, after one
    ///      launch 5, first locker solved by search at nonce 3. On this branch:
    ///      2, 6, and 4. So the shift is +1 - the substantive claim, unchanged -
    ///      and the slots are 3 and 4, not 1 and 2.
    ///
    ///      🔴 AND THE OLD SECOND ASSERTION COULD NOT FAIL. It required
    ///      `computeCreateAddress(plain, 2)` to be empty under the label "CONTROL:
    ///      something already occupies the slot the first locker will take".
    ///      Nonce 2 is consumed by a CREATE2, and nothing a CREATE2 deploys is
    ///      addressable from a nonce, so that address will NEVER hold anything on
    ///      either branch. It was a green assertion about a slot no contract can
    ///      ever occupy. What replaces it is the arithmetic that is actually
    ///      load-bearing here, and the occupancy claim - which needs a real
    ///      launch, and therefore a real PoolManager - is asserted where it can
    ///      be: `HookedNonceLedgerTest.test_N1` in
    ///      `test/fork/ArgusV4HookedLine.t.sol` derives nonce 4 and asserts this
    ///      launch's locker is the contract sitting there.
    function test_J_theStoreTakesNonceOneSoLockerAddressesShiftByOne() public view {
        assertEq(
            store,
            vm.computeCreateAddress(address(plain), 1),
            "the store is not at nonce 1 - the shift below is not one"
        );
        assertGt(store.code.length, 0, "CONTROL: there is nothing at nonce 1 to have taken it");

        // THE PORTAL HAS MADE EXACTLY ONE CREATION AND IT IS THE STORE. This is
        // the whole of the +1: a Portal that leaves construction on nonce 2
        // rather than nonce 1 moves every later plain CREATE up by one, and a
        // Portal that made a SECOND creation in its constructor would move them
        // by two while every assertion above stayed green.
        assertEq(
            vm.getNonce(address(plain)),
            2,
            "the Portal did not leave its constructor on nonce 2 - the shift is not one"
        );

        // 🔴 THE CONTROL THAT REPLACES THE VACUOUS ONE. `getNonce` returning 2
        // is only evidence of a +1 shift if the pre-change Portal leaves its
        // constructor on 1, and `IdentityPortal` is exactly that comparison
        // available in-process: it carries the legacy literal, so its own
        // constructor still deploys the store - which is why the number below
        // is 2 and not 1, and why this is a control on the ARITHMETIC and not a
        // stand-in for the baseline tree. The baseline is measured in
        // `REMEDIATE_HOOK_BLOB_EXTRACTION.md` §F-3 by running this shape at
        // `84467f5`, where it is 1 and the locker is at 3.
        assertEq(
            vm.getNonce(address(portal)),
            2,
            "CONTROL: the harness Portal's ledger disagrees with the plain one"
        );
        assertTrue(
            vm.computeCreateAddress(address(plain), 3) != vm.computeCreateAddress(address(plain), 4),
            "CONTROL: the derivation does not depend on the nonce"
        );
    }

    /*//////////////////////////////////////////////////////////////
                                helpers
    //////////////////////////////////////////////////////////////*/

    function _create2(bytes32 hookSalt, bytes32 initHash) internal view returns (address) {
        return address(
            uint160(
                uint256(
                    keccak256(
                        abi.encodePacked(
                            bytes1(0xff),
                            address(this),
                            keccak256(abi.encode(address(this), hookSalt)),
                            initHash
                        )
                    )
                )
            )
        );
    }

    /// @dev The salt the Portal's `hookCreate2Salt` shape produces, mined for
    ///      THIS contract as deployer. Same loop as `HookedLineBase._mineHook`.
    function _mine(bytes32 initHash) internal view returns (bytes32 salt, address hook, uint256 tries) {
        uint256 fmp;
        assembly ("memory-safe") {
            fmp := mload(0x40)
        }
        for (uint256 i = 1; i < 2_000_000; ++i) {
            address cand = _create2(bytes32(i), initHash);
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == ArgusV4HookFlags.REQUIRED) {
                return (keccak256(abi.encode(address(this), bytes32(i))), cand, i);
            }
            assembly {
                mstore(0x40, fmp)
            }
        }
        revert("no hook salt found");
    }

    /// @dev Substring search with a one-word prefilter and one keccak per
    ///      candidate. A naive O(n*m) over 24 kB and 6 kB is 146 million byte
    ///      comparisons and does not finish.
    function _find(bytes memory hay, bytes memory needle) internal pure returns (bool found, uint256 at) {
        if (needle.length == 0 || hay.length < needle.length) return (false, 0);
        bytes32 head;
        bytes32 want = keccak256(needle);
        uint256 n = needle.length;
        assembly ("memory-safe") {
            head := mload(add(needle, 0x20))
        }
        uint256 last = hay.length - n;
        for (uint256 i; i <= last; ++i) {
            bytes32 w;
            assembly ("memory-safe") {
                w := mload(add(add(hay, 0x20), i))
            }
            if (n >= 32) {
                if (w != head) continue;
            }
            bytes32 got;
            assembly ("memory-safe") {
                got := keccak256(add(add(hay, 0x20), i), n)
            }
            if (got == want) return (true, i);
        }
        return (false, 0);
    }
}
