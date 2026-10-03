// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {ArgusV6CreatorRegistry} from "../../../src/ArgusV6CreatorRegistry.sol";
import {IArgusV6Escrow} from "../../../src/interfaces/IArgusV6Escrow.sol";
import {PayoutConfig} from "../../../src/types/ArgusV6Types.sol";

/// Contracts from later phases are MOCKS in P2a (TakeoverDesk is R6, IdentityClaims P3, the Portal P1d). Each keeps to
/// the spec's interface for the calls the CreatorRegistry makes or receives. None models its real contract's rules.

/// @notice Stand-in for ArgusV6TakeoverDesk (R6): `approve` -> `registry.ctoApply` (R-CR-4), and `cancelAll` (R-CTO-5)
///         recorded per token so tests can see which registry paths cancel open applications.
contract MockDeskP2a {
    ArgusV6CreatorRegistry public registry;
    mapping(address token => uint256) public cancelAllCalls;

    event CancelAllCalled(address indexed token);

    function setRegistry(ArgusV6CreatorRegistry r) external {
        registry = r;
    }

    function approve(address token, address applicant) external {
        registry.ctoApply(token, applicant);
    }

    function cancelAll(address token) external {
        require(msg.sender == address(registry), "registry only");
        ++cancelAllCalls[token];
        emit CancelAllCalled(token);
    }
}

/// @notice Stand-in for ArgusV6IdentityClaims (P3): the provider allowlist view (R-ID-1), the reassign / migrate hops
///         into the registry (R-CR-5), and a claim that pays through the escrow and reports activity (R-CR-7).
contract MockIdentityP2a {
    ArgusV6CreatorRegistry public registry;
    mapping(bytes32 provider => bool) public isProvider;
    /// @notice R-ID-8 view the registry's `bind` reads (v2.14, Q-P3-3); set by the test.
    mapping(bytes32 identityKey => bytes32) public migratedTo;

    function setRegistry(ArgusV6CreatorRegistry r) external {
        registry = r;
    }

    function addProvider(bytes32 p) external {
        isProvider[p] = true;
    }

    function setMigratedTo(bytes32 key, bytes32 to) external {
        migratedTo[key] = to;
    }

    function reassign(address token, PayoutConfig calldata target) external {
        registry.reassignIdentity(token, target);
    }

    function migrate(address token, bytes32 provider, uint256 subject) external {
        registry.migrateIdentity(token, provider, subject);
    }

    /// @notice One token of a claim (R-ID-4 step 2 + 4): pay `key`'s owed balance, then report activity.
    function claim(address token, bytes32 key, address recipient) external returns (uint256 amount) {
        IArgusV6Escrow escrow = IArgusV6Escrow(registry.escrowOf(token));
        amount = escrow.identityOwed(key);
        escrow.payIdentity(key, recipient, amount);
        registry.markIdentityActive(token, key);
    }

    function markOnly(address token, bytes32 key) external {
        registry.markIdentityActive(token, key);
    }
}

/// @notice A Safe-like contract payee: its owner makes it call anything (R-CR-1 "a Safe, a smart account"). It can
///         call but cannot sign.
contract MockSafeLike {
    address public immutable owner;

    constructor(address owner_) {
        owner = owner_;
    }

    function exec(address target, bytes calldata data) external returns (bytes memory) {
        require(msg.sender == owner, "owner");
        (bool ok, bytes memory ret) = target.call(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 32), mload(ret))
            }
        }
        return ret;
    }
}

/// @notice An ERC-1271 contract payee that signs (through its owner's EOA key) but never calls: the case
///         `heartbeatBySig` exists for (R-CR-7, CTO-C).
contract MockERC1271Signer is IERC1271 {
    address public immutable owner;

    constructor(address owner_) {
        owner = owner_;
    }

    function isValidSignature(bytes32 hash, bytes calldata sig) external view returns (bytes4) {
        (address rec, ECDSA.RecoverError err,) = ECDSA.tryRecover(hash, sig);
        return err == ECDSA.RecoverError.NoError && rec == owner ? IERC1271.isValidSignature.selector : bytes4(0);
    }
}
