/// Reproduce $GARC's trades table through the app's OWN decoder, and check each
/// row's side against the direction the price actually moved.
///
/// This is the table in the bug report, where seven consecutive rows labelled
/// SELL raised the price 2.5% and the row after them labelled BUY dropped it.
/// A buy takes tokens out of the pool and raises the price; a sell lowers it. So
/// "side agrees with the price move" is a check the decoder cannot satisfy by
/// being self-consistently wrong.
///
/// Run: npx tsx tools/garc-sides.ts
import {decodeV4Trades} from "@/lib/trades";
import type {TradeVenue} from "@/lib/trades";

const RPC = "https://rpc.arc-scan.org";
const PM = "0x8366a39CC670B4001A1121B8F6A443A643e40951";
const TOPIC = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";

/// $GARC. `tokenIsToken0: false` is off the launch record, never inferred.
const GARC: Extract<TradeVenue, {kind: "v4"}> = {
  kind: "v4",
  poolId: "0x1ed028b7656656cd4451b96464e3142f1037862af920be1c58a4f4279eef83ff",
  tokenIsToken0: false,
  decimals: 18,
};

async function send(method: string, params: unknown[]): Promise<any> {
  const r = await fetch(RPC, {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
  });
  const j = await r.json();
  if (j.error) throw new Error(JSON.stringify(j.error));
  return j.result;
}

async function main() {
const head = Number(BigInt(await send("eth_blockNumber", [])));
let logs: any[] = [];
for (let i = 0; i < 14 && logs.length < 14; i++) {
  const to = head - i * 9000;
  const from = to - 9000;
  const got = await send("eth_getLogs", [
    {
      address: PM,
      topics: [TOPIC, GARC.poolId],
      fromBlock: "0x" + from.toString(16),
      toBlock: "0x" + to.toString(16),
    },
  ]);
  logs = got.concat(logs);
}
logs.sort(
  (a, b) =>
    Number(BigInt(a.blockNumber)) - Number(BigInt(b.blockNumber)) ||
    Number(BigInt(a.logIndex)) - Number(BigInt(b.logIndex))
);

const page = decodeV4Trades(logs.slice(-14), GARC);

console.log("$GARC, most recent trades, OLDEST FIRST");
console.log("");
console.log(
  "block".padEnd(11) + "side".padEnd(7) + "price".padStart(14) + "usdc".padStart(13) + "   price went"
);
let prev: number | null = null;
let agree = 0;
let disagree = 0;
for (const t of page.trades) {
  const px = Number(t.priceWad) / 1e24;
  let move = "";
  if (prev !== null && px !== prev) {
    const up = px > prev;
    move = up ? "UP" : "DOWN";
    if ((t.side === "buy") === up) agree++;
    else disagree++;
  } else if (prev !== null) {
    move = "flat";
  }
  console.log(
    String(t.block).padEnd(11) +
      t.side.toUpperCase().padEnd(7) +
      px.toPrecision(7).padStart(14) +
      ("$" + (Number(t.usdc6) / 1e6).toFixed(2)).padStart(13) +
      "   " +
      move
  );
  prev = px;
}

console.log("");
console.log("  side AGREES with the price move    :", agree);
console.log("  side CONTRADICTS the price move    :", disagree);
console.log("");
console.log(
  disagree === 0
    ? "=> every row's side matches the direction the pool actually moved."
    : `=> 🔴 ${disagree} row(s) still contradict the price.`
);
process.exit(disagree === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
