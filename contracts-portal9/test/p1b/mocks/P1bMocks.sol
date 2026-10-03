// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {ArgusV6Token} from "../../../src/ArgusV6Token.sol";
import {IArgusV6Escrow} from "../../../src/interfaces/IArgusV6Escrow.sol";
import {IArgusV6Token} from "../../../src/interfaces/IArgusV6Token.sol";
import {IArgusV6TaxHook} from "../../../src/interfaces/IArgusV6TaxHook.sol";
import {IArgusV6Locker} from "../../../src/interfaces/IArgusV6Locker.sol";
import {PayoutConfig, PayoutMode, SplitLeg, Lane} from "../../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "../../p1a/mocks/MockTokens.sol";

/// Contracts from later phases are MOCKS in P1 (PRD v2.9 §12). Each is minimal and keeps to the spec's interface for
/// the calls P1b's contracts make or receive. None of them is a model of its real contract's rules.

/// @notice Stand-in for the TokenFactory (P1c): the token reads `portal()` from its deployer (R-TOK-1).
contract MockTokenFactory {
    address public immutable portal;

    constructor(address portal_) {
        portal = portal_;
    }

    function deploy(string calldata name, string calldata symbol) external returns (ArgusV6Token) {
        return new ArgusV6Token(name, symbol);
    }
}

