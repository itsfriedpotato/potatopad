// SERVER ONLY. The collect keeper — it REALIZES fees the pads have already earned.
//
// Trading fees accrue INSIDE each launch's locked Uniswap v3 position and only
// move when someone calls `collect(positionId)` on that pad's PotatoFeeLocker.
// Nothing in the product ever called it, so the launchpad's half sits unrealized
// on-chain (the fee audit measured ~0.077 ETH). This module is the crank.
//
// `collect()` is PERMISSIONLESS and its payouts do not depend on msg.sender: it
// pulls the fees to the locker, auto-pushes the treasury share to the treasury
// wallet, streams the holders' slice, credits the creator's half as a claimable
// balance, and burns the launched-token side. So any funded wallet can run this
// and the money still lands with the right parties — the keeper key is a
// disposable gas-only wallet, never the treasury or deployer key.
//
// HOW POSITIONS ARE FOUND (deviation from contracts/scripts/collect-all-fees.ts):
// the script scans `TokenCreated` logs from block 0 on every pad. That is a
// thousands-of-requests walk on a 0.1s-block chain and cannot live inside a
// request. Instead every locker's positions are enumerated straight off the NPM
// (ERC721Enumerable: balanceOf + tokenOfOwnerByIndex), the way
// contracts/scripts/treasury-pending.ts already does against these same lockers.
// It is both cheaper (a handful of batched eth_calls) and strictly more complete
// — the locker holds every position it was ever registered, no log gaps.
//
// Everything is best-effort: a failed read degrades the sweep (fewer positions
// collected) rather than throwing, and the send loop never aborts on error, so a
// partial run still reports the hashes of the gas it already spent.
import {
  createPublicClient,
  createWalletClient,
  decodeFunctionResult,
  encodeFunctionData,
  formatEther,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
  type Transport,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  WETH_ADDRESSES,
  ZERO_ADDRESS,
  allPadDeployments,
  feeBufferBps,
  robinhoodChain,
} from "@/lib/config";
import { serverTransport } from "@/lib/serverRpc";

/** The only chain with lockers earning fees. */
const CHAIN_ID = robinhoodChain.id; // 4663

/** Canonical Multicall3 (same address the chain config already batches reads through). */
const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";

/**
 * Every pad that ever launched a token, as a floor under the config-derived list.
 * Ported from contracts/scripts/collect-all-fees.ts; the union with
 * {allPadDeployments} adds the newest direct pad (0x88bb90…Ca07), which that
 * script's hand-maintained list omits. That pad's locker holds no positions today
 * (it launched none before the curve pad took over), so the union costs one extra
 * read and covers us if it ever does.
 */
const FALLBACK_PADS: Address[] = [
  "0xbE2aCD9044516399aa4C697c299571664fBe9d4B", // curve (active)
  "0x1651056D39141717179581fF5305b0EF45C68241", // curve
  "0x00623884A6F2F2D07F805264D39b1c19e0F3194a", // curve
  "0x94085E08B91dA3cB974c14FE6d51B20a014b6069", // curve
  "0x88eB8F4aC925C0a6b5501da0eb7E202a036EA338", // direct
  "0xe26e17B552A3f0361b0546443FFe58F7cF509001", // direct
  "0x67225AC6ba037aA220F68e5aAA2b49Be4B0863E8", // direct
  "0x12A075A946c790F05a23d2DcEa70B207DB23D91F", // direct
  "0xc12723c251dABcBe10c4F44060A6AE6b5E96a79d", // direct
];

/** Default treasury cut when a locker predates `treasuryShareBps` (50/50). */
const DEFAULT_TREASURY_BPS = 5_000n;
const BPS = 10_000n;

/** Positions per simulating eth_call. Each collect is an NPM collect + WETH
 *  transfer + treasury push + optional holder stream + burn, so a big batch trips
 *  node eth_call gas caps; a failed chunk retries position-by-position. */
const SIMULATE_CHUNK = 6;
/** Positions per SENT aggregate3. Deliberately conservative: this crank has never
 *  run on mainnet, so the block gas limit is unproven here. A batch whose gas
 *  cannot be estimated is halved and retried rather than dropped. */
