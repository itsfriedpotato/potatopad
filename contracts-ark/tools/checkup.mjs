#!/usr/bin/env node
/**
 * What am I looking at? A report card for one Arc token, before you buy it.
 *
 *   node tools/checkup.mjs <token> [--rpc URL] [--json] [--early N] [--top N]
 *                          [--bundle-blocks N] [--dev-history] [--concurrency N]
 *
 * READ ONLY. It signs nothing, holds no key and opens no keystore.
 *
 * WHO THIS IS FOR. Somebody who is about to spend money on a token and cannot
 * tell, from a price chart and a holder list, whether they are looking at a
 * launch or a trap. Every section answers a question they would ask out loud:
 * who made this, can it take my money, did a crowd of wallets take the floor,
 * where did those wallets come from, and can the liquidity be pulled.
 *
 * ============================ THE RULE OF VOICE ============================
 *
 * This file states FACTS and never verdicts. "The bytecode contains a selector
 * for setFees(uint256,uint256) and owner() is not the zero address" is a fact,
 * and it is alarming on its own. "This is a scam" is a claim about a named human
 * being that nothing on a chain can support. Every address printed here belongs
 * to somebody real, a false accusation is a genuine harm, and the columns are
 * more persuasive than an adjective would be. If you are tempted to add a word
 * like "suspicious", "rugger" or "likely", add a column instead.
 *
 * The one thing worse than a false accusation is a false reassurance, because
 * that one costs the reader money. So an absent signal is never printed as
 * "clean": it is printed as what it is, "not observed in the range scanned",
 * with the range. A check that has never once fired is reported as "not seen",
 * never as "passed".
 *
 * ===================== THE RULE ABOUT NAMING ADDRESSES =====================
 *
 * NAME AN ADDRESS ONLY WHERE THE MEASUREMENT HAS BEEN SHOWN TO SEPARATE A BAD
 * TOKEN FROM A GOOD ONE. Everywhere else, print the COUNT and put the names
 * behind --funders.
 *
 * This is a rule and not a judgement call, because it was arrived at the hard
 * way. Two measurements that felt like the sharpest things in the dataset -
 * wallets sharing a funder, and wallets funded shortly before they bought -
 * were run against a healthy control token and did not separate the two at all.
 * Shared funding pointed the WRONG WAY: 90 wallets on the healthy token against
 * 87 on the one that rugged, and every attempt to tighten the guards widened
 * that gap rather than closing it. The funding-gap distribution came out at
 * roughly 44% on both.
 *
 * A reader treats a named address under a heading as an allegation, whatever
 * the heading says. Naming people on a measurement that does not discriminate
 * is therefore not a presentation problem to be solved with careful wording; it
 * is publishing an accusation with no evidence behind it. Counting them is fine,
 * because a count says something about the token and nothing about a person.
 *
 * Which measurements have earned a name so far: how the token was deployed, who
 * owns the contract, who can withdraw the liquidity, who holds it now, and who
 * bought first. Those separated the two test tokens. Nothing else has.
 *
 * =============================== THE SHAPE =================================
 *
 * Three log walks and one Multicall3 read. Not two: the holder set and the share
 * of supply it accounts for cannot come from the pool's own events, and dropping
 * the token walk to save requests would publish a concentration figure computed
 * over a partial holder set, which is exactly the number that misleads someone.
 *
 *   A. the POOL's Swap, Mint and Burn logs      -> timeline, bundle, LP
 *   B. the TOKEN's Transfer logs                 -> holders, first buys, mint
 *   C. USDC Transfer logs, topic-array filtered  -> who funded whom
 *
 * A and B are independent and run together. C needs the holder set from B.
 *
 * Nothing is cached between runs, on purpose: a reader should never have to
 * wonder whether a number came off the chain or out of a file.
 *
 * ================================= ON ARC ==================================
 *
 * Four things about this chain shape the code and are easy to get wrong:
 *
 *   - Every log carries `blockTimestamp`, so times are free. Do not add a
 *     per-block eth_getBlockByNumber; it triples the request count for nothing.
 *   - USDC is the gas token, at two scales that are one balance: native 18dp and
 *     the ERC-20 view at 0x3600 at 6dp, exactly 1e12 apart. Native sends log
 *     from the EIP-7708 pseudo-address, NOT from 0x3600. cluster.mjs carries the
 *     measurement; read its header before touching the funding walk.
 *   - eth_getLogs caps the REQUEST at 10,000 blocks and the RESPONSE at 20,000
 *     results, and refuses rather than truncating either way. Paging handles the
 *     first, getLogsSplit the second.
 *   - Event topics are computed from signature strings through web3_sha3 rather
 *     than pasted, the way watch.mjs does it. A pasted topic that is subtly
 *     wrong returns zero logs, and zero logs reads as "this never happened".
 */

import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

import {usdcPerTokenX18} from "./arc-tokens.mjs";
import {SEL, encAddr, fmtUsd6, findPool, readPool, readToken, setRpc, uintAt} from "./supply-buy.mjs";
import {
  DEAD,
  MAX_LOG_SPAN,
  NEVER_A_FUNDER,
  TRANSFER_TOPIC,
  USDC_ERC20,
  ZERO,
  addrFromTopic,
  buildClusters,
  clusterSignals,
  commas,
  call,
  endpointLabel,
  findReciprocal,
  getLogsSplit,
  hex,
  humanSpan,
  indexedCreatedBlock,
  pagesFor,
  pctOfSupply,
  readBalances,
  resolveFunders,
  rpc,
  rpcStats,
  runPages,
  scanFanOut,
  scanTokenTransfers,
  useEnvRpc,
} from "./cluster.mjs";

const CHAIN_ID = 5042;
const Q96 = 1n << 96n;
const USDC = USDC_ERC20;
/**
 * What the same shared-funder measurement returns on a HEALTHY token.
 *
 * The number that stops a bare count being alarming, and the reason the groups
 * are not on the default path at all. Measured on Architects, which was trading
 * near its all-time high at the time, with the same defaults as this tool uses.
 *
 * Grouping is NOT a warning sign on this chain: across every guard
 * configuration tried, the healthy token grouped 2.6x to 3.7x HARDER than the
 * token that rugged, and tightening the guards widened the gap rather than
 * closing it. A signal that points the wrong way is worse than no signal,
 * because a reader treats a printed number as evidence.
 *
 * Re-measure with: node tools/checkup.mjs <control token> --funders
 */
const CONTROL = {
  token: "Architects",
  address: "0x8bcb94279fc2c984ec34e0c1f2192df8c69ea4f0",
  /// RE-MEASURED 2026-08-31, after group membership changed basis.
  ///
  /// The earlier figures (90 wallets / 26 groups against 87 / 22) were taken
  /// when groups were built from CURRENT holders only. That silently excluded
  /// every wallet which had already sold, so the two tokens were being compared
  /// on a population that omitted exactly the behaviour under discussion. These
  /// numbers are on the peak-based selection and are the ones the report quotes.
  measuredOn: "2026-08-31",
  wallets: 167,
  groups: 51,
  /// AND THE FIGURE THAT ACTUALLY SEPARATES THEM, which the count never did.
  ///
  /// Of the wallets in funder groups, how many still hold anything:
  ///
  ///   Architects, trading near its high   112 of 176   63.6%
  ///   ARCANINE, down 95%                   71 of 163   43.6%
  ///
  /// and groups that have exited ENTIRELY: 5 on the healthy token, 17 on the
  /// rugged one. This is the first measurement in this family to point the way
  /// round you would expect, and it only became visible once wallets that had
  /// sold were included at all. The COUNT of grouped wallets still does not
  /// discriminate: 167 against 157 is the healthy token scoring higher, as
  /// every earlier basis also found.
  stillHoldingPct: 63.6,
  comparisonStillHoldingPct: 43.6,
  groupsFullyExited: 5,
  comparisonGroupsFullyExited: 17,
};

const NPM = "0x39654a85a4c05127f5fd6ed22caec077a0fb1377"; // Uniswap NonfungiblePositionManager

/// Launchpads we can name. A token from a pad and a raw deploy are different
/// objects and most readers cannot tell them apart, which is the whole point of
/// section 1. An unknown creator contract is reported as an unknown creator
/// contract rather than guessed at.
const KNOWN_LAUNCHPADS = {
  "0x0f1c7cb26d6cd36bd4189e41947658b39437587a": "ArgusPad Portal",
  "0x31198ff00ade358ce533e8ea728e25e4810d5756": "The Ark Portal (retired 2026-09-02)",
};

/**
 * Functions whose PRESENCE in the deployed bytecode changes what a holder is
 * exposed to.
 *
 * Selectors are derived from these strings at startup rather than pasted, so a
 * typo cannot silently turn a check into "never fires".
 *
 * WHAT A HIT MEANS, stated carefully because the temptation to overclaim is
 * strong: the four bytes appear in the code. It is not proof the function is
 * reachable, that it is owner-gated, or that anyone intends to call it. Four
 * bytes can also collide with an unrelated constant. So the report says the
 * selector is present, and pairs it with owner(), because a renounced owner
 * makes an owner-gated setter dead code and printing the setter without that is
 * the false alarm this section would otherwise generate.
 */
const RISK_FUNCTIONS = [
  ["setFees(uint256,uint256)", "change the buy and sell tax"],
  ["setTaxes(uint256,uint256)", "change the buy and sell tax"],
  ["setBuyTax(uint256)", "change the buy tax"],
  ["setSellTax(uint256)", "change the sell tax"],
  ["setFee(uint256)", "change a fee"],
  ["updateFees(uint256,uint256)", "change the fees"],
  ["mint(address,uint256)", "create new supply"],
  ["burn(uint256)", "destroy supply"],
  ["pause()", "halt every transfer"],
  ["unpause()", "resume transfers"],
  ["blacklist(address)", "stop one address from trading"],
  ["setBlacklist(address,bool)", "stop one address from trading"],
  ["addBlacklist(address)", "stop one address from trading"],
  ["setMaxWallet(uint256)", "cap what one wallet may hold"],
  ["setMaxTxAmount(uint256)", "cap the size of a single trade"],
  ["setTradingEnabled(bool)", "switch trading on or off"],
  ["enableTrading()", "switch trading on"],
  ["setExcludedFromFee(address,bool)", "exempt an address from the tax"],
  ["setSwapEnabled(bool)", "switch the tax swap on or off"],
  ["withdrawStuckTokens(address,uint256)", "move tokens out of the contract"],
  ["rescueTokens(address,uint256)", "move tokens out of the contract"],
];

/// Ownership entry points, in the order we try them.
const OWNER_SIGS = ["owner()", "getOwner()", "admin()"];

// ---------------------------------------------------------------- helpers --

const abs = (v) => (v < 0n ? -v : v);
const int256At = (h, i) => {
  const v = BigInt("0x" + h.slice(i * 64, (i + 1) * 64));
  return v >> 255n ? v - (1n << 256n) : v;
};
const uintAtHex = (h, i) => BigInt("0x" + h.slice(i * 64, (i + 1) * 64));

/** keccak256 of an ASCII signature, from the node. Same idiom as watch.mjs: a
 *  pasted topic that is subtly wrong returns no logs, and no logs reads as "this
 *  never happened", which is the worst way for this tool to be wrong. */
const sha3 = (sig) => rpc("web3_sha3", ["0x" + Buffer.from(sig, "utf8").toString("hex")]);
const selectorOf = async (sig) => (await sha3(sig)).slice(0, 10);

const when = (ts) =>
  ts ? new Date(Number(ts) * 1000).toISOString().slice(0, 16).replace("T", " ") + "Z" : "?";

const logTime = (l) => (l.blockTimestamp ? Number(BigInt(l.blockTimestamp)) : null);

