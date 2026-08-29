#!/usr/bin/env node
/**
 * Who holds this token, how much, and did it get sniped.
 *
 *   node tools/holders.mjs <token> [--rpc URL] [--from BLOCK] [--snipe N] [--json]
 *
 * Reconstructs every balance from Transfer logs rather than asking an indexer,
 * because Arc has no holder API and an ERC-20 has no on-chain holder list. The
 * ledger is the events; this replays them.
 *
 * Three things about Arc that shape this file:
 *
 *   - `eth_getLogs` is capped at a 10,000 block range, so every scan is paged.
 *     Ask for more and the node refuses the whole request rather than truncating.
 *   - Native USDC transfers also emit Transfer logs, from the pseudo-address
 *     0xffff...fffe (EIP-7708). We filter by the token's own address, so those
 *     never enter the ledger, but do not "simplify" this by dropping the address
 *     filter.
 *   - Balances are derived, then CHECKED against a live `balanceOf` for the top
 *     holders. A replay that silently drifts is worse than no tool, so a
 *     mismatch is reported loudly rather than papered over.
 */

const DEAD = "0x000000000000000000000000000000000000dead";
const ZERO = "0x0000000000000000000000000000000000000000";
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const MAX_LOG_SPAN = 10_000n; // Arc's hard cap. Exceeding it fails the request.
const V3_FACTORY = "0xf0db7b58379503491d857db50ac9ece64c653918";
const USDC = "0x3600000000000000000000000000000000000000";
const FEE_TIERS = [100, 500, 3000, 10000];

const KNOWN = {
  "0x39654a85a4c05127f5fd6ed22caec077a0fb1377": "Uniswap NPM",
  "0x53bf6b0684ec7ef91e1387da3d1a1769bc5a6f77": "SwapRouter02",
  "0x49423aae94f2daeca4ffc10f68b249160382e596": "UniversalRouter",
  "0x3600000000000000000000000000000000000000": "USDC (0x3600)",
  [DEAD]: "burn address",
  [ZERO]: "zero address",
};

// ---------------------------------------------------------------- rpc ------

let RPC = "https://rpc.arc-scan.org";
let rpcId = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * One JSON-RPC call, with retries.
 *
 * A full holder scan is hundreds of calls, and the public Arc endpoint fails a
 * few of them under that load with "could not complete this request". That is
 * transient, so retrying is right; but the failure must still be able to end
 * the run, because a holder report missing a page of transfers is worse than no
 * report and must never be printed as if it were complete.
 */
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
    if (attempt >= 4) throw e;
    await sleep(250 * 2 ** attempt); // 250ms, 500, 1s, 2s
    return rpc(method, params, attempt + 1);
  }
}

const call = (to, data) => rpc("eth_call", [{to, data}, "latest"]);
const hex = (n) => "0x" + n.toString(16);
const addrFromWord = (w) => "0x" + w.slice(-40).toLowerCase();

function decodeString(ret) {
  // ABI string: offset, length, bytes. Short-circuits to "" on anything odd
  // rather than throwing, since a missing name should not kill the report.
  try {
    const b = Buffer.from(ret.slice(2), "hex");
    const off = Number(BigInt("0x" + b.subarray(0, 32).toString("hex")));
    const len = Number(BigInt("0x" + b.subarray(off, off + 32).toString("hex")));
    return b.subarray(off + 32, off + 32 + len).toString("utf8");
  } catch {
    return "";
  }
}

// ------------------------------------------------------------ discovery ----

/**
 * First block at which the token has code, by bisection.
 *
 * Scanning from genesis would be 1,800+ paged requests on an 18M block chain.
 * This is ~25. Falls back to a recent window if the node has no archive depth,
 * which is reported rather than silently producing a partial ledger.
 */
async function findDeployBlock(token, latest) {
  const codeAt = async (bn) => {
    const c = await rpc("eth_getCode", [token, hex(bn)]);
    return c && c !== "0x";
  };
  try {
    if (await codeAt(0n)) return 0n;
  } catch {
    return null; // no archive access
  }
  let lo = 0n, hi = latest;
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    let has;
    try {
      has = await codeAt(mid);
    } catch {
      return null;
    }
    if (has) hi = mid;
    else lo = mid + 1n;
  }
  return lo;
}

