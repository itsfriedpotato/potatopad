// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {HookSaltMiner, HookLine} from "./HookSaltMiner.sol";

/// @title MineHookSalt - the front end's hook-salt miner (B2, R-HOOK-1). OFFLINE: no RPC, no broadcast, no key.
/// @notice Run through `tools/mine-hook-salt` (see its `--help`), or directly:
///         forge script script/MineHookSalt.s.sol:MineHookSalt --sig "run((address,address,address,address,address,address,address,address),address,bytes32,address,uint16,uint16,uint256)" ...
///         It computes the launch's hook init-code hash from this build's creation codes and the line's addresses, then
///         mines with `HookSaltMiner.mine` - the same function the tests use.
contract MineHookSalt is Script {
    /// @notice Mine for one launch: `line` = the deployed singletons; `launcher` = the address key (AF-120): the caller
    ///         of `launch`, a contract launcher too, whatever its payout wallet (the permit signer on
    ///         `launchWithPermit`); `start` = the first salt tried (0 normally; to get another valid salt, pass the last
    ///         one + 1).
    function run(
        HookLine memory line,
        address launcher,
        bytes32 partsSalt,
        address quote,
        uint16 buyTaxBps,
        uint16 sellTaxBps,
        uint256 start
    ) external pure returns (bytes32 hookSalt, address hook, bytes32 initCodeHash) {
        initCodeHash = HookSaltMiner.hookInitCodeHash(line, launcher, partsSalt, quote, buyTaxBps, sellTaxBps);
        (hookSalt, hook) = HookSaltMiner.mine(line.hookFactory, initCodeHash, start);
        console2.log("escrow      ", HookSaltMiner.escrowOf(line, launcher, partsSalt));
        console2.log("locker      ", HookSaltMiner.lockerOf(line, launcher, partsSalt));
        console2.log("initCodeHash");
        console2.logBytes32(initCodeHash);
        console2.log("hookSalt");
        console2.logBytes32(hookSalt);
        console2.log("hook        ", hook);
    }

    /// @notice Mine against a known init-code hash (e.g. read from the Portal's `hookInitCodeHash(...)` view).
    function runWithHash(address hookFactory, bytes32 initCodeHash, uint256 start)
        external
        pure
        returns (bytes32 hookSalt, address hook)
    {
        (hookSalt, hook) = HookSaltMiner.mine(hookFactory, initCodeHash, start);
        console2.log("hookSalt");
        console2.logBytes32(hookSalt);
        console2.log("hook        ", hook);
    }
}
