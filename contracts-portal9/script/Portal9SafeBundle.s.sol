// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {ArgusV6LineControl} from "../src/ArgusV6LineControl.sol";
import {ArgusV6QuoteRegistry} from "../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6FeeRouter} from "../src/ArgusV6FeeRouter.sol";
import {ArgusV6Zap} from "../src/ArgusV6Zap.sol";
import {ArgusV6BasketFactory} from "../src/factories/ArgusV6BasketFactory.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../src/libraries/ArgusV6PriceVenueKinds.sol";
import {QuoteKind, PricePoolSpec, VenueKind} from "../src/types/ArgusV6Types.sol";
import {Portal9DeployBase, Portal9Cfg, Portal9Line} from "./Portal9DeployBase.sol";

/// @notice One Safe transaction: value is always 0.
struct SafeTx {
    address to;
    bytes data;
    string description;
}

/// @title Portal9Bundles - §10 step 4 as Safe transactions, built from the deploy config (R17 step 3c)
/// @notice Bundle 1 (configure): pause (idempotent: LineControl is paused since its constructor, Delta D1 I9; the step
///         is kept so the bundle re-pauses if the pauser unpaused in between, Tooling D1), the three price venues and readers, the price-read gas cap, the
///         `admitAtDeploy` quotes (Tooling D1 I2 admitted all seven; run A12, M 2026-10-25: six, WETH is admitted
///         later by the Safe, runbook 6.4; run A17, M 2026-10-27: five, GBPA too) with their routes, windows, floors and
///         `minCrankRaw`, `launchFee`, `treasuryBps`, the DEX factories, the registry's and router's
///         `setBasketFactory`, the Zap whitelist, the router wallets.
///         Bundle 2 (baskets): per standard basket, the Safe approves each constituent's unit amount and calls
///         `BasketFactory.create` (the factory's test transfer pulls one basket's worth; the Safe must hold it).
///         Descriptions go to the sidecar `.md`, not the JSON (v2.20 Q4).
///         NOT in either bundle: the identity signer set (empty at deploy; a later Safe action, v2.14), and any unpause.
///         The identity providers x and github are seeded by IdentityClaims' constructor (DEC-5); `addProvider` would
///         revert `ProviderExists`, so the bundle has no provider transaction and the checker asserts both instead.
abstract contract Portal9Bundles is Portal9DeployBase {
    function _bytes32(string memory s) internal pure returns (bytes32 b) {
        require(bytes(s).length <= 32, "Portal9: venue kind longer than 32 bytes");
        // forge-lint: disable-next-line(unsafe-typecast)
        b = bytes32(bytes(s)); // <= 32 bytes, checked above
    }

    function _len(string memory json, string memory path) internal view returns (uint256 n) {
        while (vm.keyExistsJson(json, string.concat(path, "[", vm.toString(n), "]"))) {
            ++n;
        }
    }

    function _readerFor(Portal9Line memory l, bytes32 kind) internal pure returns (address) {
        if (kind == Kinds.UNI_V3_TWAP) return l.v3Reader;
        if (kind == Kinds.AERO_LITE_TWAP) return l.aeroReader;
        if (kind == Kinds.UNI_V4_SPOT) return l.v4Reader;
        revert("Portal9: unknown price venue kind in the config");
    }

    function _quoteOrder(Portal9Cfg memory c) internal pure returns (string[] memory) {
        return vm.parseJsonStringArray(c.json, ".quoteOrder");
    }

    function _atDeploy(Portal9Cfg memory c, string memory q) internal pure returns (bool) {
        return vm.parseJsonBool(c.json, string.concat(".quotes.", q, ".admitAtDeploy"));
    }

    function _specs(Portal9Cfg memory c, string memory q) internal view returns (PricePoolSpec[] memory s) {
        string memory base = string.concat(".quotes.", q, ".pricePools");
        uint256 n = _len(c.json, base);
        s = new PricePoolSpec[](n);
        for (uint256 j; j < n; ++j) {
            string memory p = string.concat(base, "[", vm.toString(j), "]");
            s[j].factory = vm.parseJsonAddress(c.json, string.concat(p, ".factory"));
            s[j].pool = vm.parseJsonAddress(c.json, string.concat(p, ".pool"));
            s[j].twapWindow = uint32(vm.parseJsonUint(c.json, string.concat(p, ".twapWindow")));
            s[j].minLiquidity = uint128(vm.parseJsonUint(c.json, string.concat(p, ".minLiquidity")));
            s[j].v4Key = PoolKey(
                Currency.wrap(vm.parseJsonAddress(c.json, string.concat(p, ".v4Key.currency0"))),
                Currency.wrap(vm.parseJsonAddress(c.json, string.concat(p, ".v4Key.currency1"))),
                uint24(vm.parseJsonUint(c.json, string.concat(p, ".v4Key.fee"))),
                int24(vm.parseJsonInt(c.json, string.concat(p, ".v4Key.tickSpacing"))),
                IHooks(vm.parseJsonAddress(c.json, string.concat(p, ".v4Key.hooks")))
            );
        }
    }

    function _push(SafeTx[] memory txs, uint256 n, address to, bytes memory data, string memory d)
        internal
        pure
        returns (uint256)
    {
        txs[n] = SafeTx(to, data, d);
        return n + 1;
    }

    /// @notice Bundle 1: §10 step 4 (configure). Launches stay paused: LineControl's constructor pauses them (Delta D1);
    ///         the first transaction pauses again (a no-op unless someone unpaused; `pause()` never reverts when
    ///         paused, Tooling D1 item 6 keeps it for that case), none unpauses.
    function _configureTxs(Portal9Cfg memory c, Portal9Line memory l) internal view returns (SafeTx[] memory out) {
        SafeTx[] memory t = new SafeTx[](64);
        uint256 n;
        n = _push(
            t,
            n,
            l.lineControl,
            abi.encodeCall(ArgusV6LineControl.pause, ()),
            "LineControl.pause(): keep new launches paused while configuring (idempotent; no unpause in this bundle)"
        );
        uint256 nv = _len(c.json, ".priceVenues");
        for (uint256 i; i < nv; ++i) {
            string memory p = string.concat(".priceVenues[", vm.toString(i), "]");
            string memory kindS = vm.parseJsonString(c.json, string.concat(p, ".kind"));
            bytes32 kind = _bytes32(kindS);
            address reader = _readerFor(l, kind);
            n = _push(
                t,
                n,
                l.quoteRegistry,
                abi.encodeCall(ArgusV6QuoteRegistry.setPriceReader, (kind, reader)),
                string.concat("QuoteRegistry.setPriceReader(", kindS, ", ", vm.toString(reader), ") (R-QR-3)")
            );
            address factory = vm.parseJsonAddress(c.json, string.concat(p, ".factory"));
            n = _push(
                t,
                n,
                l.quoteRegistry,
                abi.encodeCall(ArgusV6QuoteRegistry.setPriceVenue, (factory, kind, true)),
                string.concat("QuoteRegistry.setPriceVenue(", vm.toString(factory), ", ", kindS, ", true) (R-QR-3)")
            );
        }
        uint256 cap = vm.parseJsonUint(c.json, ".priceReadGasCap");
        n = _push(
            t,
            n,
            l.quoteRegistry,
            abi.encodeCall(ArgusV6QuoteRegistry.setPriceReadGasCap, (cap)),
            string.concat(
                "QuoteRegistry.setPriceReadGasCap(", vm.toString(cap), ") (R-QR-3; the default, set explicitly)"
            )
        );
        string[] memory qs = _quoteOrder(c);
        for (uint256 i; i < qs.length; ++i) {
            if (!_atDeploy(c, qs[i])) continue;
            string memory q = string.concat(".quotes.", qs[i]);
            address a = vm.parseJsonAddress(c.json, string.concat(q, ".address"));
            bool isUsd = vm.parseJsonBool(c.json, string.concat(q, ".isUsd"));
            uint256 mcr = vm.parseJsonUint(c.json, string.concat(q, ".minCrankRaw"));
            uint8 flags = uint8(vm.parseJsonUint(c.json, string.concat(q, ".flags")));
            n = _push(
                t,
                n,
                l.quoteRegistry,
                abi.encodeCall(ArgusV6QuoteRegistry.admitQuote, (a, QuoteKind.TOKEN, isUsd, mcr, flags)),
                string.concat(
                    "QuoteRegistry.admitQuote(",
                    qs[i],
                    " ",
                    vm.toString(a),
                    ", TOKEN, isUsd=",
                    isUsd ? "true" : "false",
                    ", minCrankRaw=",
                    vm.toString(mcr),
                    ", flags=",
                    vm.toString(flags),
                    ") (R-QR-1, v2.18 admitAtDeploy)"
                )
            );
        }
        for (uint256 i; i < qs.length; ++i) {
            string memory q = string.concat(".quotes.", qs[i]);
            if (!_atDeploy(c, qs[i]) || vm.parseJsonBool(c.json, string.concat(q, ".isUsd"))) continue;
            address a = vm.parseJsonAddress(c.json, string.concat(q, ".address"));
            PricePoolSpec[] memory s = _specs(c, qs[i]);
            uint16 band = uint16(vm.parseJsonUint(c.json, string.concat(q, ".maxDeviationBps")));
            string memory d =
                string.concat("QuoteRegistry.setPricePools(", qs[i], ", band ", vm.toString(band), " bps:");
            for (uint256 j; j < s.length; ++j) {
                d = string.concat(
                    d,
                    " [",
                    s[j].pool == address(0) ? "v4 key" : vm.toString(s[j].pool),
                    " window ",
                    vm.toString(s[j].twapWindow),
                    " s, minLiquidity ",
                    vm.toString(s[j].minLiquidity),
                    "]"
                );
            }
            n = _push(
                t,
                n,
                l.quoteRegistry,
                abi.encodeCall(ArgusV6QuoteRegistry.setPricePools, (a, s, band)),
                string.concat(d, ") (R-QR-3 / R-QR-4, v2.18 0.10)")
            );
        }
        uint256 fee = vm.parseJsonUint(c.json, ".line.launchFee");
        n = _push(
            t,
            n,
            l.lineControl,
            abi.encodeCall(ArgusV6LineControl.setLaunchFee, (fee)),
            string.concat("LineControl.setLaunchFee(", vm.toString(fee), ") (R-LC-5)")
        );
        uint16 tb = uint16(vm.parseJsonUint(c.json, ".line.treasuryBps"));
        n = _push(
            t,
            n,
            l.lineControl,
            abi.encodeCall(ArgusV6LineControl.setTreasuryBps, (tb)),
            string.concat("LineControl.setTreasuryBps(", vm.toString(tb), ") (R-LC-2)")
        );
        uint256 nd = _len(c.json, ".line.dexFactories");
        for (uint256 i; i < nd; ++i) {
            string memory p = string.concat(".line.dexFactories[", vm.toString(i), "]");
            address f = vm.parseJsonAddress(c.json, string.concat(p, ".factory"));
            uint8 k = uint8(vm.parseJsonUint(c.json, string.concat(p, ".kindId")));
            n = _push(
                t,
                n,
                l.lineControl,
                abi.encodeCall(ArgusV6LineControl.addDexFactory, (f, VenueKind(k))),
                string.concat(
                    "LineControl.addDexFactory(",
                    vm.toString(f),
                    ", ",
                    vm.parseJsonString(c.json, string.concat(p, ".kind")),
                    ") (R-LC-3)"
                )
            );
        }
        n = _push(
            t,
            n,
            l.quoteRegistry,
            abi.encodeCall(ArgusV6QuoteRegistry.setBasketFactory, (l.basketFactory)),
            "QuoteRegistry.setBasketFactory(BasketFactory) (one-shot, v2.16 Q1)"
        );
        n = _push(
            t,
            n,
            l.feeRouter,
            abi.encodeCall(ArgusV6FeeRouter.setBasketFactory, (l.basketFactory)),
            "FeeRouter.setBasketFactory(BasketFactory) (one-shot, v2.16 Q1)"
        );
        address[] memory wl = vm.parseJsonAddressArray(c.json, ".zapPoolWhitelist");
        for (uint256 i; i < wl.length; ++i) {
            n = _push(
                t,
                n,
                l.zap,
                abi.encodeCall(ArgusV6Zap.setPoolWhitelisted, (wl[i], true)),
                string.concat(
                    "Zap.setPoolWhitelisted(", vm.toString(wl[i]), ", true) (a standard basket's constituent leg)"
                )
            );
        }
        n = _push(
            t,
            n,
            l.feeRouter,
            abi.encodeCall(ArgusV6FeeRouter.setWallets, (c.buybackWallet, c.teamWallet)),
            string.concat(
                "FeeRouter.setWallets(buyback ",
                vm.toString(c.buybackWallet),
                ", team ",
                vm.toString(c.teamWallet),
                ") (R-FR-3; the constructor's values, set explicitly)"
            )
        );
        out = new SafeTx[](n);
        for (uint256 i; i < n; ++i) {
            out[i] = t[i];
        }
    }

    /// @notice Bundle 2: the standard baskets (BSK-1: Safe-created). Run after bundle 1 (the constituents must be
    ///         admitted and priced, and the BasketFactory wired). The Safe must hold each constituent's unit amount.
    function _basketTxs(Portal9Cfg memory c, Portal9Line memory l) internal view returns (SafeTx[] memory out) {
        uint256 nb = _len(c.json, ".baskets");
        SafeTx[] memory t = new SafeTx[](nb * 4);
        uint256 n;
        for (uint256 i; i < nb; ++i) {
            string memory b = string.concat(".baskets[", vm.toString(i), "]");
            address[] memory cs = vm.parseJsonAddressArray(c.json, string.concat(b, ".constituentAddresses"));
            uint256[] memory us = vm.parseJsonUintArray(c.json, string.concat(b, ".unitAmounts"));
            string memory name = vm.parseJsonString(c.json, string.concat(b, ".name"));
            for (uint256 j; j < cs.length; ++j) {
                n = _push(
                    t,
                    n,
                    cs[j],
                    abi.encodeCall(IERC20.approve, (l.basketFactory, us[j])),
                    string.concat(
                        name,
                        ": approve(BasketFactory, ",
                        vm.toString(us[j]),
                        ") on ",
                        vm.toString(cs[j]),
                        " (the factory's test transfer; the Safe must hold this amount)"
                    )
                );
            }
            n = _push(
                t,
                n,
                l.basketFactory,
                abi.encodeCall(
                    ArgusV6BasketFactory.create, (cs, us, name, vm.parseJsonString(c.json, string.concat(b, ".symbol")))
                ),
                string.concat(
                    "BasketFactory.create(",
                    name,
                    ") ($1 basket at the measuring block, v2.18 Q4; admits it as a BASKET quote)"
                )
            );
        }
        out = new SafeTx[](n);
        for (uint256 i; i < n; ++i) {
            out[i] = t[i];
        }
    }

    /// @notice A Safe Transaction Builder batch file, exactly its schema (safe-react-apps tx-builder `BatchFile`,
    ///         v2.20 §0.12 R17 Q4): `version`, `chainId`, `createdAt`, `meta` {name, description, txBuilderVersion,
    ///         createdFromSafeAddress, createdFromOwnerAddress} and per transaction ONLY `to`, `value` ("0"), `data`.
    ///         The per-transaction descriptions go to the sidecar `<bundle>.md` (`_notesJson`); `meta.checksum` is added by
    ///         `tools/portal9-deploy bundle`. `createdAt` is the config's measuring timestamp (ms), so output is stable.
    function _txBuilderJson(Portal9Cfg memory c, string memory name, string memory summary, SafeTx[] memory txs)
        internal
        pure
        returns (string memory j)
    {
        j = string.concat(
            '{"version":"1.0","chainId":"',
            vm.toString(c.chainId),
            '","createdAt":',
            vm.toString(vm.parseJsonUint(c.json, ".measuredAtTimestamp") * 1000),
            ',"meta":{"name":"',
            name,
            '","description":"',
            summary,
            '","txBuilderVersion":"1.16.5","createdFromSafeAddress":"',
            vm.toString(c.safe),
            '","createdFromOwnerAddress":""},"transactions":['
        );
        for (uint256 i; i < txs.length; ++i) {
            j = string.concat(
                j,
                i == 0 ? "" : ",",
                '{"to":"',
                vm.toString(txs[i].to),
                '","value":"0","data":"',
                vm.toString(txs[i].data),
                '"}'
            );
        }
        j = string.concat(j, "]}");
    }

    /// @notice The per-transaction descriptions, as a JSON array of strings (same order as the batch).
    function _notesJson(SafeTx[] memory txs) internal pure returns (string memory j) {
        j = "[";
        for (uint256 i; i < txs.length; ++i) {
            j = string.concat(j, i == 0 ? '"' : ',"', txs[i].description, '"');
        }
        j = string.concat(j, "]");
    }

    function _configureSummary(SafeTx[] memory txs) internal pure returns (string memory) {
        return string.concat(
            "Portal 9 configure (spec v2.20 10 step 4), ",
            vm.toString(txs.length),
            " transactions, generated from the deploy config by script/Portal9SafeBundle.s.sol. LineControl.pause() first",
            " (launches stay paused); the price readers, venues and read gas cap; the admitAtDeploy quotes with their",
            " price pools; launchFee, treasuryBps and the router wallets set explicitly (their constructor defaults); the",
            " DEX factories; both basketFactory one-shots; the Zap whitelist. No signer set, no unpause. Per-transaction",
            " notes: the .md file beside this bundle."
        );
    }

    function _basketSummary(SafeTx[] memory txs) internal pure returns (string memory) {
        return string.concat(
            "Portal 9 standard baskets (spec v2.20 10 step 4, BSK-1), ",
            vm.toString(txs.length),
            " transactions: per basket, approve each constituent's unit amount to the BasketFactory, then create (its",
            " test transfer returns to the Safe in the same transaction). Run after the configure bundle; the Safe must",
            " hold one basket's worth of each constituent. Per-transaction notes: the .md file beside this bundle."
        );
    }
}

