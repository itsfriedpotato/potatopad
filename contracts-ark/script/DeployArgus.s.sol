// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {ArgusDividendTracker} from "../src/ArgusDividendTracker.sol";
import {ArgusTaxProcessor} from "../src/ArgusTaxProcessor.sol";
import {ArgusTaxToken, InitParams} from "../src/ArgusTaxToken.sol";
import {
    INonfungiblePositionManager,
    IUniswapV3Factory,
    IUniswapV3Pool
} from "../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../src/libraries/ArgusUnits.sol";
import {TickMath} from "../src/libraries/TickMath.sol";
import {ArgusConstants, TaxConfig} from "../src/types/ArgusTypes.sol";

/// @title DeployArgus
/// @notice Launches one Argus tax token end to end: implementations, three clones,
///         a Uniswap v3 pool, a full-range position, and graduation.
///
/// @dev THIS IS NOT THE LAUNCHPAD. `ArgusPortal` and `ArgusFeeLocker` are built,
///      tested and deployable - see `script/DeployArgusInfra.s.sol`, which is the
///      product's deploy path. This script is a SEPARATE artifact that launches
///      one token by hand, and the difference is not cosmetic:
///
///        - the LP position is minted to the deploying EOA (`_mintFullRange`,
///          `recipient: provider`) and is withdrawable at any time. There is no
///          locker on this path;
///        - `portal` on the token is that same EOA rather than a contract;
///        - the deployer is permanently tax-exempt, with no setter to revoke it.
///
///      All three are readable on chain and none of them is true of a Portal
///      launch. Use this script only when you want exactly this, and disclose
///      those three properties if you do.
///
///      It performs by hand what the Portal does atomically, in the same order,
///      so the ordering contract is exercised for real rather than only in
///      `ArgusLifecycleTest`. That is now its remaining value.
///
///      Rehearse on a fork before broadcasting anything:
///
///        anvil --fork-url $ARC_RPC_URL --port 8545
///        forge script script/DeployArgus.s.sol --rpc-url http://localhost:8545 \
///          --broadcast --private-key $ANVIL_KEY
///
///      Then, and only then, against the real chain:
///
///        forge script script/DeployArgus.s.sol --rpc-url $ARC_RPC_URL \
///          --broadcast --private-key $ARK_DEPLOYER_KEY
///
///      Gas is cheap here in a way that is easy to misjudge: Arc's native asset
///      IS USDC at 18 decimals, so 1e18 wei == 1 USDC. A ~5M gas deploy at 25
///      gwei costs about 0.125 USDC. The seed liquidity is the only real money.
contract DeployArgus is Script {
    /// @dev Arc mainnet. Deliberately hardcoded rather than read from env: this
    ///      script mints a permanent public token and seeds it with real money,
    ///      so pointing it at the wrong chain by typo is not an acceptable
    ///      failure mode. Anvil forks report the forked chain's id, so a local
    ///      rehearsal satisfies this check for free.
    uint256 internal constant ARC_CHAIN_ID = 5042;

    address internal constant V3_FACTORY = 0xf0db7b58379503491d857dB50AC9ece64c653918;
    address internal constant NPM = 0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377;
    uint24 internal constant FEE_1PCT = 10_000;

    /// @dev A HAND COPY of `ArgusTaxProcessor.MAX_ARK_FEE_BPS`, which is
    ///      `internal` and so cannot be read from here - the same arrangement,
    ///      and the same warning, as `DeployArgusInfra.MAX_ARK_FEE_BPS`. The
    ///      processor checks its own copy in `initialize`, so drift costs a
    ///      revert halfway through a broadcast rather than a clone above the
    ///      ceiling. If you change it there, change it here; the compiler will
    ///      not tell you.
    uint256 internal constant MAX_ARK_FEE_BPS = 1_000;

    /// @dev Full range, snapped to the 1% tier's spacing of 200. The raw
    ///      +/-887272 bounds are not multiples of 200 and the NPM rejects them.
    int24 internal constant MIN_FULL_TICK = -887_200;
    int24 internal constant MAX_FULL_TICK = 887_200;

    /// @dev Every input in one struct. Not tidiness: `run()` overflowed the
    ///      stack with these as locals, and solc's advice (enable via-IR) would
    ///      have changed the bytecode of the contracts under test to work around
    ///      a limitation in the deploy script. Grouping is the cheaper fix.
    struct Params {
        string name;
        string symbol;
        uint256 supply;
        uint16 argusFeeBps;
        uint256 seedTokens18;
        uint256 seedUsdc6;
        address deployer;
        address treasury;
        bool skipLpMint;
        TaxConfig cfg;
    }

    function _readParams() internal view returns (Params memory p) {
        p.deployer = msg.sender;
        // Random by default, so a test launch cannot squat a real ticker or be
        // mistaken for a product token. Override either with env when launching
        // something real.
        p.name = vm.envOr("ARK_TOKEN_NAME", _randomLabel(1, 8));
        p.symbol = vm.envOr("ARK_TOKEN_SYMBOL", _randomLabel(2, 5));
        p.supply = vm.envOr("ARK_TOTAL_SUPPLY", uint256(1_000_000_000e18));
        p.argusFeeBps = _envU16("ARK_FEE_BPS", 100, MAX_ARK_FEE_BPS); // 1%
        p.treasury = vm.envOr("ARK_TREASURY", p.deployer);

        // Seeding. Tokens are 18dp; USDC is the 6dp view. Getting these two
        // scales the wrong way round is the easiest mistake available here,
        // which is why they are named for their scale and checked in preflight.
        p.seedTokens18 = vm.envOr("ARK_SEED_TOKENS", uint256(200_000_000e18));
        p.seedUsdc6 = vm.envOr("ARK_SEED_USDC", uint256(100e6));

        // See the note in _launch. Defaults ON, because on Arc the in-process
        // simulation cannot execute the mint at all.
        p.skipLpMint = vm.envOr("ARK_SKIP_LP_MINT", true);

        p.cfg = TaxConfig({
            buyTaxBps: _envU16("ARK_BUY_TAX_BPS", 500, ArgusConstants.MAX_TAX_BPS),
            sellTaxBps: _envU16("ARK_SELL_TAX_BPS", 500, ArgusConstants.MAX_TAX_BPS),
            creatorBps: _envU16("ARK_CREATOR_BPS", 3_000, ArgusConstants.BPS),
            burnBps: _envU16("ARK_BURN_BPS", 2_000, ArgusConstants.BPS),
            dividendBps: _envU16("ARK_DIVIDEND_BPS", 5_000, ArgusConstants.BPS),
            creatorWallet: vm.envOr("ARK_CREATOR_WALLET", p.deployer),
            taxDuration: _envU32("ARK_TAX_DURATION", 0),
            minimumShareBalance: _envU96("ARK_MIN_SHARE", 0)
        });
    }

    /*//////////////////////////////////////////////////////////////
                            ENV, NARROWED SAFELY
    //////////////////////////////////////////////////////////////*/

    /// @dev Every numeric above arrives from `vm.envOr` as a uint256 and is
    ///      stored somewhere narrower, and an unchecked cast truncates modulo the
    ///      destination width IN SILENCE. Audit finding L-9, 2026-09-03, and none
    ///      of it is theoretical: `ARK_BUY_TAX_BPS=66036` used to cast to 500 and
    ///      launch a 5% tax nobody asked for, `ARK_TAX_DURATION=4294967296` cast
    ///      to 0, which is the encoding for "this tax is PERMANENT", and
    ///      `ARK_MIN_SHARE` truncated at 96 bits with nothing downstream to
    ///      notice. Every one of those becomes an immutable on-chain parameter of
    ///      a real token, with no setter and no owner to correct it.
    ///
    ///      This is the same hazard `DeployArgusInfra._checkBps` exists for, and
    ///      the shape is copied from it rather than reinvented: bound the value,
    ///      THEN narrow it. Since every `max` reaching {_checkBound} is at most
    ///      the destination type's own maximum, the require IS the truncation
    ///      guard, and deleting it makes all three casts below unsound.
    ///
    ///      Split from the readers so a test can reach it WITHOUT `vm.setEnv`,
    ///      for the reason recorded at `DeployArgusInfra._checkBps`: forge runs
    ///      suites concurrently in one process and they share one environment, so
    ///      an env-driven test of this rule passes alone and fails at random in
    ///      the full run.
    function _checkBound(string memory key, uint256 raw, uint256 max) internal pure returns (uint256) {
        require(raw <= max, string.concat(key, " is above its maximum of ", vm.toString(max)));
        return raw;
    }

    /// @dev `max` is the SEMANTIC ceiling, which for all five of these is well
    ///      inside uint16: the two tax rates cannot exceed
    ///      {ArgusConstants-MAX_TAX_BPS}, the three allocation shares cannot
    ///      exceed {ArgusConstants-BPS}, and the protocol fee cannot exceed
    ///      {MAX_ARK_FEE_BPS}. Checking the semantic bound before the cast is
    ///      therefore also the truncation guard.
    function _envU16(string memory key, uint256 def, uint256 max) internal view returns (uint16) {
        // casting to 'uint16' is safe because `raw <= max` was just checked and
        // every `max` this is called with is at most 10000.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint16(_checkBound(key, vm.envOr(key, def), max));
    }

    /// @dev No semantic ceiling on either of the two below, deliberately. A tax
    ///      duration of 136 years and a dust filter of 7.9e28 tokens are both
    ///      legal, if strange, and inventing a limit here would be policy this
    ///      script has no standing to set. The bound is the destination type and
    ///      nothing more, so what these catch is exactly the silent wrap.
    function _envU32(string memory key, uint256 def) internal view returns (uint32) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint32(_checkBound(key, vm.envOr(key, def), type(uint32).max));
    }

    function _envU96(string memory key, uint256 def) internal view returns (uint96) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint96(_checkBound(key, vm.envOr(key, def), type(uint96).max));
    }

    /// @dev Results live in a memory struct for the same reason the inputs do:
    ///      a memory struct costs ONE stack slot (its pointer), while the same
    ///      fields as locals cost one each. `run()` overflowed at fifteen.
    struct Deployed {
        address tokenImpl;
        address processorImpl;
        address trackerImpl;
        ArgusTaxToken token;
        ArgusTaxProcessor processor;
        ArgusDividendTracker tracker;
        address pool;
        uint256 tokenId;
        uint128 liquidity;
    }

    function run() external {
        Params memory p = _readParams();
        _preflight(p);

        vm.startBroadcast();
        Deployed memory d = _launch(p);
        vm.stopBroadcast();

        _report(p, d);
    }

    function _launch(Params memory p) internal returns (Deployed memory d) {
        // 1. Implementations. One set can back every future launch; they are
        //    redeployed only when the contracts themselves change.
        d.tokenImpl = address(new ArgusTaxToken());
        d.processorImpl = address(new ArgusTaxProcessor());
        d.trackerImpl = address(new ArgusDividendTracker());

        // 2. Clone all three BEFORE initializing any, because each needs the
        //    other two's addresses. The Portal must do this atomically in one
        //    transaction: a clone left uninitialized between transactions is
        //    front-runnable by anyone who calls initialize first.
        d.token = ArgusTaxToken(payable(Clones.clone(d.tokenImpl)));
        d.processor = ArgusTaxProcessor(payable(Clones.clone(d.processorImpl)));
        d.tracker = ArgusDividendTracker(payable(Clones.clone(d.trackerImpl)));

        // 3. Initialize, tracker first so the processor points at a live one.
        d.tracker.initialize(address(d.token), address(d.processor), p.cfg.minimumShareBalance);
        d.processor.initialize(address(d.token), address(d.tracker), p.treasury, p.argusFeeBps, p.cfg);

        // The deployer is the LP executor and the NPM moves tokens on its
        // behalf, so both must be untaxed or seeding the pool pays the sell
        // surcharge. Fixed here forever: there is deliberately no setter.
        address[] memory extraExempt = new address[](2);
        extraExempt[0] = p.deployer;
        extraExempt[1] = NPM;

        d.token
            .initialize(
                InitParams({
                    name: p.name,
                    symbol: p.symbol,
                    logoURI: "",
                    totalSupply: p.supply,
                    supplyRecipient: p.deployer,
                    owner: p.cfg.creatorWallet,
                    // An EOA, not `ArgusPortal`. This path does not use the Portal;
                    // see the header. `ArgusTaxToken.initialize` exempts whatever
                    // is passed here, so this is one of the two routes by which
                    // the deployer ends up permanently untaxed.
                    portal: p.deployer,
                    taxProcessor: address(d.processor),
                    dividendTracker: address(d.tracker),
                    extraExempt: extraExempt,
                    config: p.cfg
                })
            );

        // 4. Pool, created and priced BEFORE graduation so the pre-graduation
        //    block has a real address to enforce against.
        d.pool = IUniswapV3Factory(V3_FACTORY).getPool(address(d.token), ArgusUnits.USDC, FEE_1PCT);
        if (d.pool == address(0)) {
            d.pool = IUniswapV3Factory(V3_FACTORY).createPool(address(d.token), ArgusUnits.USDC, FEE_1PCT);
        }
        IUniswapV3Pool(d.pool).initialize(_sqrtPriceX96For(address(d.token), p.seedTokens18, p.seedUsdc6));

        d.token.setMainPool(d.pool);
        d.token.graduate();

        // 5. Seed the full-range position.
        //
        // Skipped by default on Arc, and that is a property of the CHAIN rather
        // than of this script. The NPM mint pulls USDC with `transferFrom`,
        // which consults a blocklist precompile at 0x1800...0001 whose on-chain
        // code is the single byte 0xef. The node implements it natively; revm
        // cannot execute it, so `forge script` aborts its local run with
        // OpcodeNotFound before anything is broadcast. A failed local run means
        // forge never collects the transaction list, so --skip-simulation does
        // not help either: there is nothing left to skip to.
        //
        // The mint is therefore sent separately, straight at the node, where the
        // precompile is real. Everything above simulates cleanly because none of
        // it moves USDC. Set ARK_SKIP_LP_MINT=false on a chain without this
        // quirk to get the single-transaction deploy back.
        if (p.skipLpMint) {
            _approveForMint(address(d.token), p.seedTokens18, p.seedUsdc6);
        } else {
            (d.tokenId, d.liquidity) =
                _mintFullRange(address(d.token), p.seedTokens18, p.seedUsdc6, p.deployer);
        }
    }

    /// @dev The approvals the deferred mint needs, done here so the follow-up is
    ///      one `cast send` with no setup in front of it.
    function _approveForMint(address token, uint256 tokenDesired18, uint256 usdcDesired6) internal {
        IERC20(ArgusUnits.USDC).approve(NPM, usdcDesired6);
        IERC20(token).approve(NPM, tokenDesired18);
    }

    /// @dev `len` random uppercase letters, for a throwaway token's name and
    ///      ticker.
    ///
    ///      NOT cryptographic randomness, and it does not need to be: the only
    ///      job is "do not collide with, or impersonate, a real ticker". Worth
    ///      knowing why the usual source is absent though - Arc's PREVRANDAO is
    ///      ALWAYS 0 (see README, EVM differences), so `block.prevrandao` would
    ///      silently produce the same label on every run. Seeded instead from
    ///      timestamp, deployer, block number and chain id.
    ///
    ///      Deterministic within one block, which is why the two call sites pass
    ///      different salts: without them the name and the ticker would come out
    ///      identical.
    function _randomLabel(uint256 salt, uint256 len) internal view returns (string memory) {
        bytes32 seed =
            keccak256(abi.encodePacked(block.timestamp, msg.sender, block.number, block.chainid, salt));
        bytes memory out = new bytes(len);
        for (uint256 i = 0; i < len; i++) {
            out[i] = bytes1(uint8(65 + (uint8(seed[i % 32]) % 26))); // 'A'..'Z'
        }
        return string(out);
    }

    /*//////////////////////////////////////////////////////////////
                                PREFLIGHT
    //////////////////////////////////////////////////////////////*/

    /// @dev Everything that can be checked without spending gas, checked before
    ///      spending any. Each of these has a cheap failure here and an
    ///      expensive one halfway through a broadcast.
    function _preflight(Params memory p) internal view {
        require(block.chainid == ARC_CHAIN_ID, "wrong chain: expected Arc 5042");
        require(V3_FACTORY.code.length > 0, "no v3 factory at the pinned address");
        require(NPM.code.length > 0, "no position manager at the pinned address");
        require(ArgusUnits.USDC.code.length > 0, "no USDC view at 0x3600");

        require(
            IUniswapV3Factory(V3_FACTORY).feeAmountTickSpacing(FEE_1PCT) == 200,
            "1% tier is not spacing 200: wrong factory?"
        );

        require(
            uint256(p.cfg.creatorBps) + p.cfg.burnBps + p.cfg.dividendBps == ArgusConstants.BPS,
            "allocation must sum to 10000"
        );
        require(p.seedTokens18 > 0 && p.seedTokens18 <= p.supply, "seed tokens exceed supply");
        require(p.seedUsdc6 > 0, "seed USDC is zero");

        // The seed is spent through the 6dp ERC-20 view, so it must be
        // representable there or the mint silently seeds less than intended.
        uint256 seedNative18 = ArgusUnits.toNative18(p.seedUsdc6);
        require(ArgusUnits.isRepresentable(seedNative18), "seed USDC is not 1e12-clean");

        // Gas plus the seed. 1e18 wei == 1 USDC here, so this reads in dollars.
        uint256 needed = seedNative18 + 1e18; // seed + ~1 USDC of headroom for gas
        require(p.deployer.balance >= needed, "deployer underfunded for seed + gas");
    }

    /*//////////////////////////////////////////////////////////////
                                 HELPERS
    //////////////////////////////////////////////////////////////*/

    /// @dev Price from a pair of RAW amounts rather than a "price", so the 1e12
    ///      decimal asymmetry cannot be got backwards. Uniswap's price is a ratio
    ///      of raw amounts and knows nothing about decimals, so an 18dp token
    ///      quoted against 6dp USDC sits a factor of 1e12 from where a human
    ///      would put it.
    ///
    ///      `mulDiv`, not `amount1 << 192`, and this is not defensive: a seed of
    ///      200M tokens makes `amount1 * 2**192` about 1.3e84, well past uint256,
    ///      and Solidity's `<<` TRUNCATES SILENTLY rather than reverting. The
    ///      naive form was here first and it initialized the rehearsal pool at
    ///      1.5e7 times the intended price. On mainnet that is a permanent
    ///      mispricing, unwound by arbitrage draining the position rather than
    ///      by a redeploy. mulDiv carries the 512-bit intermediate; the range
    ///      check catches anything left.
    function _sqrtPriceX96For(address token, uint256 tokenAmount18, uint256 usdcAmount6)
        internal
        pure
        returns (uint160)
    {
        require(tokenAmount18 > 0 && usdcAmount6 > 0, "zero price");
        bool usdc0 = uint160(ArgusUnits.USDC) < uint160(token);
        (uint256 amount0, uint256 amount1) =
            usdc0 ? (usdcAmount6, tokenAmount18) : (tokenAmount18, usdcAmount6);

        uint256 sqrtPriceX96 = Math.sqrt(Math.mulDiv(amount1, 1 << 192, amount0));
        require(
            sqrtPriceX96 >= TickMath.MIN_SQRT_RATIO && sqrtPriceX96 < TickMath.MAX_SQRT_RATIO,
            "price out of v3 range"
        );
        return uint160(sqrtPriceX96);
    }

    /// @dev Slippage floor on the seed, in basis points of each desired amount.
    ///      At the intended price a full-range mint of both sides takes
    ///      essentially all of both, so 99% is loose enough for the rounding and
    ///      tight enough that a moved price cannot pass.
    uint256 internal constant SEED_MIN_BPS = 9_900;

    function _mintFullRange(address token, uint256 tokenDesired18, uint256 usdcDesired6, address provider)
        internal
        returns (uint256 tokenId, uint128 liquidity)
    {
        bool usdc0 = uint160(ArgusUnits.USDC) < uint160(token);
        (address token0, address token1) = usdc0 ? (ArgusUnits.USDC, token) : (token, ArgusUnits.USDC);
        (uint256 desired0, uint256 desired1) =
            usdc0 ? (usdcDesired6, tokenDesired18) : (tokenDesired18, usdcDesired6);

        // THE POOL'S PRICE IS RE-READ HERE, IMMEDIATELY BEFORE THE MINT, AND THE
        // MINT ABORTS IF IT MOVED. Audit finding H-1, 2026-09-03.
        //
        // Between `initialize` and this call the pool is initialized and EMPTY,
        // and an empty v3 pool can be repriced by anyone for the cost of gas:
        // `SwapMath.computeSwapStep` with `liquidity == 0` returns zero for every
        // amount while still walking `sqrtPriceX96` to the limit, so the input is
        // never consumed and the loop runs to whatever tick the caller named.
        // Proven, not reasoned: one wei of exact input walks a zero-liquidity
        // pool from tick 0 to tick 886,000 and pays nothing.
        //
        // Minting into a pool someone else has repriced deposits the seed at
        // their price. Measured on this script's own path: an honest seed of
        // $100 and 200,000,000 tokens became $0 and 199,999,982 tokens after the
        // price was walked to tick 886,000, and the attacker took 99.99% of the
        // seed - 20% of total supply - for $0.0001.
        //
        // `amount0Min`/`amount1Min` were BOTH ZERO, which is what let that
        // through silently. They are now real, and the price check above them is
        // the primary guard: the amounts alone would still admit a small
        // adverse move, and equality of the sqrt price is exactly checkable
        // because nothing may legitimately have traded yet.
        uint160 intended = _sqrtPriceX96For(token, tokenDesired18, usdcDesired6);
        address pool = IUniswapV3Factory(V3_FACTORY).getPool(token0, token1, FEE_1PCT);
        (uint160 current,,,,,,) = IUniswapV3Pool(pool).slot0();
        require(
            current == intended,
            "H-1: pool price moved between initialize and mint - someone repriced the empty pool; abort and investigate"
        );

        IERC20(token0).approve(NPM, desired0);
        IERC20(token1).approve(NPM, desired1);

        (tokenId, liquidity,,) = INonfungiblePositionManager(NPM)
            .mint(
                INonfungiblePositionManager.MintParams({
                    token0: token0,
                    token1: token1,
                    fee: FEE_1PCT,
                    tickLower: MIN_FULL_TICK,
                    tickUpper: MAX_FULL_TICK,
                    amount0Desired: desired0,
                    amount1Desired: desired1,
                    amount0Min: (desired0 * SEED_MIN_BPS) / 10_000,
                    amount1Min: (desired1 * SEED_MIN_BPS) / 10_000,
                    recipient: provider,
                    deadline: block.timestamp + 600
                })
            );
    }

    function _report(Params memory p, Deployed memory d) internal view {
        console2.log("");
        console2.log("=== The Argus: launch complete ===");
        console2.log("chain            ", block.chainid);
        console2.log("name / symbol    ", p.name, p.symbol);
        console2.log("token            ", address(d.token));
        console2.log("processor        ", address(d.processor));
        console2.log("tracker          ", address(d.tracker));
        console2.log("pool (1%)        ", d.pool);
        console2.log("LP tokenId       ", d.tokenId);
        console2.log("LP liquidity     ", uint256(d.liquidity));
        console2.log("buy / sell bps   ", p.cfg.buyTaxBps, p.cfg.sellTaxBps);
        console2.log("creator/burn/div ", p.cfg.creatorBps, p.cfg.burnBps, p.cfg.dividendBps);
        console2.log("seed tokens (18dp)", p.seedTokens18);
        console2.log("seed USDC   (6dp) ", p.seedUsdc6);
        if (p.skipLpMint) {
            bool usdc0 = uint160(ArgusUnits.USDC) < uint160(address(d.token));
            console2.log("");
            console2.log("LP NOT MINTED YET. Approvals are already in place; send the mint at the");
            console2.log("node, where the USDC precompile is real.");
            console2.log("  token0         ", usdc0 ? ArgusUnits.USDC : address(d.token));
            console2.log("  token1         ", usdc0 ? address(d.token) : ArgusUnits.USDC);
            console2.log("  amount0Desired ", usdc0 ? p.seedUsdc6 : p.seedTokens18);
            console2.log("  amount1Desired ", usdc0 ? p.seedTokens18 : p.seedUsdc6);
            console2.log("  tickLower      ", int256(MIN_FULL_TICK));
            console2.log("  tickUpper      ", int256(MAX_FULL_TICK));
            console2.log("  recipient      ", p.deployer);
            // NON-ZERO, and the reason is the whole of audit finding H-1. The
            // deferred mint is the exposed window: from now until it lands, the
            // pool is initialized and EMPTY, and an empty v3 pool can be
            // repriced to any tick by anyone for the cost of gas. Minting into a
            // repriced pool with amount0Min/amount1Min of zero deposits the seed
            // at the attacker's price and hands them essentially all of it -
            // measured at 99.99% of a 200,000,000-token seed for $0.0001.
            //
            // The script guards its own mint by re-reading slot0 and aborting.
            // It cannot guard a `cast send` it does not make, so it prints the
            // floors instead. Send them.
            console2.log("  amount0Min     ", ((usdc0 ? p.seedUsdc6 : p.seedTokens18) * SEED_MIN_BPS) / 10_000);
            console2.log("  amount1Min     ", ((usdc0 ? p.seedTokens18 : p.seedUsdc6) * SEED_MIN_BPS) / 10_000);
            console2.log("");
            console2.log("BEFORE SENDING IT, re-read the pool's slot0 and check sqrtPriceX96 is");
            console2.log("still this. The pool is empty until the mint lands, and an empty v3 pool");
            console2.log("can be repriced to any tick by anyone for the cost of gas. If it moved,");
            console2.log("DO NOT MINT: the seed would be deposited at somebody else's price.");
            console2.log("  pool           ", d.pool);
            console2.log("  expected sqrtPriceX96");
            console2.log("                 ", uint256(_sqrtPriceX96For(address(d.token), p.seedTokens18, p.seedUsdc6)));
            console2.log("");
            console2.log("This window is why the Portal exists. ArgusPortal.launch() creates,");
            console2.log("prices, seeds and asserts the pool inside ONE transaction, so there is");
            console2.log("no gap to reprice. Prefer it.");
        }
        console2.log("");
        console2.log("THE LP POSITION IS HELD BY THE DEPLOYER and is withdrawable at any time.");
        console2.log("There is no locker on this path. The deployer is also permanently exempt");
        console2.log("from both taxes, and `portal` on the token is the deployer's EOA. All");
        console2.log("three are readable on chain; disclose them or do not use this script.");
        console2.log("");
        console2.log("For a locked launch, deploy the launchpad instead:");
        console2.log("  forge script script/DeployArgusInfra.s.sol --rpc-url $ARC_RPC_URL --broadcast");
        console2.log("then launch through ArgusPortal.launch(), which mints the position straight");
        console2.log("into an ArgusFeeLocker clone with no withdraw, no rescue and no sweep.");
    }
}
