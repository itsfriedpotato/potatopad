import { rpc } from "./scan.mjs";
const head = parseInt(await rpc("eth_blockNumber", []), 16);
const cid = parseInt(await rpc("eth_chainId", []), 16);
const b = await rpc("eth_getBlockByNumber", ["0x" + head.toString(16), false]);
console.log(JSON.stringify({ chainId: cid, head, headTimestamp: parseInt(b.timestamp,16), headTimeUTC: new Date(parseInt(b.timestamp,16)*1000).toISOString() }, null, 2));
