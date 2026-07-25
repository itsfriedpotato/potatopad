// Give the Poor Mode keeper — the only writer to the PoorRegistry.
// Runs as its own Railway service (like bond-keeper.mjs):
//
//   start command:  npx tsx scripts/poor-keeper.mts
//
// Loop (every POLL_MS):
//   1. discover poor launches via PoorTokenLaunched logs on the curve pad;
//   2. watch Swap events on the known poor pools → touched wallets (tx.from);
//   3. classify touched wallets (Alchemy if ALCHEMY_URL, else raw log scan)
//      with the SECRET formula thresholds from env;
//   4. reconcile on-chain: registry.setTiers(batch) for tier changes, then
//      poorToken.syncTier(wallet) for every HELD poor token whose synced weight
//      lags the wallet's tier — a tier flip OR a first buy of a poor token, so a
//      POOR wallet that buys later still gets its 9x weight (not just 1x);
//   5. every REFRESH_MS, re-classify every tracked wallet (POOR wallets can
//      get rich and must be demoted).
//
// State: SQLite at POOR_DB_PATH (Railway volume). No other infra — the
// on-chain registry is the only thing the frontend reads.
//
// Env:
//   KEEPER_PRIVATE_KEY  (required) the registry owner's EOA
//   POOR_REGISTRY       (required) deployed PoorRegistry address
//   CURVE_PAD           (required) the curve pad to discover launches from
//   RPC_URL             a SINGLE node's RPC (never the round-robin proxy —
//                       different nodes disagree on the pending nonce)
//   ALCHEMY_URL         optional FAST RPC for the swap-decode scan's getLogs.
//                       NOT a transfer source: Robinhood exposes no internal
//                       traces, so getAssetTransfers would miss sell proceeds.
//   DRY_RUN             1 = run the full loop but send NO transactions (log
//                       intended writes). Shake it out on mainnet first.
//   POOR_DEBOUNCE_MS    default 60000 (min gap between re-classifying a wallet)
//   POOR_DB_PATH        default ./poor-keeper.sqlite
//   CHAIN_ID            default 4663 (31337 for local E2E)
//   POLL_MS             default 12000
//   REFRESH_MS          default 21600000 (6h)
//   MIN_TRADES          default 3        ┐ SECRET formula knobs —
//   POOR_MAX_ETH        default 1        │ never commit real values;
//   MIN_AGE_BLOCKS      default 43000    ┘ set them in Railway env.

import Database from "better-sqlite3";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  http,
  parseAbi,
  parseAbiItem,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { computeStats, tierFor, type RawTransfer, type TierThresholds } from "../lib/poor/classify";
import { fetchWalletTransfers as fetchViaAlchemy } from "../lib/poor/sources/alchemyTransfers";
import { fetchWalletTransfers as fetchViaLogScan } from "../lib/poor/sources/logScan";
import { robinhoodChain } from "../lib/config";

// --------------------------------------------------------------------------
// env + clients
// --------------------------------------------------------------------------

const PK = process.env.KEEPER_PRIVATE_KEY as Hex | undefined;
const REGISTRY = (process.env.POOR_REGISTRY ?? "") as Address;
const CURVE_PAD = (process.env.CURVE_PAD ?? "") as Address;
const RPC_URL = process.env.RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com";
const ALCHEMY_URL = process.env.ALCHEMY_URL;
const CHAIN_ID = Number(process.env.CHAIN_ID ?? 4663);
const POLL_MS = Number(process.env.POLL_MS ?? 12_000);
const REFRESH_MS = Number(process.env.REFRESH_MS ?? 21_600_000);
// Don't re-classify the same wallet more than once per this window, no matter
// how many times it trades in it. A wallet's tier is not time-critical (buys use
// whatever tier is current; the periodic REFRESH sweep catches everyone), so
// debouncing turns a burst of 50 trades into ONE scan instead of 50 — the single
// biggest lever keeping the keeper smooth under heavy volume.
const DEBOUNCE_MS = Number(process.env.POOR_DEBOUNCE_MS ?? 60_000);
// Kill switch: with DRY_RUN=1 the keeper runs the FULL loop — discover, classify,
// decide tier changes, log exactly what it WOULD write — but never sends a
// transaction. Run it against mainnet for an hour first, read the log, then set
// DRY_RUN=0 to enable writes. (The sqlite records intended tiers under dry-run,
// so wipe POOR_DB_PATH before the first real run to avoid stale "pushed" state.)
const DRY_RUN = process.env.DRY_RUN === "1";
const WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";
const ROUTER = "0xcaf681a66d020601342297493863e78c959e5cb2";
const NPM = "0x73991a25c818bf1f1128deaab1492d45638de0d3";