/// @notice Stand-in for ArgusV6TaxHook (P1c), the fee-booking half only (R-HOOK-3, R-HOOK-6, R-HOOK-9): inside one
///         PoolManager unlock, the payer's quote is settled into the PoolManager and booked by ERC-6909 MINT, never
///         `take`: `mint(escrow, fee - reclassified)` and `mint(router, surcharge + reclassified)`, with the dividend
///         slice `fee * dividendShareBps / 10,000` accrued on the token and `reclassified = min(reclassified, fee)`.
///         Emits the real `FeeBooked` event and keeps `bookedToEscrowPlusReclassified`, the right side of the R-ESC-1
///         invariant. No swap, no curve, no surcharge schedule: those are P1c.
contract MockTaxHook is IUnlockCallback {
    IPoolManager public immutable pm;
    IArgusV6Token public token;
    IArgusV6Escrow public escrow;
    address public router;
    address public quote;

    uint256 public bookedToEscrowPlusReclassified; // Σ (toEscrow + reclassified) over FeeBooked
    uint256 public bookedToRouter;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function wire(IArgusV6Token token_, IArgusV6Escrow escrow_, address router_, address quote_) external {
        token = token_;
        escrow = escrow_;
        router = router_;
        quote = quote_;
    }

    /// @notice Book one swap's fee (and surcharge) paid by `payer` (who approved this mock).
    function book(address payer, uint256 fee, uint256 surcharge) external returns (uint256 reclassified) {
        return abi.decode(pm.unlock(abi.encode(payer, fee, surcharge)), (uint256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(pm), "pm");
        (address payer, uint256 fee, uint256 surcharge) = abi.decode(data, (address, uint256, uint256));
        Currency c = Currency.wrap(quote);
        pm.sync(c);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(quote).transferFrom(payer, address(pm), fee + surcharge);
        pm.settle();
        uint256 slice = (fee * escrow.dividendShareBps()) / 10_000;
        // v2.11 R-HOOK-6: no accrual on a zero or dust fee (a fee whose dividend slice floors to 0).
        uint256 reclassified = slice == 0 ? 0 : token.accrueQuoteReward(slice);
        if (reclassified > fee) reclassified = fee; // R-HOOK-3
        uint256 toEscrow = fee - reclassified;
        uint256 toRouter = surcharge + reclassified;
        uint256 id = uint256(uint160(quote));
        if (toEscrow != 0) pm.mint(address(escrow), id, toEscrow);
        if (toRouter != 0) pm.mint(router, id, toRouter);
        bookedToEscrowPlusReclassified += toEscrow + reclassified;
        bookedToRouter += toRouter;
        emit IArgusV6TaxHook.FeeBooked(bytes32(0), true, true, fee, toEscrow, toRouter, reclassified, surcharge);
        return abi.encode(reclassified);
    }
}

/// @notice Stand-in for ArgusV6CreatorRegistry (P2): holds the payout config and creator of record per token, records
///         `markActive` (R-CR-7), and drives the escrow's epoch closes the way the real write paths will: CTO
///         (`ctoApply` -> `settleCreator`, R-CR-4), identity reassign / migrate (`settleIdentityChange`, R-CR-5), and
///         per-leg recovery (R-CR-3: changes ONE leg address in the config, no escrow call, no new epoch).
contract MockCreatorRegistry {
    mapping(address token => PayoutConfig) internal _config;
    mapping(address token => address) public creatorOfRecord;
    mapping(address token => uint64) public lastActive;
    mapping(address token => uint256) public markActiveCalls;
    address public desk;

    function setDesk(address d) external {
        desk = d;
    }

    function setWallet(address token, address wallet) external {
        delete _config[token];
        _config[token].mode = PayoutMode.WALLET;
        _config[token].wallet = wallet;
    }

    function setSplit(address token, address[] calldata wallets, uint16[] calldata bps) external {
        delete _config[token];
        _config[token].mode = PayoutMode.SPLIT;
        for (uint256 i; i < wallets.length; ++i) {
            _config[token].split.push(SplitLeg({wallet: wallets[i], bps: bps[i]}));
        }
    }

    function setIdentity(address token, bytes32 provider, uint256 subject) external {
        delete _config[token];
        _config[token].mode = PayoutMode.IDENTITY;
        _config[token].provider = provider;
        _config[token].subject = subject;
    }

    function setCreatorOfRecord(address token, address cor) external {
        creatorOfRecord[token] = cor;
    }

    function configOf(address token) external view returns (PayoutConfig memory) {
        return _config[token];
    }

    /// @notice R-ID-1 key of (provider, subject); `abi.encode` is this mock's choice (P3 fixes the encoding).
    function keyOf(bytes32 provider, uint256 subject) public pure returns (bytes32) {
        return keccak256(abi.encode("argus.v6.identity", provider, subject));
    }

    /// @notice R-CR-6: the current payout identity's key; zero for WALLET / SPLIT.
    function identityKeyOf(address token) external view returns (bytes32) {
        PayoutConfig storage c = _config[token];
        if (c.mode != PayoutMode.IDENTITY) return bytes32(0);
        return keyOf(c.provider, c.subject);
    }

    /// @notice R-CR-7: escrow-only.
    function markActive(address token) external {
        require(msg.sender == IArgusV6Token(token).escrow(), "escrow only");
        lastActive[token] = uint64(block.timestamp);
        ++markActiveCalls[token];
    }

    /// @notice R-CR-3 shape: one leg's address, nothing else.
    function recoverLeg(address token, uint8 i, address newAddress) external {
        PayoutConfig storage c = _config[token];
        if (c.mode == PayoutMode.WALLET) {
            require(i == 0, "leg");
            if (creatorOfRecord[token] == c.wallet) creatorOfRecord[token] = newAddress;
            c.wallet = newAddress;
        } else {
            require(c.mode == PayoutMode.SPLIT, "identity");
            if (creatorOfRecord[token] == c.split[i].wallet) creatorOfRecord[token] = newAddress;
            c.split[i].wallet = newAddress;
        }
    }

    /// @notice v2.11 R-CR-3 companion shape (P1b Q-B5): the Safe-only entry recovers a CLOSED epoch's leg address. It
    ///         changes no current config and no `lastActive` (P2 adds the Safe check, `isReserved` and the event).
    function recoverClosedLeg(address token, uint256 epoch, uint256 leg, address newAddress) external {
        IArgusV6Escrow(IArgusV6Token(token).escrow()).recoverClosedLeg(epoch, leg, newAddress);
    }

    /// @notice R-CR-5 / R-ID-7 shape (reassign to another identity): the undrawn stays with the original identity.
    function reassignToIdentity(address token, bytes32 provider, uint256 subject) external {
        IArgusV6Escrow(IArgusV6Token(token).escrow()).settleIdentityChange(false);
        delete _config[token];
        _config[token].mode = PayoutMode.IDENTITY;
        _config[token].provider = provider;
        _config[token].subject = subject;
        creatorOfRecord[token] = address(0);
    }

    /// @notice R-CR-4 shape: settle (close the epoch), then WALLET(newPayout), creator of record = the winner.
    function ctoApply(address token, address newPayout) external {
        require(msg.sender == desk, "desk only");
        IArgusV6Escrow(IArgusV6Token(token).escrow()).settleCreator();
        delete _config[token];
        _config[token].mode = PayoutMode.WALLET;
        _config[token].wallet = newPayout;
        creatorOfRecord[token] = newPayout;
    }

    /// @notice R-CR-5 / R-ID-7 shape (reassign): the undrawn stays with the original identity (`identityCarry`).
    function reassignToWallet(address token, address wallet) external {
        IArgusV6Escrow(IArgusV6Token(token).escrow()).settleIdentityChange(false);
        delete _config[token];
        _config[token].mode = PayoutMode.WALLET;
        _config[token].wallet = wallet;
        creatorOfRecord[token] = address(0); // R-CR-1b: cleared on reassign
    }

    /// @notice R-CR-5 / R-ID-8 shape (migrate): the undrawn follows the new key.
    function migrate(address token, bytes32 provider, uint256 subject) external {
        IArgusV6Escrow(IArgusV6Token(token).escrow()).settleIdentityChange(true);
        _config[token].provider = provider;
        _config[token].subject = subject;
    }
}

/// @notice Stand-in for ArgusV6TakeoverDesk (P2): only the `approve` -> `registry.ctoApply` hop (R-CR-4, R-CTO-4).
contract MockTakeoverDesk {
    MockCreatorRegistry public immutable registry;

    constructor(MockCreatorRegistry registry_) {
        registry = registry_;
    }

    function approve(address token, address applicant) external {
        registry.ctoApply(token, applicant);
    }
}

/// @notice Stand-in for ArgusV6IdentityClaims (P3): calls `payIdentity` / the B5 sweep. `payManyInOneUnlock` opens ONE
///         PoolManager unlock and pays several escrows inside it, each of which must redeem with `burn` + `take`
///         directly (R-ESC-2 already-unlocked path, E3b, R-ID-4 "~50 escrows under one unlock").
contract MockIdentityClaims is IUnlockCallback {
    IPoolManager public immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function pay(IArgusV6Escrow escrow, bytes32 key, address recipient, uint256 amount) external {
        escrow.payIdentity(key, recipient, amount);
    }

    function sweep(IArgusV6Escrow escrow, bytes32 key, address to) external returns (uint256) {
        return escrow.emergencySweepIdentity(key, to);
    }

    function payManyInOneUnlock(
        IArgusV6Escrow[] calldata escrows,
        bytes32[] calldata keys,
        address recipient,
        uint256[] calldata amounts
    ) external {
        pm.unlock(abi.encode(escrows, keys, recipient, amounts));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(pm), "pm");
        (IArgusV6Escrow[] memory escrows, bytes32[] memory keys, address recipient, uint256[] memory amounts) =
            abi.decode(data, (IArgusV6Escrow[], bytes32[], address, uint256[]));
        for (uint256 i; i < escrows.length; ++i) {
            escrows[i].payIdentity(keys[i], recipient, amounts[i]);
        }
        return "";
    }
}

