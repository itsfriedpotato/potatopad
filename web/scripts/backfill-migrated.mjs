import { createClient } from "@supabase/supabase-js";
import { createPublicClient, http, parseAbi, parseAbiItem } from "viem";

/**
 * One-shot backfill for the sticky "ever-migrated" set (table `migrated_tokens`,
 * migration 0007). Runnable NOW to seed history so every already-crossed curve
 * token renders Migrated immediately, before the bond-cron sweep has run.
 *
 * It seeds TWO things, both idempotent (INSERT ... ON CONFLICT DO NOTHING — a
 * re-run never duplicates and never unmarks):
 *   (a) the hand-curated MIGRATED_OVERRIDES (Blue Chip + $egg today), and
 *   (b) every already-crossed curve token detection finds from chain history.
 *
 * Detection MIRRORS web/lib/migrated/detect.ts exactly (kept a self-contained
 * .mjs like bond-keeper.mjs / migrate.mjs, because a TS route importing a .mjs
 * type-checks it under strict and that is a build risk for no benefit). If you
 * change the geometry in one, change it in the other.
 *
 * Env:
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  required (service role bypasses RLS).
 *   RPC_URL   optional. Defaults to the Robinhood public RPC.
 *   FEED_URL  optional. Defaults to the live feed; lists the curve tokens to check.
 *
 * Run:  cd web && node scripts/backfill-migrated.mjs
 */

const RPC = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const FEED = process.env.FEED_URL || "https://potato.fm/api/tokens?chain=all";
const WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const ZERO = "0x0000000000000000000000000000000000000000";

// The hand-curated fallback seeds (mirror web/lib/config.ts MIGRATED_OVERRIDES).
const OVERRIDES = [
  "0x0f4144954467ef961c0244ab4ab9e41f8d38a4f3", // Blue Chip $BLUECHIP
  "0xda54d66721d4190d6bfa2931e33e578458f0608a", // egg prices will soar $egg
];

const LOG_CHUNK = 9_000n;
const SCAN_CONCURRENCY = 6;
const TICK_MIN = -887272;
const TICK_MAX = 887272;

const url = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (service role).");
  process.exit(1);
}
const db = createClient(url, serviceKey, { auth: { persistSession: false } });

const chain = {
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
};
const pub = createPublicClient({ chain, transport: http(RPC, { timeout: 20_000 }) });

const padAbi = parseAbi([
  "function curves(address) view returns (address creator, address pool, uint256 positionId, bool bonded)",
  "function bondable(address) view returns (bool)",
  "function tickCeil() view returns (int24)",
]);
const swapEvent = parseAbiItem(
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)",
);

/** Idempotent insert; returns true if a NEW row was written. */
async function mark(token, source) {
  const token_address = token.toLowerCase();
  const { error } = await db
    .from("migrated_tokens")
    .upsert({ token_address, source }, { onConflict: "token_address", ignoreDuplicates: true });
  if (error) {
    console.error(`  mark(${token_address}) failed: ${error.message}`);
    return false;
  }
  return true;
}

/**
 * Did this pool's price ever cross the bond tick? Walks Swap logs, tracking the
 * running extreme tick; early-exits on the first cross. Best-effort per window.
 *   token0 (token < weth): crossed iff MAX tick ever >= tickCeil.
 *   token1 (token > weth): crossed iff MIN tick ever <= -tickCeil.
 */
async function poolEverCrossed(pool, fromBlock, head, tokenIs0, tickCeil) {
  const windows = [];
  for (let s = fromBlock; s <= head; s += LOG_CHUNK + 1n) {
    const e = s + LOG_CHUNK <= head ? s + LOG_CHUNK : head;
    windows.push({ from: s, to: e });
  }
  let extreme = tokenIs0 ? TICK_MIN : TICK_MAX;
  for (let i = 0; i < windows.length; i += SCAN_CONCURRENCY) {
    const batch = windows.slice(i, i + SCAN_CONCURRENCY);
    const res = await Promise.all(
      batch.map((w) =>
        pub.getLogs({ address: pool, event: swapEvent, fromBlock: w.from, toBlock: w.to }).catch(() => []),
      ),
    );
    for (const logs of res) {
      for (const l of logs) {
        const t = Number(l.args.tick ?? 0);
        if (tokenIs0) { if (t > extreme) extreme = t; } else if (t < extreme) extreme = t;
      }
    }
    if (tokenIs0 ? extreme >= tickCeil : extreme <= -tickCeil) return true;
  }
  return tokenIs0 ? extreme >= tickCeil : extreme <= -tickCeil;
}

async function main() {
  // (a) Seed the overrides first — even if the feed or RPC is unreachable, the
  // fallback list lands in the durable set.
  let seeded = 0;
  for (const t of OVERRIDES) if (await mark(t, "override")) seeded++;
  console.log(`seeded ${seeded} override(s) (of ${OVERRIDES.length})`);

  // Already-migrated set, so we never re-scan a known token.
  const { data: knownRows } = await db.from("migrated_tokens").select("token_address");
  const known = new Set((knownRows ?? []).map((r) => String(r.token_address).toLowerCase()));

  // Enumerate curve tokens from the live feed (same source bond-keeper uses).
  let creations = [];
  try {
    const r = await fetch(FEED).then((x) => x.json());
    creations = (r.creations ?? []).filter((c) => c.kind === "curve");
  } catch (e) {
    console.error(`feed fetch failed (${String(e?.message).slice(0, 80)}); only overrides seeded.`);
    return;
  }
  console.log(`feed lists ${creations.length} curve token(s)`);

  const head = await pub.getBlockNumber();
  const tickCeilByPad = new Map();
  let candidates = 0;
  let marked = 0;

  for (const c of creations) {
    const token = c.token;
    const key = token.toLowerCase();
    if (known.has(key)) continue;
    const pad = c.pad;
    const pool = c.pool;
    if (!pad || !pool || pool === ZERO) continue;
    candidates++;

    // Cheap on-chain state, on the token's OWN pad. A failed read falls through.
    let source = null;
    const cv = await pub.readContract({ address: pad, abi: padAbi, functionName: "curves", args: [token] }).catch(() => null);
    if (cv && cv[3] === true) source = "bonded";
    if (!source) {
      const ok = await pub.readContract({ address: pad, abi: padAbi, functionName: "bondable", args: [token] }).catch(() => null);
      if (ok === true) source = "bondable";
    }

    // Retroactive: scan the pool for an extreme tick that ever crossed.
    if (!source) {
      let tickCeil = tickCeilByPad.get(pad.toLowerCase());
      if (tickCeil === undefined) {
        tickCeil = await pub.readContract({ address: pad, abi: padAbi, functionName: "tickCeil" }).catch(() => null);
        tickCeilByPad.set(pad.toLowerCase(), tickCeil);
      }
      if (tickCeil === null || tickCeil === undefined) continue; // unknown geometry -> skip
      const ceil = Number(tickCeil);
      const tokenIs0 = BigInt(token) < BigInt(WETH);
      let fromBlock = 0n;
      try { fromBlock = BigInt(c.blockNumber || "0"); } catch { fromBlock = 0n; }
      const crossed = await poolEverCrossed(pool, fromBlock, head, tokenIs0, ceil);
      if (crossed) source = "maxtick";
    }

    if (source) {
      if (await mark(token, source)) {
        marked++;
        console.log(`  MIGRATED ${key} (${source})`);
      }
    }
  }

  console.log(`\ndone: ${candidates} candidate(s), ${marked} newly marked, ${seeded} override(s) seeded.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
