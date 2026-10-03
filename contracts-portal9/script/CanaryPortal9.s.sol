// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {ArgusV6Portal} from "../src/ArgusV6Portal.sol";
import {ArgusV6QuoteRegistry} from "../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6LaneExecutor} from "../src/ArgusV6LaneExecutor.sol";
import {ArgusV6Basket} from "../src/ArgusV6Basket.sol";
import {ArgusV6BasketFactory} from "../src/factories/ArgusV6BasketFactory.sol";
import {IArgusV6Escrow} from "../src/interfaces/IArgusV6Escrow.sol";
import {IArgusV6TaxHook} from "../src/interfaces/IArgusV6TaxHook.sol";
import {LaunchParams, LaunchRecord, PayoutMode, Lane} from "../src/types/ArgusV6Types.sol";
import {IV4Router} from "v4-periphery/src/interfaces/IV4Router.sol";
import {HookSaltMiner} from "./HookSaltMiner.sol";
import {Portal9Cfg, Portal9Line} from "./Portal9DeployBase.sol";
import {Portal9Bundles} from "./Portal9SafeBundle.s.sol";

interface IPermit2Allowance {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

interface IUniversalRouterV4 {
    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable;
}


/// @title Portal9Canary - §10 step 6 (the canary) as forge scripts: one launch per admitted quote and per standard basket,
///        public buys through Arc's UniversalRouter, one `crank` and one creator claim per launch.
/// @notice NO KEYS. The operator names the sender (`--sender`); a broadcast needs a wallet flag, or, on the R18 local
///         node only, `--unlocked`. Every address comes from the deploy config and the predicted file. The launches are
///         deterministic per (creator, quote) (salt `argus.portal9.canary.v1`), so each script finds the canary tokens
///         again and re-running a step skips what is already done.
///         Steps (each a separate run; blocks must pass between them, see tools/portal9-rehearsal):
///           CanaryPortal9Launch  -> CanaryPortal9Trade (xN, >= 1 block apart) -> CanaryPortal9Status (until every
///           reference has converged) -> CanaryPortal9Crank -> CanaryPortal9Claim
abstract contract Portal9Canary is Portal9Bundles {
    using StateLibrary for IPoolManager;

    string internal constant NAME = "Portal9 Canary";
    string internal constant SYMBOL = "CNRY";
    uint16 internal constant BUY_TAX = 300;
    uint16 internal constant SELL_TAX = 500;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    bytes1 internal constant V4_SWAP = 0x10;

    function _alloc() internal pure returns (uint16[5] memory) {
        return [uint16(2_000), 2_000, 2_000, 2_000, 2_000];
    }

    function _ctx() internal view returns (Portal9Cfg memory c, Portal9Line memory l, ArgusV6Portal portal) {
        c = _loadConfig(_configPath());
        _requireReady(c);
        require(vm.isFile(_predictedPath()), "Portal9: no predicted file");
        string memory pj = vm.readFile(_predictedPath());
        _requirePredictedMatches(c, pj);
        l = _readLine(pj);
        portal = ArgusV6Portal(_addr(pj, ".portal.address"));
        require(address(portal).code.length > 0, "Portal9: no Portal on this chain");
    }

    /// @notice The canary quotes: every `admitAtDeploy` quote in the config's order, then every standard basket.
    function _quotes(Portal9Cfg memory c, Portal9Line memory l)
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
        assembly {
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
}

/// @title CanaryPortal9Launch - one launch per canary quote, by the sender (the creator; payout WALLET = the sender).
/// @notice The sender must hold each quote's seed (1 cent, `previewTerms`) and, for a basket, its constituents (the
///         script mints the seed's basket units first).
contract CanaryPortal9Launch is Portal9Canary {
    function run() external {
        (Portal9Cfg memory c, Portal9Line memory l, ArgusV6Portal portal) = _ctx();
        (address[] memory q, string[] memory names) = _quotes(c, l);
        address creator = msg.sender;
        vm.startBroadcast(creator);
        for (uint256 i; i < q.length; ++i) {
            address token = _token(portal, creator, q[i]);
            if (portal.isPortal9Launch(token)) {
                console2.log("  already launched:", names[i], token);
                continue;
            }
            LaunchParams memory p;
            p.name = NAME;
            p.symbol = SYMBOL;
            p.tokenSalt = _canarySalt("token", q[i]);
            p.partsSalt = _canarySalt("parts", q[i]);
            p.buyTaxBps = BUY_TAX;
            p.sellTaxBps = SELL_TAX;
            p.alloc = _alloc();
            p.quote = q[i];
            p.payout.mode = PayoutMode.WALLET;
            p.payout.wallet = creator;
            uint256 seed;
            (p.expectedTermsHash, seed,,,) = portal.previewTerms(q[i], BUY_TAX, SELL_TAX, p.alloc);
            p.maxSeedQuote = seed + seed / 10 + 1; // 10% price-move tolerance between preview and broadcast
            p.maxLaunchFee = 0;
            p.deadline = block.timestamp + 1 hours;
            bytes32 hh = portal.hookInitCodeHash(creator, p.partsSalt, q[i], BUY_TAX, SELL_TAX);
            (p.hookSalt,) = HookSaltMiner.mine(l.hookFactory, hh, 0);
            if (l.basketFactory != address(0) && ArgusV6BasketFactory(l.basketFactory).isBasket(q[i])) {
                _mintBasket(ArgusV6Basket(q[i]), creator, p.maxSeedQuote);
            }
            IERC20(q[i]).approve(address(portal), p.maxSeedQuote);
            address t = portal.launch(p);
            require(t == token, "Portal9 canary: launched token != prediction");
            console2.log(string.concat("  launched on ", names[i], ":"), t);
        }
        vm.stopBroadcast();
    }

    function _mintBasket(ArgusV6Basket b, address to, uint256 amount) internal {
        uint256 have = IERC20(address(b)).balanceOf(to);
        if (have >= amount) return;
        uint256[] memory need = b.amountsFor(amount - have, true);
        address[] memory cs = b.constituents();
        for (uint256 j; j < cs.length; ++j) {
            IERC20(cs[j]).approve(address(b), need[j]);
        }
        b.mint(amount - have, to);
    }
}

/// @title CanaryPortal9Trade - one public buy per canary launch through Arc's UniversalRouter (Permit2 allowance).
/// @notice `CANARY_BUY_USD` (default 50) dollars of quote per buy, from the quote's `minCrankRaw` (~$1). For a basket
///         quote the sender first mints the basket units. Run it several times, at least one block apart.
contract CanaryPortal9Trade is Portal9Canary {
    function run() external {
        (Portal9Cfg memory c, Portal9Line memory l, ArgusV6Portal portal) = _ctx();
        (address[] memory q, string[] memory names) = _quotes(c, l);
        uint256 usd = vm.envOr("CANARY_BUY_USD", uint256(50));
        address creator = vm.envOr("CANARY_CREATOR", msg.sender);
        address trader = msg.sender;
        ArgusV6QuoteRegistry reg = ArgusV6QuoteRegistry(l.quoteRegistry);
        vm.startBroadcast(trader);
        for (uint256 i; i < q.length; ++i) {
            address token = _token(portal, creator, q[i]);
            require(portal.isPortal9Launch(token), "Portal9 canary: run CanaryPortal9Launch first");
            uint256 amount = reg.minCrankRaw(q[i]) * usd;
            if (ArgusV6BasketFactory(l.basketFactory).isBasket(q[i])) _mintFor(ArgusV6Basket(q[i]), trader, amount);
            LaunchRecord memory r = portal.launches(token);
            _buy(c, r, token, amount);
            console2.log(string.concat("  bought on ", names[i], ", quote raw:"), amount);
        }
        vm.stopBroadcast();
    }

    function _mintFor(ArgusV6Basket b, address to, uint256 amount) internal {
        uint256[] memory need = b.amountsFor(amount, true);
        address[] memory cs = b.constituents();
        for (uint256 j; j < cs.length; ++j) {
            IERC20(cs[j]).approve(address(b), need[j]);
        }
        b.mint(amount, to);
    }

    function _buy(Portal9Cfg memory c, LaunchRecord memory r, address token, uint256 amount) internal {
        require(amount <= type(uint128).max, "Portal9 canary: amount");
        IERC20(r.quote).approve(PERMIT2, amount);
        // forge-lint: disable-next-line(unsafe-typecast)
        IPermit2Allowance(PERMIT2).approve(r.quote, c.universalRouter, uint160(amount), uint48(block.timestamp + 1 hours));
        PoolKey memory k = _key(r, token);
        bool zeroForOne = Currency.unwrap(k.currency0) == r.quote;
        bytes[] memory params = new bytes[](3);
        // Measured on the R18 node: Arc's UniversalRouter decodes the 6-field struct (with `minHopPriceX36`) of the
        // v4-periphery pinned here; the older 5-field struct reverts in its unlock callback. The amount <= 2^128 - 1,
        // checked above.
        // forge-lint: disable-next-line(unsafe-typecast)
        params[0] = abi.encode(IV4Router.ExactInputSingleParams(k, zeroForOne, uint128(amount), 0, 0, ""));
        params[1] = abi.encode(Currency.wrap(r.quote), amount); // SETTLE_ALL (in, max)
        params[2] = abi.encode(Currency.wrap(token), uint256(0)); // TAKE_ALL (out, min)
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(abi.encodePacked(uint8(0x06), uint8(0x0c), uint8(0x0f)), params);
        IUniversalRouterV4(c.universalRouter).execute(abi.encodePacked(V4_SWAP), inputs, block.timestamp + 1 hours);
    }
}

/// @title CanaryPortal9Status - READ-ONLY: per canary launch, the hook's effective reference tick against the pool's
///        tick and the lane budgets. Prints `PORTAL9_CANARY_CONVERGED <n>/<total>`.
contract CanaryPortal9Status is Portal9Canary {
    function run() external view {
        (Portal9Cfg memory c, Portal9Line memory l, ArgusV6Portal portal) = _ctx();
        (address[] memory q, string[] memory names) = _quotes(c, l);
        address creator = vm.envOr("CANARY_CREATOR", msg.sender);
        uint256 n;
        for (uint256 i; i < q.length; ++i) {
            address token = _token(portal, creator, q[i]);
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
                    " lock ",
                    vm.toString(e.laneBudget(Lane.LOCK)),
                    " liq ",
                    vm.toString(e.laneBudget(Lane.LIQUIDITY)),
                    " min ",
                    vm.toString(e.minCrankRaw())
                )
            );
        }
        console2.log(string.concat("PORTAL9_CANARY_CONVERGED ", vm.toString(n), "/", vm.toString(q.length)));
    }
}

