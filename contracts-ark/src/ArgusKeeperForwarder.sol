// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ArgusErrors} from "./types/ArgusTypes.sol";

/// @notice The one call the forwarder makes: Portal #7's splitter's crank.
interface IArgusConvertingSplitter {
    function convert(uint256 amountIn, uint256 minOut) external returns (uint256 quoteSpent, uint256 usdcOut);
}

/// @title ArgusKeeperForwarder
/// @notice The keeper every Portal #7 launch freezes. The Safe decides which
///         keys may call through it, and can change that at any time, so a
///         keeper key rotates on launches that are already live.
///
/// @dev ------------------------------------------------------------------
///      WHY A FORWARDER
///      ------------------------------------------------------------------
///      `ArgusV4HookedSplitter7` copies its keeper out of the route registry
///      in `initialize` and never reads the registry again (qa-11 §4.2). A key
///      frozen there could never be rotated: a stolen one would convert up to
///      the cap every hour for as long as the thief kept going, and a lost one
///      would stop conversion until the seven-day fallback. The Safe points
///      the registry's keeper at THIS contract instead, so what every launch
///      freezes is this address, and the key behind it is the Safe's to change
///      (SPEC_PORTAL7.md §3.5).
///
///      ------------------------------------------------------------------
///      WHAT THE SAFE GAINS, AND WHAT IT DOES NOT
///      ------------------------------------------------------------------
///      {setKeeper} is INSTANT, with no queue, because it only decides who may
///      call a crank each launch already bounds: `convert` is capped per window
///      by the launch's frozen tier cap and route ceiling, it pays only the
///      launch's frozen treasury, creator and tracker, and it runs only on the
///      launch's frozen route. Choosing the caller moves no money anywhere a
///      keeper could not already send it. What the Safe DOES gain is the power
///      to stop every live launch's conversions at once, by accepting no key;
///      each launch's `releaseStale` still pays out in kind after seven days.
///
///      IT HOLDS NOTHING: no token, no allowance, no ether. It has no other
///      entry point and no upgrade path, and {admin} is an immutable with no
///      transfer and no renounce, the registry's and Portal #6's reasons
///      verbatim: a Safe rotates its owners without changing its address.
///
///      ANY `splitter` MAY BE NAMED. Calling a contract that did not freeze this
///      forwarder as its keeper is refused by that contract, and calling one
///      that is not a splitter at all reaches nothing this forwarder is trusted
///      by. There is no list to keep in step with the launches.
contract ArgusKeeperForwarder {
    // forge-lint: disable-next-line(screaming-snake-case-immutable)
    address public immutable admin;

    /// @notice Whether `key` may {convert} through this forwarder now.
    mapping(address key => bool) public isKeeper;

    event KeeperSet(address indexed key, bool allowed);

    error NotAdmin();
    error NotKeeper();
    error Unchanged();

    constructor(address admin_) {
        if (admin_ == address(0)) revert ArgusErrors.ZeroAddress();
        admin = admin_;
    }

    /// @notice Accept (`true`) or refuse (`false`) `key`. Instant; reaches every
    ///         launch that froze this forwarder, live ones included.
    /// @dev More than one key may be accepted at once, so a rotation can add
    ///      the new key before it refuses the old one and never leave a gap.
    function setKeeper(address key, bool allowed) external {
        if (msg.sender != admin) revert NotAdmin();
        if (key == address(0)) revert ArgusErrors.ZeroAddress();
        if (isKeeper[key] == allowed) revert Unchanged();
        isKeeper[key] = allowed;
        emit KeeperSet(key, allowed);
    }

    /// @notice Run `splitter`'s crank as its frozen keeper. Accepted keys only.
    /// @dev The splitter's own result and its own reverts come back unchanged.
    function convert(address splitter, uint256 amountIn, uint256 minOut)
        external
        returns (uint256 quoteSpent, uint256 usdcOut)
    {
        if (!isKeeper[msg.sender]) revert NotKeeper();
        return IArgusConvertingSplitter(splitter).convert(amountIn, minOut);
    }
}