/** A USD figure a person can read at a glance, across fifteen orders of magnitude. */
export function usd(n) {
  if (!Number.isFinite(n)) return "?";
  const a = Math.abs(n);
  // Zero first. Without it, 0 falls through every band into toExponential and
  // renders as "$0.00e+0", which reads as a broken tool rather than as nothing.
  if (a === 0) return "$0.00";
  if (a >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (a >= 1_000) return `$${(n / 1_000).toFixed(1)}k`;
  if (a >= 1) return `$${n.toFixed(2)}`;
  if (a >= 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toExponential(2)}`;
}

/** A gap in time, for the column that turned out to matter most. */
export function humanGap(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "?";
  const s = Math.abs(seconds);
  const sign = seconds < 0 ? "-" : "";
  if (s < 90) return `${sign}${Math.round(s)}s`;
  if (s < 5400) return `${sign}${Math.round(s / 60)}min`;
  if (s < 172800) return `${sign}${(s / 3600).toFixed(1)}h`;
  return `${sign}${(s / 86400).toFixed(1)}d`;
}

/**
 * The share of supply bought in the opening blocks, and by how many addresses.
 *
 * The signature of a bundle is several addresses buying within a few blocks of
 * the pool opening. Pure so the window and the arithmetic can be tested without
 * a chain: the launch block is the first trade, not the pool's creation, because
 * a pool can sit unfunded for a while and counting from creation would call an
 * ordinary first buyer a bundler.
 */
export function bundleWindow(trades, windowBlocks) {
  const buys = trades.filter((t) => t.buy);
  if (buys.length === 0) return {launchBlock: null, buyers: [], tokens: 0n, usd: 0, trades: 0};
  const launchBlock = buys[0].block;
  const cutoff = launchBlock + Number(windowBlocks);
  const inWindow = buys.filter((t) => t.block <= cutoff);
  const byAddr = new Map();
  for (const t of inWindow) {
    const e = byAddr.get(t.who) ?? {address: t.who, tokens: 0n, usd: 0, trades: 0, firstBlock: t.block};
    e.tokens += t.tokensRaw;
    e.usd += t.usd;
    e.trades++;
    if (t.block < e.firstBlock) e.firstBlock = t.block;
    byAddr.set(t.who, e);
  }
  const buyers = [...byAddr.values()].sort((a, b) => (b.tokens > a.tokens ? 1 : b.tokens < a.tokens ? -1 : 0));
  return {
    launchBlock,
    cutoff,
    buyers,
    tokens: buyers.reduce((s, b) => s + b.tokens, 0n),
    usd: buyers.reduce((s, b) => s + b.usd, 0),
    trades: inWindow.length,
  };
}

/**
 * The window of `windowBlocks` in which the most addresses made their FIRST buy.
 *
 * The opening window above anchors on the first trade, and on a real token that
 * anchor can be a probe. Architects' first trade was a single $20 buy three days
 * before anyone else appeared, so the opening window reported one address while
 * fifteen wallets arrived inside twenty minutes later on. Both are facts and the
 * reader needs both: the first is "who was there at the start", this is "when
 * did a crowd arrive".
 *
 * Needs no threshold and makes no claim. It is a maximum over a sliding window
 * of first-buy blocks, so on an ordinary token it lands on the busiest hour of
 * an ordinary launch and says so.
 */
export function busiestFirstBuyWindow(trades, windowBlocks) {
  const firsts = new Map();
  for (const t of trades) {
    if (!t.buy || !t.who) continue;
    const cur = firsts.get(t.who);
    if (!cur || t.block < cur.block) firsts.set(t.who, {block: t.block, time: t.time, tokensRaw: t.tokensRaw, usd: t.usd});
  }
  const list = [...firsts.entries()]
    .map(([address, e]) => ({address, ...e}))
    .sort((a, b) => a.block - b.block);
  if (list.length === 0) return {count: 0, buyers: [], from: null, to: null, tokens: 0n, usd: 0};

  const span = Number(windowBlocks);
  let best = {count: 0, start: 0, end: 0};
  let lo = 0;
  for (let hi = 0; hi < list.length; hi++) {
    while (list[hi].block - list[lo].block > span) lo++;
    if (hi - lo + 1 > best.count) best = {count: hi - lo + 1, start: lo, end: hi};
  }
  const buyers = list.slice(best.start, best.end + 1);
  return {
    count: buyers.length,
    buyers,
    from: buyers[0].block,
    to: buyers[buyers.length - 1].block,
    time: buyers[0].time,
    tokens: buyers.reduce((s, b) => s + b.tokensRaw, 0n),
    usd: buyers.reduce((s, b) => s + b.usd, 0),
  };
}

/**
 * Buckets of "how long had this wallet existed before it bought".
 *
 * A distribution rather than a flag, because the flag is the part that needs a
 * threshold and the distribution does not. Measured by hand on ARCANINE, the two
 * wallets that took the most out were funded 0.5h and 0.8h before their first
 * buy while ordinary holders were funded 4 to 35 days before, so the shape of
 * this histogram is the finding and no cutoff has to be defended.
 */
export const GAP_BUCKETS = [
  {label: "under 1 hour", max: 3600},
  {label: "1 to 6 hours", max: 21_600},
  {label: "6 to 24 hours", max: 86_400},
  {label: "1 to 7 days", max: 604_800},
  {label: "over 7 days", max: Infinity},
];

export function gapHistogram(gaps) {
  const counts = GAP_BUCKETS.map(() => 0);
  let unknown = 0;
  for (const g of gaps) {
    if (g === null || g === undefined || !Number.isFinite(g)) {
      unknown++;
      continue;
    }
    counts[GAP_BUCKETS.findIndex((b) => g < b.max)]++;
  }
  return {counts, unknown, total: gaps.length};
}

/** Decode one Uniswap V3 Swap log into a trade priced in USDC. */
export function decodeSwap(log, {usdcIsToken0, decimals}) {
  const h = String(log.data ?? "").replace(/^0x/, "");
  if (h.length < 320) return null;
  const a0 = int256At(h, 0);
  const a1 = int256At(h, 1);
  const sqrtP = uintAtHex(h, 2);
  const usdcDelta = usdcIsToken0 ? a0 : a1;
  const tokenDelta = usdcIsToken0 ? a1 : a0;
  if (usdcDelta === 0n) return null;
  return {
    block: Number(BigInt(log.blockNumber)),
    time: logTime(log),
    // USDC INTO the pool is a buy. The sign is the whole classification and
    // getting it backwards swaps every buyer and seller in the report.
    buy: usdcDelta > 0n,
    usd: Number(abs(usdcDelta)) / 1e6,
    usdcRaw: abs(usdcDelta),
    tokensRaw: abs(tokenDelta),
    tokens: Number(abs(tokenDelta)) / 10 ** decimals,
    priceX18: sqrtP === 0n ? 0n : usdcPerTokenX18(sqrtP, usdcIsToken0, decimals),
    // topics[2] is the RECIPIENT. topics[1] is the sender, which for almost
    // every trade is the router, so grouping on it collapses the whole market
    // into one address.
    who: log.topics?.[2] ? addrFromTopic(log.topics[2]) : "",
    tx: log.transactionHash,
  };
}

const priceUsd = (x18) => Number(x18) / 1e24;

/**
 * Other indexed tokens carrying the same name or symbol as this one.
 *
 * THE MOST LIKELY WAY THIS TOOL HURTS SOMEBODY is producing a completely
 * correct report about the WRONG TOKEN. Every other failure mode here is a
 * wrong number in a right report; this one is a right report that a reader
 * applies to a different contract than the one they are about to buy.
 *
 * Arc has counterfeits that clone identity outright. One token is named
 * "FatCatBatRatWifHat" with the SYMBOL "USDC", on a chain whose gas token is
 * USDC; three separate tokens carry that symbol. Another clones ARCANINE's
 * name, its symbol and its 1e9 supply exactly. A reader who searched by symbol
 * and pasted the first result gets a flawless report about somebody else's
 * contract.
 *
 * So the address is printed at the top, always, and the count of impostors
 * beside it. Bounded to the committed index, which is the tokens with real
 * liquidity: a clone with no market cannot be the one somebody is buying, and
 * saying "0 others" when the index is missing would be a claim we cannot make.
 */
export function findImpostors(token, symbol, name, rows) {
  if (!rows) return null;
  const sym = String(symbol ?? "").trim().toLowerCase();
  const nm = String(name ?? "").trim().toLowerCase();
  const out = {sameSymbol: [], sameName: [], checked: rows.length};
  for (const t of rows) {
    const a = String(t.address ?? "").toLowerCase();
    if (!a || a === token) continue;
    if (sym && String(t.symbol ?? "").trim().toLowerCase() === sym) out.sameSymbol.push(a);
    if (nm && String(t.name ?? "").trim().toLowerCase() === nm) out.sameName.push(a);
  }
  return out;
}

/**
 * The most every address ever held, replayed from the token's own transfers.
 *
 * This is what makes an EXITED wallet visible at all. The chain will tell you
 * what an address holds now and nothing else, so a wallet that bought the floor
 * and sold the top is indistinguishable from one that never appeared - unless
 * you replay the ledger. Selecting the addresses to analyse on their current
 * balance therefore excludes, by construction, precisely the wallets whose
 * behaviour a buyer most wants to see.
 *
 * One pass over the logs the report has already walked, so it costs nothing
 * beyond the arithmetic.
 */
export function peakBalances(logs) {
  const now = new Map();
  const peak = new Map();
  for (const l of logs) {
    if (l.v === undefined) return null; // an older cache, before values were kept
    const v = BigInt(l.v);
    if (v === 0n) continue;
    if (l.f !== ZERO_ADDR) {
      const b = (now.get(l.f) ?? 0n) - v;
      now.set(l.f, b);
    }
    if (l.t !== ZERO_ADDR) {
      const b = (now.get(l.t) ?? 0n) + v;
      now.set(l.t, b);
      if (b > (peak.get(l.t) ?? 0n)) peak.set(l.t, b);
    }
  }
  return {peak, replayedNow: now};
}

const ZERO_ADDR = "0x0000000000000000000000000000000000000000";

/**
 * The most this set of wallets ever held AT THE SAME TIME.
 *
 * The question behind "are they still holding" is really "have they already
 * sold", and a current balance cannot answer it: a group that has exited and a
 * group that never bought look identical today. This replays the group's
 * combined balance forward through the token's own Transfer log and keeps the
 * high-water mark.
 *
 * COMBINED, not the sum of each wallet's own peak. Those are different numbers
 * and the second is always the larger: three wallets that each held 1% in turn,
 * passing it between them, never held 3% together. Summing individual peaks
 * would report a group as three times the size it ever was.
 *
 * RECONCILED before it is believed. The replay is only right if it saw every
 * transfer, and the scan window may not have. So the replayed final balance is
 * compared against the live `balanceOf` total the report already has: if they
 * disagree the peak is not returned at all, because a high-water mark computed
 * from a partial ledger is a number with no meaning that looks like a finding.
 */
export function peakCombined(members, logs, actualNowRaw) {
  const set = new Set(members.map((m) => String(m).toLowerCase()));
  if (set.size === 0) return null;

  const balances = new Map();
  let total = 0n;
  let peak = 0n;
  let peakBlock = null;

  for (const l of logs) {
    // A log without a value is from an older cache, before values were kept.
    // Bail rather than replay a ledger with holes in it.
    if (l.v === undefined) return null;
    const inGroup = set.has(l.t) || set.has(l.f);
    if (!inGroup) continue;
    const v = BigInt(l.v);
    if (set.has(l.f)) {
      const b = (balances.get(l.f) ?? 0n) - v;
      balances.set(l.f, b);
      total -= v;
    }
    if (set.has(l.t)) {
      const b = (balances.get(l.t) ?? 0n) + v;
      balances.set(l.t, b);
      total += v;
    }
    if (total > peak) {
      peak = total;
      peakBlock = l.b;
    }
  }

  // The reconciliation. A tolerance rather than equality because one dropped
  // page shifts the tail, and a tenth of a percent of the peak is far below
  // anything a reader would act on.
  const drift = total > actualNowRaw ? total - actualNowRaw : actualNowRaw - total;
  const tolerance = peak / 1000n;
  if (drift > tolerance) return null;

  return {peakRaw: peak, peakBlock, replayedNowRaw: total};
}

/** How many of a group's wallets still hold anything. */
export function holdingSplit(wallets) {
  let holding = 0;
  for (const w of wallets) if ((w.balance ?? 0n) > 0n) holding++;
  return {holding, empty: wallets.length - holding, total: wallets.length};
}

/**
 * The handful of facts a reader should see before they read anything else.
 *
 * Every entry is a restatement of something in the body with a pointer to where
 * it came from, so this section can be read on its own and checked against the
 * section it names. It is NOT a score and NOT a verdict: the entries are not
 * weighted, not ordered by severity, and carry no adjective. A reader who scans
 * only this list should come away with observations they can act on, not with a
 * conclusion this tool put in their head.
 *
 * Pure, so the no-adjective rule can be asserted by a test rather than kept by
 * hand. If you are about to add "suspicious" or "risky" to a line here, add a
 * number to it instead.
 */
export const isControlToken = (token) => String(token).toLowerCase() === CONTROL.address;

export function glance(r) {
  const out = [];
  const pct = (v) => pctOfSupply(v, r.totalSupply);
  const add = (section, text) => out.push({section, text});

  if (r.impostors && (r.impostors.sameSymbol.length || r.impostors.sameName.length)) {
    // The UNION. A clone that copies both the name and the symbol is one
    // impostor, not two, and the ARCANINE clone copies both. Adding the two
    // lists doubles it, which is the kind of inflation that makes a reader stop
    // believing the rest of the page.
    const both = new Set([...r.impostors.sameSymbol, ...r.impostors.sameName]);
    const what =
      r.impostors.sameSymbol.length && r.impostors.sameName.length
        ? "name and symbol"
        : r.impostors.sameSymbol.length
          ? "symbol"
          : "name";
    add(1, `${both.size} other token(s) with liquidity share this token's ${what}, so check the address at the top`);
  }
  if (r.launch?.rawDeploy) {
    add(1, `published straight from a wallet, not through a launchpad`);
  } else if (r.launch?.launchpad) {
    add(1, `launched through ${r.launch.launchpad}`);
  } else if (r.launch) {
    add(1, `created by a contract this tool cannot identify as a launchpad`);
  }

  if (r.owner && r.owner.address === ZERO) add(2, "ownership is renounced");
  else if (r.owner) add(2, `one address still owns the contract: ${r.owner.address}`);
  else add(2, "the contract answers no owner() this tool knows to ask for");

  if (r.risky.length) {
    const gated = r.owner && r.owner.address === ZERO;
    add(
      2,
      `the bytecode carries selectors for ${r.risky.length} function(s) that can change a holder's position` +
        (gated ? ", though ownership is renounced" : "")
    );
  }
  if (r.observedTax?.buy) add(2, `buyers in the sample paid ${(r.observedTax.buy.medianBps / 100).toFixed(2)}% tax`);
  if (r.observedTax?.sell) add(2, `sellers in the sample paid ${(r.observedTax.sell.medianBps / 100).toFixed(2)}% tax`);

  if (r.trades.length) {
    const last = r.trades[r.trades.length - 1];
    let ath = r.trades[0];
    for (const t of r.trades) if (t.priceX18 > ath.priceX18) ath = t;
    const dd = ath.priceX18 > 0n ? 100 * (1 - Number(last.priceX18) / Number(ath.priceX18)) : 0;
    add(4, `${usd(priceUsd(last.priceX18))} now, ${dd >= 0 ? "down" : "up"} ${Math.abs(dd).toFixed(1)}% from its high on ${when(ath.time)}`);
  }

  if (r.bundle?.buyers?.length > 1) {
    add(6, `${r.bundle.buyers.length} addresses bought inside the opening window, taking ${pct(r.bundle.tokens).toFixed(2)}% of supply`);
  }
  if (r.busiest?.count > 1) {
    // NOT called a share of supply. It is gross flow over the window: a token
    // resold into the pool and bought again is counted twice, and one real token
    // reported 109.44% "of supply" as the first line a reader saw.
    add(6, `${r.busiest.count} addresses made their first buy inside one window on ${when(r.busiest.time)}, ${usd(r.busiest.usd)} of cumulative buying`);
  }

  const gaps = [...r.fundings.entries()].filter(([a]) => r.firstBuyTime.has(a));
  const fresh = gaps.filter(([, f]) => f.gapSeconds !== null && f.gapSeconds < 3600).length;
  if (gaps.length) add(8, `${fresh} of ${gaps.length} addresses here were funded less than an hour before their first buy, which the healthy control token also showed`);

  // ONE line, carrying the control number, and no addresses. A bare count is
  // alarming on its own, and this measurement points the wrong way: the healthy
  // comparison token scores HIGHER. Naming the wallets here would implicate real
  // people with something our own control calls normal.
  // A group that has SOLD OUT still qualifies. Filtering on the current share
  // alone silently removed the rows most worth reading.
  const material = (c) => Math.max(c.supplyPct ?? 0, c.peakPct ?? 0) >= 0.25;
  const groups = r.clusters.filter((c) => !c.infrastructure && material(c));
  if (groups.length) {
    const wallets = new Set();
    for (const c of groups) for (const w of c.wallets) wallets.add(w.holder);
    add(
      9,
      isControlToken(r.token)
        ? `${wallets.size} wallets here share a funding source; this token IS the comparison ` +
          `token others are measured against, so there is nothing to compare it with`
        : `${wallets.size} wallets here share a funding source; the same measurement on ` +
          `${CONTROL.token}, which was trading near its high, found ${CONTROL.wallets}, so this is ` +
          `ordinary for Arc and says nothing on its own`
    );
  }

  if (r.lp?.positions?.length) {
    const withdrawable = r.lp.positions.filter((p) => p.ownerIsContract === false && !p.burned).length;
    const burned = r.lp.positions.filter((p) => p.burned).length;
    if (withdrawable) add(3, `${withdrawable} of ${r.lp.positions.length} liquidity position(s) are held by wallets that can withdraw them`);
    if (burned) add(3, `${burned} of ${r.lp.positions.length} liquidity position(s) can no longer be withdrawn`);
  } else if (r.lp) {
    add(3, "who can withdraw the liquidity was not established");
  }

  const topHolder = r.holders.find(([a]) => !r.excluded.has(a));
  if (topHolder) add(5, `the largest holder that is not the pool holds ${pct(topHolder[1]).toFixed(2)}% of supply`);

  // In section order, because the header promises that and because the order is
  // the one editorial decision this list makes: provenance first, then what the
  // contract can do, then the liquidity. A stable sort keeps entries from one
  // section in the order they were added.
  return out.sort((a, b) => a.section - b.section);
}

