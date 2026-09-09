#!/usr/bin/env node
/**
 * TWO FOLLOW-UPS THE CENSUS LEFT OPEN, MEASURED PER LAUNCH.
 *
 *   node tools/arc-pad-census/crank-history.mjs [--at-block N]   (from contracts-ark/)
 *
 * 🔴 `--at-block` EXISTS BECAUSE EVERY COUNT THIS TOOL PRINTS IS A COUNT ABOUT
 * A MOVING CHAIN. The first version read `"latest"` on every call and named the
 * head it started at, so its numbers belonged to no single height: it reported
 * six never-cranked launches and 8 of 19 zero-tracker, and an audit re-running
 * it hours later measured seven and 9 of 20. Both were right when taken and
 * neither could be re-derived. With a pin, every state read AND the log scan
 * end at the same block, and the number can be checked by anyone.
 *
 * (a) WHICH launches have never had EITHER crank run. The census reported the
 *     count - six - from a scan of one pad. This names them, over every pad,
 *     and it does it per launch rather than per pad because a pad being
 *     "serviced" says nothing about the launch on it that is not.
 *
 * (b) WHAT `rewardTracker()` IS on each, on BOTH contracts that hold one. The
 *     census read the TOKEN's field and found 8 of 17 at `address(0)`. The
 *     token is not the contract that decides where money goes: the SPLITTER
 *     funds its own field. Reading only one of the two is the defect
 *     `readSplitterTracker` exists to prevent, so both are read here and
 *     disagreement is reported rather than resolved.
 *
 * 🔴 THE CONTROL IS BUILT IN AND UNAVOIDABLE. "Never cranked" is an ABSENCE,
 * and an absence is only a finding if the same measurement can show a presence.
 * The identical scan, in the same run, over the same block range, covers the
 * launches that ARE known to have been cranked. A zero everywhere is a broken
 * instrument and is reported as COULD NOT MEASURE rather than as a finding.
 *
 * 🔴 AND THE RANGE IS BOUNDED BY DEPLOYMENT, NOT BY A GUESS. `eth_getLogs` caps
 * at 10,000 blocks on this endpoint, so the scan is windowed; a window that will
 * not answer after its retries raises COULD NOT MEASURE for the whole run rather
 * than reporting a smaller number.
 *
 * Read-only. No writes, no broadcast, no deploy, no key.
 */
import {fileURLToPath} from "node:url";
import {rpc, getLogs, call, hex, num, sleep, addrOf, ENDPOINTS} from "../measure-joan/rpc.mjs";
import {sig, sel} from "../measure-joan/graph.mjs";

const PADS = [
  ["0x0F1C7Cb26D6cD36BD4189E41947658b39437587A", "v3"],
  ["0x31198FF00ADE358Ce533e8eA728e25E4810d5756", "v3"],
  ["0xBed9880A0ba12722ba4b8791c0B6F8c74338246C", "v3"],
  ["0x056B278ebB887561249bb05315CEbbb1736CEadF", "v4hooked"],
  ["0xfA6d6aB94D60e460e977eFD805d4b7912af607e2", "v4hooked"],
  ["0x7A17Ab0106C46C0be30623F3EB7F299CC0058338", "v4hooked"],
  ["0xa36c443a797771df82533b8b4a86f0affd970862", "v4hooked"],
];

// The earliest block any pad above could have emitted a crank. The v3 pads are
// older than the hooked ones, so this is the v3 deploy recorded in DEPLOYED.md.
const FROM = 18817852;

const S = {
  tokenCount: sel("tokenCount()"),
  getTokens: sel("getTokens(uint256,uint256)"),
  launches: sel("launches(address)"),
  symbol: sel("symbol()"),
  rewardTracker: sel("rewardTracker()"),
  rewardMode: sel("rewardMode()"),
  dividendTracker: sel("dividendTracker()"),
};
const T_DIST = sig("Distributed(uint256,uint256,uint256,uint256)");
const T_FEES = sig("FeesCollected(address,uint256,uint256)");

const W = (d, i) => d.slice(2).slice(i * 64, (i + 1) * 64);
const A = (d, i) => "0x" + W(d, i).slice(24);
const U = (d, i) => BigInt("0x" + W(d, i));
const pad32 = (a) => a.toLowerCase().replace(/^0x/, "").padStart(64, "0");

/** The shapes this tool can decode, matching tools/keeper/lib/lines.mjs. */
const SHAPE = {
  v3: {10: {locker: 8, splitter: null, tracker: 7}},
  v4hooked: {
    8: {locker: 3, splitter: 5, tracker: null},
    9: {locker: 3, splitter: 5, tracker: null},
    10: {locker: 3, splitter: 5, tracker: null},
  },
};

