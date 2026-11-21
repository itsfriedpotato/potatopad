// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Portal9LaunchRecord, V4PoolKey} from "../../src/ArgusMigration.sol";

/// @dev v4-core's SwapParams. HH5 removed the migration's own copy with its swaps; the mock venues keep theirs.
struct V4SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}
import {MockERC20} from "./MockERC20.sol";

interface IV3Callback {
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external;
}

interface IUnlockCallback {
    function unlockCallback(bytes calldata data) external returns (bytes memory);
}

/// @notice A Uniswap V3 pool's calling convention at a fixed price. Like a real pool it pays out first, calls back the
///         address that called swap, and refuses a callback that delivered less than it owes, which is why a
///         fee-on-transfer old token can't late-claim. Faults are switched on per test.
contract MockSourcePool {
    address public immutable token0;
    address public immutable token1;
    /// Quote base units per old base unit, scaled by 1e18.
    uint256 public priceWad;
    /// Share of the input the pool takes, in bps. Below 10,000 is what running out of liquidity looks like.
    uint256 public fillBps = 10_000;
    /// Old tokens the pool sends back to the recipient after the callback, to prove dust is refused.
    uint256 public refundOld;
    /// Called during the callback's bracket, to prove reentrancy from inside a swap fails.
    address public reenterTarget;
    bytes public reenterData;
    bool public reenterSucceeded;
    bytes public reenterResult;
    uint256 public swapCount;
    int256 public lastAmountSpecified;
    uint160 public lastPriceLimit;

    constructor(address token0_, address token1_, uint256 priceWad_) {
        (token0, token1, priceWad) = (token0_, token1_, priceWad_);
    }

    function setPrice(uint256 priceWad_) external {
        priceWad = priceWad_;
    }

    event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick);

    /// @notice For the plan-step10 proof, which reads a sale from the pool's log.
    function announceSwap(address recipient, int256 amount0, int256 amount1) external {
        emit Swap(msg.sender, recipient, amount0, amount1, 0, 0, 0);
    }

    /// @notice The same, for a sale: the recipient pays the old token first, as a real swap's callback does.
    function announceSale(address recipient, int256 amount0, int256 amount1) external {
        // forge-lint: disable-next-line(unsafe-typecast)
        IERC20(token0).transferFrom(recipient, address(this), uint256(amount0));
        emit Swap(msg.sender, recipient, amount0, amount1, 0, 0, 0);
    }

    function setFillBps(uint256 fillBps_) external {
        fillBps = fillBps_;
    }

    function setRefundOld(uint256 refundOld_) external {
        refundOld = refundOld_;
    }

    function armReenter(address target, bytes calldata data) external {
        reenterTarget = target;
        reenterData = data;
    }

    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1)
    {
        require(amountSpecified > 0, "AS");
        swapCount++;
        lastAmountSpecified = amountSpecified;
        lastPriceLimit = sqrtPriceLimitX96;
        (address tokenIn, address tokenOut) = zeroForOne ? (token0, token1) : (token1, token0);
        uint256 taken = uint256(amountSpecified) * fillBps / 10_000;
        uint256 out = taken * priceWad / 1e18;
        if (out != 0) MockERC20(tokenOut).mint(recipient, out);
        (amount0, amount1) = zeroForOne ? (int256(taken), -int256(out)) : (-int256(out), int256(taken));

        address target = reenterTarget;
        if (target != address(0)) {
            reenterTarget = address(0);
            (reenterSucceeded, reenterResult) = target.call(reenterData);
        }

        uint256 before = IERC20(tokenIn).balanceOf(address(this));
        IV3Callback(msg.sender).uniswapV3SwapCallback(amount0, amount1, data);
        require(IERC20(tokenIn).balanceOf(address(this)) >= before + taken, "IIA");
        if (refundOld != 0) IERC20(tokenIn).transfer(recipient, refundOld);
    }
}

