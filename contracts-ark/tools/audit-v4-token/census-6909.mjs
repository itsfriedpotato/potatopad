// INDEPENDENT ERC-6909 CENSUS ON ARC.
//
// One sweep, ALL logs from the PoolManager, classified locally by topic0. That
// is deliberately not two sweeps: the positive control (v4 `Initialize`) and the
// subject (`Transfer`) then come from THE SAME REQUESTS, so a control that fires
// proves the instrument saw that range, not merely that some other request did.
//
// It also counts what the subject's report explicitly says it did NOT measure:
// the number of addresses holding a NON-ZERO claim at the pin, by replaying
// mints and burns.
const RPC = process.env.ARC_RPC_URL || "https://rpc.arc-scan.org";
const PM = "0x8366a39cc670b4001a1121b8f6a443a643e40951";
const FROM = 1_948_056;
const TO = 19_370_000;
const STEP = 10_000;

const T_TRANSFER = "0x1b3d7edb2e9c0b0e7c525b20aaaef0f5940d2ed71663c7d39266ecafac728859";
const T_INITIALIZE = "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438";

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
      // A rate limit is not a transient blip: back off HARD and globally, so the
      // other workers do not keep the limiter warm while this one waits.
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
    const a = await getLogs(from, mid);
    const b = await getLogs(mid + 1, to);
    return a.concat(b);
  }
}

const ranges = [];
for (let b = FROM; b <= TO; b += STEP) ranges.push([b, Math.min(b + STEP - 1, TO)]);

let transfers = 0, mints = 0, burns = 0, initializes = 0, otherLogs = 0;
const recipients = new Set();
const senders = new Set();
const ids = new Set();
const bal = new Map();          // `${addr}|${id}` -> BigInt
const ZERO = "0x0000000000000000000000000000000000000000000000000000000000000000";
const addr = (t) => "0x" + t.slice(26);

const CONC = Number(process.env.CENSUS_CONC || 3);
let done = 0;
async function worker(queue) {
  while (queue.length) {
    const [a, b] = queue.shift();
    const logs = await getLogs(a, b);
    for (const l of logs) {
      const t0 = l.topics[0];
      if (t0 === T_INITIALIZE) { initializes++; continue; }
      if (t0 !== T_TRANSFER) { otherLogs++; continue; }
      transfers++;
      const from = l.topics[1], to = l.topics[2], id = l.topics[3];
      ids.add(id);
      const amt = BigInt(l.data.slice(0, 66)); // `caller` is in data[0], amount is the 2nd word
      const amount = BigInt("0x" + l.data.slice(66, 130));
      if (from === ZERO) mints++; else senders.add(addr(from));
      if (to === ZERO) burns++; else recipients.add(addr(to));
      if (from !== ZERO) {
        const k = `${addr(from)}|${id}`;
        bal.set(k, (bal.get(k) ?? 0n) - amount);
      }
      if (to !== ZERO) {
        const k = `${addr(to)}|${id}`;
        bal.set(k, (bal.get(k) ?? 0n) + amount);
      }
      void amt;
    }
    if (++done % 200 === 0) process.stderr.write(`  ..${done}/${ranges.length}\n`);
  }
}

const queue = ranges.slice();
await Promise.all(Array.from({length: CONC}, () => worker(queue)));

const holdersNonZero = new Set();
for (const [k, v] of bal) if (v > 0n) holdersNonZero.add(k.split("|")[0]);

console.log(`
INDEPENDENT ERC-6909 CENSUS — Arc 5042, PoolManager ${PM}
  window            : ${FROM} .. ${TO}  (${ranges.length} ranges of ${STEP})
  eth_getLogs calls : ${rpcCalls}

  ERC-6909 Transfer events        : ${transfers}
    ...of which mints (from == 0) : ${mints}
    ...of which burns (to == 0)   : ${burns}
  distinct claim RECIPIENTS       : ${recipients.size}
  distinct claim SENDERS          : ${senders.size}
  distinct currency ids           : ${ids.size}
  addresses with a NON-ZERO claim
    balance AT THE PIN (replayed) : ${holdersNonZero.size}

  POSITIVE CONTROL (same requests, same ranges)
  v4 Initialize events            : ${initializes}
  other PoolManager logs seen     : ${otherLogs}
`);
