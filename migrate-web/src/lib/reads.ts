/**
 * One consistent read of the migration (and, with a wallet, of that wallet's position), all at one block.
 *
 * R9-18: the immutables (and the chain id and the tokens' metadata) are read once per client and migration and kept; each tick is then one
 * block read and one Multicall3 batch for the migration's state, and one batch for the wallet. Every batched call is at the same block.
 */
import { getAddress, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { ERC20_ABI, MIGRATION_ABI, PHASE } from "./abi";
import { MULTICALL3 } from "./arc";
import { plainText } from "./text";

export interface TokenMeta {
  /** For display: filtered by plainText (controls and bidi overrides removed, capped). Never compare or flag on it. */
  symbol: string;
  decimals: number;
  /** R9-14: the symbol exactly as the token returns it, for checkSymbol. */
  rawSymbol?: string;
}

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
  /** HH5: L as depositNewToken fixed it (0 before), the reserve it bought (L * rate), and what of it is not yet drawn. */
  lateTotal: bigint;
  lateReserveInitial: bigint;
  lateReserve: bigint;
  /** HH3: the balance checkpoints the Safe has uploaded, in index order. Empty until the first: late claims refuse until then. HH5: each
   *  carries the lateTotal it stated; depositNewToken uses the latest. */
  eligibilityRoots: ReadonlyArray<{ root: Hex; checkpointBlock: bigint; lateTotal: bigint }>;
  old: TokenMeta;
  fresh: TokenMeta | null;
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

/** ArgusMigration's immutables (contracts-migrate/src/ArgusMigration.sol: `immutable`). Read once. */
const IMMUTABLES = ["portal", "oldToken", "quoteToken", "sourcePool", "depositDuration", "claimDuration", "cancelGrace", "latePenaltyBps"] as const;
/** Everything else the page shows: read every tick, in one batch. */
const STATE = ["phase", "owner", "newToken", "merkleRoot", "snapshotBlock", "snapshotUri", "depositEnd", "claimStart", "burnAt", "rateWad", "totalDeposited", "withdrawnAmount", "newTokenDeposited", "outstanding", "totalClaimed", "totalRefunded", "totalLateDeposited", "totalLatePaid", "totalPenaltyHeld", "lateTotal", "lateReserveInitial", "lateReserve", "eligibilityRootCount"] as const;

interface Fixed {
  chainId: number;
  values: Record<(typeof IMMUTABLES)[number], unknown>;
  old: TokenMeta;
}

type Call = { address: Address; abi: Abi; functionName: string; args?: readonly unknown[] };
/** One Multicall3 batch at one block. Any failing call fails the batch: nothing is shown from a partial read. */
const batch = (client: PublicClient, contracts: Call[], blockNumber?: bigint) => client.multicall({ contracts: contracts as never, allowFailure: false, multicallAddress: MULTICALL3, ...(blockNumber === undefined ? {} : { blockNumber }) }) as Promise<unknown[]>;

/** Kept per client, then per address. A failed read is dropped, so the next tick tries again. */
const fixedCache = new WeakMap<object, Map<string, Promise<Fixed>>>();
const metaCache = new WeakMap<object, Map<string, Promise<TokenMeta>>>();
function cached<T>(store: WeakMap<object, Map<string, Promise<T>>>, client: object, key: string, load: () => Promise<T>): Promise<T> {
  let m = store.get(client);
  if (!m) store.set(client, (m = new Map()));
  let p = m.get(key);
  if (!p) {
    p = load();
    m.set(key, p);
    p.catch(() => m!.delete(key));
  }
  return p;
}

const metaOf = (raw: unknown, decimals: unknown): TokenMeta => {
  const rawSymbol = typeof raw === "string" ? raw : String(raw ?? "");
  return { symbol: plainText(rawSymbol, 16), rawSymbol, decimals: Number(decimals) };
};

/** A token's symbol and decimals, read once. */
const tokenMeta = (client: PublicClient, token: Address) =>
  cached(metaCache, client, token, async () => {
    const [symbol, decimals] = await batch(client, [
      { address: token, abi: ERC20_ABI, functionName: "symbol" },
      { address: token, abi: ERC20_ABI, functionName: "decimals" },
    ]);
    return metaOf(symbol, decimals);
  });

const fixedOf = (client: PublicClient, migration: Address) =>
  cached(fixedCache, client, migration, async () => {
    const [chainId, values] = await Promise.all([client.getChainId(), batch(client, IMMUTABLES.map((functionName) => ({ address: migration, abi: MIGRATION_ABI, functionName })))]);
    const v = Object.fromEntries(IMMUTABLES.map((n, i) => [n, values[i]])) as Fixed["values"];
    return { chainId, values: v, old: await tokenMeta(client, getAddress(v.oldToken as Address)) };
  });

export async function readMigration(client: PublicClient, migration: Address): Promise<MigrationState> {
  const [fixed, block] = await Promise.all([fixedOf(client, migration), client.getBlock()]);
  const blockNumber = block.number;
  const values = await batch(client, STATE.map((functionName) => ({ address: migration, abi: MIGRATION_ABI, functionName })), blockNumber);
  const v = Object.fromEntries(STATE.map((n, i) => [n, values[i]])) as Record<(typeof STATE)[number], unknown>;
  const f = fixed.values;
  const newToken = getAddress(v.newToken as Address);
  // HH3: every uploaded root, at the same block. At most 8 (MAX_ELIGIBILITY_ROOTS).
  const rootCount = Number(v.eligibilityRootCount as bigint);
  const roots = rootCount === 0 ? [] : ((await batch(client, Array.from({ length: rootCount }, (_, i) => ({ address: migration, abi: MIGRATION_ABI, functionName: "eligibilityRoots", args: [BigInt(i)] })), blockNumber)) as Array<readonly [Hex, bigint, bigint]>);
  return {
    block: blockNumber,
    now: block.timestamp,
    chainId: fixed.chainId,
    phase: Number(v.phase),
    owner: getAddress(v.owner as Address),
    portal: getAddress(f.portal as Address),
    oldToken: getAddress(f.oldToken as Address),
    quoteToken: getAddress(f.quoteToken as Address),
    sourcePool: getAddress(f.sourcePool as Address),
    newToken,
    depositDuration: BigInt(f.depositDuration as bigint),
    claimDuration: BigInt(f.claimDuration as bigint),
    cancelGrace: BigInt(f.cancelGrace as bigint),
    latePenaltyBps: Number(f.latePenaltyBps),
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
    lateTotal: v.lateTotal as bigint,
    lateReserveInitial: v.lateReserveInitial as bigint,
    lateReserve: v.lateReserve as bigint,
    eligibilityRoots: roots.map(([root, checkpointBlock, lateTotal]) => ({ root, checkpointBlock: BigInt(checkpointBlock), lateTotal: BigInt(lateTotal) })),
    old: fixed.old,
    fresh: newToken === ZERO ? null : await tokenMeta(client, newToken),
  };
}

export async function readWallet(client: PublicClient, migration: Address, m: MigrationState, wallet: Address): Promise<WalletState> {
  const mine = (functionName: string): Call => ({ address: migration, abi: MIGRATION_ABI, functionName, args: [wallet] });
  const entitled = m.phase === PHASE.Claiming || m.phase === PHASE.Burned;
  const calls: Call[] = [
    { address: m.oldToken, abi: ERC20_ABI, functionName: "balanceOf", args: [wallet] },
    { address: m.oldToken, abi: ERC20_ABI, functionName: "allowance", args: [wallet, migration] },
    mine("deposited"),
    mine("lateDeposited"),
    mine("claimed"),
    mine("refunded"),
    ...(entitled ? [mine("entitlementOf")] : []),
    ...(m.fresh ? [{ address: m.newToken, abi: ERC20_ABI, functionName: "balanceOf", args: [wallet] } as Call] : []),
  ];
  const r = await batch(client, calls, m.block);
  const [oldBalance, oldAllowance, deposited, lateDeposited, claimed, refunded] = r as [bigint, bigint, bigint, bigint, boolean, boolean];
  let i = 6;
  const entitlement = entitled ? (r[i++] as bigint) : 0n;
  const newBalance = m.fresh ? (r[i++] as bigint) : 0n;
  return { address: wallet, oldBalance, oldAllowance, deposited, lateDeposited, entitlement, claimed, refunded, newBalance };
}