/// @notice A v4 PoolManager's flash accounting for one exact-input buy at a fixed rate, with the buy tax taken from the
///         input the way Portal 9's hook takes it. Like the real one it refuses to end an unlock with an open delta. The
///         new token is minted on take, so this holds no inventory. Faults are switched on per test.
contract MockPoolManager {
    uint256 public buyTaxBps;
    /// New base units per net quote base unit, scaled by 1e18.
    uint256 public rateWad;
    bool public unlocked;
    address public syncedCurrency;
    uint256 public syncedBalance;
    int256 public owedQuote;
    int256 public owedNew;
    address public newToken;
    uint256 public swapCount;
    bytes32 public lastKeyHash;
    uint256 public lastHookDataLength;
    bool public lastZeroForOne;
    int256 public lastAmountSpecified;
    uint160 public lastPriceLimit;

    /// Reports less quote consumed than was specified, which a hook's PartialFill would refuse on the real thing.
    uint256 public shortInputBy;
    /// Mints this much quote to the recipient of take, to prove dust is refused.
    uint256 public donateQuoteOnTake;
    address public reenterTarget;
    bytes public reenterData;
    bool public reenterSucceeded;
    bytes public reenterResult;
    address public quoteForDonation;

    constructor(uint256 buyTaxBps_, uint256 rateWad_) {
        (buyTaxBps, rateWad) = (buyTaxBps_, rateWad_);
    }

    function setRate(uint256 rateWad_) external {
        rateWad = rateWad_;
    }

    function setShortInputBy(uint256 amount) external {
        shortInputBy = amount;
    }

    function setDonateQuoteOnTake(uint256 amount) external {
        donateQuoteOnTake = amount;
    }

    function armReenter(address target, bytes calldata data) external {
        reenterTarget = target;
        reenterData = data;
    }

    function unlock(bytes calldata data) external returns (bytes memory result) {
        require(!unlocked, "AlreadyUnlocked");
        unlocked = true;
        result = IUnlockCallback(msg.sender).unlockCallback(data);
        require(owedQuote == 0 && owedNew == 0, "CurrencyNotSettled");
        unlocked = false;
    }

    function swap(V4PoolKey memory key, V4SwapParams memory params, bytes calldata hookData) external returns (int256 delta) {
        require(unlocked, "ManagerLocked");
        require(params.amountSpecified < 0, "not exact input");
        swapCount++;
        lastKeyHash = keccak256(abi.encode(key));
        lastHookDataLength = hookData.length;
        lastZeroForOne = params.zeroForOne;
        lastAmountSpecified = params.amountSpecified;
        lastPriceLimit = params.sqrtPriceLimitX96;

        address target = reenterTarget;
        if (target != address(0)) {
            reenterTarget = address(0);
            (reenterSucceeded, reenterResult) = target.call(reenterData);
        }

        uint256 gross = uint256(-params.amountSpecified) - shortInputBy;
        uint256 tax = (gross * buyTaxBps + 9_999) / 10_000;
        uint256 out = (gross - tax) * rateWad / 1e18;
        newToken = params.zeroForOne ? key.currency1 : key.currency0;
        owedQuote = int256(gross);
        owedNew = int256(out);
        (int128 a0, int128 a1) =
            params.zeroForOne ? (-int128(int256(gross)), int128(int256(out))) : (int128(int256(out)), -int128(int256(gross)));
        delta = (int256(a0) << 128) | int256(uint256(uint128(a1)));
    }

    function sync(address currency) external {
        syncedCurrency = currency;
        syncedBalance = IERC20(currency).balanceOf(address(this));
    }

    function settle() external payable returns (uint256 paid) {
        paid = IERC20(syncedCurrency).balanceOf(address(this)) - syncedBalance;
        owedQuote -= int256(paid);
        syncedCurrency = address(0);
    }

    function take(address currency, address to, uint256 amount) external {
        require(currency == newToken, "wrong currency");
        owedNew -= int256(amount);
        MockERC20(currency).mint(to, amount);
        if (donateQuoteOnTake != 0) MockERC20(quoteForDonation).mint(to, donateQuoteOnTake);
    }

    function setQuoteForDonation(address quote) external {
        quoteForDonation = quote;
    }
}

/// @dev Portal 9's LineControl as far as the deploy script reads it: the admin Safe (src/base/ArgusV6SafeOwned.sol:14).
contract MockLineControl {
    address public immutable safe;

    constructor(address safe_) {
        safe = safe_;
    }
}

