// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice How a launch pays its holder rewards. ONE per-launch flag, three
///         values, one code path in {ArgusV4RewardTracker}.
///
/// @dev `NONE` is the absence of the feature rather than a fourth behaviour: the
///      token clones no tracker and {ArgusV4LaunchToken-_update} does no extra
///      work at all. `QUOTE` and `IN_KIND` differ by ONE stored address - which
///      ERC-20 the tracker pays out - and by nothing else. See the note on
///      {ArgusV4RewardTracker-payoutAsset}.
enum RewardMode {
    NONE,
    QUOTE,
    IN_KIND
}

/// @notice Everything a creator chooses about rewards for one v4 launch.
///
/// @dev `minimumShareBalance` is in TOKEN units (18dp) and is bounded at USE
///      time, not here - see {ArgusV4RewardTracker-_effectiveMinShare}. It is
///      carried in this struct rather than derived because it is the one reward
///      parameter a creator legitimately wants to set per launch.
struct RewardConfig {
    RewardMode mode;
    uint96 minimumShareBalance;
}

/// @title ArgusV4LaunchConfig
/// @notice The pre-launch config a creator writes for their own next v4 launch.
///
/// @dev 🔴 WHY THIS CONTRACT EXISTS AT ALL, because a reviewer's first reaction
///      is that it should not.
///
///      {IArgusV4LaunchToken} is FROZEN. Its eight arguments are
///      `(name, symbol, logoURI, totalSupply, supplyRecipient, owner, portal,
///      extraExempt)` and there is no slot for launch config of any kind.
///      `ArgusV4Portal` is merged and audited and this repository is not allowed
///      to change it, so a per-launch reward flag CANNOT arrive through the
///      seam. Three ways were considered and two rejected:
///
///        1. A POST-LAUNCH OWNER SETTER. Rejected. The Portal passes
///           `owner = msg.sender`, so the creator really could set the mode in a
///           second transaction - but the token is tradeable the instant
///           {ArgusV4Portal-launch} returns, so between the two transactions the
///           launch runs at whatever the default is. That window is small and
///           real, and it is avoidable, which is what makes taking it a choice
///           rather than a constraint.
///        2. ONE TOKEN IMPLEMENTATION PER MODE. Rejected. `tokenImpl` is a
///           Portal constructor immutable, so a second mode means a SECOND
///           PORTAL - two launch indexes, two `allTokens` arrays, two addresses
///           for a front end and an indexer to know about, to express one
///           boolean.
///        3. THIS. The creator writes their config BEFORE the launch, keyed by
///           their own address; the token reads it during `initialize` and
///           copies it into its own storage. The config is fixed before the
///           token exists, so there is no window at all.
///
///      THE KEY IS `msg.sender` HERE AND `owner` THERE, AND THEY ARE THE SAME
///      ADDRESS. `ArgusV4Portal._deployParts` passes its own `msg.sender` as
///      both `owner` and the locker's `creator` (src/ArgusV4Portal.sol:641), so
///      a config written by address A can only ever be read by a launch A
///      itself signed. There is no path by which one creator's config reaches
///      another creator's launch, and that is a property of the key rather than
///      of a check.
///
///      NO OWNER, NO PAUSE, NO UPGRADE, and no per-launch nonce. A config
///      PERSISTS: a creator who launches twice and changes nothing gets the same
///      reward mode both times. That is deliberate - the alternative is a
///      single-use config that silently reverts to defaults on a second launch,
///      which is a worse surprise than a remembered choice.
///
///      A creator who never calls {setConfig} launches with `RewardMode.NONE`,
///      because the zero value of an unwritten mapping IS the zero member of the
///      enum. That is the default by construction rather than by a branch, and
///      `test_unsetCreatorGetsNone` pins it so a future member added at position
///      zero cannot silently change what an absent config means.
contract ArgusV4LaunchConfig {
    /// @notice The config that will be read by `creator`'s next launch.
    mapping(address creator => RewardConfig) public configOf;

    event ConfigSet(address indexed creator, RewardMode mode, uint96 minimumShareBalance);

    /// @notice Write the caller's own launch config. Idempotent, overwritable,
    ///         and callable at any time.
    function setConfig(RewardConfig calldata cfg) external {
        configOf[msg.sender] = cfg;
        emit ConfigSet(msg.sender, cfg.mode, cfg.minimumShareBalance);
    }

    /// @notice Read a creator's config. Returns the `NONE` zero value when the
    ///         creator has never written one.
    /// @dev A getter beside the public mapping because the token reads it through
    ///      an interface and a struct-returning mapping getter decodes as a
    ///      tuple, which is fragile to reorder. This one is explicit.
    function configFor(address creator) external view returns (RewardMode mode, uint96 minimumShareBalance) {
        RewardConfig memory c = configOf[creator];
        return (c.mode, c.minimumShareBalance);
    }
}