// ------------------------------------------------------------ chain reads --

/**
 * Who deployed this token, when, and through what.
 *
 * From the token's own mint: the first Transfer out of the zero address is in
 * the creation transaction for essentially every launch, and that transaction
 * answers the whole question at once. `receipt.contractAddress` equal to the
 * token means somebody deployed it directly and `tx.from` is that person. A null
 * `contractAddress` with a `tx.to` means a CONTRACT created it, `tx.to` is that
 * contract, and `tx.from` is whoever asked it to.
 *
 * Measured on the two test tokens: ARCANINE is a raw deploy by
 * 0x937933e1..., and Architects was created by a 130-byte contract at
 * 0x80b42aed... on behalf of 0xa6735bb3.... Those are different objects and a
 * reader deserves to see which one they are holding.
 */
async function readLaunch(token, fromBlock, head, attempts = 3) {
  // RETRIED, and the two outcomes kept apart. Every failure used to collapse to
  // null: 4 of 19 tokens in a sweep lost the deployer entirely, one shipped
  // valid JSON with launch:null, and nothing distinguished "this token has no
  // readable launch transaction" from "one RPC call flaked" - which re-running
  // the same token proved it was.
  for (let a = 0; a < attempts; a++) {
    const out = await readLaunchOnce(token, fromBlock, head);
    if (out) return out;
    if (a < attempts - 1) await sleep(500 * (a + 1));
  }
  // Reached only when every attempt came back empty. Distinguishable downstream
  // from a thrown error, which the caller turns into `null`.
  return {kind: "notFound", reason: `no mint found in ${attempts} attempts from block ${fromBlock}`};
}

async function readLaunchOnce(token, fromBlock, head) {
  const zeroTopic = "0x" + "0".repeat(64);
  // The mint is at or just after the deploy. A small window, widened once,
  // rather than a walk of the chain.
  for (const span of [2_000n, MAX_LOG_SPAN, MAX_LOG_SPAN * 20n]) {
    const hi = fromBlock + span > head ? head : fromBlock + span;
    let logs;
    try {
      logs = await getLogsSplit({address: token, topics: [TRANSFER_TOPIC, zeroTopic]}, fromBlock, hi);
    } catch {
      continue;
    }
    if (logs.length === 0) continue;
    logs.sort((a, b) =>
      Number(BigInt(a.blockNumber) - BigInt(b.blockNumber)) || Number(BigInt(a.logIndex) - BigInt(b.logIndex))
    );
    const first = logs[0];
    const [tx, receipt] = await Promise.all([
      rpc("eth_getTransactionByHash", [first.transactionHash]).catch(() => null),
      rpc("eth_getTransactionReceipt", [first.transactionHash]).catch(() => null),
    ]);
    const created = receipt?.contractAddress?.toLowerCase() ?? null;
    const rawDeploy = created === token;
    const creator = tx?.to ? tx.to.toLowerCase() : null;
    return {
      mintBlock: Number(BigInt(first.blockNumber)),
      mintTime: logTime(first),
      mintTo: addrFromTopic(first.topics[2]),
      mintAmount: BigInt(first.data ?? "0x0"),
      tx: first.transactionHash,
      deployer: tx?.from?.toLowerCase() ?? null,
      rawDeploy,
      creator: rawDeploy ? null : creator,
      launchpad: rawDeploy ? null : KNOWN_LAUNCHPADS[creator] ?? null,
      ...(rawDeploy || !creator ? {} : await profileCreator(creator)),
    };
  }
  return null;
}

/// ERC-1967 implementation slot: keccak256("eip1967.proxy.implementation") - 1.
const ERC1967_IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

/// Above this many deployments, a contract is a factory. A contract's nonce
/// STARTS at 1 under EIP-161, so 1 means zero deployments and the threshold has
/// to sit comfortably clear of it. Ten is arbitrary but far from the boundary:
/// the measured launchpad had deployed about 3,038.
const FACTORY_DEPLOY_FLOOR = 10;

/**
 * What kind of contract created this token.
 *
 * RECOGNISING THAT SOMETHING IS A PAD IS THE LOAD-BEARING FACT, and it costs one
 * call. The report used to shrug at any creator it could not name - "a contract
 * at 0x80b42aed... (not a pad this tool knows)" - while one
 * eth_getTransactionCount says that contract has deployed about 3,038 others.
 * That is a launchpad by any definition, and a reader can act on it. Knowing its
 * BRAND is a nice-to-have; knowing it is a factory is the thing.
 *
 * A contract's nonce is its CREATE count, and it starts at 1 rather than 0, so
 * "nonce 1" means it has deployed nothing. Do not read 1 as one deployment.
 *
 * The implementation slot is read too, because a 130-byte creator is a proxy and
 * its behaviour lives at the address behind it.
 */
async function profileCreator(creator) {
  const [nonceRet, code, implRet] = await Promise.all([
    rpc("eth_getTransactionCount", [creator, "latest"]).catch(() => null),
    rpc("eth_getCode", [creator, "latest"]).catch(() => null),
    rpc("eth_getStorageAt", [creator, ERC1967_IMPL_SLOT, "latest"]).catch(() => null),
  ]);
  const nonce = nonceRet === null ? null : Number(BigInt(nonceRet));
  const impl =
    typeof implRet === "string" && implRet.length >= 66 && BigInt(implRet) !== 0n
      ? "0x" + implRet.slice(26, 66).toLowerCase()
      : null;
  return {
    creatorNonce: nonce,
    // Minus one for the EIP-161 starting value. Null when the read failed,
    // because zero would read as "has never deployed anything".
    creatorDeploys: nonce === null ? null : Math.max(0, nonce - 1),
    creatorIsFactory: nonce === null ? null : nonce - 1 >= FACTORY_DEPLOY_FLOOR,
    creatorCodeSize: typeof code === "string" ? (code.length - 2) / 2 : null,
    creatorImplementation: impl,
  };
}

/** owner(), if the contract answers one. The zero address means renounced, and
 *  that single fact retires every owner-gated setter found below it. */
async function readOwner(token) {
  for (const sig of OWNER_SIGS) {
    try {
      const ret = await call(token, await selectorOf(sig));
      if (!ret || ret === "0x" || ret.length < 66) continue;
      return {sig, address: "0x" + ret.slice(26, 66).toLowerCase()};
    } catch {
      // A revert means "this contract has no such function", which is an answer.
    }
  }
  return null;
}

/**
 * Which risky selectors appear in the deployed bytecode.
 *
 * A substring search, which is the standard heuristic and has the limits the
 * report states: a present selector may be unreachable, may be owner-gated
 * behind an owner that has been renounced, and four bytes can collide with an
 * unrelated constant. It is still worth doing, because the alternative on a
 * chain with no verified sources is to tell the reader nothing at all about what
 * the contract is able to do to them.
 *
 * A PROXY defeats it entirely: the logic lives elsewhere and the code here is a
 * stub. Small code with a delegatecall is reported as such rather than as a
 * clean bill of health.
 */
async function scanRiskSelectors(code) {
  const body = code.replace(/^0x/, "").toLowerCase();
  const found = [];
  for (const [sig, meaning] of RISK_FUNCTIONS) {
    const sel = (await selectorOf(sig)).slice(2);
    if (body.includes(sel)) found.push({sig, meaning, selector: "0x" + sel});
  }
  return found;
}

/**
 * The tax a buyer and a seller actually paid, measured from real trades.
 *
 * The pool's Swap event says how many tokens left the pool; the token's own
 * Transfer log says how many reached the trader. The difference is what the
 * contract took on the way through. This is the only tax measurement that works
 * on a token with no verified source and no standard getter, and it is an
 * OBSERVATION rather than a rate: it reflects what these particular traders
 * paid, so an exempt address or a max-wallet trim lands in it too.
 *
 * One receipt per sampled trade. Sampled from the most recent trades, because
 * what the tax was six weeks ago is not what a buyer today would pay.
 *
 * UNEXERCISED, and it is worth writing down why rather than leaving the next
 * person to go looking. This has never returned a non-zero figure, because no
 * taxed token could be found on Arc to test it against. Of the first 200 tokens
 * in the committed index, ZERO answer currentTaxes() at all, and The Ark's own
 * Portal - which launches tax tokens by design - has deployed nothing yet:
 * tokenCount() reads 0 and its nonce is 1, which under EIP-161 is the value a
 * contract STARTS at rather than a count of one creation. (Checked against the
 * Uniswap V3 factory at nonce 5,859 and two tokens that create nothing, both at
 * 1. Do not read a contract nonce of 1 as "deployed one thing".)
 *
 * So a 0.00% reading here agrees with tokens that had nothing to find, which is
 * not the same as being correct. The report says exactly that in its own output
 * rather than presenting it as a result.
 */
async function observeTax(trades, token, pool, sample) {
  const pick = (side) =>
    trades
      .filter((t) => t.buy === side && t.tokensRaw > 0n && t.who && t.who !== pool)
      .slice(-sample);
  const out = {buy: [], sell: []};
  for (const [side, list] of [["buy", pick(true)], ["sell", pick(false)]]) {
    await Promise.all(
      list.map(async (t) => {
        const r = await rpc("eth_getTransactionReceipt", [t.tx]).catch(() => null);
        if (!r?.logs) return;
        let moved = 0n;
        for (const l of r.logs) {
          if (String(l.address).toLowerCase() !== token) continue;
          if (!l.topics || l.topics[0] !== TRANSFER_TOPIC || l.topics.length < 3) continue;
          const f = addrFromTopic(l.topics[1]);
          const to = addrFromTopic(l.topics[2]);
          // A buy: pool -> trader. A sell: trader -> pool.
          if (side === "buy" && f === pool && to === t.who) moved += BigInt(l.data ?? "0x0");
          if (side === "sell" && to === pool && f === t.who) moved += BigInt(l.data ?? "0x0");
        }
        if (moved === 0n) return;
        // For a buy the pool sends `tokensRaw` and the trader receives `moved`.
        // For a sell the trader sends `moved` and the pool receives `tokensRaw`.
        const sent = side === "buy" ? t.tokensRaw : moved;
        const got = side === "buy" ? moved : t.tokensRaw;
        if (sent === 0n) return;
        const bps = Number(((sent - got) * 10_000n) / sent);
        out[side].push(bps);
      })
    );
  }
  const summarise = (arr) => {
    if (arr.length === 0) return null;
    const s = [...arr].sort((a, b) => a - b);
    return {n: s.length, medianBps: s[s.length >> 1], minBps: s[0], maxBps: s[s.length - 1]};
  };
  return {buy: summarise(out.buy), sell: summarise(out.sell)};
}

/**
 * sqrt(1.0001^tick) in Q96, the price at a tick boundary.
 *
 * Computed in floating point and then widened, not with Uniswap's exact
 * bit-twiddling constants. That is a deliberate trade: this feeds a PERCENTAGE
 * of a pool's dollars, where a relative error of 1e-12 is invisible, and the
 * exact version is 20 lines of magic numbers whose only failure mode is a typo
 * nobody would catch. Do not reuse this to price a trade.
 */
export function sqrtRatioAtTick(tick) {
  const t = Number(tick);
  if (!Number.isFinite(t)) return 0n;
  return BigInt(Math.round(Math.pow(1.0001, t / 2) * 2 ** 96));
}

/**
 * What a position would return if it were withdrawn at the current price.
 *
 * The standard Uniswap V3 identity, in the three cases that matter: below the
 * range a position is entirely token0, above it entirely token1, and inside it
 * holds some of each. A position OUT of range still holds real money, which is
 * why all three cases are handled rather than only the interesting one.
 *
 * Pure, so the arithmetic can be checked without a chain.
 */
export function positionAmounts({liquidity, tickLower, tickUpper, sqrtP}) {
  const L = BigInt(liquidity ?? 0);
  if (L <= 0n) return {amount0: 0n, amount1: 0n};
  let a = sqrtRatioAtTick(tickLower);
  let b = sqrtRatioAtTick(tickUpper);
  if (a > b) [a, b] = [b, a];
  const p = BigInt(sqrtP ?? 0);
  if (a <= 0n || b <= 0n || p <= 0n) return {amount0: 0n, amount1: 0n};
  const Q = 1n << 96n;

  if (p <= a) return {amount0: (L * Q * (b - a)) / (a * b), amount1: 0n};
  if (p >= b) return {amount0: 0n, amount1: (L * (b - a)) / Q};
  return {
    amount0: (L * Q * (b - p)) / (p * b),
    amount1: (L * (p - a)) / Q,
  };
}

/**
 * A position's worth in USDC, at the pool's current price.
 *
 * The number section 3 was missing. "9 of 14 positions are held by wallets"
 * could be five percent of the liquidity or ninety-five, and a reader cannot
 * tell which from a count. This is the difference between a fact and an
 * actionable one.
 */
export function positionValueUsd6({liquidity, tickLower, tickUpper, sqrtP, tokenIsToken0, priceX18, decimals = 18}) {
  const {amount0, amount1} = positionAmounts({liquidity, tickLower, tickUpper, sqrtP});
  const tokenAmount = tokenIsToken0 ? amount0 : amount1;
  const usdcAmount = tokenIsToken0 ? amount1 : amount0;
  // priceX18 is USDC(6dp) per WHOLE token, scaled 1e18, so the raw amount has to
  // be divided by the token's own unit and then by that 1e18.
  //
  // The divisor was a hardcoded 1e36, which is only correct at 18 decimals. On a
  // 9dp token the token leg came out 30x low; on a 6dp one it floored to zero,
  // leaving only the USDC leg, and a position sitting entirely on the token side
  // valued the whole thing at 0 - which then made section 3 report "could not be
  // priced" and computed every withdrawable/locked share against a corrupted
  // denominator. Every test token was 18dp, which is why it never showed.
  const unit = 10n ** (18n + BigInt(decimals ?? 18));
  const tokenValue = (tokenAmount * BigInt(priceX18 ?? 0)) / unit;
  return usdcAmount + tokenValue;
}

/**
 * Who can pull the liquidity.
 *
 * Every position in a Uniswap V3 pool belongs to an `owner` named in the pool's
 * own Mint event. When that owner is the NonfungiblePositionManager the real
 * holder is whoever owns the position NFT, so the tokenId is read out of the
 * same transaction's IncreaseLiquidity log and `ownerOf` answers the question.
 *
 * Burned or locked is what a buyer hopes to see. An EOA holding the position is
 * not an accusation; it is the fact that one address can withdraw the market.
 */
