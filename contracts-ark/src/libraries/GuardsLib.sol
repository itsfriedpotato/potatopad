// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {V4PoolKey} from "../ArgusV4FeeLocker.sol";
import {QuoteClass, QuoteRef, IArgusV4QuotePolicy} from "../types/Portal6Types.sol";

interface IV3PoolLike {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function fee() external view returns (uint24);
}

interface IV3FactoryLike {
    function getPool(address, address, uint24) external view returns (address);
}

interface INpmLike {
    function ownerOf(uint256) external view returns (address);
    function positions(uint256)
        external
        view
        returns (
            uint96,
            address,
            address,
            address,
            uint24,
            int24,
            int24,
            uint128,
            uint256,
            uint256,
            uint128,
            uint128
        );
}

interface IPosmLike {
    function ownerOf(uint256) external view returns (address);
    function getPositionLiquidity(uint256) external view returns (uint128);
    function getPoolAndPositionInfo(uint256) external view returns (V4PoolKey memory, uint256);
}

interface IStateViewLike {
    function getSlot0(bytes32) external view returns (uint160, int24, uint24, uint24);
    function getLiquidity(bytes32) external view returns (uint128);
}

interface IERC20BalanceLike {
    function balanceOf(address) external view returns (uint256);
}

interface IOwnableLike {
    function owner() external view returns (address);
}

/// @dev The Portal's own G5-state-3 registry. Called back on `address(this)`
///      - under DELEGATECALL that is still the Portal, so this is a real
///      external STATICCALL to the Portal's own public-mapping getter, not a
///      second copy of its data.
interface IOwnLockerRegistry {
    function isOwnLocker(address locker) external view returns (bool);
}

