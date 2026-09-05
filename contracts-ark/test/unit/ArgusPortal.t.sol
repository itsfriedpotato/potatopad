// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {ArgusFeeLocker} from "../../src/ArgusFeeLocker.sol";
import {ArgusPortal, LaunchParams, TokenMeta} from "../../src/ArgusPortal.sol";
import {ArgusTaxProcessor} from "../../src/ArgusTaxProcessor.sol";
import {ArgusTaxToken, InitParams} from "../../src/ArgusTaxToken.sol";
import {INonfungiblePositionManager, IUniswapV3Factory} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {ArgusConstants, ArgusErrors, TaxConfig} from "../../src/types/ArgusTypes.sol";

interface IUniswapV3SwapCallback {
    function uniswapV3SwapCallback(int256, int256, bytes calldata) external;
}

/*//////////////////////////////////////////////////////////////////////////
                            ARC EMULATION

    The quote asset is not a normal ERC-20 and cannot be mocked as one.
//////////////////////////////////////////////////////////////////////////*/

/// @notice Arc's USDC view at `0x3600...0000`, etched over the real address.
///
/// @dev NOT a token with its own ledger. On Arc the ERC-20 view and the native
///      balance are ONE balance at two decimal scales, so `balanceOf` reads
///      `address(x).balance / 1e12` and `transfer` moves native. Modelling it as
///      a separate ledger would let a test pass while the contract under test
///      spent quote it did not have - which is the exact failure the Portal's
///      dust and refund arithmetic exists to prevent.
///
///      `vm.deal` from inside etched code needs {Vm-allowCheatcodes}; see
///      {ArcPrecompiles-install}, which does the same thing one layer down.
contract MockNativeUsdc {
    VmDeal private constant VM = VmDeal(address(uint160(uint256(keccak256("hevm cheat code")))));

    error InsufficientBalance(address from, uint256 have, uint256 want);

    function balanceOf(address account) external view returns (uint256) {
        return account.balance / ArgusUnits.SCALE;
    }

    function transfer(address to, uint256 amountUsdc6) external returns (bool) {
        uint256 amountNative18 = amountUsdc6 * ArgusUnits.SCALE;
        uint256 have = msg.sender.balance;
        if (have < amountNative18) revert InsufficientBalance(msg.sender, have, amountNative18);
        // Debit first, then re-read, or a self-transfer mints from nothing.
        VM.deal(msg.sender, have - amountNative18);
        VM.deal(to, to.balance + amountNative18);
        return true;
    }

    function totalSupply() external pure returns (uint256) {
        return type(uint128).max;
    }
}

interface VmDeal {
    function deal(address, uint256) external;
}

/*//////////////////////////////////////////////////////////////////////////
                            UNISWAP DOUBLES
//////////////////////////////////////////////////////////////////////////*/

/// @notice A v3 pool faithful in the four ways the Portal depends on.
///
/// @dev 1. `slot0().tick` is DERIVED from `sqrtPriceX96` every read, never
///         stored. A settable tick that can disagree with the price would let
///         `bond()` pass while reading the wrong field.
///      2. It runs real constant-liquidity swap maths and honours
///         `sqrtPriceLimitX96`, so a dev buy that hits the bond tick really does
///         come back partially filled and really does leave a refund.
///      3. It holds one position with a range, and liquidity is only effective
///         when the swap direction moves the price INTO that range. That is what
///         makes the reversed ordering behave like the real thing: the position
///         opens exactly AT `tickUpper` there, so it is out of range until the
///         first buy crosses the boundary.
///      4. It re-reads its own balance after the callback and reverts unless it
///         grew by the full input.
contract MockPool {
    uint256 private constant Q96 = 1 << 96;

    address public immutable token0;
    address public immutable token1;
    uint24 public constant fee = 10_000;
    int24 public constant tickSpacing = 200;

    uint160 public sqrtPriceX96;
    int24 public posLower;
    int24 public posUpper;
    uint128 public posLiquidity;
    bool private _locked;

    constructor(address t0, address t1) {
        token0 = t0;
        token1 = t1;
    }

    function initialize(uint160 sqrtPriceX96_) external {
        require(sqrtPriceX96 == 0, "AI");
        sqrtPriceX96 = sqrtPriceX96_;
    }

    /// @dev Stands in for `pool.mint`, driven by {MockNPM}.
    function addPosition(int24 lower, int24 upper, uint128 liquidityDelta) external {
        posLower = lower;
        posUpper = upper;
        posLiquidity += liquidityDelta;
    }

    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {
        int24 tick = sqrtPriceX96 == 0 ? int24(0) : TickMath.getTickAtSqrtRatio(sqrtPriceX96);
        return (sqrtPriceX96, tick, 0, 0, 0, 0, !_locked);
    }

    function liquidity() external view returns (uint128) {
        return _effectiveLiquidity(false);
    }

    /// @dev Only for driving the price in bond tests. Deliberately the ONLY
    ///      setter, and it sets the price rather than the tick.
    function setSqrtPriceX96(uint160 v) external {
        sqrtPriceX96 = v;
    }

    function swap(
        address recipient,
        bool zeroForOne,
        int256 amountSpecified,
        uint160 limit,
        bytes calldata data
    ) external returns (int256 amount0, int256 amount1) {
        require(!_locked, "LOK");
        require(amountSpecified > 0, "exactIn only");
        _locked = true;

        (uint256 amountIn, uint256 amountOut) = _execute(zeroForOne, uint256(amountSpecified), limit);

        (amount0, amount1) =
            zeroForOne ? (int256(amountIn), -int256(amountOut)) : (-int256(amountOut), int256(amountIn));

        // Pay out first, then demand payment in the callback: the real ordering.
        // The mock only ever sells the launched token, which is the only
        // direction the Portal swaps in.
        require((zeroForOne ? token1 : token0) != ArgusUnits.USDC, "mock only sells the token");
        IERC20(zeroForOne ? token1 : token0).transfer(recipient, amountOut);

        uint256 before = _held(zeroForOne ? token0 : token1);
        IUniswapV3SwapCallback(msg.sender).uniswapV3SwapCallback(amount0, amount1, data);
        require(_held(zeroForOne ? token0 : token1) >= before + amountIn, "IIA");

        _locked = false;
    }

    /// @dev Uniswap's exact-input maths for one constant-liquidity range, with
    ///      the price limit honoured: hitting it clamps the swap and the unspent
    ///      input goes back to the caller, which is what the Portal's refund
    ///      arithmetic is written against.
    function _execute(bool zeroForOne, uint256 requested, uint160 limit)
        private
        returns (uint256 amountIn, uint256 amountOut)
    {
        uint128 liq = _effectiveLiquidity(zeroForOne);
        require(liq != 0, "no liquidity");

        uint160 sqrtP = sqrtPriceX96;
        uint256 netIn = (requested * (1e6 - fee)) / 1e6;
        uint160 sqrtQ;

        if (zeroForOne) {
            uint256 numerator1 = uint256(liq) << 96;
            sqrtQ = uint160(Math.mulDiv(numerator1, sqrtP, numerator1 + netIn * sqrtP));
            if (sqrtQ < limit) {
                sqrtQ = limit;
                netIn = Math.mulDiv(numerator1, sqrtP - sqrtQ, sqrtP) / sqrtQ;
            }
            amountOut = Math.mulDiv(liq, sqrtP - sqrtQ, Q96);
        } else {
            sqrtQ = sqrtP + uint160(Math.mulDiv(netIn, Q96, liq));
            if (sqrtQ > limit) {
                sqrtQ = limit;
                netIn = Math.mulDiv(liq, sqrtQ - sqrtP, Q96);
            }
            amountOut = Math.mulDiv(uint256(liq) << 96, sqrtQ - sqrtP, sqrtQ) / sqrtP;
        }

        // Gross the (possibly clamped) net input back up through the fee, and
        // never charge more than was asked for.
        amountIn = Math.mulDiv(netIn, 1e6, 1e6 - fee);
        if (amountIn > requested) amountIn = requested;
        sqrtPriceX96 = sqrtQ;
    }

    /// @dev The position only counts when the swap is moving the price into its
    ///      range. `zeroForOne` pushes the price down, so it enters from the
    ///      upper bound; the other direction enters from the lower.
    function _effectiveLiquidity(bool zeroForOne) private view returns (uint128) {
        uint160 lo = TickMath.getSqrtRatioAtTick(posLower);
        uint160 hi = TickMath.getSqrtRatioAtTick(posUpper);
        uint160 p = sqrtPriceX96;
        if (posLiquidity == 0) return 0;
        if (zeroForOne) return (p > lo && p <= hi) ? posLiquidity : 0;
        return (p >= lo && p < hi) ? posLiquidity : 0;
    }

    function _held(address t) private view returns (uint256) {
        return
            t == ArgusUnits.USDC ? address(this).balance / ArgusUnits.SCALE : IERC20(t).balanceOf(address(this));
    }

    receive() external payable {}
}