async function readLiquidity({mints, burns, pool, token, decimals, totalSupply, poolState, priceX18}) {
  const owners = new Map(); // owner -> {mints, liquidity}
  for (const m of mints) {
    const o = addrFromTopic(m.topics[1]);
    const e = owners.get(o) ?? {mints: 0, blocks: []};
    e.mints++;
    e.blocks.push(Number(BigInt(m.blockNumber)));
    owners.set(o, e);
  }

  const positions = [];
  const npmMints = mints.filter((m) => addrFromTopic(m.topics[1]) === NPM);
  const incTopic = await sha3("IncreaseLiquidity(uint256,uint128,uint256,uint256)");
  const seenTx = new Set();
  for (const m of npmMints.slice(0, 25)) {
    if (seenTx.has(m.transactionHash)) continue;
    seenTx.add(m.transactionHash);
    const r = await rpc("eth_getTransactionReceipt", [m.transactionHash]).catch(() => null);
    for (const l of r?.logs ?? []) {
      if (String(l.address).toLowerCase() !== NPM) continue;
      if (l.topics?.[0] !== incTopic) continue;
      positions.push({tokenId: BigInt(l.topics[1]), block: Number(BigInt(m.blockNumber))});
    }
  }

  // One row per position. The same tokenId can be minted into more than once,
  // and listing it twice reads as two positions, which overstates how many
  // separate hands the liquidity is in.
  const byId = new Map();
  for (const p of positions) if (!byId.has(String(p.tokenId))) byId.set(String(p.tokenId), p);
  const unique = [...byId.values()];

  for (const p of unique) {
    // ownerOf REVERTS for a burned NFT rather than returning zero, which is the
    // best possible answer here and must not be flattened into "could not read":
    // a position whose NFT no longer exists is one nobody can withdraw.
    const ret = await call(NPM, "0x6352211e" + p.tokenId.toString(16).padStart(64, "0")).catch(() => null);
    if (ret === null) {
      p.owner = null;
      p.burned = true;
      continue;
    }
    p.owner = ret.length >= 66 ? "0x" + ret.slice(26, 66).toLowerCase() : null;
    p.burned = p.owner === ZERO;
    if (p.owner && !p.burned) {
      // Tri-state, and the direction matters more here than anywhere. Reading a
      // missing answer as "has code" tells somebody the liquidity may be locked
      // when nothing was read at all, and a false reassurance is the failure
      // that costs a reader money rather than the one that costs somebody their
      // reputation. Only a real string decides.
      const code = await rpc("eth_getCode", [p.owner, "latest"]).catch(() => null);
      p.ownerIsContract = typeof code === "string" ? code !== "0x" : null;
    }
  }
  positions.length = 0;
  positions.push(...unique);

  const [poolToken, poolUsdc] = await Promise.all([
    call(token, SEL.balanceOf + encAddr(pool)).then((r) => uintAt(r, 0)).catch(() => 0n),
    call(USDC, SEL.balanceOf + encAddr(pool)).then((r) => uintAt(r, 0)).catch(() => 0n),
  ]);

  // WHAT EACH POSITION IS WORTH, which is the number a count of positions does
  // not give you: nine of fourteen could be five percent of the money or ninety
  // five, and nothing on the page said which.
  //
  // positions(tokenId) returns twelve words; tickLower, tickUpper and liquidity
  // sit at 5, 6 and 7. A failed read leaves the value NULL rather than zero,
  // because zero would quietly shrink the denominator and inflate every share
  // computed from it.
  if (poolState?.sqrtP) {
    await Promise.all(
      positions.map(async (p) => {
        const ret = await call(NPM, "0x99fbab88" + p.tokenId.toString(16).padStart(64, "0")).catch(() => null);
        if (!ret || ret.length < 2 + 12 * 64) return;
        const word = (i) => BigInt("0x" + ret.slice(2 + i * 64, 2 + (i + 1) * 64));
        const asInt = (v) => (v >= 1n << 255n ? v - (1n << 256n) : v);
        p.tickLower = asInt(word(5));
        p.tickUpper = asInt(word(6));
        p.liquidity = word(7);
        p.valueUsd6 = positionValueUsd6({
          liquidity: p.liquidity,
          tickLower: p.tickLower,
          tickUpper: p.tickUpper,
          sqrtP: poolState.sqrtP,
          tokenIsToken0: poolState.tokenIsToken0,
          priceX18,
          decimals,
        });
      })
    );
  }

  // Split the DOLLARS by who holds the position, not the positions by count.
  // `unpriced` is carried so a partial read can never masquerade as a complete
  // split: if it is non-zero the shares below do not add up and the report says
  // so rather than quietly normalising over what it managed to read.
  const dollars = {withdrawable: 0n, locked: 0n, contractHeld: 0n, unknownHolder: 0n, unpriced: 0};
  for (const p of positions) {
    if (p.valueUsd6 === undefined || p.valueUsd6 === null) {
      dollars.unpriced++;
      continue;
    }
    const burned = p.burned || p.owner === ZERO || p.owner === DEAD;
    if (burned) dollars.locked += p.valueUsd6;
    else if (p.ownerIsContract === true) dollars.contractHeld += p.valueUsd6;
    else if (p.ownerIsContract === false) dollars.withdrawable += p.valueUsd6;
    else dollars.unknownHolder += p.valueUsd6;
  }
  dollars.total = dollars.withdrawable + dollars.locked + dollars.contractHeld + dollars.unknownHolder;

  return {
    owners: [...owners.entries()].map(([address, e]) => ({address, ...e})),
    positions,
    dollars,
    poolToken,
    poolUsdc,
    poolSharePct: pctOfSupply(poolToken, totalSupply),
    burnCount: burns.length,
    decimals,
  };
}

/**
 * Other tokens deployed by the same address.
 *
 * Resolved the same way as section 1, per token, because the cheap alternative
 * (matching on who received the mint) systematically MISSES pad launches: a pad
 * mints to itself, not to the dev, and pad launches are exactly the population
 * this section is about.
 *
 * Bounded to the committed Arc index, which is the tokens with real liquidity
 * rather than every deploy on the chain. That limit is stated in the output,
 * because "no other tokens" and "no other tokens above the liquidity floor" are
 * different claims and only one of them is true here.
 */
async function readDevHistory(deployer, token, indexPath, opts) {
  let rows = [];
  try {
    rows = JSON.parse(fs.readFileSync(indexPath, "utf8")).tokens ?? [];
  } catch {
    return null;
  }
  const candidates = rows.filter(
    (t) => t.address && String(t.address).toLowerCase() !== token && Number(t.createdBlock) > 0
  );
  const zeroTopic = "0x" + "0".repeat(64);
  const others = [];
  let checked = 0;
  await runPages(
    candidates,
    async (t) => {
      const addr = String(t.address).toLowerCase();
      const from = BigInt(t.createdBlock);
      const logs = await getLogsSplit(
        {address: addr, topics: [TRANSFER_TOPIC, zeroTopic]},
        from,
        from + 2_000n
      ).catch(() => []);
      checked++;
      if (logs.length === 0) return;
      const tx = await rpc("eth_getTransactionByHash", [logs[0].transactionHash]).catch(() => null);
      if (tx?.from?.toLowerCase() === deployer) {
        others.push({
          address: addr,
          symbol: t.symbol ?? "?",
          createdBlock: Number(t.createdBlock),
          marketCapUsdc6: t.marketCapUsdc6 ?? null,
          liquidityUsdc6: t.liquidityUsdc6 ?? null,
        });
      }
    },
    opts
  );
  return {others, checked, considered: candidates.length};
}

// ------------------------------------------------------------------ main ---

function parseArgs(argv) {
  const args = argv.slice(2);
  const tokens = args.filter((a) => /^0x[0-9a-fA-F]{40}$/.test(a)).map((a) => a.toLowerCase());
  const flag = (name, dflt) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith("--") ? args[i + 1] : dflt;
  };
  return {
    tokens,
    rpc: flag("--rpc", null),
    json: args.includes("--json"),
    early: Number(flag("--early", 20)),
    top: Number(flag("--top", 20)),
    bundleBlocks: Number(flag("--bundle-blocks", 10)),
    // How many holders enter the funding analysis. Generous, because the topic
    // filter takes thousands of addresses in ONE call per page: the page count
    // does not depend on this number, so a wider net costs almost nothing. At
    // 120 the report missed a three-wallet group funded $431/$431/$433 that
    // then bought in the SAME block, because none of the three was individually
    // large enough to make the list.
    analyse: Number(flag("--analyse", 500)),
    taxSample: Number(flag("--tax-sample", 12)),
    dustBelow: BigInt(flag("--dust-below", "100000")),
    /// 8, and raising it barely moves THIS tool. Measured cold on ARCANINE:
    /// 127.0s at 8 against 119.4s at 16, about 6%. The 7x that the per-request
    /// abort is worth came from removing stalls, not from more parallelism, and
    /// this report is not dominated by a single paged walk the way a pure log
    /// scan is. Higher values also lean harder on rpc.arc-scan.org, which
    /// returned 35 of 48 requests bad at concurrency 8 and 39 of 48 at 16, so
    /// the ceiling costs more than it returns here.
    concurrency: Number(flag("--concurrency", 8)),
    devHistory: args.includes("--dev-history"),
    /// Shared-funder groups are OFF the default path. Someone who types
    /// --funders has chosen to investigate; someone reading a report card has
    /// not, and the default must not put dozens of named addresses in front of
    /// them under a heading they will read as suspicion. See CONTROL below.
    funders: args.includes("--funders"),
    from: flag("--from", null),
    /// The FUNDER cache only, and it is on by default. It holds one immutable
    /// fact per wallet - who first sent it money that could have paid for
    /// something - and nothing derived, so it can make a run cheap without
    /// making a number uncertain. --no-cache turns it off.
    cache: !args.includes("--no-cache"),
    cacheDir: flag("--cache-dir", path.join(path.dirname(fileURLToPath(import.meta.url)), ".cache")),
  };
}

/**
 * What two or more tokens have in common.
 *
 * The feature no single report can provide, and the reason the tool takes more
 * than one address. Inside one token, wallets sharing a funder is ordinary.
 * The SAME funder, or the same wallet, turning up in a second token is not: it
 * survives every innocent explanation that works for one launch, because a
 * crowd that happens to buy one token together does not happen to buy a
 * different one together as well.
 *
 * Pure, so it can be tested without a chain.
 */
export function compareTokens(reports) {
  const funderTokens = new Map();
  const walletTokens = new Map();
  const windows = [];
  for (const r of reports) {
    const seenF = new Set();
    const seenW = new Set();
    for (const c of r.clusters) {
      // Infrastructure is shared BY CONSTRUCTION, and that includes the
      // high-fan-out funders. A desk that serves the chain appears in every
      // token on it; that is its job, not evidence about any of them. An
      // earlier version kept fan-out exclusions in scope here and it named a
      // payments desk as a link between two unrelated launches.
      if (c.infrastructure) continue;
      seenF.add(c.funder);
      for (const w of c.wallets) seenW.add(w.holder);
    }
    for (const f of seenF) {
      if (!funderTokens.has(f)) funderTokens.set(f, []);
      funderTokens.get(f).push(r.symbol);
    }
    for (const w of seenW) {
      if (!walletTokens.has(w)) walletTokens.set(w, []);
      walletTokens.get(w).push(r.symbol);
    }
    if (r.busiest?.count > 1) {
      windows.push({symbol: r.symbol, from: r.busiest.from, to: r.busiest.to, time: r.busiest.time, count: r.busiest.count});
    }
  }
  const many = (m) => [...m.entries()].filter(([, v]) => v.length > 1).sort((a, b) => b[1].length - a[1].length);
  return {
    sharedFunders: many(funderTokens).map(([address, tokens]) => ({address, tokens})),
    sharedWallets: many(walletTokens).map(([address, tokens]) => ({address, tokens})),
    windows,
  };
}

async function main() {
  const opt = parseArgs(process.argv);
  if (opt.tokens.length === 0) {
    console.error(
      [
        "usage: node tools/checkup.mjs <token> [<token> ...] [--rpc URL] [--json]",
        "                             [--early N] [--top N] [--bundle-blocks N]",
        "                             [--dev-history] [--no-cache] [--concurrency N]",
        "",
        "  Give more than one token to also report the funders and wallets they share.",
      ].join(String.fromCharCode(10))
    );
    process.exit(1);
  }
  const say = (s) => {
    if (!opt.json) process.stderr.write(s);
  };

  // --rpc wins; otherwise the private endpoint from .env if there is one. Both
  // transports have to be pointed at the same chain view, or one section is
  // read from one endpoint and another from a different one.
  if (opt.rpc) {
    setRpc(opt.rpc);
    useEnvRpc(opt.rpc);
  } else if (useEnvRpc()) {
    say("  using the private endpoint from .env\n");
  }

  const head = BigInt(await rpc("eth_blockNumber", []));
  const reports = [];
  for (const t of opt.tokens) {
    if (opt.tokens.length > 1) say(`\n=== ${t} ===\n`);
    reports.push(await gather(t, opt, head, say));
  }

  if (opt.json) {
    if (reports.length === 1) printJson(reports[0], opt);
    else console.log(JSON.stringify({tokens: reports.map((r) => r.token), shared: compareTokens(reports)}, null, 2));
    return;
  }
  for (const r of reports) printReport(r, opt);
  if (reports.length > 1) printComparison(reports, opt);
}

/**
 * Everything the report needs for ONE token, gathered from the chain.
 *
 * Split out of main so a run can gather several tokens and compare them. That
 * comparison is the one observation no single-token report can produce: a
 * funder, or a wallet, that turns up in two different tokens is a far harder
 * fact than anything visible inside either of them on its own.
 */
