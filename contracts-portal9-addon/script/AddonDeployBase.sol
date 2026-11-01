// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script} from "forge-std/Script.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {ArgusV6V4PriceRecorder} from "../src/ArgusV6V4PriceRecorder.sol";
import {ArgusV6V4RecordedTwapReader} from "../src/ArgusV6V4RecordedTwapReader.sol";
import {ArgusV6SafePriceFeed} from "../src/ArgusV6SafePriceFeed.sol";
import {ArgusV6SafePriceReader} from "../src/ArgusV6SafePriceReader.sol";

/// @notice The add-on's four contracts, their salts, predicted addresses and the checks every path shares. CREATE2 through
///         the same deployer as the line, salts keccak256("argus.portal9.addon.v1:<Name>").
abstract contract AddonDeployBase is Script {
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    string internal constant SALT_PREFIX = "argus.portal9.addon.v1:";
    uint256 internal constant LINE_ADDRESSES = 18;

    struct AddonConfig {
        uint256 chainId;
        address safe;
        address portal;
        address poolManager;
        address usdc;
        uint256 maxExpirySpan;
    }

    struct Item {
        string name;
        bytes32 salt;
        bytes args;
        bytes initCode;
        address predicted;
    }

    function _configPath() internal view returns (string memory) {
        return vm.envOr("ADDON_CONFIG", string("../docs/portal9/addon/addon-config.anvil.json"));
    }

    function _linePath() internal view returns (string memory) {
        return vm.envOr("ADDON_LINE_PREDICTED", string("../docs/portal9/deploy/portal9-predicted-addresses.anvil.json"));
    }

    function _loadConfig() internal view returns (AddonConfig memory c) {
        string memory j = vm.readFile(_configPath());
        c.chainId = vm.parseJsonUint(j, ".chainId");
        c.safe = vm.parseJsonAddress(j, ".safe");
        c.portal = vm.parseJsonAddress(j, ".portal");
        c.poolManager = vm.parseJsonAddress(j, ".poolManager");
        c.usdc = vm.parseJsonAddress(j, ".usdc");
        c.maxExpirySpan = vm.parseJsonUint(j, ".maxExpirySpan");
    }

    function _salt(string memory name) internal pure returns (bytes32) {
        return keccak256(bytes(string.concat(SALT_PREFIX, name)));
    }

    function _item(string memory name, bytes memory creationCode, bytes memory args)
        internal
        pure
        returns (Item memory it)
    {
        it.name = name;
        it.salt = _salt(name);
        it.args = args;
        it.initCode = bytes.concat(creationCode, args);
        it.predicted = vm.computeCreate2Address(it.salt, keccak256(it.initCode), CREATE2_DEPLOYER);
    }

    function _items(AddonConfig memory c) internal pure returns (Item[] memory its) {
        its = new Item[](4);
        its[0] = _item(
            "ArgusV6V4PriceRecorder",
            type(ArgusV6V4PriceRecorder).creationCode,
            abi.encode(c.safe, c.portal, IPoolManager(c.poolManager), c.usdc)
        );
        its[1] = _item("ArgusV6V4RecordedTwapReader", type(ArgusV6V4RecordedTwapReader).creationCode, "");
        its[2] = _item(
            "ArgusV6SafePriceFeed", type(ArgusV6SafePriceFeed).creationCode, abi.encode(c.safe, c.usdc, c.maxExpirySpan)
        );
        its[3] = _item("ArgusV6SafePriceReader", type(ArgusV6SafePriceReader).creationCode, "");
    }

    /// @dev The line's 18 addresses from its predicted file, every one of them (17 line contracts and the Portal).
    function _lineAddresses() internal view returns (address[] memory all, address safe, address portal) {
        string memory j = vm.readFile(_linePath());
        safe = vm.parseJsonAddress(j, ".safe");
        portal = vm.parseJsonAddress(j, ".portal.address");
        string[] memory keys = vm.parseJsonKeys(j, ".line");
        all = new address[](keys.length + 1);
        for (uint256 i; i < keys.length; ++i) {
            all[i] = vm.parseJsonAddress(j, string.concat(".line.", keys[i]));
        }
        all[keys.length] = portal;
    }

    /// @dev The config must name the line's Safe and Portal, and no add-on address may equal one of the line's 18 or
    ///      another add-on address.
    function _checkAgainstLine(AddonConfig memory c, Item[] memory its) internal view {
        (address[] memory line, address safe, address portal) = _lineAddresses();
        require(line.length == LINE_ADDRESSES, "addon: the line's predicted file does not hold 18 addresses");
        require(c.safe == safe, "addon: config.safe is not the line's Safe");
        require(c.portal == portal, "addon: config.portal is not the line's Portal");
        require(c.maxExpirySpan != 0, "addon: config.maxExpirySpan is 0");
        for (uint256 i; i < its.length; ++i) {
            for (uint256 k; k < line.length; ++k) {
                require(its[i].predicted != line[k], "addon: a predicted address collides with the line");
            }
            for (uint256 k; k < i; ++k) {
                require(its[i].predicted != its[k].predicted, "addon: two add-on addresses collide");
            }
        }
    }

    /// @dev Deploys any of the four not yet deployed, and checks each address. Idempotent.
    function _deployAll(Item[] memory its) internal {
        for (uint256 i; i < its.length; ++i) {
            if (its[i].predicted.code.length == 0) {
                (bool ok,) = CREATE2_DEPLOYER.call(bytes.concat(its[i].salt, its[i].initCode));
                require(ok, string.concat("addon: CREATE2 failed for ", its[i].name));
            }
            require(
                its[i].predicted.code.length != 0, string.concat("addon: no code at the prediction of ", its[i].name)
            );
        }
    }

    /// @dev The deployed values read back.
    function _checkDeployed(AddonConfig memory c, Item[] memory its) internal view {
        ArgusV6V4PriceRecorder rec = ArgusV6V4PriceRecorder(its[0].predicted);
        require(rec.safe() == c.safe, "addon: recorder.safe");
        require(rec.portal() == c.portal, "addon: recorder.portal");
        require(address(rec.poolManager()) == c.poolManager, "addon: recorder.poolManager");
        require(rec.usdc() == c.usdc, "addon: recorder.usdc");
        ArgusV6SafePriceFeed feed = ArgusV6SafePriceFeed(its[2].predicted);
        require(feed.safe() == c.safe, "addon: feed.safe");
        require(feed.usdc() == c.usdc, "addon: feed.usdc");
        require(feed.maxExpirySpan() == c.maxExpirySpan, "addon: feed.maxExpirySpan");
        require(
            // forge-lint: disable-next-line(unsafe-typecast) -- a string literal under 32 bytes
            ArgusV6V4RecordedTwapReader(its[1].predicted).venueKind() == bytes32("V4_RECORDED_TWAP"),
            "addon: recorded reader's kind"
        );
        require(
            // forge-lint: disable-next-line(unsafe-typecast) -- a string literal under 32 bytes
            ArgusV6SafePriceReader(its[3].predicted).venueKind() == bytes32("SAFE_SET_PRICE"),
            "addon: M1 reader's kind"
        );
    }
}
