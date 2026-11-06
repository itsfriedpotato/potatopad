// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Test code: casts of bounded test values throughout.
// forge-lint: disable-start(unsafe-typecast)

import {Test} from "forge-std/Test.sol";
import {AddonDeployBase} from "../../script/AddonDeployBase.sol";
import {DeployAddon} from "../../script/DeployAddon.s.sol";

contract DeployHarness is AddonDeployBase {
    function config() external view returns (AddonConfig memory) {
        return _loadConfig();
    }

    function items(AddonConfig memory c) external pure returns (Item[] memory) {
        return _items(c);
    }

    function line() external view returns (address[] memory all, address safe, address portal) {
        return _lineAddresses();
    }

    function check(AddonConfig memory c, Item[] memory its) external view {
        _checkAgainstLine(c, its);
    }

    function deployAll(Item[] memory its) external {
        _deployAll(its);
    }

    function checkDeployed(AddonConfig memory c, Item[] memory its) external view {
        _checkDeployed(c, its);
    }

    function requireLineDeployed(AddonConfig memory c) external view {
        _requireLineDeployed(c);
    }

    function requirePredictedFile(Item[] memory its) external {
        _requirePredictedFile(its);
    }

    function predictedRow(string memory j, Item memory it) external {
        _requirePredictedRow(j, it);
    }

    function runtimeCodeHash(bytes memory initCode) external returns (bytes32) {
        return _runtimeCodeHash(initCode);
    }

    function deployAllBroadcast(address sender, Item[] memory its) external {
        _deployAllBroadcast(sender, its);
    }

    function approvedHash(string memory configFile, string memory approval) external pure {
        _requireApprovedHash(configFile, approval);
    }

    function isLoopback(string memory url) external pure returns (bool) {
        return _isLoopback(url);
    }

    function lineDeployer(address sender) external view {
        _requireLineDeployer(sender);
    }

    function gasLimit(uint256 used, bytes memory data) external pure returns (uint256) {
        return _gasLimit(used, data);
    }
}

/// @notice The harness over another line file (round 8 T18: a file one contract short).
contract OtherLineHarness is DeployHarness {
    string internal path;

    constructor(string memory p) {
        path = p;
    }

    function _linePath() internal view override returns (string memory) {
        return path;
    }
}

contract PortalStub {
    address public immutable quoteRegistry;

    constructor(address r) {
        quoteRegistry = r;
    }
}

