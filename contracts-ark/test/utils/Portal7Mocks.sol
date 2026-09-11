// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {QuoteRoute, QuoteVenue} from "../../src/interfaces/IArgusQuoteRoutes.sol";
import {V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {V4SwapParams} from "../../src/ArgusV4TaxHook.sol";

/*//////////////////////////////////////////////////////////////////////////
    PORTAL #7 UNIT DOUBLES

    Every ERC-20 here keeps a REAL balance sheet, so every delivery a test
    asserts is a balance that moved. The three venues price at a constant
    rate the test sets, so the numbers a test compares are exact rather than
    curve-dependent; the curve is the fork suite's subject.
//////////////////////////////////////////////////////////////////////////*/

/// @dev A plain ERC-20 with a chosen scale.
contract P7Token {
    string public name;
    uint8 public immutable decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(string memory n, uint8 d) {
        name = n;
        decimals = d;
    }

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
        totalSupply += a;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function transfer(address to, uint256 a) external virtual returns (bool) {
        _move(msg.sender, to, a);
        return true;
    }

    function transferFrom(address f, address t, uint256 a) external virtual returns (bool) {
        _spend(f, a);
        _move(f, t, a);
        return true;
    }

    function _spend(address f, uint256 a) internal {
        uint256 al = allowance[f][msg.sender];
        require(al >= a, "P7Token: allowance");
        if (al != type(uint256).max) allowance[f][msg.sender] = al - a;
    }

    function _move(address f, address t, uint256 a) internal virtual {
        require(balanceOf[f] >= a, "P7Token: balance");
        balanceOf[f] -= a;
        balanceOf[t] += a;
    }
}

/// @dev `ArgusTaxToken`'s SELL shape: a transfer INTO `mainPool` moves the full
///      value, then debits the SELLER `value * sellTaxBps` more, clamped to what
///      the seller has left (`ArgusTaxToken.sol:375-435`). Reports its taxes
///      through `currentTaxes()`, as the real token does.
contract P7SurchargeQuote is P7Token {
    address public mainPool;
    uint16 public sellTaxBps;
    uint16 public buyTaxBps;
    uint256 public surchargeTaken;

    constructor(uint16 sellTax) P7Token("SURCHARGE", 18) {
        sellTaxBps = sellTax;
        buyTaxBps = sellTax;
    }

    function setMainPool(address p) external {
        mainPool = p;
    }

    function setSellTax(uint16 t) external {
        sellTaxBps = t;
    }

    function currentTaxes() external view returns (uint16, uint16) {
        return (buyTaxBps, sellTaxBps);
    }

    function _move(address f, address t, uint256 a) internal override {
        super._move(f, t, a);
        if (t == mainPool && mainPool != address(0)) {
            uint256 s = (a * sellTaxBps) / 10_000;
            uint256 left = balanceOf[f];
            if (s > left) s = left;
            if (s != 0) {
                super._move(f, address(this), s);
                surchargeTaken += s;
            }
        }
    }
}

/// @dev Delivers `value - fee` and burns the fee, on every transfer.
contract P7FeeOnTransferQuote is P7Token {
    uint16 public feeBps;

    constructor(uint16 f) P7Token("FOT", 18) {
        feeBps = f;
    }

    function _move(address f, address t, uint256 a) internal override {
        require(balanceOf[f] >= a, "FOT: balance");
        uint256 fee = (a * feeBps) / 10_000;
        balanceOf[f] -= a;
        balanceOf[t] += a - fee;
        totalSupply -= fee;
    }
}

/// @dev Debits the SENDER of a `transferFrom` `value * extraBps` MORE than it
///      moves - the direction `ArgusTaxToken`'s surcharge takes, applied to
///      every pull. The converter's {SenderOverdrawn} is the answer to it.
contract P7OverdrawQuote is P7Token {
    uint16 public extraBps;

    constructor(uint16 e) P7Token("OVERDRAW", 18) {
        extraBps = e;
    }

    function transferFrom(address f, address t, uint256 a) external override returns (bool) {
        _spend(f, a);
        _move(f, t, a);
        uint256 extra = (a * extraBps) / 10_000;
        if (extra > balanceOf[f]) extra = balanceOf[f];
        balanceOf[f] -= extra;
        balanceOf[address(this)] += extra;
        return true;
    }
}

interface IConverterLike {
    function convert(QuoteRoute calldata route, uint256 amountIn, uint256 minOut)
        external
        returns (uint256, uint256);
}

/// @dev Re-enters the converter from inside the pull and records how that went.
contract P7ReentrantQuote is P7Token {
    address public target;
    QuoteRoute internal _r;
    bool public attempted;
    bytes public refusal;

    constructor() P7Token("REENTER", 18) {}

    function arm(address t, QuoteRoute calldata r) external {
        target = t;
        _r = r;
    }

    function transferFrom(address f, address t, uint256 a) external override returns (bool) {
        _spend(f, a);
        _move(f, t, a);
        if (target != address(0) && !attempted) {
            attempted = true;
            (bool ok, bytes memory ret) = target.call(abi.encodeCall(IConverterLike.convert, (_r, 10, 0)));
            if (!ok) refusal = ret;
        }
        return true;
    }
}

interface IV3CallbackLike {
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external;
}

/// @dev A v3 pool at a constant price: `out = in * num / den`, selling the
///      quote. Pays the output FIRST and then requires, as v3 does, that its
///      own input balance rose by at least what the callback owed.
contract P7V3Pool {
    address public token0;
    address public token1;
    uint24 public fee = 10_000;
    uint160 public sqrtP = uint160(1 << 96);
    uint128 public liquidity = 1e24;
    uint256 public num = 1;
    uint256 public den = 1;
    bool public refuse;
    /// @dev Set, the pool calls the callback a second time with a larger owed.
    bool public greedy;

    constructor(address a, address b) {
        (token0, token1) = uint160(a) < uint160(b) ? (a, b) : (b, a);
    }

    function setPrice(uint256 n, uint256 d) external {
        num = n;
        den = d;
    }

    function setDepth(uint160 s, uint128 l) external {
        sqrtP = s;
        liquidity = l;
    }

    function setRefuse(bool r) external {
        refuse = r;
    }

    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {
        return (sqrtP, 0, 0, 1, 1, 0, true);
    }

    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160, bytes calldata data)
        external
        returns (int256 a0, int256 a1)
    {
        require(!refuse, "P7V3Pool: refused");
        require(amountSpecified > 0, "P7V3Pool: exact input only");
        uint256 amountIn = uint256(amountSpecified);
        (address tin, address tout) = zeroForOne ? (token0, token1) : (token1, token0);
        uint256 out = (amountIn * num) / den;
        IERC20(tout).transfer(recipient, out);
        uint256 before = IERC20(tin).balanceOf(address(this));
        (a0, a1) = zeroForOne ? (int256(amountIn), -int256(out)) : (-int256(out), int256(amountIn));
        IV3CallbackLike(msg.sender).uniswapV3SwapCallback(a0, a1, data);
        require(IERC20(tin).balanceOf(address(this)) >= before + amountIn, "IIA");
    }
}