const THRESHOLDS: TierThresholds = {
  minTrades: Number(process.env.MIN_TRADES ?? 3),
  poorMaxWethWei: BigInt(Math.round(Number(process.env.POOR_MAX_ETH ?? 1) * 1e18)),
  minAgeBlocks: Number(process.env.MIN_AGE_BLOCKS ?? 43_000),
};

if (!PK || !REGISTRY || !CURVE_PAD) {
  console.error("KEEPER_PRIVATE_KEY, POOR_REGISTRY and CURVE_PAD are required");
  process.exit(1);
}

const chain = CHAIN_ID === robinhoodChain.id
  ? robinhoodChain
  : defineChain({
      id: CHAIN_ID,
      name: "poor-keeper-local",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [RPC_URL] } },
    });

const account = privateKeyToAccount(PK);
const publicClient = createPublicClient({ chain, transport: http(RPC_URL, { timeout: 20_000 }) });
const walletClient = createWalletClient({ account, chain, transport: http(RPC_URL, { timeout: 20_000 }) });

// --------------------------------------------------------------------------
// ABIs
// --------------------------------------------------------------------------

const REGISTRY_ABI = parseAbi([
  "function setTiers(address[] accounts, uint8[] tiers)",
  "function tierOf(address) view returns (uint8)",
]);
const POOR_TOKEN_ABI = parseAbi(["function syncTier(address account)"]);
const POOR_LAUNCHED = parseAbiItem(
  "event PoorTokenLaunched(address indexed token, address indexed creator, uint16 creatorFeeBps)",
);
const SWAP_EVENT = parseAbiItem(
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)",
);
const CURVES_ABI = parseAbi([
  "function curves(address) view returns (address creator, address pool, uint256 positionId, bool bonded)",
]);
const SLOT0_ABI = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)",
  "function token0() view returns (address)",
]);
const SELECTOR_ABI = parseAbi(["function tokens(address) view returns (address creator, address pool, uint256 lpTokenId)"]);

// --------------------------------------------------------------------------
// SQLite
// --------------------------------------------------------------------------