async function scanTransfers(token, fromBlock, toBlock, onProgress) {
  const logs = [];
  for (let start = fromBlock; start <= toBlock; start += MAX_LOG_SPAN) {
    const end = start + MAX_LOG_SPAN - 1n > toBlock ? toBlock : start + MAX_LOG_SPAN - 1n;
    const chunk = await rpc("eth_getLogs", [
      {address: token, topics: [TRANSFER_TOPIC], fromBlock: hex(start), toBlock: hex(end)},
    ]);
    logs.push(...chunk);
    onProgress?.(end, toBlock, logs.length);
  }
  return logs;
}

// -------------------------------------------------------------- report -----

const pct = (part, whole) => (whole === 0n ? 0 : Number((part * 1000000n) / whole) / 10000);

function fmtTokens(raw, decimals) {
  const d = 10n ** BigInt(decimals);
  const whole = raw / d;
  return whole.toLocaleString("en-US");
}

async function main() {
  const args = process.argv.slice(2);
  const token = args.find((a) => /^0x[0-9a-fA-F]{40}$/.test(a));
  if (!token) {
    console.error("usage: node tools/holders.mjs <token> [--rpc URL] [--from BLOCK] [--snipe N] [--json]");
    process.exit(1);
  }
  const flag = (name, dflt) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
  };
  RPC = flag("--rpc", process.env.ARC_RPC_URL || RPC);
  const snipeWindow = BigInt(flag("--snipe", "3"));
  const asJson = args.includes("--json");
  const tokenLc = token.toLowerCase();

  const latest = BigInt(await rpc("eth_blockNumber", []));

  const [nameRet, symRet, decRet, supRet] = await Promise.all([
    call(token, "0x06fdde03"),
    call(token, "0x95d89b41"),
    call(token, "0x313ce567"),
    call(token, "0x18160ddd"),
  ]);
  const name = decodeString(nameRet);
  const symbol = decodeString(symRet);
  const decimals = Number(BigInt(decRet));
  const totalSupply = BigInt(supRet);

  const labels = {...KNOWN};

  // The pool is the single most important thing to identify, because an
  // unlabelled pool is counted as the largest HOLDER and inflates every
  // concentration number. It also acquires in the launch block, so it gets
  // reported as the top sniper.
  //
  // Do NOT find it by calling mainPool() on the token: only our own contract
  // has that, so every third-party token silently falls through and the whole
  // report is wrong while looking fine. This bug shipped once. Ask the FACTORY
  // instead, which works for any token from any launchpad.
  await Promise.all(
    FEE_TIERS.map(async (fee) => {
      try {
        const data =
          "0x1698ee82" +
          token.slice(2).toLowerCase().padStart(64, "0") +
          USDC.slice(2).padStart(64, "0") +
          fee.toString(16).padStart(64, "0");
        const a = addrFromWord(await call(V3_FACTORY, data));
        if (a !== ZERO) labels[a] = `uniswap pool ${fee / 10000}%`;
      } catch {}
    })
  );

  // Ark-specific roles, best effort. A plain ERC-20 has none of these.
  const tryLabel = async (sig, label) => {
    try {
      const a = addrFromWord(await call(token, sig));
      if (a !== ZERO && !labels[a]) labels[a] = label;
    } catch {}
  };
  await Promise.all([
    tryLabel("0xf3635019", "tax processor"), // taxProcessor()
    tryLabel("0x2c1f5216", "dividend tracker"), // dividendTracker()
  ]);

  let from = flag("--from", null);
  let fromBlock;
  if (from) {
    fromBlock = BigInt(from);
  } else {
    process.stderr.write("locating deploy block ... ");
    fromBlock = await findDeployBlock(token, latest);
    if (fromBlock === null) {
      fromBlock = latest > 500_000n ? latest - 500_000n : 0n;
      process.stderr.write(`no archive access, scanning last 500k blocks from ${fromBlock}\n`);
    } else {
      process.stderr.write(`${fromBlock}\n`);
    }
  }

  const spans = Number((latest - fromBlock) / MAX_LOG_SPAN) + 1;
  process.stderr.write(`scanning ${latest - fromBlock} blocks in ${spans} request(s) ...\n`);
  const logs = await scanTransfers(token, fromBlock, latest, (end, to, n) => {
    if (spans > 8) process.stderr.write(`\r  ${end}/${to}  ${n} transfers`);
  });
  if (spans > 8) process.stderr.write("\n");

  // Replay the ledger.
  const bal = new Map();
  const firstSeen = new Map(); // address -> block it first RECEIVED tokens
  const add = (a, v, blk) => {
    if (a === ZERO) return;
    bal.set(a, (bal.get(a) ?? 0n) + v);
    if (v > 0n && !firstSeen.has(a)) firstSeen.set(a, blk);
  };

  let mintBlock = null;
  let mintTo = null;
  for (const lg of logs) {
    const f = addrFromWord(lg.topics[1]);
    const t = addrFromWord(lg.topics[2]);
    const v = BigInt(lg.data);
    const blk = BigInt(lg.blockNumber);
    if (f === ZERO && mintBlock === null) {
      mintBlock = blk;
      mintTo = t;
    }
    add(f, -v, blk);
    add(t, v, blk);
  }
  if (mintTo && !labels[mintTo]) labels[mintTo] = "deployer / portal";

  const holders = [...bal.entries()]
    .filter(([, v]) => v > 0n)
    .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0));

  // Second net, for pools against something other than USDC, which the getPool
  // sweep above cannot see. Only the top holders are probed: a pool small enough
  // to fall outside them cannot distort concentration anyway.
  await Promise.all(
    holders.slice(0, 25).filter(([a]) => !labels[a]).map(async ([a]) => {
      try {
        if ((await rpc("eth_getCode", [a, "latest"])) === "0x") return; // EOA
        const fac = addrFromWord(await call(a, "0xc45a0155")); // factory()
        if (fac === V3_FACTORY) labels[a] = "uniswap pool (other pair)";
      } catch {}
    })
  );

  // Circulating excludes the addresses that cannot sell into the market.
  const excluded = new Set(
    Object.entries(labels)
      .filter(([, l]) => /pool|burn|zero|USDC|NPM|Router|processor|tracker/i.test(l))
      .map(([a]) => a)
  );
  const circulating = holders.reduce((s, [a, v]) => (excluded.has(a) ? s : s + v), 0n);

  // Verify the replay against live state for the largest holders. A drifting
  // ledger is worse than none, so this is loud.
  const checks = await Promise.all(
    holders.slice(0, 8).map(async ([a, v]) => {
      const live = BigInt(await call(token, "0x70a08231" + a.slice(2).padStart(64, "0")));
      return {a, replay: v, live, ok: live === v};
    })
  );
  const drift = checks.filter((c) => !c.ok);

  const snipeCutoff = mintBlock === null ? null : mintBlock + snipeWindow;
  const snipers = holders.filter(
    ([a]) => !excluded.has(a) && labels[a] !== "deployer / portal"
      && snipeCutoff !== null && (firstSeen.get(a) ?? 0n) <= snipeCutoff
  );

  if (asJson) {
    console.log(JSON.stringify({
      token, name, symbol, decimals,
      totalSupply: totalSupply.toString(), circulating: circulating.toString(),
      mintBlock: mintBlock?.toString() ?? null, latest: latest.toString(),
      transfers: logs.length,
      holders: holders.map(([a, v]) => ({
        address: a, label: labels[a] ?? null, balance: v.toString(),
        pctSupply: pct(v, totalSupply), pctCirculating: excluded.has(a) ? null : pct(v, circulating),
        firstSeenBlock: firstSeen.get(a)?.toString() ?? null,
      })),
      drift: drift.map((d) => ({address: d.a, replay: d.replay.toString(), live: d.live.toString()})),
    }, null, 2));
    return;
  }

  const bar = (p) => "#".repeat(Math.min(20, Math.round(p / 5))).padEnd(20, ".");
  console.log("");
  console.log(`  ${name} ($${symbol})   ${token}`);
  console.log(`  supply ${fmtTokens(totalSupply, decimals)}   holders ${holders.length}   transfers ${logs.length}`);
  console.log(`  deployed at block ${mintBlock ?? "?"}, scanned to ${latest}`);

  // Say out loud whether a pool was identified. An unlabelled pool is counted as
  // the largest holder and as circulating supply, which silently inflates every
  // concentration figure and reports the pool itself as the top sniper. That is
  // exactly what happened before the pool lookup went through the factory, and
  // the output looked perfectly reasonable while being wrong. If this line ever
  // reads "none", the numbers below are not trustworthy.
  const poolLabels = Object.entries(labels).filter(([, l]) => /uniswap pool/.test(l));
  const poolsHeld = poolLabels.filter(([a]) => (bal.get(a) ?? 0n) > 0n);
  if (poolsHeld.length === 0) {
    console.log("  pools: NONE IDENTIFIED - concentration below is probably overstated,");
    console.log("         because an unlabelled pool counts as the top holder");
  } else {
    console.log(`  pools: ${poolsHeld.map(([a, l]) => `${l} ${a.slice(0, 10)}…`).join(", ")} (excluded)`);
  }
  console.log("");
  console.log("  " + "addr".padEnd(44) + "balance".padStart(20) + "  %supply  %circ   first seen");
  console.log("  " + "-".repeat(96));
  for (const [a, v] of holders) {
    const lab = labels[a];
    const shown = lab ? `${a.slice(0, 10)}… ${lab}` : a;
    const ps = pct(v, totalSupply).toFixed(2).padStart(7);
    const pc = excluded.has(a) ? "     -" : pct(v, circulating).toFixed(2).padStart(6);
    console.log(
      "  " + shown.padEnd(44) + fmtTokens(v, decimals).padStart(20) +
      `  ${ps}  ${pc}   ${firstSeen.get(a) ?? "-"}`
    );
  }

  console.log("");
  console.log("  CONCENTRATION (of circulating, excluding pool/burn/protocol)");
  const circHolders = holders.filter(([a]) => !excluded.has(a));
  for (const n of [1, 5, 10]) {
    const top = circHolders.slice(0, n).reduce((s, [, v]) => s + v, 0n);
    const p = pct(top, circulating);
    console.log(`    top ${String(n).padEnd(2)}  ${p.toFixed(2).padStart(6)}%  ${bar(p)}`);
  }

  console.log("");
  if (mintBlock === null) {
    console.log("  SNIPE CHECK: no mint event in range, cannot judge.");
  } else if (snipers.length === 0) {
    console.log(`  SNIPE CHECK: clean. Nobody outside the deployer acquired within ${snipeWindow} block(s) of launch.`);
  } else {
    const tot = snipers.reduce((s, [, v]) => s + v, 0n);
    console.log(`  SNIPE CHECK: ${snipers.length} wallet(s) acquired within ${snipeWindow} block(s) of the mint,`);
    console.log(`  holding ${pct(tot, totalSupply).toFixed(2)}% of supply (${pct(tot, circulating).toFixed(2)}% of circulating):`);
    for (const [a, v] of snipers) {
      console.log(`    ${a}  ${pct(v, totalSupply).toFixed(2)}%  at block ${firstSeen.get(a)}`);
    }
    // Cannot be resolved from logs alone, so say so rather than implying it can.
    // A wallet that acquires in the mint block is EITHER a third party sniping
    // the launch OR the creator's own dev buy bundled into it. Both look
    // identical on-chain: a buy in the launch block. Judge by whether the
    // address is otherwise idle and by the size, not by this tool's verdict.
    console.log("");
    console.log("  Note: a buy in the launch block is a dev buy and a snipe alike. The");
    console.log("  events cannot tell them apart. Treat this as concentration to explain,");
    console.log("  not as proof of an attack.");
  }

  if (drift.length) {
    console.log("");
    console.log("  !! LEDGER DRIFT: replayed balances disagree with live balanceOf.");
    console.log("     The scan window is probably short. Re-run with --from <deploy block>.");
    for (const d of drift) console.log(`     ${d.a}  replay ${d.replay}  live ${d.live}`);
  }
  console.log("");
}

main().catch((e) => {
  console.error("\n" + String(e.message ?? e));
  process.exit(1);
});
