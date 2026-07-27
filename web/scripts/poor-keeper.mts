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
// State: SQLite at POOR_DB_PATH. This MUST live on a PERSISTENT Railway volume —
// on ephemeral container storage the cursors reset on every deploy/restart and
// the keeper re-scans from POOR_CHAIN_START each boot (slow) and, worse, loses
// its "pushed"/"synced" bookkeeping so it can re-send or lag. See
// scripts/POOR_KEEPER_STANDUP.md. No other infra — the on-chain registry is the
// only thing the frontend reads.
//
// Env:
//   POOR_KEEPER_PRIVATE_KEY  (required) the registry owner's EOA. Named distinctly
//                       from bond-keeper's disposable KEEPER_PRIVATE_KEY so the two
//                       services can never share a key. (KEEPER_PRIVATE_KEY is still
//                       read as a deprecated fallback, with a loud warning.)
//   POOR_REGISTRY       (required) deployed PoorRegistry address
//   CURVE_PAD           (required) the curve pad to discover launches from
//   RPC_URL             a SINGLE node's RPC (never the round-robin proxy —
//                       different nodes disagree on the pending nonce)
//   ALCHEMY_URL         optional FAST RPC for the swap-decode scan's getLogs.
//                       NOT a transfer source: Robinhood exposes no internal
//                       traces, so getAssetTransfers would miss sell proceeds.
//   DRY_RUN             1 = run the full loop but send NO transactions AND write
//                       NO "pushed"/"synced" bookkeeping (log intended writes).
//                       Shake it out on mainnet first.
//   POOR_CHAIN_START    default 14984902 on mainnet (the "potato-era" floor the
//                       diagnostic tools use — see scripts/poor-check-wallet.mts),
//                       0 on other chains. Floor for every per-wallet log scan so
//                       classification never crawls from genesis. NOTE: this is a
//                       GLOBAL history floor, NOT the pad deploy block — classify()
//                       measures each wallet's whole-history trade PnL and age, so
//                       the floor must sit well below head or pre-pad profit history
//                       is dropped and old wallets read as too-new (misclassified).
//   POOR_STALL_MINUTES  default 20. Dead-man's-switch: if there are un-landed (stuck)
//                       write ops AND no setTiers/syncTier of any kind has landed in
//                       this many minutes, alert loudly (exit unless POOR_STALL_EXIT=0).
//                       A single stuck op amid other successes never trips it; the
//                       heartbeat's `stuckOps` count surfaces per-op stuck state.
//   POOR_GAS_FLOOR_ETH  default 0.005. Preflight exits if the signer holds less.
//   POOR_DEBOUNCE_MS    default 60000 (min gap between re-classifying a wallet)
//   POOR_DB_PATH        default ./poor-keeper.sqlite (put it on a persistent volume!)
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

