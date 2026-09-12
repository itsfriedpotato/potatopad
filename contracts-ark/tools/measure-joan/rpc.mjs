// Dependency-free JSON-RPC helper for Arc mainnet (5042) measurement.
// Distinguishes "the chain answered X" from "I could not ask" — a rate-limit
// error must never be read as a contract's considered answer.

/// arc-mainnet-rpc.baracat.meme removed 2026-09-12: 502 to every request. It was
/// second here rather than first, so this harness degraded rather than failing,
/// but a dead fallback is a timeout and never an answer.
export const ENDPOINTS = [
  "https://rpc.arc-scan.org",
];

export class RpcError extends Error {
  constructor(msg, {method, params, endpoint, body} = {}) {
    super(msg);
    this.name = "RpcError";
    this.method = method; this.params = params;
    this.endpoint = endpoint; this.body = body;
  }
}

let ID = 0;

export async function rpc(method, params, {endpoint = ENDPOINTS[0], tries = 5} = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 30000);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {"content-type": "application/json"},
        body: JSON.stringify({jsonrpc: "2.0", id: ++ID, method, params}),
        signal: ac.signal,
      });
      const text = await res.text();
      let json;
      try { json = JSON.parse(text); }
      catch { throw new RpcError(`non-JSON response (${res.status})`, {method, params, endpoint, body: text.slice(0, 200)}); }
      if (json.error) {
        const m = String(json.error.message ?? "");
        // Transient classes worth retrying; everything else is the node's answer.
        if (/rate|limit|busy|timeout|too many/i.test(m) && i < tries - 1) {
          await sleep(400 * (i + 1)); lastErr = new RpcError(m, {method, params, endpoint}); continue;
        }
        throw new RpcError(m, {method, params, endpoint, body: json.error});
      }
      return json.result;
    } catch (e) {
      lastErr = e;
      if (i === tries - 1) break;
      await sleep(400 * (i + 1));
    } finally { clearTimeout(t); }
  }
  throw lastErr;
}

export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
export const hex = (n) => "0x" + BigInt(n).toString(16);
export const num = (h) => Number(BigInt(h));
export const big = (h) => BigInt(h);

export async function call(to, data, block = "latest", opts = {}) {
  return rpc("eth_call", [{to, data}, block], opts);
}

export async function getLogs(filter, opts = {}) {
  return rpc("eth_getLogs", [filter], opts);
}

// ---- minimal ABI encode/decode (no deps) ----
export const addrOf = (word) => "0x" + word.slice(-40);
export const wordAt = (data, i) => "0x" + data.slice(2).slice(i * 64, (i + 1) * 64);
export function decodeAddress(ret) { return addrOf(ret); }
export function decodeUint(ret) { return BigInt(ret); }
export function decodeInt24(ret) {
  let v = BigInt(ret);
  const M = 1n << 256n;
  if (v >= M / 2n) v -= M;
  return v;
}
export function padAddr(a) { return a.toLowerCase().replace(/^0x/, "").padStart(64, "0"); }
export function padUint(n) { return BigInt(n).toString(16).padStart(64, "0"); }
