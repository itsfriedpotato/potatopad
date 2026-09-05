// Chain-wide log scan for ArgusDividendTracker activity on Arc mainnet (5042).
// Read-only. No viem dependency: raw JSON-RPC, one request at a time (Arc refuses batching).
// Arc caps eth_getLogs at 10,000 blocks AND 20,000 results; both refuse the whole request.

const RPC = process.env.ARC_RPC_URL || "https://rpc.arc-scan.org";
const SPAN = 9_999; // inclusive fromBlock..toBlock => 10,000 blocks

let id = 0;
async function rpc(method, params, tries = 6) {
  for (let a = 0; a < tries; a++) {
    try {
      const r = await fetch(RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      });
      const j = await r.json();
      if (j.error) {
        const m = String(j.error.message || "");
        if (/rate|limit|too many|429|busy/i.test(m)) { await sleep(700 * (a + 1)); continue; }
        throw new Error(`${method}: ${m}`);
      }
      return j.result;
    } catch (e) {
      if (a === tries - 1) throw e;
      await sleep(700 * (a + 1));
    }
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (n) => "0x" + n.toString(16);

// Scans [from..to] for a topic0, splitting on the 20,000-result refusal.
async function scanTopic(topic0, from, to, label, onLog) {
  const out = [];
  let lo = from;
  let windows = 0;
  while (lo <= to) {
    let hi = Math.min(lo + SPAN, to);
    let span = hi - lo;
    for (;;) {
      try {
        const logs = await rpc("eth_getLogs", [{ fromBlock: hex(lo), toBlock: hex(hi), topics: [topic0] }]);
        windows++;
        for (const l of logs) { out.push(l); if (onLog) onLog(l); }
        break;
      } catch (e) {
        // result-cap refusal => halve the window and retry
        if (span <= 1) throw e;
        span = Math.floor(span / 2);
        hi = lo + span;
      }
    }
    lo = hi + 1;
    if (windows % 20 === 0) process.stderr.write(`  ${label}: ${lo - from}/${to - from + 1} blocks, ${out.length} logs\r`);
  }
  process.stderr.write(`  ${label}: done, ${windows} windows, ${out.length} logs          \n`);
  return out;
}

export { rpc, scanTopic, hex, sleep };
