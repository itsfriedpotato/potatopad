import { rpc } from "./scan.mjs";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const TOKENCREATED = "0x875522b092d9e19a1de359e4bd218090d582fa521c9733889acf1a5ff1941255";
const head = parseInt(await rpc("eth_blockNumber", []), 16);
const from = head - 500, to = head;
const h = (n) => "0x" + n.toString(16);

async function count(topics, label) {
  try {
    const l = await rpc("eth_getLogs", [{ fromBlock: h(from), toBlock: h(to), topics }]);
    const t0 = new Set(l.map(x => x.topics[0]));
    console.log(`${label}: ${l.length} logs, ${t0.size} distinct topic0`);
    return l.length;
  } catch (e) { console.log(`${label}: ERROR ${e.message}`); return null; }
}
console.log(`window ${from}..${to}`);
const a = await count([TRANSFER], "flat [Transfer]");
const b = await count([TOKENCREATED], "flat [TokenCreated]");
const c = await count([[TRANSFER, TOKENCREATED]], "NESTED OR [[Transfer,TokenCreated]]");
const d = await count([TRANSFER, TOKENCREATED], "FLAT positional [Transfer,TokenCreated] (topic0 AND topic1 - expect 0)");
console.log(`\nOR-array works if nested (${c}) == flat sum (${a} + ${b} = ${a+b})`);