/// @notice Stand-in for ArgusV6LaneExecutor (P4): the escrow-facing calls only (R-ESC-7) and the locker add (R-EX-4).
contract MockLaneExecutor {
    function draw(IArgusV6Escrow escrow, uint256 amount, Lane lane) external {
        escrow.drawBudget(amount, lane);
    }

    function refund(IArgusV6Escrow escrow, address quote, Lane lane, uint256 amount) external {
        IERC20(quote).approve(address(escrow), amount);
        escrow.refundBudget(lane, amount);
    }

    /// @notice Plain transfer back (what R-ESC-7 forbids): the escrow books it as income.
    function plainReturn(address quote, address escrow, uint256 amount) external {
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(quote).transfer(escrow, amount);
    }

    function addLiquidity(IArgusV6Locker locker, address c0, uint256 a0, address c1, uint256 a1, uint128 liquidity)
        external
        returns (uint128 added, uint256 used0, uint256 used1)
    {
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        if (a0 != 0) IERC20(c0).transfer(address(locker), a0);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        if (a1 != 0) IERC20(c1).transfer(address(locker), a1);
        return locker.increaseLiquidity(liquidity);
    }
}

/// @notice Mock DEX factories for the four `markPool` kinds (R-TOK-5, R-LC-3), and their pool shapes.
contract MockDexPool {
    address public factory;
    address public token0;
    address public token1;
    uint24 public fee;
    int24 public tickSpacing;

    constructor(address factory_, address a, address b, uint24 fee_, int24 ts_) {
        factory = factory_;
        (token0, token1) = a < b ? (a, b) : (b, a);
        fee = fee_;
        tickSpacing = ts_;
    }
}

