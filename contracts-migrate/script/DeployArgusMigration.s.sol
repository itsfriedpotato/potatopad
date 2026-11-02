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
///         Optional: MIGRATE_DEPLOYER, the address the prediction is made for (defaults to the script sender).
contract DeployArgusMigration is Script {
    uint256 internal constant LOCAL_CHAIN_ID = 31337;
    /// A different "Kairo" token. PRD section 4: it is never configured.
    address internal constant KAIRO_LOOKALIKE = 0xB09fBCe91FcC0F493207F4EC7BF5317c75902C43;

    error OwnerHasNoCode(address owner, uint256 chainId);
    error OldTokenHasNoCode(address oldToken);
    error LookalikeToken(address oldToken);
    error ValueTooLarge(string name, uint256 value);

    function run() external returns (ArgusMigration deployed) {
        address oldToken = vm.envAddress("MIGRATE_OLD_TOKEN");
        address owner = vm.envAddress("MIGRATE_OWNER");
        uint256 depositDuration = vm.envOr("MIGRATE_DEPOSIT_DURATION", uint256(14 days));
        uint256 claimDuration = vm.envOr("MIGRATE_CLAIM_DURATION", uint256(90 days));
        uint256 latePenaltyBps = vm.envOr("MIGRATE_LATE_PENALTY_BPS", uint256(2_500));
        uint256 cancelGrace = vm.envOr("MIGRATE_CANCEL_GRACE", uint256(30 days));
        address deployer = vm.envOr("MIGRATE_DEPLOYER", msg.sender);

        // C9: the owner holds the old tokens, then USDC, then new tokens (AR-1), so it must be a Safe.
        if (owner.code.length == 0 && block.chainid != LOCAL_CHAIN_ID) revert OwnerHasNoCode(owner, block.chainid);
        if (oldToken == KAIRO_LOOKALIKE) revert LookalikeToken(oldToken);
        if (oldToken.code.length == 0) revert OldTokenHasNoCode(oldToken);
        if (depositDuration > type(uint64).max) revert ValueTooLarge("MIGRATE_DEPOSIT_DURATION", depositDuration);
        if (claimDuration > type(uint64).max) revert ValueTooLarge("MIGRATE_CLAIM_DURATION", claimDuration);
        if (cancelGrace > type(uint64).max) revert ValueTooLarge("MIGRATE_CANCEL_GRACE", cancelGrace);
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
}