// Item 5: read the poor keeper's OWN key. Fall back to bond-keeper's
// KEEPER_PRIVATE_KEY only with a loud deprecation warning, since sharing that
// name lets the disposable bond key be pasted here by mistake (the preflight
// owner() check is the backstop that catches a wrong key regardless).
const RAW_PK = process.env.POOR_KEEPER_PRIVATE_KEY ?? process.env.KEEPER_PRIVATE_KEY;
if (!process.env.POOR_KEEPER_PRIVATE_KEY && process.env.KEEPER_PRIVATE_KEY) {
  console.warn(
    "[deprecation] POOR_KEEPER_PRIVATE_KEY is unset; falling back to KEEPER_PRIVATE_KEY. " +
      "Rename it to POOR_KEEPER_PRIVATE_KEY so it can never collide with bond-keeper's disposable key.",
  );
}
// Normalize a Railway paste that omits the 0x prefix (bond-keeper.mjs does the
// same) — otherwise privateKeyToAccount throws an opaque error at module scope.
const PK = (RAW_PK ? (RAW_PK.startsWith("0x") ? RAW_PK : `0x${RAW_PK}`) : undefined) as Hex | undefined;
const REGISTRY = (process.env.POOR_REGISTRY ?? "") as Address;
const CURVE_PAD = (process.env.CURVE_PAD ?? "") as Address;
const RPC_URL = process.env.RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com";
const ALCHEMY_URL = process.env.ALCHEMY_URL;
const CHAIN_ID = Number(process.env.CHAIN_ID ?? 4663);
const POLL_MS = Number(process.env.POLL_MS ?? 12_000);
const REFRESH_MS = Number(process.env.REFRESH_MS ?? 21_600_000);
// The round-robin proxy — unsafe as a TX SENDER (nodes disagree on pending
// nonce). Also the on-chain deploy address of the mainnet curve pad, used by the
// preflight to catch a mis-set CURVE_PAD.
const ROUND_ROBIN_RPC = "https://rpc.mainnet.chain.robinhood.com";
const KNOWN_CURVE_PAD = "0xbE2aCD9044516399aa4C697c299571664fBe9d4B".toLowerCase();
// Item 2: the block floor for per-wallet log scans. Genesis-relative scans take
// minutes each, so we floor them — but classify() measures each wallet's GLOBAL
// trade PnL and age (all its Transfer topics), NOT pad-scoped activity. The floor
// must therefore be a "potato-era" history floor that leaves ample pre-pad history
// and age headroom, NOT the pad deploy block. Using the deploy block (~8k below
// head) would (a) drop pre-pad profit so a wallet rich before the pad reads POOR,
// and (b) cap measured age at head-floor, so if MIN_AGE_BLOCKS exceeds that NO
// wallet can ever qualify (total silent no-op). We reuse the SAME 14_984_902 floor
// the diagnostic tools use (scripts/poor-check-wallet.mts, poor-pnl-run.mts) so
// keeper classifications stay consistent with them. Chain-aware: only mainnet has a
// meaningful floor — on a local/other chain default to 0 (a start past head would
// classify every wallet as trades=0, a silent no-op the preflight now guards).
const POOR_ERA_FLOOR = 14_984_902; // shared with scripts/poor-check-wallet.mts ("potato era")
// Item 2 (empty-string guard): `process.env.X ?? default` only falls through on
// undefined, NOT on a set-but-blank Railway var — and BigInt("") === 0n, so a
// stray POOR_CHAIN_START="" would floor the mainnet scan at genesis (throughput
// collapse). Treat empty/whitespace as unset so the era floor still applies.
const rawStart = process.env.POOR_CHAIN_START?.trim();
const POOR_CHAIN_START = rawStart
  ? BigInt(rawStart)
  : CHAIN_ID === robinhoodChain.id
    ? BigInt(POOR_ERA_FLOOR)
    : 0n;