/// @notice Exposes `factory()` and the tokens but is NOT the factory's pool (a periphery contract, R-TOK-5).
contract MockPeriphery {
    address public factory;
    address public token0;
    address public token1;

    constructor(address factory_, address a, address b) {
        factory = factory_;
        token0 = a;
        token1 = b;
    }
}

contract MockDexFactory {
    mapping(bytes32 => address) internal pools;

    function register(MockDexPool p) external {
        pools[keccak256(abi.encode(p.token0(), p.token1(), uint256(p.fee()), int256(p.tickSpacing())))] = address(p);
        pools[keccak256(abi.encode(p.token0(), p.token1()))] = address(p);
    }

    function _sorted(address a, address b) internal pure returns (address, address) {
        return a < b ? (a, b) : (b, a);
    }

    function getPair(address a, address b) external view returns (address) {
        (a, b) = _sorted(a, b);
        return pools[keccak256(abi.encode(a, b))];
    }

    function poolByPair(address a, address b) external view returns (address) {
        (a, b) = _sorted(a, b);
        return pools[keccak256(abi.encode(a, b))];
    }

    function getPool(address a, address b, uint24 fee) external view returns (address) {
        (a, b) = _sorted(a, b);
        return pools[keccak256(abi.encode(a, b, uint256(fee), int256(0)))];
    }

    function getPool(address a, address b, int24 ts) external view returns (address) {
        (a, b) = _sorted(a, b);
        return pools[keccak256(abi.encode(a, b, uint256(0), int256(ts)))];
    }
}

/// @notice A `factory()` that returns more than 32 bytes, or a dirty word (R-TOK-5 "exactly 32 bytes").
contract MockBadFactoryReturn {
    uint256 public mode;
    address public token0;
    address public token1;

    constructor(uint256 mode_, address t) {
        mode = mode_;
        token0 = t;
        token1 = t;
    }

    fallback(bytes calldata) external returns (bytes memory) {
        if (mode == 0) return abi.encode(address(0x1234), uint256(1)); // 64 bytes
        if (mode == 1) return abi.encode(uint256(1) << 200 | uint256(uint160(address(0x1234)))); // dirty high bits
        return abi.encode(address(0)); // zero
    }
}

/// @notice A hostile quote: on a transfer to `trigger`, it calls back into `target` with `data` and records the result.
///         Used to prove every escrow fund-mover is `nonReentrant` (R-ESC-8).
contract MockReentrantQuote is MockERC20D {
    address public trigger;
    address public target;
    bytes public data;
    bool public reentered;
    bool public reentryOk;
    bytes public reentryRet;

    constructor() MockERC20D("Hostile", "HOS", 6) {}

    function arm(address trigger_, address target_, bytes calldata data_) external {
        trigger = trigger_;
        target = target_;
        data = data_;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (to == trigger && target != address(0) && !reentered) {
            reentered = true;
            (reentryOk, reentryRet) = target.call(data);
        }
    }
}
