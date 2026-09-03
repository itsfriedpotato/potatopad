// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

/*//////////////////////////////////////////////////////////////////////////
        Q4 - WHAT DOES DEPLOYING A HOOK ON ARC COST?

    v4 encodes hook permissions in the low 14 bits of the hook's ADDRESS, and
    `Hooks.validateHookPermissions` (v4-core, read during this spike) compares
    the declared `Permissions` struct against ALL FOURTEEN flags with `!=` on
    every one. So the address is not "must contain these bits" - it is an
    EXACT 14-bit target: the permitted bits must be set AND the unpermitted
    bits must be clear.

    That single fact determines the whole answer, and it is worth stating
    before any number: the cost does NOT depend on which permissions you
    want. Every permission set is an exact match on the same 14 bits, so
    every one of them is 1 in 2^14 = 16,384. A tax hook is no more expensive
    to mine than the simplest hook imaginable.

    UNIT TEST, NOT A FORK TEST. Salt mining is pure keccak256 and touches no
    chain state, so pinning a fork would only make it slower and flakier.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeV4SaltMiningTest is Test {
    /// @dev Foundry's default CREATE2 deployer, the one `cast create2` assumes
    ///      and the one a deploy script would realistically use.
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    // Flags, transcribed from v4-core src/libraries/Hooks.sol.
    uint160 internal constant BEFORE_INITIALIZE_FLAG = 1 << 13;
    uint160 internal constant BEFORE_SWAP_FLAG = 1 << 7;
    uint160 internal constant AFTER_SWAP_FLAG = 1 << 6;
    uint160 internal constant BEFORE_SWAP_RETURNS_DELTA_FLAG = 1 << 3;
    uint160 internal constant AFTER_SWAP_RETURNS_DELTA_FLAG = 1 << 2;
    uint160 internal constant ALL_HOOK_MASK = uint160((1 << 14) - 1);

    /// @dev The permission set a buy/sell tax hook needs: see and modify the
    ///      swap in both directions, and take a cut as a delta on each side.
    ///      = 0x00CC.
    uint160 internal constant TAX_HOOK_FLAGS =
        BEFORE_SWAP_FLAG | AFTER_SWAP_FLAG | BEFORE_SWAP_RETURNS_DELTA_FLAG | AFTER_SWAP_RETURNS_DELTA_FLAG;

    function _create2(bytes32 salt, bytes32 initCodeHash) internal pure returns (address) {
        return address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), CREATE2_DEPLOYER, salt, initCodeHash))))
        );
    }

    /// @dev EXTERNAL ON PURPOSE, and called as `this.mine(...)`. Solidity never
    ///      frees memory, and `abi.encodePacked` allocates 85 fresh bytes per
    ///      attempt, so ~16k attempts per run x 20 runs exhausted the EVM's
    ///      memory and the multi-run test died with `MemoryOOG`. Each EXTERNAL
    ///      call gets its own memory space, so routing every run through one
    ///      resets the arena and the loop stays flat. The measurement is
    ///      unchanged - `tries` counts the same keccak256 evaluations either
    ///      way, and the single-run figure is identical before and after.
    function mine(bytes32 initCodeHash, uint160 target, uint256 maxTries)
        external
        pure
        returns (uint256 tries, bytes32 salt, address found)
    {
        for (tries = 1; tries <= maxTries; ++tries) {
            salt = bytes32(tries);
            found = _create2(salt, initCodeHash);
            if ((uint160(found) & ALL_HOOK_MASK) == target) return (tries, salt, found);
        }
        revert("no salt found within maxTries");
    }

    /// @notice THE MEASUREMENT. Mines a real salt for the tax-hook permission
    ///         set and reports tries and wall-clock milliseconds.
    function test_Q4_mineTaxHookSalt() public {
        bytes32 initCodeHash = keccak256("ArgusTaxHook spike placeholder initcode");

        uint256 t0 = vm.unixTime();
        (uint256 tries, bytes32 salt, address found) = this.mine(initCodeHash, TAX_HOOK_FLAGS, 5_000_000);
        uint256 t1 = vm.unixTime();

        assertEq(uint160(found) & ALL_HOOK_MASK, TAX_HOOK_FLAGS, "mined address does not carry the flags");

        emit log_named_uint("Q4 target low-14 bits (0x00CC)", TAX_HOOK_FLAGS);
        emit log_named_uint("Q4 tries                      ", tries);
        emit log_named_uint("Q4 wall-clock ms              ", t1 - t0);
        emit log_named_address("Q4 mined hook address         ", found);
        emit log_named_bytes32("Q4 salt                       ", salt);
    }

    /// @notice The cost does not depend on WHICH permissions. Mines Hook A's
    ///         exact live permission set (0x20CC) for comparison.
    function test_Q4_costIsIndependentOfThePermissionSet() public {
        bytes32 initCodeHash = keccak256("ArgusTaxHook spike placeholder initcode");
        uint160 hookAFlags = BEFORE_INITIALIZE_FLAG | TAX_HOOK_FLAGS; // 0x20CC

        (uint256 triesTax,,) = this.mine(initCodeHash, TAX_HOOK_FLAGS, 5_000_000);
        (uint256 triesA,,) = this.mine(initCodeHash, hookAFlags, 5_000_000);

        emit log_named_uint("Q4 tries for 0x00CC (tax set)  ", triesTax);
        emit log_named_uint("Q4 tries for 0x20CC (hook A set)", triesA);
        emit log_named_uint("Q4 expected mean (2^14)        ", 16384);
    }

    /// @notice A SINGLE SAMPLE OF A GEOMETRIC VARIABLE IS NOT A COST ESTIMATE.
    ///         Mines 20 independent salts and reports the mean, so the headline
    ///         number is not one lucky or unlucky draw.
    function test_Q4_meanTriesOverTwentyRuns() public {
        uint256 runs = 20;
        uint256 total;
        uint256 worst;
        uint256 t0 = vm.unixTime();
        for (uint256 i; i < runs; ++i) {
            bytes32 ich = keccak256(abi.encodePacked("argus-tax-hook-spike", i));
            (uint256 tries,,) = this.mine(ich, TAX_HOOK_FLAGS, 5_000_000);
            total += tries;
            if (tries > worst) worst = tries;
        }
        uint256 t1 = vm.unixTime();

        emit log_named_uint("Q4 runs                 ", runs);
        emit log_named_uint("Q4 mean tries           ", total / runs);
        emit log_named_uint("Q4 worst-case tries     ", worst);
        emit log_named_uint("Q4 total wall-clock ms  ", t1 - t0);
        emit log_named_uint("Q4 ms per run (mean)    ", (t1 - t0) / runs);
        emit log_named_uint("Q4 theoretical mean     ", 16384);
    }

    /// @notice POSITIVE + NEGATIVE CONTROL for the miner itself. A target of
    ///         0x0000 must be findable (it is just another 14-bit value), and a
    ///         mined address must NOT match a different target - otherwise the
    ///         match test is vacuous and every number above is meaningless.
    function test_Q4_controls_minerActuallyDiscriminates() public {
        bytes32 ich = keccak256("control");
        (uint256 tries,, address found) = this.mine(ich, 0, 5_000_000);
        assertEq(uint160(found) & ALL_HOOK_MASK, 0, "positive control: 0x0000 not matched");
        assertTrue(
            (uint160(found) & ALL_HOOK_MASK) != TAX_HOOK_FLAGS, "negative control: matched both targets"
        );
        emit log_named_uint("Q4 control tries for 0x0000", tries);
    }
}