/// @dev A v2 pair at a constant price, like the pool above, sized from what
///      ARRIVED (balance minus reserve). `sync` records reserves.
contract P7V2Pair {
    address public token0;
    address public token1;
    uint112 public r0;
    uint112 public r1;

    constructor(address a, address b) {
        (token0, token1) = uint160(a) < uint160(b) ? (a, b) : (b, a);
    }

    function sync() external {
        r0 = uint112(IERC20(token0).balanceOf(address(this)));
        r1 = uint112(IERC20(token1).balanceOf(address(this)));
    }

    function getReserves() external view returns (uint112, uint112, uint32) {
        return (r0, r1, 0);
    }

    function swap(uint256 out0, uint256 out1, address to, bytes calldata) external {
        if (out0 != 0) IERC20(token0).transfer(to, out0);
        if (out1 != 0) IERC20(token1).transfer(to, out1);
        uint256 b0 = IERC20(token0).balanceOf(address(this));
        uint256 b1 = IERC20(token1).balanceOf(address(this));
        // Constant product with the 0.3% fee, as v2 enforces it.
        uint256 in0 = b0 > r0 - out0 ? b0 - (r0 - out0) : 0;
        uint256 in1 = b1 > r1 - out1 ? b1 - (r1 - out1) : 0;
        uint256 adj0 = b0 * 1000 - in0 * 3;
        uint256 adj1 = b1 * 1000 - in1 * 3;
        require(adj0 * adj1 >= uint256(r0) * r1 * 1_000_000, "P7V2Pair: K");
        r0 = uint112(b0);
        r1 = uint112(b1);
    }
}

