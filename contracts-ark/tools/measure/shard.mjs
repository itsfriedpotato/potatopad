import { rpc, scanTopic } from "./scan.mjs";
import fs from "node:fs";
const T = {
  ShareUpdated:"0xd8a33efa58f607a36c49d8a8c5477fce4b2c71986998476cbe3494fb8f5fb758",
  Deposited:"0x06da3309189fa49284f335d2c2bcb4cb0b8ad2a59ad92a9bdebeeb8f1ceba511",
  Claimed:"0xf7a40077ff7a04c7e61f6f26fb13774259ddf1b6bce9ecf26a8276cdd3992683",
  ClaimFailed:"0xdaaba42f79fa510f3bb962b9e083225b09d98ed2abe14eae43e2b35bdf33133b",
  DepositHeld:"0x1e3b185fcbf0153468755a37d6ec86b69c455cb09db6de1ac5d7309a18687315",
  PoolExcluded:"0x11b9f73f9ce9201c215712ea8d8a8afa1c7dd4d847efadb74ecc06bd4062bf5b",
  DepositHeldReleased:"0x2bc79f7deaf146eeb55d06e0eac63987b1bc88371f0d41b7f84e920e20d26bd8",
  ClaimedTo:"0xeb02cb7e81236601a3399f9bb0b18f262aaea8b00c262bf1a5b8ae159a97e2f7",
  StrandedProbed:"0x0a75cd93e23fbb921683789c55755914b94b9c18891eb8d215f790893248b13e",
  StrandedRedistributed:"0x4958655b1aed7383a8d2a1d9d9584adce10253e78a31384f0516764ed4bcc140",
  TokenCreated_CONTROL:"0x875522b092d9e19a1de359e4bd218090d582fa521c9733889acf1a5ff1941255",
};
const rev = Object.fromEntries(Object.entries(T).map(([k,v])=>[v,k]));
const from = Number(process.env.SHARD_FROM), to = Number(process.env.SHARD_TO), tag = process.env.SHARD_TAG;
const logs = await scanTopic(Object.values(T), from, to, tag);
const rows = logs.map(l => ({ event: rev[l.topics[0]], address: l.address, block: parseInt(l.blockNumber,16), tx: l.transactionHash, topics: l.topics, data: l.data }));
fs.writeFileSync(`tools/measure/shard-${tag}.json`, JSON.stringify({ from, to, count: rows.length, rows }, null, 2));
console.log(`${tag}: ${from}..${to} -> ${rows.length} logs`);
