// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {ArgusMigration, IArgusPortal9} from "../src/ArgusMigration.sol";

/// @notice Deploys one ArgusMigration from environment parameters, after refusing the configurations the PRD
///         rules out. Run it without --broadcast to simulate: no key is needed and nothing leaves the machine.
///         Potato deploys to mainnet; no agent does (D6).
///
///         Required: MIGRATE_OLD_TOKEN, MIGRATE_OWNER, MIGRATE_OWNER_SAFE, MIGRATE_QUOTE_TOKEN, MIGRATE_SOURCE_POOL,
///         MIGRATE_PORTAL.
///         R-13 (Y7): MIGRATE_OWNER must equal MIGRATE_OWNER_SAFE, the Portal 9 admin Safe, on every chain, and that address
///         must have code. No chain is exempt. Stating the owner twice is the point: a typo in either refuses.
///         R-13: MIGRATE_QUOTE_TOKEN, MIGRATE_SOURCE_POOL and MIGRATE_PORTAL must match this chain's expected addresses. On
///         Arc those are constants below, which the env can't change. Chain 31337 takes them from MIGRATE_EXPECTED_QUOTE_TOKEN,
///         MIGRATE_EXPECTED_SOURCE_POOL and MIGRATE_EXPECTED_PORTAL, because a local chain has no deployment to name. Any
///         other chain is refused.
///         Optional, with PRD defaults. THE THREE DURATIONS ARE IN SECONDS, digits only, like the contract's immutables:
///         MIGRATE_DEPOSIT_DURATION 1209600 (14 days), MIGRATE_CLAIM_DURATION 7776000 (90 days),
///         MIGRATE_LATE_PENALTY_BPS 2500, MIGRATE_CANCEL_GRACE 2592000 (30 days). "14" is 14 seconds, and V3 refuses it.
///         Ruling V3, on every chain including 31337: depositDuration 86400 to 5184000 s (1 to 60 days), claimDuration
///         2592000 to 31536000 s (30 to 365 days), cancelGrace 604800 to 7776000 s (7 to 90 days), both ends allowed.
///         The contract stays chain-agnostic and only refuses zero.
///         cancelStale (PRD v1.0 ruling C5, still in force): once depositEnd + cancelGrace has passed and the migration is
///         still Open, ANYONE can cancel it. With the defaults that is day 44 after openDeposits (14 + 30). The Safe must
///         run withdrawDeposits (the bundled sale) before then, or the deposits go back to their owners.
///         Optional: MIGRATE_DEPLOYER, the address the prediction is made for (defaults to the script sender).
contract DeployArgusMigration is Script {
    uint256 internal constant LOCAL_CHAIN_ID = 31337;
    uint256 internal constant ARC_CHAIN_ID = 5042;
    /// A different "Kairo" token. PRD section 4: it is never configured.
    address internal constant KAIRO_LOOKALIKE = 0xB09fBCe91FcC0F493207F4EC7BF5317c75902C43;

    // R-13. What the PRD names for Arc.
    address internal constant ARC_USDC = 0x3600000000000000000000000000000000000000;
    address internal constant KAIRO = 0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA;
    address internal constant KAIRO_SOURCE_POOL = 0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db;
    address internal constant ARC_POOL_MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    /// NOT PINNED YET. Portal 9's mainnet address isn't in the repo at the pinned commit. While this is zero the script
    /// refuses every Arc deployment. Set it in a reviewed commit when Portal 9 is live: it isn't an env value, so a
    /// mistyped Portal can't reach mainnet.
    address internal constant ARC_PORTAL = address(0);

    // Ruling V3. A duration typo is irreversible once deployed: claimDuration = 1 lets anyone burn at once.
    uint256 internal constant MIN_DEPOSIT_DURATION = 1 days;
    uint256 internal constant MAX_DEPOSIT_DURATION = 60 days;
    uint256 internal constant MIN_CLAIM_DURATION = 30 days;
    uint256 internal constant MAX_CLAIM_DURATION = 365 days;
    uint256 internal constant MIN_CANCEL_GRACE = 7 days;
    uint256 internal constant MAX_CANCEL_GRACE = 90 days;

    error OwnerIsNotTheSafe(address owner, address safe);
    error OwnerHasNoCode(address owner, uint256 chainId);
    error OldTokenHasNoCode(address oldToken);
    error LookalikeToken(address oldToken);
    error ValueTooLarge(string name, uint256 value);
    error DurationOutOfBounds(string name, uint256 value, uint256 min, uint256 max);
    error UnsupportedChain(uint256 chainId);
    error ExpectedAddressNotPinned(string name, uint256 chainId);
    error NoSourcePoolForOldToken(address oldToken, uint256 chainId);
    error UnexpectedAddress(string name, address got, address expected);
    error WrongPoolManager(address got, address expected);

    struct Config {
        address oldToken;
        address owner;
        address safe;
        address quoteToken;
        address sourcePool;
        address portal;
        uint256 depositDuration;
        uint256 claimDuration;
        uint256 latePenaltyBps;
        uint256 cancelGrace;
        address deployer;
    }

    function run() external returns (ArgusMigration deployed) {
        Config memory c = _readEnv();

        // R-13 / Y7 / C9: the owner holds the old tokens, then USDC, then new tokens (AR-1), so it must be that one Safe.
        if (c.owner != c.safe) revert OwnerIsNotTheSafe(c.owner, c.safe);
        if (c.owner.code.length == 0) revert OwnerHasNoCode(c.owner, block.chainid);
        if (c.oldToken == KAIRO_LOOKALIKE) revert LookalikeToken(c.oldToken);
        if (c.oldToken.code.length == 0) revert OldTokenHasNoCode(c.oldToken);
        _requireExpected(c.oldToken, c.quoteToken, c.sourcePool, c.portal);
        // These bounds also make the uint64 casts below safe. No chain is exempt.
        _requireWithin("MIGRATE_DEPOSIT_DURATION", c.depositDuration, MIN_DEPOSIT_DURATION, MAX_DEPOSIT_DURATION);
        _requireWithin("MIGRATE_CLAIM_DURATION", c.claimDuration, MIN_CLAIM_DURATION, MAX_CLAIM_DURATION);
        _requireWithin("MIGRATE_CANCEL_GRACE", c.cancelGrace, MIN_CANCEL_GRACE, MAX_CANCEL_GRACE);
        if (c.latePenaltyBps > type(uint16).max) revert ValueTooLarge("MIGRATE_LATE_PENALTY_BPS", c.latePenaltyBps);

        uint64 nonce = vm.getNonce(c.deployer);
        address predicted = vm.computeCreateAddress(c.deployer, nonce);

        console2.log("chain id                ", block.chainid);
        console2.log("deployer                ", c.deployer);
        console2.log("deployer nonce          ", uint256(nonce));
        console2.log("predicted deployment    ", predicted);
        console2.log("oldToken                ", c.oldToken);
        console2.log("quoteToken              ", c.quoteToken);
        console2.log("sourcePool              ", c.sourcePool);
        console2.log("portal                  ", c.portal);
        console2.log("initialOwner            ", c.owner);
        console2.log("depositDuration (s)     ", c.depositDuration);
        console2.log("claimDuration (s)       ", c.claimDuration);
        console2.log("latePenaltyBps          ", c.latePenaltyBps);
        console2.log("cancelGrace (s)         ", c.cancelGrace);

        vm.startBroadcast(c.deployer);
        deployed = new ArgusMigration(
            c.oldToken,
            c.quoteToken,
            c.sourcePool,
            c.portal,
            c.owner, uint64(c.depositDuration), uint64(c.claimDuration), uint16(c.latePenaltyBps), uint64(c.cancelGrace));
        vm.stopBroadcast();

        require(address(deployed) == predicted, "deployment address differs from the prediction");
        console2.log("simulated deployment at ", address(deployed));
    }

    function _readEnv() private view returns (Config memory c) {
        c.oldToken = vm.envAddress("MIGRATE_OLD_TOKEN");
        c.owner = vm.envAddress("MIGRATE_OWNER");
        c.safe = vm.envAddress("MIGRATE_OWNER_SAFE");
        c.quoteToken = vm.envAddress("MIGRATE_QUOTE_TOKEN");
        c.sourcePool = vm.envAddress("MIGRATE_SOURCE_POOL");
        c.portal = vm.envAddress("MIGRATE_PORTAL");
        c.depositDuration = _envUint("MIGRATE_DEPOSIT_DURATION", 14 days);
        c.claimDuration = _envUint("MIGRATE_CLAIM_DURATION", 90 days);
        c.latePenaltyBps = _envUint("MIGRATE_LATE_PENALTY_BPS", 2_500);
        c.cancelGrace = _envUint("MIGRATE_CANCEL_GRACE", 30 days);
        string memory deployerText = vm.envOr("MIGRATE_DEPLOYER", string(""));
        c.deployer = bytes(deployerText).length == 0 ? msg.sender : vm.parseAddress(deployerText);
    }

    function _requireExpected(address oldToken, address quoteToken, address sourcePool, address portal) private view {
        (address wantQuote, address wantPool, address wantPortal) = _expected(oldToken);
        if (quoteToken != wantQuote) revert UnexpectedAddress("MIGRATE_QUOTE_TOKEN", quoteToken, wantQuote);
        if (sourcePool != wantPool) revert UnexpectedAddress("MIGRATE_SOURCE_POOL", sourcePool, wantPool);
        if (portal != wantPortal) revert UnexpectedAddress("MIGRATE_PORTAL", portal, wantPortal);
        if (block.chainid == ARC_CHAIN_ID) {
            address manager = IArgusPortal9(portal).poolManager();
            if (manager != ARC_POOL_MANAGER) revert WrongPoolManager(manager, ARC_POOL_MANAGER);
        }
    }

    function _expected(address oldToken) private view returns (address quote, address pool, address portal) {
        if (block.chainid == LOCAL_CHAIN_ID) {
            return (
                vm.envAddress("MIGRATE_EXPECTED_QUOTE_TOKEN"),
                vm.envAddress("MIGRATE_EXPECTED_SOURCE_POOL"),
                vm.envAddress("MIGRATE_EXPECTED_PORTAL")
            );
        }
        if (block.chainid != ARC_CHAIN_ID) revert UnsupportedChain(block.chainid);
        if (oldToken != KAIRO) revert NoSourcePoolForOldToken(oldToken, block.chainid);
        portal = _arcPortal();
        if (portal == address(0)) revert ExpectedAddressNotPinned("portal", block.chainid);
        return (ARC_USDC, KAIRO_SOURCE_POOL, portal);
    }

    /// @dev Virtual so a test harness can exercise the Arc path before the Portal's address exists.
    function _arcPortal() internal view virtual returns (address) {
        return ARC_PORTAL;
    }

    /// vm.envOr(name, uint256) silently returns its default for a value it cannot parse (measured on forge 1.7.1), so
    /// `180d` would deploy 90 days. Read as text and parse strictly. A value that is not a number reverts. Unset, empty,
    /// whitespace-only and non-UTF-8 values all reach the default (measured), so every default used is logged by name.
    function _envUint(string memory name, uint256 defaultValue) private view returns (uint256) {
        string memory text = vm.envOr(name, string(""));
        if (bytes(vm.trim(text)).length == 0) {
            console2.log("USING DEFAULT for", name, defaultValue);
            return defaultValue;
        }
        return vm.parseUint(text);
    }

    function _requireWithin(string memory name, uint256 value, uint256 min, uint256 max) private pure {
        if (value < min || value > max) revert DurationOutOfBounds(name, value, min, max);
    }
}
