// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/*
 * SOAK HARNESS ONLY — never deployed anywhere but a local anvil the harness itself started.
 *
 * The narrowest faithful stand-ins for the Portal 9 contracts the keeper's crank path reads and calls.
 * The real ArgusV6 contracts cannot be deployed without compiling the Portal 9 tree and a Uniswap v4
 * stack, which this run may not do. Every function and event the keeper touches keeps the exact
 * selector, argument and return layout of the committed ABI (keeper/abi/p9/ArgusV6*.json), so the
 * keeper's encoders, decoders, semantic verifier and receipt proofs run unmodified. Economics are NOT
 * modelled: no swaps, no pricing, no tax, no v4 pool. What is modelled is "work owed" that the keeper
 * must discover through views and settle exactly once:
 *   - LaneExecutor.crankBuy / crankLiquidity consume an escrow lane budget  -> Cranked or CrankSkipped
 *   - Escrow.claimDividendsFor consumes a holder's pending dividend          -> DividendClaimed
 *   - Escrow.claimCreatorLeg consumes an epoch leg                           -> CreatorClaimed
 *   - Escrow.pushTreasury consumes treasury/forfeit/surplus owed             -> TreasuryPushed
 *   - FeeRouter.distribute / withdraw, TakeoverDesk.expire                   -> Distributed / Withdrawn / Expired
 * A keeper call that finds nothing owed changes nothing and emits nothing (a silent no-op), and each
 * contract counts those in `noops`. A no-op from a keeper wallet is a duplicate action by definition.
 * Every amount the workload creates is added to `created`, every amount the keeper settles to
 * `settled`, so lost work is created - settled after the drain.
 */

contract SoakPoolManager {
    // FeeRouter.treasury() reads ERC-6909 claims; none are minted here.
    function balanceOf(address, uint256) external pure returns (uint256) { return 0; }
    // P9Monitor.lanes reads slot0 of the launch pool: a fixed sqrtPriceX96 of 2^96 (price 1).
    function extsload(bytes32) external pure returns (bytes32) { return bytes32(uint256(1) << 96); }
    function getPositionLiquidity(uint256) external pure returns (uint128) { return 1e18; }
}

contract SoakIdentityClaims {}

contract SoakQuote {
    mapping(address => uint256) public balanceOf;
    function mint(address to, uint256 amount) external { balanceOf[to] += amount; }
    function burnFrom(address from, uint256 amount) external { balanceOf[from] -= amount; }
}

contract SoakRegistry {
    // CreatorRegistry
    address public immutable creator;
    address public immutable payee;
    constructor(address creator_, address payee_) { creator = creator_; payee = payee_; }
    function creatorOfRecord(address) external view returns (address) { return creator; }
    function payeesOf(address) external view returns (address[] memory payees) { payees = new address[](1); payees[0] = payee; }
    function identityKeyOf(address) external pure returns (bytes32) { return bytes32(0); }
    function lastActive(address) external view returns (uint64) { return uint64(block.timestamp); }
    // QuoteRegistry: a plain (non-basket) USD quote with no registered price pools.
    struct PricePool { address reader; bool currentPriceOnly; bytes32 kind; address pool; bytes32 poolId; bool quoteIsToken0; uint8 usdDecimals; uint32 twapWindow; uint128 minLiquidity; }
    function kind(address) external pure returns (uint8) { return 0; }
    function basketParts(address) external pure returns (address[] memory cs, uint256[] memory us) { cs = new address[](0); us = new uint256[](0); }
    function isUsd(address) external pure returns (bool) { return true; }
    function pricePools(address) external pure returns (PricePool[] memory pools, uint16 maxDeviationBps) { pools = new PricePool[](0); maxDeviationBps = 0; }
    function priceVenues(address) external pure returns (bool approved, bytes32 kind_) { return (false, bytes32(0)); }
    // LineControl
    function dexFactories(address) external pure returns (bool approved, uint8 kind_) { return (false, 0); }
}

contract SoakHook {
    event FeeBooked(bytes32 indexed poolId, bool isBuy, bool exactInput, uint256 fee, uint256 toEscrow, uint256 toRouter, uint256 reclassified, uint256 surcharge);
    function effectiveRefTick() external pure returns (int24) { return 0; }
    function totalFeeBps() external pure returns (uint16, uint16) { return (100, 100); }
    // Workload: a "trade" that books a fee, so the keeper's head follower marks the launch dirty.
    function book(bytes32 poolId, uint256 fee) external { emit FeeBooked(poolId, true, true, fee, fee, 0, 0, 0); }
}