const SEND_CHUNK = 10;
/** Wall-clock budget for the send loop. Whatever landed is still reported. */
const SEND_BUDGET_MS = 120_000;
/** Sanity ceiling on the per-locker NFT fan-out. */
const MAX_POSITIONS_PER_LOCKER = 1_500;

const PAD_ABI = parseAbi(["function locker() view returns (address)"]);

const LOCKER_ABI = parseAbi([
  "function positionManager() view returns (address)",
  "function treasuryShareBps(uint256 tokenId) view returns (uint256)",
  // Not a view — hand-encoded through aggregate3 for both the simulation and the send.
  "function collect(uint256 tokenId) returns (uint256 amount0, uint256 amount1)",
]);

const NPM_ABI = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function tokenOfOwnerByIndex(address owner, uint256 index) view returns (uint256)",
  "function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)",
]);

const MC3_ABI = parseAbi([
  "struct Call3 { address target; bool allowFailure; bytes callData; }",
  "struct Result { bool success; bytes returnData; }",
  "function aggregate3(Call3[] calls) payable returns (Result[] returnData)",
]);

/** What the cron route returns. All amounts are ether-formatted decimal strings. */
export interface CollectSweepResult {
  ok: boolean;
  /** True when nothing was sent: no key, an unfunded key, or ?dry=1. */
  dryRun: boolean;
  /** Unique locked positions enumerated across every locker. */
  positions: number;
  /** Positions whose WETH side has fees waiting right now. */
  withFees: number;
  /** Total WETH the sweep would realize (both halves). */
  realizableWeth: string;
  /** The treasury's slice of that, per each position's own split. */
  treasuryShare: string;
  batches: number;
  txHashes: string[];
}

const EMPTY: CollectSweepResult = {
  ok: false,
  dryRun: true,
  positions: 0,
  withFees: 0,
  realizableWeth: "0",
  treasuryShare: "0",
  batches: 0,
  txHashes: [],
};

interface LockedPos {
  locker: Address;
  tokenId: bigint;
  token0: Address;
  token1: Address;
  /** This position's treasury cut in bps (5000 unless the owner set otherwise). */
  treasuryBps: bigint;
}

/** One `multicall({ allowFailure: true })` entry, narrowed at the read site. */
type McResult<T> = { status: "success"; result: T } | { status: "failure"; error: unknown };

/**
 * The keeper key, or null when unset/blank/malformed.
 *
 * Validated by shape here so a bad paste can never reach viem — its error
 * messages embed the offending value, and this key must never surface in a log
 * or a response. A Railway paste without the 0x prefix is normalized, and a
 * set-but-empty var counts as unset (`??` alone would not catch it).
 */
function keeperKey(): Hex | null {
  const raw = process.env.KEEPER_PRIVATE_KEY?.trim();
  if (!raw) return null;
  const hex = raw.startsWith("0x") ? raw : `0x${raw}`;
  return /^0x[0-9a-fA-F]{64}$/.test(hex) ? (hex as Hex) : null;
}