interface IUnlockCallbackLike {
    function unlockCallback(bytes calldata data) external returns (bytes memory);
}

/// @dev A v4 PoolManager at a constant price for EVERY key, with the delta
///      accounting that makes `unlock` revert unless both legs are settled.
///      `address(0)` is native: `take` sends value, `settle` counts msg.value.
///      Doubles as the StateView for depth reads.
contract P7V4Manager {
    uint256 public num = 1;
    uint256 public den = 1;
    uint160 public sqrtP = uint160(1 << 96);
    uint128 public liq = 1e24;
    bool public refuse;

    address private _locker;
    address private _synced;
    uint256 private _syncedBalance;
    mapping(address => int256) public delta;
    address[] private _touched;

    function setPrice(uint256 n, uint256 d) external {
        num = n;
        den = d;
    }

    function setDepth(uint160 s, uint128 l) external {
        sqrtP = s;
        liq = l;
    }

    function setRefuse(bool r) external {
        refuse = r;
    }

    function getSlot0(bytes32) external view returns (uint160, int24, uint24, uint24) {
        return (sqrtP, 0, 0, 0);
    }

    function getLiquidity(bytes32) external view returns (uint128) {
        return liq;
    }

    function unlock(bytes calldata data) external returns (bytes memory ret) {
        require(_locker == address(0), "P7V4: locked");
        _locker = msg.sender;
        ret = IUnlockCallbackLike(msg.sender).unlockCallback(data);
        for (uint256 i; i < _touched.length; ++i) {
            require(delta[_touched[i]] == 0, "P7V4: CurrencyNotSettled");
        }
        delete _touched;
        _locker = address(0);
    }

    /// @dev `currency1` per `currency0` is `num / den`. Returns the caller's
    ///      delta, negative for what it owes.
    function swap(V4PoolKey memory key, V4SwapParams memory p, bytes calldata) external returns (int256) {
        require(msg.sender == _locker, "P7V4: not locker");
        require(!refuse, "P7V4: refused");
        require(p.amountSpecified < 0, "P7V4: exact input only");
        uint256 amountIn = uint256(-p.amountSpecified);
        int128 d0;
        int128 d1;
        if (p.zeroForOne) {
            uint256 out = (amountIn * num) / den;
            d0 = -int128(int256(amountIn));
            d1 = int128(int256(out));
        } else {
            uint256 out = (amountIn * den) / num;
            d1 = -int128(int256(amountIn));
            d0 = int128(int256(out));
        }
        _account(key.currency0, d0);
        _account(key.currency1, d1);
        return (int256(d0) << 128) | int256(uint256(uint128(d1)));
    }

    function sync(address currency) external {
        _synced = currency;
        _syncedBalance = currency == address(0) ? 0 : IERC20(currency).balanceOf(address(this));
    }

    function settle() external payable returns (uint256 paid) {
        address c = _synced;
        if (c == address(0)) {
            paid = msg.value;
        } else {
            paid = IERC20(c).balanceOf(address(this)) - _syncedBalance;
        }
        _account(c, int128(int256(paid)));
        _synced = address(0);
    }

    function take(address currency, address to, uint256 amount) external {
        _account(currency, -int128(int256(amount)));
        if (currency == address(0)) {
            (bool ok,) = to.call{value: amount}("");
            require(ok, "P7V4: native take failed");
        } else {
            IERC20(currency).transfer(to, amount);
        }
    }

    /// @dev `delta[c]` is what the caller still OWES in `c`. A swap leg `d` is
    ///      in the caller's view (negative = the caller pays), so it is
    ///      subtracted; `settle` lowers the debt and `take` raises it.
    function _account(address currency, int128 d) private {
        if (delta[currency] == 0) _touched.push(currency);
        delta[currency] -= d;
    }

    receive() external payable {}
}