contract SoakToken {
    event Transfer(address indexed from, address indexed to, uint256 value);
    event PoolMarked(address indexed pool, address indexed factory, uint256 forfeitRaw);
    address public immutable portal;
    address public escrow;
    mapping(address => uint256) public balanceOf;
    mapping(address => uint256) public pendingOf;
    mapping(address => bool) public isExcluded;
    uint256 public rawLiability;
    constructor() { portal = msg.sender; }
    function bind(address escrow_) external { require(msg.sender == portal && escrow == address(0)); escrow = escrow_; }
    // Workload: holder movement (feeds the keeper's holder follower) and dividend accrual.
    function mint(address to, uint256 amount) external { balanceOf[to] += amount; emit Transfer(address(0), to, amount); }
    function transfer(address to, uint256 amount) external returns (bool) { balanceOf[msg.sender] -= amount; balanceOf[to] += amount; emit Transfer(msg.sender, to, amount); return true; }
    function accrue(address holder, uint256 raw) external { pendingOf[holder] += raw; rawLiability += raw; }
    function take(address holder) external returns (uint256 raw) { require(msg.sender == escrow); raw = pendingOf[holder]; pendingOf[holder] = 0; rawLiability -= raw; }
    function markPool(address a) external { if (isExcluded[a]) return; isExcluded[a] = true; emit PoolMarked(a, address(0), 0); }
}

contract SoakEscrow {
    event TreasuryPushed(uint256 amount, uint256 poolForfeit);
    event DividendClaimed(address indexed holder, address indexed caller, uint256 amount);
    event CreatorClaimed(address indexed token, uint256 indexed leg, address indexed payee, address caller, uint256 amount, bool selfActive, bool byCreatorOfRecord);
    address public immutable token;
    address public immutable executor;
    address public immutable payee;
    uint256 public minCrankRaw = 1000;
    mapping(uint8 => uint256) public laneBudget;
    mapping(uint8 => uint256) public laneAccrued;
    uint256 public dividendSpent;
    uint256 public creatorAccrued;
    uint256 public creatorDrawn;
    uint256 public owedTreasury;
    uint256 public poolForfeitOwed;
    uint256 public dividendSurplusOwed;
    uint256 public claims6909;
    uint256 public currentEpoch;
    mapping(uint256 => uint256) public legOwedRaw;
    // Harness accounting: created and settled raw amounts, keeper calls that found nothing owed.
    uint256 public created;
    uint256 public settled;
    uint256 public noops;
    constructor(address token_, address executor_, address payee_) { token = token_; executor = executor_; payee = payee_; }

    function epochInfo(uint256 epoch) external view returns (uint8 mode, uint256 accruedPlusCarryIn, address[] memory payees, uint16[] memory bps) {
        payees = new address[](1); payees[0] = payee; bps = new uint16[](1); bps[0] = 10000;
        return (0, legOwedRaw[epoch], payees, bps);
    }
    function legOwed(uint256 epoch, uint256 i) external view returns (address payee_, uint16 bps, uint256 owed) {
        return (payee, 10000, i == 0 ? legOwedRaw[epoch] : 0);
    }
    // Workload
    function fund(uint8 lane, uint256 raw) external { laneBudget[lane] += raw; created += raw; }
    function accrueCreator(uint256 raw) external { legOwedRaw[currentEpoch] += raw; creatorAccrued += raw; created += raw; }
    function rollEpoch() external { currentEpoch += 1; }
    function accrueTreasury(uint256 raw) external { owedTreasury += raw; created += raw; }
    function accrueDividend(address holder, uint256 raw) external { SoakToken(token).accrue(holder, raw); laneAccrued[2] += raw; created += raw; }
    // Keeper
    function consume(uint8 group) external returns (uint256 raw) {
        require(msg.sender == executor);
        if (group == 0) { raw = laneBudget[1]; laneBudget[1] = 0; } // lane removal: BUY = burn only
        else { raw = laneBudget[3]; laneBudget[3] = 0; }
        settled += raw;
    }
    function countNoop() external { require(msg.sender == executor); noops += 1; }
    function claimDividendsFor(address holder) external returns (uint256 paid) {
        paid = SoakToken(token).take(holder);
        if (paid == 0) { noops += 1; return 0; }
        dividendSpent += paid; settled += paid;
        emit DividendClaimed(holder, msg.sender, paid);
    }
    function claimCreatorLeg(uint256 epoch, uint256 i) external returns (uint256 paid) {
        paid = i == 0 ? legOwedRaw[epoch] : 0;
        if (paid == 0) { noops += 1; return 0; }
        legOwedRaw[epoch] = 0; creatorDrawn += paid; settled += paid;
        emit CreatorClaimed(token, i, payee, msg.sender, paid, false, false);
    }
    function pushTreasury() external {
        uint256 amount = owedTreasury + dividendSurplusOwed; uint256 forfeit = poolForfeitOwed;
        if (amount + forfeit == 0) { noops += 1; return; }
        owedTreasury = 0; dividendSurplusOwed = 0; poolForfeitOwed = 0; settled += amount + forfeit;
        emit TreasuryPushed(amount, forfeit);
    }
}

