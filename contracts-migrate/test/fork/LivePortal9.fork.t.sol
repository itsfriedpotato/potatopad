// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {DeployArgusMigration} from "../../script/DeployArgusMigration.s.sol";
import {ArgusMigration, IArgusPortal9} from "../../src/ArgusMigration.sol";

/// The script's own chain-5042 path, entered with a config instead of the env. Nothing else is overridden: both Arc pins are
/// the script's constants, and every refusal is the script's own `_deploy`.
contract DeployFromConfig is DeployArgusMigration {
    function deploy(Config memory c) external returns (ArgusMigration) {
        return _deploy(c);
    }
}

interface ILiveLine {
    function lineControl() external view returns (address);
    function quoteRegistry() external view returns (address);
    function feeRouter() external view returns (address);
    function deployer() external view returns (address);
    function poolManager() external view returns (address);
    function positionManager() external view returns (address);
    function universalRouter() external view returns (address);
    function safe() external view returns (address);
}

/// @notice PRD v1.9 DD2 on the LIVE Portal 9 line (Arc). Read-only: the fork is local, nothing is broadcast.
contract LivePortal9ForkTest is Test {
    /// A recent block (read 2026-11-15; the head was 31,489,067). Printed by setUp.
    uint256 internal constant LIVE_BLOCK = 31_489_000;
    address internal constant LIVE_PORTAL = 0x4B3E00D773BF865804acDb956aFB5993285d50EB;
    address internal constant LIVE_SAFE = 0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB;
    address internal constant KAIRO = 0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA;
    address internal constant KAIRO_POOL = 0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db;
    address internal constant USDC = 0x3600000000000000000000000000000000000000;
    address internal constant ARC_PM = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    string internal constant FIXTURES = "test/fixtures/portal9/";

    bool internal forked;
    DeployFromConfig internal script;

    function setUp() public {
        string memory url = vm.envOr("ARC_RPC_URL", string(""));
        if (bytes(url).length == 0) {
            console2.log("SKIPPED: ARC_RPC_URL is not set, so the live-line checks did NOT run. This is not a pass.");
            return;
        }
        vm.createSelectFork(url, LIVE_BLOCK);
        forked = true;
        assertEq(block.chainid, 5042);
        console2.log("forked Arc at block", block.number);
        script = new DeployFromConfig();
    }

    function _config(address safe) internal view returns (DeployArgusMigration.Config memory c) {
        c = DeployArgusMigration.Config({
            oldToken: KAIRO,
            owner: safe,
            safe: safe,
            quoteToken: USDC,
            sourcePool: KAIRO_POOL,
            portal: LIVE_PORTAL,
            depositDuration: 14 days,
            claimDuration: 90 days,
            latePenaltyBps: 2_500,
            cancelGrace: 30 days,
            deployer: address(this)
        });
    }

    /// DD2: the unmodified script's 5042 path deploys with the pinned Portal and Safe against the live line.
    function test_liveLine_deploysWithThePinnedSafe() public {
        if (!forked) vm.skip(true);
        assertEq(ILiveLine(ILiveLine(LIVE_PORTAL).lineControl()).safe(), LIVE_SAFE, "the live line names the pinned Safe");
        ArgusMigration m = script.deploy(_config(LIVE_SAFE));
        assertEq(m.owner(), LIVE_SAFE);
        assertEq(m.portal(), LIVE_PORTAL);
        assertEq(IArgusPortal9(m.portal()).poolManager(), ARC_PM);
        assertEq(address(m.oldToken()), KAIRO);
        assertEq(m.sourcePool(), KAIRO_POOL);
    }

    /// DD2 refusal 1: another real Safe with code, named consistently as owner and Safe.
    function test_liveLine_refusesAnUnpinnedSafe() public {
        if (!forked) vm.skip(true);
        address other = 0x29fcB43b46531BcA003ddC8FCB67FFE91900C762; // Safe's own 1.4.1 L2 singleton: code, but not the pin
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.OwnerSafeNotPinned.selector, other, LIVE_SAFE));
        script.deploy(_config(other));
    }

    /// DD2 refusal 2: the live line naming another Safe. LineControl's `safe` is an immutable, so it is rewritten in its code
    /// on the fork, and nothing else changes.
    function test_liveLine_refusesWhenTheLineNamesAnotherSafe() public {
        if (!forked) vm.skip(true);
        address lineControl = ILiveLine(LIVE_PORTAL).lineControl();
        address other = address(0xBEEF);
        bytes memory code = lineControl.code;
        bytes20 from = bytes20(LIVE_SAFE);
        uint256 hits;
        for (uint256 i; i + 20 <= code.length; i++) {
            bool same = true;
            for (uint256 j; j < 20; j++) {
                if (code[i + j] != from[j]) {
                    same = false;
                    break;
                }
            }
            if (same) {
                for (uint256 j; j < 20; j++) code[i + j] = bytes20(other)[j];
                hits++;
            }
        }
        assertGt(hits, 0, "the Safe is an immutable in LineControl's code");
        vm.etch(lineControl, code);
        assertEq(ILiveLine(lineControl).safe(), other);
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.LineSafeMismatch.selector, other, LIVE_SAFE));
        script.deploy(_config(LIVE_SAFE));
    }

    /// The live Portal is the pinned build: the fixture's creation code (contracts-portal9 at da459cd1, rebuilt byte for byte by
    /// build-portal9-fixture.sh --check), linked to the live LaunchMath and constructed with the live Portal's own arguments,
    /// gives the live runtime byte for byte, except solc's CBOR metadata. The metadata differs because the deploy linked the
    /// library at compile time, which solc records in the metadata; the fixture is compiled unlinked.
    function test_livePortal_isThePinnedBuild() public {
        if (!forked) vm.skip(true);
        ILiveLine p = ILiveLine(LIVE_PORTAL);
        bytes memory args = abi.encode(p.deployer(), p.poolManager(), p.positionManager(), p.universalRouter(), p.lineControl(), p.quoteRegistry(), p.feeRouter());
        string memory hexCode = vm.readFile(string.concat(FIXTURES, "ArgusV6Portal.hex"));
        string memory placeholder = vm.parseJsonString(vm.readFile(string.concat(FIXTURES, "manifest.json")), ".contracts.ArgusV6Portal.linkPlaceholder");
        // A marker library address shows where the link lands in the runtime; the live code there is the live library.
        address marker = address(0x00000000000000000000000000000000DeaDBeef);
        bytes memory probe = _deploy(hexCode, placeholder, marker, args);
        bytes memory live = LIVE_PORTAL.code;
        assertEq(probe.length, live.length, "runtime length");
        address lib;
        uint256 links;
        for (uint256 i; i + 20 <= probe.length; i++) {
            if (bytes20(_slice(probe, i, 20)) == bytes20(marker)) {
                address here = address(bytes20(_slice(live, i, 20)));
                if (links == 0) lib = here;
                assertEq(here, lib, "every link is the same library");
                links++;
            }
        }
        assertGt(links, 0, "the Portal links LaunchMath");
        assertGt(lib.code.length, 0, "the live LaunchMath has code");
        bytes memory linked = _deploy(hexCode, placeholder, lib, args);
        uint256 meta = (uint256(uint8(live[live.length - 2])) << 8 | uint256(uint8(live[live.length - 1]))) + 2;
        uint256 differ;
        for (uint256 i; i < live.length - meta; i++) {
            if (linked[i] != live[i]) differ++;
        }
        console2.log("live Portal runtime bytes", live.length);
        console2.log("CBOR metadata bytes excluded", meta);
        console2.log("bytes differing outside the metadata", differ);
        console2.log("live LaunchMath", lib);
        assertEq(differ, 0, "the live Portal's runtime is the pinned build's, outside the metadata");
    }

    function _deploy(string memory hexCode, string memory placeholder, address lib, bytes memory args) internal returns (bytes memory) {
        string memory libHex = vm.replace(vm.toLowercase(vm.toString(lib)), "0x", "");
        bytes memory init = abi.encodePacked(vm.parseBytes(vm.replace(hexCode, placeholder, libHex)), args);
        address a;
        assembly ("memory-safe") {
            a := create(0, add(init, 0x20), mload(init))
        }
        require(a != address(0), "deploy failed");
        return a.code;
    }

    function _slice(bytes memory b, uint256 start, uint256 len) internal pure returns (bytes memory out) {
        out = new bytes(len);
        for (uint256 i; i < len; i++) out[i] = b[start + i];
    }
}