async function gather(token, opt, head, say) {
  const started = Date.now();
  const [meta, pool] = await Promise.all([
    readToken(token).catch(() => null),
    findPool(token).catch(() => null),
  ]);
  if (!meta || meta.totalSupply === undefined) {
    throw new Error(`${token} does not answer totalSupply() on chain ${CHAIN_ID}, so it is not an ERC-20 token there`);
  }
  const decimals = meta.decimals;
  const totalSupply = meta.totalSupply;
  const poolAddr = pool?.pool ?? null;

  // The impostor check reads the same committed index the scan floor comes from.
  let indexRows = null;
  try {
    const f = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "ark-web", "public", "arc-tokens.json");
    indexRows = JSON.parse(fs.readFileSync(f, "utf8")).tokens ?? null;
  } catch {
    indexRows = null;
  }
  const impostors = findImpostors(token, meta.symbol, meta.name, indexRows);

  const indexed = opt.from ? null : indexedCreatedBlock(token);
  const fromBlock = opt.from ? BigInt(opt.from) : indexed ?? 0n;
  const floorSource = opt.from ? "--from" : indexed !== null ? "arc-tokens.json" : "block 0";
  say(`  scanning from block ${commas(fromBlock)} (${floorSource}) to ${commas(head)}\n`);

  // Topics computed once, from signatures.
  const [SWAP, MINT, BURN] = await Promise.all([
    sha3("Swap(address,address,int256,int256,uint160,uint128,int24)"),
    sha3("Mint(address,address,int24,int24,uint128,uint256,uint256)"),
    sha3("Burn(address,int24,int24,uint128,uint256,uint256)"),
  ]);

  // ---- walks A and B, together.
  const poolPages = poolAddr ? pagesFor(fromBlock, head) : [];
  say(`  reading the pool's trades and the token's transfers (${commas(poolPages.length * 2)} pages)\n`);
  let poolDone = 0;
  const [poolWalk, tokenWalk] = await Promise.all([
    poolAddr
      ? runPages(
          poolPages,
          ({lo, hi}) => getLogsSplit({address: poolAddr, topics: [[SWAP, MINT, BURN]]}, lo, hi),
          {
            concurrency: opt.concurrency,
            onProgress: (d, n, f) => {
              poolDone = d;
              if (d % 50 === 0) say(`\r    pool ${d}/${n}${f ? `, ${f} failed` : ""}`);
            },
          }
        )
      : Promise.resolve({results: [], failed: 0}),
    scanTokenTransfers(token, fromBlock, head, {
      concurrency: opt.concurrency,
      onProgress: () => {},
    }),
  ]);
  if (poolPages.length > 50) say("\n");

  const poolLogs = [];
  for (const page of poolWalk.results) if (page) poolLogs.push(...page);
  poolLogs.sort(
    (a, b) =>
      Number(BigInt(a.blockNumber) - BigInt(b.blockNumber)) ||
      Number(BigInt(a.logIndex) - BigInt(b.logIndex))
  );
  const swapLogs = poolLogs.filter((l) => l.topics?.[0] === SWAP);
  const mintLogs = poolLogs.filter((l) => l.topics?.[0] === MINT);
  const burnLogs = poolLogs.filter((l) => l.topics?.[0] === BURN);

  const usdcIsToken0 = BigInt(USDC) < BigInt(token);
  const trades = swapLogs.map((l) => decodeSwap(l, {usdcIsToken0, decimals})).filter(Boolean);

  // ---- balances.
  const candidates = new Set();
  const firstTouch = new Map();
  const firstBuy = new Map();
  for (const l of tokenWalk.logs) {
    candidates.add(l.f);
    candidates.add(l.t);
    if (!firstTouch.has(l.t)) firstTouch.set(l.t, l.b);
    if (l.f === poolAddr && !firstBuy.has(l.t)) firstBuy.set(l.t, l.b);
  }
  candidates.delete(ZERO);
  candidates.delete(DEAD);
  say(`  reading ${commas(candidates.size)} balances\n`);
  const balances = await readBalances(token, [...candidates], () => {});
  const holders = [...balances.entries()]
    .filter(([, v]) => v > 0n)
    .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0));
  const accounted = holders.reduce((s, [, v]) => s + v, 0n);

  const labels = {};
  if (poolAddr) labels[poolAddr] = "the pool";
  labels[token] = "the token contract";
  for (const a of NEVER_A_FUNDER) labels[a] = labels[a] ?? "protocol address";
  const excluded = new Set(Object.keys(labels));
  const circulating = holders.reduce((s, [a, v]) => (excluded.has(a) ? s : s + v), 0n);

  // ---- launch, ownership, code.
  say("  reading the launch transaction and the contract\n");
  const [launch, owner, code] = await Promise.all([
    readLaunch(token, fromBlock, head).catch(() => null),
    readOwner(token),
    rpc("eth_getCode", [token, "latest"]).catch(() => null),
  ]);
  // "No risky selector found" and "the bytecode could not be read" are the same
  // empty array and completely different claims. The second one printed as the
  // first tells a reader the contract cannot mint, pause or blacklist them on
  // the strength of a call that never came back.
  const codeRead = typeof code === "string" && code.length > 2;
  const risky = codeRead ? await scanRiskSelectors(code) : [];
  const declaredTax = await call(token, SEL.currentTaxes)
    .then((r) => ({buyBps: Number(uintAt(r, 0)), sellBps: Number(uintAt(r, 1))}))
    .catch(() => null);
  const observedTax = trades.length ? await observeTax(trades, token, poolAddr, opt.taxSample) : {buy: null, sell: null};

  // ---- early buyers and the bundle window.
  const bundle = bundleWindow(trades, opt.bundleBlocks);
  const busiest = busiestFirstBuyWindow(trades, opt.bundleBlocks * 60);
  const earlySeen = new Set();
  const earlyBuyers = [];
  for (const t of trades) {
    if (!t.buy || !t.who || t.who === poolAddr || earlySeen.has(t.who)) continue;
    earlySeen.add(t.who);
    earlyBuyers.push(t);
    if (earlyBuyers.length >= opt.early) break;
  }

  // ---- the funding walk, over the addresses the report will actually name.
  // Chosen on PEAK holding, not on what an address holds today. Selecting on the
  // current balance excludes every wallet that has already sold, which is the
  // population whose behaviour a buyer most wants to see: a group that took its
  // money out is invisible if the only wallets analysed are the ones that
  // stayed.
  const replay = peakBalances(tokenWalk.logs);
  const everHeld = replay
    ? [...replay.peak.entries()]
        .filter(([a, v]) => !excluded.has(a) && v > 0n)
        .sort((x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : 0))
        .slice(0, opt.analyse)
    : holders.filter(([a]) => !excluded.has(a)).slice(0, opt.analyse);

  const analysed = new Map();
  for (const t of earlyBuyers) analysed.set(t.who, firstTouch.get(t.who) ?? t.block);
  for (const [a] of everHeld) {
    analysed.set(a, firstTouch.get(a) ?? Number(head));
  }
  for (const b of bundle.buyers.slice(0, 40)) analysed.set(b.address, firstTouch.get(b.address) ?? b.firstBlock);
  for (const a of excluded) analysed.delete(a);

  say(`  finding who first funded ${commas(analysed.size)} addresses\n`);
  const fundingScan = await resolveFunders(analysed, head, {
    concurrency: opt.concurrency,
    // The one thing kept between runs, because this question is two thirds of
    // the cost and its answer is permanent: nothing can be inserted before a
    // wallet's first transfer. Keyed by WALLET rather than by token, so a second
    // token is mostly cache hits and comparing two stops costing twice.
    cacheDir: opt.cache ? opt.cacheDir : null,
    dustBelow: opt.dustBelow,
    onProgress: (at, to, found, left, pages) =>
      say(`\r    block ${commas(at)}/${commas(to)}  found ${found}  left ${left}  (${pages} pages)`),
  });
  say("\n");
  if (fundingScan.fromCache) {
    say(`  ${commas(fundingScan.fromCache)} already known from earlier runs, ${commas(fundingScan.scanned)} newly scanned\n`);
  }
  const fundings = fundingScan.found;

  // First-buy TIME per address, from the trades we already have.
  const firstBuyTime = new Map();
  for (const t of trades) {
    if (!t.buy || !t.who) continue;
    if (!firstBuyTime.has(t.who)) firstBuyTime.set(t.who, {time: t.time, block: t.block});
  }
  for (const [a, f] of fundings) {
    f.firstBuyBlock = firstBuy.get(a) ?? firstTouch.get(a) ?? null;
    const fb = firstBuyTime.get(a);
    // Both times come off logs that already carry blockTimestamp, so the gap
    // that turned out to be the sharpest column here costs nothing to compute.
    f.gapSeconds = fb?.time && f.time ? fb.time - f.time : null;
  }

  // ---- funders: code, nonce, fan-out, reciprocity.
  const funderBlocks = new Map();
  const fundedBy = new Map();
  for (const [holder, f] of fundings) {
    if (!f?.funder) continue;
    const k = f.funder.toLowerCase();
    if (NEVER_A_FUNDER.has(k) || excluded.has(k)) continue;
    if (!funderBlocks.has(k)) funderBlocks.set(k, []);
    funderBlocks.get(k).push(f.block);
    if (!fundedBy.has(k)) fundedBy.set(k, []);
    fundedBy.get(k).push(holder);
  }
  const candidateFunders = [...funderBlocks].filter(([, b]) => b.length >= 2);
  const funders = new Map();
  let reciprocals = new Map();
  if (candidateFunders.length > 0) {
    say(`  checking ${candidateFunders.length} shared funders\n`);
    await Promise.all(
      candidateFunders.map(async ([addr, blocks]) => {
        const at = Math.min(...blocks);
        const [c, nonce] = await Promise.all([
          rpc("eth_getCode", [addr, "latest"]).catch(() => null),
          rpc("eth_getTransactionCount", [addr, hex(BigInt(at))]).catch(() => null),
        ]);
        funders.set(addr, {
          address: addr,
          // Only a real string decides. Anything else is unknown, and unknown
          // is not innocent: eth_getCode is the fragile call on this chain and
          // reading a missing answer as "no code" reports a contract as a human.
          hasCode: typeof c === "string" ? c !== "0x" : null,
          nonceAtFunding: nonce === null ? 0 : Number(BigInt(nonce)),
          fanOut: 0,
          fanOutComplete: false,
        });
      })
    );
    const needFanOut = new Map(candidateFunders.filter(([a]) => funders.get(a)?.hasCode !== true));
    if (needFanOut.size > 0) {
      say(`  measuring how many addresses ${needFanOut.size} of them pay\n`);
      const fo = await scanFanOut(needFanOut, head, {
        concurrency: opt.concurrency,
        window: 60_000n,
        maxPages: 2500,
        onProgress: () => {},
      });
      for (const [a, n] of fo.fanOut) {
        const f = funders.get(a);
        if (f) {
          f.fanOut = n;
          f.fanOutComplete = fo.complete;
          f.profile = fo.profile?.get(a) ?? null;
        }
      }
      reciprocals = findReciprocal(
        new Map([...needFanOut.keys()].map((a) => [a, fundedBy.get(a) ?? []])),
        fo.paidBy
      );
    }
  }

  const clusters = buildClusters({
    fundings,
    balances: new Map(holders),
    funders,
    totalSupply,
    circulating,
    excluded,
    reciprocals,
  }).map((c) => {
    const wallets = c.wallets.map((w) => ({...w, supplyPct: pctOfSupply(w.balance, totalSupply)}));
    return {
      ...c,
      totalSupply,
      funderProfile: funders.get(c.funder)?.profile ?? null,
      wallets,
      holding: holdingSplit(wallets),
      // Null when the replay could not be reconciled against live balances, in
      // which case the report says nothing about a peak rather than printing an
      // unverified one.
      peak: peakCombined(wallets.map((w) => w.holder), tokenWalk.logs, c.combined),
    };
  }).map((c) => ({
    ...c,
    peakPct: c.peak ? pctOfSupply(c.peak.peakRaw, totalSupply) : null,
  })).sort((a, b) => {
    // Ranked on the LARGER of what a group holds now and what it once held.
    //
    // Current share alone buries the single most informative row this section
    // can produce: a group that held 9% and now holds nothing. Ranking it at
    // zero puts it below every group that never mattered, and the 0.25%
    // reporting floor drops it from the report altogether. Both figures are
    // printed on every row, so nobody can mistake a past holding for present
    // exposure.
    const weight = (c) => Math.max(c.supplyPct ?? 0, c.peakPct ?? 0);
    if (a.infrastructure !== b.infrastructure) return a.infrastructure ? 1 : -1;
    return weight(b) - weight(a);
  });

  // ---- LP.
  // The pool's own state, so each position can be valued at the current price.
  const poolState = poolAddr ? await readPool(poolAddr, token).catch(() => null) : null;
  const spotX18 = poolState?.sqrtP
    ? usdcPerTokenX18(poolState.sqrtP, !poolState.tokenIsToken0, decimals)
    : 0n;
  const lp = poolAddr
    ? await readLiquidity({
        mints: mintLogs,
        burns: burnLogs,
        pool: poolAddr,
        token: token,
        decimals,
        totalSupply,
        poolState,
        priceX18: spotX18,
      })
    : null;

  // ---- dev history, only when asked: it is the expensive section.
  let devHistory = null;
  if (opt.devHistory && launch?.deployer) {
    const indexPath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "ark-web",
      "public",
      "arc-tokens.json"
    );
    say("  checking what else this deployer has launched\n");
    devHistory = await readDevHistory(launch.deployer, token, indexPath, {
      concurrency: opt.concurrency,
      onProgress: (d, n) => {
        if (d % 50 === 0) say(`\r    ${d}/${n} tokens`);
      },
    });
    say("\n");
  }

  const elapsed = (Date.now() - started) / 1000;
  const report = {
    chainId: CHAIN_ID,
    token: token,
    name: meta.name,
    symbol: meta.symbol,
    decimals,
    totalSupply,
    pool: poolAddr,
    poolFee: pool?.fee ?? null,
    otherPools: pool?.alternatives ?? [],
    head,
    fromBlock,
    floorSource,
    launch,
    owner,
    codeRead,
    impostors,
    codeSize: codeRead ? (code.length - 2) / 2 : null,
    risky,
    declaredTax,
    observedTax,
    trades,
    bundle,
    busiest,
    earlyBuyers,
    fundings,
    fundingScan,
    analysedCount: analysed.size,
    clusters,
    holders,
    accounted,
    circulating,
    excluded,
    labels,
    lp,
    devHistory,
    elapsed,
    firstBuyTime,
  };
  return report;
}

// ---------------------------------------------------------------- output ---

