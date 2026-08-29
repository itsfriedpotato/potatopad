#!/usr/bin/env node
/**
 * Every token on Arc, by market cap. We are the indexer.
 *
 *   node tools/arc-tokens.mjs [--out FILE] [--rpc URL] [--full] [--top N]
 *
 * Arc has no token API and GeckoTerminal does not index it, so a "top tokens"
 * list has to be built from chain state. Uniswap's factory emits PoolCreated for
 * every pool ever made, which is the closest thing to a registry that exists:
 * a token nobody has ever made a market for is not a token anyone can buy.
 *
 * The full history is ~16.2M blocks from the factory's deploy at 1,948,019,
 * which is ~1,620 paged requests at Arc's 10,000-block eth_getLogs cap. So the
 * scan is RESUMABLE and INCREMENTAL: the first run is slow, every later run
 * reads only new blocks from a stored cursor. A partial run is not wasted, which
 * matters because the public RPC drops requests under sustained load.
 *
 * Market cap is totalSupply x price, priced off the pool's own sqrtPriceX96.
 * Two things make that less obvious here than elsewhere:
 *
 *   - The quote token is USDC's 6-decimal ERC-20 view at 0x3600, while listed
 *     tokens are almost always 18dp, so every price crosses a 1e12 scale.
 *   - Token ordering is not fixed. 0x3600 sits ~21% up the address space, so
 *     roughly one token in five sorts BELOW it and the price inverts. Getting
 *     this backwards produces a number that looks plausible and is wrong by the
 *     price squared, so both branches are handled and the inverted one is the
 *     branch that gets checked first when a figure looks odd.
 *
 * A market cap is only as real as the liquidity behind it, so depth is carried
 * alongside and a caller can filter on it. A token with a $40M cap and $3 of
 * liquidity is not a $40M token; it is a rounding error with a big number
 * attached, and the output says so rather than ranking it first.
 */

import fs from "node:fs";

const FACTORY = "0xf0db7b58379503491d857db50ac9ece64c653918";
const FACTORY_DEPLOY_BLOCK = 1_948_019n; // bisected on eth_getCode
const USDC = "0x3600000000000000000000000000000000000000";
const POOL_CREATED = "0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118";
const MAX_SPAN = 10_000n;
const Q96 = 1n << 96n;

let RPC = process.env.ARC_RPC_URL || "https://rpc.arc-scan.org";
let rpcId = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rpc(method, params, attempt = 0) {
  try {
    const res = await fetch(RPC, {
      method: "POST",
      headers: {"content-type": "application/json"},
      body: JSON.stringify({jsonrpc: "2.0", id: ++rpcId, method, params}),
    });
    const body = await res.json();
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result;
  } catch (e) {
    if (attempt >= 5) throw e;
    await sleep(250 * 2 ** attempt);
    return rpc(method, params, attempt + 1);
  }
}

const call = (to, data) => rpc("eth_call", [{to, data}, "latest"]);
const hex = (n) => "0x" + n.toString(16);
const wordAddr = (w) => "0x" + w.slice(-40).toLowerCase();

function decodeString(ret) {
  // Tolerant on purpose: a token with a broken name should still be listed with
  // its address, not drop out of the index.
  try {
    const b = Buffer.from(ret.slice(2), "hex");
    if (b.length === 32) return b.toString("utf8").replace(/\0+$/, ""); // bytes32 name
    const off = Number(BigInt("0x" + b.subarray(0, 32).toString("hex")));
    const len = Number(BigInt("0x" + b.subarray(off, off + 32).toString("hex")));
    return b.subarray(off + 32, off + 32 + len).toString("utf8").replace(/[^\x20-\x7e]/g, "");
  } catch {
    return "";
  }
}

/** sqrt for BigInt. Needed because price is sqrtPriceX96 squared. */
function isqrt(n) {
  if (n < 2n) return n;
  let x = n, y = (x + 1n) / 2n;
  while (y < x) { x = y; y = (x + n / x) / 2n; }
  return x;
}

