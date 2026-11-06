// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {ArgusV6Portal} from "../src/ArgusV6Portal.sol";
import {ArgusV6LineControl} from "../src/ArgusV6LineControl.sol";
import {ArgusV6CreatorRegistry} from "../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6QuoteRegistry} from "../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6LaneExecutor} from "../src/ArgusV6LaneExecutor.sol";
import {ArgusV6Basket} from "../src/ArgusV6Basket.sol";
import {ArgusV6BasketFactory} from "../src/factories/ArgusV6BasketFactory.sol";
import {IArgusV6Escrow} from "../src/interfaces/IArgusV6Escrow.sol";
import {IArgusV6TaxHook} from "../src/interfaces/IArgusV6TaxHook.sol";
import {IArgusV6VestingVault} from "../src/interfaces/IArgusV6VestingVault.sol";
import {LaunchParams, LaunchRecord, PayoutMode, Lane, DevLock} from "../src/types/ArgusV6Types.sol";
import {IV4Router} from "v4-periphery/src/interfaces/IV4Router.sol";
import {HookSaltMiner} from "./HookSaltMiner.sol";
import {Portal9ArcConstants} from "./Portal9ArcConstants.sol";
import {Portal9Cfg, Portal9Line} from "./Portal9DeployBase.sol";
import {Portal9Bundles, SafeTx} from "./Portal9SafeBundle.s.sol";

/// @dev Audit round 2 R2-T-2: the launch's block and time, as the launch's hook recorded them (`beforeInitialize`, inside
///      the launch transaction).
interface IHookLaunchView {
    function launchedAt() external view returns (uint40);
    function checkpoint() external view returns (int24 openTick, int24 refTick, uint256 tickBlock, uint256 launchBlock);
}