contract MockFactory {
    mapping(bytes32 => address) private _pools;

    /// @dev When set, the NEXT pool created comes out already initialized at this
    ///      price. Models a griefer who created and priced the pool first.
    uint160 public preInitPrice;

    function setPreInitPrice(uint160 v) external {
        preInitPrice = v;
    }

    function feeAmountTickSpacing(uint24 fee_) external pure returns (int24) {
        return fee_ == 10_000 ? int24(200) : int24(0);
    }

    function getPool(address a, address b, uint24 fee_) public view returns (address) {
        return _pools[_key(a, b, fee_)];
    }

    function createPool(address a, address b, uint24 fee_) external returns (address pool) {
        require(getPool(a, b, fee_) == address(0), "exists");
        (address t0, address t1) = a < b ? (a, b) : (b, a);
        pool = address(new MockPool(t0, t1));
        _pools[_key(a, b, fee_)] = pool;
        if (preInitPrice != 0) {
            MockPool(payable(pool)).initialize(preInitPrice);
            preInitPrice = 0;
        }
    }

    function _key(address a, address b, uint24 fee_) private pure returns (bytes32) {
        (address t0, address t1) = a < b ? (a, b) : (b, a);
        return keccak256(abi.encode(t0, t1, fee_));
    }
}

/// @notice The position manager, with Uniswap's real liquidity maths.
///
/// @dev The branch structure is the point, not the arithmetic. `LiquidityAmounts`
///      picks its branch on the SQRT PRICE (`<=` against the lower bound) and the
///      pool picks its branch on the TICK (`<` against each bound). Single-sided
///      minting depends on those two agreeing at exact equality, which only holds
///      when the pool was initialized at precisely `getSqrtRatioAtTick(bound)`. A
///      mock that returned `(desired, 0)` would prove nothing at all.
contract MockNPM {
    uint256 private constant Q96 = 1 << 96;

    MockFactory public immutable factory;
    uint256 public nextId = 1;

    struct Position {
        address owner;
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint128 liquidity;
    }

    mapping(uint256 => Position) public pos;

    constructor(MockFactory factory_) {
        factory = factory_;
    }

    function ownerOf(uint256 tokenId) external view returns (address) {
        address o = pos[tokenId].owner;
        require(o != address(0), "no token");
        return o;
    }

    function positions(uint256 tokenId)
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
        )
    {
        Position storage q = pos[tokenId];
        return (0, address(0), q.token0, q.token1, q.fee, q.tickLower, q.tickUpper, q.liquidity, 0, 0, 0, 0);
    }

    function mint(INonfungiblePositionManager.MintParams calldata p)
        external
        payable
        returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)
    {
        MockPool pool = MockPool(payable(factory.getPool(p.token0, p.token1, p.fee)));
        require(address(pool) != address(0), "no pool");

        uint160 sp = pool.sqrtPriceX96();
        uint160 sa = TickMath.getSqrtRatioAtTick(p.tickLower);
        uint160 sb = TickMath.getSqrtRatioAtTick(p.tickUpper);

        if (sp <= sa) {
            liquidity = _liquidityForAmount0(sa, sb, p.amount0Desired);
        } else if (sp < sb) {
            uint128 l0 = _liquidityForAmount0(sp, sb, p.amount0Desired);
            uint128 l1 = _liquidityForAmount1(sa, sp, p.amount1Desired);
            liquidity = l0 < l1 ? l0 : l1;
        } else {
            liquidity = _liquidityForAmount1(sa, sb, p.amount1Desired);
        }
        require(liquidity != 0, "zero liquidity");

        (, int24 tick,,,,,) = pool.slot0();
        if (tick < p.tickLower) {
            amount0 = _amount0Delta(sa, sb, liquidity);
        } else if (tick < p.tickUpper) {
            amount0 = _amount0Delta(sp, sb, liquidity);
            amount1 = _amount1Delta(sa, sp, liquidity);
        } else {
            amount1 = _amount1Delta(sa, sb, liquidity);
        }

        if (amount0 != 0) IERC20(p.token0).transferFrom(msg.sender, address(pool), amount0);
        if (amount1 != 0) IERC20(p.token1).transferFrom(msg.sender, address(pool), amount1);
        pool.addPosition(p.tickLower, p.tickUpper, liquidity);

        tokenId = nextId++;
        pos[tokenId] = Position({
            owner: p.recipient,
            token0: p.token0,
            token1: p.token1,
            fee: p.fee,
            tickLower: p.tickLower,
            tickUpper: p.tickUpper,
            liquidity: liquidity
        });
    }

    function _liquidityForAmount0(uint160 sa, uint160 sb, uint256 amount0) private pure returns (uint128) {
        (sa, sb) = sa > sb ? (sb, sa) : (sa, sb);
        uint256 intermediate = Math.mulDiv(sa, sb, Q96);
        uint256 l = Math.mulDiv(amount0, intermediate, sb - sa);
        require(l <= type(uint128).max, "L overflow");
        return uint128(l);
    }

    function _liquidityForAmount1(uint160 sa, uint160 sb, uint256 amount1) private pure returns (uint128) {
        (sa, sb) = sa > sb ? (sb, sa) : (sa, sb);
        uint256 l = Math.mulDiv(amount1, Q96, sb - sa);
        require(l <= type(uint128).max, "L overflow");
        return uint128(l);
    }

    function _amount0Delta(uint160 sa, uint160 sb, uint128 l) private pure returns (uint256) {
        (sa, sb) = sa > sb ? (sb, sa) : (sa, sb);
        return Math.mulDiv(uint256(l) << 96, sb - sa, sb) / sa;
    }

    function _amount1Delta(uint160 sa, uint160 sb, uint128 l) private pure returns (uint256) {
        (sa, sb) = sa > sb ? (sb, sa) : (sa, sb);
        return Math.mulDiv(l, sb - sa, Q96);
    }
}

/*//////////////////////////////////////////////////////////////////////////
                                 TESTS
//////////////////////////////////////////////////////////////////////////*/