const STALL_MS = Number(process.env.POOR_STALL_MINUTES ?? 20) * 60_000;
const STALL_EXIT = process.env.POOR_STALL_EXIT !== "0";
const GAS_FLOOR_WEI = BigInt(Math.round(Number(process.env.POOR_GAS_FLOOR_ETH ?? 0.005) * 1e18));
// Don't re-classify the same wallet more than once per this window, no matter
// how many times it trades in it. A wallet's tier is not time-critical (buys use
// whatever tier is current; the periodic REFRESH sweep catches everyone), so
// debouncing turns a burst of 50 trades into ONE scan instead of 50 — the single
// biggest lever keeping the keeper smooth under heavy volume.
const DEBOUNCE_MS = Number(process.env.POOR_DEBOUNCE_MS ?? 60_000);
// Kill switch: with DRY_RUN=1 the keeper runs the FULL loop — discover, classify,
// decide tier changes, log exactly what it WOULD write — but never sends a
// transaction. Run it against mainnet for an hour first, read the log, then set
// DRY_RUN=0 to enable writes. Under DRY_RUN the sqlite records NO pushed/synced
// rows — only classified_at/pnl (debounce state) and the scan cursors. That
// debounce state still carries over, so use a SEPARATE POOR_DB_PATH for the
// rehearsal (or wipe it) before the first real run. See scripts/POOR_KEEPER_STANDUP.md.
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
  console.error("POOR_KEEPER_PRIVATE_KEY, POOR_REGISTRY and CURVE_PAD are required");
  process.exit(1);
}
// On mainnet, POOR_DB_PATH must be set to a persistent-volume path. Without it the
// default is ./poor-keeper.sqlite in the app dir — ephemeral container storage that
// is wiped on every redeploy, silently resetting cursors and pushed/synced state.
// Refuse to boot rather than "work" until the first redeploy erases everything.
if (CHAIN_ID === robinhoodChain.id && !process.env.POOR_DB_PATH) {
  console.error(
    "POOR_DB_PATH is required on mainnet: point it at a persistent Railway volume " +
      "(e.g. /data/poor-keeper.sqlite). Unset, the DB lands on ephemeral storage and is wiped on redeploy. " +
      "See scripts/POOR_KEEPER_STANDUP.md.",
  );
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
  "function owner() view returns (address)",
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
// Item 3: register a touched wallet as TRACKED *before* classify() runs, so a
// wallet whose classify throws is not lost. It gets a row (tier 0, matching the
// chain) and classified_at=now for debounce; refreshAll() then revisits it on the
// next 6h sweep (bounded retry, no hot-loop). On conflict we STAMP classified_at
// (only) — NOT tier/pnl, which are preserved — so the debounce also throttles
// repeat FAILURES: without this, a wallet whose classify() throws every tick keeps
// its old classified_at (touchClassified is skipped on a throw) and re-runs the
// ~860-call scan every POLL_MS. The success path's touchClassified overwrites this
// same classified_at moments later, so stamping here is harmless.
const ensureTracked = db.prepare(
  "INSERT INTO wallets(address, tier, classified_at) VALUES(?, 0, ?) ON CONFLICT(address) DO UPDATE SET classified_at = excluded.classified_at",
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
  // Item 2: floor every scan at the potato-era history floor
  // (POOR_CHAIN_START = 14_984_902), NOT the pad deploy block — classify() measures
  // whole-history PnL+age, so the floor must sit well below head. getCursor returns
  // 0n when unset; preflight() writes chain_start once, but fall back to
  // POOR_CHAIN_START here too so a wallet scanned before preflight() ran still uses
  // the floor, never 0.
  const fromBlock = getCursor("chain_start") || POOR_CHAIN_START;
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

// --------------------------------------------------------------------------
// Item 6: heartbeat / dead-man's-switch state
// --------------------------------------------------------------------------
// lastWriteOkAt starts at boot so a keeper with nothing to do never false-stalls.
// It advances ONLY on a real (non-DRY_RUN) successful setTiers/syncTier — the
// single choke point for that is sendTx's success return, below. Because it moves
// on ANY successful send, one stuck op amid healthy work keeps it fresh (so the
// global stall below never fires on a lone bad token).
let lastWriteOkAt = Date.now();
// DURABLE per-op stuck map — the write ops that were ATTEMPTED and have not landed,
// each mapped to the timestamp of its LAST attempt (Date.now()). Keyed per op:
// `registry:<wallet>` for a tier push, `sync:<wallet>:<token>` for a weight sync.
// SET (with now) on that op's failure, DELETE only when THAT SAME op later
// succeeds — never cleared by a clean pass or by an UNRELATED op's success. The
// timestamp lets the stall gate count only ops ATTEMPTED INSIDE the window: a moot
// marker (its op is no longer even attempted — the wallet sold the token so it's
// skipped before opKey, or reclassified back to an already-pushed tier so it drops
// out of `changes`) ages out and can never false-fire the dead-man's-switch on a
// routine quiet window. Its size feeds the heartbeat (`stuckOps`) for external
// alerting; a non-empty map alone NEVER exits — only recently-attempted ops that
// keep failing while NO send has succeeded for the whole stall window do.
const stuckOps = new Map<string, number>();
// Consecutive whole-tick failures (RPC unreachable etc). A blind keeper never
// attempts a send, so stuckOps stays empty; this counter catches that hole.
let consecutiveTickFailures = 0;
// When poor-pool swaps were last observed — for heartbeat observability.
let lastSwapSeenAt = 0;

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
      if (rcpt.status === "success") lastWriteOkAt = Date.now(); // feeds the dead-man's-switch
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
  lastSwapSeenAt = Date.now(); // poor-pool activity observed (heartbeat signal)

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
    // Item 3: register the wallet as tracked BEFORE classify so a throw here does
    // not consume it forever. The swaps cursor advances unconditionally below, but
    // the wallet is now a tracked row that refreshAll() revisits on the next sweep
    // (bounded retry). Debounce (classified_at set now) prevents a hot-loop on a
    // permanently-bad wallet; ON CONFLICT re-stamps classified_at only (tier/pnl
    // preserved), throttling repeat failures.
    ensureTracked.run(wallet, Date.now());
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
  if (classified.length === 0) return; // no info this pass — leave stuckOps untouched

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
    if (!ok) {
      // registry stale → don't syncTier against it; retry next tick. Mark each
      // wallet's push as a durable stuck op so an external monitor sees it and the
      // dead-man's-switch can escalate if NOTHING lands for the whole stall window.
      for (const c of changes) stuckOps.set(`registry:${c.wallet}`, Date.now());
      return;
    }
    // The batched push landed — clear these wallets' stuck markers (only these).
    for (const c of changes) stuckOps.delete(`registry:${c.wallet}`);
    // Item 4: under DRY_RUN, record NOTHING — a rehearsal must not leave "pushed"
    // state that makes a later real run think the work is already done. Log the
    // intent instead (sendTx already logged the would-send).
    if (DRY_RUN) {
      console.log(`  [DRY_RUN] would mark ${changes.length} wallet(s) pushed: ${changes.map((c) => `${c.wallet.slice(0, 10)}…→${c.tier}`).join(", ")}`);
    } else {
      for (const c of changes) setPushedTier.run(c.wallet, c.tier, Date.now());
    }
  }

  // (2) Per-token weight sync. Fires when a HELD token's last-synced tier lags
  //     the wallet's tier — a tier flip OR the first buy of a poor token. syncTier
  //     is idempotent on-chain; the synced_tiers row just avoids a redundant tx.
  const poorTokens = allPoorTokens();
  for (const { wallet, tier, balances } of classified) {
    for (const pt of poorTokens) {
      if ((balances.get(pt.token) ?? 0n) <= 0n) continue; // only tokens it holds
      if (getSyncedTier(wallet, pt.token) === tier) continue; // already at target
      const opKey = `sync:${wallet}:${pt.token}`;
      const ok = await sendTx(
        pt.token as Address,
        encodeFunctionData({ abi: POOR_TOKEN_ABI, functionName: "syncTier", args: [wallet as Address] }),
        `syncTier(${wallet.slice(0, 10)}… on ${pt.token.slice(0, 10)}…) -> tier ${tier}`,
      );
      if (!ok) {
        // Track THIS op as durably stuck; a normal retry (next tick / 6h refresh)
        // re-attempts it. Do NOT abort the loop — other (wallet, token) syncs still
        // proceed, and each of their successes advances lastWriteOkAt, so one bad
        // token can never masquerade as a global stall.
        stuckOps.set(opKey, Date.now());
        continue;
      }
      stuckOps.delete(opKey); // this exact op landed — clear only its marker
      // Item 4: same rule — no synced_tiers write under DRY_RUN.
      if (DRY_RUN) {
        console.log(`  [DRY_RUN] would mark synced ${wallet.slice(0, 10)}… on ${pt.token.slice(0, 10)}… -> tier ${tier}`);
      } else {
        setSyncedTier.run(wallet, pt.token, tier);
      }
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
// Item 1: boot preflight. Runs ONCE before the loop. Any hard failure prints a
// clear reason and process.exit(1) so Railway shows a CRASH (loud), never a
// silent no-op. This is the layer that catches the failure that has kept this
// keeper from ever working: a wrong/disposable signing key.
// --------------------------------------------------------------------------
async function preflight(): Promise<void> {
  // (a) THE key check: the signer must be the registry owner, or every
  //     setTiers/syncTier reverts and the keeper silently pushes nothing.
  let owner: Address;
  try {
    owner = await publicClient.readContract({
      address: REGISTRY, abi: REGISTRY_ABI, functionName: "owner",
    });
  } catch (e) {
    console.error(
      `preflight FAIL: could not read PoorRegistry.owner() at ${REGISTRY} ` +
        `(${(e as Error).message.slice(0, 120)}). Is POOR_REGISTRY correct and deployed on chain ${CHAIN_ID}?`,
    );
    process.exit(1);
  }
  if (owner.toLowerCase() !== account.address.toLowerCase()) {
    console.error(
      `preflight FAIL: signer ${account.address} is NOT the registry owner ${owner}. ` +
        `setTiers/syncTier would revert on every send. Point POOR_KEEPER_PRIVATE_KEY at the registry owner's key.`,
    );
    process.exit(1);
  }

  // (b) Gas floor — an unfunded signer can't write.
  const bal = await publicClient.getBalance({ address: account.address });
  if (bal < GAS_FLOOR_WEI) {
    console.error(
      `preflight FAIL: signer balance ${(Number(bal) / 1e18).toFixed(5)} ETH is below the gas floor ` +
        `${Number(GAS_FLOOR_WEI) / 1e18} ETH. Fund ${account.address} (or lower POOR_GAS_FLOOR_ETH).`,
    );
    process.exit(1);
  }

  // (c) CURVE_PAD must have bytecode on THIS chain; on mainnet it should be the
  //     known deploy address (warn, don't exit — a fork/redeploy is legitimate).
  const code = await publicClient.getCode({ address: CURVE_PAD });
  if (!code || code === "0x") {
    console.error(
      `preflight FAIL: CURVE_PAD ${CURVE_PAD} has NO bytecode on chain ${CHAIN_ID}. ` +
        `Wrong address, wrong chain, or wrong RPC.`,
    );
    process.exit(1);
  }
  if (CHAIN_ID === robinhoodChain.id && CURVE_PAD.toLowerCase() !== KNOWN_CURVE_PAD) {
    console.warn(
      `preflight WARN: CURVE_PAD ${CURVE_PAD} differs from the known mainnet curve pad ` +
        `0xbE2aCD9044516399aa4C697c299571664fBe9d4B. Proceeding — confirm this is intentional.`,
    );
  }

  // (d) RPC sanity: the round-robin proxy is unsafe as a TX SENDER (nodes
  //     disagree on the pending nonce → dropped bursts). Warn strongly; always
  //     log which RPC is in use so the operator can see it in the boot line.
  if (!DRY_RUN && RPC_URL.replace(/\/+$/, "") === ROUND_ROBIN_RPC) {
    console.warn(
      `preflight WARN: RPC_URL is the round-robin proxy ${ROUND_ROBIN_RPC}. Different nodes ` +
        `disagree on the pending nonce, which can SILENTLY drop tx bursts. Point RPC_URL at a SINGLE dedicated node.`,
    );
  }

  // (e) chain_start must be at/behind the head, or every scan yields an empty
  //     range → trades=0 → tier 0 for everyone (a silent no-op).
  const latest = await publicClient.getBlockNumber();
  // Self-heal a stale persisted floor: the DB lives on a PERSISTENT volume, so a
  // chain_start written by an OLDER build (e.g. the pad-deploy block 20461687)
  // survives redeploys and would keep being used, silently ignoring the corrected
  // POOR_CHAIN_START default. Adopt the floor whenever the persisted one is unset
  // OR higher than POOR_CHAIN_START (never RAISE it — that would re-scan history we
  // already have; only LOWER it toward the correct era floor). Still never 0/genesis.
  const persisted = getCursor("chain_start");
  const chainStart = persisted === 0n || persisted > POOR_CHAIN_START ? POOR_CHAIN_START : persisted;
  // Item 2: a mainnet keeper must NEVER scan from genesis. An effective floor of 0n
  // (e.g. POOR_CHAIN_START=0 explicitly set, defeating the era-floor default) would
  // crawl every per-wallet scan from block 0 — minutes each, throughput collapse.
  // Fail loudly rather than limp.
  if (CHAIN_ID === robinhoodChain.id && chainStart <= 0n) {
    console.error(
      `preflight FAIL: effective chain_start is ${chainStart} (genesis) on mainnet. ` +
        `A mainnet keeper must never scan from genesis (minutes per wallet, throughput collapse). ` +
        `Unset POOR_CHAIN_START to use the era floor ${POOR_ERA_FLOOR}, or set a valid block.`,
    );
    process.exit(1);
  }
  if (chainStart > latest) {
    console.error(
      `preflight FAIL: chain_start ${chainStart} is PAST the chain head ${latest}. ` +
        `Every wallet would scan an empty range and classify as trades=0 (silent no-op). Lower POOR_CHAIN_START.`,
    );
    process.exit(1);
  }
  // The floor is a GLOBAL history/age floor (classify() measures whole-history age),
  // so if the entire scannable span is shorter than minAgeBlocks, NO wallet can ever
  // be old enough → tier 0 for everyone forever (total silent no-op). On mainnet that
  // is always a misconfig — fail loudly. Off mainnet (local rehearsal on a tiny chain
  // where head < minAgeBlocks is normal) warn only, so a local keeper run isn't bricked.
  if (latest - chainStart < BigInt(THRESHOLDS.minAgeBlocks)) {
    const msg =
      `chain_start ${chainStart} leaves only ${latest - chainStart} blocks below head ${latest}, ` +
      `which is < MIN_AGE_BLOCKS ${THRESHOLDS.minAgeBlocks}: NO wallet can be old enough to qualify as POOR ` +
      `(silent no-op). Lower MIN_AGE_BLOCKS or POOR_CHAIN_START.`;
    if (CHAIN_ID === robinhoodChain.id) {
      console.error(`preflight FAIL: ${msg}`);
      process.exit(1);
    }
    console.warn(`preflight WARN: ${msg}`);
  }
  if (persisted !== chainStart) {
    if (persisted !== 0n) console.warn(`preflight: lowering stale chain_start ${persisted} → ${chainStart} (era floor)`);
    setCursor("chain_start", chainStart);
  }

  let rpcHost = RPC_URL;
  try { rpcHost = new URL(RPC_URL).host; } catch { /* keep raw */ }
  console.log(
    `preflight OK: signer ${account.address} (owner ✓, ${(Number(bal) / 1e18).toFixed(4)} ETH), ` +
      `pad ${CURVE_PAD}, rpc ${rpcHost}, chain_start ${getCursor("chain_start")}, head ${latest}` +
      `${DRY_RUN ? ", DRY_RUN" : ""}`,
  );
}

// --------------------------------------------------------------------------
// Item 6: per-tick heartbeat + dead-man's-switch.
//   Emits a structured line every tick (even faulted ones — it runs in the loop's
//   `finally`). Then decides GLOBAL STALL vs PER-OP STUCK vs IDLE:
//     - GLOBAL STALL (exit-worthy): the keeper is ATTEMPTING writes but NONE land.
//       Signalled by an op ATTEMPTED WITHIN the stall window still failing (some
//       stuckOps timestamp newer than now-STALL_MS) AND no successful send for the
//       whole window (lastWriteOkAt stale > STALL_MS). This is the wrong-key /
//       registry-paused / all-writes-revert case — the PRIMARY thing to catch.
//       Because lastWriteOkAt advances on ANY successful send, a single stuck op amid
//       other successes keeps it fresh and does NOT trip this.
//     - PER-OP STUCK (monitor, never exit): stuckOps non-empty but writes ARE landing
//       (lastWriteOkAt fresh) — e.g. one bad token whose syncTier reverts while
//       everything else succeeds. Surfaced as `stuckOps` in the heartbeat for an
//       external alert; the normal retry paths (next tick / 6h refresh) re-attempt.
//     - MOOT MARKER: a stuck op that is no longer even attempted (wallet sold the
//       token, or reclassified back to an already-pushed tier) leaks into stuckOps
//       but its last-attempt timestamp ages past the window — HEALTHY, never a stall.
//     - IDLE: stuckOps empty (nobody qualifies / nothing to do) — HEALTHY, never a
//       stall. This and MOOT MARKER are the false-alarms the switch must avoid.
//     - a separate consecutive-tick-failure counter catches the "blind" case (RPC
//       unreachable → no send ever attempted → stuckOps stays empty) that the
//       stuck-based gate alone would read as healthy-idle forever.
// --------------------------------------------------------------------------
const BLIND_TICKS = Math.max(3, Math.ceil(STALL_MS / POLL_MS)); // ~same time budget as a stall
async function heartbeat(): Promise<void> {
  let nonce = -1;
  try {
    nonce = await publicClient.getTransactionCount({ address: account.address });
  } catch { /* a heartbeat RPC hiccup must not be mistaken for a tick failure */ }
  const now = Date.now();
  const hb = {
    ts: new Date(now).toISOString(),
    chain_start: getCursor("chain_start").toString(),
    launches: getCursor("launches").toString(),
    swaps: getCursor("swaps").toString(),
    nonce,
    stuckOps: stuckOps.size, // durable un-landed write ops (external monitor signal)
    lastWriteOkAgoS: Math.round((now - lastWriteOkAt) / 1000),
    lastSwapAgoS: lastSwapSeenAt ? Math.round((now - lastSwapSeenAt) / 1000) : null,
    tickFails: consecutiveTickFailures,
    dryRun: DRY_RUN,
  };
  console.log("heartbeat " + JSON.stringify(hb));

  if (DRY_RUN) return; // writes never land under DRY_RUN by design — never stall on it
  // GLOBAL stall only: an op ATTEMPTED WITHIN the window is still failing AND nothing
  // has landed for the whole window. Gating on the last-attempt timestamp (not bare
  // size) means a moot/old marker — an op no longer even attempted — ages out of the
  // window and can't false-fire on a routine quiet stretch. A lone stuck op keeps
  // lastWriteOkAt fresh (other sends succeed), so this stays false — per-op stuck is
  // monitored via the heartbeat `stuckOps`, never exited.
  const recentlyAttemptedFailing = [...stuckOps.values()].some((t) => now - t < STALL_MS);
  const stalled = recentlyAttemptedFailing && now - lastWriteOkAt > STALL_MS;
  const blind = consecutiveTickFailures >= BLIND_TICKS;
  if (!stalled && !blind) return;
  const why = stalled
    ? `${stuckOps.size} write op(s) stuck with NO successful on-chain write in ` +
      `${Math.round((now - lastWriteOkAt) / 60000)} min (limit ${STALL_MS / 60000})`
    : `${consecutiveTickFailures} consecutive tick failures (RPC unreachable?)`;
  console.error(`*** POOR-KEEPER STALL: ${why}. This is NOT a healthy idle state. ***`);
  if (STALL_EXIT) {
    console.error("exiting(1) so a restart-always policy recycles the process");
    process.exit(1);
  }
}

// --------------------------------------------------------------------------

async function main() {
  console.log(`poor-keeper: registry ${REGISTRY}, pad ${CURVE_PAD}`);
  console.log(`  chain ${CHAIN_ID}, rpc ${RPC_URL}`);
  // Robinhood exposes no internal traces, so getAssetTransfers misses sell
  // proceeds — the swap-decoding log scan is the source; ALCHEMY_URL, if set,
  // is only a fast RPC for it. See fetchLegs().
  console.log(`  source: swap-decode log scan${ALCHEMY_URL ? " (via alchemy RPC)" : ""}`);
  if (DRY_RUN) console.log(`  *** DRY_RUN: no transactions AND no pushed/synced state will be written ***`);
  console.log(
    `  thresholds: trades≥${THRESHOLDS.minTrades}, pnl≤${Number(THRESHOLDS.poorMaxWethWei) / 1e18} ETH, age≥${THRESHOLDS.minAgeBlocks}`,
  );
  await preflight(); // item 1: crash loudly on any misconfig, never silently no-op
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
      consecutiveTickFailures = 0; // a clean tick clears the blind-keeper counter
    } catch (e) {
      consecutiveTickFailures++;
      console.error(`tick failed (#${consecutiveTickFailures}):`, (e as Error).message.slice(0, 200));
    } finally {
      // Heartbeat + stall evaluation must run on EVERY tick, including faulted
      // ones, or the dead-man's-switch goes blind exactly when something is wrong.
      await heartbeat();
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