/// @title CanaryPortal9Crank - one `LaneExecutor.crank(token)` per canary launch, by the sender (any keeper).
contract CanaryPortal9Crank is Portal9Canary {
    function run() external {
        (Portal9Cfg memory c, Portal9Line memory l, ArgusV6Portal portal) = _ctx();
        (address[] memory q, string[] memory names) = _quotes(c, l);
        address creator = vm.envOr("CANARY_CREATOR", address(0));
        require(creator != address(0), "Portal9 canary: set CANARY_CREATOR (the launches' creator)");
        vm.startBroadcast(msg.sender);
        for (uint256 i; i < q.length; ++i) {
            address token = _token(portal, creator, q[i]);
            (bool ok,,) = _converged(c, portal, token);
            if (!ok) console2.log("  WARNING: reference not converged, the crank may skip:", names[i]);
            ArgusV6LaneExecutor(l.laneExecutor).crank(token);
            console2.log(string.concat("  cranked ", names[i], ":"), token);
        }
        vm.stopBroadcast();
    }
}

/// @title CanaryPortal9Claim - one creator claim (`escrow.claimCreator()`) per canary launch, by the sender.
contract CanaryPortal9Claim is Portal9Canary {
    function run() external {
        (Portal9Cfg memory c, Portal9Line memory l, ArgusV6Portal portal) = _ctx();
        (address[] memory q, string[] memory names) = _quotes(c, l);
        address creator = vm.envOr("CANARY_CREATOR", msg.sender);
        vm.startBroadcast(msg.sender);
        for (uint256 i; i < q.length; ++i) {
            IArgusV6Escrow e = IArgusV6Escrow(portal.launches(_token(portal, creator, q[i])).escrow);
            uint256 paid = e.claimCreator();
            console2.log(string.concat("  creator claim on ", names[i], ", paid raw:"), paid);
        }
        vm.stopBroadcast();
    }
}
