// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {ArgusMigration} from "../src/ArgusMigration.sol";

/// @notice Deploys one ArgusMigration from environment parameters, after refusing the configurations the PRD
///         rules out. Run it without --broadcast to simulate: no key is needed and nothing leaves the machine.
///         Potato deploys to mainnet; no agent does (D6).
///
///         Required: MIGRATE_OLD_TOKEN, MIGRATE_OWNER.
///         Optional, with PRD defaults: MIGRATE_DEPOSIT_DURATION (14 days), MIGRATE_CLAIM_DURATION (90 days),
///         MIGRATE_LATE_PENALTY_BPS (2500), MIGRATE_CANCEL_GRACE (30 days).
///         Ruling V3, on every chain including 31337: depositDuration 1 to 60 days, claimDuration 30 to 365 days,
///         cancelGrace 7 to 90 days, both ends allowed. The contract stays chain-agnostic and only refuses zero.
///         Optional: MIGRATE_DEPLOYER, the address the prediction is made for (defaults to the script sender).
contract DeployArgusMigration is Script {
    uint256 internal constant LOCAL_CHAIN_ID = 31337;
    /// A different "Kairo" token. PRD section 4: it is never configured.
    address internal constant KAIRO_LOOKALIKE = 0xB09fBCe91FcC0F493207F4EC7BF5317c75902C43;

    // Ruling V3. A duration typo is irreversible once deployed: claimDuration = 1 lets anyone burn at once.
    uint256 internal constant MIN_DEPOSIT_DURATION = 1 days;
    uint256 internal constant MAX_DEPOSIT_DURATION = 60 days;
    uint256 internal constant MIN_CLAIM_DURATION = 30 days;
    uint256 internal constant MAX_CLAIM_DURATION = 365 days;
    uint256 internal constant MIN_CANCEL_GRACE = 7 days;
    uint256 internal constant MAX_CANCEL_GRACE = 90 days;

    error OwnerHasNoCode(address owner, uint256 chainId);
    error OldTokenHasNoCode(address oldToken);
    error LookalikeToken(address oldToken);
    error ValueTooLarge(string name, uint256 value);
    error DurationOutOfBounds(string name, uint256 value, uint256 min, uint256 max);

    function run() external returns (ArgusMigration deployed) {
        address oldToken = vm.envAddress("MIGRATE_OLD_TOKEN");
        address owner = vm.envAddress("MIGRATE_OWNER");
        uint256 depositDuration = _envUint("MIGRATE_DEPOSIT_DURATION", 14 days);
        uint256 claimDuration = _envUint("MIGRATE_CLAIM_DURATION", 90 days);
        uint256 latePenaltyBps = _envUint("MIGRATE_LATE_PENALTY_BPS", 2_500);
        uint256 cancelGrace = _envUint("MIGRATE_CANCEL_GRACE", 30 days);
        string memory deployerText = vm.envOr("MIGRATE_DEPLOYER", string(""));
        address deployer = bytes(deployerText).length == 0 ? msg.sender : vm.parseAddress(deployerText);

        // C9: the owner holds the old tokens, then USDC, then new tokens (AR-1), so it must be a Safe.
        if (owner.code.length == 0 && block.chainid != LOCAL_CHAIN_ID) revert OwnerHasNoCode(owner, block.chainid);
        if (oldToken == KAIRO_LOOKALIKE) revert LookalikeToken(oldToken);
        if (oldToken.code.length == 0) revert OldTokenHasNoCode(oldToken);
        // These bounds also make the uint64 casts below safe. No chain is exempt.
        _requireWithin("MIGRATE_DEPOSIT_DURATION", depositDuration, MIN_DEPOSIT_DURATION, MAX_DEPOSIT_DURATION);
        _requireWithin("MIGRATE_CLAIM_DURATION", claimDuration, MIN_CLAIM_DURATION, MAX_CLAIM_DURATION);
        _requireWithin("MIGRATE_CANCEL_GRACE", cancelGrace, MIN_CANCEL_GRACE, MAX_CANCEL_GRACE);
        if (latePenaltyBps > type(uint16).max) revert ValueTooLarge("MIGRATE_LATE_PENALTY_BPS", latePenaltyBps);

        uint64 nonce = vm.getNonce(deployer);
        address predicted = vm.computeCreateAddress(deployer, nonce);

        console2.log("chain id                ", block.chainid);
        console2.log("deployer                ", deployer);
        console2.log("deployer nonce          ", uint256(nonce));
        console2.log("predicted deployment    ", predicted);
        console2.log("oldToken                ", oldToken);
        console2.log("initialOwner            ", owner);
        console2.log("owner has code          ", owner.code.length != 0);
        console2.log("depositDuration (s)     ", depositDuration);
        console2.log("claimDuration (s)       ", claimDuration);
        console2.log("latePenaltyBps          ", latePenaltyBps);
        console2.log("cancelGrace (s)         ", cancelGrace);

        vm.startBroadcast(deployer);
        deployed = new ArgusMigration(
            oldToken,
            owner,
            uint64(depositDuration),
            uint64(claimDuration),
            uint16(latePenaltyBps),
            uint64(cancelGrace)
        );
        vm.stopBroadcast();

        require(address(deployed) == predicted, "deployment address differs from the prediction");
        console2.log("simulated deployment at ", address(deployed));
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
