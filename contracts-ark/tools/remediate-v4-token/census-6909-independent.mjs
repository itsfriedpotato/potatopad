// INDEPENDENT RE-DERIVATION of the ERC-6909 census on Arc 5042.
//
// The audit (AUDIT_V4_LAUNCH_TOKEN.md D.3) corrected the subject report's "13
// claim recipients" to 12 and reported "zero peer-to-peer claim transfers,
// ever". Both are re-derived here on a separately written instrument. Three
// things this one does that the audit's does not:
//
//  1. THE TOPIC0 CONSTANTS ARE NOT CONSTANTS. Both are recomputed from the
//     event signature strings at start-up and asserted against the literals,
//     so a mistyped hash is a start-up failure rather than a silent zero.
//
//  2. RECIPIENTS ARE COUNTED BOTH WAYS IN ONE PASS - including and excluding
//     `address(0)`. The 12-vs-13 question is then settled by construction
//     rather than by argument about a definition.
//
//  3. THE "ZERO PEER-TO-PEER TRANSFERS" CLAIM GETS ITS OWN CONTROL. The
//     audit's control (Initialize == 280) proves the sweep FETCHED the ranges.
//     It does NOT prove the classifier's peer-to-peer branch can fire, and an
//     absence is only a finding if the measurement could detect a presence. So
//     a synthetic peer-to-peer log is pushed through the SAME `classify()`
//     the real logs go through, and the p2p counter must move. Labelled
//     SYNTHETIC because it is: no real p2p log exists to test against, which
//     is the finding.
//
//  4. THE PIN BALANCES ARE READ, NOT ONLY REPLAYED. The audit named this as
//     unmeasured (its H.4 item 5): its 12 non-zero holders came from replaying
//     mints and burns. Here every (owner, id) pair the replay says is non-zero
//     is confirmed with an `eth_call` to `PoolManager.balanceOf(owner, id)` AT
//     THE PIN, and any disagreement is printed.
const RPC = process.env.ARC_RPC_URL || "https://rpc.arc-scan.org";
const PM = "0x8366a39cc670b4001a1121b8f6a443a643e40951";
const FROM = 1_948_056;
const TO = 19_370_000;
const STEP = 10_000;
const PIN_HEX = "0x" + TO.toString(16);

// --- (1) topic0s, recomputed rather than trusted -------------------------
import {keccak256, toUtf8Bytes} from "./mini-keccak.mjs";
const SIG_TRANSFER = "Transfer(address,address,address,uint256,uint256)";
const SIG_INITIALIZE = "Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)";
const T_TRANSFER = keccak256(toUtf8Bytes(SIG_TRANSFER));
const T_INITIALIZE = keccak256(toUtf8Bytes(SIG_INITIALIZE));
const EXPECT_TRANSFER = "0x1b3d7edb2e9c0b0e7c525b20aaaef0f5940d2ed71663c7d39266ecafac728859";
const EXPECT_INITIALIZE = "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438";
if (T_TRANSFER !== EXPECT_TRANSFER) throw new Error(`topic0 mismatch Transfer: ${T_TRANSFER}`);
if (T_INITIALIZE !== EXPECT_INITIALIZE) throw new Error(`topic0 mismatch Initialize: ${T_INITIALIZE}`);

let rpcCalls = 0;
let globalPause = 0;
async function rpc(method, params) {
  for (let attempt = 0; attempt < 10; attempt++) {
    while (Date.now() < globalPause) await new Promise((s) => setTimeout(s, 250));
    try {
      const r = await fetch(RPC, {
        method: "POST",
        headers: {"content-type": "application/json"},
        body: JSON.stringify({jsonrpc: "2.0", id: ++rpcCalls, method, params}),
      });
      const j = await r.json();
      if (j.error) throw new Error(`${j.error.code}: ${j.error.message}`);
      return j.result;
    } catch (e) {
      const limited = /rate limit|429|-32005/i.test(String(e.message || e));
      if (attempt === 9) throw e;
      const wait = limited ? Math.min(20_000, 1_000 * 2 ** attempt) : 300 * 2 ** attempt;
      if (limited) globalPause = Math.max(globalPause, Date.now() + wait);
      await new Promise((s) => setTimeout(s, wait));
    }
  }
}

async function getLogs(from, to) {
  try {
    return await rpc("eth_getLogs", [{
      fromBlock: "0x" + from.toString(16),
      toBlock: "0x" + to.toString(16),
      address: PM,
    }]);
  } catch (e) {
    if (to - from < 2) throw e;
    const mid = Math.floor((from + to) / 2);
    return (await getLogs(from, mid)).concat(await getLogs(mid + 1, to));
  }
}

const ZERO32 = "0x" + "0".repeat(64);
const addr = (t) => "0x" + t.slice(26).toLowerCase();