async function readStr(to, s, E, at = "latest") {
  const r = await call(to, s, at, {endpoint: E}).catch(() => null);
  if (!r || r.length < 130) return null;
  const len = Number(U(r, 1));
  return Buffer.from(W(r, 2).slice(0, len * 2), "hex").toString("utf8");
}

async function scan(topic, from, to, E, addresses) {
  const out = [];
  for (let f = from; f <= to; f += 10000) {
    const t = Math.min(f + 9999, to);
    let got = null;
    for (let a = 0; a < 6 && got === null; a++) {
      try {
        got = await getLogs({fromBlock: hex(f), toBlock: hex(t), topics: [topic], address: addresses}, {endpoint: E, tries: 3});
      } catch (e) {
        if (a === 5) throw new Error(`COULD NOT MEASURE window ${f}-${t}: ${e.message}`);
        await sleep(1200 * (a + 1));
      }
    }
    out.push(...got);
    await sleep(40);
  }
  return out;
}

async function main() {
  const E = process.env.ARC_RPC_URL || ENDPOINTS[0];
  const chainHead = num(await rpc("eth_blockNumber", [], {endpoint: E}));
  const i = process.argv.indexOf("--at-block");
  const pinArg = i === -1 ? null : process.argv[i + 1];
  if (pinArg !== null && !/^\d+$/.test(pinArg)) {
    throw new Error(`--at-block ${pinArg} is not a block number`);
  }
  const head = pinArg === null ? chainHead : Number(pinArg);
  if (head > chainHead) throw new Error(`--at-block ${head} is ahead of the chain head ${chainHead}`);
  // Every `eth_call` below reads at this tag, and the log scan ends at the same
  // block. `latest` is still the default and is still honest - it just cannot be
  // re-derived later, and now it says so.
  const AT = pinArg === null ? "latest" : hex(head);
  console.log(`# endpoint ${E}`);
  console.log(`# chain 5042, chain head ${chainHead}, READING AT ${head}${pinArg === null ? " (latest; this run is not re-derivable)" : " (PINNED)"}`);
  console.log(`# scanning from ${FROM} (${head - FROM} blocks, ${Math.ceil((head - FROM) / 10000)} windows of 10,000)`);

  // ---- POPULATION FIRST, AND ITS PROVENANCE ------------------------------
  const launches = [];
  for (const [pad, kind] of PADS) {
    const zero = await call(pad, S.launches + pad32("0x0"), AT, {endpoint: E});
    const width = (zero.length - 2) / 64;
    const shape = SHAPE[kind]?.[width];
    if (!shape) throw new Error(`COULD NOT MEASURE: ${pad} answers ${width} words and this tool has no ${kind} shape for it`);
    const n = Number(BigInt(await call(pad, S.tokenCount, AT, {endpoint: E})));
    for (let i = 0; i < n; i++) {
      const g = await call(pad, S.getTokens + pad32(hex(i)).slice(-64) + pad32(hex(1)).slice(-64), AT, {endpoint: E});
      const token = A(g, 2);
      const L = await call(pad, S.launches + pad32(token), AT, {endpoint: E});
      launches.push({
        pad, kind, width, index: i, token,
        symbol: (await readStr(token, S.symbol, E, AT)) ?? "?",
        locker: A(L, shape.locker),
        splitter: shape.splitter === null ? null : A(L, shape.splitter),
        padTracker: shape.tracker === null ? null : A(L, shape.tracker),
      });
      await sleep(30);
    }
  }
  console.log(`# POPULATION: ${PADS.length} pads, ${launches.length} launches. Provenance: tokenCount()/getTokens() on each pad, at block ${head}.`);
  const byWidth = {};
  for (const l of launches) byWidth[`${l.kind}/${l.width}`] = (byWidth[`${l.kind}/${l.width}`] ?? 0) + 1;
  console.log(`# by kind/width: ${JSON.stringify(byWidth)}`);
  console.log();

  // ---- (a) CRANK HISTORY --------------------------------------------------
  const lockers = [...new Set(launches.map(l => l.locker.toLowerCase()))];
  const splitters = [...new Set(launches.filter(l => l.splitter).map(l => l.splitter.toLowerCase()))];
  const fees = await scan(T_FEES, FROM, head, E, lockers);
  const dist = await scan(T_DIST, FROM, head, E, splitters);
  const nFees = new Map(), nDist = new Map();
  for (const l of fees) nFees.set(l.address.toLowerCase(), (nFees.get(l.address.toLowerCase()) ?? 0) + 1);
  for (const l of dist) nDist.set(l.address.toLowerCase(), (nDist.get(l.address.toLowerCase()) ?? 0) + 1);

  console.log(`## (a) HAS EITHER CRANK EVER RUN, PER LAUNCH`);
  console.log(`   FeesCollected: ${fees.length} logs over ${lockers.length} lockers | Distributed: ${dist.length} logs over ${splitters.length} splitters`);
  if (fees.length === 0 && dist.length === 0) {
    console.log(`   🔴 COULD NOT MEASURE: both scans are empty. The control cannot fire, so a zero here is not a finding.`);
    process.exit(1);
  }
  const never = [];
  for (const l of launches) {
    const c = nFees.get(l.locker.toLowerCase()) ?? 0;
    const d = l.splitter ? (nDist.get(l.splitter.toLowerCase()) ?? 0) : 0;
    const state = c + d === 0 ? "NEVER CRANKED" : "";
    if (c + d === 0) never.push(l);
    console.log(`   ${l.symbol.padEnd(11)} ${l.token}  collect ${String(c).padStart(3)}  distribute ${String(d).padStart(3)}  ${state}`);
  }
  console.log(`\n   CONTROL: ${launches.length - never.length} of ${launches.length} launches DO show a crank in the same scan,`);
  console.log(`            so the ${never.length} zeros are a measurement and not an empty instrument.`);
  console.log(`   NEVER CRANKED (${never.length}): ${never.map(l => l.symbol).join(", ")}`);
  console.log();

  // ---- (b) THE TWO rewardTracker FIELDS -----------------------------------
  console.log(`## (b) rewardTracker(), ON BOTH CONTRACTS THAT HOLD ONE`);
  console.log(`   The TOKEN accounts every holder's share; the SPLITTER funds its own field.`);
  console.log(`   They are read separately and never substituted for one another.`);
  let zeroBoth = 0, zeroTokenOnly = 0, disagree = 0;
  for (const l of launches) {
    // 🔴 THE v3 TOKEN DOES NOT DECLARE `rewardTracker()` AND MUST NOT BE ASKED.
    // The first draft of this tool probed it on every launch, so both v3 rows
    // printed `UNREADABLE` - which reads as "the read failed" when the truth is
    // "this contract has no such function and the field lives somewhere else".
    // That is the tracker-probe defect `tools/keeper/prove-rpc-fakes.mjs` exists
    // to prevent, committed by an ad-hoc script standing outside it. On v3 the
    // tracker is word 7 of the PAD's struct, and both live v3 launches hold
    // `address(0)` there - measured, not inferred from the revert.
    const isV3 = l.kind === "v3";
    const tk = isV3
      ? {v3: l.padTracker}
      : await call(l.token, S.rewardTracker, AT, {endpoint: E}).catch(() => null);
    // `rewardMode()` is a v4 getter too; v3 has no such concept.
    const md = isV3 ? null : await call(l.token, S.rewardMode, AT, {endpoint: E}).catch(() => null);
    const sp = l.splitter ? await call(l.splitter, S.rewardTracker, AT, {endpoint: E}).catch(() => null) : null;
    const tkA = isV3 ? l.padTracker : (tk && tk.length >= 66 ? A(tk, 0) : null);
    const spA = sp && sp.length >= 66 ? A(sp, 0) : null;
    const Z = "0x0000000000000000000000000000000000000000";
    const mode = md && md.length >= 66 ? Number(U(md, 0)) : null;
    const modeName = mode === null ? (isV3 ? "n/a" : "?") : ["NONE", "QUOTE", "IN_KIND"][mode] ?? String(mode);
    const tkZ = tkA === null ? "UNREADABLE" : tkA === Z ? "ZERO" : tkA;
    const spZ = spA === null ? (l.splitter ? "UNREADABLE" : "n/a") : spA === Z ? "ZERO" : spA;
    if (tkZ === "ZERO" && spZ === "ZERO") zeroBoth++;
    else if (tkZ === "ZERO" && spZ !== "ZERO" && spZ !== "n/a") zeroTokenOnly++;
    if (spZ !== "n/a" && spZ !== tkZ) disagree++;
    console.log(
      `   ${l.symbol.padEnd(11)} ${l.token.slice(0, 10)} ${l.kind.padEnd(9)} mode=${modeName.padEnd(8)} ` +
      `tracker=${String(tkZ).padEnd(42)} splitter=${spZ}`
    );
    await sleep(30);
  }
  console.log(`\n   both ZERO: ${zeroBoth}   token ZERO but splitter set: ${zeroTokenOnly}   token/splitter DISAGREE: ${disagree}`);
  console.log(`   🔴 A launch with BOTH at zero pays no holder rewards and needs no distribute crank.`);
  console.log(`      A launch where they DISAGREE is two halves disagreeing about who its holders are.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error("COULD NOT MEASURE:", e.message); process.exit(1); });
}