export function printReport(r, opt) {
  const L = (s = "") => console.log(s);
  // Declared HERE rather than beside the section that introduced it. Section 8
  // reads it too, and section 8 now prints first: with the const scoped to
  // section 9 the whole report died on a temporal-dead-zone error AFTER
  // printing three sections, which reads as a finished report to anyone not
  // watching stderr.
  const isControl = isControlToken(r.token);
  const supplyPct = (v) => pctOfSupply(v, r.totalSupply);
  const tokens = (raw) => (Number(raw) / 10 ** r.decimals).toLocaleString("en-US", {maximumFractionDigits: 0});

  L("");
  L(`  ${r.name} ($${r.symbol})`);
  L(`  ${r.token}`);
  L(`  chain ${r.chainId} (Arc)   supply ${tokens(r.totalSupply)}   ${r.holders.length} holders`);
  if (!r.impostors) {
    L("");
    L("  Could not check whether other tokens share this name or symbol.");
  } else if (r.impostors.sameSymbol.length || r.impostors.sameName.length) {
    // Above everything, before the reader has formed any impression. A correct
    // report about the wrong contract is the worst outcome this tool has.
    L("");
    L("  !! CHECK THE ADDRESS. This is not the only token with this identity.");
    if (r.impostors.sameSymbol.length) {
      L(`     ${r.impostors.sameSymbol.length} other token(s) with real liquidity use the symbol "${r.symbol}":`);
      for (const a of r.impostors.sameSymbol.slice(0, 5)) L(`       ${a}`);
      if (r.impostors.sameSymbol.length > 5) L(`       ... and ${r.impostors.sameSymbol.length - 5} more`);
    }
    if (r.impostors.sameName.length) {
      L(`     ${r.impostors.sameName.length} other token(s) are also named "${r.name}":`);
      for (const a of r.impostors.sameName.slice(0, 5)) L(`       ${a}`);
    }
    L("     Everything below describes the address at the top of this page and");
    L("     nothing else. A name and a symbol are text anyone can copy.");
  }
  L("");
  L("  " + "=".repeat(88));
  L("");
  L("  AT A GLANCE");
  L("  Facts, in the order the sections come. Not a score, and not ranked by how");
  L("  bad they are: read the section named beside each one.");
  L("");
  for (const g of glance(r)) L(`     [${g.section}] ${g.text}`);

  // ---------------------------------------------------------- 1. launch ---
  L("");
  L("  1. WHO MADE THIS, AND HOW");
  L("");
  // A launch is only rendered when the two facts that make it meaningful are
  // actually present. The renderer used to trust the object and printed
  // "asked by undefined" for a token whose creation transaction could not be
  // read, which is a placeholder presented as a finding.
  const L1 = r.launch && r.launch.deployer && Number.isFinite(r.launch.mintBlock) ? r.launch : null;
  if (!L1) {
    if (r.launch?.kind === "notFound") {
      L("     No mint was found in the scanned range after several attempts, so this");
      L("     token's launch transaction is not readable from here. That is a fact");
      L("     about the scan, not about the token.");
    } else {
      L("     Not determined: the launch read failed. Nothing about how this token was");
      L("     deployed is established here, and a re-run may well answer it.");
    }
  } else {
    L(`     deployed   ${when(L1.mintTime)}   block ${commas(L1.mintBlock)}`);
    if (L1.rawDeploy) {
      L(`     by         ${L1.deployer}`);
      L("     A RAW DEPLOY. Published straight from a wallet, not through a launchpad,");
      L("     so no pad's rules applied: nothing forced the liquidity to be locked and");
      L("     nothing checked the code.");
    } else {
      // Naming the pad is a nice-to-have. Knowing it IS one is the load-bearing
      // fact and it costs a single eth_getTransactionCount.
      const what = L1.launchpad
        ? L1.launchpad
        : L1.creatorIsFactory
          ? `a factory that has deployed about ${commas(L1.creatorDeploys)} contracts`
          : L1.creatorDeploys === 0
            ? "a contract that has deployed nothing else"
            : L1.creatorDeploys === null
              ? "a contract whose deployment count could not be read"
              : `a contract that has deployed ${commas(L1.creatorDeploys)} other contract(s)`;
      L(`     through    ${L1.creator}`);
      L(`                ${what}`);
      if (L1.creatorImplementation) {
        L(`                an ERC-1967 proxy; the logic lives at ${L1.creatorImplementation}`);
      }
      L(`     asked by   ${L1.deployer}`);
      if (!L1.launchpad && !L1.creatorIsFactory) {
        L("     Created by another contract. That is what a launchpad looks like and also");
        L("     what a deployer's own factory looks like; this cannot tell which.");
      }
    }
    L(`     first mint of ${tokens(L1.mintAmount)} went to ${L1.mintTo}`);
  }


  // ------------------------------------------------------------- 2. tax ---
  L("");
  L("  2. WHAT THE CONTRACT CAN DO TO YOU");
  L("");
  const ownerRenounced = r.owner && r.owner.address === ZERO;
  if (!r.owner) {
    L("     owner:  the contract answers no owner() / getOwner() / admin().");
    L("             Either it has no owner, or the owner is under a name this tool");
    L("             does not try. Read the setters below with that in mind.");
  } else if (ownerRenounced) {
    L(`     owner:  ${ZERO}`);
    L("             RENOUNCED. Every owner-only function below is dead code: there is");
    L("             nobody left who can call it.");
  } else {
    L(`     owner:  ${r.owner.address}   (via ${r.owner.sig})`);
    L("             NOT renounced. One address still controls whatever the functions");
    L("             below are gated on.");
  }
  L("");
  // WHAT A TRADE COSTS, both charges together and named by who takes them.
  //
  // A reader who saw "0.00% tax" in one section and "1% fee" in another
  // concluded the tool was broken. It was not: the token's contract takes
  // nothing on transfer, and Uniswap's pool takes 1% of every swap. Those are
  // different charges taken by different people, and separating them across two
  // sections was the error. The buyer pays both either way.
  L("     What a trade costs you");
  const poolFeePct = r.poolFee ? (r.poolFee / 10000).toFixed(2) : null;
  L(
    `       Uniswap pool fee    ${poolFeePct ? poolFeePct + "%" : "not identified"}` +
      (poolFeePct ? " of every swap, taken by the pool whoever made the token" : "")
  );
  if (r.declaredTax) {
    L(`       Token transfer tax  buy ${(r.declaredTax.buyBps / 100).toFixed(2)}%, sell ${(r.declaredTax.sellBps / 100).toFixed(2)}%, which the contract reports itself`);
  }
  const taxLine = (side, o) =>
    o
      // "on ${n} recent", never "on the last ${n}". `n` is how many trades MATCHED a
      // Transfer leg (see the early returns above summarise), drawn from a sample that
      // was itself already filtered and capped at --tax-sample. Nothing here records
      // how many were sampled, so contiguity is not a claim this line can make.
      ? `       Token transfer tax  ${(o.medianBps / 100).toFixed(2)}% on ${o.n} recent ${side}${o.n === 1 ? "" : "s"}` +
        (o.minBps === o.maxBps ? "" : `, ranging ${(o.minBps / 100).toFixed(2)}% to ${(o.maxBps / 100).toFixed(2)}%`)
      : `       Token transfer tax  not measured on ${side}s`;
  L(taxLine("buy", r.observedTax.buy));
  L(taxLine("sell", r.observedTax.sell));
  L("     The transfer tax is what the TOKEN takes, on top of the pool fee. It is");
  L("     measured by comparing what the pool sent against what the trader received.");
  if ((r.observedTax.buy?.medianBps ?? 0) === 0 && (r.observedTax.sell?.medianBps ?? 0) === 0) {
    L("     A 0.00% reading here has NOT been cross-checked: this measurement has never");
    L("     returned a non-zero figure on any token tested, so it agrees with tokens");
    L("     that had nothing to find. Unverified rather than clean.");
  }
  // WHERE THE POOL FEE GOES, which is the question behind "dyor takes 1%".
  // Section 3 already knows who holds the positions; tying the two together is
  // what turns two facts into an answer.
  if (poolFeePct && r.lp?.positions?.length) {
    const holders = new Set(r.lp.positions.filter((p) => p.owner && !p.burned).map((p) => p.owner));
    const dev = r.launch?.deployer ?? null;
    const creator = r.launch?.creator ?? null;
    const insiders = [...holders].filter((h) => h === dev || h === creator);
    L("");
    L(`     Where that ${poolFeePct}% goes: to whoever holds the liquidity positions in`);
    L("     section 3, in proportion to what they hold.");
    if (insiders.length) {
      L(`     ${insiders.length} of those position holders IS the deployer or the contract that`);
      L("     created this token, so a share of every trade goes back to them.");
    } else if (holders.size) {
      L(`     None of the ${holders.size} position holder(s) read here is the deployer or the`);
      L("     creating contract, so the fee is not going to them by that route.");
    }
  }

  L("");
  if (r.codeSize !== null && r.codeSize < 200) {
    L(`     !! the contract is only ${r.codeSize} bytes, which is proxy-sized. If it is a`);
    L("        proxy the real logic is somewhere else and the scan below sees nothing.");
  }
  if (!r.codeRead) {
    L("     !! the contract's bytecode could NOT be read, so nothing below was checked.");
    L("        This is not 'no dangerous functions found'; it is 'not looked at'.");
  } else if (r.risky.length === 0) {
    L("     No selector for a fee, mint, pause, blacklist or limit function appears in");
    L("     the deployed bytecode.");
  } else {
    L(`     The deployed bytecode contains selectors for ${r.risky.length} function(s) that`);
    L("     can change what a holder is exposed to:");
    for (const f of r.risky) L(`       ${f.selector}  ${f.sig.padEnd(38)} can ${f.meaning}`);
    L("");
    L("     A selector present in the code is not proof it can be called: it may be");
    L("     unreachable, it may be gated on an owner" + (ownerRenounced ? " that no longer exists" : "") + ", and four bytes can");
    L("     collide with an unrelated constant.");
    if (ownerRenounced) L("     With ownership renounced, the owner-gated ones cannot fire.");
  }

  // --------------------------------------------------------------- 8. LP --
  L("");
  L("  3. CAN THE LIQUIDITY BE PULLED");
  L("");
  if (!r.lp || !r.pool) {
    L("     No pool identified, so there is no liquidity to describe. Every share");
    L("     figure above is overstated, because an unlabelled pool counts as a holder.");
  } else {
    L(`     pool ${r.pool}${r.poolFee ? `  (${r.poolFee / 10000}% fee)` : ""}`);
    if (r.otherPools?.length) {
      // 40 of 545 live tokens (7.3%) have an indexed pool that is not the
      // earliest market for the token. For those, everything this report says
      // about the opening, the first buyers and the price history describes ONE
      // market rather than the token's whole history, and saying so is the
      // difference between a bounded report and a wrong one.
      L(`     !! this token has ${r.otherPools.length} other pool(s). Everything below, and the`);
      L("        price history and first-buyer sections, describe THIS market only:");
      for (const p of r.otherPools.slice(0, 4)) L(`          ${p.pool}  ${p.fee / 10000}% fee`);
    }
    L(`     holding ${tokens(r.lp.poolToken)} tokens (${r.lp.poolSharePct.toFixed(2)}% of supply) and ${fmtUsd6(r.lp.poolUsdc)}`);
    L("");
    if (r.lp.positions.length === 0) {
      L("     No position NFT was resolved, so who can withdraw the liquidity is NOT");
      L("     established here. Do not read that as locked.");
      if (r.lp.owners.length) {
        L("     The pool's own Mint events name these position owners:");
        for (const o of r.lp.owners.slice(0, 5)) L(`       ${o.address}  ${o.mints} mint(s)`);
      }
    } else {
      L(
        `     ${r.lp.positions.length} position(s)` +
          (r.lp.positions.length > 10 ? ", the first 10 shown:" : ":")
      );
      L("     " + "position".padStart(10) + "  " + "held by".padEnd(44) + "meaning");
      for (const p of r.lp.positions.slice(0, 10)) {
        const owner = p.burned ? "-" : p.owner ?? "(not read)";
        const meaning = p.burned
          ? "BURNED or closed, nobody can withdraw it"
          : p.owner === DEAD
            ? "sent to the burn address, nobody can withdraw it"
            : p.ownerIsContract === true
              ? "held by a contract, which may be a locker or may not"
              : p.ownerIsContract === false
                ? "held by a wallet, which can withdraw it"
                : "owner's code could not be read";
        L("     " + String(p.tokenId).padStart(10) + "  " + owner.padEnd(44) + meaning);
      }
    }
    L("");
    L(`     ${r.lp.burnCount} liquidity removal(s) have happened on this pool.`);
    L("");
    // A COUNT OF POSITIONS IS NOT A SHARE OF THE MONEY, and this is the most
    // actionable pair of facts in the report so the gap matters. "9 of 14 held
    // by wallets" could be 5% of the liquidity or 95% of it, and nothing on this
    // page distinguishes them. Working it out means reading each position's
    // liquidity and tick range, which this pass does not do; saying so costs
    // nothing and stops a reader inferring a proportion that was never measured.
    const d = r.lp.dollars;
    if (d && d.total > 0n) {
      // THE ACTIONABLE NUMBER. A count of positions is not a share of the money:
      // nine of fourteen could be five percent of the liquidity or ninety-five,
      // and until this line existed a reader could not tell which.
      const share = (v) => `${pctOfSupply(v, d.total).toFixed(1)}%`;
      L(`     By VALUE rather than by count, of ${fmtUsd6(d.total)} priced across those positions:`);
      L(`       ${share(d.withdrawable).padStart(6)} sits in positions a wallet can withdraw`);
      L(`       ${share(d.locked).padStart(6)} can no longer be withdrawn`);
      if (d.contractHeld > 0n) L(`       ${share(d.contractHeld).padStart(6)} is held by a contract, which may be a locker and may not`);
      if (d.unknownHolder > 0n) L(`       ${share(d.unknownHolder).padStart(6)} is held by an address whose code could not be read`);
      if (d.unpriced > 0) {
        L(`     ${d.unpriced} position(s) could not be priced, so these shares are over what was`);
        L("     read rather than over everything this pool holds.");
      }
    } else {
      L("     The positions could not be priced, so what share of the money each holder");
      L("     controls is NOT established here. A count of positions does not answer it:");
      L("     nine of fourteen could be a few percent of the liquidity or nearly all of it.");
    }
    L(`     What the pool holds in total: ${fmtUsd6(r.lp.poolUsdc)} and ${tokens(r.lp.poolToken)} tokens.`);
  }

  // ---------------------------------------------------------- timeline ----
  L("");
  L("  4. WHAT HAS HAPPENED SO FAR");
  L("");
  if (r.trades.length === 0) {
    L("     No trades found. Either the pool has never traded, or the pool was not");
    L("     identified. Nothing below this line can be read as a market.");
  } else {
    const first = r.trades[0];
    const last = r.trades[r.trades.length - 1];
    let ath = first;
    for (const t of r.trades) if (t.priceX18 > ath.priceX18) ath = t;
    const buys = r.trades.filter((t) => t.buy);
    const sells = r.trades.filter((t) => !t.buy);
    const drawdown = ath.priceX18 > 0n ? 100 * (1 - Number(last.priceX18) / Number(ath.priceX18)) : 0;
    L(`     first trade   ${when(first.time)}   ${usd(priceUsd(first.priceX18))}`);
    L(`     highest       ${when(ath.time)}   ${usd(priceUsd(ath.priceX18))}   block ${commas(ath.block)}`);
    L(`     latest        ${when(last.time)}   ${usd(priceUsd(last.priceX18))}`);
    L(
      `     ${drawdown >= 0 ? "down" : "up"} ${Math.abs(drawdown).toFixed(1)}% from its high` +
        (first.priceX18 > 0n ? `, ${(Number(ath.priceX18) / Number(first.priceX18)).toFixed(Number(ath.priceX18) / Number(first.priceX18) < 10 ? 2 : 0)}x from the first trade to the high` : "")
    );
    L("");
    L(`     ${commas(r.trades.length)} trades: ${commas(buys.length)} buys totalling ${usd(buys.reduce((a, b) => a + b.usd, 0))}, ` +
      `${commas(sells.length)} sells totalling ${usd(sells.reduce((a, b) => a + b.usd, 0))}`);
  }

  // ---------------------------------------------------------- 9. holders --
  L("");
  L("  5. WHO HOLDS IT NOW");
  L("");
  // NOT "% circulating". The base is the sum of the holders this scan actually
  // nominated, which at low coverage is a fraction of the float: one token at
  // 17% coverage printed a wallet holding 1.18% of supply as 20.56% of
  // "circulating", inflated fifteenfold against its own column header.
  L("     " + "address".padEnd(44) + "%supply".padStart(9) + "  % of holdings found".padStart(21));
  for (const [a, v] of r.holders.slice(0, opt.top)) {
    const lab = r.labels[a];
    L(
      "     " + (lab ? `${a} (${lab})` : a).padEnd(44) +
        supplyPct(v).toFixed(2).padStart(9) +
        (r.excluded.has(a) ? "-" : pctOfSupply(v, r.circulating).toFixed(2)).padStart(21)
    );
  }

  // ----------------------------------------------------------- 4. bundle --
  L("");
  L("  6. WHO BOUGHT EARLY");
  L("");
  if (!r.bundle.launchBlock) {
    L("     No buys found, so there is no opening to look at.");
  } else {
    const pct = supplyPct(r.bundle.tokens);
    L(`     In the first ${opt.bundleBlocks} block(s) after the first trade (blocks ${commas(r.bundle.launchBlock)}`);
    L(`     to ${commas(r.bundle.cutoff)}, about ${humanSpan(BigInt(opt.bundleBlocks))}):`);
    L("");
    L(`       ${r.bundle.buyers.length} address(es) bought ${tokens(r.bundle.tokens)} tokens, ${pct.toFixed(2)}% of supply, for ${usd(r.bundle.usd)}`);
    L("");
    if (r.bundle.buyers.length === 0) {
      L("     Nobody bought in that window.");
    } else {
      L("     " + "address".padEnd(44) + "%supply".padStart(9) + "spent".padStart(12) + "  holds now".padStart(12) + "   block");
      for (const b of r.bundle.buyers.slice(0, 15)) {
        const held = r.holders.find(([a]) => a === b.address)?.[1] ?? 0n;
        L(
          "     " + b.address.padEnd(44) +
            supplyPct(b.tokens).toFixed(2).padStart(9) +
            usd(b.usd).padStart(12) +
            (held > 0n ? supplyPct(held).toFixed(2) + "%" : "nothing").padStart(12) +
            `   ${commas(b.firstBlock)}`
        );
      }
      if (r.bundle.buyers.length > 15) L(`     ... and ${r.bundle.buyers.length - 15} more`);
      L("");
      L("     Several addresses buying within a few blocks of the opening is what a");
      L("     coordinated launch looks like. It is also what a busy launch looks like.");
      L("     The 'holds now' column is the one that separates them.");
    }
  }
  // The opening window anchors on the first trade, and that anchor can be a
  // probe: Architects' first trade was one $20 buy three days before anyone
  // else showed up, so the window above reported a single address while fifteen
  // wallets arrived inside twenty minutes later on. Both are facts.
  if (r.busiest && r.busiest.count > 1) {
    const wide = opt.bundleBlocks * 60;
    L("");
    L(`     The busiest ${commas(wide)} blocks (about ${humanSpan(BigInt(wide))}) for FIRST-TIME buyers anywhere in`);
    L(`     this token's history was ${when(r.busiest.time)}, blocks ${commas(r.busiest.from)} to ${commas(r.busiest.to)}:`);
    L("");
    L(`       ${r.busiest.count} addresses bought for the first time, ${usd(r.busiest.usd)} of cumulative buying`);
    L(`       (${supplyPct(r.busiest.tokens).toFixed(2)}% of supply by volume, which can exceed 100%: tokens sold back`);
    L("       into the pool inside the window are bought again and counted again)");
    if (r.bundle.launchBlock && r.busiest.from > r.bundle.launchBlock + opt.bundleBlocks) {
      L("");
      L("     That is NOT the opening window above. The first trade came earlier and on");
      L("     its own, so the crowd arrived later, which is the ordinary shape of a token");
      L("     that was listed quietly and then noticed.");
    }
  }

  // ----------------------------------------------- 5. early buyers ---------
  L("");
  L("  7. THE FIRST BUYERS, AND WHETHER THEY STAYED");
  L("");
  if (r.earlyBuyers.length === 0) {
    L("     No buys found.");
  } else {
    // WHO bought first and whether they are still here is provenance, and it
    // separated the two test tokens. How long their wallet had existed did not,
    // so that column only appears under --funders: attaching a measurement that
    // discriminates nothing to a named address is the thing the rule at the top
    // of this file exists to stop.
    L("     " + "#".padStart(3) + "  " + "address".padEnd(44) + "when".padEnd(19) + "spent".padStart(10) + "  holds now".padStart(12) +
      (opt.funders ? "  funded before buying".padStart(22) : ""));
    r.earlyBuyers.forEach((t, i) => {
      const held = r.holders.find(([a]) => a === t.who)?.[1] ?? 0n;
      const f = r.fundings.get(t.who);
      const gap = f?.gapSeconds ?? null;
      L(
        "     " + String(i + 1).padStart(3) + "  " + t.who.padEnd(44) + when(t.time).padEnd(19) +
          usd(t.usd).padStart(10) +
          (held > 0n ? supplyPct(held).toFixed(2) + "%" : "nothing").padStart(12) +
          (opt.funders ? (gap === null ? (f ? "?" : "no funder found") : humanGap(gap)).padStart(22) : "")
      );
    });
    L("");
    L("     'holds now' is the most informative column here. A wallet that bought at");
    L("     the opening and holds nothing today has already taken its money out.");
  }

  // ------------------------------------------------------ 6. funding time --
  L("");
  L("  8. HOW OLD WERE THOSE WALLETS WHEN THEY BOUGHT");
  L("");
  const gaps = [];
  for (const [a, f] of r.fundings) if (r.firstBuyTime.has(a)) gaps.push(f.gapSeconds);
  const hist = gapHistogram(gaps);
  if (hist.total === 0) {
    L("     No address in this report both bought and had a funding transfer found.");
  } else {
    L("     Time between a wallet's first incoming USDC and its first buy:");
    L("");
    const maxCount = Math.max(...hist.counts, 1);
    GAP_BUCKETS.forEach((b, i) => {
      const n = hist.counts[i];
      const bar = "#".repeat(Math.round((n / maxCount) * 40));
      L(`       ${b.label.padEnd(14)} ${String(n).padStart(4)}${bar ? "  " + bar : ""}`);
    });
    if (hist.unknown) L(`       ${"unknown".padEnd(14)} ${String(hist.unknown).padStart(4)}`);
    L("");
    L("     A wallet funded minutes before it buys was made for this trade. A wallet");
    L("     funded weeks before was already here. Neither is proof of anything, and");
    if (isControl) {
      L("     This token IS the healthy control others are measured against, so there is");
      L("     nothing to compare this distribution with here. It came out the same on a");
      L("     token that had already collapsed, which is why it separates nothing.");
    } else {
      L("     measured against a healthy control token this distribution came out the");
      L("     SAME on both, so read it as a description of how Arc wallets behave");
      L("     rather than as something that separates one token from another.");
    }
    const fresh = [...r.fundings.entries()]
      .filter(([a, f]) => r.firstBuyTime.has(a) && f.gapSeconds !== null && f.gapSeconds < 3600)
      .sort((a, b) => a[1].gapSeconds - b[1].gapSeconds);
    // THE COUNT, not the names. See THE RULE ABOUT NAMING ADDRESSES at the top
    // of this file: measured against a healthy control token this distribution
    // came out at roughly 44% on both, so it does not separate a bad token from
    // a good one, and a list of addresses under this heading would be an
    // allegation resting on a measurement that discriminates nothing.
    //
    // The histogram stays, because a distribution printed beside a control says
    // something about the TOKEN. A list says something about people.
    if (fresh.length) {
      L("");
      L(`     ${fresh.length} of them were funded less than an hour before buying.`);
      if (!opt.funders) {
        L("     Their addresses are behind --funders: on the control token this same");
        L("     measurement came out the same, so naming them here would put people on");
        L("     the page on the strength of something that separates nothing.");
      } else {
        L("     " + "address".padEnd(44) + "gap".padStart(8) + "  funded with".padStart(14) + "  holds now".padStart(12));
        for (const [a, f] of fresh.slice(0, 12)) {
          const held = r.holders.find(([h]) => h === a)?.[1] ?? 0n;
          L(
            "     " + a.padEnd(44) + humanGap(f.gapSeconds).padStart(8) +
              fmtUsd6(f.value6).padStart(14) +
              (held > 0n ? supplyPct(held).toFixed(2) + "%" : "nothing").padStart(12)
          );
        }
        if (fresh.length > 12) L(`     ... and ${fresh.length - 12} more`);
      }
    }
  }

  // ----------------------------------------------- 9. shared funders ------
  //
  // THE ADDRESSES ARE SHOWN BY DEFAULT. This reverses a decision taken earlier
  // and defended at length, on an explicit product call made 2026-08-31 after
  // the user asked three times to see them. Do not "restore" the old gate
  // thinking it was lost: it was removed deliberately.
  //
  // What makes it a disclosure rather than an accusation is that the EVIDENCE
  // TRAVELS WITH THE NAMES. Every group prints what points at it and what points
  // away, computed per group, in the same block as its wallets. A reader who
  // sees a 20-wallet group must see in the same breath that it was twenty
  // separate transactions from an address that pays fifty people at a hundred
  // and eighteen different amounts.
  //
  // The control comparison stays at the TOP, because the single most important
  // fact here is that this measurement scores HIGHER on a healthy token than on
  // one that collapsed.
  L("");
  L("  9. WALLETS THAT SHARE A FUNDING SOURCE");
  L("");
  // A group that has SOLD OUT still qualifies. Filtering on the current share
  // alone silently removed the rows most worth reading.
  const material = (c) => Math.max(c.supplyPct ?? 0, c.peakPct ?? 0) >= 0.25;
  const groups = r.clusters.filter((c) => !c.infrastructure && material(c));
  const setAside = r.clusters.filter(
    (c) => c.infrastructure && c.verdict?.reasonCode === "fanout" && material(c)
  );
  const infra = r.clusters.filter((c) => c.infrastructure && !setAside.includes(c));
  const grouped = new Set();
  for (const c of groups) for (const w of c.wallets) grouped.add(w.holder);
  // This token's own figure, for the comparison line below.
  const exitedHere = groups.filter(
    (c) => (c.peakPct ?? 0) >= 0.25 && c.supplyPct < 0.005
  ).length;

  if (grouped.size === 0) {
    L("     No group of wallets above 0.25% of supply shares a funding source that");
    L("     is not infrastructure.");
  } else {
    L(`     ${grouped.size} wallets, in ${groups.length} group${groups.length === 1 ? "" : "s"}.`);
    if (isControl) {
      L("     THIS IS the comparison token others are measured against, so there is");
      L("     nothing to compare it with. A token that had already collapsed 95%");
      L("     grouped LESS than this one, which is why grouping is not a warning.");
    } else {
      L(`     The same measurement found ${CONTROL.wallets} wallets in ${CONTROL.groups} groups on a healthy control,`);
      L("     so the COUNT is ordinary here and a large group is not by itself evidence");
      L("     of anything.");
      L(`     What did separate the two: ${CONTROL.stillHoldingPct}% of grouped wallets still held`);
      L(`     something on that healthy token against ${CONTROL.comparisonStillHoldingPct}% on one that had collapsed,`);
      // MEASURED ON THIS TOKEN, never a constant. The line here used to read
      // "...against 17 here", where 17 was the hardcoded ARCANINE figure and
      // "here" meant whatever token was being reported on. It printed on all 19
      // tokens of a sweep, and on one with six groups in total it claimed
      // seventeen had exited. A constant rendered as a measurement of the
      // subject is the exact failure every rule in this file exists to prevent.
      L(`     ${CONTROL.groupsFullyExited} groups had exited entirely on that control, ` +
        `${CONTROL.comparisonGroupsFullyExited} on a token that collapsed,`);
      L(`     and ${exitedHere} on THIS one. Read the holding lines below, not the group count.`);
    }

    const letter = (i) => String.fromCharCode(65 + (i % 26)).repeat(Math.floor(i / 26) + 1);
    for (const [i, c] of groups.entries()) {
      const sig = clusterSignals(c);
      L("");
      // A group at 0.4% that once held 9% is a far more interesting object than
      // one that has sat flat at 0.5%, so the exit shows in the HEADER rather
      // than only inside the block. Ranking stays on the current share, because
      // that is what a buyer is exposed to today.
      // ?? null, not just the field. An absent peak arrives as UNDEFINED from
      // any caller that did not compute one, and `undefined !== null` is true,
      // so a bare null check walks straight into reading .peakRaw off nothing.
      // This is the third crash of exactly this shape in this renderer.
      const peakPct = c.peakPct ?? null;
      const goneEntirely = peakPct !== null && peakPct >= 0.25 && c.supplyPct < 0.005;
      const mostlySold = peakPct !== null && peakPct > 0 && !goneEntirely && c.supplyPct <= peakPct * 0.6;
      L(
        `     GROUP ${letter(i)}   ${c.supplyPct.toFixed(2)}% of supply now   ${c.walletCount} wallets` +
          (goneEntirely
            ? `   (once ${peakPct.toFixed(2)}%, now holds nothing)`
            : mostlySold
              ? `   (once ${peakPct.toFixed(2)}%, mostly sold)`
              : "")
      );
      // FULL addresses, everywhere in this section. A truncated address cannot
      // be pasted into an explorer, searched for, or compared against another
      // report: it carries the whole weight of naming somebody and none of the
      // utility. If we name an address at all, we name all of it.
      L(`       funded:  ${c.funder}${c.funderIsHolder ? "   (holds the token itself)" : ""}`);
      // EVERY wallet, one per line, never capped. A list that stops at ten
      // defeats the only reason this section shows names at all.
      c.wallets.forEach((w, k) => {
        const label = k === 0 ? "       wallets: " : "                ";
        const held =
          w.balance > 0n ? `${w.supplyPct.toFixed(3).padStart(7)}%   still holding` : `${"".padStart(8)}   holds nothing`;
        L(`${label}${w.holder}${held}${w.isFunder ? "   *the funder" : ""}`);
      });
      // Computed here when the caller did not supply it. A renderer that
      // throws on a field somebody forgot to attach is the same class of bug as
      // the dead-zone crash: it kills the report after several sections have
      // already printed, which reads as a finished report.
      const h = c.holding ?? holdingSplit(c.wallets);
      L(`       ${h.holding} of ${h.total} still hold something; ${h.empty} hold nothing`);
      if (peakPct !== null && c.peak && c.peak.peakRaw > 0n) {
        // The answer to "are they exiting", which a current balance cannot give:
        // a group that has sold and a group that never bought look identical
        // today. Only shown when the replay reconciled against live balances.
        L(`       once held ${peakPct.toFixed(2)}% together, now ${c.supplyPct.toFixed(2)}%`);
      }
      const forList = sig.signals.filter((t) => !/share one funder/.test(t));
      if (forList.length === 0) {
        L("       for:     nothing beyond the shared funder itself, which is the weakest");
        L("                signal here and is what a desk, an exchange or a group of");
        L("                friends all produce");
      } else {
        forList.forEach((t, k) => L(`       ${k === 0 ? "for:    " : "        "} ${t}`));
      }
      const against = [...sig.against];
      if (c.fundingTxs >= c.funding.n && c.funding.n > 1) {
        against.unshift(`${c.funding.n} separate transactions, not one batch`);
      }
      const pf = c.funderProfile;
      if (pf && pf.amounts > 5) {
        against.push(
          `that funder pays ${c.verdict.fanOut} addresses using ${pf.amounts} different amounts, ` +
            "which looks like a payments desk rather than one person"
        );
      }
      if (against.length === 0) {
        L("       against: nothing measured points away from it");
      } else {
        against.forEach((t, k) => L(`       ${k === 0 ? "against:" : "        "} ${t}`));
      }
      if (opt.funders) {
        for (const w of c.wallets) {
          if (w.txHash) L(`         ${w.holder} funded by ${w.txHash}`);
        }
      }
    }
  }

  if (setAside.length) {
    L("");
    L("     SET ASIDE, ON ONE TEST ONLY");
    L("     Kept out of the list above because their funder pays too many addresses to");
    L("     be one person. Nothing else was against them, so they are shown in full.");
    for (const c of setAside) {
      L("");
      L(`     ${c.supplyPct.toFixed(2)}% of supply   ${c.walletCount} wallets   funded by ${c.funder}`);
      L(`       set aside because it ${c.verdict.reason}`);
      for (const w of c.wallets) L(`       ${w.holder}  ${w.supplyPct.toFixed(3)}%`);
    }
  }

  const batched = groups.filter((c) => c.fundingTxs === 1 && c.funding.n >= 2);
  if (batched.length === 0) {
    L("");
    L("     No group here was funded by one batched transaction. Read that as 'not seen");
    L("     on this token', not as 'passed': the check does fire elsewhere.");
  }

  if (infra.length) {
    L("");
    L(`     Not counted, because these funders are not people (${infra.length}):`);
    for (const c of infra.slice(0, 6)) {
      L(`       ${c.funder}  ${String(c.walletCount).padStart(3)} wallets  ${c.supplyPct.toFixed(2).padStart(6)}%  ${c.verdict.reason}`);
    }
    if (infra.length > 6) L(`       ... and ${infra.length - 6} more`);
  }

  L("");
  L("     Whether one person controls a group is not something a chain can settle.");
  L("     The evidence is above, both ways, so you can judge it yourself.");

  // ------------------------------------------------------ 10. dev history --
  if (r.devHistory) {
    L("");
    L("  10. WHAT ELSE THIS DEPLOYER HAS LAUNCHED");
    L("");
    if (r.devHistory.others.length === 0) {
      L(`     None, among the ${commas(r.devHistory.checked)} tokens in the Arc index that were checked.`);
      L("     That index only holds tokens with real liquidity, so this is not the same");
      L("     as 'this address has never deployed anything else'.");
    } else {
      L(`     ${r.devHistory.others.length} other token(s), among ${commas(r.devHistory.checked)} checked:`);
      for (const o of r.devHistory.others) {
        L(`       ${o.address}  ${(o.symbol || "?").padEnd(12)} launched at block ${commas(o.createdBlock)}` +
          (o.liquidityUsdc6 ? `, liquidity ${fmtUsd6(BigInt(o.liquidityUsdc6))}` : ""));
      }
    }
  }

  // -------------------------------------------------------------- coverage --
  L("");
  L("  " + "=".repeat(88));
  L("");
  L("  HOW MUCH OF THE TOKEN THIS COVERS");
  L(`     The holders listed add up to ${supplyPct(r.accounted).toFixed(2)}% of supply. Below about 99% the`);
  L("     ranking is not a top-N, because a holder whose transfers all fall outside");
  L("     the scanned range was never nominated.");
  L(`     Funding was resolved for ${r.fundings.size} of ${r.analysedCount} addresses this report names.`);
  if (r.fundingScan.failedPages) {
    L(`     ${r.fundingScan.failedPages} funding pages failed after retries, so a funder may be missing.`);
  }
  L("");
  L("  WHAT THIS IS NOT");
  L("     Every line above is an observation from the chain, not a verdict about a");
  L("     person. Wallets sharing a funder is a fact; who controls them is not");
  L("     something this or any other tool can read off a chain. An OTC desk, a");
  L("     market maker and a group of friends all fund many wallets legitimately.");
  L("     An absent signal means 'not seen in the range scanned', never 'safe'.");
  L("");
  L(`  ${rpcStats.calls} RPC calls in ${r.elapsed.toFixed(1)}s`);
  L("");
}

