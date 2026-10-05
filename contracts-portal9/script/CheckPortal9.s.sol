// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {ArgusV6LineControl} from "../src/ArgusV6LineControl.sol";
import {ArgusV6QuoteRegistry} from "../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6FeeRouter} from "../src/ArgusV6FeeRouter.sol";
import {ArgusV6LaneExecutor} from "../src/ArgusV6LaneExecutor.sol";
import {ArgusV6IdentityClaims} from "../src/ArgusV6IdentityClaims.sol";
import {ArgusV6CreatorRegistry} from "../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6TakeoverDesk} from "../src/ArgusV6TakeoverDesk.sol";
import {ArgusV6PartsFactory} from "../src/factories/ArgusV6PartsFactory.sol";
import {ArgusV6BasketFactory} from "../src/factories/ArgusV6BasketFactory.sol";
import {ArgusV6Basket} from "../src/ArgusV6Basket.sol";
import {ArgusV6Zap} from "../src/ArgusV6Zap.sol";
import {QuoteKind, PricePool, PricePoolSpec, VenueKind} from "../src/types/ArgusV6Types.sol";
import {Portal9Cfg, Portal9Line} from "./Portal9DeployBase.sol";
import {Portal9Bundles} from "./Portal9SafeBundle.s.sol";

interface IPortal9View {
    function wired() external view returns (bool);
    function deployer() external view returns (address);
}

interface IPortalBound9 {
    function portal() external view returns (address);
}

interface ISafeOwned9 {
    function safe() external view returns (address);
}