interface IPermit2Allowance {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

/// @notice The canary-fund batch being built: one entry per token (`n` used), its total and its per-launch breakdown.
struct CanaryFund {
    address[] tok;
    uint256[] amt;
    string[] why;
    uint256 n;
}

interface IUniversalRouterV4 {
    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable;
}

/// @title Portal9Canary - §10 step 6 (the canary, spec v2.22 R18 Q1 / R17c) as Safe transactions and forge scripts:
///        one launch per admitted quote (`admitAtDeploy`; six since run A12, M 2026-10-25: WETH is admitted later,
///        runbook 6.4; five since run A17, M 2026-10-27: GBPA too) and per standard basket, each ONE Safe transaction `approve(Portal, maxSeedQuote)`
///        -> `unpause` -> `launch` (the Safe is the creator; payout WALLET = the Safe) -> `pause` -> `approve(Portal, 0)`,
///        so launches are never publicly open before the canary passes and the Safe keeps no allowance to the Portal.
///        V5: ONE of them (`DEV_LOCK_QUOTE`) also makes an opening buy with a partial dev lock (`_isDevLockCanary`);
///        then, still paused (only `launch` is paused, I-13): the Safe funds the canary trader (its own Safe
///        transaction), public buys through Arc's UniversalRouter by that trader, one `crank` per launch by the keeper,
///        the Safe's creator claim, and the CTO and recovery dry-runs as `eth_call`s.
/// @notice NO KEYS. The operator names the sender (`--sender`); a broadcast needs a wallet flag, or, on the R18 local
///         node only, `--unlocked`. Every address comes from the deploy config and the predicted file; the trader and
///         the keeper are `addresses.canaryTrader` / `addresses.keeper` (v2.22 R17c Q5), and every canary script
///         refuses while either is null. The launches are deterministic per (creator, quote) (salt
///         `argus.portal9.canary.v1`), so each script finds the canary tokens again from `CANARY_CREATOR` (the Safe).
///         Steps (see tools/portal9-rehearsal and PORTAL9_DEPLOY_SCRIPTS_REPORT.md §5.3):
///           CanaryPortal9SafeBundles (read-only; `tools/portal9-deploy bundle --rpc-url` writes its files) -> the Safe
///           executes each canary batch -> the Safe executes the canary-fund batch -> CanaryPortal9Trade (x8, >= 1 block
///           apart) -> CanaryPortal9Status (until every reference has converged) -> CanaryPortal9Crank -> the Safe's
///           claims batch -> the dry-runs -> `unpause`
///         THE CANARY MANIFEST (run A12, M 2026-10-25). The canary set is whatever `CanaryPortal9SafeBundles` built,
///         recorded by `tools/portal9-deploy bundle` in `portal9-canary-manifest<variant>.json` (`PORTAL9_CANARY_MANIFEST`,
///         default `docs/portal9/deploy/portal9-canary-manifest.json`): the canaries with their Safe transaction nonces,
///         the quotes skipped at the build (`skipped`) and the canaries dropped after it (`dropped`, runbook 6.3's
///         drained-quote path). A quote that cannot price at the build (`priceUsd` not ok: its pool under its liquidity
///         floor) refuses the whole build, naming the quote, unless the operator names it in `PORTAL9_CANARY_SKIP_UNPRICED`
///         (`bundle --skip-unpriced <QUOTE>`, one name per skipped quote: never silent); the other canaries are built and
///         the manifest records the skip. Every later script (`_quotes`) takes the set from the manifest, so 12.6's
///         converged N/N, 12.7's count, the claims and the trades follow it, never a constant.
abstract contract Portal9Canary is Portal9Bundles {
    /// @notice The canary manifest (run A12): `PORTAL9_CANARY_MANIFEST`, else the production file beside the config.
    string internal constant DEFAULT_CANARY_MANIFEST = "/../docs/portal9/deploy/portal9-canary-manifest.json";
    /// @notice `bundle --skip-unpriced <QUOTE>` (comma-separated names): a quote that cannot price is skipped only when
    ///         named here; the production gate takes it (it is set by tools/portal9-deploy, not a CANARY_* override).
    string internal constant SKIP_UNPRICED_ENV = "PORTAL9_CANARY_SKIP_UNPRICED";
    using StateLibrary for IPoolManager;

    string internal constant NAME = "Portal9 Canary";
    string internal constant SYMBOL = "CNRY";
    uint16 internal constant BUY_TAX = 300;
    uint16 internal constant SELL_TAX = 500;
    address internal constant PERMIT2 = Portal9ArcConstants.PERMIT2; // (j): one source, tools/deploy-config/arc_constants.py
    bytes1 internal constant V4_SWAP = 0x10;
    /// @notice Buys per canary launch (§10 step 6, R18 Q3: 8 x $50); the funding batch sends exactly what they need.
    uint256 internal constant CANARY_BUYS = 8;
    /// @notice Vesting vault V5 (design F.2 V5): ONE canary launch carries a PARTIAL dev lock (ruling E10 overridden,
    ///         2026-10-11): an opening buy of one canary buy's worth (`_buyUsd()` dollars at the live price), its output
    ///         `DEV_LOCK_BPS` locked in the vesting vault for the opening-buy recipient (the Safe, which is also the
    ///         creator and payout wallet), the rest sent to it liquid. Every other canary launch is unchanged (no opening
    ///         buy). The opening buy's minimum out follows DEPLOY-11 unchanged: its quote (`_quoteOpeningBuy`: the same
    ///         launch dry-run as the Safe, reverted) less `CANARY_SLIPPAGE_BPS`, never zero. EURC, not USDC: on Arc a
    ///         forge simulation cannot move USDC (its 0x1800 native-balance precompile is a marker revm does not run,
    ///         test/arc/ArcUsdcPrecompiles.sol), so a USDC dry run would stop the bundle step (runbook 12.2). The
    ///         schedule is type (b) at E8's minimums: the first of 7 daily tranches 1 day after inclusion, the last at 7
    ///         days. tools/portal9-eventscan reads these five constants (`canary_dev_lock`).
    string internal constant DEV_LOCK_QUOTE = "EURC";
    uint16 internal constant DEV_LOCK_BPS = 5_000;
    uint32 internal constant DEV_LOCK_FIRST_UNLOCK_AFTER = 1 days;
    uint32 internal constant DEV_LOCK_INTERVAL = 1 days;
    uint16 internal constant DEV_LOCK_COUNT = 7;

    /// @notice Whether the canary launch on the quote named `name` (its config symbol) is the dev-lock canary.
    function _isDevLockCanary(string memory name) internal pure returns (bool) {
        return keccak256(bytes(name)) == keccak256(bytes(DEV_LOCK_QUOTE));
    }

    /// @notice AF-10: whether a canary buy on `quote` moves Arc USDC (`deploy.usdc`): the quote is USDC, or a basket with
    ///         a USDC constituent (the trader mints the basket units first).
    function _movesArcUsdc(Portal9Cfg memory c, Portal9Line memory l, address quote) internal view returns (bool) {
        if (quote == c.usdc) return true;
        if (!ArgusV6BasketFactory(l.basketFactory).isBasket(quote)) return false;
        address[] memory cs = ArgusV6Basket(quote).constituents();
        for (uint256 k; k < cs.length; ++k) {
            if (cs[k] == c.usdc) return true;
        }
        return false;
    }

    /// @notice The dev-lock canary's lock (V5; audit round 2 R2-T-2). The vault is permissionless (R-VV-2): anyone who holds
    ///         1 raw unit of the canary token can lock it for the Safe, so neither a lock of the token for the Safe nor
    ///         their number proves anything. The canary's lock is the one the PORTAL deposited, in the launch's own
    ///         block: the vault's `Locked` logs in the hook's `launchBlock` (`vm.eth_getLogs`, the fork's RPC) with
    ///         depositor = the Portal, the token and the beneficiary. Exactly one must exist (`_devLockIn`); every other
    ///         lock of the token for the Safe changes nothing (`_otherLocksOf` counts them for the status line).
    function _devLockOf(Portal9Line memory l, ArgusV6Portal portal, address beneficiary, address token)
        internal
        view
        returns (uint256 id, IArgusV6VestingVault.Lock memory k)
    {
        IHookLaunchView h = IHookLaunchView(portal.launches(token).hook);
        (,,, uint256 launchBlock) = h.checkpoint();
        Vm.EthGetLogs[] memory logs = _blockLogs(launchBlock, l.vestingVault);
        return _devLockIn(l.vestingVault, address(portal), beneficiary, token, h.launchedAt(), logs);
    }

    /// @dev Every log `emitter` left in block `b`, from the fork's RPC (virtual for re-audit RA-T-5's tests: a harness
    ///      answers with recorded logs in place of a node).
    function _blockLogs(uint256 b, address emitter) internal view virtual returns (Vm.EthGetLogs[] memory) {
        return vm.eth_getLogs(b, b, emitter, new bytes32[](0));
    }

    /// @notice R2-T-2, the rule over the launch block's vault logs (testable without an RPC): exactly one `Locked` of
    ///         `token` for `beneficiary` whose depositor is `portal`, and its `getLock` carries the canary's schedule
    ///         from the launch (`lockedAt` = the launch's time, `firstUnlock` = `lockedAt` + 1 day, 7 daily tranches).
    ///         Refuses otherwise; two Portal-deposited locks are a refusal too (the Portal makes one per launch).
    function _devLockIn(
        address vault,
        address portal,
        address beneficiary,
        address token,
        uint256 launchedAt,
        Vm.EthGetLogs[] memory logs
    ) internal view returns (uint256 id, IArgusV6VestingVault.Lock memory k) {
        uint256 n;
        for (uint256 i; i < logs.length; ++i) {
            Vm.EthGetLogs memory lg = logs[i];
            if (lg.removed || lg.emitter != vault || lg.topics.length != 4) continue;
            if (lg.topics[0] != IArgusV6VestingVault.Locked.selector) continue;
            if (lg.topics[2] != bytes32(uint256(uint160(token))) || lg.topics[3] != bytes32(uint256(uint160(beneficiary)))) {
                continue;
            }
            if (abi.decode(lg.data, (address)) != portal) continue; // a third party's lock: not the dev lock
            id = uint256(lg.topics[1]);
            ++n;
        }
        require(
            n == 1,
            "Portal9 canary: the launch block does not hold exactly one Portal-deposited lock of the dev-lock canary for the Safe"
        );
        k = IArgusV6VestingVault(vault).getLock(id);
        require(
            k.token == token && k.beneficiary == beneficiary && k.lockedAt == launchedAt && k.interval == DEV_LOCK_INTERVAL
                && k.count == DEV_LOCK_COUNT && k.firstUnlock == k.lockedAt + DEV_LOCK_FIRST_UNLOCK_AFTER,
            "Portal9 canary: the dev-lock canary's lock is not the canary's schedule"
        );
    }

    /// @notice R2-T-2: the other locks of `token` for `beneficiary` (third parties'; ignored, counted for the status line).
    function _otherLocksOf(address vault, address beneficiary, address token, uint256 devLockId)
        internal
        view
        returns (uint256 n)
    {
        IArgusV6VestingVault v = IArgusV6VestingVault(vault);
        uint256 total = v.lockCountOf(beneficiary);
        for (uint256 off; off < total; off += 200) {
            (uint256[] memory ids, IArgusV6VestingVault.Lock[] memory r,) = v.locksOf(beneficiary, off, 200);
            for (uint256 i; i < ids.length; ++i) {
                if (r[i].token == token && ids[i] != devLockId) ++n;
            }
        }
    }

    /// @notice The dev-lock canary's opening buy in raw quote units (0 for every other canary launch).
    function _canaryOpeningBuy(Portal9Line memory l, address quote, string memory name) internal view returns (uint256) {
        return _isDevLockCanary(name) ? _buyRaw(l, quote, _buyUsd()) : 0;
    }

    /// @notice v2.22 R17c Q1: `maxSeedQuote` = the seed read at generation + this many bps (default 500 = 5%); the
    ///         canary-fund batch adds the same tolerance to the trader's buys.
    function _tolBps() internal view returns (uint256) {
        return vm.envOr("CANARY_SEED_TOLERANCE_BPS", uint256(500));
    }

    /// @notice Dollars per canary buy (`CANARY_BUY_USD`, default 50, R18 Q3).
    function _buyUsd() internal view returns (uint256) {
        return vm.envOr("CANARY_BUY_USD", uint256(50));
    }

    /// @notice `x` plus the tolerance, rounded up.
    function _withTol(uint256 x, uint256 tol) internal pure returns (uint256) {
        return x + (x * tol + 9_999) / 10_000;
    }

    /// @notice One canary buy in raw quote units: `usd` dollars at the live price (`QuoteRegistry.priceUsd`, the price
    ///         the Portal reads; a basket's is its constituents' sum), rounded up.
    function _buyRaw(Portal9Line memory l, address quote, uint256 usd) internal view returns (uint256) {
        ArgusV6QuoteRegistry reg = ArgusV6QuoteRegistry(l.quoteRegistry);
        (uint256 price,, bool ok) = reg.priceUsd(quote);
        require(ok && price != 0, "Portal9 canary: no live price for a canary quote");
        uint256 num = usd * 1e18 * 10 ** reg.decimals(quote);
        return (num + price - 1) / price;
    }

    function _alloc() internal pure returns (uint16[4] memory) {
        return [uint16(2_000), 4_000, 2_000, 2_000];
    }

    /// @notice Safe v1.4.1's MultiSendCallOnly (present on Arc, measured at 23,926,200): the contract the Safe
    ///         Transaction Builder DELEGATECALLs to run a batch as one Safe transaction.
    address internal constant MULTISEND_CALL_ONLY = 0x9641d764fc13c8B624c04430C7356C1C7C8102e2;

    function _ctx() internal view returns (Portal9Cfg memory c, Portal9Line memory l, ArgusV6Portal portal) {
        c = _loadConfig(_configPath());
        _requireReady(c);
        _requireMeasuredPins(c); // (j) r2 verify: the quotes the canary launches and funds are Arc's
        _requireCanaryReady(c);
        require(vm.isFile(_predictedPath()), "Portal9: no predicted file");
        string memory pj = vm.readFile(_predictedPath());
        _requirePredictedMatches(c, pj);
        l = _readLine(pj);
        portal = ArgusV6Portal(_addr(pj, ".portal.address"));
        require(address(portal).code.length > 0, "Portal9: no Portal on this chain");
    }

    /// @notice The canary set every step after the build reads (run A12): `_allQuotes` minus the names the manifest
    ///         lists as `skipped` (at the build) or `dropped` (after it, runbook 6.3). Without a manifest file (the build
    ///         itself, a harness) nothing is removed.
    function _quotes(Portal9Cfg memory c, Portal9Line memory l)
        internal
        view
        returns (address[] memory q, string[] memory names)
    {
        (q, names) = _allQuotes(c, l);
        string[] memory out = _manifestExcluded();
        if (out.length == 0) return (q, names);
        uint256 n;
        for (uint256 i; i < q.length; ++i) {
            if (_named(out, names[i])) continue;
            q[n] = q[i];
            names[n++] = names[i];
        }
        assembly ("memory-safe") {
            mstore(q, n)
            mstore(names, n)
        }
    }

    /// @notice The manifest file the later scripts read (virtual: a harness points it at no file).
    function _manifestPath() internal view virtual returns (string memory) {
        return vm.envOr("PORTAL9_CANARY_MANIFEST", string.concat(vm.projectRoot(), DEFAULT_CANARY_MANIFEST));
    }

    /// @notice The names the manifest excludes from the canary set: `.skipped[].name` and `.dropped[].name`.
    function _manifestExcluded() internal view returns (string[] memory names) {
        string memory p = _manifestPath();
        if (bytes(p).length == 0 || !vm.isFile(p)) return names;
        string memory j = vm.readFile(p);
        uint256 ns = vm.keyExistsJson(j, ".skipped") ? _len(j, ".skipped") : 0;
        uint256 nd = vm.keyExistsJson(j, ".dropped") ? _len(j, ".dropped") : 0;
        names = new string[](ns + nd);
        for (uint256 i; i < ns; ++i) {
            names[i] = vm.parseJsonString(j, string.concat(".skipped[", vm.toString(i), "].name"));
        }
        for (uint256 i; i < nd; ++i) {
            names[ns + i] = vm.parseJsonString(j, string.concat(".dropped[", vm.toString(i), "].name"));
        }
    }

    function _named(string[] memory list, string memory name) internal pure returns (bool) {
        for (uint256 i; i < list.length; ++i) {
            if (keccak256(bytes(list[i])) == keccak256(bytes(name))) return true;
        }
        return false;
    }

    /// @notice `PORTAL9_CANARY_SKIP_UNPRICED` as a list (comma-separated; empty when unset).
    function _skipUnpriced() internal view returns (string[] memory) {
        string memory raw = vm.envOr(SKIP_UNPRICED_ENV, string(""));
        if (bytes(raw).length == 0) return new string[](0);
        return vm.split(raw, ",");
    }

    /// @notice Whether `quote` prices now (`QuoteRegistry.priceUsd` ok and non-zero; a basket's is its constituents').
    function _prices(Portal9Line memory l, address quote) internal view returns (bool) {
        (uint256 price,, bool ok) = ArgusV6QuoteRegistry(l.quoteRegistry).priceUsd(quote);
        return ok && price != 0;
    }

    /// @notice The build's canary set (run A12): every candidate of `_allQuotes` that prices now. A candidate that
    ///         cannot price refuses the build, naming it, unless its name is in `PORTAL9_CANARY_SKIP_UNPRICED`; a name
    ///         listed there that prices is refused too (a stale flag never skips a live canary). Returns the set and the
    ///         skipped names (with their quotes), for the manifest.
    function _buildSet(Portal9Cfg memory c, Portal9Line memory l)
        internal
        view
        returns (address[] memory q, string[] memory names, address[] memory skippedQ, string[] memory skipped)
    {
        (q, names) = _allQuotes(c, l);
        string[] memory skip = _skipUnpriced();
        for (uint256 i; i < skip.length; ++i) {
            require(
                _named(names, skip[i]),
                string.concat("Portal9 canary: --skip-unpriced ", skip[i], " is not an admitted quote or a standard basket")
            );
        }
        skippedQ = new address[](q.length);
        skipped = new string[](q.length);
        uint256 n;
        uint256 ns;
        for (uint256 i; i < q.length; ++i) {
            bool ok = _prices(l, q[i]);
            bool listed = _named(skip, names[i]);
            require(
                ok || listed,
                string.concat(
                    "Portal9 canary: ",
                    names[i],
                    " cannot price now (QuoteRegistry.priceUsd not ok: its pool is under its liquidity floor, or a basket constituent is); no canary file was written. To build the other canaries without it, name it: tools/portal9-deploy bundle --rpc-url arc --safe-nonce N --skip-unpriced ",
                    names[i],
                    " (run A12)"
                )
            );
            require(
                !(ok && listed),
                string.concat("Portal9 canary: --skip-unpriced ", names[i], " prices now: drop it from the flag (run A12)")
            );
            if (!ok) {
                skippedQ[ns] = q[i];
                skipped[ns++] = names[i];
                continue;
            }
            q[n] = q[i];
            names[n++] = names[i];
        }
        assembly ("memory-safe") {
            mstore(q, n)
            mstore(names, n)
            mstore(skippedQ, ns)
            mstore(skipped, ns)
        }
    }

    /// @notice Every candidate canary: each `admitAtDeploy` quote in the config's order, then every standard basket.
    function _allQuotes(Portal9Cfg memory c, Portal9Line memory l)
        internal
        view
        returns (address[] memory q, string[] memory names)
    {
        string[] memory order = _quoteOrder(c);
        ArgusV6BasketFactory bf = ArgusV6BasketFactory(l.basketFactory);
        uint256 nb = bf.basketCount();
        q = new address[](order.length + nb);
        names = new string[](order.length + nb);
        uint256 n;
        for (uint256 i; i < order.length; ++i) {
            if (!_atDeploy(c, order[i])) continue;
            q[n] = vm.parseJsonAddress(c.json, string.concat(".quotes.", order[i], ".address"));
            names[n++] = order[i];
        }
        for (uint256 i; i < nb; ++i) {
            q[n] = bf.basketAt(i);
            names[n] = ArgusV6Basket(q[n]).symbol();
            ++n;
        }
        assembly ("memory-safe") {
            mstore(q, n)
            mstore(names, n)
        }
    }

    function _canarySalt(string memory tag, address quote) internal pure returns (bytes32) {
        return keccak256(abi.encode("argus.portal9.canary.v1", tag, quote));
    }

    function _token(ArgusV6Portal portal, address creator, address quote) internal view returns (address) {
        return portal.predictToken(creator, _canarySalt("token", quote), NAME, SYMBOL);
    }

    function _key(LaunchRecord memory r, address token) internal pure returns (PoolKey memory) {
        bool q0 = !r.tokenIsToken0;
        return PoolKey(
            Currency.wrap(q0 ? r.quote : token),
            Currency.wrap(q0 ? token : r.quote),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            200,
            IHooks(r.hook)
        );
    }

    function _converged(Portal9Cfg memory c, ArgusV6Portal portal, address token)
        internal
        view
        returns (bool ok, int24 ref, int24 tick)
    {
        LaunchRecord memory r = portal.launches(token);
        ref = IArgusV6TaxHook(r.hook).effectiveRefTick();
        (, tick,,) = IPoolManager(c.poolManager).getSlot0(PoolId.wrap(r.poolId));
        ok = ref == tick;
    }

    /// @notice The canary launch's parameters for `creator` (the Safe): default canary name, symbol, taxes and
    ///         allocation, payout WALLET = the creator, no snipe list, no opening buy, the hook salt mined for the
    ///         creator (the Safe is also the launcher, the address key the prediction views take: AF-120 changes nothing
    ///         for the canaries). `maxSeedQuote` = the seed read now plus `CANARY_SEED_TOLERANCE_BPS` (default 500 = 5%, v2.22
    ///         R17c Q1, rounded up), and the Safe approves exactly `maxSeedQuote`. R17c measured why it cannot be the seed
    ///         exactly: the TWAP-priced seeds moved by one raw unit within minutes on the static anvil fork (EURC 8,885 ->
    ///         8,886), and a launch with `maxSeedQuote` below the live seed reverts `SeedTooExpensive`. Mainnet signing
    ///         takes hours; the seed is one cent, so 5% costs at most 0.05 cents per launch.
    function _canaryParams(Portal9Line memory l, ArgusV6Portal portal, address creator, address quote, uint256 deadline)
        internal
        view
        returns (LaunchParams memory p, uint256 seed)
    {
        p.name = NAME;
        p.symbol = SYMBOL;
        p.tokenSalt = _canarySalt("token", quote);
        p.partsSalt = _canarySalt("parts", quote);
        p.buyTaxBps = BUY_TAX;
        p.sellTaxBps = SELL_TAX;
        p.alloc = _alloc();
        p.quote = quote;
        p.payout.mode = PayoutMode.WALLET;
        p.payout.wallet = creator;
        (p.expectedTermsHash, seed,,,) = portal.previewTerms(quote, BUY_TAX, SELL_TAX, p.alloc);
        p.maxSeedQuote = _withTol(seed, _tolBps());
        p.maxLaunchFee = 0;
        p.deadline = deadline;
        bytes32 hh = portal.hookInitCodeHash(creator, p.partsSalt, quote, BUY_TAX, SELL_TAX);
        (p.hookSalt,) = HookSaltMiner.mine(l.hookFactory, hh, 0);
    }

    /// @notice One canary launch as ONE Safe transaction (v2.22 §10 step 6): `quote.approve(Portal, maxSeedQuote)`
    ///         (V5: plus the opening buy on the dev-lock canary) ->
    ///         `LineControl.unpause()` -> `Portal.launch` (the Safe is the creator) -> `LineControl.pause()` ->
    ///         `quote.approve(Portal, 0)` (R17c Q2: the Safe keeps no allowance to the Portal), 5 calls. A basket quote
    ///         first mints exactly the seed's basket units for the Safe (each constituent approved for exactly
    ///         `amountsFor(maxSeedQuote, true)`, then `Basket.mint(maxSeedQuote)`; the mint pulls exactly those, so no
    ///         constituent allowance is left), 8 calls for two constituents; the reset is on the basket token, and the
    ///         spare basket units (<= the tolerance) stay with the Safe. Returns the seed read now; the launch pulls
    ///         the live seed (<= maxSeedQuote).
    function _canaryTxs(
        Portal9Line memory l,
        ArgusV6Portal portal,
        address safe,
        address quote,
        string memory name,
        uint256 deadline
    ) internal returns (SafeTx[] memory t, address token, uint256 seed) {
        LaunchParams memory p;
        (p, seed) = _canaryParams(l, portal, safe, quote, deadline);
        token = _token(portal, safe, quote);
        string memory buyNote = _isDevLockCanary(name) ? _devLockParams(l, portal, safe, name, p) : "no opening buy";
        uint256 nc = ArgusV6BasketFactory(l.basketFactory).isBasket(quote)
            ? ArgusV6Basket(quote).constituents().length
            : 0;
        t = new SafeTx[](nc + (nc == 0 ? 5 : 6));
        uint256 n = nc == 0 ? 0 : _basketPrelude(t, ArgusV6Basket(quote), name, p.maxSeedQuote, safe);
        n = _push(
            t,
            n,
            quote,
            abi.encodeCall(IERC20.approve, (address(portal), p.maxSeedQuote + p.openingBuyQuote)),
            _approveNote(name, p, seed)
        );
        n = _push(
            t,
            n,
            l.lineControl,
            abi.encodeCall(ArgusV6LineControl.unpause, ()),
            string.concat(name, " canary: LineControl.unpause() (inside this one Safe transaction only)")
        );
        n = _push(
            t,
            n,
            address(portal),
            abi.encodeCall(ArgusV6Portal.launch, (p)),
            string.concat(
                name,
                " canary: Portal.launch (creator and payout WALLET = the Safe; token ",
                vm.toString(token),
                "; taxes 300/500; alloc 2000/4000/2000/2000; ",
                buyNote,
                "; deadline ",
                vm.toString(p.deadline),
                ")"
            )
        );
        n = _push(
            t,
            n,
            l.lineControl,
            abi.encodeCall(ArgusV6LineControl.pause, ()),
            string.concat(name, " canary: LineControl.pause() (launches paused again before the transaction ends)")
        );
        _push(
            t,
            n,
            quote,
            abi.encodeCall(IERC20.approve, (address(portal), 0)),
            string.concat(
                name,
                " canary: approve(Portal, 0) (v2.22 R17c Q2: the Safe keeps no allowance to the Portal; the unspent",
                " tolerance stays with the Safe)"
            )
        );
    }

    /// @notice v2.22 R17c Q5: ONE Safe transaction that sends `canaryTrader` exactly what its canary buys need, from
    ///         the treasury: per canary quote, `CANARY_BUYS` x `_buyRaw` ($50 at the live price, rounded up) plus the
    ///         seed tolerance (rounded up); per basket, `CANARY_BUYS` x `amountsFor(_buyRaw, true)` of each constituent
    ///         plus the tolerance (the trader mints its basket units, one mint per buy). One `transfer` per token (the
    ///         amounts summed across the launches that use it), in first-use order; each note gives the per-launch
    ///         breakdown.
    function _canaryFundTxs(Portal9Cfg memory c, Portal9Line memory l, address[] memory q, string[] memory names)
        internal
        view
        returns (SafeTx[] memory t)
    {
        CanaryFund memory f =
            CanaryFund(new address[](q.length * 8), new uint256[](q.length * 8), new string[](q.length * 8), 0);
        for (uint256 i; i < q.length; ++i) {
            _fundLaunch(f, l, q[i], names[i]);
        }
        t = new SafeTx[](f.n);
        for (uint256 k; k < f.n; ++k) {
            t[k] = SafeTx(
                f.tok[k],
                abi.encodeCall(IERC20.transfer, (c.canaryTrader, f.amt[k])),
                string.concat(
                    "canary fund: transfer(canaryTrader ",
                    vm.toString(c.canaryTrader),
                    ", ",
                    vm.toString(f.amt[k]),
                    ") of ",
                    vm.toString(f.tok[k]),
                    " = ",
                    f.why[k]
                )
            );
        }
    }

    /// @dev One launch's buys: the quote itself, or a basket's constituents for the units the trader mints per buy.
    function _fundLaunch(CanaryFund memory f, Portal9Line memory l, address quote, string memory name) internal view {
        uint256 per = _buyRaw(l, quote, _buyUsd());
        if (!ArgusV6BasketFactory(l.basketFactory).isBasket(quote)) {
            _addFund(f, quote, CANARY_BUYS * per, name);
            return;
        }
        address[] memory cs = ArgusV6Basket(quote).constituents();
        uint256[] memory need = ArgusV6Basket(quote).amountsFor(per, true);
        string memory label = string.concat(name, " (minting ", vm.toString(per), " basket units per buy)");
        for (uint256 j; j < cs.length; ++j) {
            _addFund(f, cs[j], CANARY_BUYS * need[j], label);
        }
    }

    /// @dev Adds `need` + the tolerance to `token`'s running total (a new entry on first use).
    function _addFund(CanaryFund memory f, address token, uint256 need, string memory label) internal view {
        uint256 k;
        while (k < f.n && f.tok[k] != token) ++k;
        if (k == f.n) f.tok[f.n++] = token;
        uint256 tol = _tolBps();
        string memory part = string.concat(
            label,
            ": ",
            vm.toString(CANARY_BUYS),
            " buys = ",
            vm.toString(need),
            " + ",
            vm.toString(tol),
            " bps = ",
            vm.toString(_withTol(need, tol))
        );
        f.why[k] = bytes(f.why[k]).length == 0 ? part : string.concat(f.why[k], "; ", part);
        f.amt[k] += _withTol(need, tol);
    }

    /// @notice A basket canary's first calls: each constituent approved for exactly what minting `amount` pulls, then
    ///         `Basket.mint(amount, safe)`. Returns the next index.
    function _basketPrelude(SafeTx[] memory t, ArgusV6Basket b, string memory name, uint256 amount, address safe)
        internal
        view
        returns (uint256 n)
    {
        address[] memory cs = b.constituents();
        uint256[] memory need = b.amountsFor(amount, true);
        for (uint256 j; j < cs.length; ++j) {
            n = _push(
                t,
                n,
                cs[j],
                abi.encodeCall(IERC20.approve, (address(b), need[j])),
                string.concat(
                    name,
                    " canary: approve(basket, ",
                    vm.toString(need[j]),
                    ") on constituent ",
                    vm.toString(cs[j]),
                    " (exactly what minting maxSeedQuote pulls)"
                )
            );
        }
        n = _push(
            t,
            n,
            address(b),
            abi.encodeCall(ArgusV6Basket.mint, (amount, safe)),
            string.concat(name, " canary: Basket.mint(", vm.toString(amount), ", Safe) (maxSeedQuote in basket units)")
        );
    }

    /// @notice The Safe's creator claim on every canary launch, as ONE Safe transaction: `escrow.claimCreator()` per
    ///         launch (the escrows are predicted from the Safe and the canary parts salt, so the batch can be written
    ///         before the launches exist).
    function _canaryClaimTxs(ArgusV6Portal portal, address safe, address[] memory q, string[] memory names)
        internal
        view
        returns (SafeTx[] memory t)
    {
        t = new SafeTx[](q.length);
        for (uint256 i; i < q.length; ++i) {
            address e = portal.predictEscrow(safe, _canarySalt("parts", q[i]));
            t[i] = SafeTx(
                e,
                abi.encodeWithSignature("claimCreator()"),
                string.concat(names[i], " canary: escrow ", vm.toString(e), ".claimCreator() (pays the Safe)")
            );
        }
    }

    /// @notice A batch as the Safe Transaction Builder submits it: one DELEGATECALL to MultiSendCallOnly with
    ///         `multiSend(bytes)`, each transaction packed as (operation 0, to, value 0, data length, data).
    function _multiSendCall(SafeTx[] memory t) internal pure returns (bytes memory) {
        bytes memory packed;
        for (uint256 i; i < t.length; ++i) {
            packed = abi.encodePacked(packed, uint8(0), t[i].to, uint256(0), t[i].data.length, t[i].data);
        }
        return abi.encodeWithSignature("multiSend(bytes)", packed);
    }

    function _mintFor(ArgusV6Basket b, address to, uint256 amount) internal {
        uint256[] memory need = b.amountsFor(amount, true);
        address[] memory cs = b.constituents();
        for (uint256 j; j < cs.length; ++j) {
            _sendOk(cs[j], abi.encodeCall(IERC20.approve, (address(b), need[j]))); // Tooling D1 DEPLOY-10
        }
        _sendOk(address(b), abi.encodeCall(ArgusV6Basket.mint, (amount, to)));
    }

    /// @notice DEPLOY-11: the buy's quote: the same buy run as the sender on the current state (approvals, Permit2,
    ///         the router), the token received measured, then reverted. Nothing is broadcast by the quote.
    function _quoteBuy(Portal9Cfg memory c, LaunchRecord memory r, address token, uint256 amount, address sender)
        internal
        returns (uint256 out)
    {
        address b = _broadcaster;
        if (b != address(0)) _stopBroadcast();
        uint256 snap = vm.snapshotState();
        uint256 before = IERC20(token).balanceOf(sender);
        vm.startPrank(sender);
        _buy(c, r, token, amount, 0);
        vm.stopPrank();
        out = IERC20(token).balanceOf(sender) - before;
        vm.revertToState(snap);
        if (b != address(0)) _startBroadcast(b);
    }

    function _approveNote(string memory name, LaunchParams memory p, uint256 seed) internal pure returns (string memory) {
        return string.concat(
            name,
            " canary: approve(Portal, ",
            vm.toString(p.maxSeedQuote + p.openingBuyQuote),
            ") (exactly maxSeedQuote: the seed read now, ",
            vm.toString(seed),
            " plus the tolerance; the launch pulls the live seed, R-POR-6",
            p.openingBuyQuote == 0 ? "" : string.concat("; plus the opening buy ", vm.toString(p.openingBuyQuote)),
            ")"
        );
    }

    /// @notice The dev-lock canary's launch (V5): `p` gets the opening buy (one canary buy's worth), the Safe as its
    ///         recipient (the lock's beneficiary, design D.1), the partial lock, and DEPLOY-11's minimum out (the dry-run
    ///         quote less 1%, never zero). Returns the launch note's text.
    function _devLockParams(
        Portal9Line memory l,
        ArgusV6Portal portal,
        address safe,
        string memory name,
        LaunchParams memory p
    ) internal returns (string memory) {
        p.openingBuyQuote = _canaryOpeningBuy(l, p.quote, name);
        p.openingBuyRecipient = safe;
        p.devLock = DevLock(DEV_LOCK_BPS, DEV_LOCK_FIRST_UNLOCK_AFTER, DEV_LOCK_INTERVAL, DEV_LOCK_COUNT);
        uint256 quoted = _quoteOpeningBuy(l, portal, safe, p);
        p.minTokensOut = _minOut(quoted); // DEPLOY-11, unchanged: the quote less 1%, never zero
        return string.concat(
            "opening buy ",
            vm.toString(p.openingBuyQuote),
            " raw (quoted ",
            vm.toString(quoted),
            " tokens, minTokensOut ",
            vm.toString(p.minTokensOut),
            "), recipient the Safe; dev lock 5000 bps in the vesting vault ",
            vm.toString(l.vestingVault),
            " for the Safe (7 daily tranches, the first 1 day after inclusion), the rest liquid to the Safe"
        );
    }

    /// @notice DEPLOY-11 for the dev-lock canary's opening buy (V5): the same launch run as the Safe on the current
    ///         state (approve, unpause, `launch` with no minimum), its full output measured (the vault's new lock for
    ///         the token plus the Safe's liquid share), then reverted. Nothing is broadcast by the quote. The Safe must
    ///         already hold the seed and the opening buy (runbook 12.1), or the dry run refuses.
    function _quoteOpeningBuy(Portal9Line memory l, ArgusV6Portal portal, address safe, LaunchParams memory p)
        internal
        returns (uint256 out)
    {
        address b = _broadcaster;
        if (b != address(0)) _stopBroadcast();
        uint256 snap = vm.snapshotState();
        address token = _token(portal, safe, p.quote);
        ArgusV6LineControl lc = ArgusV6LineControl(l.lineControl);
        vm.startPrank(safe);
        IERC20(p.quote).approve(address(portal), p.maxSeedQuote + p.openingBuyQuote);
        if (lc.launchesPaused()) lc.unpause();
        (bool ok,) = address(portal).call(abi.encodeCall(ArgusV6Portal.launch, (p)));
        vm.stopPrank();
        require(
            ok,
            "Portal9 canary: the dev-lock canary's launch fails its dry run (does the Safe hold its seed and opening buy? runbook 12.1)"
        );
        out = IERC20(token).balanceOf(safe) + IArgusV6VestingVault(l.vestingVault).lockedTotal(token);
        vm.revertToState(snap);
        if (b != address(0)) _startBroadcast(b);
    }

    function _buy(Portal9Cfg memory c, LaunchRecord memory r, address token, uint256 amount, uint256 minOut) internal {
        require(amount <= type(uint128).max, "Portal9 canary: amount");
        _sendOk(r.quote, abi.encodeCall(IERC20.approve, (PERMIT2, amount))); // Tooling D1 DEPLOY-10: explicit gas
        _sendOk(
            PERMIT2,
            // forge-lint: disable-next-line(unsafe-typecast)
            abi.encodeCall(IPermit2Allowance.approve, (r.quote, c.universalRouter, uint160(amount), uint48(block.timestamp + 1 hours)))
        );
        PoolKey memory k = _key(r, token);
        bool zeroForOne = Currency.unwrap(k.currency0) == r.quote;
        bytes[] memory params = new bytes[](3);
        // Measured on the R18 node: Arc's UniversalRouter decodes the 6-field struct (with `minHopPriceX36`) of the
        // v4-periphery pinned here; the older 5-field struct reverts in its unlock callback. The amount <= 2^128 - 1,
        // checked above.
        // forge-lint: disable-next-line(unsafe-typecast)
        // Tooling D1 DEPLOY-11: a non-zero minimum out (`_minOut` of `_quoteBuy`), on the swap and on TAKE_ALL; 0 only
        // inside `_quoteBuy` itself.
        // forge-lint: disable-next-line(unsafe-typecast)
        params[0] = abi.encode(IV4Router.ExactInputSingleParams(k, zeroForOne, uint128(amount), uint128(minOut), 0, ""));
        params[1] = abi.encode(Currency.wrap(r.quote), amount); // SETTLE_ALL (in, max)
        params[2] = abi.encode(Currency.wrap(token), minOut); // TAKE_ALL (out, min)
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(abi.encodePacked(uint8(0x06), uint8(0x0c), uint8(0x0f)), params);
        _sendOk(
            c.universalRouter,
            abi.encodeCall(IUniversalRouterV4.execute, (abi.encodePacked(V4_SWAP), inputs, block.timestamp + 1 hours))
        );
    }
}

/// @title CanaryPortal9SafeBundles - READ-ONLY: the canary as Safe Transaction Builder batches (v2.22 §10 step 6), one
///        per canary quote, plus the canary-fund batch (the trader's buys, R17c Q5) and the Safe's claims batch. Reads the deployed, configured line (the seed at the live
///        price, the basket addresses), so it runs with `--rpc-url` (no `--broadcast`) after bundle 2 and the checker.
///        `tools/portal9-deploy bundle --rpc-url <url>` writes the files; `CANARY_DEADLINE_SECONDS` (default 7 days) is
///        each launch's deadline from the read block.
contract CanaryPortal9SafeBundles is Portal9Canary {
    /// @dev Not `view` since V5: the dev-lock canary's opening buy is quoted by a reverted dry run (`_quoteOpeningBuy`).
    function run() external {
        (Portal9Cfg memory c, Portal9Line memory l, ArgusV6Portal portal) = _ctx();
        // Run A12: the set actually built (an unpriced quote refuses unless named in --skip-unpriced), recorded for the
        // manifest as PORTAL9_CANARY_SET; every later script reads the manifest, never a constant.
        (address[] memory q, string[] memory names, address[] memory skippedQ, string[] memory skipped) = _buildSet(c, l);
        require(q.length > 0, "Portal9 canary: every canary was skipped; nothing to build");
        (string memory j, string memory set) = _canaryBundles(c, l, portal, q, names);
        j = _fundAndClaims(c, l, portal, q, names, j);
        console2.log(string.concat("PORTAL9_SAFE_BUNDLE_CANARY ", j));
        console2.log(string.concat("PORTAL9_CANARY_SET ", _setJson(set, skippedQ, skipped)));
    }

    /// @dev One batch per canary; returns the bundle list (open) and the manifest's canary rows (open).
    function _canaryBundles(
        Portal9Cfg memory c,
        Portal9Line memory l,
        ArgusV6Portal portal,
        address[] memory q,
        string[] memory names
    ) internal returns (string memory j, string memory set) {
        uint256 deadline = block.timestamp + vm.envOr("CANARY_DEADLINE_SECONDS", uint256(7 days));
        set = string.concat('{"block":', vm.toString(block.number), ',"canaries":[');
        j = "[";
        for (uint256 i; i < q.length; ++i) {
            (SafeTx[] memory t, address token, uint256 seed) = _canaryTxs(l, portal, c.safe, q[i], names[i], deadline);
            require(!portal.isPortal9Launch(token), "Portal9 canary: already launched");
            console2.log(
                string.concat("  canary ", names[i], ": token ", vm.toString(token), ", seed raw ", vm.toString(seed))
            );
            set = string.concat(set, i == 0 ? "" : ",", _setRow(names[i], q[i], token));
            j = string.concat(
                j,
                i == 0 ? "" : ",",
                '{"file":"canary-',
                names[i],
                '","batch":',
                _txBuilderJson(
                    c, string.concat("Portal 9 canary ", names[i], " (10 step 6)"), _canarySummary(names[i], t), t
                ),
                ',"notes":',
                _notesJson(t),
                "}"
            );
        }
    }

    function _setRow(string memory name, address quote, address token) internal pure returns (string memory) {
        return string.concat(
            '{"name":"',
            name,
            '","quote":"',
            vm.toString(quote),
            '","token":"',
            vm.toString(token),
            '","file":"canary-',
            name,
            '"}'
        );
    }

    /// @dev The canary-fund and claims batches appended to the bundle list, which it closes.
    function _fundAndClaims(
        Portal9Cfg memory c,
        Portal9Line memory l,
        ArgusV6Portal portal,
        address[] memory q,
        string[] memory names,
        string memory j
    ) internal view returns (string memory) {
        SafeTx[] memory fu = _canaryFundTxs(c, l, q, names);
        j = string.concat(
            j,
            ',{"file":"canary-fund","batch":',
            _txBuilderJson(c, "Portal 9 canary fund (10 step 6)", _fundSummary(c, fu), fu),
            ',"notes":',
            _notesJson(fu),
            "}"
        );
        SafeTx[] memory cl = _canaryClaimTxs(portal, c.safe, q, names);
        return string.concat(
            j,
            ',{"file":"canary-claims","batch":',
            _txBuilderJson(c, "Portal 9 canary claims (10 step 6)", _claimsSummary(cl), cl),
            ',"notes":',
            _notesJson(cl),
            "}]"
        );
    }

    /// @dev The manifest's JSON: the canary rows, then every skipped quote (logged as PORTAL9_CANARY_SKIPPED too).
    function _setJson(string memory set, address[] memory skippedQ, string[] memory skipped)
        internal
        view
        returns (string memory)
    {
        set = string.concat(set, '],"skipped":[');
        for (uint256 i; i < skipped.length; ++i) {
            console2.log(string.concat("PORTAL9_CANARY_SKIPPED ", skipped[i], " ", vm.toString(skippedQ[i])));
            set = string.concat(
                set,
                i == 0 ? "" : ",",
                '{"name":"',
                skipped[i],
                '","quote":"',
                vm.toString(skippedQ[i]),
                '","reason":"priceUsd not ok at block ',
                vm.toString(block.number),
                " (its pool under its liquidity floor, or a basket constituent is); skipped by --skip-unpriced ",
                skipped[i],
                '"}'
            );
        }
        return string.concat(set, '],"fund":"canary-fund","claims":"canary-claims"}');
    }

    function _canarySummary(string memory name, SafeTx[] memory t) internal view returns (string memory) {
        return string.concat(
            "Portal 9 canary launch on ",
            name,
            " (spec v2.22 10 step 6, R18 Q1, R17c), ONE Safe transaction of ",
            vm.toString(t.length),
            " calls: approve the Portal for exactly maxSeedQuote (the seed + ",
            vm.toString(_tolBps()),
            " bps",
            _isDevLockCanary(name) ? ", plus the opening buy" : "",
            "), unpause, launch (the Safe is the creator and payout wallet",
            _isDevLockCanary(name)
                ? "; V5: an opening buy for the Safe, 50% of it locked in the vesting vault for the Safe, 7 daily tranches"
                : "",
            "), pause, approve(Portal, 0). Launches are",
            " paused before and after it. Execute only while LineControl is paused, after the configure and baskets",
            " bundles and the checker. Per-transaction notes: the .md file beside this bundle."
        );
    }

    function _fundSummary(Portal9Cfg memory c, SafeTx[] memory t) internal view returns (string memory) {
        return string.concat(
            "Portal 9 canary fund (spec v2.22 10 step 6, R17c Q5), ONE Safe transaction of ",
            vm.toString(t.length),
            " transfers from the treasury to the canary trader ",
            vm.toString(c.canaryTrader),
            ": exactly what its canary buys need (",
            vm.toString(CANARY_BUYS),
            " x $",
            vm.toString(_buyUsd()),
            " per launch at the live price, rounded up, + ",
            vm.toString(_tolBps()),
            " bps; a basket's as its constituents). Execute after the canary launches and before the trades, while",
            " launches are paused. Per-transaction notes: the .md file beside this bundle."
        );
    }

    function _claimsSummary(SafeTx[] memory t) internal pure returns (string memory) {
        return string.concat(
            "Portal 9 canary claims (spec v2.22 10 step 6), ONE Safe transaction of ",
            vm.toString(t.length),
            " calls: claimCreator on each canary launch's escrow (pays the Safe). Run after the canary buys and cranks,",
            " while launches are still paused. Per-transaction notes: the .md file beside this bundle."
        );
    }
}

/// @title CanaryPortal9Trade - one public buy per canary launch through Arc's UniversalRouter (Permit2 allowance).
/// @notice `CANARY_BUY_USD` (default 50) dollars of quote per buy at the live price (`_buyRaw`, the canary-fund batch's
///         price). For a basket quote the sender first mints the basket units. The sender must be
///         `addresses.canaryTrader` (v2.22 R17c Q5), funded by the canary-fund batch; the trader's own Permit2
///         approvals are part of each buy. Run it 8 times, at least one block apart.
///         AF-10 (P9 audit final changes; `R2 J4`): on Arc (a config without `_standIns`) a canary whose buy moves Arc
///         USDC (the USDC launch, and a basket with a USDC constituent: its mint moves USDC) is NOT bought here: forge
///         simulates every broadcast call first (DEPLOY-10's gas dry run, `_gasLimitFor`), and revm cannot run Arc
///         USDC's 0x1800 precompile. AF-18 (M 2026-10-17): those buys run from `tools/portal9-broadcast
///         canary-trade-usdc` (cast against the node; runbook 12.5); each is listed as `PORTAL9_CANARY_KEEPER_BUY
///         <name> <token>` (the AF-10 name, kept: the cast tool's list must equal it). A rehearsal (`_standIns`, the
///         anvil USDC stand-in) buys all.
contract CanaryPortal9Trade is Portal9Canary {
    function run() external {
        (Portal9Cfg memory c, Portal9Line memory l, ArgusV6Portal portal) = _ctx();
        (address[] memory q, string[] memory names) = _quotes(c, l);
        uint256 usd = _buyUsd();
        address creator = vm.envOr("CANARY_CREATOR", address(0));
        require(creator != address(0), "Portal9 canary: set CANARY_CREATOR (the launches' creator, the Safe)");
        address trader = msg.sender;
        require(trader == c.canaryTrader, "Portal9 canary: the sender is not addresses.canaryTrader");
        _requireApprovedConfig(c); // Tooling D1 DEPLOY-15
        bool onArc = !vm.keyExistsJson(c.json, "._standIns");
        _startBroadcast(trader);
        for (uint256 i; i < q.length; ++i) {
            address token = _token(portal, creator, q[i]);
            require(portal.isPortal9Launch(token), "Portal9 canary: execute the canary Safe bundles first");
            if (onArc && _movesArcUsdc(c, l, q[i])) {
                console2.log(string.concat("PORTAL9_CANARY_KEEPER_BUY ", names[i], " ", vm.toString(token)));
                continue; // AF-10 / AF-18: tools/portal9-broadcast canary-trade-usdc buys it (runbook 12.5)
            }
            uint256 amount = _buyRaw(l, q[i], usd);
            if (ArgusV6BasketFactory(l.basketFactory).isBasket(q[i])) _mintFor(ArgusV6Basket(q[i]), trader, amount);
            require(
                IERC20(q[i]).balanceOf(trader) >= amount,
                "Portal9 canary: the trader lacks the buy's quote (execute the canary-fund batch first)"
            );
            LaunchRecord memory r = portal.launches(token);
            uint256 minOut = _minOut(_quoteBuy(c, r, token, amount, trader)); // Tooling D1 DEPLOY-11
            _buy(c, r, token, amount, minOut);
            console2.log(string.concat("  bought on ", names[i], ", quote raw / min out:"), amount, minOut);
        }
        _stopBroadcast();
    }
}

/// @title CanaryPortal9Status - READ-ONLY: per canary launch, the hook's effective reference tick against the pool's
///        tick and the lane budgets, and `PORTAL9_CANARY_TOKEN <name> <token> <creator of record> <payee>` (the dry-runs
///        read the tokens from it). Prints `PORTAL9_CANARY_CONVERGED <n>/<total>`. `CANARY_CREATOR` = the Safe.
///        V5: for the dev-lock canary, `PORTAL9_CANARY_DEVLOCK <name> <token> <lock id> <amount> <released>
///        <firstUnlock>` after checking that the launch block holds exactly one Portal-deposited lock of that token for
///        the Safe, with the canary's schedule (`_devLockOf`, audit round 2 R2-T-2; refuses otherwise), then
///        `PORTAL9_CANARY_OTHER_LOCKS <name> <n>`: other locks of the token for the Safe (third parties'; ignored).
contract CanaryPortal9Status is Portal9Canary {
    function run() external view {
        (Portal9Cfg memory c, Portal9Line memory l, ArgusV6Portal portal) = _ctx();
        (address[] memory q, string[] memory names) = _quotes(c, l);
        address creator = vm.envOr("CANARY_CREATOR", address(0));
        require(creator != address(0), "Portal9 canary: set CANARY_CREATOR (the launches' creator, the Safe)");
        ArgusV6CreatorRegistry reg = ArgusV6CreatorRegistry(l.creatorRegistry);
        uint256 n;
        for (uint256 i; i < q.length; ++i) {
            address token = _token(portal, creator, q[i]);
            require(portal.isPortal9Launch(token), "Portal9 canary: a canary launch is missing");
            console2.log(
                string.concat(
                    "PORTAL9_CANARY_TOKEN ",
                    names[i],
                    " ",
                    vm.toString(token),
                    " ",
                    vm.toString(reg.creatorOfRecord(token)),
                    " ",
                    vm.toString(reg.payeesOf(token)[0])
                )
            );
            if (_isDevLockCanary(names[i])) _logDevLock(l, portal, creator, names[i], token);
            (bool ok, int24 ref, int24 tick) = _converged(c, portal, token);
            if (ok) ++n;
            IArgusV6Escrow e = IArgusV6Escrow(portal.launches(token).escrow);
            console2.log(
                string.concat(
                    "  ",
                    names[i],
                    ": ref ",
                    vm.toString(ref),
                    " tick ",
                    vm.toString(tick),
                    " | burn ",
                    vm.toString(e.laneBudget(Lane.BURN)),
                    " liq ",
                    vm.toString(e.laneBudget(Lane.LIQUIDITY)),
                    " min ",
                    vm.toString(e.minCrankRaw())
                )
            );
        }
        console2.log(string.concat("PORTAL9_CANARY_CONVERGED ", vm.toString(n), "/", vm.toString(q.length)));
    }

    function _logDevLock(Portal9Line memory l, ArgusV6Portal portal, address creator, string memory name, address token)
        internal
        view
    {
        (uint256 id, IArgusV6VestingVault.Lock memory k) = _devLockOf(l, portal, creator, token);
        console2.log(
            string.concat(
                "PORTAL9_CANARY_DEVLOCK ",
                name,
                " ",
                vm.toString(token),
                " ",
                vm.toString(id),
                " ",
                vm.toString(uint256(k.amount)),
                " ",
                vm.toString(uint256(k.released)),
                " ",
                vm.toString(uint256(k.firstUnlock))
            )
        );
        console2.log(
            string.concat(
                "PORTAL9_CANARY_OTHER_LOCKS ",
                name,
                " ",
                vm.toString(_otherLocksOf(l.vestingVault, creator, token, id))
            )
        );
    }
}

/// @title CanaryPortal9Crank - one `LaneExecutor.crank(token)` per canary launch, by `addresses.keeper` (v2.22 R17c Q5:
///        the production keeper wallet, so the canary proves its real path; `crank` itself is permissionless).
/// @notice AF-10 (P9 audit final changes; `R2 J4`): REHEARSAL ONLY (`_standIns`; tools/portal9-rehearsal's
///         `REHEARSAL_CRANK=canary`). On Arc step 12.7 runs from the keeper's driver: the USDC launch's crank moves Arc
///         USDC, which forge's gas dry run (`_gasLimitFor`, revm) cannot execute.
contract CanaryPortal9Crank is Portal9Canary {
    string internal constant KEEPER_CRANKS =
        "Portal9 canary: on Arc the canary cranks (runbook 12.7) run from the keeper's driver, not forge: the USDC launch's crank moves Arc USDC, which forge's dry run cannot execute (AF-10)";

    function run() external {
        (Portal9Cfg memory c, Portal9Line memory l, ArgusV6Portal portal) = _ctx();
        require(vm.keyExistsJson(c.json, "._standIns"), KEEPER_CRANKS);
        (address[] memory q, string[] memory names) = _quotes(c, l);
        address creator = vm.envOr("CANARY_CREATOR", address(0));
        require(creator != address(0), "Portal9 canary: set CANARY_CREATOR (the launches' creator)");
        require(msg.sender == c.keeper, "Portal9 canary: the sender is not addresses.keeper");
        _requireApprovedConfig(c); // Tooling D1 DEPLOY-15
        _startBroadcast(msg.sender);
        for (uint256 i; i < q.length; ++i) {
            address token = _token(portal, creator, q[i]);
            (bool ok,,) = _converged(c, portal, token);
            if (!ok) console2.log("  WARNING: reference not converged, the crank may skip:", names[i]);
            _sendOk(l.laneExecutor, abi.encodeCall(ArgusV6LaneExecutor.crank, (token))); // DEPLOY-10: explicit gas
            console2.log(string.concat("  cranked ", names[i], ":"), token);
        }
        _stopBroadcast();
    }
}

/// @title CanaryPortal9Claim - one creator claim (`escrow.claimCreator()`) per canary launch, by the sender.
/// @notice `claimCreator` is permissionless and pays the payee (the Safe). The canary's claim is the Safe's own claims
///         batch (`portal9-safe-bundle-canary-claims.json`); this script is the fallback from any wallet.
contract CanaryPortal9Claim is Portal9Canary {
    function run() external {
        (Portal9Cfg memory c, Portal9Line memory l, ArgusV6Portal portal) = _ctx();
        (address[] memory q, string[] memory names) = _quotes(c, l);
        address creator = vm.envOr("CANARY_CREATOR", address(0));
        require(creator != address(0), "Portal9 canary: set CANARY_CREATOR (the launches' creator, the Safe)");
        _requireApprovedConfig(c); // Tooling D1 DEPLOY-15
        _startBroadcast(msg.sender);
        for (uint256 i; i < q.length; ++i) {
            IArgusV6Escrow e = IArgusV6Escrow(portal.launches(_token(portal, creator, q[i])).escrow);
            uint256 paid = abi.decode(_sendOk(address(e), abi.encodeWithSignature("claimCreator()")), (uint256));
            console2.log(string.concat("  creator claim on ", names[i], ", paid raw:"), paid);
        }
        _stopBroadcast();
    }
}