/** Every pad to ask for a locker: the config's deployments plus the ported floor. */
function padList(): Address[] {
  const seen = new Set<string>();
  const out: Address[] = [];
  for (const a of [...allPadDeployments(CHAIN_ID).map((p) => p.address), ...FALLBACK_PADS]) {
    const key = a.toLowerCase();
    if (key === ZERO_ADDRESS.toLowerCase() || seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}

/**
 * Every locked position across every pad, with the metadata needed to price the
 * WETH side. Reads are batched and allowFailure throughout: a pad without a
 * locker, a locker without `treasuryShareBps` (older deploys) or an NFT the
 * locker holds without having registered all degrade to a skip or a default.
 */
async function enumeratePositions(client: PublicClient): Promise<LockedPos[]> {
  const pads = padList();
  if (pads.length === 0) return [];

  // 1) pad -> locker
  const lockerRes = (await client
    .multicall({
      allowFailure: true,
      multicallAddress: MULTICALL3,
      contracts: pads.map((address) => ({ address, abi: PAD_ABI, functionName: "locker" as const })),
    })
    .catch(() => null)) as McResult<Address>[] | null;
  if (!lockerRes) return [];

  const lockers: Address[] = [];
  const seenLocker = new Set<string>();
  for (const r of lockerRes) {
    if (r.status !== "success") continue;
    const a = r.result;
    if (!a || a === ZERO_ADDRESS || seenLocker.has(a.toLowerCase())) continue;
    seenLocker.add(a.toLowerCase());
    lockers.push(a);
  }
  if (lockers.length === 0) return [];

  // 2) locker -> its NPM (read from the locker rather than assumed, so a locker
  //    wired to a different NPM still enumerates correctly).
  const npmRes = (await client
    .multicall({
      allowFailure: true,
      multicallAddress: MULTICALL3,
      contracts: lockers.map((address) => ({
        address,
        abi: LOCKER_ABI,
        functionName: "positionManager" as const,
      })),
    })
    .catch(() => null)) as McResult<Address>[] | null;

  const holders: { locker: Address; npm: Address }[] = [];
  lockers.forEach((locker, i) => {
    const r = npmRes?.[i];
    if (r?.status === "success" && r.result && r.result !== ZERO_ADDRESS) {
      holders.push({ locker, npm: r.result });
    }
  });
  if (holders.length === 0) return [];

  // 3) how many position NFTs each locker holds
  const balRes = (await client
    .multicall({
      allowFailure: true,
      multicallAddress: MULTICALL3,
      contracts: holders.map((h) => ({
        address: h.npm,
        abi: NPM_ABI,
        functionName: "balanceOf" as const,
        args: [h.locker] as const,
      })),
    })
    .catch(() => null)) as McResult<bigint>[] | null;

  // 4) enumerate the NFTs themselves
  const slots: { locker: Address; npm: Address; index: bigint }[] = [];
  holders.forEach((h, i) => {
    const r = balRes?.[i];
    if (r?.status !== "success") return;
    const n = r.result > BigInt(MAX_POSITIONS_PER_LOCKER) ? BigInt(MAX_POSITIONS_PER_LOCKER) : r.result;
    for (let k = 0n; k < n; k++) slots.push({ locker: h.locker, npm: h.npm, index: k });
  });
  if (slots.length === 0) return [];

  const idRes = (await client
    .multicall({
      allowFailure: true,
      multicallAddress: MULTICALL3,
      contracts: slots.map((s) => ({
        address: s.npm,
        abi: NPM_ABI,
        functionName: "tokenOfOwnerByIndex" as const,
        args: [s.locker, s.index] as const,
      })),
    })
    .catch(() => null)) as McResult<bigint>[] | null;

  // Dedupe by locker + tokenId; a token maps to exactly one position.
  const found: { locker: Address; npm: Address; tokenId: bigint }[] = [];
  const seenPos = new Set<string>();
  slots.forEach((s, i) => {
    const r = idRes?.[i];
    if (r?.status !== "success") return;
    const key = `${s.locker.toLowerCase()}:${r.result}`;
    if (seenPos.has(key)) return;
    seenPos.add(key);
    found.push({ locker: s.locker, npm: s.npm, tokenId: r.result });
  });
  if (found.length === 0) return [];

  // 5) pair geometry (which side is WETH) + this position's treasury split
  const posRes = (await client
    .multicall({
      allowFailure: true,
      multicallAddress: MULTICALL3,
      contracts: found.map((p) => ({
        address: p.npm,
        abi: NPM_ABI,
        functionName: "positions" as const,
        args: [p.tokenId] as const,
      })),
    })
    .catch(() => null)) as McResult<readonly unknown[]>[] | null;

  const bpsRes = (await client
    .multicall({
      allowFailure: true,
      multicallAddress: MULTICALL3,
      contracts: found.map((p) => ({
        address: p.locker,
        abi: LOCKER_ABI,
        functionName: "treasuryShareBps" as const,
        args: [p.tokenId] as const,
      })),
    })
    .catch(() => null)) as McResult<bigint>[] | null;

  const out: LockedPos[] = [];
  found.forEach((p, i) => {
    const pr = posRes?.[i];
    if (pr?.status !== "success") return; // unreadable geometry — skip rather than guess
    // positions() => (nonce, operator, token0, token1, fee, …)
    const token0 = pr.result[2] as Address | undefined;
    const token1 = pr.result[3] as Address | undefined;
    if (!token0 || !token1) return;
    const br = bpsRes?.[i];
    const treasuryBps =
      br?.status === "success" && br.result > 0n && br.result <= BPS ? br.result : DEFAULT_TREASURY_BPS;
    out.push({ locker: p.locker, tokenId: p.tokenId, token0, token1, treasuryBps });
  });
  return out;
}

/** The WETH-side amount of a collect, by address rather than by token0/token1 ordering. */
function wethSide(p: LockedPos, weth: string, amount0: bigint, amount1: bigint): bigint {
  if (p.token0.toLowerCase() === weth) return amount0;
  if (p.token1.toLowerCase() === weth) return amount1;
  return 0n;
}

function collectCall(p: LockedPos) {
  return {
    target: p.locker,
    allowFailure: true,
    callData: encodeFunctionData({ abi: LOCKER_ABI, functionName: "collect", args: [p.tokenId] }),
  };
}

function decodeCollect(data: Hex): { amount0: bigint; amount1: bigint } | null {
  try {
    const [amount0, amount1] = decodeFunctionResult({
      abi: LOCKER_ABI,
      functionName: "collect",
      data,
    }) as readonly [bigint, bigint];
    return { amount0, amount1 };
  } catch {
    return null;
  }
}

/** Per-position preview. `unknown` means the simulation itself failed, not that
 *  the position is empty — those are still sent (allowFailure absorbs a revert). */
interface Preview {
  weth: bigint;
  anySide: boolean;
  unknown: boolean;
}

/**
 * Statically simulate every collect and sum the WETH about to land. Batched
 * through aggregate3 in one eth_call per chunk; a chunk that fails (node gas cap,
 * flaky upstream) is retried position-by-position before giving up on it.
 */
async function simulate(
  client: PublicClient,
  positions: LockedPos[],
  weth: string,
): Promise<Preview[]> {
  const out: Preview[] = positions.map(() => ({ weth: 0n, anySide: false, unknown: true }));

  const readOne = async (i: number): Promise<void> => {
    const p = positions[i];
    try {
      const res = await client.call({
        to: p.locker,
        data: encodeFunctionData({ abi: LOCKER_ABI, functionName: "collect", args: [p.tokenId] }),
      });
      const decoded = res.data ? decodeCollect(res.data) : null;
      if (!decoded) return;
      out[i] = {
        weth: wethSide(p, weth, decoded.amount0, decoded.amount1),
        anySide: decoded.amount0 > 0n || decoded.amount1 > 0n,
        unknown: false,
      };
    } catch {
      // collect() reverts for this position today (an NFT the locker holds but
      // never registered, a reverting token): nothing to realize, nothing to send.
      out[i] = { weth: 0n, anySide: false, unknown: false };
    }
  };

  for (let start = 0; start < positions.length; start += SIMULATE_CHUNK) {
    const idx = positions.slice(start, start + SIMULATE_CHUNK).map((_, k) => start + k);
    let results: readonly { success: boolean; returnData: Hex }[] | null = null;
    try {
      const res = await client.call({
        to: MULTICALL3,
        data: encodeFunctionData({
          abi: MC3_ABI,
          functionName: "aggregate3",
          args: [idx.map((i) => collectCall(positions[i]))],
        }),
      });
      results = res.data
        ? (decodeFunctionResult({ abi: MC3_ABI, functionName: "aggregate3", data: res.data }) as
            | readonly { success: boolean; returnData: Hex }[]
            | null)
        : null;
    } catch {
      results = null;
    }
    if (!results || results.length !== idx.length) {
      // Whole-chunk failure — fall back to one eth_call per position.
      for (const i of idx) await readOne(i);
      continue;
    }
    idx.forEach((i, k) => {
      const r = results[k];
      const decoded = r.success ? decodeCollect(r.returnData) : null;
      if (!decoded) {
        out[i] = { weth: 0n, anySide: false, unknown: false }; // reverts today, nothing to realize
        return;
      }
      out[i] = {
        weth: wethSide(positions[i], weth, decoded.amount0, decoded.amount1),
        anySide: decoded.amount0 > 0n || decoded.amount1 > 0n,
        unknown: false,
      };
    });
  }
  return out;
}

/** Either fee market, or neither (let the node decide). Kept as a union because
 *  viem's send params reject a legacy and an EIP-1559 field in the same object,
 *  even when one of them is undefined. */
type FeeOverrides =
  | { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }
  | { gasPrice: bigint }
  | Record<string, never>;

/** Gas fields for a write, mirroring the frontend's per-chain fee buffer (see
 *  lib/hooks.ts): Robinhood under-quotes and the tx fails "gas price too low".
 *  The fee market is detected from the latest block, so a legacy chain still
 *  gets the buffer instead of an EIP-1559 estimate that throws. */
async function feeFields(client: PublicClient): Promise<FeeOverrides> {
  const pad = (v: bigint) => (v * feeBufferBps(CHAIN_ID)) / BPS;
  try {
    const block = await client.getBlock({ blockTag: "latest" });
    if (block.baseFeePerGas != null) {
      const fees = await client.estimateFeesPerGas({ chain: undefined, type: "eip1559" });
      if (fees.maxFeePerGas != null && fees.maxPriorityFeePerGas != null) {
        return {
          maxFeePerGas: pad(fees.maxFeePerGas),
          maxPriorityFeePerGas: pad(fees.maxPriorityFeePerGas),
        };
      }
      return {};
    }
    const fees = await client.estimateFeesPerGas({ chain: undefined, type: "legacy" });
    return fees.gasPrice != null ? { gasPrice: pad(fees.gasPrice) } : {};
  } catch {
    return {}; // let the node estimate
  }
}

/**
 * Send the batched collects. Never throws: a batch that cannot be estimated is
 * halved (then skipped at size 1), a send that fails is skipped, and the hashes
 * of everything already sent are returned either way.
 */
async function sendBatches(
  client: PublicClient,
  transport: Transport,
  key: Hex,
  positions: LockedPos[],
): Promise<{ batches: number; txHashes: string[] }> {
  const account = privateKeyToAccount(key);
  const wallet = createWalletClient({ account, chain: robinhoodChain, transport });
  const fees = await feeFields(client);

  let nonce: number;
  try {
    nonce = await client.getTransactionCount({ address: account.address, blockTag: "pending" });
  } catch {
    return { batches: 0, txHashes: [] };
  }

  // Work queue of batches, so a failed gas estimate can push back two halves.
  const queue: LockedPos[][] = [];
  for (let i = 0; i < positions.length; i += SEND_CHUNK) queue.push(positions.slice(i, i + SEND_CHUNK));

  const txHashes: string[] = [];
  let batches = 0;
  const deadline = Date.now() + SEND_BUDGET_MS;

  while (queue.length > 0 && Date.now() < deadline) {
    const batch = queue.shift() as LockedPos[];
    const data = encodeFunctionData({
      abi: MC3_ABI,
      functionName: "aggregate3",
      args: [batch.map(collectCall)],
    });

    let gas: bigint;
    try {
      const est = await client.estimateGas({ account, to: MULTICALL3, data });
      gas = (est * 13n) / 10n; // headroom over the estimate
    } catch {
      // Too big for one block, or one member reverts. Halve and retry; a single
      // position that still cannot be estimated is dropped (it would revert).
      if (batch.length > 1) {
        const half = Math.ceil(batch.length / 2);
        queue.unshift(batch.slice(0, half), batch.slice(half));
      }
      continue;
    }

    try {
      const req = { to: MULTICALL3, data, gas, nonce } as const;
      const hash =
        "gasPrice" in fees
          ? await wallet.sendTransaction({ ...req, gasPrice: fees.gasPrice })
          : "maxFeePerGas" in fees
            ? await wallet.sendTransaction({
                ...req,
                maxFeePerGas: fees.maxFeePerGas,
                maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
              })
            : await wallet.sendTransaction(req);
      nonce++;
      batches++;
      txHashes.push(hash);
      // Wait for inclusion before the next batch so the nonce can never race a
      // node that has not seen the previous tx. Best-effort: a timeout here does
      // not un-send the transaction, so the hash stays in the result.
      await client.waitForTransactionReceipt({ hash, timeout: 60_000 }).catch(() => null);
    } catch {
      // Send rejected (underpriced, out of gas money): stop rather than burn the
      // remaining budget on batches that will fail the same way.
      break;
    }
  }
  return { batches, txHashes };
}

/**
 * In-flight LIVE sweep. Two overlapping scheduler hits would otherwise both read
 * the same pending nonce and one send would be rejected — no money lost, but the
 * gas of a half-run batch is. Dry runs are read-only and never coalesced, so a
 * ?dry=1 preview always reflects the chain right now.
 */
let inFlightLive: Promise<CollectSweepResult> | null = null;

/**
 * Run one sweep. `dryRun` forces preview-only; it is also forced when there is no
 * usable KEEPER_PRIVATE_KEY or the keeper wallet holds no gas, so the route is
 * safe and still informative before a key exists.
 */
export async function runCollectSweep(opts: { dryRun?: boolean } = {}): Promise<CollectSweepResult> {
  if (opts.dryRun) return sweep(opts);
  if (inFlightLive) return inFlightLive;
  const run = sweep(opts);
  inFlightLive = run;
  try {
    return await run;
  } finally {
    inFlightLive = null;
  }
}

async function sweep(opts: { dryRun?: boolean }): Promise<CollectSweepResult> {
  try {
    const weth = (WETH_ADDRESSES[CHAIN_ID] ?? ZERO_ADDRESS).toLowerCase();
    // One transport instance for BOTH clients: two serverTransport() calls shuffle
    // the pool independently, which would let the wallet send to one node while
    // the receipt poller asks another that has not seen the tx yet.
    const transport = serverTransport(CHAIN_ID);
    const client = createPublicClient({ chain: robinhoodChain, transport }) as PublicClient;

    const positions = await enumeratePositions(client);
    // Every pad holds locked positions, so an empty enumeration means the reads
    // failed rather than that there is nothing to collect — report it as such.
    if (positions.length === 0) return { ...EMPTY };

    const previews = await simulate(client, positions, weth);
    let realizable = 0n;
    let treasury = 0n;
    let withFees = 0;
    const worthSending: LockedPos[] = [];
    positions.forEach((p, i) => {
      const pv = previews[i];
      if (pv.weth > 0n) {
        realizable += pv.weth;
        treasury += (pv.weth * p.treasuryBps) / BPS;
        withFees++;
      }
      // Token-only fees still need collecting (that side is burned), and an
      // un-simulatable position is included too — aggregate3's allowFailure
      // absorbs its revert without costing the rest of the batch.
      if (pv.anySide || pv.unknown) worthSending.push(p);
    });

    const preview: CollectSweepResult = {
      ok: true,
      dryRun: true,
      positions: positions.length,
      withFees,
      realizableWeth: formatEther(realizable),
      treasuryShare: formatEther(treasury),
      batches: 0,
      txHashes: [],
    };

    const key = keeperKey();
    if (opts.dryRun || !key) return preview;

    // A keeper with no gas would just burn the budget on doomed sends, so an
    // unfunded wallet degrades to the same preview a missing key does.
    const balance = await client
      .getBalance({ address: privateKeyToAccount(key).address })
      .catch(() => 0n);
    if (balance === 0n) return preview;

    // Live mode from here: dryRun is false even when there was nothing to collect,
    // so a scheduler can tell "keeper is armed, nothing due" from "no key".
    if (worthSending.length === 0) return { ...preview, dryRun: false };

    const sent = await sendBatches(client, transport, key, worthSending);
    return { ...preview, dryRun: false, batches: sent.batches, txHashes: sent.txHashes };
  } catch {
    // Enumeration or client construction failed outright (no RPC configured, …).
    return { ...EMPTY };
  }
}