contract ArgusPortalTest is Test {
    /// @dev Redeclared locally: `expectEmit` needs an event in this file's scope.
    event Bonded(address indexed token, address indexed pool, uint256 positionId);

    uint256 private constant SUPPLY = 1_000_000_000e18;
    uint256 private constant START_FDV = 2_500e6; // $2,500
    uint256 private constant BOND_FDV = 69_000e6; // $69,000

    address private constant CREATOR = address(0xC0FFEE);
    address private constant TREASURY = address(0x7EA5);

    ArgusPortal private portal;
    MockFactory private factory;
    MockNPM private npm;

    address private tokenImpl;
    address private processorImpl;
    address private trackerImpl;
    address private lockerImpl;

    function setUp() public {
        // Arc's quote asset, at its real address. Everything downstream - the
        // pool's pair check, the token's `setMainPool`, the locker's bind - keys
        // off this exact address.
        vm.etch(ArgusUnits.USDC, address(new MockNativeUsdc()).code);
        vm.allowCheatcodes(ArgusUnits.USDC);
        vm.label(ArgusUnits.USDC, "ArcUSDC");

        tokenImpl = address(new ArgusTaxToken());
        processorImpl = address(new ArgusTaxProcessor());
        trackerImpl = address(new ArgusDividendTracker());
        lockerImpl = address(new ArgusFeeLocker());

        factory = new MockFactory();
        npm = new MockNPM(factory);

        portal = new ArgusPortal(
            IUniswapV3Factory(address(factory)),
            INonfungiblePositionManager(address(npm)),
            tokenImpl,
            processorImpl,
            trackerImpl,
            lockerImpl,
            TREASURY,
            100, // 1% of the tax stream
            5_000, // half the LP fees
            200 // dev buy capped at 2% of supply
        );
    }

    // ------------------------------------------------------------- helpers --

    function _cfg(uint16 dividendBps) private pure returns (TaxConfig memory) {
        return TaxConfig({
            buyTaxBps: 500,
            sellTaxBps: 500,
            creatorBps: dividendBps == 0 ? 6_000 : 3_000,
            burnBps: dividendBps == 0 ? 4_000 : 2_000,
            dividendBps: dividendBps,
            creatorWallet: CREATOR,
            taxDuration: 0,
            minimumShareBalance: 0
        });
    }

    function _params(uint16 dividendBps) private pure returns (LaunchParams memory) {
        return LaunchParams({
            name: "Argus Test",
            symbol: "ARKT",
            totalSupply: SUPPLY,
            startFdvUsdc6: START_FDV,
            bondFdvUsdc6: BOND_FDV,
            tax: _cfg(dividendBps)
        });
    }

    function _meta() private pure returns (TokenMeta memory) {
        return TokenMeta({
            imageURI: "ipfs://image", website: "https://ark.example", twitter: "@ark", telegram: "t.me/ark"
        });
    }

    /// @dev The whole point of the ordering tests. `0x3600...0000` sits about 21%
    ///      up the address space, so most tokens sort above it and a few below;
    ///      grind the caller's salt until the launch lands on the side we want.
    function _saltFor(bool wantTokenIsToken0) private view returns (bytes32) {
        return _saltForOn(portal, wantTokenIsToken0);
    }

    function _saltForOn(ArgusPortal p, bool wantTokenIsToken0) private view returns (bytes32) {
        for (uint256 i; i < 4_000; ++i) {
            bytes32 s = bytes32(i);
            address predicted = p.predictToken(CREATOR, s);
            if ((uint160(predicted) < uint160(ArgusUnits.USDC)) == wantTokenIsToken0) return s;
        }
        revert("no salt found for that ordering");
    }

    /// @dev A Portal with the dev-buy cap opened all the way up, which is the
    ///      only way to reach a dev buy large enough to hit the bond tick and so
    ///      the only way to exercise a PARTIAL fill. At the 2% cap the cap always
    ///      trips first, and the refund branch would never run under test.
    function _uncappedPortal() private returns (ArgusPortal) {
        return new ArgusPortal(
            IUniswapV3Factory(address(factory)),
            INonfungiblePositionManager(address(npm)),
            tokenImpl,
            processorImpl,
            trackerImpl,
            lockerImpl,
            TREASURY,
            100,
            5_000,
            ArgusConstants.BPS
        );
    }

    function _launch(bool tokenIsToken0, uint16 dividendBps, uint256 devBuyNative18)
        private
        returns (address token)
    {
        bytes32 salt = _saltFor(tokenIsToken0);
        if (devBuyNative18 != 0) vm.deal(CREATOR, devBuyNative18);
        vm.prank(CREATOR);
        token = portal.launch{value: devBuyNative18}(_params(dividendBps), _meta(), salt);
        assertEq(uint160(token) < uint160(ArgusUnits.USDC), tokenIsToken0, "launched on the wrong side of USDC");
    }

    function _launchOf(address token) private view returns (ArgusPortal.Launch memory l) {
        (
            address creator,
            int24 tickStart,
            int24 tickBond,
            bool tokenIsToken0,
            bool bonded,
            address pool,
            address processor,
            address tracker,
            address locker,
            uint256 positionId
        ) = portal.launches(token);
        l = ArgusPortal.Launch({
            creator: creator,
            tickStart: tickStart,
            tickBond: tickBond,
            tokenIsToken0: tokenIsToken0,
            bonded: bonded,
            pool: pool,
            processor: processor,
            tracker: tracker,
            locker: locker,
            positionId: positionId
        });
    }

    /*//////////////////////////////////////////////////////////////
                     SINGLE-SIDED, BOTH ORDERINGS
    //////////////////////////////////////////////////////////////*/

    function test_Launch_IsSingleSided_TokenIsToken0() public {
        _assertSingleSided(_launch(true, 5_000, 0));
    }

    function test_Launch_IsSingleSided_TokenIsToken1() public {
        _assertSingleSided(_launch(false, 5_000, 0));
    }

    /// @dev The claim is not "the mint succeeded", it is "the pool holds zero
    ///      quote". A launch that consumed quote is a launch the creator paid
    ///      for, and the whole premise is that they did not.
    function _assertSingleSided(address token) private view {
        ArgusPortal.Launch memory l = _launchOf(token);

        assertEq(l.pool.balance, 0, "pool holds quote: the launch was not single-sided");
        assertEq(IERC20(ArgusUnits.USDC).balanceOf(l.pool), 0, "pool holds quote through the ERC-20 view");

        // The supply went into the position, not into the Portal or the creator.
        assertEq(IERC20(token).balanceOf(address(portal)), 0, "portal kept tokens");
        assertEq(IERC20(token).balanceOf(CREATOR), 0, "creator got tokens without a dev buy");
        assertApproxEqRel(IERC20(token).balanceOf(l.pool), SUPPLY, 1e15, "pool is not holding the supply");
    }

    /*//////////////////////////////////////////////////////////////
                        ARTWORK REACHES BOTH READERS
    //////////////////////////////////////////////////////////////*/

    /// @dev The launch carries `imageURI` to two readers with nothing in common,
    ///      and this asserts they agree. The EVENT is the ordered feed our own
    ///      indexer follows. The GETTER is the only thing an explorer or a wallet
    ///      that never heard of Argus can find, because they discover art by
    ///      staticcalling `logo()` on the token.
    ///
    ///      Emitting and storing is therefore not duplication, and this test is
    ///      what stops a later "cleanup" from deleting one of them: drop the
    ///      store and every Argus token renders as a blank monogram everywhere off
    ///      our own site; drop the emit and our indexer has to backfill by
    ///      calling every token it has ever seen.
    ///
    ///      A real 66-byte CIDv1, not the short fixture, so the value crosses
    ///      Solidity's 31-byte short-string boundary in storage AND spans more
    ///      than one word in the log's ABI encoding.
    function test_Launch_ArtworkReachesBothTheEventAndTheGetter() public {
        string memory art = "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
        TokenMeta memory meta =
            TokenMeta({imageURI: art, website: "https://ark.example", twitter: "@ark", telegram: "t.me/ark"});

        bytes32 salt = _saltFor(true);
        vm.recordLogs();
        vm.prank(CREATOR);
        address token = portal.launch(_params(5_000), meta, salt);

        // Reader 1: the getter every third-party indexer probes.
        assertEq(ArgusTaxToken(payable(token)).logo(), art, "logo() does not carry the artwork");

        // Reader 2: the log, decoded exactly as an indexer would.
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 sig =
            keccak256("TokenCreated(address,address,string,string,address,string,string,string,string)");
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(portal) || logs[i].topics[0] != sig) continue;
            found = true;

            assertEq(address(uint160(uint256(logs[i].topics[1]))), token, "event names the wrong token");
            (,,, string memory imageURI,,,) =
                abi.decode(logs[i].data, (string, string, address, string, string, string, string));
            assertEq(imageURI, art, "event does not carry the artwork");
            // The whole claim, in one line.
            assertEq(imageURI, ArgusTaxToken(payable(token)).logo(), "event and getter disagree");
        }
        assertTrue(found, "no TokenCreated event");
    }

    /// @dev The socials stay event-only, deliberately. Nothing on-chain reads
    ///      them and nothing probes for them, so the token does not pay to store
    ///      three strings it cannot use. If someone later adds `website()`, this
    ///      test is the one that should be argued with first.
    function test_Launch_OnlyTheArtworkIsStoredOnTheToken() public {
        address token = _launch(true, 5_000, 0);

        string[3] memory sigs = ["website()", "twitter()", "telegram()"];
        for (uint256 i; i < sigs.length; ++i) {
            (bool ok,) = token.staticcall(abi.encodeWithSignature(sigs[i]));
            assertFalse(ok, sigs[i]);
        }

        assertEq(ArgusTaxToken(payable(token)).logo(), _meta().imageURI);
    }

    /// @dev A creator who supplies no art launches fine, and `logo()` answers
    ///      "none" rather than reverting. A reverting staticcall and an empty
    ///      string are different answers to an indexer, and only one of them is
    ///      honest here.
    function test_Launch_EmptyArtworkIsAllowed() public {
        TokenMeta memory meta = TokenMeta({imageURI: "", website: "", twitter: "", telegram: ""});

        bytes32 salt = _saltFor(true);
        vm.prank(CREATOR);
        address token = portal.launch(_params(5_000), meta, salt);

        assertEq(ArgusTaxToken(payable(token)).logo(), "");
        assertEq(bytes(ArgusTaxToken(payable(token)).logo()).length, 0);
    }

    /// @dev Two launches from one Portal, off one token implementation, must not
    ///      share artwork. The clone trap this whole contract is written against,
    ///      applied to the newest piece of storage.
    function test_Launch_ArtworkIsPerTokenNotPerImplementation() public {
        TokenMeta memory metaA = TokenMeta({imageURI: "ipfs://alpha", website: "", twitter: "", telegram: ""});
        TokenMeta memory metaB = TokenMeta({imageURI: "ipfs://beta", website: "", twitter: "", telegram: ""});

        vm.startPrank(CREATOR);
        address a = portal.launch(_params(5_000), metaA, bytes32(uint256(1)));
        address b = portal.launch(_params(5_000), metaB, bytes32(uint256(2)));
        vm.stopPrank();

        assertEq(ArgusTaxToken(payable(a)).logo(), "ipfs://alpha");
        assertEq(ArgusTaxToken(payable(b)).logo(), "ipfs://beta");
        assertEq(ArgusTaxToken(payable(tokenImpl)).logo(), "", "the implementation itself carries art");
    }

    function test_Launch_PoolOpensExactlyAtTheStartTick_TokenIsToken0() public {
        _assertOpensAtStartTick(_launch(true, 5_000, 0));
    }

    function test_Launch_PoolOpensExactlyAtTheStartTick_TokenIsToken1() public {
        _assertOpensAtStartTick(_launch(false, 5_000, 0));
    }

    /// @dev EXACT equality, not proximity. A price one wei off the tick ratio
    ///      still reports the right tick but makes the position manager demand a
    ///      non-zero quote amount, which is how a "single-sided" launch quietly
    ///      stops being one.
    function _assertOpensAtStartTick(address token) private view {
        ArgusPortal.Launch memory l = _launchOf(token);
        (uint160 sqrtP, int24 tick,,,,,) = MockPool(payable(l.pool)).slot0();
        assertEq(tick, l.tickStart, "pool did not open at the start tick");
        assertEq(sqrtP, TickMath.getSqrtRatioAtTick(l.tickStart), "price is off the tick boundary");
        assertEq(int256(l.tickStart) % 200, int256(0), "start tick is not on the spacing");
    }

    function test_Launch_PricesTheRequestedFdv_BothOrderings() public {
        address a = _launch(true, 5_000, 0);
        (uint256 startA, uint256 bondA) = portal.launchFdv(a);
        // Within one tick spacing, which at spacing 200 is about 2%.
        assertApproxEqRel(startA, START_FDV, 2e16, "token0 start FDV");
        assertApproxEqRel(bondA, BOND_FDV, 2e16, "token0 bond FDV");

        address b = _launch(false, 5_000, 0);
        (uint256 startB, uint256 bondB) = portal.launchFdv(b);
        assertApproxEqRel(startB, START_FDV, 2e16, "token1 start FDV");
        assertApproxEqRel(bondB, BOND_FDV, 2e16, "token1 bond FDV");
    }

    /// @dev The one-sided bug the ordering warning is about: in a reversed pair
    ///      the bond tick has to sit BELOW the start tick, because the same rise
    ///      in dollars is a fall in pool terms. Getting it backwards makes
    ///      `bond()` satisfiable in the launch block.
    function test_Launch_BondTickSitsTheRightSideOfStart_BothOrderings() public {
        ArgusPortal.Launch memory a = _launchOf(_launch(true, 5_000, 0));
        assertTrue(a.tickBond > a.tickStart, "token0: bond tick must be above start");

        ArgusPortal.Launch memory b = _launchOf(_launch(false, 5_000, 0));
        assertTrue(b.tickBond < b.tickStart, "token1: bond tick must be below start");
    }

    /*//////////////////////////////////////////////////////////////
                             THE LP LOCK
    //////////////////////////////////////////////////////////////*/

    function test_Launch_PositionIsMintedStraightToTheLocker_TokenIsToken0() public {
        _assertLockerHoldsThePosition(true);
    }

    function test_Launch_PositionIsMintedStraightToTheLocker_TokenIsToken1() public {
        _assertLockerHoldsThePosition(false);
    }

    /// @dev Run on BOTH orderings for `quoteIsToken0`, which is the one field
    ///      here that a one-sided bug would invert silently. The locker derives
    ///      it in `bindPosition` from the position's own `token0`, and it decides
    ///      which collected leg is split as quote and which is burned as the
    ///      launched token. Inverted, the treasury and the creator are paid in
    ///      launched tokens and the USDC is burned to DEAD - with no revert, no
    ///      event out of place, and no way to undo it on a contract that has no
    ///      admin.
    function _assertLockerHoldsThePosition(bool tokenIsToken0) private {
        address token = _launch(tokenIsToken0, 5_000, 0);
        ArgusPortal.Launch memory l = _launchOf(token);

        assertTrue(l.positionId != 0, "no position");
        assertEq(npm.ownerOf(l.positionId), l.locker, "position is not held by the locker");

        ArgusFeeLocker locker = ArgusFeeLocker(payable(l.locker));
        assertEq(locker.positionId(), l.positionId, "locker did not bind the position");
        assertEq(locker.token(), token, "locker bound the wrong token");
        assertEq(locker.pool(), l.pool, "locker bound the wrong pool");
        assertEq(locker.portal(), address(portal), "locker did not take the Portal");
        assertEq(locker.creator(), CREATOR, "locker did not take the creator");

        // The quote leg is whichever one is NOT the launched token, and the
        // locker has to agree with the pool about which that is.
        assertEq(locker.quoteIsToken0(), !tokenIsToken0, "locker has the fee legs the wrong way round");
        assertEq(
            MockPool(payable(l.pool)).token0(),
            tokenIsToken0 ? token : ArgusUnits.USDC,
            "the pool did not sort the way the launch believed"
        );
    }

    function test_Launch_LockerIsTaxExemptSoFeesArriveWhole() public {
        address token = _launch(true, 5_000, 0);
        ArgusPortal.Launch memory l = _launchOf(token);
        assertTrue(ArgusTaxToken(payable(token)).isExempt(l.locker), "locker is not exempt");
    }

    /*//////////////////////////////////////////////////////////////
                       CLONE-THEN-INITIALIZE ATOMICITY
    //////////////////////////////////////////////////////////////*/

    /// @dev The observable consequence, not "it happened in one transaction". A
    ///      clone left un-initialized on chain is claimable by whoever calls
    ///      `initialize` first, so what has to be true afterwards is that nobody
    ///      can.
    function test_Launch_EveryCloneIsAlreadyInitialized() public {
        address token = _launch(true, 5_000, 0);
        ArgusPortal.Launch memory l = _launchOf(token);

        address[] memory exempt = new address[](0);
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        ArgusTaxToken(payable(token))
            .initialize(
                InitParams({
                    name: "x",
                    symbol: "x",
                    logoURI: "",
                    totalSupply: 1,
                    supplyRecipient: address(this),
                    owner: address(this),
                    portal: address(this),
                    taxProcessor: address(this),
                    dividendTracker: address(this),
                    extraExempt: exempt,
                    config: _cfg(5_000)
                })
            );

        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        ArgusTaxProcessor(payable(l.processor))
            .initialize(address(this), address(this), address(this), 0, _cfg(5_000));

        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        ArgusDividendTracker(payable(l.tracker)).initialize(address(this), address(this), 0);

        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        ArgusFeeLocker(payable(l.locker))
            .initialize(INonfungiblePositionManager(address(npm)), address(this), address(this), 0);
    }

    /// @dev The Portal points every clone at these four addresses forever, so an
    ///      implementation somebody else can claim is worth pinning.
    ///
    ///      TWO OF THE FOUR LOCK THEMSELVES AND TWO DO NOT, and the asymmetry is
    ///      recorded here rather than hidden: {ArgusTaxToken} and {ArgusFeeLocker}
    ///      set `_initialized` in their constructors; {ArgusTaxProcessor} and
    ///      {ArgusDividendTracker} have no constructor at all, so a stranger can
    ///      initialize those two implementations. It is not exploitable through
    ///      the Portal - a clone delegatecalls the implementation's CODE and uses
    ///      its OWN storage, so whatever the implementation holds is never read -
    ///      but it is an inconsistency their owners should close.
    function test_Launch_ImplementationsThatLockThemselvesStayLocked() public {
        address[] memory exempt = new address[](0);
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        ArgusTaxToken(payable(tokenImpl))
            .initialize(
                InitParams({
                    name: "x",
                    symbol: "x",
                    logoURI: "",
                    totalSupply: 1,
                    supplyRecipient: address(this),
                    owner: address(this),
                    portal: address(this),
                    taxProcessor: address(this),
                    dividendTracker: address(this),
                    extraExempt: exempt,
                    config: _cfg(5_000)
                })
            );

        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        ArgusFeeLocker(payable(lockerImpl))
            .initialize(INonfungiblePositionManager(address(npm)), address(this), address(this), 0);
    }

    /// @dev Wired the only way that can be checked from outside: each contract
    ///      names the other two.
    function test_Launch_ThePartsPointAtEachOther() public {
        address token = _launch(true, 5_000, 0);
        ArgusPortal.Launch memory l = _launchOf(token);

        assertEq(ArgusTaxToken(payable(token)).taxProcessor(), l.processor);
        assertEq(ArgusTaxToken(payable(token)).dividendTracker(), l.tracker);
        assertEq(ArgusTaxToken(payable(token)).portal(), address(portal));
        assertEq(ArgusTaxToken(payable(token)).owner(), CREATOR);
        assertEq(ArgusTaxProcessor(payable(l.processor)).token(), token);
        assertEq(ArgusTaxProcessor(payable(l.processor)).dividendTracker(), l.tracker);
        assertEq(ArgusDividendTracker(payable(l.tracker)).token(), token);
        assertEq(ArgusDividendTracker(payable(l.tracker)).taxProcessor(), l.processor);
    }

    /*//////////////////////////////////////////////////////////////
                          THE OPTIONAL TRACKER
    //////////////////////////////////////////////////////////////*/

    function test_Launch_SkipsTheTrackerWhenDividendsAreOff() public {
        address token = _launch(true, 0, 0);
        ArgusPortal.Launch memory l = _launchOf(token);

        assertEq(l.tracker, address(0), "a tracker was deployed for a dividend-free launch");
        assertEq(ArgusTaxToken(payable(token)).dividendTracker(), address(0), "token has a tracker");
        // The processor's `initialize` rejects address(0), so it gets the DEAD
        // sentinel. Unreachable: dividendBps is 0, so its dividend bucket can
        // never be non-zero and the only branch that calls this address is
        // guarded on exactly that.
        assertEq(
            ArgusTaxProcessor(payable(l.processor)).dividendTracker(),
            ArgusConstants.DEAD,
            "processor should hold the sentinel"
        );
        assertEq(ArgusTaxProcessor(payable(l.processor)).dividendBps(), 0);
        (,, uint256 dividendBucket,) = ArgusTaxProcessor(payable(l.processor)).buckets();
        assertEq(dividendBucket, 0);
    }

    function test_Launch_DeploysTheTrackerWhenDividendsAreOn() public {
        ArgusPortal.Launch memory l = _launchOf(_launch(true, 5_000, 0));
        assertTrue(l.tracker != address(0), "no tracker for a dividend launch");
    }

    /// @dev The saving is a whole contract deployment, so it should show up in
    ///      gas rather than only in an address being zero.
    function test_Launch_SkippingTheTrackerIsCheaper() public {
        bytes32 saltWith = _saltFor(true);
        uint256 g0 = gasleft();
        vm.prank(CREATOR);
        portal.launch(_params(5_000), _meta(), saltWith);
        uint256 withTracker = g0 - gasleft();

        bytes32 saltWithout = _saltFor(true);
        g0 = gasleft();
        vm.prank(CREATOR);
        portal.launch(_params(0), _meta(), saltWithout);
        uint256 withoutTracker = g0 - gasleft();

        assertLt(withoutTracker, withTracker, "skipping the tracker saved nothing");
    }

    /*//////////////////////////////////////////////////////////////
                              GRADUATION
    //////////////////////////////////////////////////////////////*/

    /// @dev This lineage has no pre-graduation phase. The pool is live from the
    ///      launch block, so the token must already be graduated when the
    ///      transaction ends - otherwise its own pool block would reject every
    ///      trade and the tax would never run.
    function test_Launch_TokenIsGraduatedAndPointedAtThePool_TokenIsToken0() public {
        _assertGraduatedAtLaunch(true);
    }

    function test_Launch_TokenIsGraduatedAndPointedAtThePool_TokenIsToken1() public {
        _assertGraduatedAtLaunch(false);
    }

    /// @dev Both orderings, because `tokenIsToken0` is cached independently on
    ///      each side - the Portal compares addresses, the token reads
    ///      `pool.token0()` - and every swap-back price bound, delta sign and
    ///      slippage benchmark on the token reads its copy. If the two ever
    ///      disagreed, the token would size and bound every swap-back against an
    ///      inverted price, and only the reversed ordering would show it.
    function _assertGraduatedAtLaunch(bool tokenIsToken0) private {
        address token = _launch(tokenIsToken0, 5_000, 0);
        ArgusPortal.Launch memory l = _launchOf(token);

        assertTrue(ArgusTaxToken(payable(token)).graduated(), "token did not graduate at launch");
        assertEq(ArgusTaxToken(payable(token)).mainPool(), l.pool, "main pool is not the launch pool");
        assertEq(l.tokenIsToken0, tokenIsToken0, "the Portal recorded the wrong ordering");
        assertEq(
            ArgusTaxToken(payable(token)).tokenIsToken0(),
            l.tokenIsToken0,
            "token disagrees with the Portal about the ordering"
        );
    }

    function test_Launch_OnlyThePortalCanSetThePoolOrGraduate() public {
        address token = _launch(true, 5_000, 0);
        vm.prank(address(portal));
        vm.expectRevert(ArgusErrors.PoolAlreadySet.selector);
        ArgusTaxToken(payable(token)).setMainPool(address(0xdead));

        vm.expectRevert(ArgusErrors.OnlyPortal.selector);
        ArgusTaxToken(payable(token)).graduate();
    }

    /*//////////////////////////////////////////////////////////////
                               DEV BUY
    //////////////////////////////////////////////////////////////*/

    function test_DevBuy_DeliversTokensAndRefunds_TokenIsToken0() public {
        _assertDevBuy(true);
    }

    function test_DevBuy_DeliversTokensAndRefunds_TokenIsToken1() public {
        _assertDevBuy(false);
    }

    function _assertDevBuy(bool tokenIsToken0) private {
        uint256 sent = 20e18; // $20, comfortably under the 2%-of-supply cap
        address token = _launch(tokenIsToken0, 5_000, sent);
        ArgusPortal.Launch memory l = _launchOf(token);

        uint256 got = IERC20(token).balanceOf(CREATOR);
        assertTrue(got != 0, "dev buy delivered nothing");
        assertLe(got, (SUPPLY * 200) / 10_000, "dev buy exceeded the cap");

        // Quote conservation: what the creator did not get back is exactly what
        // the pool took, and the pool's balance is a 1e12 multiple because it
        // only ever saw the 6-decimal view.
        uint256 spent = sent - CREATOR.balance;
        assertEq(l.pool.balance, spent, "the pool did not receive what the creator spent");
        assertTrue(ArgusUnits.isRepresentable(spent), "spend is not 1e12-clean");
        assertEq(address(portal).balance, 0, "the Portal kept quote");
        assertEq(IERC20(token).balanceOf(address(portal)), 0, "the Portal kept tokens");

        // The buy moved the price up the curve, never past the bond tick.
        (, int24 tick,,,,,) = MockPool(payable(l.pool)).slot0();
        if (tokenIsToken0) {
            assertGt(tick, l.tickStart, "price did not move");
            assertLe(tick, l.tickBond, "dev buy carried the launch past its own bond tick");
        } else {
            assertLt(tick, l.tickStart, "price did not move");
            assertGe(tick, l.tickBond, "dev buy carried the launch past its own bond tick");
        }
    }

    function test_DevBuy_RevertsAboveTheCap() public {
        // 2% of supply at a $2,500 opening FDV is roughly $50 of quote; $2,000
        // is far past it in both orderings.
        bytes32 salt = _saltFor(true);
        vm.deal(CREATOR, 2_000e18);
        vm.prank(CREATOR);
        vm.expectRevert(ArgusPortal.DevBuyExceedsCap.selector);
        portal.launch{value: 2_000e18}(_params(5_000), _meta(), salt);
    }

    function test_DevBuy_RevertsAboveTheCap_TokenIsToken1() public {
        bytes32 salt = _saltFor(false);
        vm.deal(CREATOR, 2_000e18);
        vm.prank(CREATOR);
        vm.expectRevert(ArgusPortal.DevBuyExceedsCap.selector);
        portal.launch{value: 2_000e18}(_params(5_000), _meta(), salt);
    }

    /// @dev The 6-decimal view cannot represent anything below 1e12, so a dust
    ///      dev buy must refund rather than round to zero and keep the money.
    /// @dev THE REFUND BRANCH. A dev buy big enough to reach the bond tick is
    ///      clamped by the price limit, so the pool takes only part of the input
    ///      and the rest has to come back. Nothing smaller reaches it: the clamp
    ///      sells roughly 80% of supply, so under any sane {ArgusPortal-devBuyMaxBps}
    ///      the cap trips first and this path is unreachable. Hence the second,
    ///      uncapped Portal.
    ///
    ///      It also pins a fact about the design worth knowing: the price limit is
    ///      INCLUSIVE of the bond tick, so a maximal dev buy leaves the launch
    ///      bondable in its own launch transaction. That is the reference pad's
    ///      behaviour too, and it is one more reason the cap earns its place.
    function test_DevBuy_PartialFillRefundsTheUnspentRemainder_TokenIsToken0() public {
        _assertPartialFillRefund(true);
    }

    function test_DevBuy_PartialFillRefundsTheUnspentRemainder_TokenIsToken1() public {
        _assertPartialFillRefund(false);
    }

    function _assertPartialFillRefund(bool tokenIsToken0) private {
        ArgusPortal open = _uncappedPortal();
        bytes32 salt = _saltForOn(open, tokenIsToken0);

        uint256 sent = 20_000e18; // far more than the curve can absorb to the bond tick
        vm.deal(CREATOR, sent);
        vm.prank(CREATOR);
        address token = open.launch{value: sent}(_params(5_000), _meta(), salt);

        (,,,,, address pool,,,,) = open.launches(token);

        uint256 refunded = CREATOR.balance;
        assertGt(refunded, 0, "a clamped dev buy refunded nothing");
        assertEq(sent - refunded, pool.balance, "spend and refund do not account for what was sent");
        assertEq(address(open).balance, 0, "the Portal kept quote");
        assertTrue(ArgusUnits.isRepresentable(sent - refunded), "spend is not 1e12-clean");

        // The clamp landed exactly on the bond tick, in either ordering.
        (, int24 tick,,,,,) = MockPool(payable(pool)).slot0();
        (,, int24 tickBond,,,,,,,) = open.launches(token);
        assertEq(tick, tickBond, "the price limit did not clamp at the bond tick");
        assertTrue(open.bondable(token), "at the bond tick the launch should be bondable");
    }

    function test_DevBuy_SubUnitDustIsRefundedWhole() public {
        bytes32 salt = _saltFor(true);
        vm.deal(CREATOR, 1e11);
        vm.prank(CREATOR);
        address token = portal.launch{value: 1e11}(_params(5_000), _meta(), salt);

        assertEq(CREATOR.balance, 1e11, "dust was not refunded");
        assertEq(IERC20(token).balanceOf(CREATOR), 0, "a sub-unit buy delivered tokens");
        assertEq(address(portal).balance, 0, "the Portal kept the dust");
    }

    function test_DevBuy_UnrequestedIsNoBuyAtAll() public {
        address token = _launch(true, 5_000, 0);
        assertEq(IERC20(token).balanceOf(CREATOR), 0);
        assertEq(address(portal).balance, 0);
    }

    /// @dev A refund the creator cannot receive fails the launch rather than
    ///      quietly becoming a donation to the pad.
    function test_DevBuy_RevertsWhenTheCreatorCannotTakeItsRefund() public {
        NativeRefuser refuser = new NativeRefuser();
        vm.deal(address(refuser), 1e11);
        vm.expectRevert(ArgusPortal.RefundFailed.selector);
        refuser.launch(portal, _params(5_000), _meta(), bytes32(uint256(1)), 1e11);
    }

    function test_Callback_RejectsAnyoneNotMidSwap() public {
        vm.expectRevert(ArgusPortal.UnexpectedCallback.selector);
        portal.uniswapV3SwapCallback(1, 0, "");
    }

    /*//////////////////////////////////////////////////////////////
                                 BOND
    //////////////////////////////////////////////////////////////*/

    function test_Bond_RevertsBeforeTheTickIsCrossed_TokenIsToken0() public {
        address token = _launch(true, 5_000, 0);
        assertFalse(portal.bondable(token));
        vm.expectRevert(ArgusPortal.NotBonded.selector);
        portal.bond(token);
    }

    function test_Bond_RevertsBeforeTheTickIsCrossed_TokenIsToken1() public {
        address token = _launch(false, 5_000, 0);
        assertFalse(portal.bondable(token));
        vm.expectRevert(ArgusPortal.NotBonded.selector);
        portal.bond(token);
    }

    /// @dev Just short of the bond tick still is not bonded. Without this the
    ///      test would pass on an off-by-one comparison in either direction.
    function test_Bond_RevertsOneTickShort_BothOrderings() public {
        address a = _launch(true, 5_000, 0);
        ArgusPortal.Launch memory la = _launchOf(a);
        MockPool(payable(la.pool)).setSqrtPriceX96(TickMath.getSqrtRatioAtTick(la.tickBond - 1));
        assertFalse(portal.bondable(a), "token0 bonded a tick early");

        address b = _launch(false, 5_000, 0);
        ArgusPortal.Launch memory lb = _launchOf(b);
        MockPool(payable(lb.pool)).setSqrtPriceX96(TickMath.getSqrtRatioAtTick(lb.tickBond + 1));
        assertFalse(portal.bondable(b), "token1 bonded a tick early");
    }

    function test_Bond_LatchesAtTheTick_TokenIsToken0() public {
        address token = _launch(true, 5_000, 0);
        ArgusPortal.Launch memory l = _launchOf(token);
        MockPool(payable(l.pool)).setSqrtPriceX96(TickMath.getSqrtRatioAtTick(l.tickBond));
        _assertBonds(token, l);
    }

    function test_Bond_LatchesAtTheTick_TokenIsToken1() public {
        address token = _launch(false, 5_000, 0);
        ArgusPortal.Launch memory l = _launchOf(token);
        MockPool(payable(l.pool)).setSqrtPriceX96(TickMath.getSqrtRatioAtTick(l.tickBond));
        _assertBonds(token, l);
    }

    function _assertBonds(address token, ArgusPortal.Launch memory l) private {
        assertTrue(portal.bondable(token), "not bondable at the bond tick");
        assertEq(portal.curveProgressBps(token), ArgusConstants.BPS, "progress should be complete");

        vm.expectEmit(true, true, false, true, address(portal));
        emit Bonded(token, l.pool, l.positionId);
        portal.bond(token);

        assertTrue(_launchOf(token).bonded, "flag did not latch");
        assertFalse(portal.bondable(token), "still bondable after bonding");

        vm.expectRevert(ArgusPortal.AlreadyBonded.selector);
        portal.bond(token);
    }

    /// @dev Bonding moves nothing. The LP has been locked since the launch block
    ///      and the pool has been tradeable since the same block, so the only
    ///      observable change is a flag.
    function test_Bond_MovesNoFundsAndNoPosition() public {
        address token = _launch(true, 5_000, 0);
        ArgusPortal.Launch memory l = _launchOf(token);
        MockPool(payable(l.pool)).setSqrtPriceX96(TickMath.getSqrtRatioAtTick(l.tickBond));

        uint256 poolTokens = IERC20(token).balanceOf(l.pool);
        uint256 poolQuote = l.pool.balance;
        address holder = npm.ownerOf(l.positionId);

        portal.bond(token);

        assertEq(IERC20(token).balanceOf(l.pool), poolTokens, "bond moved tokens");
        assertEq(l.pool.balance, poolQuote, "bond moved quote");
        assertEq(npm.ownerOf(l.positionId), holder, "bond moved the position");
        assertEq(holder, l.locker, "the position was never in the locker");
    }

    function test_Bond_RevertsForAnUnknownToken() public {
        vm.expectRevert(ArgusPortal.UnknownToken.selector);
        portal.bond(address(0xBEEF));
        assertFalse(portal.bondable(address(0xBEEF)));
    }

    function test_CurveProgress_StartsAtZeroAndRises_BothOrderings() public {
        address a = _launch(true, 5_000, 0);
        ArgusPortal.Launch memory la = _launchOf(a);
        assertEq(portal.curveProgressBps(a), 0, "token0 starts above zero");
        MockPool(payable(la.pool))
            .setSqrtPriceX96(TickMath.getSqrtRatioAtTick((la.tickStart + la.tickBond) / 2));
        uint256 mid = portal.curveProgressBps(a);
        assertGt(mid, 4_000);
        assertLt(mid, 6_000);

        address b = _launch(false, 5_000, 0);
        ArgusPortal.Launch memory lb = _launchOf(b);
        assertEq(portal.curveProgressBps(b), 0, "token1 starts above zero");
        MockPool(payable(lb.pool))
            .setSqrtPriceX96(TickMath.getSqrtRatioAtTick((lb.tickStart + lb.tickBond) / 2));
        uint256 midB = portal.curveProgressBps(b);
        assertGt(midB, 4_000);
        assertLt(midB, 6_000);
    }

    /*//////////////////////////////////////////////////////////////
                          CONFIG AND GRIEFING
    //////////////////////////////////////////////////////////////*/

    function test_Launch_RevertsWhenTheBondFdvIsNotAbove() public {
        LaunchParams memory p = _params(5_000);
        p.bondFdvUsdc6 = p.startFdvUsdc6;
        vm.prank(CREATOR);
        vm.expectRevert(ArgusPortal.InvalidConfig.selector);
        portal.launch(p, _meta(), bytes32(0));
    }

    /// @dev Two valuations less than one tick spacing apart round to the SAME
    ///      tick, which would make the position range degenerate and the bond
    ///      milestone already met. Legal input, so it needs its own rejection.
    function test_Launch_RevertsWhenTheFdvsCollapseToOneTick() public {
        LaunchParams memory p = _params(5_000);
        p.bondFdvUsdc6 = p.startFdvUsdc6 + 1;
        vm.prank(CREATOR);
        vm.expectRevert(ArgusPortal.TickRangeInvalid.selector);
        portal.launch(p, _meta(), bytes32(0));
    }

    function test_Launch_RevertsOnAZeroSupplyOrZeroFdv() public {
        LaunchParams memory p = _params(5_000);
        p.totalSupply = 0;
        vm.expectRevert(ArgusPortal.InvalidConfig.selector);
        portal.launch(p, _meta(), bytes32(0));

        p = _params(5_000);
        p.startFdvUsdc6 = 0;
        vm.expectRevert(ArgusPortal.InvalidConfig.selector);
        portal.launch(p, _meta(), bytes32(0));
    }

    /// @dev AUDIT FINDING L-7, THE INPUT HALF. A zero `creatorWallet` used to be
    ///      a legal launch whenever `creatorBps == 0`, because the only guard on
    ///      it lived in the token and the token only cares about the TAX stream.
    ///      The locker cares too, and it always has: it pays the creator ~90% of
    ///      the quote side of every LP fee collection whatever the tax allocation
    ///      says, so "no creator wallet" never meant "no creator payee". It meant
    ///      the payee silently became the Portal's `msg.sender`, permanently and
    ///      with no setter anywhere to correct it.
    ///
    ///      Rejected outright rather than defaulted, because a fallback to
    ///      `msg.sender` fires exactly when somebody left the field blank, which
    ///      is exactly when nobody checked it.
    ///
    ///      ASSERTED AT BOTH ALLOCATIONS, and the second is the one that used to
    ///      pass. At `creatorBps > 0` the token would have rejected this launch
    ///      anyway, a few calls later and with the same error; at `creatorBps ==
    ///      0` nothing anywhere objected. A regression that moved this check back
    ///      inside the `creatorBps > 0` branch would still satisfy the first case.
    ///
    ///      This is a UNIT test rather than a fork one on purpose: the check
    ///      fires before `_deployClones`, so there is no pool, no salt grind and
    ///      no RPC in it. What it does NOT establish is where a valid wallet ends
    ///      up - that is a balance question and it is answered in
    ///      `test/fork/ArgusHelperLaunch.t.sol`.
    function test_Launch_RevertsOnAZeroCreatorWallet() public {
        LaunchParams memory p = _params(5_000);
        p.tax.creatorWallet = address(0);
        vm.prank(CREATOR);
        vm.expectRevert(ArgusErrors.CreatorWalletRequired.selector);
        portal.launch(p, _meta(), bytes32(0));

        // The allocation that made this reachable: the creator takes none of the
        // tax, so the token's own guard never fires, and before L-7 the launch
        // succeeded with the locker pointed at whoever sent the transaction.
        p = _params(0);
        p.tax.creatorBps = 0;
        p.tax.burnBps = 10_000;
        p.tax.creatorWallet = address(0);
        vm.prank(CREATOR);
        vm.expectRevert(ArgusErrors.CreatorWalletRequired.selector);
        portal.launch(p, _meta(), bytes32(0));
    }

    /// @dev The safety net, not the liveness measure. If the pool comes out
    ///      priced anywhere other than exactly where we priced it, the launch
    ///      dies here rather than several calls later at `NotSingleSided` with
    ///      nothing pointing at the cause. One wei off the tick ratio is enough.
    function test_Launch_RefusesAPoolPricedBySomeoneElse() public {
        // The start tick depends on the ordering, the supply and the FDV - never
        // on the address - so a first token0-ordered launch tells us exactly
        // where the next one will be priced.
        ArgusPortal.Launch memory baseline = _launchOf(_launch(true, 5_000, 0));
        bytes32 salt = _saltFor(true);

        // One wei above the tick boundary: the tick still reads correctly, and
        // the quote requirement is no longer zero.
        factory.setPreInitPrice(TickMath.getSqrtRatioAtTick(baseline.tickStart) + 1);

        vm.prank(CREATOR);
        vm.expectRevert(ArgusPortal.PoolMispriced.selector);
        portal.launch(_params(5_000), _meta(), salt);
    }

    /// @dev A v3 pool can be created for an address that has no code yet, so
    ///      anyone able to predict the next launch address can squat it. The
    ///      grind makes them guess again; it does not have to be the thing that
    ///      keeps the launch safe, which is why the price check above exists too.
    function test_Launch_GrindsPastASquattedAddress() public {
        bytes32 salt = bytes32(uint256(7));
        address squatted = portal.predictToken(CREATOR, salt);
        factory.createPool(squatted, ArgusUnits.USDC, 10_000);

        assertTrue(portal.predictToken(CREATOR, salt) != squatted, "grind did not move on");

        vm.prank(CREATOR);
        address token = portal.launch(_params(5_000), _meta(), salt);
        assertTrue(token != squatted, "launched onto the squatted address");
        assertEq(portal.tokenCount(), 1);
    }

    function test_PredictToken_MatchesWhatLaunchProduces() public {
        bytes32 salt = bytes32(uint256(3));
        address predicted = portal.predictToken(CREATOR, salt);
        vm.prank(CREATOR);
        assertEq(portal.launch(_params(5_000), _meta(), salt), predicted, "prediction missed");
    }

    function test_Constructor_RejectsABrokenWiring() public {
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusPortal(
            IUniswapV3Factory(address(factory)),
            INonfungiblePositionManager(address(npm)),
            address(0),
            processorImpl,
            trackerImpl,
            lockerImpl,
            TREASURY,
            100,
            5_000,
            200
        );

        vm.expectRevert(ArgusPortal.InvalidConfig.selector);
        new ArgusPortal(
            IUniswapV3Factory(address(factory)),
            INonfungiblePositionManager(address(npm)),
            tokenImpl,
            processorImpl,
            trackerImpl,
            lockerImpl,
            TREASURY,
            100,
            5_000,
            0 // a zero dev-buy cap would make every dev buy revert
        );
    }

    /*//////////////////////////////////////////////////////////////
                              LAUNCH LIST
    //////////////////////////////////////////////////////////////*/

    function test_Views_PageTheLaunchList() public {
        address a = _launch(true, 5_000, 0);
        address b = _launch(true, 5_000, 0);
        address c = _launch(false, 5_000, 0);

        assertEq(portal.tokenCount(), 3);
        address[] memory all = portal.getTokens(0, 10);
        assertEq(all.length, 3);
        assertEq(all[0], a);
        assertEq(all[1], b);
        assertEq(all[2], c);

        address[] memory page = portal.getTokens(1, 1);
        assertEq(page.length, 1);
        assertEq(page[0], b);

        assertEq(portal.getTokens(3, 5).length, 0, "past the end should be empty, not a revert");
        // An unbounded limit is a normal way to ask for "everything from here",
        // and it must not overflow on the way to clamping.
        assertEq(portal.getTokens(1, type(uint256).max).length, 2, "unbounded limit");
    }

    function test_Views_LaunchFdvRevertsForAnUnknownToken() public {
        vm.expectRevert(ArgusPortal.UnknownToken.selector);
        portal.launchFdv(address(0xBEEF));
    }
}

/*//////////////////////////////////////////////////////////////////////////
                        SMALL SUPPORTING PIECES
//////////////////////////////////////////////////////////////////////////*/

/// @notice A creator that cannot take its refund back.
contract NativeRefuser {
    function launch(
        ArgusPortal portal,
        LaunchParams memory p,
        TokenMeta memory meta,
        bytes32 salt,
        uint256 value
    ) external returns (address) {
        return portal.launch{value: value}(p, meta, salt);
    }

    receive() external payable {
        revert("no");
    }
}
