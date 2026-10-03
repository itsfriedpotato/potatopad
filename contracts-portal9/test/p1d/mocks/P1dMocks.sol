// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IArgusV6CreatorRegistry} from "../../../src/interfaces/IArgusV6CreatorRegistry.sol";
import {IArgusV6Portal} from "../../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6Token} from "../../../src/interfaces/IArgusV6Token.sol";
import {PayoutConfig, PayoutMode} from "../../../src/types/ArgusV6Types.sol";

/// @notice P1d mock of the CreatorRegistry (P2), kept to `IArgusV6CreatorRegistry` exactly as it is on this branch, plus
///         the `portal()`, `takeoverDesk()` and `identityClaims()` getters the Portal's R-POR-11 cross-check reads
///         (v2.13 Q-D3; P2a's names) and test setters for them. `bind` stores the
///         config verbatim (so `configOf` returns what the Portal passed), records the launcher as creator of record,
///         and - to test v2.12 Q-P2A-8 - asks the Portal's `isReserved` about the in-flight launch's own token, hook,
///         escrow and locker and about every payee, recording the answers. It refuses a reserved payee, as the real
///         registry does (R-CR-1).
contract MockP1dCreatorRegistry is IArgusV6CreatorRegistry {
    error NotPortal();
    error ReservedAddress(address addr);
    error Unmodelled();

    address public portal;
    address public takeoverDesk;
    address public identityClaims;
    mapping(address token => PayoutConfig) internal _config;
    mapping(address token => address) public creatorOfRecord;
    mapping(address token => uint64) public lastActive;
    /// @dev What `isReserved` said at `bind` for the in-flight token, hook, escrow and locker.
    mapping(address token => bool[4]) internal _inFlight;
    uint256 public binds;

    function setPortal(address p) external {
        portal = p;
    }

    function setWiring(address desk_, address identityClaims_) external {
        takeoverDesk = desk_;
        identityClaims = identityClaims_;
    }

    function bind(address token, PayoutConfig calldata config, address launcher) external {
        if (msg.sender != portal) revert NotPortal();
        IArgusV6Portal P = IArgusV6Portal(portal);
        IArgusV6Token t = IArgusV6Token(token);
        _inFlight[token] = [
            P.isReserved(token, token),
            P.isReserved(token, t.hook()),
            P.isReserved(token, t.escrow()),
            P.isReserved(token, t.locker())
        ];
        if (config.mode == PayoutMode.WALLET) {
            if (P.isReserved(token, config.wallet)) revert ReservedAddress(config.wallet);
        } else if (config.mode == PayoutMode.SPLIT) {
            for (uint256 i; i < config.split.length; ++i) {
                if (P.isReserved(token, config.split[i].wallet)) revert ReservedAddress(config.split[i].wallet);
            }
        }
        _config[token] = config;
        creatorOfRecord[token] = launcher;
        lastActive[token] = uint64(block.timestamp);
        ++binds;
        emit CreatorOfRecordChanged(token, address(0), launcher);
    }

    function inFlightReserved(address token) external view returns (bool[4] memory) {
        return _inFlight[token];
    }

    function configOf(address token) external view returns (PayoutConfig memory) {
        return _config[token];
    }

    function payeesOf(address token) external view returns (address[] memory a) {
        PayoutConfig storage c = _config[token];
        if (c.mode == PayoutMode.WALLET) {
            a = new address[](1);
            a[0] = c.wallet;
        } else if (c.mode == PayoutMode.SPLIT) {
            a = new address[](c.split.length);
            for (uint256 i; i < a.length; ++i) {
                a[i] = c.split[i].wallet;
            }
        }
    }

    /// @dev R-ID-1 (v2.12, P2a Q-P2A-3): `abi.encode`, not packed.
    function identityKeyOf(address token) external view returns (bytes32) {
        PayoutConfig storage c = _config[token];
        if (c.mode != PayoutMode.IDENTITY) return bytes32(0);
        return keccak256(abi.encode("argus.v6.identity", c.provider, c.subject));
    }

    function markActive(address token) external {
        lastActive[token] = uint64(block.timestamp);
    }

    // ---------------------------------------------------------------- P2 surface, not modelled in P1d
    function recoverLeg(address, uint8, address) external pure {
        revert Unmodelled();
    }

    function requestPayoutChange(address, uint8, address) external pure {
        revert Unmodelled();
    }

    function cancelPayoutRequest(address, uint8) external pure {
        revert Unmodelled();
    }

    function approvePayoutRequest(address, uint8) external pure {
        revert Unmodelled();
    }

    function ctoApply(address, address) external pure {
        revert Unmodelled();
    }

    function heartbeat(address, uint8) external pure {
        revert Unmodelled();
    }

    function heartbeatBySig(address, uint8, uint256, bytes calldata) external pure {
        revert Unmodelled();
    }
}

/// @notice P1d mock of the TakeoverDesk (P2b): only the `portal()` and `registry()` getters the Portal's R-POR-11
///         cross-check reads (v2.13 Q-D3; P2b's names).
contract MockP1dTakeoverDesk {
    address public portal;
    address public registry;

    function setPortal(address p) external {
        portal = p;
    }

    function setRegistry(address r) external {
        registry = r;
    }
}

/// @notice P1d mock of the lane executor (P4): only the `portal()` and `lockVault()` getters (R-POR-11 v2.13 Q-D3; P4a's
///         names; R-EX-1 reads `launches`).
contract MockP1dLaneExecutor {
    address public portal;
    address public lockVault;

    function setPortal(address p) external {
        portal = p;
    }

    function setLockVault(address v) external {
        lockVault = v;
    }
}

/// @notice P1d mock of IdentityClaims (P3): the provider allowlist (R-ID-1) the Portal reads for an IDENTITY payout, and
///         the `portal()` getter of the R-POR-11 cross-check (v2.13 Q-D3).
contract MockP1dIdentityClaims {
    mapping(bytes32 provider => bool) public isProvider;
    address public portal;

    function addProvider(bytes32 p) external {
        isProvider[p] = true;
    }

    function setPortal(address p) external {
        portal = p;
    }
}

/// @notice P1d mock of the BasketFactory (P2b): `isBasket` (v2.13 Q-D2), true for every basket it "created".
contract MockP1dBasketFactory {
    mapping(address addr => bool) public isBasket;

    function setBasket(address b, bool v) external {
        isBasket[b] = v;
    }
}