// --- the classifier, used by BOTH the real sweep and the synthetic control ---
const S = {
  transfers: 0, mints: 0, burns: 0, p2p: 0, mintAndBurn: 0,
  initializes: 0, otherLogs: 0,
  recipientsInclZero: new Set(), recipientsExclZero: new Set(),
  sendersInclZero: new Set(), sendersExclZero: new Set(),
  ids: new Set(), bal: new Map(),
};
function classify(l, st) {
  const t0 = l.topics[0];
  if (t0 === T_INITIALIZE) { st.initializes++; return; }
  if (t0 !== T_TRANSFER) { st.otherLogs++; return; }
  st.transfers++;
  const from = l.topics[1], to = l.topics[2], id = l.topics[3];
  st.ids.add(id);
  // topics = [sig, from, to, id]; data = [caller, amount]
  const amount = BigInt("0x" + l.data.slice(66, 130));
  const isMint = from === ZERO32, isBurn = to === ZERO32;
  if (isMint && isBurn) st.mintAndBurn++;
  if (isMint) st.mints++;
  if (isBurn) st.burns++;
  if (!isMint && !isBurn) st.p2p++;             // the branch the claim is about
  st.sendersInclZero.add(addr(from));
  st.recipientsInclZero.add(addr(to));
  if (!isMint) st.sendersExclZero.add(addr(from));
  if (!isBurn) st.recipientsExclZero.add(addr(to));
  if (!isMint) { const k = `${addr(from)}|${id}`; st.bal.set(k, (st.bal.get(k) ?? 0n) - amount); }
  if (!isBurn) { const k = `${addr(to)}|${id}`; st.bal.set(k, (st.bal.get(k) ?? 0n) + amount); }
}

const ranges = [];
for (let b = FROM; b <= TO; b += STEP) ranges.push([b, Math.min(b + STEP - 1, TO)]);

let done = 0;
const queue = ranges.slice();
async function worker() {
  while (queue.length) {
    const [a, b] = queue.shift();
    for (const l of await getLogs(a, b)) classify(l, S);
    if (++done % 250 === 0) process.stderr.write(`  ..${done}/${ranges.length}\n`);
  }
}
const CONC = Number(process.env.CENSUS_CONC || 3);
await Promise.all(Array.from({length: CONC}, worker));

// --- (3) the p2p classifier control, SAME classify(), synthetic input -------
const ctrl = {
  transfers: 0, mints: 0, burns: 0, p2p: 0, mintAndBurn: 0, initializes: 0, otherLogs: 0,
  recipientsInclZero: new Set(), recipientsExclZero: new Set(),
  sendersInclZero: new Set(), sendersExclZero: new Set(), ids: new Set(), bal: new Map(),
};
classify({
  topics: [T_TRANSFER,
    "0x000000000000000000000000" + "11".repeat(20),
    "0x000000000000000000000000" + "22".repeat(20),
    "0x" + "0".repeat(63) + "7"],
  data: "0x" + "0".repeat(24) + "33".repeat(20) + "0".repeat(63) + "5",
}, ctrl);

// --- (4) confirm the replayed non-zero balances by eth_call AT THE PIN ------
const replayNonZero = [];
for (const [k, v] of S.bal) if (v > 0n) replayNonZero.push([k.split("|")[0], k.split("|")[1], v]);
const SEL_BALANCEOF = keccak256(toUtf8Bytes("balanceOf(address,uint256)")).slice(0, 10);
let confirmed = 0, disagreed = 0;
const disagreements = [];
for (const [owner, id, want] of replayNonZero) {
  const data = SEL_BALANCEOF + owner.slice(2).padStart(64, "0") + id.slice(2);
  const got = BigInt(await rpc("eth_call", [{to: PM, data}, PIN_HEX]));
  if (got === want) confirmed++;
  else { disagreed++; disagreements.push(`${owner} id=${id.slice(0, 12)}.. replay=${want} chain=${got}`); }
}
const holdersNonZero = new Set(replayNonZero.map((r) => r[0]));

console.log(`
INDEPENDENT ERC-6909 CENSUS (re-derivation) - Arc 5042, PoolManager ${PM}
  window            : ${FROM} .. ${TO}  (${ranges.length} ranges of ${STEP})
  eth_getLogs calls : ${rpcCalls}
  topic0s           : RECOMPUTED from signature strings and asserted

  ERC-6909 Transfer events        : ${S.transfers}
    mints  (from == 0)            : ${S.mints}
    burns  (to   == 0)            : ${S.burns}
    both at once                  : ${S.mintAndBurn}
  >>> PEER-TO-PEER (from!=0 && to!=0) : ${S.p2p}
  accounting check  mints+burns-both+p2p == transfers : ${
    S.mints + S.burns - S.mintAndBurn + S.p2p === S.transfers ? "OK" : "MISMATCH"}

  distinct RECIPIENTS incl address(0) : ${S.recipientsInclZero.size}
  distinct RECIPIENTS excl address(0) : ${S.recipientsExclZero.size}
  distinct SENDERS    incl address(0) : ${S.sendersInclZero.size}
  distinct SENDERS    excl address(0) : ${S.sendersExclZero.size}
  distinct currency ids               : ${S.ids.size}
  is address(0) among recipients?     : ${S.recipientsInclZero.has("0x" + "0".repeat(40))}

  non-zero claim holders (replayed)   : ${holdersNonZero.size}
  (owner,id) pairs replayed non-zero  : ${replayNonZero.length}
  ...CONFIRMED by balanceOf at pin    : ${confirmed}
  ...DISAGREEING with the chain       : ${disagreed}
${disagreements.map((d) => "      " + d).join("\n")}

  POSITIVE CONTROL 1 (RPC/coverage; same requests, same ranges)
    v4 Initialize events          : ${S.initializes}
    other PoolManager logs seen   : ${S.otherLogs}
  POSITIVE CONTROL 2 (CLASSIFIER, synthetic input through the same classify())
    p2p counter on a synthetic p2p log : ${ctrl.p2p}  ${ctrl.p2p === 1 ? "FIRES" : "*** DEAD BRANCH ***"}
    ...and it was not miscounted as    : mints=${ctrl.mints} burns=${ctrl.burns}
`);