/// @notice The deploy script's maths and gates: salts, predictions, collisions, the committed JSON, the simulate path.
contract DeployAddonTest is Test {
    address constant CREATE2 = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    bytes constant CREATE2_RUNTIME =
        hex"7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";
    DeployHarness h;

    function setUp() public {
        h = new DeployHarness();
        vm.etch(CREATE2, CREATE2_RUNTIME);
    }

    function test_salts_areTheSpecsFormula() public view {
        AddonDeployBase.Item[] memory its = h.items(h.config());
        assertEq(its[0].salt, keccak256("argus.portal9.addon.v1:ArgusV6V4PriceRecorder"));
        assertEq(its[1].salt, keccak256("argus.portal9.addon.v1:ArgusV6V4RecordedTwapReader"));
        assertEq(its[2].salt, keccak256("argus.portal9.addon.v1:ArgusV6SafePriceFeed"));
        assertEq(its[3].salt, keccak256("argus.portal9.addon.v1:ArgusV6SafePriceReader"));
    }

    function test_noCollisionWithTheLinesEighteen() public view {
        AddonDeployBase.AddonConfig memory c = h.config();
        AddonDeployBase.Item[] memory its = h.items(c);
        h.check(c, its);
        (address[] memory line,, address portal) = h.line();
        assertEq(line.length, 18);
        assertEq(line[17], portal, "the Portal is one of the 18");
        assertEq(portal, h.config().portal);
        for (uint256 i; i < its.length; ++i) {
            for (uint256 k; k < line.length; ++k) {
                assertTrue(its[i].predicted != line[k]);
            }
        }
    }

    function test_check_refusesACollision() public {
        AddonDeployBase.AddonConfig memory c = h.config();
        AddonDeployBase.Item[] memory its = h.items(c);
        (address[] memory line,,) = h.line();
        its[2].predicted = line[5];
        vm.expectRevert("addon: a predicted address collides with the line");
        h.check(c, its);
    }

    function test_check_refusesASelfCollision() public {
        AddonDeployBase.AddonConfig memory c = h.config();
        AddonDeployBase.Item[] memory its = h.items(c);
        its[3].predicted = its[0].predicted;
        vm.expectRevert("addon: two add-on addresses collide");
        h.check(c, its);
    }

    /// @dev Round 8 T18: mutant D4 (this guard removed) was recorded as equivalent. A line file one contract short, with
    ///      the right Safe and Portal, reaches it: without the guard the check passes on 17 addresses.
    function test_check_refusesALineFileThatDoesNotHold18() public {
        string memory j = vm.readFile("../docs/portal9/deploy/portal9-predicted-addresses.anvil.json");
        string[] memory keys = vm.parseJsonKeys(j, ".line");
        assertEq(keys.length, 17);
        string memory entries;
        for (uint256 i = 1; i < keys.length; ++i) {
            address a = vm.parseJsonAddress(j, string.concat(".line.", keys[i]));
            entries = string.concat(entries, i == 1 ? "" : ",", '"', keys[i], '":"', vm.toString(a), '"');
        }
        string memory short = string.concat(
            '{"safe":"',
            vm.toString(vm.parseJsonAddress(j, ".safe")),
            '","portal":{"address":"',
            vm.toString(vm.parseJsonAddress(j, ".portal.address")),
            '"},"line":{',
            entries,
            "}}"
        );
        string memory path = "../docs/portal9/addon/.t18-line-file-one-short.json";
        vm.writeFile(path, short);
        OtherLineHarness sh = new OtherLineHarness(path);
        AddonDeployBase.AddonConfig memory c = h.config();
        AddonDeployBase.Item[] memory its = h.items(c);
        (address[] memory line,,) = sh.line();
        (bool ok, bytes memory err) = address(sh).call(abi.encodeCall(sh.check, (c, its)));
        vm.removeFile(path);
        assertEq(line.length, 17, "the short file reads as 17 addresses");
        assertFalse(ok, "refused");
        assertEq(
            err, abi.encodeWithSignature("Error(string)", "addon: the line's predicted file does not hold 18 addresses")
        );
        h.check(c, its); // the committed file passes
    }

    function test_check_refusesAnotherSafeOrPortalOrZeroExpiry() public {
        AddonDeployBase.AddonConfig memory c = h.config();
        AddonDeployBase.Item[] memory its = h.items(c);
        c.safe = address(1);
        vm.expectRevert("addon: config.safe is not the line's Safe");
        h.check(c, its);
        c = h.config();
        c.portal = address(1);
        vm.expectRevert("addon: config.portal is not the line's Portal");
        h.check(c, its);
        c = h.config();
        c.maxExpirySpan = 0;
        vm.expectRevert("addon: config.maxExpirySpan is 0");
        h.check(c, its);
    }

    function test_deployAll_landsAtThePredictions_idempotent_valuesReadBack() public {
        AddonDeployBase.AddonConfig memory c = h.config();
        AddonDeployBase.Item[] memory its = h.items(c);
        h.deployAll(its);
        for (uint256 i; i < its.length; ++i) {
            assertGt(its[i].predicted.code.length, 0, its[i].name);
        }
        h.checkDeployed(c, its);
        h.deployAll(its); // a second run changes nothing and does not revert
        c.maxExpirySpan = 1;
        vm.expectRevert("addon: feed.maxExpirySpan");
        h.checkDeployed(c, its);
    }

    /// @dev The committed predicted file is this build's: a contract edit that forgets `predict` fails here.
    function test_committedPredictedFile_matchesThisBuild() public view {
        string memory j = vm.readFile("../docs/portal9/addon/addon-predicted-addresses.anvil.json");
        AddonDeployBase.Item[] memory its = h.items(h.config());
        for (uint256 i; i < its.length; ++i) {
            string memory p = string.concat(".contracts.", its[i].name);
            assertEq(vm.parseJsonAddress(j, string.concat(p, ".address")), its[i].predicted, its[i].name);
            assertEq(vm.parseJsonBytes32(j, string.concat(p, ".salt")), its[i].salt);
            assertEq(vm.parseJsonBytes32(j, string.concat(p, ".initCodeHash")), keccak256(its[i].initCode));
        }
    }

    /// @dev Run D3 (T2): the venue pins are the file's, and they are what the deployed code hashes to.
    function test_committedPredictedFile_runtimeHashesAreTheDeployedCode() public {
        string memory j = vm.readFile("../docs/portal9/addon/addon-predicted-addresses.anvil.json");
        AddonDeployBase.Item[] memory its = h.items(h.config());
        h.requirePredictedFile(its);
        h.deployAll(its);
        for (uint256 i; i < its.length; ++i) {
            bytes32 want = vm.parseJsonBytes32(j, string.concat(".contracts.", its[i].name, ".runtimeCodeHash"));
            assertEq(keccak256(its[i].predicted.code), want, its[i].name);
        }
    }

    function _row(string memory name, address a, bytes32 salt, bytes32 init, bytes32 runtime)
        internal
        pure
        returns (string memory)
    {
        return string.concat(
            '{"contracts":{"',
            name,
            '":{"address":"',
            vm.toString(a),
            '","salt":"',
            vm.toString(salt),
            '","initCodeHash":"',
            vm.toString(init),
            '","runtimeCodeHash":"',
            vm.toString(runtime),
            '"}}}'
        );
    }

    /// @dev Run D3 (T1): each of the row's four fields is compared.
    function test_requirePredictedRow_bindsEveryField() public {
        AddonDeployBase.Item memory it = h.items(h.config())[2];
        bytes32 init = keccak256(it.initCode);
        bytes32 runtime = h.runtimeCodeHash(it.initCode);
        h.predictedRow(_row(it.name, it.predicted, it.salt, init, runtime), it);
        string[4] memory bad = [
            _row(it.name, address(0xBAD), it.salt, init, runtime),
            _row(it.name, it.predicted, bytes32(uint256(1)), init, runtime),
            _row(it.name, it.predicted, it.salt, bytes32(uint256(1)), runtime),
            _row(it.name, it.predicted, it.salt, init, bytes32(uint256(1)))
        ];
        for (uint256 i; i < 4; ++i) {
            vm.expectRevert(bytes(string.concat("addon: the predicted file is not this build's, at ", it.name)));
            h.predictedRow(bad[i], it);
        }
    }

    function test_requirePredictedFile_refusesAnotherBuild() public {
        AddonDeployBase.AddonConfig memory c = h.config();
        c.maxExpirySpan += 1; // the feed's init code moves, so its address and hash leave the file's
        AddonDeployBase.Item[] memory its = h.items(c);
        vm.expectRevert(bytes("addon: the predicted file is not this build's, at ArgusV6SafePriceFeed"));
        h.requirePredictedFile(its);
    }

    /// @dev Run D3 (T1): before stage B there is no Portal, so the deploy refuses.
    function test_requireLineDeployed_refusesBeforeStageB() public {
        AddonDeployBase.AddonConfig memory c = h.config();
        vm.expectRevert(bytes("addon: stage B has not run: the line's Portal has no code"));
        h.requireLineDeployed(c);
        vm.etch(c.portal, address(new PortalStub(address(0xBEEF))).code);
        vm.expectRevert(bytes("addon: the Safe has no code"));
        h.requireLineDeployed(c);
        vm.etch(c.safe, hex"00");
        vm.expectRevert(bytes("addon: the Portal does not name the line's QuoteRegistry"));
        h.requireLineDeployed(c);
        (address[] memory line,,) = h.line();
        line; // the registry comes from the line's predicted file
        string memory j = vm.readFile("../docs/portal9/deploy/portal9-predicted-addresses.anvil.json");
        vm.etch(c.portal, address(new PortalStub(vm.parseJsonAddress(j, ".line.QuoteRegistry"))).code);
        h.requireLineDeployed(c);
    }

    function test_deployAllBroadcast_landsAtThePredictions_skipsWhatExists() public {
        AddonDeployBase.AddonConfig memory c = h.config();
        AddonDeployBase.Item[] memory its = h.items(c);
        h.deployAll(its); // every address has code: nothing is sent, so no broadcast cheatcode is reached
        h.deployAllBroadcast(address(0xD3), its);
        h.checkDeployed(c, its);
    }

    /// @dev The explicit gas limit: the line's DEPLOY-10 formula.
    function test_gasLimit_isTheLinesFormula() public view {
        assertEq(h.gasLimit(100_000, hex"00ff"), (100_000 + 21_000 + 10 + 40) * 130 / 100 + 25_000);
    }

    /// @dev Run D3 (T1), DEPLOY-15: the line's config is the approved one, byte for byte; null is refused.
    function test_approvedHash() public {
        string memory config = '{"a": 1}\n';
        string memory good = string.concat('{"sha256": "', vm.toString(sha256(bytes(config))), '"}');
        h.approvedHash(config, good);
        vm.expectRevert(bytes("addon: the line's config is not the approved one"));
        h.approvedHash('{"a": 2}\n', good);
        vm.expectRevert();
        h.approvedHash(config, '{"sha256": null}');
    }

    function test_isLoopback() public view {
        assertTrue(h.isLoopback("http://127.0.0.1:8545"));
        assertFalse(h.isLoopback("http://127.0.0.1:"));
        assertFalse(h.isLoopback(""));
        assertFalse(h.isLoopback("http://127.0.0.2:8545"));
        assertFalse(h.isLoopback("https://rpc.mainnet.arc.io"));
    }

    function test_lineDeployer() public {
        string memory j = vm.readFile("../docs/portal9/deploy/portal9-deploy-config.anvil.json");
        h.lineDeployer(vm.parseJsonAddress(j, ".addresses.deployer"));
        vm.expectRevert(bytes("addon: the sender is not the line's deployer"));
        h.lineDeployer(address(0xBAD));
    }

    function test_simulatePath_run() public {
        vm.chainId(5042);
        new DeployAddon().run();
    }
}