/// @title Portal9Checker - the read-only post-deploy check (R17 step 3d)
/// @notice After stage A, stage B and Safe bundle 1 (bundle 2 optional): every address has code and equals the
///         prediction (the line is re-predicted from this plain build); every wiring link and one-shot is locked; the
///         R-POR-11 cross-check passed; every config value on chain equals the file; XAUM and GBPA (every
///         `admitAtDeploy: false` quote) are not admitted; launches are paused; the Safe is a Safe v1.4.1 proxy with
///         the §7 shape (IA3-005: `_safeChecks`, each logged). Each mismatch is logged; any mismatch reverts at the end
///         (non-zero exit).
abstract contract Portal9Checker is Portal9Bundles {
    uint256 internal _fails;
    uint256 internal _checks;

    function _ok(bool cond, string memory what) internal {
        ++_checks;
        if (!cond) {
            ++_fails;
            console2.log("  MISMATCH:", what);
        }
    }

    function _eqA(address got, address want, string memory what) internal {
        _ok(got == want, string.concat(what, ": got ", vm.toString(got), ", want ", vm.toString(want)));
    }

    function _eqU(uint256 got, uint256 want, string memory what) internal {
        _ok(got == want, string.concat(what, ": got ", vm.toString(got), ", want ", vm.toString(want)));
    }

    /// @dev `portal()` through a staticcall, so a contract without it is a mismatch, not a revert.
    function _portalOf(address a) internal view returns (address p) {
        (bool ok, bytes memory r) = a.staticcall(abi.encodeCall(IPortalBound9.portal, ()));
        if (ok && r.length == 32) p = abi.decode(r, (address));
    }

    /// @notice Runs every check; returns the number of mismatches (logged). `expected` = the predicted line;
    ///         `portal` = the predicted Portal.
    function _check(Portal9Cfg memory c, Portal9Line memory expected, address portal) internal returns (uint256) {
        _fails = 0;
        _checks = 0;
        _checkAddresses(c, expected, portal);
        if (_fails != 0) return _fails; // nothing further is meaningful against the wrong contracts
        _checkSafe(c);
        _checkWiring(c, expected, portal);
        _checkConfig(c, expected);
        _checkBaskets(c, expected);
        _ok(ArgusV6LineControl(expected.lineControl).launchesPaused(), "launches are paused (LineControl)");
        console2.log("checks:", _checks, "mismatches:", _fails);
        return _fails;
    }

    function _checkAddresses(Portal9Cfg memory c, Portal9Line memory e, address portal) internal {
        (string[N_LINE] memory names,,, Portal9Line memory p) = _lineSpec(c);
        for (uint256 i; i < N_LINE; ++i) {
            _eqA(_lineAt(p, i), _lineAt(e, i), string.concat(names[i], " prediction (this build) vs expected"));
            _ok(_lineAt(e, i).code.length > 0, string.concat(names[i], " has code"));
        }
        _eqA(e.lockVault, c.lockVault, "lock vault = config");
        _ok(c.lockVault.code.length > 0, "lock vault has code");
        _ok(portal.code.length > 0, "Portal has code");
    }

    /// @notice IA3-005: each of `_safeChecks` (the deploy gate's) as one logged check.
    function _checkSafe(Portal9Cfg memory c) internal {
        (bool[N_SAFE_CHECKS] memory ok, string[N_SAFE_CHECKS] memory what) = _safeChecks(c);
        for (uint256 i; i < N_SAFE_CHECKS; ++i) {
            _ok(ok[i], what[i]);
        }
    }

    function _checkWiring(Portal9Cfg memory c, Portal9Line memory l, address portal) internal {
        IPortal9View pv = IPortal9View(portal);
        _ok(pv.wired(), "Portal wired: the R-POR-11 cross-check passed");
        _eqA(pv.deployer(), c.deployer, "Portal deployer");
        address[7] memory bound = [
            l.tokenFactory,
            l.partsFactory,
            l.hookFactory,
            l.laneExecutor,
            l.creatorRegistry,
            l.takeoverDesk,
            l.identityClaims
        ];
        string[7] memory bn = [
            "TokenFactory",
            "PartsFactory",
            "HookFactory",
            "LaneExecutor",
            "CreatorRegistry",
            "TakeoverDesk",
            "IdentityClaims"
        ];
        for (uint256 i; i < 7; ++i) {
            _eqA(_portalOf(bound[i]), portal, string.concat(bn[i], ".portal() (one-shot, locked)"));
        }
        ArgusV6LaneExecutor ex = ArgusV6LaneExecutor(l.laneExecutor);
        _eqA(ex.lockVault(), c.lockVault, "LaneExecutor.lockVault()");
        _eqA(ex.deployer(), c.deployer, "LaneExecutor.deployer()");
        ArgusV6PartsFactory pf = ArgusV6PartsFactory(l.partsFactory);
        _eqA(pf.laneExecutor(), l.laneExecutor, "PartsFactory.laneExecutor()");
        _eqA(pf.poolManager(), c.poolManager, "PartsFactory.poolManager()");
        _eqA(pf.positionManager(), c.positionManager, "PartsFactory.positionManager()");
        ArgusV6CreatorRegistry cr = ArgusV6CreatorRegistry(l.creatorRegistry);
        _eqA(cr.takeoverDesk(), l.takeoverDesk, "CreatorRegistry.takeoverDesk()");
        _eqA(cr.identityClaims(), l.identityClaims, "CreatorRegistry.identityClaims()");
        ArgusV6TakeoverDesk dk = ArgusV6TakeoverDesk(l.takeoverDesk);
        _eqA(dk.registry(), l.creatorRegistry, "TakeoverDesk.registry()");
        _eqA(dk.router(), l.feeRouter, "TakeoverDesk.router()");
        _eqA(ArgusV6IdentityClaims(l.identityClaims).registry(), l.creatorRegistry, "IdentityClaims.registry()");
        _eqA(
            ArgusV6QuoteRegistry(l.quoteRegistry).basketFactory(),
            l.basketFactory,
            "QuoteRegistry.basketFactory() (one-shot)"
        );
        _eqA(
            ArgusV6FeeRouter(payable(l.feeRouter)).basketFactory(),
            l.basketFactory,
            "FeeRouter.basketFactory() (one-shot)"
        );
        _eqA(address(ArgusV6Zap(l.zap).basketFactory()), l.basketFactory, "Zap.basketFactory()");
        _eqA(
            address(ArgusV6BasketFactory(l.basketFactory).quoteRegistry()),
            l.quoteRegistry,
            "BasketFactory.quoteRegistry()"
        );
        address[9] memory owned = [
            l.lineControl,
            l.quoteRegistry,
            l.feeRouter,
            l.identityClaims,
            l.creatorRegistry,
            l.takeoverDesk,
            l.basketFactory,
            l.zap,
            address(0)
        ];
        for (uint256 i; i < 8; ++i) {
            _eqA(ISafeOwned9(owned[i]).safe(), c.safe, "safe() of a Safe-owned singleton");
        }
        _eqA(ArgusV6LineControl(l.lineControl).pauser(), c.pauser, "LineControl.pauser()");
    }

    function _checkConfig(Portal9Cfg memory c, Portal9Line memory l) internal {
        ArgusV6LineControl lc = ArgusV6LineControl(l.lineControl);
        ArgusV6QuoteRegistry reg = ArgusV6QuoteRegistry(l.quoteRegistry);
        ArgusV6FeeRouter fr = ArgusV6FeeRouter(payable(l.feeRouter));
        _eqU(lc.launchFee(), vm.parseJsonUint(c.json, ".line.launchFee"), "launchFee");
        _eqU(lc.treasuryBps(), vm.parseJsonUint(c.json, ".line.treasuryBps"), "treasuryBps");
        uint256 nd = _len(c.json, ".line.dexFactories");
        for (uint256 i; i < nd; ++i) {
            string memory p = string.concat(".line.dexFactories[", vm.toString(i), "]");
            (bool ok, VenueKind k) = lc.dexFactories(vm.parseJsonAddress(c.json, string.concat(p, ".factory")));
            _ok(
                ok && uint8(k) == vm.parseJsonUint(c.json, string.concat(p, ".kindId")),
                string.concat("DEX factory ", p)
            );
        }
        _eqU(reg.priceReadGasCap(), vm.parseJsonUint(c.json, ".priceReadGasCap"), "priceReadGasCap");
        uint256 nv = _len(c.json, ".priceVenues");
        for (uint256 i; i < nv; ++i) {
            string memory p = string.concat(".priceVenues[", vm.toString(i), "]");
            bytes32 kind = _bytes32(vm.parseJsonString(c.json, string.concat(p, ".kind")));
            _eqA(reg.priceReader(kind), _readerFor(l, kind), string.concat("price reader ", p));
            (bool ok, bytes32 k) = reg.priceVenues(vm.parseJsonAddress(c.json, string.concat(p, ".factory")));
            _ok(ok && k == kind, string.concat("price venue ", p));
        }
        string[] memory qs = _quoteOrder(c);
        uint256 admittedCount;
        for (uint256 i; i < qs.length; ++i) {
            string memory q = string.concat(".quotes.", qs[i]);
            address a = vm.parseJsonAddress(c.json, string.concat(q, ".address"));
            if (!_atDeploy(c, qs[i])) {
                _ok(!reg.admitted(a), string.concat(qs[i], " NOT admitted at deploy (v2.18 0.10)"));
                continue;
            }
            ++admittedCount;
            _ok(reg.admitted(a) && !reg.revoked(a), string.concat(qs[i], " admitted, not revoked"));
            _ok(reg.kind(a) == QuoteKind.TOKEN, string.concat(qs[i], " kind TOKEN"));
            _ok(reg.isUsd(a) == vm.parseJsonBool(c.json, string.concat(q, ".isUsd")), string.concat(qs[i], " isUsd"));
            _eqU(
                reg.minCrankRaw(a),
                vm.parseJsonUint(c.json, string.concat(q, ".minCrankRaw")),
                string.concat(qs[i], " minCrankRaw")
            );
            _eqU(reg.flags(a), vm.parseJsonUint(c.json, string.concat(q, ".flags")), string.concat(qs[i], " flags"));
            _eqU(
                reg.decimals(a),
                vm.parseJsonUint(c.json, string.concat(q, ".decimals")),
                string.concat(qs[i], " decimals")
            );
            (PricePool[] memory pools, uint16 band) = reg.pricePools(a);
            PricePoolSpec[] memory s = reg.isUsd(a) ? new PricePoolSpec[](0) : _specs(c, qs[i]);
            _eqU(pools.length, s.length, string.concat(qs[i], " price pool count"));
            if (pools.length != s.length) continue;
            _eqU(
                band,
                vm.parseJsonUint(c.json, string.concat(q, ".maxDeviationBps")),
                string.concat(qs[i], " maxDeviationBps")
            );
            for (uint256 j; j < s.length; ++j) {
                string memory w = string.concat(qs[i], " pool ", vm.toString(j));
                _eqU(pools[j].twapWindow, s[j].twapWindow, string.concat(w, " twapWindow"));
                _eqU(pools[j].minLiquidity, s[j].minLiquidity, string.concat(w, " minLiquidity"));
                if (s[j].pool != address(0)) _eqA(pools[j].pool, s[j].pool, string.concat(w, " pool"));
                else _ok(pools[j].poolId == keccak256(abi.encode(s[j].v4Key)), string.concat(w, " v4 pool id"));
            }
        }
        _eqU(admittedCount, 5, "five quotes admitted at deploy (v2.18 0.10)");
        _eqU(fr.buybackBps(), vm.parseJsonUint(c.json, ".line.buybackBps"), "FeeRouter.buybackBps");
        _eqA(fr.buybackWallet(), c.buybackWallet, "FeeRouter.buybackWallet");
        _eqA(fr.teamWallet(), c.teamWallet, "FeeRouter.teamWallet");
        address[] memory wl = vm.parseJsonAddressArray(c.json, ".zapPoolWhitelist");
        for (uint256 i; i < wl.length; ++i) {
            _ok(ArgusV6Zap(l.zap).isWhitelisted(wl[i]), string.concat("Zap whitelist ", vm.toString(wl[i])));
        }
        ArgusV6IdentityClaims ic = ArgusV6IdentityClaims(l.identityClaims);
        string[] memory provs = vm.parseJsonStringArray(c.json, ".line.identityProviders");
        for (uint256 i; i < provs.length; ++i) {
            _ok(ic.isProvider(_bytes32(provs[i])), string.concat("identity provider ", provs[i], " (DEC-5)"));
        }
    }

    /// @dev Bundle 2 is optional at check time: either no basket yet, or exactly the file's baskets, in order.
    function _checkBaskets(Portal9Cfg memory c, Portal9Line memory l) internal {
        ArgusV6BasketFactory bf = ArgusV6BasketFactory(l.basketFactory);
        uint256 nb = _len(c.json, ".baskets");
        uint256 have = bf.basketCount();
        _ok(have == 0 || have == nb, "basket count: 0 (bundle 2 not run) or the file's");
        if (have != nb) return;
        for (uint256 i; i < nb; ++i) {
            string memory b = string.concat(".baskets[", vm.toString(i), "]");
            address bk = bf.basketAt(i);
            address[] memory cs = vm.parseJsonAddressArray(c.json, string.concat(b, ".constituentAddresses"));
            uint256[] memory us = vm.parseJsonUintArray(c.json, string.concat(b, ".unitAmounts"));
            (address[] memory gc, uint256[] memory gu) = ArgusV6QuoteRegistry(l.quoteRegistry).basketParts(bk);
            _ok(
                keccak256(abi.encode(gc, gu)) == keccak256(abi.encode(cs, us)),
                string.concat("basket ", b, " composition")
            );
            _ok(ArgusV6QuoteRegistry(l.quoteRegistry).admitted(bk), string.concat("basket ", b, " admitted"));
            _ok(
                keccak256(bytes(ArgusV6Basket(bk).symbol()))
                    == keccak256(bytes(vm.parseJsonString(c.json, string.concat(b, ".symbol")))),
                string.concat("basket ", b, " symbol")
            );
        }
    }
}

/// @title CheckPortal9 - R17 step 3d entry point. READ-ONLY: view calls only; no sender, no key.
/// @notice forge script script/CheckPortal9.s.sol:CheckPortal9 --fork-url $ARC_RPC_URL   (non-zero exit on a mismatch)
contract CheckPortal9 is Portal9Checker {
    function run() external {
        Portal9Cfg memory c = _loadConfig(_configPath());
        _requireReady(c);
        require(vm.isFile(_predictedPath()), "Portal9: no predicted file");
        string memory pj = vm.readFile(_predictedPath());
        _requirePredictedMatches(c, pj);
        uint256 f = _check(c, _readLine(pj), _addr(pj, ".portal.address"));
        require(f == 0, string.concat("Portal9 check FAILED: ", vm.toString(f), " mismatch(es) (logged above)"));
        console2.log("Portal9 check passed");
    }
}