const db = new Database(process.env.POOR_DB_PATH ?? "./poor-keeper.sqlite");
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS wallets(
    address TEXT PRIMARY KEY,
    tier INTEGER NOT NULL DEFAULT 0,
    pnl_wei TEXT,
    classified_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS poor_tokens(
    token TEXT PRIMARY KEY,
    pool TEXT NOT NULL,
    creator TEXT,
    block INTEGER
  );
  -- The reward WEIGHT a wallet is on-chain-synced to PER TOKEN. syncTier is
  -- per (wallet, token): a wallet earns at its registry tier only on tokens it
  -- has been synced for. Registry-tier CHANGES alone are not enough to trigger a
  -- sync — a POOR wallet that buys a NEW poor token must also be synced for it,
  -- or it sits at the 1x default weight forever. This table lets the keeper
  -- converge every held (wallet, token) to the wallet's tier, idempotently.
  CREATE TABLE IF NOT EXISTS synced_tiers(
    wallet TEXT NOT NULL,
    token TEXT NOT NULL,
    tier INTEGER NOT NULL,
    PRIMARY KEY(wallet, token)
  );
  CREATE TABLE IF NOT EXISTS cursor(k TEXT PRIMARY KEY, v TEXT);
  CREATE TABLE IF NOT EXISTS tx_seen(hash TEXT PRIMARY KEY);
`);

const getCursor = (k: string): bigint => {
  const row = db.prepare("SELECT v FROM cursor WHERE k = ?").get(k) as { v: string } | undefined;
  return row ? BigInt(row.v) : 0n;
};
const setCursor = (k: string, v: bigint) =>
  db.prepare("INSERT INTO cursor(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(k, v.toString());

const upsertPoorToken = db.prepare(
  "INSERT INTO poor_tokens(token, pool, creator, block) VALUES(?, ?, ?, ?) ON CONFLICT(token) DO UPDATE SET pool = excluded.pool",
);
const allPoorTokens = (): { token: string; pool: string }[] =>
  db.prepare("SELECT token, pool FROM poor_tokens").all() as { token: string; pool: string }[];
const getPushedTier = (addr: string): number => {
  const row = db.prepare("SELECT tier FROM wallets WHERE address = ?").get(addr) as { tier: number } | undefined;
  return row?.tier ?? 0;
};
const trackedWallets = (): string[] => db.prepare("SELECT address FROM wallets").all().map((r) => (r as { address: string }).address);
// Records that we JUST classified a wallet (for debounce) WITHOUT changing its
// pushed on-chain tier — that only moves after a successful setTiers. A new
// wallet gets a row at the current default tier (0), which matches the chain.
const getClassifiedAt = (addr: string): number => {
  const row = db.prepare("SELECT classified_at FROM wallets WHERE address = ?").get(addr) as
    | { classified_at: number | null }
    | undefined;
  return row?.classified_at ?? 0;
};
const touchClassified = db.prepare(
  "INSERT INTO wallets(address, tier, pnl_wei, classified_at) VALUES(?, 0, ?, ?) ON CONFLICT(address) DO UPDATE SET pnl_wei = excluded.pnl_wei, classified_at = excluded.classified_at",
);
// Record the newly-PUSHED on-chain tier without clobbering pnl_wei (which
// touchClassified already set to the real value this same tick).
const setPushedTier = db.prepare(
  "INSERT INTO wallets(address, tier, classified_at) VALUES(?, ?, ?) ON CONFLICT(address) DO UPDATE SET tier = excluded.tier, classified_at = excluded.classified_at",
);
// Per (wallet, token) reward-weight sync state — the tier syncTier last applied
// on-chain for that pair. 0 (absent) means default weight, matching a token the
// wallet was never synced for.
const getSyncedTier = (wallet: string, token: string): number => {
  const row = db
    .prepare("SELECT tier FROM synced_tiers WHERE wallet = ? AND token = ?")
    .get(wallet, token) as { tier: number } | undefined;
  return row?.tier ?? 0;
};
const setSyncedTier = db.prepare(
  "INSERT INTO synced_tiers(wallet, token, tier) VALUES(?, ?, ?) ON CONFLICT(wallet, token) DO UPDATE SET tier = excluded.tier",
);

// --------------------------------------------------------------------------
// helpers
// --------------------------------------------------------------------------

const Q192 = 2n ** 192n;
const E18 = 10n ** 18n;

/** Price (WETH per token, E18-scaled) from a pool's slot0. */
async function priceE18(token: string, pool: Address): Promise<bigint> {
  const [slot0, t0] = await Promise.all([
    publicClient.readContract({ address: pool, abi: SLOT0_ABI, functionName: "slot0" }),
    publicClient.readContract({ address: pool, abi: SLOT0_ABI, functionName: "token0" }),
  ]);
  const sqrt = slot0[0];
  if (sqrt === 0n) return 0n;
  return t0.toLowerCase() === token ? (sqrt * sqrt * E18) / Q192 : (E18 * Q192) / (sqrt * sqrt);
}

/** Pool for a token: curves() first (curve pads), then tokens() (direct pads). */
async function poolOf(token: string, pads: Address[]): Promise<Address | null> {
  for (const pad of pads) {
    try {
      const c = await publicClient.readContract({
        address: pad, abi: CURVES_ABI, functionName: "curves", args: [token as Address],
      });
      if (c[1] !== "0x0000000000000000000000000000000000000000") return c[1];
    } catch { /* wrong pad kind */ }
    try {
      const t = await publicClient.readContract({
        address: pad, abi: SELECTOR_ABI, functionName: "tokens", args: [token as Address],
      });
      if (t[1] !== "0x0000000000000000000000000000000000000000") return t[1];
    } catch { /* wrong pad kind */ }
  }
  return null;
}

async function fetchLegs(wallet: string): Promise<RawTransfer[]> {
  const fromBlock = getCursor("chain_start") || 0n;
  // Robinhood Chain exposes NO internal-transaction traces, so Alchemy's
  // getAssetTransfers cannot see DEX sell proceeds (the router unwraps WETH and
  // sends native ETH via an internal tx). It reports only ETH spent, never ETH
  // received, making every trader look catastrophically negative — verified: a
  // wallet truly at +1.57 ETH read as -14.87 ETH via getAssetTransfers.
  //
  // The keyless scan is therefore the CORRECT primary here: it derives each
  // trade's ETH leg from the pool Swap event, independent of how the ETH moved.
  // ALCHEMY_URL, if set, is used only as a FAST RPC for the scan's getLogs, not
  // as a transfer source. (getAssetTransfers is only trustworthy on chains that
  // expose internal traces — not Robinhood today.)
  const rpc = ALCHEMY_URL ?? RPC_URL;
  void fetchViaAlchemy; // retained for chains with internal-trace support
  return fetchViaLogScan(wallet, { rpcUrl: rpc, weth: WETH, fromBlock });
}

/** Full classification for one wallet: legs → stats (two passes for prices) → tier. */
async function classify(wallet: string, pads: Address[], latestBlock: number) {
  const legs = await fetchLegs(wallet);
  const pass1 = computeStats(wallet, legs, new Map());
  const prices = new Map<string, bigint>();
  for (const [token, bal] of pass1.balances) {
    if (bal <= 0n) continue;
    try {
      const pool = await poolOf(token, pads);
      if (pool) prices.set(token, await priceE18(token, pool));
    } catch { /* unpriced → 0-value holdings */ }
  }
  const stats = computeStats(wallet, legs, prices);
  const tier = tierFor(stats, THRESHOLDS, latestBlock);
  return { stats, tier };
}

/**
 * Send one tx and wait for inclusion. Serialized by every caller's `await`, so
 * txs never overlap — but a node's pending-nonce count can briefly lag the tx
 * just mined (observed on this chain), giving a transient "nonce too low" /
 * "replacement underpriced" on the NEXT send. Retry those a few times with a
 * short backoff, re-deriving the nonce each attempt (viem re-fetches per send),
 * so a burst of tier updates can't be silently dropped by a one-off fluke.
 * IMPORTANT: point the keeper's RPC at a SINGLE node, never the round-robin
 * proxy — different nodes disagree on the pending nonce.
 */
async function sendTx(to: Address, data: Hex, label: string, tries = 4): Promise<boolean> {
  if (DRY_RUN) {
    console.log(`  [DRY_RUN] would send ${label} -> ${to} (${data.slice(0, 12)}…)`);
    return true; // let the loop proceed as if it succeeded, but write nothing
  }
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const hash = await walletClient.sendTransaction({ to, data, chain, account });
      const rcpt = await publicClient.waitForTransactionReceipt({ hash });
      console.log(`  ${label}: ${hash.slice(0, 14)}… (${rcpt.status})`);
      return rcpt.status === "success";
    } catch (e) {
      const msg = (e as Error).message ?? "";
      const transient = /nonce too low|replacement transaction underpriced|already known|timeout|network|fetch failed|ECONN/i.test(msg);
      if (transient && attempt < tries) {
        console.warn(`  ${label} attempt ${attempt} transient (${msg.slice(0, 60)}), retrying`);
        await new Promise((r) => setTimeout(r, 1500 * attempt));
        continue;
      }
      console.error(`  ${label} FAILED:`, msg.slice(0, 160));
      return false;
    }
  }
  return false;
}

// --------------------------------------------------------------------------
// loop steps
// --------------------------------------------------------------------------

/** Discover new poor launches on the curve pad. */
async function syncLaunches(latest: bigint) {
  let from = getCursor("launches");
  if (from === 0n) {
    from = latest > 50_000n ? latest - 50_000n : 0n; // first run: recent history only
  }
  if (from >= latest) return;
  const logs = await publicClient.getLogs({
    address: CURVE_PAD, event: POOR_LAUNCHED, fromBlock: from + 1n, toBlock: latest,
  });
  for (const log of logs) {
    const token = log.args.token as Address;
    const creator = (log.args.creator as Address) ?? null;
    const c = await publicClient.readContract({
      address: CURVE_PAD, abi: CURVES_ABI, functionName: "curves", args: [token],
    });
    upsertPoorToken.run(token.toLowerCase(), c[1], creator, Number(log.blockNumber));
    console.log(`discovered poor token ${token} (pool ${c[1]})`);
  }
  setCursor("launches", latest);
}

/** Watch poor pools' Swaps; classify every touched wallet. */
async function watchSwaps(latest: bigint, pads: Address[]) {
  const pools = allPoorTokens();
  if (pools.length === 0) return;
  let from = getCursor("swaps");
  if (from === 0n) from = latest > 5_000n ? latest - 5_000n : 0n;
  if (from >= latest) return;

  const logs = await publicClient.getLogs({
    address: pools.map((p) => p.pool as Address),
    event: SWAP_EVENT,
    fromBlock: from + 1n,
    toBlock: latest,
  });
  if (logs.length === 0) {
    setCursor("swaps", latest);
    return;
  }

  const touched = new Set<string>();
  for (const log of logs) {
    const recipient = (log.args.recipient as Address | undefined)?.toLowerCase();
    let wallet = recipient;
    // Sells route through the router — attribute to the tx sender instead.
    if (!wallet || wallet === ROUTER || wallet === NPM || pools.some((p) => p.pool === wallet)) {
      try {
        const tx = await publicClient.getTransaction({ hash: log.transactionHash });
        wallet = tx.from.toLowerCase();
      } catch { /* keep recipient fallback */ }
    }
    if (wallet) touched.add(wallet);
  }

  const now = Date.now();
  const classified: { wallet: string; tier: number; balances: Map<string, bigint> }[] = [];
  for (const wallet of touched) {
    // Debounce: a wallet that just churned N trades in a tick is scanned ONCE.
    if (now - getClassifiedAt(wallet) < DEBOUNCE_MS) continue;
    try {
      const { stats, tier } = await classify(wallet, pads, Number(latest));
      console.log(
        `  classified ${wallet}: trades=${stats.trades} pnl=${(Number(stats.totalPnlWeth) / 1e18).toFixed(4)} ETH → tier ${tier}`,
      );
      // Record the classification time on EVERY scan (so debounce also throttles
      // wallets whose tier didn't change), keeping the pushed tier untouched.
      touchClassified.run(wallet, stats.totalPnlWeth.toString(), Date.now());
      // Reconcile ALL classified wallets, not only tier changes: a wallet whose
      // registry tier is unchanged may still need a first-buy weight sync.
      classified.push({ wallet, tier, balances: stats.balances });
    } catch (e) {
      console.error(`  classify ${wallet} failed:`, (e as Error).message.slice(0, 140));
    }
  }
  await reconcile(classified);
  setCursor("swaps", latest);
}

/** Converge on-chain state for a batch of freshly-classified wallets:
 *   1. push the registry tier for any wallet whose tier moved (one batched setTiers);
 *   2. sync the per-token reward WEIGHT for EVERY classified wallet — including
 *      those whose registry tier did NOT change but who now hold a poor token they
 *      have not been synced for. Without (2) a POOR wallet that buys a new poor
 *      token would earn at the 1x default weight forever, never the 9x boost.
 *  `balances` per wallet is reused from the caller's classify — no re-scan. */
async function reconcile(
  classified: { wallet: string; tier: number; balances: Map<string, bigint> }[],
) {
  if (classified.length === 0) return;

  // (1) Registry: only the wallets whose tier actually moved need a write.
  const changes = classified.filter((c) => c.tier !== getPushedTier(c.wallet));
  if (changes.length > 0) {
    const ok = await sendTx(
      REGISTRY,
      encodeFunctionData({
        abi: REGISTRY_ABI,
        functionName: "setTiers",
        args: [changes.map((c) => c.wallet as Address), changes.map((c) => c.tier)],
      }),
      `setTiers(${changes.length})`,
    );
    if (!ok) return; // registry stale → don't syncTier against it; retry next tick
    for (const c of changes) setPushedTier.run(c.wallet, c.tier, Date.now());
  }

  // (2) Per-token weight sync. Fires when a HELD token's last-synced tier lags
  //     the wallet's tier — a tier flip OR the first buy of a poor token. syncTier
  //     is idempotent on-chain; the synced_tiers row just avoids a redundant tx.
  const poorTokens = allPoorTokens();
  for (const { wallet, tier, balances } of classified) {
    for (const pt of poorTokens) {
      if ((balances.get(pt.token) ?? 0n) <= 0n) continue; // only tokens it holds
      if (getSyncedTier(wallet, pt.token) === tier) continue; // already at target
      const ok = await sendTx(
        pt.token as Address,
        encodeFunctionData({ abi: POOR_TOKEN_ABI, functionName: "syncTier", args: [wallet as Address] }),
        `syncTier(${wallet.slice(0, 10)}… on ${pt.token.slice(0, 10)}…) -> tier ${tier}`,
      );
      if (ok) setSyncedTier.run(wallet, pt.token, tier);
    }
  }
}

/** Re-classify every tracked wallet (demote the newly-rich, promote qualifiers). */
async function refreshAll(latest: bigint, pads: Address[]) {
  const wallets = trackedWallets();
  if (wallets.length === 0) return;
  console.log(`refresh: re-classifying ${wallets.length} wallets`);
  const classified: { wallet: string; tier: number; balances: Map<string, bigint> }[] = [];
  for (const wallet of wallets) {
    try {
      const { stats, tier } = await classify(wallet, pads, Number(latest));
      touchClassified.run(wallet, stats.totalPnlWeth.toString(), Date.now());
      classified.push({ wallet, tier, balances: stats.balances });
    } catch (e) {
      console.error(`  refresh ${wallet} failed:`, (e as Error).message.slice(0, 120));
    }
  }
  await reconcile(classified);
}

// --------------------------------------------------------------------------

async function main() {
  console.log(`poor-keeper: registry ${REGISTRY}, pad ${CURVE_PAD}`);
  console.log(`  chain ${CHAIN_ID}, rpc ${RPC_URL}`);
  // Robinhood exposes no internal traces, so getAssetTransfers misses sell
  // proceeds — the swap-decoding log scan is the source; ALCHEMY_URL, if set,
  // is only a fast RPC for it. See fetchLegs().
  console.log(`  source: swap-decode log scan${ALCHEMY_URL ? " (via alchemy RPC)" : ""}`);
  if (DRY_RUN) console.log(`  *** DRY_RUN: no transactions will be sent ***`);
  console.log(
    `  thresholds: trades≥${THRESHOLDS.minTrades}, pnl≤${Number(THRESHOLDS.poorMaxWethWei) / 1e18} ETH, age≥${THRESHOLDS.minAgeBlocks}`,
  );
  const pads = [CURVE_PAD];
  let lastRefresh = 0;
  for (;;) {
    try {
      const latest = await publicClient.getBlockNumber();
      await syncLaunches(latest);
      await watchSwaps(latest, pads);
      if (Date.now() - lastRefresh > REFRESH_MS) {
        await refreshAll(latest, pads);
        lastRefresh = Date.now();
      }
    } catch (e) {
      console.error("tick failed:", (e as Error).message.slice(0, 200));
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