/// @notice The two Portal 9 reads ArgusMigration makes. setLaunch builds a record the way ArgusV6Portal._record does;
///         setRecord writes any record at all, for the spoofing tests.
contract MockPortal {
    address public immutable poolManager;
    /// @dev Portal 9's `lineControl()` (src/ArgusV6Portal.sol:104 at da459cd1). Zero until a test sets it.
    address public lineControl;
    mapping(address token => Portal9LaunchRecord) private _records;

    function setLineControl(address lineControl_) external {
        lineControl = lineControl_;
    }

    constructor(address poolManager_) {
        poolManager = poolManager_;
    }

    function launches(address token) external view returns (Portal9LaunchRecord memory) {
        return _records[token];
    }

    function setLaunch(address token, address quote, address hook) external {
        bool quoteIs0 = quote < token;
        V4PoolKey memory key = V4PoolKey(quoteIs0 ? quote : token, quoteIs0 ? token : quote, 0x800000, 200, hook);
        Portal9LaunchRecord storage r = _records[token];
        (r.hook, r.quote, r.poolId, r.tokenIsToken0) = (hook, quote, keccak256(abi.encode(key)), !quoteIs0);
    }

    function setRecord(address token, Portal9LaunchRecord calldata record) external {
        _records[token] = record;
    }

    /// @dev `Launched`'s non-indexed fields at the pinned Portal 9 (ArgusV6LaunchMath.LaunchedData). 17 fields is past the
    ///      legacy pipeline's stack, so this encodes a struct and logs it by hand, as the real library does.
    struct LaunchedData {
        bytes32 poolId;
        address hook;
        address escrow;
        address locker;
        uint256 positionId;
        uint8 payoutMode;
        bytes32 payoutHash;
        bytes32 identityKey;
        uint16 buyTax;
        uint16 sellTax;
        uint16[4] alloc;
        uint16 treasuryBps;
        int24 tickStart;
        int24 tickBond;
        uint256 quotePriceUsd;
        uint256 launchFee;
        address launcher;
    }

    event OpeningBuy(address indexed token, address indexed recipient, uint256 quoteIn, uint256 tokensOut);
    event SeedBurned(address indexed token, uint256 quoteIn, uint256 tokensBurned);

    /// @notice What a Safe's `launch` looks like to plan-step10, which only reads the selector: the real selector, then
    ///         this mock's own arguments.
    fallback() external {
        (address token, address quote, address hook, address recipient, uint256 tokensOut) =
            abi.decode(msg.data[4:], (address, address, address, address, uint256));
        this.announceLaunch(token, quote, hook, msg.sender, recipient, tokensOut);
    }

    /// @notice For the plan-step10 proof: records a launch and logs the real `Launched` and `OpeningBuy` shapes.
    function announceLaunch(address token, address quote, address hook, address launcher, address recipient, uint256 tokensOut)
        external
    {
        this.setLaunch(token, quote, hook);
        if (tokensOut != 0) emit OpeningBuy(token, recipient, 1, tokensOut);
        emit SeedBurned(token, 1, 0);
        Portal9LaunchRecord storage r = _records[token];
        uint16[4] memory alloc = [10_000, 0, 0, 0];
        bytes memory data = abi.encode(
            LaunchedData(r.poolId, hook, address(0), address(0), 0, 0, bytes32(0), bytes32(0), 100, 100, alloc, 3_000, 0, 0, 1e18, 0, launcher)
        );
        bytes32 sig = keccak256(
            "Launched(address,address,address,bytes32,address,address,address,uint256,uint8,bytes32,bytes32,uint16,uint16,uint16[4],uint16,int24,int24,uint256,uint256,address)"
        );
        assembly ("memory-safe") {
            log4(add(data, 0x20), mload(data), sig, token, launcher, quote)
        }
    }
}

/// @notice What plan-step10 reads from a Safe and how a Safe logs an execution, plus what the tools' execThroughSafe calls
///         (M1.7 Q5: plan-step10 now runs step 9 through the Safe's execTransaction and prints its safeTxHash). A real Safe
///         runs in prove:own-launch; this only lets the local plan-step10 proof reach its other checks.
contract MockLaunchingSafe {
    event ExecutionSuccess(bytes32 indexed txHash, uint256 payment);
    event ExecutionFailure(bytes32 indexed txHash, uint256 payment);

    /// @notice The one owner. A constant, because the proofs give this code to an address with anvil_setCode, so storage
    ///         starts empty.
    address public constant OWNER_EOA = address(uint160(0x51e1));
    uint256 public nonce;

    function getThreshold() external pure returns (uint256) {
        return 1;
    }

    function getOwners() external pure returns (address[] memory owners) {
        owners = new address[](1);
        owners[0] = OWNER_EOA;
    }

    function approveHash(bytes32) external {}

    /// @notice No modules, as Safe v1.4.1 answers getModulesPaginated(SENTINEL, n) for an empty list: [] and the sentinel.
    ///         The tools read it for PRD v1.9 DD3.
    function getModulesPaginated(address, uint256) external pure returns (address[] memory array, address next) {
        array = new address[](0);
        next = address(1);
    }

    /// @notice Not Safe's EIP-712 hash: this mock's own, over the call and the nonce, so a proof can compare what a tool prints.
    function getTransactionHash(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256,
        uint256,
        uint256,
        address,
        address,
        uint256 nonce_
    ) external pure returns (bytes32) {
        return _hash(to, value, data, operation, nonce_);
    }

    /// @notice The real selector. Signatures aren't checked: this is a mock, and prove:own-launch runs real Safes.
    function execTransaction(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256,
        uint256,
        uint256,
        address,
        address payable,
        bytes calldata
    ) external payable returns (bool ok) {
        bytes32 txHash = _hash(to, value, data, operation, nonce++);
        (ok,) = to.call(data);
        if (ok) emit ExecutionSuccess(txHash, 0);
        else emit ExecutionFailure(txHash, 0);
    }

    function _hash(address to, uint256 value, bytes calldata data, uint8 operation, uint256 nonce_) internal pure returns (bytes32) {
        return keccak256(abi.encode(to, value, keccak256(data), operation, nonce_));
    }
}