/// @title Portal9SafeBundle - prints both Safe Transaction Builder bundles (R17 step 3c). OFFLINE, no key.
/// @notice Needs the predicted file (the deployed addresses). `tools/portal9-deploy bundle` writes the two JSON lines
///         to docs/portal9/deploy/portal9-safe-bundle-{configure,baskets}.json.
///         forge script script/Portal9SafeBundle.s.sol:Portal9SafeBundle
contract Portal9SafeBundle is Portal9Bundles {
    function run() external view {
        Portal9Cfg memory c = _loadConfig(_configPath());
        _requireNonNull(c);
        _requireArcPins(c); // (j) review round 1 M1: offline entry points pin Arc's values too
        _requireMeasuredPins(c); // (j) review round 2: and the measured values this bundle sends on chain
        require(vm.isFile(_predictedPath()), "Portal9: no predicted file - run `tools/portal9-deploy predict` first");
        string memory pj = vm.readFile(_predictedPath());
        _requirePredictedMatches(c, pj);
        Portal9Line memory l = _readLine(pj);
        _requireLineIsPredicted(c, l); // (j) r2 verify: the wallets (and every `to`) are the config's predicted line
        SafeTx[] memory a = _configureTxs(c, l);
        SafeTx[] memory b = _basketTxs(c, l);
        for (uint256 i; i < a.length; ++i) {
            console2.log(string.concat("  configure ", vm.toString(i + 1), ": ", a[i].description));
        }
        for (uint256 i; i < b.length; ++i) {
            console2.log(string.concat("  baskets ", vm.toString(i + 1), ": ", b[i].description));
        }
        console2.log(
            string.concat(
                "PORTAL9_SAFE_BUNDLE_CONFIGURE ",
                _txBuilderJson(c, "Portal 9 configure (10 step 4)", _configureSummary(a), a)
            )
        );
        console2.log(string.concat("PORTAL9_SAFE_BUNDLE_CONFIGURE_NOTES ", _notesJson(a)));
        console2.log(
            string.concat(
                "PORTAL9_SAFE_BUNDLE_BASKETS ", _txBuilderJson(c, "Portal 9 standard baskets", _basketSummary(b), b)
            )
        );
        console2.log(string.concat("PORTAL9_SAFE_BUNDLE_BASKETS_NOTES ", _notesJson(b)));
    }
}
