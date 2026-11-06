// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {IArgusV6QuoteRegistry} from "./interfaces/IArgusV6QuoteRegistry.sol";
import {IArgusV6PriceReader} from "./interfaces/IArgusV6PriceReader.sol";
import {IArgusV6Basket, IArgusV6BasketFactory} from "./interfaces/IArgusV6Baskets.sol";
import {QuoteKind, PricePool, PricePoolSpec, PriceRead} from "./types/ArgusV6Types.sol";
import {ArgusV6SafeOwned} from "./base/ArgusV6SafeOwned.sol";

/// @title ArgusV6QuoteRegistry - pricing-only quote registry (PRD §6.8)
/// @notice Admission (R-QR-1, R-QR-6), Safe-only instant setters with old/new events (R-QR-2), pool-only pricing on
///         approved venues (R-QR-3, R-QR-4) and one shared bond price per quote (R-QR-7, DEC-7).
///         Two read paths share one capped read:
///         - Portal path, `priceUsd` (view): 1-3 pools, median / band / single; REVERTS if gas-starved.
///         - Bond path, `bondPriceUsd` / `refreshBondPrice`: the primary pool only; a failed or gas-starved read
///           writes nothing and returns `ok = false`.
///         Price venue kinds are OPEN (v2.10): the Safe registers a kind with its audited reader (`setPriceReader`);
///         the reader confirms pools against the kind's approved factories and reads prices, and declares whether the
///         kind is current-price-only. The registry knows no kind by name; it enforces "never primary, never alone"
///         from the reader's declaration, snapshotted into each pool entry.
///         BASKETS (P2b, §6.16): admitted only by the wired BasketFactory (`admitBasket`); priced as the sum of
///         `unitAmounts_i x price(constituent_i)` on both paths (R-BSK-3, R-QR-7). A basket stores no bond price of its
///         own: its shared price is composed on every call from its constituents' shared prices, each refreshed under
///         the R-QR-7 rule, so one refresh per constituent serves every basket and launch that uses it.
contract ArgusV6QuoteRegistry is IArgusV6QuoteRegistry, ArgusV6SafeOwned {
    // ---------------------------------------------------------------- constants
    /// @notice R-QR-3 (v2.11, dev review C23): the default gas cap per pool read (the reader call, including its
    ///         `observe` / `extsload`): 150,000. Evidence (spec R-QR-3): worst live read 82,504; 92,116 with a pool's
    ///         observation cardinality forced to the maximum (P1a); 97,000-102,000 modelled for a fully written
    ///         maximum-size history plus the reader's own work. The v2.10 fixed 120,000 is withdrawn.
    uint256 public constant DEFAULT_PRICE_READ_GAS_CAP = 150_000;
    /// @notice R-QR-3 (v2.11): `setPriceReadGasCap` bounds. The floor keeps the cap above the griefable range; the
    ///         ceiling bounds what one read can cost a swap on the bond path. Delta D1 (I5): the floor is raised from
    ///         120,000 to 150,000 (the default), so the Safe can no longer set a cap below the evidenced read budget.
    uint256 public constant MIN_PRICE_READ_GAS_CAP = 150_000;
    uint256 public constant MAX_PRICE_READ_GAS_CAP = 500_000;
    /// @notice R-QR-3 guard overhead: covers the CALL itself (cold reader access 2,600 + base cost; the guard runs after
    ///         the call data is built) so that, when `gasleft() >= cap * 64/63 + overhead`, the reader receives the full
    ///         cap despite the 63/64 rule. Proven by test_R_QR_3_guardExactAtCapBoundary (a read needing ~the whole cap).
    uint256 public constant PRICE_READ_GAS_OVERHEAD = 10_000;
    /// @notice R-QR-6 flags. Both must be false to admit (FEE_ON_TRANSFER: except `feeOnTransferException`).
    uint8 public constant FLAG_REBASING = 1;
    uint8 public constant FLAG_FEE_ON_TRANSFER = 2;
    uint256 internal constant MAX_PRICE_POOLS = 3;
    uint256 internal constant USD_PRICE = 1e18;

    /// @notice R-QR-6 "ARGUS exception (v2.5) ... Admit it by name": the one quote that may be admitted with
    ///         FEE_ON_TRANSFER set (ARGUS taxes transfers to and from its own v3 pool only). Zero = no exception.
    address public immutable feeOnTransferException;

    struct Quote {
        bool admitted;
        bool revoked;
        bool isUsd;
        QuoteKind kind;
        uint8 decimals;
        uint8 flags;
        uint16 maxDeviationBps;
        bytes32 symbolHash;
        bytes32 priceSourceHash;
        uint256 minCrankRaw;
    }

    struct Venue {
        bool approved;
        bytes32 kind;
    }

    /// @dev A registered price venue kind (v2.10). A kind exists iff it has a reader.
    struct VenueKindInfo {
        address reader;
        bool currentPriceOnly;
    }

    /// @dev One basket constituent, one slot (the factory caps unit amounts at 2^96 - 1).
    struct BasketPart {
        address constituent;
        uint96 unitAmount;
    }

    struct BondPrice {
        uint192 price;
        uint64 updatedAt; // block number (DEC-3); 0 = none
    }

    mapping(address quote => Quote) internal _quotes;
    mapping(address quote => PricePool[]) internal _pricePools;
    mapping(address factory => Venue) internal _venues;
    mapping(bytes32 kind => VenueKindInfo) internal _venueKinds;
    mapping(address quote => BondPrice) internal _bondPrices;
    mapping(bytes32 symbolHash => bool) public isQuoteSymbol;
    /// @notice R-POR-8 (P1d): every reader ever registered for a venue kind. Never cleared: registered pools snapshot
    ///         their reader, so a replaced reader can still be pricing a quote.
    mapping(address reader => bool) public isPriceReader;
    /// @notice R-QR-3 (v2.11): the current gas cap per pool read; the `gasleft()` guard uses it. Safe-settable within
    ///         [MIN_PRICE_READ_GAS_CAP, MAX_PRICE_READ_GAS_CAP] by `setPriceReadGasCap`.
    uint256 public priceReadGasCap = DEFAULT_PRICE_READ_GAS_CAP;
    /// @notice P2b: the BasketFactory (Safe-wired once).
    address public basketFactory;
    /// @notice R-POR-4: 0 for a TOKEN quote.
    mapping(address quote => bytes32) public basketCompositionHash;
    mapping(address basket => BasketPart[]) internal _basketParts;

    constructor(address safe_, address feeOnTransferException_) ArgusV6SafeOwned(safe_) {
        feeOnTransferException = feeOnTransferException_;
    }

    // ================================================================ views (R-QR-1)
    function admitted(address quote) external view returns (bool) {
        return _quotes[quote].admitted;
    }

    function revoked(address quote) external view returns (bool) {
        return _quotes[quote].revoked;
    }

    function decimals(address quote) external view returns (uint8) {
        return _quotes[quote].decimals;
    }

    function kind(address quote) external view returns (QuoteKind) {
        return _quotes[quote].kind;
    }

    function symbolHash(address quote) external view returns (bytes32) {
        return _quotes[quote].symbolHash;
    }

    /// @dev A basket's hash is live: its composition and each constituent's own price-source hash (R-POR-4).
    function priceSourceHash(address quote) external view returns (bytes32) {
        Quote storage q = _quotes[quote];
        if (q.kind != QuoteKind.BASKET) return q.priceSourceHash;
        BasketPart[] storage parts = _basketParts[quote];
        uint256 n = parts.length;
        bytes32[] memory hs = new bytes32[](n);
        for (uint256 i; i < n; ++i) {
            hs[i] = _quotes[parts[i].constituent].priceSourceHash;
        }
        return keccak256(abi.encode(basketCompositionHash[quote], hs));
    }

    function isUsd(address quote) external view returns (bool) {
        return _quotes[quote].isUsd;
    }

    function minCrankRaw(address quote) external view returns (uint256) {
        return _quotes[quote].minCrankRaw;
    }

    function flags(address quote) external view returns (uint8) {
        return _quotes[quote].flags;
    }

    function pricePools(address quote) external view returns (PricePool[] memory pools, uint16 maxDeviationBps) {
        return (_pricePools[quote], _quotes[quote].maxDeviationBps);
    }

    function basketParts(address basket) external view returns (address[] memory cs, uint256[] memory us) {
        BasketPart[] storage parts = _basketParts[basket];
        uint256 n = parts.length;
        cs = new address[](n);
        us = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            (cs[i], us[i]) = (parts[i].constituent, parts[i].unitAmount);
        }
    }

    function priceVenues(address factory) external view returns (bool approved, bytes32 kind_) {
        Venue memory v = _venues[factory];
        return (v.approved, v.kind);
    }

    function priceReader(bytes32 kind_) external view returns (address) {
        return _venueKinds[kind_].reader;
    }

    function isCurrentPriceOnly(bytes32 kind_) external view returns (bool) {
        return _venueKinds[kind_].currentPriceOnly;
    }

    /// @dev A basket: composed from the stored constituent prices, `updatedAt` = the oldest of them (a $1 constituent
    ///      counts as current); (0, 0) if any constituent has none.
    function bondPrice(address quote) external view returns (uint256 price, uint256 updatedAt) {
        if (_quotes[quote].kind != QuoteKind.BASKET) {
            BondPrice memory b = _bondPrices[quote];
            return (b.price, b.updatedAt);
        }
        BasketPart[] storage parts = _basketParts[quote];
        uint256 n = parts.length;
        updatedAt = block.number;
        for (uint256 i; i < n; ++i) {
            Quote storage c = _quotes[parts[i].constituent];
            uint256 p = USD_PRICE;
            if (!c.isUsd) {
                BondPrice memory b = _bondPrices[parts[i].constituent];
                if (b.updatedAt == 0) return (0, 0);
                p = b.price;
                if (b.updatedAt < updatedAt) updatedAt = b.updatedAt;
            }
            price += _value(parts[i].unitAmount, p, c.decimals);
        }
    }

    // ================================================================ Safe setters (R-QR-2)
    /// @notice R-QR-1, R-QR-6. Decimals and symbol are read from the token, never passed in. Kind BASKET is P2b.
    function admitQuote(address quote, QuoteKind kind_, bool isUsd_, uint256 minCrankRaw_, uint8 flags_)
        external
        onlySafe
    {
        if (quote == address(0)) revert ZeroAddress();
        if (quote.code.length == 0) revert NoCode(quote);
        // R-BSK-2: a basket is admitted only by the BasketFactory's `create`, and never as a TOKEN quote.
        if (kind_ == QuoteKind.BASKET) revert BasketViaFactoryOnly();
        address bf = basketFactory;
        if (bf != address(0) && IArgusV6BasketFactory(bf).isBasket(quote)) revert IsABasket(quote);
        if (flags_ & ~(FLAG_REBASING | FLAG_FEE_ON_TRANSFER) != 0) revert UnknownFlags(flags_);
        if (flags_ & FLAG_REBASING != 0) revert NotAdmissible(quote, flags_);
        if (flags_ & FLAG_FEE_ON_TRANSFER != 0 && quote != feeOnTransferException) {
            revert NotAdmissible(quote, flags_);
        }
        _admit(quote, kind_, isUsd_, minCrankRaw_, flags_);
    }

    /// @notice P2b, one-shot (§7: "Create a basket and admit it as a quote" runs through it). Instant, event.
    function setBasketFactory(address factory) external onlySafe {
        if (factory == address(0)) revert ZeroAddress();
        if (basketFactory != address(0)) revert BasketFactoryAlreadySet();
        basketFactory = factory;
        emit BasketFactorySet(address(0), factory);
    }

    /// @notice R-BSK-2 / R-QR-1 kind BASKET. The composition is read from the basket itself (immutable there) and
    ///         stored here; each constituent must be an admitted, unrevoked TOKEN quote (so no nested basket) with a
    ///         live `priceUsd`; `minCrankRaw` = $1 of basket at the admission price, rounded up.
    function admitBasket(address basket) external {
        if (msg.sender != basketFactory) revert NotBasketFactory();
        IArgusV6Basket b = IArgusV6Basket(basket);
        address[] memory cs = b.constituents();
        uint256[] memory us = b.unitAmounts();
        BasketPart[] storage parts = _basketParts[basket];
        for (uint256 i; i < cs.length; ++i) {
            Quote storage c = _quotes[cs[i]];
            if (!c.admitted || c.revoked || c.kind != QuoteKind.TOKEN) revert BadConstituent(cs[i]);
            // casting is safe: the factory refuses unit amounts above type(uint96).max.
            // forge-lint: disable-next-line(unsafe-typecast)
            parts.push(BasketPart({constituent: cs[i], unitAmount: uint96(us[i])}));
        }
        bytes32 h = keccak256(abi.encode(cs, us));
        basketCompositionHash[basket] = h;
        // R-BSK-2 "live price sources": the composed price must be readable now (every constituent priced).
        (uint256 price, bool ok) = _basketPrice(basket);
        if (!ok) revert BadConstituent(basket);
        _admit(basket, QuoteKind.BASKET, false, Math.mulDiv(1e36, 1, price, Math.Rounding.Ceil), 0);
        emit BasketAdmitted(basket, h, cs, us);
    }

    function _admit(address quote, QuoteKind kind_, bool isUsd_, uint256 minCrankRaw_, uint8 flags_) internal {
        Quote storage q = _quotes[quote];
        if (q.admitted) revert AlreadyAdmitted(quote);
        if (minCrankRaw_ == 0) revert ZeroMinCrankRaw();
        uint8 dec = IERC20Metadata(quote).decimals();
        if (dec > 18) revert UnsupportedDecimals(dec);
        bytes32 symHash = keccak256(bytes(IERC20Metadata(quote).symbol()));

        q.admitted = true;
        q.isUsd = isUsd_;
        q.kind = kind_;
        q.decimals = dec;
        q.flags = flags_;
        q.symbolHash = symHash;
        q.minCrankRaw = minCrankRaw_;
        isQuoteSymbol[symHash] = true;
        emit QuoteAdmitted(quote, kind_, isUsd_, dec, symHash, minCrankRaw_, flags_);
    }

    /// @notice R-QR-2 (v2.10: reversible): `true` stops new launches on `quote`, `false` allows them again. Instant.
    ///         Neither direction ever touches existing launches (they snapshotted everything at launch).
    function setRevoked(address quote, bool revoked_) external onlySafe {
        Quote storage q = _quotes[quote];
        if (!q.admitted) revert NotAdmitted(quote);
        emit QuoteRevokedSet(quote, q.revoked, revoked_);
        q.revoked = revoked_;
    }

    function setMinCrankRaw(address quote, uint256 minCrankRaw_) external onlySafe {
        Quote storage q = _quotes[quote];
        if (!q.admitted) revert NotAdmitted(quote);
        if (minCrankRaw_ == 0) revert ZeroMinCrankRaw();
        emit MinCrankRawSet(quote, q.minCrankRaw, minCrankRaw_);
        q.minCrankRaw = minCrankRaw_;
    }

    /// @notice R-QR-3: approve by address and store the kind; never probe. Approving needs a registered kind.
    ///         Withdrawing a venue stops NEW registrations on it (v2.10); pools already registered on it keep pricing
    ///         until the Safe re-points the quote with `setPricePools`.
    function setPriceVenue(address factory, bytes32 kind_, bool approved_) external onlySafe {
        if (factory == address(0)) revert ZeroAddress();
        if (approved_ && _venueKinds[kind_].reader == address(0)) revert VenueKindNotRegistered(kind_);
        Venue memory old = _venues[factory];
        _venues[factory] = Venue({approved: approved_, kind: kind_});
        emit PriceVenueSet(factory, old.approved, old.kind, approved_, kind_);
    }

    /// @notice R-QR-3 / R-QR-4 (v2.10): register a price venue kind with its audited reader, or replace the reader of
    ///         a registered kind. The reader must declare that kind. Its `currentPriceOnly` declaration is recorded
    ///         when the kind is first registered and a replacement must declare the same: a different status is a
    ///         different kind. Pools already registered keep the reader they snapshotted.
    function setPriceReader(bytes32 kind_, address reader) external onlySafe {
        if (kind_ == bytes32(0)) revert ZeroVenueKind();
        if (reader == address(0)) revert ZeroAddress();
        if (reader.code.length == 0) revert NoCode(reader);
        if (IArgusV6PriceReader(reader).venueKind() != kind_) revert ReaderKindMismatch(reader, kind_);
        bool currentOnly = IArgusV6PriceReader(reader).currentPriceOnly();
        VenueKindInfo storage k = _venueKinds[kind_];
        address oldReader = k.reader;
        if (oldReader != address(0) && k.currentPriceOnly != currentOnly) revert CurrentPriceOnlyChanged(kind_);
        k.reader = reader;
        k.currentPriceOnly = currentOnly;
        isPriceReader[reader] = true;
        emit PriceReaderSet(kind_, oldReader, reader, currentOnly);
    }

    /// @notice R-QR-4 / DEC-8: instant. 1-3 pools; `pools[0]` is a TWAP venue (R-QR-7); at most one current-price-only
    ///         pool (v2.24, IA1-002); no duplicates; the band is
    ///         required (0 < bps <= 10,000) for 2+ pools and must be 0 for one. Clears the shared bond price (R-QR-7).
    function setPricePools(address quote, PricePoolSpec[] calldata specs, uint16 maxDeviationBps) external onlySafe {
        Quote storage q = _quotes[quote];
        if (!q.admitted) revert NotAdmitted(quote);
        if (q.isUsd) revert UsdQuoteHasNoPools(quote);
        // R-QR-7: a basket has no pools of its own; it is composed from its constituents.
        if (q.kind == QuoteKind.BASKET) revert BasketHasNoPools(quote);
        uint256 n = specs.length;
        if (n == 0 || n > MAX_PRICE_POOLS) revert BadPoolCount(n);
        if (n == 1 ? maxDeviationBps != 0 : (maxDeviationBps == 0 || maxDeviationBps > 10_000)) {
            revert BadMaxDeviation(maxDeviationBps);
        }

        PricePool[] memory entries = new PricePool[](n);
        uint256 currentOnly;
        for (uint256 i; i < n; ++i) {
            entries[i] = _validatePool(quote, specs[i]);
            if (entries[i].currentPriceOnly) ++currentOnly;
            for (uint256 j; j < i; ++j) {
                if (entries[j].pool == entries[i].pool && entries[j].poolId == entries[i].poolId) {
                    revert DuplicatePool();
                }
            }
        }
        // R-QR-3 / R-QR-7: a current-price-only pool is never primary, and (v2.24, IA1-002) a route holds at most one,
        // so the median of three always has two TWAPs around it.
        if (entries[0].currentPriceOnly) revert PrimaryMustBeTwap();
        if (currentOnly > 1) revert TooManyCurrentPricePools(currentOnly);

        PricePool[] memory oldPools = _pricePools[quote];
        uint16 oldMaxDeviationBps = q.maxDeviationBps;
        bytes32 oldHash = q.priceSourceHash;
        bytes32 newHash = keccak256(abi.encode(entries, maxDeviationBps));

        delete _pricePools[quote];
        PricePool[] storage stored = _pricePools[quote];
        for (uint256 i; i < n; ++i) {
            stored.push(entries[i]);
        }
        q.maxDeviationBps = maxDeviationBps;
        q.priceSourceHash = newHash;
        delete _bondPrices[quote]; // R-QR-7: cleared, so the next refresh reads the new primary pool
        emit PricePoolsSet(quote, oldPools, oldMaxDeviationBps, oldHash, entries, maxDeviationBps, newHash);
    }

    /// @notice R-QR-3 (v2.11, dev review C23; §7 "Set the price-read gas cap"): Safe-only, instant, within
    ///         [150,000, 500,000] (Delta D1, I5: the floor was 120,000). Emits the old and new values. Reaches existing
    ///         launches through their price reads (the Portal path and the bond path) from the next read on.
    function setPriceReadGasCap(uint256 newCap) external onlySafe {
        if (newCap < MIN_PRICE_READ_GAS_CAP || newCap > MAX_PRICE_READ_GAS_CAP) {
            revert PriceReadGasCapOutOfRange(newCap);
        }
        emit PriceReadGasCapSet(priceReadGasCap, newCap);
        priceReadGasCap = newCap;
    }

    // ================================================================ pricing (R-QR-3)
    function priceUsd(address quote) external view returns (uint256 price, uint256 updatedAt, bool ok) {
        Quote storage q = _quotes[quote];
        if (!q.admitted) return (0, 0, false);
        if (q.isUsd) return (USD_PRICE, block.number, true);
        if (q.kind == QuoteKind.BASKET) {
            (price, ok) = _basketPrice(quote);
            return ok ? (price, block.number, true) : (0, 0, false);
        }
        (price, ok) = _tokenPrice(quote, q);
        return ok ? (price, block.number, true) : (0, 0, false);
    }

    /// @dev R-BSK-3 (Portal path): sum of `unitAmounts_i x priceUsd(constituent_i)`, each term rounded DOWN (the seed
    ///      then pays slightly more, never less, R-QR-3). `ok = false` if ANY constituent fails to price, or (P2b
    ///      conservative reading, asked in the report) is revoked. Gas starvation still REVERTS, as for any quote.
    function _basketPrice(address basket) internal view returns (uint256 price, bool ok) {
        BasketPart[] storage parts = _basketParts[basket];
        uint256 n = parts.length;
        for (uint256 i; i < n; ++i) {
            Quote storage c = _quotes[parts[i].constituent];
            if (c.revoked) return (0, false);
            uint256 p = USD_PRICE;
            if (!c.isUsd) {
                (p, ok) = _tokenPrice(parts[i].constituent, c);
                if (!ok) return (0, false);
            }
            price += _value(parts[i].unitAmount, p, c.decimals);
        }
        return (price, price != 0);
    }

    /// @dev USD value (1e18) of `raw` units of a `dec`-decimals token priced `p` per whole token, rounded down.
    function _value(uint256 raw, uint256 p, uint8 dec) internal pure returns (uint256) {
        return Math.mulDiv(raw, p, 10 ** dec);
    }

    /// @dev R-QR-3 for one TOKEN quote: the 1-3 pool rule.
    function _tokenPrice(address quote, Quote storage q) internal view returns (uint256 price, bool) {
        PricePool[] storage pools = _pricePools[quote];
        uint256 n = pools.length;
        uint256[3] memory prices;
        bool[3] memory twap;
        uint256 m;
        uint256 twapCount;
        for (uint256 i; i < n; ++i) {
            (bool readOk, uint256 p) = _read(pools[i], q.decimals, true);
            if (!readOk) continue; // R-QR-3: a pool whose read fails, or whose liquidity has drained, is left out
            prices[m] = p;
            twap[m] = !pools[i].currentPriceOnly;
            if (twap[m]) ++twapCount;
            ++m;
        }
        // R-QR-3: a current-price-only pool never prices alone (as a primary or as a fallback).
        if (twapCount == 0) return (0, false);
        if (m == 1) {
            price = prices[0];
        } else if (m == 2) {
            if (!_withinBand(prices[0], prices[1], q.maxDeviationBps)) return (0, false);
            // v2.10: two TWAPs that agree -> their mean; a TWAP + a current-price cross-check -> the TWAP's own value.
            if (twapCount == 2) price = (prices[0] + prices[1]) / 2;
            else price = twap[0] ? prices[0] : prices[1];
        } else {
            price = _median3(prices[0], prices[1], prices[2]);
        }
        return (price, true);
    }

    // ================================================================ shared bond price (R-QR-7)
    function bondPriceUsd(address quote, uint256 maxAge) external returns (uint256 price, bool ok) {
        Quote storage q = _quotes[quote];
        if (!q.admitted) return (0, false);
        if (q.isUsd) return (USD_PRICE, true);
        if (q.kind == QuoteKind.BASKET) return _basketBond(quote, maxAge, false);
        return _bondFor(quote, q, maxAge);
    }

    /// @dev R-QR-7 for one TOKEN quote: the stored price if at most `maxAge` blocks old, else one primary-pool read.
    function _bondFor(address quote, Quote storage q, uint256 maxAge) internal returns (uint256, bool) {
        BondPrice memory b = _bondPrices[quote];
        if (b.updatedAt != 0 && block.number - b.updatedAt <= maxAge) return (b.price, true);
        return _refreshBond(quote, q);
    }

    /// @dev R-QR-7 baskets: each constituent's shared price under the same rule (`force`: refreshed regardless of age),
    ///      composed as in R-BSK-3. Stops at the first constituent that fails (ok = false); the ones refreshed before
    ///      it keep their new shared price (each is a valid R-QR-7 refresh of its own quote), so a gas-short call
    ///      still makes progress for the next one.
    function _basketBond(address basket, uint256 maxAge, bool force) internal returns (uint256 price, bool ok) {
        BasketPart[] storage parts = _basketParts[basket];
        uint256 n = parts.length;
        for (uint256 i; i < n; ++i) {
            address c = parts[i].constituent;
            Quote storage cq = _quotes[c];
            uint256 p = USD_PRICE;
            if (!cq.isUsd) {
                (p, ok) = force ? _refreshBond(c, cq) : _bondFor(c, cq, maxAge);
                if (!ok) return (0, false);
            }
            price += _value(parts[i].unitAmount, p, cq.decimals);
        }
        return (price, price != 0);
    }

    function refreshBondPrice(address quote) external returns (uint256 price, bool ok) {
        Quote storage q = _quotes[quote];
        if (!q.admitted) return (0, false);
        if (q.isUsd) return (USD_PRICE, true);
        if (q.kind == QuoteKind.BASKET) return _basketBond(quote, 0, true);
        return _refreshBond(quote, q);
    }

    /// @dev Source: the primary pool (`pricePools[0]`, always a TWAP venue), one read with every R-QR-3 per-read check.
    ///      Writes only on success; a failed or gas-starved read has no side effects (R-QR-3, R-QR-7).
    function _refreshBond(address quote, Quote storage q) internal returns (uint256, bool) {
        PricePool[] storage pools = _pricePools[quote];
        if (pools.length == 0) return (0, false);
        (bool readOk, uint256 p) = _read(pools[0], q.decimals, false);
        if (!readOk || p > type(uint192).max) return (0, false);
        // casting is safe: p <= type(uint192).max is checked on the line above; block numbers fit 64 bits.
        // forge-lint: disable-next-line(unsafe-typecast)
        _bondPrices[quote] = BondPrice({price: uint192(p), updatedAt: uint64(block.number)});
        emit BondPriceUpdated(quote, p, block.number);
        return (p, true);
    }

    // ================================================================ internals
    /// @dev One capped read (R-QR-3). The call data and the current cap are loaded FIRST (storage loads, encoding), then the guard runs as
    ///      the last step before the `staticcall`, so `PRICE_READ_GAS_OVERHEAD` only has to cover the CALL itself (cold
    ///      reader access, 2,600). Without `cap * 64/63 + overhead` gas left, the reader could receive less than the cap
    ///      and fail on purpose, so the Portal path reverts and the bond path skips. Then a `staticcall` with exactly
    ///      the cap; return data is written to scratch space and only 32 bytes are ever copied.
    function _read(PricePool storage pp, uint8 quoteDecimals, bool revertOnLowGas)
        internal
        view
        returns (bool ok, uint256 price)
    {
        bytes memory data = abi.encodeCall(
            IArgusV6PriceReader.read,
            (
                PriceRead({
                    pool: pp.pool,
                    poolId: pp.poolId,
                    quoteIsToken0: pp.quoteIsToken0,
                    quoteDecimals: quoteDecimals,
                    usdDecimals: pp.usdDecimals,
                    twapWindow: pp.twapWindow,
                    minLiquidity: pp.minLiquidity
                })
            )
        );
        address reader = pp.reader;
        uint256 cap = priceReadGasCap; // v2.11: the current, Safe-settable cap
        if (gasleft() < cap * 64 / 63 + PRICE_READ_GAS_OVERHEAD) {
            if (revertOnLowGas) revert InsufficientGasForPriceRead();
            return (false, 0);
        }
        bool success;
        uint256 ret;
        assembly ("memory-safe") {
            success := staticcall(cap, reader, add(data, 0x20), mload(data), 0x00, 0x20)
            if and(success, eq(returndatasize(), 0x20)) { ret := mload(0x00) }
        }
        if (!success || ret == 0) return (false, 0);
        return (true, ret);
    }

    /// @dev R-QR-3 / R-QR-4 (v2.10): the venue is approved and its kind registered; the kind's reader confirms the pool
    ///      against the factory; then the registry's own kind-independent rules: no hooked v4 key, a key's id derived
    ///      here and matched, a current-price-only pool has no window, the quote is in the pool and the other side is an
    ///      admitted $1 quote (so native `address(0)` is never accepted: it cannot be admitted).
    function _validatePool(address quote, PricePoolSpec calldata s) internal view returns (PricePool memory e) {
        Venue memory v = _venues[s.factory];
        if (!v.approved) revert VenueNotApproved(s.factory);
        VenueKindInfo memory k = _venueKinds[v.kind];
        if (k.reader == address(0)) revert VenueKindNotRegistered(v.kind);
        if (s.minLiquidity == 0) revert ZeroMinLiquidity();
        if (address(s.v4Key.hooks) != address(0)) revert V4PoolHasHook(address(s.v4Key.hooks));
        if (k.currentPriceOnly && s.twapWindow != 0) revert BadPoolSpec();

        (address pool, bytes32 poolId, address token0, address token1) =
            IArgusV6PriceReader(k.reader).confirm(s.factory, s);
        if (Currency.unwrap(s.v4Key.currency0) != address(0) || Currency.unwrap(s.v4Key.currency1) != address(0)) {
            // A PoolKey was given: the registry derives the id itself (v2.9) and the reader must agree.
            PoolKey memory key = s.v4Key;
            if (poolId != PoolId.unwrap(key.toId())) revert PoolIdMismatch();
        }
        e.reader = k.reader;
        e.currentPriceOnly = k.currentPriceOnly;
        e.kind = v.kind;
        e.pool = pool;
        e.poolId = poolId;
        e.twapWindow = s.twapWindow;
        e.minLiquidity = s.minLiquidity;

        if (quote != token0 && quote != token1) revert QuoteNotInPool();
        e.quoteIsToken0 = quote == token0;
        address counter = e.quoteIsToken0 ? token1 : token0;
        Quote storage c = _quotes[counter];
        if (!c.admitted || !c.isUsd) revert CounterNotUsd(counter);
        e.usdDecimals = c.decimals;
    }

    /// @dev |a - b| / min(a, b) <= bps / 10,000.
    function _withinBand(uint256 a, uint256 b, uint16 bps) internal pure returns (bool) {
        (uint256 lo, uint256 hi) = a < b ? (a, b) : (b, a);
        return (hi - lo) * 10_000 <= lo * bps;
    }

    function _median3(uint256 a, uint256 b, uint256 c) internal pure returns (uint256) {
        if (a > b) (a, b) = (b, a);
        if (b > c) (b, c) = (c, b);
        return a > b ? a : b;
    }
}