/**
 * What the tokens in this run have in common.
 *
 * Printed last because it is the strongest thing here and it only exists once
 * you have read the individual reports. Inside one token, wallets sharing a
 * funder has innocent explanations that all still work. The same funder, or the
 * same wallet, appearing in a SECOND token survives most of them: a crowd that
 * buys one launch together does not also buy a different launch together.
 *
 * It is still an observation, not an accusation, and the wording keeps it that
 * way.
 */
function printComparison(reports, opt) {
  const L = (s = "") => console.log(s);
  const {sharedFunders, sharedWallets, windows} = compareTokens(reports);

  L("");
  L("  " + "=".repeat(88));
  L("");
  L(`  WHAT THESE ${reports.length} TOKENS HAVE IN COMMON`);
  L("");
  L("     " + reports.map((r) => `${r.symbol} (${r.token})`).join("\n     "));

  L("");
  L("     A funder appearing across tokens is what a DESK looks like by construction:");
  L("     an address that pays people on this chain appears wherever those people go.");
  L("     Funders already identified as infrastructure are left out below for that");
  L("     reason, and the ones that remain are not thereby suspicious.");
  L("");
  if (sharedFunders.length === 0) {
    L("     No remaining funder appears in more than one of them.");
  } else {
    L(`     ${sharedFunders.length} funder(s) appear in more than one token:`);
    for (const f of sharedFunders) L(`       ${f.address}   ${f.tokens.join(", ")}`);
  }

  L("");
  if (sharedWallets.length === 0) {
    L("     No wallet named above holds more than one of them.");
  } else {
    L(`     ${sharedWallets.length} wallet(s) named above appear in more than one token.`);
    for (const w of sharedWallets) L(`       ${w.address}   ${w.tokens.join(", ")}`);
    L("");
    L("     This is the more interesting half, and it still sits on a large base rate:");
    L("     44.5% of the addresses that hold one of these tokens hold the other one");
    L("     too. Holding two tokens on a small chain is ordinary. What would not be");
    L("     ordinary is a wallet appearing in many, which needs more tokens than this");
    L("     run compared before it means anything.");
  }

  if (windows.length > 1) {
    L("");
    L("     When a crowd of first-time buyers arrived in each:");
    for (const w of windows) {
      L(`       ${w.symbol.padEnd(14)} ${when(w.time)}   ${w.count} addresses   blocks ${commas(w.from)} to ${commas(w.to)}`);
    }
    const lo = Math.min(...windows.map((w) => w.from));
    const hi = Math.max(...windows.map((w) => w.to));
    L(`     Those windows span ${commas(hi - lo)} blocks end to end, about ${humanSpan(BigInt(hi - lo))}.`);
  }

  L("");
  L("     Read this as a question to ask, not as an answer. Two tokens sharing a");
  L("     funder is a fact; what it means about anybody is not something a chain");
  L("     can settle.");
  L("");
}

