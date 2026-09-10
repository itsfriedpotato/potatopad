// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {DeployArgusV4Hooked} from "../../script/DeployArgusV4Hooked.s.sol";
import {ArgusV4LaunchConfig} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4DevBuy} from "../../src/libraries/ArgusV4DevBuy.sol";

/// @dev Exposes the one assertion under test. Nothing else is needed: the guard
///      takes an address and reads nothing off `this`, which is what lets both
///      arms run with no fork, no RPC and no deployment.
contract DevBuyLibraryHarness is DeployArgusV4Hooked {
    function assertDevBuyLibrary(address lib) external view {
        _assertDevBuyLibrary(lib);
    }

    /// @dev The WHOLE preflight, so the guard can be shown to be WIRED IN and not
    ///      merely present. A guard nothing calls and a guard that works read
    ///      identically from the assertion's own tests.
    function preflight(Config memory c) external view {
        _preflight(c);
    }

    function goodConfig() external pure returns (Config memory) {
        return Config({
            treasury: address(0xBEEF),
            treasuryBps: INTENDED_TREASURY_BPS,
            devBuyMaxBps: INTENDED_DEV_BUY_MAX_BPS,
            admin: INTENDED_ADMIN
        });
    }

    function pinned() external pure returns (address pm, address posm, address sv, address quote) {
        return (POOL_MANAGER, POSITION_MANAGER, STATE_VIEW, QUOTE_ASSET);
    }

    /// @dev P10d's subject. Exposed rather than retyped here, so the fixture
    ///      cannot etch code at an address the preflight is not checking.
    function intendedAdmin() external pure returns (address) {
        return INTENDED_ADMIN;
    }

    function minDeployerBalance() external pure returns (uint256) {
        return MIN_DEPLOYER_BALANCE;
    }

    function arcChainId() external pure returns (uint256) {
        return ARC_CHAIN_ID;
    }
}

