import { rpc } from "./scan.mjs";

const PADS = {
  "ArgusPortal (live)": "0x0F1C7Cb26D6cD36BD4189E41947658b39437587A",
  "ArkPortal (retired)": "0x31198FF00ADE358Ce533e8eA728e25E4810d5756",
};
const sel = (s) => s; // precomputed below
const call = async (to, data) => rpc("eth_call", [{ to, data }, "latest"]);
const num = (h) => BigInt(h);
const addr = (h) => "0x" + h.slice(-40);

// selectors
const S = {
  tokenCount: "0x9f181b5e",       // tokenCount()
  allTokens: "0x634282af",        // allTokens(uint256)
  dividendTracker: "0x2c1f5216",  // dividendTracker()
  taxProcessor: "0xf3635019",     // taxProcessor()
  mainPool: "0xa5a302d3",         // mainPool()
  config: "0x79502c55",           // config()
  symbol: "0x95d89b41",
};

for (const [name, pad] of Object.entries(PADS)) {
  let n;
  try { n = Number(num(await call(pad, S.tokenCount))); }
  catch (e) { console.log(`${name} ${pad}: tokenCount() FAILED -> ${e.message}`); continue; }
  console.log(`\n=== ${name} ${pad} : tokenCount = ${n} ===`);
  for (let i = 0; i < n; i++) {
    const t = addr(await call(pad, S.allTokens + i.toString(16).padStart(64, "0")));
    const code = await rpc("eth_getCode", [t, "latest"]);
    let sym = "?"; try { const r = await call(t, S.symbol); sym = Buffer.from(r.slice(2+128, 2+128+ (parseInt(r.slice(2+64,2+128),16)*2)), "hex").toString(); } catch {}
    const cfg = await call(t, S.config);
    const w = (k) => "0x" + cfg.slice(2 + k*64, 2 + (k+1)*64);
    const dividendBps = Number(BigInt(w(4)));
    let tracker = "(call failed)";
    try { tracker = addr(await call(t, S.dividendTracker)); } catch (e) { tracker = "ERR " + e.message; }
    console.log(JSON.stringify({
      index: i, token: t, symbol: sym,
      cloneOf: code.length === 92 ? "0x" + code.slice(22, 62) : `(not a 1167 clone, ${(code.length-2)/2} bytes)`,
      buyTaxBps: Number(BigInt(w(0))), sellTaxBps: Number(BigInt(w(1))),
      creatorBps: Number(BigInt(w(2))), burnBps: Number(BigInt(w(3))), dividendBps,
      dividendTracker: tracker,
      trackerCodeSize: tracker.startsWith("0x") ? ((await rpc("eth_getCode",[tracker,"latest"])).length - 2)/2 : null,
    }));
  }
}