/// @dev `getPool(a, b, fee)` answered from a table the test writes.
contract P7V3Factory {
    mapping(bytes32 => address) public pools;

    /// @dev The canonical factory's three default tiers; the registry asks
    ///      this before a v3 tier may carry a cap.
    mapping(uint24 => int24) public feeAmountTickSpacing;

    constructor() {
        feeAmountTickSpacing[500] = 10;
        feeAmountTickSpacing[3_000] = 60;
        feeAmountTickSpacing[10_000] = 200;
    }

    function set(address a, address b, uint24 fee, address pool) external {
        pools[_k(a, b, fee)] = pool;
        pools[_k(b, a, fee)] = pool;
    }

    function getPool(address a, address b, uint24 fee) external view returns (address) {
        return pools[_k(a, b, fee)];
    }

    function _k(address a, address b, uint24 fee) private pure returns (bytes32) {
        return keccak256(abi.encode(a, b, fee));
    }
}

contract P7V2Factory {
    mapping(bytes32 => address) public pairs;

    function set(address a, address b, address pair) external {
        pairs[keccak256(abi.encode(a, b))] = pair;
        pairs[keccak256(abi.encode(b, a))] = pair;
    }

    function getPair(address a, address b) external view returns (address) {
        return pairs[keccak256(abi.encode(a, b))];
    }
}

/// @dev A registry whose answers the test writes, or which reverts on every
///      call. What Splitter7 and Portal7 read, and nothing else. Seeded like
///      the real one: only (V3, 10000) carries a cap, 5,000 ppm.
contract P7MockRegistry {
    address public usdc;
    bool public reverts;
    mapping(address => bool) public keep;
    mapping(address => QuoteRoute) internal _route;
    address public keeper;
    uint256 public reads;
    mapping(QuoteVenue => mapping(uint24 => uint32)) public tierCap;

    constructor(address usdc_) {
        usdc = usdc_;
        tierCap[QuoteVenue.V3][10_000] = 5_000;
    }

    function setTierCap(QuoteVenue v, uint24 fee, uint32 cap) external {
        tierCap[v][fee] = cap;
    }

    function setReverts(bool r) external {
        reverts = r;
    }

    function setKeep(address q, bool k) external {
        keep[q] = k;
    }

    function setRoute(address q, QuoteRoute calldata r) external {
        _route[q] = r;
    }

    function setKeeper(address k) external {
        keeper = k;
    }

    function statusFor(address q) external view returns (bool, QuoteRoute memory, address, uint32) {
        require(!reverts, "P7MockRegistry: reverts");
        QuoteRoute memory r = _route[q];
        return (q == usdc || keep[q], r, keeper, tierCap[r.venue][r.fee]);
    }

    function payoutAssetFor(address q) external view returns (address) {
        require(!reverts, "P7MockRegistry: reverts");
        return q == usdc || keep[q] ? q : usdc;
    }
}