contract SoakExecutor {
    event Cranked(address indexed token, uint8 indexed group, int24 refTick, int24 anchorTickUp, uint256 bucketCharge, uint256 bucketLevel);
    event CrankSkipped(address indexed token, uint8 indexed group, uint8 reason);
    address public immutable poolManager;
    address public immutable positionManager;
    mapping(address => address) public escrowOf;
    mapping(address => uint32[2]) internal last;
    address public immutable portal;
    constructor(address manager) { poolManager = manager; positionManager = manager; portal = msg.sender; }
    function bind(address token, address escrow) external { require(msg.sender == portal); escrowOf[token] = escrow; }
    function launchState(address token) external view returns (uint160, uint32, uint32, uint32) { return (0, 0, last[token][0], last[token][1]); }
    function bucketState(address) external pure returns (uint32, uint32, uint32, uint64) { return (0, 0, 0, 0); }
    function bucketLevelsNow(address) external pure returns (uint256 levelBuy, uint256 levelLiq, uint256 capBuy, uint256 capLiq) { return (type(uint128).max, type(uint128).max, type(uint128).max, type(uint128).max); }
    function theta(uint16, uint16) external pure returns (uint256) { return 0; }
    function crankBuy(address token) external { _crank(token, 0); }
    function crankLiquidity(address token) external { _crank(token, 1); }
    function _crank(address token, uint8 group) internal {
        SoakEscrow e = SoakEscrow(escrowOf[token]);
        uint256 budget = group == 0 ? e.laneBudget(1) : e.laneBudget(3);
        // Source-pinned K = 10 blocks between cranks of one group (reason 1 RATE); dust is reason 0.
        if (block.number < uint256(last[token][group]) + 10) { e.countNoop(); emit CrankSkipped(token, group, 1); return; }
        if (budget == 0 || budget < e.minCrankRaw()) { e.countNoop(); emit CrankSkipped(token, group, 0); return; }
        uint256 raw = e.consume(group);
        last[token][group] = uint32(block.number);
        emit Cranked(token, group, 0, 0, raw, 0);
    }
}

contract SoakRouter {
    event Redeemed(address indexed quote, uint256 amount);
    event Distributed(address indexed token, uint256 amount, uint256 toBuyback, uint256 toTeam, uint16 buybackBps);
    event Withdrawn(uint8 indexed leg, address indexed token, address indexed wallet, uint256 amount);
    address public immutable poolManager;
    mapping(address => uint256) public allocated;
    mapping(uint8 => mapping(address => uint256)) public pending;
    uint256 public created;
    uint256 public settled;
    uint256 public noops;
    constructor(address manager) { poolManager = manager; }
    // Workload: fees arrive at the router as quote balance above `allocated`.
    function arrive(address quote, uint256 raw) external { SoakQuote(quote).mint(address(this), raw); created += raw; }
    function distribute(address token) external {
        uint256 amount = SoakQuote(token).balanceOf(address(this)) - allocated[token];
        if (amount == 0) { noops += 1; return; }
        allocated[token] += amount; pending[0][token] += amount / 2; pending[1][token] += amount - amount / 2;
        emit Distributed(token, amount, amount / 2, amount - amount / 2, 5000);
    }
    function withdraw(uint8 leg, address token) external {
        uint256 amount = pending[leg][token];
        if (amount == 0) { noops += 1; return; }
        pending[leg][token] = 0; allocated[token] -= amount; SoakQuote(token).burnFrom(address(this), amount); settled += amount;
        emit Withdrawn(leg, token, address(0xdead), amount);
    }
    function redeem(address) external { noops += 1; }
    function sweepNativeDust() external { noops += 1; }
}

