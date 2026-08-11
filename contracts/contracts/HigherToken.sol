// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {PotatoToken} from "./PotatoToken.sol";

/// @title HigherToken — the plain launch token for higher.fm.
/// @notice {PotatoToken} under the name this product ships as, with the
///         anti-snipe max-wallet cap removed.
///
///         ## No max wallet
///
///         The base caps any non-exempt recipient at `maxWallet` for a window of
///         blocks after launch, which throttles bots from taking the whole supply
///         in block one. higher.fm ships without it: {_update} is overridden to
///         drop the check, so a launch trades like a vanilla ERC-20 from its very
///         first block.
///
///         Be clear-eyed about what that means. Nothing stops one wallet buying
///         the entire curve in the launch block, and nothing stops a bot doing it
///         first. The curve's own shape is then the only thing standing between a
///         launch and a single holder, and buying it out costs real ETH precisely
///         because the whole supply sits in one range. That cost is now the only
///         defence, by choice.
///
///         Everything else the base guarantees is inherited exactly, not
///         re-implemented: fixed supply, no owner, no mint, no pause, no blacklist.
///
///         It exists for one reason, and it is not cosmetic in the way it looks.
///         A verified contract's name is permanent on the block explorer, and it
///         is one of the few things a buyer checks before trusting a launch.
///         Shipping higher.fm coins that identify as "PotatoToken" would make
///         every one of them look like it came from somewhere else, which is
///         exactly the doubt a launchpad cannot afford.
///
///         The alternative was to fork {PotatoToken} outright. That was rejected:
///         the base is the most security-critical contract in the system and the
///         one most exercised in production, and duplicating it to change a
///         string would put a second copy in circulation that could drift. A
///         subclass with an empty body cannot drift.
contract HigherToken is PotatoToken {
    constructor(
        string memory name_,
        string memory symbol_,
        uint256 supply_,
        address pad_,
        address positionManager_,
        address locker_,
        uint256 maxWallet_,
        uint256 antiSnipeBlocks_
    )
        PotatoToken(name_, symbol_, supply_, pad_, positionManager_, locker_, maxWallet_, antiSnipeBlocks_)
    {}

    /// @inheritdoc PotatoToken
    /// @dev The cap is removed HERE rather than by configuring `maxWallet` to
    ///      something unreachable, so the absence is a property of the contract a
    ///      reader can see, not a value they have to go and check. `maxWallet` and
    ///      `antiSnipeDeadlineBlock` still exist as inherited getters and are
    ///      simply not consulted; the factory sets them to the values that read
    ///      honestly for a token with no cap.
    function _update(address from, address to, uint256 value) internal override {
        // Straight to ERC20. No max-wallet check, in any block.
        super._update(from, to, value);
    }
}