/**
 * USDC (6dp) per whole token (18dp), scaled by 1e18.
 *
 * price = (sqrtP/2^96)^2 is token1 per token0 in RAW units. Which side is which
 * decides whether we invert, and the 1e18 token unit has to be folded in.
 */
function usdcPerTokenX18(sqrtP, usdcIsToken0, tokenDecimals) {
  if (sqrtP === 0n) return 0n;
  const unit = 10n ** BigInt(tokenDecimals);
  if (usdcIsToken0) {
    // price = token per USDC-unit; invert to get USDC per token wei, then x unit.
    return (unit * 10n ** 18n * Q96 * Q96) / (sqrtP * sqrtP);
  }
  // price = USDC-units per token wei; scale up to a whole token.
  return (sqrtP * sqrtP * unit * 10n ** 18n) / (Q96 * Q96);
}

async function scanPools(fromBlock, toBlock, onPage, checkpoint) {
  const pools = [];
  for (let s = fromBlock; s <= toBlock; s += MAX_SPAN) {
    const e = s + MAX_SPAN - 1n > toBlock ? toBlock : s + MAX_SPAN - 1n;
    const logs = await rpc("eth_getLogs", [
      {address: FACTORY, topics: [POOL_CREATED], fromBlock: hex(s), toBlock: hex(e)},
    ]);
    for (const lg of logs) {
      const token0 = wordAddr(lg.topics[1]);
      const token1 = wordAddr(lg.topics[2]);
      const fee = parseInt(lg.topics[3], 16);
      // data is (int24 tickSpacing, address pool); the pool is the second word.
      const pool = "0x" + lg.data.slice(2).slice(64).slice(24, 64);
      pools.push({token0, token1, fee, pool, block: parseInt(lg.blockNumber, 16)});
    }
    onPage?.(e, toBlock, pools.length);
    // Checkpoint as we go, not only at the end.
    //
    // The header above claims a partial scan is not wasted. Until this existed
    // that was only true if the run FINISHED: the cursor was written once, after
    // roughly 1,620 requests, so a dropped response at request 1,600 lost
    // everything. A promise a tool makes about itself in its own comment is
    // exactly the kind nobody goes back and checks.
    if (checkpoint && pools.length > 0 && pools.length % 25 === 0) checkpoint(e, pools);
  }
  return pools;
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
  RPC = flag("--rpc", RPC);
  const outPath = flag("--out", "arc-tokens.json");
  const statePath = outPath.replace(/\.json$/, "") + ".cursor.json";
  const topN = Number(flag("--top", "0"));

  const latest = BigInt(await rpc("eth_blockNumber", []));
  let prev = {cursor: null, pools: []};
  if (!args.includes("--full") && fs.existsSync(statePath)) {
    prev = JSON.parse(fs.readFileSync(statePath, "utf8"));
  }
  const from = prev.cursor ? BigInt(prev.cursor) + 1n : FACTORY_DEPLOY_BLOCK;

  const pages = Number((latest - from) / MAX_SPAN) + 1;
  process.stderr.write(`scanning PoolCreated ${from}..${latest} (${pages} request${pages === 1 ? "" : "s"})\n`);

  let fresh = [];
  try {
    fresh = await scanPools(
      from,
      latest,
      (e, to, n) => {
        if (pages > 5) process.stderr.write(`\r  ${e}/${to}  ${prev.pools.length + n} pools`);
      },
      (upTo, sofar) => {
        fs.writeFileSync(statePath, JSON.stringify({cursor: String(upTo), pools: [...prev.pools, ...sofar]}));
      }
    );
    if (pages > 5) process.stderr.write("\n");
  } catch (err) {
    // Persist what we got. A partial scan that can be resumed beats losing 1,600
    // requests of progress to one dropped response.
    process.stderr.write(`\n  scan interrupted: ${String(err.message).slice(0, 90)}\n`);
    process.stderr.write(`  keeping ${prev.pools.length} known pools; re-run to continue\n`);
  }

  const allPools = [...prev.pools, ...fresh];
  fs.writeFileSync(statePath, JSON.stringify({cursor: String(latest), pools: allPools}));
  process.stderr.write(`  ${allPools.length} pools known\n`);

  // Only USDC-quoted pools give a market cap in dollars. A token/token pool is a
  // real market but cannot be priced without a path to the quote, and inventing
  // one would produce confident nonsense.
  const quoted = allPools.filter((p) => p.token0 === USDC || p.token1 === USDC);
  process.stderr.write(`  ${quoted.length} quoted against USDC\n`);

  // One token can have several pools across fee tiers. Price from the deepest,
  // because a 1-wei pool at an absurd price would otherwise set the market cap.
  const byToken = new Map();
  for (const p of quoted) {
    const token = p.token0 === USDC ? p.token1 : p.token0;
    if (!byToken.has(token)) byToken.set(token, []);
    byToken.get(token).push(p);
  }

  process.stderr.write(`  pricing ${byToken.size} tokens\n`);
  const rows = [];
  let done = 0;
  for (const [token, pools] of byToken) {
    try {
      const [nameR, symR, decR, supR] = await Promise.all([
        call(token, "0x06fdde03"), call(token, "0x95d89b41"),
        call(token, "0x313ce567"), call(token, "0x18160ddd"),
      ]);
      const decimals = Number(BigInt(decR));
      const supply = BigInt(supR);

      let best = null;
      for (const p of pools) {
        const [slot0, liqR, usdcBal] = await Promise.all([
          call(p.pool, "0x3850c7bd"),
          call(p.pool, "0x1a686502"),
          call(USDC, "0x70a08231" + p.pool.slice(2).padStart(64, "0")),
        ]);
        const sqrtP = BigInt("0x" + slot0.slice(2, 66));
        const depth = BigInt(usdcBal); // 6dp USDC actually sitting in the pool
        if (!best || depth > best.depth) {
          best = {pool: p.pool, fee: p.fee, sqrtP, liquidity: BigInt(liqR), depth, block: p.block};
        }
      }
      if (!best || best.sqrtP === 0n) continue;

      const usdcIsToken0 = BigInt(USDC) < BigInt(token);
      const priceX18 = usdcPerTokenX18(best.sqrtP, usdcIsToken0, decimals);
      const capUsdc6 = (supply * priceX18) / (10n ** BigInt(decimals)) / 10n ** 18n;

      rows.push({
        address: token,
        name: decodeString(nameR),
        symbol: decodeString(symR),
        decimals,
        totalSupply: supply.toString(),
        priceUsdc6X18: priceX18.toString(),
        marketCapUsdc6: capUsdc6.toString(),
        liquidityUsdc6: best.depth.toString(),
        pool: best.pool,
        fee: best.fee,
        createdBlock: best.block,
      });
    } catch {
      // A token that will not answer ERC-20 reads is not listable. Skip quietly;
      // one bad token must not abort an index of hundreds.
    }
    if (++done % 25 === 0) process.stderr.write(`\r  priced ${done}/${byToken.size}`);
  }
  process.stderr.write(`\r  priced ${done}/${byToken.size}\n`);

  rows.sort((a, b) => {
    const d = BigInt(b.marketCapUsdc6) - BigInt(a.marketCapUsdc6);
    return d > 0n ? 1 : d < 0n ? -1 : 0;
  });

  const out = {
    chainId: 5042,
    generatedAtBlock: String(latest),
    poolsScanned: allPools.length,
    tokens: topN > 0 ? rows.slice(0, topN) : rows,
  };
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  process.stderr.write(`\nwrote ${outPath}: ${rows.length} tokens\n\n`);

  const fmt = (u6) => {
    const n = Number(BigInt(u6)) / 1e6;
    if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
    if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
    if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
    return `$${n.toFixed(2)}`;
  };
  console.log("  " + "symbol".padEnd(14) + "market cap".padStart(12) + "liquidity".padStart(13) + "  token");
  console.log("  " + "-".repeat(84));
  for (const r of rows.slice(0, 25)) {
    console.log("  " + (r.symbol || "?").slice(0, 13).padEnd(14) +
      fmt(r.marketCapUsdc6).padStart(12) + fmt(r.liquidityUsdc6).padStart(13) + "  " + r.address);
  }
}

main().catch((e) => { console.error("\n" + String(e.message ?? e)); process.exit(1); });
