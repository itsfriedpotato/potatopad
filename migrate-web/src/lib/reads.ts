/** One consistent read of the migration (and, with a wallet, of that wallet's position), all at one block. */
import { getAddress, type Address, type Hex, type PublicClient } from "viem";
import { ERC20_ABI, MIGRATION_ABI, PHASE } from "./abi";
import { plainText } from "./text";

export interface MigrationState {
  block: bigint;
  now: bigint;
  chainId: number;
  phase: number;
  owner: Address;
  portal: Address;
  oldToken: Address;
  quoteToken: Address;
  sourcePool: Address;
  poolManager: Address;
  newToken: Address;
  depositDuration: bigint;
  claimDuration: bigint;
  cancelGrace: bigint;
  latePenaltyBps: number;
  merkleRoot: Hex;
  snapshotBlock: bigint;
  snapshotUri: string;
  depositEnd: bigint;
  claimStart: bigint;
  burnAt: bigint;
  rateWad: bigint;
  totalDeposited: bigint;
  withdrawnAmount: bigint;
  newTokenDeposited: bigint;
  outstanding: bigint;
  totalClaimed: bigint;
  totalRefunded: bigint;
  totalLateDeposited: bigint;
  totalLatePaid: bigint;
  totalPenaltyHeld: bigint;
  old: { symbol: string; decimals: number };
  fresh: { symbol: string; decimals: number } | null;
}

export interface WalletState {
  address: Address;
  oldBalance: bigint;
  oldAllowance: bigint;
  deposited: bigint;
  lateDeposited: bigint;
  entitlement: bigint;
  claimed: boolean;
  refunded: boolean;
  newBalance: bigint;
}

const ZERO = "0x0000000000000000000000000000000000000000";

export async function readMigration(client: PublicClient, migration: Address): Promise<MigrationState> {
  const block = await client.getBlock();
  const blockNumber = block.number;
  const r = <T>(functionName: string, args?: readonly unknown[]) => client.readContract({ address: migration, abi: MIGRATION_ABI, functionName, args, blockNumber }) as Promise<T>;
  const names = ["phase", "owner", "portal", "oldToken", "quoteToken", "sourcePool", "poolManager", "newToken", "depositDuration", "claimDuration", "cancelGrace", "latePenaltyBps", "merkleRoot", "snapshotBlock", "snapshotUri", "depositEnd", "claimStart", "burnAt", "rateWad", "totalDeposited", "withdrawnAmount", "newTokenDeposited", "outstanding", "totalClaimed", "totalRefunded", "totalLateDeposited", "totalLatePaid", "totalPenaltyHeld"] as const;
  const values = await Promise.all(names.map((n) => r<unknown>(n)));
  const v = Object.fromEntries(names.map((n, i) => [n, values[i]])) as Record<(typeof names)[number], unknown>;
  const tokenMeta = async (token: Address) => {
    const [symbol, decimals] = await Promise.all([client.readContract({ address: token, abi: ERC20_ABI, functionName: "symbol", blockNumber }), client.readContract({ address: token, abi: ERC20_ABI, functionName: "decimals", blockNumber })]);
    return { symbol: plainText(symbol, 16), decimals: Number(decimals) };
  };
  const newToken = getAddress(v.newToken as Address);
  return {
    block: blockNumber,
    now: block.timestamp,
    chainId: await client.getChainId(),
    phase: Number(v.phase),
    owner: getAddress(v.owner as Address),
    portal: getAddress(v.portal as Address),
    oldToken: getAddress(v.oldToken as Address),
    quoteToken: getAddress(v.quoteToken as Address),
    sourcePool: getAddress(v.sourcePool as Address),
    poolManager: getAddress(v.poolManager as Address),
    newToken,
    depositDuration: BigInt(v.depositDuration as bigint),
    claimDuration: BigInt(v.claimDuration as bigint),
    cancelGrace: BigInt(v.cancelGrace as bigint),
    latePenaltyBps: Number(v.latePenaltyBps),
    merkleRoot: v.merkleRoot as Hex,
    snapshotBlock: BigInt(v.snapshotBlock as bigint),
    snapshotUri: plainText(v.snapshotUri, 512),
    depositEnd: v.depositEnd as bigint,
    claimStart: v.claimStart as bigint,
    burnAt: v.burnAt as bigint,
    rateWad: v.rateWad as bigint,
    totalDeposited: v.totalDeposited as bigint,
    withdrawnAmount: v.withdrawnAmount as bigint,
    newTokenDeposited: v.newTokenDeposited as bigint,
    outstanding: v.outstanding as bigint,
    totalClaimed: v.totalClaimed as bigint,
    totalRefunded: v.totalRefunded as bigint,
    totalLateDeposited: v.totalLateDeposited as bigint,
    totalLatePaid: v.totalLatePaid as bigint,
    totalPenaltyHeld: v.totalPenaltyHeld as bigint,
    old: await tokenMeta(getAddress(v.oldToken as Address)),
    fresh: newToken === ZERO ? null : await tokenMeta(newToken),
  };
}

export async function readWallet(client: PublicClient, migration: Address, m: MigrationState, wallet: Address): Promise<WalletState> {
  const blockNumber = m.block;
  const r = <T>(functionName: string) => client.readContract({ address: migration, abi: MIGRATION_ABI, functionName, args: [wallet], blockNumber }) as Promise<T>;
  const [oldBalance, oldAllowance, deposited, lateDeposited, entitlement, claimed, refunded, newBalance] = await Promise.all([
    client.readContract({ address: m.oldToken, abi: ERC20_ABI, functionName: "balanceOf", args: [wallet], blockNumber }),
    client.readContract({ address: m.oldToken, abi: ERC20_ABI, functionName: "allowance", args: [wallet, migration], blockNumber }),
    r<bigint>("deposited"),
    r<bigint>("lateDeposited"),
    m.phase === PHASE.Claiming || m.phase === PHASE.Burned ? r<bigint>("entitlementOf") : Promise.resolve(0n),
    r<boolean>("claimed"),
    r<boolean>("refunded"),
    m.fresh ? client.readContract({ address: m.newToken, abi: ERC20_ABI, functionName: "balanceOf", args: [wallet], blockNumber }) : Promise.resolve(0n),
  ]);
  return { address: wallet, oldBalance, oldAllowance, deposited, lateDeposited, entitlement, claimed, refunded, newBalance };
}