/// @title DeployHookedDevBuyLibraryTest
/// @notice The deploy script's guard on the DELEGATECALL library, shown to
///         accept the real one and refuse three impostors.
///
/// @dev 🔴 THIS IS A UNIT TEST AND THAT IS THE POINT. Every other test of
///      `script/DeployArgusV4Hooked.s.sol` is in `test/fork/` and needs an RPC,
///      and `make verify` does not run fork tests. The blind spot this guard
///      closes was found by running the whole 73-test deploy rehearsal against a
///      decoy library address and watching it go GREEN, so a guard that only
///      goes red where nobody looks would be the same defect in a new place.
///
///      ------------------------------------------------------------------
///      WHY THERE ARE THREE REFUSALS AND NOT ONE
///      ------------------------------------------------------------------
///      They fail for three different reasons, and only the first is caught by
///      the `code.length` check that any reviewer would write first:
///
///        1. `0x...DeaDBeef` - NO CODE. This is the exact decoy the audit
///           measured with. A DELEGATECALL to a codeless address SUCCEEDS and
///           returns empty, so the opening buy would take the creator's native
///           and do nothing at all with it.
///        2. A REAL, LIVE CONTRACT that is simply not this library. It has code,
///           so a length check welcomes it, and what it buys is arbitrary code
///           running against the Portal's storage and balance.
///        3. THE LIBRARY'S OWN CODE, AT SOMEBODY ELSE'S ADDRESS. Byte-identical
///           to the real thing except for the twenty bytes of the `PUSH20` guard
///           the linker wrote. This is the case a "skip the prologue and compare
///           the tail" check would ACCEPT, and it is refused here because the
///           splice requires the deployed guard to name its own address.
contract DeployHookedDevBuyLibraryTest is Test {
    DevBuyLibraryHarness internal harness;

    /// @dev The measured decoy, character for character.
    address internal constant DECOY = 0x00000000000000000000000000000000DeaDBeef;

    function setUp() public {
        harness = new DevBuyLibraryHarness();
    }

    /// THE GREEN ARM. Without this the three refusals below prove only that the
    /// guard refuses things, which any `require(false)` does.
    function test_L1_theRealLinkedLibraryIsAccepted() public view {
        assertGt(
            address(ArgusV4DevBuy).code.length,
            0,
            "forge did not link and deploy ArgusV4DevBuy for this run: the green arm would be vacuous"
        );
        harness.assertDevBuyLibrary(address(ArgusV4DevBuy));
    }

    /// REFUSAL 1: the measured decoy. No code.
    function test_L2_aCodelessAddressIsRefused() public {
        assertEq(DECOY.code.length, 0, "the decoy has code, so this arm tests the wrong branch");
        vm.expectRevert(bytes("the ArgusV4DevBuy library address has no code"));
        harness.assertDevBuyLibrary(DECOY);
    }

    /// REFUSAL 2: 🔴 THE ONE A LENGTH CHECK WELCOMES. A real deployed contract,
    /// asserted to have code first so the reader can see that `code.length > 0`
    /// is satisfied and the refusal comes from the identity check instead.
    function test_L3_aWrongButRealContractIsRefused() public {
        address impostor = address(new ArgusV4LaunchConfig());
        assertGt(impostor.code.length, 0, "the impostor has no code, so this arm is the previous one");

        vm.expectRevert(
            bytes("the address linked as ArgusV4DevBuy does not hold this repository's ArgusV4DevBuy")
        );
        harness.assertDevBuyLibrary(impostor);
    }

    /// REFUSAL 3: the library's own bytes, relocated. Everything matches except
    /// the twenty bytes of the self-address guard, which still names the address
    /// the code was deployed at rather than the one it is being read from.
    function test_L4_theLibrarysOwnCodeAtAnotherAddressIsRefused() public {
        address relocated = address(0xC0FFEE);
        vm.etch(relocated, address(ArgusV4DevBuy).code);

        assertEq(
            keccak256(relocated.code),
            keccak256(address(ArgusV4DevBuy).code),
            "the relocated copy is not byte-identical, so this arm proves something else"
        );

        vm.expectRevert(
            bytes("the address linked as ArgusV4DevBuy does not hold this repository's ArgusV4DevBuy")
        );
        harness.assertDevBuyLibrary(relocated);
    }

    /*//////////////////////////////////////////////////////////////////////
        L6 / L7 - IS IT WIRED IN?

        🔴 THE FOUR TESTS ABOVE CALL THE GUARD DIRECTLY, SO THEY ARE ALL GREEN
        FOR A GUARD NOTHING CALLS. That is the exact failure this whole item
        is about: `_assertPortalArguments` was a correct, well-tested list of
        twelve requires that said nothing about the library, and the deploy
        went green against a decoy. A guard present but unreached and a guard
        working are indistinguishable from the assertion's own tests.

        So these two drive the REAL `_preflight`, end to end, and vary the one
        thing a test can vary about a linked library: the CODE AT ITS ADDRESS.
        `vm.etch` is what makes that possible without a fork and without the
        `--libraries` flag the shell would otherwise have to supply.

        The preconditions P1-P12 are mocked rather than forked, and each mock
        is the cheapest thing that satisfies exactly one of them. If a future
        precondition is added ahead of P13 this setup stops being sufficient
        and these tests go red on ITS message, which names it - a red that
        says "the fixture is short one mock", not "the guard broke".
    //////////////////////////////////////////////////////////////////////*/

    /// @dev Everything P1 to P12 asks for, and nothing else.
    function _satisfyEveryPreconditionBeforeP13() internal {
        (address pm, address posm, address sv, address quote) = harness.pinned();

        vm.chainId(harness.arcChainId());

        // P2-P5 want code. One `STOP` byte is code.
        vm.etch(pm, hex"00");
        vm.etch(posm, hex"00");
        vm.etch(sv, hex"00");
        vm.etch(quote, hex"00");

        // P6 and P7: the two cross-links, both answering the pinned PoolManager.
        vm.mockCall(sv, abi.encodeWithSignature("poolManager()"), abi.encode(pm));
        vm.mockCall(posm, abi.encodeWithSignature("poolManager()"), abi.encode(pm));

        // P12: six decimals on the quote asset.
        vm.mockCall(quote, abi.encodeWithSignature("decimals()"), abi.encode(uint256(6)));

        // P9: the deployer's gas floor. `msg.sender` inside the preflight is
        // this test contract, because it is what calls the harness.
        vm.deal(address(this), harness.minDeployerBalance());

        // P10d: the admin must be a CONTRACT, because the reviewed admin is a
        // 2-of-3 SafeL2 and an EOA there would be a single key holding the only
        // privileged role on the line. One `STOP` byte is code, the same way
        // P2-P5 are satisfied above - this fixture proves the preflight is
        // REACHED, not that the Safe is a Safe, and P10d does not claim to
        // either.
        vm.etch(harness.intendedAdmin(), hex"00");
    }

    /// THE GREEN ARM OF THE WIRING. The whole preflight passes with the real
    /// library linked, which is what makes L7's revert attributable to P13
    /// rather than to a fixture that was never going to get that far.
    function test_L6_theWholePreflightPassesWithTheRealLibrary() public {
        _satisfyEveryPreconditionBeforeP13();
        DeployArgusV4Hooked.Config memory c = harness.goodConfig();
        harness.preflight(c);
    }

    /// 🔴 THE ONE THAT PROVES THE GUARD IS REACHED. Identical to L6 except that
    /// the linked library address is made to hold somebody else's code, which is
    /// the on-chain shape of a wrong `--libraries` flag. Nothing else about the
    /// deploy changes and every earlier precondition still passes.
    function test_L7_theWholePreflightRefusesAnImpostorAtTheLinkedAddress() public {
        _satisfyEveryPreconditionBeforeP13();

        // Not a codeless address: that would be refused by the length check and
        // would say nothing about the identity half. This is a real contract's
        // real runtime, at the address the Portal will DELEGATECALL forever.
        vm.etch(address(ArgusV4DevBuy), address(new ArgusV4LaunchConfig()).code);

        // 🔴 THE CONFIG IS FETCHED BEFORE `expectRevert`, NOT INSIDE THE CALL.
        // `harness.goodConfig()` is itself an external call, so written inline it
        // is the NEXT CALL and it consumes the expectation - the test then fails
        // with "did not revert as expected" while the preflight it never reached
        // was refusing correctly. Cost one debugging round here.
        DeployArgusV4Hooked.Config memory c = harness.goodConfig();

        vm.expectRevert(
            bytes("the address linked as ArgusV4DevBuy does not hold this repository's ArgusV4DevBuy")
        );
        harness.preflight(c);
    }

    /// @dev THE SHAPE THE SPLICE DEPENDS ON, ASSERTED SEPARATELY SO IT FAILS BY
    ///      ITS OWN NAME. `type(ArgusV4DevBuy).runtimeCode` carries the twenty
    ///      zero bytes the linker fills in; if a future compiler stops emitting
    ///      the `PUSH20` prologue, the guard would be splicing into meaningless
    ///      bytes and this says so rather than letting the comparison read as a
    ///      plain mismatch.
    function test_L5_thePlaceholderIsWhereTheGuardBelievesItIs() public pure {
        bytes memory code = type(ArgusV4DevBuy).runtimeCode;
        assertGt(code.length, 21, "the library runtime is too short to carry a PUSH20 prologue");
        assertEq(uint8(code[0]), 0x73, "the library runtime does not begin with PUSH20");
        for (uint256 i = 1; i <= 20; ++i) {
            assertEq(uint8(code[i]), 0, "the address placeholder is not zeroed by the compiler");
        }
    }
}
