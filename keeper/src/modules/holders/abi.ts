import { parseAbi } from 'viem';
/** Source: contracts-ark/src/ArgusV4RewardTracker6.sol, used by both Token6/7. */
export const TRACKER = parseAbi([
    'event ShareUpdated(address indexed user,uint256 oldShare,uint256 newShare)',
    'event Paid(address indexed user,address indexed destination,uint256 amount)',
    'event Deposited(uint256 amount,uint256 accPerShareX128)',
    'event DepositHeldReleased(uint256 amount,uint256 totalShares)',
    'function token() view returns (address)',
    'function payoutAsset() view returns (address)',
    'function payoutDecimals() view returns (uint8)',
    'function accountedBalance() view returns (uint256)',
    'function heldPayout() view returns (uint256)',
    'function heldSince() view returns (uint64)',
    'function totalShares() view returns (uint256)',
    'function HELD_FLUSH_MAX_WAIT() view returns (uint256)',
    'function HELD_FLUSH_MIN_SHARE_BPS() view returns (uint16)',
    'function withdrawableOf(address) view returns (uint256)',
    'function syncDeposit() returns (uint256)',
    'function flushBank() returns (uint256)',
    'function distribute(address[]) returns (uint256)',
]);
