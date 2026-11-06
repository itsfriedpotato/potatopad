import { parseAbi } from 'viem';
// Minimal interfaces transcribed from source12535a83; hashes recorded in GK-10_SOURCES.json.
export const READ = parseAbi([
    'event Launched(address indexed token,address indexed creator,address hook,address escrow,address locker,uint256 positionId,int24 tickStart,int24 tickBond)',
    'event Transfer(address indexed from,address indexed to,uint256 value)',
    'function launchCount() view returns(uint256)',
    'function launches(address) view returns(address hook,address escrow,address locker,uint256 positionId,int24 tickStart,int24 tickBond,bool tokenIsToken0)',
    'function burnExecutor() view returns(address)', 'function liquidityExecutor() view returns(address)',
    'function lockExecutor() view returns(address)', 'function poolManager() view returns(address)',
    'function token() view returns(address)', 'function hook() view returns(address)', 'function locker() view returns(address)',
    'function quoteAsset() view returns(address)', 'function payoutAsset() view returns(address)',
    'function decimals() view returns(uint8)', 'function poolId() view returns(bytes32)',
    'function owedTreasury() view returns(uint256)', 'function owedCreator() view returns(uint256)',
    'function budgetBurn() view returns(uint256)', 'function budgetLiquidity() view returns(uint256)',
    'function budgetLock() view returns(uint256)', 'function rawLiability() view returns(uint256)',
    'function pendingOf(address) view returns(uint256)',
]);
export const ACTIONS = parseAbi([
    'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }',
    'function claimTreasury() returns(uint256)',
    'function claimDividendsFor(address holder) returns(uint256)',
    'function buyAndBurn(address escrow,PoolKey key,uint256 amountQuote) returns(uint256)',
    'function buyAndAdd(address escrow,address locker,PoolKey key,uint256 amountQuote) returns(uint128)',
    'function buyAndLock(address escrow,PoolKey key,uint256 amountQuote) returns(uint256)',
    'event TreasuryClaimed(uint256 amountQuote)',
    'event DividendClaimed(address indexed holder,uint256 owedQuote,uint256 paidPayout,bool paidInQuoteFallback)',
    'event Burned(address indexed token,uint256 quoteSpent,uint256 tokensBurned,int24 tickBefore,int24 tickAfter)',
    'event LiquidityAdded(address indexed token,uint256 quoteDrawn,uint256 tokenBought,uint128 liquidityAdded)',
    'event BoughtAndLocked(address indexed token,uint256 quoteSpent,uint256 tokensLocked,uint256 totalLocked,int24 tickBefore,int24 tickAfter)',
    'error PriceMovedTooFar(int24 before,int24 after_)',
    'error FillBelowReference(uint256 got,uint256 want)',
]);
export const FIELDS = ['owedTreasury', 'owedCreator', 'budgetBurn', 'budgetLiquidity', 'budgetLock', 'rawLiability'] as const;
export type Field = typeof FIELDS[number];