/// @notice SPEC_PORTAL6_ADMISSION.md's two-class admission guards: G1-G6,
///         restructured so a Class-A (allowlisted-issuer) launch trusts the
///         issuer's identity instead of proving a reference market, and a
///         Class-B (permissionless) launch still proves one.
///
/// @dev EXTERNAL LIBRARY, delegatecalled from {ArgusV4Portal6-launch} exactly
///      as {ArgusV4DevBuy} already is on the shipped line - MEASURE_PORTAL6_CORE_SIZE.md
///      priced the alternative (guards inlined in the Portal) at +4,281 runtime
///      bytes against +665 for a linked library, and the Portal does not have
///      the first number to spend. `address(this)`, `msg.sender` and the
///      reentrancy slot all carry over unchanged under delegatecall, which is
///      why {check} can be called mid-`launch` with no extra argument for
///      identity.
library GuardsLib {
    error QuoteShape();
    error RefPool();
    error RefDepth();
    error RefLock();
    error PolicyRefused();
    error SameControllerLock();

    /// @dev `owner`/`admin` intentionally excluded - the guards never write,
    ///      so they never need the Portal's privileged addresses.
    struct Venues {
        address policy;
        address v3Factory;
        address npm;
        address posm;
        address stateView;
    }

    address private constant DEAD = 0x000000000000000000000000000000000000dEaD;

    /// @notice Admit or refuse `ref.quoteAsset` for `creator`'s launch.
    /// @dev G1 runs for BOTH classes - it is a mechanical ERC-20 sanity check,
    ///      not a trust judgement, and the Portal's own accounting (the
    ///      decimals-normalized floor, the dev-buy pull) depends on it holding
    ///      regardless of who is launching. G2-G6 - the market-reference battery
    ///      - run ONLY for {QuoteClass-PERMISSIONLESS}: an allowlisted issuer is
    ///      trusted by identity, and G2-G6 all presuppose a reference market the
    ///      issuer never has to name (`ref.v3Pool`/`ref.positionId`/the `ref.v4Key*` fields
    ///      are simply unused on that path). This is the two-class split
    ///      SPEC_PORTAL6_ADMISSION.md §2 makes explicit.
    function check(QuoteClass class, address creator, QuoteRef calldata ref, Venues calldata v)
        external
        view
    {
        address q = ref.quoteAsset;
        _g1(q);
        if (class == QuoteClass.PERMISSIONLESS) {
            uint128 floor = IArgusV4QuotePolicy(v.policy).depthFloor(ref.venue);
            if (ref.venue == 0) {
                _v3(creator, ref, q, floor, v);
            } else if (ref.venue == 1) {
                _v4(creator, ref, q, floor, v);
            } else {
                revert RefPool();
            }
            // G6.
            if (!IArgusV4QuotePolicy(v.policy).permitQuote(q, ref)) revert PolicyRefused();
        }
    }

    /// @dev G1: has code, and reports decimals a canonical-18dp comparison can
    ///      scale up rather than truncate. A lying `decimals()` is out of
    ///      scope here - see SPEC_PORTAL6.md §1.3's own table for what this
    ///      guard was always accepted not to catch.
    function _g1(address q) private view {
        if (q == address(0) || q.code.length == 0) revert QuoteShape();
        try IERC20Metadata(q).decimals() returns (uint8 d) {
            if (d > 18) revert QuoteShape();
        } catch {
            revert QuoteShape();
        }
    }

    function _v3(address creator, QuoteRef calldata ref, address q, uint128 floorNormalized18, Venues calldata v)
        private
        view
    {
        address pool = ref.v3Pool;
        address t0 = IV3PoolLike(pool).token0();
        address t1 = IV3PoolLike(pool).token1();
        uint24 f = IV3PoolLike(pool).fee();
        // G2.
        if (t0 != q && t1 != q) revert RefPool();
        if (IV3FactoryLike(v.v3Factory).getPool(t0, t1, f) != pool) revert RefPool();
        // G4, FIXED: a decimals-normalized quote balance, not raw
        // `liquidity()`. `liquidity()` is the pool's internal virtual-reserve
        // unit - it is not comparable across pools of different tick spacing
        // or across quote assets of different decimals, so a single
        // `depthFloor` value meant one thing on a 6dp quote and a different
        // one on an 18dp quote. The quote asset's OWN balance in the pool,
        // scaled to a canonical 18 decimals, is directly comparable
        // regardless of what the quote is - and is a harder number to game
        // than an in-range-only virtual-liquidity figure, since it counts
        // real tokens the pool actually holds rather than a function of the
        // current tick. `dec <= 18` is guaranteed by G1, so the shift below
        // never underflows.
        uint8 dec = IERC20Metadata(q).decimals();
        uint256 bal = IERC20BalanceLike(q).balanceOf(pool);
        uint256 normalized = dec == 18 ? bal : bal * (10 ** (18 - dec));
        if (normalized < floorNormalized18 || bal == 0) revert RefDepth();
        // G5.
        _checkLock(creator, _v3LockOwner(v.npm, ref.positionId, t0, t1, f), v);
    }

    function _v3LockOwner(address npm, uint256 positionId, address t0, address t1, uint24 f)
        private
        view
        returns (address owner)
    {
        (,, address p0, address p1, uint24 pf,,, uint128 pl,,,,) = INpmLike(npm).positions(positionId);
        if (p0 != t0 || p1 != t1 || pf != f || pl == 0) revert RefLock();
        owner = INpmLike(npm).ownerOf(positionId);
    }

    function _v4(address creator, QuoteRef calldata ref, address q, uint128 floor, Venues calldata v)
        private
        view
    {
        // Rebuilt in memory from the flattened calldata fields - see
        // {QuoteRef}'s own note on why `v4Key` is not a nested struct there.
        V4PoolKey memory k = V4PoolKey({
            currency0: ref.v4KeyCurrency0,
            currency1: ref.v4KeyCurrency1,
            fee: ref.v4KeyFee,
            tickSpacing: ref.v4KeyTickSpacing,
            hooks: ref.v4KeyHooks
        });
        // G3.
        if (k.currency0 != q && k.currency1 != q) revert RefPool();
        bytes32 id = keccak256(abi.encode(k));
        (uint160 sqrtP,,,) = IStateViewLike(v.stateView).getSlot0(id);
        if (sqrtP == 0) revert RefPool();
        // G4-v4: DELIBERATELY UNFIXED. TODO(GuardsLib-G4-v4): this still
        // compares `StateView.getLiquidity` - in-range virtual liquidity, not
        // a decimals-normalized balance - so it carries every limitation
        // SPEC_PORTAL6.md's G4 row already named: it sees depth at the
        // CURRENT tick only, and a position sitting exactly on it reads zero
        // against a real lock (the spec's own ELIZABAO control). The v3 fix
        // two functions up is NOT mirrored here on purpose - v4's positions
        // are read through {IPosmLike-getPositionLiquidity}, a different
        // shape than a pool-held ERC-20 balance, and normalizing it correctly
        // needs its own measured round rather than a copy-paste of the v3
        // fix. Flagged here, loudly, for whoever picks that round up next -
        // NOT silently carried forward as if it were equivalent to the v3
        // guard beside it.
        if (IStateViewLike(v.stateView).getLiquidity(id) < floor) revert RefDepth();
        // G5.
        (V4PoolKey memory got,) = IPosmLike(v.posm).getPoolAndPositionInfo(ref.positionId);
        if (keccak256(abi.encode(got)) != id) revert RefLock();
        if (IPosmLike(v.posm).getPositionLiquidity(ref.positionId) == 0) revert RefLock();
        _checkLock(creator, IPosmLike(v.posm).ownerOf(ref.positionId), v);
    }

    /// @dev G5, WIDENED FROM ONE ADMITTED STATE TO FOUR: SPEC_PORTAL6.md's
    ///      original G5 admitted exactly one shape - `policy.isLocker(owner)`
    ///      - and named as its own uncatchable limitation that "locked" was
    ///      an allowlist membership rather than a property of the position.
    ///      Four states, checked in this order:
    ///        1. BURNED    - owner is the dead address. Nothing to trust; the
    ///                       position can never move again.
    ///        2. REJECTED  - owner is controlled by (or IS) the creator
    ///                       launching THIS token. A creator locking their own
    ///                       reference position to themselves and presenting
    ///                       it as proof is not a lock, it is a mirror - so
    ///                       this is checked BEFORE either admitted state
    ///                       below can fire, not after.
    ///        3. ADAPTER-ALLOWLISTED - `policy.isLocker(owner)`. The original
    ///                       admitted state; unchanged.
    ///        4. OUR OWN LOCKER - `owner` is registered in the Portal's OWN
    ///                       {isOwnLocker} mapping, written by its own
    ///                       {_deployParts} for every locker it has ever
    ///                       cloned. Trustless in a way state 3 is not: it
    ///                       does not depend on the admin having remembered
    ///                       to allowlist anything, because the registry is
    ///                       "did THIS Portal deploy it", not "did someone
    ///                       say so".
    function _checkLock(address creator, address owner, Venues calldata v) private view {
        if (owner == DEAD) return;
        if (_sameController(owner, creator)) revert SameControllerLock();
        if (IArgusV4QuotePolicy(v.policy).isLocker(owner)) return;
        if (IOwnLockerRegistry(address(this)).isOwnLocker(owner)) return;
        revert RefLock();
    }

    /// @dev 🔴 MEASURED, NOT ASSUMED: a bare `try/catch` around
    ///      `IOwnableLike(owner).owner()` does NOT catch every failure mode.
    ///      Solidity inserts an `extcodesize` check after a call that
    ///      expects return data, and when `owner` has no code that check
    ///      reverts "call to non-contract address" - which propagated
    ///      straight through the `catch` clause below and failed this
    ///      contract's OWN test suite (`GuardsLibTwoClassTest`, every G5
    ///      case whose `owner` was a bare address) before this line existed.
    ///      A same-controller check has no meaning against an address that
    ///      cannot BE a controller, so the code-length check both fixes the
    ///      crash and is the semantically right answer: no code, no owner().
    function _sameController(address owner, address creator) private view returns (bool) {
        if (owner == creator) return true;
        if (owner.code.length == 0) return false;
        try IOwnableLike(owner).owner() returns (address o) {
            return o == creator;
        } catch {
            return false;
        }
    }
}