contract SoakDesk {
    event Expired(uint256 indexed appId);
    event RouterFeesWithdrawn(address indexed router, uint256 amount);
    struct Snap { uint16 holdBps; uint16 burnBps; uint64 lapse; uint64 minAge; uint64 inactivityWindow; uint256 fee; }
    struct App { address token; uint64 appliedAt; uint8 status; address applicant; uint256 deposit; Snap snap; }
    mapping(uint256 => App) internal apps;
    mapping(address => uint256[]) internal open;
    uint256 public nextId = 1;
    uint256 public created;
    uint256 public settled;
    uint256 public noops;
    uint256 public routerFeesOwed;
    function pendingOf(address token) external view returns (uint256[] memory) { return open[token]; }
    function applicationOf(uint256 appId) external view returns (App memory) { return apps[appId]; }
    function isContested(address token) external view returns (bool) { return open[token].length > 0; }
    // Workload: an application that has already lapsed, so the keeper must expire it.
    function apply_(address token) external returns (uint256 id) {
        id = nextId++;
        apps[id] = App(token, uint64(block.timestamp), 1, msg.sender, 0, Snap(0, 0, 0, 0, 0, 0));
        open[token].push(id); created += 1;
    }
    function expire(uint256 appId) external {
        App storage a = apps[appId];
        if (a.status != 1) { noops += 1; return; }
        a.status = 4; settled += 1; // EXPIRED (IArgusV6TakeoverDesk.Status: 3 is REJECTED)
        uint256[] storage ids = open[a.token];
        for (uint256 i = 0; i < ids.length; i++) if (ids[i] == appId) { ids[i] = ids[ids.length - 1]; ids.pop(); break; }
        emit Expired(appId);
    }
    function withdrawRouterFees() external { noops += 1; }
}

contract SoakPortal {
    event Launched(address indexed token, address indexed creator, address indexed quote, bytes32 poolId, address hook, address escrow, address locker, uint256 positionId, uint8 payoutMode, bytes32 payoutHash, bytes32 identityKey, uint16 buyTax, uint16 sellTax, uint16[4] alloc, uint16 treasuryBps, int24 tickStart, int24 tickBond, uint256 quotePriceUsd, uint256 launchFee, address launcher);
    struct Launch { address hook; address escrow; address locker; address quote; bytes32 poolId; uint256 positionId; int24 tickStart; int24 tickBond; bool tokenIsToken0; }
    address[] internal tokens;
    mapping(address => Launch) internal records;
    SoakExecutor public immutable executor;
    address public immutable hook;
    address public immutable quote;
    address public immutable payee;
    constructor(address hook_, address quote_, address payee_, address manager) {
        hook = hook_; quote = quote_; payee = payee_; executor = new SoakExecutor(manager);
    }
    function launchCount() external view returns (uint256) { return tokens.length; }
    function tokenAt(uint256 i) external view returns (address) { return tokens[i]; }
    function launches(address token) external view returns (Launch memory) { return records[token]; }
    /// Workload. CREATE2 on `salt` only: the same salt yields the same token and escrow addresses whatever
    /// the record says, so a reorg can replace a launch (new salt) or change its record in place (same
    /// salt, new positionId), which is the Q1 case.
    function soakLaunch(bytes32 salt, uint256 positionId) external returns (address token) {
        SoakToken t = new SoakToken{salt: salt}();
        SoakEscrow e = new SoakEscrow{salt: salt}(address(t), address(executor), payee);
        t.bind(address(e));
        executor.bind(address(t), address(e));
        token = address(t);
        bytes32 poolId = keccak256(abi.encode(token));
        records[token] = Launch(hook, address(e), address(0x10c4), quote, poolId, positionId, -1, 1, true);
        tokens.push(token);
        uint16[4] memory alloc;
        emit Launched(token, msg.sender, quote, poolId, hook, address(e), address(0x10c4), positionId, 0, bytes32(0), bytes32(0), 100, 100, alloc, 0, -1, 1, 1e18, 0, msg.sender);
    }
}
