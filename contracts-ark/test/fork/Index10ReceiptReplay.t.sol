// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;
import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";

/// Controlled historical replay, NOT a native-client trace or gas benchmark.
/// Arc's native-USDC/blocklist precompiles use the repository shims. Their
/// rollback, gas and node-level sanctions limitations remain; no state changes
/// are made to the Portal, splitter, token, hook or Uniswap contracts.
/// Actual receipt: 0x7a9912abae5d7f8154cdffa3c418caa31137019a34b7bb999e469fbd44cf2f89
/// docs/fee-processing/fixtures/index10-receipt.json SHA256:
/// ca6027912f32b744a188fad78a8c5f262307889f893a268f076230f05d48fc03
contract Index10ReceiptReplay is Test {
    function testHistoricalContractLogsMatchReceiptWithArcEmulation() public {
        string memory rpc = vm.envOr("ARC_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            require(vm.envOr("FORK_REQUIRED", uint256(0)) == 0, "Archive RPC required");
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc, 20682442);
        assertEq(block.chainid, 5042);
        ArcPrecompiles.install();
        // Incident is the first transaction: no earlier transactions omitted.
        vm.roll(20682443);
        vm.warp(1789318973);
        vm.fee(20000000000);
        vm.txGasPrice(30000000000);
        vm.recordLogs();
        vm.prank(
            address(bytes20(hex"140d90c6225cc2ea166fa99fc1adea2904e10f24")),
            address(bytes20(hex"140d90c6225cc2ea166fa99fc1adea2904e10f24"))
        );
        // Extra local gas accommodates emulation; no assertion of native gas parity.
        (bool ok,) = address(bytes20(hex"2d5059d60b146c792d14e7e599045f4ffea64edf")).call{gas: 1_000_000}(hex"e4fc6b6d");
        assertTrue(ok, "outer call failed");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        // Excludes ONLY the three node-generated native Transfer mirrors at
        // 0xffff...fffe. The shim cannot emit them; all ten contract logs must match.
        bytes32[10] memory expected = [
            bytes32(0x4c3dddcb0ee803035e97e1712329908b8fdb7a71837350d4fc7ad62ec9c8134b),
            bytes32(0x64a457315152c849a9ec242ff5b08a7fc177df985c24100638e4be54babb6d05),
            bytes32(0x9da979f51f295a982307d18b0cf41323185000a68423062a1b9f035a6c658de3),
            bytes32(0x2e0f4b90c1904c9a8c11c1581337c2800689ea40f882896824f55632b63146d5),
            bytes32(0x44ea557d27b3aeabb2108ab858a717598a3decf337733f73f8fbf0338fe631fc),
            bytes32(0x8a9d5e6a2d1168bc259c662cd76492f01d23229c8de5678d2c93a3864228f902),
            bytes32(0x7079425baccf9ca7984ac698e7cdd6ab35a175fee17dcc01c38dc78890bbc100),
            bytes32(0x54412c4e0073112f91e723dcae9dfa59a7fa694ad9a3dc6dedcf253a65eaf0d9),
            bytes32(0xdfa79c208a324c1d6a9e666ba00ab48fbd87f11ece975cfa1f9e47c5ab0c4dc8),
            bytes32(0x9aaa7ef852aa0a9524ac1f0ad51b204f8d036044ad55d34999a82cf74bdb648a)
        ];
        assertEq(logs.length, expected.length, "receipt event count mismatch");
        for (uint256 i; i < expected.length; ++i) {
            assertEq(
                keccak256(abi.encode(logs[i].emitter, logs[i].topics, logs[i].data)),
                expected[i],
                "receipt event mismatch"
            );
        }
    }
}