function printJson(r, opt) {
  const supplyPct = (v) => pctOfSupply(v, r.totalSupply);
  const first = r.trades[0] ?? null;
  const last = r.trades[r.trades.length - 1] ?? null;
  let ath = first;
  for (const t of r.trades) if (ath && t.priceX18 > ath.priceX18) ath = t;
  console.log(
    JSON.stringify(
      {
        chainId: r.chainId,
        token: r.token,
        name: r.name,
        symbol: r.symbol,
        decimals: r.decimals,
        totalSupply: r.totalSupply.toString(),
        pool: r.pool,
        scannedFromBlock: r.fromBlock.toString(),
        scanFloorSource: r.floorSource,
        headBlock: r.head.toString(),
        launch: r.launch
          ? {...r.launch, mintAmount: r.launch.mintAmount.toString()}
          : null,
        owner: r.owner,
        // NULL when unknown, never false. A consumer reading this alone must not
        // conclude "an owner exists and has not renounced" from a contract that
        // simply answers no owner() we know to ask for. Same rule as eth_getCode:
        // unknown does not collapse to innocent, and it does not collapse to
        // guilty either.
        ownerRenounced: r.owner ? r.owner.address === ZERO : null,
        codeSize: r.codeSize,
        riskySelectors: r.risky,
        declaredTax: r.declaredTax,
        observedTax: r.observedTax,
        timeline: first
          ? {
              firstTradeAt: first.time,
              firstPriceUsd: priceUsd(first.priceX18),
              highAt: ath.time,
              highPriceUsd: priceUsd(ath.priceX18),
              latestAt: last.time,
              latestPriceUsd: priceUsd(last.priceX18),
              trades: r.trades.length,
              buys: r.trades.filter((t) => t.buy).length,
              sells: r.trades.filter((t) => !t.buy).length,
              boughtUsd: r.trades.filter((t) => t.buy).reduce((a, t) => a + t.usd, 0),
              soldUsd: r.trades.filter((t) => !t.buy).reduce((a, t) => a + t.usd, 0),
            }
          : null,
        bundle: {
          windowBlocks: opt.bundleBlocks,
          launchBlock: r.bundle.launchBlock,
          buyers: r.bundle.buyers.length,
          supplyPct: supplyPct(r.bundle.tokens),
          usd: r.bundle.usd,
        },
        busiestFirstBuyWindow: r.busiest
          ? {
              windowBlocks: opt.bundleBlocks * 60,
              fromBlock: r.busiest.from,
              toBlock: r.busiest.to,
              at: r.busiest.time,
              firstTimeBuyers: r.busiest.count,
              /// Gross buying over the window as a fraction of supply. NOT a
              /// share held: tokens resold inside the window are counted again,
              /// so this can and does exceed 100.
              cumulativeBuyingPctOfSupply: supplyPct(r.busiest.tokens),
              usd: r.busiest.usd,
            }
          : null,
        earlyBuyers: r.earlyBuyers.map((t) => ({
          address: t.who,
          at: t.time,
          usd: t.usd,
          holdsNow: (r.holders.find(([a]) => a === t.who)?.[1] ?? 0n).toString(),
          fundedGapSeconds: r.fundings.get(t.who)?.gapSeconds ?? null,
        })),
        fundingGapHistogram: gapHistogram(
          [...r.fundings.entries()].filter(([a]) => r.firstBuyTime.has(a)).map(([, f]) => f.gapSeconds)
        ),
        // The same structure the text report prints, for anyone who would
        // rather compute on it than read it. Every wallet, every address in
        // full, and the evidence both ways attached to the group it belongs to
        // rather than left for the consumer to re-derive.
        /// The SAME materiality filter the text applies. It used to run only in
        /// the renderer, so one token said "4 groups" in prose and shipped 8 in
        /// JSON. The threshold is emitted alongside so a consumer can re-derive
        /// the set rather than trusting it.
        clusterMaterialityPctOfSupply: 0.25,
        clustersTotalBeforeFilter: r.clusters.filter((c) => !c.infrastructure).length,
        clusters: r.clusters
          .filter((c) => !c.infrastructure && Math.max(c.supplyPct ?? 0, c.peakPct ?? 0) >= 0.25)
          .map((c) => {
            const sig = clusterSignals(c);
            const h = c.holding ?? holdingSplit(c.wallets);
            return {
              funder: c.funder,
              funderHoldsToken: c.funderIsHolder,
              walletCount: c.walletCount,
              supplyPctNow: c.supplyPct,
              circulatingPct: c.circulatingPct,
              peakSupplyPct: c.peak ? pctOfSupply(c.peak.peakRaw, r.totalSupply) : null,
              peakBlock: c.peak?.peakBlock ?? null,
              stillHolding: h.holding,
              holdingNothing: h.empty,
              fundedInOneTransaction: c.fundingTxs === 1 && c.funding.n >= 2,
              reciprocal: c.reciprocal,
              for: sig.signals.filter((t) => !/share one funder/.test(t)),
              against: sig.against,
              funderProfile: c.funderProfile,
              wallets: c.wallets.map((w) => ({
                address: w.holder,
                isFunder: Boolean(w.isFunder),
                supplyPct: w.supplyPct,
                balance: w.balance.toString(),
                stillHolding: w.balance > 0n,
                fundedAtBlock: w.block ?? null,
                fundedAt: w.time ?? null,
                fundedUsd6: w.value6?.toString() ?? null,
                fundingTx: w.txHash ?? null,
              })),
            };
          }),
        setAsideOnFanOut: r.clusters
          .filter((c) => c.infrastructure && c.verdict.reasonCode === "fanout")
          .map((c) => ({
            funder: c.funder,
            wallets: c.walletCount,
            supplyPct: c.supplyPct,
            fanOut: c.verdict.fanOut,
            reason: c.verdict.reason,
            members: c.wallets.map((w) => w.holder),
          })),
        infrastructureFunders: r.clusters
          .filter((c) => c.infrastructure && c.verdict.reasonCode !== "fanout")
          .map((c) => ({funder: c.funder, wallets: c.walletCount, reason: c.verdict.reason})),
        liquidity: r.lp
          ? {
              poolTokenBalance: r.lp.poolToken.toString(),
              poolUsdcBalance: r.lp.poolUsdc.toString(),
              poolSupplyPct: r.lp.poolSharePct,
              /// The figure the text calls its most actionable, absent from JSON
              /// entirely until now: a count of positions is not a share of the
              /// money, and only this says which.
              dollars: r.lp.dollars
                ? {
                    totalUsd6: r.lp.dollars.total.toString(),
                    withdrawableUsd6: r.lp.dollars.withdrawable.toString(),
                    lockedUsd6: r.lp.dollars.locked.toString(),
                    contractHeldUsd6: r.lp.dollars.contractHeld.toString(),
                    unknownHolderUsd6: r.lp.dollars.unknownHolder.toString(),
                    positionsNotPriced: r.lp.dollars.unpriced,
                  }
                : null,
              positions: r.lp.positions.map((p) => ({
                tokenId: p.tokenId.toString(),
                owner: p.owner,
                ownerIsContract: p.ownerIsContract,
              })),
              removals: r.lp.burnCount,
            }
          : null,
        holders: r.holders.slice(0, opt.top).map(([a, v]) => ({
          address: a,
          label: r.labels[a] ?? null,
          balance: v.toString(),
          supplyPct: supplyPct(v),
        })),
        impostors: r.impostors,
        atAGlance: glance(r),
        devHistory: r.devHistory,
        accountedSupplyPct: supplyPct(r.accounted),
        fundingResolved: r.fundings.size,
        addressesNamed: r.analysedCount,
        rpcCalls: rpcStats.calls,
        elapsedSeconds: Number(r.elapsed.toFixed(1)),
        disclaimer:
          "Observations from the chain, not verdicts about people. An absent signal means " +
          "'not seen in the range scanned', never 'safe'.",
      },
      null,
      2
    )
  );
}

// Only run when this file IS the program, so importing a helper for a test does
// not kick off a multi-thousand-page chain scan.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error("\n" + String(e.message ?? e));
    process.exit(1);
  });
}
